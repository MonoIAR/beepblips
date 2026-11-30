import test from 'node:test';
import assert from 'node:assert/strict';
import {defineVoice, sing, speak, VOICES} from '../beepblips-ext.js';

/**
 * 用 Hann 窗做朴素 DFT，返回 [t0, t0 + seconds) 这段的幅度谱质心（Hz）。
 * 只统计 1..N/2 的正频率 bin，跳过直流，避免静音段零偏置拉低质心。
 */
function spectralCentroid(samples, sampleRate, t0, seconds) {
  const from = Math.max(0, Math.round(t0 * sampleRate));
  const n = Math.max(16, Math.round(seconds * sampleRate));
  const windowed = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    windowed[i] = (samples[from + i] ?? 0) * hann;
  }
  // 预先造一张 cos/sin 表，避免在 O(N^2) 的循环里反复调用三角函数。
  const cosTable = new Float64Array(n);
  const sinTable = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const angle = (2 * Math.PI * i) / n;
    cosTable[i] = Math.cos(angle);
    sinTable[i] = Math.sin(angle);
  }
  let weighted = 0;
  let total = 0;
  const half = Math.floor(n / 2);
  for (let k = 1; k <= half; k += 1) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i += 1) {
      const index = (k * i) % n;
      re += windowed[i] * cosTable[index];
      im -= windowed[i] * sinTable[index];
    }
    const magnitude = Math.hypot(re, im);
    weighted += ((k * sampleRate) / n) * magnitude;
    total += magnitude;
  }
  return total > 0 ? weighted / total : 0;
}

/** 采样的峰值、直流均值与非法值个数。 */
function sampleStats(samples) {
  let peak = 0;
  let sum = 0;
  let bad = 0;
  for (const value of samples) {
    if (!Number.isFinite(value)) bad += 1;
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
    sum += value;
  }
  return {peak, mean: sum / Math.max(1, samples.length), bad};
}

test('AC-7：はしさ 的辅音段谱质心 は < し < さ，相邻比值大于 1.10', () => {
  const out = speak('はしさ', {kana: 'plain', tempo: 4});
  const syllables = out.plan.events.filter((event) => event.kind === 'syl');
  assert.equal(out.plan.cues.length, 3, 'はしさ 应该得到三个 cue');

  const centroids = out.plan.cues.map((cue) => {
    const syllable = syllables.find((event) => event.t0 === cue.t0);
    assert.ok(syllable, `找不到 cue "${cue.text}" 对应的音节事件`);
    assert.ok(syllable.onset.lead > 0, `"${cue.text}" 应该带辅音 lead`);
    return spectralCentroid(out.samples, out.sampleRate, cue.t0, 0.9 * syllable.onset.lead);
  });

  assert.ok(
    centroids[0] < centroids[1],
    `は 的质心 ${centroids[0].toFixed(0)}Hz 应低于 し 的 ${centroids[1].toFixed(0)}Hz`,
  );
  assert.ok(
    centroids[1] < centroids[2],
    `し 的质心 ${centroids[1].toFixed(0)}Hz 应低于 さ 的 ${centroids[2].toFixed(0)}Hz`,
  );
  assert.ok(
    centroids[1] / centroids[0] > 1.10,
    `し/は 的质心比值 ${(centroids[1] / centroids[0]).toFixed(3)} 应大于 1.10`,
  );
  assert.ok(
    centroids[2] / centroids[1] > 1.10,
    `さ/し 的质心比值 ${(centroids[2] / centroids[1]).toFixed(3)} 应大于 1.10`,
  );
});

test('促音：こ 之前的短时能量已经跌到接近 0', () => {
  const out = speak('がっこう');
  const ko = out.plan.cues.find((cue) => cue.text === 'こう');
  assert.ok(ko, 'がっこう 应该得到 が / こう 两个 cue，这样才好定位促音');

  const win = 0.01;
  const hop = 0.005;
  const start = Math.max(0, ko.t0 - 0.25);
  const end = ko.t0 + 0.06;
  const windows = [];
  for (let t = start; t + win <= end + 1e-12; t += hop) {
    const from = Math.round(t * out.sampleRate);
    const count = Math.round(win * out.sampleRate);
    let energy = 0;
    for (let i = 0; i < count; i += 1) {
      const value = out.samples[from + i] ?? 0;
      energy += value * value;
    }
    windows.push({t, rms: Math.sqrt(energy / count)});
  }
  assert.ok(windows.length > 0, '扫描区间里应该有 10ms 窗');

  const loudest = Math.max(...windows.map((item) => item.rms));
  assert.ok(loudest > 0, '扫描区间里应该有声音');
  const threshold = loudest * 0.01;

  // 只看 こ 开始之前：找到最后一个高于阈值的窗，再取它之后第一个低于阈值的窗。
  let lastLoud = null;
  let dropAt = null;
  for (const item of windows) {
    if (item.t >= ko.t0) break;
    if (item.rms > threshold) {
      lastLoud = item.t;
    } else if (lastLoud !== null) {
      dropAt = item.t;
      break;
    }
  }

  assert.ok(dropAt !== null, '应在 こ 之前找到从有声跌到接近 0 的窗');
  assert.ok(
    dropAt < ko.t0,
    `能量跌到接近 0 的起点 ${dropAt.toFixed(4)}s 应该早于 こ.t0 ${ko.t0.toFixed(4)}s`,
  );
});

test('AC-18：各声线采样全部有限、峰值合法、没有明显直流', () => {
  for (const name of ['reso', 'warm', 'robot', 'squeak', 'ghost', 'giant', 'radio', '8bit', 'cat', 'villain']) {
    const out = speak('こんにちは', {voice: name});
    const {peak, mean, bad} = sampleStats(out.samples);
    assert.equal(bad, 0, `${name} 出现了 NaN/Infinity`);
    assert.ok(peak > 0.05 && peak <= 1, `${name} 的峰值 ${peak} 应该落在 (0.05, 1]`);
    assert.ok(Math.abs(mean) < 1e-3, `${name} 的直流偏移 ${mean} 应该小于 1e-3`);
  }
});

test('采样率 4000 / 96000 / 384000 都不产生非法采样，峰值不超过 1', () => {
  for (const sampleRate of [4000, 96000, 384000]) {
    const out = speak('あ', {sampleRate});
    const {peak, bad} = sampleStats(out.samples);
    assert.equal(out.sampleRate, sampleRate, `sampleRate 应该原样返回 ${sampleRate}`);
    assert.equal(bad, 0, `${sampleRate}Hz 出现了非法采样`);
    assert.ok(peak <= 1, `${sampleRate}Hz 的峰值 ${peak} 应该不超过 1`);
    assert.ok(out.samples.length > 0, `${sampleRate}Hz 应该有采样`);
  }
});

test('空文本渲染出空采样、零时长、没有 cue', () => {
  const out = speak('');
  assert.equal(out.samples.length, 0, '空文本不该产生采样');
  assert.equal(out.duration, 0, '空文本的时长应该是 0');
  assert.equal(out.cues.length, 0, '空文本不该产生 cue');
  assert.equal(out.plan.events.length, 0, '空文本的 plan 不该有事件');
});

test('maxDuration 截断落在 rest 时不崩，truncated 为 true', () => {
  // 两个休止拍在默认 tempo 下远超 0.2s，截断点必然落在休止中间。
  const out = sing([{rest: 2}, {text: 'あ', note: 'C4'}], {maxDuration: 0.2});
  assert.equal(out.plan.truncated, true, 'maxDuration 截断后 plan.truncated 应为 true');
  assert.equal(out.plan.events.at(-1).kind, 'rest', '截断应该正好落在 rest 事件上');
  assert.ok(out.samples.length > 0, '即使只剩休止，渲染也应该给出时间轴');
  const {bad} = sampleStats(out.samples);
  assert.equal(bad, 0, '截断后的采样不应出现 NaN/Infinity');
});

test('AC-10：defineVoice 深合并仍工作，非法 voice 抛 BEEP_VOICE', () => {
  const voice = defineVoice({register: 60, vibrato: {depth: 0.02}});
  assert.equal(voice.register, 60, '显式覆盖的 register 应该生效');
  assert.equal(voice.vibrato.depth, 0.02, '嵌套的 vibrato.depth 应该被深度合并');
  assert.equal(voice.vibrato.rate, VOICES.reso.vibrato.rate, '未覆盖的 vibrato.rate 应该保留基础声线的值');
  assert.equal(voice.articulation.release, VOICES.reso.articulation.release, '未覆盖的 articulation 应该保留');

  const isVoiceError = (err) => err instanceof TypeError && err.code === 'BEEP_VOICE';
  assert.throws(() => defineVoice({source: 'noise'}), isVoiceError, '非法 source 应该抛 BEEP_VOICE');
  assert.throws(() => defineVoice({register: 999}), isVoiceError, '越界的 register 应该抛 BEEP_VOICE');
  assert.throws(() => speak('あ', {voice: 'nobody'}), isVoiceError, '未知声线名应该抛 BEEP_VOICE');

  const out = speak('あ', {voice});
  assert.equal(sampleStats(out.samples).bad, 0, '自定义声线也应该渲染出有限采样');
});
