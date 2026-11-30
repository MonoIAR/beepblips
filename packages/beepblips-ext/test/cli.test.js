import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));

/** 在临时目录里跑一次真正的 CLI 进程。 */
function run(args, options = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: options.cwd,
    input: options.input,
    encoding: 'utf8',
    timeout: 60000,
  });
}

/** 每个测试一个干净目录，避免输出文件互相干扰。 */
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'beepblips-cli-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}

test('AC-4：文本 → WAV，--cues-csv 的第一行包含 pitch_curve 列', (t) => {
  const dir = workspace(t);
  const out = run(['こんにちは', '-o', 'out.wav', '--cues-csv', 'cues.csv'], {cwd: dir});
  assert.equal(out.status, 0, `CLI 应该退出 0：${out.stderr}`);

  const wav = readFileSync(join(dir, 'out.wav'));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF', 'WAV 头应该是 RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE', 'WAV 头应该是 WAVE');

  const csv = readFileSync(join(dir, 'cues.csv'), 'utf8');
  const header = csv.split('\n')[0];
  assert.match(header, /pitch_curve/, `CSV 表头应该包含 pitch_curve：${header}`);
  assert.match(header, /^line,index,text,/, `CSV 表头应该以 line,index,text 开头：${header}`);
});

test('AC-4：--score 读文件或 stdin 都能出 WAV', (t) => {
  const dir = workspace(t);
  const score = [
    {text: 'あ', note: 'C4', beats: 1},
    {text: 'い', note: 'D4', beats: 1},
  ];
  writeFileSync(join(dir, 'score.json'), JSON.stringify(score));

  const fromFile = run(['--score', 'score.json', '-o', 'file.wav'], {cwd: dir});
  assert.equal(fromFile.status, 0, `--score 文件应该退出 0：${fromFile.stderr}`);
  assert.equal(
    readFileSync(join(dir, 'file.wav')).toString('ascii', 0, 4),
    'RIFF',
    '--score 文件应该写出 RIFF WAV',
  );

  const fromStdin = run(['--score', '-', '-o', 'stdin.wav'], {cwd: dir, input: JSON.stringify(score)});
  assert.equal(fromStdin.status, 0, `--score - 应该退出 0：${fromStdin.stderr}`);
  assert.equal(
    readFileSync(join(dir, 'stdin.wav')).toString('ascii', 0, 4),
    'RIFF',
    '--score - 也应该写出 RIFF WAV',
  );
});

test('AC-4：--plan 只输出 v2 JSON，不写 WAV', (t) => {
  const dir = workspace(t);
  const out = run(['--plan', 'あ'], {cwd: dir});
  assert.equal(out.status, 0, `--plan 应该退出 0：${out.stderr}`);
  const plan = JSON.parse(out.stdout);
  assert.equal(plan.version, 2, '--plan 输出的 plan.version 应该是 2');
  assert.ok(Array.isArray(plan.events) && plan.events.length > 0, 'plan 应该有 events');
  assert.deepEqual(readdirSync(dir), [], '--plan 不应该在目录里留下任何文件（尤其 WAV）');
});

test('错误路径：空文本和未知参数退出 1，写不出的路径退出 2', (t) => {
  const dir = workspace(t);
  const noArgs = run([], {cwd: dir});
  assert.equal(noArgs.status, 1, '没有文本时 CLI 应该退出 1');

  const emptyText = run([''], {cwd: dir});
  assert.equal(emptyText.status, 1, '空文本时 CLI 应该退出 1');

  const unknown = run(['--nope'], {cwd: dir});
  assert.equal(unknown.status, 1, '未知参数 --nope 应该退出 1');

  const unwritable = run(['あ', '-o', 'Z:/nope/x.wav'], {cwd: dir});
  assert.equal(unwritable.status, 2, `写不出的路径应该退出 2：${unwritable.stderr}`);
  assert.match(unwritable.stderr, /cannot write|synthesis failed/i, '应该报告写入失败');
});

test('选项值非法算参数错误：退出 1，不混进合成失败（2）', (t) => {
  const dir = workspace(t);
  const cases = [
    ['--kana', 'bogus'],
    ['--mode', 'bogus'],
    ['--voice', 'nope'],
    ['--rate', '10'],
    ['--particles', 'nope'],
  ];
  for (const extra of cases) {
    const out = run(['こんにちは', '-o', 'x.wav', ...extra], {cwd: dir});
    assert.equal(out.status, 1, `${extra.join(' ')} 应该退出 1，实际 ${out.status}：${out.stderr}`);
    assert.equal(out.stderr.includes('synthesis failed'), false, '参数错误不该报成 synthesis failed');
  }
});

test('FR-26：--kana plain / --particles off / --singing 都能跑通', (t) => {
  const dir = workspace(t);
  const cases = [
    ['--kana', 'plain'],
    ['--particles', 'off'],
    ['--singing'],
  ];
  cases.forEach((extra, index) => {
    const out = run(['こんにちは', '-o', `ok-${index}.wav`, ...extra], {cwd: dir});
    assert.equal(out.status, 0, `${extra.join(' ')} 应该退出 0：${out.stderr}`);
    assert.equal(
      readFileSync(join(dir, `ok-${index}.wav`)).toString('ascii', 0, 4),
      'RIFF',
      `${extra.join(' ')} 应该写出 RIFF WAV`,
    );
  });
});

test('FR-26：--plan --kana plain こう 是两拍，natural 合并成一拍', (t) => {
  const dir = workspace(t);
  const plain = run(['--plan', '--kana', 'plain', 'こう'], {cwd: dir});
  assert.equal(plain.status, 0, `--plan --kana plain 应该退出 0：${plain.stderr}`);
  const plainSyllables = JSON.parse(plain.stdout).events.filter((event) => event.kind === 'syl');
  assert.equal(plainSyllables.length, 2, '--kana plain 时 こう 应该是 こ + う 两个音节事件');

  const natural = run(['--plan', '--kana', 'natural', 'こう'], {cwd: dir});
  assert.equal(natural.status, 0, `--plan --kana natural 应该退出 0：${natural.stderr}`);
  const naturalSyllables = JSON.parse(natural.stdout).events.filter((event) => event.kind === 'syl');
  assert.equal(naturalSyllables.length, 1, '--kana natural 时 こう 应该合并成一个音节事件');
});
