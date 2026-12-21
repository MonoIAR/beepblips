using System;
using System.Collections.Generic;
using System.Globalization;
using Serilog;

namespace BeepBlipsOu {
    internal sealed record RendererConfig(string Voice, int Seed, bool Normalize) {
        public static RendererConfig Default => new("reso", 0, false);

        public static RendererConfig Parse(IReadOnlyDictionary<string, string>? settings, Action<string>? warn = null) {
            var voice = "reso";
            var seed = 0;
            var normalize = false;
            if (settings != null) {
                if (settings.TryGetValue("voice", out var rawVoice) && !string.IsNullOrWhiteSpace(rawVoice)) {
                    var canonical = VoiceCatalog.CanonicalName(rawVoice.Trim());
                    if (canonical != null) {
                        voice = canonical;
                    } else {
                        warn?.Invoke($"Unknown beepblips-ou voice '{rawVoice}'; using 'reso'.");
                    }
                }
                if (settings.TryGetValue("seed", out var rawSeed) && !string.IsNullOrWhiteSpace(rawSeed)) {
                    if (int.TryParse(rawSeed.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
                        && parsed >= 0) {
                        seed = parsed;
                    } else {
                        warn?.Invoke($"Invalid beepblips-ou seed '{rawSeed}'; using 0.");
                    }
                }
                if (settings.TryGetValue("normalize", out var rawNormalize) && !string.IsNullOrWhiteSpace(rawNormalize)) {
                    if (bool.TryParse(rawNormalize.Trim(), out var parsed)) {
                        normalize = parsed;
                    } else if (rawNormalize.Trim() == "1" || rawNormalize.Trim() == "0") {
                        normalize = rawNormalize.Trim() == "1";
                    } else {
                        warn?.Invoke($"Invalid beepblips-ou normalize value '{rawNormalize}'; using false.");
                    }
                }
            }
            return new RendererConfig(voice, seed, normalize);
        }
    }
}