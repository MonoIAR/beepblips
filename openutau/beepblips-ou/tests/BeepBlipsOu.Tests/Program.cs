using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Collections.Immutable;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using BeepBlipsOu;
using OpenUtau.Api;
using OpenUtau.Classic;
using OpenUtau.Core;
using OpenUtau.Core.Doc;
using OpenUtau.Core.Format;
using OpenUtau.Core.Pipeline;
using OpenUtau.Core.Render;
using OpenUtau.Core.Ustx;
using OpenUtau.Core.WorkGraph;

namespace BeepBlipsOu.Tests;

internal static class Program {
    static readonly JsonSerializerOptions RequestJson = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    static int passed;
    static int failed;
    static string repoRoot = string.Empty;

    static int Main(string[] args) {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        repoRoot = FindRepoRoot();
        Console.WriteLine("repo root: " + repoRoot);
        var filter = Environment.GetEnvironmentVariable("BEEPBGLIPS_OU_FILTER");
        if (string.IsNullOrWhiteSpace(filter)) filter = null;
        var tests = new (string Name, Action Body)[] {
            ("catalog matches engine export", CatalogMatches),
            ("renderer settings parse and fall back safely", SettingsParse),
            ("Jint plan builder is deterministic and cancellable", PlanBuilderDeterministic),
            ("managed DSP matches Node engine oracle", DspMatchesOracle),
            ("normalize and seeding behave like the engine", NormalizeAndSeed),
            ("DSP cancellation is prompt", DspCancellation),
            ("empty and static-safe paths", EmptyAndStatic),
            ("carrier singer and phonemizer load from shipped assets", CarrierAssets),
            ("carrier is safe with a built-in Worldline renderer", CarrierSafeWithBuiltin),
            ("external renderer is discovered through the real host registry", HostDiscovery),
            ("real RenderPhrase timeline, layout, DYN and voicebank independence", HostRenderPhrase),
            ("performance gate: 15 seconds / 60 notes", PerformanceGate),
        };
        foreach (var test in tests) {
            if (filter != null && !test.Name.Contains(filter, StringComparison.OrdinalIgnoreCase)) continue;
            Run(test.Name, test.Body);
        }
        Console.WriteLine();
        Console.WriteLine($"passed {passed}, failed {failed}");
        return failed == 0 ? 0 : 1;
    }

    static void Run(string name, Action body) {
        var sw = Stopwatch.StartNew();
        try {
            body();
            passed++;
            Console.WriteLine($"PASS {name} ({sw.ElapsedMilliseconds} ms)");
        } catch (Exception e) {
            failed++;
            Console.WriteLine($"FAIL {name}: {e}");
        }
    }

    static string FindRepoRoot() {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null) {
            if (File.Exists(Path.Combine(dir.FullName, "openutau", "beepblips-ou", "tools", "oracle.mjs"))) return dir.FullName;
            dir = dir.Parent;
        }
        throw new InvalidOperationException("Could not find repository root from " + AppContext.BaseDirectory);
    }

    static void Check(bool condition, string message) {
        if (!condition) throw new Exception("Assertion failed: " + message);
    }

    static void Near(double actual, double expected, double tolerance, string message) {
        if (!(Math.Abs(actual - expected) <= tolerance)) {
            throw new Exception($"Assertion failed: {message}; expected {expected}, got {actual} (tol {tolerance})");
        }
    }

    static AdapterNote Note(string lyric, double startMs, double endMs, double midi = 60, double[][]? pitch = null) {
        if (pitch == null) pitch = new[] { new[] { startMs, midi }, new[] { endMs, midi } };
        return new AdapterNote {
            Index = 0,
            Lyric = lyric,
            StartMs = startMs,
            EndMs = endMs,
            Pitch = pitch.Select(p => new[] { p[0], p[1] }).ToList(),
        };
    }

    static AdapterRequest Request(params AdapterNote[] notes) {
        var req = new AdapterRequest { Voice = "reso", Seed = 0, Normalize = false };
        for (var i = 0; i < notes.Length; i++) {
            notes[i].Index = i;
            req.Notes.Add(notes[i]);
        }
        return req;
    }

    static string Serialize(AdapterRequest request) => JsonSerializer.Serialize(request, RequestJson);

    static float[] RenderManaged(AdapterRequest request, CancellationToken token = default) {
        using var host = new EngineHost();
        var built = host.BuildPlan(Serialize(request), token);
        VoiceCatalog.TryGet(request.Voice, out var voice);
        return PlanDsp.Render(built.Plan, voice, request.Normalize, request.Seed, token);
    }

    static (float[] Samples, int SampleRate) RenderNode(AdapterRequest request) {
        var oracle = Path.Combine(repoRoot, "openutau", "beepblips-ou", "tools", "oracle.mjs");
        var psi = new ProcessStartInfo("node") {
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
        };
        psi.ArgumentList.Add(oracle);
        using var proc = Process.Start(psi) ?? throw new Exception("Could not start node");
        proc.StandardInput.Write(Serialize(request));
        proc.StandardInput.Close();
        var stdout = proc.StandardOutput.ReadToEnd();
        var stderr = proc.StandardError.ReadToEnd();
        proc.WaitForExit();
        Check(proc.ExitCode == 0, "node oracle failed: " + stderr);
        using var doc = JsonDocument.Parse(stdout);
        var root = doc.RootElement;
        var rate = root.GetProperty("sampleRate").GetInt32();
        var count = root.GetProperty("sampleCount").GetInt32();
        var bytes = Convert.FromBase64String(root.GetProperty("samplesBase64").GetString()!);
        Check(bytes.Length == count * 4, "oracle byte length");
        var samples = new float[count];
        Buffer.BlockCopy(bytes, 0, samples, 0, bytes.Length);
        return (samples, rate);
    }

    static double MaxAbsDiff(float[] a, float[] b, out double rmsDiff) {
        Check(a.Length == b.Length, $"sample count differs: managed {a.Length}, oracle {b.Length}");
        double max = 0;
        double sum = 0;
        for (var i = 0; i < a.Length; i++) {
            Check(float.IsFinite(a[i]), "managed sample must be finite at " + i);
            var d = Math.Abs(a[i] - b[i]);
            if (d > max) max = d;
            sum += d * d;
        }
        rmsDiff = Math.Sqrt(sum / Math.Max(1, a.Length));
        return max;
    }

    static void CatalogMatches() {
        Check(VoiceCatalog.Voices.Count == 10, "ten voices");
        var names = string.Join(",", VoiceCatalog.Voices.Select(v => v.Name));
        Check(names == "reso,warm,robot,squeak,ghost,giant,radio,8bit,cat,villain", "voice order: " + names);
        Check(string.Join(",", VoiceCatalog.Voices.Where(v => v.Reverb).Select(v => v.Name)) == "ghost,giant,radio,villain", "reverb flags");
        Check(VoiceCatalog.CanonicalName("SQUEAK") == "squeak", "case-insensitive canonical name");
        Check(VoiceCatalog.CanonicalName("nope") == null, "unknown has no canonical name");
        var found = VoiceCatalog.TryGet("nope", out var fallback);
        Check(!found && ReferenceEquals(fallback, VoiceCatalog.Voices[0].Preset), "unknown falls back to reso");
        foreach (var v in VoiceCatalog.Voices) {
            var p = v.Preset;
            Check(p.Register >= 12 && p.Register <= 120, v.Name + " register");
            Check(p.FormantScale >= 0.5 && p.FormantScale <= 2, v.Name + " formant");
            Check(p.Articulation.Attack > 0 && p.Articulation.Release > 0, v.Name + " articulation");
            Check(p.Source == "saw" || p.Source == "pulse", v.Name + " source");
            Check(p.Gain > 0 && p.Drive > 0, v.Name + " gain/drive");
        }
        Check(ReferenceEquals(VoiceCatalog.Voices, VoiceCatalog.Voices), "catalog is cached");
    }

    static void SettingsParse() {
        var d = RendererConfig.Parse(null);
        Check(d == RendererConfig.Default, "null defaults");
        var c = RendererConfig.Parse(new Dictionary<string, string> { ["voice"] = "CAT", ["seed"] = "42", ["normalize"] = "true" });
        Check(c.Voice == "cat" && c.Seed == 42 && c.Normalize, "valid settings");
        var warnings = new List<string>();
        var bad = RendererConfig.Parse(new Dictionary<string, string> { ["voice"] = "nothing", ["seed"] = "-3", ["normalize"] = "maybe" }, warnings.Add);
        Check(bad == RendererConfig.Default, "invalid values fall back");
        Check(warnings.Count == 3, "one warning per invalid value");
    }

    static void PlanBuilderDeterministic() {
        var request = Request(
            Note("こんにちは", 0, 900, 62, new[] { new[] { 0.0, 62 }, new[] { 450.0, 62 }, new[] { 900.0, 65 } }),
            Note("がっこう", 900, 1500, 60));
        using var host = new EngineHost();
        var a = host.BuildPlan(Serialize(request), CancellationToken.None);
        var b = host.BuildPlan(Serialize(request), CancellationToken.None);
        Check(a.EventCount == b.EventCount && a.EventCount > 4, "events");
        Check(a.Plan.Duration == b.Plan.Duration && a.Plan.Text == b.Plan.Text, "plan metadata");
        var jsonA = JsonSerializer.Serialize(a.Plan);
        var jsonB = JsonSerializer.Serialize(b.Plan);
        Check(jsonA == jsonB, "plan output deterministic");
        Console.WriteLine($"  plan events={a.EventCount}, js={host.LastJsMs} ms");
        using var cts = new CancellationTokenSource();
        cts.Cancel();
        var threw = false;
        try { host.BuildPlan(Serialize(request), cts.Token); } catch (OperationCanceledException) { threw = true; }
        Check(threw, "pre-cancelled plan build throws OperationCanceledException");
    }

    static void DspMatchesOracle() {
        var cases = new List<(string Name, AdapterRequest Request)> {
            ("reso kana + sokuon + extender + bend", Request(
                Note("こんにちは", 0, 1000, 60, new[] { new[] { 0.0, 60 }, new[] { 500.0, 62 }, new[] { 1000.0, 65 } }),
                Note("が", 1000, 1250, 67),
                Note("っ", 1250, 1420, 67),
                Note("こ", 1420, 1700, 67),
                Note("+", 1700, 2200, 69, new[] { new[] { 1700.0, 67 }, new[] { 2200.0, 69 } }),
                Note("ん", 2500, 2800, 65),
                Note("が", 2800, 3200, 64),
                Note("hello", 3200, 3700, 64))),
            ("ghost reverb + normalize + seed", new AdapterRequest {
                Voice = "ghost", Seed = 99, Normalize = true,
                Notes = { Note("あいうえお", 0, 1300, 55), Note("かきくけこ", 1300, 2500, 58) },
            }),
            ("robot multi-unit + long note", new AdapterRequest {
                Voice = "robot", Seed = 3, Normalize = false,
                Notes = { Note("がっこう", 50, 1050, 50), Note("きょう", 1100, 1700, 52) },
            }),
            ("8bit latin and gap", new AdapterRequest {
                Voice = "8bit", Seed = 0, Normalize = false,
                Notes = { Note("hello world", 0, 600, 67), Note("", 600, 800, 67), Note("again", 800, 1400, 67) },
            }),
            ("cat pitch curve + unabsorbed sokuon", new AdapterRequest {
                Voice = "cat", Seed = 123456, Normalize = false,
                Notes = {
                    Note("あ", 0, 300, 78, new[] { new[] { 0.0, 78 }, new[] { 120.0, 80 }, new[] { 300.0, 76 } }),
                    Note("っ", 300, 420, 78),
                    Note("さ", 420, 800, 78),
                    Note("ー", 800, 1100, 78),
                },
            }),
        };
        cases[1].Request.Notes[0].Index = 0;
        cases[1].Request.Notes[1].Index = 1;
        cases[2].Request.Notes[0].Index = 0;
        cases[2].Request.Notes[1].Index = 1;
        cases[3].Request.Notes[0].Index = 0;
        cases[3].Request.Notes[1].Index = 1;
        cases[3].Request.Notes[2].Index = 2;
        cases[4].Request.Notes[0].Index = 0;
        cases[4].Request.Notes[1].Index = 1;
        cases[4].Request.Notes[2].Index = 2;
        cases[4].Request.Notes[3].Index = 3;
        foreach (var (name, request) in cases) {
            var sw = Stopwatch.StartNew();
            var managed = RenderManaged(request);
            var dspMs = sw.ElapsedMilliseconds;
            var (oracle, rate) = RenderNode(request);
            Check(rate == 44100, "oracle rate");
            var max = MaxAbsDiff(managed, oracle, out var rmsDiff);
            Console.WriteLine($"  {name}: n={managed.Length}, maxDiff={max:E3}, rmsDiff={rmsDiff:E3}, total={dspMs} ms");
            Check(max < 2e-4, $"{name}: max sample diff {max} exceeds tolerance");
        }
    }

    static void NormalizeAndSeed() {
        var req = Request(Note("ささやき", 0, 900));
        req.Voice = "squeak";
        var a = RenderManaged(req);
        var b = RenderManaged(req);
        Check(a.SequenceEqual(b), "same seed deterministic");
        double peak = a.Max(v => Math.Abs(v));
        Check(peak < 0.999 && peak > 0.01, "un-normalized peak " + peak);
        var req2 = Request(Note("ささやき", 0, 900));
        req2.Voice = "squeak"; req2.Normalize = true;
        var n = RenderManaged(req2);
        Near(n.Max(v => Math.Abs(v)), 0.98, 1e-4, "normalized peak");
        Check(n.All(v => v >= -1 && v <= 1), "clamped samples");
        req2.Normalize = false; req2.Seed = 1;
        var c = RenderManaged(req2);
        Check(!a.SequenceEqual(c), "seed changes samples");
        var (oracle, _) = RenderNode(req2);
        Check(MaxAbsDiff(c, oracle, out _) < 2e-4, "seeded render matches oracle");
    }

    static void DspCancellation() {
        var req = Request(Note("あ", 0, 60000));
        using var host = new EngineHost();
        var built = host.BuildPlan(Serialize(req), CancellationToken.None);
        VoiceCatalog.TryGet("reso", out var voice);
        using var cts = new CancellationTokenSource();
        var task = Task.Run(() => PlanDsp.Render(built.Plan, voice, false, 0, cts.Token));
        Thread.Sleep(20);
        var sw = Stopwatch.StartNew();
        cts.Cancel();
        var threw = false;
        try { task.GetAwaiter().GetResult(); } catch (OperationCanceledException) { threw = true; }
        sw.Stop();
        Check(threw, "cancelled DSP throws OperationCanceledException");
        Check(sw.ElapsedMilliseconds < 500, "cancellation latency " + sw.ElapsedMilliseconds + " ms");
        Console.WriteLine($"  cancelled in {sw.ElapsedMilliseconds} ms");
    }

    static void EmptyAndStatic() {
        var empty = PlanDsp.Render(new DspPlan { Version = 2, Duration = 0 }, VoiceCatalog.Voices[0].Preset, false, 0);
        Check(empty.Length == 0, "empty plan yields empty samples");
        var req = Request(Note("...", 0, 500));
        var silent = RenderManaged(req);
        Check(silent.Length == (int)Math.Ceiling((0.5 + 0.06) * 44100), "silent length");
        Check(silent.All(v => v == 0), "punctuation-only is silent");
        req = Request(Note("ー", 0, 500));
        silent = RenderManaged(req);
        Check(silent.All(v => v == 0), "orphan continuation is silent");
    }
    static string CarrierDir => Path.Combine(repoRoot, "openutau", "beepblips-ou", "carrier", "beepblips-ou carrier");

    static ClassicSinger LoadCarrier() {
        var bank = new Voicebank {
            BasePath = CarrierDir,
            File = Path.Combine(CarrierDir, "character.txt"),
        };
        bank.Reload();
        var singer = new ClassicSinger(bank);
        singer.Reload();
        return singer;
    }

    static void CarrierAssets() {
        Check(File.Exists(Path.Combine(CarrierDir, "character.txt")), "character.txt");
        Check(File.Exists(Path.Combine(CarrierDir, "character.yaml")), "character.yaml");
        Check(File.Exists(Path.Combine(CarrierDir, "oto.ini")), "oto.ini");
        Check(File.Exists(Path.Combine(CarrierDir, "a.wav")), "a.wav");
        Check(new FileInfo(Path.Combine(CarrierDir, "a.wav")).Length > 100_000, "carrier WAV must be a real multi-frame WAV, not a one-sample stub");
        var singer = LoadCarrier();
        Check(singer.Found && singer.Loaded, "carrier singer loaded");
        Check(singer.SingerType == USingerType.Classic, "classic singer type");
        Check(singer.Name == "beepblips-ou carrier", "carrier display name, got " + singer.Name);
        Check(singer.DefaultPhonemizer == "BeepBlipsOu.BeepBlipsCarrierPhonemizer", "default phonemizer id: " + singer.DefaultPhonemizer);
        Check(singer.TryGetOto("a", out _), "carrier alias 'a'");
        var phonemizer = new BeepBlipsCarrierPhonemizer();
        phonemizer.SetSinger(singer);
        var input = new[] {
            new Phonemizer.Note { lyric = "こんにちは", tone = 60, position = 0, duration = 480 },
            new Phonemizer.Note { lyric = "さようなら", tone = 62, position = 480, duration = 480 },
        };
        var result = phonemizer.Process(input, null, null, null, null, Array.Empty<Phonemizer.Note>());
        Check(result.phonemes.Length == 1 && result.phonemes[0].phoneme == "a" && result.phonemes[0].position == 0, "one placeholder phoneme per note group");
        singer.Dispose();
    }

    static void CarrierSafeWithBuiltin() {
        if (!OperatingSystem.IsWindows()) return;
        if (!File.Exists(Path.Combine(AppContext.BaseDirectory, "worldline.dll"))) {
            Console.WriteLine("  skipped: worldline.dll native asset is not available in this test output");
            return;
        }
        var singer = LoadCarrier();
        try {
            ToolsManager.Inst.SearchResamplers();
            var renderer = Renderers.GetOrCreate(Renderers.WORLDLINE_R);
            Check(renderer != null, "Worldline renderer created");
            var (project, track, part) = CreateProject(singer, renderer!);
            var phrases = BuildRealPhrases(project, track, part);
            Check(phrases.Length == 1, "carrier phrase built for Worldline");
            var layout = renderer!.Layout(phrases[0]);
            var result = renderer.Render(phrases[0], new Progress(1), 0, new CancellationTokenSource());
            Check(result.samples.Length > 0 && result.samples.All(float.IsFinite), "Worldline rendered the carrier without crashing or invalid output");
            Check(layout.estimatedLengthMs > 0, "Worldline layout valid");
            Console.WriteLine($"  Worldline fallback on carrier: {result.samples.Length} finite samples");
        } finally {
            singer.Dispose();
        }
    }

    static string CreatePluginDirectory() {
        var dir = Path.Combine(Path.GetTempPath(), "beepblips-ou-test-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        var source = AppContext.BaseDirectory;
        foreach (var name in new[] { "BeepBlipsOu.Renderer.dll", "Jint.dll", "Acornima.dll" }) {
            File.Copy(Path.Combine(source, name), Path.Combine(dir, name));
        }
        return dir;
    }

    static string CreateCarrierCopy(string suffix, string otoLine) {
        var dir = Path.Combine(Path.GetTempPath(), "beepblips-ou-carrier-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        foreach (var file in Directory.GetFiles(CarrierDir)) {
            File.Copy(file, Path.Combine(dir, Path.GetFileName(file)));
        }
        if (otoLine != null) File.WriteAllText(Path.Combine(dir, "oto.ini"), otoLine);
        return dir;
    }

    static void HostDiscovery() {
        var dir = CreatePluginDirectory();
        try {
            ExternalRendererRegistry.Discover(dir);
            var descriptor = ExternalRendererRegistry.Renderers.Single(r => r.Id == "beepblips-ou");
            Check(descriptor.Name == "beepblips-ou", "descriptor name");
            Check(descriptor.SingerType == USingerType.Classic, "descriptor singer type");
            var metadata = descriptor.Metadata;
            Check(metadata.Capabilities.cancellation && metadata.Capabilities.parallelism == 1, "capabilities");
            Check(!metadata.Capabilities.renderedPitch && !metadata.Capabilities.realCurves, "no curves/pitch callbacks");
            var voice = metadata.Settings["voice"];
            Check(voice.Type == RendererSettingType.Choice && voice.DefaultValue == "reso", "voice setting");
            Check(voice.Choices.Count == 10 && voice.Choices.SequenceEqual(VoiceCatalog.Voices.Select(v => v.Name)), "voice choices");
            Check(metadata.Settings.ContainsKey("seed") && metadata.Settings.ContainsKey("normalize"), "other settings");
            var options = Renderers.GetSupportedRendererOptions(USingerType.Classic);
            Check(options.Any(o => o.Id == "beepblips-ou" && o.Name == "beepblips-ou"), "listed by host for Classic singers");
            var renderer = ExternalRendererRegistry.CreateRenderer("beepblips-ou");
            Check(renderer != null, "created renderer");
            using (renderer as IDisposable) {
                Check(renderer!.SingerType == USingerType.Classic, "runtime singer type");
                Check(!renderer.SupportsRenderPitch && !renderer.SupportsRealCurve, "runtime callbacks");
                Check(!renderer.SupportsPhonemeEnvelope, "no phoneme envelope");
                var dyn = new UExpressionDescriptor("dynamics", Ustx.DYN, -240, 120, 0);
                Check(renderer.SupportsExpression(new OpenUtau.Core.Doc.ExpressionDescriptorDoc("Dynamics", "dyn", UExpressionType.Curve, -240, 120, 0, 0, false, "", ImmutableArray<string>.Empty, false)), "supports DYN");
                Check(!renderer.SupportsExpression(new OpenUtau.Core.Doc.ExpressionDescriptorDoc("Velocity", "vel", UExpressionType.Numerical, 0, 200, 100, 100, false, "", ImmutableArray<string>.Empty, false)), "does not support VEL");
            }
            Check(!ExternalRendererRegistry.Diagnostics.Any(d => d.Path.StartsWith(dir, StringComparison.OrdinalIgnoreCase)), "no discovery diagnostics");
        } finally {
            try { Directory.Delete(dir, true); } catch { }
        }
    }

    static (UProject Project, UTrack Track, UVoicePart Part) CreateProject(ClassicSinger singer, IRenderer renderer, Dictionary<string, string>? settings = null, bool dyn = false, bool pitd = false) {
        var project = new UProject();
        project.tracks.Clear();
        project.expressions.Clear();
        project.RegisterExpression(new UExpressionDescriptor("pitch deviation", Ustx.PITD, -1200, 1200, 0) { type = UExpressionType.Curve });
        project.RegisterExpression(new UExpressionDescriptor("dynamics", Ustx.DYN, -240, 120, 0) { type = UExpressionType.Curve });
        foreach (var abbr in new[] { Ustx.VEL, Ustx.VOL, Ustx.MOD, Ustx.DIR, Ustx.SHFT, Ustx.CLR, Ustx.CLRY }) {
            project.RegisterExpression(new UExpressionDescriptor(abbr, abbr, 0, 100, 0));
        }
        project.RegisterExpression(new UExpressionDescriptor("resampler", Ustx.ENG, 0, 0, 0) {
            type = UExpressionType.Options, options = new[] { "default" },
        });
        var track = new UTrack(project);
        project.tracks.Add(track);
        track.Singer = singer;
        track.RendererSettings.renderer = "beepblips-ou";
        track.RendererSettings.Renderer = renderer;
        if (settings != null) {
            foreach (var pair in settings) track.RendererSettings.rendererSettings[pair.Key] = pair.Value;
        }
        var part = new UVoicePart { trackNo = 0, position = 480 };
        project.parts.Add(part);
        var first = UNote.Create(); first.position = 0; first.duration = 480; first.tone = 60; first.lyric = "こんにちは";
        var second = UNote.Create(); second.position = 480; second.duration = 480; second.tone = 62; second.lyric = "がっこう";
        part.notes.Add(first);
        part.notes.Add(second);
        if (dyn) {
            var curve = new UCurve(project.expressions[Ustx.DYN]);
            curve.xs.AddRange(new[] { 0, 480, 960 });
            curve.ys.AddRange(new[] { -120, -120, -120 });
            part.curves.Add(curve);
        }
        if (pitd) {
            var curve = new UCurve(project.expressions[Ustx.PITD]);
            curve.xs.AddRange(new[] { 0, 480, 960 });
            curve.ys.AddRange(new[] { 100, 150, 200 });
            part.curves.Add(curve);
        }
        project.timeAxis.BuildSegments(project);
        return (project, track, part);
    }

    static RenderPhrase[] BuildRealPhrases(UProject project, UTrack track, UVoicePart part, int rawOffset = 0) {
        var doc = MutableProjectBridge.FromMutable(project);
        Check(doc.TryGetVoicePart(part.Id, out var partDoc), "voice part doc");
        var trackDoc = doc.Tracks[0];
        var singer = track.Singer != null ? SingerSnapshot.FromSinger(track.Singer) : null;
        var layout = PartNoteLayout.Build(partDoc!, doc.TimeAxis, singer);
        var assembly = typeof(PhraseSource).Assembly;
        var rawType = assembly.GetType("OpenUtau.Core.WorkGraph.RawPhonemeEntry", throwOnError: true)!;
        var raw = Array.CreateInstance(rawType, part.notes.Count);
        var notes = part.notes.ToList();
        for (var i = 0; i < notes.Count; i++) {
            var note = notes[i];
            var entry = Activator.CreateInstance(rawType)!;
            rawType.GetField("NoteId")!.SetValue(entry, note.Id);
            rawType.GetField("PhonemeIndex")!.SetValue(entry, 0);
            rawType.GetField("RawPosition")!.SetValue(entry, note.position + rawOffset);
            rawType.GetField("RawPhoneme")!.SetValue(entry, "a");
            raw.SetValue(entry, i);
        }
        var pipeline = assembly.GetType("OpenUtau.Core.WorkGraph.DocValidationPipeline", throwOnError: true)!;
        var validate = pipeline.GetMethod("ValidatePhonemes", BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)!;
        var snapshot = (LivePhonemeSnapshot)validate.Invoke(null, new object?[] { doc, trackDoc, partDoc!, layout, track.Singer, raw })!;
        var source = PhraseSource.FromDoc(doc, trackDoc, partDoc!, layout, snapshot, 0, singerOverride: track.Singer, rendererOverride: track.RendererSettings.Renderer);
        Check(source != null, "phrase source");
        return source!.BuildPhrases();
    }

    static float[] RenderViaHost(IRenderer renderer, RenderPhrase phrase) {
        var layout = renderer.Layout(phrase);
        var result = renderer.Render(phrase, new Progress(1), 0, new CancellationTokenSource());
        Check(result.samples.Length == (int)Math.Round(layout.estimatedLengthMs * 44.1, MidpointRounding.AwayFromZero)
            || Math.Abs(result.samples.Length - layout.estimatedLengthMs * 44.1) < 0.51, "samples match layout: " + result.samples.Length + " vs " + layout.estimatedLengthMs);
        Check(result.samples.All(float.IsFinite), "finite samples");
        Check(result.leadingMs == 0 && Math.Abs(result.positionMs - layout.positionMs) < 1e-6, "result placement matches layout");
        return result.samples;
    }

    static void HostRenderPhrase() {
        var dir = CreatePluginDirectory();
        try {
            ExternalRendererRegistry.Discover(dir);
            var proxy = (IRenderer)ExternalRendererRegistry.CreateRenderer("beepblips-ou")!;
            try {
                var singer = LoadCarrier();
                var settings = new Dictionary<string, string> { ["voice"] = "reso", ["seed"] = "7" };
                var (project, track, part) = CreateProject(singer, proxy, settings);
                var phrases = BuildRealPhrases(project, track, part);
                Check(phrases.Length == 1, "contiguous notes form one phrase, got " + phrases.Length);
                var phrase = phrases[0];
                Check(phrase.notes.Length >= 2, "owned notes present");
                Check(phrase.phones.Length > 0, "phone context present");
                var checkedPlan = PhrasePlanner.Plan(phrase, RendererConfig.Parse(phrase.rendererSettings));
                Check(checkedPlan.Request.Notes.Count == 2, "two owned notes in request");
                Near(checkedPlan.Request.Notes[0].StartMs, 0, 1e-6, "request note 0 starts at anchor");
                Near(checkedPlan.Request.Notes[0].EndMs, 500, 0.01, "request note 0 is 500ms at 120 BPM");
                Near(checkedPlan.Request.Notes[1].StartMs, 500, 0.01, "request note 1 starts at 500ms");
                Near(checkedPlan.Request.Notes[1].EndMs, 1000, 0.01, "request note 1 ends at 1000ms");
                Near(checkedPlan.Request.Notes[0].Pitch[0][1], 60.0, 0.01, "request note 0 C4");
                Near(checkedPlan.Request.Notes[1].Pitch[0][1], 62.0, 0.01, "request note 1 D4");
                var layout = proxy.Layout(phrase);
                Check(layout.leadingMs == 0, "leading zero");
                Near(layout.positionMs, 500, 1e-6, "anchor at first owned note (part offset 500ms)");
                // 960 ticks at 120 BPM = 1000 ms + 60 ms tail.
                Check(layout.estimatedLengthMs > 1059.9 && layout.estimatedLengthMs < 1060.1, "estimated length " + layout.estimatedLengthMs);
                var first = RenderViaHost(proxy, phrase);
                Check(first.Length == 46746, "expected 1060ms * 44.1 = 46746 samples, got " + first.Length);
                Check(first.Max(v => Math.Abs(v)) > 0.05 && first.Max(v => Math.Abs(v)) <= 1, "audible bounded output");
                var second = RenderViaHost(proxy, phrase);
                Check(first.SequenceEqual(second), "host render is deterministic");

                // Same notes/pitches, deliberately different phoneme timing from a
                // dummy phonemizer: the renderer must ignore phone layout entirely.
                var shifted = BuildRealPhrases(project, track, part, rawOffset: -120);
                Check(shifted.Length == 1, "shifted build one phrase");
                Check(Math.Abs(shifted[0].phones[0].positionMs - phrase.phones[0].positionMs) > 10, $"phone timing actually differs: {phrase.phones[0].positionMs} vs {shifted[0].phones[0].positionMs}");
                Check(Math.Abs(phrase.positionMs - shifted[0].positionMs) > 10, "raw phrase phone anchor differs while notes stay fixed");
                var shiftedSamples = RenderViaHost(proxy, shifted[0]);
                var shiftedDiff = MaxAbsDiff(first, shiftedSamples, out _);
                Check(shiftedDiff < 1e-7, "phone timing must not affect audio; diff " + shiftedDiff);

                // A different carrier bank (oto offset/consonant/cutoff and WAV) with
                // the same preutter/overlap grid phase must not change the request or audio.
                var otherBankDir = CreateCarrierCopy("diffbank", "a.wav=a,20,80,-220,100,50\n");
                var otherBank = new Voicebank { BasePath = otherBankDir, File = Path.Combine(otherBankDir, "character.txt") };
                otherBank.Reload();
                var otherSinger = new ClassicSinger(otherBank); otherSinger.Reload();
                var (projectB, trackB, partB) = CreateProject(otherSinger, proxy, settings);
                var phrasesB = BuildRealPhrases(projectB, trackB, partB);
                Check(phrasesB.Length == 1, "alternate bank keeps one phrase for comparison");
                var otherSamples = RenderViaHost(proxy, phrasesB[0]);
                var diffOther = MaxAbsDiff(first, otherSamples, out _);
                Check(diffOther < 1e-7, "different carrier bank must produce identical audio, diff " + diffOther);
                otherSinger.Dispose();
                try { Directory.Delete(otherBankDir, true); } catch { }

                // Changing the built-in voice setting changes the timbre.
                var (projectC, trackC, partC) = CreateProject(singer, proxy, new Dictionary<string, string> { ["voice"] = "ghost", ["seed"] = "7" });
                var ghostPhrase = BuildRealPhrases(projectC, trackC, partC)[0];
                var ghostLayout = proxy.Layout(ghostPhrase);
                Check(ghostLayout.estimatedLengthMs > 2250, "ghost adds 1.2s reverb tail: " + ghostLayout.estimatedLengthMs);
                var ghostSamples = RenderViaHost(proxy, ghostPhrase);
                Check(ghostSamples.Length == (int)Math.Ceiling((1.0 + 1.26) * 44100), "ghost length " + ghostSamples.Length);
                Check(MaxAbsDiff(first, ghostSamples.Take(first.Length).ToArray(), out _) > 0.05, "ghost must differ from reso");

                // PITD on the real phrase reaches the adapter pitch points (cents to semitones).
                var (projectP, trackP, partP) = CreateProject(singer, proxy, settings, pitd: true);
                var pitdPhrase = BuildRealPhrases(projectP, trackP, partP)[0];
                var pitdPlan = PhrasePlanner.Plan(pitdPhrase, RendererConfig.Parse(pitdPhrase.rendererSettings));
                Near(pitdPlan.Request.Notes[0].Pitch[0][1], 61.0, 0.01, "PITD +100 cents at the phrase start");
                Check(pitdPlan.Request.Notes[0].Pitch.Any(pt => pt[1] > 61.05), "PITD slope is sampled inside the note");
                Check(pitdPlan.Request.Notes[1].Pitch.Any(pt => pt[1] > 63.4), "PITD continues into the second note");

                // DYN = -12 dB halves amplitude, including the release/reverb tail.
                var (projectD, trackD, partD) = CreateProject(singer, proxy, settings, dyn: true);
                var dynPhrase = BuildRealPhrases(projectD, trackD, partD)[0];
                Check(dynPhrase.dynamics != null && dynPhrase.dynamics.Length > 0, "DYN curve reached RenderPhrase");
                var dynSamples = RenderViaHost(proxy, dynPhrase);
                var maxPlain = first.Max(v => Math.Abs(v));
                var maxDyn = dynSamples.Max(v => Math.Abs(v));
                Near(maxDyn / maxPlain, 0.2511886, 0.002, "DYN -12 dB ratio");
                // Gradient + tail hold: shape the already-built phrase dynamics in place.
                // The carrier has real oto preutterance, so the dynamics grid starts
                // before the first note; derive expectations from the grid itself.
                var dynCount = dynPhrase.dynamics?.Length ?? 0;
                Check(dynCount >= 3, "DYN grid has at least three points");
                for (var k = 0; k < dynCount; k++) {
                    dynPhrase.dynamics![k] = 0.25f + 0.5f * k / (dynCount - 1);
                }
                var dynLayout = proxy.Layout(dynPhrase);
                var envelope = Enumerable.Repeat(1f, first.Length).ToArray();
                BeepBlipsRenderer.ApplyDynamics(dynPhrase, envelope, dynLayout.positionMs);
                double ExpectedGain(int sampleIndex) {
                    var timeMs = dynLayout.positionMs + sampleIndex * 1000.0 / 44100.0;
                    var tick = dynPhrase.timeAxis.MsPosToTickPos(timeMs);
                    var pos = (tick - (dynPhrase.position - dynPhrase.leading)) / 5.0;
                    if (pos <= 0) return dynPhrase.dynamics![0];
                    if (pos >= dynCount - 1) return dynPhrase.dynamics![dynCount - 1];
                    var i0 = (int)Math.Floor(pos);
                    return dynPhrase.dynamics![i0] + (dynPhrase.dynamics[i0 + 1] - dynPhrase.dynamics[i0]) * (pos - i0);
                }
                foreach (var sampleIndex in new[] { 0, 1, 110, 500, 4410, first.Length - 1 }) {
                    Near(envelope[sampleIndex], ExpectedGain(sampleIndex), 1e-4, "DYN gain at sample " + sampleIndex);
                }
                Near(envelope[^1], dynPhrase.dynamics![dynCount - 1], 1e-6, "DYN last value held through the reverb/release tail");
                Near(envelope[^2], dynPhrase.dynamics![dynCount - 1], 1e-6, "DYN last value held at penultimate sample");
                singer.Dispose();
            } finally {
                (proxy as IDisposable)?.Dispose();
            }
        } finally {
            try { Directory.Delete(dir, true); } catch { }
        }
    }

    static void PerformanceGate() {
        var lyrics = new[] { "あ", "い", "う", "え", "お", "か", "き", "く", "け", "こ", "がっこう", "きょう", "さようなら", "hello" };
        var notes = new List<AdapterNote>();
        for (var i = 0; i < 60; i++) {
            var start = i * 250.0;
            var midi = 55 + (i % 12);
            notes.Add(new AdapterNote {
                Index = i,
                Lyric = lyrics[i % lyrics.Length],
                StartMs = start,
                EndMs = start + 240.0,
                Pitch = new List<double[]> { new[] { start, midi }, new[] { start + 240.0, midi + (i % 3 == 0 ? 0.3 : 0.0) } },
            });
        }
        var request = new AdapterRequest { Voice = "reso", Seed = 11, Normalize = false, Notes = notes };
        var json = Serialize(request);
        var sw = Stopwatch.StartNew();
        using var host = new EngineHost();
        var built = host.BuildPlan(json, CancellationToken.None);
        VoiceCatalog.TryGet("reso", out var voice);
        var samples = PlanDsp.Render(built.Plan, voice, false, 11);
        sw.Stop();
        Console.WriteLine($"  60 notes / 15s -> {samples.Length} samples, events={built.EventCount}, Jint={host.LastJsMs} ms, total={sw.ElapsedMilliseconds} ms on {Environment.ProcessorCount} CPUs");
        Check(built.EventCount >= 60, "events built");
        Check(samples.Length > 15 * 44100 && samples.All(float.IsFinite), "audio rendered");
        Check(sw.ElapsedMilliseconds < 10000, "15s/60 notes must finish within 10 seconds, took " + sw.ElapsedMilliseconds);
    }

}
