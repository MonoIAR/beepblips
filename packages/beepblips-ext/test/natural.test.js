import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, defineVoice, render, sing, speak, VOICES} from '../beepblips-ext.js';

function sampleStats(samples) {
  let peak = 0;
  let sum = 0;
  let sumSq = 0;
  let bad = 0;
  let crossings = 0;
  let previous = null;
  for (const value of samples) {
    if (!Number.isFinite(value)) {
      bad += 1;
      continue;
    }
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
    if (previous !== null && (value >= 0) !== (previous >= 0)) crossings += 1;
    previous = value;
    sum += value;
    sumSq += value * value;
  }
  const n = Math.max(1, samples.length);
  return {
    peak,
    mean: sum / n,
    rms: Math.sqrt(sumSq / n),
    zcr: crossings / n,
    bad,
  };
}

function sliceSeconds(samples, sampleRate, from, to) {
  return samples.slice(Math.round(from * sampleRate), Math.round(to * sampleRate));
}

const FLAT_CONTOURS = {
  decline: [0, 0], statement: 0, comma: 0, question: 0,
  exclaim: 0, ellipsis: 0, accent: 0, cjkAccent: 0,
};

const isVoiceError = (err) => err instanceof TypeError && err.code === 'BEEP_VOICE';

test('natural 预设：字符串与对象选择等价，渲染有限且确定', () => {
  assert.equal(VOICES.natural.model, 'natural');
  assert.equal(VOICES.natural.source, 'lf');

  const text = 'こんにちは、いい天気ですね。';
  const preset = speak(text, {voice: 'natural'});
  const byModel = speak(text, {voice: {model: 'natural'}});
  const bySource = speak(text, {voice: {source: 'lf'}});
  assert.deepEqual(byModel.samples, preset.samples);
  assert.deepEqual(bySource.samples, preset.samples);

  const again = speak(text, {voice: 'natural'});
  assert.deepEqual(again.samples, preset.samples, 'natural 渲染必须是确定性的');

  const stats = sampleStats(preset.samples);
  assert.equal(preset.plan.version, 2);
  assert.equal(stats.bad, 0);
  assert.ok(stats.peak > 0.2 && stats.peak <= 1, `peak ${stats.peak}`);
  assert.ok(stats.rms > 0.05, `rms ${stats.rms}`);
  assert.ok(Math.abs(stats.mean) < 1e-3, `mean ${stats.mean}`);

  const classic = speak(text, {voice: 'reso'});
  assert.notDeepEqual(
    Array.from(preset.samples.slice(0, 4096)),
    Array.from(classic.samples.slice(0, 4096)),
    'natural 应该走新的合成路径',
  );
});

test('natural 扩展参数与自定义 3-5 共振峰校验', () => {
  const voice = defineVoice({
    model: 'natural',
    openQuotient: 0.5,
    speedQuotient: 2,
    cycleJitter: 0.01,
    shimmer: 0.02,
    bandwidthScale: 1.1,
  });
  assert.equal(voice.model, 'natural');
  assert.equal(voice.openQuotient, 0.5);
  assert.equal(voice.register, VOICES.natural.register, '省略 base 时 model: natural 以 natural 预设为底');
  assert.equal(sampleStats(speak('あいうえお', {voice}).samples).bad, 0);

  for (const bad of [
    {model: 'other'},
    {source: 'noise'},
    {openQuotient: 0.1},
    {openQuotient: 1},
    {speedQuotient: 0},
    {speedQuotient: 7},
    {cycleJitter: -0.01},
    {cycleJitter: 0.3},
    {shimmer: 0.6},
    {bandwidthScale: 0.4},
    {bandwidthScale: 2.1},
  ]) {
    assert.throws(() => defineVoice(bad, 'natural'), isVoiceError, JSON.stringify(bad));
  }
  assert.throws(() => speak('あ', {voice: {model: 'other'}}), isVoiceError);

  for (const a of [
    [700, 1300, 2500],
    [700, 1300, 2500, 3500],
    [700, 1300, 2500, 3500, 4500],
  ]) {
    const out = speak('あ', {voice: defineVoice({vowels: {a}}, 'natural')});
    const stats = sampleStats(out.samples);
    assert.equal(stats.bad, 0);
    assert.ok(stats.peak > 0.05);
  }
  const v3 = defineVoice({vowels: {a: [700, 1300, 2500]}}, 'natural');
  const v5 = defineVoice({vowels: {a: [700, 1300, 2500, 3500, 4500]}}, 'natural');
  assert.notDeepEqual(
    Array.from(speak('あ', {voice: v3}).samples),
    Array.from(speak('あ', {voice: v5}).samples),
    '第四、第五共振峰应该真的进入 natural 声道',
  );

  for (const vowels of [
    {a: [700, 1300]},
    {a: [700, 1300, 2500, 3500, 4500, 5500]},
    {a: [700, 1300, 0, 3500, 4500]},
    {a: new Array(5)},
  ]) {
    assert.throws(() => defineVoice({vowels}, 'natural'), /vowels/);
  }
});

test('natural 的声门源与带宽参数会改变输出', () => {
  const base = speak('あ', {voice: 'natural', seed: 7}).samples;
  const steady = speak('あ', {
    voice: defineVoice({cycleJitter: 0, shimmer: 0}, 'natural'),
    seed: 7,
  }).samples;
  const narrow = speak('あ', {
    voice: defineVoice({bandwidthScale: 0.6}, 'natural'),
    seed: 7,
  }).samples;
  assert.notDeepEqual(Array.from(base), Array.from(steady), 'jitter / shimmer 应该改变声门周期');
  assert.notDeepEqual(Array.from(base), Array.from(narrow), 'bandwidthScale 应该改变共振峰带宽');
});

test('natural 覆盖拗音/促音/拨音/无声化/外来语与多语言文本及采样率', () => {
  for (const [text, opts] of [
    ['がっこう', {}],
    ['しんぶん', {}],
    ['きしゃ', {}],
    ['すきです', {}],
    ['ヴァイオリン', {}],
    ['ni3 hao3', {mode: 'pinyin'}],
    ['hello world', {}],
  ]) {
    const out = speak(text, {voice: 'natural', ...opts});
    const stats = sampleStats(out.samples);
    assert.equal(stats.bad, 0, text);
    assert.ok(stats.peak > 0.03 && stats.peak <= 1, `${text}: peak ${stats.peak}`);
    assert.ok(Math.abs(stats.mean) < 1e-3, `${text}: mean ${stats.mean}`);
  }

  for (const sampleRate of [4000, 96000, 384000]) {
    const out = speak('あいうえお', {voice: 'natural', sampleRate});
    const stats = sampleStats(out.samples);
    assert.equal(out.sampleRate, sampleRate);
    assert.equal(stats.bad, 0, `${sampleRate}Hz`);
    assert.ok(stats.peak <= 1, `${sampleRate}Hz peak ${stats.peak}`);
  }

  const sang = sing([{text: 'あ', note: 'C4'}, {text: 'い', note: 'E4', beats: 2}], {voice: 'natural'});
  assert.equal(sang.plan.mode, 'score');
  assert.equal(sampleStats(sang.samples).bad, 0);
});

test('natural 促音：闭口占用被吸收的拍，元音仍在原节拍起音', () => {
  const plan = analyze('がっこう', {tempo: 7});
  const pause = plan.events.find((ev) => ev.kind === 'pause' && ev.absorbed === true);
  const syl = plan.events.find((ev) => ev.kind === 'syl' && ev.text === 'こう');
  assert.ok(pause && syl, 'がっこう 应包含被吸收的促音拍与「こう」');

  const out = render(plan, {voice: 'natural'});
  const sr = out.sampleRate;
  const baseLead = Math.min(syl.onset.lead, (syl.t1 - syl.t0) * 0.45);
  // 吸收拍中部应保持闭口静音；爆破/送气之后，元音在 t0 + baseLead 附近进入。
  const closure = sampleStats(sliceSeconds(out.samples, sr, pause.t0 + 0.04, pause.t1 - 0.015));
  const vowel = sampleStats(sliceSeconds(
    out.samples, sr, syl.t0 + baseLead + 0.03, syl.t0 + baseLead + 0.09,
  ));
  assert.ok(vowel.rms > 0.05, `vowel rms ${vowel.rms}`);
  assert.ok(closure.rms < vowel.rms * 0.01, `closure ${closure.rms} vs vowel ${vowel.rms}`);
});

test('natural 擦音：起音段有接近元音的能量与明显更高的过零率', () => {
  const plan = analyze('さ', {tempo: 7, register: 57, contours: FLAT_CONTOURS});
  const ev = plan.events.find((e) => e.kind === 'syl');
  const out = render(plan, {voice: 'natural', register: 57});
  const sr = out.sampleRate;
  const onset = sampleStats(sliceSeconds(out.samples, sr, ev.t0 + 0.005, ev.t0 + 0.04));
  const vowel = sampleStats(sliceSeconds(out.samples, sr, ev.t0 + 0.08, ev.t0 + 0.12));
  assert.ok(onset.rms > vowel.rms * 0.4 && onset.rms < vowel.rms * 2.5,
    `onset rms ${onset.rms}, vowel rms ${vowel.rms}`);
  assert.ok(onset.zcr > vowel.zcr * 3,
    `onset zcr ${onset.zcr}, vowel zcr ${vowel.zcr}`);
});
