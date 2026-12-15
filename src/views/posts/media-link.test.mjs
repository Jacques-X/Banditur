import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uploadAllowed, uploadedMedia, pasteMedia, stampMedia, mediaOf } from './media-link.js';

// A post record as WorkPanel builds it (postRecord's shape, minus the images).
const base = { id: 'p1', version: 1, kind: 'post', status: 'working', name: 'Maria', data: { caption: 'Bonġu', texts: {} } };

test('the upload action is offered only while signed in', () => {
  assert.equal(uploadAllowed(true), true);
  assert.equal(uploadAllowed(false), false);
});

test('signed in: an upload sets the post media_url', () => {
  const result = { kind: 'image', url: 'http://127.0.0.1:3000/v1/media/m-1/maria.webp', id: 'm-1', filename: 'maria.jpg', bytes: 100 };
  const m = uploadedMedia(result);
  const stamped = stampMedia(base, m.url, m.name);
  assert.equal(stamped.data.mediaUrl, 'http://127.0.0.1:3000/v1/media/m-1/maria.webp');
  assert.equal(stamped.data.mediaName, 'maria.jpg');
  assert.equal(stamped.data.caption, 'Bonġu', 'the rest of the record is untouched');
});

test('signed out: nothing is uploaded — the pasted link is the only path', () => {
  assert.equal(uploadAllowed(false), false);
  const m = pasteMedia('https://drive.google.com/file/d/x/view', 'maria.jpg');
  const stamped = stampMedia(base, m.url, m.name);
  assert.equal(stamped.data.mediaUrl, 'https://drive.google.com/file/d/x/view');
  assert.equal(stamped.data.mediaName, 'maria.jpg');
});

test('a stored file (video/PDF/zip) keeps its download address', () => {
  const result = { kind: 'file', url: '/v1/admin/media/files/f-1', id: 'f-1', filename: 'clip.mp4' };
  const m = uploadedMedia(result);
  assert.equal(m.url, '/v1/admin/media/files/f-1');
});

test('pasting a non-http link is refused', () => {
  assert.deepEqual(pasteMedia('javascript:alert(1)'), { url: '', name: '' });
  assert.deepEqual(pasteMedia('ftp://x.example/a.jpg', 'a'), { url: '', name: '' });
  assert.deepEqual(pasteMedia('  https://x.example/a.jpg  '), { url: 'https://x.example/a.jpg', name: '' });
});

test('an empty link removes the media fields from the record', () => {
  const withLink = stampMedia(base, 'https://x.example/a.jpg', 'a.jpg');
  const cleared = stampMedia(withLink, '', '');
  assert.equal(cleared.data.mediaUrl, undefined);
  assert.equal(cleared.data.mediaName, undefined);
  assert.equal(cleared.data.caption, 'Bonġu');
  assert.equal(mediaOf(cleared).url, '');
});

test('mediaOf reads what stampMedia wrote', () => {
  assert.deepEqual(mediaOf(stampMedia(base, 'https://x.example/a.webp', 'a.webp')), { url: 'https://x.example/a.webp', name: 'a.webp' });
  assert.deepEqual(mediaOf(base), { url: '', name: '' });
  assert.deepEqual(mediaOf(null), { url: '', name: '' });
});

test('a relative upload url is made absolute with the server base URL', () => {
  assert.equal(uploadedMedia({ url: '/v1/media/m-1/a.webp', filename: 'a.jpg' }, 'https://api.example.org/').url, 'https://api.example.org/v1/media/m-1/a.webp');
  assert.equal(uploadedMedia({ url: 'https://cdn.example.org/a.webp' }, 'https://api.example.org').url, 'https://cdn.example.org/a.webp');
  assert.equal(uploadedMedia({ url: '/v1/media/m-1/a.webp' }).url, '/v1/media/m-1/a.webp', 'no base: kept as given');
});
