import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASSETS, buildManifest, checkTag, cleanNotes } from './release.mjs';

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
