// Runs the Node adapter tests and the managed OpenUtau integration tests.
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {dotnetPath, hostDir, pkgRoot, repoRoot} from './common.mjs';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {cwd: repoRoot, stdio: 'inherit', ...options});
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const node = process.execPath;
run(node, [path.join(pkgRoot, 'tools', 'build-js.mjs'), '--check']);
if (!existsSync(path.join(hostDir, 'OpenUtau.Core', 'OpenUtau.Core.csproj'))) {
  run(node, [path.join(pkgRoot, 'tools', 'fetch-openutau.mjs')]);
}
run(node, ['--test', path.join(pkgRoot, 'src', 'adapter', 'adapter.test.mjs')]);
run(dotnetPath(), ['run', '--project', path.join(pkgRoot, 'tests', 'BeepBlipsOu.Tests', 'BeepBlipsOu.Tests.csproj'), '-c', 'Release', '--nologo'], {
  env: {...process.env, BEEPBGLIPS_OU_FILTER: ''},
});
