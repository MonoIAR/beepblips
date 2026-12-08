# Changelog

All notable changes to beepblips are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](https://semver.org/).

## [Unreleased]

## [1.0.2] — 2026-12-09

### Changed

- Rendering is faster without changing a single sample: per-syllable setup is
  hoisted out of the sample loop, a constant pitch skips its per-sample
  conversion, the reverb's delay lines are unrolled, normalising and clamping
  share one pass, and the language detector and text hash avoid per-character
  regular expressions and string iterators. Audio output for the same text,
  options, and seed is bit-identical to 1.0.1, so no seed, cue, or plan changes.
  Cues, WAV bytes, and the CLI's output are byte-for-byte what 1.0.1 produced.

## [1.0.1] — 2026-11-30

### Changed

- The default voice is now `reso` (レソ), renamed from `bibi`. The preset
  itself is unchanged, down to the samples it renders; `'bibi'` now throws
  `BEEP_VOICE` like any other unknown voice name, and `defineVoice()` uses
  `reso` as its base.
- The package dropped its scope on 2026-12-08, when the 1.0.1 tarball of the
  new name first went out: it is `beepblips` on npm, so it is installed with
  `npm install beepblips` and imported from `'beepblips'` /
  `'beepblips/browser'` instead of `'@monoiar/beepblips'`. The engine, the
  public API, and the rendered audio are unchanged; only the install and import
  specifiers moved. The scoped package is deprecated in favour of this one.

## [1.0.0] — 2026-11-22

The first stable release. The `Plan` shape is now a public contract:
`version: 1`, validated by `render()` before use. Audio output
for the same text, options, and seed is unchanged from 0.2.0 unless you opt into
a new option.

### Added

- **TypeScript declarations** for the engine (`beepblips.d.ts`) and the browser
  entry (`browser.d.ts`), wired through the `exports` map.
- **Browser entry** `@monoiar/beepblips/browser`: `play()`, `toAudioBuffer()`,
  `toUrl()`, `createQueue()`. It owns the `AudioContext`, gesture unlock, buffer
  caching, and serial playback; the core engine still has no I/O.
- **Source indices**: syllable events and cues carry `srcStart`/`srcEnd`,
  indexing into the normalized `plan.text`, so a dialogue box can highlight the
  character that is currently sounding.
- **`granularity: 'char' | 'syllable'`**: Latin words can blip once per letter
  instead of once per syllable.
- **Note duration and velocity**: `[C4:2]` sets the length in beats and
  `[C4:2:0.6]` also scales the amplitude.
- **`targetDuration`** rescales the whole timeline to an exact length (pitch is
  preserved); `maxDuration` keeps cutting the text at an event boundary.
- **`normalize`** peak-normalizes the rendered audio, so different voices mix at
  a consistent level.
- **Six new voices**: `ghost`, `giant`, `radio`, `8bit`, `cat`, `villain`.
- **CLI**: `--plan`/`--json` (analyze only), `--cues-csv`,
  `--batch` (CSV/TSV/JSON/JSONL), `--out-dir`, `--normalize`/`--peak`,
  `--target`, `--max-duration`, `--granularity`, `--list-voices`, stdin input,
  and `-o -` for binary stdout.
- **Demo page**: URL state (`?text=&voice=...`), a "Copy link" button, a
  "Copy code" button, the new voices, and controls for the new options.

### Changed

- Error messages are now English and every `TypeError` carries a stable `code`
  (`BEEP_VOICE`, `BEEP_OPTION`, `BEEP_PLAN`, `BEEP_SAMPLE_RATE`, ...); programs
  should branch on `code` instead of parsing text. Plan warnings are English
  too.
- `plan.granularity` is always present.
- The CLI prints its summaries to stderr, so `-o -` can pipe clean WAV bytes.
- `--json` no longer renders audio; it is now an alias for `--plan`.
- Package version is 1.0.0 and the plan format version is 1.

### Fixed

- Note marks containing a colon or decimal point (`[C4:2]`, `[C4:0.5]`) no
  longer split the sentence at `:` or `.`.
- `speak()` and `render()` accept `normalize` without leaking it into the plan.
- `maxDuration: 0` produces an empty score instead of one stray syllable.
- Batch rows with the same `id`/`out` get a `-2`, `-3`, … suffix instead of
  silently overwriting the previous WAV; JSON `true`/`false` in a `normalize`
  column no longer aborts the batch.
- The browser entry returns a zero-duration handle for empty text instead of
  calling `createBuffer(0)`, and `setVolume()` works on every handle.

## [0.2.0] — 2026-11-21

- Manual pitch via note marks (`あ[C4]`), kana front end, `--note-marks`,
  demo cue sheet, and the first public npm release.

## [0.1.0] — 2026-11-18

- Initial engine: text normalization, pinyin and kana front ends, formant
  synthesis, voices, cues, WAV output, CLI, and the demo page.
