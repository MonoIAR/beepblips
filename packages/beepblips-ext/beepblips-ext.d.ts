// beepblips-ext.js 的类型声明。
//
// 引擎本身零依赖；这里只描述公共 API。手写 plan 时用 Plan / PlanEvent，
// render() 会在使用前校验它，并且同时接受 beepblips 的 v1 plan。

export type Mode = 'auto' | 'text' | 'pinyin';
export type PlanMode = 'text' | 'pinyin' | 'score';
export type Language = 'auto' | 'zh' | 'en' | 'ja';
export type NoteMarks = 'off' | 'auto';
export type Granularity = 'syllable' | 'char';
export type Normalize = false | true | number;
export type KanaMode = 'natural' | 'plain';
export type ParticlesMode = 'auto' | 'off';
export type VowelName = 'a' | 'e' | 'i' | 'o' | 'u' | 'y' | 'ə' | 'æ' | 'ɛ' | 'apical' | (string & {});
/**
 * onset 方式。v1 的 'liquid' 在读 v1 plan 时映射为 'glide'。
 */
export type OnsetType = 'none' | 'stop' | 'fric' | 'affricate' | 'nasal' | 'tap' | 'glide';
export type Place = 'labial' | 'alveolar' | 'alveolo-palatal' | 'palatal' | 'velar' | 'glottal';
export type SyllableKind = 'latin' | 'pinyin' | 'cjk' | 'kana' | 'other';

export type BeepErrorCode =
  | 'BEEP_VOICE'
  | 'BEEP_OPTION'
  | 'BEEP_CONTOURS'
  | 'BEEP_PLAN'
  | 'BEEP_PLAN_VERSION'
  | 'BEEP_PITCH'
  | 'BEEP_NOTATION'
  | 'BEEP_SCORE'
  | 'BEEP_SAMPLE_RATE'
  | 'BEEP_NORMALIZE'
  | 'BEEP_NO_AUDIO'
  | 'BEEP_NO_BLOB'
  | 'BEEP_EMPTY_AUDIO';

export interface BeepError extends TypeError {
  code: BeepErrorCode;
}

export interface Contours {
  decline: [number, number];
  comma: number;
  question: number;
  exclaim: number;
  statement: number;
  ellipsis: number;
  accent: number;
  cjkAccent: number;
}

export interface Vibrato {
  rate: number;
  depth: number;
  onset: number;
}

export interface Articulation {
  consonant: number;
  attack: number;
  release: number;
}

export type VoiceModel = 'classic' | 'natural';
export type VoiceSource = 'saw' | 'pulse' | 'lf';
/** 3 个共振峰（兼容旧声线）或 5 个共振峰（natural 声线）。 */
export type Formants =
  | [number, number, number]
  | [number, number, number, number]
  | [number, number, number, number, number];

export interface Voice {
  /** 'natural' 启用声门脉冲源与五共振峰并联声道；缺省走 classic 路径。 */
  model?: VoiceModel;
  register: number;
  tempo: number;
  formantScale: number;
  tilt: number;
  breath: number;
  jitter: number;
  vibrato: Vibrato;
  source: VoiceSource;
  pulseWidth: number;
  articulation: Articulation;
  drive: number;
  gain: number;
  reverb: number;
  contours: Contours;
  /** natural 声线的开商（0.2..0.95）。 */
  openQuotient?: number;
  /** natural 声线的速度商（1..6）。 */
  speedQuotient?: number;
  /** 逐周期频率抖动比例（0..0.2）。 */
  cycleJitter?: number;
  /** 逐周期幅度抖动比例（0..0.5）。 */
  shimmer?: number;
  /** 共振峰带宽缩放（0.5..2）。 */
  bandwidthScale?: number;
  /** 至多 5 个共振峰频率（Hz）；旧的 3 元组仍然有效。 */
  vowels?: Record<string, Formants>;
}

export type VoiceOverrides =
  Partial<Omit<Voice, 'vibrato' | 'articulation' | 'contours' | 'vowels'>>
  & {
    vibrato?: Partial<Vibrato>;
    articulation?: Partial<Articulation>;
    contours?: Partial<Contours>;
    vowels?: Record<string, Formants>;
  };

/** 音节内逐时刻音高：progress ∈ [0, 1]，semitones 是相对 register 的半音。 */
export type PitchPoint = [progress: number, semitones: number];

/** 自动化回调收到的上下文；每个音节调用一次。 */
export interface PitchContext {
  index: number;
  text: string;
  vowel: VowelName;
  kindOf: SyllableKind;
  syllable: SyllableEvent;
  terminal: boolean;
  finalSyl: boolean;
}

export type PitchAutomation = (context: PitchContext) => PitchPoint[] | null;

export interface AnalyzeOptions {
  /** 每秒音节数，默认取声线的 tempo，钳在 1..30。 */
  tempo?: number;
  mode?: Mode;
  noteMarks?: NoteMarks;
  /**
   * 音名与 pitch 的换算基准（MIDI）。speak() 默认用声线自己的 register，
   * 并把同一个值传给 render()，所以写死的音名在任何声线上都保持绝对音高。
   */
  register?: number;
  language?: Language | (string & {});
  readNumbers?: boolean;
  readAcronyms?: boolean;
  pauseScale?: number;
  /** 分析阶段的上限，默认 600 秒。 */
  maxDuration?: number;
  /** 把整条时间轴缩放到这个秒数（音高不变）。最后执行，优先于 maxDuration。 */
  targetDuration?: number;
  /** 拉丁词的切分密度：逐音节（默认）或逐字母。 */
  granularity?: Granularity;
  contours?: Partial<Contours>;
  /** 'natural'（默认）开無声化与 おう/えい 長音合流；'plain' 回到字面读法。 */
  kana?: KanaMode;
  /** 'auto'（默认）让词尾 は/へ 读 wa/e；'off' 全部按字面读。 */
  particles?: ParticlesMode;
  /** 唱歌档：关闭無声化与長音合流。sing() 内恒为 true。 */
  singing?: boolean;
  /** 每个音节的韵律算好后调用一次，返回值写进该音节的 pitchCurve。 */
  pitchAutomation?: PitchAutomation | null;
}

export interface RenderOptions {
  voice?: string | Voice;
  /** 整体移调，单位半音。 */
  pitch?: number;
  reverb?: number;
  sampleRate?: number;
  seed?: number;
  cues?: boolean;
  /** 峰值归一化：true 对齐到 0.98，数字表示目标峰值。 */
  normalize?: Normalize;
  /**
   * plan 里 pitch 值的换算基准（MIDI）；不填时用声线的 register。
   * speak() / sing() 会自动填上，单独调用 render() 时一般不用给。
   */
  register?: number;
}

export interface SpeakOptions extends AnalyzeOptions, RenderOptions {}

/** sing() 的选项：没有语气轮廓，节奏由音符驱动。 */
export interface SingOptions extends Omit<AnalyzeOptions, 'noteMarks' | 'mode'>, RenderOptions {}

/** 声学参数对象；v1 的字段全部保留，v2 增加 locus / nasal / burstFreq。 */
export interface Onset {
  type: OnsetType;
  /** 噪声带通的中心频率（摩擦段；塞音时等于爆破频点）。 */
  freq?: number;
  q?: number;
  closure?: number;
  burst?: number;
  /** 爆破噪声的中心频率（塞音/塞擦音）。 */
  burstFreq?: number;
  aspiration?: number;
  lead?: number;
  place?: Place;
  voiced?: boolean;
  palatalized?: boolean;
  /** F2 / F3 的起始目标。 */
  locus?: [number, number];
  /** 鼻音共振峰目标 [F1, F2, F3]。 */
  nasal?: [number, number, number];
  /** 音素符号，例如 'k' / 'ɕ' / 'w'；非假名音节可能没有。 */
  symbol?: string | null;
}

export interface PhonemeOnset {
  type: OnsetType;
  place: Place | null;
  voiced: boolean;
  palatalized?: boolean;
  /** 前面是促音时为 true：闭口或摩擦被延长一拍。 */
  geminate?: boolean;
  /** 音素符号，例如 'k' / 'ɕ' / 'ɾ' / 'ɴ'。 */
  symbol?: string | null;
}

export interface Phonemes {
  onset: PhonemeOnset;
  vowel: VowelName;
  /** 母音無声化（i / u 在两清辅音之间，或 です / ます 的末拍）。 */
  devoiced?: boolean;
  /** 撥音同化后的部位。 */
  nasal?: 'm' | 'n' | 'ŋ' | 'ɴ';
  small?: boolean;
}

export interface Mouth {
  open: number;
  wide: number;
}

export interface SyllableEvent {
  kind: 'syl';
  t0: number;
  t1: number;
  text: string;
  wordId: number;
  phonemes: Phonemes;
  onset: Onset;
  vowels: VowelName[];
  coda: 'n' | 'ng' | null;
  /** 相对 register 的半音锚点；没有曲线时按等分插值。 */
  pitch: number[];
  /** 逐时刻曲线，优先于 pitch。 */
  pitchCurve?: PitchPoint[];
  /** 从上一事件末尾滑入的秒数。 */
  glide?: number;
  /** 与前一事件连音：不重新起音、不做 release。 */
  tie?: boolean;
  amp: number;
  stress: 0 | 1;
  tone: number | null;
  jitter: number;
  kindOf: SyllableKind;
  phraseId: number;
  terminal: boolean;
  finalSyl: boolean;
  /** 绝对 MIDI 音高，只在写了音名时出现。 */
  notes?: number[];
  /** 在 plan.text 里的字符区间 [srcStart, srcEnd)。 */
  srcStart?: number;
  srcEnd?: number;
  moras?: number;
  nasalOnly?: boolean;
}

export interface PauseEvent {
  kind: 'pause';
  t0: number;
  t1: number;
  reason: string;
  after: 'mora' | 'clause' | 'terminal';
  /** 促音：这一拍的声学由后一事件的 onset 承担，渲染时不留空白。 */
  absorbed?: boolean;
  srcStart?: number;
  srcEnd?: number;
}

export interface RestEvent {
  kind: 'rest';
  t0: number;
  t1: number;
  beats: number;
}

export type PlanEvent = SyllableEvent | PauseEvent | RestEvent;

export interface Cue {
  i: number;
  text: string;
  t0: number;
  t1: number;
  /** 相对 register 的半音；有曲线时是曲线起点。 */
  pitch: number;
  curve?: PitchPoint[];
  note?: string;
  vowel: VowelName;
  onset: OnsetType;
  stress: 0 | 1;
  tone: number | null;
  mouth: Mouth;
  srcStart?: number;
  srcEnd?: number;
  /** render() 加上去的绝对 MIDI 音高。 */
  midi?: number;
}

export interface Plan {
  version: 2;
  text: string;
  mode: PlanMode;
  language: string;
  granularity: Granularity;
  tempo: number;
  register?: number;
  events: PlanEvent[];
  cues: Cue[];
  duration: number;
  truncated: boolean;
  warnings: string[];
}

export interface RenderResult {
  samples: Float32Array;
  sampleRate: number;
  duration: number;
  cues: Cue[];
}

export interface SpeakResult extends RenderResult {
  plan: Plan;
}

/** sing() 的一个音符。 */
export interface ScoreNote {
  /**
   * 歌词。拍数按「占一拍的单元」均分：きょう 是 2 个单元，
   * がっこう 是 が / っ / こ / う 共 4 个（っ 占一拍并被后一辅音吸收）。
   */
  text?: string;
  /** 音名，如 'C4'；与 notes 互斥。 */
  note?: string;
  /** 同一音节内滑音的多个音名。 */
  notes?: string[];
  /** 拍数，默认 1，上限 32。 */
  beats?: number;
  /** 力度倍率，默认 1。 */
  gain?: number;
  /** true 表示默认 0.06 s；数字是秒。 */
  glide?: boolean | number;
  tie?: boolean;
  /** 逐时刻音高曲线。 */
  curve?: PitchPoint[];
}

/** sing() 的一个休符。 */
export interface ScoreRest {
  rest: number;
}

export type ScoreItem = ScoreNote | ScoreRest;

/** render() 也接受手写的最小 plan：version / duration / events 是必需的。 */
export interface RenderablePlan {
  /** 1 会被升级成 2；其他版本抛 BEEP_PLAN_VERSION。 */
  version: number;
  duration: number;
  events: Array<
    (Partial<Omit<SyllableEvent, 'kind' | 't0' | 't1'>> & {kind: 'syl'; t0: number; t1: number})
    | (Partial<Omit<PauseEvent, 'kind' | 't0' | 't1'>> & {kind: 'pause'; t0: number; t1: number})
    | (Partial<Omit<RestEvent, 'kind' | 't0' | 't1'>> & {kind: 'rest'; t0: number; t1: number})
  >;
  cues?: Cue[];
  text?: string;
  tempo?: number;
}

export const VOICES: Readonly<Record<string, Readonly<Voice>>>;
export const VOWELS: Readonly<Record<string, readonly [number, number, number]>>;

export function hash(text: string): number;
export function mouthOf(vowel: string): Mouth;
export function defineVoice(overrides: VoiceOverrides, base?: string | Voice): Voice;
export function analyze(text: string, opts?: AnalyzeOptions): Plan;
export function render(plan: RenderablePlan, opts?: RenderOptions): RenderResult;
export function speak(text: string, opts?: SpeakOptions): SpeakResult;
/**
 * 唱一段乐谱：音符数组，或直接给文本（等价于 speak(text, {noteMarks: 'auto', singing: true})）。
 * 字符串输入同样返回 mode: 'score' 的 plan。
 */
export function sing(score: ScoreItem[] | string, opts?: SingOptions): SpeakResult;
export function toWav(samples: ArrayLike<number>, sampleRate?: number): Uint8Array;
