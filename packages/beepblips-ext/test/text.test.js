import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../beepblips-ext.js';

/** 只取音节事件（cue 与音节事件一一对应）。 */
const syllables = (plan) => plan.events.filter((e) => e.kind === 'syl');
const cueText = (text, opts) => analyze(text, opts).cues.map((c) => c.text);
const cueVowel = (text, opts) => analyze(text, opts).cues.map((c) => c.vowel);
const spoken = (text, opts) => cueText(text, opts).join('');

test('FR-13 半角片假名按 NFKC 转全角：cues 文本与元音和全角输入一致', () => {
  const half = analyze('ﾊﾝｶｸ');
  const full = analyze('ハンカク');
  assert.equal(half.text, 'ハンカク', 'ﾊﾝｶｸ 归一化后应该是 ハンカク');
  assert.equal(half.language, 'ja', '归一化后仍判定为日语');
  assert.deepEqual(cueText('ﾊﾝｶｸ'), ['ハ', 'ン', 'カ', 'ク'], '四个モーラ');
  assert.deepEqual(cueText('ﾊﾝｶｸ'), cueText('ハンカク'), '半角与全角的 cues 文本应该一致');
  assert.deepEqual(cueVowel('ﾊﾝｶｸ'), cueVowel('ハンカク'), '半角与全角的元音应该一致');
  assert.deepEqual(cueVowel('ﾊﾝｶｸ'), ['a', 'ə', 'a', 'u'], '元音取自五十音');
  assert.ok(Math.abs(half.duration - full.duration) < 1e-9, '半角与全角的时长应该一致');
});

test('FR-13 半角片假名的拗音组合与长音：ﾃｨｰ 与 ティー 都是 1 モーラ / 2 拍', () => {
  for (const text of ['ﾃｨｰ', 'ティー']) {
    const plan = analyze(text);
    const evs = syllables(plan);
    assert.equal(evs.length, 1, `${text} 应该只有 1 个音节事件`);
    assert.equal(evs[0].moras, 2, `${text} 的「ー」把拍数拖到 2`);
    assert.equal(plan.cues.length, 1, `${text} 只有 1 条 cue`);
    assert.equal(plan.cues[0].text, 'ティ', `${text} 的 cue 文本是 ティ`);
    assert.equal(plan.cues[0].vowel, 'i', `${text} 的元音是 i`);
  }
  assert.equal(analyze('ﾃｨｰ').text, 'ティー', 'ﾃｨｰ 归一化成 ティー');
  assert.ok(
    Math.abs(analyze('ﾃｨｰ').duration - analyze('ティー').duration) < 1e-9,
    '半角与全角 ティー 的时长应该一致',
  );
});

test('FR-13 半角浊点 / 半浊点并入前一字', () => {
  assert.equal(analyze('ｶﾞ').text, 'ガ', 'ｶ + ﾞ 应该并成 ガ');
  assert.equal(analyze('ﾊﾟ').text, 'パ', 'ﾊ + ﾟ 应该并成 パ');
  assert.deepEqual(cueText('ｶﾞｷﾞ'), ['ガ', 'ギ'], '浊化后仍是各自一拍');
  assert.deepEqual(cueVowel('ｶﾞｷﾞ'), ['a', 'i'], '浊化不改变元音');
});

test('FR-13 单独的 ゛ / ゜ 不产生音节，并写一条提到它的 warning', () => {
  for (const mark of ['゛', '゜']) {
    const plan = analyze(mark);
    assert.equal(plan.cues.length, 0, `${mark} 单独出现不该产生 cue`);
    assert.equal(syllables(plan).length, 0, `${mark} 单独出现不该产生音节事件`);
    assert.equal(plan.duration, 0, `${mark} 单独出现时 duration 应该是 0`);
    assert.ok(
      plan.warnings.some((w) => w.includes(mark)),
      `warnings 里应该有一条提到 ${mark}：${JSON.stringify(plan.warnings)}`,
    );
  }
  // 夹在假名中间也只是忽略，不吞掉前后的假名
  assert.deepEqual(cueText('か゜き'), ['か', 'き'], '中间的 ゜ 被忽略，か 与 き 都还在');
  assert.ok(
    analyze('か゜き').warnings.some((w) => w.includes('゜')),
    '夹在中间的 ゜ 也要进 warning',
  );
  // 半角 ﾞ / ﾟ 先被 NFKC 折成组合标记，再折回全角 ゛ / ゜，warning 里看到的是全角字符
  const half = analyze('ﾞ');
  assert.equal(half.text, '゛', 'ﾞ 折回全角 ゛');
  assert.equal(half.cues.length, 0, 'ﾞ 单独出现不该产生 cue');
  assert.ok(half.warnings.some((w) => w.includes('゛')), '半角浊点也要进 warning');
});

test('上游归一化仍然成立：全角转半角、中文标点、省略号合并', () => {
  // 全角字母数字与标点：ＡＢＣ，１２３！ → ABC,123!
  const plan = analyze('ＡＢＣ，１２３！', {language: 'en'});
  assert.equal(plan.text, 'ABC,123!', '全角字符先转半角');
  assert.equal(plan.cues.length, 9, 'A B C + one hundred twenty three 共 9 个音节');

  // 中文标点换成 ASCII：逗号停 0.2 秒、句号停 0.38 秒
  const zh = analyze('你好，世界。');
  assert.equal(zh.text, '你好,世界.', '， 与 。 换成 , 与 .');
  const pauses = zh.events.filter((e) => e.kind === 'pause');
  assert.equal(pauses.length, 2, '逗号切小句、句号切句，各一个停顿');
  assert.ok(Math.abs(pauses[0].t1 - pauses[0].t0 - 0.2) < 1e-9, '逗号停顿 0.2 秒');
  assert.ok(Math.abs(pauses[1].t1 - pauses[1].t0 - 0.38) < 1e-9, '句号停顿 0.38 秒');

  // 省略号合并：…… / ... / 。。。 都归一成一个 …，只留一个 0.55 秒停顿
  for (const raw of ['え……', 'え...', 'え。。。']) {
    const p = analyze(raw);
    assert.equal(p.text, 'え…', `${raw} 的省略号应该合并成一个 …`);
    const marks = p.events.filter((e) => e.kind === 'pause' && e.reason === '…');
    assert.equal(marks.length, 1, `${raw} 只留一个省略号停顿`);
    assert.ok(Math.abs(marks[0].t1 - marks[0].t0 - 0.55) < 1e-9, '省略号停顿 0.55 秒');
  }

  // 装饰性括号被去掉
  assert.equal(analyze('「こんにちは」').text, 'こんにちは', '「」 被去掉');
});

test('空文本 / 纯空白 / 纯标点 → duration 0、cues 空', () => {
  for (const text of ['', '   ', '　　', '，。！？', '……', '+&@#']) {
    const plan = analyze(text);
    assert.equal(plan.duration, 0, `${JSON.stringify(text)} 的 duration 应该是 0`);
    assert.equal(plan.cues.length, 0, `${JSON.stringify(text)} 不该有 cue`);
    assert.equal(plan.events.length, 0, `${JSON.stringify(text)} 不该有事件`);
  }
});

test('数字读法：中文 105 / 日文 300 / 英文 10', () => {
  assert.equal(spoken('105', {language: 'zh'}), '一百零五', '中文 105 读「一百零五」');
  assert.equal(spoken('300', {language: 'ja'}), 'さんびゃく', '日文 300 读「さんびゃく」');
  assert.equal(spoken('10', {language: 'en'}), 'ten', '英文 10 读「ten」');
  // 日语数字先展开成假名，再走假名前端（びゃ 是拗音，一拍）
  assert.deepEqual(cueText('300', {language: 'ja'}), ['さ', 'ん', 'びゃ', 'く'], '日文 300 的四个モーラ');
  // 中文按万/亿分组不受影响
  assert.equal(spoken('10010', {language: 'zh'}), '一万零一十', '中文 10010 读「一万零一十」');
});

test('拉丁词按元音组切音节：hello → 2 个音节', () => {
  const plan = analyze('hello');
  assert.equal(plan.cues.length, 2, 'hello 是 2 个音节');
  assert.deepEqual(plan.cues.map((c) => c.text), ['hel', 'lo'], '按元音组切成 hel-lo');
  assert.deepEqual(plan.cues.map((c) => c.vowel), ['e', 'o'], '元音取自元音组');
  assert.equal(plan.cues.map((c) => c.text).join(''), 'hello', '拼回去还是原词');
});

test('srcStart/srcEnd 指向 plan.text 的原文片段', () => {
  const plan = analyze('さくら と ひまわり。Hello world! がっこう。');
  assert.equal(plan.cues.length, 13, '整句共 13 条 cue');
  // 确定性地挑 5 条（不用 Math.random，测试可复现）：覆盖假名、拉丁词、长音合流后的「こう」
  const picks = [0, 3, 6, 9, 12];
  for (const index of picks) {
    const cue = plan.cues[index];
    assert.ok(
      Number.isInteger(cue.srcStart) && Number.isInteger(cue.srcEnd),
      `cue[${index}] 应该带整数 srcStart/srcEnd：${cue.srcStart}, ${cue.srcEnd}`,
    );
    assert.ok(cue.srcStart >= 0 && cue.srcEnd <= plan.text.length, `cue[${index}] 的区间应该落在 plan.text 内`);
    assert.ok(cue.srcEnd > cue.srcStart, `cue[${index}] 的区间应该非空`);
    const slice = plan.text.slice(cue.srcStart, cue.srcEnd);
    assert.equal(slice.length, cue.srcEnd - cue.srcStart, `cue[${index}] 切片长度应该等于 srcEnd - srcStart`);
    assert.equal(slice, slice.trim(), `cue[${index}] 的切片不该带首尾空白`);
  }
  // 假名 cue 的切片就是它自己；「こう」把被合流的「う」也包进来
  const evs = syllables(plan);
  for (const index of picks) {
    const cue = plan.cues[index];
    if (evs[index].kindOf === 'kana') {
      assert.equal(plan.text.slice(cue.srcStart, cue.srcEnd), cue.text, `cue[${index}] 的切片应该等于假名本身`);
    }
  }
  assert.equal(plan.text.slice(plan.cues[12].srcStart, plan.cues[12].srcEnd), 'こう', '「こう」的切片包含被合并的「う」');
  // 拉丁词按整词回填：hel / lo 都指向 Hello
  assert.equal(plan.text.slice(plan.cues[8].srcStart, plan.cues[8].srcEnd), 'Hello', '拉丁音节指向整个词');
});
