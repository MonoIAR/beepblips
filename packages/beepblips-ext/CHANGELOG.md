# Changelog

All notable changes to `@monoiar/beepblips-ext` are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project
uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-11-30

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
- **Pitch curves.** Events and cues carry `pitchCurve` (`[[progress, semitones], …]`),
  and `pitchAutomation(ctx)` can generate one per syllable.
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

### Notes

- `0.1.0` is `private: true`: it is published to npm only after the API settles.
