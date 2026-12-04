import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, symlinkSync, readFileSync, chmodSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint, fingerprintAll, makePlan, describePlan, listFiles, treeHash, platformId, inputsFor } from './pieces.mjs';
import { componentsDir, engineExeName, installPiece, readInstalled, writeInstalled, prune, readPieces, writePieces } from './components.mjs';

function project() {
  const root = mkdtempSync(join(tmpdir(), 'bt-pieces-'));
  const put = (rel, text) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };
  put('src/main.js', 'a'); put('src/views/X.svelte', 'x'); put('src/views/x.test.mjs', 't1'); put('index.html', 'h');
  put('vite.config.js', 'v'); put('package-lock.json', 'l'); put('public/logo.svg', 's'); put('public/fonts/a.ttf', 'font');
  put('backend/api/_lib/malta-time.js', 'm'); put('backend/api/_lib/event-rules.js', 'p'); put('backend/api/_lib/task-rules.js', 't');
  put('backend/api/_lib/delivery.js', 'd');
  put('src-tauri/src/lib.rs', 'r'); put('src-tauri/Cargo.toml', 'c'); put('src-tauri/tauri.conf.json', '{}');
  put('src-tauri/binaries/transcribe-aarch64-apple-darwin', 'sh');
  put('sidecar/transcribe.py', 'py'); put('sidecar/requirements.txt', 'mlx'); put('transcribe-bundle.spec', 'spec');
  put('mlx-maltese-whisper-4bit/config.json', '{}'); put('mlx-maltese-whisper-4bit/weights.safetensors', 'w'.repeat(100));
  return { root, put };
}

test('a screen change moves only the interface (and, while it is built into the app, the core)', async () => {
  const { root, put } = project();
  const a = await fingerprintAll({ root, python: '3.13', uiLoader: false, platform: 'darwin' });
  put('src/views/X.svelte', 'x2');
  const b = await fingerprintAll({ root, python: '3.13', uiLoader: false, platform: 'darwin' });
  assert.notEqual(a.ui, b.ui);
  assert.notEqual(a.core, b.core);
  assert.equal(a.engine, b.engine);
  assert.equal(a.model, b.model);
  // With its own loader the core no longer cares about screens.
  const c = await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' });
  put('src/views/X.svelte', 'x3');
  const d = await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' });
  assert.notEqual(c.ui, d.ui);
  assert.equal(c.core, d.core);
  rmSync(root, { recursive: true });
});

test('tests and unrelated backend files do not change the interface', async () => {
  const { root, put } = project();
  const a = await fingerprint('ui', { root, platform: 'darwin' });
  put('src/views/x.test.mjs', 'changed'); put('backend/api/_lib/delivery.js', 'd2');
  assert.equal(await fingerprint('ui', { root, platform: 'darwin' }), a);
  put('public/fonts/a.ttf', 'newfont');
  assert.notEqual(await fingerprint('ui', { root, platform: 'darwin' }), a);
  put('public/fonts/a.ttf', 'font');
  put('backend/api/_lib/task-rules.js', 't2');
  assert.notEqual(await fingerprint('ui', { root, platform: 'darwin' }), a);
  rmSync(root, { recursive: true });
});

test('Rust, fonts and the launcher script move the core; Python version and sidecar code move the engine', async () => {
  const { root, put } = project();
  const base = await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' });
  put('public/fonts/a.ttf', 'newfont');
  assert.notEqual((await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' })).core, base.core);
  put('public/fonts/a.ttf', 'font');
  put('src-tauri/binaries/transcribe-aarch64-apple-darwin', 'sh2');
  assert.notEqual((await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' })).core, base.core);
  put('src-tauri/binaries/transcribe-aarch64-apple-darwin', 'sh');
  assert.equal((await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' })).engine, base.engine);
  assert.notEqual((await fingerprintAll({ root, python: '3.14', uiLoader: true, platform: 'darwin' })).engine, base.engine);
  put('sidecar/transcribe.py', 'py2');
  assert.notEqual((await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' })).engine, base.engine);
  rmSync(root, { recursive: true });
});

test('the model is fingerprinted by name and size, not content', async () => {
  const { root, put } = project();
  const a = await fingerprint('model', { root, platform: 'darwin' });
  put('mlx-maltese-whisper-4bit/weights.safetensors', 'x'.repeat(100)); // same size, other bytes
  assert.equal(await fingerprint('model', { root, platform: 'darwin' }), a);
  put('mlx-maltese-whisper-4bit/weights.safetensors', 'x'.repeat(101));
  assert.notEqual(await fingerprint('model', { root, platform: 'darwin' }), a);
  rmSync(root, { recursive: true });
});

test('listFiles skips junk and is stable', () => {
  const { root, put } = project();
  put('src/.DS_Store', 'x'); put('src/node_modules/p/i.js', 'x'); put('src/__pycache__/a.pyc', 'x');
  assert.deepEqual(listFiles(root, 'src'), ['src/main.js', 'src/views/X.svelte']);
  assert.deepEqual(listFiles(root, 'nope'), []);
  rmSync(root, { recursive: true });
});

const cur = { ui: 'u2', core: 'c2', engine: 'e1', model: 'm1' };
const cache = { ui: { fingerprint: 'u1' }, core: { fingerprint: 'c1' }, engine: { fingerprint: 'e1', version: 3 }, model: { fingerprint: 'm1', version: 1 } };
const have = { engineBuilt: true, modelPresent: true, engineInstalled: true, modelInstalled: true, appBuilt: true, appInstalled: true };

test('plan: a screen change rebuilds the core only; engine and model stay', () => {
  const p = makePlan({ current: cur, cache, installed: { engine: 3, model: 1 }, have, uiLoader: false, platform: 'darwin' });
  assert.deepEqual([p.core.build, p.core.install, p.engine.build, p.engine.install, p.model.install], [true, true, false, false, false]);
  assert.match(describePlan(p, { uiLoader: false, platform: 'darwin' }), /interface\s+rebuild \(inside the app core\)/);
  assert.match(describePlan(p, { uiLoader: false, platform: 'darwin' }), /engine\s+unchanged/);
});

test('plan: with its own loader a screen change installs the interface and leaves the core alone', () => {
  const p = makePlan({ current: { ...cur, core: 'c1' }, cache, installed: { engine: 3, model: 1 }, have, uiLoader: true, platform: 'darwin' });
  assert.deepEqual([p.ui.build, p.ui.install, p.core.build], [true, true, false]);
});

test('plan: first run builds and installs everything', () => {
  const p = makePlan({ current: cur, cache: {}, installed: {}, have: {}, uiLoader: false, platform: 'darwin' });
  assert.deepEqual([p.engine.build, p.engine.install, p.model.install, p.core.build], [true, true, true, true]);
});

test('plan: an engine that is built but missing from the components folder is only installed', () => {
  const p = makePlan({ current: { ...cur, core: 'c1', ui: 'u1' }, cache: { ...cache, core: { fingerprint: 'c1' }, ui: { fingerprint: 'u1' } },
    installed: { model: 1 }, have: { ...have, engineInstalled: false }, uiLoader: false, platform: 'darwin' });
  assert.deepEqual([p.engine.build, p.engine.install, p.core.build], [false, true, false]);
});

test('plan: --force redoes a piece', () => {
  const p = makePlan({ current: { ui: 'u1', core: 'c1', engine: 'e1', model: 'm1' }, cache, installed: { engine: 3, model: 1 }, have, force: ['engine'], uiLoader: false, platform: 'darwin' });
  assert.deepEqual([p.engine.build, p.engine.install, p.core.build], [true, true, false]);
});

test('installPiece: copies, verifies, switches, records last, keeps the previous version', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bt-comp-'));
  const src = mkdtempSync(join(tmpdir(), 'bt-src-'));
  writeFileSync(join(src, 'transcribe-bundle'), '#!/bin/sh\n'); chmodSync(join(src, 'transcribe-bundle'), 0o755);
  mkdirSync(join(src, '_internal')); writeFileSync(join(src, '_internal', 'a.bin'), 'bin');
  symlinkSync('a.bin', join(src, '_internal', 'link'));

  await installPiece({ dir, kind: 'engine', version: 3, srcDir: src });
  assert.deepEqual(readInstalled(dir), { engine: 3 });
  assert.ok(existsSync(join(dir, 'engine', '3', '_internal', 'a.bin')));
  if (process.platform !== 'win32') assert.ok(statSync(join(dir, 'engine', '3', 'transcribe-bundle')).mode & 0o111, 'keeps the executable bit'); // no such bit on Windows
  assert.equal(await treeHash(join(dir, 'engine', '3')), await treeHash(src));

  writeFileSync(join(src, '_internal', 'a.bin'), 'bin2');
  await installPiece({ dir, kind: 'engine', version: 4, srcDir: src });
  await installPiece({ dir, kind: 'model', version: 1, srcDir: src });
  assert.deepEqual(readInstalled(dir), { engine: 4, model: 1 });
  assert.ok(existsSync(join(dir, 'engine', '3')) && existsSync(join(dir, 'engine', '4')), 'previous kept');
  assert.equal(await installPiece({ dir, kind: 'engine', version: 5, srcDir: src }), join(dir, 'engine', '4'));
  assert.ok(existsSync(join(dir, 'engine', '3')), 'rollback preserved');
  writeFileSync(join(src, '_internal', 'a.bin'), 'bin3');
  await installPiece({ dir, kind: 'engine', version: 5, srcDir: src });
  assert.ok(!existsSync(join(dir, 'engine', '3')), 'older removed');
  assert.ok(existsSync(join(dir, 'engine', '4')) && existsSync(join(dir, 'engine', '5')));
  assert.ok(!existsSync(join(dir, 'engine', '5.partial')));
  rmSync(dir, { recursive: true }); rmSync(src, { recursive: true });
});

test('installPiece: a missing source changes nothing; unreadable installed.json reads as empty', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bt-comp-'));
  writeInstalled(dir, { engine: 2 });
  await assert.rejects(installPiece({ dir, kind: 'engine', version: 3, srcDir: join(dir, 'nope') }), /nothing to install/);
  assert.deepEqual(readInstalled(dir), { engine: 2 });
  writeFileSync(join(dir, 'installed.json'), '{oops');
  assert.deepEqual(readInstalled(dir), {});
  writeFileSync(join(dir, 'installed.json'), JSON.stringify({ engine: 'x', model: -1, ui: '1.2.0' }));
  assert.deepEqual(readInstalled(dir), { ui: '1.2.0' });
  assert.deepEqual(prune(join(dir, 'none'), 1, 0), []);
  rmSync(dir, { recursive: true });
});

test('pieces.json: written atomically, only the given keys change, read leniently', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bt-pc-'));
  assert.deepEqual(readPieces(dir), {});
  writePieces(dir, { engine: 'e1', ui: 'u1' });
  assert.deepEqual(readPieces(dir), { engine: 'e1', ui: 'u1' });
  writePieces(dir, { ui: 'u2', core: 'c1', version: '2.4.0' });
  assert.deepEqual(readPieces(dir), { version: '2.4.0', ui: 'u2', core: 'c1', engine: 'e1' });
  writePieces(dir, { ui: undefined, core: '' });
  assert.equal(readPieces(dir).ui, 'u2', 'empty values leave the old one');
  assert.ok(!existsSync(join(dir, 'pieces.json.tmp')));
  writeFileSync(join(dir, 'pieces.json'), '{ nope');
  assert.deepEqual(readPieces(dir), {});
  writeFileSync(join(dir, 'pieces.json'), JSON.stringify({ version: 7, ui: 'x', extra: 1 }));
  assert.deepEqual(readPieces(dir), { ui: 'x' });
  rmSync(dir, { recursive: true });
});

test('plan: cleaned build output does not force a rebuild of an unchanged, installed engine or app', () => {
  const same = { ui: 'u1', core: 'c1', engine: 'e1', model: 'm1' };
  const c = { ...cache, ui: { fingerprint: 'u1' }, core: { fingerprint: 'c1' } };
  const cleaned = { ...have, engineBuilt: false, appBuilt: false };
  const p = makePlan({ current: same, cache: c, installed: { engine: 3, model: 1 }, have: cleaned, uiLoader: true, platform: 'darwin' });
  assert.deepEqual([p.engine.build, p.engine.install, p.core.build, p.core.install], [false, false, false, false]);
  // A real change still rebuilds; nothing installed and nothing built still builds.
  const changed = makePlan({ current: { ...same, engine: 'e2', core: 'c2' }, cache: c, installed: { engine: 3, model: 1 }, have: cleaned, uiLoader: true, platform: 'darwin' });
  assert.deepEqual([changed.engine.build, changed.core.build], [true, true]);
  const bare = makePlan({ current: same, cache: c, installed: { model: 1 }, have: { ...cleaned, engineInstalled: false, appInstalled: false }, uiLoader: true, platform: 'darwin' });
  assert.deepEqual([bare.engine.build, bare.core.build], [true, true]);
});

test('a version bump alone does not change a fingerprint', async () => {
  const { withoutVersion } = await import('./pieces.mjs');
  const lock = (v) => `{\n  "name": "banditur",\n  "version": "${v}",\n  "packages": {\n    "": {\n      "name": "banditur",\n      "version": "${v}",\n      "dependencies": { "x": "1" }\n    },\n    "node_modules/x": { "version": "1.2.3" }\n  }\n}\n`;
  assert.equal(withoutVersion('package-lock.json', lock('2.4.0')), withoutVersion('package-lock.json', lock('2.4.1')));
  assert.match(withoutVersion('package-lock.json', lock('2.4.0')), /"version": "1\.2\.3"/, 'other packages keep their version');
  const conf = (v) => `{\n  "productName": "Banditur",\n  "version": "${v}",\n  "identifier": "app.banditur.desktop"\n}\n`;
  assert.equal(withoutVersion('src-tauri/tauri.conf.json', conf('2.4.0')), withoutVersion('src-tauri/tauri.conf.json', conf('3.0.0')));
  const toml = (v) => `[package]\nname = "banditur"\nversion = "${v}"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1" }\n`;
  assert.equal(withoutVersion('src-tauri/Cargo.toml', toml('2.4.0')), withoutVersion('src-tauri/Cargo.toml', toml('2.4.1')));
  const lockfile = (v) => `[[package]]\nname = "banditur"\nversion = "${v}"\n\n[[package]]\nname = "zip"\nversion = "4.0.0"\n`;
  assert.equal(withoutVersion('src-tauri/Cargo.lock', lockfile('2.4.0')), withoutVersion('src-tauri/Cargo.lock', lockfile('2.4.1')));
  assert.match(withoutVersion('src-tauri/Cargo.lock', lockfile('2.4.0')), /name = "zip"\nversion = "4\.0\.0"/);
  assert.equal(withoutVersion('src/main.js', 'version = "2"'), 'version = "2"', 'other files are untouched');
});

test('fingerprints are per platform for core and engine; the interface is shared', async () => {
  const { root } = project();
  const mac = await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'darwin' });
  const win = await fingerprintAll({ root, python: '3.13', uiLoader: true, platform: 'win32' });
  assert.equal(mac.platform, 'macos-aarch64');
  assert.equal(win.platform, 'windows-x86_64');
  assert.equal(platformId('win32'), 'windows-x86_64');
  assert.equal(mac.ui, win.ui);
  assert.notEqual(mac.core, win.core);
  assert.notEqual(mac.engine, win.engine);
  rmSync(root, { recursive: true });
});

test('Windows inputs: its own requirements, build script and Tauri config; the other OS\'s files do not move it', async () => {
  const { root, put } = project();
  put('sidecar/requirements-windows.txt', 'faster-whisper'); put('scripts/build-engine.mjs', 'e1');
  put('src-tauri/tauri.windows.conf.json', '{}'); put('scripts/build-transcribe-sidecar.sh', 'sh1');
  const f = (platform) => fingerprintAll({ root, python: '3.13', uiLoader: true, platform });
  const [mac0, win0] = [await f('darwin'), await f('win32')];

  put('sidecar/requirements-windows.txt', 'faster-whisper\nnumpy');
  assert.equal((await f('darwin')).engine, mac0.engine, 'a Windows requirement does not rebuild the Mac engine');
  assert.notEqual((await f('win32')).engine, win0.engine);

  put('sidecar/requirements.txt', 'mlx2');
  assert.notEqual((await f('darwin')).engine, mac0.engine);
  const win1 = await f('win32');
  put('sidecar/requirements.txt', 'mlx3');
  assert.equal((await f('win32')).engine, win1.engine, 'a Mac requirement does not rebuild the Windows engine');

  put('scripts/build-engine.mjs', 'e2');
  assert.notEqual((await f('win32')).engine, win1.engine);
  put('scripts/build-transcribe-sidecar.sh', 'sh2');
  const win2 = await f('win32');
  put('scripts/build-transcribe-sidecar.sh', 'sh3');
  assert.equal((await f('win32')).engine, win2.engine);

  const winCore = (await f('win32')).core;
  put('src-tauri/tauri.windows.conf.json', '{"a":1}');
  assert.notEqual((await f('win32')).core, winCore);
  assert.equal((await f('darwin')).core, (await f('darwin')).core);
  assert.deepEqual(inputsFor('model', 'win32').paths, []);
  assert.ok(!inputsFor('core', 'win32').paths.includes('src-tauri/binaries'));
  rmSync(root, { recursive: true });
});

test('components folder per platform; BANDITUR_COMPONENTS_DIR overrides; engine executable name', () => {
  assert.match(componentsDir({ LOCALAPPDATA: 'C:\\Users\\Jacques\\AppData\\Local' }, 'win32', 'C:\\Users\\Jacques'), /^C:\\Users\\Jacques\\AppData\\Local[\\/]app\.banditur\.desktop[\\/]components$/);
  assert.match(componentsDir({}, 'win32', '/h'), /[\\/]h[\\/]AppData[\\/]Local[\\/]app\.banditur\.desktop[\\/]components$/);
  assert.equal(componentsDir({}, 'darwin', '/Users/j'), '/Users/j/Library/Application Support/app.banditur.desktop/components');
  assert.equal(componentsDir({ BANDITUR_COMPONENTS_DIR: '/x' }, 'win32', '/h'), '/x');
  assert.equal(engineExeName('win32'), 'transcribe-bundle.exe');
  assert.equal(engineExeName('darwin'), 'transcribe-bundle');
});


test('engine fingerprints exclude Python tests but include build inputs', async () => {
  const { root, put } = project();
  for (const platform of ['darwin', 'win32']) {
    const before = await fingerprint('engine', { root, platform });
    put('sidecar/test_matte.py', platform);
    assert.equal(await fingerprint('engine', { root, platform }), before);
    put('scripts/build-engine.mjs', platform);
    assert.notEqual(await fingerprint('engine', { root, platform }), before);
  }
  const core = await fingerprint('core', { root });
  put('src-tauri/build.rs', 'changed');
  assert.notEqual(await fingerprint('core', { root }), core);
  rmSync(root, { recursive: true });
});


test('engine comparison detects executable mode changes and refuses active-slot replacement', async () => {
  if (process.platform === 'win32') return;
  const dir = mkdtempSync(join(tmpdir(), 'bt-mode-'));
  const src = mkdtempSync(join(tmpdir(), 'bt-src-'));
  const exe = join(src, 'transcribe-bundle');
  writeFileSync(exe, 'bin'); chmodSync(exe, 0o755);
  await installPiece({ dir, kind: 'engine', version: 1, srcDir: src });
  chmodSync(exe, 0o644);
  await assert.rejects(installPiece({ dir, kind: 'engine', version: 1, srcDir: src }), /active slot/);
  await installPiece({ dir, kind: 'engine', version: 2, srcDir: src });
  assert.equal(readInstalled(dir).engine, 2);
  assert.ok(existsSync(join(dir, 'engine', '1')));
  rmSync(dir, { recursive: true }); rmSync(src, { recursive: true });
});
