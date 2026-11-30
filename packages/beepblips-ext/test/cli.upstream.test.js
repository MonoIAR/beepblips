import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

function run(args, options = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: options.cwd ?? ROOT,
    input: options.input,
    encoding: options.encoding === null ? null : options.encoding ?? 'utf8',
  });
}

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'beepblips-cli-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

test('--plan 只输出 JSON，不写 WAV', (t) => {
  const dir = workspace(t);
  const out = run(['--plan', 'hello world'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  const plan = JSON.parse(out.stdout);
  // ext: Plan v2（decisions.md D17）
  assert.equal(plan.version, 2);
  assert.ok(plan.cues.length > 0);
  assert.equal(readdirSync(dir).length, 0, '目录里不应该有文件');
});

test('单条：WAV + cues CSV', (t) => {
  const dir = workspace(t);
  const out = run(['hello, world', '-o', 'hi.wav', '--cues', '--cues-csv', 'hi.csv'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /syllable|text/);
  const wav = readFileSync(join(dir, 'hi.wav'));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  const csv = readFileSync(join(dir, 'hi.csv'), 'utf8');
  assert.match(csv, /^line,index,text,start,end/);
  assert.match(csv, /,hel,/);
});

test('stdin + stdout 二进制', () => {
  const out = run(['-o', '-'], {input: 'hello', encoding: null});
  assert.equal(out.status, 0, out.stderr.toString());
  assert.equal(out.stdout.toString('ascii', 0, 4), 'RIFF');
  assert.ok(out.stdout.length > 44);
});

test('--batch 读 CSV，写 WAV、manifest、cues', (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, 'lines.csv'), [
    'id,text,voice,tempo,target,normalize',
    'a,"Hello, world",warm,6,1.5,true',
    'b,"今天吃白饭？",reso,,,',
  ].join('\n'));
  const out = run(['--batch', 'lines.csv', '--out-dir', 'audio', '--cues-csv', 'cues.csv'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(join(dir, 'audio', 'a.wav')).toString('ascii', 0, 4), 'RIFF');
  assert.equal(readFileSync(join(dir, 'audio', 'b.wav')).toString('ascii', 0, 4), 'RIFF');
  const manifest = JSON.parse(readFileSync(join(dir, 'audio', 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 2);
  assert.equal(manifest[0].id, 'a');
  assert.equal(manifest[0].voice, 'warm');
  assert.ok(Math.abs(manifest[0].duration - 1.5) < 1e-9);
  const cues = readFileSync(join(dir, 'cues.csv'), 'utf8');
  assert.match(cues, /^line,index,text/);
  assert.match(cues, /^1,1,/m);
  assert.match(cues, /^2,1,/m);
});

test('--batch 接受 JSON 数组', (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, 'lines.json'), JSON.stringify([{id: 'x', text: 'ok', voice: 'robot'}]));
  const out = run(['--batch', 'lines.json', '--out-dir', 'out'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(join(dir, 'out', 'x.wav')).toString('ascii', 0, 4), 'RIFF');
});

test('batch 的 JSON 布尔 normalize 不会中止整批', (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, 'lines.json'), JSON.stringify([
    {id: 'on', text: 'hello', normalize: true},
    {id: 'off', text: 'hello', normalize: false},
    {id: 'half', text: 'hello', normalize: 0.5},
  ]));
  const out = run(['--batch', 'lines.json', '--out-dir', 'out'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  for (const id of ['on', 'off', 'half']) {
    assert.equal(readFileSync(join(dir, 'out', `${id}.wav`)).toString('ascii', 0, 4), 'RIFF');
  }
});

test('batch 重复 id 自动加后缀，不覆盖', (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, 'lines.csv'), 'id,text\na,one\na,two\n');
  const out = run(['--batch', 'lines.csv', '--out-dir', 'out'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  const files = readdirSync(join(dir, 'out')).sort();
  assert.deepEqual(files, ['a-2.wav', 'a.wav', 'manifest.json']);
  const manifest = JSON.parse(readFileSync(join(dir, 'out', 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 2);
  assert.notEqual(manifest[0].out, manifest[1].out);
});

test('--target 把整条时间轴缩放到精确时长', (t) => {
  const dir = workspace(t);
  const out = run(['--plan', '--target', '1.5', 'hello world this is a test'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  const plan = JSON.parse(out.stdout);
  assert.equal(plan.truncated, false);
  assert.ok(Math.abs(plan.duration - 1.5) < 1e-9, `duration ${plan.duration}`);
});

test('--list-voices 包含新声线', () => {
  const out = run(['--list-voices']);
  assert.equal(out.status, 0);
  for (const name of ['reso', 'warm', 'robot', 'squeak', 'ghost', 'giant', 'radio', '8bit', 'cat', 'villain']) {
    assert.match(out.stdout, new RegExp(`^${name}\\b`, 'm'));
  }
});

test('错误退出码：参数 1，合成 2', (t) => {
  const dir = workspace(t);
  assert.equal(run([], {cwd: dir}).status, 1);
  assert.equal(run(['--plan', '--batch', 'x.csv'], {cwd: dir}).status, 1);
  const bad = run(['hi', '--voice', 'nobody', '-o', 'x.wav'], {cwd: dir});
  // ext: 非法的选项值算参数错误，退出 1 而不是 2（decisions.md D21）
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Unknown voice/);
});

test('--normalize 写出的 WAV 峰值等于 --peak', (t) => {
  const dir = workspace(t);
  const out = run(['hello', '-o', 'n.wav', '--normalize', '--peak', '0.5'], {cwd: dir});
  assert.equal(out.status, 0, out.stderr);
  const wav = readFileSync(join(dir, 'n.wav'));
  const count = (wav.length - 44) / 2;
  let peak = 0;
  for (let i = 0; i < count; i += 1) {
    const v = Math.abs(wav.readInt16LE(44 + i * 2)) / 32767;
    if (v > peak) peak = v;
  }
  assert.ok(Math.abs(peak - 0.5) < 0.005, `peak ${peak}`);
});
