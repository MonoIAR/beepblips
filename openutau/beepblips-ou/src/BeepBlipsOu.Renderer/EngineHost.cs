using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using System.Threading;
using Jint;
using Jint.Constraints;
using Jint.Native;
using Jint.Runtime;

namespace BeepBlipsOu {
    internal sealed class EnginePlanResult {
        public DspPlan Plan { get; init; } = new();
        public string Voice { get; init; } = "reso";
        public int Seed { get; init; }
        public bool Normalize { get; init; }
        public double TailMs { get; init; }
        public int EventCount { get; init; }
        public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
    }

    /// <summary>
    /// Owns the embedded beepblips-ext text/phoneme planner. Jint builds the
    /// Plan v2 (lyrics, phonemes, timing gestures, pitch curves); the DSP itself
    /// runs in managed code because the interpreter is far too slow per sample.
    /// </summary>
    internal sealed class EngineHost : IDisposable {
        static readonly JsonSerializerOptions PlanJsonOptions = new() {
            PropertyNameCaseInsensitive = true,
        };

        readonly object gate = new();
        Engine? engine;
        CancellationTokenSource? bootstrapCancellation;
        JsValue? buildPlanFunction;
        bool disposed;

        internal long LastJsMs { get; private set; }

        public EnginePlanResult BuildPlan(string requestJson, CancellationToken cancellation) {
            lock (gate) {
                ObjectDisposedException.ThrowIf(disposed, this);
                cancellation.ThrowIfCancellationRequested();
                EnsureEngine();
                var jsEngine = engine!;

                using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellation);
                var constraint = jsEngine.Constraints.Find<CancellationConstraint>();
                constraint?.Reset(linked.Token);
                try {
                    var parsedRequest = jsEngine.Evaluate("JSON.parse(" + JsonSerializer.Serialize(requestJson) + ")");
                    var sw = Stopwatch.StartNew();
                    var value = jsEngine.Call(buildPlanFunction!, JsValue.Undefined, new[] { parsedRequest });
                    LastJsMs = sw.ElapsedMilliseconds;
                    cancellation.ThrowIfCancellationRequested();
                    var json = value.AsString();
                    var result = JsonSerializer.Deserialize<EnginePlanResult>(json, PlanJsonOptions)
                        ?? throw new InvalidOperationException("beepblips-ou engine returned empty plan data.");
                    if (result.Plan.Version != 2) {
                        throw new InvalidOperationException(
                            $"beepblips-ou engine returned plan version {result.Plan.Version}; expected 2.");
                    }
                    return result;
                } catch (JavaScriptException e) {
                    throw new InvalidOperationException(
                        "beepblips-ou engine error: " + e.Message
                        + (string.IsNullOrEmpty(e.JavaScriptStackTrace) ? string.Empty : Environment.NewLine + e.JavaScriptStackTrace),
                        e);
                } catch (ExecutionCanceledException e) when (linked.IsCancellationRequested) {
                    throw new OperationCanceledException("beepblips-ou plan build was cancelled.", e, cancellation);
                } catch (OperationCanceledException) when (linked.IsCancellationRequested) {
                    throw new OperationCanceledException("beepblips-ou plan build was cancelled.", cancellation);
                } finally {
                    constraint?.Reset();
                }
            }
        }

        void EnsureEngine() {
            if (engine != null) return;
            bootstrapCancellation = new CancellationTokenSource();
            // Jint observes the constraint registered at construction. Each call
            // re-arms it through CancellationConstraint.Reset(linkedToken).
            var jsEngine = new Engine(options => {
                options.CancellationToken(bootstrapCancellation.Token);
                options.LimitRecursion(256);
            });
            var assembly = typeof(EngineHost).Assembly;
            using var stream = assembly.GetManifestResourceStream("BeepBlipsOu.engine.bundle.js")
                ?? throw new InvalidOperationException("Embedded beepblips-ou engine bundle is missing.");
            using var reader = new StreamReader(stream);
            var source = reader.ReadToEnd();
            try {
                jsEngine.Execute(source, "beepblips-ou-engine.bundle.js");
                var api = jsEngine.GetValue("__beepblipsOu").AsObject()
                    ?? throw new InvalidOperationException("Embedded engine did not publish its API.");
                var protocol = api.Get("protocol").AsNumber();
                if (protocol != 1) {
                    throw new InvalidOperationException($"Embedded engine protocol {protocol} is not supported.");
                }
                buildPlanFunction = api.Get("buildPlanJson");
                if (buildPlanFunction is not Jint.Native.Function.Function) {
                    throw new InvalidOperationException("Embedded engine has no buildPlanJson function.");
                }
            } catch (JavaScriptException e) {
                throw new InvalidOperationException(
                    "Failed to initialise embedded beepblips-ext engine: " + e.Message
                    + (string.IsNullOrEmpty(e.JavaScriptStackTrace) ? string.Empty : Environment.NewLine + e.JavaScriptStackTrace),
                    e);
            }
            engine = jsEngine;
        }

        public void Dispose() {
            lock (gate) {
                if (disposed) return;
                disposed = true;
                engine?.Dispose();
                bootstrapCancellation?.Dispose();
                bootstrapCancellation = null;
                engine = null;
                buildPlanFunction = null;
            }
        }
    }
}