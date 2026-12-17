import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSETS, ASSETS_BY_PLATFORM, MAX_ASSET_BYTES, adoptSharedUi, assetsFor, buildManifest, checkAssetSize, checkTag, cleanNotes,
  engineFilesName, manifestName, platformFromNode,
} from './release.mjs';

const sha = (c) => c.repeat(64);
const good = () => ({
  version: '2.4.1', tag: 'v2.4.1', coreApi: 11, notes: 'Ritratti: cull',
  fingerprints: { ui: 'fu', core: 'fc', engine: 'fe', model: 'fm' },
  files: { ui: { bytes: 10, sha256: sha('a') }, core: { bytes: 20, sha256: sha('b') }, engine: { bytes: 30, sha256: sha('c') } },
});

test('the tag must be v + the package version', () => {
  assert.equal(checkTag('v2.4.0', '2.4.0'), 'v2.4.0');
  assert.throws(() => checkTag('v2.4.1', '2.4.0'), /expected "v2\.4\.0"/);
  assert.throws(() => checkTag('2.4.0', '2.4.0'), /expected "v2\.4\.0"/);
  assert.throws(() => checkTag('main', '2.4.0'), /tag is "main"/);
  assert.throws(() => checkTag(undefined, '2.4.0'), /expected/);
  assert.throws(() => checkTag('v2.4', '2.4'), /not X\.Y\.Z/);
});

test('a beta channel takes X.Y.Z-beta.N versions', () => {
  assert.equal(checkTag('v2.8.0-beta.1', '2.8.0-beta.1', { beta: true }), 'v2.8.0-beta.1');
  assert.throws(() => checkTag('v2.8.0-beta.1', '2.8.0-beta.1'), /not X\.Y\.Z/);
  assert.throws(() => checkTag('v2.8.0', '2.8.0', { beta: true }), /2\.8\.0-beta\.1/);
  assert.throws(() => checkTag('v2.8.0-beta.2', '2.8.0-beta.1', { beta: true }), /expected "v2\.8\.0-beta\.1"/);
});

test('the manifest has the shape the app reads', () => {
  const m = buildManifest(good());
  assert.deepEqual(Object.keys(m), ['schema', 'version', 'tag', 'coreApi', 'notes', 'pieces']);
  assert.equal(m.schema, 1);
  assert.equal(m.coreApi, 11);
  assert.deepEqual(Object.keys(m.pieces), ['ui', 'core', 'engine']);
  assert.deepEqual(m.pieces.core, { fingerprint: 'fc', asset: 'Banditur.app.zip', bytes: 20, sha256: sha('b') });
  assert.equal(m.pieces.ui.asset, ASSETS.ui);
  assert.equal(m.pieces.engine.asset, 'engine.zip');
  assert.equal(m.pieces.model, undefined, 'the model is not part of a release');
});

test('a manifest with a missing or wrong part is refused', () => {
  assert.throws(() => buildManifest({ ...good(), tag: 'v9.9.9' }), /expected/);
  assert.throws(() => buildManifest({ ...good(), coreApi: 0 }), /coreApi/);
  assert.throws(() => buildManifest({ ...good(), fingerprints: { ui: 'a', core: 'b' } }), /No fingerprint for engine/);
  const empty = good(); empty.files.ui.bytes = 0;
  assert.throws(() => buildManifest(empty), /ui asset is empty/);
  const bad = good(); bad.files.core.sha256 = 'xyz';
  assert.throws(() => buildManifest(bad), /core checksum/);
  const gone = good(); delete gone.files.engine;
  assert.throws(() => buildManifest(gone), /engine asset/);
});

test('release notes are trimmed and capped', () => {
  assert.equal(cleanNotes('  Aġġornament\r\n\r\n- x  \n'), 'Aġġornament\n\n- x');
  assert.equal(cleanNotes(undefined), '');
  const long = cleanNotes('x'.repeat(5000), 100);
  assert.equal(long.length, 100);
  assert.ok(long.endsWith('…'));
});

test('the Mac assets and manifest keep the names Macs on 2.4.x read', () => {
  assert.deepEqual(ASSETS, { ui: 'ui.zip', core: 'Banditur.app.zip', engine: 'engine.zip' });
  assert.equal(manifestName('macos-aarch64'), 'manifest.json');
  assert.deepEqual(Object.keys(buildManifest({ platform: 'macos-aarch64', ...good() }).pieces), ['ui', 'core', 'engine']);
});

test('the Windows manifest names its own engine and installer, and shares the interface', () => {
  assert.equal(manifestName('windows-x86_64'), 'manifest-windows-x86_64.json');
  const m = buildManifest({ platform: 'windows-x86_64', ...good() });
  assert.equal(m.pieces.ui.asset, 'ui.zip');
  assert.equal(m.pieces.engine.asset, 'engine-windows-x86_64.zip');
  assert.equal(m.pieces.core.asset, 'Banditur-setup-windows-x86_64.exe');
  assert.deepEqual(Object.keys(m), ['schema', 'version', 'tag', 'coreApi', 'notes', 'pieces']);
  assert.throws(() => buildManifest({ platform: 'linux', ...good() }), /Unknown platform/);
});

test('every asset name is one the app accepts (letters, digits, dot, dash, underscore; no leading dot)', () => {
  for (const names of Object.values(ASSETS_BY_PLATFORM)) {
    for (const n of Object.values(names)) assert.match(n, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
  }
  assert.equal(new Set(Object.values(ASSETS_BY_PLATFORM).flatMap((a) => Object.values(a))).size, 5, 'ui.zip is shared, the rest differ');
});

test('fingerprints of another platform are refused', () => {
  const f = { ...good().fingerprints, platform: 'macos-aarch64' };
  assert.throws(() => buildManifest({ platform: 'windows-x86_64', ...good(), fingerprints: f }), /fingerprints are for macos-aarch64/);
  assert.ok(buildManifest({ platform: 'macos-aarch64', ...good(), fingerprints: f }));
});

test('the platform follows the machine running the pack', () => {
  assert.equal(platformFromNode('win32'), 'windows-x86_64');
  assert.equal(platformFromNode('darwin'), 'macos-aarch64');
  assert.equal(assetsFor('windows-x86_64').core, 'Banditur-setup-windows-x86_64.exe');
});

test('an asset of 2 GiB or more is refused with a clear message', () => {
  checkAssetSize('engine-windows-x86_64.zip', MAX_ASSET_BYTES);
  assert.throws(() => checkAssetSize('engine-windows-x86_64.zip', 2 * 1024 ** 3), /below 2 GiB/);
});

test('the Windows manifest adopts the Mac interface asset when both built the same interface', () => {
  const mac = buildManifest({ platform: 'macos-aarch64', ...good() });
  const g = good(); g.files.ui = { bytes: 99, sha256: sha('d') };
  const win = buildManifest({ platform: 'windows-x86_64', ...g });
  const merged = adoptSharedUi(win, mac);
  assert.deepEqual(merged.pieces.ui, mac.pieces.ui);
  assert.deepEqual(merged.pieces.engine, win.pieces.engine);
  assert.equal(win.pieces.ui.bytes, 99, 'the input is not changed');
  const other = good(); other.fingerprints.ui = 'different';
  assert.throws(() => adoptSharedUi(buildManifest({ platform: 'windows-x86_64', ...other }), mac), /different interfaces/);
  assert.throws(() => adoptSharedUi({ ...win, version: '2.4.2' }, mac), /disagree on version/);
});

test('the manifest points at the engine file list only when there is one', () => {
  assert.equal(buildManifest(good()).pieces.engine.files, undefined);
  const m = buildManifest({ ...good(), engineFiles: { bytes: 500, sha256: sha('d') } });
  assert.deepEqual(m.pieces.engine.files, { asset: 'engine-files.json', bytes: 500, sha256: sha('d') });
  assert.equal(m.schema, 1, 'older apps ignore the field');
  const w = buildManifest({ ...good(), platform: 'windows-x86_64', fingerprints: { platform: 'windows-x86_64', ui: 'a', core: 'b', engine: 'c' }, engineFiles: { bytes: 5, sha256: sha('e') } });
  assert.equal(w.pieces.engine.files.asset, 'engine-files-windows-x86_64.json');
  assert.equal(engineFilesName('macos-aarch64'), 'engine-files.json');
  assert.throws(() => buildManifest({ ...good(), engineFiles: { bytes: 0, sha256: sha('d') } }), /file list is empty/);
  assert.throws(() => buildManifest({ ...good(), engineFiles: { bytes: 5, sha256: 'zz' } }), /not a SHA-256/);
});
