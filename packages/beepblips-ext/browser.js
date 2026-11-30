// beepblips-ext/browser —— 浏览器里的播放层：AudioBuffer、播放队列、缓存键。
//
// 核心 beepblips-ext.js 保持零 I/O、零 AudioContext；这一层是可选入口：
//   import {play} from '@monoiar/beepblips-ext/browser';
//   button.addEventListener('click', () => play('ok!', {voice: 'reso'}));
//   play([{text: 'あ', note: 'C4', beats: 1}]);   // 乐谱数组也能直接播
//
// 所有函数都接受一个 AudioContext（opts.context），方便在游戏循环里复用同一个上下文。

import {sing, speak, toWav} from './beepblips-ext.js';

/** 播放/调度用的选项，不参与缓存键；其余传给 speak() 的参数一律参与。 */
const PLAYBACK_KEYS = new Set(['context', 'destination', 'volume', 'when', 'offset', 'loop']);

let sharedContext = null;
const bufferCache = new WeakMap(); // AudioContext -> Map(key -> AudioBuffer)
/** 每个 AudioContext 最多缓存这么多句；再往里塞就淘汰最久没用的那条。 */
const MAX_CACHED_BUFFERS = 64;

/** 写缓存并按 LRU 淘汰：Map 的插入顺序就是使用顺序。 */
function remember(map, key, buffer) {
  if (map.has(key)) map.delete(key);
  map.set(key, buffer);
  while (map.size > MAX_CACHED_BUFFERS) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
}

/** 延迟创建共享 AudioContext；不要在 import 时就建，会撞上自动播放策略。 */
function defaultContext() {
  const Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Ctx) {
    const err = new Error('No AudioContext in this environment; pass opts.context');
    err.code = 'BEEP_NO_AUDIO';
    throw err;
  }
  if (!sharedContext) sharedContext = new Ctx();
  return sharedContext;
}

/** 选项里含函数值（pitchAutomation）时不能进缓存键，直接渲染（FR-3）。 */
function hasFunction(value) {
  if (typeof value === 'function') return true;
  if (Array.isArray(value)) return value.some(hasFunction);
  if (!value || typeof value !== 'object') return false;
  return Object.values(value).some(hasFunction);
}

/** 参与缓存键的选项：去掉播放专用的 context / destination / volume 等。 */
function cacheableOptions(opts = {}) {
  const out = {};
  for (const key of Object.keys(opts).sort()) {
    if (PLAYBACK_KEYS.has(key)) continue;
    const value = opts[key];
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

/** 一段输入（文本或乐谱）+ 渲染选项的缓存键；同样的键一定得到同样的采样。 */
function cacheKey(text, opts = {}) {
  const input = typeof text === 'string' ? String(text) : sortObject(text ?? []);
  const out = {input, opts: {}};
  for (const [key, value] of Object.entries(cacheableOptions(opts))) {
    out.opts[key] = sortObject(value);
  }
  return JSON.stringify(out);
}

function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = sortObject(value[key]);
  return out;
}

/** 采样 → AudioBuffer，方便塞进任何 Web Audio 图。 */
export function toAudioBuffer(context, samples, sampleRate = 44100) {
  if (!context || typeof context.createBuffer !== 'function') {
    const err = new Error('toAudioBuffer needs an AudioContext');
    err.code = 'BEEP_NO_AUDIO';
    throw err;
  }
  if (!samples || !samples.length) {
    // Web Audio 的 createBuffer 不接受 0 帧；空文本在核心是合法的，这里给明确错误。
    const err = new Error('toAudioBuffer needs at least one sample; speak("") returns an empty buffer');
    err.code = 'BEEP_EMPTY_AUDIO';
    throw err;
  }
  const buffer = context.createBuffer(1, samples.length, sampleRate);
  if (typeof buffer.copyToChannel === 'function') buffer.copyToChannel(samples, 0);
  else buffer.getChannelData(0).set(samples);
  return buffer;
}

/** 采样 → 可以直接丢给 <audio> 的 Blob URL；用完记得 URL.revokeObjectURL。 */
export function toUrl(samples, sampleRate = 44100) {
  if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    const err = new Error('Blob URLs are not available in this environment');
    err.code = 'BEEP_NO_BLOB';
    throw err;
  }
  const bytes = toWav(samples, sampleRate);
  return URL.createObjectURL(new Blob([bytes], {type: 'audio/wav'}));
}

/**
 * 渲染并播放；返回句柄（stop / ended / buffer / duration）。
 * @param {string|Array<object>} text 文本，或 sing() 的乐谱数组
 */
export function play(text, opts = {}) {
  const context = opts.context ?? defaultContext();
  const buffer = bufferFor(context, text, opts);
  if (!buffer) return emptyHandle(context);
  const gainValue = opts.volume ?? 1;
  const destination = opts.destination ?? context.destination;

  const source = context.createBufferSource();
  source.buffer = buffer;
  if (opts.loop) source.loop = true;

  // 始终留一个 GainNode：这样 handle.setVolume() 在任何句柄上都有效。
  const gainNode = context.createGain();
  gainNode.gain.value = gainValue;
  source.connect(gainNode);
  gainNode.connect(destination);

  let stopped = false;
  let started = false;
  let finish;
  const ended = new Promise((resolve) => {
    finish = resolve;
  });
  const start = () => {
    if (stopped || started) return;
    started = true;
    const when = typeof opts.when === 'number' ? opts.when : context.currentTime + 0.005;
    try {
      source.start(when, opts.offset ?? 0);
    } catch {
      // 某些实现重复 start 会抛；忽略即可，句柄照样可用。
      started = false;
      finish();
    }
  };

  // 用户手势里调用时，这把锁会同步解锁；否则等 resume 完成再排程。
  const ready = context.state === 'suspended' && typeof context.resume === 'function'
    ? Promise.resolve(context.resume()).then(start, (err) => {
      finish();
      throw err;
    })
    : (start(), Promise.resolve());
  // 调用方可能只关心 ended；给 ready 挂一个空 catch，避免无人接管时冒 unhandled rejection。
  ready.catch(() => {});

  if (typeof source.addEventListener === 'function') {
    source.addEventListener('ended', () => finish(), {once: true});
  }

  const handle = {
    context,
    source,
    buffer,
    gainNode,
    duration: buffer.duration,
    ready,
    ended,
    get started() {
      return started;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      try {
        source.stop();
      } catch {
        // 没开始或已结束时 stop 会抛 DOMException，按已停止处理。
      }
      finish();
    },
    setVolume(value) {
      gainNode.gain.value = Number(value) || 0;
    },
  };
  return handle;
}

/** 空文本/纯标点的句柄：不建 AudioBuffer，立即结束。 */
function emptyHandle(context) {
  const handle = {
    context,
    source: null,
    buffer: null,
    gainNode: null,
    duration: 0,
    ready: Promise.resolve(),
    ended: Promise.resolve(),
    started: false,
    stop() {},
    setVolume() {},
  };
  return handle;
}

function bufferFor(context, text, opts) {
  // 函数值选项（pitchAutomation）无法序列化，跳过缓存直接渲染，避免不同回调命中同一个键
  const cacheable = !hasFunction(cacheableOptions(opts));
  const key = cacheable ? cacheKey(text, opts) : null;
  let map = null;
  if (cacheable) {
    map = bufferCache.get(context);
    if (!map) {
      map = new Map();
      bufferCache.set(context, map);
    }
    const hit = map.get(key);
    if (hit) {
      // 命中即刷新使用顺序，常用的句子不会被长对白挤掉
      remember(map, key, hit);
      return hit;
    }
  }
  const result = typeof text === 'string' ? speak(text, opts) : sing(text, opts);
  if (!result.samples.length) return null;
  const buffer = toAudioBuffer(context, result.samples, result.sampleRate);
  if (map) remember(map, key, buffer);
  return buffer;
}

/**
 * 串行播放队列：连续的对白不会叠在一起，默认参数会被每条复用。
 *   const voice = createQueue({voice: 'warm'});
 *   voice.play('第一句'); voice.play('第二句');
 */
export function createQueue(defaults = {}) {
  let chain = Promise.resolve();
  let generation = 0;
  const handles = new Set();

  const run = (text, opts) => {
    const mine = generation;
    const job = chain.then(async () => {
      if (mine !== generation) return null;
      const handle = play(text, {...defaults, ...opts});
      handles.add(handle);
      try {
        await handle.ready;
        await handle.ended;
      } finally {
        handles.delete(handle);
      }
      return handle;
    });
    chain = job.then(() => {}, () => {});
    return job;
  };

  return {
    play: run,
    /** 停掉当前这一条，并丢弃还没开始的。 */
    stop() {
      generation += 1;
      for (const handle of handles) handle.stop();
      handles.clear();
      chain = Promise.resolve();
    },
  };
}
