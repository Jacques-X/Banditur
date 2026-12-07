import test from 'node:test';
import assert from 'node:assert/strict';
import { postRecord, overlaySource, photoSource, sourceState } from './draft.js';

const template = { id: 't', name: 'Awguri', zones: [{ id: 'isem' }] };
const base = { id: 'd1', status: 'working', eventId: '', mediaPath: '', template, texts: { isem: 'Maria' }, placement: { x: 1 }, caption: 'c', profileId: 'p' };

test('a managed draft keeps references, not image bytes', () => {
  const r = postRecord({ ...base, overlayRef: { template: 't', file: 'overlay-0123456789abcdef.png', sha256: 'x' }, photoAsset: { file: 'photo-0123456789abcdef.jpg', sha256: 'y' } });
  assert.equal(r.kind, 'post');
  assert.equal(r.name, 'Maria');
  assert.equal(r.data.overlay, '');
  assert.equal(r.data.photo, '');
  assert.equal(r.data.overlayRef.file, 'overlay-0123456789abcdef.png');
  assert.ok(!JSON.stringify(r).includes('base64'));
});

test('a draft with a source file records the reference and no copy', () => {
  const r = postRecord({ ...base, mediaPath: '/p/a.jpg', photoSource: { size: 5, mtimeMs: 9 } });
  assert.deepEqual(r.data.photoSource, { size: 5, mtimeMs: 9 });
  assert.equal(r.data.photoAsset, undefined);
});

test('where the overlay comes from', () => {
  assert.equal(overlaySource({ overlayRef: { file: 'o.png' }, overlay: 'data:x' }), 'pinned');
  assert.equal(overlaySource({ overlay: 'data:image/png;base64,AA' }), 'inline');
  assert.equal(overlaySource({}), 'template');
});

test('where the photo comes from', () => {
  assert.equal(photoSource({ mediaPath: '/a.jpg', data: {} }), 'file');
  assert.equal(photoSource({ mediaPath: '', data: { photoAsset: { file: 'p.jpg' } } }), 'asset');
  assert.equal(photoSource({ mediaPath: '', data: { photo: 'data:image/jpeg;base64,AA' } }), 'inline');
  assert.equal(photoSource({ mediaPath: '', data: {} }), 'none');
});

test('a source file is checked by size and modification time', () => {
  assert.equal(sourceState({ size: 1, mtimeMs: 2 }, { size: 1, mtimeMs: 2 }), 'same');
  assert.equal(sourceState({ size: 1, mtimeMs: 2 }, { size: 1, mtimeMs: 3 }), 'changed');
  assert.equal(sourceState({ size: 1, mtimeMs: 2 }, null), 'missing');
  assert.equal(sourceState(undefined, { size: 1, mtimeMs: 2 }), 'unknown');
});
