import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, render, speak} from '../beepblips-ext.js';

const EPS = 1e-9;
const SAMPLE_RATE = 44100;
const VIBRATO_OFF = {vibrato: {rate: 0, depth: 0, onset: 0}};

function sameSamples(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

test('analyze 输出 v2 计划：事件按 t0 有序，duration 覆盖最后一个事件（FR-20）', () => {
  const plan = analyze('今天吃白饭？没饭了！');
  assert.equal(plan.version, 2, 'analyze 应输出 Plan v2');
  assert.ok(Array.isArray(plan.events) && plan.events.length > 0, '计划应包含事件');
  let prev = -Infinity;
  for (const ev of plan.events) {
    assert.ok(Number.isFinite(ev.t0) && Number.isFinite(ev.t1),
      '事件时间必须是有限数：' + JSON.stringify([ev.t0, ev.t1]));
    assert.ok(ev.t1 >= ev.t0 - EPS, '事件结束不能早于开始');
    assert.ok(ev.t0 >= prev - EPS, '事件 t0 必须升序：' + ev.t0 + ' < ' + prev);
    prev = ev.t0;
  }
  const end = Math.max(...plan.events.map((ev) => ev.t1));
  assert.ok(plan.duration >= end - EPS,
    'duration ' + plan.duration + ' 应覆盖最后一个事件的结束时间 ' + end);
});

test('JSON 往返后计划仍渲染出完全相同的 cues 与采样（FR-20）', () => {
  const plan = analyze('あ[C4]い[D4]？', {noteMarks: 'auto'});
  const copy = JSON.parse(JSON.stringify(plan));
  const direct = render(plan);
  const roundTrip = render(copy);
  assert.deepEqual(roundTrip.cues, direct.cues, 'JSON 往返后 cues 必须一致');
  assert.equal(roundTrip.samples.length, direct.samples.length, 'JSON 往返后采样长度必须一致');
  assert.ok(sameSamples(direct.samples, roundTrip.samples), 'JSON 往返后采样必须逐字节相同');
});

test('v1 计划自动升级：liquid 变 glide、pitch 锚点变 pitchCurve（FR-21）', () => {
  const v1 = {
    version: 1,
    text: 'a',
    duration: 1.0,
    cues: [{
      i: 0, text: 'a', t0: 0.06, t1: 0.86, pitch: -2, vowel: 'a', onset: 'liquid',
      stress: 0, tone: null, mouth: {open: 1, wide: 0.26666666666666666},
    }],
    events: [{
      kind: 'syl', t0: 0.06, t1: 0.86, text: 'a', wordId: 0, vowels: ['a'],
      onset: {type: 'liquid', lead: 0.036}, coda: null, pitch: [-2, 0, 2],
      amp: 1, stress: 0, tone: null, jitter: 0, phraseId: 0,
    }],
  };
  const out = render(v1, {voice: VIBRATO_OFF, sampleRate: SAMPLE_RATE});
  assert.ok(out.samples.length > 0, 'v1 计划应渲染出非空采样');
  let peak = 0;
  for (const value of out.samples) {
    assert.ok(Number.isFinite(value), 'v1 升级后的采样不能出现 NaN/Infinity');
    if (Math.abs(value) > peak) peak = Math.abs(value);
  }
  assert.ok(peak > 0.05, 'v1 计划应真的发声，实际峰值 ' + peak);
  assert.ok(peak <= 1, '峰值必须被限幅到 1，实际 ' + peak);
  assert.equal(out.duration, v1.duration, 'v1 的 duration 应被保留');

  // 升级函数没有导出，所以用行为验证：v1 的渲染结果必须与「手工升级后」的 v2 计划逐字节相同。
  // 等价 v2：onset.type 'glide'（liquid 的映射），pitchCurve [[0,-2],[0.5,0],[1,2]]（锚点等距展开）。
  // 升级时补出的 phonemes 只被 render 用来读 devoiced，这里省略不影响发声。
  const upgraded = {
    version: 2,
    text: v1.text,
    duration: v1.duration,
    tempo: 1,
    cues: v1.cues,
    events: [{
      ...v1.events[0],
      onset: {type: 'glide', lead: 0.036},
      pitchCurve: [[0, -2], [0.5, 0], [1, 2]],
    }],
  };
  const expected = render(upgraded, {voice: VIBRATO_OFF, sampleRate: SAMPLE_RATE});
  assert.equal(out.samples.length, expected.samples.length, 'v1 与手工升级的 v2 采样长度必须一致');
  assert.ok(sameSamples(out.samples, expected.samples),
    'v1 渲染结果应与 liquid→glide、pitch→pitchCurve 手工升级的 v2 计划逐字节相同');
  assert.deepEqual(out.cues, expected.cues, 'v1 的 cues 应原样保留（含渲染补出的 midi）');
});

test('非法计划版本与结构抛出稳定错误码（FR-21）', () => {
  assert.throws(() => render({version: 3, events: [], duration: 1}),
    (err) => err instanceof TypeError && err.code === 'BEEP_PLAN_VERSION',
    '写明的未来版本应是 BEEP_PLAN_VERSION');
  assert.throws(() => render({}),
    (err) => err instanceof TypeError && err.code === 'BEEP_PLAN',
    '缺 version 应是 BEEP_PLAN');
  assert.throws(() => render({version: 2, events: [{t0: 1, t1: 0}], duration: 1, tempo: 1}),
    (err) => err instanceof TypeError && err.code === 'BEEP_PLAN',
    't1 < t0 的时间倒置应是 BEEP_PLAN');
  assert.throws(() => render({version: 2, events: [], duration: 1}),
    (err) => err instanceof TypeError && err.code === 'BEEP_PLAN',
    'v2 缺 tempo 应是 BEEP_PLAN');
});

test('同输入同 seed 逐字节相同，不同 seed 不同（FR-28）', () => {
  const a = speak('啊啊啊', {seed: 1});
  const b = speak('啊啊啊', {seed: 1});
  const c = speak('啊啊啊', {seed: 2});
  assert.equal(a.samples.length, b.samples.length, '同 seed 的采样长度必须一致');
  assert.ok(sameSamples(a.samples, b.samples), '同 seed 两次渲染必须逐字节相同');
  assert.equal(a.samples.length, c.samples.length, '换 seed 不应改变采样长度');
  assert.ok(!sameSamples(a.samples, c.samples), '不同 seed 的噪声必须不同');
  assert.deepEqual(a.plan.cues.map((cue) => cue.t0), c.plan.cues.map((cue) => cue.t0),
    'seed 只影响噪声，不影响时间轴');
});

test('计划是纯 JSON：可序列化且不含 function/undefined（FR-28）', () => {
  const plan = analyze('あ[C4]い[D4]', {noteMarks: 'auto'});
  let json;
  assert.doesNotThrow(() => { json = JSON.stringify(plan); }, 'plan 必须能 JSON.stringify');
  assert.equal(typeof json, 'string');
  assert.ok(!json.includes('function'), '序列化结果不能含 function');
  assert.ok(!json.includes('undefined'), '序列化结果不能含 undefined');

  // 深走一遍，确保没有函数值混进计划（undefined 属性会被 JSON.stringify 丢弃，不在此列）。
  const walk = (value) => {
    if (value === null) return;
    assert.notEqual(typeof value, 'function', 'plan 里不能有函数');
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
    } else if (typeof value === 'object') {
      for (const item of Object.values(value)) walk(item);
    }
  };
  walk(plan);
});
