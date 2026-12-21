# beepblips monorepo

**Bleep synthesizer in one file** — the zero-dependency npm monorepo behind
[`beepblips`](packages/beepblips).

[![CI](https://github.com/MonoIAR/beepblips/actions/workflows/ci.yml/badge.svg)](https://github.com/MonoIAR/beepblips/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/beepblips)](https://www.npmjs.com/package/beepblips)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Demo](https://img.shields.io/badge/demo-live-brightgreen)](https://monoiar.github.io/beepblips/)

beepblips turns a sentence into the "beep bleep" language in games like Animal
Crossing and Celeste: a sawtooth through three formant filters, one blip per
syllable, punctuation deciding whether the melody rises, falls, or trails off.
The engine is one plain JavaScript file with no I/O, so it runs in Node, in the
browser, and in the bundled demo page.

![beepblips in the browser](packages/beepblips/docs/demo.png)

## Packages

| Package | Directory | Status |
| --- | --- | --- |
| [`beepblips`](packages/beepblips) | `packages/beepblips` | Published: engine, browser playback, CLI, demo page. |
| [`beepblips-ext`](packages/beepblips-ext) | `packages/beepblips-ext` | Published: phoneme-level Japanese consonants, singable pitch, Plan v2, `sing()`. |
| [`beepblips-ou`](openutau/beepblips-ou) | `openutau/beepblips-ou` | OpenUtau external renderer (preview API v1): sings with beepblips-ext built-in voices, no UTAU voicebank required. |

`beepblips-ext` is a fork of the engine: it keeps the same public API and
adds Japanese phoneme-level consonants and a score-driven `sing()`; see
[its README](packages/beepblips-ext/README.md).

## Development

Requires Node.js 22 or newer; the workspace commands use npm, which ships with
Node.

```bash
npm install        # link the workspaces; there are no third-party dependencies
npm test           # run every package's tests
npm run check      # verify generated files are in sync (CI)
npm run build      # regenerate the demo page
```

The root scripts fan out to every workspace with `--if-present`, so a package
only needs a script when it has something to run.

## Documentation

- [beepblips README](packages/beepblips/README.md) — install, API, voices, CLI
- [beepblips-ext README](packages/beepblips-ext/README.md) — Japanese phonemes, notation, `sing()`
- [中文 README](packages/beepblips/docs/README.zh.md)
- [beepblips-ou README](openutau/beepblips-ou/README.md) — OpenUtau 外部渲染器（中文）
- [CHANGELOG](packages/beepblips/CHANGELOG.md)
- [Live demo](https://monoiar.github.io/beepblips/)

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md)
covers the dev loop and house style; report security issues privately as
described in [SECURITY.md](SECURITY.md).

## License

beepblips is licensed under the MIT License.
(c) 2026 MIAR STAFF.
