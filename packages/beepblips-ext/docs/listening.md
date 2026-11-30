# Listening checklist (T-24)

The acceptance criteria cover structure, spectra, envelopes and error codes with
automated tests. "Does it sound like Japanese?" is not one of them: it is
checked here, by ear, against a small set of minimal pairs. Sign the table at
the bottom when the pairs are distinguishable and pleasant enough to ship.

Render every pair with the CLI. Start inside `packages/beepblips-ext`, then:

```bash
BB="$(pwd)/cli.mjs"
mkdir -p /tmp/bb-listen && cd /tmp/bb-listen
bb() { node "$BB" "$@"; }
```

## 1. Place of articulation — か / た / ぱ

```bash
bb "かたぱ" -o pl-ka-ta-pa.wav
bb "かなた" -o pl-kana.wav
```

- [ ] か / た / ぱ are three clearly different places (velar, alveolar, labial),
      not three copies of the same click.
- [ ] The transitions into the vowel glide rather than jump (locus).

## 2. Fricatives — は / し / さ

```bash
bb "はしさ" --kana plain -o fr-ha-shi-sa.wav
bb "しゃしゅしょ" -o fr-sha.wav
```

- [ ] Loudness and brightness increase は → し → さ.
- [ ] し is softer and darker than さ (no whistle), しゃ is darker still.
- [ ] ふ is breathy, ひ is high and thin.

## 3. Nasals — m / n / ŋ / ɴ

```bash
bb "まな" -o ns-ma-na.wav
bb "かんが" -o ns-kanga.wav
bb "しんぶん" -o ns-shinbun.wav
bb "あんない" -o ns-annai.wav
```

- [ ] ま is darker than な (m < n in F2).
- [ ] The ん in かんが (ŋ) is darker than the one in あんない (n).
- [ ] The second ん in しんぶん (ɴ) sounds close to the first (m).
- [ ] Each ん takes a full beat and does not click.

## 4. Sokuon — with and without っ

```bash
bb "がこう" -o sk-gakou.wav
bb "がっこう" -o sk-gakkou.wav
bb "いしょ" -o sk-isho.wav
bb "いっしょ" -o sk-issho.wav
bb "あ" -o sk-a.wav
bb "あっ" -o sk-a-sokuon.wav
```

- [ ] がっこう has a clearly longer closure than がこう, and no empty gap before
      the burst.
- [ ] いっしょ has a longer hiss, not a gap.
- [ ] あっ ends with one beat of silence.

## 5. Yōon and loanwords

```bash
bb "きゃきゅきょ" -o yo-kya.wav
bb "かくこ" -o yo-ka.wav
bb "ウィ ティ ファ ヴァ ツァ クォ" -o yo-loan.wav
```

- [ ] きゃ / きゅ / きょ sound palatalised, not like か / く / こ.
- [ ] Every loanword combination is exactly one beat and keeps its consonant.

## 6. Speaking register

```bash
bb "です" -o reg-desu-natural.wav
bb "です" --kana plain -o reg-desu-plain.wav
bb "きく した すき" -o reg-devoiced.wav
bb "こう" -o reg-kou-natural.wav
bb "こう" --kana plain -o reg-kou-plain.wav
bb "わたしは" -o reg-wa.wav
bb "はな" -o reg-ha.wav
bb "はは" -o reg-haha.wav
```

- [ ] The す of です is whispered (`natural`) versus voiced (`plain`).
- [ ] きく / した / すき have breathy, quiet `i` / `u`.
- [ ] こう is one long `o` (`natural`) versus two beats with an `u` colour
      (`plain`).
- [ ] わたしは ends on *wa*, はな starts on *ha*, はは reads *hawa* — and the
      third one is the documented misfire, not a bug.

## 7. Singing

```bash
bb --score - -o sing-scale.wav <<'JSON'
[{"text":"あ","note":"C4","beats":1},{"text":"い","note":"D4","beats":1},
 {"text":"う","note":"E4","beats":1},{"text":"え","note":"F4","beats":1},
 {"text":"お","note":"G4","beats":2,"curve":[[0,0],[0.5,0.5],[1,0]]}]
JSON
bb "あ[C4:2]い[E4:1=]う[G4:2~]" --note-marks on -o sing-marks.wav
```

- [ ] The five notes are in tune and each is a steady pitch (no intonation
      drift).
- [ ] え → お is tied: no re-attack.
- [ ] う glides up from え rather than jumping.

## Sign-off

| Pair | Distinguishable | Pleasant enough | Notes |
| --- | --- | --- | --- |
| か / た / ぱ | ☐ | ☐ | |
| は / し / さ | ☐ | ☐ | |
| m / n / ŋ / ɴ | ☐ | ☐ | |
| 促音あり / なし | ☐ | ☐ | |
| 拗音 vs 直音 | ☐ | ☐ | |
| です natural / plain | ☐ | ☐ | |
| こう natural / plain | ☐ | ☐ | |
| 歌唱（音程 / 連音 / 滑音） | ☐ | ☐ | |

Reviewer: ____________________  Date: ____________

This sign-off is the pending item "未决 2" in `specs/001-beepblips-ext/decisions.md`.
