// Builds a ready-to-run, self-contained Windows x64 OpenUtau preview host with
// beepblips-ou and the carrier singer already installed. The official stable
// OpenUtau installer does not yet contain the external renderer API.
import {spawnSync} from 'node:child_process';
import {cp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {distDir, dotnetPath, hostDir, packageDir, pkgRoot, readVersion, repoRoot} from './common.mjs';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {cwd: repoRoot, stdio: 'inherit', ...options});
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!existsSync(path.join(hostDir, 'OpenUtau', 'OpenUtau.csproj'))) {
  run(process.execPath, [path.join(pkgRoot, 'tools', 'fetch-openutau.mjs')]);
}
run(process.execPath, [path.join(pkgRoot, 'tools', 'package.mjs')]);

const version = await readVersion();
const folderName = 'OpenUtau-beepblips-ou-win-x64';
const hostOut = path.join(distDir, folderName);
await rm(hostOut, {recursive: true, force: true});
await mkdir(hostOut, {recursive: true});
const hostProj = path.join(hostDir, 'OpenUtau', 'OpenUtau.csproj');
run(dotnetPath(), [
  'publish', hostProj, '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true',
  '-p:PublishReadyToRun=false', '-p:DebugType=none',
  '--nologo', '-v:quiet', '-o', hostOut,
]);

for (const dir of ['Resamplers', 'Plugins', 'Singers']) {
  await cp(path.join(packageDir, dir), path.join(hostOut, dir), {recursive: true, force: true});
}
for (const file of ['README.md', 'THIRD_PARTY_NOTICES.md', 'LICENSE']) {
  await cp(path.join(packageDir, file), path.join(hostOut, 'beepblips-ou-' + file));
}
const portableReadme = [
  'beepblips-ou 0.1.0 — OpenUtau 外部渲染器预览宿主 (Windows x64)',
  '',
  '这是自带 .NET 运行时的 OpenUtau 预览构建，已内置外部渲染器 API v1、beepblips-ou 渲染器、',
  '载体音素器和载体歌手。直接运行 OpenUtau.exe 即可，不需要安装 .NET，也不需要管理员权限。',
  '',
  '1. 运行 OpenUtau.exe。',
  '2. 打开工程，选择歌手 beepblips-ou carrier；轨道渲染器选择 beepblips-ou。',
  '3. 在音轨设置（齿轮）里选择内置 Voice、Seed、Normalize phrase。',
  '',
  '本目录是便携数据目录：插件、设置和缓存都保存在本目录，不会改动 Documents\\OpenUtau 或 Program Files。',
  '打开引用其他歌手的旧工程时，那些声部会显示 [Missing]；把要用的歌手文件夹从官方数据目录的 Singers',
  '复制到本目录的 Singers 后再打开即可（保留本目录已有的 beepblips-ou carrier）。也可以直接把有音符的轨道',
  '歌手切换为 beepblips-ou carrier，再把轨道渲染器切到 beepblips-ou。若旧歌手带有子声库，切换时可能出现',
  '“音色重映射”对话框，确认或取消都不会影响 beepblips-ou 的内置音色。',
  '',
  '官方稳定版 0.1.576 不包含外部渲染器 API，因此其中看不到 beepblips-ou 选项；请使用本预览宿主。',
  'OpenUtau 基于上游 PR #2340 的公共预览 API；已预置偏好关闭本次稳定版更新提示。',
  '',
].join('\n');
await writeFile(path.join(hostOut, 'PORTABLE-README.txt'), portableReadme, 'utf8');
// Keep the runtime's assembly version untouched (plugins reference OpenUtau.Core
// version 1.0.0.0), but skip the irrelevant update prompt for the preview host.
await writeFile(path.join(hostOut, 'prefs.json'), JSON.stringify({
  Channel: 'stable', SkipUpdate: 'stable:0.1.576',
}, null, 2) + '\n', 'utf8');

const zipPath = path.join(distDir, 'OpenUtau-beepblips-ou-' + version + '-win-x64.zip');
await rm(zipPath, {force: true});
const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
const ps = 'Compress-Archive -Path ' + quote(hostOut) + ' -DestinationPath ' + quote(zipPath) + ' -CompressionLevel Optimal -Force';
const zip = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {stdio: 'inherit'});
if (zip.status !== 0) process.exit(zip.status ?? 1);
console.log('portable host dir: ' + hostOut);
console.log('portable host zip: ' + zipPath + ' (' + (await stat(zipPath)).size + ' bytes)');
