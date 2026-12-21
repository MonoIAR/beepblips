using System;
using System.Collections.Generic;
using System.Linq;
using OpenUtau.Classic;
using OpenUtau.Core.Render;

namespace BeepBlipsOu {
    [ExternalRenderer("beepblips-ou", "beepblips-ou")]
    public sealed class BeepBlipsOuPlugin : IOpenUtauRendererPlugin {
        public int ApiVersion => 1;

        public RendererPluginMetadata Metadata {
            get {
                var voices = VoiceCatalog.Voices.Select(voice => voice.Name).ToArray();
                return new RendererPluginMetadata {
                    Capabilities = new RendererCapabilitiesManifest {
                        renderedPitch = false,
                        realCurves = false,
                        cancellation = true,
                        parallelism = 1,
                    },
                    Settings = new Dictionary<string, RendererSettingDescriptor> {
                        ["voice"] = new() {
                            Name = "Voice",
                            Description = "Built-in beepblips-ext timbre preset.",
                            Type = RendererSettingType.Choice,
                            DefaultValue = "reso",
                            Choices = voices,
                        },
                        ["seed"] = new() {
                            Name = "Seed",
                            Description = "Deterministic noise seed; identical phrases and settings give identical audio.",
                            Type = RendererSettingType.Integer,
                            DefaultValue = "0",
                            Min = 0,
                            Max = int.MaxValue,
                            Step = 1,
                        },
                        ["normalize"] = new() {
                            Name = "Normalize phrase",
                            Description = "Normalize this phrase to a 0.98 peak. Off by default so phrase loudness is preserved.",
                            Type = RendererSettingType.Boolean,
                            DefaultValue = "false",
                        },
                    },
                };
            }
        }

        public IRenderer CreateRenderer(RendererPluginContext context) {
            return new BeepBlipsRenderer(context);
        }

        public IRendererAnalysisProvider? CreateAnalysisProvider(RendererPluginContext context) => null;
    }
}
