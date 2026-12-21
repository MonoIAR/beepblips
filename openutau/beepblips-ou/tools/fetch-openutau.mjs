// Fetches the pinned OpenUtau preview host used for compiling and integration tests.
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {hostDir, hostCommit, hostRepo, repoRoot} from './common.mjs';

function git(args) {
  const r = spawnSync('git', args, {stdio: 'inherit'});
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const commit = process.env.OPENUTAU_COMMIT || hostCommit;
if (existsSync(hostDir + '/.git')) {
  const head = spawnSync('git', ['-C', hostDir, 'rev-parse', 'HEAD'], {encoding: 'utf8'});
  if (head.status === 0 && head.stdout.trim() === commit) {
    console.log('OpenUtau host already at ' + commit);
    process.exit(0);
  }
}
git(['-c', 'advice.detachedHead=false', 'clone', '--no-checkout', '--filter=blob:none', hostRepo, hostDir]);
git(['-C', hostDir, 'fetch', '--depth', '1', 'origin', commit]);
git(['-C', hostDir, 'checkout', '--detach', '--force', 'FETCH_HEAD']);
console.log('OpenUtau host ready at ' + commit + ' in ' + hostDir);
