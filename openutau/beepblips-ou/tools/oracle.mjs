// Test oracle: renders one adapter request with the unmodified JS engine and
// prints metadata plus little-endian Float32 samples as base64. Tests only.
import {readFileSync} from 'node:fs';
import * as engine from '../../../packages/beepblips-ext/beepblips-ext.js';
import {createBeepBlipsOuApi} from '../src/adapter/adapter.mjs';

const api = createBeepBlipsOuApi(engine);
const request = JSON.parse(readFileSync(0, 'utf8'));
const result = api.renderPhrase(request);
const bytes = Buffer.from(result.samples.buffer, result.samples.byteOffset, result.samples.byteLength);
process.stdout.write(JSON.stringify({
  sampleRate: result.sampleRate,
  sampleCount: result.samples.length,
  tailMs: result.tailMs,
  eventCount: result.eventCount,
  warnings: result.warnings,
  samplesBase64: bytes.toString('base64'),
}));
