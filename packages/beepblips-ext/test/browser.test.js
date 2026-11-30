import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {play, toUrl} from '../browser.js';

/** 够浏览器层用的最小 AudioContext：记录 createBuffer 的次数和源节点。 */
function fakeContext() {
  const context = {
    state: 'running',
    currentTime: 0,
    destination: {name: 'destination'},
    buffers: [],
    sources: [],
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      const buffer = {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        copyToChannel(source) {
          data.set(source);
        },
        getChannelData() {
          return data;
        },
      };
      context.buffers.push(buffer);
      return buffer;
    },
    createBufferSource() {
      const listeners = new Map();
      const source = {
        buffer: null,
        loop: false,
        started: null,
        stopped: false,
        connect(node) {
          this.target = node;
          return node;
        },
        start(when, offset) {
          this.started = {when, offset};
        },
        stop() {
          this.stopped = true;
        },
        addEventListener(type, handler) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(handler);
        },
        emit(type) {
          for (const handler of listeners.get(type) ?? []) handler();
        },
      };
      context.sources.push(source);
      return source;
    },
    createGain() {
      return {
        gain: {value: 1},
        connect(node) {
          return node;
        },
      };
    },
  };
  return context;
}

test('AC-3：play 返回句柄，ended 可以 await，stop 不抛', async () => {
  const context = fakeContext();
  const handle = play('hi', {context});
  assert.ok(handle, 'play 应该返回句柄');
  assert.ok(handle.duration > 0, `句柄时长应该大于 0（实际 ${handle.duration}）`);
  assert.equal(handle.started, true, 'running 的 context 应该立即 start');
  assert.ok(handle.source.started, '源节点应该被 start');

  handle.stop();
  await handle.ended;
  assert.doesNotThrow(() => handle.stop(), '重复 stop 不应该抛错');
});

test('AC-3：toUrl 用 Blob URL 返回 blob: 字符串', (t) => {
  const original = URL.createObjectURL;
  URL.createObjectURL = () => 'blob:x';
  t.after(() => {
    URL.createObjectURL = original;
  });

  const url = toUrl(new Float32Array([0.1, -0.2, 0.3]), 22050);
  assert.equal(typeof url, 'string', 'toUrl 应该返回字符串');
  assert.ok(url.startsWith('blob:'), `toUrl 应该返回 blob: 开头的 URL（实际 ${url}）`);
});

test('AC-3：play 接受乐谱数组，句柄 duration 大于 0', () => {
  const context = fakeContext();
  const handle = play([{text: 'あ', note: 'C4', beats: 2}], {context});
  assert.ok(handle.duration > 0, '乐谱数组也应该得到有时长的句柄');
  assert.ok(handle.buffer, '乐谱数组应该创建 AudioBuffer');
  assert.equal(context.buffers.length, 1, '乐谱数组应该只创建一个缓冲');
});

test('AC-3：缓存键区分 kana / particles / singing / 乐谱数组', () => {
  const context = fakeContext();
  const count = () => context.buffers.length;

  play('hi', {context});
  assert.equal(count(), 1, '第一次 play 应该渲染一个缓冲');
  play('hi', {context});
  assert.equal(count(), 1, '相同文本和选项应该复用缓存，不重新渲染');

  play('hi', {context, kana: 'natural'});
  assert.equal(count(), 2, '{kana:natural} 应该使用独立的缓存键');
  play('hi', {context, kana: 'plain'});
  assert.equal(count(), 3, '{kana:plain} 不能命中 {kana:natural} 的缓存');

  play('hi', {context, particles: 'auto'});
  assert.equal(count(), 4, '{particles:auto} 应该使用独立的缓存键');
  play('hi', {context, particles: 'off'});
  assert.equal(count(), 5, '{particles:off} 不能命中 {particles:auto} 的缓存');

  play('hi', {context, singing: true});
  assert.equal(count(), 6, '{singing:true} 应该使用独立的缓存键');
  play('hi', {context});
  assert.equal(count(), 6, '不带 singing 的默认参数仍应命中原来的缓存');

  const scoreA = [{text: 'あ', note: 'C4'}];
  const scoreB = [{text: 'い', note: 'D4'}];
  play(scoreA, {context});
  assert.equal(count(), 7, '乐谱数组应该使用独立的缓存键');
  play(scoreA, {context});
  assert.equal(count(), 7, '同一个乐谱数组应该复用缓存');
  play(scoreB, {context});
  assert.equal(count(), 8, '不同乐谱数组应该产生不同的缓冲');
});

test('AC-3：含函数值的选项每次都重新渲染，不报错', () => {
  const context = fakeContext();
  const before = context.buffers.length;
  const automation = () => [[0, 0], [1, 0]];

  assert.doesNotThrow(() => {
    play('hi', {context, pitchAutomation: automation});
  }, '带 pitchAutomation 的 play 不应抛错');
  assert.equal(context.buffers.length, before + 1, '函数值选项不能进缓存，第一次应渲染新缓冲');

  assert.doesNotThrow(() => {
    play('hi', {context, pitchAutomation: automation});
  }, '重复调用也不应抛错');
  assert.equal(context.buffers.length, before + 2, '每次带函数值选项都应该重新渲染');
});

test('AC-3：buffer 缓存有上限，超过 64 句淘汰最久没用的', () => {
  const context = fakeContext();
  // 低采样率让 66 次渲染保持在毫秒级
  const opts = {context, sampleRate: 4000};

  play('あ', opts);
  assert.equal(context.buffers.length, 1, '第一句创建 1 个 AudioBuffer');
  play('あ', opts);
  assert.equal(context.buffers.length, 1, '同一句第二次命中缓存');

  for (let i = 0; i < 64; i += 1) play('あ' + 'い'.repeat(i + 1), opts);
  const filled = context.buffers.length;
  assert.equal(filled, 65, '缓存里此时有 65 个不同的句子键');

  play('あ', opts);
  assert.equal(context.buffers.length, filled + 1, '最早的那句已经被淘汰，需要重新渲染');
});

test('AC-3：browser.js 源码不导入 node: 内置模块', () => {
  const source = readFileSync(fileURLToPath(new URL('../browser.js', import.meta.url)), 'utf8');
  assert.doesNotMatch(source, /(?:from\s+|import\s*\(\s*)['"]node:/, 'browser.js 不能导入 node: 内置模块');
  assert.doesNotMatch(source, /\brequire\s*\(/, 'browser.js 不能使用 CommonJS require');
});
