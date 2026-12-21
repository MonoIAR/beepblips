using System;
using System.Collections.Generic;
using System.Linq;
using OpenUtau.Core.Render;

namespace BeepBlipsOu {
    internal sealed class AdapterRequest {
        public int Protocol { get; set; } = 1;
        public string Voice { get; set; } = "reso";
        public int Seed { get; set; }
        public bool Normalize { get; set; }
        public List<AdapterNote> Notes { get; set; } = new();
    }

    internal sealed class AdapterNote {
        public int Index { get; set; }
        public string Lyric { get; set; } = string.Empty;
        public double StartMs { get; set; }
        public double EndMs { get; set; }
        public List<double[]> Pitch { get; set; } = new();
    }

    internal sealed record PhraseLayout(
        double PositionMs,
        double LeadingMs,
        double EstimatedLengthMs,
        double AnchorMs,
        int SampleCount);

    internal sealed class PhrasePlan {
        public PhraseLayout Layout { get; init; } = new(0, 0, 0, 0, 0);
        public AdapterRequest Request { get; init; } = new();
        public int OwnedNoteCount { get; init; }
    }

    /// <summary>
    /// Converts an OpenUtau RenderPhrase into the host-neutral adapter request.
    /// Only RenderPhrase.notes (owned by this phrase) and the already evaluated
    /// pitch grid are used; singer, oto, frq, phone and envelope data are ignored.
    /// </summary>
    internal static class PhrasePlanner {
        public const int SampleRate = 44100;
        public const double BaseTailMs = 60.0;
        public const double ReverbTailMs = 1200.0;

        public static PhrasePlan Plan(RenderPhrase phrase, RendererConfig config, bool includeRequest = true) {
            var notes = SelectOwnedNotes(phrase);
            var request = new AdapterRequest {
                Voice = config.Voice,
                Seed = config.Seed,
                Normalize = config.Normalize,
            };
            if (notes.Count == 0) {
                return new PhrasePlan {
                    Layout = new PhraseLayout(phrase.positionMs, 0, 0, phrase.positionMs, 0),
                    Request = request,
                    OwnedNoteCount = 0,
                };
            }

            notes.Sort((a, b) => {
                var byPos = a.positionMs.CompareTo(b.positionMs);
                return byPos != 0 ? byPos : a.noteIndex.CompareTo(b.noteIndex);
            });
            var anchorMs = notes[0].positionMs;
            var endMs = notes.Max(note => note.endMs);
            var durationMs = Math.Max(0, endMs - anchorMs);

            if (includeRequest) {
                foreach (var note in notes) {
                    request.Notes.Add(new AdapterNote {
                        Index = note.noteIndex,
                        Lyric = note.lyric ?? string.Empty,
                        StartMs = note.positionMs - anchorMs,
                        EndMs = note.endMs - anchorMs,
                        Pitch = BuildPitchPoints(phrase, note, anchorMs),
                    });
                }
            }

            var hasReverb = VoiceCatalog.TryGet(config.Voice, out var voice) && voice.Reverb > 0;
            var tailMs = BaseTailMs + (hasReverb ? ReverbTailMs : 0.0);
            var sampleCount = Math.Max(1,
                (int)Math.Ceiling((durationMs / 1000.0 + tailMs / 1000.0) * SampleRate));
            var estimatedLengthMs = sampleCount * 1000.0 / SampleRate;
            return new PhrasePlan {
                Layout = new PhraseLayout(anchorMs, 0, estimatedLengthMs, anchorMs, sampleCount),
                Request = request,
                OwnedNoteCount = notes.Count,
            };
        }

        static List<RenderNote> SelectOwnedNotes(RenderPhrase phrase) {
            var notes = phrase.notes ?? Array.Empty<RenderNote>();
            var byIndex = new Dictionary<int, RenderNote>();
            foreach (var note in notes) {
                if (note.noteIndex >= 0 && !byIndex.ContainsKey(note.noteIndex)) {
                    byIndex.Add(note.noteIndex, note);
                }
            }
            var owned = new HashSet<int>();
            foreach (var phone in phrase.phones ?? Array.Empty<RenderPhone>()) {
                if (phone.noteIndex >= 0) owned.Add(phone.noteIndex);
            }

            var result = new List<RenderNote>();
            if (owned.Count > 0) {
                foreach (var note in notes) {
                    if (BelongsToOwned(note, owned, byIndex)) result.Add(note);
                }
            }
            if (result.Count == 0) {
                // Fallback for non-carrier phonemizers: select notes overlapping the
                // phrase's phoneme span instead of accidentally taking context notes.
                var first = phrase.positionMs;
                var last = phrase.endMs;
                foreach (var note in notes) {
                    if (note.endMs > first + 1e-6 && note.positionMs < last - 1e-6) result.Add(note);
                }
            }
            return result;
        }

        static bool BelongsToOwned(RenderNote note, HashSet<int> owned, Dictionary<int, RenderNote> byIndex) {
            var current = note;
            for (var guard = 0; current != null && guard < 4096; guard++) {
                if (owned.Contains(current.noteIndex)) return true;
                if (current.extends < 0) return false;
                if (!byIndex.TryGetValue(current.extends, out current!)) return false;
            }
            return false;
        }

        static List<double[]> BuildPitchPoints(RenderPhrase phrase, RenderNote note, double anchorMs) {
            var axis = phrase.timeAxis;
            var pitches = phrase.pitches;
            var gridStartTick = phrase.position - phrase.leading;
            var result = new List<double[]>();

            void Add(double absoluteMs, double midi) {
                if (!double.IsFinite(absoluteMs) || !double.IsFinite(midi)) return;
                var relMs = absoluteMs - anchorMs;
                var value = Math.Clamp(midi, 0.0, 200.0);
                if (result.Count > 0) {
                    var last = result[result.Count - 1];
                    if (Math.Abs(last[0] - relMs) < 1e-6) {
                        last[1] = value;
                        return;
                    }
                    if (relMs < last[0]) return;
                }
                result.Add(new[] { relMs, value });
            }

            if (pitches == null || pitches.Length == 0) {
                var fallback = note.adjustedTone;
                Add(note.positionMs, fallback);
                Add(note.endMs, fallback);
                if (result.Count < 2) result.Add(new[] { note.endMs - anchorMs, fallback });
                return result;
            }

            // Only grid points strictly inside this note belong to it. The grid
            // starts at (phrase.position - leading), so its phase depends on the
            // carrier oto preutterance. Interpolating a boundary tick through a
            // grid point in the neighbouring note would leak that note's pitch
            // (and make the result depend on voicebank settings), so the boundary
            // values are held from the first/last interior point instead.
            var tickA = axis.MsPosToTickPos(note.positionMs);
            var tickB = axis.MsPosToTickPos(note.endMs);
            var i0 = Math.Max(0, (tickA - gridStartTick) / 5 - 2);
            var i1 = Math.Min(pitches.Length - 1, (tickB - gridStartTick) / 5 + 2);
            double firstValue = double.NaN;
            double lastValue = double.NaN;
            for (var i = i0; i <= i1; i++) {
                var gridMs = axis.TickPosToMsPos(gridStartTick + i * 5);
                if (gridMs > note.positionMs + 1e-6 && gridMs < note.endMs - 1e-6 && float.IsFinite(pitches[i])) {
                    var value = Math.Clamp(pitches[i] * 0.01, 0.0, 200.0);
                    if (double.IsNaN(firstValue)) firstValue = value;
                    lastValue = value;
                    Add(gridMs, value);
                }
            }
            if (double.IsNaN(firstValue)) {
                // A note shorter than one 5-tick pitch-grid interval: its own tone
                // is the only phase-independent value available.
                firstValue = Math.Clamp(note.adjustedTone, 0.0, 200.0);
                lastValue = firstValue;
            }
            result.Insert(0, new[] { note.positionMs - anchorMs, firstValue });
            Add(note.endMs, lastValue);
            if (result.Count < 2) {
                result.Add(new[] { note.endMs - anchorMs, lastValue });
            }
            return result;
        }
    }
}