import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {
  analyze,
  defineVoice,
  hash,
  mouthOf,
  render,
  sing,
  speak,
  toWav,
  VOICES,
  VOWELS,
} from '../beepblips-ext.js';

const root = new URL('..', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

/** package.json 里的相对路径 → 磁盘路径。 */
const pathOf = (relative) => fileURLToPath(new URL(String(relative).replace(/^\.\//, ''), root));

test('AC-1 / FR-1：package.json 的发布元数据', () => {
  assert.equal(pkg.name, 'beepblips-ext', 'name 应该是 beepblips-ext');
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    'version 应该是合法的 semver');
  const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', root), 'utf8'));
  assert.equal(lock.packages['packages/beepblips-ext']?.version, pkg.version,
    'package-lock.json 里 packages/beepblips-ext 的 version 应该和 package.json 同步');
  assert.notEqual(pkg.private, true,
    'private 不能是 true：npm publish 会打印 "Skipping workspace … marked as private" 并以 0 退出');
  assert.ok(!pkg.name.startsWith('@'), '包名不带 scope');
  assert.equal(pkg.publishConfig?.access, undefined,
    '无范围包默认公开，publishConfig.access 只对 scoped 包有意义，不要再加回来');
  assert.equal(typeof pkg.scripts.prepublishOnly, 'string', 'prepublishOnly 应该在发布前跑测试');
  assert.equal(pkg.type, 'module', 'type 应该是 module');
  assert.equal(pkg.sideEffects, false, 'sideEffects 应该是 false');
});

test('FR-1 / FR-25：main/types/exports/bin/files 指向的文件都存在', () => {
  assert.ok(existsSync(pathOf(pkg.main)), `main → ${pkg.main} 不存在`);
  assert.ok(existsSync(pathOf(pkg.types)), `types → ${pkg.types} 不存在`);

  for (const file of pkg.files) {
    assert.ok(existsSync(pathOf(file)), `files 里的 ${file} 不存在`);
  }

  for (const [subpath, entry] of Object.entries(pkg.exports)) {
    const conditions = typeof entry === 'string' ? {default: entry} : entry;
    for (const [condition, target] of Object.entries(conditions)) {
      assert.ok(existsSync(pathOf(target)), `exports["${subpath}"].${condition} → ${target} 不存在`);
    }
  }

  for (const [name, target] of Object.entries(pkg.bin)) {
    assert.equal(typeof target, 'string', `bin["${name}"] 必须是字符串`);
    assert.ok(!target.startsWith('./'), `bin["${name}"] = "${target}" 不能以 ./ 开头（npm 11 会丢掉这个命令）`);
    const file = pathOf(target);
    assert.ok(existsSync(file), `bin["${name}"] → ${target} 不存在`);
    assert.match(readFileSync(file, 'utf8').split('\n')[0], /^#!.*\bnode\b/, `${target} 的第一行应该是 node shebang`);
  }
});

test('FR-25：exports 的 types 条件排在 default 之前', () => {
  for (const [subpath, entry] of Object.entries(pkg.exports)) {
    if (typeof entry === 'string') continue;
    const keys = Object.keys(entry);
    if (!keys.includes('types')) continue;
    assert.ok(
      keys.indexOf('types') < keys.indexOf('default'),
      `exports["${subpath}"] 的 types 必须排在 default 之前，否则 TypeScript 解析不到声明`,
    );
  }
});

test('FR-1：全部公共导出都能真正 import 并工作', () => {
  for (const [name, value] of Object.entries({
    analyze, render, speak, sing, toWav, defineVoice, mouthOf, hash,
  })) {
    assert.equal(typeof value, 'function', `${name} 应该是一个函数导出`);
  }
  assert.equal(typeof VOICES, 'object', 'VOICES 应该是对象导出');
  assert.equal(typeof VOWELS, 'object', 'VOWELS 应该是对象导出');
  assert.ok(Object.keys(VOICES).length > 0, 'VOICES 不应该为空');
  assert.ok(Object.keys(VOWELS).length > 0, 'VOWELS 不应该为空');

  assert.equal(analyze('あ').version, 2, 'analyze 应该返回 v2 plan');
  assert.ok(speak('あ').samples.length > 0, 'speak 应该真的渲染出采样');
  assert.ok(sing([{text: 'あ', note: 'C4'}]).samples.length > 0, 'sing 应该真的渲染出采样');
  assert.ok(toWav(new Float32Array([0.1, -0.1]), 8000) instanceof Uint8Array, 'toWav 应该返回字节数组');
  assert.ok(defineVoice({register: 60}).register === 60, 'defineVoice 应该返回合并后的声线');
  assert.ok(mouthOf('a').open > 0, 'mouthOf 应该给出口型');
  assert.equal(typeof hash('あ'), 'number', 'hash 应该返回数字');
  assert.ok(render(analyze('あ')).samples.length > 0, 'render 应该能渲染 analyze 的结果');
});

test('FR-30：引擎源码保持零依赖、零浏览器 API、零随机', () => {
  const source = readFileSync(pathOf(pkg.main), 'utf8');
  assert.doesNotMatch(source, /(?:from\s+|import\s*\(\s*)['"]node:/, '引擎不能导入 node: 内置模块');
  assert.doesNotMatch(source, /\bMath\.random\b/, '引擎不能使用 Math.random（需要确定性）');
  assert.doesNotMatch(source, /\beval\s*\(/, '引擎不能使用 eval');
  assert.doesNotMatch(source, /\bnew\s+Function\b/, '引擎不能使用 new Function');
  for (const name of ['window', 'document', 'fetch', 'fs', 'AudioContext', 'setTimeout']) {
    assert.doesNotMatch(source, new RegExp(`\\b${name}\\b`), `引擎不能引用 ${name}`);
  }
});

test('FR-1：package.json 没有 dependencies / peerDependencies', () => {
  assert.ok(!('dependencies' in pkg), 'package.json 不应该有 dependencies');
  assert.ok(!('peerDependencies' in pkg), 'package.json 不应该有 peerDependencies');
});

test('FR-1：每个公共导出在 .d.ts 里都有同名声明（防漂移）', () => {
  const types = readFileSync(pathOf(pkg.types), 'utf8');
  for (const name of ['analyze', 'render', 'speak', 'sing', 'toWav', 'defineVoice', 'mouthOf', 'hash']) {
    assert.match(types, new RegExp('export function ' + name + '\\b'), pkg.types + ' 缺少 ' + name + ' 的声明');
  }
  for (const name of ['VOICES', 'VOWELS']) {
    assert.match(types, new RegExp('export const ' + name + '\\b'), pkg.types + ' 缺少 ' + name + ' 的声明');
  }

  const browserTypes = readFileSync(pathOf('browser.d.ts'), 'utf8');
  for (const name of ['play', 'createQueue', 'toAudioBuffer', 'toUrl']) {
    assert.match(browserTypes, new RegExp('export function ' + name + '\\b'), 'browser.d.ts 缺少 ' + name + ' 的声明');
  }
});

test('FR-1：.d.ts 包含核心类型声明，browser.d.ts 的 play 接受数组', () => {
  const types = readFileSync(pathOf(pkg.types), 'utf8');
  for (const name of ['SingOptions', 'ScoreNote', 'PitchPoint', 'Phonemes']) {
    assert.match(
      types,
      new RegExp(`export\\s+(?:interface|type)\\s+${name}\\b`),
      `${pkg.types} 应该声明 ${name}`,
    );
  }

  const browserTypes = readFileSync(pathOf('browser.d.ts'), 'utf8');
  assert.match(
    browserTypes,
    /play\s*\(\s*input:\s*string\s*\|\s*ScoreNote\[\]/,
    'browser.d.ts 的 play 应该接受 ScoreNote[]（乐谱数组）',
  );
});
