# beepblips-ext

**Bleep synthesizer in one file, with Japanese phoneme-level consonants and
singable pitch.**

`beepblips-ext` is a fork of [`beepblips`](../beepblips). The
engine is still one plain JavaScript file with no I/O and no dependencies, the
public API is the same, and one function is new: `sing()`.

What the fork adds:

- **Phoneme-level Japanese consonants.** Every kana maps to one of 25 consonant
  phonemes with place, manner, voicing, closure/burst/aspiration timings and an
  F2/F3 locus. Yōon, loanword kana, the sokuon, the moraic nasal, vowel
  devoicing and long-vowel merging are all modelled.
- **Singable pitch.** Bracket notation gains rests, glide-in and ties; `sing()`
  takes a structured score; every event can carry a per-instant pitch curve.

> **Status:** `0.1.0`, the first public release. The engine and the plan format
> may still change before `1.0.0`; everything below describes `0.1.0`.

## Install

```bash
npm install beepblips-ext
```

Or copy `beepblips-ext.js` next to your code — it is one self-contained ES
module with no imports. Working in this repository instead? `npm install` at the
root links `packages/beepblips-ext` as `beepblips-ext`.

Node.js 22 or newer. There are no runtime dependencies.

## Quick start

```js
import {speak, toWav} from 'beepblips-ext';

const {samples, sampleRate, cues, plan} = speak('こんにちは、いい天気ですね。');
// samples: Float32Array, sampleRate: 44100, cues: mouth shapes + pitch,
// plan: the serialisable score (Plan v2)
```

In the browser:

```js
import {play} from 'beepblips-ext/browser';

button.addEventListener('click', () => play('はしさ', {kana: 'plain'}));
```

From the command line:

```bash
npx beepblips-ext "こんにちは" -o out.wav
npx beepblips-ext --score song.json -o song.wav
```

## API

Same shape as `beepblips`, plus `sing`:

| Export | What it does |
| --- | --- |
| `analyze(text, opts?)` | Text → `Plan` (v2). No audio, pure data. |
| `render(plan, opts?)` | `Plan` → `{samples, sampleRate, duration, cues}`. Reads v1 and v2. |
| `speak(text, opts?)` | `analyze` + `render`, returns `plan` too. |
| `sing(score, opts?)` | Score array (or text) → same result shape, `plan.mode === 'score'`. |
| `toWav(samples, sampleRate?)` | `Float32Array` → 16-bit mono WAV bytes. |
| `defineVoice(overrides, base?)` | Deep-merge a voice preset. |
| `mouthOf(vowel)` | `{open, wide}` for lip-sync. |
| `hash(text)` | Stable FNV-1a hash. |
| `VOICES`, `VOWELS` | Preset voices and vowel formant tables. |

### Options

| Option | Default | Applies to | Notes |
| --- | --- | --- | --- |
| `tempo` | the voice's `tempo` | analyze / speak / sing | Beats per second, clamped to 1…30. |
| `mode` | `'auto'` | analyze / speak | `'auto'`, `'text'` or `'pinyin'`. |
| `language` | `'auto'` | analyze / speak | Only affects number reading. |
| `noteMarks` | `'off'` | analyze / speak | `'auto'` parses `[C4]`, `[R]`, `[wa]`. `sing()` always parses. |
| `register` | the voice's `register` | analyze / speak / sing | MIDI reference for written note names and `pitch`. It only sets the conversion base: `C4` is 261.6 Hz whatever value you give. |
| `readNumbers` / `readAcronyms` | `true` | analyze / speak | Unchanged from upstream. |
| `granularity` | `'syllable'` | analyze / speak | `'char'` speaks Latin words letter by letter. |
| `pauseScale` / `maxDuration` / `targetDuration` | `1` / `600` / `null` | analyze / speak | Unchanged from upstream. |
| `contours` | the voice's `contours` | analyze / speak | `sing()` does not apply intonation. |
| `kana` | `'natural'` | analyze / speak / sing | `'natural'`: devoicing + おう/えい merging. `'plain'`: literal readings. |
| `particles` | `'auto'` | analyze / speak / sing | `'auto'`: は reads *wa*, へ reads *e* at the end of a word. |
| `singing` | `false` (`true` inside `sing()`) | speak / sing | Turns off devoicing and long-vowel merging. |
| `pitchAutomation` | `null` | analyze / speak / sing | `(ctx) => PitchPoint[] \| null`, called once per syllable. A `curve` written in a score item wins over it. |
| `voice` | `'reso'` | render / speak / sing | Preset name or voice object. Try `'natural'` for the opt-in speech-like voice described below. |
| `pitch` / `reverb` / `sampleRate` / `seed` / `cues` / `normalize` | as upstream | render / speak / sing | Unchanged from upstream. |

```js
const plan = analyze('あいうえお', {
  register: 60,
  pitchAutomation: ({index, kindOf}) => (kindOf === 'kana'
    ? [[0, 0], [0.5, 2 * Math.sin(index)], [1, 0]]
    : null),
});
```

The callback receives `{index, text, vowel, kindOf, syllable, terminal, finalSyl}`
after that syllable's prosody is computed. It must be pure: the engine does not
cache or reorder calls.

### Natural voice

`voice: 'natural'` (or a custom voice with `model: 'natural'`) is an opt-in
speech-like synthesis path. The ten classic presets keep the original DSP and
sound unchanged.

```js
const out = speak('こんにちは、いい天気ですね。', {voice: 'natural'});
```

What changes:

- **Glottal pulse source.** A quadratic open/close flow pulse with a spectral
  tilt near -6 dB/oct, programmable open quotient / speed quotient, and per-cycle
  jitter and shimmer. The voice fields are `openQuotient`, `speedQuotient`,
  `cycleJitter` and `shimmer`.
- **Five-formant vocal tract.** F1–F5 use per-formant bandwidths
  (`bandwidthScale` scales them all) and parallel resonators, so higher formants
  stay present instead of collapsing above F2. Custom `vowels` entries may now
  hold 3 to 5 formant frequencies; old 3-number entries still work.
- **Consonant detail.** Multi-band fricative noise, shaped bursts and
  aspiration, voice bars during voiced closures, nasal antiformants, tap/glide
  transitions, and anticipatory formant coarticulation into the next syllable.
- **Prosody.** Japanese devoicing, geminates, long vowels, tones and the regular
  `contours` / `pitchAutomation` options all apply to the natural path too.

`defineVoice(overrides, 'natural')` builds on the preset (omitting the base with
`model: 'natural'` or `source: 'lf'` also defaults to it); passing an object
`{model: 'natural'}` or `{source: 'lf'}` to `render` / `speak` selects the
natural path and fills missing fields from the natural preset.

## Japanese consonants

One table drives every consonant. Kana look up a phoneme; pinyin initials and
Latin letters are mapped onto the same table.

| Phoneme | Source | Manner | Place | Voiced | Noise / burst (Hz) | Locus (F2 / F3) |
| --- | --- | --- | --- | --- | --- | --- |
| `p` | ぱ行 | stop | labial | no | 900 | 800 / 2100 |
| `b` | ば行 | stop | labial | yes | 700 | 750 / 2000 |
| `t` | た て と | stop | alveolar | no | 3500 | 1800 / 2600 |
| `d` | だ で ど | stop | alveolar | yes | 3000 | 1700 / 2500 |
| `k` | か行 | stop | velar | no | 2200 | 2000 / 2300 |
| `g` | が行 | stop | velar | yes | 2000 | 1900 / 2200 |
| `m` | ま行 / ん | nasal | labial | yes | — | 900 / 1200 |
| `n` | な行 / ん | nasal | alveolar | yes | — | 1600 / 2400 |
| `ɲ` | に / にゃ行 | nasal | palatal | yes | — | 2200 / 2800 |
| `ŋ` | が行鼻音 / ん | nasal | velar | yes | — | 2000 / 2300 |
| `s` | さ す せ そ | fric | alveolar | no | 6000 | 1700 / 2600 |
| `z` | ざ ず ぜ ぞ | affricate | alveolar | yes | 4200 → 5600 | 1700 / 2600 |
| `ɕ` | し / しゃ行 | fric | alveolo-palatal | no | 4200 | 2200 / 3000 |
| `ʑ` | じ (alternate) | affricate | alveolo-palatal | yes | 3800 → 4400 | 2200 / 3000 |
| `ts` | つ / ツァ行 | affricate | alveolar | no | 4800 → 6200 | 1750 / 2650 |
| `dz` | づ | affricate | alveolar | yes | 4200 → 5600 | 1750 / 2650 |
| `tɕ` | ち / ちゃ行 | affricate | alveolo-palatal | no | 4000 → 4600 | 2200 / 3000 |
| `dʑ` | じ ぢ じゃ行 | affricate | alveolo-palatal | yes | 3800 → 4400 | 2200 / 3000 |
| `ɸ` | ふ / ファ行 | fric | labial | no | 1800 | 1000 / 2100 |
| `h` | は へ ほ | fric | glottal | no | 1400 | 1400 / 2300 |
| `ç` | ひ / ひゃ行 | fric | palatal | no | 3000 | 2100 / 2900 |
| `v` | ゔ / ヴァ行 | fric | labial | yes | 1500 | 900 / 2000 |
| `ɾ` | ら行 | tap | alveolar | yes | 1200 | 1500 / 2400 |
| `j` | や行 / イェ | glide | palatal | yes | — | 2200 / 3000 |
| `w` | わ / ウィ | glide | labial | yes | — | 800 / 1900 |

Yōon (きゃ しゅ ちょ …) take the base consonant, mark it `palatalized: true`
and multiply the burst/noise frequencies by 1.25 (`locus` F2 +300 Hz).
Loanword kana are ordinary one-mora combinations: ウィ = `w`+i, ティ = `t`+i,
ファ = `ɸ`+a, ヴァ = `v`+a, ツァ = `ts`+a, クォ = `k`+o.

Each syllable event carries both the symbolic and the acoustic view:

```js
analyze('がっこう').events.filter((e) => e.kind === 'syl');
// [
//   {text: 'が', phonemes: {onset: {type: 'stop', place: 'velar', voiced: true, symbol: 'g'}, vowel: 'a'}, …},
//   {text: 'こう', phonemes: {onset: {type: 'stop', place: 'velar', voiced: false, symbol: 'k',
//                                    geminate: true}, vowel: 'o'}, …
//     moras: 2, onset: {lead: 0.045, closure: 0.014, locus: [2000, 2300], …}},
// ]
```

### 促音 (っ)

`っ` always takes one beat and always produces a `pause` event, but it is
`absorbed` whenever the following consonant can carry it:

| Next sound | Result |
| --- | --- |
| stop `p t k b d g` | long closure, burst delayed by one beat |
| affricate `ts tɕ dz dʑ` | long closure, burst and friction delayed |
| fricative `s ɕ ɸ ç h` | the frication is lengthened by one beat (no gap in いっしょ) |
| vowel / nothing | one beat of silence (あっ) |

### 撥音 (ん)

`ん` assimilates to `m` (before `p b m`), `n` (before `t d n ts dz ɾ`), `ŋ`
(before `k g`) and `ɴ` (before vowels, glides, punctuation or a pause). The
result is in `phonemes.nasal` and drives the nasal formant target.

### Speaking register

`kana: 'natural'` (the default) turns on two rules; `singing: true` turns them
off again for singing.

- **Devoicing.** An `i` / `u` mora between two voiceless consonants, or the
  final `す` of です / ます / ございます, is marked `phonemes.devoiced` and rendered
  as breathy noise with the formants intact.
- **Long-vowel merging.** `おう` → `oː` and `えい` → `eː` inside one kana run:
  the second mora is folded into the first, whose `moras` becomes 2, so こう is
  one syllable of two beats. `kana: 'plain'` keeps two morae.

`particles: 'auto'` is separate: は / へ read *wa* / *e* when they are the last
mora of a kana run of two morae or more, and を always reads *o*.

## Notation

Write marks in square brackets inside the text. Mark parsing is off by default;
turn it on with `noteMarks: 'auto'` (or use `sing()`, which always parses).

| Mark | Meaning |
| --- | --- |
| `あ[C4]` | Pin this syllable to C4. |
| `あ[C4:2]` | …for 2 beats. |
| `あ[C4:2:0.6]` | …at 60% gain. |
| `あ[C4][E4]` | Slide from C4 to E4 inside the syllable. |
| `あ[C4~]` | Glide in from the previous event's last pitch (default 0.06 s). |
| `あ[C4=]` | Tie: no new attack, no release on the previous event. |
| `あ[C4:2~=]` | Combine flags. |
| `あ[R]` / `あ[R:1]` | Rest one beat after this syllable. |
| `[R:1]あ` | Rest one beat first. |
| `は[wa]` `へ[e]` | Force a reading. |
| `こ[ou]` `せ[ei]` | Keep two morae instead of merging. |

A mark attaches to the closest audible character before it, so `がっ[C4]こう`
pins が and `コー[C4]` pins コ. The first mark that writes a beat count or a
gain wins. Unreadable note names (`[H4]`) only add a warning; contradictory
syntax (`[R:-1]`, `[C4:0]`, `[C4~~]`) throws `BEEP_NOTATION`.

```js
speak('はし[C5]を もっと はやく[C5:2]', {noteMarks: 'auto'});
```

## `sing()`

```js
import {sing} from 'beepblips-ext';

sing([
  {text: 'きょう', note: 'C4', beats: 1},
  {text: 'も', note: 'D4', beats: 1, tie: false},
  {text: 'げんき', notes: ['E4', 'G4'], beats: 2, glide: true}, // one syllable, two pitches
  {rest: 1},
  {text: 'で', note: 'D4', beats: 1},
  {text: 'す', note: 'C4', beats: 2, curve: [[0, 0], [0.5, 0.5], [1, 0]]},
], {voice: 'squeak', tempo: 3});
```

Rules:

- `note` and `notes` are mutually exclusive and one of them is required.
- `beats` defaults to 1, must be in `(0, 32]`. `gain` defaults to 1.
- A rest item is exactly `{rest: beats}`; it may not carry a lyric or a pitch.
- A lyric splits the item's beats evenly across the units that take a beat:
  きょう is 2 (きょ / う), がっこう is 4 (が / っ / こ / う). The 促音 takes its beat
  and is absorbed by the next consonant, exactly as in `speak()`.
- The timeline starts at 0.06 s, like `speak()`.
- No intonation is applied: pitch comes only from the note names, `curve`,
  `glide`, `tie` and `pitchAutomation`.
- Unknown fields, missing pitch, an unreadable note name or a bad `beats`
  throw `BEEP_SCORE`.
- `sing('あ[C4]')` is the same as `speak('あ[C4]', {noteMarks: 'auto', singing: true})`,
  but the returned `plan.mode` is `'score'`.

## Plan v2 and v1 compatibility

`analyze()` and `sing()` emit `version: 2`. A plan is plain JSON: it can be
stored, diffed and replayed.

```js
const plan = analyze('こんにちは');
const copy = JSON.parse(JSON.stringify(plan));
render(copy); // identical samples
```

`render()` also accepts a v1 plan produced by `beepblips`:

| v1 | v2 |
| --- | --- |
| `onset.type: 'liquid'` | `'glide'` for や/わ行, `'tap'` for ら行 (v1 had no separate tap) |
| `pitch: [a, b, c]` | `pitchCurve: [[0, a], [0.5, b], [1, c]]` |
| no `phonemes` | synthesised from `onset` + the first vowel |
| no `tie` / `glide` / `rest` | treated as absent |
| unknown fields | preserved untouched |

Anything else throws `BEEP_PLAN_VERSION`; a plan with no `version` throws
`BEEP_PLAN`.

## CLI

```bash
beepblips-ext "こんにちは" -o out.wav
beepblips-ext --score song.json -o song.wav
beepblips-ext --kana plain --particles off --plan "こんにちは" | jq .version
```

New options next to the upstream ones: `--score <file|->`, `--kana <natural|plain>`,
`--particles <auto|off>`, `--singing`. `--plan` / `--json` print Plan v2, and
`--cues-csv` gained a `pitch_curve` column (the `pitch` column is the curve's
first point). Exit codes: 0 ok, 1 bad arguments or empty text, 2 synthesis or
write failure.

## Error codes

| Code | When |
| --- | --- |
| `BEEP_NOTATION` | Contradictory notation: `[R:-1]`, `[C4:0]`, `[C4~~]`. |
| `BEEP_SCORE` | Invalid score item: missing pitch, `note` + `notes`, bad `beats`, unknown field. |
| `BEEP_PLAN_VERSION` | A plan version other than 1 or 2. |
| `BEEP_PLAN` | Any other structural plan problem (missing version, unsorted events). |
| `BEEP_PITCH` | A pitch curve or `pitchAutomation` result with non-finite values. |
| `BEEP_VOICE` / `BEEP_OPTION` / `BEEP_CONTOURS` / `BEEP_SAMPLE_RATE` / `BEEP_NORMALIZE` | Same as upstream. |

The browser entry has three more: `BEEP_NO_AUDIO` (no `AudioContext` and none
passed in), `BEEP_NO_BLOB` (`URL.createObjectURL` is unavailable) and
`BEEP_EMPTY_AUDIO` (`toAudioBuffer` got an empty buffer).

Recoverable problems (an unreadable note name, a stray ゛, a `ー` with nothing
before it) go into `plan.warnings` instead.

## Limits

- **No kanji readings.** Kanji still go through the hash-based phoneme
  fallback; this package does not ship a dictionary.
- **No pitch-accent dictionary.** 高低アクセント is not modelled: pitch comes
  from punctuation, written note names and `pitchAutomation`.
- **Particle heuristics misfire.** はは reads *hawa*, and verbs such as 思う
  (おもう) merge into *omō*. Use `[ha]` / `[ou]` or `kana: 'plain'` /
  `particles: 'off'` to correct a line.
- **Pinyin timbre changed.** Chinese initials share the Japanese consonant
  table, so `zh` / `ch` are now affricates and `l` / `r` are taps. Tone and
  timing are unchanged.
- **No vibrato per note, no ornaments.** Trills, mordents and per-note vibrato
  are out of scope for this release.
- **Mono, offline.** One channel, rendered in one pass; no streaming.
- **The browser cache is bounded.** `play()` keeps up to 64 rendered lines per
  `AudioContext` (least-recently-used eviction). A long game will re-render
  lines that fell out of the cache.
- **Synthesis, not a voice.** The default ceiling is "clearly articulated
  synthetic Japanese"; `voice: 'natural'` raises formant and consonant detail
  substantially, but it is still formant synthesis, not a human recording.

## License

MIT. Forked from [`beepblips`](../beepblips); the original copyright
notice is kept in `LICENSE` and in the engine header.
