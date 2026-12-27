# Changelog

All notable changes to `beepblips-ext` are documented here; up to `0.1.0` it was
published as `@monoiar/beepblips-ext`. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-27

### Added

- **Natural voice.** `voice: 'natural'` (or a custom voice with
  `model: 'natural'`, including `defineVoice(overrides, 'natural')`) is an
  opt-in speech-like synthesis path: glottal pulse source with per-cycle
  jitter/shimmer, five-formant parallel vocal tract with per-formant bandwidths
  (3-, 4- or 5-formant vowels), multi-band fricative noise, shaped bursts and
  aspiration, voice bars, nasal antiformants, tap/glide transitions and
  anticipatory coarticulation. The classic presets keep the original DSP and
  sound unchanged.

### Changed

- The package dropped its scope: it is `beepblips-ext` on npm, so it is
  installed with `npm install beepblips-ext` and imported from
  `'beepblips-ext'` / `'beepblips-ext/browser'` instead of
  `'@monoiar/beepblips-ext'`. The engine, the public API, and the rendered audio
  are unchanged; only the install and import specifiers move. The scoped package
  is deprecated in favour of this one.

## [0.1.0] - 2026-12-01

First release of the fork. It keeps the public surface of `@monoiar/beepblips`
(`analyze` / `render` / `speak` / `toWav` / `defineVoice` / `mouthOf` /
`hash` / `VOICES` / `VOWELS`) and adds `sing()`.

### Added

- **Japanese phoneme-level consonants.** Every kana maps to one of 25 consonant
  phonemes (`p b t d k g m n ɲ ŋ s z ɕ ʑ ts dz tɕ dʑ ɸ h ç v ɾ j w`) with place,
  manner, voicing, closure/burst/aspiration timings and an F2/F3 locus. Yōon,
  loanword kana (ウィ / ティ / ファ / ヴァ / ツァ …), ゐ / ゑ and ヵ / ヶ are
  modelled per mora, and half-width katakana are normalised with NFKC.
- **Sokuon and moraic nasal.** `っ` takes one beat, marks the following onset
  `geminate` and is absorbed into a following obstruent (long closure or long
  frication) instead of leaving a gap. `ん` assimilates to `m` / `n` / `ŋ` / `ɴ`
  according to what follows.
- **Speaking register.** Vowel devoicing (きく / した / です / ます), the は / へ
  particle readings, and おう / えい long-vowel merging, all switchable with
  `kana` and `particles`.
- **Singable pitch.** `[C4:2:0.6~]` notation gains rests (`[R:1]`), glide-in
  (`~`), ties (`=`) and reading overrides (`[wa]` `[ha]` `[he]` `[e]` `[ou]`
  `[ei]`); `sing(score)` accepts a structured score with notes, beats, gain,
  glide, tie, per-note curves and rests.
- **Pitch curves.** `pitchAutomation(ctx)` and a score item's `curve` put a
  `pitchCurve` (`[[progress, semitones], …]`) on the event and its cue.
  Notation slides such as `[C4][E4]` keep the v1 shape instead: several `pitch`
  anchors on one event, interpolated evenly.
- **Plan v2.** `analyze()` and `sing()` emit `version: 2` with `phonemes`,
  `onset`, `pitch`, `pitchCurve`, `glide`, `tie` and `rest` events. `render()`
  still reads v1 plans and upgrades them without dropping unknown fields.
- **Browser and CLI.** `play()` accepts a score array; function-valued options
  skip the buffer cache. `beepblips-ext` gains `--score`, `--kana`,
  `--particles` and `--singing`, and `--cues-csv` gained a `pitch_curve` column.

### Changed

- Onset types are now `stop` / `fric` / `affricate` / `nasal` / `tap` / `glide` /
  `none`; v1's `liquid` became `tap` (ら行) or `glide` (や / わ行).
- Pinyin initials share the same consonant table, so `zh` / `ch` now render as
  affricates instead of stops, and the tone/segment logic is otherwise unchanged.
- Notation errors (`[R:-1]`, `[C4:0]`, `[C4~~]`) throw `BEEP_NOTATION` instead of
  only warning.
- Long-vowel merging stops at whitespace: しお うみ is し / お / う / み, while
  しおうみ is し / おう / み. Notation marks do not split a run, so `こ[ou]う`
  still vetoes the merge.
- A score lyric's beats are spread over every unit that takes one: がっこう
  splits 4 ways and the 促音 is absorbed, the same way `speak()` treats it.
- `sing()` honours `pitchAutomation` for score arrays as well.
- An explicit `register` no longer detunes written note names: `speak` / `sing`
  pass the same reference to `render()`, so `C4` stays 261.6 Hz.
- CLI: an invalid option value exits 1 ("argument error") instead of 2, and the
  browser entry's buffer cache is bounded to 64 lines per `AudioContext`.

### Notes

- First published release. The API is `0.x`: `Plan v2` and the score format may
  still change before `1.0.0`.
