// beepblips-ext/browser 的类型声明（需要 DOM 的 Web Audio 类型）。
import type {ScoreNote, SingOptions, SpeakOptions} from './beepblips-ext.js';

export interface PlayOptions extends SpeakOptions, SingOptions {
  context?: BaseAudioContext;
  destination?: AudioNode;
  /** 音量倍率，默认 1。 */
  volume?: number;
  /** 绝对开始时间（AudioContext 秒），默认 currentTime + 5ms。 */
  when?: number;
  offset?: number;
  loop?: boolean;
}

export type BrowserErrorCode = 'BEEP_NO_AUDIO' | 'BEEP_NO_BLOB' | 'BEEP_EMPTY_AUDIO';

export interface PlayHandle {
  context: BaseAudioContext;
  /** null for empty input (no source node is created). */
  source: AudioBufferSourceNode | null;
  /** null for empty input. */
  buffer: AudioBuffer | null;
  /** Always present for a non-empty handle; null on the empty handle. */
  gainNode: GainNode | null;
  duration: number;
  /** resume() completes and start() is scheduled; rejects if resume() fails. */
  ready: Promise<void>;
  /** 播完或被 stop()。 */
  ended: Promise<void>;
  readonly started: boolean;
  stop(): void;
  setVolume(value: number): void;
}

export interface Queue {
  /** 排进队列；正在播完（或 stop）之后才轮到下一条。 */
  play(input: string | ScoreNote[], opts?: PlayOptions): Promise<PlayHandle | null>;
  /** 停掉当前这条，并丢弃还没开始的。 */
  stop(): void;
}

export function toAudioBuffer(context: BaseAudioContext, samples: Float32Array, sampleRate?: number): AudioBuffer;
export function toUrl(samples: Float32Array, sampleRate?: number): string;
/**
 * 文本 → 播放句柄；传数组时按 sing() 的乐谱渲染。
 * 选项里含函数值（pitchAutomation）时跳过缓存直接渲染。
 */
export function play(input: string | ScoreNote[], opts?: PlayOptions): PlayHandle;
export function createQueue(defaults?: PlayOptions): Queue;
