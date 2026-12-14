#!/usr/bin/env node
// Sets the app version in every place RELEASE.md lists, and the version note in AGENTS.md:
//   node scripts/bump-version.mjs 2.7.6
// Used by the "Prepare release" workflow; the texts are changed by pure functions (tested in bump-version.test.mjs).
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const VERSION_RE = /^\d+\.\d+\.\d+$/;

const setFirst = (text, re, to, what) => {
  if (!re.test(text)) throw new Error(`${what}: version not found`);
  return text.replace(re, to);
};

/** package.json: the top-level "version". */
export function bumpPackageJson(text, v) {
  return setFirst(text, /("version":\s*")\d+\.\d+\.\d+(")/, `$1${v}$2`, 'package.json');
}
/** tauri.conf.json: the top-level "version". */
export const bumpTauriConf = (text, v) => setFirst(text, /("version":\s*")\d+\.\d+\.\d+(")/, `$1${v}$2`, 'tauri.conf.json');

/** package-lock.json: its two top-level "version" fields (the file's own and packages[""]). */
export function bumpPackageLock(text, v) {
  const re = /("version":\s*")\d+\.\d+\.\d+(")/;
  const first = setFirst(text, re, `$1${v}$2`, 'package-lock.json (top)');
  const at = first.indexOf('"packages"');
  if (at < 0) throw new Error('package-lock.json: no "packages"');
  const head = first.slice(0, at);
  const rest = first.slice(at);
  return head + setFirst(rest, re, `$1${v}$2`, 'package-lock.json (packages[""])');
}

/** Cargo.toml: `version = "x"` of the [package] table. */
export function bumpCargoToml(text, v) {
  return setFirst(text, /(\[package\][\s\S]*?\nversion\s*=\s*")\d+\.\d+\.\d+(")/, `$1${v}$2`, 'Cargo.toml');
}

/** Cargo.lock: the `banditur` entry. */
export function bumpCargoLock(text, v) {
  return setFirst(text, /(name = "banditur"\nversion = ")\d+\.\d+\.\d+(")/, `$1${v}$2`, 'Cargo.lock');
}

/** AGENTS.md: the "(x.y.z)" in the line that starts with "**Banditur** —". */
export function bumpAgents(text, v) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.startsWith('**Banditur** —'));
  if (i < 0) throw new Error('AGENTS.md: intro line not found');
  lines[i] = setFirst(lines[i], /\(\d+\.\d+\.\d+\)/, `(${v})`, 'AGENTS.md');
  return lines.join('\n');
}

export const FILES = [
  ['package.json', bumpPackageJson],
  ['package-lock.json', bumpPackageLock],
  ['src-tauri/tauri.conf.json', bumpTauriConf],
  ['src-tauri/Cargo.toml', bumpCargoToml],
  ['src-tauri/Cargo.lock', bumpCargoLock],
  ['AGENTS.md', bumpAgents],
];

export async function bump(root, version) {
  if (!VERSION_RE.test(version)) throw new Error(`"${version}" is not MAJOR.MINOR.PATCH`);
  // Read and change everything first: a file that does not fit leaves the others untouched.
  const next = [];
  for (const [rel, fn] of FILES) next.push([rel, fn(await readFile(path.join(root, rel), 'utf8'), version)]);
  for (const [rel, text] of next) await writeFile(path.join(root, rel), text);
  return FILES.map(([rel]) => rel);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  bump(root, process.argv[2] || '').then(
    (files) => console.log(`Version set in: ${files.join(', ')}`),
    (e) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
