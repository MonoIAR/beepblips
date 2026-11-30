import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, render} from '../beepblips-ext.js';

// FR-14 / FR-17：方括号记谱、连音与滑音，覆盖 AC-15。
// 记谱只在 noteMarks: 'auto' 下生效；noteMarks: 'off' 时方括号仍按普通文本读。
const ON = {noteMarks: 'auto'};
const TEMPO = 7; // analyze 的默认 tempo：一拍 1/7 秒

const syllables = (plan) => plan.events.filter((ev) => ev.kind === 'syl');
const rests = (plan) => plan.events.filter((ev) => ev.kind === 'rest');

/** 时长比较一律用 1e-9 容差，避免浮点误差。 */
function near(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-9, message + '（实际 ' + actual + '，期望 ' + expected + '）');
}

/** 逐采样比较，用来确认渲染确实忽略了某个字段。 */
function sameSamples(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

test('AC-15：时值、连音与休止都落在时间轴上', () => {
  const plan = analyze('あ[C4:2]い[C4:1=][R]', ON);
  assert.equal(plan.tempo, TEMPO, '默认 tempo 是 7');
  const [a, i] = syllables(plan);
  assert.equal(a.text, 'あ');
  assert.equal(i.text, 'い');
  near(a.t1 - a.t0, 2 / TEMPO, 'あ 的时长是 2 拍');
  assert.equal(i.t0, a.t1, '连音：い.t0 与 あ.t1 首尾相接');
  assert.equal(i.tie, true, 'い 带 tie 字段');
  near(i.t1 - i.t0, 1 / TEMPO, 'い 的时长是 1 拍');

  const list = rests(plan);
  assert.equal(list.length, 1, 'い 之后恰好 1 个休止事件');
  assert.equal(list[0].beats, 1, '休止是 1 拍');
  assert.equal(list[0].t0, i.t1, '休止紧跟在 い 之后');
  near(list[0].t1 - list[0].t0, 1 / TEMPO, '休止的时长是 1 拍');
  assert.ok(plan.duration >= list[0].t1 - 1e-9, 'plan.duration 包含这段休止');

  // 去掉 [R] 之后整条时间轴正好少 1 拍
  const without = analyze('あ[C4:2]い[C4:1=]', ON);
  near(plan.duration - without.duration, 1 / TEMPO, '[R] 让 plan.duration 多出 1 拍');

  // 时值以拍为单位，换 tempo 后跟着变
  const fast = syllables(analyze('あ[C4:2]い[C4:1=][R]', {...ON, tempo: 4}));
  near(fast[0].t1 - fast[0].t0, 2 / 4, 'tempo: 4 时 あ 是 0.5 秒');
  near(fast[1].t1 - fast[1].t0, 1 / 4, 'tempo: 4 时 い 是 0.25 秒');
});

test('AC-15：[R:1] 写在串首是前置休止', () => {
  const plan = analyze('[R:1]あ', ON);
  assert.equal(plan.events[0].kind, 'rest', '第一个事件是休止');
  assert.equal(plan.events[0].beats, 1, '前置休止是 1 拍');
  assert.equal(plan.events[0].t0, 0.06, '时间轴仍然从 0.06 秒开始');
  assert.equal(plan.events[1].kind, 'syl', '休止之后才是音节');
  assert.equal(plan.events[1].t0, plan.events[0].t1, '前置休止与第一个音节首尾相接');
  assert.equal(plan.cues.length, 1, '前置休止不进 cues');
});

test('FR-14 / FR-17：~ 给事件带上默认 0.06 秒滑入，= 只给连音', () => {
  const glided = syllables(analyze('あ[C4:1~]', ON))[0];
  assert.equal(glided.glide, 0.06, '默认滑入时长是 0.06 秒');
  assert.equal(glided.tie, undefined, '~ 不带连音');

  const tied = syllables(analyze('あ[C4:1=]', ON))[0];
  assert.equal(tied.tie, true, '= 带连音');
  assert.equal(tied.glide, undefined, '= 不带滑入');
});

test('AC-15：[C4][E4] 仍是音节内滑音', () => {
  const plan = analyze('あ[C4][E4]', ON);
  const ev = syllables(plan)[0];
  assert.equal(plan.cues.length, 1, '两个音名只产生 1 个 cue');
  assert.equal(ev.pitch.length, 2, '音高有两个锚点');
  assert.deepEqual(ev.pitch, [60 - 74, 64 - 74], '锚点是相对 register 的半音');
  assert.equal(plan.cues[0].note, 'C4', 'cue 显示起点音名');
  assert.equal(ev.glide, undefined, '音节内滑音不是 ~ 的滑入');
});

test('FR-14 / FR-17：~ 与 = 可以组合，首事件的 tie 只保留字段', () => {
  const plan = analyze('あ[C4:2~=]', ON);
  const ev = syllables(plan)[0];
  assert.equal(ev.glide, 0.06, '组合标记仍然带滑入');
  assert.equal(ev.tie, true, '组合标记仍然带连音');
  near(ev.t1 - ev.t0, 2 / TEMPO, '时值仍然是 2 拍');

  // FR-17：没有前一事件时 tie 被渲染忽略（按普通起音处理）
  const copy = JSON.parse(JSON.stringify(plan));
  delete copy.events[0].tie;
  const withTie = render(plan, {voice: 'reso'}).samples;
  const withoutTie = render(copy, {voice: 'reso'}).samples;
  assert.ok(sameSamples(withTie, withoutTie), '首事件的 tie 在渲染期被忽略');
});

test('AC-15：认不出的音名只记 warning，不多念字', () => {
  const plan = analyze('あ[H4]', ON);
  assert.equal(plan.cues.length, 1, '[H4] 不产生音节');
  assert.equal(plan.warnings.length, 1, '只记一条 warning');
  assert.ok(plan.warnings[0].includes('[H4]'), 'warning 里带上原始标记');
  assert.equal(syllables(plan)[0].notes, undefined, '认不出的音名不会写成 notes');
});

test('FR-14：语法矛盾抛 BEEP_NOTATION', () => {
  for (const text of ['あ[R:-1]', 'あ[C4:0]', 'あ[C4~~]', 'あ[C4=~=]']) {
    assert.throws(
      () => analyze(text, ON),
      {name: 'TypeError', code: 'BEEP_NOTATION'},
      text + ' 应该抛 BEEP_NOTATION',
    );
  }
});

test('FR-12 / FR-14：读音覆盖 [wa] / [ha] / [he] / [e]', () => {
  const first = (text) => syllables(analyze(text, ON))[0];

  const wa = first('は[wa]');
  assert.equal(wa.phonemes.onset.type, 'glide', '[wa] 把 は 读成半元音');
  assert.equal(wa.phonemes.onset.symbol, 'w', '[wa] 的辅音符号是 w');
  assert.equal(wa.phonemes.vowel, 'a', '[wa] 的元音是 a');

  const ha = first('は[ha]');
  assert.equal(ha.phonemes.onset.type, 'fric', '[ha] 把 は 读成擦音');
  assert.equal(ha.phonemes.onset.symbol, 'h', '[ha] 的辅音符号是 h');
  assert.equal(ha.phonemes.vowel, 'a', '[ha] 的元音是 a');

  const he = first('へ[he]');
  assert.equal(he.phonemes.onset.type, 'fric', '[he] 把 へ 读成擦音');
  assert.equal(he.phonemes.onset.symbol, 'h', '[he] 的辅音符号是 h');
  assert.equal(he.phonemes.vowel, 'e', '[he] 的元音是 e');

  const e = first('へ[e]');
  assert.equal(e.phonemes.onset.type, 'none', '[e] 去掉 へ 的辅音');
  assert.equal(e.phonemes.onset.symbol, null, '[e] 之后没有辅音符号');
  assert.equal(e.phonemes.vowel, 'e', '[e] 的元音是 e');
});

test('FR-12：おう 位置的 [ou] 阻止長音合流', () => {
  const merged = syllables(analyze('こう'));
  assert.equal(merged.length, 1, 'こう 默认合成 1 个音节');
  assert.equal(merged[0].moras, 2, '合流后 moras 是 2');

  const vetoed = syllables(analyze('こ[ou]う', ON));
  assert.deepEqual(vetoed.map((ev) => ev.text), ['こ', 'う'], '[ou] 之后两拍各自发声');
  assert.deepEqual(vetoed.map((ev) => ev.moras), [1, 1], '两拍都是 1 モーラ');
  assert.equal(vetoed[0].phonemes.vowel, 'o', 'こ 仍然是 o');
  assert.equal(vetoed[1].phonemes.vowel, 'u', 'う 仍然是 u');
  assert.equal(analyze('こ[ou]う', ON).warnings.length, 0, '正确位置的 [ou] 不记 warning');
});

test('FR-12：[ou] 放在非 おう 位置只记 warning，不改读音', () => {
  const plan = analyze('か[ou]き', ON);
  const list = syllables(plan);
  assert.equal(list.length, 2, '[ou] 不会多出或吞掉音节');
  assert.equal(list[0].text, 'か');
  assert.equal(list[0].phonemes.vowel, 'a', '[ou] 不改变 か 的读音');
  assert.equal(list[0].phonemes.onset.symbol, 'k', 'か 的辅音不变');
  assert.equal(list[1].phonemes.vowel, 'i', 'き 不受影响');
  assert.equal(plan.warnings.length, 1, '只记一条 warning');
  assert.ok(plan.warnings[0].includes('[ou]'), 'warning 里带上原始标记');
  assert.ok(plan.warnings[0].includes('long-vowel'), 'warning 说明缺少長音配对');
});

test('FR-14：noteMarks: off 时方括号仍是装饰', () => {
  const plan = analyze('あ[C4]');
  assert.equal(plan.text, 'あ C4', '方括号被当空格，音名照旧念出来');
  assert.ok(!JSON.stringify(plan).includes('"notes"'), '不产生 notes 字段');
  assert.equal(plan.register, undefined, '没有用到音名就不带 register');

  // 记谱语法同样不生效：[R:1] 被当成普通文本
  const raw = analyze('[R:1]あ');
  assert.ok(!raw.events.some((ev) => ev.kind === 'rest'), 'off 时 [R:1] 不产生休止');
  assert.ok(syllables(raw).some((ev) => ev.text === 'あ'), '文本里的 あ 照旧发声');
});
