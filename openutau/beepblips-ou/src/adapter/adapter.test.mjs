import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../../../packages/beepblips-ext/beepblips-ext.js';
import {createBeepBlipsOuApi} from './adapter.mjs';

const api = createBeepBlipsOuApi(engine);
const pitches = (startMs, endMs, midi = 60, points) => {
  if (points) return points;
  return [[startMs, midi], [endMs, midi]];
};
const note = (lyric, startMs, endMs, midi = 60, points) => ({
  lyric, startMs, endMs, pitch: pitches(startMs, endMs, midi, points),
});
const request = (notes, overrides = {}) => ({
  protocol: 1, voice: 'reso', seed: 0, normalize: false, notes, ...overrides,
});
const planOf = (notes, overrides = {}) => api.planPhrase(request(notes, overrides));

function rms(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function peak(samples) {
  let max = 0;
  for (let i = 0; i < samples.length; i += 1) max = Math.max(max, Math.abs(samples[i]));
  return max;
}

test('voice catalog exposes all ten presets and reverb tail flags', () => {
  const voices = api.describeVoices();
  assert.deepEqual(voices.map((v) => v.name),
    ['reso', 'warm', 'robot', 'squeak', 'ghost', 'giant', 'radio', '8bit', 'cat', 'villain']);
  assert.deepEqual(voices.filter((v) => v.reverb).map((v) => v.name),
    ['ghost', 'giant', 'radio', 'villain']);
});

test('each built-in voice renders bounded, finite, non-silent audio', () => {
  const notes = [note('こんにちは', 0, 1200)];
  const peaks = new Map();
  for (const {name, reverb} of api.describeVoices()) {
    const result = api.renderPhrase(request(notes, {voice: name}));
    const expected = Math.ceil((1.2 + 0.06 + (reverb ? 1.2 : 0)) * 44100);
    assert.equal(result.sampleRate, 44100);
    assert.equal(result.samples.length, expected, name);
    assert.ok(rms(result.samples) > 0.01, name + ' should be audible');
    assert.ok(peak(result.samples) <= 1 + 1e-6 && peak(result.samples) > 0.05, name + ' peak');
    for (let i = 0; i < result.samples.length; i += 1) assert.ok(Number.isFinite(result.samples[i]));
    peaks.set(name, peak(result.samples));
  }
  assert.ok(new Set([...peaks.values()].map((v) => v.toFixed(4))).size >= 8,
    'voices should have distinct levels/timbres');
});

test('plan timing splits a multi-mora lyric evenly inside its note', () => {
  const built = planOf([note('きょう', 0, 700, 62), note('あ', 900, 1200, 64)]);
  assert.equal(built.eventCount, 3);
  assert.deepEqual(built.plan.events.map((e) => e.text), ['きょ', 'う', 'あ']);
  const [first, second, third] = built.plan.events;
  assert.ok(Math.abs(first.t0 - 0) < 1e-9);
  assert.ok(Math.abs(first.t1 - 0.35) < 1e-9);
  assert.ok(Math.abs(second.t0 - 0.35) < 1e-9);
  assert.ok(Math.abs(second.t1 - 0.7) < 1e-9);
  assert.ok(Math.abs(third.t0 - 0.9) < 1e-9);
  assert.ok(Math.abs(third.t1 - 1.2) < 1e-9);
  assert.equal(built.plan.duration, 1.2);
  // The gap 0.7..0.9 stays as silence inside the engine timeline.
  assert.equal(first.phraseId, second.phraseId);
  assert.notEqual(third.phraseId, first.phraseId);
});

test('pitch curves use semitones relative to the selected preset register', () => {
  const points = [[0, 60], [500, 60], [1000, 67]];
  for (const voice of ['reso', 'cat', 'giant']) {
    const built = planOf([note('あ', 0, 1000, 60, points)], {voice});
    const register = engine.VOICES[voice].register;
    const curve = built.plan.events[0].pitchCurve;
    assert.ok(Math.abs(curve[0][1] - (60 - register)) < 1e-9, voice + ' start');
    assert.ok(Math.abs(curve[curve.length - 1][1] - (67 - register)) < 1e-9, voice + ' end');
    let previous = -Infinity;
    for (const point of curve) {
      assert.ok(point[0] >= 0 && point[0] <= 1 && point[0] >= previous);
      previous = point[0];
    }
  }
  // Changing the preset changes the relative curve but not the absolute target.
  const a = planOf([note('あ', 0, 1000, 60)], {voice: 'reso'});
  const b = planOf([note('あ', 0, 1000, 60)], {voice: 'giant'});
  const absA = a.plan.events[0].pitchCurve[0][1] + engine.VOICES.reso.register;
  const absB = b.plan.events[0].pitchCurve[0][1] + engine.VOICES.giant.register;
  assert.ok(Math.abs(absA - absB) < 1e-9);
});

test('varying pitch is sampled into the event curve and changes audio', () => {
  const flat = api.renderPhrase(request([note('あ', 0, 900, 60)]));
  const bent = api.renderPhrase(request([note('あ', 0, 900, 60, [[0, 60], [450, 60], [900, 72]])]));
  const built = planOf([note('あ', 0, 900, 60, [[0, 60], [450, 60], [900, 72]])]);
  const curve = built.plan.events[0].pitchCurve;
  assert.ok(curve.length >= 2);
  const close = curve.filter((p) => Math.abs(p[0] - 0.5) < 0.02)[0];
  assert.ok(close && Math.abs(close[1] + 14) < 0.3, 'midpoint stays around C4 for reso');
  const n = Math.min(flat.samples.length, bent.samples.length);
  let diff = 0;
  for (let i = 0; i < n; i += 1) diff += Math.abs(flat.samples[i] - bent.samples[i]);
  assert.ok(diff > 100);
});

test('sokuon inside one lyric absorbs a beat and geminates the next consonant', () => {
  const built = planOf([note('がっこう', 0, 800)]);
  const events = built.plan.events;
  assert.deepEqual(events.map((e) => e.kind), ['syl', 'pause', 'syl', 'syl']);
  assert.equal(events[1].absorbed, true);
  assert.ok(Math.abs(events[1].t1 - events[1].t0 - 0.2) < 1e-9);
  assert.equal(events[2].phonemes.onset.geminate, true);
  assert.equal(events[2].phonemes.onset.symbol, 'k');
  assert.equal(events[2].onset.type, 'stop');
});

test('a lone sokuon note is absorbed by the following note when possible', () => {
  const notes = [note('あ', 0, 200), note('っ', 200, 400), note('か', 400, 700)];
  const events = planOf(notes).plan.events;
  assert.deepEqual(events.map((e) => e.kind), ['syl', 'pause', 'syl']);
  assert.equal(events[1].absorbed, true);
  assert.ok(Math.abs(events[1].t0 - 0.2) < 1e-9 && Math.abs(events[1].t1 - 0.4) < 1e-9);
  assert.equal(events[2].text, 'か');
  assert.equal(events[2].phonemes.onset.geminate, true);
  assert.equal(events[2].onset.symbol, 'k');
  // An unabsorbable sokuon (before a vowel) stays silent rather than shifting it.
  const silent = planOf([note('あ', 0, 200), note('っ', 200, 400), note('い', 400, 700)]);
  assert.deepEqual(silent.plan.events.map((e) => e.kind), ['syl', 'syl']);
  assert.equal(silent.plan.events[1].text, 'い');
  assert.notEqual(silent.plan.events[1].phonemes.onset.geminate, true);
});

test('a lone moraic nasal assimilates to the following consonant', () => {
  const events = planOf([note('あ', 0, 200), note('ん', 200, 400), note('が', 400, 700)]).plan.events;
  assert.equal(events.length, 3);
  assert.equal(events[1].text, 'ん');
  assert.equal(events[1].phonemes.nasal, 'ŋ');
  assert.equal(events[1].phonemes.onset.symbol, 'ŋ');
  const beforeP = planOf([note('ん', 0, 200), note('ぱ', 200, 400)]).plan.events[0];
  assert.equal(beforeP.phonemes.nasal, 'm');
  const alone = planOf([note('ん', 0, 200)]).plan.events[0];
  assert.equal(alone.phonemes.nasal, 'ɴ');
});

test('+ extenders tie the last vowel without reattacking, and support gaps', () => {
  const built = planOf([note('あ', 0, 400, 60), note('+', 400, 900, [ [400, 60], [900, 65] ] ? 60 : 60, [[400, 60], [900, 65]] )]);
  const [first, second] = built.plan.events;
  assert.equal(second.tie, true);
  assert.equal(second.onset.type, 'none');
  assert.deepEqual(second.vowels, ['a']);
  assert.equal(second.phraseId, first.phraseId);
  assert.ok(Math.abs(second.t0 - 0.4) < 1e-9 && Math.abs(second.t1 - 0.9) < 1e-9);
  assert.ok(Math.abs(second.pitchCurve[second.pitchCurve.length - 1][1] - (65 - engine.VOICES.reso.register)) < 1e-9);
  const tiedAudio = api.renderPhrase(request([note('あ', 0, 400), note('+', 400, 900)]));
  const detachedAudio = api.renderPhrase(request([note('あ', 0, 400), note('+', 450, 900)]));
  assert.ok(rms(tiedAudio.samples) > 0.01 && rms(detachedAudio.samples) > 0.01);

  const detached = planOf([note('あ', 0, 400), note('+', 500, 900)]).plan.events[1];
  assert.notEqual(detached.tie, true);
  assert.equal(detached.onset.type, 'none');

  const orphan = planOf([note('+', 0, 300)]);
  assert.equal(orphan.eventCount, 0);
  assert.ok(peak(orphan ? api.renderPhrase(request([note('+', 0, 300)])).samples : []) === 0);
});

test('long vowel mark on its own note acts as a continuation', () => {
  const built = planOf([note('あ', 0, 300), note('ー', 300, 600)]);
  assert.equal(built.plan.events.length, 2);
  assert.equal(built.plan.events[1].tie, true);
  assert.deepEqual(built.plan.events[1].vowels, ['a']);
});

test('empty, punctuation-only, and lone unabsorbed sokuon notes are silent with exact layout length', () => {
  for (const lyric of ['', '   ', '...', '！？', 'っ']) {
    const res = api.renderPhrase(request([note(lyric, 0, 500)]));
    assert.equal(res.eventCount, 0, lyric);
    assert.equal(res.samples.length, Math.ceil((0.5 + 0.06) * 44100), lyric);
    assert.ok(peak(res.samples) === 0, lyric);
  }
  const noNotes = api.renderPhrase(request([]));
  assert.equal(noNotes.samples.length, 0);
});

test('Latin, pinyin, kanji fallback and reading overrides are handled by the engine', () => {
  const hello = planOf([note('hello', 0, 800)]);
  assert.ok(hello.eventCount >= 2);
  assert.ok(hello.plan.events.every((e) => e.kind === 'syl'));
  const pinyin = api.renderPhrase(request([note('ni3 hao3', 0, 800)]));
  assert.ok(rms(pinyin.samples) > 0.01);
  const kanji = api.renderPhrase(request([note('漢字', 0, 600)]));
  assert.ok(rms(kanji.samples) > 0.01);
  const ha = planOf([note('は', 0, 300)]).plan.events[0];
  const wa = planOf([note('は[wa]', 0, 300)]).plan.events[0];
  assert.equal(ha.onset.symbol, 'h');
  assert.equal(wa.onset.symbol, 'w');
});

test('seed is deterministic and changes noise, normalize scales the peak', () => {
  const notes = [note('ささやき', 0, 900)];
  const a = api.renderPhrase(request(notes, {seed: 12}));
  const b = api.renderPhrase(request(notes, {seed: 12}));
  const c = api.renderPhrase(request(notes, {seed: 13}));
  assert.equal(a.samples.length, b.samples.length);
  let same = true;
  let differing = false;
  for (let i = 0; i < a.samples.length; i += 1) {
    if (a.samples[i] !== b.samples[i]) same = false;
    if (a.samples[i] !== c.samples[i]) differing = true;
  }
  assert.equal(same, true);
  assert.equal(differing, true);
  const normalized = api.renderPhrase(request(notes, {normalize: true}));
  assert.ok(Math.abs(peak(normalized.samples) - 0.98) < 1e-4);
});

test('malformed requests fail with actionable errors', () => {
  assert.throws(() => api.renderPhrase(null), /request must be an object/);
  assert.throws(() => api.renderPhrase({protocol: 2, notes: []}), /unsupported protocol 2/);
  assert.throws(() => api.renderPhrase({protocol: 1, voice: 'nope', notes: []}), /unknown voice/);
  assert.throws(() => api.renderPhrase({protocol: 1, notes: [{lyric: 'あ', startMs: 0, endMs: 0, pitch: [[0, 60]]}]}), /non-positive duration/);
  assert.throws(() => api.renderPhrase({protocol: 1, notes: [{lyric: 'あ', startMs: 0, endMs: 100, pitch: []}]}), /pitch must not be empty/);
  assert.throws(() => api.renderPhrase({protocol: 1, notes: [{lyric: 'あ', startMs: 0, endMs: 100, pitch: [[0, 500]]}]}), /invalid pitch point/);
});