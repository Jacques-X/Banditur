import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, isFull } from './project-summary.js';

test('a subtitles summary keeps the fields Home needs and drops data', () => {
  const s = summarize({ id: 'a', kind: 'subtitles', name: 'n', mediaPath: '/x.mp4', savedAt: 5, data: { cues: [{}, {}], profileId: 'p1', look: { big: 1 } } });
  assert.equal(s.data, undefined);
  assert.deepEqual(s.summary, { profileId: 'p1', cues: 2 });
  assert.equal(s.mediaPath, '/x.mp4');
  assert.equal(isFull(s), false);
});

test('a Murtali summary has the item count and the source path', () => {
  const s = summarize({ id: 'f', kind: 'fireworks', data: { items: [{}], sources: [{ path: '/v.mp4', curves: {} }] } });
  assert.deepEqual(s.summary, { items: 1, sourcePath: '/v.mp4' });
});

test('a Posts summary carries no image data', () => {
  const s = summarize({ id: 'p', kind: 'post', data: { template: {}, photo: 'data:image/jpeg;base64,AAAA', overlay: 'data:image/png;base64,BBBB', profileId: 'x' } });
  assert.deepEqual(s.summary, { profileId: 'x' });
  assert.ok(!JSON.stringify(s).includes('base64'));
});

test('a record without data still summarises', () => {
  assert.deepEqual(summarize({ id: 'e', kind: 'event' }).summary, {});
  assert.equal(isFull({ id: 'e', data: {} }), true);
});
