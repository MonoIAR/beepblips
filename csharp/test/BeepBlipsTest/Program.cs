// Golden-corpus test harness for the C# port. No third-party packages:
// reads csharp/fixtures.json (generated from the JS engine by
// ../generate-fixtures.mjs), runs every case through BeepBlips.Speak and
// deep-compares Plan / cues / sample statistics against the recording.
// Exit code 0 = all green, 1 = any failure.
//
// Usage (from the repository root):
//   dotnet run --project csharp/test/BeepBlipsTest
//   dotnet run --project csharp/test/BeepBlipsTest -- --wav-out out.wav

using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text.Json;

internal static class Program
{
    private static int _asserts;
    private static int _cases;
    private static readonly List<string> Failures = new List<string>();

    private static int Main(string[] args)
    {
        string fixturesPath = FindFixtures(args);
        if (fixturesPath == null)
        {
            Fail("fixtures.json: not found (looked upward for csharp/fixtures.json)");
        }
        else
        {
            RunFixtureCases(fixturesPath);
        }
        RunExtraChecks();

        string wavOut = null;
        for (int i = 0; i + 1 < args.Length; i++)
        {
            if (args[i] == "--wav-out") wavOut = args[i + 1];
        }
        if (wavOut != null)
        {
            try
            {
                Result r = BeepBlips.Speak("Hello! Is this thing on? Really!", new Options { Voice = "reso" });
                File.WriteAllBytes(wavOut, BeepBlips.ToWav(r.Samples, r.SampleRate));
                Console.WriteLine("wrote " + wavOut);
            }
            catch (Exception ex)
            {
                Fail("--wav-out: " + ex.GetType().Name + ": " + ex.Message);
            }
        }

        Console.WriteLine("cases: " + _cases + ", asserts: " + _asserts + ", failures: " + Failures.Count);
        int shown = 0;
        foreach (string f in Failures)
        {
            if (shown++ >= 60)
            {
                Console.WriteLine("... and " + (Failures.Count - shown + 1) + " more");
                break;
            }
            Console.WriteLine("FAIL " + f);
        }
        return Failures.Count == 0 ? 0 : 1;
    }

    // ------------------------------------------------------------ fixtures

    private static void RunFixtureCases(string path)
    {
        using (JsonDocument doc = JsonDocument.Parse(File.ReadAllText(path)))
        {
            JsonElement cases = doc.RootElement.GetProperty("cases");
            int idx = 0;
            foreach (JsonElement c in cases.EnumerateArray())
            {
                idx++;
                _cases++;
                string name = c.TryGetProperty("name", out JsonElement nEl) ? nEl.GetString() : ("case" + idx);
                try
                {
                    RunCase(c, name);
                }
                catch (Exception ex)
                {
                    Fail(name + ": exception " + ex.GetType().Name + ": " + ex.Message);
                }
            }
        }
    }

    private static void RunCase(JsonElement c, string name)
    {
        string text = c.GetProperty("text").GetString();
        Options options = OptionsFromJson(c.GetProperty("options"));
        Result result = BeepBlips.Speak(text, options);

        AssertTrue(result != null, name + ": Speak returned null");
        if (result == null) return;

        // Full plan (from Speak) must match the JS recording.
        Compare(PlanToObj(result.Plan), c.GetProperty("plan"), name + ".plan");

        JsonElement res = c.GetProperty("result");
        AssertEqualInt(result.SampleRate, res.GetProperty("sampleRate").GetInt32(), name + ".sampleRate");
        AssertNear(result.Duration, res.GetProperty("duration").GetDouble(), 1e-6, name + ".duration");

        // Rendered cues carry the absolute midi pitch.
        List<object> actualCues = new List<object>();
        if (result.Cues != null)
        {
            foreach (Cue cue in result.Cues) actualCues.Add(CueToObj(cue));
        }
        Compare(actualCues, res.GetProperty("cues"), name + ".result.cues");

        float[] samples = result.Samples ?? new float[0];
        int expectedLen = res.GetProperty("length").GetInt32();
        AssertEqualInt(samples.Length, expectedLen, name + ".samples.length");
        if (samples.Length != expectedLen) return;

        double peak = 0;
        double sum = 0;
        int bad = 0;
        for (int i = 0; i < samples.Length; i++)
        {
            double v = samples[i];
            if (double.IsNaN(v) || double.IsInfinity(v)) bad++;
            double a = Math.Abs(v);
            if (a > peak) peak = a;
            sum += v * v;
        }
        AssertEqualInt(bad, 0, name + ".samples non-finite count");
        double rms = Math.Sqrt(sum / Math.Max(1, samples.Length));
        AssertNear(peak, res.GetProperty("peak").GetDouble(), 1e-3, name + ".samples.peak");
        AssertNear(rms, res.GetProperty("rms").GetDouble(), 1e-3, name + ".samples.rms");

        int stride = res.GetProperty("stride").GetInt32();
        JsonElement picked = res.GetProperty("samples");
        int k = 0;
        foreach (JsonElement p in picked.EnumerateArray())
        {
            int at = k * stride;
            if (at < samples.Length)
            {
                AssertNear(samples[at], p.GetDouble(), 1e-4, name + ".samples[" + at + "]");
            }
            k++;
        }
        int expectedPicked = samples.Length == 0 ? 0 : (samples.Length + stride - 1) / stride;
        AssertEqualInt(k, expectedPicked, name + ".samples.picked-count");
    }

    private static Options OptionsFromJson(JsonElement el)
    {
        Options o = new Options();
        if (el.ValueKind != JsonValueKind.Object) return o;
        foreach (JsonProperty p in el.EnumerateObject())
        {
            switch (p.Name)
            {
                case "voice": o.Voice = p.Value.GetString(); break;
                case "tempo": o.Tempo = p.Value.GetDouble(); break;
                case "pitch": o.Pitch = p.Value.GetDouble(); break;
                case "mode": o.Mode = p.Value.GetString(); break;
                case "noteMarks": o.NoteMarks = p.Value.GetString(); break;
                case "register": o.Register = p.Value.GetDouble(); break;
                case "language": o.Language = p.Value.GetString(); break;
                case "readNumbers": o.ReadNumbers = p.Value.GetBoolean(); break;
                case "readAcronyms": o.ReadAcronyms = p.Value.GetBoolean(); break;
                case "pauseScale": o.PauseScale = p.Value.GetDouble(); break;
                case "maxDuration": o.MaxDuration = p.Value.GetDouble(); break;
                case "targetDuration": o.TargetDuration = p.Value.GetDouble(); break;
                case "granularity": o.Granularity = p.Value.GetString(); break;
                case "reverb": o.Reverb = p.Value.GetDouble(); break;
                case "sampleRate": o.SampleRate = (int)p.Value.GetDouble(); break;
                case "seed": o.Seed = p.Value.GetInt32(); break;
                case "cues": o.Cues = p.Value.GetBoolean(); break;
                case "normalize":
                    o.Normalize = p.Value.ValueKind == JsonValueKind.True || p.Value.ValueKind == JsonValueKind.False
                        ? (object)p.Value.GetBoolean()
                        : p.Value.GetDouble();
                    break;
                case "contours":
                    {
                        Contours ct = new Contours();
                        foreach (JsonProperty cp in p.Value.EnumerateObject())
                        {
                            switch (cp.Name)
                            {
                                case "decline":
                                    ct.Decline = new double[] { cp.Value[0].GetDouble(), cp.Value[1].GetDouble() };
                                    break;
                                case "comma": ct.Comma = cp.Value.GetDouble(); break;
                                case "question": ct.Question = cp.Value.GetDouble(); break;
                                case "exclaim": ct.Exclaim = cp.Value.GetDouble(); break;
                                case "statement": ct.Statement = cp.Value.GetDouble(); break;
                                case "ellipsis": ct.Ellipsis = cp.Value.GetDouble(); break;
                                case "accent": ct.Accent = cp.Value.GetDouble(); break;
                                case "cjkAccent": ct.CjkAccent = cp.Value.GetDouble(); break;
                            }
                        }
                        o.Contours = ct;
                    }
                    break;
            }
        }
        return o;
    }

    // ------------------------------------------- C# plan -> generic object
    // Presence rules mirror what JSON.stringify produces from the JS plan:
    // optional JS fields that are undefined are absent here too.

    private static Dictionary<string, object> PlanToObj(Plan plan)
    {
        Dictionary<string, object> d = new Dictionary<string, object>();
        if (plan == null) return d;
        d["version"] = plan.Version;
        d["text"] = plan.Text;
        d["mode"] = plan.Mode;
        d["language"] = plan.Language;
        d["granularity"] = plan.Granularity;
        d["tempo"] = plan.Tempo;
        if (plan.Register.HasValue) d["register"] = plan.Register.Value;
        List<object> events = new List<object>();
        if (plan.Events != null) foreach (PlanEvent ev in plan.Events) events.Add(EventToObj(ev));
        d["events"] = events;
        List<object> cues = new List<object>();
        if (plan.Cues != null) foreach (Cue cue in plan.Cues) cues.Add(CueToObj(cue));
        d["cues"] = cues;
        d["duration"] = plan.Duration;
        d["truncated"] = plan.Truncated;
        List<object> warnings = new List<object>();
        if (plan.Warnings != null) foreach (string w in plan.Warnings) warnings.Add(w);
        d["warnings"] = warnings;
        return d;
    }

    private static Dictionary<string, object> EventToObj(PlanEvent ev)
    {
        Dictionary<string, object> d = new Dictionary<string, object>();
        d["kind"] = ev.Kind;
        d["t0"] = ev.T0;
        d["t1"] = ev.T1;
        if (ev.Kind == "syl")
        {
            d["text"] = ev.Text;
            d["wordId"] = ev.WordId;
            List<object> vowels = new List<object>();
            if (ev.Vowels != null) foreach (string v in ev.Vowels) vowels.Add(v);
            d["vowels"] = vowels;
            d["onset"] = OnsetToObj(ev.Onset);
            d["coda"] = ev.Coda;
            List<object> pitch = new List<object>();
            if (ev.Pitch != null) foreach (double v in ev.Pitch) pitch.Add(v);
            d["pitch"] = pitch;
            d["amp"] = ev.Amp.HasValue ? (object)ev.Amp.Value : null;
            d["stress"] = ev.Stress;
            d["tone"] = ev.Tone.HasValue ? (object)ev.Tone.Value : null;
            d["jitter"] = ev.Jitter.HasValue ? (object)ev.Jitter.Value : null;
            d["kindOf"] = ev.KindOf;
            if (ev.Notes != null)
            {
                List<object> notes = new List<object>();
                foreach (int v in ev.Notes) notes.Add(v);
                d["notes"] = notes;
            }
            if (ev.SrcStart.HasValue)
            {
                d["srcStart"] = ev.SrcStart.Value;
                d["srcEnd"] = ev.SrcEnd.HasValue ? (object)ev.SrcEnd.Value : null;
            }
            if (ev.KindOf == "kana")
            {
                if (ev.Moras.HasValue) d["moras"] = ev.Moras.Value;
                if (ev.NasalOnly.HasValue && ev.NasalOnly.Value) d["nasalOnly"] = true;
            }
            d["phraseId"] = ev.PhraseId;
            d["terminal"] = ev.Terminal;
            d["finalSyl"] = ev.FinalSyl;
        }
        else
        {
            d["reason"] = ev.Reason;
            d["after"] = ev.After;
            if (ev.SrcStart.HasValue)
            {
                d["srcStart"] = ev.SrcStart.Value;
                d["srcEnd"] = ev.SrcEnd.HasValue ? (object)ev.SrcEnd.Value : null;
            }
        }
        return d;
    }

    private static Dictionary<string, object> OnsetToObj(Onset onset)
    {
        Dictionary<string, object> d = new Dictionary<string, object>();
        d["type"] = onset == null ? "none" : onset.Type;
        if (onset != null)
        {
            if (onset.Freq.HasValue) d["freq"] = onset.Freq.Value;
            if (onset.Q.HasValue) d["q"] = onset.Q.Value;
            if (onset.Closure.HasValue) d["closure"] = onset.Closure.Value;
            if (onset.Burst.HasValue) d["burst"] = onset.Burst.Value;
            if (onset.Lead.HasValue) d["lead"] = onset.Lead.Value;
        }
        return d;
    }

    private static Dictionary<string, object> CueToObj(Cue cue)
    {
        Dictionary<string, object> d = new Dictionary<string, object>();
        d["i"] = cue.I;
        d["text"] = cue.Text;
        d["t0"] = cue.T0;
        d["t1"] = cue.T1;
        d["pitch"] = cue.Pitch;
        if (cue.Note != null) d["note"] = cue.Note;
        d["vowel"] = cue.Vowel;
        d["onset"] = cue.Onset;
        d["stress"] = cue.Stress;
        d["tone"] = cue.Tone.HasValue ? (object)cue.Tone.Value : null;
        if (cue.SrcStart.HasValue)
        {
            d["srcStart"] = cue.SrcStart.Value;
            d["srcEnd"] = cue.SrcEnd.HasValue ? (object)cue.SrcEnd.Value : null;
        }
        Dictionary<string, object> mouth = new Dictionary<string, object>();
        mouth["open"] = cue.Mouth == null ? 0.0 : cue.Mouth.Open;
        mouth["wide"] = cue.Mouth == null ? 0.0 : cue.Mouth.Wide;
        d["mouth"] = mouth;
        if (cue.Midi.HasValue) d["midi"] = cue.Midi.Value;
        return d;
    }

    // ------------------------------------------------------------- compare

    private static void Compare(object actual, JsonElement expected, string path)
    {
        _asserts++;
        switch (expected.ValueKind)
        {
            case JsonValueKind.Object:
                {
                    Dictionary<string, object> dict = actual as Dictionary<string, object>;
                    if (dict == null)
                    {
                        Fail(path + ": expected object, got " + Describe(actual));
                        return;
                    }
                    HashSet<string> expKeys = new HashSet<string>();
                    foreach (JsonProperty p in expected.EnumerateObject())
                    {
                        expKeys.Add(p.Name);
                        if (!dict.ContainsKey(p.Name))
                        {
                            Fail(path + "." + p.Name + ": missing in C# output");
                        }
                        else
                        {
                            Compare(dict[p.Name], p.Value, path + "." + p.Name);
                        }
                    }
                    foreach (string k in dict.Keys)
                    {
                        if (!expKeys.Contains(k)) Fail(path + "." + k + ": unexpected extra field in C# output");
                    }
                }
                break;
            case JsonValueKind.Array:
                {
                    List<object> list = actual as List<object>;
                    if (list == null)
                    {
                        Fail(path + ": expected array, got " + Describe(actual));
                        return;
                    }
                    int expLen = expected.GetArrayLength();
                    if (list.Count != expLen)
                    {
                        Fail(path + ": length " + list.Count + " != expected " + expLen);
                        return;
                    }
                    int i = 0;
                    foreach (JsonElement item in expected.EnumerateArray())
                    {
                        Compare(list[i], item, path + "[" + i + "]");
                        i++;
                    }
                }
                break;
            case JsonValueKind.String:
                {
                    string exp = expected.GetString();
                    string act = actual as string;
                    if (act == null || act != exp)
                    {
                        Fail(path + ": expected \"" + exp + "\", got " + Describe(actual));
                    }
                }
                break;
            case JsonValueKind.Number:
                {
                    double expD = expected.GetDouble();
                    double actD;
                    if (!TryToDouble(actual, out actD))
                    {
                        Fail(path + ": expected number " + expD + ", got " + Describe(actual));
                        break;
                    }
                    bool integral = expD == Math.Truncate(expD) && actD == Math.Truncate(actD)
                        && Math.Abs(expD) < 9007199254740992.0;
                    if (integral)
                    {
                        if (actD != expD) Fail(path + ": expected " + expD + ", got " + actD);
                    }
                    else if (Math.Abs(actD - expD) > 1e-6)
                    {
                        Fail(path + ": expected ~" + expD + ", got " + actD + " (diff " + Math.Abs(actD - expD) + ")");
                    }
                }
                break;
            case JsonValueKind.True:
            case JsonValueKind.False:
                {
                    bool exp = expected.GetBoolean();
                    if (!(actual is bool) || (bool)actual != exp)
                    {
                        Fail(path + ": expected " + exp + ", got " + Describe(actual));
                    }
                }
                break;
            case JsonValueKind.Null:
                if (actual != null) Fail(path + ": expected null, got " + Describe(actual));
                break;
            default:
                Fail(path + ": unsupported expected JSON kind " + expected.ValueKind);
                break;
        }
    }

    private static bool TryToDouble(object actual, out double value)
    {
        value = 0;
        if (actual is double) { value = (double)actual; return true; }
        if (actual is float) { value = (float)actual; return true; }
        if (actual is int) { value = (int)actual; return true; }
        if (actual is long) { value = (long)actual; return true; }
        if (actual is uint) { value = (uint)actual; return true; }
        return false;
    }

    private static string Describe(object actual)
    {
        if (actual == null) return "null";
        if (actual is string) return "\"" + actual + "\"";
        return Convert.ToString(actual, CultureInfo.InvariantCulture);
    }

    // -------------------------------------------------------- extra checks

    private static void RunExtraChecks()
    {
        Check("hash-known-values", () =>
        {
            AssertEqualUint(BeepBlips.Hash(""), 2166136261u, "hash empty");
            AssertEqualUint(BeepBlips.Hash("a"), 3826002220u, "hash a");
            AssertEqualUint(BeepBlips.Hash("hello"), 1335831723u, "hash hello");
            AssertEqualUint(BeepBlips.Hash("ni3"), 3835934817u, "hash ni3");
            AssertEqualUint(BeepBlips.Hash("😀"), 105948959u, "hash emoji (surrogate pair)");
            AssertEqualUint(BeepBlips.Hash(null), 2166136261u, "hash null == hash empty");
        });

        Check("mouthOf", () =>
        {
            Mouth a = BeepBlips.MouthOf("a");
            AssertNear(a.Open, 1.0, 1e-12, "mouthOf(a).open");
            AssertNear(a.Wide, 0.26666666666666666, 1e-12, "mouthOf(a).wide");
            Mouth u = BeepBlips.MouthOf("no-such-vowel");
            AssertNear(u.Open, a.Open, 0, "mouthOf(unknown) falls back to a (open)");
            AssertNear(u.Wide, a.Wide, 0, "mouthOf(unknown) falls back to a (wide)");
            Mouth n = BeepBlips.MouthOf(null);
            AssertNear(n.Open, a.Open, 0, "mouthOf(null) falls back to a");
        });

        Check("voices-presets", () =>
        {
            string[] expected = { "reso", "warm", "robot", "squeak", "ghost", "giant", "radio", "8bit", "cat", "villain" };
            AssertEqualInt(BeepBlips.Voices.Count, expected.Length, "voice count");
            int i = 0;
            foreach (string key in BeepBlips.Voices.Keys)
            {
                AssertTrue(key == expected[i], "voice[" + i + "] == " + expected[i] + " (got " + key + ")");
                i++;
            }
            AssertNear(BeepBlips.Voices["reso"].Register, 74, 0, "reso register");
            AssertNear(BeepBlips.Voices["reso"].Tempo, 7, 0, "reso tempo");
            AssertNear(BeepBlips.Voices["cat"].Register, 90, 0, "cat register");
            AssertTrue(BeepBlips.Voices["8bit"].Source == "pulse", "8bit source pulse");
            AssertTrue(BeepBlips.Vowels["a"][0] == 800 && BeepBlips.Vowels["a"][1] == 1200, "VOWELS.a");
        });

        Check("defineVoice-merge", () =>
        {
            Voice v = BeepBlips.DefineVoice(new VoiceOverrides
            {
                Register = 60,
                Vibrato = new VibratoOverrides { Depth = 0.02 },
                Contours = new Contours { Question = 7 },
            });
            AssertNear(v.Register, 60, 0, "defineVoice register");
            AssertNear(v.Vibrato.Depth, 0.02, 0, "defineVoice vibrato.depth override");
            AssertNear(v.Vibrato.Rate, 5.6, 0, "defineVoice vibrato.rate preserved");
            AssertNear(v.Vibrato.Onset, 0.09, 0, "defineVoice vibrato.onset preserved");
            AssertTrue(v.Contours.Question.HasValue && v.Contours.Question.Value == 7, "defineVoice contours.question");
            AssertTrue(v.Contours.Comma.HasValue && v.Contours.Comma.Value == 1.2, "defineVoice contours.comma preserved");

            Voice warmBased = BeepBlips.DefineVoice(new VoiceOverrides { Register = 50 }, BeepBlips.Voices["warm"]);
            AssertNear(warmBased.Tempo, 6, 0, "defineVoice(warm) tempo preserved");
            AssertNear(warmBased.Register, 50, 0, "defineVoice(warm) register");

            Voice clone = BeepBlips.DefineVoice(null);
            clone.Register = 10;
            AssertNear(BeepBlips.Voices["reso"].Register, 74, 0, "defineVoice returns a fresh copy");

            AssertThrowsBeep(() => BeepBlips.DefineVoice(new VoiceOverrides { Source = "noise" }), "BEEP_VOICE", "source", "defineVoice bad source");
            AssertThrowsBeep(() => BeepBlips.DefineVoice(new VoiceOverrides { Register = 999 }), "BEEP_VOICE", "register", "defineVoice register range");
            AssertThrowsBeep(() => BeepBlips.DefineVoice(new VoiceOverrides { Vibrato = new VibratoOverrides { Depth = 0.5 } }), "BEEP_VOICE", "vibrato.depth", "defineVoice vibrato depth");
        });

        Check("defineVoice-custom-vowels", () =>
        {
            Voice custom = BeepBlips.DefineVoice(new VoiceOverrides
            {
                Vowels = new Dictionary<string, double[]> { { "a", new double[] { 700, 1300, 2500 } } },
            });
            Result r = BeepBlips.Speak("あ", new Options { Voice = custom });
            double peak = 0;
            int bad = 0;
            foreach (float s in r.Samples) { if (double.IsNaN(s) || double.IsInfinity(s)) bad++; if (Math.Abs(s) > peak) peak = Math.Abs(s); }
            AssertEqualInt(bad, 0, "custom vowels finite");
            AssertTrue(peak > 0, "custom vowels audible peak: " + peak);
            AssertThrowsBeep(() => BeepBlips.DefineVoice(new VoiceOverrides
            {
                Vowels = new Dictionary<string, double[]> { { "a", new double[] { 800 } } },
            }), "BEEP_VOICE", "vowels", "custom vowels length validated");
        });

        Check("analyze-pinyin-direct", () =>
        {
            Plan plan = BeepBlips.Analyze("ni3 hao3");
            AssertTrue(plan.Mode == "pinyin", "analyze auto-detects pinyin");
            AssertTrue(plan.Version == 1, "plan version 1");
            List<PlanEvent> syl = new List<PlanEvent>();
            foreach (PlanEvent ev in plan.Events) if (ev.Kind == "syl") syl.Add(ev);
            AssertEqualInt(syl.Count, 2, "two syllables");
            if (syl.Count == 2)
            {
                AssertTrue(syl[0].Vowels.Count == 1 && syl[0].Vowels[0] == "i", "ni3 vowel i");
                AssertTrue(syl[0].Tone.HasValue && syl[0].Tone.Value == 3, "ni3 tone 3");
                AssertTrue(syl[0].Onset != null && syl[0].Onset.Type == "nasal", "n onset nasal");
                AssertTrue(syl[1].Vowels.Count == 2 && syl[1].Vowels[0] == "a", "hao3 vowels a,u");
            }
        });

        Check("analyze-errors", () =>
        {
            AssertThrowsBeep(() => BeepBlips.Analyze("hi", new Options { Mode = "sing" }), "BEEP_OPTION", "mode", "bad mode");
            AssertThrowsBeep(() => BeepBlips.Analyze("hi", new Options { Tempo = double.NaN }), "BEEP_OPTION", "tempo", "NaN tempo");
            AssertThrowsBeep(() => BeepBlips.Analyze("hi", new Options { Granularity = "word" }), "BEEP_OPTION", "granularity", "bad granularity");
            AssertThrowsBeep(() => BeepBlips.Analyze("hi", new Options { Contours = new Contours { Question = double.NaN } }), "BEEP_CONTOURS", "contours", "NaN contour");
            AssertThrowsBeep(() => BeepBlips.Analyze("hi", new Options { MaxDuration = -1 }), "BEEP_OPTION", "maxDuration", "negative maxDuration");
            AssertThrowsBeep(() => BeepBlips.Analyze("hi", new Options { TargetDuration = 0 }), "BEEP_OPTION", "targetDuration", "zero targetDuration");
            AssertThrowsBeep(() => BeepBlips.Analyze("hi", new Options { Register = 200 }), "BEEP_OPTION", "register", "register range");
        });

        Check("render-errors", () =>
        {
            AssertThrowsBeep(() => BeepBlips.Render(new Plan()), "BEEP_PLAN", "version", "render empty plan");
            AssertThrowsBeep(() => BeepBlips.Render(BeepBlips.Analyze("hi"), new Options { SampleRate = 100 }), "BEEP_SAMPLE_RATE", "sampleRate", "bad sampleRate");
            AssertThrowsBeep(() => BeepBlips.Render(BeepBlips.Analyze("hi"), new Options { Pitch = double.NaN }), "BEEP_PITCH", "pitch", "NaN pitch");
            AssertThrowsBeep(() => BeepBlips.Render(BeepBlips.Analyze("hi"), new Options { Normalize = 2.0 }), "BEEP_NORMALIZE", "normalize", "normalize > 1");
            AssertThrowsBeep(() => BeepBlips.Speak("hi", new Options { Voice = "nobody" }), "BEEP_VOICE", "Unknown voice", "unknown voice");
        });

        Check("render-handwritten-plan", () =>
        {
            Plan plan = new Plan
            {
                Version = 1,
                Text = "a",
                Duration = 0.9,
                Cues = new List<Cue>(),
                Events = new List<PlanEvent>
                {
                    new PlanEvent
                    {
                        Kind = "syl", T0 = 0.05, T1 = 0.85, Text = "a",
                        Vowels = new List<string> { "a" },
                        Pitch = new List<double> { 0, 0 },
                        Amp = 1.0,
                        Onset = new Onset { Type = "none" },
                    },
                },
            };
            Result r = BeepBlips.Render(plan, new Options { Voice = "reso", SampleRate = 44100 });
            AssertEqualInt(r.Samples.Length, (int)Math.Ceiling((0.9 + 0.06) * 44100), "handwritten length");
            double peak = 0;
            int bad = 0;
            foreach (float s in r.Samples) { if (double.IsNaN(s) || double.IsInfinity(s)) bad++; if (Math.Abs(s) > peak) peak = Math.Abs(s); }
            AssertEqualInt(bad, 0, "handwritten finite");
            AssertTrue(peak > 0.05, "handwritten peak audible: " + peak);
        });

        Check("speak-empty-and-cues-off", () =>
        {
            Result empty = BeepBlips.Speak("");
            AssertEqualInt(empty.Samples.Length, 0, "empty samples");
            AssertNear(empty.Duration, 0, 0, "empty duration");
            AssertEqualInt(empty.Cues.Count, 0, "empty cues");

            Result noCues = BeepBlips.Speak("hi", new Options { Cues = false });
            AssertEqualInt(noCues.Cues.Count, 0, "cues:false result cues empty");
            AssertTrue(noCues.Plan.Cues.Count > 0, "plan cues still present");
        });

        Check("determinism-and-seed", () =>
        {
            Result a = BeepBlips.Speak("啊啊啊", new Options { Seed = 1 });
            Result b = BeepBlips.Speak("啊啊啊", new Options { Seed = 1 });
            Result c = BeepBlips.Speak("啊啊啊", new Options { Seed = 2 });
            AssertTrue(SamplesEqual(a.Samples, b.Samples), "same seed identical");
            AssertTrue(!SamplesEqual(a.Samples, c.Samples), "different seed differs");
        });

        Check("analyze-render-equals-speak", () =>
        {
            Plan plan = BeepBlips.Analyze("hello");
            Result rendered = BeepBlips.Render(plan, new Options { Voice = "reso" });
            Result spoken = BeepBlips.Speak("hello", new Options { Voice = "reso" });
            AssertTrue(SamplesEqual(rendered.Samples, spoken.Samples), "render(analyze(x)) == speak(x) for reso");
            AssertTrue(rendered.Plan == null, "render result has no plan");
            AssertTrue(spoken.Plan != null, "speak result carries plan");
        });

        Check("toWav-format", () =>
        {
            float[] samples = new float[] { 0f, 0.5f, -0.5f, 1f, -1f, float.NaN };
            byte[] wav = BeepBlips.ToWav(samples, 22050);
            AssertEqualInt(wav.Length, 44 + 12, "wav length");
            AssertTrue(wav[0] == 'R' && wav[1] == 'I' && wav[2] == 'F' && wav[3] == 'F', "wav RIFF");
            AssertEqualInt(BitConverter.ToInt32(wav, 24), 22050, "wav sampleRate field");
            AssertEqualInt(BitConverter.ToInt32(wav, 28), 44100, "wav byteRate field");
            AssertEqualInt(BitConverter.ToInt16(wav, 34), 16, "wav bits field");
            // JS Math.round: half goes toward +inf (0.5 -> 16384, -0.5 -> -16383)
            AssertEqualInt(BitConverter.ToInt16(wav, 44), 0, "wav s0");
            AssertEqualInt(BitConverter.ToInt16(wav, 46), 16384, "wav s1 half-up");
            AssertEqualInt(BitConverter.ToInt16(wav, 48), -16383, "wav s2 half toward +inf");
            AssertEqualInt(BitConverter.ToInt16(wav, 50), 32767, "wav s3");
            AssertEqualInt(BitConverter.ToInt16(wav, 52), -32767, "wav s4");
            AssertEqualInt(BitConverter.ToInt16(wav, 54), 0, "wav NaN -> silence");
            AssertEqualInt(BeepBlips.ToWav(null, 44100).Length, 44, "wav null samples empty");
            AssertThrowsBeep(() => BeepBlips.ToWav(samples, 0), "BEEP_SAMPLE_RATE", "sampleRate", "wav bad rate");
        });
    }

    private static bool SamplesEqual(float[] a, float[] b)
    {
        if (a.Length != b.Length) return false;
        for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false;
        return true;
    }

    // -------------------------------------------------------------- asserts

    private static void Check(string name, Action body)
    {
        try
        {
            body();
        }
        catch (Exception ex)
        {
            Fail(name + ": unexpected " + ex.GetType().Name + ": " + ex.Message);
        }
    }

    private static void Fail(string message)
    {
        Failures.Add(message);
    }

    private static void AssertTrue(bool cond, string what)
    {
        _asserts++;
        if (!cond) Fail(what);
    }

    private static void AssertEqualInt(int actual, int expected, string what)
    {
        _asserts++;
        if (actual != expected) Fail(what + ": expected " + expected + ", got " + actual);
    }

    private static void AssertEqualUint(uint actual, uint expected, string what)
    {
        _asserts++;
        if (actual != expected) Fail(what + ": expected " + expected + ", got " + actual);
    }

    private static void AssertNear(double actual, double expected, double tol, string what)
    {
        _asserts++;
        if (Math.Abs(actual - expected) > tol)
        {
            Fail(what + ": expected ~" + expected + ", got " + actual + " (tol " + tol + ")");
        }
    }

    private static void AssertThrowsBeep(Action body, string code, string messagePart, string what)
    {
        _asserts++;
        try
        {
            body();
            Fail(what + ": expected BeepException(" + code + "), nothing thrown");
        }
        catch (BeepException ex)
        {
            if (ex.Code != code) Fail(what + ": expected code " + code + ", got " + ex.Code + " (" + ex.Message + ")");
            else if (messagePart != null && !ex.Message.Contains(messagePart)) Fail(what + ": message \"" + ex.Message + "\" does not contain \"" + messagePart + "\"");
        }
        catch (Exception ex)
        {
            Fail(what + ": expected BeepException, got " + ex.GetType().Name + ": " + ex.Message);
        }
    }

    // ---------------------------------------------------------------- paths

    private static string FindFixtures(string[] args)
    {
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i].StartsWith("-")) continue;
            if (File.Exists(args[i])) return args[i];
            break;
        }
        List<string> roots = new List<string>();
        roots.Add(Directory.GetCurrentDirectory());
        roots.Add(AppContext.BaseDirectory);
        foreach (string root in roots)
        {
            string dir = root;
            for (int depth = 0; depth < 12 && dir != null; depth++)
            {
                string a = Path.Combine(dir, "csharp", "fixtures.json");
                if (File.Exists(a)) return a;
                string b = Path.Combine(dir, "fixtures.json");
                if (File.Exists(b)) return b;
                DirectoryInfo parent = Directory.GetParent(dir);
                dir = parent == null ? null : parent.FullName;
            }
        }
        return null;
    }
}
