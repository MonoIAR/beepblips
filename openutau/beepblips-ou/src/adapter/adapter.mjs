// beepblips-ou score adapter.
//
// This module is deliberately independent of Jint and OpenUtau. Node tests import
// it directly; the plugin embeds a bundled copy of the same source.

function ouIsFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function ouAsMs(value, label) {
  if (!ouIsFiniteNumber(value) || value < 0) {
    throw new Error('beepblips-ou adapter: ' + label + ' must be a non-negative finite number');
  }
  return value;
}

function ouTrimLyric(text) {
  return String(text ?? '').replace(/^\s+|\s+$/g, '');
}

function ouIsContinuation(lyric) {
  const text = ouTrimLyric(lyric);
  return text === '+' || /^\+\d+$/.test(text) || /^[ーｰ]+$/.test(text);
}

function ouIsOnlySokuon(lyric) {
  return /^[っッ]+$/.test(ouTrimLyric(lyric));
}

function ouIsOnlyNasal(lyric) {
  return /^[んン]$/.test(ouTrimLyric(lyric));
}

function ouPitchAt(points, timeMs) {
  const n = points.length;
  if (n === 0) throw new Error('beepblips-ou adapter: a note has no pitch points');
  if (timeMs <= points[0][0]) return points[0][1];
  if (timeMs >= points[n - 1][0]) return points[n - 1][1];
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= timeMs) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const span = b[0] - a[0];
  if (!(span > 0)) return b[1];
  return a[1] + (b[1] - a[1]) * ((timeMs - a[0]) / span);
}

function ouSimplifyCurve(points, epsilon) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const pair = stack.pop();
    const a = pair[0];
    const b = pair[1];
    if (b <= a + 1) continue;
    const p0 = points[a];
    const p1 = points[b];
    let worst = -1;
    let worstIndex = -1;
    const dx = p1[0] - p0[0];
    for (let i = a + 1; i < b; i += 1) {
      const p = points[i];
      const t = dx > 0 ? (p[0] - p0[0]) / dx : 0;
      const expected = p0[1] + (p1[1] - p0[1]) * t;
      const error = Math.abs(p[1] - expected);
      if (error > worst) {
        worst = error;
        worstIndex = i;
      }
    }
    if (worst > epsilon) {
      keep[worstIndex] = 1;
      stack.push([a, worstIndex], [worstIndex, b]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function ouPitchCurveForUnit(note, unitStartMs, unitEndMs, register) {
  const points = note.pitch;
  const duration = unitEndMs - unitStartMs;
  if (!(duration > 0)) return [[0, ouPitchAt(points, note.startMs) - register]];
  const raw = [];
  const add = (timeMs) => {
    const progress = Math.min(1, Math.max(0, (timeMs - unitStartMs) / duration));
    const value = ouPitchAt(points, timeMs) - register;
    if (!Number.isFinite(value)) {
      throw new Error('beepblips-ou adapter: non-finite pitch for note ' + note.index);
    }
    const last = raw[raw.length - 1];
    if (last && Math.abs(last[0] - progress) < 1e-12) {
      last[1] = value;
    } else {
      raw.push([progress, value]);
    }
  };
  add(unitStartMs);
  for (let i = 0; i < points.length; i += 1) {
    const timeMs = points[i][0];
    if (timeMs > unitStartMs && timeMs < unitEndMs) add(timeMs);
  }
  add(unitEndMs);
  if (raw[0][0] > 0) raw.unshift([0, raw[0][1]]);
  if (raw[raw.length - 1][0] < 1) raw.push([1, raw[raw.length - 1][1]]);
  return ouSimplifyCurve(raw, 0.0005);
}

function ouCloneOnsetless(event) {
  const phonemes = event.phonemes ? {...event.phonemes} : undefined;
  if (phonemes) {
    phonemes.onset = {type: 'none', place: null, voiced: false, symbol: null};
  }
  return {
    ...event,
    onset: {type: 'none'},
    ...(phonemes ? {phonemes} : {}),
  };
}

function ouMakeSyllable(template, t0, t1, curve, phraseId, mode) {
  const tied = mode === 'tie';
  const vowelOnly = tied || mode === 'vowel';
  const base = vowelOnly ? ouCloneOnsetless(template) : template;
  const event = {
    kind: 'syl',
    t0,
    t1,
    text: base.text ?? '',
    wordId: base.wordId ?? phraseId,
    ...(base.phonemes ? {phonemes: base.phonemes} : {}),
    onset: base.onset ?? {type: 'none'},
    ...(base.vowels ? {vowels: base.vowels.slice()} : {vowels: ['a']}),
    coda: base.coda ?? null,
    pitch: [curve[0][1]],
    pitchCurve: curve.map((point) => [point[0], point[1]]),
    amp: 1,
    stress: 0,
    tone: null,
    jitter: ouIsFiniteNumber(base.jitter) ? base.jitter : 0,
    kindOf: base.kindOf ?? 'other',
    phraseId,
    terminal: false,
    finalSyl: false,
    ...(base.kindOf === 'kana' ? {moras: base.moras, nasalOnly: base.nasalOnly} : {}),
    ...(tied ? {tie: true} : {}),
  };
  return event;
}

function ouMakePause(t0, t1, absorbed) {
  const event = {
    kind: 'pause',
    t0,
    t1,
    reason: 'っ',
    after: 'mora',
  };
  if (absorbed) event.absorbed = true;
  return event;
}

/**
 * Build the public adapter around the engine exports. The function is pure with
 * respect to its inputs except for the deterministic samples it returns.
 */
function createBeepBlipsOuApi(engine) {
  const analyze = engine.analyze;
  const render = engine.render;
  const VOICES = engine.VOICES;
  // OpenUtau's C# DSP mirrors the classic engine path; natural-model presets
  // are exposed by beepblips-ext directly but not listed in this catalog yet.
  const voiceNames = Object.keys(VOICES)
    .filter((name) => VOICES[name].model == null || VOICES[name].model === 'classic');
  const PROTOCOL = 1;
  const SAMPLE_RATE = 44100;

  function describeVoices() {
    return voiceNames.map((name) => ({
      name,
      reverb: Number(VOICES[name].reverb) > 0,
    }));
  }

  function analyzeLyric(text, noteIndex) {
    try {
      const plan = analyze(text, {
        singing: true,
        noteMarks: 'auto',
        tempo: 1,
        kana: 'natural',
        particles: 'auto',
        readNumbers: false,
        readAcronyms: false,
      });
      const units = [];
      for (const event of plan.events) {
        if (event.kind === 'syl') {
          units.push({type: 'syl', template: event});
        } else if (event.kind === 'pause' && event.after === 'mora'
            && event.srcStart != null && event.srcEnd != null) {
          units.push({type: 'pause', absorbed: event.absorbed === true});
        }
      }
      return {units, warnings: plan.warnings ?? []};
    } catch (error) {
      const wrapped = new Error('note ' + noteIndex + ' (' + JSON.stringify(text) + '): '
        + (error && error.message ? error.message : String(error)));
      if (error && error.code) wrapped.beepCode = error.code;
      wrapped.noteIndex = noteIndex;
      throw wrapped;
    }
  }

  function normalizeNote(note, position) {
    if (!note || typeof note !== 'object') {
      throw new Error('beepblips-ou adapter: notes[' + position + '] must be an object');
    }
    const index = Number.isInteger(note.index) ? note.index : position;
    const startMs = ouAsMs(note.startMs, 'notes[' + position + '].startMs');
    const endMs = ouAsMs(note.endMs, 'notes[' + position + '].endMs');
    if (!(endMs > startMs)) {
      throw new Error('beepblips-ou adapter: notes[' + position + '] has non-positive duration');
    }
    if (!Array.isArray(note.pitch) || note.pitch.length === 0) {
      throw new Error('beepblips-ou adapter: notes[' + position + '].pitch must not be empty');
    }
    const pitch = [];
    let previous = -Infinity;
    for (let i = 0; i < note.pitch.length; i += 1) {
      const point = note.pitch[i];
      if (!Array.isArray(point) || point.length !== 2
          || !ouIsFiniteNumber(point[0]) || !ouIsFiniteNumber(point[1])
          || point[1] < 0 || point[1] > 200) {
        throw new Error('beepblips-ou adapter: invalid pitch point in note ' + index);
      }
      if (point[0] < previous - 1e-9) {
        throw new Error('beepblips-ou adapter: pitch points are not sorted in note ' + index);
      }
      if (pitch.length === 0 || point[0] > previous) pitch.push([point[0], point[1]]);
      previous = Math.max(previous, point[0]);
    }
    if (pitch.length === 1) pitch.push([pitch[0][0] + 1e-6, pitch[0][1]]);
    return {
      index,
      lyric: String(note.lyric ?? ''),
      startMs,
      endMs,
      pitch,
    };
  }

  function planPhrase(request) {
    if (!request || typeof request !== 'object') {
      throw new Error('beepblips-ou adapter: request must be an object');
    }
    if (request.protocol !== PROTOCOL) {
      throw new Error('beepblips-ou adapter: unsupported protocol ' + String(request.protocol));
    }
    const voiceName = String(request.voice ?? 'reso');
    const voice = VOICES[voiceName];
    if (!voice) {
      throw new Error('beepblips-ou adapter: unknown voice ' + JSON.stringify(voiceName));
    }
    const seed = Number.isInteger(request.seed) ? (request.seed | 0) : 0;
    const normalize = request.normalize === true;
    const register = voice.register;
    const inputNotes = Array.isArray(request.notes) ? request.notes : [];
    const notes = inputNotes.map(normalizeNote);
    const durationMs = notes.length === 0
      ? 0
      : Math.max(...notes.map((note) => note.endMs));
    const warnings = [];
    const events = [];

    // Parse every plain lyric once. Continuations borrow the previous vowel and
    // are resolved while assembling the timeline.
    const parsed = new Array(notes.length);
    for (let i = 0; i < notes.length; i += 1) {
      const note = notes[i];
      if (ouIsContinuation(note.lyric)) {
        parsed[i] = {kind: 'continuation'};
        continue;
      }
      const result = analyzeLyric(note.lyric, note.index);
      for (const warning of result.warnings) {
        warnings.push('note ' + note.index + ': ' + warning);
      }
      parsed[i] = {
        kind: 'plain',
        units: result.units,
        overrideUnits: null,
        overrideSyllable: null,
        specialPause: false,
      };
      const trimmed = ouTrimLyric(note.lyric);
      if (trimmed === '') parsed[i].units = [];
      // Punctuation-only text is silent. The engine normally substitutes a bare
      // 'a' when a score item has no sounding units; that fallback is wrong for
      // an OpenUtau note whose lyric is only punctuation or empty.
      const hasWordChar = /[\p{L}\p{N}]/u.test(trimmed);
      if (!hasWordChar) {
        if (!ouIsOnlySokuon(trimmed)) parsed[i].units = [];
      }
    }

    function nextPlainIndex(from) {
      for (let j = from + 1; j < notes.length; j += 1) {
        if (parsed[j].kind === 'plain') return j;
      }
      return -1;
    }

    // Context-dependent beats that OpenUtau users normally put on their own
    // note: a lone sokuon or a lone moraic nasal.
    for (let i = 0; i < notes.length; i += 1) {
      const info = parsed[i];
      const note = notes[i];
      if (info.kind !== 'plain') continue;
      const trimmed = ouTrimLyric(note.lyric);
      const j = nextPlainIndex(i);
      if (j < 0) continue;
      const nextLyric = ouTrimLyric(notes[j].lyric);
      if (nextLyric === '') continue;
      if (ouIsOnlySokuon(trimmed)) {
        const combined = analyzeLyric(trimmed + nextLyric, note.index);
        if (combined.units.length > 1 && combined.units[0].type === 'pause'
            && combined.units[0].absorbed === true) {
          const rest = combined.units.slice(1);
          const soundingCount = rest.filter((unit) => unit.type === 'syl').length;
          if (soundingCount > 0) {
            info.specialPause = true;
            info.units = [];
            parsed[j].overrideUnits = rest;
          }
        }
      } else if (ouIsOnlyNasal(trimmed)) {
        const combined = analyzeLyric(trimmed + nextLyric, note.index);
        const first = combined.units.find((unit) => unit.type === 'syl');
        if (first) info.overrideSyllable = first.template;
      }
    }

    let lastSounding = null;
    let lastEndMs = null;
    let lastPhraseId = -1;

    for (let i = 0; i < notes.length; i += 1) {
      const note = notes[i];
      const info = parsed[i];
      const noteStart = note.startMs / 1000;
      const noteEnd = note.endMs / 1000;

      if (info.kind === 'continuation') {
        if (!lastSounding) continue;
        const gapMs = note.startMs - (lastEndMs * 1000);
        const tie = Math.abs(gapMs) < 1e-3;
        if (noteEnd <= noteStart) continue;
        const curve = ouPitchCurveForUnit(note, note.startMs, note.endMs, register);
        const mode = tie ? 'tie' : 'vowel';
        const event = ouMakeSyllable(lastSounding.template, noteStart, noteEnd, curve, lastPhraseId, mode);
        events.push(event);
        lastSounding = {template: event};
        lastEndMs = noteEnd;
        continue;
      }

      if (info.specialPause) {
        events.push(ouMakePause(noteStart, noteEnd, true));
        continue;
      }

      let units = info.units;
      if (info.overrideUnits) {
        units = info.overrideUnits;
      } else if (info.overrideSyllable) {
        let replaced = false;
        units = units.map((unit) => {
          if (!replaced && unit.type === 'syl') {
            replaced = true;
            return {type: 'syl', template: info.overrideSyllable};
          }
          return unit;
        });
      }
      if (units.length === 0) continue;

      const phraseId = i;
      const spanMs = note.endMs - note.startMs;
      const step = spanMs / units.length;
      let noteHadSound = false;
      for (let u = 0; u < units.length; u += 1) {
        const unit = units[u];
        const startMs = note.startMs + u * step;
        const endMs = note.startMs + (u + 1) * step;
        if (!(endMs > startMs)) continue;
        if (unit.type === 'pause') {
          const pause = ouMakePause(startMs / 1000, endMs / 1000, unit.absorbed === true);
          events.push(pause);
          if (pause.absorbed !== true) lastEndMs = null;
        } else {
          const curve = ouPitchCurveForUnit(note, startMs, endMs, register);
          const event = ouMakeSyllable(unit.template, startMs / 1000, endMs / 1000, curve, phraseId, 'full');
          events.push(event);
          lastSounding = {template: unit.template};
          lastPhraseId = phraseId;
          lastEndMs = endMs / 1000;
          noteHadSound = true;
        }
      }
      if (!noteHadSound) {
        lastEndMs = null;
      }
    }

    const hasReverb = Number(voice.reverb) > 0;
    const tailSec = 0.06 + (hasReverb ? 1.2 : 0);
    const plan = {
      version: 2,
      text: notes.map((note) => note.lyric).join('\n'),
      mode: 'score',
      language: 'ja',
      granularity: 'syllable',
      tempo: 1,
      register,
      events,
      cues: [],
      duration: durationMs / 1000,
      truncated: false,
      warnings,
    };
    return {
      protocol: PROTOCOL,
      sampleRate: SAMPLE_RATE,
      voice: voiceName,
      seed,
      normalize,
      register,
      reverb: hasReverb,
      durationMs,
      tailMs: tailSec * 1000,
      warnings,
      eventCount: events.length,
      plan,
    };
  }

  function buildPlanJson(request) {
    return JSON.stringify(planPhrase(request));
  }

  function renderPhrase(request) {
    const built = planPhrase(request);
    if (built.eventCount === 0) {
      const length = built.durationMs > 0
        ? Math.max(1, Math.ceil((built.durationMs / 1000 + built.tailMs / 1000) * SAMPLE_RATE))
        : 0;
      return {
        protocol: PROTOCOL,
        sampleRate: SAMPLE_RATE,
        samples: new Float32Array(length),
        durationMs: built.durationMs,
        tailMs: built.tailMs,
        warnings: built.warnings,
        eventCount: 0,
      };
    }
    let result;
    try {
      result = render(built.plan, {
        voice: built.voice,
        register: built.register,
        sampleRate: SAMPLE_RATE,
        seed: built.seed,
        normalize: built.normalize,
        cues: false,
      });
    } catch (error) {
      const wrapped = new Error('beepblips-ext render failed: '
        + (error && error.message ? error.message : String(error)));
      if (error && error.code) wrapped.beepCode = error.code;
      throw wrapped;
    }
    return {
      protocol: PROTOCOL,
      sampleRate: result.sampleRate,
      samples: result.samples,
      durationMs: built.durationMs,
      tailMs: built.tailMs,
      warnings: built.warnings,
      eventCount: built.eventCount,
    };
  }

  return {
    protocol: PROTOCOL,
    sampleRate: SAMPLE_RATE,
    describeVoices,
    planPhrase,
    buildPlanJson,
    renderPhrase,
  };
}

export {createBeepBlipsOuApi};