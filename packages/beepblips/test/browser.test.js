import test from 'node:test';
import assert from 'node:assert/strict';
import {play, toAudioBuffer, toUrl, createQueue} from '../browser.js';

function fakeContext({suspended = false, resumeFails = false} = {}) {
  const ctx = {
    state: suspended ? 'suspended' : 'running',
    currentTime: 0,
    destination: {name: 'destination'},
    sources: [],
    buffers: [],
    createBuffer(channels, length, rate) {
      const data = new Float32Array(length);
      const buffer = {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        data,
        copyToChannel(source) {
          data.set(source);
        },
        getChannelData() {
          return data;
        },
      };
      ctx.buffers.push(buffer);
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
      ctx.sources.push(source);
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
    resume() {
      if (resumeFails) return Promise.reject(new Error('blocked'));
      this.state = 'running';
      return Promise.resolve();
    },
  };
  return ctx;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('toAudioBuffer 复制采样，toUrl 产出 blob URL', () => {
  const context = fakeContext();
  const samples = new Float32Array([0.1, -0.2, 0.3]);
  const buffer = toAudioBuffer(context, samples, 22050);
  assert.equal(buffer.length, 3);
  assert.equal(buffer.sampleRate, 22050);
  assert.deepEqual([...buffer.data], [...samples]);

  const url = toUrl(samples, 22050);
  assert.match(url, /^blob:/);
  URL.revokeObjectURL(url);
});

test('空文本得到一个立即结束的空句柄，不碰 createBuffer', () => {
  const context = fakeContext();
  const handle = play('   ', {context});
  assert.equal(handle.duration, 0);
  assert.equal(handle.buffer, null);
  assert.equal(handle.source, null);
  assert.equal(context.sources.length, 0);
  assert.equal(context.buffers.length, 0);
  assert.equal(handle.started, false);
});

test('toAudioBuffer 对空采样给带 code 的错误', () => {
  const context = fakeContext();
  assert.throws(() => toAudioBuffer(context, new Float32Array(0), 44100),
    (err) => err instanceof Error && err.code === 'BEEP_EMPTY_AUDIO');
});

test('play 默认也建 GainNode，setVolume 随时有效', () => {
  const context = fakeContext();
  const handle = play('hello', {context});
  assert.ok(handle.gainNode);
  assert.equal(handle.gainNode.gain.value, 1);
  handle.setVolume(0.2);
  assert.equal(handle.gainNode.gain.value, 0.2);
  assert.equal(handle.source.target, handle.gainNode);
});

test('resume 失败时队列的 play 会 reject，不会静默成功', async () => {
  const context = fakeContext({suspended: true, resumeFails: true});
  const queue = createQueue({context});
  await assert.rejects(queue.play('one'), /blocked/);
  await assert.rejects(queue.play('two'), /blocked/);
});

test('play 会创建源节点并复用缓存', () => {
  const context = fakeContext();
  const first = play('hello', {context});
  assert.equal(context.sources.length, 1);
  assert.ok(first.source.started, '没有调用 start');
  assert.equal(first.source.buffer, context.buffers[0]);
  assert.equal(first.duration, context.buffers[0].duration);

  const second = play('hello', {context});
  assert.equal(context.sources.length, 2);
  assert.equal(second.buffer, first.buffer, '同样的文本+选项应该复用同一个 AudioBuffer');

  play('hello', {context, pitch: 2});
  assert.equal(context.buffers.length, 2);
});

test('volume 走 GainNode，stop 会停掉源并结束句柄', async () => {
  const context = fakeContext();
  const handle = play('hello', {context, volume: 0.25});
  assert.ok(handle.gainNode, '没有创建 GainNode');
  assert.equal(handle.gainNode.gain.value, 0.25);
  handle.setVolume(0.5);
  assert.equal(handle.gainNode.gain.value, 0.5);
  assert.equal(handle.source.target, handle.gainNode);

  let ended = false;
  handle.ended.then(() => {
    ended = true;
  });
  handle.stop();
  assert.equal(handle.source.stopped, true);
  await tick();
  assert.equal(ended, true);
});

test('挂起的 AudioContext 会先 resume 再 start', async () => {
  const context = fakeContext({suspended: true});
  const handle = play('hello', {context});
  assert.equal(context.sources[0].started, null);
  await handle.ready;
  assert.ok(context.sources[0].started, 'resume 之后应该调用 start');
  assert.equal(context.state, 'running');
});

test('没有 AudioContext 时给出带 code 的错误', () => {
  assert.throws(() => play('hello'),
    (err) => err instanceof Error && err.code === 'BEEP_NO_AUDIO');
});

test('队列串行播放，停止会清掉未开始的条目', async () => {
  const context = fakeContext();
  const queue = createQueue({context});
  const first = queue.play('one');
  const second = queue.play('two');
  await tick();
  assert.equal(context.sources.length, 1, '第二句不该在此时开始');
  context.sources[0].emit('ended');
  await first;
  await tick();
  assert.equal(context.sources.length, 2);
  context.sources[1].emit('ended');
  await second;
  assert.equal(context.sources[1].stopped, false);

  const third = queue.play('three');
  const fourth = queue.play('four');
  await tick();
  queue.stop();
  assert.equal(context.sources[2].stopped, true);
  assert.equal(context.sources.length, 3, '被丢弃的条目不该创建源节点');
  assert.ok(await third, '正在播的那条会返回句柄');
  assert.equal(await fourth, null);
});
