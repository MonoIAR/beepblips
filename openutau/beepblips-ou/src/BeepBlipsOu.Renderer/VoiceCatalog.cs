using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;

namespace BeepBlipsOu {
    internal sealed class VoiceArticulation {
        public double Consonant { get; set; }
        public double Attack { get; set; }
        public double Release { get; set; }
    }

    internal sealed class VoiceVibrato {
        public double Rate { get; set; }
        public double Depth { get; set; }
        public double Onset { get; set; }
    }

    internal sealed class VoicePreset {
        public double Register { get; set; }
        public double Tempo { get; set; }
        public double FormantScale { get; set; }
        public double Tilt { get; set; }
        public double Breath { get; set; }
        public double Jitter { get; set; }
        public VoiceVibrato Vibrato { get; set; } = new();
        public string Source { get; set; } = "saw";
        public double PulseWidth { get; set; } = 0.3;
        public VoiceArticulation Articulation { get; set; } = new();
        public double Drive { get; set; }
        public double Gain { get; set; }
        public double Reverb { get; set; }
        public Dictionary<string, double[]>? Vowels { get; set; }
    }

    internal sealed record VoiceInfo(string Name, VoicePreset Preset) {
        public bool Reverb => Preset.Reverb > 0;
    }

    /// <summary>Read-only view of the voice presets exported from beepblips-ext.</summary>
    internal static class VoiceCatalog {
        static readonly Lazy<IReadOnlyList<VoiceInfo>> voices = new(Load);

        public static IReadOnlyList<VoiceInfo> Voices => voices.Value;

        public static string? CanonicalName(string? name) {
            foreach (var candidate in Voices) {
                if (!string.IsNullOrEmpty(name)
                        && string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase)) {
                    return candidate.Name;
                }
            }
            return null;
        }

        public static bool TryGet(string? name, out VoicePreset voice) {
            foreach (var candidate in Voices) {
                if (!string.IsNullOrEmpty(name)
                        && string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase)) {
                    voice = candidate.Preset;
                    return true;
                }
            }
            foreach (var candidate in Voices) {
                if (candidate.Name == "reso") {
                    voice = candidate.Preset;
                    return false;
                }
            }
            throw new InvalidOperationException("The embedded voice catalog has no 'reso' preset.");
        }

        static IReadOnlyList<VoiceInfo> Load() {
            using var stream = typeof(VoiceCatalog).Assembly
                .GetManifestResourceStream("BeepBlipsOu.voices.json")
                ?? throw new InvalidOperationException("Embedded voice catalog is missing.");
            using var document = JsonDocument.Parse(stream);
            var presetsElement = document.RootElement.GetProperty("presets");
            var options = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            var presets = JsonSerializer.Deserialize<Dictionary<string, VoicePreset>>(
                presetsElement.GetRawText(), options)
                ?? throw new InvalidOperationException("Embedded voice presets could not be read.");
            var list = new List<VoiceInfo>();
            foreach (var item in document.RootElement.GetProperty("voices").EnumerateArray()) {
                var name = item.GetProperty("name").GetString()
                    ?? throw new InvalidOperationException("Voice catalog entry has no name.");
                if (!presets.TryGetValue(name, out var preset)) {
                    throw new InvalidOperationException($"Voice catalog preset '{name}' is missing.");
                }
                list.Add(new VoiceInfo(name, preset));
            }
            if (list.Count == 0) {
                throw new InvalidOperationException("Embedded voice catalog is empty.");
            }
            return list;
        }
    }
}