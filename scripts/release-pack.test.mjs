import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findInstaller, merge } from './release-pack.mjs';
import { buildManifest } from './lib/release.mjs';

const sha = (text) => createHash('sha256').update(text).digest('hex');
const tmp = () => mkdtempSync(join(tmpdir(), 'banditur-pack-'));

/** A fake pack: files with the given contents and the manifest that describes them. */
function fakePack(dir, platform, contents, ui = 'fu') {
  mkdirSync(dir, { recursive: true });
  const names = platform === 'windows-x86_64'
    ? { ui: 'ui.zip', core: 'Banditur-setup-windows-x86_64.exe', engine: 'engine-windows-x86_64.zip' }
    : { ui: 'ui.zip', core: 'Banditur.app.zip', engine: 'engine.zip' };
  const files = {};
  for (const piece of ['ui', 'core', 'engine']) {
    writeFileSync(join(dir, names[piece]), contents[piece]);
    files[piece] = { bytes: contents[piece].length, sha256: sha(contents[piece]) };
  }
  const m = buildManifest({
    platform, version: '2.5.0', tag: 'v2.5.0', coreApi: 12, notes: 'x',
    fingerprints: { platform, ui, core: `c-${platform}`, engine: `e-${platform}` }, files,
  });
  writeFileSync(join(dir, platform === 'windows-x86_64' ? 'manifest-windows-x86_64.json' : 'manifest.json'), JSON.stringify(m));
}

test('merge keeps the Mac pack as it is and points Windows at the Mac ui.zip', async () => {
  const root = tmp();
  fakePack(join(root, 'mac'), 'macos-aarch64', { ui: 'UI-MAC', core: 'APP', engine: 'ENG-MAC' });
  fakePack(join(root, 'win'), 'windows-x86_64', { ui: 'UI-WINDOWS-ZIP', core: 'SETUP', engine: 'ENG-WIN' });
  const out = join(root, 'out');
  const names = await merge({ mac: join(root, 'mac'), windows: join(root, 'win'), out });
  assert.deepEqual([...names].sort(), [
    'Banditur-setup-windows-x86_64.exe', 'Banditur.app.zip', 'engine-windows-x86_64.zip', 'engine.zip',
    'manifest-windows-x86_64.json', 'manifest.json', 'ui.zip',
  ]);
  assert.equal(readFileSync(join(out, 'ui.zip'), 'utf8'), 'UI-MAC');
  assert.equal(readFileSync(join(out, 'manifest.json'), 'utf8'), readFileSync(join(root, 'mac', 'manifest.json'), 'utf8'), 'byte for byte');
  const win = JSON.parse(readFileSync(join(out, 'manifest-windows-x86_64.json'), 'utf8'));
  assert.equal(win.pieces.ui.sha256, sha('UI-MAC'));
  assert.equal(win.pieces.ui.bytes, 6);
  assert.equal(win.pieces.engine.sha256, sha('ENG-WIN'));
});

test('merge refuses different interfaces and damaged files', async () => {
  const root = tmp();
  fakePack(join(root, 'mac'), 'macos-aarch64', { ui: 'UI', core: 'APP', engine: 'ENG' });
  fakePack(join(root, 'win'), 'windows-x86_64', { ui: 'UI', core: 'SETUP', engine: 'ENG-WIN' }, 'other-ui');
  await assert.rejects(merge({ mac: join(root, 'mac'), windows: join(root, 'win'), out: join(root, 'o1') }), /different interfaces/);
  fakePack(join(root, 'win'), 'windows-x86_64', { ui: 'UI', core: 'SETUP', engine: 'ENG-WIN' });
  writeFileSync(join(root, 'win', 'engine-windows-x86_64.zip'), 'TRUNCATED');
  await assert.rejects(merge({ mac: join(root, 'mac'), windows: join(root, 'win'), out: join(root, 'o2') }), /does not match/);
  assert.ok(!existsSync(join(root, 'o2')));
});

test('the installer is found by its -setup.exe name, preferring this version', () => {
  const root = tmp();
  const dir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
  assert.throws(() => findInstaller(root, '2.5.0'), /no \*-setup\.exe/);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'Banditur_2.4.0_x64-setup.exe'), 'a');
  assert.match(findInstaller(root, '2.5.0'), /2\.4\.0_x64-setup\.exe$/, 'a single installer is taken');
  writeFileSync(join(dir, 'Banditur_2.5.0_x64-setup.exe'), 'b');
  assert.match(findInstaller(root, '2.5.0'), /2\.5\.0_x64-setup\.exe$/);
});
