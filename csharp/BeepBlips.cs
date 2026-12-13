// BeepBlips.cs — single-file C# port of packages/beepblips/beepblips.js.
//
// A sawtooth through three formant filters, one blip per syllable,
// punctuation drives the intonation, and the same character always
// sounds the same. Drop this file into a Unity project (or any .NET
// project) and call BeepBlips.Speak(...). The core has no Unity or
// third-party dependencies: C# 9 syntax, .NET Standard 2.1 APIs only.
// A Unity-only SpeakClip() adapter sits at the end of the BeepBlips
// class behind #if UNITY_5_3_OR_NEWER and is inert outside Unity.
//
// Behaviour mirrors the JS engine exactly (plan fixtures in
// fixtures.json are generated from it). Errors are BeepExceptions
// carrying a stable Code (BEEP_VOICE, BEEP_OPTION, ...) like the JS
// TypeError codes; branch on Code, not on the message text.
//
// (c) 2026 MIAR STAFF, beepblips contributors. MIT licence.

using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Globalization;
using System.Text;

// ---------------------------------------------------------------- errors

/// <summary>Engine error with a stable machine-readable Code.</summary>
public class BeepException : ArgumentException
{
    public string Code { get; private set; }
    public BeepException(string code, string message) : base(message) { Code = code; }
}

// ------------------------------------------------------------ public data

/// <summary>Vowel mouth shape for lip-sync: jaw opening / spread, 0..1.</summary>
public class Mouth
{
    public double Open;
    public double Wide;
    public Mouth() { }
    public Mouth(double open, double wide) { Open = open; Wide = wide; }
}

public class Vibrato
{
    public double Rate;
    public double Depth;
    public double Onset;
}

public class Articulation
{
    public double Consonant;
    public double Attack;
    public double Release;
}

public class VibratoOverrides
{
    public double? Rate;
    public double? Depth;
    public double? Onset;
}

public class ArticulationOverrides
{
    public double? Consonant;
    public double? Attack;
    public double? Release;
}

/// <summary>
/// Intonation constants (relative semitones). Fields left null mean
/// "not set": in an Options/override they keep the base value, in a
/// resolved Voice they are always filled in.
/// </summary>
public class Contours
{
    public double[] Decline;
    public double? Comma;
    public double? Question;
    public double? Exclaim;
    public double? Statement;
    public double? Ellipsis;
    public double? Accent;
    public double? CjkAccent;
}

/// <summary>
/// A complete voice: register pitch, tempo, formants, vibrato and the
/// rest of the timbre. Build custom voices with BeepBlips.DefineVoice
/// (or take a preset from BeepBlips.Voices) rather than setting fields
/// by hand, so unset fields are not silently zero.
/// </summary>
public class Voice
{
    public double Register;
    public double Tempo;
    public double FormantScale;
    public double Tilt;
    public double Breath;
    public double Jitter;
    public Vibrato Vibrato;
    public string Source;
    public double PulseWidth;
    public Articulation Articulation;
    public double Drive;
    public double Gain;
    public double Reverb;
    public Contours Contours;
    public Dictionary<string, double[]> Vowels;
}

/// <summary>Partial voice override; null fields keep the base value.</summary>
public class VoiceOverrides
{
    public double? Register;
    public double? Tempo;
    public double? FormantScale;
    public double? Tilt;
    public double? Breath;
    public double? Jitter;
    public VibratoOverrides Vibrato;
    public string Source;
    public double? PulseWidth;
    public ArticulationOverrides Articulation;
    public double? Drive;
    public double? Gain;
    public double? Reverb;
    public Contours Contours;
    public Dictionary<string, double[]> Vowels;
}

/// <summary>
/// Consonant gesture on a syllable event. Optional fields are null when
/// the gesture type does not carry them (mirrors the JS plan objects).
/// </summary>
public class Onset
{
    public string Type = "none";
    public double? Freq;
    public double? Q;
    public double? Closure;
    public double? Burst;
    public double? Lead;
}

/// <summary>
/// One event in a Plan. Kind "syl" uses the syllable fields, Kind
/// "pause" uses Reason/After (and the source span for kana sokuon).
/// As in JS, a hand-written plan may omit fields; Render falls back to
/// defaults (vowels "a", amp 1, no onset).
/// </summary>
public class PlanEvent
{
    public string Kind;
    public double T0;
    public double T1;
    // syllable fields
    public string Text;
    public int WordId;
    public List<string> Vowels;
    public Onset Onset;
    public string Coda;
    public List<double> Pitch;
    public double? Amp;
    public int Stress;
    public int? Tone;
    public double? Jitter;
    public string KindOf;
    public List<int> Notes;
    public int? SrcStart;
    public int? SrcEnd;
    public int? Moras;
    public bool? NasalOnly;
    public int PhraseId;
    public bool Terminal;
    public bool FinalSyl;
    // pause fields
    public string Reason;
    public string After;
}

/// <summary>One syllable on the animation timeline, as in plan cues.</summary>
public class Cue
{
    public int I;
    public string Text;
    public double T0;
    public double T1;
    public double Pitch;
    public string Note;
    public string Vowel;
    public string Onset;
    public int Stress;
    public int? Tone;
    public int? SrcStart;
    public int? SrcEnd;
    public Mouth Mouth;
    public double? Midi;
}

/// <summary>The score produced by Analyze: events plus cues, no audio.</summary>
public class Plan
{
    public int Version;
    public string Text;
    public string Mode;
    public string Language;
    public string Granularity;
    public double Tempo;
    public double? Register;
    public List<PlanEvent> Events;
    public List<Cue> Cues;
    public double Duration;
    public bool Truncated;
    public List<string> Warnings;
}

/// <summary>
/// Speak/Render output. Plan is set only by Speak (null for Render),
/// exactly like the JS result objects.
/// </summary>
public class Result
{
    public float[] Samples;
    public int SampleRate;
    public double Duration;
    public List<Cue> Cues;
    public Plan Plan;
}

/// <summary>
/// Every engine option in one place. Null means "use the default"
/// (usually the voice's own value), matching the JS option semantics:
/// Voice is a preset name (string) or a Voice object; Normalize is
/// false/true or a target peak number, as in JS.
/// </summary>
public class Options
{
    public object Voice;
    public double? Tempo;
    public double? Pitch;
    public string Mode;
    public string NoteMarks;
    public double? Register;
    public string Language;
    public bool? ReadNumbers;
    public bool? ReadAcronyms;
    public double? PauseScale;
    public double? MaxDuration;
    public double? TargetDuration;
    public string Granularity;
    public Contours Contours;
    public double? Reverb;
    public int? SampleRate;
    public int? Seed;
    public bool? Cues;
    public object Normalize;
}

// ================================================================== engine

public static class BeepBlips
{
    // ---------------------------------------------------- presets & tables

    private static readonly string[] VoiceKeys =
        { "reso", "warm", "robot", "squeak", "ghost", "giant", "radio", "8bit", "cat", "villain" };

    private static readonly Dictionary<string, Voice> Presets = BuildVoices();
    private static readonly IReadOnlyDictionary<string, Voice> PresetsView =
        new ReadOnlyDictionary<string, Voice>(Presets);
    private static readonly Dictionary<string, double[]> VowelTable = BuildVowelTable();
    private static readonly IReadOnlyDictionary<string, double[]> VowelView =
        new ReadOnlyDictionary<string, double[]>(VowelTable);

    /// <summary>Preset voices by name. Treat as read-only (frozen in JS).</summary>
    public static IReadOnlyDictionary<string, Voice> Voices { get { return PresetsView; } }

    /// <summary>Built-in vowel formant table (three Hz values per vowel).</summary>
    public static IReadOnlyDictionary<string, double[]> Vowels { get { return VowelView; } }

    private static Contours MakeContours(double d0, double d1, double comma, double question,
        double exclaim, double statement, double ellipsis, double accent, double cjkAccent)
    {
        return new Contours
        {
            Decline = new double[] { d0, d1 },
            Comma = comma,
            Question = question,
            Exclaim = exclaim,
            Statement = statement,
            Ellipsis = ellipsis,
            Accent = accent,
            CjkAccent = cjkAccent,
        };
    }

    private static Vibrato Vib(double rate, double depth, double onset)
    {
        return new Vibrato { Rate = rate, Depth = depth, Onset = onset };
    }

    private static Articulation Art(double consonant, double attack, double release)
    {
        return new Articulation { Consonant = consonant, Attack = attack, Release = release };
    }

    private static Dictionary<string, Voice> BuildVoices()
    {
        Dictionary<string, Voice> v = new Dictionary<string, Voice>();
        v["reso"] = new Voice
        {
            Register = 74, Tempo = 7, FormantScale = 1.18, Tilt = 0.45, Breath = 0.05, Jitter = 0.1,
            Vibrato = Vib(5.6, 0.009, 0.09), Source = "saw", PulseWidth = 0.3,
            Articulation = Art(1, 0.006, 0.026), Drive = 2, Gain = 0.45, Reverb = 0,
            Contours = MakeContours(1.0, -1.5, 1.2, 5, 1.5, -2.5, -4.5, 1.5, 1.0),
        };
        v["warm"] = new Voice
        {
            Register = 57, Tempo = 6, FormantScale = 0.94, Tilt = 0.62, Breath = 0.09, Jitter = 0.12,
            Vibrato = Vib(5, 0.012, 0.1), Source = "saw", PulseWidth = 0.3,
            Articulation = Art(0.85, 0.008, 0.04), Drive = 1.7, Gain = 0.6, Reverb = 0,
            Contours = MakeContours(0.6, -2.2, 0.8, 4, 1, -3, -5, 1.2, 0.8),
        };
        v["robot"] = new Voice
        {
            Register = 62, Tempo = 7.6, FormantScale = 1.05, Tilt = 0.22, Breath = 0.01, Jitter = 0,
            Vibrato = Vib(6, 0, 1), Source = "pulse", PulseWidth = 0.22,
            Articulation = Art(1.15, 0.003, 0.02), Drive = 2.6, Gain = 0.42, Reverb = 0,
            Contours = MakeContours(0.4, -0.6, 0.4, 3, 0.8, -1.2, -2, 0.8, 0.4),
        };
        v["squeak"] = new Voice
        {
            Register = 84, Tempo = 8.4, FormantScale = 1.32, Tilt = 0.35, Breath = 0.04, Jitter = 0.14,
            Vibrato = Vib(6.4, 0.012, 0.06), Source = "saw", PulseWidth = 0.3,
            Articulation = Art(1.1, 0.005, 0.022), Drive = 1.9, Gain = 0.45, Reverb = 0,
            Contours = MakeContours(1.2, -1.8, 1.5, 6, 2, -3, -5, 1.8, 1.3),
        };
        v["ghost"] = new Voice
        {
            Register = 55, Tempo = 5.2, FormantScale = 0.86, Tilt = 0.8, Breath = 0.32, Jitter = 0.5,
            Vibrato = Vib(3.1, 0.035, 0.25), Source = "saw", PulseWidth = 0.3,
            Articulation = Art(0.7, 0.02, 0.12), Drive = 1.4, Gain = 0.55, Reverb = 0.35,
            Contours = MakeContours(0.8, -2.8, 0.6, 2.5, 0.8, -3.5, -6, 1, 0.5),
        };
        v["giant"] = new Voice
        {
            Register = 38, Tempo = 4.4, FormantScale = 0.72, Tilt = 0.7, Breath = 0.06, Jitter = 0.05,
            Vibrato = Vib(4.2, 0.02, 0.12), Source = "saw", PulseWidth = 0.3,
            Articulation = Art(1.2, 0.01, 0.05), Drive = 2.4, Gain = 0.62, Reverb = 0.1,
            Contours = MakeContours(0.5, -2.5, 0.7, 3, 1.2, -3.5, -5, 1.4, 0.9),
        };
        v["radio"] = new Voice
        {
            Register = 60, Tempo = 7.8, FormantScale = 0.92, Tilt = 0.15, Breath = 0.02, Jitter = 0,
            Vibrato = Vib(0, 0, 0), Source = "pulse", PulseWidth = 0.5,
            Articulation = Art(1.3, 0.002, 0.015), Drive = 6, Gain = 0.35, Reverb = 0.05,
            Contours = MakeContours(0.3, -0.8, 0.3, 2, 0.6, -1.5, -2.5, 0.6, 0.3),
        };
        v["8bit"] = new Voice
        {
            Register = 72, Tempo = 9, FormantScale = 1.1, Tilt = 0.08, Breath = 0, Jitter = 0,
            Vibrato = Vib(0, 0, 0), Source = "pulse", PulseWidth = 0.5,
            Articulation = Art(1.4, 0.002, 0.012), Drive = 3, Gain = 0.38, Reverb = 0,
            Contours = MakeContours(0.2, -0.9, 0.5, 3.5, 1, -1.8, -3, 1, 0.5),
        };
        v["cat"] = new Voice
        {
            Register = 90, Tempo = 10.5, FormantScale = 1.42, Tilt = 0.3, Breath = 0.06, Jitter = 0.2,
            Vibrato = Vib(7.5, 0.02, 0.04), Source = "saw", PulseWidth = 0.3,
            Articulation = Art(1.05, 0.004, 0.018), Drive = 1.8, Gain = 0.34, Reverb = 0,
            Contours = MakeContours(1.4, -1.2, 1.8, 7, 2.2, -2.2, -4, 2, 1.5),
        };
        v["villain"] = new Voice
        {
            Register = 46, Tempo = 5.6, FormantScale = 0.8, Tilt = 0.55, Breath = 0.12, Jitter = 0.18,
            Vibrato = Vib(4, 0.025, 0.2), Source = "saw", PulseWidth = 0.3,
            Articulation = Art(1.1, 0.008, 0.06), Drive = 3.2, Gain = 0.5, Reverb = 0.15,
            Contours = MakeContours(0.9, -3, 1, 4.5, 1.8, -3.5, -6, 1.6, 1),
        };
        return v;
    }

    private static Dictionary<string, double[]> BuildVowelTable()
    {
        Dictionary<string, double[]> t = new Dictionary<string, double[]>();
        t["a"] = new double[] { 800, 1200, 2600 };
        t["e"] = new double[] { 500, 1900, 2550 };
        t["i"] = new double[] { 300, 2300, 3000 };
        t["o"] = new double[] { 500, 900, 2400 };
        t["u"] = new double[] { 340, 750, 2350 };
        t["y"] = new double[] { 300, 1850, 2300 };
        t["ə"] = new double[] { 500, 1500, 2500 };
        t["æ"] = new double[] { 700, 1600, 2600 };
        t["ɛ"] = new double[] { 600, 1900, 2600 };
        t["apical"] = new double[] { 420, 1350, 2700 };
        return t;
    }

    private static Contours DefaultContours()
    {
        return MakeContours(1.0, -1.5, 1.2, 5, 1.5, -2.5, -4.5, 1.5, 1.0);
    }

    // --------------------------------------------------------- small helpers

    private const double Tau = Math.PI * 2.0;
    private const int PlanVersion = 1;

    private static BeepException Err(string code, string message)
    {
        return new BeepException(code, message);
    }

    private static bool IsNum(double x)
    {
        return !double.IsNaN(x) && !double.IsInfinity(x);
    }

    private static double Clamp(double x, double lo, double hi)
    {
        return x < lo ? lo : x > hi ? hi : x;
    }

    private static double Lerp(double a, double b, double t)
    {
        return a + (b - a) * t;
    }

    private static double Mtof(double m)
    {
        return 440.0 * Math.Pow(2.0, (m - 69.0) / 12.0);
    }

    // JS Math.round: halves go toward +infinity.
    private static double JRound(double x)
    {
        return Math.Floor(x + 0.5);
    }

    private static string FmtNum(double v)
    {
        if (double.IsNaN(v)) return "NaN";
        if (double.IsInfinity(v)) return v > 0 ? "Infinity" : "-Infinity";
        return v.ToString(CultureInfo.InvariantCulture);
    }

    // ------------------------------------------------------------- hashing

    /// <summary>
    /// FNV-1a 32-bit hash over Unicode code points (surrogate pairs
    /// combine into one code point, as in JS). Null is hashed as "".
    /// </summary>
    public static uint Hash(string text)
    {
        if (text == null) text = "";
        uint h = 2166136261u;
        for (int i = 0; i < text.Length; i++)
        {
            uint c = text[i];
            if (c >= 0xd800u && c <= 0xdbffu && i + 1 < text.Length)
            {
                uint low = text[i + 1];
                if (low >= 0xdc00u && low <= 0xdfffu)
                {
                    c = ((c - 0xd800u) << 10) + (low - 0xdc00u) + 0x10000u;
                    i++;
                }
            }
            unchecked
            {
                h ^= c;
                h *= 16777619u;
            }
        }
        return h;
    }

    private static uint Mix32(uint x)
    {
        unchecked
        {
            x ^= x >> 16;
            x *= 0x7feb352du;
            x ^= x >> 15;
            x *= 0x846ca68bu;
            x ^= x >> 16;
            return x;
        }
    }

    private static int Pick(uint seed, uint salt, int n)
    {
        unchecked
        {
            return (int)(Mix32(seed ^ salt) % (uint)n);
        }
    }

    private static double Unit(uint seed, uint salt)
    {
        unchecked
        {
            return (Mix32(seed ^ salt) / 4294967296.0) * 2.0 - 1.0;
        }
    }

    private sealed class Mulberry32
    {
        private uint _s;
        public Mulberry32(uint seed) { _s = seed; }
        public double Next()
        {
            unchecked
            {
                _s += 0x6d2b79f5u;
                uint t = _s;
                t = (t ^ (t >> 15)) * (1u | t);
                t = (t + ((t ^ (t >> 7)) * (61u | t))) ^ t;
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }
    }

    // ------------------------------------------------------------- voices

    private static Contours CloneContours(Contours c)
    {
        Contours outc = new Contours();
        if (c == null) return outc;
        if (c.Decline != null) outc.Decline = (double[])c.Decline.Clone();
        outc.Comma = c.Comma;
        outc.Question = c.Question;
        outc.Exclaim = c.Exclaim;
        outc.Statement = c.Statement;
        outc.Ellipsis = c.Ellipsis;
        outc.Accent = c.Accent;
        outc.CjkAccent = c.CjkAccent;
        return outc;
    }

    private static Voice CloneVoice(Voice v)
    {
        Voice outv = new Voice();
        outv.Register = v.Register;
        outv.Tempo = v.Tempo;
        outv.FormantScale = v.FormantScale;
        outv.Tilt = v.Tilt;
        outv.Breath = v.Breath;
        outv.Jitter = v.Jitter;
        if (v.Vibrato != null)
        {
            outv.Vibrato = new Vibrato { Rate = v.Vibrato.Rate, Depth = v.Vibrato.Depth, Onset = v.Vibrato.Onset };
        }
        outv.Source = v.Source;
        outv.PulseWidth = v.PulseWidth;
        if (v.Articulation != null)
        {
            outv.Articulation = new Articulation
            {
                Consonant = v.Articulation.Consonant,
                Attack = v.Articulation.Attack,
                Release = v.Articulation.Release,
            };
        }
        outv.Drive = v.Drive;
        outv.Gain = v.Gain;
        outv.Reverb = v.Reverb;
        outv.Contours = CloneContours(v.Contours);
        if (v.Vowels != null)
        {
            Dictionary<string, double[]> copy = new Dictionary<string, double[]>();
            foreach (KeyValuePair<string, double[]> kv in v.Vowels)
            {
                copy[kv.Key] = kv.Value == null ? null : (double[])kv.Value.Clone();
            }
            outv.Vowels = copy;
        }
        return outv;
    }

    private static Contours ResolveContours(Contours overrides, Contours baseContours, string label)
    {
        if (label == null) label = "contours";
        Contours c = CloneContours(baseContours);
        if (overrides != null)
        {
            if (overrides.Decline != null) c.Decline = (double[])overrides.Decline.Clone();
            if (overrides.Comma.HasValue) c.Comma = overrides.Comma;
            if (overrides.Question.HasValue) c.Question = overrides.Question;
            if (overrides.Exclaim.HasValue) c.Exclaim = overrides.Exclaim;
            if (overrides.Statement.HasValue) c.Statement = overrides.Statement;
            if (overrides.Ellipsis.HasValue) c.Ellipsis = overrides.Ellipsis;
            if (overrides.Accent.HasValue) c.Accent = overrides.Accent;
            if (overrides.CjkAccent.HasValue) c.CjkAccent = overrides.CjkAccent;
        }
        if (c.Decline == null || c.Decline.Length != 2 || !IsNum(c.Decline[0]) || !IsNum(c.Decline[1]))
        {
            throw Err("BEEP_CONTOURS", label + ".decline must be two finite numbers");
        }
        CheckContourField(c.Comma, label, "comma");
        CheckContourField(c.Question, label, "question");
        CheckContourField(c.Exclaim, label, "exclaim");
        CheckContourField(c.Statement, label, "statement");
        CheckContourField(c.Ellipsis, label, "ellipsis");
        CheckContourField(c.Accent, label, "accent");
        CheckContourField(c.CjkAccent, label, "cjkAccent");
        return c;
    }

    private static void CheckContourField(double? value, string label, string key)
    {
        if (!value.HasValue || !IsNum(value.Value))
        {
            throw Err("BEEP_CONTOURS", label + "." + key + " must be a finite number");
        }
    }

    private static void Need(double value, double lo, double hi, string label, string key)
    {
        if (!IsNum(value) || value < lo || value > hi)
        {
            throw Err("BEEP_VOICE", label + "." + key + " must be a number between "
                + FmtNum(lo) + " and " + FmtNum(hi) + " (got " + FmtNum(value) + ")");
        }
    }

    private static Voice ValidateVoice(Voice v, string label)
    {
        if (label == null) label = "voice";
        Need(v.Register, 12, 120, label, "register");
        Need(v.Tempo, 1, 30, label, "tempo");
        Need(v.FormantScale, 0.5, 2, label, "formantScale");
        Need(v.Tilt, 0, 1, label, "tilt");
        Need(v.Breath, 0, 0.5, label, "breath");
        Need(v.Jitter, 0, 2, label, "jitter");
        Need(v.Drive, 0.1, 10, label, "drive");
        Need(v.Gain, 0.01, 4, label, "gain");
        Need(v.PulseWidth, 0.05, 0.95, label, "pulseWidth");
        if (v.Source != "saw" && v.Source != "pulse")
        {
            throw Err("BEEP_VOICE", label + ".source must be 'saw' or 'pulse'");
        }
        string[] vibKeys = { "rate", "depth", "onset" };
        for (int i = 0; i < vibKeys.Length; i++)
        {
            double val = double.NaN;
            if (v.Vibrato != null)
            {
                if (vibKeys[i] == "rate") val = v.Vibrato.Rate;
                else if (vibKeys[i] == "depth") val = v.Vibrato.Depth;
                else val = v.Vibrato.Onset;
            }
            if (!IsNum(val) || val < 0)
            {
                throw Err("BEEP_VOICE", label + ".vibrato." + vibKeys[i] + " must be a non-negative number");
            }
        }
        if (v.Vibrato.Depth > 0.3)
        {
            throw Err("BEEP_VOICE", label + ".vibrato.depth is too large (max 0.3)");
        }
        double attack = v.Articulation == null ? double.NaN : v.Articulation.Attack;
        if (!IsNum(attack) || attack <= 0)
        {
            throw Err("BEEP_VOICE", label + ".articulation.attack must be positive");
        }
        double release = v.Articulation.Release;
        if (!IsNum(release) || release <= 0)
        {
            throw Err("BEEP_VOICE", label + ".articulation.release must be positive");
        }
        double consonant = v.Articulation.Consonant;
        if (!IsNum(consonant) || consonant < 0)
        {
            throw Err("BEEP_VOICE", label + ".articulation.consonant must be non-negative");
        }
        ResolveContours(v.Contours, new Contours(), label + ".contours");
        if (v.Vowels != null)
        {
            foreach (KeyValuePair<string, double[]> kv in v.Vowels)
            {
                double[] f = kv.Value;
                bool ok = f != null && f.Length == 3;
                if (ok)
                {
                    for (int i = 0; i < 3; i++)
                    {
                        if (!IsNum(f[i]) || f[i] <= 0) { ok = false; break; }
                    }
                }
                if (!ok)
                {
                    throw Err("BEEP_VOICE", label + ".vowels." + kv.Key + " must be three finite positive numbers (Hz)");
                }
            }
        }
        return v;
    }

    private static Voice DeepMergeVoice(Voice baseVoice, VoiceOverrides overrides)
    {
        Voice outv = CloneVoice(baseVoice);
        if (overrides == null) return outv;
        if (overrides.Register.HasValue) outv.Register = overrides.Register.Value;
        if (overrides.Tempo.HasValue) outv.Tempo = overrides.Tempo.Value;
        if (overrides.FormantScale.HasValue) outv.FormantScale = overrides.FormantScale.Value;
        if (overrides.Tilt.HasValue) outv.Tilt = overrides.Tilt.Value;
        if (overrides.Breath.HasValue) outv.Breath = overrides.Breath.Value;
        if (overrides.Jitter.HasValue) outv.Jitter = overrides.Jitter.Value;
        if (overrides.Drive.HasValue) outv.Drive = overrides.Drive.Value;
        if (overrides.Gain.HasValue) outv.Gain = overrides.Gain.Value;
        if (overrides.PulseWidth.HasValue) outv.PulseWidth = overrides.PulseWidth.Value;
        if (overrides.Reverb.HasValue) outv.Reverb = overrides.Reverb.Value;
        if (overrides.Source != null) outv.Source = overrides.Source;
        if (overrides.Vibrato != null)
        {
            if (outv.Vibrato == null) outv.Vibrato = new Vibrato();
            if (overrides.Vibrato.Rate.HasValue) outv.Vibrato.Rate = overrides.Vibrato.Rate.Value;
            if (overrides.Vibrato.Depth.HasValue) outv.Vibrato.Depth = overrides.Vibrato.Depth.Value;
            if (overrides.Vibrato.Onset.HasValue) outv.Vibrato.Onset = overrides.Vibrato.Onset.Value;
        }
        if (overrides.Articulation != null)
        {
            if (outv.Articulation == null) outv.Articulation = new Articulation();
            if (overrides.Articulation.Consonant.HasValue) outv.Articulation.Consonant = overrides.Articulation.Consonant.Value;
            if (overrides.Articulation.Attack.HasValue) outv.Articulation.Attack = overrides.Articulation.Attack.Value;
            if (overrides.Articulation.Release.HasValue) outv.Articulation.Release = overrides.Articulation.Release.Value;
        }
        if (overrides.Contours != null)
        {
            Contours merged = CloneContours(outv.Contours);
            Contours o = overrides.Contours;
            if (o.Decline != null) merged.Decline = (double[])o.Decline.Clone();
            if (o.Comma.HasValue) merged.Comma = o.Comma;
            if (o.Question.HasValue) merged.Question = o.Question;
            if (o.Exclaim.HasValue) merged.Exclaim = o.Exclaim;
            if (o.Statement.HasValue) merged.Statement = o.Statement;
            if (o.Ellipsis.HasValue) merged.Ellipsis = o.Ellipsis;
            if (o.Accent.HasValue) merged.Accent = o.Accent;
            if (o.CjkAccent.HasValue) merged.CjkAccent = o.CjkAccent;
            outv.Contours = merged;
        }
        if (overrides.Vowels != null)
        {
            Dictionary<string, double[]> mergedVowels = outv.Vowels ?? new Dictionary<string, double[]>();
            foreach (KeyValuePair<string, double[]> kv in overrides.Vowels)
            {
                mergedVowels[kv.Key] = kv.Value == null ? null : (double[])kv.Value.Clone();
            }
            outv.Vowels = mergedVowels;
        }
        return outv;
    }

    /// <summary>
    /// Build a new validated voice by deep-merging overrides onto a base
    /// voice (the "reso" preset when baseVoice is null). Nested objects
    /// merge field by field instead of being replaced wholesale.
    /// </summary>
    public static Voice DefineVoice(VoiceOverrides overrides, Voice baseVoice = null)
    {
        Voice seed = baseVoice ?? Presets["reso"];
        Voice voice = DeepMergeVoice(seed, overrides);
        return ValidateVoice(voice, "voice");
    }

    private static Voice ResolveVoice(object voiceOption)
    {
        if (voiceOption == null) return Presets["reso"];
        string name = voiceOption as string;
        if (name != null)
        {
            Voice v;
            if (!Presets.TryGetValue(name, out v))
            {
                throw Err("BEEP_VOICE", "Unknown voice \"" + name + "\". Available: " + string.Join(", ", VoiceKeys));
            }
            return v;
        }
        Voice voiceObj = voiceOption as Voice;
        if (voiceObj != null)
        {
            Voice copy = CloneVoice(voiceObj);
            return ValidateVoice(copy, "voice");
        }
        throw Err("BEEP_VOICE", "voice must be a preset name, a voice object, or omitted");
    }

    /// <summary>Vowel to mouth openness/spread, 0..1. Unknown vowels fall back to "a".</summary>
    public static Mouth MouthOf(string vowel)
    {
        double[] f;
        if (vowel == null || !VowelTable.TryGetValue(vowel, out f)) f = VowelTable["a"];
        return new Mouth(Clamp((f[0] - 250.0) / 550.0, 0, 1), Clamp((f[1] - 800.0) / 1500.0, 0, 1));
    }

    // ---------------------------------------------- text character classes

    private static bool IsJsWhitespace(char c)
    {
        int u = c;
        return u == 0x09 || u == 0x0A || u == 0x0B || u == 0x0C || u == 0x0D || u == 0x20
            || u == 0x00A0 || u == 0x1680
            || (u >= 0x2000 && u <= 0x200A)
            || u == 0x2028 || u == 0x2029 || u == 0x202F || u == 0x205F
            || u == 0x3000 || u == 0xFEFF;
    }

    private static string TrimJs(string s)
    {
        int start = 0;
        while (start < s.Length && IsJsWhitespace(s[start])) start++;
        int end = s.Length;
        while (end > start && IsJsWhitespace(s[end - 1])) end--;
        if (start == 0 && end == s.Length) return s;
        return s.Substring(start, end - start);
    }

    private static string TrimStartJs(string s)
    {
        int start = 0;
        while (start < s.Length && IsJsWhitespace(s[start])) start++;
        return start == 0 ? s : s.Substring(start);
    }

    private static bool IsDigitChar(char c)
    {
        return c >= '0' && c <= '9';
    }

    private static bool IsLatinLetter(char c)
    {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    }

    private static bool IsKanaCode(int c)
    {
        return (c >= 0x3041 && c <= 0x309f) || (c >= 0x30a1 && c <= 0x30ff);
    }

    private static bool IsCjkCode(int c)
    {
        return (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff);
    }

    private static int CodePointAt(string s, int i)
    {
        char c = s[i];
        if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]))
        {
            return char.ConvertToUtf32(c, s[i + 1]);
        }
        return c;
    }

    // ------------------------------------------------------- normalization
    // Hand-written scans mirroring the JS replace() steps one pass at a
    // time; JS global replacements never rescan their own output.

    // Matches "[...]" with 1..24 chars of content (no ']' or newline),
    // the JS /\[[^\]\n]{1,24}\]/ pattern. Returns the end position.
    private static bool TryMatchBracket(string s, int i, out int end)
    {
        end = -1;
        if (i >= s.Length || s[i] != '[') return false;
        int j = i + 1;
        int count = 0;
        while (j < s.Length && s[j] != ']' && s[j] != '\n' && count < 24)
        {
            j++;
            count++;
        }
        if (count >= 1 && j < s.Length && s[j] == ']')
        {
            end = j + 1;
            return true;
        }
        return false;
    }

    private static string NormalizeText(string text, bool noteMarks)
    {
        string s = text == null ? "" : text.Normalize(NormalizationForm.FormC);

        // Full-width forms to half-width (U+FF01..U+FF5E).
        StringBuilder sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c >= '\uFF01' && c <= '\uFF5E') sb.Append((char)(c - 0xfee0));
            else sb.Append(c);
        }
        s = sb.ToString();

        // Hide note marks behind placeholders so the bracket-stripping
        // passes below cannot eat them.
        List<string> held = new List<string>();
        if (noteMarks)
        {
            sb = new StringBuilder(s.Length);
            int i = 0;
            while (i < s.Length)
            {
                int end;
                if (s[i] == '[' && TryMatchBracket(s, i, out end))
                {
                    held.Add(s.Substring(i, end - i));
                    sb.Append('\u0002');
                    sb.Append((held.Count - 1).ToString(CultureInfo.InvariantCulture));
                    sb.Append('\u0003');
                    i = end;
                }
                else
                {
                    sb.Append(s[i]);
                    i++;
                }
            }
            s = sb.ToString();
        }

        // Ideographic space to space; zero-width characters removed.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c == '\u3000') sb.Append(' ');
            else if (c == '\u200B' || c == '\u200C' || c == '\u200D' || c == '\uFEFF') { }
            else sb.Append(c);
        }
        s = sb.ToString();

        // Ideographic full stop / comma to ASCII.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c == '。') sb.Append('.');
            else if (c == '、') sb.Append(',');
            else sb.Append(c);
        }
        s = sb.ToString();

        // Curly double quotes removed.
        s = RemoveChars(s, "“”");

        // Curly apostrophe between letters becomes ASCII '; the rest go.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            if (IsLatinLetter(s[i]) && i + 2 < s.Length
                && (s[i + 1] == '‘' || s[i + 1] == '’') && IsLatinLetter(s[i + 2]))
            {
                sb.Append(s[i]);
                sb.Append('\'');
                i += 2;
                continue;
            }
            sb.Append(s[i]);
        }
        s = RemoveChars(sb.ToString(), "‘’");

        // Decorative corner brackets and book-title marks removed.
        s = RemoveChars(s, "「」『』【】《》");

        // ASCII brackets become spaces.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c == '(' || c == ')' || c == '[' || c == ']' || c == '{' || c == '}') sb.Append(' ');
            else sb.Append(c);
        }
        s = sb.ToString();

        // Em/en dashes become ASCII hyphens.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (c == '—' || c == '–') sb.Append('-');
            else sb.Append(c);
        }
        s = sb.ToString();

        // Ellipsis runs collapse; three or more dots become one ellipsis.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length;)
        {
            char c = s[i];
            if (c == '…')
            {
                while (i < s.Length && s[i] == '…') i++;
                sb.Append('…');
            }
            else if (c == '.')
            {
                int j = i;
                while (j < s.Length && s[j] == '.') j++;
                if (j - i >= 3) sb.Append('…');
                else sb.Append('.', j - i);
                i = j;
            }
            else
            {
                sb.Append(c);
                i++;
            }
        }
        s = sb.ToString();

        // Hyphens inside words are hidden behind \u0001 so the next
        // pass only turns the remaining dashes into clause breaks.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length;)
        {
            if (IsLatinLetter(s[i]))
            {
                int j = i + 1;
                while (j < s.Length && IsHyphenChar(s[j])) j++;
                if (j > i + 1 && j < s.Length && IsLatinLetter(s[j]))
                {
                    sb.Append(s[i]);
                    sb.Append('\u0001');
                    i = j;
                    continue;
                }
            }
            sb.Append(s[i]);
            i++;
        }
        s = sb.ToString();

        // Remaining hyphen runs become ", "; hidden ones come back.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length;)
        {
            if (s[i] == '-')
            {
                while (i < s.Length && s[i] == '-') i++;
                sb.Append(", ");
            }
            else if (s[i] == '\u0001')
            {
                sb.Append('-');
                i++;
            }
            else
            {
                sb.Append(s[i]);
                i++;
            }
        }
        s = sb.ToString();

        // Thousands separators: a comma right before exactly three
        // digits followed by a non-digit (or the end) is dropped.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length;)
        {
            if (IsDigitChar(s[i]) && i + 4 < s.Length && s[i + 1] == ','
                && IsDigitChar(s[i + 2]) && IsDigitChar(s[i + 3]) && IsDigitChar(s[i + 4])
                && (i + 5 >= s.Length || !IsDigitChar(s[i + 5])))
            {
                sb.Append(s[i]);
                i += 2;
                continue;
            }
            sb.Append(s[i]);
            i++;
        }
        s = sb.ToString();

        s = CollapseWhitespace(s);

        // Restore held note marks (plan.text keeps them readable).
        if (held.Count > 0) s = RestoreNotes(s, held);
        return TrimJs(s);
    }

    private static bool IsHyphenChar(char c)
    {
        return c == '-' || (c >= '\u2010' && c <= '\u2015');
    }

    private static string RemoveChars(string s, string set)
    {
        StringBuilder sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length; i++)
        {
            if (set.IndexOf(s[i]) < 0) sb.Append(s[i]);
        }
        return sb.ToString();
    }

    private static string RestoreNotes(string s, List<string> held)
    {
        StringBuilder sb = new StringBuilder(s.Length);
        int i = 0;
        while (i < s.Length)
        {
            if (s[i] == '\u0002')
            {
                int j = i + 1;
                while (j < s.Length && IsDigitChar(s[j])) j++;
                if (j > i + 1 && j < s.Length && s[j] == '\u0003')
                {
                    string num = s.Substring(i + 1, j - i - 1);
                    long idx;
                    if (!long.TryParse(num, NumberStyles.None, CultureInfo.InvariantCulture, out idx) || idx < 0 || idx >= held.Count)
                    {
                        sb.Append("undefined");
                    }
                    else
                    {
                        sb.Append(held[(int)idx]);
                    }
                    i = j + 1;
                    continue;
                }
            }
            sb.Append(s[i]);
            i++;
        }
        return sb.ToString();
    }

    private static string CollapseWhitespace(string s)
    {
        // Pass 1: runs of JS whitespace other than '\n' become one space.
        StringBuilder sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length;)
        {
            if (IsJsWhitespace(s[i]) && s[i] != '\n')
            {
                while (i < s.Length && IsJsWhitespace(s[i]) && s[i] != '\n') i++;
                sb.Append(' ');
            }
            else
            {
                sb.Append(s[i]);
                i++;
            }
        }
        s = sb.ToString();

        // Pass 2: spaces/tabs around a newline are trimmed away.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length;)
        {
            if (s[i] == '\n')
            {
                sb.Append('\n');
                i++;
                while (i < s.Length && (s[i] == ' ' || s[i] == '\t')) i++;
            }
            else if (s[i] == ' ' || s[i] == '\t')
            {
                int j = i;
                while (j < s.Length && (s[j] == ' ' || s[j] == '\t')) j++;
                if (j < s.Length && s[j] == '\n')
                {
                    sb.Append('\n');
                    i = j + 1;
                    while (i < s.Length && (s[i] == ' ' || s[i] == '\t')) i++;
                }
                else
                {
                    sb.Append(s, i, j - i);
                    i = j;
                }
            }
            else
            {
                sb.Append(s[i]);
                i++;
            }
        }
        s = sb.ToString();

        // Pass 3: runs of newlines collapse to one.
        sb = new StringBuilder(s.Length);
        for (int i = 0; i < s.Length;)
        {
            if (s[i] == '\n')
            {
                while (i < s.Length && s[i] == '\n') i++;
                sb.Append('\n');
            }
            else
            {
                sb.Append(s[i]);
                i++;
            }
        }
        return sb.ToString();
    }

    // --------------------------------------------------------- segmentation

    private sealed class RawClause
    {
        public string Text;
        public string Mark;
        public int Start;
        public int End;
    }

    private sealed class RawSentence
    {
        public string Kind;
        public string End;
        public List<RawClause> Clauses;
    }

    private static bool IsTerminal(char c)
    {
        return c == '.' || c == '!' || c == '?' || c == '…';
    }

    private static string Classify(string mark)
    {
        if (mark.IndexOf('?') >= 0) return "question";
        if (mark.IndexOf('!') >= 0) return "exclaim";
        if (mark.IndexOf('…') >= 0) return "ellipsis";
        return "statement";
    }

    private static double PauseFor(string mark)
    {
        if (mark.IndexOf('…') >= 0) return 0.55;
        if (mark.IndexOf('.') >= 0 || mark.IndexOf('?') >= 0 || mark.IndexOf('!') >= 0) return 0.38;
        if (mark.IndexOf(';') >= 0 || mark.IndexOf(':') >= 0) return 0.26;
        if (mark.IndexOf(',') >= 0) return 0.2;
        return 0.3;
    }

    private static bool TryFlushSegment(string text, int start, int end, string mark, out RawSentence sentence)
    {
        sentence = null;
        string slice = text.Substring(start, end - start);
        string body = TrimJs(slice);
        if (body.Length == 0) return false;
        int bodyStart = start + (slice.Length - TrimStartJs(slice).Length);
        List<RawClause> clauses = SplitClauses(body, bodyStart);
        if (clauses.Count == 0) return false;
        sentence = new RawSentence { Kind = Classify(mark), End = mark, Clauses = clauses };
        return true;
    }

    private static IEnumerable<RawSentence> Segment(string text)
    {
        int start = 0;
        int i = 0;
        while (i < text.Length)
        {
            char ch = text[i];
            // Colons/dots inside a note mark are not punctuation.
            if (ch == '[')
            {
                int close = text.IndexOf(']', i + 1);
                i = close > i ? close + 1 : i + 1;
                continue;
            }
            if (ch == '\n')
            {
                RawSentence sentence;
                bool has = TryFlushSegment(text, start, i, "", out sentence);
                start = i + 1;
                i += 1;
                if (has) yield return sentence;
                continue;
            }
            if (!IsTerminal(ch))
            {
                i += 1;
                continue;
            }
            if (ch == '.' && i > 0 && IsDigitChar(text[i - 1]) && i + 1 < text.Length && IsDigitChar(text[i + 1]))
            {
                i += 1;
                continue;
            }
            int j = i;
            while (j + 1 < text.Length && IsTerminal(text[j + 1])) j++;
            RawSentence sentence2;
            bool has2 = TryFlushSegment(text, start, i, text.Substring(i, j - i + 1), out sentence2);
            start = j + 1;
            i = j + 1;
            if (has2) yield return sentence2;
        }
        RawSentence last;
        if (TryFlushSegment(text, start, text.Length, "", out last)) yield return last;
    }

    private static List<RawClause> SplitClauses(string body, int bodyStart)
    {
        List<RawClause> outList = new List<RawClause>();
        int start = 0;
        for (int i = 0; i < body.Length; i++)
        {
            char ch = body[i];
            if (ch == '[')
            {
                int close = body.IndexOf(']', i + 1);
                i = close > i ? close : i;
                continue;
            }
            if (ch != ',' && ch != ';' && ch != ':') continue;
            string slice = body.Substring(start, i - start);
            string txt = TrimJs(slice);
            if (txt.Length > 0)
            {
                int at = bodyStart + start + (slice.Length - TrimStartJs(slice).Length);
                outList.Add(new RawClause { Text = txt, Mark = ch.ToString(), Start = at, End = at + txt.Length });
            }
            else if (outList.Count > 0)
            {
                outList[outList.Count - 1].Mark = ch.ToString();
            }
            start = i + 1;
        }
        string tailSlice = body.Substring(start);
        string tail = TrimJs(tailSlice);
        if (tail.Length > 0)
        {
            int at = bodyStart + start + (tailSlice.Length - TrimStartJs(tailSlice).Length);
            outList.Add(new RawClause { Text = tail, Mark = "", Start = at, End = at + tail.Length });
        }
        return outList;
    }

    private static string DetectLanguage(string src)
    {
        int cjk = 0;
        int kana = 0;
        int latin = 0;
        for (int i = 0; i < src.Length; i++)
        {
            int c = src[i];
            if (IsKanaCode(c)) kana += 1;
            else if (IsCjkCode(c)) cjk += 1;
            else if (IsLatinLetter(src[i])) latin += 1;
        }
        if (kana > 0) return "ja";
        if (cjk == 0) return "en";
        if (latin == 0) return "zh";
        return cjk >= latin / 3.0 ? "zh" : "en";
    }

    // ------------------------------------------------------------ tokenizer

    private sealed class Token
    {
        public string Type;
        public string Text;
        public int Index;
    }

    private static bool Speakable(string text)
    {
        if (string.IsNullOrEmpty(text)) return false;
        int cp = CodePointAt(text, 0);
        if (cp < 0xa0) return false;
        if (cp >= 0x2000 && cp <= 0x206f) return false;
        if (cp >= 0xfe10 && cp <= 0xfe1f) return false;
        return true;
    }

    private static List<Token> Tokenize(string text)
    {
        List<Token> outList = new List<Token>();
        int i = 0;
        while (i < text.Length)
        {
            char c = text[i];
            int start = i;
            int bracketEnd;
            if (c == '[' && TryMatchBracket(text, i, out bracketEnd))
            {
                outList.Add(new Token { Type = "note", Text = text.Substring(i, bracketEnd - i), Index = start });
                i = bracketEnd;
                continue;
            }
            if (IsLatinLetter(c))
            {
                int j = i;
                while (j < text.Length && IsLatinLetter(text[j])) j++;
                while (j + 1 < text.Length && (text[j] == '\'' || text[j] == '-') && IsLatinLetter(text[j + 1]))
                {
                    j++;
                    while (j < text.Length && IsLatinLetter(text[j])) j++;
                }
                outList.Add(new Token { Type = "word", Text = text.Substring(i, j - i), Index = start });
                i = j;
                continue;
            }
            if (IsDigitChar(c))
            {
                int j = i;
                while (j < text.Length && IsDigitChar(text[j])) j++;
                if (j + 1 < text.Length && text[j] == '.' && IsDigitChar(text[j + 1]))
                {
                    j++;
                    while (j < text.Length && IsDigitChar(text[j])) j++;
                }
                outList.Add(new Token { Type = "number", Text = text.Substring(i, j - i), Index = start });
                i = j;
                continue;
            }
            if (IsCjkCode(c))
            {
                outList.Add(new Token { Type = "cjk", Text = text.Substring(i, 1), Index = start });
                i++;
                continue;
            }
            if (IsKanaCode(c))
            {
                int j = i;
                while (j < text.Length && IsKanaCode(text[j])) j++;
                outList.Add(new Token { Type = "kana", Text = text.Substring(i, j - i), Index = start });
                i = j;
                continue;
            }
            int len = 1;
            string tokText;
            if (char.IsHighSurrogate(c) && i + 1 < text.Length && char.IsLowSurrogate(text[i + 1]))
            {
                len = 2;
                tokText = text.Substring(i, 2);
            }
            else
            {
                tokText = text.Substring(i, 1);
            }
            if (len == 2 || !IsJsWhitespace(c))
            {
                outList.Add(new Token { Type = "other", Text = tokText, Index = start });
            }
            i += len;
        }
        return outList;
    }

    // ------------------------------------------------------ syllable state

    private sealed class Syllable
    {
        public string Text;
        public List<string> Vowels;
        public Onset Onset;
        public string Coda;
        public int? Tone;
        public double ToneScale = 1;
        public int Stress;
        public double Jitter;
        public string Kind;
        public bool Pause;
        public int? Moras;
        public bool? NasalOnly;
        public int? SrcStart;
        public int? SrcEnd;
        public int WordId;
        public List<int> Notes;
        public double? NoteBeats;
        public double? NoteGain;
    }

    private sealed class Sf
    {
        public string Mode;
        public string Language;
        public bool NoteMarks;
        public bool ReadNumbers;
        public bool ReadAcronyms;
        public string Granularity;
        public List<string> Warnings = new List<string>();
        public int Word;
    }

    // ------------------------------------------------------ number reading

    private const string CnDigits = "零一二三四五六七八九";
    private static readonly string[] CnUnits = { "", "十", "百", "千" };
    private static readonly string[] CnBig = { "", "万", "亿", "万亿" };

    private static string ZhGroup(int n)
    {
        StringBuilder outSb = new StringBuilder();
        bool zero = false;
        int[] divisors = { 1000, 100, 10, 1 };
        for (int place = 3; place >= 0; place--)
        {
            int d = (n / divisors[3 - place]) % 10;
            if (d == 0)
            {
                if (outSb.Length > 0) zero = true;
                continue;
            }
            if (zero)
            {
                outSb.Append('零');
                zero = false;
            }
            outSb.Append(CnDigits[d]);
            outSb.Append(CnUnits[place]);
        }
        return outSb.ToString();
    }

    private static string SpellZhInt(long n)
    {
        if (n == 0) return "零";
        List<long> groups = new List<long>();
        long x = n;
        while (x > 0)
        {
            groups.Add(x % 10000);
            x /= 10000;
        }
        StringBuilder outSb = new StringBuilder();
        for (int i = groups.Count - 1; i >= 0; i--)
        {
            long g = groups[i];
            if (g == 0) continue;
            if (outSb.Length > 0 && g < 1000) outSb.Append('零');
            outSb.Append(ZhGroup((int)g));
            outSb.Append(CnBig[i]);
        }
        string result = outSb.ToString();
        if (result.StartsWith("一十", StringComparison.Ordinal)) result = "十" + result.Substring(2);
        return result;
    }

    private static readonly string[] EnOnes = { "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen" };
    private static readonly string[] EnTens = { "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety" };
    private static readonly string[] EnScale = { "", "thousand", "million", "billion", "trillion" };

    private static string EnGroup(int n)
    {
        List<string> parts = new List<string>();
        if (n >= 100)
        {
            parts.Add(EnOnes[n / 100] + " hundred");
            n %= 100;
        }
        if (n >= 20)
        {
            string tens = EnTens[n / 10];
            int ones = n % 10;
            parts.Add(ones != 0 ? tens + " " + EnOnes[ones] : tens);
        }
        else if (n > 0)
        {
            parts.Add(EnOnes[n]);
        }
        return string.Join(" ", parts.ToArray());
    }

    private static string SpellEnInt(long n)
    {
        if (n == 0) return "zero";
        List<string> parts = new List<string>();
        int i = 0;
        long x = n;
        while (x > 0)
        {
            long g = x % 1000;
            if (g != 0)
            {
                parts.Insert(0, EnGroup((int)g) + (EnScale[i].Length > 0 ? " " + EnScale[i] : ""));
            }
            x /= 1000;
            i += 1;
        }
        return string.Join(" ", parts.ToArray());
    }

    private static readonly string[] JaDigits = { "れい", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう" };
    private static readonly string[] JaBig = { "", "まん", "おく", "ちょう" };

    private static string JaUnit(int d, int place)
    {
        string digit = JaDigits[d];
        if (place == 1) return d == 1 ? "じゅう" : digit + "じゅう";
        if (place == 2)
        {
            if (d == 1) return "ひゃく";
            if (d == 3) return "さんびゃく";
            if (d == 6) return "ろっぴゃく";
            if (d == 8) return "はっぴゃく";
            return digit + "ひゃく";
        }
        if (d == 1) return "せん";
        if (d == 3) return "さんぜん";
        if (d == 8) return "はっせん";
        return digit + "せん";
    }

    private static string SpellJaInt(long n)
    {
        if (n == 0) return "ぜろ";
        List<long> groups = new List<long>();
        long x = n;
        while (x > 0)
        {
            groups.Add(x % 10000);
            x /= 10000;
        }
        StringBuilder outSb = new StringBuilder();
        for (int i = groups.Count - 1; i >= 0; i--)
        {
            long g = groups[i];
            if (g == 0) continue;
            StringBuilder part = new StringBuilder();
            for (int place = 3; place >= 1; place--)
            {
                int divisor = place == 3 ? 1000 : place == 2 ? 100 : 10;
                int d = (int)((g / divisor) % 10);
                if (d != 0) part.Append(JaUnit(d, place));
            }
            if (g % 10 != 0) part.Append(JaDigits[(int)(g % 10)]);
            outSb.Append(part.ToString());
            outSb.Append(JaBig[i]);
        }
        return outSb.ToString();
    }

    private static string SpellNumber(string raw, string language)
    {
        string text = raw;
        string digits = text.Replace(".", "");
        if (digits.Length > 12)
        {
            StringBuilder longSb = new StringBuilder();
            for (int i = 0; i < digits.Length; i++)
            {
                int d = digits[i] - '0';
                if (language == "zh") longSb.Append(CnDigits[d]);
                else if (language == "ja") longSb.Append(JaDigits[d]);
                else
                {
                    if (i > 0) longSb.Append(' ');
                    longSb.Append(EnOnes[d]);
                }
            }
            return longSb.ToString();
        }
        int dot = text.IndexOf('.');
        string intPart = dot < 0 ? text : text.Substring(0, dot);
        string fracPart = dot < 0 ? null : text.Substring(dot + 1);
        long intVal = long.Parse(intPart, CultureInfo.InvariantCulture);
        if (language == "zh")
        {
            string outZh = SpellZhInt(intVal);
            if (!string.IsNullOrEmpty(fracPart))
            {
                StringBuilder frac = new StringBuilder();
                for (int i = 0; i < fracPart.Length; i++) frac.Append(CnDigits[fracPart[i] - '0']);
                outZh += "点" + frac.ToString();
            }
            return outZh;
        }
        if (language == "ja")
        {
            string outJa = SpellJaInt(intVal);
            if (!string.IsNullOrEmpty(fracPart))
            {
                StringBuilder frac = new StringBuilder();
                for (int i = 0; i < fracPart.Length; i++) frac.Append(JaDigits[fracPart[i] - '0']);
                outJa += "てん" + frac.ToString();
            }
            return outJa;
        }
        string outEn = SpellEnInt(intVal);
        if (!string.IsNullOrEmpty(fracPart))
        {
            StringBuilder frac = new StringBuilder();
            for (int i = 0; i < fracPart.Length; i++)
            {
                if (i > 0) frac.Append(' ');
                frac.Append(EnOnes[fracPart[i] - '0']);
            }
            outEn += " point " + frac.ToString();
        }
        return outEn;
    }

    // ----------------------------------------------------- latin syllables

    private static Onset GestureOf(string type)
    {
        Onset o = new Onset();
        switch (type)
        {
            case "stop":
                o.Type = "stop"; o.Freq = 2600; o.Q = 2.2; o.Closure = 0.012; o.Burst = 0.55; o.Lead = 0.03;
                return o;
            case "fric":
                o.Type = "fric"; o.Freq = 4200; o.Q = 2.4; o.Burst = 0.45; o.Lead = 0.045;
                return o;
            case "nasal":
                o.Type = "nasal"; o.Lead = 0.032;
                return o;
            case "liquid":
                o.Type = "liquid"; o.Lead = 0.036;
                return o;
            default:
                o.Type = "none"; o.Lead = 0;
                return o;
        }
    }

    private static Onset CloneOnset(Onset o)
    {
        if (o == null) return null;
        return new Onset
        {
            Type = o.Type,
            Freq = o.Freq,
            Q = o.Q,
            Closure = o.Closure,
            Burst = o.Burst,
            Lead = o.Lead,
        };
    }

    private static readonly Onset NoOnset = new Onset { Type = "none" };

    private static Onset MakeGesture(string type, double? freq, double? q, double? closure, double? burst, double lead)
    {
        return new Onset { Type = type, Freq = freq, Q = q, Closure = closure, Burst = burst, Lead = lead };
    }

    private static readonly Dictionary<string, Onset> GestureTable = BuildGestureTable();

    private static Dictionary<string, Onset> BuildGestureTable()
    {
        Dictionary<string, Onset> t = new Dictionary<string, Onset>();
        t[""] = MakeGesture("none", null, null, null, null, 0);
        t["b"] = MakeGesture("stop", 1200, 2, 0.012, 0.35, 0.03);
        t["p"] = MakeGesture("stop", 1400, 2, 0.014, 0.7, 0.034);
        t["m"] = MakeGesture("nasal", null, null, null, null, 0.034);
        t["f"] = MakeGesture("fric", 1600, 1.6, null, 0.35, 0.045);
        t["d"] = MakeGesture("stop", 3000, 2.4, 0.01, 0.4, 0.028);
        t["t"] = MakeGesture("stop", 3400, 2.4, 0.014, 0.7, 0.032);
        t["n"] = MakeGesture("nasal", null, null, null, null, 0.032);
        t["l"] = MakeGesture("liquid", null, null, null, null, 0.036);
        t["g"] = MakeGesture("stop", 1800, 2, 0.012, 0.45, 0.03);
        t["k"] = MakeGesture("stop", 2000, 2, 0.016, 0.75, 0.034);
        t["h"] = MakeGesture("fric", 1200, 1.2, null, 0.35, 0.05);
        t["j"] = MakeGesture("fric", 3400, 2.6, null, 0.45, 0.05);
        t["q"] = MakeGesture("fric", 3800, 2.6, null, 0.5, 0.052);
        t["x"] = MakeGesture("fric", 4400, 2.6, null, 0.42, 0.05);
        t["zh"] = MakeGesture("stop", 3200, 2.4, 0.008, 0.45, 0.04);
        t["ch"] = MakeGesture("stop", 3400, 2.4, 0.01, 0.65, 0.044);
        t["sh"] = MakeGesture("fric", 3000, 2.4, null, 0.45, 0.052);
        t["r"] = MakeGesture("liquid", null, null, null, null, 0.04);
        t["z"] = MakeGesture("stop", 5200, 2.6, 0.008, 0.4, 0.036);
        t["c"] = MakeGesture("stop", 5600, 2.6, 0.01, 0.65, 0.04);
        t["s"] = MakeGesture("fric", 5800, 2.8, null, 0.4, 0.055);
        t["y"] = MakeGesture("liquid", null, null, null, null, 0.03);
        t["w"] = MakeGesture("liquid", null, null, null, null, 0.03);
        return t;
    }

    private static readonly Dictionary<char, string> LatinOnsets = BuildLatinOnsets();

    private static Dictionary<char, string> BuildLatinOnsets()
    {
        Dictionary<char, string> t = new Dictionary<char, string>();
        t['b'] = "stop"; t['c'] = "stop"; t['d'] = "stop"; t['f'] = "fric";
        t['g'] = "stop"; t['h'] = "fric"; t['j'] = "fric"; t['k'] = "stop";
        t['l'] = "liquid"; t['m'] = "nasal"; t['n'] = "nasal"; t['p'] = "stop";
        t['q'] = "stop"; t['r'] = "liquid"; t['s'] = "fric"; t['t'] = "stop";
        t['v'] = "fric"; t['w'] = "liquid"; t['x'] = "fric"; t['z'] = "fric";
        t['y'] = "liquid";
        return t;
    }

    private sealed class LetterName
    {
        public List<string> Vowels;
        public string OnsetName;
    }

    private static readonly Dictionary<char, LetterName> LetterNames = BuildLetterNames();

    private static void AddLetter(Dictionary<char, LetterName> t, char ch, string onsetName, params string[] vowels)
    {
        t[ch] = new LetterName { Vowels = new List<string>(vowels), OnsetName = onsetName };
    }

    private static Dictionary<char, LetterName> BuildLetterNames()
    {
        Dictionary<char, LetterName> t = new Dictionary<char, LetterName>();
        AddLetter(t, 'a', null, "e", "i");
        AddLetter(t, 'b', "stop", "i");
        AddLetter(t, 'c', "fric", "i");
        AddLetter(t, 'd', "stop", "i");
        AddLetter(t, 'e', null, "i");
        AddLetter(t, 'f', "fric", "ɛ");
        AddLetter(t, 'g', "stop", "i");
        AddLetter(t, 'h', "fric", "e", "i");
        AddLetter(t, 'i', null, "a", "i");
        AddLetter(t, 'j', "fric", "e", "i");
        AddLetter(t, 'k', "stop", "e", "i");
        AddLetter(t, 'l', "liquid", "ɛ");
        AddLetter(t, 'm', "nasal", "ɛ");
        AddLetter(t, 'n', "nasal", "ɛ");
        AddLetter(t, 'o', null, "o", "u");
        AddLetter(t, 'p', "stop", "i");
        AddLetter(t, 'q', "stop", "u", "i");
        AddLetter(t, 'r', "liquid", "a");
        AddLetter(t, 's', "fric", "ɛ");
        AddLetter(t, 't', "stop", "i");
        AddLetter(t, 'u', null, "u");
        AddLetter(t, 'v', "fric", "i");
        AddLetter(t, 'w', "liquid", "u");
        AddLetter(t, 'x', "fric", "ɛ");
        AddLetter(t, 'y', "liquid", "a", "i");
        AddLetter(t, 'z', "fric", "i");
        return t;
    }

    private static bool IsVowelLetter(char c)
    {
        return c == 'a' || c == 'e' || c == 'i' || c == 'o' || c == 'u' || c == 'y';
    }

    private static string MapVowelLetter(char c)
    {
        switch (c)
        {
            case 'a': return "a";
            case 'e': return "e";
            case 'i': return "i";
            case 'o': return "o";
            case 'u': return "u";
            case 'y': return "i";
            default: return null;
        }
    }

    private static List<string> VowelNames(string group)
    {
        string first = group.Length > 0 ? MapVowelLetter(group[0]) : null;
        if (first == null) first = "ə";
        List<string> outList = new List<string>();
        outList.Add(first);
        if (group.Length > 1)
        {
            string second = MapVowelLetter(group[1]);
            if (second != null && second != first) outList.Add(second);
        }
        return outList;
    }

    private static string CodaOf(string letters)
    {
        if (letters.EndsWith("ng", StringComparison.Ordinal)) return "ng";
        if (letters.EndsWith("n", StringComparison.Ordinal) || letters.EndsWith("m", StringComparison.Ordinal)) return "n";
        return null;
    }

    private static string OnsetTypeOf(string letters)
    {
        if (string.IsNullOrEmpty(letters)) return "none";
        if (letters.Length >= 2)
        {
            string two = letters.Substring(0, 2);
            if (two == "sh" || two == "ch" || two == "th" || two == "ph" || two == "wh") return "fric";
        }
        string found;
        if (LatinOnsets.TryGetValue(letters[0], out found)) return found;
        return "none";
    }

    private sealed class RawSpec
    {
        public string Chunk;
        public List<string> Vowels;
        public string OnsetName;
        public string Coda;
        public int Stress;
    }

    private sealed class VowelGroup
    {
        public int Start;
        public int End;
    }

    private static List<RawSpec> SyllabifyWord(string word)
    {
        string lowered = word.ToLowerInvariant();
        StringBuilder lettersSb = new StringBuilder();
        for (int i = 0; i < lowered.Length; i++)
        {
            char c = lowered[i];
            if (c >= 'a' && c <= 'z') lettersSb.Append(c);
        }
        string letters = lettersSb.ToString();

        List<RawSpec> emptyFallback = new List<RawSpec>();
        if (letters.Length == 0)
        {
            emptyFallback.Add(new RawSpec { Chunk = word, Vowels = new List<string> { "ə" }, OnsetName = "none", Coda = null, Stress = 1 });
            return emptyFallback;
        }

        if (letters.Length > 3 && letters.EndsWith("le", StringComparison.Ordinal) && !IsVowelLetter(letters[letters.Length - 3]))
        {
            List<RawSpec> head = SyllabifyWord(letters.Substring(0, letters.Length - 2));
            head.Add(new RawSpec { Chunk = "le", Vowels = new List<string> { "ə" }, OnsetName = "liquid", Coda = null, Stress = 0 });
            return head;
        }

        List<VowelGroup> groups = new List<VowelGroup>();
        for (int i = 0; i < letters.Length; i++)
        {
            if (!IsVowelLetter(letters[i])) continue;
            if (letters[i] == 'y' && i == 0) continue;
            if (groups.Count > 0 && groups[groups.Count - 1].End == i)
            {
                groups[groups.Count - 1].End = i + 1;
            }
            else
            {
                groups.Add(new VowelGroup { Start = i, End = i + 1 });
            }
        }
        if (groups.Count == 0) groups.Add(new VowelGroup { Start = 0, End = 1 });

        if (groups.Count > 1)
        {
            VowelGroup lastG = groups[groups.Count - 1];
            if (lastG.End == letters.Length && letters.EndsWith("e", StringComparison.Ordinal)
                && letters.Length >= 2 && !IsVowelLetter(letters[letters.Length - 2]))
            {
                groups.RemoveAt(groups.Count - 1);
            }
        }

        if (groups.Count > 0)
        {
            VowelGroup tail = groups[groups.Count - 1];
            string tailText = letters.Substring(tail.Start, tail.End - tail.Start);
            if (tailText == "io")
            {
                groups.RemoveAt(groups.Count - 1);
                groups.Add(new VowelGroup { Start = tail.Start, End = tail.Start + 1 });
                groups.Add(new VowelGroup { Start = tail.Start + 1, End = tail.End });
            }
        }

        List<RawSpec> outList = new List<RawSpec>();
        for (int k = 0; k < groups.Count; k++)
        {
            VowelGroup g = groups[k];
            int startPos;
            if (k == 0)
            {
                startPos = 0;
            }
            else
            {
                VowelGroup prev = groups[k - 1];
                int cluster = g.Start - prev.End;
                startPos = prev.End + (cluster > 1 ? 1 : 0);
            }
            int endPos;
            if (k == groups.Count - 1)
            {
                endPos = letters.Length;
            }
            else
            {
                VowelGroup next = groups[k + 1];
                int cluster2 = next.Start - g.End;
                endPos = g.End + (cluster2 > 1 ? 1 : 0);
            }
            outList.Add(new RawSpec
            {
                Chunk = letters.Substring(startPos, endPos - startPos),
                Vowels = VowelNames(letters.Substring(g.Start, g.End - g.Start)),
                OnsetName = OnsetTypeOf(letters.Substring(startPos, g.Start - startPos)),
                Coda = CodaOf(letters.Substring(g.End, endPos - g.End)),
                Stress = k == 0 ? 1 : 0,
            });
        }
        return outList;
    }

    // ------------------------------------------------------------- pinyin

    private static readonly string[] PinyinInitials =
        { "zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h",
          "j", "q", "x", "r", "z", "c", "s", "y", "w" };

    private static readonly HashSet<string> ApicalInitials =
        new HashSet<string> { "zh", "ch", "sh", "r", "z", "c", "s" };

    private static readonly Dictionary<string, string> ZeroInitial = BuildZeroInitial();

    private static Dictionary<string, string> BuildZeroInitial()
    {
        Dictionary<string, string> t = new Dictionary<string, string>();
        t["yi"] = "i"; t["ya"] = "ia"; t["ye"] = "ie"; t["yao"] = "iao"; t["you"] = "iou";
        t["yan"] = "ian"; t["yin"] = "in"; t["yang"] = "iang"; t["ying"] = "ing"; t["yong"] = "iong";
        t["yu"] = "ü"; t["yue"] = "üe"; t["yuan"] = "üan"; t["yun"] = "ün";
        t["wu"] = "u"; t["wa"] = "ua"; t["wo"] = "uo"; t["wai"] = "uai"; t["wei"] = "uei";
        t["wan"] = "uan"; t["wen"] = "uen"; t["wang"] = "uang"; t["weng"] = "ueng";
        return t;
    }

    private sealed class PinyinFinal
    {
        public List<string> V;
        public string Coda;
    }

    private static PinyinFinal PF(string coda, params string[] vowels)
    {
        return new PinyinFinal { V = new List<string>(vowels), Coda = coda };
    }

    private static readonly Dictionary<string, PinyinFinal> PinyinFinals = BuildPinyinFinals();

    private static Dictionary<string, PinyinFinal> BuildPinyinFinals()
    {
        Dictionary<string, PinyinFinal> t = new Dictionary<string, PinyinFinal>();
        t["a"] = PF(null, "a");
        t["o"] = PF(null, "o");
        t["e"] = PF(null, "ə");
        t["ê"] = PF(null, "ɛ");
        t["i"] = PF(null, "i");
        t["u"] = PF(null, "u");
        t["ü"] = PF(null, "y");
        t["er"] = PF(null, "ə");
        t["ai"] = PF(null, "a", "i");
        t["ei"] = PF(null, "e", "i");
        t["ao"] = PF(null, "a", "u");
        t["ou"] = PF(null, "o", "u");
        t["an"] = PF("n", "a");
        t["en"] = PF("n", "ə");
        t["ang"] = PF("ng", "a");
        t["eng"] = PF("ng", "ə");
        t["ong"] = PF("ng", "o");
        t["ia"] = PF(null, "i", "a");
        t["ie"] = PF(null, "i", "ɛ");
        t["iao"] = PF(null, "i", "a", "u");
        t["iou"] = PF(null, "i", "o", "u");
        t["ian"] = PF("n", "i", "ɛ", "a");
        t["in"] = PF("n", "i");
        t["iang"] = PF("ng", "i", "a");
        t["ing"] = PF("ng", "i");
        t["iong"] = PF("ng", "i", "o");
        t["ua"] = PF(null, "u", "a");
        t["uo"] = PF(null, "u", "o");
        t["uai"] = PF(null, "u", "a", "i");
        t["uei"] = PF(null, "u", "e", "i");
        t["uan"] = PF("n", "u", "a");
        t["uen"] = PF("n", "u", "ə");
        t["uang"] = PF("ng", "u", "a");
        t["ueng"] = PF("ng", "u", "ə");
        t["üe"] = PF(null, "y", "ɛ");
        t["üan"] = PF("n", "y", "ɛ");
        t["ün"] = PF("n", "y");
        t["apical"] = PF(null, "apical");
        return t;
    }

    private static readonly Dictionary<int, double[]> ToneShapes = new Dictionary<int, double[]>
    {
        { 1, new double[] { 0, 0, 0 } },
        { 2, new double[] { -1.5, -0.5, 2.5 } },
        { 3, new double[] { 0, -3.5, -1 } },
        { 4, new double[] { 2.5, 0, -3 } },
        { 0, new double[] { 0, -0.5, -1 } },
    };

    private sealed class ToneRead
    {
        public string BaseText;
        public int Tone;
    }

    private static ToneRead ReadTone(string raw)
    {
        StringBuilder baseSb = new StringBuilder();
        int? tone = null;
        string nfd = raw.Normalize(NormalizationForm.FormD);
        for (int i = 0; i < nfd.Length; i++)
        {
            char ch = nfd[i];
            if (ch == '\u0304') { tone = 1; continue; }
            if (ch == '\u0301') { tone = 2; continue; }
            if (ch == '\u030C') { tone = 3; continue; }
            if (ch == '\u0300') { tone = 4; continue; }
            if (ch == '\u0308')
            {
                if (baseSb.Length > 0) baseSb.Length -= 1;
                baseSb.Append('ü');
                continue;
            }
            baseSb.Append(ch);
        }
        string baseText = baseSb.ToString();
        if (baseText.Length > 0)
        {
            char last = baseText[baseText.Length - 1];
            if (last >= '0' && last <= '5')
            {
                baseText = baseText.Substring(0, baseText.Length - 1);
                tone = last - '0';
            }
        }
        if (!tone.HasValue || tone.Value == 5) tone = 0;
        ToneRead result = new ToneRead();
        result.BaseText = baseText.ToLowerInvariant();
        result.Tone = tone.Value;
        return result;
    }

    private sealed class PinyinParsed
    {
        public string Initial;
        public string Final;
        public int Tone;
        public PinyinFinal Entry;
    }

    private static PinyinParsed ParsePinyin(string raw)
    {
        ToneRead read = ReadTone(raw);
        string s = read.BaseText.Replace("v", "ü");
        if (s.Length == 0) return null;
        for (int i = 0; i < s.Length; i++)
        {
            char c = s[i];
            if (!((c >= 'a' && c <= 'z') || c == 'ü')) return null;
        }
        string initial = "";
        string final = s;
        for (int i = 0; i < PinyinInitials.Length; i++)
        {
            string ini = PinyinInitials[i];
            if (s.StartsWith(ini, StringComparison.Ordinal) && s.Length > ini.Length)
            {
                initial = ini;
                final = s.Substring(ini.Length);
                break;
            }
        }
        if (initial == "y" || initial == "w")
        {
            string expanded;
            if (!ZeroInitial.TryGetValue(initial + final, out expanded)) return null;
            initial = "";
            final = expanded;
        }
        if ((initial == "j" || initial == "q" || initial == "x") && final.StartsWith("u", StringComparison.Ordinal))
        {
            final = "ü" + final.Substring(1);
        }
        if (initial.Length > 0)
        {
            if (final == "iu") final = "iou";
            else if (final == "ui") final = "uei";
            else if (final == "un") final = "uen";
        }
        if (ApicalInitials.Contains(initial) && final == "i") final = "apical";
        PinyinFinal entry;
        if (!PinyinFinals.TryGetValue(final, out entry)) return null;
        return new PinyinParsed { Initial = initial, Final = final, Tone = read.Tone, Entry = entry };
    }

    private static Syllable PinyinSyllable(string raw)
    {
        PinyinParsed p = ParsePinyin(raw);
        if (p == null) return null;
        Onset g;
        if (!GestureTable.TryGetValue(p.Initial, out g)) g = GestureTable[""];
        return new Syllable
        {
            Text = raw,
            Vowels = new List<string>(p.Entry.V),
            Onset = CloneOnset(g),
            Coda = p.Entry.Coda,
            Tone = p.Tone,
            ToneScale = 1,
            Stress = 0,
            Jitter = Unit(Hash(raw), 0x9e37),
            Kind = "pinyin",
        };
    }

    private const string ToneMarkChars = "āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ";

    private static bool ContainsToneMark(string tok)
    {
        for (int i = 0; i < tok.Length; i++)
        {
            if (ToneMarkChars.IndexOf(tok[i]) >= 0) return true;
        }
        return false;
    }

    private static List<string> SplitJsTokens(string s)
    {
        List<string> outList = new List<string>();
        int i = 0;
        while (i < s.Length)
        {
            while (i < s.Length && IsJsWhitespace(s[i])) i++;
            if (i >= s.Length) break;
            int start = i;
            while (i < s.Length && !IsJsWhitespace(s[i])) i++;
            outList.Add(s.Substring(start, i - start));
        }
        return outList;
    }

    private static bool LooksLikePinyin(string src)
    {
        StringBuilder sb = new StringBuilder(src.Length);
        int i = 0;
        while (i < src.Length)
        {
            int end;
            if (src[i] == '[' && TryMatchBracket(src, i, out end))
            {
                sb.Append(' ');
                i = end;
                continue;
            }
            char c = src[i];
            if (c == ',' || c == ';' || c == ':' || c == '.' || c == '!' || c == '?' || c == '…') sb.Append(' ');
            else sb.Append(c);
            i++;
        }
        List<string> tokens = SplitJsTokens(sb.ToString());
        if (tokens.Count == 0 || tokens.Count > 200) return false;
        bool toned = false;
        for (int t = 0; t < tokens.Count; t++)
        {
            string tok = tokens[t];
            string nfd = tok.Normalize(NormalizationForm.FormD);
            StringBuilder bareSb = new StringBuilder();
            for (int k = 0; k < nfd.Length; k++)
            {
                int u = nfd[k];
                if (u >= 0x300 && u <= 0x36f) continue;
                bareSb.Append(nfd[k]);
            }
            string bare = bareSb.ToString().ToLowerInvariant();
            int pos = 0;
            while (pos < bare.Length && bare[pos] >= 'a' && bare[pos] <= 'z') pos++;
            if (pos == 0) return false;
            if (pos < bare.Length)
            {
                if (!(bare.Length - pos == 1 && bare[pos] >= '0' && bare[pos] <= '5')) return false;
            }
            bool lastDigit = bare.Length > 0 && bare[bare.Length - 1] >= '0' && bare[bare.Length - 1] <= '5' && pos < bare.Length;
            if (lastDigit || ContainsToneMark(tok)) toned = true;
        }
        return toned;
    }

    // --------------------------------------------------------------- kana

    private sealed class KanaPart
    {
        public string OnsetName;
        public string Vowel;
    }

    private static readonly Dictionary<char, KanaPart> KanaTable = BuildKanaTable();

    private static Dictionary<char, KanaPart> BuildKanaTable()
    {
        string[] keys = { "", "k", "g", "s", "z", "t", "d", "n", "h", "b", "p", "m", "y", "r", "w", "v" };
        string[][] rows =
        {
            new string[] { "あ", "い", "う", "え", "お" },
            new string[] { "か", "き", "く", "け", "こ" },
            new string[] { "が", "ぎ", "ぐ", "げ", "ご" },
            new string[] { "さ", "し", "す", "せ", "そ" },
            new string[] { "ざ", "じ", "ず", "ぜ", "ぞ" },
            new string[] { "た", "ち", "つ", "て", "と" },
            new string[] { "だ", "ぢ", "づ", "で", "ど" },
            new string[] { "な", "に", "ぬ", "ね", "の" },
            new string[] { "は", "ひ", "ふ", "へ", "ほ" },
            new string[] { "ば", "び", "ぶ", "べ", "ぼ" },
            new string[] { "ぱ", "ぴ", "ぷ", "ぺ", "ぽ" },
            new string[] { "ま", "み", "む", "め", "も" },
            new string[] { "や", null, "ゆ", null, "よ" },
            new string[] { "ら", "り", "る", "れ", "ろ" },
            new string[] { "わ", null, null, null, "を" },
            new string[] { "ゔ", null, null, null, null },
        };
        string[] vowelCols = { "a", "i", "u", "e", "o" };
        Dictionary<char, string> alias = new Dictionary<char, string>();
        alias['し'] = "sh"; alias['ち'] = "ch"; alias['つ'] = "c"; alias['ふ'] = "f";
        alias['じ'] = "j"; alias['ぢ'] = "j"; alias['づ'] = "z";
        Dictionary<char, KanaPart> table = new Dictionary<char, KanaPart>();
        for (int r = 0; r < keys.Length; r++)
        {
            for (int col = 0; col < 5; col++)
            {
                string chStr = rows[r][col];
                if (chStr == null) continue;
                char ch = chStr[0];
                string onsetName = keys[r];
                string aliasOnset;
                if (alias.TryGetValue(ch, out aliasOnset)) onsetName = aliasOnset;
                table[ch] = new KanaPart { OnsetName = onsetName, Vowel = vowelCols[col] };
            }
        }
        table['を'] = new KanaPart { OnsetName = "", Vowel = "o" };
        return table;
    }

    private static readonly Dictionary<char, string> SmallVowels = BuildSmallVowels();

    private static Dictionary<char, string> BuildSmallVowels()
    {
        Dictionary<char, string> t = new Dictionary<char, string>();
        t['ぁ'] = "a"; t['ぃ'] = "i"; t['ぅ'] = "u"; t['ぇ'] = "e"; t['ぉ'] = "o";
        t['ゃ'] = "a"; t['ゅ'] = "u"; t['ょ'] = "o"; t['ゎ'] = "a";
        return t;
    }

    private static readonly HashSet<char> YoonSet = new HashSet<char> { 'ゃ', 'ゅ', 'ょ' };

    private static char ToHiraganaChar(char ch)
    {
        int cp = ch;
        return cp >= 0x30a1 && cp <= 0x30f6 ? (char)(cp - 0x60) : ch;
    }

    private static Syllable KanaSyllable(string text, string onsetName, string vowel, bool nasalOnly, int start, int end)
    {
        Onset g;
        if (!GestureTable.TryGetValue(onsetName, out g)) g = GestureTable[""];
        Syllable syl = new Syllable
        {
            Text = text,
            Vowels = new List<string> { vowel },
            Onset = CloneOnset(g),
            Coda = null,
            Tone = null,
            ToneScale = 1,
            Stress = 0,
            Jitter = Unit(Hash(text), 0x9e37),
            Kind = "kana",
            Moras = 1,
            SrcStart = start,
            SrcEnd = end,
        };
        if (nasalOnly) syl.NasalOnly = true;
        return syl;
    }

    private static List<Syllable> KanaSyllables(string text)
    {
        List<Syllable> outList = new List<Syllable>();
        Syllable prev = null;
        for (int i = 0; i < text.Length; i++)
        {
            char raw = text[i];
            if (raw == 'っ' || raw == 'ッ')
            {
                outList.Add(new Syllable
                {
                    Text = raw.ToString(),
                    Kind = "kana",
                    Pause = true,
                    Moras = 1,
                    SrcStart = i,
                    SrcEnd = i + 1,
                });
                prev = null;
                continue;
            }
            if (raw == 'ー')
            {
                if (prev != null)
                {
                    prev.Moras = (prev.Moras.HasValue ? prev.Moras.Value : 1) + 1;
                    prev.SrcEnd = i + 1;
                }
                continue;
            }
            char ch = ToHiraganaChar(raw);
            if (ch == 'ん')
            {
                prev = KanaSyllable(raw.ToString(), "n", "ə", true, i, i + 1);
                outList.Add(prev);
                continue;
            }
            KanaPart part;
            if (!KanaTable.TryGetValue(ch, out part)) continue;
            string small = null;
            bool hasNext = i + 1 < text.Length;
            char nextCh = hasNext ? ToHiraganaChar(text[i + 1]) : '\0';
            if (hasNext) SmallVowels.TryGetValue(nextCh, out small);
            if (small != null && (YoonSet.Contains(nextCh) || part.OnsetName != ""))
            {
                prev = KanaSyllable(text.Substring(i, 2), part.OnsetName, small, false, i, i + 2);
                outList.Add(prev);
                i += 1;
                continue;
            }
            prev = KanaSyllable(raw.ToString(), part.OnsetName, part.Vowel, false, i, i + 1);
            outList.Add(prev);
        }
        return outList;
    }

    // ---------------------------------------------------------- note marks

    private sealed class NoteParsed
    {
        public int Midi;
        public double? Beats;
        public double? Gain;
    }

    private static int NoteStepFor(char c)
    {
        switch (c)
        {
            case 'c': return 0;
            case 'd': return 2;
            case 'e': return 4;
            case 'f': return 5;
            case 'g': return 7;
            case 'a': return 9;
            case 'b': return 11;
            default: return 0;
        }
    }

    private static double ParseJsNumber(string token)
    {
        try
        {
            return double.Parse(token, CultureInfo.InvariantCulture);
        }
        catch (OverflowException)
        {
            return double.PositiveInfinity;
        }
    }

    private static NoteParsed ParseNote(string raw)
    {
        string s = TrimJs(raw ?? "").ToLowerInvariant();
        if (s.Length < 2) return null;
        char letter = s[0];
        if (letter < 'a' || letter > 'g') return null;
        int i = 1;
        string accidental = "";
        if (i < s.Length && (s[i] == '#' || s[i] == '♯' || s[i] == 'b' || s[i] == '♭'))
        {
            accidental = s[i].ToString();
            i++;
        }
        bool neg = false;
        if (i < s.Length && s[i] == '-')
        {
            neg = true;
            i++;
        }
        int digitStart = i;
        while (i < s.Length && IsDigitChar(s[i])) i++;
        int digitCount = i - digitStart;
        if (digitCount < 1 || digitCount > 2) return null;
        int octave = int.Parse(s.Substring(digitStart, digitCount), CultureInfo.InvariantCulture);
        if (neg) octave = -octave;

        double? beats = null;
        double? gain = null;
        int group = 0;
        while (i < s.Length && s[i] == ':' && group < 2)
        {
            i++;
            int numStart = i;
            while (i < s.Length && IsDigitChar(s[i])) i++;
            if (i == numStart) return null;
            if (i < s.Length && s[i] == '.')
            {
                i++;
                int fracStart = i;
                while (i < s.Length && IsDigitChar(s[i])) i++;
                if (i == fracStart) return null;
            }
            double val = ParseJsNumber(s.Substring(numStart, i - numStart));
            if (group == 0) beats = val;
            else gain = val;
            group++;
        }
        if (i != s.Length) return null;

        int accidentalVal = 0;
        if (accidental == "#" || accidental == "♯") accidentalVal = 1;
        else if (accidental.Length > 0) accidentalVal = -1;
        int midi = (octave + 1) * 12 + NoteStepFor(letter) + accidentalVal;
        if (midi < 0 || midi > 127) return null;
        if (beats.HasValue && !(IsNum(beats.Value) && beats.Value > 0)) return null;
        if (gain.HasValue && !(IsNum(gain.Value) && gain.Value >= 0)) return null;
        NoteParsed result = new NoteParsed();
        result.Midi = midi;
        result.Beats = beats.HasValue ? (double?)Clamp(beats.Value, 0.05, 32) : null;
        result.Gain = gain.HasValue ? (double?)Clamp(gain.Value, 0, 4) : null;
        return result;
    }

    private static readonly string[] NoteNames =
        { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" };

    private static string NoteName(double midi)
    {
        double rounded = JRound(midi);
        if (!IsNum(rounded) || rounded < 0 || rounded > 127) return null;
        int n = (int)rounded;
        return NoteNames[n % 12] + (n / 12 - 1).ToString(CultureInfo.InvariantCulture);
    }

    private static List<NoteParsed> NotesOf(string raw, Sf sf)
    {
        List<NoteParsed> outList = new List<NoteParsed>();
        int i = 0;
        while (i < raw.Length)
        {
            int end;
            if (raw[i] == '[' && TryMatchBracket(raw, i, out end))
            {
                string content = raw.Substring(i + 1, end - i - 2);
                NoteParsed note = ParseNote(content);
                if (note == null) sf.Warnings.Add("Unreadable note mark \"[" + content + "]\"");
                else outList.Add(note);
                i = end;
            }
            else
            {
                i++;
            }
        }
        return outList;
    }

    private static void AttachNotes(Syllable syl, List<NoteParsed> marks)
    {
        if (marks.Count == 0) return;
        if (syl.Notes == null) syl.Notes = new List<int>();
        for (int i = 0; i < marks.Count; i++) syl.Notes.Add(marks[i].Midi);
        for (int i = 0; i < marks.Count; i++)
        {
            if (marks[i].Beats.HasValue) { syl.NoteBeats = marks[i].Beats; break; }
        }
        for (int i = 0; i < marks.Count; i++)
        {
            if (marks[i].Gain.HasValue) { syl.NoteGain = marks[i].Gain; break; }
        }
    }

    // ------------------------------------------- syllable factory & clauses

    private static Syllable HashSyllable(string text, string kind)
    {
        uint seed = Hash(text);
        string[] pool = { "a", "a", "o", "e", "e", "i", "u", "ə", "æ" };
        int roll = Pick(seed, 0x2f1b, 20);
        string type;
        if (roll < 12) type = "none";
        else if (roll < 15) type = "liquid";
        else if (roll < 17) type = "nasal";
        else if (roll < 19) type = "fric";
        else type = "stop";
        int tr = Pick(seed, 0x7c3a, 11);
        int tone;
        if (tr < 3) tone = 1;
        else if (tr < 6) tone = 2;
        else if (tr < 8) tone = 3;
        else if (tr < 10) tone = 4;
        else tone = 0;
        return new Syllable
        {
            Text = text,
            Vowels = new List<string> { pool[Pick(seed, 0x51ed, pool.Length)] },
            Onset = GestureOf(type),
            Coda = null,
            Tone = tone,
            ToneScale = 0.85,
            Stress = 0,
            Jitter = Unit(seed, 0x9e37),
            Kind = kind,
        };
    }

    private static Syllable MakeSyllable(string text, List<string> vowels, string onsetName, string coda, int? tone, double? toneScale, int stress, string kind)
    {
        uint seed = Hash(text + "|" + string.Join("", vowels.ToArray()));
        return new Syllable
        {
            Text = text,
            Vowels = new List<string>(vowels),
            Onset = GestureOf(onsetName ?? "none"),
            Coda = coda,
            Tone = tone,
            ToneScale = toneScale.HasValue ? toneScale.Value : 1,
            Stress = stress != 0 ? 1 : 0,
            Jitter = Unit(seed, 0x9e37),
            Kind = kind,
        };
    }

    private static List<Syllable> LetterSyllables(string word)
    {
        List<Syllable> outList = new List<Syllable>();
        for (int i = 0; i < word.Length; i++)
        {
            char lc = char.ToLowerInvariant(word[i]);
            LetterName name;
            if (!LetterNames.TryGetValue(lc, out name)) continue;
            Syllable syl = MakeSyllable(word[i].ToString(), name.Vowels, name.OnsetName, null, null, null, 0, "latin");
            syl.SrcStart = i;
            syl.SrcEnd = i + 1;
            outList.Add(syl);
        }
        return outList;
    }

    private static bool IsAcronym(string word)
    {
        if (word.Length < 2 || word.Length > 5) return false;
        for (int i = 0; i < word.Length; i++)
        {
            if (word[i] < 'A' || word[i] > 'Z') return false;
        }
        return true;
    }

    private static List<Syllable> WordSyllables(string word, Sf sf)
    {
        if (sf.ReadAcronyms && IsAcronym(word)) return LetterSyllables(word);
        if (sf.Granularity == "char") return LetterSyllables(word);
        List<RawSpec> specs = SyllabifyWord(word);
        List<Syllable> outList = new List<Syllable>();
        for (int i = 0; i < specs.Count; i++)
        {
            RawSpec spec = specs[i];
            outList.Add(MakeSyllable(spec.Chunk, spec.Vowels, spec.OnsetName, spec.Coda, null, null, spec.Stress, "latin"));
        }
        return outList;
    }

    private static List<Syllable> MarkSpan(List<Syllable> list, int start, int end)
    {
        for (int i = 0; i < list.Count; i++)
        {
            list[i].SrcStart = start;
            list[i].SrcEnd = end;
        }
        return list;
    }

    private static List<Syllable> TextSyllables(string text, Sf sf, int baseOffset)
    {
        List<Syllable> outList = new List<Syllable>();
        Syllable last = null;
        List<Token> tokens = Tokenize(text);
        for (int ti = 0; ti < tokens.Count; ti++)
        {
            Token tok = tokens[ti];
            int start = baseOffset + tok.Index;
            int end = start + tok.Text.Length;

            if (tok.Type == "note")
            {
                List<NoteParsed> notes = NotesOf(tok.Text, sf);
                if (notes.Count == 0) continue;
                if (last != null) AttachNotes(last, notes);
                else sf.Warnings.Add("Note mark \"" + tok.Text + "\" has no audible character before it");
                continue;
            }

            List<Syllable> list = new List<Syllable>();

            if (tok.Type == "number" && sf.ReadNumbers)
            {
                List<Syllable> words = TextSyllables(SpellNumber(tok.Text, sf.Language), sf, 0);
                MarkSpan(words, start, end);
                if (words.Count > 0)
                {
                    for (int wi = 0; wi < words.Count; wi++)
                    {
                        if (!words[wi].Pause) { last = words[wi]; break; }
                    }
                }
                outList.AddRange(words);
                continue;
            }

            if (tok.Type == "word")
            {
                list = WordSyllables(tok.Text, sf);
                if (sf.Granularity == "char" || (sf.ReadAcronyms && IsAcronym(tok.Text)))
                {
                    for (int wi = 0; wi < list.Count; wi++)
                    {
                        if (list[wi].SrcStart.HasValue) list[wi].SrcStart = list[wi].SrcStart.Value + start;
                        if (list[wi].SrcEnd.HasValue) list[wi].SrcEnd = list[wi].SrcEnd.Value + start;
                    }
                }
                else
                {
                    MarkSpan(list, start, end);
                }
            }
            else if (tok.Type == "number")
            {
                for (int di = 0; di < tok.Text.Length; di++)
                {
                    list.Add(HashSyllable(tok.Text[di].ToString(), "other"));
                }
                MarkSpan(list, start, end);
            }
            else if (tok.Type == "kana")
            {
                list = KanaSyllables(tok.Text);
                for (int wi = 0; wi < list.Count; wi++)
                {
                    if (list[wi].SrcStart.HasValue) list[wi].SrcStart = list[wi].SrcStart.Value + start;
                    if (list[wi].SrcEnd.HasValue) list[wi].SrcEnd = list[wi].SrcEnd.Value + start;
                }
            }
            else if (tok.Type == "cjk")
            {
                list = MarkSpan(new List<Syllable> { HashSyllable(tok.Text, "cjk") }, start, end);
            }
            else if (Speakable(tok.Text))
            {
                list = MarkSpan(new List<Syllable> { HashSyllable(tok.Text, "other") }, start, end);
            }

            if (list.Count == 0) continue;
            List<Syllable> sounding = new List<Syllable>();
            for (int wi = 0; wi < list.Count; wi++) if (!list[wi].Pause) sounding.Add(list[wi]);
            if (sounding.Count > 0)
            {
                last = tok.Type == "kana" ? sounding[sounding.Count - 1] : sounding[0];
            }
            int wordId = sf.Word;
            sf.Word++;
            for (int wi = 0; wi < list.Count; wi++)
            {
                list[wi].WordId = wordId;
                outList.Add(list[wi]);
            }
        }
        return outList;
    }

    private static bool IsBracketSuffix(string s, int pos)
    {
        int p = pos;
        int groups = 0;
        while (p < s.Length)
        {
            int end;
            if (!TryMatchBracket(s, p, out end)) return false;
            p = end;
            groups++;
        }
        return groups >= 1 && p == s.Length;
    }

    private static List<Syllable> PinyinClause(string text, Sf sf, int baseOffset)
    {
        List<Syllable> outList = new List<Syllable>();
        int i = 0;
        while (i < text.Length)
        {
            while (i < text.Length && IsJsWhitespace(text[i])) i++;
            if (i >= text.Length) break;
            int tokStart = i;
            while (i < text.Length && !IsJsWhitespace(text[i])) i++;
            string raw = text.Substring(tokStart, i - tokStart);
            int start = baseOffset + tokStart;
            int end = start + raw.Length;

            string prefix = null;
            string suffix = null;
            bool hasMarks = false;
            if (sf.NoteMarks)
            {
                for (int p = 0; p < raw.Length; p++)
                {
                    if (raw[p] == '[' && IsBracketSuffix(raw, p))
                    {
                        prefix = raw.Substring(0, p);
                        suffix = raw.Substring(p);
                        hasMarks = true;
                        break;
                    }
                }
            }

            if (hasMarks && prefix.Length == 0)
            {
                NotesOf(suffix, sf);
                sf.Warnings.Add("Note mark \"" + raw + "\" has no audible character before it");
                continue;
            }

            string tok = hasMarks ? prefix : raw;
            List<NoteParsed> notes = hasMarks ? NotesOf(suffix, sf) : new List<NoteParsed>();
            Syllable syl = PinyinSyllable(tok);
            if (syl != null)
            {
                AttachNotes(syl, notes);
                syl.WordId = sf.Word;
                sf.Word++;
                syl.SrcStart = start;
                syl.SrcEnd = hasMarks && prefix.Length > 0 ? start + prefix.Length : end;
                outList.Add(syl);
            }
            else
            {
                sf.Warnings.Add("Pinyin \"" + tok + "\" could not be parsed; reading it as plain text");
                List<Syllable> fallback = TextSyllables(raw, sf, start);
                outList.AddRange(fallback);
            }
        }
        return outList;
    }

    private static List<Syllable> SyllablesOf(string text, Sf sf, int baseOffset)
    {
        return sf.Mode == "pinyin" ? PinyinClause(text, sf, baseOffset) : TextSyllables(text, sf, baseOffset);
    }

    // ------------------------------------------------------------ prosody

    private sealed class BuiltClause
    {
        public string Mark;
        public List<Syllable> Syllables;
    }

    private sealed class BuiltSentence
    {
        public string Kind;
        public string End;
        public List<BuiltClause> Clauses;
    }

    private static IEnumerable<BuiltSentence> ExpandSentences(string src, Sf sf)
    {
        foreach (RawSentence s in Segment(src))
        {
            List<BuiltClause> clauses = new List<BuiltClause>();
            for (int ci = 0; ci < s.Clauses.Count; ci++)
            {
                RawClause cl = s.Clauses[ci];
                clauses.Add(new BuiltClause
                {
                    Mark = cl.Mark,
                    Syllables = SyllablesOf(cl.Text, sf, cl.Start),
                });
            }
            bool anySounding = false;
            for (int ci = 0; ci < clauses.Count && !anySounding; ci++)
            {
                for (int si2 = 0; si2 < clauses[ci].Syllables.Count; si2++)
                {
                    if (!clauses[ci].Syllables[si2].Pause) { anySounding = true; break; }
                }
            }
            if (anySounding)
            {
                yield return new BuiltSentence { Kind = s.Kind, End = s.End, Clauses = clauses };
            }
        }
    }

    private static double TerminalAt(string kind, double p, Contours c)
    {
        switch (kind)
        {
            case "question": return Lerp(-1, c.Question.Value, p);
            case "exclaim": return c.Exclaim.Value * (1 - 0.35 * p);
            case "ellipsis": return Lerp(-0.5, c.Ellipsis.Value, p);
            case "comma": return c.Comma.Value * p;
            default: return c.Statement.Value * p;
        }
    }

    private static List<string> DedupWarnings(List<string> warnings)
    {
        List<string> outList = new List<string>();
        HashSet<string> seen = new HashSet<string>();
        for (int i = 0; i < warnings.Count; i++)
        {
            if (seen.Add(warnings[i])) outList.Add(warnings[i]);
        }
        return outList;
    }

    private static Plan BuildPlan(IEnumerable<BuiltSentence> sentences, string src, Sf sf,
        double? tempoOpt, double? pauseScaleOpt, double maxDuration, Contours contours, double? registerOpt)
    {
        double tempo = Clamp(tempoOpt.HasValue ? tempoOpt.Value : 7, 1, 30);
        double baseDur = 1.0 / tempo;
        double pauseScale = Clamp(pauseScaleOpt.HasValue ? pauseScaleOpt.Value : 1, 0.2, 3);
        Contours c = contours;
        double register = registerOpt.HasValue && IsNum(registerOpt.Value) ? registerOpt.Value : 74.0;

        List<PlanEvent> events = new List<PlanEvent>();
        List<Cue> cues = new List<Cue>();
        bool notesUsed = false;
        double t = 0.06;
        bool truncated = false;
        bool breakOuter = false;
        int si = 0;

        foreach (BuiltSentence sentence in sentences)
        {
            if (maxDuration <= 0)
            {
                truncated = true;
                break;
            }
            int total = 0;
            for (int ci = 0; ci < sentence.Clauses.Count; ci++) total += sentence.Clauses[ci].Syllables.Count;
            if (total == 0) continue;

            int done = 0;
            for (int ci = 0; ci < sentence.Clauses.Count; ci++)
            {
                BuiltClause clause = sentence.Clauses[ci];
                int n = clause.Syllables.Count;
                bool lastClause = ci == sentence.Clauses.Count - 1;
                if (n == 0) continue;

                int lastReal = -1;
                for (int li = 0; li < n; li++)
                {
                    if (!clause.Syllables[li].Pause) lastReal = li;
                }

                for (int k = 0; k < n; k++)
                {
                    Syllable syl = clause.Syllables[k];
                    if (syl.Pause)
                    {
                        double hold = baseDur * (syl.Moras.HasValue ? syl.Moras.Value : 1);
                        PlanEvent pauseEv = new PlanEvent
                        {
                            Kind = "pause",
                            T0 = t,
                            T1 = t + hold,
                            Reason = syl.Text,
                            After = "mora",
                        };
                        if (syl.SrcStart.HasValue)
                        {
                            pauseEv.SrcStart = syl.SrcStart;
                            pauseEv.SrcEnd = syl.SrcEnd;
                        }
                        events.Add(pauseEv);
                        t += hold;
                        if (t > maxDuration)
                        {
                            truncated = true;
                            breakOuter = true;
                            break;
                        }
                        continue;
                    }

                    bool clauseLast = k == lastReal;
                    bool sentenceLast = lastClause && clauseLast;
                    double pos = (done + k + 0.5) / total;

                    double accent = 0;
                    if (syl.Stress != 0)
                    {
                        accent = c.Accent.Value;
                    }
                    else if (k == n - 2 && n >= 2 && syl.Kind == "cjk" && clause.Syllables[k].Kind == "cjk")
                    {
                        accent = c.CjkAccent.Value;
                    }

                    double[] shape;
                    if (syl.Tone.HasValue)
                    {
                        double[] found;
                        shape = ToneShapes.TryGetValue(syl.Tone.Value, out found) ? found : new double[] { 0, 0 };
                    }
                    else
                    {
                        shape = new double[] { 0, 0 };
                    }

                    string termKind = null;
                    if (sentenceLast) termKind = sentence.Kind;
                    else if (clauseLast) termKind = "comma";

                    double decl = Lerp(c.Decline[0], c.Decline[1], pos);

                    List<double> pitch;
                    bool manual = syl.Notes != null && syl.Notes.Count > 0;
                    if (manual)
                    {
                        notesUsed = true;
                        pitch = new List<double>();
                        for (int ni = 0; ni < syl.Notes.Count; ni++) pitch.Add(syl.Notes[ni] - register);
                    }
                    else
                    {
                        pitch = new List<double>();
                        for (int ai = 0; ai < shape.Length; ai++)
                        {
                            double p = shape.Length == 1 ? 0 : (double)ai / (shape.Length - 1);
                            double v = shape[ai] * syl.ToneScale + decl + accent
                                + (termKind != null ? TerminalAt(termKind, p, c) : 0);
                            pitch.Add(v);
                        }
                    }

                    double factor;
                    if (syl.Kind == "kana")
                    {
                        factor = sentenceLast ? 1.4 : clauseLast ? 1.08 : 0.85;
                    }
                    else
                    {
                        factor = sentenceLast ? 1.55 : clauseLast ? 1.35 : syl.Stress != 0 ? 0.92 : 0.78;
                    }

                    double durInner = syl.NoteBeats.HasValue
                        ? syl.NoteBeats.Value
                        : factor * (syl.Tone.HasValue && syl.Tone.Value == 3 ? 1.08 : 1) * (syl.Moras.HasValue ? syl.Moras.Value : 1);
                    double dur = Math.Max(0.03, baseDur * durInner);
                    double ampBase = sentence.Kind == "exclaim" ? 1.22 : sentence.Kind == "ellipsis" ? 0.86 : 1;
                    double amp = ampBase * (syl.NoteGain.HasValue ? syl.NoteGain.Value : 1);

                    double evT0 = t;
                    PlanEvent ev = new PlanEvent
                    {
                        Kind = "syl",
                        T0 = evT0,
                        T1 = evT0 + dur,
                        Text = syl.Text,
                        WordId = syl.WordId,
                        Vowels = new List<string>(syl.Vowels),
                        Onset = CloneOnset(syl.Onset),
                        Coda = syl.Coda,
                        Pitch = new List<double>(pitch),
                        Amp = amp,
                        Stress = syl.Stress != 0 ? 1 : 0,
                        Tone = syl.Tone,
                        Jitter = syl.Jitter,
                        KindOf = syl.Kind,
                        PhraseId = si,
                        Terminal = sentenceLast,
                        FinalSyl = clauseLast,
                    };
                    if (manual) ev.Notes = new List<int>(syl.Notes);
                    if (syl.SrcStart.HasValue)
                    {
                        ev.SrcStart = syl.SrcStart;
                        ev.SrcEnd = syl.SrcEnd;
                    }
                    if (syl.Kind == "kana")
                    {
                        ev.Moras = syl.Moras;
                        ev.NasalOnly = syl.NasalOnly;
                    }
                    events.Add(ev);

                    Cue cue = new Cue
                    {
                        I = cues.Count,
                        Text = syl.Text,
                        T0 = evT0,
                        T1 = evT0 + dur,
                        Pitch = pitch[0],
                        Vowel = syl.Vowels[0],
                        Onset = syl.Onset.Type,
                        Stress = syl.Stress != 0 ? 1 : 0,
                        Tone = syl.Tone,
                        Mouth = MouthOf(syl.Vowels[0]),
                    };
                    if (manual) cue.Note = NoteName(syl.Notes[0]);
                    if (syl.SrcStart.HasValue)
                    {
                        cue.SrcStart = syl.SrcStart;
                        cue.SrcEnd = syl.SrcEnd;
                    }
                    cues.Add(cue);

                    t += dur;
                    if (k + 1 < n)
                    {
                        Syllable next = clause.Syllables[k + 1];
                        bool cjkRun = syl.Kind == "cjk" && next.Kind == "cjk";
                        t += baseDur * (cjkRun || next.WordId == syl.WordId ? 0.15 : 0.22);
                    }
                    if (t > maxDuration)
                    {
                        truncated = true;
                        breakOuter = true;
                        break;
                    }
                }

                if (breakOuter) break;
                string mark = lastClause ? sentence.End : clause.Mark;
                double pause = PauseFor(mark) * pauseScale;
                if (pause > 0)
                {
                    events.Add(new PlanEvent
                    {
                        Kind = "pause",
                        T0 = t,
                        T1 = t + pause,
                        Reason = mark,
                        After = lastClause ? "terminal" : "clause",
                    });
                    t += pause;
                }
                if (t > maxDuration)
                {
                    truncated = true;
                    breakOuter = true;
                    break;
                }
                done += n;
            }

            if (breakOuter) break;
            si += 1;
        }

        Plan plan = new Plan
        {
            Version = PlanVersion,
            Text = src,
            Mode = sf.Mode,
            Language = sf.Language,
            Granularity = sf.Granularity ?? "syllable",
            Tempo = tempo,
            Events = events,
            Cues = cues,
            Duration = events.Count > 0 ? t : 0,
            Truncated = truncated,
            Warnings = DedupWarnings(sf.Warnings),
        };
        if (notesUsed) plan.Register = register;
        return plan;
    }

    private static void RescalePlan(Plan plan, double factor)
    {
        if (!(factor > 0) || !IsNum(factor) || factor == 1) return;
        for (int i = 0; i < plan.Events.Count; i++)
        {
            plan.Events[i].T0 *= factor;
            plan.Events[i].T1 *= factor;
        }
        for (int i = 0; i < plan.Cues.Count; i++)
        {
            plan.Cues[i].T0 *= factor;
            plan.Cues[i].T1 *= factor;
        }
        plan.Duration *= factor;
        plan.Tempo /= factor;
    }

    private static void CheckAnalyzeNumber(double? value, string key, bool nonNegative)
    {
        if (!value.HasValue) return;
        double v = value.Value;
        if (!IsNum(v) || (nonNegative && v < 0))
        {
            throw Err("BEEP_OPTION", key + " must be a non-negative finite number");
        }
    }

    /// <summary>
    /// Analyze text into a Plan (the score), without rendering audio.
    /// Pitches in the plan are relative semitones to the register that
    /// was in effect (the voice register when called through Speak).
    /// </summary>
    public static Plan Analyze(string text, Options options = null)
    {
        Options opts = options ?? new Options();
        CheckAnalyzeNumber(opts.Tempo, "tempo", false);
        CheckAnalyzeNumber(opts.PauseScale, "pauseScale", false);
        CheckAnalyzeNumber(opts.MaxDuration, "maxDuration", true);
        CheckAnalyzeNumber(opts.TargetDuration, "targetDuration", true);
        if (opts.TargetDuration.HasValue && opts.TargetDuration.Value <= 0)
        {
            throw Err("BEEP_OPTION", "targetDuration must be greater than 0");
        }
        string granularity = opts.Granularity ?? "syllable";
        if (granularity != "syllable" && granularity != "char")
        {
            throw Err("BEEP_OPTION", "granularity must be 'syllable' or 'char' (got \"" + granularity + "\")");
        }
        Contours contours = ResolveContours(opts.Contours, DefaultContours(), "contours");
        string noteMarks = opts.NoteMarks ?? "off";
        if (noteMarks != "off" && noteMarks != "auto")
        {
            throw Err("BEEP_OPTION", "noteMarks must be 'off' or 'auto' (got \"" + noteMarks + "\")");
        }
        if (opts.Register.HasValue && (!IsNum(opts.Register.Value) || opts.Register.Value < 0 || opts.Register.Value > 127))
        {
            throw Err("BEEP_OPTION", "register must be a MIDI note between 0 and 127 (got " + FmtNum(opts.Register.Value) + ")");
        }

        string src = NormalizeText(text, noteMarks == "auto");
        string language = !string.IsNullOrEmpty(opts.Language) && opts.Language != "auto"
            ? opts.Language
            : DetectLanguage(src);
        string mode = !string.IsNullOrEmpty(opts.Mode) && opts.Mode != "auto"
            ? opts.Mode
            : (LooksLikePinyin(src) ? "pinyin" : "text");
        if (mode != "text" && mode != "pinyin")
        {
            throw Err("BEEP_OPTION", "mode must be 'text' or 'pinyin' (got \"" + mode + "\")");
        }

        Sf sf = new Sf
        {
            Mode = mode,
            Language = language,
            NoteMarks = noteMarks == "auto",
            ReadNumbers = opts.ReadNumbers.HasValue ? opts.ReadNumbers.Value : true,
            ReadAcronyms = opts.ReadAcronyms.HasValue ? opts.ReadAcronyms.Value : true,
            Granularity = granularity,
            Warnings = new List<string>(),
            Word = 0,
        };

        Plan plan = BuildPlan(
            ExpandSentences(src, sf),
            src,
            sf,
            opts.Tempo,
            opts.PauseScale,
            opts.MaxDuration.HasValue ? opts.MaxDuration.Value : 600,
            contours,
            opts.Register);

        if (opts.TargetDuration.HasValue && IsNum(opts.TargetDuration.Value)
            && opts.TargetDuration.Value > 0 && plan.Duration > 0)
        {
            RescalePlan(plan, opts.TargetDuration.Value / plan.Duration);
        }
        return plan;
    }

    // ------------------------------------------------------------------ DSP

    private sealed class SourceOsc
    {
        private readonly bool _pulse;
        private readonly int _sr;
        private readonly double _w;
        private double _ph;

        public SourceOsc(string kind, int sr, double width)
        {
            _pulse = kind == "pulse";
            _sr = sr;
            _w = Clamp(width, 0.05, 0.95);
            _ph = 0;
        }

        private static double SawAt(double ph, double dt)
        {
            double v = 2 * ph - 1;
            if (ph < dt)
            {
                double t = ph / dt;
                v -= t + t - t * t - 1;
            }
            else if (ph > 1 - dt)
            {
                double t = (ph - 1) / dt;
                v -= t * t + t + t + 1;
            }
            return v;
        }

        public double Next(double f)
        {
            double dt = f / _sr;
            _ph += dt;
            if (_ph >= 1) _ph -= 1;
            if (!_pulse) return SawAt(_ph, dt);
            double shifted = _ph + 1 - _w;
            return 0.5 * (SawAt(_ph, dt) - SawAt(shifted >= 1 ? shifted - 1 : shifted, dt));
        }
    }

    private sealed class TiltFilter
    {
        private readonly double _k;
        private double _y1;
        private double _y2;

        public TiltFilter(int sr, double fc)
        {
            _k = 1 - Math.Exp((-Tau * Clamp(fc, 20, sr * 0.45)) / sr);
            _y1 = 0;
            _y2 = 0;
        }

        public double Next(double x)
        {
            _y1 += (x - _y1) * _k;
            _y2 += (_y1 - _y2) * _k;
            return _y2;
        }
    }

    private sealed class SvfFilter
    {
        private readonly int _sr;
        private double _ic1;
        private double _ic2;
        private double _a1;
        private double _a2;
        private double _a3;

        public SvfFilter(int sr)
        {
            _sr = sr;
            _ic1 = 0;
            _ic2 = 0;
            _a1 = 0;
            _a2 = 0;
            _a3 = 0;
        }

        public void Set(double fc, double q)
        {
            double g = Math.Tan((Math.PI * Clamp(fc, 10, _sr * 0.45)) / _sr);
            double k = 1 / Math.Max(0.1, q);
            _a1 = 1 / (1 + g * (g + k));
            _a2 = g * _a1;
            _a3 = g * _a2;
        }

        public double Bp(double x)
        {
            double v3 = x - _ic2;
            double v1 = _a1 * _ic1 + _a2 * v3;
            double v2 = _ic2 + _a2 * _ic1 + _a3 * v3;
            _ic1 = 2 * v1 - _ic1;
            _ic2 = 2 * v2 - _ic2;
            return v1;
        }
    }

    private static double OnsetLead(Onset onset)
    {
        if (onset.Lead.HasValue) return onset.Lead.Value;
        switch (onset.Type)
        {
            case "stop": return 0.03;
            case "fric": return 0.05;
            case "nasal": return 0.032;
            case "liquid": return 0.036;
            default: return 0;
        }
    }

    private static List<double[]> ResolveVowelTargets(PlanEvent ev, Dictionary<string, double[]> table)
    {
        List<string> list = ev.Vowels != null && ev.Vowels.Count > 0 ? ev.Vowels : new List<string> { "a" };
        List<double[]> stops = new List<double[]>();
        for (int i = 0; i < list.Count; i++)
        {
            double[] found;
            if (list[i] != null && table.TryGetValue(list[i], out found)) stops.Add(found);
            else stops.Add(table["a"]);
        }
        return stops;
    }

    private static void VowelTargetsAt(List<double[]> stops, double p, double[] outTarget)
    {
        if (stops.Count == 1)
        {
            double[] f = stops[0];
            outTarget[0] = f[0];
            outTarget[1] = f[1];
            outTarget[2] = f[2];
            return;
        }
        double reach = stops.Count >= 3 ? 0.85 : 0.6;
        double q = Clamp(p / reach, 0, 1) * (stops.Count - 1);
        int i0 = Math.Min(stops.Count - 2, (int)Math.Floor(q));
        double w = q - i0;
        double[] a = stops[i0];
        double[] b = stops[i0 + 1];
        for (int k = 0; k < 3; k++) outTarget[k] = Lerp(a[k], b[k], w);
    }

    private static double SampleAnchors(List<double> anchors, double p)
    {
        List<double> a = anchors != null && anchors.Count > 0 ? anchors : new List<double> { 0 };
        if (a.Count == 1) return a[0];
        double x = Clamp(p, 0, 1) * (a.Count - 1);
        int i = Math.Min(a.Count - 2, (int)Math.Floor(x));
        return Lerp(a[i], a[i + 1], x - i);
    }

    private static void AddReverb(float[] buf, int sr, double mix)
    {
        int[] combLens = new int[4];
        // JS uses fractional millisecond lengths rounded to samples.
        double[] combMsF = { 29.7, 37.1, 41.1, 43.7 };
        for (int ci = 0; ci < 4; ci++)
        {
            combLens[ci] = Math.Max(1, (int)JRound((combMsF[ci] / 1000.0) * sr));
        }
        float[] c0 = new float[combLens[0]];
        float[] c1 = new float[combLens[1]];
        float[] c2 = new float[combLens[2]];
        float[] c3 = new float[combLens[3]];
        int n0 = c0.Length;
        int n1 = c1.Length;
        int n2 = c2.Length;
        int n3 = c3.Length;
        int i0 = 0;
        int i1 = 0;
        int i2 = 0;
        int i3 = 0;
        float[] ap0 = new float[Math.Max(1, (int)JRound((5.0 / 1000.0) * sr))];
        float[] ap1 = new float[Math.Max(1, (int)JRound((1.7 / 1000.0) * sr))];
        int m0 = ap0.Length;
        int m1 = ap1.Length;
        int j0 = 0;
        int j1 = 0;
        double fb = 0.78;
        double g = 0.7;
        double dry = 1 - mix * 0.6;
        for (int n = 0; n < buf.Length; n++)
        {
            double x = buf[n];
            float y0 = c0[i0];
            c0[i0] = (float)(x + y0 * fb);
            i0 = i0 + 1 == n0 ? 0 : i0 + 1;
            float y1 = c1[i1];
            c1[i1] = (float)(x + y1 * fb);
            i1 = i1 + 1 == n1 ? 0 : i1 + 1;
            float y2 = c2[i2];
            c2[i2] = (float)(x + y2 * fb);
            i2 = i2 + 1 == n2 ? 0 : i2 + 1;
            float y3 = c3[i3];
            c3[i3] = (float)(x + y3 * fb);
            i3 = i3 + 1 == n3 ? 0 : i3 + 1;
            double wet = 0;
            wet += y0;
            wet += y1;
            wet += y2;
            wet += y3;
            wet *= 0.25;
            float a0 = ap0[j0];
            double v0 = -g * wet + a0;
            ap0[j0] = (float)(wet + g * v0);
            j0 = j0 + 1 == m0 ? 0 : j0 + 1;
            wet = v0;
            float a1v = ap1[j1];
            double v1 = -g * wet + a1v;
            ap1[j1] = (float)(wet + g * v1);
            j1 = j1 + 1 == m1 ? 0 : j1 + 1;
            wet = v1;
            buf[n] = (float)(x * dry + wet * mix * 0.6);
        }
    }

    private static void DcBlock(float[] buf)
    {
        double x1 = 0;
        double y1 = 0;
        for (int i = 0; i < buf.Length; i++)
        {
            double x = buf[i];
            double y = x - x1 + 0.995 * y1;
            x1 = x;
            y1 = y;
            buf[i] = (float)y;
        }
    }

    private static void ValidatePlan(Plan plan)
    {
        if (plan == null || plan.Version != PlanVersion)
        {
            throw Err("BEEP_PLAN", "Invalid plan: expected an analyze() result with version " + PlanVersion);
        }
        if (plan.Events == null)
        {
            throw Err("BEEP_PLAN", "plan.events must be an array");
        }
        if (!IsNum(plan.Duration) || plan.Duration < 0)
        {
            throw Err("BEEP_PLAN", "plan.duration must be a non-negative number");
        }
        double prev = double.NegativeInfinity;
        for (int i = 0; i < plan.Events.Count; i++)
        {
            PlanEvent ev = plan.Events[i];
            if (ev == null || !IsNum(ev.T0) || !IsNum(ev.T1) || ev.T1 < ev.T0)
            {
                throw Err("BEEP_PLAN", "plan.events contains an invalid time range");
            }
            if (ev.T0 < prev - 1e-9)
            {
                throw Err("BEEP_PLAN", "plan.events must be sorted by t0");
            }
            prev = ev.T0;
        }
    }

    private static double ResolveNormalize(object value)
    {
        if (value == null) return 0;
        if (value is bool)
        {
            return (bool)value ? 0.98 : 0;
        }
        double target;
        try
        {
            string s = value as string;
            if (s != null) target = double.Parse(s, CultureInfo.InvariantCulture);
            else target = Convert.ToDouble(value, CultureInfo.InvariantCulture);
        }
        catch (Exception)
        {
            throw Err("BEEP_NORMALIZE", "normalize must be false, true, or a number in (0, 1]");
        }
        if (!(IsNum(target) && target > 0 && target <= 1))
        {
            throw Err("BEEP_NORMALIZE", "normalize must be false, true, or a number in (0, 1]");
        }
        return target;
    }

    private static Cue CloneCue(Cue cue)
    {
        if (cue == null) return new Cue();
        Cue copy = new Cue
        {
            I = cue.I,
            Text = cue.Text,
            T0 = cue.T0,
            T1 = cue.T1,
            Pitch = cue.Pitch,
            Note = cue.Note,
            Vowel = cue.Vowel,
            Onset = cue.Onset,
            Stress = cue.Stress,
            Tone = cue.Tone,
            SrcStart = cue.SrcStart,
            SrcEnd = cue.SrcEnd,
            Midi = cue.Midi,
        };
        if (cue.Mouth != null) copy.Mouth = new Mouth(cue.Mouth.Open, cue.Mouth.Wide);
        return copy;
    }

    /// <summary>
    /// Render a Plan (from Analyze, or hand-written with the same shape)
    /// to mono samples. The plan is validated first and never mutated;
    /// the returned cues are copies with absolute midi pitches added.
    /// </summary>
    public static Result Render(Plan plan, Options options = null)
    {
        ValidatePlan(plan);
        Options opts = options ?? new Options();
        Voice voice = ResolveVoice(opts.Voice);

        int sr = opts.SampleRate.HasValue ? (int)JRound(opts.SampleRate.Value) : 44100;
        if (sr < 4000 || sr > 384000)
        {
            string got = opts.SampleRate.HasValue ? FmtNum(opts.SampleRate.Value) : "44100";
            throw Err("BEEP_SAMPLE_RATE", "sampleRate must be between 4000 and 384000 (got " + got + ")");
        }
        double transpose = opts.Pitch.HasValue ? opts.Pitch.Value : 0;
        if (!IsNum(transpose))
        {
            throw Err("BEEP_PITCH", "pitch must be a finite number of semitones");
        }
        double normalizeTarget = ResolveNormalize(opts.Normalize);
        int seed = opts.Seed.HasValue ? opts.Seed.Value : 0;
        double reverbRaw = opts.Reverb.HasValue ? opts.Reverb.Value : voice.Reverb;
        if (double.IsNaN(reverbRaw)) reverbRaw = 0;
        double reverbMix = Clamp(reverbRaw, 0, 1);

        List<Cue> cues = new List<Cue>();
        bool cuesOff = opts.Cues.HasValue && !opts.Cues.Value;
        if (!cuesOff && plan.Cues != null)
        {
            for (int ci = 0; ci < plan.Cues.Count; ci++)
            {
                Cue orig = plan.Cues[ci];
                Cue copy = CloneCue(orig);
                double relPitch = orig != null && IsNum(orig.Pitch) ? orig.Pitch : 0;
                copy.Midi = voice.Register + transpose + relPitch;
                cues.Add(copy);
            }
        }

        if (!(plan.Duration > 0) || plan.Events.Count == 0)
        {
            return new Result
            {
                Samples = new float[0],
                SampleRate = sr,
                Duration = 0,
                Cues = new List<Cue>(),
            };
        }

        double release = Math.Max(0.005, voice.Articulation.Release);
        double attack = Math.Max(0.002, voice.Articulation.Attack);
        double tail = 0.06 + (reverbMix > 0 ? 1.2 : 0);
        int length = Math.Max(1, (int)Math.Ceiling((plan.Duration + tail) * sr));
        float[] samples = new float[length];

        double tilt = voice.Tilt;
        double breath = voice.Breath;
        double voiceJitter = voice.Jitter;
        double consonant = voice.Articulation.Consonant;
        double register = voice.Register;
        double vibratoRate = voice.Vibrato.Rate;
        double vibratoDepth = voice.Vibrato.Depth;
        double vibratoOnset = voice.Vibrato.Onset;
        bool hasVibrato = vibratoRate > 0 && vibratoDepth > 0;
        double nyquist = sr * 0.45;
        double formantScale = voice.FormantScale;
        double[] nasalTarget = { 280 * formantScale, 1100 * formantScale, 2400 * formantScale };
        double[] liquidTarget = { 360 * formantScale, 1000 * formantScale, 2500 * formantScale };

        Dictionary<string, double[]> vowels;
        if (voice.Vowels != null)
        {
            vowels = new Dictionary<string, double[]>(VowelTable);
            foreach (KeyValuePair<string, double[]> kv in voice.Vowels) vowels[kv.Key] = kv.Value;
        }
        else
        {
            vowels = VowelTable;
        }

        SourceOsc osc = new SourceOsc(voice.Source, sr, voice.PulseWidth);
        TiltFilter tiltDown = new TiltFilter(sr, 3200 - 1600 * tilt);
        SvfFilter[] bands = { new SvfFilter(sr), new SvfFilter(sr), new SvfFilter(sr) };
        SvfFilter noiseBand = new SvfFilter(sr);
        noiseBand.Set(3000, 2);
        string textForHash = plan.Text ?? "undefined";
        Mulberry32 rnd;
        unchecked
        {
            rnd = new Mulberry32(Hash(textForHash) ^ (uint)seed);
        }
        double[] qs = { 3.2, 4.5, 6 };
        double[] fcState = { 500, 1500, 2500 };
        const int ctrl = 8;
        double glide = 1 - Math.Exp(-ctrl / (0.012 * sr));
        double[] target = { 0, 0, 0 };

        Dictionary<int, double> phraseStart = new Dictionary<int, double>();
        for (int ei = 0; ei < plan.Events.Count; ei++)
        {
            PlanEvent ev0 = plan.Events[ei];
            if (ev0.Kind == "syl" && !phraseStart.ContainsKey(ev0.PhraseId))
            {
                phraseStart[ev0.PhraseId] = ev0.T0;
            }
        }

        double noiseFreq = double.NaN;
        double noiseQ = double.NaN;

        for (int ei = 0; ei < plan.Events.Count; ei++)
        {
            PlanEvent ev = plan.Events[ei];
            if (ev.Kind != "syl") continue;
            double dur = ev.T1 - ev.T0;
            if (!(dur > 0)) continue;
            int start = (int)JRound(ev.T0 * sr);
            int count = (int)Math.Ceiling((dur + release) * sr);
            double jitter = (ev.Jitter.HasValue ? ev.Jitter.Value : 0) * voiceJitter;
            double pStart;
            if (!phraseStart.TryGetValue(ev.PhraseId, out pStart)) pStart = ev.T0;
            Onset onset = ev.Onset ?? NoOnset;
            string type = onset.Type;
            bool nasalOnly = ev.NasalOnly.HasValue && ev.NasalOnly.Value;
            double lead = nasalOnly ? 0 : Math.Min(OnsetLead(onset), dur * 0.45);
            double amp = (ev.Amp.HasValue ? ev.Amp.Value : 1) * voice.Gain;
            double envEnd = dur + release;
            double close = Math.Min(onset.Closure.HasValue ? onset.Closure.Value : 0.012, lead * 0.6);
            double stopSpan = Math.Max(1e-4, lead - close);
            double stopBurst = onset.Burst.HasValue ? onset.Burst.Value : 0.55;
            double fricBurst = onset.Burst.HasValue ? onset.Burst.Value : 0.45;
            double onsetFreq = Clamp(onset.Freq.HasValue ? onset.Freq.Value : 3200, 100, nyquist);
            double onsetQ = onset.Q.HasValue ? onset.Q.Value : 2;
            List<double[]> stops = ResolveVowelTargets(ev, vowels);
            List<double> anchors = ev.Pitch != null && ev.Pitch.Count > 0 ? ev.Pitch : null;
            double rel0 = anchors != null ? anchors[0] : 0;
            bool flat = true;
            if (anchors != null)
            {
                for (int ak = 1; ak < anchors.Count; ak++)
                {
                    if (anchors[ak] != rel0) { flat = false; break; }
                }
            }
            double fixedHz = flat ? Mtof(register + transpose + rel0 + jitter) : 0;
            bool useFixedF = flat && !hasVibrato;
            double fixedF = useFixedF ? Clamp(fixedHz, 20, nyquist) : 0;

            for (int i = 0; i < count; i++)
            {
                int idx = start + i;
                if (idx >= length) break;
                double x = (double)i / sr;
                double p = Math.Min(1, x / dur);
                double f = fixedF;
                if (!useFixedF)
                {
                    double hz = flat
                        ? fixedHz
                        : Mtof(register + transpose + (anchors != null ? SampleAnchors(anchors, p) : 0) + jitter);
                    if (hasVibrato)
                    {
                        double vibRamp = Clamp((ev.T0 + x - pStart - vibratoOnset) / 0.15, 0, 1);
                        hz *= 1 + Math.Sin(Tau * vibratoRate * (ev.T0 + x)) * vibratoDepth * vibRamp;
                    }
                    f = Clamp(hz, 20, nyquist);
                }

                double gate = 1;
                double noiseAmp = 0;
                bool inOnset = x < lead;
                if (inOnset)
                {
                    if (type == "stop")
                    {
                        if (x < close)
                        {
                            gate = 0;
                        }
                        else
                        {
                            double b = Clamp((x - close) / stopSpan, 0, 1);
                            gate = Clamp(b / 0.8, 0, 1);
                            double t1 = 1 - b;
                            noiseAmp = stopBurst * t1 * t1;
                        }
                    }
                    else if (type == "fric")
                    {
                        double u = x / lead;
                        gate = Clamp((u - 0.45) / 0.55, 0, 1);
                        noiseAmp = fricBurst * Math.Pow(1 - u, 1.5);
                    }
                    else if (type == "nasal")
                    {
                        gate = 0.55;
                    }
                    else if (type == "liquid")
                    {
                        gate = 0.82;
                    }
                }

                bool nasal = type == "nasal" && (inOnset || nasalOnly);
                bool liquid = inOnset && type == "liquid";

                if (i % ctrl == 0)
                {
                    VowelTargetsAt(stops, p, target);
                    for (int k = 0; k < 3; k++)
                    {
                        double want = nasal ? nasalTarget[k] : liquid ? liquidTarget[k] : target[k] * formantScale;
                        fcState[k] += (Clamp(want, 20, nyquist) - fcState[k]) * glide;
                        bands[k].Set(fcState[k], qs[k]);
                    }
                    if (noiseAmp > 0 && (noiseFreq != onsetFreq || noiseQ != onsetQ))
                    {
                        noiseBand.Set(onsetFreq, onsetQ);
                        noiseFreq = onsetFreq;
                        noiseQ = onsetQ;
                    }
                }

                double raw = osc.Next(f);
                double tilted = tiltDown.Next(raw);
                double src = Lerp(raw, tilted, tilt) + (rnd.Next() * 2 - 1) * breath;
                double shaped = bands[0].Bp(src) / qs[0] + (0.9 * bands[1].Bp(src)) / qs[1] + (0.55 * bands[2].Bp(src)) / qs[2];
                double env = Math.Min(1, x / attack) * Math.Min(1, (envEnd - x) / release);
                double sig = shaped * env * gate * amp;
                if (noiseAmp > 0)
                {
                    double burstEnv = Math.Min(1, x / 0.002);
                    sig += noiseBand.Bp(rnd.Next() * 2 - 1) * noiseAmp * consonant * burstEnv * amp * 0.8;
                }
                if (idx >= 0) samples[idx] = (float)(samples[idx] + sig);
            }
        }

        for (int i = 0; i < length; i++) samples[i] = (float)Math.Tanh(samples[i] * voice.Drive);
        if (reverbMix > 0) AddReverb(samples, sr, reverbMix);
        DcBlock(samples);

        double scale = 0;
        if (normalizeTarget > 0)
        {
            double peak = 0;
            for (int i = 0; i < length; i++)
            {
                double v = samples[i] < 0 ? -samples[i] : samples[i];
                if (v > peak) peak = v;
            }
            if (peak > 0) scale = normalizeTarget / peak;
        }
        for (int i = 0; i < length; i++)
        {
            double v = scale > 0 ? samples[i] * scale : samples[i];
            samples[i] = (float)(v < -1 ? -1 : v > 1 ? 1 : v);
        }

        return new Result
        {
            Samples = samples,
            SampleRate = sr,
            Duration = plan.Duration,
            Cues = cues,
        };
    }

    /// <summary>
    /// One call, everything computed: analyze with the voice's own
    /// tempo/contours/register, render, and return samples + cues + plan.
    /// </summary>
    public static Result Speak(string text, Options options = null)
    {
        Options opts = options ?? new Options();
        Voice voice = ResolveVoice(opts.Voice);
        Contours contours = ResolveContours(opts.Contours, voice.Contours, "contours");

        Options analyzeOpts = new Options
        {
            Tempo = opts.Tempo.HasValue ? opts.Tempo.Value : voice.Tempo,
            Register = opts.Register.HasValue ? opts.Register.Value : voice.Register,
            Mode = opts.Mode,
            NoteMarks = opts.NoteMarks,
            Language = opts.Language,
            ReadNumbers = opts.ReadNumbers,
            ReadAcronyms = opts.ReadAcronyms,
            PauseScale = opts.PauseScale,
            MaxDuration = opts.MaxDuration,
            TargetDuration = opts.TargetDuration,
            Granularity = opts.Granularity,
            Contours = contours,
        };
        Plan plan = Analyze(text, analyzeOpts);

        Options renderOpts = new Options
        {
            Voice = voice,
            Pitch = opts.Pitch,
            Reverb = opts.Reverb,
            SampleRate = opts.SampleRate,
            Seed = opts.Seed,
            Cues = opts.Cues,
            Normalize = opts.Normalize,
        };
        Result outResult = Render(plan, renderOpts);
        outResult.Plan = plan;
        return outResult;
    }

    /// <summary>Mono float samples to a 16-bit PCM WAV byte array (44-byte header).</summary>
    public static byte[] ToWav(float[] samples, int sampleRate = 44100)
    {
        int sr = (int)JRound(sampleRate);
        if (!(sr > 0))
        {
            throw Err("BEEP_SAMPLE_RATE", "sampleRate must be a positive integer");
        }
        int n = samples == null ? 0 : samples.Length;
        byte[] bytes = new byte[44 + n * 2];
        WriteAscii(bytes, 0, "RIFF");
        WriteU32(bytes, 4, (uint)(36 + n * 2));
        WriteAscii(bytes, 8, "WAVE");
        WriteAscii(bytes, 12, "fmt ");
        WriteU32(bytes, 16, 16);
        WriteU16(bytes, 20, 1);
        WriteU16(bytes, 22, 1);
        WriteU32(bytes, 24, (uint)sr);
        WriteU32(bytes, 28, (uint)(sr * 2));
        WriteU16(bytes, 32, 2);
        WriteU16(bytes, 34, 16);
        WriteAscii(bytes, 36, "data");
        WriteU32(bytes, 40, (uint)(n * 2));
        for (int i = 0; i < n; i++)
        {
            double v = samples[i];
            double x = IsNum(v) ? Clamp(v, -1, 1) : 0;
            int s16 = (int)JRound(x * 32767);
            bytes[44 + i * 2] = (byte)(s16 & 0xff);
            bytes[45 + i * 2] = (byte)((s16 >> 8) & 0xff);
        }
        return bytes;
    }

    private static void WriteAscii(byte[] bytes, int offset, string text)
    {
        for (int i = 0; i < text.Length; i++) bytes[offset + i] = (byte)text[i];
    }

    private static void WriteU32(byte[] bytes, int offset, uint v)
    {
        bytes[offset] = (byte)(v & 0xff);
        bytes[offset + 1] = (byte)((v >> 8) & 0xff);
        bytes[offset + 2] = (byte)((v >> 16) & 0xff);
        bytes[offset + 3] = (byte)((v >> 24) & 0xff);
    }

    private static void WriteU16(byte[] bytes, int offset, uint v)
    {
        bytes[offset] = (byte)(v & 0xff);
        bytes[offset + 1] = (byte)((v >> 8) & 0xff);
    }

#if UNITY_5_3_OR_NEWER
    /// <summary>Unity adapter: speak and wrap the samples in an AudioClip.</summary>
    public static UnityEngine.AudioClip SpeakClip(string text, Options options = null)
    {
        Result r = Speak(text, options);
        UnityEngine.AudioClip clip = UnityEngine.AudioClip.Create("beepblips", r.Samples.Length, 1, r.SampleRate, false);
        clip.SetData(r.Samples, 0);
        return clip;
    }
#endif
}
