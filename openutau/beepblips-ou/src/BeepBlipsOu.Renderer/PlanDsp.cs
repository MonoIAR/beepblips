using System;
using System.Collections.Generic;
using System.Text;
using System.Threading;

namespace BeepBlipsOu {
    /// <summary>
    /// Managed DSP for the Plan v2 events produced by the JS score adapter.
    /// This is a direct port of the beepblips-ext render() loop; the JS engine
    /// remains the behavioural oracle and the JS side still supplies every
    /// phoneme, post-synchronisation gesture and pitch curve.
    /// </summary>
    internal static class PlanDsp {
        const double Tau = Math.PI * 2.0;
        const int SampleRate = 44100;
        const int ControlInterval = 8;

        static readonly Dictionary<string, double[]> BaseVowels = new() {
            ["a"] = new double[] { 800, 1200, 2600 },
            ["e"] = new double[] { 500, 1900, 2550 },
            ["i"] = new double[] { 300, 2300, 3000 },
            ["o"] = new double[] { 500, 900, 2400 },
            ["u"] = new double[] { 340, 750, 2350 },
            ["y"] = new double[] { 300, 1850, 2300 },
            ["ə"] = new double[] { 500, 1500, 2500 },
            ["æ"] = new double[] { 700, 1600, 2600 },
            ["ɛ"] = new double[] { 600, 1900, 2600 },
            ["apical"] = new double[] { 420, 1350, 2700 },
        };

        public static float[] Render(
                DspPlan plan,
                VoicePreset voice,
                bool normalize,
                int seed,
                CancellationToken cancellation = default) {
            if (plan == null) throw new ArgumentNullException(nameof(plan));
            cancellation.ThrowIfCancellationRequested();
            var sr = SampleRate;
            var events = plan.Events;
            if (!(plan.Duration > 0)) return Array.Empty<float>();

            var register = plan.Register ?? voice.Register;
            var reverbMix = ClampFinite(voice.Reverb, 0, 1);
            if (double.IsNaN(reverbMix)) reverbMix = 0;
            var release = Math.Max(0.005, voice.Articulation.Release);
            var attack = Math.Max(0.002, voice.Articulation.Attack);
            var tail = 0.06 + (reverbMix > 0 ? 1.2 : 0);
            var length = Math.Max(1, (int)Math.Ceiling((plan.Duration + tail) * sr));
            var samples = new float[length];
            if (events.Count == 0) return samples;

            var absorbedBefore = new double[events.Count];
            for (var i = 1; i < events.Count; i++) {
                var current = events[i];
                if (current.Kind != "syl") continue;
                var previous = events[i - 1];
                if (previous.Kind == "pause" && previous.Absorbed == true) {
                    absorbedBefore[i] = previous.T1 - previous.T0;
                }
            }

            var vowels = new Dictionary<string, double[]>(BaseVowels);
            if (voice.Vowels != null) {
                foreach (var pair in voice.Vowels) vowels[pair.Key] = pair.Value;
            }

            var osc = new PhaseOsc(voice.Source, sr, voice.PulseWidth);
            var tiltA = new OnePole(sr, 3200 - 1600 * voice.Tilt);
            var tiltB = new OnePole(sr, 3200 - 1600 * voice.Tilt);
            var bands = new[] { new Svf(sr), new Svf(sr), new Svf(sr) };
            var noiseBand = new Svf(sr);
            noiseBand.Set(3000, 2);
            var rnd = new Mulberry32(Fnv1a(plan.Text ?? string.Empty) ^ unchecked((uint)seed));
            var qs = new[] { 3.2, 4.5, 6.0 };
            var fcState = new[] { 500.0, 1500.0, 2500.0 };
            var glideCoef = 1 - Math.Exp(-ControlInterval / (0.012 * sr));
            var target = new double[3];

            var formantScale = voice.FormantScale;
            var hasVibrato = voice.Vibrato.Rate > 0 && voice.Vibrato.Depth > 0;
            var phraseStart = new Dictionary<int, double>();
            foreach (var e in events) {
                if (e.Kind == "syl" && !phraseStart.ContainsKey(e.PhraseId)) {
                    phraseStart[e.PhraseId] = e.T0;
                }
            }

            for (var index = 0; index < events.Count; index++) {
                cancellation.ThrowIfCancellationRequested();
                var ev = events[index];
                if (ev.Kind != "syl") continue;
                var dur = ev.T1 - ev.T0;
                if (!(dur > 0)) continue;
                var absorbed = absorbedBefore[index];
                var start = (int)Math.Floor((ev.T0 - absorbed) * sr + 0.5);
                var next = index + 1 < events.Count ? events[index + 1] : null;
                var tieOut = next != null && next.Kind == "syl" && next.Tie == true
                    && Math.Abs(next.T0 - ev.T1) < 1e-9;
                var prevEvent = index > 0 ? events[index - 1] : null;
                var tieIn = ev.Tie == true && prevEvent != null && prevEvent.Kind == "syl"
                    && Math.Abs(prevEvent.T1 - ev.T0) < 1e-9;
                var releaseSpan = tieOut ? 0 : release;
                var count = (int)Math.Ceiling((dur + absorbed + releaseSpan) * sr);
                var jitter = (ev.Jitter ?? 0) * voice.Jitter;
                if (!phraseStart.TryGetValue(ev.PhraseId, out var pStart)) pStart = ev.T0;
                var onset = ev.Onset ?? new DspOnset { Type = "none" };
                var glideSec = ev.Glide.HasValue && double.IsFinite(ev.Glide.Value) ? ev.Glide.Value : 0;
                double? prevPitch = glideSec > 0 ? LastPitchOf(events, index) : null;
                var nasalOnly = ev.NasalOnly == true;
                var baseLead = nasalOnly ? 0 : Math.Min(OnsetLead(onset), dur * 0.45);
                var lead = baseLead + absorbed;
                var amp = (ev.Amp ?? 1) * voice.Gain;
                var devoiced = ev.Phonemes?.Devoiced == true;
                var vibratoScale = devoiced ? 0 : 1;
                var nasal = onset.Nasal;
                var locus = onset.Locus;
                var noiseFreq = onset.Freq ?? 3200;
                var noiseQ = onset.Q ?? 2;
                var burstFreq = onset.BurstFreq ?? noiseFreq;

                for (var i = 0; i < count; i++) {
                    if ((i & 0x3fff) == 0) cancellation.ThrowIfCancellationRequested();
                    var idx = start + i;
                    if (idx >= length) break;
                    if (idx < 0) continue;
                    var x = (double)i / sr;
                    var tx = x - absorbed;
                    var p = Clamp(tx / dur, 0, 1);
                    var rel = PitchAt(ev, p);
                    if (prevPitch.HasValue && tx < glideSec) {
                        rel = Lerp(prevPitch.Value, rel, Clamp(Math.Max(0, tx) / glideSec, 0, 1));
                    }
                    var vib = 0.0;
                    if (hasVibrato) {
                        var at = ev.T0 + Math.Max(0, tx);
                        var ramp = Clamp((at - pStart - voice.Vibrato.Onset) / 0.15, 0, 1);
                        vib = Math.Sin(Tau * voice.Vibrato.Rate * at) * voice.Vibrato.Depth * ramp * vibratoScale;
                    }
                    var f = Clamp(Mtof(register + rel + jitter) * (1 + vib), 20, sr * 0.45);

                    var gate = 1.0;
                    var noiseAmp = 0.0;
                    var burstPhase = false;
                    var inOnset = lead > 0 && tx < lead;
                    var u = lead > 0 ? Clamp(tx / lead, 0, 1) : 1.0;
                    if (inOnset) {
                        var type = onset.Type ?? "none";
                        var closure = Math.Min(onset.Closure ?? 0, lead * 0.6);
                        if (type == "stop") {
                            if (tx < closure) {
                                gate = 0;
                            } else {
                                var span = Math.Max(1e-4, lead - closure);
                                var b = Clamp((tx - closure) / span, 0, 1);
                                burstPhase = tx - closure < 0.008;
                                gate = Clamp(b / 0.85, 0, 1);
                                var oneMinus = 1 - b;
                                noiseAmp = (onset.Burst ?? 0.55) * Math.Pow(oneMinus, 2);
                            }
                        } else if (type == "affricate") {
                            if (tx < closure) {
                                gate = 0;
                            } else {
                                var after = tx - closure;
                                burstPhase = after < 0.008;
                                var span = Math.Max(1e-4, lead - closure - 0.008);
                                var b = Clamp((after - 0.008) / span, 0, 1);
                                gate = Clamp(b / 0.85, 0, 1);
                                noiseAmp = (onset.Burst ?? 0.5)
                                    * (burstPhase ? 1 : Math.Pow(1 - b, 1.2));
                            }
                        } else if (type == "fric") {
                            gate = Clamp((u - 0.45) / 0.55, 0, 1);
                            noiseAmp = (onset.Burst ?? 0.45) * (1 - 0.35 * u);
                        } else if (type == "nasal") {
                            gate = 0.55;
                        } else if (type == "tap") {
                            var close = Math.Min(onset.Closure ?? 0.02, lead * 0.7);
                            if (tx < close) {
                                gate = 0;
                            } else {
                                var span = Math.Max(1e-4, lead - close);
                                var b = Clamp((tx - close) / span, 0, 1);
                                gate = Clamp(b / 0.7, 0, 1);
                                noiseAmp = (onset.Burst ?? 0.5) * Math.Pow(1 - b, 2);
                            }
                        } else if (type == "glide") {
                            gate = Clamp(u / 0.5, 0.25, 1);
                        }
                    }

                    if (i % ControlInterval == 0) {
                        VowelTargets(ev, p, vowels, target);
                        var f0 = target[0];
                        var f1 = target[1];
                        var f2 = target[2];
                        if (nasal != null && nasal.Length >= 3 && (nasalOnly || inOnset)) {
                            var w = nasalOnly ? 0 : Clamp(u * u, 0, 1);
                            f0 = Lerp(nasal[0], f0, w);
                            f1 = Lerp(nasal[1], f1, w);
                            f2 = Lerp(nasal[2], f2, w);
                        } else if (locus != null && locus.Length >= 2 && inOnset) {
                            f1 = Lerp(locus[0], f1, u);
                            f2 = Lerp(locus[1], f2, u);
                        }
                        target[0] = f0;
                        target[1] = f1;
                        target[2] = f2;
                        for (var k = 0; k < 3; k++) {
                            var limit = sr * 0.45;
                            var want = Clamp(target[k] * formantScale, 20, limit);
                            fcState[k] += (want - fcState[k]) * glideCoef;
                            bands[k].Set(fcState[k], qs[k]);
                        }
                        if (noiseAmp > 0) {
                            noiseBand.Set(Clamp(burstPhase ? burstFreq : noiseFreq, 100, sr * 0.45), noiseQ);
                        }
                    }

                    var raw = osc.Next(f);
                    var tilted = tiltB.Next(tiltA.Next(raw));
                    var noiseSrc = rnd.Next() * 2 - 1;
                    var src = devoiced ? noiseSrc : Lerp(raw, tilted, voice.Tilt) + noiseSrc * voice.Breath;
                    var shaped = bands[0].Bp(src) / qs[0]
                        + (0.9 * bands[1].Bp(src)) / qs[1]
                        + (0.55 * bands[2].Bp(src)) / qs[2];
                    var head = tieIn ? 1 : Clamp(tx / attack, 0, 1);
                    var tailEnv = releaseSpan > 0 ? Clamp((dur + releaseSpan - tx) / releaseSpan, 0, 1) : 1;
                    var env = Math.Min(head, tailEnv);
                    var sig = shaped * env * gate * amp * (devoiced ? 0.35 : 1);
                    if (noiseAmp > 0) {
                        var burstEnv = Clamp(x / 0.002, 0, 1);
                        sig += noiseBand.Bp(rnd.Next() * 2 - 1) * noiseAmp
                            * voice.Articulation.Consonant * burstEnv * amp * 0.8;
                    }
                    samples[idx] += (float)sig;
                }
            }

            for (var i = 0; i < length; i++) {
                samples[i] = (float)Math.Tanh(samples[i] * voice.Drive);
            }
            if (reverbMix > 0) AddReverb(samples, sr, reverbMix);
            DcBlock(samples);

            var normalizeTarget = normalize ? 0.98 : 0.0;
            if (normalizeTarget > 0) {
                var peak = 0.0;
                for (var i = 0; i < length; i++) {
                    var v = Math.Abs(samples[i]);
                    if (v > peak) peak = v;
                }
                if (peak > 0) {
                    var scale = normalizeTarget / peak;
                    for (var i = 0; i < length; i++) samples[i] *= (float)scale;
                }
            }
            for (var i = 0; i < length; i++) {
                var v = samples[i];
                samples[i] = v < -1 ? -1 : v > 1 ? 1 : v;
            }
            cancellation.ThrowIfCancellationRequested();
            return samples;
        }

        static double OnsetLead(DspOnset onset) {
            if (onset.Lead.HasValue) return onset.Lead.Value;
            return (onset.Type ?? "none") switch {
                "stop" => 0.03,
                "fric" => 0.05,
                "nasal" => 0.032,
                "liquid" => 0.036,
                _ => 0,
            };
        }

        static double? LastPitchOf(List<DspEvent> events, int index) {
            for (var i = index - 1; i >= 0; i--) {
                var ev = events[i];
                if (ev.Kind == "syl") return PitchAt(ev, 1);
                if (ev.Kind == "pause" || ev.Kind == "rest") break;
            }
            return null;
        }

        static double PitchAt(DspEvent ev, double p) {
            if (ev.PitchCurve != null && ev.PitchCurve.Count > 0) {
                return SampleCurve(ev.PitchCurve, p);
            }
            if (ev.Pitch != null && ev.Pitch.Count > 0) {
                if (ev.Pitch.Count == 1) return ev.Pitch[0];
                var x = Clamp(p, 0, 1) * (ev.Pitch.Count - 1);
                var i0 = Math.Min(ev.Pitch.Count - 2, (int)Math.Floor(x));
                return Lerp(ev.Pitch[i0], ev.Pitch[i0 + 1], x - i0);
            }
            return 0;
        }

        static double SampleCurve(List<double[]> curve, double p) {
            if (curve.Count == 0) return 0;
            if (p <= curve[0][0]) return curve[0][1];
            var last = curve[curve.Count - 1];
            if (p >= last[0]) return last[1];
            for (var i = 1; i < curve.Count; i++) {
                var p1 = curve[i][0];
                if (p > p1) continue;
                var p0 = curve[i - 1][0];
                var v0 = curve[i - 1][1];
                var v1 = curve[i][1];
                var span = p1 - p0;
                return v0 + (v1 - v0) * ((p - p0) / (span != 0 ? span : 1));
            }
            return last[1];
        }

        static void VowelTargets(DspEvent ev, double p, Dictionary<string, double[]> table, double[] output) {
            var list = ev.Vowels != null && ev.Vowels.Count > 0 ? ev.Vowels : new List<string> { "a" };
            if (list.Count == 1) {
                var f = LookupVowel(table, list[0]);
                output[0] = f[0];
                output[1] = f[1];
                output[2] = f[2];
                return;
            }
            var reach = list.Count >= 3 ? 0.85 : 0.6;
            var q = Clamp(p / reach, 0, 1) * (list.Count - 1);
            var i0 = Math.Min(list.Count - 2, (int)Math.Floor(q));
            var w = q - i0;
            var a = LookupVowel(table, list[i0]);
            var b = LookupVowel(table, list[i0 + 1]);
            for (var k = 0; k < 3; k++) output[k] = Lerp(a[k], b[k], w);
        }

        static double[] LookupVowel(Dictionary<string, double[]> table, string? name) {
            if (!string.IsNullOrEmpty(name) && table.TryGetValue(name, out var found)) return found;
            return table["a"];
        }

        static void AddReverb(float[] buf, int sr, double mix) {
            double[] combMs = { 29.7, 37.1, 41.1, 43.7 };
            var combs = new float[4][];
            var combIndex = new int[4];
            for (var c = 0; c < 4; c++) {
                combs[c] = new float[Math.Max(1, (int)Math.Floor(combMs[c] / 1000.0 * sr + 0.5))];
            }
            double[] apMs = { 5.0, 1.7 };
            var aps = new float[2][];
            var apIndex = new int[2];
            for (var a = 0; a < 2; a++) {
                aps[a] = new float[Math.Max(1, (int)Math.Floor(apMs[a] / 1000.0 * sr + 0.5))];
            }
            const double feedback = 0.78;
            const double apGain = 0.7;
            for (var n = 0; n < buf.Length; n++) {
                var x = (double)buf[n];
                var wet = 0.0;
                for (var c = 0; c < 4; c++) {
                    var ci = combIndex[c];
                    var y = combs[c][ci];
                    combs[c][ci] = (float)(x + y * feedback);
                    ci++;
                    if (ci == combs[c].Length) ci = 0;
                    combIndex[c] = ci;
                    wet += y;
                }
                wet *= 0.25;
                for (var a = 0; a < 2; a++) {
                    var ai = apIndex[a];
                    var y = aps[a][ai];
                    var v = -apGain * wet + y;
                    aps[a][ai] = (float)(wet + apGain * v);
                    ai++;
                    if (ai == aps[a].Length) ai = 0;
                    apIndex[a] = ai;
                    wet = v;
                }
                buf[n] = (float)(x * (1 - mix * 0.6) + wet * mix * 0.6);
            }
        }

        static void DcBlock(float[] buf) {
            double x1 = 0, y1 = 0;
            for (var i = 0; i < buf.Length; i++) {
                var x = (double)buf[i];
                var y = x - x1 + 0.995 * y1;
                x1 = x;
                y1 = y;
                buf[i] = (float)y;
            }
        }

        static uint Fnv1a(string text) {
            var h = 2166136261u;
            foreach (var rune in text.EnumerateRunes()) {
                unchecked {
                    h = (h ^ (uint)rune.Value) * 16777619u;
                }
            }
            return h;
        }

        static double Mtof(double midi) => 440 * Math.Pow(2, (midi - 69) / 12);

        static double Clamp(double x, double lo, double hi) => x < lo ? lo : x > hi ? hi : x;

        static double ClampFinite(double x, double lo, double hi) => double.IsNaN(x) ? lo : Clamp(x, lo, hi);

        static double Lerp(double a, double b, double t) => a + (b - a) * t;

        sealed class PhaseOsc {
            readonly bool pulse;
            readonly int sr;
            readonly double width;
            double phase;

            public PhaseOsc(string? kind, int sr, double width) {
                pulse = kind == "pulse";
                this.sr = sr;
                this.width = Clamp(width, 0.05, 0.95);
            }

            static double SawAt(double ph, double dt) {
                var v = 2 * ph - 1;
                if (ph < dt) {
                    var t = ph / dt;
                    v -= t + t - t * t - 1;
                } else if (ph > 1 - dt) {
                    var t = (ph - 1) / dt;
                    v -= t * t + t + t + 1;
                }
                return v;
            }

            public double Next(double f) {
                var dt = f / sr;
                phase += dt;
                if (phase >= 1) phase -= 1;
                if (!pulse) return SawAt(phase, dt);
                var shifted = phase + 1 - width;
                return 0.5 * (SawAt(phase, dt) - SawAt(shifted >= 1 ? shifted - 1 : shifted, dt));
            }
        }

        sealed class OnePole {
            readonly double k;
            double y;

            public OnePole(int sr, double fc) {
                k = 1 - Math.Exp((-Tau * Clamp(fc, 20, sr * 0.45)) / sr);
            }

            public double Next(double x) {
                y += (x - y) * k;
                return y;
            }
        }

        sealed class Svf {
            readonly int sr;
            double ic1, ic2, a1, a2, a3;

            public Svf(int sr) {
                this.sr = sr;
            }

            public void Set(double fc, double q) {
                var g = Math.Tan(Math.PI * Clamp(fc, 10, sr * 0.45) / sr);
                var k = 1 / Math.Max(0.1, q);
                a1 = 1 / (1 + g * (g + k));
                a2 = g * a1;
                a3 = g * a2;
            }

            public double Bp(double x) {
                var v3 = x - ic2;
                var v1 = a1 * ic1 + a2 * v3;
                var v2 = ic2 + a2 * ic1 + a3 * v3;
                ic1 = 2 * v1 - ic1;
                ic2 = 2 * v2 - ic2;
                return v1;
            }
        }

        sealed class Mulberry32 {
            uint state;

            public Mulberry32(uint seed) {
                state = seed;
            }

            public double Next() {
                unchecked {
                    state += 0x6d2b79f5u;
                    var t = state;
                    t = (t ^ (t >> 15)) * (1u | t);
                    t = (t + ((t ^ (t >> 7)) * (61u | t))) ^ t;
                    return ((t ^ (t >> 14)) >> 0) / 4294967296.0;
                }
            }
        }
    }
}