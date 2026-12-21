using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Threading;
using OpenUtau.Core;
using OpenUtau.Core.Doc;
using OpenUtau.Core.Format;
using OpenUtau.Core.Render;
using OpenUtau.Core.Ustx;
using Serilog;

namespace BeepBlipsOu {
    /// <summary>
    /// External OpenUtau renderer. The note timeline and already computed pitch grid
    /// are handed to the embedded beepblips-ext score adapter; voicebank data and
    /// UTAU phoneme details never enter the synthesis path.
    /// </summary>
    internal sealed class BeepBlipsRenderer : IRenderer, IDisposable {
        static readonly JsonSerializerOptions JsonOptions = new() {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        };

        readonly RendererPluginContext context;
        readonly EngineHost engine = new();
        bool disposed;

        public BeepBlipsRenderer(RendererPluginContext context) {
            this.context = context;
            Logger = context.Logger;
        }

        ILogger Logger { get; }

        public USingerType SingerType => USingerType.Classic;

        public bool SupportsRenderPitch => false;

        public bool SupportsRealCurve => false;

        public bool SupportsPhonemeEnvelope => false;

        public (double HeadMs, double TailMs) PhrasePadding(USinger singer) => (0, 0);

        public bool SupportsExpression(ExpressionDescriptorDoc descriptor) {
            return descriptor != null
                && string.Equals(descriptor.Abbr, Ustx.DYN, StringComparison.OrdinalIgnoreCase);
        }

        public RenderResult Layout(RenderPhrase phrase) {
            var plan = PhrasePlanner.Plan(phrase, ParseConfig(phrase), includeRequest: false);
            return ToResult(plan.Layout);
        }

        public RenderResult Render(
                RenderPhrase phrase,
                Progress progress,
                int trackNo,
                CancellationTokenSource cancellation,
                bool isPreRender = false,
                RenderPhraseEvents? renderEvents = null) {
            ObjectDisposedException.ThrowIf(disposed, this);
            if (phrase == null) throw new ArgumentNullException(nameof(phrase));
            if (cancellation == null) throw new ArgumentNullException(nameof(cancellation));
            var token = cancellation.Token;
            token.ThrowIfCancellationRequested();

            var config = ParseConfig(phrase);
            var plan = PhrasePlanner.Plan(phrase, config);
            var result = ToResult(plan.Layout);
            var info = $"Track {trackNo + 1}: beepblips-ou ({config.Voice})";
            progress?.Complete(0, info);

            if (plan.OwnedNoteCount == 0 || plan.Layout.SampleCount == 0) {
                result.samples = Array.Empty<float>();
                progress?.Complete(1, info);
                return result;
            }

            var requestJson = JsonSerializer.Serialize(plan.Request, JsonOptions);
            var engineResult = engine.BuildPlan(requestJson, token);
            foreach (var warning in engineResult.Warnings) {
                Logger.Warning("beepblips-ou [{Renderer}]: {Warning}", context.RendererId, warning);
            }

            VoiceCatalog.TryGet(config.Voice, out var voice);
            var rendered = PlanDsp.Render(engineResult.Plan, voice, config.Normalize, config.Seed, token);
            var samples = ResizeSamples(rendered, plan.Layout.SampleCount);
            ApplyDynamics(phrase, samples, plan.Layout.AnchorMs);
            token.ThrowIfCancellationRequested();
            result.samples = samples;
            progress?.Complete(1, info);
            return result;
        }

        RendererConfig ParseConfig(RenderPhrase phrase) {
            return RendererConfig.Parse(phrase.rendererSettings,
                warning => Logger.Warning("beepblips-ou [{Renderer}]: {Warning}", context.RendererId, warning));
        }

        static RenderResult ToResult(PhraseLayout layout) {
            return new RenderResult {
                samples = Array.Empty<float>(),
                positionMs = layout.PositionMs,
                leadingMs = layout.LeadingMs,
                estimatedLengthMs = layout.EstimatedLengthMs,
            };
        }

        static float[] ResizeSamples(float[] source, int length) {
            var samples = new float[length];
            var copy = Math.Min(length, source.Length);
            Array.Copy(source, samples, copy);
            return samples;
        }

        /// <summary>
        /// Applies OpenUtau's already converted (linear-gain) DYN curve on the
        /// absolute transport timeline. The last value is held across the engine
        /// release/reverb tail instead of abruptly returning to unity.
        /// </summary>
        internal static void ApplyDynamics(RenderPhrase phrase, float[] samples, double anchorMs) {
            var dynamics = phrase.dynamics;
            if (samples.Length == 0 || dynamics == null || dynamics.Length == 0) return;
            var gridStartTick = phrase.position - phrase.leading;
            var axis = phrase.timeAxis;
            for (var i = 0; i < samples.Length; i++) {
                var timeMs = anchorMs + i * 1000.0 / PhrasePlanner.SampleRate;
                var tick = axis.MsPosToTickPos(timeMs);
                var pos = (tick - gridStartTick) / 5.0;
                float gain;
                if (pos <= 0) {
                    gain = dynamics[0];
                } else if (pos >= dynamics.Length - 1) {
                    gain = dynamics[dynamics.Length - 1];
                } else {
                    var i0 = (int)Math.Floor(pos);
                    var frac = (float)(pos - i0);
                    gain = dynamics[i0] + (dynamics[i0 + 1] - dynamics[i0]) * frac;
                }
                if (float.IsFinite(gain)) samples[i] *= gain;
            }
        }

        public RenderPitchResult LoadRenderedPitch(RenderPhrase phrase) => null!;

        public List<RenderRealCurveResult> LoadRenderedRealCurves(RenderPhrase phrase) =>
            new List<RenderRealCurveResult>(0);

        public ExpressionDescriptorDoc[] GetSuggestedExpressions(USinger singer, URenderSettings renderSettings) =>
            Array.Empty<ExpressionDescriptorDoc>();

        public override string ToString() => "beepblips-ou";

        public void Dispose() {
            if (disposed) return;
            disposed = true;
            engine.Dispose();
        }
    }
}