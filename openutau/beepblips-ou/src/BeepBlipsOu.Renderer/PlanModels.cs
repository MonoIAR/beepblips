using System.Collections.Generic;

namespace BeepBlipsOu {
    // Data contract for the Plan v2 subset produced by the JS score adapter and
    // consumed by the managed DSP. Property names match the camelCase JSON.
    internal sealed class DspPlan {
        public int Version { get; set; }
        public string? Text { get; set; }
        public double Duration { get; set; }
        public double? Register { get; set; }
        public List<DspEvent> Events { get; set; } = new();
        public List<string>? Warnings { get; set; }
    }

    internal sealed class DspEvent {
        public string Kind { get; set; } = string.Empty;
        public double T0 { get; set; }
        public double T1 { get; set; }
        public string? Text { get; set; }
        public DspPhonemes? Phonemes { get; set; }
        public DspOnset? Onset { get; set; }
        public List<string>? Vowels { get; set; }
        public List<double[]>? PitchCurve { get; set; }
        public List<double>? Pitch { get; set; }
        public double? Jitter { get; set; }
        public bool? Absorbed { get; set; }
        public int PhraseId { get; set; }
        public bool? Tie { get; set; }
        public double? Glide { get; set; }
        public double? Amp { get; set; }
        public bool? NasalOnly { get; set; }
        public bool? Devoiced { get; set; }
    }

    internal sealed class DspPhonemes {
        public DspOnset? Onset { get; set; }
        public string? Vowel { get; set; }
        public bool? Devoiced { get; set; }
        public string? Nasal { get; set; }
        public bool? Small { get; set; }
    }

    internal sealed class DspOnset {
        public string? Type { get; set; }
        public double? Freq { get; set; }
        public double? Q { get; set; }
        public double? Closure { get; set; }
        public double? Burst { get; set; }
        public double? BurstFreq { get; set; }
        public double? Aspiration { get; set; }
        public double? Lead { get; set; }
        public double[]? Locus { get; set; }
        public double[]? Nasal { get; set; }
        public bool? Voiced { get; set; }
        public bool? Palatalized { get; set; }
    }
}
