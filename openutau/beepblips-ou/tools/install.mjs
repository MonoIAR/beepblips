// Copies a built package tree into an OpenUtau user data directory.
// Usage: node tools/install.mjs --data-dir <OpenUtau data dir> [--package <dir>] [--dry-run]
import {cp, access} from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {packageDir} from './common.mjs';

function parse(argv) {
  const out = {packageDir: packageDir, dataDir: null, dryRun: false};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir') out.dataDir = argv[++i];
    else if (arg === '--package') out.packageDir = path.resolve(argv[++i]);
    else if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node tools/install.mjs --data-dir <OpenUtau user data dir> [--package <package dir>] [--dry-run]');
      process.exit(0);
    } else {
      console.error('Unknown argument: ' + arg);
      process.exit(2);
    }
  }
  if (!out.dataDir) {
    console.error('--data-dir is required. Pass the OpenUtau user data folder that contains Resamplers, Plugins and Singers.');
    process.exit(2);
  }
  return out;
}

const options = parse(process.argv.slice(2));
const targets = [
  'Resamplers/beepblips-ou',
  'Plugins/beepblips-ou',
  'Singers/beepblips-ou carrier',
];
const markers = [
  'Resamplers/beepblips-ou/BeepBlipsOu.Renderer.dll',
  'Plugins/beepblips-ou/BeepBlipsOu.Phonemizer.dll',
  'Singers/beepblips-ou carrier/character.yaml',
];
for (const marker of markers) {
  try { await access(path.join(options.packageDir, marker), constants.R_OK); }
  catch { console.error('Package is incomplete, missing: ' + marker); process.exit(1); }
}
const dataDir = path.resolve(options.dataDir);
for (const target of targets) {
  const from = path.join(options.packageDir, target);
  const to = path.join(dataDir, target);
  if (options.dryRun) {
    console.log('[dry-run] copy ' + from + ' -> ' + to);
  } else {
    await cp(from, to, {recursive: true, force: true});
    console.log('installed ' + to);
  }
}
console.log(options.dryRun ? 'Dry run complete.' : 'Install complete. Restart OpenUtau, then choose the carrier singer and the beepblips-ou renderer.');
