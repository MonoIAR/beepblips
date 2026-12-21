import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
export const pkgRoot = path.resolve(here, '..');
export const repoRoot = path.resolve(pkgRoot, '..', '..');
export const hostDir = path.join(repoRoot, '.tools', 'OpenUtau');
export const hostCommit = '2ae3fe337d604a580473439ac3ab28356b6f79db';
export const hostRepo = process.env.OPENUTAU_REPO || 'https://github.com/Astel123457/OpenUtau.git';
export const distDir = path.join(pkgRoot, 'dist');
export const packageDir = path.join(distDir, 'package');

export function dotnetPath() {
  if (process.env.DOTNET) return process.env.DOTNET;
  const exe = process.platform === 'win32' ? 'dotnet.exe' : 'dotnet';
  const local = path.join(repoRoot, '.tools', 'dotnet', exe);
  return existsSync(local) ? local : exe;
}

export async function readVersion() {
  const text = await (await import('node:fs/promises')).readFile(path.join(pkgRoot, 'package.json'), 'utf8');
  return JSON.parse(text).version;
}
