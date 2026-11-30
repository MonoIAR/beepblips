#!/usr/bin/env node
// beepblips-ext 命令行：文本或乐谱 → WAV / plan / cues，零依赖，只用 Node 内置模块。
//
//   beepblips-ext "こんにちは" -o out.wav
//   beepblips-ext --score song.json -o song.wav
//   beepblips-ext --kana plain --particles off --plan "こんにちは" | jq .version
//   beepblips-ext "あ[C4:2]い[D4:1]" --note-marks on -o phrase.wav
//   echo "hi" | beepblips-ext -o - > hi.wav

import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, extname, join} from 'node:path';
import {parseArgs} from 'node:util';
import {analyze, sing, speak, toWav, VOICES} from './beepblips-ext.js';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

const USAGE = `beepblips-ext ${pkg.version} — turn a sentence into beep bleeps

Usage:
  beepblips-ext [options] "text to speak"
  beepblips-ext --score <file.json|-> [options]
  beepblips-ext --batch <file.csv|file.tsv|file.json> --out-dir <dir> [options]
  echo "text" | beepblips-ext [options]

Options:
  -o, --out <file>       WAV output path (default beepblips-ext.wav; "-" = stdout)
      --voice <name>     Preset voice: ${Object.keys(VOICES).join(' | ')}
      --tempo <n>        Syllables per second (1..30)
      --pitch <semitones>  Transpose the whole voice
      --mode <mode>      auto | text | pinyin
      --note-marks <mode> off | auto: read marks such as あ[C4:2], [R:1], [wa] (default off)
      --score <file>     Sing a score JSON array of notes (or "-" for stdin)
      --kana <mode>      natural | plain: devoicing and おう/えい merging (default natural)
      --particles <mode> auto | off: は reads wa, へ reads e at the end of a word (default auto)
      --singing          Singing register: no devoicing, no long-vowel merging
      --lang <lang>      auto | zh | en | ja (number reading)
      --rate <Hz>        Sample rate (default 44100)
      --seed <n>         Breath/noise seed (deterministic)
      --reverb <0..1>    Wet mix (default 0)
      --normalize        Peak-normalize the output to --peak
      --peak <0..1>      Target peak; implies --normalize (default 0.98)
      --target <seconds> Fit the whole timeline to this duration
      --max-duration <s> Hard limit for the text (default 600)
      --granularity <g>  syllable | char (Latin words: per syllable or per letter)
      --cues             Print the syllable timeline
      --cues-csv <file>  Write the syllable timeline as CSV
      --plan             Print the plan (v2) as JSON (no audio is written)
      --json             Alias for --plan
      --batch <file>     Render every row of a CSV/TSV/JSON file
      --out-dir <dir>    Output directory for --batch (default beepblips-out)
      --list-voices      Print the preset voices and exit
  -h, --help             Show this help
  -v, --version          Show the version

Exit codes: 0 ok, 1 bad arguments or empty text, 2 synthesis or write failure.
`

const OPTIONS = {
  out: {type: 'string', short: 'o', default: 'beepblips-ext.wav'},
  voice: {type: 'string'},
  tempo: {type: 'string'},
  pitch: {type: 'string'},
  mode: {type: 'string'},
  'note-marks': {type: 'string'},
  score: {type: 'string'},
  kana: {type: 'string'},
  particles: {type: 'string'},
  singing: {type: 'boolean', default: false},
  lang: {type: 'string'},
  rate: {type: 'string'},
  seed: {type: 'string'},
  reverb: {type: 'string'},
  normalize: {type: 'boolean', default: false},
  peak: {type: 'string', default: '0.98'},
  target: {type: 'string'},
  'max-duration': {type: 'string'},
  granularity: {type: 'string'},
  cues: {type: 'boolean', default: false},
  'cues-csv': {type: 'string'},
  plan: {type: 'boolean', default: false},
  json: {type: 'boolean', default: false},
  batch: {type: 'string'},
  'out-dir': {type: 'string'},
  'list-voices': {type: 'boolean', default: false},
  help: {type: 'boolean', short: 'h', default: false},
  version: {type: 'boolean', short: 'v', default: false},
};

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

/** 选项值本身非法（声线名、采样率、枚举值……）算参数错误（1）；内容或合成失败算 2。 */
const ARGUMENT_ERROR_CODES = new Set(['BEEP_OPTION', 'BEEP_VOICE', 'BEEP_SAMPLE_RATE', 'BEEP_NORMALIZE']);

/** 按错误的来源选退出码和措辞：选项值问题不报成 synthesis failed。 */
function failFrom(err, label) {
  const argument = ARGUMENT_ERROR_CODES.has(err?.code);
  fail(`${argument ? 'argument error' : label}: ${err.message}`, argument ? 1 : 2);
}

function num(raw, name, fallback) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) fail(`--${name} needs a number, got "${raw}"`);
  return n;
}

let parsed;
try {
  parsed = parseArgs({args: process.argv.slice(2), allowPositionals: true, options: OPTIONS});
} catch (err) {
  console.error(`Argument error: ${err.message}\n`);
  console.error(USAGE);
  process.exit(1);
}

const {values, positionals} = parsed;
if (values.help) {
  process.stdout.write(USAGE);
  process.exit(0);
}
if (values.version) {
  process.stdout.write(`${pkg.name} ${pkg.version}\n`);
  process.exit(0);
}
if (values['list-voices']) {
  for (const [name, voice] of Object.entries(VOICES)) {
    process.stdout.write(`${name.padEnd(8)} register ${String(voice.register).padEnd(3)} tempo ${voice.tempo}\n`);
  }
  process.exit(0);
}

const planOnly = values.plan || values.json;
if (planOnly && values.batch) fail('--plan/--json cannot be combined with --batch');
if (values.score !== undefined && values.batch) fail('--score cannot be combined with --batch');
if (values.score === '') fail('--score needs a file path or "-" for stdin');

// --peak alone is enough: passing a target without --normalize used to do nothing.
const peakGiven = process.argv.slice(2).some((arg) => arg === '--peak' || arg.startsWith('--peak='));
const outGiven = process.argv.slice(2).some((arg) => arg === '-o' || arg === '--out' || arg.startsWith('--out='));
const normalize = values.normalize || peakGiven ? Number(values.peak) : false;
if (normalize !== false && !(normalize > 0 && normalize <= 1)) fail(`--peak needs a number in (0, 1], got "${values.peak}"`);

function baseOptions() {
  return {
    voice: values.voice,
    tempo: num(values.tempo, 'tempo', undefined),
    pitch: num(values.pitch, 'pitch', 0),
    mode: values.mode ?? 'auto',
    noteMarks: values['note-marks'] ?? 'off',
    kana: values.kana ?? 'natural',
    particles: values.particles ?? 'auto',
    singing: values.singing === true,
    language: values.lang ?? 'auto',
    sampleRate: num(values.rate, 'rate', 44100),
    seed: num(values.seed, 'seed', 0),
    reverb: num(values.reverb, 'reverb', 0),
    normalize,
    targetDuration: num(values.target, 'target', undefined),
    maxDuration: num(values['max-duration'], 'max-duration', undefined),
    ...(values.granularity ? {granularity: values.granularity} : {}),
  };
}

/** 读取 stdin（不是 TTY 且没有位置参数时）。 */
function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

// —— CSV / TSV ——

function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

function readBatch(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    fail(`--batch: cannot read ${file}: ${err.message}`);
  }
  const ext = extname(file).toLowerCase();
  if (ext === '.json') {
    let data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      fail(`--batch: ${file} is not valid JSON (${err.message})`);
    }
    if (!Array.isArray(data)) fail(`--batch: ${file} must contain a JSON array of objects`);
    return data;
  }
  if (ext === '.jsonl' || ext === '.ndjson') {
    return text.split(/\r?\n/).filter((line) => line.trim()).map((line, i) => {
      try {
        return JSON.parse(line);
      } catch (err) {
        return fail(`--batch: line ${i + 1} is not valid JSON (${err.message})`);
      }
    });
  }
  const rows = parseDelimited(text, ext === '.tsv' ? '\t' : ',');
  if (!rows.length) fail(`--batch: ${file} is empty`);
  const header = rows[0].map((cell) => cell.trim());
  if (!header.includes('text')) fail(`--batch: ${file} needs a "text" column`);
  return rows.slice(1).map((cells) => Object.fromEntries(header.map((key, i) => [key, (cells[i] ?? '').trim()])));
}

function pick(row, ...keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== '') return row[key];
  }
  return undefined;
}

function rowOptions(row, base) {
  const raw = pick(row, 'tempo');
  const pitch = pick(row, 'pitch');
  const seed = pick(row, 'seed');
  const reverb = pick(row, 'reverb');
  const target = pick(row, 'target');
  const maxDuration = pick(row, 'max_duration');
  const normalizeCell = pick(row, 'normalize');
  return {
    ...base,
    voice: pick(row, 'voice') ?? base.voice,
    mode: pick(row, 'mode') ?? base.mode,
    language: pick(row, 'lang') ?? base.language,
    noteMarks: pick(row, 'note_marks') ?? base.noteMarks,
    granularity: pick(row, 'granularity') ?? base.granularity,
    tempo: raw !== undefined ? num(raw, 'tempo') : base.tempo,
    pitch: pitch !== undefined ? num(pitch, 'pitch') : base.pitch,
    seed: seed !== undefined ? num(seed, 'seed') : base.seed,
    reverb: reverb !== undefined ? num(reverb, 'reverb') : base.reverb,
    targetDuration: target !== undefined ? num(target, 'target') : base.targetDuration,
    maxDuration: maxDuration !== undefined ? num(maxDuration, 'max-duration') : base.maxDuration,
    normalize: rowNormalize(normalizeCell, base.normalize),
  };
}

/** JSON 的布尔、CSV 的 true/false 和数字都认。 */
function rowNormalize(value, fallback) {
  if (value === undefined) return fallback;
  const text = String(value).toLowerCase();
  if (value === false || value === 0 || text === 'false' || text === '0') return false;
  if (value === true || text === 'true') return 0.98;
  return num(value, 'normalize');
}

// —— 输出 ——

/** 同名输出自动追加 -2、-3……避免两行对话静默覆盖同一个 WAV。 */
function uniqueName(file, used) {
  const ext = extname(file);
  const stem = file.slice(0, file.length - ext.length);
  let candidate = file;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = `${stem}-${n}${ext}`;
    n += 1;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

const CUE_COLUMNS = ['line', 'index', 'text', 'start', 'end', 'vowel', 'pitch', 'pitch_curve', 'midi', 'note', 'stress', 'tone', 'mouth_open', 'mouth_wide', 'src_start', 'src_end'];

/** pitchCurve → "0:0;0.5:3;1:1"；没有曲线时留空。pitch 列始终是曲线起点（FR-26）。 */
function curveCell(curve) {
  if (!Array.isArray(curve) || !curve.length) return '';
  return curve.map((point) => `${point[0]}:${point[1]}`).join(';');
}

function cueRows(result, line = 1) {
  const rows = [CUE_COLUMNS];
  for (const cue of result.cues) {
    rows.push([
      line, cue.i + 1, cue.text, cue.t0.toFixed(4), cue.t1.toFixed(4), cue.vowel,
      cue.pitch.toFixed(3), curveCell(cue.curve), cue.midi === undefined ? '' : cue.midi.toFixed(2), cue.note ?? '',
      cue.stress, cue.tone ?? '', cue.mouth.open.toFixed(3), cue.mouth.wide.toFixed(3),
      cue.srcStart ?? '', cue.srcEnd ?? '',
    ]);
  }
  return rows;
}

function csvEscape(value) {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows) {
  return `${rows.map((row) => row.map(csvEscape).join(',')).join('\n')}\n`;
}

function printCueTable(result, stream = process.stdout) {
  stream.write('   #  start-end    text     vowel    note   midi\n');
  for (const cue of result.cues) {
    stream.write(
      `${String(cue.i + 1).padStart(4)}  ${cue.t0.toFixed(2)}-${cue.t1.toFixed(2)}`
      + `  ${String(cue.text).padEnd(8)} ${String(cue.vowel).padEnd(8)}`
      + ` ${String(cue.note ?? '-').padEnd(6)} ${cue.midi === undefined ? '-' : cue.midi.toFixed(1)}\n`,
    );
  }
  stream.write('\n');
}

function summary(result, voice) {
  const seconds = result.samples.length / result.sampleRate;
  return `${seconds.toFixed(2)}s, ${result.cues.length} syllables, ${result.plan.text.length} chars, voice ${voice ?? 'reso'}`;
}

function warnPlan(plan) {
  for (const warning of plan.warnings) process.stderr.write(`warning: ${warning}\n`);
  if (plan.truncated) process.stderr.write('warning: text exceeded maxDuration and was cut\n');
}

// —— 主流程 ——

const base = baseOptions();

// —— --score：直接唱一份乐谱 JSON ——
if (values.score !== undefined) {
  let payload;
  try {
    const raw = values.score === '-' ? readStdin() : readFileSync(values.score, 'utf8');
    payload = JSON.parse(raw);
  } catch (err) {
    fail(`--score: cannot read ${values.score}: ${err.message}`);
  }
  if (!Array.isArray(payload)) fail('--score: the file must contain a JSON array of score notes');
  if (!payload.length) fail('--score: the score is empty');
  let sung;
  try {
    sung = sing(payload, base);
  } catch (err) {
    failFrom(err, 'synthesis failed');
  }
  if (planOnly) {
    process.stdout.write(`${JSON.stringify(sung.plan, null, 2)}\n`);
    if (values['cues-csv']) writeFileSync(values['cues-csv'], toCsv(cueRows(sung)));
    process.exit(0);
  }
  if (values.cues) printCueTable(sung, values.out === '-' ? process.stderr : process.stdout);
  if (values['cues-csv']) writeFileSync(values['cues-csv'], toCsv(cueRows(sung)));
  const scoreBytes = toWav(sung.samples, sung.sampleRate);
  if (values.out === '-') {
    process.stdout.write(scoreBytes);
  } else {
    try {
      writeFileSync(values.out, scoreBytes);
    } catch (err) {
      fail(`cannot write ${values.out}: ${err.message}`, 2);
    }
    process.stderr.write(`${values.out}: ${summary(sung, base.voice)}\n`);
  }
  warnPlan(sung.plan);
  process.exit(0);
}

const text = positionals.join(' ').trim();

if (values.batch) {
  if (outGiven) fail('--out cannot be used with --batch; use --out-dir');
  const rows = readBatch(values.batch);
  const outDir = values['out-dir'] ?? 'beepblips-out';
  mkdirSync(outDir, {recursive: true});
  const manifest = [];
  const allCues = [];
  const usedFiles = new Set();
  rows.forEach((row, index) => {
    const raw = pick(row, 'text');
    if (!raw) {
      process.stderr.write(`warning: row ${index + 1} has no text, skipped\n`);
      return;
    }
    const opts = rowOptions(row, base);
    let result;
    try {
      result = speak(raw, opts);
    } catch (err) {
      failFrom(err, `row ${index + 1}`);
    }
    const id = pick(row, 'id') ?? String(index + 1);
    const safe = String(id).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || `line-${index + 1}`;
    // 只取文件名，避免 row.out 把文件写到 --out-dir 外面。
    const requested = basename(String(pick(row, 'out') ?? `${safe}.wav`));
    const outName = uniqueName(requested, usedFiles);
    const path = join(outDir, outName);
    try {
      writeFileSync(path, toWav(result.samples, result.sampleRate));
    } catch (err) {
      fail(`row ${index + 1}: cannot write ${path}: ${err.message}`, 2);
    }
    manifest.push({
      id, out: path, text: raw, voice: opts.voice ?? 'reso',
      duration: result.duration, sampleRate: result.sampleRate,
      syllables: result.cues.length, truncated: result.plan.truncated,
      warnings: result.plan.warnings,
    });
    allCues.push(...cueRows(result, index + 1).slice(1));
    process.stderr.write(`[${index + 1}/${rows.length}] ${path} (${result.duration.toFixed(2)}s)\n`);
    warnPlan(result.plan);
  });
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  if (values['cues-csv']) writeFileSync(values['cues-csv'], toCsv([CUE_COLUMNS, ...allCues]));
  process.stderr.write(`done: ${manifest.length} lines -> ${outDir}\n`);
  process.exit(0);
}

const source = text || (process.stdin.isTTY ? '' : readStdin()).trim();
if (!source) fail(`No text to speak.\n\n${USAGE}`);

if (planOnly) {
  let plan;
  try {
    plan = analyze(source, base);
  } catch (err) {
    failFrom(err, 'analysis failed');
  }
  process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  if (values['cues-csv']) writeFileSync(values['cues-csv'], toCsv(cueRows({cues: plan.cues})));
  process.exit(0);
}

let result;
try {
  result = speak(source, base);
} catch (err) {
  failFrom(err, 'synthesis failed');
}

if (values.cues) printCueTable(result, values.out === '-' ? process.stderr : process.stdout);
if (values['cues-csv']) writeFileSync(values['cues-csv'], toCsv(cueRows(result)));

const bytes = toWav(result.samples, result.sampleRate);
if (values.out === '-') {
  process.stdout.write(bytes);
} else {
  try {
    writeFileSync(values.out, bytes);
  } catch (err) {
    fail(`cannot write ${values.out}: ${err.message}`, 2);
  }
  process.stderr.write(`${values.out}: ${summary(result, base.voice)}\n`);
}
warnPlan(result.plan);
