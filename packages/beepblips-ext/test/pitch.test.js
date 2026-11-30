import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, render} from '../beepblips-ext.js';

const SAMPLE_RATE = 44100;
/** 关掉颤音，让自相关只看到 pitchCurve。 */
const VIBRATO_OFF = {vibrato: {rate: 0, depth: 0, onset: 0}};

const mtof = (midi) => 440 * 2 ** ((midi - 69) / 12);

function makeSyl(over = {}) {
  return {
    kind: 'syl',
    t0: 0.06,
    t1: 5.06,
    text: 'あ',
    wordId: 0,
    phonemes: {onset: {type: 'none', place: null, voiced: false, symbol: null}, vowel: 'a'},
    onset: {type: 'none', lead: 0, symbol: null},
    coda: null,
    vowels: ['a'],
    pitch: [0],
    amp: 1,
    stress: 0,
    tone: null,
    jitter: 0,
    kindOf: 'kana',
    phraseId: 0,
    terminal: false,
    finalSyl: true,
    ...over,
  };
}

function makePlan(events, over = {}) {
  return {
    version: 2,
    text: 'あ',
    mode: 'score',
    language: 'ja',
    granularity: 'syllable',
    tempo: 1,
    events,
    cues: [],
    duration: 5.06,
    ...over,
  };
}

function sameSamples(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * 归一化自相关估基频：取 minLag 之后的第一个局部极大值，再用抛物线插值细化。
 * 不能直接取全局最大值——稳定长音在 2、3 倍周期上的相关同样高，会被次谐波抢走；
 * 第一个局部峰才落在基音周期上。
 */
function estimateF0(samples, sampleRate, fromSec, durSec) {
  const from = Math.max(0, Math.floor(fromSec * sampleRate));
  const window = samples.subarray(from, from + Math.floor(durSec * sampleRate));
  const minLag = Math.floor(sampleRate / 1000);
  const maxLag = Math.min(Math.floor(sampleRate / 80), window.length - 2);
  const corr = new Float64Array(maxLag + 2);
  let energy = 0;
  for (let i = 0; i < window.length; i += 1) energy += window[i] * window[i];
  for (let lag = minLag - 1; lag <= maxLag; lag += 1) {
    let sum = 0;
    let delayed = 0;
    for (let i = 0; i + lag < window.length; i += 1) {
      sum += window[i] * window[i + lag];
      delayed += window[i + lag] * window[i + lag];
    }
    corr[lag] = sum / (Math.sqrt(energy * delayed) || 1);
  }
  for (let lag = minLag; lag < maxLag; lag += 1) {
    if (corr[lag] > 0.5 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) {
      const a = corr[lag - 1];
      const b = corr[lag];
      const c = corr[lag + 1];
      const den = a - 2 * b + c;
      const delta = den === 0 ? 0 : (0.5 * (a - c)) / den;
      return sampleRate / (lag + delta);
    }
  }
  return 0;
}

test('pitchCurve 真的改变基频：25%/50%/75% 处与线性插值误差 < 2%（FR-18）', () => {
  const curve = [[0, 0], [0.5, 3], [1, 1]];
  const register = 60;
  const plan = makePlan([makeSyl({pitchCurve: curve})]);
  const out = render(plan, {voice: {register, ...VIBRATO_OFF}, sampleRate: SAMPLE_RATE});
  assert.ok(out.samples.length > 0, 'pitchCurve 计划应渲染出采样');

  const t0 = 0.06;
  const span = 5.0;
  const win = 0.05;
  for (const p of [0.25, 0.5, 0.75]) {
    // 分段线性：[0,0]→[0.5,3] 上升，[0.5,3]→[1,1] 下降。
    const expected = p <= 0.5 ? 6 * p : 3 - 4 * (p - 0.5);
    const expectedHz = mtof(register + expected);
    const measured = estimateF0(out.samples, out.sampleRate, t0 + p * span - win / 2, win);
    const rel = Math.abs(measured - expectedHz) / expectedHz;
    assert.ok(rel < 0.02, 'p=' + p + '：估计 ' + measured.toFixed(2) + 'Hz，线性插值应为 '
      + expectedHz.toFixed(2) + 'Hz（相对误差 ' + (rel * 100).toFixed(2) + '%）');
  }
});

test('render 后的 cue.curve 与曲线一致，cue.pitch 等于曲线起点（FR-18）', () => {
  const curve = [[0, 0], [0.5, 3], [1, 1]];
  const plan = analyze('あ', {tempo: 1, pitchAutomation: () => curve});
  assert.deepEqual(plan.events[0].pitchCurve, curve, 'automation 的曲线应写进事件');
  const out = render(plan, {voice: VIBRATO_OFF});
  assert.deepEqual(out.cues[0].curve, curve, 'render 后的 cue.curve 应与曲线一致');
  assert.equal(out.cues[0].pitch, curve[0][1], 'cue.pitch 应是曲线起点');
});

test('curve 归一化：升序、钳制到 [0,1]、同一进度保留后者（FR-18）', () => {
  const cases = [
    [[[1, 0], [0, 2]], [[0, 2], [1, 0]]],
    [[[-1, 4], [2, 5]], [[0, 4], [1, 5]]],
    [[[0, 1], [0.5, 2], [0.5, 3]], [[0, 1], [0.5, 3]]],
    [[[0.3, 7], [0.3, 8], [0.1, 1]], [[0.1, 1], [0.3, 8]]],
  ];
  for (const [input, expected] of cases) {
    const plan = makePlan([makeSyl({pitchCurve: input.map((point) => point.slice())})]);
    render(plan, {voice: VIBRATO_OFF, sampleRate: 8000});
    assert.deepEqual(plan.events[0].pitchCurve, expected,
      '归一化 ' + JSON.stringify(input) + ' 后应得到 ' + JSON.stringify(expected));
  }
});

test('NaN 或非数值的曲线点抛 BEEP_PITCH（FR-18）', () => {
  for (const curve of [[[NaN, 0]], [[0, NaN]], [[0, Infinity]], [['0', 1]], [[0]]]) {
    const plan = makePlan([makeSyl({pitchCurve: curve})]);
    assert.throws(() => render(plan, {voice: VIBRATO_OFF, sampleRate: 8000}),
      (err) => err instanceof TypeError && err.code === 'BEEP_PITCH',
      '曲线 ' + JSON.stringify(curve) + ' 应被拒绝');
  }
});

test('pitchAutomation 每个音节调用一次，返回的曲线写进 plan 和 cue（FR-19）', () => {
  const calls = [];
  const plan = analyze('あいう。', {
    pitchAutomation: (ctx) => {
      calls.push(ctx);
      return [[1, 0], [0, 2]];
    },
  });
  assert.equal(plan.cues.length, 3, 'あいう。 有 3 个音节');
  assert.equal(calls.length, plan.cues.length, '每个音节恰好调用一次 pitchAutomation');
  for (const [i, ctx] of calls.entries()) {
    assert.equal(ctx.index, i, 'ctx.index 应是音节序号');
    assert.equal(typeof ctx.text, 'string', 'ctx.text 应是字符串');
    assert.ok(ctx.text.length > 0, 'ctx.text 不应为空');
    assert.equal(typeof ctx.vowel, 'string', 'ctx.vowel 应是字符串');
    assert.equal(ctx.kindOf, 'kana', 'ctx.kindOf 应是音节种类');
    assert.equal(typeof ctx.terminal, 'boolean', 'ctx.terminal 应是布尔值');
    assert.equal(typeof ctx.finalSyl, 'boolean', 'ctx.finalSyl 应是布尔值');
    assert.equal(ctx.syllable.kind, 'syl', 'ctx.syllable 应是已经算好韵律的 v2 事件');
  }
  assert.equal(calls[0].terminal, false, '句首不是句末');
  assert.equal(calls[0].finalSyl, false, '句首不是小句末');
  assert.equal(calls.at(-1).terminal, true, '最后一个音节是句末');
  assert.equal(calls.at(-1).finalSyl, true, '最后一个音节是小句末');

  const sorted = [[0, 2], [1, 0]];
  for (const ev of plan.events.filter((e) => e.kind === 'syl')) {
    assert.deepEqual(ev.pitchCurve, sorted, '乱序返回的曲线应排序后写进事件');
  }
  for (const cue of plan.cues) {
    assert.deepEqual(cue.curve, sorted, 'cue.curve 与事件曲线同步');
    assert.equal(cue.pitch, 2, 'cue.pitch 是归一化后曲线的起点');
  }
  const rendered = render(plan);
  for (const cue of rendered.cues) {
    assert.deepEqual(cue.curve, sorted, 'render 后的 cue 仍带同一条曲线');
    assert.equal(cue.pitch, 2, 'render 后的 cue.pitch 仍是曲线起点');
  }
});

test('pitchAutomation 的非法返回抛 BEEP_PITCH，回调自己的异常原样上抛（FR-19）', () => {
  for (const result of [[[0, NaN]], {}, [], 'curve']) {
    assert.throws(() => analyze('あ', {pitchAutomation: () => result}),
      (err) => err instanceof TypeError && err.code === 'BEEP_PITCH',
      '返回 ' + JSON.stringify(result) + ' 应被拒绝');
  }
  const boom = new Error('回调自己炸了');
  assert.throws(() => analyze('あ', {pitchAutomation: () => { throw boom; }}),
    (err) => err === boom, '回调抛出的错误必须原样上抛，不能被包装成 BEEP_PITCH');
  const plain = analyze('あ', {pitchAutomation: () => undefined});
  assert.equal(plain.events[0].pitchCurve, undefined, '返回 undefined 表示不覆盖曲线');
});

test('没有 curve 时退回 v1 的 pitch 锚点，渲染结果与显式曲线逐字节相同（FR-18）', () => {
  const events = (over) => makePlan([makeSyl({pitch: [-2, 0, 2], t0: 0.06, t1: 2.06, ...over})],
    {duration: 2.06});
  const anchors = events({});
  const explicit = events({pitchCurve: [[0, -2], [0.5, 0], [1, 2]]});
  const a = render(anchors, {voice: VIBRATO_OFF, sampleRate: SAMPLE_RATE});
  const b = render(explicit, {voice: VIBRATO_OFF, sampleRate: SAMPLE_RATE});
  assert.equal(a.samples.length, b.samples.length, '两种写法的采样长度必须一致');
  assert.ok(sameSamples(a.samples, b.samples), 'pitch 锚点与等价 pitchCurve 必须逐字节相同');
});
