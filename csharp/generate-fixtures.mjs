// Golden corpus for the C# port: runs the JS engine on a fixed set of
// inputs/options and records the full Plan, the rendered cues, and a
// strided copy of the samples plus length/peak/RMS.
// Regenerate with:  node generate-fixtures.mjs   (from this directory)
// The C# test harness (test/BeepBlipsTest) is the consumer; when the JS
// algorithm changes, regenerate fixtures first, then fix the C# port.
import {writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {speak} from '../packages/beepblips/beepblips.js';

const STRIDE = 16;

const CASES = [
  // --- basic English / punctuation flavours ---
  {name: 'english-question', text: 'Hello! Is this thing on?'},
  {name: 'punctuation-tail', text: 'Wait... what? Really! Oh no…'},
  {name: 'ellipsis-long', text: 'Hmm...... well.'},
  {name: 'explain-clause-marks', text: 'first line\nsecond, third; fourth: fifth.'},
  {name: 'hyphen-apostrophe', text: "It's a well-known actor's state-of-the-art trick."},
  {name: 'fullwidth', text: 'ＡＢＣ，１２３！', options: {language: 'en'}},

  // --- pinyin: tone marks, tone numbers, neutral tone, ü / apical / jqx ---
  {name: 'pinyin-tone-marks', text: 'nǐ hǎo shì jiè'},
  {name: 'pinyin-tone-numbers', text: 'ni3 hao3 zhong1 guo2 jin1 tian1 chi1 shen2 me5 ma5'},
  {name: 'pinyin-ü-apical-jqx', text: 'ju2 xi3 zi1 ci2 si4 nǚ lǜ'},
  {name: 'pinyin-fallback-warning', text: 'ni3 hello', options: {mode: 'pinyin'}},

  // --- Hanzi (hashed pronunciation) ---
  {name: 'hanzi-sentences', text: '今天吃白饭？没饭了！真的没饭了……算了，随便吧。'},

  // --- Japanese kana: mora rhythm, sokuon, long vowel, yōon, katakana ---
  {name: 'kana-basic', text: 'こんにちは！きょうも はれですね。'},
  {name: 'kana-mixed', text: 'カフェで コーヒーを のみましょう。がっこう'},
  {name: 'kana-yoon-foreign', text: 'きゃ しゅ ちょ ふぁ てぃ しぇ'},

  // --- numbers in three languages, decimals, thousands, acronyms ---
  {name: 'numbers-en', text: 'In 2024, it cost 30,000.50 dollars.', options: {language: 'en'}},
  {name: 'numbers-en-decimal', text: '3.14', options: {language: 'en'}},
  {name: 'numbers-zh', text: '2026年3.5万，还有105和10010。', options: {language: 'zh'}},
  {name: 'numbers-ja', text: '2026年、300と3.5。', options: {language: 'ja'}},
  {name: 'numbers-long-en', text: '12345678901234567890', options: {language: 'en'}},
  {name: 'numbers-long-zh', text: '1234567890123', options: {language: 'zh'}},
  {name: 'numbers-zh-ten', text: '10和105', options: {language: 'zh'}},
  {name: 'numbers-off', text: '42', options: {language: 'en', readNumbers: false}},
  {name: 'long-number-stream', text: '1'.repeat(5000), options: {language: 'en', maxDuration: 0.1}},
  {name: 'combining-marks', text: 'e\u0301 cafe\u0301 n\u0303', options: {language: 'en'}},
  {name: 'whitespace-variants', text: 'a\u00A0b\u3000c\td\ne', options: {language: 'en'}},
  {name: 'acronyms', text: 'The API and NASA ok'},
  {name: 'acronyms-off', text: 'API', options: {language: 'en', readAcronyms: false}},
  {name: 'granularity-char', text: 'hello API', options: {granularity: 'char'}},

  // --- other / emoji / symbols ---
  {name: 'emoji-other', text: 'hi ❤ 😀!'},
  {name: 'ascii-symbols-silent', text: '+&@# hi'},

  // --- empty / punctuation only ---
  {name: 'empty', text: ''},
  {name: 'punctuation-only', text: '，。！？'},

  // --- manual notes ---
  {name: 'notes-kana', text: 'あ[C4]い[D4:2]う[E4:0.5:0.6]', options: {noteMarks: 'auto'}},
  {name: 'notes-pinyin', text: 'ni3[C4] hao3[D4]', options: {noteMarks: 'auto'}},
  {name: 'notes-invalid', text: 'あ[X9]い[C4]', options: {noteMarks: 'auto'}},
  {name: 'notes-no-preceding', text: '[C4]あ', options: {noteMarks: 'auto'}},
  {name: 'notes-word-first-syl', text: 'hello[C4]', options: {noteMarks: 'auto'}},
  {name: 'notes-char-granularity', text: 'ab[C4]c', options: {noteMarks: 'auto', granularity: 'char'}},
  {name: 'notes-sokuon', text: 'がっ[C4]こう', options: {noteMarks: 'auto'}},
  {name: 'notes-glide', text: 'あ[C4][E4]', options: {noteMarks: 'auto'}},
  {name: 'notes-register-override', text: 'あ[C4]い[E4]', options: {noteMarks: 'auto', voice: 'warm', register: 60}},

  // --- duration controls / truncation ---
  {name: 'long-truncated', text: '很长的一段话'.repeat(60), options: {maxDuration: 1}},
  {name: 'maxduration-zero', text: 'hello', options: {maxDuration: 0}},
  {name: 'lazy-warnings-suppressed', text: 'ni3. notpinyin.', options: {mode: 'pinyin', maxDuration: 0.1}},
  {name: 'target-duration', text: 'That was close…', options: {targetDuration: 2.4}},
  {name: 'target-and-max', text: '很长的一段话很长的一段话很长的一段话', options: {maxDuration: 1.2, targetDuration: 0.8}},

  // --- voice / render option combinations ---
  {name: 'voice-warm', text: 'Hello, world?', options: {voice: 'warm'}},
  {name: 'voice-robot-reverb-seed', text: '你好，世界。', options: {voice: 'robot', reverb: 0.4, seed: 7}},
  {name: 'voice-ghost', text: 'a slow ghost line...', options: {voice: 'ghost'}},
  {name: 'voice-8bit-lowrate', text: 'beep boop', options: {voice: '8bit', sampleRate: 22050}},
  {name: 'voice-cat-normalize-half', text: 'loud!', options: {voice: 'cat', normalize: 0.5}},
  {name: 'tempo-explicit', text: 'fast fast fast', options: {tempo: 12}},
  {name: 'pitch-transpose', text: 'same words, same tune', options: {pitch: -5}},
  {name: 'seed-42', text: '啊啊啊', options: {seed: 42}},
  {name: 'normalize-true', text: 'quiet?', options: {normalize: true}},
  {name: 'pause-scale', text: 'wait, really.', options: {pauseScale: 2}},
  {name: 'contours-override', text: 'really?', options: {contours: {question: 9, decline: [2, -3]}}},
  {name: 'kitchen-sink', text: '今天也很好！真的吗？', options: {voice: 'villain', seed: 99, pitch: -2, reverb: 0.3, normalize: true}},
  {name: 'low-sample-rate-reverb', text: '你好，世界！', options: {sampleRate: 8000, reverb: 0.2}},
];

function stats(samples) {
  let peak = 0;
  let sum = 0;
  for (const v of samples) {
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sum += v * v;
  }
  return {peak, rms: Math.sqrt(sum / Math.max(1, samples.length))};
}

const cases = CASES.map((c) => {
  const options = c.options ?? {};
  const out = speak(c.text, options);
  const {peak, rms} = stats(out.samples);
  // Round the strided samples to 6 decimal places: the harness tolerance is
  // 1e-4, and raw Float32 values stringify to ~17 digits, bloating the file.
  const picked = [];
  for (let i = 0; i < out.samples.length; i += STRIDE) picked.push(Math.round(out.samples[i] * 1e6) / 1e6);
  return {
    name: c.name,
    text: c.text,
    options,
    plan: out.plan,
    result: {
      sampleRate: out.sampleRate,
      duration: out.duration,
      cues: out.cues,
      length: out.samples.length,
      peak,
      rms,
      stride: STRIDE,
      samples: picked,
    },
  };
});

const fixture = {format: 1, stride: STRIDE, cases};
const path = join(dirname(fileURLToPath(import.meta.url)), 'fixtures.json');
writeFileSync(path, JSON.stringify(fixture, null, 1) + '\n', 'utf8');
console.log(`wrote ${cases.length} cases -> ${path}`);
