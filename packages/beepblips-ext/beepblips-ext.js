// beepblips-ext.js
// 一条锯齿波过三个共振峰、一个字一声、标点管语气、同字同声；
// 再加上文本分析（分词/数字/音节/拼音）、连续音高与字间共音、
// 辅音手势、可深度定制的声线、时间轴 cues、软限幅与可选混响。
// 可选的手动音高：把音名写进文本（あ[C4]い[D4]），规划期换算成相对半音，渲染不用改。
//
// ext 相对 beepblips 的差异（forked from beepblips）：
//   1. 日语音素级辅音：逐字映射到 25 个辅音音素（部位/方式/清浊/颚化），
//      拗音、外来音、促音、撥音同化、無声化、長音合流各自建模。
//   2. 可编排的音高与歌唱：方括号记谱扩展（R / ~ / = / 读音覆盖）、sing(score)、
//      逐时刻音高曲线 pitchCurve、pitchAutomation 回调。
//   3. Plan 升到版本 2：事件带 phonemes / onset / pitch / pitchCurve / glide / tie / rest；
//      render() 同时接受 v1 与 v2。
//
// 流程：normalize → segment → tokenize → 读音展开 → 音素 → 韵律（Plan v2）→ 单通道合成 → WAV。
// 所有音色与韵律参数都是数据，改声线或改辅音都不用碰 DSP。
// (c) 2026 MIAR STAFF, beepblips contributors.

// ─────────────────────────── 1. 数值与哈希 ───────────────────────────

const TAU = Math.PI * 2;

/** MIDI 音高 → 频率。 */
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/** 计划格式的版本号；手写的 plan 必须带同样的 version（render 也读 v1）。 */
const PLAN_VERSION = 2;

/**
 * 构造带稳定 code 的 TypeError。消息统一英文，调用方按 code 本地化，
 * 不要解析消息文本。
 */
function error(code, message) {
  const err = new TypeError(message);
  err.code = code;
  return err;
}

/** FNV-1a，32 位。同一个字永远得到同一个数。 */
export function hash(s) {
  let h = 2166136261;
  for (const c of String(s)) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 把 32 位数打散，让不同“维度”（音高/元音/辅音/抖动）互不相关。 */
function mix32(x) {
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** 从 seed 的某个维度里取 0..n-1，同一个 seed 永远同一个结果。 */
const pick = (seed, salt, n) => mix32((seed ^ salt) >>> 0) % n;

/** -1..1 的确定性抖动。 */
const unit = (seed, salt) => (mix32((seed ^ salt) >>> 0) / 4294967296) * 2 - 1;

/** 可复现的伪随机数（噪声、混响抖动用）。 */
function mulberry32(a) {
  let s = a >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─────────────────────────── 2. 音色数据 ───────────────────────────

/** 元音 = 三个共振峰频率（Hz）。前两个决定口型，第三个决定“亮”。 */
export const VOWELS = Object.freeze({
  a: [800, 1200, 2600],
  e: [500, 1900, 2550],
  i: [300, 2300, 3000],
  o: [500, 900, 2400],
  u: [340, 750, 2350],
  y: [300, 1850, 2300],
  'ə': [500, 1500, 2500],
  'æ': [700, 1600, 2600],
  'ɛ': [600, 1900, 2600],
  apical: [420, 1350, 2700],
});

/** 语调默认值（可以被 analyze 的 contours / 声线的 contours 覆盖）。 */
const DEFAULT_CONTOURS = Object.freeze({
  decline: [1.0, -1.5],
  comma: 1.2,
  question: 5,
  exclaim: 1.5,
  statement: -2.5,
  ellipsis: -4.5,
  accent: 1.5,
  cjkAccent: 1.0,
});

/** 汉语声调轮廓（相对半音，三个锚点）。 */
const TONE_SHAPES = Object.freeze({
  1: [0, 0, 0],
  2: [-1.5, -0.5, 2.5],
  3: [0, -3.5, -1],
  4: [2.5, 0, -3],
  0: [0, -0.5, -1],
});

/** 声线。全部是数据：register 音高、formantScale 声道长度、contours 语调。 */
export const VOICES = {
  // レソ：明亮的小人，默认声线
  reso: {
    register: 74,
    tempo: 7,
    formantScale: 1.18,
    tilt: 0.45,
    breath: 0.05,
    jitter: 0.1,
    vibrato: {rate: 5.6, depth: 0.009, onset: 0.09},
    source: 'saw',
    pulseWidth: 0.3,
    articulation: {consonant: 1, attack: 0.006, release: 0.026},
    drive: 2,
    gain: 0.45,
    reverb: 0,
    contours: {...DEFAULT_CONTOURS},
  },
  // 自然说话的共振峰声线：声门脉冲源 + 五共振峰并联 + 扩展辅音噪声模型。
  // 旧声线继续走 classic 路径；这个预设显式标注 model:'natural'。
  natural: {
    model: 'natural',
    register: 57,
    tempo: 7,
    formantScale: 1,
    tilt: 0.32,
    breath: 0.07,
    jitter: 0.06,
    vibrato: {rate: 4.6, depth: 0.002, onset: 0.18},
    source: 'lf',
    pulseWidth: 0.3,
    articulation: {consonant: 1, attack: 0.009, release: 0.045},
    drive: 1.25,
    gain: 0.8,
    reverb: 0,
    contours: {
      decline: [0.8, -2.2], comma: 0.9, question: 4.2, exclaim: 1.1,
      statement: -2.2, ellipsis: -3.8, accent: 1.4, cjkAccent: 0.9,
    },
    openQuotient: 0.62,
    speedQuotient: 2.4,
    cycleJitter: 0.007,
    shimmer: 0.03,
    bandwidthScale: 1,
  },
  // 低沉、温和，句尾容易往下落
  warm: {
    register: 57,
    tempo: 6,
    formantScale: 0.94,
    tilt: 0.62,
    breath: 0.09,
    jitter: 0.12,
    vibrato: {rate: 5, depth: 0.012, onset: 0.1},
    source: 'saw',
    pulseWidth: 0.3,
    articulation: {consonant: 0.85, attack: 0.008, release: 0.04},
    drive: 1.7,
    gain: 0.6,
    reverb: 0,
    contours: {decline: [0.6, -2.2], comma: 0.8, question: 4, exclaim: 1, statement: -3, ellipsis: -5, accent: 1.2, cjkAccent: 0.8},
  },
  // 方波脉冲、没有颤音，机械感
  robot: {
    register: 62,
    tempo: 7.6,
    formantScale: 1.05,
    tilt: 0.22,
    breath: 0.01,
    jitter: 0,
    vibrato: {rate: 6, depth: 0, onset: 1},
    source: 'pulse',
    pulseWidth: 0.22,
    articulation: {consonant: 1.15, attack: 0.003, release: 0.02},
    drive: 2.6,
    gain: 0.42,
    reverb: 0,
    contours: {decline: [0.4, -0.6], comma: 0.4, question: 3, exclaim: 0.8, statement: -1.2, ellipsis: -2, accent: 0.8, cjkAccent: 0.4},
  },
  // 尖细、语速快，卡通里的高音角色
  squeak: {
    register: 84,
    tempo: 8.4,
    formantScale: 1.32,
    tilt: 0.35,
    breath: 0.04,
    jitter: 0.14,
    vibrato: {rate: 6.4, depth: 0.012, onset: 0.06},
    source: 'saw',
    pulseWidth: 0.3,
    articulation: {consonant: 1.1, attack: 0.005, release: 0.022},
    drive: 1.9,
    gain: 0.45,
    reverb: 0,
    contours: {decline: [1.2, -1.8], comma: 1.5, question: 6, exclaim: 2, statement: -3, ellipsis: -5, accent: 1.8, cjkAccent: 1.3},
  },
  // 气声很重、颤音慢，尾音拖得长
  ghost: {
    register: 55,
    tempo: 5.2,
    formantScale: 0.86,
    tilt: 0.8,
    breath: 0.32,
    jitter: 0.5,
    vibrato: {rate: 3.1, depth: 0.035, onset: 0.25},
    source: 'saw',
    pulseWidth: 0.3,
    articulation: {consonant: 0.7, attack: 0.02, release: 0.12},
    drive: 1.4,
    gain: 0.55,
    reverb: 0.35,
    contours: {decline: [0.8, -2.8], comma: 0.6, question: 2.5, exclaim: 0.8, statement: -3.5, ellipsis: -6, accent: 1, cjkAccent: 0.5},
  },
  // 很低、很慢，像石头在说话
  giant: {
    register: 38,
    tempo: 4.4,
    formantScale: 0.72,
    tilt: 0.7,
    breath: 0.06,
    jitter: 0.05,
    vibrato: {rate: 4.2, depth: 0.02, onset: 0.12},
    source: 'saw',
    pulseWidth: 0.3,
    articulation: {consonant: 1.2, attack: 0.01, release: 0.05},
    drive: 2.4,
    gain: 0.62,
    reverb: 0.1,
    contours: {decline: [0.5, -2.5], comma: 0.7, question: 3, exclaim: 1.2, statement: -3.5, ellipsis: -5, accent: 1.4, cjkAccent: 0.9},
  },
  // 窄带、硬削波，像对讲机
  radio: {
    register: 60,
    tempo: 7.8,
    formantScale: 0.92,
    tilt: 0.15,
    breath: 0.02,
    jitter: 0,
    vibrato: {rate: 0, depth: 0, onset: 0},
    source: 'pulse',
    pulseWidth: 0.5,
    articulation: {consonant: 1.3, attack: 0.002, release: 0.015},
    drive: 6,
    gain: 0.35,
    reverb: 0.05,
    contours: {decline: [0.3, -0.8], comma: 0.3, question: 2, exclaim: 0.6, statement: -1.5, ellipsis: -2.5, accent: 0.6, cjkAccent: 0.3},
  },
  // 纯方波、没有颤音和抖动，红白机味
  '8bit': {
    register: 72,
    tempo: 9,
    formantScale: 1.1,
    tilt: 0.08,
    breath: 0,
    jitter: 0,
    vibrato: {rate: 0, depth: 0, onset: 0},
    source: 'pulse',
    pulseWidth: 0.5,
    articulation: {consonant: 1.4, attack: 0.002, release: 0.012},
    drive: 3,
    gain: 0.38,
    reverb: 0,
    contours: {decline: [0.2, -0.9], comma: 0.5, question: 3.5, exclaim: 1, statement: -1.8, ellipsis: -3, accent: 1, cjkAccent: 0.5},
  },
  // 很高、很快、颤得厉害
  cat: {
    register: 90,
    tempo: 10.5,
    formantScale: 1.42,
    tilt: 0.3,
    breath: 0.06,
    jitter: 0.2,
    vibrato: {rate: 7.5, depth: 0.02, onset: 0.04},
    source: 'saw',
    pulseWidth: 0.3,
    articulation: {consonant: 1.05, attack: 0.004, release: 0.018},
    drive: 1.8,
    gain: 0.34,
    reverb: 0,
    contours: {decline: [1.4, -1.2], comma: 1.8, question: 7, exclaim: 2.2, statement: -2.2, ellipsis: -4, accent: 2, cjkAccent: 1.5},
  },
  // 低、慢、带一点混响，反派独白
  villain: {
    register: 46,
    tempo: 5.6,
    formantScale: 0.8,
    tilt: 0.55,
    breath: 0.12,
    jitter: 0.18,
    vibrato: {rate: 4, depth: 0.025, onset: 0.2},
    source: 'saw',
    pulseWidth: 0.3,
    articulation: {consonant: 1.1, attack: 0.008, release: 0.06},
    drive: 3.2,
    gain: 0.5,
    reverb: 0.15,
    contours: {decline: [0.9, -3], comma: 1, question: 4.5, exclaim: 1.8, statement: -3.5, ellipsis: -6, accent: 1.6, cjkAccent: 1},
  },
};

const VOICE_KEYS = Object.freeze(Object.keys(VOICES));

/** 预设声线是只读数据，避免被调用方顺手改掉。 */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}
deepFreeze(VOICES);

function deepMerge(base, over) {
  const out = {...base};
  for (const [k, v] of Object.entries(over ?? {})) {
    const both = v && typeof v === 'object' && !Array.isArray(v)
      && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]);
    out[k] = both ? deepMerge(base[k], v) : v;
  }
  return out;
}

/** 合并并校验语调；规划和声线共用同一套规则。 */
function resolveContours(overrides, base = DEFAULT_CONTOURS, label = 'contours') {
  if (overrides != null && (typeof overrides !== 'object' || Array.isArray(overrides))) {
    throw error('BEEP_CONTOURS', `${label} must be an object of intonation numbers`);
  }
  const c = {...base, ...(overrides ?? {})};
  if (!Array.isArray(c.decline) || c.decline.length !== 2 || !isNum(c.decline[0]) || !isNum(c.decline[1])) {
    throw error('BEEP_CONTOURS', `${label}.decline must be two finite numbers`);
  }
  for (const k of ['comma', 'question', 'exclaim', 'statement', 'ellipsis', 'accent', 'cjkAccent']) {
    if (!isNum(c[k])) throw error('BEEP_CONTOURS', `${label}.${k} must be a finite number`);
  }
  return c;
}

/** 校验声线参数，给出能看懂的报错，而不是在 DSP 里悄悄变成 NaN。 */
function validateVoice(v, label = 'voice') {
  const need = (key, lo, hi) => {
    if (!isNum(v[key]) || v[key] < lo || v[key] > hi) {
      throw error('BEEP_VOICE', `${label}.${key} must be a number between ${lo} and ${hi} (got ${String(v[key])})`);
    }
  };
  need('register', 12, 120);
  need('tempo', 1, 30);
  need('formantScale', 0.5, 2);
  need('tilt', 0, 1);
  need('breath', 0, 0.5);
  need('jitter', 0, 2);
  need('drive', 0.1, 10);
  need('gain', 0.01, 4);
  need('pulseWidth', 0.05, 0.95);
  if (v.source !== 'saw' && v.source !== 'pulse' && v.source !== 'lf') {
    throw error('BEEP_VOICE', `${label}.source must be 'saw', 'pulse' or 'lf'`);
  }
  if (v.model != null && v.model !== 'classic' && v.model !== 'natural') {
    throw error('BEEP_VOICE', `${label}.model must be 'classic' or 'natural'`);
  }
  for (const [key, lo, hi] of [
    ['openQuotient', 0.2, 0.95],
    ['speedQuotient', 1, 6],
    ['cycleJitter', 0, 0.2],
    ['shimmer', 0, 0.5],
    ['bandwidthScale', 0.5, 2],
  ]) {
    if (v[key] != null && (!isNum(v[key]) || v[key] < lo || v[key] > hi)) {
      throw error('BEEP_VOICE', `${label}.${key} must be a number between ${lo} and ${hi} (got ${String(v[key])})`);
    }
  }
  for (const k of ['rate', 'depth', 'onset']) {
    if (!isNum(v.vibrato?.[k]) || v.vibrato[k] < 0) throw error('BEEP_VOICE', `${label}.vibrato.${k} must be a non-negative number`);
  }
  if (v.vibrato.depth > 0.3) throw error('BEEP_VOICE', `${label}.vibrato.depth is too large (max 0.3)`);
  for (const k of ['attack', 'release']) {
    if (!isNum(v.articulation?.[k]) || v.articulation[k] <= 0) throw error('BEEP_VOICE', `${label}.articulation.${k} must be positive`);
  }
  if (!isNum(v.articulation.consonant) || v.articulation.consonant < 0) throw error('BEEP_VOICE', `${label}.articulation.consonant must be non-negative`);
  resolveContours(v.contours, {}, `${label}.contours`);
  if (v.vowels != null) {
    if (typeof v.vowels !== 'object' || Array.isArray(v.vowels)) {
      throw error('BEEP_VOICE', `${label}.vowels must map vowel names to formant arrays`);
    }
    for (const [name, formants] of Object.entries(v.vowels)) {
      if (!Array.isArray(formants) || formants.length < 3 || formants.length > 5) {
        throw error('BEEP_VOICE', `${label}.vowels.${name} must be three to five finite positive numbers (Hz)`);
      }
      for (let i = 0; i < formants.length; i += 1) {
        if (!isNum(formants[i]) || formants[i] <= 0) {
          throw error('BEEP_VOICE', `${label}.vowels.${name} must be three to five finite positive numbers (Hz)`);
        }
      }
    }
  }
  return v;
}

/**
 * 生成一个新声线：在基础声线上做深度合并（嵌套对象不会整块覆盖）。
 * @param {object} overrides 覆盖项，例如 {register: 60, vibrato: {depth: 0.02}}
 * @param {string|object} [base] 基础声线名或对象，默认 'reso'
 */
export function defineVoice(overrides, base) {
  const natural = overrides?.model === 'natural' || overrides?.source === 'lf';
  const baseName = base ?? (natural ? 'natural' : 'reso');
  const seed = typeof baseName === 'string' ? VOICES[baseName] : baseName;
  if (!seed) throw error('BEEP_VOICE', `Unknown voice "${baseName}". Available: ${VOICE_KEYS.join(', ')}`);
  const voice = deepMerge(seed, overrides ?? {});
  return validateVoice(voice);
}

/** 把 voice 选项解析成一份完整声线（名字 / 对象 / 空）。 */
function resolveVoice(voice) {
  if (voice == null) return VOICES.reso;
  if (typeof voice === 'string') {
    const v = VOICES[voice];
    if (!v) throw error('BEEP_VOICE', `Unknown voice "${voice}". Available: ${VOICE_KEYS.join(', ')}`);
    return v;
  }
  if (typeof voice === 'object') {
    const natural = voice.model === 'natural' || voice.source === 'lf';
    return validateVoice(deepMerge(natural ? VOICES.natural : VOICES.reso, voice));
  }
  throw error('BEEP_VOICE', 'voice must be a preset name, a voice object, or omitted');
}

/** 元音 → 口型开合度，给动画对口型用。 */
export function mouthOf(vowel) {
  const f = VOWELS[vowel] ?? VOWELS.a;
  return {open: clamp((f[0] - 250) / 550, 0, 1), wide: clamp((f[1] - 800) / 1500, 0, 1)};
}

// ─────────────────────────── 3. 文本规范化与切分 ───────────────────────────

const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const TERMINALS = '.!?…';

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

/** 全角转半角、半角片假名转全角、标点归并、保护词内连字符、去掉纯装饰符号；noteMarks 打开时保留 [C4]。 */
function normalize(text, noteMarks = false) {
  let s = String(text ?? '').normalize('NFC');
  // 半角片假名（U+FF61–U+FF9F）先按 NFKC 转全角：ﾊﾝｶｸ → ハンカク、ﾃｨｰ → ティー。
  // NFKC 会把单独出现的浊点/半浊点拆成组合标记，这里折回 ゛ / ゜，交给假名前端忽略并记 warning。
  s = s.replace(/[\uFF61-\uFF9F]+/gu, (m) => m.normalize('NFKC'))
    .replace(/[\u3099\u309B]/g, '゛')
    .replace(/[\u309A\u309C]/g, '゜');
  s = s.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  // 音名标记 [C4] 先藏成占位符，不然下面那句会把方括号连同音名一起当装饰符号清掉。
  // 占位符里只有 \u0002 / \u0003 和数字，所有清理规则都碰不到它。
  const held = [];
  if (noteMarks) s = s.replace(/\[[^\]\n]{1,24}\]/g, (m) => `\u0002${held.push(m) - 1}\u0003`);
  s = s.replace(/\u3000/g, ' ').replace(/[\u200B-\u200D\uFEFF]/g, '');
  s = s.replace(/[。、]/g, (c) => (c === '。' ? '.' : ','));
  s = s.replace(/[“”]/g, '');
  s = s.replace(/([A-Za-z])[‘’](?=[A-Za-z])/g, "$1'").replace(/[‘’]/g, '');
  s = s.replace(/[「」『』【】《》]/g, '');
  s = s.replace(/[()\[\]{}]/g, ' ');
  s = s.replace(/[—–]/g, '-');
  s = s.replace(/…+/g, '…').replace(/\.{3,}/g, '…');
  // 词内连字符先藏起来，剩下的破折号当逗号用
  s = s.replace(/([A-Za-z])[-\u2010-\u2015]+(?=[A-Za-z])/g, '$1\u0001');
  s = s.replace(/-+/g, ', ');
  s = s.replace(/\u0001/g, '-');
  // 千分位：30,000 → 30000
  s = s.replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1');
  s = s.replace(/[^\S\n]+/g, ' ').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{2,}/g, '\n');
  // 还原成 [C4]，让 tokenize 认出它、也让 plan.text 保持可读可回填
  if (held.length) s = s.replace(/\u0002(\d+)\u0003/g, (_, i) => held[Number(i)]);
  return s.trim();
}

/** 按句末标点切句，再按逗号分小句。小数点和词内连字符不会误切。 */
function* segment(text) {
  let start = 0;
  let i = 0;

  const flush = (end, mark) => {
    const slice = text.slice(start, end);
    const body = slice.trim();
    if (!body) return null;
    // 小句起点是它在规范化文本里的绝对下标，供 srcStart/srcEnd 使用。
    const bodyStart = start + (slice.length - slice.trimStart().length);
    const clauses = splitClauses(body, bodyStart);
    return clauses.length ? {kind: classify(mark), end: mark, clauses} : null;
  };

  while (i < text.length) {
    const ch = text[i];
    // 音名标记里的冒号和句点不是标点：[C4:0.5] 不能被切成两句。
    if (ch === '[') {
      const close = text.indexOf(']', i + 1);
      i = close > i ? close + 1 : i + 1;
      continue;
    }
    if (ch === '\n') {
      const sentence = flush(i, '');
      start = i + 1;
      i += 1;
      if (sentence) yield sentence;
      continue;
    }
    if (!TERMINALS.includes(ch)) {
      i += 1;
      continue;
    }
    if (ch === '.' && isDigit(text[i - 1]) && isDigit(text[i + 1])) {
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < text.length && TERMINALS.includes(text[j + 1])) j += 1;
    const sentence = flush(i, text.slice(i, j + 1));
    start = j + 1;
    i = j + 1;
    if (sentence) yield sentence;
  }
  const sentence = flush(text.length, '');
  if (sentence) yield sentence;
}

function splitClauses(body, bodyStart = 0) {
  const out = [];
  let start = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    // 跳过音名标记，[C4:2] 里的冒号不是小句分隔符。
    if (ch === '[') {
      const close = body.indexOf(']', i + 1);
      i = close > i ? close : i;
      continue;
    }
    if (!',;:'.includes(ch)) continue;
    const slice = body.slice(start, i);
    const text = slice.trim();
    if (text) {
      const at = bodyStart + start + (slice.length - slice.trimStart().length);
      out.push({text, mark: ch, start: at, end: at + text.length});
    } else if (out.length) out[out.length - 1].mark = ch;
    start = i + 1;
  }
  const slice = body.slice(start);
  const tail = slice.trim();
  if (tail) {
    const at = bodyStart + start + (slice.length - slice.trimStart().length);
    out.push({text: tail, mark: '', start: at, end: at + tail.length});
  }
  return out;
}

function classify(mark) {
  if (mark.includes('?')) return 'question';
  if (mark.includes('!')) return 'exclaim';
  if (mark.includes('…')) return 'ellipsis';
  return 'statement';
}

function pauseFor(mark) {
  if (mark.includes('…')) return 0.55;
  if (mark.includes('.') || mark.includes('?') || mark.includes('!')) return 0.38;
  if (mark.includes(';') || mark.includes(':')) return 0.26;
  if (mark.includes(',')) return 0.2;
  return 0.3;
}

const KANA_RE = /[\u3041-\u309F\u30A1-\u30FF]/;

function detectLanguage(src) {
  let cjk = 0;
  let kana = 0;
  let latin = 0;
  for (const c of src) {
    if (KANA_RE.test(c)) kana += 1;
    else if (CJK_RE.test(c)) cjk += 1;
    else if (/[A-Za-z]/.test(c)) latin += 1;
  }
  // 出现假名就是日语：汉字别的语言也用，假名只有日语用
  if (kana) return 'ja';
  if (!cjk) return 'en';
  if (!latin) return 'zh';
  return cjk >= latin / 3 ? 'zh' : 'en';
}

// ─────────────────────────── 4. 分词与读音展开 ───────────────────────────

const TOKEN_RE = /(\[[^\]\n]{1,24}\])|([A-Za-z]+(?:['\-][A-Za-z]+)*)|(\d+(?:\.\d+)?)|([\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF])|([\u3041-\u309F\u30A1-\u30FF]+)|([\s\S])/gu;

/** 汉字 / 假名串 / 拉丁词 / 数字 / 音名标记 / 其他（韩文、西里尔、表情符号……）。 */
function tokenize(text) {
  const out = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const index = m.index;
    if (m[1] !== undefined) out.push({type: 'note', text: m[1], index});
    else if (m[2] !== undefined) out.push({type: 'word', text: m[2], index});
    else if (m[3] !== undefined) out.push({type: 'number', text: m[3], index});
    else if (m[4] !== undefined) out.push({type: 'cjk', text: m[4], index});
    else if (m[5] !== undefined) out.push({type: 'kana', text: m[5], index});
    else if (m[6] !== undefined && !/\s/u.test(m[6])) out.push({type: 'other', text: m[6], index});
  }
  return out;
}

/** ASCII 标点不发声；表情符号、假名、韩文、西里尔等非 ASCII 字符各算一声。 */
function speakable(ch) {
  const cp = ch.codePointAt(0);
  if (cp < 0xa0) return false;
  if (cp >= 0x2000 && cp <= 0x206f) return false;
  if (cp >= 0xfe10 && cp <= 0xfe1f) return false;
  return true;
}

// —— 数字读法 ——

const CN_DIGITS = '零一二三四五六七八九';
const CN_UNITS = ['', '十', '百', '千'];
const CN_BIG = ['', '万', '亿', '万亿'];

function zhGroup(n) {
  let out = '';
  let zero = false;
  for (let i = 3; i >= 0; i -= 1) {
    const d = Math.floor(n / 10 ** i) % 10;
    if (!d) {
      if (out) zero = true;
      continue;
    }
    if (zero) {
      out += '零';
      zero = false;
    }
    out += CN_DIGITS[d] + CN_UNITS[i];
  }
  return out;
}

function spellZhInt(n) {
  if (n === 0) return '零';
  const groups = [];
  let x = n;
  while (x > 0) {
    groups.push(x % 10000);
    x = Math.floor(x / 10000);
  }
  let out = '';
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i];
    if (!g) continue;
    if (out && g < 1000) out += '零';
    out += zhGroup(g) + CN_BIG[i];
  }
  return out.replace(/^一十/, '十');
}

const EN_ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const EN_SCALE = ['', 'thousand', 'million', 'billion', 'trillion'];

function enGroup(n) {
  const out = [];
  if (n >= 100) {
    out.push(`${EN_ONES[Math.floor(n / 100)]} hundred`);
    n %= 100;
  }
  if (n >= 20) {
    const tens = EN_TENS[Math.floor(n / 10)];
    const ones = n % 10;
    out.push(ones ? `${tens} ${EN_ONES[ones]}` : tens);
  } else if (n > 0) {
    out.push(EN_ONES[n]);
  }
  return out.join(' ');
}

function spellEnInt(n) {
  if (n === 0) return 'zero';
  const parts = [];
  let i = 0;
  let x = n;
  while (x > 0) {
    const g = x % 1000;
    if (g) parts.unshift(enGroup(g) + (EN_SCALE[i] ? ` ${EN_SCALE[i]}` : ''));
    x = Math.floor(x / 1000);
    i += 1;
  }
  return parts.join(' ');
}

// —— 日语数字：读成假名，直接交给上面的假名前端 ——
const JA_DIGITS = ['れい', 'いち', 'に', 'さん', 'よん', 'ご', 'ろく', 'なな', 'はち', 'きゅう'];
const JA_BIG = ['', 'まん', 'おく', 'ちょう'];

/** 十/百/千 的位，带日语里那几个固定音变。 */
function jaUnit(d, place) {
  const digit = JA_DIGITS[d];
  if (place === 1) return d === 1 ? 'じゅう' : `${digit}じゅう`;
  if (place === 2) {
    if (d === 1) return 'ひゃく';
    if (d === 3) return 'さんびゃく';
    if (d === 6) return 'ろっぴゃく';
    if (d === 8) return 'はっぴゃく';
    return `${digit}ひゃく`;
  }
  if (d === 1) return 'せん';
  if (d === 3) return 'さんぜん';
  if (d === 8) return 'はっせん';
  return `${digit}せん`;
}

/** 日语不念零：1005 是 せんご，不是 せんれいご。 */
function spellJaInt(n) {
  if (n === 0) return 'ぜろ';
  const groups = [];
  let x = n;
  while (x > 0) {
    groups.push(x % 10000);
    x = Math.floor(x / 10000);
  }
  let out = '';
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i];
    if (!g) continue;
    let part = '';
    for (let place = 3; place >= 1; place -= 1) {
      const d = Math.floor(g / 10 ** place) % 10;
      if (d) part += jaUnit(d, place);
    }
    if (g % 10) part += JA_DIGITS[g % 10];
    out += part + JA_BIG[i];
  }
  return out;
}

/** 数字 → 文字的字符串（中文按万/亿分组，日语同理，英文按 thousand/million）。 */
function spellNumber(raw, language) {
  const text = String(raw);
  const digits = text.replace('.', '');
  if (digits.length > 12) {
    // 太长的号码逐位念
    const names = language === 'zh' ? CN_DIGITS : language === 'ja' ? JA_DIGITS : EN_ONES;
    return [...digits].map((d) => names[+d]).join(language === 'en' ? ' ' : '');
  }
  const [intPart, fracPart] = text.split('.');
  if (language === 'zh') {
    let out = spellZhInt(Number(intPart));
    if (fracPart) out += `点${[...fracPart].map((d) => CN_DIGITS[+d]).join('')}`;
    return out;
  }
  if (language === 'ja') {
    let out = spellJaInt(Number(intPart));
    if (fracPart) out += `てん${[...fracPart].map((d) => JA_DIGITS[+d]).join('')}`;
    return out;
  }
  let out = spellEnInt(Number(intPart));
  if (fracPart) out += ` point ${[...fracPart].map((d) => EN_ONES[+d]).join(' ')}`;
  return out;
}

// —— 拉丁词切音节 ——

const LATIN_ONSETS = {
  b: 'stop', c: 'stop', d: 'stop', f: 'fric', g: 'stop', h: 'fric', j: 'fric', k: 'stop',
  l: 'liquid', m: 'nasal', n: 'nasal', p: 'stop', q: 'stop', r: 'liquid', s: 'fric',
  t: 'stop', v: 'fric', w: 'liquid', x: 'fric', z: 'fric', y: 'liquid',
};

const LETTER_NAMES = {
  a: {vowels: ['e', 'i']},
  b: {vowels: ['i'], onset: 'stop'},
  c: {vowels: ['i'], onset: 'fric'},
  d: {vowels: ['i'], onset: 'stop'},
  e: {vowels: ['i']},
  f: {vowels: ['ɛ'], onset: 'fric'},
  g: {vowels: ['i'], onset: 'stop'},
  h: {vowels: ['e', 'i'], onset: 'fric'},
  i: {vowels: ['a', 'i']},
  j: {vowels: ['e', 'i'], onset: 'fric'},
  k: {vowels: ['e', 'i'], onset: 'stop'},
  l: {vowels: ['ɛ'], onset: 'liquid'},
  m: {vowels: ['ɛ'], onset: 'nasal'},
  n: {vowels: ['ɛ'], onset: 'nasal'},
  o: {vowels: ['o', 'u']},
  p: {vowels: ['i'], onset: 'stop'},
  q: {vowels: ['u', 'i'], onset: 'stop'},
  r: {vowels: ['a'], onset: 'liquid'},
  s: {vowels: ['ɛ'], onset: 'fric'},
  t: {vowels: ['i'], onset: 'stop'},
  u: {vowels: ['u']},
  v: {vowels: ['i'], onset: 'fric'},
  w: {vowels: ['u'], onset: 'liquid'},
  x: {vowels: ['ɛ'], onset: 'fric'},
  y: {vowels: ['a', 'i'], onset: 'liquid'},
  z: {vowels: ['i'], onset: 'fric'},
};

/**
 * 通用辅音手势：拉丁词、拼音零声母、汉字哈希音素共用。
 * v2 的 onset 类型是 stop / fric / affricate / nasal / tap / glide / none，
 * 老的 'liquid' 一律落到 glide（v1 读取时也这样映射）。
 */
function gestureOf(type) {
  switch (type) {
    case 'stop':
      return {type: 'stop', place: null, voiced: false, freq: 2600, q: 2.2, closure: 0.012, burst: 0.55, aspiration: 0.012, lead: 0.03, locus: [1800, 2600]};
    case 'fric':
      return {type: 'fric', place: null, voiced: false, freq: 4200, q: 2.4, burst: 0.45, lead: 0.045, locus: [1700, 2600]};
    case 'nasal':
      return {type: 'nasal', place: null, voiced: true, lead: 0.032, nasal: [280, 1100, 2400], locus: [1100, 2400]};
    case 'tap':
      return {type: 'tap', place: 'alveolar', voiced: true, closure: 0.02, burst: 0.5, freq: 1500, q: 2.2, lead: 0.024, locus: [1500, 2400]};
    case 'liquid':
    case 'glide':
      return {type: 'glide', place: null, voiced: true, lead: 0.036, locus: [1400, 2600]};
    default:
      return {type: 'none', lead: 0};
  }
}

/** 拼音声母 → 统一的辅音清单（D4）。 */
const PINYIN_CONSONANTS = Object.freeze({
  b: 'p', p: 'p', m: 'm', f: 'ɸ', d: 't', t: 't', n: 'n', l: 'ɾ', g: 'k', k: 'k', h: 'h',
  j: 'tɕ', q: 'tɕ', x: 'ɕ', zh: 'tɕ', ch: 'tɕ', sh: 'ɕ', r: 'ʑ', z: 'ts', c: 'ts', s: 's',
  y: 'j', w: 'w',
});

const isVowelLetter = (c) => 'aeiouy'.includes(c);

function vowelNames(group) {
  const map = {a: 'a', e: 'e', i: 'i', o: 'o', u: 'u', y: 'i'};
  const first = map[group[0]] ?? 'ə';
  const out = [first];
  const second = map[group[1]];
  if (second && second !== first) out.push(second);
  return out;
}

function codaOf(codaLetters) {
  if (codaLetters.endsWith('ng')) return 'ng';
  if (codaLetters.endsWith('n') || codaLetters.endsWith('m')) return 'n';
  return null;
}

function onsetTypeOf(letters) {
  if (!letters) return 'none';
  if (/^(sh|ch|th|ph|wh)/.test(letters)) return 'fric';
  return LATIN_ONSETS[letters[0]] ?? 'none';
}

/** 元音组数量法切音节；词尾不发音的 e、辅音 + le 单独处理。 */
function syllabifyWord(word) {
  const letters = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!letters) return [{chunk: word, vowels: ['ə'], onset: 'none', coda: null, stress: 1}];

  if (letters.length > 3 && /[^aeiouy]le$/.test(letters)) {
    const head = syllabifyWord(letters.slice(0, -2));
    head.push({chunk: 'le', vowels: ['ə'], onset: 'liquid', coda: null, stress: 0});
    return head;
  }

  const groups = [];
  for (let i = 0; i < letters.length; i += 1) {
    if (!isVowelLetter(letters[i])) continue;
    if (letters[i] === 'y' && i === 0) continue;
    const g = groups[groups.length - 1];
    if (g && g.end === i) g.end = i + 1;
    else groups.push({start: i, end: i + 1});
  }
  if (!groups.length) groups.push({start: 0, end: 1});

  const last = groups[groups.length - 1];
  if (groups.length > 1 && last.end === letters.length && letters.endsWith('e')
    && !isVowelLetter(letters[letters.length - 2])) {
    groups.pop();
  }

  // audio / radio：结尾的 io 分成两个音节
  const tail = groups[groups.length - 1];
  if (tail && letters.slice(tail.start, tail.end) === 'io') {
    groups.splice(groups.length - 1, 1,
      {start: tail.start, end: tail.start + 1},
      {start: tail.start + 1, end: tail.end});
  }

  const out = [];
  for (let k = 0; k < groups.length; k += 1) {
    const g = groups[k];
    // 最大音节首原则：辅音丛里第一个归前一个音节，其余归后一个音节
    const start = k === 0 ? 0 : (() => {
      const prev = groups[k - 1];
      const cluster = g.start - prev.end;
      return prev.end + (cluster > 1 ? 1 : 0);
    })();
    const end = k === groups.length - 1 ? letters.length : (() => {
      const next = groups[k + 1];
      const cluster = next.start - g.end;
      return g.end + (cluster > 1 ? 1 : 0);
    })();
    out.push({
      chunk: letters.slice(start, end),
      vowels: vowelNames(letters.slice(g.start, g.end)),
      onset: onsetTypeOf(letters.slice(start, g.start)),
      coda: codaOf(letters.slice(g.end, end)),
      stress: k === 0 ? 1 : 0,
    });
  }
  return out;
}

// —— 拼音前端 ——

const PINYIN_INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h',
  'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w'];
const APICAL_INITIALS = new Set(['zh', 'ch', 'sh', 'r', 'z', 'c', 's']);

const ZERO_INITIAL = {
  yi: 'i', ya: 'ia', ye: 'ie', yao: 'iao', you: 'iou', yan: 'ian', yin: 'in',
  yang: 'iang', ying: 'ing', yong: 'iong', yu: 'ü', yue: 'üe', yuan: 'üan', yun: 'ün',
  wu: 'u', wa: 'ua', wo: 'uo', wai: 'uai', wei: 'uei', wan: 'uan', wen: 'uen',
  wang: 'uang', weng: 'ueng',
};

const PINYIN_FINALS = {
  a: {v: ['a']},
  o: {v: ['o']},
  e: {v: ['ə']},
  ê: {v: ['ɛ']},
  i: {v: ['i']},
  u: {v: ['u']},
  ü: {v: ['y']},
  er: {v: ['ə']},
  ai: {v: ['a', 'i']},
  ei: {v: ['e', 'i']},
  ao: {v: ['a', 'u']},
  ou: {v: ['o', 'u']},
  an: {v: ['a'], coda: 'n'},
  en: {v: ['ə'], coda: 'n'},
  ang: {v: ['a'], coda: 'ng'},
  eng: {v: ['ə'], coda: 'ng'},
  ong: {v: ['o'], coda: 'ng'},
  ia: {v: ['i', 'a']},
  ie: {v: ['i', 'ɛ']},
  iao: {v: ['i', 'a', 'u']},
  iou: {v: ['i', 'o', 'u']},
  ian: {v: ['i', 'ɛ', 'a'], coda: 'n'},
  in: {v: ['i'], coda: 'n'},
  iang: {v: ['i', 'a'], coda: 'ng'},
  ing: {v: ['i'], coda: 'ng'},
  iong: {v: ['i', 'o'], coda: 'ng'},
  ua: {v: ['u', 'a']},
  uo: {v: ['u', 'o']},
  uai: {v: ['u', 'a', 'i']},
  uei: {v: ['u', 'e', 'i']},
  uan: {v: ['u', 'a'], coda: 'n'},
  uen: {v: ['u', 'ə'], coda: 'n'},
  uang: {v: ['u', 'a'], coda: 'ng'},
  ueng: {v: ['u', 'ə'], coda: 'ng'},
  üe: {v: ['y', 'ɛ']},
  üan: {v: ['y', 'ɛ'], coda: 'n'},
  ün: {v: ['y'], coda: 'n'},
  apical: {v: ['apical']},
};

const TONE_MARK_RE = /[\u0101\u00e1\u01ce\u00e0\u0113\u00e9\u011b\u00e8\u012b\u00ed\u01d0\u00ec\u014d\u00f3\u01d2\u00f2\u016b\u00fa\u01d4\u00f9\u01d6\u01d8\u01da\u01dc]/;

/** 调号或尾部数字 → 声调；返回去掉声调符号的拼音。 */
function readTone(raw) {
  let base = '';
  let tone = null;
  for (const ch of raw.normalize('NFD')) {
    if (ch === '\u0304') { tone = 1; continue; }
    if (ch === '\u0301') { tone = 2; continue; }
    if (ch === '\u030c') { tone = 3; continue; }
    if (ch === '\u0300') { tone = 4; continue; }
    if (ch === '\u0308') { base = `${base.slice(0, -1)}ü`; continue; }
    base += ch;
  }
  const m = /^(.*)([0-5])$/.exec(base);
  if (m) {
    base = m[1];
    tone = Number(m[2]);
  }
  if (tone === 5 || tone === null) tone = 0;
  return {base: base.toLowerCase(), tone};
}

function parsePinyin(raw) {
  const {base, tone} = readTone(raw);
  let s = base.replace(/v/g, 'ü');
  if (!/^[a-zü]+$/.test(s)) return null;
  let initial = '';
  let final = s;
  for (const ini of PINYIN_INITIALS) {
    if (s.startsWith(ini) && s.length > ini.length) {
      initial = ini;
      final = s.slice(ini.length);
      break;
    }
  }
  if (initial === 'y' || initial === 'w') {
    const expanded = ZERO_INITIAL[initial + final];
    if (!expanded) return null;
    initial = '';
    final = expanded;
  }
  if ('jqx'.includes(initial) && initial && final.startsWith('u')) final = `ü${final.slice(1)}`;
  if (initial) {
    if (final === 'iu') final = 'iou';
    else if (final === 'ui') final = 'uei';
    else if (final === 'un') final = 'uen';
  }
  if (APICAL_INITIALS.has(initial) && final === 'i') final = 'apical';
  const entry = PINYIN_FINALS[final];
  if (!entry) return null;
  return {initial, final, tone, entry};
}

function pinyinSyllable(raw) {
  const p = parsePinyin(raw);
  if (!p) return null;
  const onset = buildOnset(PINYIN_CONSONANTS[p.initial] ?? null);
  return {
    text: raw,
    vowels: p.entry.v.slice(),
    onset,
    phonemes: phonemesOf(onset, p.entry.v[0] ?? 'a'),
    coda: p.entry.coda ?? null,
    tone: p.tone,
    toneScale: 1,
    stress: 0,
    jitter: unit(hash(raw), 0x9e37),
    kind: 'pinyin',
  };
}

function looksLikePinyin(src) {
  // 音名标记不参与判定，否则 ni3[C4] hao3[D4] 永远识别不出来
  const tokens = src.replace(/\[[^\]\n]{1,24}\]/g, ' ').replace(/[,;:.!?…]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || tokens.length > 200) return false;
  let toned = false;
  for (const tok of tokens) {
    const bare = tok.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!/^[a-z]+[0-5]?$/.test(bare)) return false;
    if (/[0-5]$/.test(bare) || TONE_MARK_RE.test(tok)) toned = true;
  }
  return toned;
}

// ─────────────────────────── 5. 音素表与假名映射 ───────────────────────────

// 25 个辅音只有一张表：假名逐字查它，拼音与拉丁词也映射到同一张表（D4）。
// 每行是一个音素的声学数据：方式（type）、部位（place）、清浊、闭口/送气时长（秒）、
// 爆破与摩擦噪声的中心频率（Hz）与 Q、以及 locus（F2/F3 的起始目标，用来做协同发音）。
// 新增一个辅音只改这张表，不改 DSP。

const CONSONANTS = Object.freeze({
  p: {type: 'stop', place: 'labial', voiced: false, closure: 0.010, burst: 900, aspiration: 0.020, locus: [800, 2100], burstDur: 0.008, burstQ: 2.2},
  b: {type: 'stop', place: 'labial', voiced: true, closure: 0.008, burst: 700, aspiration: 0.005, locus: [750, 2000], burstDur: 0.007, burstQ: 2.2, voiceBar: 0.045},
  t: {type: 'stop', place: 'alveolar', voiced: false, closure: 0.010, burst: 3500, aspiration: 0.020, locus: [1800, 2600], burstDur: 0.008, burstQ: 3.0},
  d: {type: 'stop', place: 'alveolar', voiced: true, closure: 0.008, burst: 3000, aspiration: 0.005, locus: [1700, 2500], burstDur: 0.007, burstQ: 3.0, voiceBar: 0.045},
  k: {type: 'stop', place: 'velar', voiced: false, closure: 0.014, burst: 2200, aspiration: 0.025, locus: [2000, 2300], burstDur: 0.011, burstQ: 2.5},
  g: {type: 'stop', place: 'velar', voiced: true, closure: 0.010, burst: 2000, aspiration: 0.005, locus: [1900, 2200], burstDur: 0.009, burstQ: 2.5, voiceBar: 0.04},
  m: {type: 'nasal', place: 'labial', voiced: true, locus: [900, 1200], zero: 1000},
  n: {type: 'nasal', place: 'alveolar', voiced: true, locus: [1600, 2400], zero: 1700},
  'ɲ': {type: 'nasal', place: 'palatal', voiced: true, locus: [2200, 2800], zero: 2500},
  'ŋ': {type: 'nasal', place: 'velar', voiced: true, locus: [2000, 2300], zero: 2100},
  s: {
    type: 'fric', place: 'alveolar', voiced: false, noise: 6000, q: 2.8, locus: [1700, 2600],
    bands: [[4800, 4, 0.45], [6500, 5, 0.9], [8200, 5, 0.35]],
  },
  z: {
    type: 'affricate', place: 'alveolar', voiced: true, closure: 0.008, burst: 4200, noise: 5600, q: 2.6,
    locus: [1700, 2600], bands: [[4200, 4, 0.35], [5600, 5, 0.6]], voicedFric: 0.35,
  },
  'ɕ': {
    type: 'fric', place: 'alveolo-palatal', voiced: false, noise: 4200, q: 2.2, locus: [2200, 3000],
    bands: [[3000, 3.5, 0.55], [4200, 4.5, 0.95], [5600, 4, 0.25]],
  },
  'ʑ': {
    type: 'affricate', place: 'alveolo-palatal', voiced: true, closure: 0.007, burst: 3800, noise: 4400, q: 2.2,
    locus: [2200, 3000], bands: [[3000, 3.5, 0.45], [4300, 4.5, 0.75]], voicedFric: 0.35,
  },
  ts: {
    type: 'affricate', place: 'alveolar', voiced: false, closure: 0.010, burst: 4800, noise: 6200, q: 2.8,
    locus: [1750, 2650], bands: [[4500, 4, 0.45], [6200, 5, 0.9], [7800, 5, 0.3]],
  },
  dz: {
    type: 'affricate', place: 'alveolar', voiced: true, closure: 0.008, burst: 4200, noise: 5600, q: 2.6,
    locus: [1750, 2650], bands: [[4200, 4, 0.35], [5600, 5, 0.6]], voicedFric: 0.35,
  },
  'tɕ': {
    type: 'affricate', place: 'alveolo-palatal', voiced: false, closure: 0.009, burst: 4000, noise: 4600, q: 2.2,
    locus: [2200, 3000], bands: [[2800, 3.5, 0.5], [4000, 4.5, 0.9], [5200, 4, 0.25]],
  },
  'dʑ': {
    type: 'affricate', place: 'alveolo-palatal', voiced: true, closure: 0.007, burst: 3800, noise: 4400, q: 2.2,
    locus: [2200, 3000], bands: [[3000, 3.5, 0.45], [4300, 4.5, 0.75]], voicedFric: 0.35,
  },
  'ɸ': {
    type: 'fric', place: 'labial', voiced: false, noise: 1800, q: 1.8, locus: [1000, 2100],
    aspiration: 0.55, bands: [[1100, 1.5, 0.18], [2400, 2, 0.16]],
  },
  h: {
    type: 'fric', place: 'glottal', voiced: false, noise: 1400, q: 1.2, locus: [1400, 2300],
    aspiration: 0.6, bands: [[900, 1.2, 0.12], [1600, 1.5, 0.1]],
  },
  'ç': {
    type: 'fric', place: 'palatal', voiced: false, noise: 3000, q: 1.8, locus: [2100, 2900],
    aspiration: 0.5, bands: [[2700, 2.4, 0.35], [3800, 2.8, 0.25]],
  },
  v: {
    type: 'fric', place: 'labial', voiced: true, noise: 1500, q: 1.2, locus: [900, 2000],
    voiceBar: 0.02, voicedFric: 0.45, bands: [[1200, 1.5, 0.3], [2200, 1.8, 0.18]],
  },
  'ɾ': {
    type: 'tap', place: 'alveolar', voiced: true, closure: 0.020, burst: 1200, locus: [1500, 2400],
    burstDur: 0.006, burstQ: 2.2, voiceBar: 0.025,
  },
  j: {type: 'glide', place: 'palatal', voiced: true, locus: [2200, 3000], glideF: [280, 2300, 3000]},
  w: {type: 'glide', place: 'labial', voiced: true, locus: [800, 1900], glideF: [300, 760, 2050]},
});

// ɴ 是 ん 的同化变体，不占辅音清单的一席；它只需要鼻音共振峰。
const CONSONANT_ALIASES = Object.freeze({
  'ɴ': {type: 'nasal', place: null, voiced: true, locus: [800, 1100], zero: 1200},
});

// 自然声线的五共振峰元音表（Hz）与带宽表（Hz）。数值按成年女性声道标定，
// 由 voice.formantScale 缩放到其他声道长度；voice.vowels 的三到五元组覆盖前几个共振峰。
const NATURAL_VOWELS = Object.freeze({
  a: {f: [850, 1220, 2810, 3800, 4950], b: [90, 100, 140, 180, 220]},
  i: {f: [320, 2400, 3100, 3900, 5000], b: [70, 100, 150, 200, 250]},
  u: {f: [360, 1350, 2550, 3700, 4900], b: [80, 110, 150, 190, 230]},
  e: {f: [550, 1950, 2750, 3800, 4950], b: [80, 100, 140, 180, 220]},
  o: {f: [500, 900, 2600, 3700, 4900], b: [80, 100, 140, 180, 220]},
  y: {f: [320, 2050, 2700, 3800, 4950], b: [70, 100, 145, 180, 220]},
  'ə': {f: [520, 1450, 2650, 3700, 4900], b: [90, 110, 150, 190, 230]},
  'æ': {f: [760, 1750, 2750, 3800, 4950], b: [90, 110, 145, 185, 225]},
  'ɛ': {f: [620, 1950, 2750, 3800, 4950], b: [85, 105, 145, 185, 225]},
  apical: {f: [450, 1400, 2800, 3800, 4900], b: [85, 105, 150, 185, 225]},
});

// 五个并联共振峰的相对幅度（归一化到各自带宽后的峰值增益）。
// F1 定元音主体，F2/F3 定辨识，F4/F5 提供自然人声的空气感与明亮度。
const NATURAL_FORMANT_GAINS = Object.freeze([1, 0.65, 0.4, 0.25, 0.15]);

/** 鼻音的部位 → 共振峰目标（F1/F2/F3）；ɴ 用 m 的 locus 再降 100 Hz。 */
const NASAL_TARGETS = Object.freeze({
  m: [280, 900, 1200],
  n: [280, 1600, 2400],
  'ɲ': [280, 2200, 2800],
  'ŋ': [280, 2000, 2300],
  // ɴ 用 m 的 locus 再降 100 Hz（见 specs/001-beepblips-ext/decisions.md）。
  'ɴ': [280, 800, 1100],
});

/** 促音后接这些方式时由后一辅音承担这一拍，而不是留静音。 */
const GEMINATE_TYPES = new Set(['stop', 'affricate', 'fric']);

/** 清辅音的方式与部位都定下来后，onset 段的长度由这张表决定。 */
function consonantLead(d) {
  switch (d.type) {
    case 'stop': return (d.closure ?? 0.01) + Math.max(d.aspiration ?? 0.008, 0.008) + 0.006;
    case 'affricate': return (d.closure ?? 0.008) + 0.035;
    case 'fric': return 0.05;
    case 'nasal': return 0.032;
    case 'tap': return 0.024;
    case 'glide': return 0.032;
    default: return 0;
  }
}

/**
 * 辅音音素 → 声学参数（写入 Plan 的 onset）。
 * 颚化把爆破/摩擦的频点乘 1.25、locus 的 F2 抬 300 Hz（FR-8）。
 */
function buildOnset(key, palatalized = false) {
  if (!key) return {type: 'none', lead: 0};
  const d = CONSONANTS[key] ?? CONSONANT_ALIASES[key];
  if (!d) return {type: 'none', lead: 0};
  const k = palatalized ? 1.25 : 1;
  const onset = {type: d.type, lead: consonantLead(d), voiced: !!d.voiced};
  if (d.place) onset.place = d.place;
  if (palatalized) onset.palatalized = true;
  if (d.closure != null) onset.closure = d.closure;
  if (d.aspiration != null) onset.aspiration = d.aspiration;
  if (d.burst != null) {
    onset.burstFreq = clamp(d.burst * k, 100, 12000);
    onset.burst = d.voiced ? 0.45 : 0.7;
  }
  if (d.noise != null) {
    onset.freq = clamp(d.noise * k, 100, 12000);
    onset.q = d.q ?? 2.2;
    onset.burst = onset.burst ?? (d.voiced ? 0.4 : 0.5);
  } else if (onset.burstFreq != null) {
    onset.freq = onset.burstFreq;
    onset.q = 2.2;
  }
  if (d.locus) onset.locus = [d.locus[0] + (palatalized ? 300 : 0), d.locus[1] + (palatalized ? 200 : 0)];
  if (d.type === 'nasal') onset.nasal = NASAL_TARGETS[key] ?? NASAL_TARGETS.n;
  onset.symbol = key;
  return onset;
}

/** 声学参数 → 符号化的 phonemes.onset。 */
function phonemesOf(onset, vowel, extra = {}) {
  return {
    onset: {
      type: onset.type,
      place: onset.place ?? null,
      voiced: !!onset.voiced,
      ...(onset.palatalized ? {palatalized: true} : {}),
      ...(extra.geminate ? {geminate: true} : {}),
    },
    vowel,
    ...(extra.devoiced ? {devoiced: true} : {}),
    ...(extra.nasal ? {nasal: extra.nasal} : {}),
    ...(extra.small ? {small: true} : {}),
  };
}

// —— 假名 → モーラ ——
// 五十音与扩展假名逐个映射到辅音音素；拗音与外来音是「基字 + 小字」的组合。
// 促音「っ」是一拍、长音「ー」把前一拍再拖一拍、拨音「ん」是整拍鼻音（部位同化）。

/** 平假名 → {c: 辅音音素 | null, v: 元音, pal: 颚化, small: 小写}。 */
const KANA_BASE = new Map();
for (const [ch, c, v, pal, small] of [
  ['あ', null, 'a'], ['い', null, 'i'], ['う', null, 'u'], ['え', null, 'e'], ['お', null, 'o'],
  ['か', 'k', 'a'], ['き', 'k', 'i', 1], ['く', 'k', 'u'], ['け', 'k', 'e'], ['こ', 'k', 'o'],
  ['が', 'g', 'a'], ['ぎ', 'g', 'i', 1], ['ぐ', 'g', 'u'], ['げ', 'g', 'e'], ['ご', 'g', 'o'],
  ['さ', 's', 'a'], ['し', 'ɕ', 'i'], ['す', 's', 'u'], ['せ', 's', 'e'], ['そ', 's', 'o'],
  ['ざ', 'z', 'a'], ['じ', 'dʑ', 'i'], ['ず', 'z', 'u'], ['ぜ', 'z', 'e'], ['ぞ', 'z', 'o'],
  ['た', 't', 'a'], ['ち', 'tɕ', 'i'], ['つ', 'ts', 'u'], ['て', 't', 'e'], ['と', 't', 'o'],
  ['だ', 'd', 'a'], ['ぢ', 'dʑ', 'i'], ['づ', 'dz', 'u'], ['で', 'd', 'e'], ['ど', 'd', 'o'],
  ['な', 'n', 'a'], ['に', 'ɲ', 'i', 1], ['ぬ', 'n', 'u'], ['ね', 'n', 'e'], ['の', 'n', 'o'],
  ['は', 'h', 'a'], ['ひ', 'ç', 'i', 1], ['ふ', 'ɸ', 'u'], ['へ', 'h', 'e'], ['ほ', 'h', 'o'],
  ['ば', 'b', 'a'], ['び', 'b', 'i', 1], ['ぶ', 'b', 'u'], ['べ', 'b', 'e'], ['ぼ', 'b', 'o'],
  ['ぱ', 'p', 'a'], ['ぴ', 'p', 'i', 1], ['ぷ', 'p', 'u'], ['ぺ', 'p', 'e'], ['ぽ', 'p', 'o'],
  ['ま', 'm', 'a'], ['み', 'm', 'i', 1], ['む', 'm', 'u'], ['め', 'm', 'e'], ['も', 'm', 'o'],
  ['や', 'j', 'a'], ['ゆ', 'j', 'u'], ['よ', 'j', 'o'],
  ['ら', 'ɾ', 'a'], ['り', 'ɾ', 'i', 1], ['る', 'ɾ', 'u'], ['れ', 'ɾ', 'e'], ['ろ', 'ɾ', 'o'],
  ['わ', 'w', 'a'], ['を', null, 'o'],
  ['ゔ', 'v', 'u'],
  ['ゐ', null, 'i'], ['ゑ', null, 'e'],
  ['ゕ', 'k', 'a', 0, 1], ['ゖ', 'k', 'e', 0, 1],
  ['ぁ', null, 'a', 0, 1], ['ぃ', null, 'i', 0, 1], ['ぅ', null, 'u', 0, 1],
  ['ぇ', null, 'e', 0, 1], ['ぉ', null, 'o', 0, 1],
  ['ゃ', null, 'a', 0, 1], ['ゅ', null, 'u', 0, 1], ['ょ', null, 'o', 0, 1],
  ['ゎ', 'w', 'a', 0, 1],
]) KANA_BASE.set(ch, {c, v, pal: pal ? 1 : 0, small: small ? 1 : 0});

/** 拗音与外来音：两个假名合起来算一拍。 */
const KANA_COMBO = new Map();
for (const [pair, c, v, pal] of [
  // 拗音：辅音 + 颚化 + a / u / o
  ['きゃ', 'k', 'a', 1], ['きゅ', 'k', 'u', 1], ['きょ', 'k', 'o', 1],
  ['ぎゃ', 'g', 'a', 1], ['ぎゅ', 'g', 'u', 1], ['ぎょ', 'g', 'o', 1],
  ['しゃ', 'ɕ', 'a', 1], ['しゅ', 'ɕ', 'u', 1], ['しょ', 'ɕ', 'o', 1],
  ['じゃ', 'dʑ', 'a', 1], ['じゅ', 'dʑ', 'u', 1], ['じょ', 'dʑ', 'o', 1],
  ['ちゃ', 'tɕ', 'a', 1], ['ちゅ', 'tɕ', 'u', 1], ['ちょ', 'tɕ', 'o', 1],
  ['にゃ', 'ɲ', 'a', 1], ['にゅ', 'ɲ', 'u', 1], ['にょ', 'ɲ', 'o', 1],
  ['ひゃ', 'ç', 'a', 1], ['ひゅ', 'ç', 'u', 1], ['ひょ', 'ç', 'o', 1],
  ['びゃ', 'b', 'a', 1], ['びゅ', 'b', 'u', 1], ['びょ', 'b', 'o', 1],
  ['ぴゃ', 'p', 'a', 1], ['ぴゅ', 'p', 'u', 1], ['ぴょ', 'p', 'o', 1],
  ['みゃ', 'm', 'a', 1], ['みゅ', 'm', 'u', 1], ['みょ', 'm', 'o', 1],
  ['りゃ', 'ɾ', 'a', 1], ['りゅ', 'ɾ', 'u', 1], ['りょ', 'ɾ', 'o', 1],
  // 外来音：ウィ / イェ / クァ行 / スィ・ズィ / ティ・ディ / トゥ・ドゥ
  ['うぃ', 'w', 'i'], ['うぇ', 'w', 'e'], ['うぉ', 'w', 'o'], ['いぇ', 'j', 'e'],
  ['くぁ', 'k', 'a'], ['くぃ', 'k', 'i'], ['くぇ', 'k', 'e'], ['くぉ', 'k', 'o'],
  ['ぐぁ', 'g', 'a'], ['ぐぃ', 'g', 'i'], ['ぐぇ', 'g', 'e'], ['ぐぉ', 'g', 'o'],
  ['すぃ', 's', 'i'], ['ずぃ', 'z', 'i'],
  ['てぃ', 't', 'i'], ['でぃ', 'd', 'i'], ['とぅ', 't', 'u'], ['どぅ', 'd', 'u'],
  // ツァ行 / ファ行 / ヴァ行 / シェ・ジェ・チェ・ヂェ
  ['つぁ', 'ts', 'a'], ['つぃ', 'ts', 'i'], ['つぇ', 'ts', 'e'], ['つぉ', 'ts', 'o'],
  ['ふぁ', 'ɸ', 'a'], ['ふぃ', 'ɸ', 'i'], ['ふぇ', 'ɸ', 'e'], ['ふぉ', 'ɸ', 'o'],
  ['ゔぁ', 'v', 'a'], ['ゔぃ', 'v', 'i'], ['ゔぇ', 'v', 'e'], ['ゔぉ', 'v', 'o'],
  ['しぇ', 'ɕ', 'e'], ['じぇ', 'dʑ', 'e'], ['ちぇ', 'tɕ', 'e'], ['ぢぇ', 'dʑ', 'e'],
]) KANA_COMBO.set(pair, {c, v, pal: pal ? 1 : 0, small: 0});

/** 片假名 → 平假名，和五十音共用同一张表。 */
function toHiragana(ch) {
  const cp = ch.codePointAt(0);
  return cp >= 0x30a1 && cp <= 0x30f6 ? String.fromCodePoint(cp - 0x60) : ch;
}

/** 假名モーラ记录：读音（辅音 + 元音）先记下，再由 finalizeClause 落成音素与声学参数。 */
function moraRecord(text, part, start, end) {
  return {
    mora: 1,
    kind: 'kana',
    text,
    base: null,
    c: part.c ?? null,
    v: part.v,
    pal: part.pal ? 1 : 0,
    small: part.small ? 1 : 0,
    moras: 1,
    srcStart: start,
    srcEnd: end,
  };
}

/** 假名串 → モーラ记录列表（促音/長音/・/单独的浊点都单独处理）。 */
function kanaMorae(text, sf) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const raw = text[i];
    // ・ 是停顿标记，不发声（FR-13）
    if (raw === '・') {
      out.push({pause: true, punct: 1, text: raw, kind: 'kana', moras: 1, srcStart: i, srcEnd: i + 1});
      i += 1;
      continue;
    }
    // 单独的浊点/半浊点：忽略并记 warning
    if (raw === '゛' || raw === '゜') {
      sf.warnings.push('Ignored a stray "' + raw + '" with no kana before it');
      i += 1;
      continue;
    }
    // 促音占一拍，自己不发声（声学由后一辅音或静音承担）
    if (raw === 'っ' || raw === 'ッ') {
      out.push({pause: true, sokuon: 1, text: raw, kind: 'kana', moras: 1, srcStart: i, srcEnd: i + 1});
      i += 1;
      continue;
    }
    // 长音把前一拍再拖一拍
    if (raw === 'ー') {
      const prev = lastSounding(out);
      if (prev) {
        prev.moras += 1;
        prev.srcEnd = i + 1;
      } else {
        sf.warnings.push('Ignored "ー" with no mora before it');
      }
      i += 1;
      continue;
    }
    const ch = toHiragana(raw);
    // 拨音：整拍鼻音，部位在 finalizeClause 里随后续音素同化
    if (ch === 'ん') {
      const record = moraRecord(raw, {c: 'n', v: 'ə'}, i, i + 1);
      record.base = 'ん';
      record.nasalOnly = true;
      out.push(record);
      i += 1;
      continue;
    }
    const next = i + 1 < text.length ? toHiragana(text[i + 1]) : '';
    const combo = next ? KANA_COMBO.get(ch + next) : null;
    // きゃ / しぇ / ふぁ / てぃ / うぃ：两个假名一拍
    if (combo) {
      const record = moraRecord(text.slice(i, i + 2), combo, i, i + 2);
      record.base = ch;
      out.push(record);
      i += 2;
      continue;
    }
    const base = KANA_BASE.get(ch);
    if (base) {
      // 单独出现的小假名也算一拍，标 small: true（E-6）
      const record = moraRecord(raw, base, i, i + 1);
      record.base = ch;
      out.push(record);
      i += 1;
      continue;
    }
    // 认不出来的假名（ゝ ゞ ヽ ヾ など）当标点跳过
    i += 1;
  }
  return out;
}

/** 列表里最后一个真モーラ（跳过促音、・）。 */
function lastSounding(list) {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (!list[i].pause) return list[i];
  }
  return null;
}

/** 列表里 index 之后第一个真モーラ（跳过促音、・）。 */
function nextSounding(list, index) {
  for (let i = index + 1; i < list.length; i += 1) {
    if (!list[i].pause) return list[i];
  }
  return null;
}

function prevSounding(list, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (!list[i].pause) return list[i];
  }
  return null;
}

// —— 说话档规则：读音覆盖、長音合流、助词、撥音同化、促音吸收、無声化 ——

/** [wa] / [ha] / [he] / [e] 改写读音；[ou] / [ei] 由 mergeLongVowels 处理。 */
const READING_MAP = Object.freeze({
  wa: {c: 'w', v: 'a'},
  ha: {c: 'h', v: 'a'},
  he: {c: 'h', v: 'e'},
  e: {c: null, v: 'e'},
});

/**
 * おう → oː、えい → eː（同一假名串内）：把后一拍并进前一拍并把 moras 加 1。
 * 「同一假名串」按空白分隔的片段算（chunk），所以「しお うみ」不会被读成 *shioumi*；
 * 音名标记（[ou] / [C4]）不切片段。只在 kana: 'natural' 且不在歌唱档时执行；
 * [ou] / [ei] 可以逐处关掉。
 */
function mergeLongVowels(list, sf) {
  const out = [];
  for (const cur of list) {
    const prev = out[out.length - 1];
    const pairable = prev && prev.mora && !prev.pause && cur.mora && !cur.pause
      && !cur.small && !cur.forced && cur.chunk === prev.chunk;
    if (pairable) {
      const bare = cur.c === null;
      const pair = bare && ((prev.v === 'o' && cur.v === 'u') || (prev.v === 'e' && cur.v === 'i'));
      const vetoed = prev.reading === 'ou' || prev.reading === 'ei';
      if (vetoed) {
        if (pair) {
          prev.mergeUsed = 1;
          out.push(cur);
          continue;
        }
        sf.warnings.push('Reading mark "[' + prev.reading + ']" has no long-vowel pair; ignored');
        prev.reading = null;
      } else if (pair) {
        prev.moras += 1;
        prev.text += cur.text;
        prev.srcEnd = cur.srcEnd;
        prev.merged = 1;
        continue;
      }
    }
    out.push(cur);
  }
  list.length = 0;
  for (const syl of out) list.push(syl);
}

/** は / へ 是假名串最后一个モーラ且串长 ≥ 2 时读 wa / e（FR-12）。 */
function applyParticles(list) {
  const groups = new Map();
  for (const syl of list) {
    if (!syl.mora || syl.pause) continue;
    const group = groups.get(syl.wordId);
    if (group) group.push(syl);
    else groups.set(syl.wordId, [syl]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const last = group[group.length - 1];
    if (last.forced) continue;
    if (last.base === 'は') {
      last.c = 'w';
      last.v = 'a';
      last.particle = 1;
    } else if (last.base === 'へ') {
      last.c = null;
      last.v = 'e';
      last.particle = 1;
    }
  }
}

/** ん 的部位随后续音素同化（FR-11）。 */
function applyNasalAssimilation(list) {
  for (let i = 0; i < list.length; i += 1) {
    const syl = list[i];
    if (!syl.mora || syl.pause || !syl.nasalOnly) continue;
    const next = nextSounding(list, i);
    const c = next?.c ?? null;
    let nasal = 'ɴ';
    if (c === 'p' || c === 'b' || c === 'm') nasal = 'm';
    else if (c === 't' || c === 'd' || c === 'n' || c === 'ts' || c === 'dz' || c === 'ɾ') nasal = 'n';
    else if (c === 'k' || c === 'g') nasal = 'ŋ';
    syl.c = nasal;
    syl.v = 'ə';
    syl.nasal = nasal;
  }
}

/** 促音：后接辅音可承担时 absorbed，否则留一拍静音（FR-10）。 */
function applyGeminates(list) {
  for (let i = 0; i < list.length; i += 1) {
    const syl = list[i];
    if (!syl.pause || !syl.sokuon) continue;
    const next = nextSounding(list, i);
    const d = next?.c ? (CONSONANTS[next.c] ?? CONSONANT_ALIASES[next.c]) : null;
    if (d && GEMINATE_TYPES.has(d.type)) {
      syl.absorbed = true;
      next.geminate = 1;
    } else {
      syl.absorbed = false;
    }
  }
}

/** 母音無声化：i / u 在两清辅音之间，或出现在 です / ます / ございます 的末拍（FR-12）。 */
function applyDevoicing(list) {
  for (let i = 0; i < list.length; i += 1) {
    const syl = list[i];
    if (!syl.mora || syl.pause) continue;
    if (syl.v !== 'i' && syl.v !== 'u') continue;
    const d = syl.c ? CONSONANTS[syl.c] : null;
    if (!d || d.voiced !== false) continue;
    const next = nextSounding(list, i);
    const nd = next?.c ? CONSONANTS[next.c] : null;
    if (nd && nd.voiced === false) {
      syl.devoiced = 1;
      continue;
    }
    // です / ます / ございます 的末拍：す 前面是 で 或 ま，且这是假名串的最后一拍
    if (!next && syl.base === 'す') {
      const before = prevSounding(list, i);
      if (before && (before.base === 'で' || before.base === 'ま')) syl.devoiced = 1;
    }
  }
}

/**
 * 把一整个小句的音节落成音素：读音覆盖 → 長音合流 → 助词 → 撥音同化 → 促音 → 無声化。
 * 非假名音节只补一份通用的 phonemes。
 */
function finalizeClause(list, sf) {
  for (const syl of list) {
    if (!syl.mora || !syl.reading) continue;
    const hit = READING_MAP[syl.reading];
    if (!hit) continue;
    syl.c = hit.c;
    syl.v = hit.v;
    syl.pal = 0;
    syl.forced = 1;
  }
  if (sf.kana === 'natural' && !sf.singing) mergeLongVowels(list, sf);
  if (sf.particles === 'auto') applyParticles(list);
  applyNasalAssimilation(list);
  applyGeminates(list);
  if (sf.kana === 'natural' && !sf.singing) applyDevoicing(list);

  for (const syl of list) {
    if (syl.pause) {
      if (syl.sokuon && syl.absorbed === undefined) syl.absorbed = false;
      continue;
    }
    if (!syl.mora) {
      // 拉丁词 / 拼音 / 汉字：声学参数已经就位，这里只补符号表示
      if (!syl.phonemes) syl.phonemes = phonemesOf(syl.onset ?? {type: 'none'}, syl.vowels[0] ?? 'a');
      continue;
    }
    syl.vowels = [syl.v];
    syl.onset = buildOnset(syl.c, syl.pal === 1);
    syl.phonemes = phonemesOf(syl.onset, syl.v, {
      geminate: syl.geminate,
      devoiced: syl.devoiced,
      small: syl.small,
      nasal: syl.nasalOnly ? (syl.nasal ?? 'n') : undefined,
    });
    syl.onset.symbol = syl.c ?? null;
    syl.phonemes.onset.symbol = syl.c ?? null;
    syl.coda = null;
    syl.tone = null;
    syl.toneScale = 1;
    syl.stress = 0;
    syl.jitter = unit(hash(syl.text), 0x9e37);
  }
}

// ─────────────────────────── 6. 记谱与乐谱 ───────────────────────────

// —— 记谱：音名、休止、连音/滑入、读音覆盖 ——
// あ[C4] 钉音高；[C4:2] 指定拍数；[C4:2:0.6] 再给力度倍率；
// 连写多个音名是音节内滑音（あ[C4][E4]）；[C4~] 从上一个事件滑入；
// [C4=] 与前一音连音（不重新起音）；[R:1] 之后休一拍；
// [wa] / [ha] / [he] / [e] / [ou] / [ei] 强制读音（FR-12、FR-14）。

const NOTE_RE = /^([a-g])([#♯b♭]?)(-?\d{1,2})$/;
const NOTE_STEP = {c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11};
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const READINGS = new Set(['wa', 'ha', 'he', 'e', 'ou', 'ei']);
/** [C4~] 的默认滑入时长（秒）。 */
const DEFAULT_GLIDE = 0.06;
/** 单拍数的上限；超出的标记按语法错误处理。 */
const MAX_BEATS = 32;

/** "c4" / "f#3" / "bb5" → MIDI；认不出来返回 null。 */
function parseNoteName(raw) {
  const m = NOTE_RE.exec(String(raw).trim().toLowerCase());
  if (!m) return null;
  const accidental = m[2] === '#' || m[2] === '♯' ? 1 : m[2] ? -1 : 0;
  const midi = (Number(m[3]) + 1) * 12 + NOTE_STEP[m[1]] + accidental;
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** MIDI 音高 → "C4"，给 cues 和演示页显示用。 */
function noteName(midi) {
  const n = Math.round(Number(midi));
  if (!isNum(n) || n < 0 || n > 127) return null;
  return NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 1);
}

/**
 * 解析一个方括号标记的内容。
 * 语法矛盾（[R:-1]、[C4:0]、[C4~~]）抛 BEEP_NOTATION；
 * 认不出来的音名返回 unknown，交给调用方记 warning 而不吞字。
 */
function parseMark(body) {
  const text = String(body).trim();
  if (text === 'R' || text.startsWith('R:')) {
    if (text === 'R') return {kind: 'rest', beats: 1};
    const raw = text.slice(2);
    const beats = Number(raw);
    if (!/^\d+(?:\.\d+)?$/.test(raw) || !(beats > 0) || beats > MAX_BEATS) {
      throw error('BEEP_NOTATION', 'Rest mark "[' + text + ']" needs 0 < beats <= ' + MAX_BEATS);
    }
    return {kind: 'rest', beats};
  }
  if (READINGS.has(text)) return {kind: 'reading', reading: text};

  // 先把尾部的旗标 ~ / = 摘掉，剩下的是音名（可能带 :拍数:力度）
  let head = text;
  const flags = [];
  while (head && (head.endsWith('~') || head.endsWith('='))) {
    flags.unshift(head[head.length - 1]);
    head = head.slice(0, -1);
  }
  if (flags.filter((flag) => flag === '~').length > 1) {
    throw error('BEEP_NOTATION', 'Note mark "[' + text + ']" repeats the glide flag "~"');
  }
  if (flags.filter((flag) => flag === '=').length > 1) {
    throw error('BEEP_NOTATION', 'Note mark "[' + text + ']" repeats the tie flag "="');
  }
  const parts = head.split(':');
  if (parts.length > 3) return {kind: 'unknown', text};
  const midi = parseNoteName(parts[0]);
  if (midi === null) return {kind: 'unknown', text};
  const beats = parts[1] ? Number(parts[1]) : null;
  const gain = parts[2] ? Number(parts[2]) : null;
  if (beats !== null && (!Number.isFinite(beats) || beats <= 0)) {
    throw error('BEEP_NOTATION', 'Note mark "[' + text + ']" has a beat count that must be > 0');
  }
  if (beats !== null && beats > MAX_BEATS) {
    throw error('BEEP_NOTATION', 'Note mark "[' + text + ']" exceeds ' + MAX_BEATS + ' beats');
  }
  if (gain !== null && (!Number.isFinite(gain) || gain < 0)) {
    throw error('BEEP_NOTATION', 'Note mark "[' + text + ']" has a gain that must be >= 0');
  }
  return {kind: 'note', midi, beats, gain, glide: flags.includes('~'), tie: flags.includes('=')};
}

/** 标记 token 里的所有方括号记号（" [C4][E4]" → 两个）；认不出来的进 warnings。 */
function readMarks(raw, sf) {
  const out = [];
  for (const match of String(raw).matchAll(/\[([^\]\n]{1,24})\]/g)) {
    const mark = parseMark(match[1]);
    if (mark.kind === 'unknown') sf.warnings.push('Unreadable note mark "[' + match[1] + ']"');
    else out.push(mark);
  }
  return out;
}

/** 把标记挂到音节上；时值/力度取第一个写了它们的标记，~ / = 合并到音节上。 */
function attachNotes(syl, marks) {
  const notes = marks.filter((mark) => mark.kind === 'note');
  const reads = marks.filter((mark) => mark.kind === 'reading');
  const rests = marks.filter((mark) => mark.kind === 'rest');
  if (notes.length) {
    syl.notes = [...(syl.notes ?? []), ...notes.map((note) => note.midi)];
    const beats = notes.find((note) => note.beats !== null);
    const gain = notes.find((note) => note.gain !== null);
    if (beats) syl.noteBeats = beats.beats;
    if (gain) syl.noteGain = gain.gain;
    // 同一个字符上的多个标记：重复时取第一个
    if (!syl.glide && notes.some((note) => note.glide)) syl.glide = DEFAULT_GLIDE;
    if (!syl.tie && notes.some((note) => note.tie)) syl.tie = true;
  }
  if (reads.length) syl.reading = reads[0].reading;
  if (rests.length) {
    syl.restAfter = (syl.restAfter ?? 0) + rests.reduce((sum, mark) => sum + mark.beats, 0);
  }
}

// ─────────────────────────── 7. 音节与韵律 ───────────────────────────

/** 汉字/表情符号等：哈希决定元音、辅音、声调、抖动四个互相独立的维度。 */
function hashSyllable(text, kind) {
  const seed = hash(text);
  const pool = ['a', 'a', 'o', 'e', 'e', 'i', 'u', 'ə', 'æ'];
  const roll = pick(seed, 0x2f1b, 20);
  const type = roll < 12 ? 'none' : roll < 15 ? 'liquid' : roll < 17 ? 'nasal' : roll < 19 ? 'fric' : 'stop';
  const tr = pick(seed, 0x7c3a, 11);
  const tone = tr < 3 ? 1 : tr < 6 ? 2 : tr < 8 ? 3 : tr < 10 ? 4 : 0;
  const onset = gestureOf(type);
  const vowel = pool[pick(seed, 0x51ed, pool.length)];
  return {
    text,
    vowels: [vowel],
    onset,
    phonemes: phonemesOf(onset, vowel),
    coda: null,
    tone,
    toneScale: 0.85,
    stress: 0,
    jitter: unit(seed, 0x9e37),
    kind,
  };
}

function makeSyllable(text, spec, kind) {
  const seed = hash(text + '|' + spec.vowels.join(''));
  const onset = gestureOf(spec.onset);
  return {
    text,
    vowels: spec.vowels.slice(),
    onset,
    phonemes: phonemesOf(onset, spec.vowels[0] ?? 'a'),
    coda: spec.coda ?? null,
    tone: spec.tone ?? null,
    toneScale: spec.toneScale ?? 1,
    stress: spec.stress ? 1 : 0,
    jitter: unit(seed, 0x9e37),
    kind,
  };
}

/** 每个字母一声，元音取字母名；缩写和 char 粒度共用这一段。 */
function letterSyllables(word) {
  const out = [];
  for (let i = 0; i < word.length; i += 1) {
    const name = LETTER_NAMES[word[i].toLowerCase()];
    if (!name) continue;
    const syl = makeSyllable(word[i], {vowels: name.vowels, onset: name.onset ?? 'none'}, 'latin');
    syl.srcStart = i;
    syl.srcEnd = i + 1;
    out.push(syl);
  }
  return out;
}

function wordSyllables(word, sf) {
  if (sf.readAcronyms && /^[A-Z]{2,5}$/.test(word)) return letterSyllables(word);
  // 逐字模式：Animalese 那种密度。
  if (sf.granularity === 'char') return letterSyllables(word);
  return syllabifyWord(word).map((s) => makeSyllable(
    s.chunk, {vowels: s.vowels, onset: s.onset, coda: s.coda, stress: s.stress}, 'latin',
  ));
}

/** 给一整段音节写同一个源文本区间（拉丁词、数字展开这种拿不到逐字位置的情况）。 */
function markSpan(list, start, end) {
  for (const syl of list) {
    syl.srcStart = start;
    syl.srcEnd = end;
  }
  return list;
}

function textSyllables(text, sf, baseOffset = 0) {
  const out = [];
  // 英文和数字的音名钉在第一个音节；假名钉在最近的有声音节。
  // 促音（っ）和长音（ー）自己不产生有声音节。
  let last = null;
  // 串首的 [R:1] 是前置休止，先攒着，等第一个有声音节再挂上去
  let pendingRest = 0;
  // 空白分出的片段编号：長音合流只在一个片段内发生（音名标记不算片段边界）。
  let chunk = 0;
  let prevTokEnd = 0;
  for (const tok of tokenize(text)) {
    const start = baseOffset + (tok.index ?? 0);
    const end = start + tok.text.length;
    if (tok.index > prevTokEnd && /\s/u.test(text.slice(prevTokEnd, tok.index))) chunk += 1;
    prevTokEnd = tok.index + tok.text.length;
    if (tok.type === 'note') {
      const marks = readMarks(tok.text, sf);
      if (!marks.length) continue;
      if (last) {
        attachNotes(last, marks);
        continue;
      }
      const rests = marks.reduce((sum, mark) => sum + (mark.kind === 'rest' ? mark.beats : 0), 0);
      if (rests > 0) pendingRest += rests;
      if (marks.some((mark) => mark.kind !== 'rest')) {
        sf.warnings.push('Note mark "' + tok.text + '" has no audible character before it');
      }
      continue;
    }
    let list = [];
    if (tok.type === 'number' && sf.readNumbers) {
      // 数字先读成词，再递归切音节；每个词自己编号。
      // 注意别改写成 list = ...：那会把整串数字并成一个 wordId，字间停顿会跟着变。
      const words = textSyllables(spellNumber(tok.text, sf.language), sf);
      markSpan(words, start, end);
      for (const syl of words) syl.chunk = chunk;
      if (words.length) last = words.find((syl) => !syl.pause) ?? last;
      for (const syl of words) out.push(syl);
      continue;
    }
    if (tok.type === 'word') {
      list = wordSyllables(tok.text, sf);
      if (sf.granularity === 'char' || (sf.readAcronyms && /^[A-Z]{2,5}$/.test(tok.text))) {
        for (const syl of list) {
          syl.srcStart += start;
          syl.srcEnd += start;
        }
      } else {
        markSpan(list, start, end);
      }
    } else if (tok.type === 'number') {
      for (let i = 0; i < tok.text.length; i += 1) {
        list.push(hashSyllable(tok.text[i], 'other'));
      }
      markSpan(list, start, end);
    } else if (tok.type === 'kana') {
      list = kanaMorae(tok.text, sf);
      for (const syl of list) {
        syl.srcStart += start;
        syl.srcEnd += start;
      }
    } else if (tok.type === 'cjk') {
      list = markSpan([hashSyllable(tok.text, 'cjk')], start, end);
    } else if (speakable(tok.text)) {
      list = markSpan([hashSyllable(tok.text, 'other')], start, end);
    }
    if (!list.length) continue;
    const sounding = list.filter((syl) => !syl.pause);
    if (pendingRest > 0 && sounding.length) {
      sounding[0].restBefore = (sounding[0].restBefore ?? 0) + pendingRest;
      pendingRest = 0;
    }
    if (sounding.length) last = sounding[tok.type === 'kana' ? sounding.length - 1 : 0];
    const wordId = sf.word++;
    for (const syl of list) {
      syl.wordId = wordId;
      syl.chunk = chunk;
      out.push(syl);
    }
  }
  return out;
}

function pinyinClause(text, sf, baseOffset = 0) {
  const out = [];
  const re = /\S+/g;
  let match;
  while ((match = re.exec(text))) {
    const raw = match[0];
    const start = baseOffset + match.index;
    const end = start + raw.length;
    // 音名标记可以贴在拼音词尾：ni3[C4]。先切下来，否则整词解析失败。
    const m = sf.noteMarks ? /^(.*?)((?:\[[^\]\n]{1,24}\])+)$/.exec(raw) : null;
    if (m && !m[1]) {
      // 整个词只有标记（例如标记前多打了个空格），没有音节可钉
      readMarks(m[2], sf);
      sf.warnings.push('Note mark "' + raw + '" has no audible character before it');
      continue;
    }
    const tok = m ? m[1] : raw;
    const notes = m ? readMarks(m[2], sf) : [];
    const syl = pinyinSyllable(tok);
    if (syl) {
      attachNotes(syl, notes);
      syl.wordId = sf.word++;
      syl.srcStart = start;
      syl.srcEnd = m && m[1] ? start + m[1].length : end;
      out.push(syl);
    } else {
      sf.warnings.push('Pinyin "' + tok + '" could not be parsed; reading it as plain text');
      // raw 里还带着音名，交给文本前端自己挂到音节上
      for (const fallback of textSyllables(raw, sf, start)) out.push(fallback);
    }
  }
  return out;
}

function syllablesOf(text, sf, baseOffset = 0) {
  return sf.mode === 'pinyin' ? pinyinClause(text, sf, baseOffset) : textSyllables(text, sf, baseOffset);
}

// —— 韵律：时间轴、音高、停顿与 cues ——

function terminalAt(kind, p, c) {
  switch (kind) {
    case 'question':
      return lerp(-1, c.question, p);
    case 'exclaim':
      return c.exclaim * (1 - 0.35 * p);
    case 'ellipsis':
      return lerp(-0.5, c.ellipsis, p);
    case 'comma':
      return c.comma * p;
    default:
      return c.statement * p;
  }
}

/** 曲线采样：分段线性，首点前取首点、末点后取末点（FR-18）。 */
function sampleCurve(curve, p) {
  if (!Array.isArray(curve) || !curve.length) return 0;
  if (p <= curve[0][0]) return curve[0][1];
  const last = curve[curve.length - 1];
  if (p >= last[0]) return last[1];
  for (let i = 1; i < curve.length; i += 1) {
    const [p1, v1] = curve[i];
    if (p > p1) continue;
    const [p0, v0] = curve[i - 1];
    return v0 + (v1 - v0) * ((p - p0) / (p1 - p0 || 1));
  }
  return last[1];
}

/**
 * 曲线归一化：过滤非有限值 → 钳制进度到 [0,1] → 稳定排序（同一进度保留后者）。
 * 非数组、元素不是二元组、含非有限值都抛 BEEP_PITCH；空结果返回 null。
 */
function normalizeCurve(value, label) {
  if (value == null) return null;
  if (!Array.isArray(value)) {
    throw error('BEEP_PITCH', label + ' must be an array of [progress, semitones] pairs');
  }
  const points = [];
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2 || !isNum(point[0]) || !isNum(point[1])) {
      throw error('BEEP_PITCH', label + ' has a point that is not [progress, semitones] with finite numbers');
    }
    points.push([clamp(point[0], 0, 1), point[1]]);
  }
  if (!points.length) return null;
  points.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const point of points) {
    if (out.length && Math.abs(out[out.length - 1][0] - point[0]) <= 1e-12) out[out.length - 1] = point;
    else out.push(point);
  }
  return out;
}

/** v1 的等分音高锚点 → 等距曲线。 */
function curveFromAnchors(anchors) {
  const list = Array.isArray(anchors) ? anchors.filter(isNum) : [];
  if (!list.length) return [[0, 0]];
  if (list.length === 1) return [[0, list[0]]];
  return list.map((value, i) => [i / (list.length - 1), value]);
}

/** 取一个事件在音节内进度 p 处的相对音高：有曲线用曲线，否则回退等分锚点。 */
function pitchAt(ev, p) {
  if (Array.isArray(ev?.pitchCurve) && ev.pitchCurve.length) return sampleCurve(ev.pitchCurve, p);
  return sampleAnchors(ev?.pitch, p);
}

/** 把音节排上时间轴，算出音高、停顿、休止和口型 cues。 */
function buildPlan(sentences, src, sf, opts) {
  const tempo = clamp(opts.tempo ?? 7, 1, 30);
  const base = 1 / tempo;
  const pauseScale = clamp(opts.pauseScale ?? 1, 0.2, 3);
  const maxDuration = opts.maxDuration ?? 600;
  const c = opts.contours;
  // 音名按这个 register 换算成相对半音；speak() 会填成声线自己的 register
  const register = isNum(opts.register) ? opts.register : VOICES.reso.register;
  const automation = sf.automation;
  const events = [];
  const cues = [];
  let notesUsed = false;
  let t = 0.06;
  let truncated = false;

  // 休止可以落在 maxDuration 中间：截到上限为止，事件本身仍然完整（E-16）
  const pushRest = (beats) => {
    const hold = base * beats;
    if (t + hold > maxDuration) {
      const clipped = maxDuration - t;
      if (clipped > 0) {
        events.push({kind: 'rest', t0: t, t1: maxDuration, beats: clipped / base});
        t = maxDuration;
      }
      truncated = true;
      return;
    }
    events.push({kind: 'rest', t0: t, t1: t + hold, beats});
    t += hold;
  };

  let si = 0;
  outer:
  for (const sentence of sentences) {
    // maxDuration 0 表示不留任何时间：直接得到空乐谱。
    if (maxDuration <= 0) {
      truncated = true;
      break;
    }
    const total = sentence.clauses.reduce((n, cl) => n + cl.syllables.length, 0);
    if (!total) continue;
    let done = 0;
    for (let ci = 0; ci < sentence.clauses.length; ci += 1) {
      const clause = sentence.clauses[ci];
      const n = clause.syllables.length;
      const lastClause = ci === sentence.clauses.length - 1;
      if (!n) continue;
      // 促音占位项不发声，句尾/小句尾要落在最后一个真音节上
      const lastReal = clause.syllables.reduce((last, s, i) => (s.pause ? last : i), -1);
      for (let k = 0; k < n; k += 1) {
        const syl = clause.syllables[k];
        if (syl.pause) {
          // 促音与 ・ 都占一整拍；absorbed 告诉渲染器把这一拍并入下一辅音
          const hold = base * (syl.moras ?? 1);
          events.push({
            kind: 'pause',
            t0: t,
            t1: t + hold,
            reason: syl.text,
            after: 'mora',
            ...(syl.absorbed === true ? {absorbed: true} : {}),
            ...(syl.srcStart != null ? {srcStart: syl.srcStart, srcEnd: syl.srcEnd} : {}),
          });
          t += hold;
          if (t > maxDuration) {
            truncated = true;
            break outer;
          }
          continue;
        }
        const clauseLast = k === lastReal;
        const sentenceLast = lastClause && clauseLast;
        // 前置休止：写在串首的 [R:1]
        if (syl.restBefore) {
          pushRest(syl.restBefore);
          if (t > maxDuration) {
            truncated = true;
            break outer;
          }
        }
        const pos = (done + k + 0.5) / total;
        const accent = syl.stress ? c.accent
          : (k === n - 2 && n >= 2 && syl.kind === 'cjk') ? c.cjkAccent : 0;
        const shape = syl.tone !== null && syl.tone !== undefined ? TONE_SHAPES[syl.tone] ?? [0, 0] : [0, 0];
        const termKind = sentenceLast ? sentence.kind : clauseLast ? 'comma' : null;
        const decl = lerp(c.decline[0], c.decline[1], pos);
        // 手动音高：写了音名就整段替换——声调轮廓、句尾起伏都不再叠加，
        // 用户写了 C4 就该听到 C4。没写音名的音节照旧算语调。
        const manual = syl.notes?.length ? syl.notes.map((midi) => midi - register) : null;
        if (manual) notesUsed = true;
        const pitch = manual ?? shape.map((value, i) => {
          const p = shape.length === 1 ? 0 : i / (shape.length - 1);
          return value * (syl.toneScale ?? 1) + decl + accent + (termKind ? terminalAt(termKind, p, c) : 0);
        });
        // 日语是等モーラ节奏：普通拍几乎一样长，只有小句/句尾稍微拖一点
        const factor = syl.kind === 'kana'
          ? (sentenceLast ? 1.4 : clauseLast ? 1.08 : 0.85)
          : (sentenceLast ? 1.55 : clauseLast ? 1.35 : syl.stress ? 0.92 : 0.78);
        // 音名写成 [C4:2] 时以拍为单位指定长度；[C4:2:0.6] 再给一个力度倍率。
        const dur = Math.max(0.03, base * (syl.noteBeats ?? factor * (syl.tone === 3 ? 1.08 : 1) * (syl.moras ?? 1)));
        const amp = (sentence.kind === 'exclaim' ? 1.22 : sentence.kind === 'ellipsis' ? 0.86 : 1)
          * (syl.noteGain ?? 1);
        // tie / glide 记在事件上；没有前一事件时由 render 忽略（E-23）
        const tied = syl.tie === true;
        const glide = isNum(syl.glide) ? syl.glide : 0;
        const event = {
          kind: 'syl',
          t0: t,
          t1: t + dur,
          text: syl.text,
          wordId: syl.wordId,
          phonemes: syl.phonemes,
          onset: {...syl.onset},
          coda: syl.coda,
          vowels: syl.vowels.slice(),
          pitch,
          amp,
          stress: syl.stress ? 1 : 0,
          tone: syl.tone,
          jitter: syl.jitter,
          kindOf: syl.kind,
          ...(tied ? {tie: true} : {}),
          ...(glide ? {glide} : {}),
          ...(manual ? {notes: syl.notes.slice()} : {}),
          ...(syl.srcStart != null ? {srcStart: syl.srcStart, srcEnd: syl.srcEnd} : {}),
          ...(syl.kind === 'kana' ? {moras: syl.moras, nasalOnly: syl.nasalOnly} : {}),
          phraseId: si,
          terminal: sentenceLast,
          finalSyl: clauseLast,
        };
        let cuePitch = pitch[0];
        if (automation) {
          // 调用时机：这个音节的韵律（pitch 锚点、t0/t1、cue）都算好之后（FR-19）
          const result = automation({
            index: cues.length,
            text: syl.text,
            vowel: syl.vowels[0],
            kindOf: syl.kind,
            syllable: event,
            terminal: sentenceLast,
            finalSyl: clauseLast,
          });
          if (result != null) {
            const curve = normalizeCurve(result, 'pitchAutomation');
            if (!curve) throw error('BEEP_PITCH', 'pitchAutomation returned an empty curve');
            event.pitchCurve = curve;
            cuePitch = curve[0][1];
          }
        }
        events.push(event);
        cues.push({
          i: cues.length,
          text: syl.text,
          t0: event.t0,
          t1: event.t1,
          pitch: cuePitch,
          ...(event.pitchCurve ? {curve: event.pitchCurve.map((point) => [point[0], point[1]])} : {}),
          ...(manual ? {note: noteName(syl.notes[0])} : {}),
          vowel: syl.vowels[0],
          onset: syl.onset.type,
          stress: syl.stress ? 1 : 0,
          tone: syl.tone,
          ...(syl.srcStart != null ? {srcStart: syl.srcStart, srcEnd: syl.srcEnd} : {}),
          mouth: mouthOf(syl.vowels[0]),
        });
        t = event.t1;
        if (syl.restAfter) pushRest(syl.restAfter);
        const next = clause.syllables[k + 1];
        if (next) {
          const cjkRun = syl.kind === 'cjk' && next.kind === 'cjk';
          // 连音不插缝：下一个音节要和这一拍首尾相接
          if (next.tie !== true) t += base * (cjkRun || next.wordId === syl.wordId ? 0.15 : 0.22);
        }
        if (t > maxDuration) {
          truncated = true;
          break outer;
        }
      }
      const mark = lastClause ? sentence.end : clause.mark;
      const pause = pauseFor(mark) * pauseScale;
      if (pause > 0) {
        events.push({kind: 'pause', t0: t, t1: t + pause, reason: mark, after: lastClause ? 'terminal' : 'clause'});
        t += pause;
      }
      if (t > maxDuration) {
        truncated = true;
        break outer;
      }
      done += n;
    }
    si += 1;
  }

  return {
    version: PLAN_VERSION,
    text: src,
    mode: sf.outputMode ?? sf.mode,
    language: sf.language,
    granularity: sf.granularity ?? 'syllable',
    tempo,
    ...(notesUsed ? {register} : {}),
    events,
    cues,
    duration: events.length ? t : 0,
    truncated,
    warnings: [...new Set(sf.warnings)],
  };
}

/**
 * 分析文本，得到一份与音色无关的「乐谱」。
 * @param {string} text
 * @param {object} [opts] tempo / mode / noteMarks / register / language / readNumbers /
 *   readAcronyms / pauseScale / maxDuration / targetDuration / granularity / contours /
 *   kana / particles / singing / pitchAutomation
 */
export function analyze(text, opts = {}) {
  for (const key of ['tempo', 'pauseScale', 'maxDuration', 'targetDuration']) {
    const value = opts[key];
    if (value == null) continue;
    if (!isNum(value) || ((key === 'maxDuration' || key === 'targetDuration') && value < 0)) {
      throw error('BEEP_OPTION', key + ' must be a non-negative finite number');
    }
  }
  if (opts.targetDuration != null && opts.targetDuration <= 0) {
    throw error('BEEP_OPTION', 'targetDuration must be greater than 0');
  }
  const granularity = opts.granularity ?? 'syllable';
  if (granularity !== 'syllable' && granularity !== 'char') {
    throw error('BEEP_OPTION', 'granularity must be \'syllable\' or \'char\' (got "' + granularity + '")');
  }
  const contours = resolveContours(opts.contours);
  const noteMarks = opts.noteMarks ?? 'off';
  if (noteMarks !== 'off' && noteMarks !== 'auto') {
    throw error('BEEP_OPTION', 'noteMarks must be \'off\' or \'auto\' (got "' + noteMarks + '")');
  }
  if (opts.register !== undefined && (!isNum(opts.register) || opts.register < 0 || opts.register > 127)) {
    throw error('BEEP_OPTION', 'register must be a MIDI note between 0 and 127 (got ' + opts.register + ')');
  }
  const kana = opts.kana ?? 'natural';
  if (kana !== 'natural' && kana !== 'plain') {
    throw error('BEEP_OPTION', 'kana must be \'natural\' or \'plain\' (got "' + kana + '")');
  }
  const particles = opts.particles ?? 'auto';
  if (particles !== 'auto' && particles !== 'off') {
    throw error('BEEP_OPTION', 'particles must be \'auto\' or \'off\' (got "' + particles + '")');
  }
  const automation = opts.pitchAutomation ?? null;
  if (automation !== null && typeof automation !== 'function') {
    throw error('BEEP_OPTION', 'pitchAutomation must be a function or omitted');
  }
  const src = normalize(text, noteMarks === 'auto');
  const language = opts.language && opts.language !== 'auto' ? opts.language : detectLanguage(src);
  const mode = opts.mode && opts.mode !== 'auto' ? opts.mode : (looksLikePinyin(src) ? 'pinyin' : 'text');
  if (mode !== 'text' && mode !== 'pinyin') {
    throw error('BEEP_OPTION', 'mode must be \'text\' or \'pinyin\' (got "' + mode + '")');
  }
  const sf = {
    mode,
    outputMode: opts.scoreMode ? 'score' : mode,
    language,
    noteMarks: noteMarks === 'auto',
    kana,
    particles,
    singing: opts.singing === true,
    automation,
    readNumbers: opts.readNumbers !== false,
    readAcronyms: opts.readAcronyms !== false,
    granularity,
    warnings: [],
    word: 0,
  };

  // 按句展开：达到时长上限后不再分析后续句子；当前句保留完整韵律。
  function* sentences() {
    for (const s of segment(src)) {
      const clauses = s.clauses.map((cl) => {
        const syllables = syllablesOf(cl.text, sf, cl.start ?? 0);
        // 一整个小句一起落音素：撥音同化与促音吸收都要往后看
        finalizeClause(syllables, sf);
        return {mark: cl.mark, syllables};
      });
      // 只有促音占位、没有真音节的小句不出声
      if (clauses.some((cl) => cl.syllables.some((syl) => !syl.pause))) {
        yield {kind: s.kind, end: s.end, clauses};
      }
    }
  }
  // 超过 maxDuration 就在分析阶段停下；targetDuration 再把整条时间轴缩放到精确时长。
  const plan = buildPlan(sentences(), src, sf, {...opts, maxDuration: opts.maxDuration ?? 600, contours});
  if (isNum(opts.targetDuration) && opts.targetDuration > 0 && plan.duration > 0) {
    rescalePlan(plan, opts.targetDuration / plan.duration);
  }
  return plan;
}

// —— 乐谱：sing(score) ——

const SCORE_KEYS = new Set(['text', 'note', 'notes', 'beats', 'gain', 'glide', 'tie', 'curve', 'rest']);

function checkBeats(value, index, field) {
  if (!isNum(value) || !(value > 0) || value > MAX_BEATS) {
    throw error('BEEP_SCORE', 'score[' + index + '].' + field + ' must be a number of beats in (0, ' + MAX_BEATS + ']');
  }
  return value;
}

/** 没有歌词的音符：唱一个 a。 */
function bareSyllable() {
  const onset = gestureOf('none');
  return {
    text: '',
    vowels: ['a'],
    onset,
    phonemes: phonemesOf(onset, 'a'),
    coda: null,
    tone: null,
    toneScale: 1,
    stress: 0,
    jitter: 0,
    kind: 'other',
    moras: 1,
  };
}

/**
 * 音符数组 → Plan v2（FR-15、FR-16）。
 * 时间轴从 0.06 s 开始，不叠加小句下倾/句末轮廓；多モーラ歌词按モーラ数均分时值。
 */
function buildScorePlan(score, opts, register, tempo) {
  if (!Array.isArray(score)) throw error('BEEP_SCORE', 'sing() needs an array of score items or a string');
  const base = 1 / tempo;
  const maxDuration = opts.maxDuration ?? 600;
  const automation = opts.pitchAutomation ?? null;
  if (automation !== null && typeof automation !== 'function') {
    throw error('BEEP_OPTION', 'pitchAutomation must be a function or omitted');
  }
  const sf = {
    mode: 'text',
    outputMode: 'score',
    language: 'ja',
    noteMarks: true,
    kana: opts.kana ?? 'natural',
    particles: opts.particles ?? 'auto',
    singing: true,
    automation: null,
    readNumbers: false,
    readAcronyms: false,
    granularity: 'syllable',
    warnings: [],
    word: 0,
  };
  const events = [];
  const cues = [];
  let t = 0.06;
  let truncated = false;
  let text = '';
  let notesUsed = false;
  let lastSyl = null;

  for (let index = 0; index < score.length; index += 1) {
    const item = score[index];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw error('BEEP_SCORE', 'score[' + index + '] must be an object');
    }
    for (const key of Object.keys(item)) {
      if (!SCORE_KEYS.has(key)) {
        throw error('BEEP_SCORE', 'score[' + index + '] has an unknown field "' + key + '"');
      }
    }
    if ('rest' in item) {
      if (Object.keys(item).length !== 1) {
        throw error('BEEP_SCORE', 'score[' + index + '] is a rest; it cannot carry text, notes or a pitch');
      }
      const beats = checkBeats(item.rest, index, 'rest');
      const hold = beats * base;
      if (t + hold > maxDuration) {
        // 截断落在休符中间：截到上限为止，事件仍然完整（E-16）
        const clipped = maxDuration - t;
        if (clipped > 0) events.push({kind: 'rest', t0: t, t1: maxDuration, beats: clipped / base});
        t = Math.max(t, maxDuration);
        truncated = true;
        break;
      }
      events.push({kind: 'rest', t0: t, t1: t + hold, beats});
      t += hold;
      continue;
    }
    const hasNote = 'note' in item;
    const hasNotes = 'notes' in item;
    if (hasNote && hasNotes) {
      throw error('BEEP_SCORE', 'score[' + index + '] has both "note" and "notes"; pick one');
    }
    if (!hasNote && !hasNotes) {
      throw error('BEEP_SCORE', 'score[' + index + '] needs a "note" or "notes" pitch');
    }
    let pitches;
    if (hasNote) {
      const midi = typeof item.note === 'string' ? parseNoteName(item.note) : null;
      if (midi === null) {
        throw error('BEEP_SCORE', 'score[' + index + '].note is not a note name such as "C4"');
      }
      pitches = [midi];
    } else {
      if (!Array.isArray(item.notes) || !item.notes.length) {
        throw error('BEEP_SCORE', 'score[' + index + '].notes must be a non-empty array of note names');
      }
      pitches = item.notes.map((name) => {
        const midi = typeof name === 'string' ? parseNoteName(name) : null;
        if (midi === null) {
          throw error('BEEP_SCORE', 'score[' + index + '].notes contains a value that is not a note name');
        }
        return midi;
      });
    }
    const beats = 'beats' in item ? checkBeats(item.beats, index, 'beats') : 1;
    const gain = 'gain' in item ? item.gain : 1;
    if (!isNum(gain) || gain < 0) {
      throw error('BEEP_SCORE', 'score[' + index + '].gain must be a non-negative number');
    }
    if ('glide' in item && typeof item.glide !== 'boolean' && !isNum(item.glide)) {
      throw error('BEEP_SCORE', 'score[' + index + '].glide must be true/false or a number of seconds');
    }
    if ('tie' in item && typeof item.tie !== 'boolean') {
      throw error('BEEP_SCORE', 'score[' + index + '].tie must be true or false');
    }
    const curve = 'curve' in item ? normalizeCurve(item.curve, 'score[' + index + '].curve') : null;
    const lyric = 'text' in item && item.text != null ? String(item.text) : '';
    text += lyric;
    // 促音 / ・ 留在 units 里占一拍，由后一辅音吸收（与 speak() 同一套规则）；
    // 拍数按「有一拍的单元」均分，所以 がっこう 的 4 拍是 が / っ / こ / う。
    let units = [];
    if (lyric) {
      const list = textSyllables(lyric, sf);
      finalizeClause(list, sf);
      units = list;
    }
    if (!units.some((syl) => !syl.pause)) units = [bareSyllable()];
    const step = (beats * base) / units.length;
    const lastReal = units.reduce((last, syl, i) => (syl.pause ? last : i), -1);
    const glideSec = item.glide === true ? DEFAULT_GLIDE : isNum(item.glide) ? Math.max(0, item.glide) : 0;
    const tied = item.tie === true && lastSyl !== null && Math.abs(t - lastSyl.t1) < 1e-9;
    for (let j = 0; j < units.length; j += 1) {
      const syl = units[j];
      const t0 = t + j * step;
      if (syl.pause) {
        events.push({
          kind: 'pause',
          t0,
          t1: t0 + step,
          reason: syl.text,
          after: 'mora',
          ...(syl.absorbed === true ? {absorbed: true} : {}),
        });
        continue;
      }
      const event = {
        kind: 'syl',
        t0,
        t1: t0 + step,
        text: syl.text,
        wordId: index,
        phonemes: syl.phonemes,
        onset: {...syl.onset},
        coda: syl.coda,
        vowels: syl.vowels.slice(),
        pitch: pitches.map((midi) => midi - register),
        ...(curve ? {pitchCurve: curve} : {}),
        ...(j === 0 && glideSec ? {glide: glideSec} : {}),
        ...(j === 0 && tied ? {tie: true} : {}),
        // amp / gain 在渲染期乘上声线增益；stress 恒为 0（不叠加重音抬升）
        amp: gain,
        stress: 0,
        tone: null,
        jitter: syl.jitter ?? 0,
        kindOf: syl.kind,
        phraseId: index,
        terminal: false,
        finalSyl: j === lastReal,
        ...(syl.kind === 'kana' ? {moras: syl.moras, nasalOnly: syl.nasalOnly} : {}),
        notes: pitches.slice(),
      };
      // 乐谱里写死的 curve 优先；没写时再问 pitchAutomation（与 speak() 同一套回调）。
      let cuePitch = event.pitchCurve ? event.pitchCurve[0][1] : event.pitch[0];
      if (automation && !curve) {
        const result = automation({
          index: cues.length,
          text: syl.text,
          vowel: syl.vowels[0],
          kindOf: syl.kind,
          syllable: event,
          terminal: false,
          finalSyl: j === lastReal,
        });
        if (result != null) {
          const auto = normalizeCurve(result, 'pitchAutomation');
          if (!auto) throw error('BEEP_PITCH', 'pitchAutomation returned an empty curve');
          event.pitchCurve = auto;
          cuePitch = auto[0][1];
        }
      }
      events.push(event);
      cues.push({
        i: cues.length,
        text: syl.text,
        t0,
        t1: t0 + step,
        pitch: cuePitch,
        ...(event.pitchCurve ? {curve: event.pitchCurve.map((point) => [point[0], point[1]])} : {}),
        note: noteName(pitches[0]),
        vowel: syl.vowels[0],
        onset: syl.onset.type,
        stress: 0,
        tone: null,
        mouth: mouthOf(syl.vowels[0]),
      });
      lastSyl = event;
      notesUsed = true;
    }
    t += beats * base;
    if (t > maxDuration) {
      truncated = true;
      break;
    }
  }

  return {
    version: PLAN_VERSION,
    text,
    mode: 'score',
    language: detectLanguage(text),
    granularity: 'syllable',
    tempo,
    ...(notesUsed ? {register} : {}),
    events,
    cues,
    duration: events.length ? t : 0,
    truncated,
    warnings: [...new Set(sf.warnings)],
  };
}

/**
 * 唱一段乐谱：音符数组，或直接给文本（等价于 speak(text, {noteMarks:'auto', singing:true})）。
 * 返回与 speak() 同形的 {samples, sampleRate, duration, cues, plan}（FR-15）。
 */
export function sing(score, opts = {}) {
  const voice = resolveVoice(opts.voice);
  const register = opts.register ?? voice.register;
  const tempo = clamp(opts.tempo ?? voice.tempo, 1, 30);
  const plan = typeof score === 'string'
    ? analyze(score, {
      ...opts,
      register,
      tempo,
      noteMarks: 'auto',
      singing: true,
      scoreMode: true,
    })
    : buildScorePlan(score, opts, register, tempo);
  const out = render(plan, {...opts, voice, register});
  return {...out, plan};
}

/** 把整条时间轴按比例缩放，音高不变；用于 targetDuration。 */
function rescalePlan(plan, factor) {
  if (!(factor > 0) || !Number.isFinite(factor) || factor === 1) return plan;
  for (const ev of plan.events) {
    ev.t0 *= factor;
    ev.t1 *= factor;
  }
  for (const cue of plan.cues) {
    cue.t0 *= factor;
    cue.t1 *= factor;
  }
  plan.duration *= factor;
  plan.tempo /= factor;
  return plan;
}

// ─────────────────────────── 8. Plan v2 与兼容层 ───────────────────────────

/**
 * 读取一份 plan：v2 直接校验，v1 升级成 v2，其他版本明确拒绝（FR-20、FR-21）。
 * 缺 version 或结构不成形按 BEEP_PLAN 处理，只有「写明了但不认识」的版本才是 BEEP_PLAN_VERSION。
 */
function normalizePlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw error('BEEP_PLAN', 'Invalid plan: expected an object produced by analyze()');
  }
  if (plan.version === PLAN_VERSION) return validateV2(plan);
  if (plan.version === 1) return upgradeV1(plan);
  if (!isNum(plan.version)) throw error('BEEP_PLAN', 'Invalid plan: missing "version"');
  throw error('BEEP_PLAN_VERSION', 'Unsupported plan version ' + plan.version + '; this build reads 1 and 2');
}

function validateV2(plan) {
  if (!Array.isArray(plan.events)) throw error('BEEP_PLAN', 'plan.events must be an array');
  if (!isNum(plan.duration) || plan.duration < 0) {
    throw error('BEEP_PLAN', 'plan.duration must be a non-negative number');
  }
  if (!isNum(plan.tempo) || plan.tempo <= 0) throw error('BEEP_PLAN', 'plan.tempo must be a positive number');
  let prev = -Infinity;
  for (const ev of plan.events) {
    if (!ev || typeof ev !== 'object') throw error('BEEP_PLAN', 'plan.events contains a non-object');
    if (!isNum(ev.t0) || !isNum(ev.t1) || ev.t1 < ev.t0) {
      throw error('BEEP_PLAN', 'plan.events contains an invalid time range');
    }
    if (ev.t0 < prev - 1e-9) throw error('BEEP_PLAN', 'plan.events must be sorted by t0');
    prev = ev.t0;
    if (ev.kind === 'syl' && ev.pitchCurve != null) {
      const curve = normalizeCurve(ev.pitchCurve, 'plan.events[].pitchCurve');
      if (curve) ev.pitchCurve = curve;
      else delete ev.pitchCurve;
    }
  }
  return plan;
}

/** v1 的 onset 类型映射到 v2 枚举：liquid 落到 glide。 */
const V1_ONSET_TYPES = Object.freeze({
  none: 'none', stop: 'stop', fric: 'fric', nasal: 'nasal', liquid: 'glide',
});

function upgradeOnset(onset) {
  const src = onset && typeof onset === 'object' ? onset : {type: 'none'};
  const mapped = V1_ONSET_TYPES[src.type] ?? 'none';
  return {...src, type: mapped};
}

/** 升级一个事件：onset 映射、pitch 锚点转曲线、缺 phonemes 时合成、未知字段原样保留。 */
function upgradeEvent(ev) {
  if (!ev || typeof ev !== 'object') return ev;
  if (ev.kind === 'syl') {
    const onset = upgradeOnset(ev.onset);
    return {
      ...ev,
      onset,
      ...(ev.phonemes ? {} : {phonemes: phonemesOf(onset, ev.vowels?.[0] ?? 'a')}),
      ...(ev.pitchCurve ? {} : {pitchCurve: curveFromAnchors(ev.pitch)}),
    };
  }
  if (ev.kind === 'pause') {
    return {...ev, after: ev.after ?? 'mora', ...(ev.absorbed === undefined ? {absorbed: false} : {})};
  }
  return ev;
}

/** v1 → v2：升级事件但不丢未知字段（C-8）。 */
function upgradeV1(plan) {
  if (!Array.isArray(plan.events)) throw error('BEEP_PLAN', 'plan.events must be an array');
  if (!isNum(plan.duration) || plan.duration < 0) {
    throw error('BEEP_PLAN', 'plan.duration must be a non-negative number');
  }
  const upgraded = {...plan, version: PLAN_VERSION, events: plan.events.map(upgradeEvent)};
  if (!isNum(upgraded.tempo) || upgraded.tempo <= 0) upgraded.tempo = 1;
  return validateV2(upgraded);
}

// ─────────────────────────── 9. DSP ───────────────────────────

/** 抗混叠锯齿：polyBLEP 两个跳变点各补一段二次曲线。 */
function sawAt(ph, dt) {
  let v = 2 * ph - 1;
  if (ph < dt) {
    const t = ph / dt;
    v -= t + t - t * t - 1;
  } else if (ph > 1 - dt) {
    const t = (ph - 1) / dt;
    v -= t * t + t + t + 1;
  }
  return v;
}

/** 声源：锯齿波，或用两条锯齿相减得到的脉冲波。相位在闭包里连续，滑音不炸。 */
function makeSource(kind, sr, width) {
  const w = clamp(width, 0.05, 0.95);
  let ph = 0;
  return (f) => {
    const dt = f / sr;
    ph += dt;
    if (ph >= 1) ph -= 1;
    if (kind !== 'pulse') return sawAt(ph, dt);
    const shifted = ph + 1 - w;
    return 0.5 * (sawAt(ph, dt) - sawAt(shifted >= 1 ? shifted - 1 : shifted, dt));
  };
}

function makeOnePole(sr, fc) {
  const k = 1 - Math.exp((-TAU * clamp(fc, 20, sr * 0.45)) / sr);
  let y = 0;
  return (x) => {
    y += (x - y) * k;
    return y;
  };
}

/** TPT 状态变量滤波器，取带通输出；任意采样率都稳。 */
function makeSvf(sr) {
  let ic1 = 0;
  let ic2 = 0;
  let a1 = 0;
  let a2 = 0;
  let a3 = 0;
  return {
    set(fc, q) {
      const g = Math.tan((Math.PI * clamp(fc, 10, sr * 0.45)) / sr);
      const k = 1 / Math.max(0.1, q);
      a1 = 1 / (1 + g * (g + k));
      a2 = g * a1;
      a3 = g * a2;
    },
    bp(x) {
      const v3 = x - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;
      return v1;
    },
  };
}

function onsetLead(onset) {
  if (isNum(onset.lead)) return onset.lead;
  switch (onset.type) {
    case 'stop': return 0.03;
    case 'fric': return 0.05;
    case 'nasal': return 0.032;
    case 'liquid': return 0.036;
    default: return 0;
  }
}

/** 在音节内部按进度取出三个共振峰目标（写入 out）。 */
function vowelTargets(ev, p, table, out) {
  const list = Array.isArray(ev.vowels) && ev.vowels.length ? ev.vowels : ['a'];
  if (list.length === 1) {
    const f = table[list[0]] ?? table.a;
    out[0] = f[0];
    out[1] = f[1];
    out[2] = f[2];
    return;
  }
  const reach = list.length >= 3 ? 0.85 : 0.6;
  const q = clamp(p / reach, 0, 1) * (list.length - 1);
  const i0 = Math.min(list.length - 2, Math.floor(q));
  const w = q - i0;
  const A = table[list[i0]] ?? table.a;
  const B = table[list[i0 + 1]] ?? table.a;
  for (let k = 0; k < 3; k += 1) out[k] = lerp(A[k], B[k], w);
}

/** 三个锚点之间线性插值；锚点越少曲线越简单。 */
function sampleAnchors(anchors, p) {
  const a = Array.isArray(anchors) && anchors.length ? anchors : [0];
  if (a.length === 1) return a[0];
  const x = clamp(p, 0, 1) * (a.length - 1);
  const i = Math.min(a.length - 2, Math.floor(x));
  return lerp(a[i], a[i + 1], x - i);
}

function addReverb(buf, sr, mix) {
  const combs = [29.7, 37.1, 41.1, 43.7].map((ms) => ({
    buf: new Float32Array(Math.max(1, Math.round((ms / 1000) * sr))),
    i: 0,
    fb: 0.78,
  }));
  const aps = [5, 1.7].map((ms) => ({
    buf: new Float32Array(Math.max(1, Math.round((ms / 1000) * sr))),
    i: 0,
    g: 0.7,
  }));
  for (let n = 0; n < buf.length; n += 1) {
    const x = buf[n];
    let wet = 0;
    for (const c of combs) {
      const y = c.buf[c.i];
      c.buf[c.i] = x + y * c.fb;
      c.i = (c.i + 1) % c.buf.length;
      wet += y;
    }
    wet *= 0.25;
    for (const a of aps) {
      const y = a.buf[a.i];
      const v = -a.g * wet + y;
      a.buf[a.i] = wet + a.g * v;
      a.i = (a.i + 1) % a.buf.length;
      wet = v;
    }
    buf[n] = x * (1 - mix * 0.6) + wet * mix * 0.6;
  }
}

function dcBlock(buf) {
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const x = buf[i];
    const y = x - x1 + 0.995 * y1;
    x1 = x;
    y1 = y;
    buf[i] = y;
  }
}

/** normalize 选项 → 目标峰值；false 表示不处理。 */
function resolveNormalize(value) {
  if (value == null || value === false) return 0;
  if (value === true) return 0.98;
  const target = Number(value);
  if (!(Number.isFinite(target) && target > 0 && target <= 1)) {
    throw error('BEEP_NORMALIZE', 'normalize must be false, true, or a number in (0, 1]');
  }
  return target;
}

/** 前一个有声事件的末尾音高；中间隔着休止/促音就不滑音。 */
function lastPitchOf(events, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev.kind === 'syl') return pitchAt(ev, 1);
    if (ev.kind === 'pause' || ev.kind === 'rest') return null;
  }
  return null;
}

// —— 自然声线（model: 'natural' / source: 'lf'）的声学工具 ——
// 与 classic 路径隔离：只在自然路径启用，旧声线保持逐采样兼容。

function naturalForm(vowel, voice, out) {
  const table = NATURAL_VOWELS[vowel] ?? NATURAL_VOWELS.a;
  const over = voice.vowels?.[vowel];
  for (let k = 0; k < 5; k += 1) {
    out.f[k] = Array.isArray(over) && k < over.length ? over[k] : table.f[k];
    out.b[k] = table.b[k];
  }
  return out;
}

function copyNaturalForm(dst, src) {
  for (let k = 0; k < 5; k += 1) {
    dst.f[k] = src.f[k];
    dst.b[k] = src.b[k];
  }
}

function blendNaturalForm(dst, a, b, w) {
  for (let k = 0; k < 5; k += 1) {
    dst.f[k] = lerp(a.f[k], b.f[k], w);
    dst.b[k] = lerp(a.b[k], b.b[k], w);
  }
}

/** ev.vowels 可能有多于一个元音（拼音/滑音），按进度在共振峰目标间插值。 */
function naturalVowelAt(forms, p, out) {
  if (forms.length === 1) return copyNaturalForm(out, forms[0]);
  const reach = forms.length >= 3 ? 0.85 : 0.6;
  const q = clamp(p / reach, 0, 1) * (forms.length - 1);
  const i0 = Math.min(forms.length - 2, Math.floor(q));
  const w = q - i0;
  const a = forms[i0];
  const b = forms[i0 + 1];
  for (let k = 0; k < 5; k += 1) {
    out.f[k] = lerp(a.f[k], b.f[k], w);
    out.b[k] = lerp(a.b[k], b.b[k], w);
  }
  return out;
}

/** 辅音起始的共振峰目标（locus / 鼻音 / 半元音）；返回类别或 null。 */
function naturalConsonantTarget(onset, vowelForm, out) {
  const vf = vowelForm.f;
  const vb = vowelForm.b;
  if (onset.type === 'nasal') {
    const n = Array.isArray(onset.nasal) ? onset.nasal : [280, 1200, 2400];
    out.f[0] = n[0];
    out.f[1] = n[1];
    out.f[2] = n[2];
    out.f[3] = vf[3];
    out.f[4] = vf[4];
    out.b[0] = vb[0] * 1.45;
    out.b[1] = vb[1] * 1.45;
    out.b[2] = vb[2] * 1.4;
    out.b[3] = vb[3];
    out.b[4] = vb[4];
    return 'nasal';
  }
  const cd = onset.symbol ? (CONSONANTS[onset.symbol] ?? CONSONANT_ALIASES[onset.symbol]) : null;
  if (Array.isArray(cd?.glideF)) {
    out.f[0] = cd.glideF[0];
    out.f[1] = cd.glideF[1];
    out.f[2] = cd.glideF[2];
    out.f[3] = vf[3];
    out.f[4] = vf[4];
    for (let k = 0; k < 5; k += 1) out.b[k] = vb[k];
    return 'glide';
  }
  if (Array.isArray(onset.locus)) {
    out.f[0] = Math.min(vf[0], 420);
    out.f[1] = onset.locus[0];
    out.f[2] = onset.locus[1];
    out.f[3] = vf[3];
    out.f[4] = vf[4];
    for (let k = 0; k < 5; k += 1) out.b[k] = vb[k];
    out.b[0] = vb[0] * 1.15;
    return 'locus';
  }
  copyNaturalForm(out, vowelForm);
  return null;
}

/**
 * 声门脉冲源：开相上升 / 闭相下降的二次流量脉冲，返回其对相位的导数。
 * 与平滑的 Rosenberg 导数不同，开相起点和声门闭合点保留导数跳变，
 * 频谱约以 -6 dB/oct 衰减，能有效激励 F3–F5；开商 / 速度商控制时长与
 * 闭相陡度，逐周期 jitter / shimmer 取同一确定性随机流。
 */
function makeGlottalSource(sr, voice, rnd) {
  const oq = clamp(voice.openQuotient ?? 0.62, 0.2, 0.95);
  const sq = clamp(voice.speedQuotient ?? 2.4, 1, 6);
  const a = sq / (sq + 1);
  const invA = 1 / a;
  const invB = 1 / (1 - a);
  const scale = (oq * sq) / (2 * (sq + 1));
  const jitter = clamp(voice.cycleJitter ?? 0, 0, 0.2);
  const shimmer = clamp(voice.shimmer ?? 0, 0, 0.5);
  let ph = 0;
  let jit = 1;
  let shim = 1;
  return (f) => {
    const dt = f / sr;
    ph += dt * jit;
    if (ph >= 1) {
      ph -= Math.floor(ph);
      if (jitter > 0) jit = 1 + jitter * (rnd() * 2 - 1);
      if (shimmer > 0) shim = 1 + shimmer * (rnd() * 2 - 1);
    }
    if (ph >= oq) return 0;
    const x = ph / oq;
    let d;
    if (x < a) d = (2 * (1 - x * invA) * invA) / oq;
    else d = (-2 * (x - a) * invB * invB) / oq;
    return d * scale * shim;
  };
}

/** 自然声线主渲染循环：写入 samples，返回时保留统一的后处理（drive/reverb/normalize）。 */
function renderNaturalEvents(events, samples, sr, voice, seed, transpose, register, text) {
  const length = samples.length;
  const release = Math.max(0.005, voice.articulation.release);
  const attack = Math.max(0.002, voice.articulation.attack);
  const rnd = mulberry32((hash(text ?? '') ^ seed) >>> 0);
  const glotRnd = mulberry32((hash(text ?? '') ^ seed ^ 0x9e3779b9) >>> 0);
  const glot = makeGlottalSource(sr, voice, glotRnd);
  const tiltAmt = clamp(voice.tilt ?? 0.3, 0, 1);
  const glotTilt = makeOnePole(sr, 3200 - 1600 * tiltAmt);
  const formants = [makeSvf(sr), makeSvf(sr), makeSvf(sr), makeSvf(sr), makeSvf(sr)];
  const noiseBands = [makeSvf(sr), makeSvf(sr), makeSvf(sr)];
  const notch = makeSvf(sr);
  noiseBands[0].set(3000, 2);
  const formantScale = voice.formantScale;
  const bandwidthScale = voice.bandwidthScale ?? 1;
  const ctrl = 8;
  const glideCoef = 1 - Math.exp(-ctrl / (0.006 * sr));
  const fcState = [500, 1200, 2500, 3500, 4500];
  const bwState = [90, 100, 140, 180, 220];
  const fgState = [0, 0, 0, 0, 0];
  let formantInit = false;
  const vibratoRate = voice.vibrato.rate;
  const vibratoDepth = voice.vibrato.depth;
  const hasVibrato = vibratoRate > 0 && vibratoDepth > 0;
  const absorbedBefore = events.map((ev, i) => {
    if (i === 0 || ev.kind !== 'syl') return 0;
    const prev = events[i - 1];
    return prev.kind === 'pause' && prev.absorbed === true ? prev.t1 - prev.t0 : 0;
  });
  const phraseStart = new Map();
  for (const ev of events) {
    if (ev.kind === 'syl' && !phraseStart.has(ev.phraseId ?? 0)) phraseStart.set(ev.phraseId ?? 0, ev.t0);
  }
  const vowelTmp = {f: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0]};
  const consTmp = {f: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0]};
  const targetTmp = {f: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0]};
  const nextVowelTmp = {f: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0]};
  const nextConsTmp = {f: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0]};
  const fricG = [0, 0, 0];
  let barPhase = 0;
  const barPhaseInc = (f) => f / sr;

  for (let index = 0; index < events.length; index += 1) {
    const ev = events[index];
    if (ev.kind !== 'syl') continue;
    const dur = ev.t1 - ev.t0;
    if (!(dur > 0)) continue;
    const absorbed = absorbedBefore[index];
    const start = Math.round((ev.t0 - absorbed) * sr);
    const prevEvent = events[index - 1];
    const nextEvent = events[index + 1];
    const tieOut = nextEvent?.kind === 'syl' && nextEvent.tie === true && Math.abs(nextEvent.t0 - ev.t1) < 1e-9;
    const tieIn = ev.tie === true && prevEvent !== undefined
      && prevEvent.kind === 'syl' && Math.abs(prevEvent.t1 - ev.t0) < 1e-9;
    const releaseSpan = tieOut ? 0 : release;
    const count = Math.ceil((dur + absorbed + releaseSpan) * sr);
    const jitter = (ev.jitter ?? 0) * voice.jitter;
    const pStart = phraseStart.get(ev.phraseId ?? 0) ?? ev.t0;
    const onset = ev.onset ?? {type: 'none'};
    const glideSec = isNum(ev.glide) ? ev.glide : 0;
    const prevPitch = glideSec > 0 ? lastPitchOf(events, index) : null;
    const baseLead = ev.nasalOnly ? 0 : Math.min(onsetLead(onset), dur * 0.45);
    const lead = baseLead + absorbed;
    const amp = (ev.amp ?? 1) * voice.gain;
    const devoiced = ev.phonemes?.devoiced === true;
    const vibratoScale = devoiced ? 0 : 1;
    const consType = ev.nasalOnly ? 'nasal' : (onset.type ?? 'none');
    const cd = onset.symbol ? (CONSONANTS[onset.symbol] ?? CONSONANT_ALIASES[onset.symbol]) : null;
    const voicedCons = !!onset.voiced;
    const closureBase = Math.max(0.003, onset.closure ?? (consType === 'tap' ? 0.02 : 0.01));
    const burstDur = Math.max(0.004, cd?.burstDur ?? 0.008);
    const burstQ = cd?.burstQ ?? 2.4;
    const burstFreq = clamp((onset.burstFreq ?? onset.freq ?? 2500), 80, sr * 0.45);
    const fricBands = cd?.bands ?? [[onset.freq ?? 3200, onset.q ?? 2, 0.9]];
    const nasalZero = cd?.zero ?? 1500;
    // 以下 onset 时长都按 x（从渲染起点算，含被吸收的促音拍）计时。
    // 促音只延长闭口/摩擦段，元音仍在 x = lead（即 t0 + baseLead）起音。
    let closure = Math.min(closureBase, Math.max(0.002, lead * 0.75));
    if ((consType === 'stop' || consType === 'affricate') && absorbed > 0) {
      closure = clamp(absorbed + closureBase, closureBase, lead * 0.9);
    }

    const vowelNames = Array.isArray(ev.vowels) && ev.vowels.length ? ev.vowels : ['a'];
    const forms = vowelNames.map((v) => naturalForm(v, voice, {f: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0]}));
    const nextSyl = nextEvent && nextEvent.kind === 'syl' ? nextEvent : null;
    const gapToNext = nextSyl ? nextSyl.t0 - ev.t1 : Infinity;
    const canCoart = !!nextSyl && gapToNext >= -1e-6 && gapToNext <= 0.12;
    if (canCoart) {
      naturalForm(nextSyl.vowels?.[0] ?? 'a', voice, nextVowelTmp);
      if (!naturalConsonantTarget(nextSyl.onset ?? {type: 'none'}, nextVowelTmp, nextConsTmp)) {
        copyNaturalForm(nextConsTmp, nextVowelTmp);
      }
    }

    let noiseMode = 0;
    let nasalNotchMix = 0;
    for (let i = 0; i < count; i += 1) {
      const idx = start + i;
      if (idx >= length) break;
      if (idx < 0) continue;
      const x = i / sr;
      const tx = x - absorbed;
      const p = clamp(tx / dur, 0, 1);
      let rel = pitchAt(ev, p);
      if (prevPitch !== null && tx < glideSec) {
        rel = lerp(prevPitch, rel, clamp(Math.max(0, tx) / glideSec, 0, 1));
      }
      let vib = 0;
      if (hasVibrato) {
        const at = ev.t0 + Math.max(0, tx);
        const ramp = clamp((at - pStart - voice.vibrato.onset) / 0.15, 0, 1);
        vib = Math.sin(TAU * vibratoRate * at) * vibratoDepth * ramp * vibratoScale;
      }
      const f = clamp(mtof(register + transpose + rel + jitter) * (1 + vib), 20, sr * 0.45);
      barPhase += barPhaseInc(f);
      if (barPhase >= 1) barPhase -= Math.floor(barPhase);

      // —— onset 状态机（自然声线）：嗓音杠 / 爆破 / 摩擦 / 送气 / 鼻音 ——
      let gate = 1;
      let asp = 0;
      let fricAmp = 0;
      let burstAmp = 0;
      let barAmp = 0;
      let activeNoise = 0;
      if (ev.nasalOnly) {
        const w = smooth((p - 0.72) / 0.28);
        gate = lerp(0.3, 1, w);
      } else if (lead > 0 && x < lead) {
        const u = clamp(x / lead, 0, 1);
        if (consType === 'stop') {
          const db = x - closure;
          if (db < 0) {
            gate = 0;
            if (voicedCons && cd?.voiceBar) {
              const barDur = Math.min(cd.voiceBar, closure);
              barAmp = 0.1 * smooth((x - closure + barDur) / 0.004) * smooth((closure - x) / 0.004);
            }
          } else {
            const span = Math.max(1e-4, lead - closure - burstDur);
            if (db < burstDur) {
              gate = 0;
              burstAmp = (1 - Math.exp(-db / 0.0012)) * Math.exp(-db / (burstDur * 0.5)) * (voicedCons ? 0.5 : 0.95);
              activeNoise = 1;
            } else {
              const da = db - burstDur;
              const spanA = Math.max(1e-4, span);
              asp = (voicedCons ? 0.12 : 0.62) * (1 - smooth(da / spanA)) * (1 - smooth(da / spanA));
              activeNoise = 0;
              gate = smooth(da / spanA);
            }
          }
        } else if (consType === 'affricate') {
          const db = x - closure;
          if (db < 0) {
            gate = 0;
            if (voicedCons && cd?.voiceBar) {
              const barDur = Math.min(cd.voiceBar, closure);
              barAmp = 0.1 * smooth((x - closure + barDur) / 0.004) * smooth((closure - x) / 0.004);
            }
          } else if (db < burstDur) {
            gate = 0;
            burstAmp = (1 - Math.exp(-db / 0.0012)) * Math.exp(-db / (burstDur * 0.5)) * (voicedCons ? 0.45 : 0.9);
            activeNoise = 1;
          } else {
            const df = db - burstDur;
            const fSpan = Math.max(1e-4, lead - closure - burstDur);
            const rise = smooth(df / Math.min(0.012, Math.max(0.004, fSpan * 0.35)));
            const fall = 1 - 0.85 * smooth((df - (fSpan - Math.min(0.012, fSpan * 0.3))) / Math.min(0.012, fSpan * 0.3));
            fricAmp = rise * fall * (voicedCons ? 0.62 : 1);
            activeNoise = 2;
            const wv = smooth((x - (closure + burstDur + fSpan * 0.55)) / Math.max(1e-4, fSpan * 0.45));
            gate = voicedCons ? lerp(0.28, 1, wv) : wv * wv;
          }
        } else if (consType === 'fric') {
          const riseSpan = Math.min(0.015, Math.max(0.006, lead * 0.25));
          const rise = smooth(x / riseSpan);
          const fallSpan = Math.min(0.018, Math.max(0.007, lead * 0.28));
          const fall = 1 - 0.9 * smooth((x - (lead - fallSpan)) / fallSpan);
          const env = rise * fall;
          fricAmp = env * (voicedCons ? 0.5 : 1);
          asp = (cd?.aspiration ?? 0) * env;
          activeNoise = 2;
          if (voicedCons) {
            const wv = smooth((x - lead * 0.5) / Math.max(1e-4, lead * 0.5));
            gate = lerp(cd?.voicedFric ?? 0.4, 1, wv);
          } else {
            gate = smooth((x - lead * 0.72) / Math.max(1e-4, lead * 0.28));
          }
        } else if (consType === 'nasal') {
          const w = smooth((x - lead * 0.45) / Math.max(1e-4, lead * 0.55));
          gate = lerp(0.3, 1, w);
        } else if (consType === 'tap') {
          const db = x - closure;
          if (db < 0) {
            gate = 0;
            if (voicedCons) barAmp = 0.08 * smooth((x + 0.004) / 0.004) * smooth((closure - x) / 0.004);
          } else {
            const rem = Math.max(1e-4, lead - closure);
            if (db < burstDur) {
              burstAmp = (1 - Math.exp(-db / 0.0012)) * Math.exp(-db / (burstDur * 0.5));
              activeNoise = 1;
            }
            gate = smooth(db / rem);
            asp = 0.07 * (1 - smooth(db / rem));
          }
        } else if (consType === 'glide') {
          gate = lerp(0.3, 1, smooth(u));
        }
      }

      if (i % ctrl === 0) {
        // 1) 元音目标 + 辅音过渡 + 向后一个音节的协同发音
        naturalVowelAt(forms, p, vowelTmp);
        if (ev.nasalOnly) {
          naturalConsonantTarget(onset, vowelTmp, consTmp);
          const w = smooth((p - 0.72) / 0.28);
          blendNaturalForm(targetTmp, consTmp, vowelTmp, w);
          nasalNotchMix = 1 - w;
        } else if (lead > 0 && x < lead && naturalConsonantTarget(onset, vowelTmp, consTmp)) {
          const startT = (consType === 'stop' || consType === 'affricate' || consType === 'tap')
            ? closure
            : Math.max(0, lead - baseLead);
          const tu = smooth((x - startT) / Math.max(1e-4, lead - startT));
          blendNaturalForm(targetTmp, consTmp, vowelTmp, tu);
          nasalNotchMix = consType === 'nasal' ? 1 - tu : 0;
        } else {
          copyNaturalForm(targetTmp, vowelTmp);
          nasalNotchMix = 0;
        }
        if (canCoart) {
          const anti = Math.max(0.018, Math.min(0.045, dur * 0.22));
          const txa = clamp(tx, 0, dur);
          const w = 0.34 * smooth((txa - (dur - anti)) / anti);
          if (w > 0) {
            blendNaturalForm(targetTmp, targetTmp, nextConsTmp, w);
            nasalNotchMix *= 1 - w;
          }
        }
        // 2) 平滑更新五个共振峰（频率 + 带宽）
        for (let k = 0; k < 5; k += 1) {
          const wantF = clamp(targetTmp.f[k] * formantScale, 40, sr * 0.45);
          const wantB = Math.max(20, targetTmp.b[k] * bandwidthScale);
          if (!formantInit) {
            fcState[k] = wantF;
            bwState[k] = wantB;
          } else {
            fcState[k] += (wantF - fcState[k]) * glideCoef;
            bwState[k] += (wantB - bwState[k]) * glideCoef;
          }
          const fq = Math.max(0.6, fcState[k] / Math.max(20, bwState[k]));
          fgState[k] = NATURAL_FORMANT_GAINS[k] / fq;
          formants[k].set(clamp(fcState[k], 40, sr * 0.45), fq);
        }
        if (!formantInit) formantInit = true;
        // 3) 鼻音零点与噪声支路
        if (nasalNotchMix > 0.01) {
          notch.set(clamp(nasalZero * formantScale, 100, sr * 0.45), 2.4);
        }
        if (activeNoise === 1) {
          noiseBands[0].set(burstFreq, burstQ);
          noiseMode = 1;
        } else if (activeNoise === 2) {
          for (let k = 0; k < 3; k += 1) {
            const band = fricBands[k];
            if (band) {
              noiseBands[k].set(clamp(band[0], 80, sr * 0.45), band[1]);
              fricG[k] = band[2];
            } else {
              noiseBands[k].set(1000, 1);
              fricG[k] = 0;
            }
          }
          noiseMode = 2;
        } else {
          noiseMode = 0;
        }
      }

      // —— 声门源 + 气声 + 五共振峰并联声道 ——
      const noiseSamp = rnd() * 2 - 1;
      const gl = glot(f);
      const glT = glotTilt(gl);
      const voiced = lerp(gl, glT, tiltAmt) * gate;
      const noiseExc = noiseSamp * (voice.breath * gate + asp + (devoiced ? 0.9 : 0));
      const exc = devoiced ? noiseExc + voiced * 0.08 : voiced + noiseExc;
      let v = 0;
      for (let k = 0; k < 5; k += 1) v += formants[k].bp(exc) * fgState[k];
      if (nasalNotchMix > 0.01) v -= nasalNotchMix * 0.72 * notch.bp(v);
      let fricOut = 0;
      if (noiseMode === 1) {
        fricOut = noiseBands[0].bp(noiseSamp) * burstAmp;
      } else if (noiseMode === 2) {
        let sum = 0;
        for (let k = 0; k < 3; k += 1) {
          if (fricG[k] > 0) sum += noiseBands[k].bp(noiseSamp) * fricG[k];
        }
        fricOut = sum * fricAmp;
      }
      const head = tieIn ? 1 : clamp(x / attack, 0, 1);
      const tailEnv = releaseSpan > 0 ? clamp((dur + release - tx) / release, 0, 1) : 1;
      const env = Math.min(head, tailEnv);
      let sig = v * 1.0 * env * amp;
      if (fricOut !== 0) sig += fricOut * 0.17 * env * amp;
      if (barAmp > 0) sig += Math.sin(TAU * barPhase) * barAmp * env * amp * 1.4;
      samples[idx] += sig;
    }
  }
}

/**
 * 把 Plan 渲染成采样。
 * @param {object} plan analyze() / sing() 的返回值（v1 与 v2 都接受）
 * @param {object} [opts] voice / sampleRate / seed / reverb / pitch / cues / normalize / register
 */
export function render(plan, opts = {}) {
  const source = normalizePlan(plan);
  const voice = resolveVoice(opts.voice);
  const sr = Math.round(opts.sampleRate ?? 44100);
  if (!(sr >= 4000 && sr <= 384000)) {
    throw error('BEEP_SAMPLE_RATE', 'sampleRate must be between 4000 and 384000 (got ' + opts.sampleRate + ')');
  }
  const transpose = Number(opts.pitch ?? 0);
  if (!Number.isFinite(transpose)) throw error('BEEP_PITCH', 'pitch must be a finite number of semitones');
  const normalizeTarget = resolveNormalize(opts.normalize);
  // plan 里的 pitch 是相对半音，基准由调用方给（speak / sing 填自己的 register）。
  // 不填时退回声线的音域，换声线渲染就整体平移。
  const register = isNum(opts.register) ? opts.register : voice.register;
  const seed = Number(opts.seed ?? 0) | 0;
  const reverbMix = clamp(Number(opts.reverb ?? voice.reverb ?? 0) || 0, 0, 1);
  const cues = opts.cues === false || !Array.isArray(source.cues)
    ? []
    : source.cues.map((c) => ({
      ...c,
      midi: register + transpose + (isNum(c.pitch) ? c.pitch : 0),
    }));

  if (!(source.duration > 0) || !source.events.length) {
    return {samples: new Float32Array(0), sampleRate: sr, duration: 0, cues: []};
  }

  const events = source.events;
  // 促音的 absorbed 拍并进后一辅音：渲染起点提前，闭口（或摩擦）段变长（FR-24）
  const absorbedBefore = events.map((ev, i) => {
    if (i === 0 || ev.kind !== 'syl') return 0;
    const prev = events[i - 1];
    return prev.kind === 'pause' && prev.absorbed === true ? prev.t1 - prev.t0 : 0;
  });

  const release = Math.max(0.005, voice.articulation.release);
  const attack = Math.max(0.002, voice.articulation.attack);
  const tail = 0.06 + (reverbMix > 0 ? 1.2 : 0);
  const length = Math.max(1, Math.ceil((source.duration + tail) * sr));
  const samples = new Float32Array(length);

  if (voice.model === 'natural' || voice.source === 'lf') {
    renderNaturalEvents(events, samples, sr, voice, seed, transpose, register, source.text);
  } else {
  const vowels = voice.vowels ? {...VOWELS, ...voice.vowels} : VOWELS;
  const osc = makeSource(voice.source, sr, voice.pulseWidth);
  const tiltA = makeOnePole(sr, 3200 - 1600 * voice.tilt);
  const tiltB = makeOnePole(sr, 3200 - 1600 * voice.tilt);
  const bands = [makeSvf(sr), makeSvf(sr), makeSvf(sr)];
  const noiseBand = makeSvf(sr);
  noiseBand.set(3000, 2); // 辅音噪声的默认带通，第一个爆破采样也不会是 0
  const rnd = mulberry32((hash(source.text ?? '') ^ seed) >>> 0);
  const qs = [3.2, 4.5, 6];
  const fcState = [500, 1500, 2500];
  const ctrl = 8;
  const glideCoef = 1 - Math.exp(-ctrl / (0.012 * sr));
  const target = [0, 0, 0];
  const formantScale = voice.formantScale;
  const vibratoRate = voice.vibrato.rate;
  const vibratoDepth = voice.vibrato.depth;
  const hasVibrato = vibratoRate > 0 && vibratoDepth > 0;
  const phraseStart = new Map();
  for (const ev of events) {
    if (ev.kind === 'syl' && !phraseStart.has(ev.phraseId ?? 0)) phraseStart.set(ev.phraseId ?? 0, ev.t0);
  }

  for (let index = 0; index < events.length; index += 1) {
    const ev = events[index];
    if (ev.kind !== 'syl') continue;
    const dur = ev.t1 - ev.t0;
    if (!(dur > 0)) continue;
    const absorbed = absorbedBefore[index];
    const start = Math.round((ev.t0 - absorbed) * sr);
    // 连音：前一拍不 release，这一拍不 attack（FR-17）
    const next = events[index + 1];
    const tieOut = next?.kind === 'syl' && next.tie === true && Math.abs(next.t0 - ev.t1) < 1e-9;
    const prevEvent = events[index - 1];
    const tieIn = ev.tie === true && prevEvent !== undefined
      && prevEvent.kind === 'syl' && Math.abs(prevEvent.t1 - ev.t0) < 1e-9;
    const releaseSpan = tieOut ? 0 : release;
    const count = Math.ceil((dur + absorbed + releaseSpan) * sr);
    const jitter = (ev.jitter ?? 0) * voice.jitter;
    const pStart = phraseStart.get(ev.phraseId ?? 0) ?? ev.t0;
    const onset = ev.onset ?? {type: 'none'};
    const glideSec = isNum(ev.glide) ? ev.glide : 0;
    const prevPitch = glideSec > 0 ? lastPitchOf(events, index) : null;
    // 拨音没有辅音起音，整拍就是一个持续的鼻音
    const baseLead = ev.nasalOnly ? 0 : Math.min(onsetLead(onset), dur * 0.45);
    const lead = baseLead + absorbed;
    const amp = (ev.amp ?? 1) * voice.gain;
    const devoiced = ev.phonemes?.devoiced === true;
    const vibratoScale = devoiced ? 0 : 1;
    const nasal = onset.nasal;
    const locus = onset.locus;
    const noiseFreq = onset.freq ?? 3200;
    const noiseQ = onset.q ?? 2;
    const burstFreq = onset.burstFreq ?? noiseFreq;

    for (let i = 0; i < count; i += 1) {
      const idx = start + i;
      if (idx >= length) break;
      if (idx < 0) continue;
      const x = i / sr;          // 从渲染起点算（含被吸收的促音拍）
      const tx = x - absorbed;   // 相对事件 t0 的时间
      const p = clamp(tx / dur, 0, 1);
      let rel = pitchAt(ev, p);
      // glide：事件开头 glide 秒内从上一事件末尾的相对音高插值到本事件曲线起始值
      if (prevPitch !== null && tx < glideSec) {
        rel = lerp(prevPitch, rel, clamp(Math.max(0, tx) / glideSec, 0, 1));
      }
      let vib = 0;
      if (hasVibrato) {
        const at = ev.t0 + Math.max(0, tx);
        const ramp = clamp((at - pStart - voice.vibrato.onset) / 0.15, 0, 1);
        vib = Math.sin(TAU * vibratoRate * at) * vibratoDepth * ramp * vibratoScale;
      }
      const f = clamp(mtof(register + transpose + rel + jitter) * (1 + vib), 20, sr * 0.45);

      // onset 状态机：闭口 → 爆破 → 送气/摩擦 → 元音；鼻音/闪音/半元音直接过渡（FR-22）
      let gate = 1;
      let noiseAmp = 0;
      let burstPhase = false;
      const inOnset = lead > 0 && tx < lead;
      const u = lead > 0 ? clamp(tx / lead, 0, 1) : 1;
      if (inOnset) {
        const closure = Math.min(onset.closure ?? 0, lead * 0.6);
        if (onset.type === 'stop') {
          if (tx < closure) {
            gate = 0;
          } else {
            const span = Math.max(1e-4, lead - closure);
            const b = clamp((tx - closure) / span, 0, 1);
            burstPhase = tx - closure < 0.008;
            gate = clamp(b / 0.85, 0, 1);
            noiseAmp = (onset.burst ?? 0.55) * (1 - b) ** 2;
          }
        } else if (onset.type === 'affricate') {
          if (tx < closure) {
            gate = 0;
          } else {
            const after = tx - closure;
            burstPhase = after < 0.008;
            const span = Math.max(1e-4, lead - closure - 0.008);
            const b = clamp((after - 0.008) / span, 0, 1);
            gate = clamp(b / 0.85, 0, 1);
            noiseAmp = (onset.burst ?? 0.5) * (burstPhase ? 1 : (1 - b) ** 1.2);
          }
        } else if (onset.type === 'fric') {
          gate = clamp((u - 0.45) / 0.55, 0, 1);
          noiseAmp = (onset.burst ?? 0.45) * (1 - 0.35 * u);
        } else if (onset.type === 'nasal') {
          gate = 0.55;
        } else if (onset.type === 'tap') {
          const close = Math.min(onset.closure ?? 0.02, lead * 0.7);
          if (tx < close) {
            gate = 0;
          } else {
            const b = clamp((tx - close) / Math.max(1e-4, lead - close), 0, 1);
            gate = clamp(b / 0.7, 0, 1);
            noiseAmp = (onset.burst ?? 0.5) * (1 - b) ** 2;
          }
        } else if (onset.type === 'glide') {
          gate = clamp(u / 0.5, 0.25, 1);
        }
      }

      if (i % ctrl === 0) {
        vowelTargets(ev, p, vowels, target);
        let f0 = target[0];
        let f1 = target[1];
        let f2 = target[2];
        if (nasal && (ev.nasalOnly === true || inOnset)) {
          // 鼻音共振峰按部位取；ん 整拍都是鼻音，普通鼻音辅音滑向元音目标
          const w = ev.nasalOnly === true ? 0 : clamp(u * u, 0, 1);
          f0 = lerp(nasal[0], f0, w);
          f1 = lerp(nasal[1], f1, w);
          f2 = lerp(nasal[2], f2, w);
        } else if (locus && inOnset) {
          // locus：onset 段从辅音的 F2/F3 起点滑到元音目标，形成协同发音（FR-23）
          f1 = lerp(locus[0], f1, u);
          f2 = lerp(locus[1], f2, u);
        }
        const want = [f0, f1, f2];
        for (let k = 0; k < 3; k += 1) {
          fcState[k] += (clamp(want[k] * formantScale, 20, sr * 0.45) - fcState[k]) * glideCoef;
          bands[k].set(fcState[k], qs[k]);
        }
        if (noiseAmp > 0) {
          noiseBand.set(clamp(burstPhase ? burstFreq : noiseFreq, 100, sr * 0.45), noiseQ);
        }
      }

      const raw = osc(f);
      const tilted = tiltB(tiltA(raw));
      const noiseSrc = (rnd() * 2 - 1);
      // 無声化：声源换成同带宽噪声、保留共振峰、幅度降低、颤音关闭（FR-24）
      const src = devoiced ? noiseSrc : lerp(raw, tilted, voice.tilt) + noiseSrc * voice.breath;
      const shaped = bands[0].bp(src) / qs[0] + (0.9 * bands[1].bp(src)) / qs[1] + (0.55 * bands[2].bp(src)) / qs[2];
      // attack / release 在 absorbed 的那一段里保持 0，静音不会被抬高
      const head = tieIn ? 1 : clamp(tx / attack, 0, 1);
      const tailEnv = releaseSpan > 0 ? clamp((dur + release - tx) / release, 0, 1) : 1;
      const env = Math.min(head, tailEnv);
      let sig = shaped * env * gate * amp * (devoiced ? 0.35 : 1);
      if (noiseAmp > 0) {
        const burstEnv = clamp(x / 0.002, 0, 1);
        sig += noiseBand.bp(rnd() * 2 - 1) * noiseAmp * voice.articulation.consonant * burstEnv * amp * 0.8;
      }
      samples[idx] += sig;
    }
  }
  }

  for (let i = 0; i < length; i += 1) samples[i] = Math.tanh(samples[i] * voice.drive);
  if (reverbMix > 0) addReverb(samples, sr, reverbMix);
  dcBlock(samples);
  if (normalizeTarget > 0) {
    // 峰值归一化：不同声线的 gain 差几个 dB，混在一起时用它可以对齐响度。
    let peak = 0;
    for (let i = 0; i < length; i += 1) {
      const v = samples[i] < 0 ? -samples[i] : samples[i];
      if (v > peak) peak = v;
    }
    if (peak > 0) {
      const scale = normalizeTarget / peak;
      for (let i = 0; i < length; i += 1) samples[i] *= scale;
    }
  }
  for (let i = 0; i < length; i += 1) {
    const v = samples[i];
    samples[i] = v < -1 ? -1 : v > 1 ? 1 : v;
  }
  return {samples, sampleRate: sr, duration: source.duration, cues};
}

/**
 * 一句话 → 采样 + 乐谱 + 口型时间轴。
 * @param {string} text
 * @param {object} [opts] 见 analyze / render
 */
export function speak(text, opts = {}) {
  const voice = resolveVoice(opts.voice);
  // 音名按这个 register 换算：C4 在 reso、warm 上都发 261.6 Hz。
  // 渲染必须用同一个基准，否则显式传进来的 register 会让音名跑调。
  const register = opts.register ?? voice.register;
  const plan = analyze(text, {
    ...opts,
    register,
    tempo: opts.tempo ?? voice.tempo,
    contours: resolveContours(opts.contours, voice.contours),
  });
  const out = render(plan, {...opts, voice, register});
  return {...out, plan};
}

// ─────────────────────────── 10. WAV ───────────────────────────

/** Float32Array → 16 位单声道 WAV 的字节内容。 */
export function toWav(samples, sampleRate = 44100) {
  const sr = Math.round(sampleRate);
  if (!(sr > 0)) throw error('BEEP_SAMPLE_RATE', 'sampleRate must be a positive integer');
  const n = samples?.length ?? 0;
  const bytes = new Uint8Array(44 + n * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) {
    const v = Number(samples[i]);
    const x = Number.isFinite(v) ? clamp(v, -1, 1) : 0;
    view.setInt16(44 + i * 2, Math.round(x * 32767), true);
  }
  return bytes;
}
