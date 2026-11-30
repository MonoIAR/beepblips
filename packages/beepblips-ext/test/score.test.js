import test from 'node:test';
import assert from 'node:assert/strict';
import {sing, speak} from '../beepblips-ext.js';

const EPS = 1e-9;
const kinds = (plan) => plan.events.map((ev) => ev.kind);
const syllables = (plan) => plan.events.filter((ev) => ev.kind === 'syl');

/** 一条带歌词的音符；省略 beats 时 sing() 默认按 1 拍算。 */
const note = (text, pitch, beats) => ({text, note: pitch, beats});

test('音符与休止排上同一条时间轴，时长按拍数累计（FR-15/FR-16）', () => {
  const out = sing([
    note('あ', 'C4', 1),
    {rest: 1},
    note('い', 'D4', 2),
  ], {tempo: 2});
  const {plan} = out;
  assert.ok(Math.abs(plan.duration - (0.06 + 4 / 2)) <= EPS,
    'plan.duration 应为 0.06 + 4 拍 / 2 = 2.06，实际 ' + plan.duration);
  assert.deepEqual(kinds(plan), ['syl', 'rest', 'syl'], '事件顺序应为 音符 → 休止 → 音符');
  assert.equal(plan.cues.length, 2, '休止不产生 cue');
  assert.equal(plan.version, 2);
  assert.equal(plan.mode, 'score');
  assert.equal(plan.tempo, 2);
});

test('音名是绝对音高：C4 仍是 C4、midi 仍是 60，换声线也不跑调（FR-15）', () => {
  const out = sing([note('あ', 'C4', 1)], {tempo: 2});
  assert.equal(out.plan.cues[0].note, 'C4', 'cue 应保留音名');
  assert.ok(Math.abs(out.cues[0].midi - 60) <= EPS,
    'render 后 C4 的 midi 应为 60，实际 ' + out.cues[0].midi);
  for (const voice of ['reso', 'warm', 'robot', 'squeak']) {
    const changed = sing([note('あ', 'C4', 1)], {tempo: 2, voice});
    assert.ok(Math.abs(changed.cues[0].midi - 60) <= EPS,
      voice + ' 声线把 C4 唱成了 midi ' + changed.cues[0].midi + '，应为 60');
  }
});

test('多モーラ歌词按モーラ均分时值，每个モーラ带同一条 pitch（FR-16）', () => {
  const out = sing([{text: 'きょう', note: 'C4', beats: 2}], {tempo: 2});
  const evs = syllables(out.plan);
  assert.equal(evs.length, 2, '歌唱档不合并长音，きょう 应拆成 2 个モーラ');
  assert.equal(evs.map((ev) => ev.text).join(''), 'きょう', '两个モーラ的 text 拼回来仍是原歌词');
  assert.equal(out.plan.cues.length, 2, '每个モーラ一个 cue');
  for (const ev of evs) {
    assert.ok(Math.abs((ev.t1 - ev.t0) - 0.5) <= EPS,
      '两拍在 tempo 2 下共 1 s，均分后每个モーラ应为 0.5 s，实际 ' + (ev.t1 - ev.t0));
  }
  assert.deepEqual(evs[1].pitch, evs[0].pitch, '同一音符的每个モーラ都带同一条 pitch 锚点');
  assert.deepEqual(out.plan.cues.map((cue) => cue.pitch), evs.map((ev) => ev.pitch[0]),
    'cue.pitch 应与对应モーラ的 pitch 锚点一致');
  assert.ok(Math.abs(out.plan.duration - (0.06 + 2 / 2)) <= EPS,
    'plan.duration 应为 0.06 + 1 = 1.06，实际 ' + out.plan.duration);
});

test('notes 数组是音节内滑音，curve 字段可直接指定曲线（FR-15/FR-18）', () => {
  const gliss = sing([{text: 'あ', notes: ['C4', 'E4'], beats: 2}], {tempo: 2});
  const ev = syllables(gliss.plan)[0];
  const register = gliss.plan.register;
  assert.equal(ev.pitch.length, 2, 'notes 应产生两个音高锚点');
  assert.deepEqual(ev.pitch.map((value) => value + register), [60, 64],
    '两个锚点应能换算回 C4/E4');
  assert.equal(gliss.plan.cues[0].note, 'C4', 'cue 显示滑音的起点音名');
  assert.equal(gliss.plan.cues[0].pitch, ev.pitch[0], 'cue.pitch 是滑音的起点');

  const curve = [[1, 0], [0, 2]];
  const bent = sing([{text: 'あ', note: 'C4', curve, beats: 1}], {tempo: 2});
  assert.deepEqual(bent.plan.events[0].pitchCurve, [[0, 2], [1, 0]],
    'curve 应被归一化成升序后写进事件');
  assert.deepEqual(bent.plan.cues[0].curve, [[0, 2], [1, 0]], 'cue.curve 与事件曲线同步');
  assert.equal(bent.plan.cues[0].pitch, 2, 'cue.pitch 是归一化后曲线的起点');
  assert.deepEqual(bent.cues[0].curve, [[0, 2], [1, 0]], 'render 后的 cue 仍带同一条曲线');
});

test('非法乐谱一律抛 BEEP_SCORE（FR-15）', () => {
  const cases = [
    [{rest: 1, note: 'C4'}, '休止不能带音高'],
    [{text: 'あ'}, '缺音高'],
    [{text: 'あ', note: 'C4', beats: 0}, 'beats 必须大于 0'],
    [{text: 'あ', note: 'C4', beats: -1}, 'beats 不能为负'],
    [{text: 'あ', note: 'C4', extra: 1}, '未知字段'],
    [{text: 'あ', note: 'C4', notes: ['D4']}, 'note 与 notes 互斥'],
    [{text: 'あ', note: 'H4'}, '非法音名'],
  ];
  for (const [item, why] of cases) {
    assert.throws(() => sing([item], {tempo: 2}),
      (err) => err instanceof TypeError && err.code === 'BEEP_SCORE',
      why + '：' + JSON.stringify(item));
  }
});

test('sing(字符串) 与 speak(..., singing:true) 的音乐内容一致（FR-15）', () => {
  const sung = sing('あ[C4]', {tempo: 2});
  const spoken = speak('あ[C4]', {noteMarks: 'auto', singing: true, tempo: 2});
  assert.equal(sung.plan.mode, 'score', 'sing(字符串) 走乐谱模式');
  assert.equal(sung.plan.cues.length, spoken.plan.cues.length, '两种入口的音节数一致');
  assert.deepEqual(sung.plan.cues.map((cue) => cue.pitch),
    spoken.plan.cues.map((cue) => cue.pitch), '两种入口的音高一致');
  assert.deepEqual(sung.plan.cues.map((cue) => cue.note),
    spoken.plan.cues.map((cue) => cue.note), '两种入口的 cue 音名一致');
});

test('全是休止的乐谱：时长正确、采样全为 0（FR-16）', () => {
  const out = sing([{rest: 1}, {rest: 2}], {tempo: 1});
  assert.ok(Math.abs(out.plan.duration - (0.06 + 3)) <= EPS,
    'plan.duration 应为 0.06 + 3 = 3.06，实际 ' + out.plan.duration);
  assert.deepEqual(kinds(out.plan), ['rest', 'rest']);
  assert.equal(out.plan.cues.length, 0, '全休止没有 cue');
  assert.ok(out.samples.length > 0, '全休止仍然渲染出与时长等长的缓冲区');
  assert.ok(out.samples.every((value) => value === 0), '没有发声事件时每个采样都必须是 0');
});

test('乐谱里的促音占一拍：がっこう 四拍四个单元（FR-16）', () => {
  const out = sing([{text: 'がっこう', note: 'C4', beats: 4}], {tempo: 4});
  assert.deepEqual(kinds(out.plan), ['syl', 'pause', 'syl', 'syl'],
    'が / っ / こ / う 各占一拍，促音是 pause 事件');
  const hold = out.plan.events[1];
  assert.equal(hold.reason, 'っ', '占位的是促音本身');
  assert.equal(hold.absorbed, true, '后接塞音 こ，促音被吸收，渲染时不留空白');
  for (const ev of out.plan.events) {
    assert.ok(Math.abs((ev.t1 - ev.t0) - 0.25) <= EPS,
      'tempo 4 下每拍 0.25 s，实际 ' + (ev.t1 - ev.t0));
  }
  assert.deepEqual(out.cues.map((cue) => cue.text), ['が', 'こ', 'う'], '促音不产生 cue');
  assert.ok(Math.abs(out.plan.duration - (0.06 + 1)) <= EPS,
    '四拍在 tempo 4 下共 1 s，plan.duration 应为 1.06，实际 ' + out.plan.duration);
});

test('sing(数组) 也跑 pitchAutomation，乐谱里写死的 curve 优先（FR-19）', () => {
  const seen = [];
  const auto = (context) => {
    seen.push(context.text);
    return [[0, 0], [1, 2]];
  };
  const out = sing([{text: 'あい', note: 'C4', beats: 2}], {tempo: 2, pitchAutomation: auto});
  assert.deepEqual(seen, ['あ', 'い'], '每个音节回调一次');
  assert.deepEqual(syllables(out.plan).map((ev) => ev.pitchCurve),
    [[[0, 0], [1, 2]], [[0, 0], [1, 2]]], '回调结果写进事件的 pitchCurve');
  assert.deepEqual(out.plan.cues.map((cue) => cue.curve),
    [[[0, 0], [1, 2]], [[0, 0], [1, 2]]], 'cue 同步带上曲线');
  assert.deepEqual(out.cues.map((cue) => cue.pitch), [0, 0], 'cue.pitch 是曲线的起点');

  const fixed = sing([{text: 'あ', note: 'C4', curve: [[0, 5], [1, 5]]}], {tempo: 2, pitchAutomation: auto});
  assert.deepEqual(syllables(fixed.plan)[0].pitchCurve, [[0, 5], [1, 5]],
    '乐谱里写死的 curve 不被 pitchAutomation 覆盖');

  assert.throws(() => sing([note('あ', 'C4', 1)], {tempo: 2, pitchAutomation: 'nope'}),
    (err) => err instanceof TypeError && err.code === 'BEEP_OPTION',
    'pitchAutomation 不是函数时抛 BEEP_OPTION');
});

test('显式 register 不会让音名跑调：C4 还是 60（FR-15）', () => {
  assert.equal(speak('あ[C4]', {noteMarks: 'auto'}).cues[0].midi, 60, '默认声线把 C4 唱成 60');
  assert.equal(speak('あ[C4]', {noteMarks: 'auto', voice: 'warm'}).cues[0].midi, 60,
    '换声线不改音名的绝对音高');
  assert.equal(speak('あ[C4]', {noteMarks: 'auto', register: 60}).cues[0].midi, 60,
    'speak 显式给 register: 60 时 C4 仍然是 60');
  assert.equal(sing([note('あ', 'C4', 1)], {tempo: 2, register: 60}).cues[0].midi, 60,
    'sing 显式给 register: 60 时 C4 仍然是 60');
  assert.equal(sing([note('あ', 'C4', 1)], {tempo: 2, register: 48}).cues[0].midi, 60,
    'register 只是换算基准，不改变音名对应的绝对音高');
});
