// Builds the two plugin assemblies and lays out a ready-to-copy OpenUtau package.
// Usage: node tools/package.mjs
import {spawnSync} from 'node:child_process';
import {cp, mkdir, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {dotnetPath, distDir, packageDir, pkgRoot, readVersion, repoRoot} from './common.mjs';

function run(command, args) {
  const result = spawnSync(command, args, {cwd: repoRoot, stdio: 'inherit'});
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  // Fixed DOS timestamp keeps the archive reproducible.
  const dosTime = (12 << 11) | (0 << 5) | 0;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 21;
  for (const {name, data} of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(data, {level: 9});
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

async function collect(dir, prefix = '') {
  const out = [];
  const items = (await readdir(dir, {withFileTypes: true})).sort((a, b) => a.name.localeCompare(b.name));
  for (const item of items) {
    const rel = prefix ? prefix + '/' + item.name : item.name;
    const abs = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...await collect(abs, rel));
    else if (item.isFile()) out.push({name: rel, data: await readFile(abs)});
  }
  return out;
}

if (!existsSync(path.join(repoRoot, '.tools', 'OpenUtau', 'OpenUtau.Core', 'OpenUtau.Core.csproj'))) {
  run(process.execPath, [path.join(pkgRoot, 'tools', 'fetch-openutau.mjs')]);
}
run(process.execPath, [path.join(pkgRoot, 'tools', 'build-js.mjs'), '--check']);
const dotnet = dotnetPath();
const rendererProj = path.join(pkgRoot, 'src', 'BeepBlipsOu.Renderer', 'BeepBlipsOu.Renderer.csproj');
const phonemizerProj = path.join(pkgRoot, 'src', 'BeepBlipsOu.Phonemizer', 'BeepBlipsOu.Phonemizer.csproj');
run(dotnet, ['build', rendererProj, '-c', 'Release', '--nologo', '-v:quiet']);
run(dotnet, ['build', phonemizerProj, '-c', 'Release', '--nologo', '-v:quiet']);

const version = await readVersion();
await rm(packageDir, {recursive: true, force: true});
await mkdir(path.join(packageDir, 'Resamplers', 'beepblips-ou'), {recursive: true});
await mkdir(path.join(packageDir, 'Plugins', 'beepblips-ou'), {recursive: true});
await mkdir(path.join(packageDir, 'Singers'), {recursive: true});
const rendererBin = path.join(pkgRoot, 'src', 'BeepBlipsOu.Renderer', 'bin', 'Release', 'net10.0');
const phonemizerBin = path.join(pkgRoot, 'src', 'BeepBlipsOu.Phonemizer', 'bin', 'Release', 'net10.0');
for (const file of ['BeepBlipsOu.Renderer.dll', 'Jint.dll', 'Acornima.dll']) {
  await cp(path.join(rendererBin, file), path.join(packageDir, 'Resamplers', 'beepblips-ou', file));
}
await cp(path.join(phonemizerBin, 'BeepBlipsOu.Phonemizer.dll'), path.join(packageDir, 'Plugins', 'beepblips-ou', 'BeepBlipsOu.Phonemizer.dll'));
await cp(path.join(pkgRoot, 'carrier', 'beepblips-ou carrier'), path.join(packageDir, 'Singers', 'beepblips-ou carrier'), {recursive: true});
for (const file of ['README.md', 'THIRD_PARTY_NOTICES.md']) {
  await cp(path.join(pkgRoot, file), path.join(packageDir, file));
}
await cp(path.join(repoRoot, 'LICENSE'), path.join(packageDir, 'LICENSE'));

const entries = await collect(packageDir);
const zipName = 'beepblips-ou-' + version + '.zip';
const zipPath = path.join(distDir, zipName);
await writeFile(zipPath, makeZip(entries));
console.log('package dir: ' + packageDir + ' (' + entries.length + ' files)');
console.log('zip: ' + zipPath + ' (' + (await stat(zipPath)).size + ' bytes)');
