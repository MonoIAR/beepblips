import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../beepblips-ext.js';

// FR-6 / FR-7：音素级 mora 表示与完整辅音清单。
// 覆盖 AC-6（音素级表示与清浊）、AC-13（助词与覆盖）以及 FR-11（撥音同化）。
// 记谱（[ha] 这类读音覆盖）只在 noteMarks: 'auto' 下生效。
const ON = {noteMarks: 'auto'};

/** 只取发声事件（跳过休止与停顿）。 */
const syllables = (plan) => plan.events.filter((ev) => ev.kind === 'syl');

/** 按音节文本索引 phonemes.onset，便于逐字断言。 */
const onsetsByText = (plan) => new Map(syllables(plan).map((ev) => [ev.text, ev.phonemes.onset]));

/** 单音节输入的 phonemes；顺便确认它只产生一个音节。 */
function phonemesOf(text, opts) {
  const list = syllables(analyze(text, opts));
  assert.equal(list.length, 1, text + ' 应该只产生 1 个音节');
  return list[0].phonemes;
}

test('FR-6 / AC-6：か行是清塞音，部位 velar，符号 k', () => {
  const plan = analyze('かきくけこ');
  const list = syllables(plan);
  assert.equal(list.length, 5, 'かきくけこ 应该有 5 个音节');
  for (const [index, ev] of list.entries()) {
    const onset = ev.phonemes.onset;
    assert.equal(onset.type, 'stop', ev.text + ' 的方式应该是塞音');
    assert.equal(onset.place, 'velar', ev.text + ' 的部位应该是软腭');
    assert.equal(onset.voiced, false, ev.text + ' 应该是清音');
    assert.equal(onset.symbol, 'k', ev.text + ' 的辅音符号应该是 k');
    // FR-6：phonemes.vowel 与 cue.vowel 是同一个元音
    assert.equal(ev.phonemes.vowel, plan.cues[index].vowel, ev.text + ' 的 phonemes.vowel 应与 cue.vowel 一致');
  }
  assert.deepEqual(plan.cues.map((cue) => cue.vowel), ['a', 'i', 'u', 'e', 'o'], '元音按五十音顺序');
});

test('FR-7 / AC-6：が行是浊塞音', () => {
  for (const ev of syllables(analyze('がぎぐげご'))) {
    const onset = ev.phonemes.onset;
    assert.equal(onset.type, 'stop', ev.text + ' 的方式应该是塞音');
    assert.equal(onset.place, 'velar', ev.text + ' 的部位应该是软腭');
    assert.equal(onset.voiced, true, ev.text + ' 应该是浊音');
    assert.equal(onset.symbol, 'g', ev.text + ' 的辅音符号应该是 g');
  }
});

test('FR-7：さ行是擦音，し 是龈腭擦音 ɕ', () => {
  const onsets = onsetsByText(analyze('さしすせそ'));
  for (const ch of ['さ', 'す', 'せ', 'そ']) {
    const onset = onsets.get(ch);
    assert.equal(onset.type, 'fric', ch + ' 的方式应该是擦音');
    assert.equal(onset.place, 'alveolar', ch + ' 的部位应该是齿龈');
    assert.equal(onset.voiced, false, ch + ' 应该是清音');
    assert.equal(onset.symbol, 's', ch + ' 的辅音符号应该是 s');
  }
  const shi = onsets.get('し');
  assert.equal(shi.type, 'fric', 'し 的方式应该是擦音');
  assert.equal(shi.place, 'alveolo-palatal', 'し 的部位应该是龈腭');
  assert.equal(shi.symbol, 'ɕ', 'し 的辅音符号应该是 ɕ');
  assert.equal(shi.voiced, false, 'し 是清音');
});

test('FR-7：た行是塞音，ち 与 つ 是塞擦音', () => {
  const onsets = onsetsByText(analyze('たちつてと'));
  for (const ch of ['た', 'て', 'と']) {
    assert.equal(onsets.get(ch).type, 'stop', ch + ' 的方式应该是塞音');
    assert.equal(onsets.get(ch).place, 'alveolar', ch + ' 的部位应该是齿龈');
    assert.equal(onsets.get(ch).symbol, 't', ch + ' 的辅音符号应该是 t');
  }
  const chi = onsets.get('ち');
  assert.equal(chi.type, 'affricate', 'ち 的方式应该是塞擦音');
  assert.equal(chi.place, 'alveolo-palatal', 'ち 的部位应该是龈腭');
  assert.equal(chi.symbol, 'tɕ', 'ち 的辅音符号应该是 tɕ');
  const tsu = onsets.get('つ');
  assert.equal(tsu.type, 'affricate', 'つ 的方式应该是塞擦音');
  assert.equal(tsu.place, 'alveolar', 'つ 的部位应该是齿龈');
  assert.equal(tsu.symbol, 'ts', 'つ 的辅音符号应该是 ts');
});

test('FR-7：ら 是闪音，や / わ 是半元音', () => {
  const ra = phonemesOf('ら').onset;
  assert.equal(ra.type, 'tap', 'ら 的方式应该是闪音');
  assert.equal(ra.symbol, 'ɾ', 'ら 的辅音符号应该是 ɾ');
  assert.equal(ra.place, 'alveolar', 'ら 的部位应该是齿龈');
  assert.equal(ra.voiced, true, 'ら 是浊音');

  const onsets = onsetsByText(analyze('やわ'));
  assert.equal(onsets.get('や').type, 'glide', 'や 的方式应该是半元音');
  assert.equal(onsets.get('や').symbol, 'j', 'や 的辅音符号应该是 j');
  assert.equal(onsets.get('や').place, 'palatal', 'や 的部位应该是硬腭');
  assert.equal(onsets.get('わ').type, 'glide', 'わ 的方式应该是半元音');
  assert.equal(onsets.get('わ').symbol, 'w', 'わ 的辅音符号应该是 w');
  assert.equal(onsets.get('わ').place, 'labial', 'わ 的部位应该是唇');
});

test('FR-7：ま 是 m，に 是颚化的 ɲ', () => {
  const ma = phonemesOf('ま').onset;
  assert.equal(ma.type, 'nasal', 'ま 的方式应该是鼻音');
  assert.equal(ma.symbol, 'm', 'ま 的辅音符号应该是 m');
  assert.equal(ma.place, 'labial', 'ま 的部位应该是唇');
  assert.equal(ma.voiced, true, 'ま 是浊音');

  const ni = phonemesOf('に');
  assert.equal(ni.onset.type, 'nasal', 'に 的方式应该是鼻音');
  assert.equal(ni.onset.symbol, 'ɲ', 'に 的辅音符号应该是 ɲ');
  assert.equal(ni.onset.place, 'palatal', 'に 的部位应该是硬腭');
  assert.equal(ni.onset.palatalized, true, 'に 的辅音带颚化标记');
  assert.equal(ni.vowel, 'i', 'に 的元音是 i');
});

test('FR-7：ふ ɸ、ひ ç、ゔ v 都是擦音', () => {
  const fu = phonemesOf('ふ');
  assert.equal(fu.onset.type, 'fric', 'ふ 的方式应该是擦音');
  assert.equal(fu.onset.symbol, 'ɸ', 'ふ 的辅音符号应该是 ɸ');
  assert.equal(fu.onset.place, 'labial', 'ふ 的部位应该是唇');
  assert.equal(fu.onset.voiced, false, 'ふ 是清音');

  const hi = phonemesOf('ひ');
  assert.equal(hi.onset.type, 'fric', 'ひ 的方式应该是擦音');
  assert.equal(hi.onset.symbol, 'ç', 'ひ 的辅音符号应该是 ç');
  assert.equal(hi.onset.place, 'palatal', 'ひ 的部位应该是硬腭');
  assert.equal(hi.onset.palatalized, true, 'ひ 的辅音带颚化标记');

  const vu = phonemesOf('ゔ');
  assert.equal(vu.onset.type, 'fric', 'ゔ 的方式应该是擦音');
  assert.equal(vu.onset.symbol, 'v', 'ゔ 的辅音符号应该是 v');
  assert.equal(vu.onset.voiced, true, 'ゔ 是浊擦音');
  assert.equal(vu.vowel, 'u', 'ゔ 的元音是 u');
});

test('FR-6：phonemes 与声学 onset 同时保留', () => {
  for (const ev of syllables(analyze('かきくけこ'))) {
    assert.equal(typeof ev.phonemes, 'object', ev.text + ' 应该带 phonemes');
    assert.equal(ev.phonemes.onset.type, ev.onset.type, ev.text + ' 的 phonemes.onset.type 应与声学 onset.type 一致');
    assert.equal(typeof ev.onset.lead, 'number', ev.text + ' 的 onset.lead 应该是数字');
    assert.equal(typeof ev.phonemes.onset.voiced, 'boolean', ev.text + ' 的 voiced 应该是布尔值');
    assert.equal(ev.phonemes.vowel, ev.vowels[0], ev.text + ' 的 phonemes.vowel 应与 vowels[0] 一致');
    assert.equal(ev.moras, 1, ev.text + ' 是 1 モーラ');
  }
});

test('FR-7 / FR-22：onset 类型只有 v2 的七个值，没有 liquid', () => {
  const types = new Set(['stop', 'fric', 'affricate', 'nasal', 'tap', 'glide', 'none']);
  const places = new Set(['labial', 'alveolar', 'alveolo-palatal', 'palatal', 'velar', 'glottal']);
  const plan = analyze('あかさたなはまやらわがざだばぱゔをんきゃしょティー 你好 hello');
  const list = syllables(plan);
  assert.ok(list.length > 20, '样本应该覆盖足够多的音节');
  for (const ev of list) {
    const onset = ev.phonemes.onset;
    assert.ok(types.has(onset.type), ev.text + ' 的 onset 类型 ' + onset.type + ' 不在 v2 枚举里');
    assert.notEqual(onset.type, 'liquid', ev.text + ' 不该出现 v1 的 liquid');
    assert.ok(onset.place === null || places.has(onset.place), ev.text + ' 的部位 ' + onset.place + ' 不在清单里');
    assert.equal(typeof onset.voiced, 'boolean', ev.text + ' 的 voiced 应该是布尔值');
  }
});

test('FR-11：ん 的部位随后续辅音同化', () => {
  const nasals = (text) => syllables(analyze(text))
    .filter((ev) => ev.text === 'ん')
    .map((ev) => [ev.phonemes.nasal, ev.phonemes.onset.symbol, ev.phonemes.vowel, ev.nasalOnly]);

  assert.deepEqual(nasals('しんぶん'), [['m', 'm', 'ə', true], ['ɴ', 'ɴ', 'ə', true]], 'しんぶん 的第一个 ん 是 m，句尾是 ɴ');
  assert.deepEqual(nasals('せんぱい'), [['m', 'm', 'ə', true]], 'p / b / m 前的 ん 是 m');
  assert.deepEqual(nasals('あんない'), [['n', 'n', 'ə', true]], 't / d / n / ɾ 前的 ん 是 n');
  assert.deepEqual(nasals('かんが'), [['ŋ', 'ŋ', 'ə', true]], 'k / g 前的 ん 是 ŋ');
  assert.deepEqual(nasals('ほん'), [['ɴ', 'ɴ', 'ə', true]], '句尾的 ん 是 ɴ');
});

test('FR-12 / AC-13：わたしは 的 は 读 wa', () => {
  const plan = analyze('わたしは');
  const ha = syllables(plan).at(-1);
  assert.equal(ha.text, 'は', '最后一个音节是 は');
  assert.equal(ha.phonemes.onset.type, 'glide', '助词 は 是半元音');
  assert.equal(ha.phonemes.onset.symbol, 'w', '助词 は 的辅音符号是 w');
  assert.equal(ha.phonemes.onset.place, 'labial', '助词 は 的部位是唇');
  assert.equal(ha.phonemes.vowel, 'a', '助词 は 读 wa');
  assert.equal(plan.cues.at(-1).vowel, 'a', 'cue 的元音也是 a');
  assert.equal(plan.cues.at(-1).onset, 'glide', 'cue 的 onset 也是 glide');
});

test('AC-13：はな 的 は 按字面读 ha', () => {
  const [ha, na] = syllables(analyze('はな'));
  assert.equal(ha.text, 'は');
  assert.equal(ha.phonemes.onset.type, 'fric', 'はな 的 は 是擦音');
  assert.equal(ha.phonemes.onset.symbol, 'h', 'はな 的 は 的辅音符号是 h');
  assert.equal(ha.phonemes.onset.place, 'glottal', 'は 的部位是声门');
  assert.equal(ha.phonemes.vowel, 'a', 'は 的元音是 a');
  assert.equal(na.phonemes.onset.symbol, 'n', 'はな 的 な 是鼻音 n');
});

test('AC-13：はは 按启发式读 hawa，[ha] 能覆盖第二个 は', () => {
  const plain = syllables(analyze('はは'));
  assert.deepEqual(plain.map((ev) => ev.phonemes.onset.symbol), ['h', 'w'], 'はは 默认读 hawa');
  assert.deepEqual(plain.map((ev) => ev.phonemes.vowel), ['a', 'a'], '两个 は 的元音都是 a');

  const covered = syllables(analyze('はは[ha]', ON));
  assert.equal(covered.length, 2, '[ha] 不会吞掉音节');
  assert.deepEqual(covered.map((ev) => ev.phonemes.onset.symbol), ['h', 'h'], '[ha] 把第二个 は 固定回 ha');
  assert.deepEqual(covered.map((ev) => ev.phonemes.onset.type), ['fric', 'fric'], '两个 は 都是擦音');
  assert.deepEqual(covered.map((ev) => ev.phonemes.vowel), ['a', 'a'], '[ha] 不改元音');

  const override = syllables(analyze('わたしは[ha]', ON)).at(-1);
  assert.equal(override.phonemes.onset.symbol, 'h', '[ha] 也能压过助词规则');
});

test('AC-13：particles: off 时 は 全部按字面读', () => {
  const plan = analyze('わたしは', {particles: 'off'});
  const ha = syllables(plan).at(-1);
  assert.equal(ha.text, 'は');
  assert.equal(ha.phonemes.onset.type, 'fric', '关掉助词规则后 は 是擦音');
  assert.equal(ha.phonemes.onset.symbol, 'h', '关掉助词规则后 は 读 h');
  assert.equal(ha.phonemes.vowel, 'a', '关掉助词规则后 は 仍是 a');
});

test('FR-12 / AC-13：を 永远读 o，没有辅音', () => {
  for (const text of ['を', 'ヲ', 'をを', 'わたしを']) {
    const list = syllables(analyze(text)).filter((ev) => ev.text === 'を' || ev.text === 'ヲ');
    assert.ok(list.length >= 1, text + ' 里应该有 を');
    for (const ev of list) {
      assert.equal(ev.phonemes.vowel, 'o', ev.text + ' 的元音永远是 o');
      assert.equal(ev.phonemes.onset.type, 'none', ev.text + ' 没有辅音');
    }
  }
  assert.equal(analyze('を').cues[0].vowel, 'o', 'cue 的元音也是 o');
  // 关掉助词规则也不影响 を
  const off = syllables(analyze('を', {particles: 'off'}))[0];
  assert.equal(off.phonemes.vowel, 'o', 'particles: off 时 を 仍读 o');
  assert.equal(off.phonemes.onset.type, 'none', 'particles: off 时 を 仍没有辅音');
});
