# beepblips for C# / Unity

`BeepBlips.cs` is a single-file C# port of
[`packages/beepblips/beepblips.js`](../packages/beepblips/beepblips.js):
the same sawtooth-through-three-formants blip synthesizer, the same
text analysis (pinyin, kana mora, numbers, note marks), the same ten
preset voices, cues and WAV output — in one dependency-free file.

- **Single file.** Copy `BeepBlips.cs` into your Unity project (any
  folder under `Assets/`) or into any .NET project. Nothing else to
  install.
- **No Unity dependency in the core.** `Speak` / `Analyze` / `Render` /
  `ToWav` are plain C# and run anywhere. The only Unity-specific code
  is the `SpeakClip()` adapter at the end of the file, compiled only
  when `UNITY_5_3_OR_NEWER` is defined.
- **Conservative compatibility.** C# 9-era syntax, .NET Standard 2.1
  API surface only, so it builds for Unity (including older runtimes)
  as well as desktop/console .NET. The file has no namespace — the
  `BeepBlips` class sits in the global namespace, drop-in style.

## Unity quick start

```csharp
using UnityEngine;

// Speak and play in one line:
GetComponent<AudioSource>().PlayOneShot(
    BeepBlips.SpeakClip("Hello! Is this thing on?", new Options { Voice = "warm" }));

// Keep the Result if you need cues for lip-sync / typewriter effects:
var result = BeepBlips.Speak("Hello!", new Options { Voice = "warm" });
var clip = BeepBlips.SpeakClip("Hello!", new Options { Voice = "warm" });
audioSource.PlayOneShot(clip);
```

Options are a plain `Options` object; **null (the default) means
"use the JS default"**, usually the chosen voice's own value. `Voice`
takes a preset name (`"reso"`, `"warm"`, …) or a `Voice` object built
with `DefineVoice`. `Normalize` mirrors JS: set it to `true` for a
0.98 peak target, or to a number in (0, 1].

While a clip plays, drive a dialogue box from the cues
(`Result.Cues` carries `T0`/`T1`, `SrcStart`/`SrcEnd` into
`Result.Plan.Text`, mouth shape and absolute `Midi` pitch):

```csharp
// inside a MonoBehaviour
void Update()
{
    float t = audioSource.time;
    Cue cue = result.Cues.Find(c => t >= c.T0 && t < c.T1);
    if (cue != null)
    {
        textBox.text = result.Plan.Text.Substring(0, cue.SrcEnd.Value);
        mouth.Set(cue.Mouth.Open, cue.Mouth.Wide);
    }
}
```

Switching voices is just a different `Options.Voice` (or a custom
voice from `DefineVoice`); timing and cues stay aligned because the
plan is voice-independent apart from tempo/contour folding in
`Speak`, exactly as in JS.

## Plain .NET quick start

```csharp
using System.IO;

var result = BeepBlips.Speak("Hello! Is this thing on?", new Options { Voice = "reso" });
File.WriteAllBytes("hello.wav", BeepBlips.ToWav(result.Samples, result.SampleRate));
System.Console.WriteLine(result.Duration + "s, " + result.Cues.Count + " syllables");
```

Custom voice (nested fields merge, they do not replace):

```csharp
Voice mine = BeepBlips.DefineVoice(new VoiceOverrides
{
    Register = 66,
    Breath = 0.12,
    Vibrato = new VibratoOverrides { Depth = 0.02 },   // rate/onset kept
    Contours = new Contours { Question = 7 },          // other contours kept
});
var r = BeepBlips.Speak("hi", new Options { Voice = mine });
```

## JS ⇄ C# correspondence

| JS (`beepblips.js`) | C# (`BeepBlips.cs`) |
| --- | --- |
| `speak(text, opts)` | `BeepBlips.Speak(text, options)` → `Result` (`Samples`, `SampleRate`, `Duration`, `Cues`, `Plan`) |
| `analyze(text, opts)` | `BeepBlips.Analyze(text, options)` → `Plan` |
| `render(plan, opts)` | `BeepBlips.Render(plan, options)` → `Result` (includes absolute-pitch cues) |
| `toWav(samples, sampleRate)` | `BeepBlips.ToWav(samples, sampleRate)` → `byte[]` |
| `defineVoice(overrides, base?)` | `BeepBlips.DefineVoice(overrides, baseVoice)` |
| `mouthOf(vowel)` | `BeepBlips.MouthOf(vowel)` |
| `hash(text)` | `BeepBlips.Hash(text)` (FNV-1a `uint`) |
| `VOICES` / `VOWELS` | `BeepBlips.Voices` / `BeepBlips.Vowels` (read-only views) |
| options object | `Options` class — see the field list there; defaults and ranges match the JS README options table |
| errors (`TypeError` + `code`) | `BeepException` (an `ArgumentException`) with the same `Code` strings (`BEEP_VOICE`, `BEEP_OPTION`, …) |

Behaviour is intentionally identical to the JS engine: same hash,
same syllable splitting, same prosody numbers, same DSP. On the
development machine the C# output is byte-identical to the JS output
for every golden-corpus case (4.07M samples); the harness allows the
usual 1e-4 per-sample tolerance for `Math.Sin/Pow` platform
differences (e.g. under Unity's Mono runtime).

Small, deliberate C# adaptations:

- `Options.Voice` accepts a preset-name string or a complete `Voice`
  (from `DefineVoice` / `BeepBlips.Voices`). JS also accepts a partial
  voice *object* merged onto `reso`; in C# a partial `Voice` has zero
  fields, so use `DefineVoice` for partial overrides instead.
- `Hash(null)` hashes the empty string; `Analyze(null)` reads as
  empty text (as in JS). Passing `null` samples to `ToWav` yields an
  empty WAV, as in JS.
- Preset `Voice` objects are exposed read-only *by convention* (C#
  fields cannot be frozen like JS); internal code never mutates them,
  and `DefineVoice` always returns a fresh copy.
- There is no JSON plan serialization and no `beepblips-ext` port, by
  design (see `beepblips-csharp-port-plan.md`).

## Development: fixtures and test harness

The port is verified against a golden corpus generated from the JS
engine — no listening tests needed.

```bash
# from this directory: regenerate fixtures.json from the JS engine
node generate-fixtures.mjs

# from the repository root: run the coherence harness (59 cases:
# full Plan deep-compare, cue compare, sample length/peak/RMS and
# strided per-sample compare, plus API/error unit checks)
dotnet run --project csharp/test/BeepBlipsTest

# verify the netstandard2.1 compile (Unity API surface, zero warnings)
dotnet build csharp/test/BeepBlipsNetStandard
```

The harness links `BeepBlips.cs` directly and has no third-party
dependencies. When the JS algorithm changes, regenerate
`fixtures.json` first and make the C# port match it — that is the
guard against the two implementations silently drifting apart.

## Not yet verified in Unity

`SpeakClip()` is compiled only under Unity, so it has not been run
inside Unity yet. A three-item smoke test remains for the first
Unity user: play a line, sync a typewriter/highlight from `Cues`,
and switch between two voices. The non-Unity core is fully covered
by the harness above.
