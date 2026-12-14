import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bump, bumpAgents, bumpCargoLock, bumpCargoToml, bumpPackageLock } from './bump-version.mjs';

test('Cargo.toml: only the [package] version changes, not a dependency\'s', () => {
  const t = '[package]\nname = "banditur"\nversion = "2.7.5"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1.0.1" }\n';
  assert.equal(bumpCargoToml(t, '2.8.0'), t.replace('"2.7.5"', '"2.8.0"'));
});

test('Cargo.lock: only the banditur entry changes', () => {
  const t = 'name = "other"\nversion = "2.7.5"\n\n[[package]]\nname = "banditur"\nversion = "2.7.5"\n';
  assert.equal(bumpCargoLock(t, '2.8.0'), 'name = "other"\nversion = "2.7.5"\n\n[[package]]\nname = "banditur"\nversion = "2.8.0"\n');
});

test('package-lock.json: the two top-level versions change, a dependency\'s does not', () => {
  const t = '{\n  "name": "banditur",\n  "version": "2.7.5",\n  "packages": {\n    "": {\n      "version": "2.7.5"\n    },\n    "node_modules/x": {\n      "version": "2.7.5"\n    }\n  }\n}\n';
  const out = bumpPackageLock(t, '2.8.0');
  assert.equal(out.match(/2\.8\.0/g).length, 2);
  assert.equal(out.match(/2\.7\.5/g).length, 1);
});

test('AGENTS.md: the version in the intro line, nowhere else', () => {
  const t = 'x (1.0.0)\n**Banditur** — a Tauri app for **Windows** (2.7.5), fully local (see 2.2.0)\n';
  assert.equal(bumpAgents(t, '2.8.0'), 'x (1.0.0)\n**Banditur** — a Tauri app for **Windows** (2.8.0), fully local (see 2.2.0)\n');
  assert.throws(() => bumpAgents('nothing here', '2.8.0'));
});

test('bump: all files change together, or none when one does not fit', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bump-'));
  await mkdir(path.join(dir, 'src-tauri'));
  const files = {
    'package.json': '{\n  "version": "2.7.5"\n}\n',
    'package-lock.json': '{\n  "version": "2.7.5",\n  "packages": {\n    "": {\n      "version": "2.7.5"\n    }\n  }\n}\n',
    'src-tauri/tauri.conf.json': '{\n  "version": "2.7.5"\n}\n',
    'src-tauri/Cargo.toml': '[package]\nname = "banditur"\nversion = "2.7.5"\n',
    'src-tauri/Cargo.lock': '[[package]]\nname = "banditur"\nversion = "2.7.5"\n',
    'AGENTS.md': '**Banditur** — app (2.7.5)\n',
  };
  for (const [rel, text] of Object.entries(files)) await writeFile(path.join(dir, rel), text);
  await assert.rejects(bump(dir, 'v2.8'), /MAJOR/);
  await writeFile(path.join(dir, 'AGENTS.md'), 'no intro line\n');
  await assert.rejects(bump(dir, '2.8.0'));
  assert.equal(await readFile(path.join(dir, 'package.json'), 'utf8'), files['package.json'], 'nothing written when one file fails');
  await writeFile(path.join(dir, 'AGENTS.md'), files['AGENTS.md']);
  await bump(dir, '2.8.0');
  for (const rel of Object.keys(files)) assert.match(await readFile(path.join(dir, rel), 'utf8'), /2\.8\.0/, rel);
});
