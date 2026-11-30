import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, render, speak, VOICES} from '../beepblips-ext.js';

const syllables = (plan) => plan.events.filter((e) => e.kind === 'syl');
const peakOf = (samples) => {
  let peak = 0;
  for (const v of samples) {
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  return peak;
};

test('源文本索引指向 plan.text，可以直接拿来高亮', () => {
  const plan = analyze('你好，world！あ[C4:2]い。', {noteMarks: 'auto'});
  for (const cue of plan.cues) {
    assert.equal(typeof cue.srcStart, 'number', cue.text);
    assert.equal(typeof cue.srcEnd, 'number', cue.text);
    assert.ok(cue.srcEnd > cue.srcStart);
    assert.equal(plan.text.slice(cue.srcStart, cue.srcEnd).length, cue.srcEnd - cue.srcStart);
  }
  const cjk = plan.cues.filter((c) => /[\u4e00-\u9fff]/.test(c.text));
  assert.deepEqual(cjk.map((c) => c.text), ['你', '好']);
  assert.deepEqual(cjk.map((c) => plan.text.slice(c.srcStart, c.srcEnd)), ['你', '好']);
  // 拉丁词按整词标注：音节共享同一个区间。
  const latin = plan.cues.filter((c) => c.text === 'world');
  assert.deepEqual(latin.map((c) => plan.text.slice(c.srcStart, c.srcEnd)), ['world']);
  // 音频事件也带同样的索引。
  const ev = syllables(plan).find((e) => e.text === '你');
  assert.equal(plan.text.slice(ev.srcStart, ev.srcEnd), '你');
});

test('假名的索引逐字精确，促音和长音也算进区间', () => {
  const plan = analyze('がっこう コーヒー');
  const map = new Map(plan.cues.map((c) => [c.text, plan.text.slice(c.srcStart, c.srcEnd)]));
  assert.equal(map.get('が'), 'が');
  // ext: こう 合流后 cue 文本是「こう」（decisions.md D19）
  assert.equal(map.get('こう'), 'こう');
  // ext: う 已被并入 こう，不再单独成为 cue（decisions.md D19）
  assert.equal(map.has('う'), false);
  assert.equal(map.get('コ'), 'コー');
  assert.equal(map.get('ヒ'), 'ヒー');
  const sokuon = plan.events.find((e) => e.kind === 'pause' && e.reason === 'っ');
  assert.ok(sokuon, '找不到促音事件');
  assert.equal(plan.text.slice(sokuon.srcStart, sokuon.srcEnd), 'っ');
});

test('拼音和数字的索引落在原始文本上', () => {
  const pinyin = analyze('ni3 hao3');
  assert.deepEqual(pinyin.cues.map((c) => pinyin.text.slice(c.srcStart, c.srcEnd)), ['ni3', 'hao3']);
  const number = analyze('2026 年');
  const first = number.cues[0];
  assert.equal(number.text.slice(first.srcStart, first.srcEnd), '2026');
});

test('granularity: char 让拉丁词逐字母发声，默认仍然是逐音节', () => {
  assert.equal(analyze('hello').granularity, 'syllable');
  assert.deepEqual(analyze('hello').cues.map((c) => c.text), ['hel', 'lo']);
  const chars = analyze('hello', {granularity: 'char'});
  assert.equal(chars.granularity, 'char');
  assert.deepEqual(chars.cues.map((c) => c.text), ['h', 'e', 'l', 'l', 'o']);
  assert.deepEqual(chars.cues.map((c) => chars.text.slice(c.srcStart, c.srcEnd)),
    ['h', 'e', 'l', 'l', 'o']);
  assert.ok(chars.duration > analyze('hello').duration);
  // 汉字本来就是一个字一声，不受影响。
  assert.deepEqual(analyze('你好', {granularity: 'char'}).cues.map((c) => c.text),
    analyze('你好').cues.map((c) => c.text));
});

test('音名可以写时值和力度：拍数 + 倍率', () => {
  const ON = {noteMarks: 'auto', tempo: 4}; // 一拍 0.25 秒
  const plan = analyze('あ[C4:2]い[C4:0.5:0.6]', ON);
  const [a, i] = syllables(plan);
  assert.ok(Math.abs(a.t1 - a.t0 - 0.5) < 1e-9, `第一拍 ${a.t1 - a.t0}`);
  assert.equal(a.amp, 1);
  assert.ok(Math.abs(i.t1 - i.t0 - 0.125) < 1e-9, `第二拍 ${i.t1 - i.t0}`);
  assert.equal(i.amp, 0.6);
  // 音高仍然是绝对值，跟以前一样。
  assert.deepEqual(plan.cues.map((c) => c.note), ['C4', 'C4']);
});

test('音名标记里的冒号和小数点不会把句子切开', () => {
  const plan = analyze('あ[C4:2]い[C4:0.5]う。', {noteMarks: 'auto'});
  assert.equal(plan.cues.length, 3);
  assert.deepEqual(plan.cues.map((c) => c.text), ['あ', 'い', 'う']);
  assert.equal(plan.warnings.length, 0);
  // ext: 语法矛盾的时值抛 BEEP_NOTATION 而不是只记 warning（decisions.md D20）
  assert.throws(() => analyze('あ[C4:0]い', {noteMarks: 'auto'}),
    (err) => err instanceof TypeError && err.code === 'BEEP_NOTATION');
});

test('targetDuration 把整条时间轴缩放到目标长度', () => {
  const plan = analyze('hello world, this is a test', {targetDuration: 2});
  assert.ok(Math.abs(plan.duration - 2) < 1e-9, `duration ${plan.duration}`);
  for (const cue of plan.cues) assert.ok(cue.t1 <= 2 + 1e-9);
  // 音高不受时间缩放影响。
  const plain = analyze('hello world, this is a test');
  assert.deepEqual(plan.cues.map((c) => c.pitch), plain.cues.map((c) => c.pitch));
});

test('maxDuration 仍然在分析阶段截断', () => {
  const cut = analyze('hello world, this is a test', {maxDuration: 0.5});
  assert.equal(cut.truncated, true);
  assert.ok(cut.duration <= 0.55);
});

test('normalize 按峰值对齐，不同声线得到同样的峰值', () => {
  const peaks = ['reso', 'warm', 'squeak'].map((voice) => {
    const out = speak('hello there', {voice, normalize: true});
    return {voice, peak: peakOf(out.samples)};
  });
  for (const {voice, peak: p} of peaks) {
    assert.ok(Math.abs(p - 0.98) < 1e-6, `${voice} 峰值 ${p}`);
  }
  const quiet = peakOf(speak('hello there', {voice: 'squeak'}).samples);
  assert.ok(quiet < 0.98);
});

test('normalize 接受目标值，拒绝非法值', () => {
  const out = speak('hello', {normalize: 0.5});
  assert.ok(Math.abs(peakOf(out.samples) - 0.5) < 1e-6);
  for (const bad of [0, 1.5, 'loud', NaN]) {
    assert.throws(() => render(analyze('hi'), {normalize: bad}),
      (err) => err instanceof TypeError && err.code === 'BEEP_NORMALIZE');
  }
});

test('render 拒绝非法 plan，并带 BEEP_PLAN', () => {
  const plan = analyze('hello');
  // ext: Plan v2（decisions.md D17）
  assert.equal(plan.version, 2);
  render(plan);
  assert.throws(() => render({}, {}),
    (err) => err instanceof TypeError && err.code === 'BEEP_PLAN');
  assert.throws(() => render({version: 2, events: [], duration: 0}),
    (err) => err instanceof TypeError && err.code === 'BEEP_PLAN');
  assert.throws(() => render({version: 1, events: [{t0: 1, t1: 0}], duration: 1}),
    (err) => err instanceof TypeError && err.code === 'BEEP_PLAN');
});

test('新选项的非法值带 BEEP_OPTION code', () => {
  for (const opts of [
    {granularity: 'word'}, {targetDuration: 0},
    {targetDuration: '3'}, {granularity: 1},
  ]) {
    assert.throws(() => analyze('hi', opts),
      (err) => err instanceof TypeError && err.code === 'BEEP_OPTION', JSON.stringify(opts));
  }
});

test('手写 cue 缺 pitch 时 render 不会产生 NaN midi', () => {
  const plan = {
    version: 1,
    text: 'x',
    duration: 1,
    events: [{kind: 'syl', t0: 0, t1: 1, text: 'x', vowels: ['a'], pitch: [0]}],
    cues: [{i: 0, text: 'x', t0: 0, t1: 1, vowel: 'a', onset: 'none', stress: 0, tone: null, mouth: {open: 0, wide: 0}}],
  };
  const out = render(plan, {voice: 'reso'});
  assert.equal(out.cues.length, 1);
  assert.ok(Number.isFinite(out.cues[0].midi), `midi ${out.cues[0].midi}`);
  assert.equal(out.cues[0].midi, 74);
});

test('有声线目录变长了，而且每个都能渲染', () => {
  const names = Object.keys(VOICES);
  for (const name of ['reso', 'warm', 'robot', 'squeak', 'ghost', 'giant', 'radio', '8bit', 'cat', 'villain']) {
    assert.ok(names.includes(name), name);
    const out = speak('hello world', {voice: name});
    let bad = 0;
    for (const v of out.samples) if (!Number.isFinite(v)) bad += 1;
    assert.equal(bad, 0, `${name} 出现非法采样`);
    assert.ok(peakOf(out.samples) > 0.01, `${name} 太安静`);
  }
});

test('同样的输入在加了新字段后仍然是确定的', () => {
  const text = '你好，world！あ[C4:2]い。';
  const opts = {noteMarks: 'auto', targetDuration: 1.5, granularity: 'syllable'};
  assert.equal(JSON.stringify(analyze(text, opts)), JSON.stringify(analyze(text, opts)));
});
