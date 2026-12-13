# beepblips.

**Bleep synthesizer in one file**

[![CI](https://github.com/MonoIAR/beepblips/actions/workflows/ci.yml/badge.svg)](https://github.com/MonoIAR/beepblips/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/beepblips)](https://www.npmjs.com/package/beepblips)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Demo](https://img.shields.io/badge/demo-live-brightgreen)](https://monoiar.github.io/beepblips/)

[中文 README](https://github.com/MonoIAR/beepblips/blob/main/packages/beepblips/docs/README.zh.md)

beepblips (or `beepblips.js` if you prefer) turns a sentence into the "beep bleep" language in video games like Animal Crossing and Celeste. No recorded samples, no neural network: a sawtooth with three formant filters, every syllable gets one blip, and the punctuation decides whether the melody rises, falls, or trails off. The engine is ~73 KiB of plain JavaScript with no I/O, so the same file runs in Node, in the browser, and in the bundled demo page. Version 1.0 adds TypeScript declarations, an optional browser playback entry, source-text indices for dialogue highlighting, exact duration fitting, ten preset voices, and a batch CLI.

![beepblips in the browser](https://raw.githubusercontent.com/MonoIAR/beepblips/main/packages/beepblips/docs/demo.png)

## Language it supports

- **ZH** Pinyin: kinda like real Chinese speech, best results.
- **ZH** Hanzi: Hash-based pronunciation only.
- **JA** Kana: real vowels and even mora rhythm for hiragana and katakana; kanji still fall back to hashed vowels.
- **EN** English: Works fine.
- Other languages: Hash-based pronunciation only.

## Where to start

| You want to | Start with |
| --- | --- |
| Use it as a library | [Install](#install) → [Quick start](#quick-start) → [API](#api-reference) |
| Play it in the browser | [`beepblips/browser`](#browser-playback) |
| TypeScript | [Types](#typescript) — declarations ship with the package |
| Generate a WAV without writing code | [CLI](#cli) |
| Generate a whole dialogue script | [CLI batch mode](#cli) |
| Highlight dialogue as it blips | [Source indices](#source-indices) |
| Try it out | [Live demo](https://monoiar.github.io/beepblips/) — or double-click `index.html` |

## Install

### Option 1: copy the file

`beepblips.js` *is* the library. Drop it next to your code and import it:

```js
import {speak, toWav} from './vendor/beepblips.js';
```

Nothing else is needed — no build step, no bundler plugin, no assets, no `window` / `fs` / `fetch` calls inside.

### Option 2: install it as a package

```bash
npm install beepblips
```

`package.json` already maps the root export, so the import name is the package name:

```js
import {speak} from 'beepblips';
```

The package ships TypeScript declarations and two subpaths:

| Import | What you get |
| --- | --- |
| `beepblips` | The engine: `speak`, `analyze`, `render`, `toWav`, voices |
| `beepblips/browser` | `play`, `createQueue`, `toAudioBuffer`, `toUrl` |

### Option 3: browser, no build step

```html
<script type="module">
  import {speak, toWav} from './beepblips.js';
</script>
```

Serve the page from any static server, or a bundler dev server — browsers block module imports from `file://`. The bundled demo page sidesteps this by inlining the engine at build time, which is why double-clicking `index.html` works.

Node 22+ is required for the bundled CLI and test suite; the engine itself is plain ES2020 and also runs in Deno, Bun, and web workers.

## Quick start

**Node — write a WAV file:**

```js
import {writeFileSync} from 'node:fs';
import {speak, toWav} from './beepblips.js';

const {samples, sampleRate, duration, cues} = speak('Hello! Is this thing on?', {voice: 'reso'});

writeFileSync('hello.wav', toWav(samples, sampleRate));
console.log(`${duration.toFixed(2)}s, ${cues.length} syllables`);
```

**Browser — play it with Web Audio:**

```js
import {play} from 'beepblips/browser';

// inside a click handler, so the AudioContext can resume
document.querySelector('#hello').addEventListener('click', () => {
  play('Hello!', {voice: 'reso', volume: 0.8});
});
```

`play()` owns the `AudioContext`, resumes it from the gesture, caches the rendered
`AudioBuffer` by text + options, and returns a handle with `stop()` and `ended`.
If you already have a context, pass `{context}` and nothing global is created.

The raw engine stays I/O-free — here is the manual version:

```js
import {speak} from 'beepblips';

const ctx = new AudioContext();
const {samples, sampleRate} = speak('Hello!', {voice: 'reso'});

const buffer = ctx.createBuffer(1, samples.length, sampleRate);
buffer.copyToChannel(samples, 0);

const source = ctx.createBufferSource();
source.buffer = buffer;
source.connect(ctx.destination);
source.start();
```

That is the whole integration: `speak()` hands you a mono `Float32Array`; `toWav()` turns it into file bytes when you need a file.

## API reference

### The contract

- **Pure.** Importing the module only defines functions and freezes its preset data. `speak()` and `render()` return data and never mutate your options or your plan.
- **Deterministic.** Same text + options + `seed` → identical bytes on every run. Safe to commit, hash, or serve as static audio.
- **Separate planning and rendering.** `analyze()` returns a plain-JSON score whose pitches are relative to the voice register; store it, diff it, hand-edit it, or render it with another voice later.
- **Loud failures.** Wrong voice name, out-of-range voice field, bad `sampleRate`, unknown `mode`, malformed plan → `TypeError` naming the field and the allowed values. Nothing silently degrades into NaN.
- **Bounded output.** Samples are clamped to [−1, 1], NaN becomes silence, and empty or punctuation-only text yields zero samples rather than an error.

### Exports at a glance

| Import | What it does |
| --- | --- |
| `speak(text, opts?)` | `analyze` + `render` in one call: samples, cues, plan |
| `analyze(text, opts?)` | Text → `Plan` (no audio), plain JSON |
| `render(plan, opts?)` | `Plan` → samples (+ cues with absolute pitch) |
| `toWav(samples, sampleRate?)` | `Float32Array` → WAV file bytes |
| `defineVoice(overrides, base?)` | Validated custom voice derived from a preset |
| `mouthOf(vowel)` | Vowel → `{open, wide}` for lip-sync |
| `hash(text)` | FNV-1a 32-bit hash; the per-character sound lives here |
| `VOICES`, `VOWELS` | Frozen preset voices and the formant table |

### Options

`speak()` accepts every option below. `analyze()` uses the planning options, `render()` the rendering options.

| Option | Default | Accepted | Stage |
| --- | --- | --- | --- |
| `voice` | `'reso'` | preset name or a voice object | analyze¹, render |
| `tempo` | voice's `tempo` (7) | finite number of syllables per second, clamped 1–30 | analyze |
| `pitch` | `0` | transpose in semitones, any finite number | render |
| `mode` | `'auto'` | `'auto'`, `'text'`, `'pinyin'` | analyze |
| `noteMarks` | `'off'` | `'off'`, `'auto'` — read `[C4]` note names in the text | analyze |
| `register` | `74` (reso's) | 0–127 MIDI note; the register note names resolve against | analyze² |
| `language` | `'auto'` | `'auto'`, `'zh'`, `'en'`, `'ja'` — affects number reading only | analyze |
| `readNumbers` | `true` | boolean: words for numbers, or one blip per digit | analyze |
| `readAcronyms` | `true` | boolean: read all-caps 2–5 letter words as letter names | analyze |
| `pauseScale` | `1` | finite multiplier for punctuation pauses, clamped 0.2–3 | analyze |
| `maxDuration` | `600` | finite, non-negative seconds; text past it is cut at an event boundary | analyze |
| `targetDuration` | unset | positive seconds; rescales the finished timeline to exactly this length | analyze³ |
| `granularity` | `'syllable'` | `'syllable'` or `'char'` — Latin words blip per syllable or per letter | analyze |
| `contours` | voice's contours | partial override of the intonation constants | analyze |
| `reverb` | voice's `reverb` (0) | wet mix 0–1 | render |
| `sampleRate` | `44100` | 4000–384000 Hz | render |
| `seed` | `0` | integer; changes breath and noise, not timing | render |
| `cues` | `true` | include the cue list in the result | render |
| `normalize` | `false` | `true` → 0.98, or a target peak in (0, 1] | render |

¹ Only `speak()` reads the voice while planning: it folds the preset's `tempo` and intonation `contours` into the score, so switching voices can nudge the melody as well as the timbre. `analyze()` ignores `voice` entirely — pass `contours` explicitly if you want specific intonation there.

² `speak()` always uses the voice's own `register`, so `C4` is 261.6 Hz in every preset. Set `register` yourself only when you call `analyze()` without a voice; overriding it in `speak()` offsets the plan from the rendering voice and therefore acts like a transpose.

³ `targetDuration` runs after analysis, so `maxDuration` still decides whether the text was cut first. Pitch is never changed by the rescale.

### `speak(text, opts?) → {samples, sampleRate, duration, cues, plan}`

One call, everything computed.

| Field | Type | Notes |
| --- | --- | --- |
| `samples` | `Float32Array` | Mono, −1..1. Longer than `duration` — see below |
| `sampleRate` | `number` | Echoes the effective sample rate |
| `duration` | `number` | Speech length in seconds (`plan.duration`), pauses included |
| `cues` | `Cue[]` | Lip-sync timeline, with absolute `midi` pitch |
| `plan` | `Plan` | The full score, including `warnings` and `truncated` |

The buffer is longer than `duration` by a release tail so nothing clicks: about 0.06 s normally, about 1.26 s when `reverb > 0`.

### `analyze(text, opts?) → Plan`

Text and prosody only — no audio. The result is plain JSON:

```js
analyze('Wait... what?');
```

```json
{
  "version": 1,
  "text": "Wait… what?",
  "mode": "text",
  "language": "en",
  "granularity": "syllable",
  "tempo": 7,
  "events": [
    {
      "kind": "syl", "t0": 0.06, "t1": 0.281,
      "text": "wait", "wordId": 0,
      "vowels": ["a", "i"],
      "onset": {"type": "liquid", "lead": 0.036},
      "coda": null,
      "pitch": [0.75, -3.25],
      "amp": 0.86, "stress": 1, "tone": null,
      "jitter": 0.878, "kindOf": "latin",
      "srcStart": 0, "srcEnd": 4,
      "phraseId": 0, "terminal": true, "finalSyl": true
    },
    {"kind": "pause", "t0": 0.281, "t1": 0.831, "reason": "…", "after": "terminal"},
    {
      "kind": "syl", "t0": 0.831, "t1": 1.053,
      "text": "what", "wordId": 1,
      "vowels": ["a"],
      "onset": {"type": "fric", "freq": 4200, "q": 2.4, "burst": 0.45, "lead": 0.045},
      "coda": null,
      "pitch": [0.25, 6.25],
      "amp": 1, "stress": 1, "tone": null,
      "jitter": 0.936, "kindOf": "latin",
      "srcStart": 6, "srcEnd": 10,
      "phraseId": 1, "terminal": true, "finalSyl": true
    },
    {"kind": "pause", "t0": 1.053, "t1": 1.433, "reason": "?", "after": "terminal"}
  ],
  "cues": [
    {"i": 0, "text": "wait", "t0": 0.06, "t1": 0.281, "pitch": 0.75, "vowel": "a",
     "onset": "liquid", "stress": 1, "tone": null, "srcStart": 0, "srcEnd": 4,
     "mouth": {"open": 1, "wide": 0.267}},
    {"i": 1, "text": "what", "t0": 0.831, "t1": 1.053, "pitch": 0.25, "vowel": "a",
     "onset": "fric", "stress": 1, "tone": null, "srcStart": 6, "srcEnd": 10,
     "mouth": {"open": 1, "wide": 0.267}}
  ],
  "duration": 1.433,
  "truncated": false,
  "warnings": []
}
```

Field notes:

- **Time is in seconds.** A render leaves a 0.06 s lead-in, so the first syllable starts at `t0 = 0.06`.
- **`pitch` is a list of anchors in semitones relative to the voice `register`**, so the same plan renders at any pitch. The register and the `pitch` transpose are added at render time.
- **`amp`** is relative loudness: 1 normally, 1.22 for exclamations, 0.86 for sentences trailing off.
- **`tone`** is the Chinese tone number (1–4, with 0 for the neutral tone) when the syllable has one, otherwise `null`.
- **`stress`**, **`terminal`**, **`finalSyl`**, and **`phraseId`** carry the prosody decisions: word stress, end of sentence, end of clause, and which sentence the syllable belongs to.
- **`kindOf`** is `latin`, `pinyin`, `cjk`, `kana`, or `other`; an onset gesture is `none`, `stop`, `fric`, `nasal`, or `liquid` — as `event.onset.type` in the plan, and as the plain string `cue.onset`.
- **`moras`** and **`nasalOnly`** only appear on kana events: how many beats the syllable holds (`コー` is 2) and whether it is a moraic nasal (`ん`), which the render keeps nasal for the whole beat.
- **`notes`** appears only on syllables that carry a note mark: the absolute MIDI pitches the user wrote, while `pitch` holds the same values converted to register-relative semitones. A mark that sets a length or a velocity (`[C4:2]`, `[C4:2:0.6]`) changes `t1` and `amp` directly. **`register`** appears on the plan only when at least one note was pinned, and records the register that conversion used. See [Manual pitch](#manual-pitch).
- **`srcStart`/`srcEnd`** are UTF-16 offsets into `plan.text`, half-open. CJK and kana are exact per character; a Latin word or a number gives every one of its syllables the same word span. Pause events only carry a span for the kana sokuon. See [Source indices](#source-indices).
- **`cues`** is the animation view of the same data, and the render stage adds absolute `midi` to it.
- **`warnings`** collects recoverable input problems (for example, a pinyin token that could not be parsed); **`truncated`** is `true` when `maxDuration` cut the text short.

### Source indices

`plan.text` is the normalized text the engine actually read. Every syllable event
and cue carries `srcStart`/`srcEnd` into that string, so a dialogue box can
highlight the character that is currently sounding:

```js
const plan = analyze('你好，世界！');
for (const cue of plan.cues) {
  highlight(plan.text.slice(cue.srcStart, cue.srcEnd));
}
```

Timing comes from the same cue (`t0`–`t1`), so one `requestAnimationFrame` loop
is enough for both the highlight and the mouth shape:

```js
function frame(t) {
  const cue = plan.cues.find((c) => t >= c.t0 && t < c.t1);
  setMouth(cue?.mouth ?? {open: 0, wide: 0});
  setHighlight(cue ? [cue.srcStart, cue.srcEnd] : null);
}
```

For a Latin word the span is the whole word, because the syllabifier works on
letters rather than source offsets. If you need per-letter highlighting there,
use `granularity: 'char'`.

### `render(plan, opts?) → {samples, sampleRate, duration, cues}`

Turns any plan with this shape into audio, including a hand-written one. The plan is validated first: `version` must be `1`, `events` must be an array sorted by `t0` with `t1 >= t0`, and `duration` must be non-negative.

`render()` adds `midi = voice.register + pitch + cue.pitch` to every cue, which is the value you want for mapping syllables onto a MIDI-driven instrument or a pitch display.

Set `normalize: true` to scale the output so its loudest sample is 0.98; a
number in `(0, 1]` picks another target. Voices have different gains, so
this is what you want when several voices share one mix.

### `toWav(samples, sampleRate = 44100) → Uint8Array`

16-bit PCM, mono, 44-byte header. Samples are clamped to ±1 and non-finite values become silence, so this never produces a corrupt file.

### `defineVoice(overrides, base = 'reso') → Voice`

Deep-merges overrides onto a preset, then validates the numeric fields. Nested objects merge instead of replacing, so `{vibrato: {depth: 0.02}}` keeps the preset's rate and onset.

### `mouthOf(vowel) → {open, wide}`

`open` is jaw opening 0..1, `wide` is spread 0..1. Unknown vowels fall back to `a`.

### `hash(text) → number`

The 32-bit FNV-1a hash the engine uses to give every character a stable sound. Handy when you want to key something else by the same identity.

### Errors

Every engine error is a `TypeError` with a stable `code`; branch on the code, not
on the message. Messages are English, so they can be logged as-is.

| Situation | `code` | Result |
| --- | --- | --- |
| Unknown voice name | `BEEP_VOICE` | `TypeError` listing the available presets |
| Voice field out of range or wrong type | `BEEP_VOICE` | `TypeError` naming the field, the range, and what it received |
| `mode` other than `text` / `pinyin` | `BEEP_OPTION` | `TypeError` |
| `noteMarks` other than `off` / `auto` | `BEEP_OPTION` | `TypeError` |
| `granularity` / `targetDuration` invalid | `BEEP_OPTION` | `TypeError` naming the option |
| `register` outside 0–127 | `BEEP_OPTION` | `TypeError` |
| `tempo` / `pauseScale` not finite numbers, or a duration not finite and non-negative | `BEEP_OPTION` | `TypeError` naming the field |
| Invalid `contours` values or shape | `BEEP_CONTOURS` | `TypeError` naming the field |
| `pitch` not a finite number | `BEEP_PITCH` | `TypeError` |
| `sampleRate` outside 4000–384000 | `BEEP_SAMPLE_RATE` | `TypeError` |
| `normalize` outside `false` / `true` / 0–1 | `BEEP_NORMALIZE` | `TypeError` |
| `toWav` with `sampleRate <= 0` | `BEEP_SAMPLE_RATE` | `TypeError` |
| Plan with a bad version, unsorted events, or a negative duration | `BEEP_PLAN` | `TypeError` naming the broken field |

Text input never throws: odd input becomes `warnings` or `truncated` instead.
Warnings are English strings in `plan.warnings`.

## Browser playback

The engine is deliberately I/O-free. If you just want a sound when the user
clicks something, import the optional browser entry:

```js
import {play, createQueue} from 'beepblips/browser';

play('Hi!', {volume: 0.6});

const dialogue = createQueue({voice: 'warm'});
dialogue.play('First line.');
dialogue.play('Second line.');   // starts after the first one ends
```

| Export | What it does |
| --- | --- |
| `play(text, opts?)` | Render (or reuse a cached buffer) and play; returns `{stop, ended, buffer, duration}` |
| `createQueue(defaults?)` | Serial playback; `play()` resolves after the line ends, `stop()` drops the rest |
| `toAudioBuffer(ctx, samples, sampleRate)` | Wrap samples for any Web Audio graph |
| `toUrl(samples, sampleRate)` | Blob URL for `<audio>`; revoke it when done |

`play()` accepts every `speak()` option plus `context`, `destination`,
`volume`, `when`, `offset`, and `loop`. It calls
`context.resume()` for you, which is why it should be invoked from a user
gesture (a click or key press) the first time. Pass your own `context` in a game
loop so all lines share one graph. Empty or punctuation-only text returns a
zero-duration handle instead of throwing; `toAudioBuffer()` rejects an empty
sample array with `BEEP_EMPTY_AUDIO`, and every handle has `setVolume()`.

## TypeScript

Declarations ship with the package — no `@types` package, no configuration:

```ts
import {speak, type Plan, type Voice} from 'beepblips';

const {plan} = speak('Hello', {voice: 'reso'});
const cues: Plan['cues'] = plan.cues;
```

`Voice`, `SpeakOptions`, `Plan`, `RenderablePlan`, `PlanEvent`, `Cue`, and
`BeepError` are exported. `RenderablePlan` is the looser shape `render()`
accepts for hand-written scores. The browser entry has its own `browser.d.ts`
with `PlayHandle` and `Queue`.

## C# / Unity port

There is also a single-file C# port ([`csharp/BeepBlips.cs`](../../csharp/BeepBlips.cs)) for Unity and plain .NET projects: copy the one file in, call `BeepBlips.Speak(...)`, and use `SpeakClip()` under Unity to get an `AudioClip`. It mirrors this engine's API (`Speak` / `Analyze` / `Render` / `ToWav` / `DefineVoice`), targets C# 9 / .NET Standard 2.1 APIs with no dependencies, and is verified against a golden corpus generated from the JS engine. See [`csharp/README.md`](../../csharp/README.md) for usage and the JS ⇄ C# correspondence table.

## Recipes

### Lip-sync a character

```js
import {speak} from './beepblips.js';

const {cues} = speak('No way. Really?', {voice: 'reso'});

// cues are sorted by time, so one cursor is enough for normal playback
let next = 0;
function mouthAt(t) {
  while (next < cues.length && t >= cues[next].t1) next += 1;
  const cue = cues[next];
  return cue && t >= cue.t0 ? cue.mouth : {open: 0, wide: 0};
}
```

Gaps between syllables return a closed mouth, which is the pause you want during punctuation.

### One score, many voices

```js
import {analyze, render} from './beepblips.js';

const score = analyze('今天吃白饭？没饭了！');

for (const [voice, pitch] of [['reso', 0], ['warm', -3], ['robot', 0]]) {
  const {samples} = render(score, {voice, pitch});
  // identical timing and length, different timbre and register
}
```

### A button that always sounds the same

```js
import {speak, toWav} from './beepblips.js';

const {samples, sampleRate} = speak('ok', {voice: 'squeak', sampleRate: 22050});
const url = URL.createObjectURL(new Blob([toWav(samples, sampleRate)], {type: 'audio/wav'}));

button.addEventListener('click', () => new Audio(url).play());
```

`speak` is deterministic, so you can pre-render a handful of UI blips once and cache the URLs.

### Hand-write a jingle

`render()` does not need `analyze()` — any object with the plan shape works:

```js
const jingle = {
  version: 1,
  text: 'ding',
  duration: 0.35,
  events: [
    {kind: 'syl', t0: 0, t1: 0.35, text: 'ding', vowels: ['i'], pitch: [0, 12], amp: 1},
  ],
};

const {samples} = render(jingle, {voice: 'squeak'});
```

Each `syl` event carries `t0`, `t1`, and a `pitch` anchor list. Optional fields fall back to sensible defaults when omitted: `vowels` → `a`, `amp` → 1, `onset` → no consonant.

### Retune a syllable

```js
const plan = analyze('Wait... what?');
const first = plan.events.find((event) => event.kind === 'syl');

first.pitch = first.pitch.map((semitones) => semitones + 2);  // two semitones higher
const {samples} = render(plan, {voice: 'warm'});
```

The plan is plain JSON, so storing it in a file, patching it in a test, or generating it from a sequencer all work the same way.

### Fit a line to an exact slot

```js
import {analyze, render} from './beepblips.js';

// 2.4 seconds, exactly, whatever the text length
const plan = analyze('That was close…', {targetDuration: 2.4});
const {samples} = render(plan, {voice: 'warm'});
```

The whole timeline is scaled; pitch and timbre are untouched. Raise
`maxDuration` if the text must not be cut before it is fitted.

### A dialogue box that highlights as it blips

```js
import {speak} from './beepblips.js';

const {plan, cues} = speak('你好，旅行者！', {granularity: 'char'});
const started = performance.now();

function tick(now) {
  const t = (now - started) / 1000;
  const cue = cues.find((c) => t >= c.t0 && t < c.t1);
  if (cue) {
    box.innerHTML =
      escapeHtml(plan.text.slice(0, cue.srcStart)) +
      `<mark>${escapeHtml(plan.text.slice(cue.srcStart, cue.srcEnd))}</mark>` +
      escapeHtml(plan.text.slice(cue.srcEnd));
  }
  requestAnimationFrame(tick);
}
```

## Voices

```js
import {VOICES, defineVoice} from './beepblips.js';

VOICES.reso;   // a frozen preset; read it, copy it, don't edit it

const mine = defineVoice({
  register: 66,                 // MIDI center pitch
  formantScale: 1.05,           // shorter tract, brighter vowels
  breath: 0.12,                 // breathiness
  vibrato: {depth: 0.02},       // nested merge keeps rate and onset
  contours: {question: 7},      // a higher rising tail
  source: 'pulse',
  reverb: 0.2,
});
```

### Presets

| Name | Sounds like | Register / tempo / formant scale |
| --- | --- | --- |
| `reso` (レソ) | Bright little character, the default | 74 / 7 / 1.18 |
| `warm` | Low and gentle, tails tend to sag | 57 / 6 / 0.94 |
| `robot` | Pulse wave, no vibrato, mechanical | 62 / 7.6 / 1.05 |
| `squeak` | Piercing and fast, cartoon soprano | 84 / 8.4 / 1.32 |
| `ghost` | Breathy, slow vibrato, long reverb tail | 55 / 5.2 / 0.86 |
| `giant` | Very low and slow, huge | 38 / 4.4 / 0.72 |
| `radio` | Narrow, overdriven, walkie-talkie | 60 / 7.8 / 0.92 |
| `8bit` | Pure square, no vibrato or jitter | 72 / 9 / 1.1 |
| `cat` | Tiny, fast, wobbly | 90 / 10.5 / 1.42 |
| `villain` | Low, slow, dramatic | 46 / 5.6 / 0.8 |

### Voice fields

| Field | Range | What it does |
| --- | --- | --- |
| `register` | 12–120 | MIDI center pitch; the plan's relative semitones are added on top |
| `tempo` | 1–30 | Default syllables per second |
| `formantScale` | 0.5–2 | Vocal tract length: >1 means shorter tract and higher formants |
| `tilt` | 0–1 | Source spectral tilt: 0 bright, 1 dull |
| `breath` | 0–0.5 | Noise mixed into the source |
| `jitter` | 0–2 | Per-syllable pitch wobble multiplier (semitones) |
| `vibrato` | `{rate, depth ≤ 0.3, onset}` | Hz, depth, and seconds of delay after the phrase starts |
| `source` | `'saw'` or `'pulse'` | Oscillator shape |
| `pulseWidth` | 0.05–0.95 | Width for the pulse source |
| `articulation` | `{consonant ≥ 0, attack > 0, release > 0}` | Consonant strength and envelope times |
| `vowels` | key → three finite, positive frequencies `[f1, f2, f3]` Hz | Optional; merged over the built-in `VOWELS` table |
| `drive` / `gain` | 0.1–10 / 0.01–4 | Soft-clipping drive and output gain |
| `reverb` | 0–1 | Default wet mix (the `reverb` option wins) |
| `contours` | partial object | `decline`, `comma`, `question`, `exclaim`, `statement`, `ellipsis`, `accent`, `cjkAccent` |

Presets are deep-frozen, `defineVoice()` always returns a fresh object, and its numeric fields are validated — a typo in a voice name or an out-of-range value throws instead of quietly turning into a strange sound.

## How the text is read

1. **Normalize.** Full-width characters become half-width, `。` becomes `.`, `、` becomes `,`, `……` and `...` collapse to `…`, decorative quotes and brackets are dropped, thousand separators are removed, and hyphens inside words survive.
2. **Segment.** `. ! ? …` and newlines end a sentence; `, ; :` split clauses. Decimals (`3.14`) and in-word hyphens are never split.
3. **Classify.** `?` makes a rising tail, `!` makes the sentence louder and higher, `…` trails off lower and longer, everything else falls like a statement, and a clause break only half-stops.
4. **Expand to syllables.** Hanzi get one blip per character. Kana runs become mora (see [Kana](#kana-japanese)). Latin words split on vowel groups (`beepblips` → *beep·blips*, `synthesis` → *syn·the·sis*, `table` → *ta·ble*), or into one blip per letter with `granularity: 'char'`. Numbers become words (`2024` → *two thousand twenty-four*, in Chinese *二千零二十四*, in Japanese *にせんにじゅうよん*), and decimals are read digit by digit after "point". All-caps words of 2–5 letters are spelled out (`API` → *A P I*). Emoji, Hangul, and Cyrillic characters each get one blip. ASCII punctuation is silent.
5. **Choose the phonetics.** For Hanzi a hash of the character picks the vowel, consonant, tone, and micro-jitter — the same character always sounds the same, and the four dimensions are decorrelated so a text does not collapse into five repeating voices. Latin words derive their vowels and consonants from their own letters.
6. **Plan the prosody.** Every clause gets a downward drift, the sentence kind adds a terminal contour on top, stressed syllables sit higher, and the last syllable of a clause is stretched (0.78× the base for ordinary syllables, 1.35× at a clause end, 1.55× at a sentence end). Kana switches to even mora timing instead (0.85×, 1.08×, 1.4×), because a Japanese mora is a beat, not a stressed syllable. Pauses follow the punctuation.

Pause lengths, before `pauseScale`:

| Punctuation | Pause |
| --- | --- |
| `…` | 0.55 s |
| `.` `?` `!` | 0.38 s |
| `;` `:` | 0.26 s |
| `,` | 0.20 s |
| newline or none | 0.30 s |

## Pinyin mode

When you want real vowels for Chinese text instead of hashed ones, hand the engine pinyin:

```js
speak('ni3 hao3', {mode: 'pinyin'});
speak('hǎo', {mode: 'pinyin'});                 // tone marks work too
speak('jin1 tian1 chi1 shen2 me5');             // no mode needed: auto-detection catches it
```

- Syllables are space-separated. Initials, finals, and all four tones map to consonant gestures, formants, and pitch contours, and abbreviations such as `zh` / `ch` / `sh`, `j` / `q` / `x`, `ü`, `iu`, `ui`, and `un` are expanded to full forms.
- Tone 5 (or `0`) is the neutral tone.
- `mode: 'auto'` is conservative: it only switches to pinyin when every token looks like pinyin *and* at least one carries a tone mark or a tone digit, so ordinary English is never mistaken for pinyin.
- A token that cannot be parsed falls back to ordinary text and is reported in `plan.warnings`, so one bad syllable does not break the sentence.

## Kana (Japanese)

Hiragana and katakana are read as mora. No mode switch, no dictionary, no extra option:

```js
speak('こんにちは');                             // auto-detected as Japanese
speak('おはよう！きょうも はれですね。');          // yōon, sokuon, long vowels
speak('カフェで コーヒーを のみましょう。');       // katakana uses the same table
```

- Each kana is one mora. Its row picks the consonant gesture and its vowel column picks the formants; し / ち / つ / ふ / じ / ぢ / づ reuse the pinyin gestures for *sh* / *ch* / *ts* / *ɸ* / *j*, so no second consonant table exists.
- っ is one mora of silence. The next consonant's closure lands on that beat, which is why がっこう is four mora and not three.
- ー lengthens the mora before it: コーヒー is two syllables and four mora, and the pitch contour stretches with the vowel.
- ん is a nasal hum for the whole beat (`nasalOnly` on the event), not a vowel with an *n* in front.
- きゃ / しゅ / ちょ count as one mora, and foreign combinations (ふぁ, てぃ, しぇ) collapse the vowel the same way.
- Rhythm is even: non-final mora share one duration and only clause and sentence ends are stretched, so `tempo` is mora per second. `を` is always *o*.
- Japanese has no lexical tone, so `tone` is `null` and the melody is the shared declination plus the punctuation contour. There is no pitch-accent dictionary, and は / へ keep their spelling pronunciation when they act as particles.
- Once kana appears, `language` resolves to `'ja'` and numbers are read in Japanese (`2026` → にせんにじゅうろく, `300` → さんびゃく, `3.5` → さんてんご) before going through the same front end. A bare number still needs `{language: 'ja'}` because there is no kana to detect.
- Kanji mixed into kana text still get one hashed blip per character. That is the same trade-off as Hanzi in pinyin mode.

## Manual pitch

Turn `noteMarks` on and the text can carry its own melody: a note name in square brackets sets the pitch of the character in front of it.

```js
speak('あ[C4]い[D4]う[E4]', {noteMarks: 'auto'});
speak('ni3[C4] hao3[D4]', {noteMarks: 'auto'});   // pinyin takes marks at the end of a token
```

- `C4` is MIDI 60, and it is absolute: whichever voice you render with, that syllable sits at 261.6 Hz. The plan records it twice — `pitch` relative to the planning register, `notes` as absolute MIDI — so `render()` needs no special case, and cues gain a `note` label next to `midi`.
- A pinned syllable ignores the tone contour, the declination, and the punctuation contour. You asked for C4, you get C4. Loudness and timing still follow the punctuation (`!` is louder, not higher).
- The mark binds to the nearest audible character before it: `あい[C4]` pins い. `きゃ[C4]` is one syllable, `コー[C4]` pins the whole two-mora コ, and `がっ[C4]こう` lands on が because っ has no sound of its own. For a Latin word or a number the note goes to its first syllable: `hello[C4]`, `12[C4]`.
- Write several marks in a row for a glide inside one syllable: `あ[C4][E4]` starts on C4 and arrives at E4.
- Add a length after a colon, in beats (`1 / tempo` seconds): `あ[C4:2]` holds
  the syllable for two beats. A second number scales the velocity:
  `あ[C4:2:0.6]` is two beats at 60% amplitude. The first mark that specifies a
  length or velocity wins, and multiple marks can still glide.
- Sharps and flats both work (`F#3`, `Bb5`), as do lowercase names and full-width brackets (`あ［c4］`).
- `off` is the default, so `[C4]` in ordinary text keeps its old meaning: the brackets are dropped as decoration and `C4` is read out. With `auto`, a bracket that is not a note name is ignored as a mark and reported in `warnings`.
- The label is only exact for the register it was planned against. `speak()` uses the voice's own register; render that plan later with a different voice and everything shifts by the difference between the two registers (reso 74 → warm 57 is 17 semitones down).

## How it works

```
text ─normalize─> sentences/clauses ─tokenize─> pronunciation ─prosody─> Plan ─render─> samples ─toWav─> WAV
```

The render stage runs one continuous voice: anti-aliased sawtooth (or a pulse built from two sawtooths) → spectral tilt → three TPT band-passes whose formants glide from syllable to syllable (that glide is what creates the coarticulation) → consonant gestures (stop closures with bursts, fricative noise, nasals, liquids) → amplitude envelope → breath and vibrato → `tanh` soft clip → optional Schroeder reverb → DC blocker → WAV.

Every timbre and prosody parameter is data, so designing a voice never means touching the DSP.

## CLI

Text in, WAV out — no code required:

```bash
node cli.mjs "今天吃白饭？没饭了！" -o out.wav
node cli.mjs --mode pinyin "ni3 hao3" --voice warm --reverb 0.25 --cues
node cli.mjs "こんにちは、きょうも はれですね" -o ja.wav --cues
node cli.mjs --plan "hello, world"                # JSON only, no audio
node cli.mjs --note-marks auto "あ[C4:2]い[D4:0.5]" -o melody.wav
node cli.mjs --batch lines.csv --out-dir audio/ --cues-csv cues.csv
echo "hi" | node cli.mjs -o - > hi.wav           # stdin → stdout
```

| Flag | Meaning |
| --- | --- |
| `-o, --out <file>` | Output path (default `beepblips.wav`; `-` writes WAV bytes to stdout) |
| `--voice <name>` | Any preset name (`--list-voices` prints them) |
| `--tempo <n>` | Syllables per second |
| `--pitch <semitones>` | Transpose |
| `--mode <mode>` | `auto`, `text`, `pinyin` |
| `--note-marks <on>` | `off`, `auto` — read `[C4]` note names (default `off`) |
| `--lang <lang>` | `auto`, `zh`, `en`, `ja` |
| `--rate <Hz>` | Sample rate |
| `--seed <n>` | Jitter and noise seed |
| `--reverb <0..1>` | Wet mix |
| `--normalize`, `--peak <0..1>` | Peak-normalize the output (default peak 0.98) |
| `--target <seconds>` | Fit the whole line to an exact duration |
| `--max-duration <s>` | Hard limit for the text (default 600) |
| `--granularity <g>` | `syllable` or `char` |
| `--cues` | Print the syllable timeline |
| `--cues-csv <file>` | Write the timeline as CSV |
| `--plan`, `--json` | Print the plan as JSON, without rendering audio |
| `--batch <file>` | Render every row of a CSV, TSV, JSON, or JSONL file |
| `--out-dir <dir>` | Output directory for `--batch` (default `beepblips-out`) |
| `--list-voices` | Print the preset voices and exit |
| `-h, --help` / `-v, --version` | Usage / version |

The summary line goes to stderr, so `-o -` pipes clean WAV bytes.

Batch rows need a `text` column; `id`, `voice`, `mode`, `lang`, `tempo`,
`pitch`, `seed`, `reverb`, `note_marks`, `granularity`, `target`, `max_duration`,
`normalize`, and `out` are optional. Each row writes its WAV and a
`manifest.json` records the duration, syllable count, and warnings. Duplicate IDs get a `-2`, `-3`, … suffix instead of overwriting.
This is the practical path for Unity/Godot projects that would rather import a
folder of pre-rendered lines than port the engine.

Exit codes: `0` success, `1` unparsable arguments or empty text, `2` any failure
during synthesis or writing — including an unknown voice name.

## Demo page

Double-click `index.html`. Type a sentence, pick a voice, hit **Blip!**, and save the result with **Download WAV**. Below the fold:

- **Number language**, sample rate, seed (+ **Randomize**), pause scale, max duration, **Fit to duration**, and **Normalize peak**
- **Blip density**: `syllable` or `char` (one blip per letter for Latin text)
- **Read numbers aloud** and **Read acronyms as letters** toggles
- **Note marks**: turn it on and the text may carry note names with optional length and velocity, `あ[C4:2]い[D4:0.5]`; the cue sheet then shows a Note column
- **Custom voice**: a dozen parameters applied live, with **Copy voice JSON** to take them into your code
- **Download cues (CSV)**: every syllable's start, end, and mouth opening, ready for animation
- **Copy link**: serializes the current text and settings into the URL (`?text=&voice=…`) so a sound can be shared
- **Copy code**: a ready-to-paste `speak(text, options)` snippet
- A waveform scope and a per-syllable mouth-shape timeline

The page inlines the engine, so after editing `beepblips.js` run `node build.mjs` to refresh it.

## Tests and build

```bash
npm test                 # node --test, the full suite, no dependencies
node build.mjs           # inline the engine into index.html
node build.mjs --check   # verify the demo page is in sync (CI)
```

From the repository root the same commands are available as workspace scripts:
`npm test`, `npm run build`, and `npm run check` fan out to every package.

Coverage: normalization and segmentation, Latin syllabification, number reading (English, Chinese, Japanese), pinyin parsing, kana mora parsing (sokuon, long vowels, yōon, moraic nasal, even rhythm), note marks (absolute pitch across voices, glides, lengths and velocities, attachment to kana, pinyin, words and numbers, invalid-mark warnings), source indices, blip granularity, duration fitting, peak normalization, error codes, prosody contours, hash decorrelation, render finiteness / peak / DC offset, pitch accuracy of a hand-written plan, reverb tail, WAV header fields, the browser playback layer (with a fake AudioContext), the CLI (single, stdin/stdout, batch, CSV, exit codes), build synchronization, demo-page DOM references, and a smoke run of the demo script inside a minimal DOM.

## Limits

- It's beep, not actual text to speech: there is no pronunciation dictionary, and the vowels of arbitrary Hanzi come from a hash. For real vowels, use pinyin mode.
- Latin syllabification is heuristic — fine for common words, wrong for rare ones. A Latin word's `srcStart`/`srcEnd` covers the whole word unless you use `granularity: 'char'`.
- Output is mono 16-bit WAV; there is no real-time scheduling and no streaming. Everything renders synchronously — roughly 150× real time on a laptop, but blocking for long texts.
- The buffer is allocated up front: ten minutes at 44.1 kHz is about 106 MB of `Float32Array`, and `maxDuration` defaults to 600 seconds.
- Sentences after the duration cutoff are not expanded. The current sentence is analyzed in full to preserve its prosody; warnings cover analyzed sentences only.
- Pinyin mode expects space-separated syllables. Hanzi mixed into a pinyin string is not an error, but each such character falls back to a hashed vowel and adds a warning.
- Kana mode is a front end, not a Japanese reader: kanji inside kana text keep a hashed vowel, は / へ are read as written when they are particles, there is no pitch-accent dictionary, and halfwidth katakana (ﾊﾝｶｸ) falls back to one hashed blip per character.
- Note marks pin pitch, and can set length and velocity. There is no per-syllable timbre, and a pinned note is still subject to the voice's vibrato and micro-jitter.
- Numbers longer than 12 digits are read digit by digit.
- `targetDuration` rescales time only; the result is intentionally unnatural at extreme ratios.

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md)
covers the dev loop and house style; report security issues privately as
described in [SECURITY.md](SECURITY.md).

## License

beepblips is licensed under the MIT License.
(c) 2026 MIAR STAFF.
