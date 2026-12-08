import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = new URL('..', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

/** 把 package.json 里的相对路径解析成磁盘路径。 */
const pathOf = (relative) => fileURLToPath(new URL(relative.replace(/^\.\//, ''), root));

test('package 名是不带 scope 的 beepblips', () => {
  assert.equal(pkg.name, 'beepblips', 'name 应该是 beepblips');
  assert.ok(!pkg.name.startsWith('@'), '包名不带 scope');
  assert.equal(pkg.publishConfig?.access, undefined,
    '无范围包默认公开，publishConfig.access 只对 scoped 包有意义，不要再加回来');
});

test('bin 的路径不带 ./ 前缀，否则 npm 11 发布时会静默丢弃命令', () => {
  for (const [name, target] of Object.entries(pkg.bin)) {
    assert.equal(typeof target, 'string', `bin["${name}"] 必须是字符串`);
    assert.ok(
      !target.startsWith('./'),
      `bin["${name}"] = "${target}" 以 ./ 开头；npm 11 在 publish 时会报 `
        + `"script name ${target.replace(/^\.\//, '')} was invalid and removed" 并删掉这个命令`,
    );
  }
});

test('bin 指向的文件存在，且第一行是 node 的 shebang', () => {
  for (const [name, target] of Object.entries(pkg.bin)) {
    const file = pathOf(target);
    assert.ok(existsSync(file), `bin["${name}"] → ${target} 不存在`);
    assert.match(readFileSync(file, 'utf8').split('\n')[0], /^#!.*\bnode\b/, `${target} 缺少 #! shebang`);
  }
});

test('files / main / types / exports 指向的文件都真实存在', () => {
  for (const path of pkg.files) assert.ok(existsSync(pathOf(path)), `files 里的 ${path} 不存在`);
  assert.ok(existsSync(pathOf(pkg.main)), `main → ${pkg.main} 不存在`);
  assert.ok(existsSync(pathOf(pkg.types)), `types → ${pkg.types} 不存在`);

  for (const [subpath, entry] of Object.entries(pkg.exports)) {
    const conditions = typeof entry === 'string' ? {default: entry} : entry;
    for (const [condition, target] of Object.entries(conditions)) {
      assert.ok(existsSync(pathOf(target)), `exports["${subpath}"].${condition} → ${target} 不存在`);
    }
  }
});

test('exports 里的 types 条件排在 default 前面', () => {
  for (const [subpath, entry] of Object.entries(pkg.exports)) {
    if (typeof entry === 'string') continue;
    const keys = Object.keys(entry);
    if (!keys.includes('types')) continue;
    assert.ok(
      keys.indexOf('types') < keys.indexOf('default'),
      `exports["${subpath}"] 的 types 必须写在 default 之前，否则 TypeScript 解析不到声明`,
    );
  }
});

test('入口文件都是 ESM，且引擎不引用 Node 内置模块', () => {
  assert.equal(pkg.type, 'module');
  for (const file of [pkg.main, 'browser.js']) {
    const source = readFileSync(pathOf(file), 'utf8');
    assert.doesNotMatch(source, /^import .*['"]node:/m, `${file} 不应该依赖 Node 内置模块`);
  }
});
