import test from 'node:test';
import assert from 'node:assert/strict';
import { withoutShown, resumeCards } from './home.js';

test('withoutShown drops rows already shown in Issa', () => {
  const rows = [{ key: 'slot-1' }, { key: 'ev-2' }, { key: 'slot-3' }];
  assert.deepEqual(withoutShown(rows, ['slot-1', 'slot-3']).map((r) => r.key), ['ev-2']);
  assert.deepEqual(withoutShown(rows, []).length, 3);
});

test('resumeCards: newest first, max 3, no events, only this profile', () => {
  const items = [
    { id: 'a', kind: 'subtitles', name: 'A', savedAt: 1 },
    { id: 'b', kind: 'fireworks', name: 'B', savedAt: 4 },
    { id: 'c', kind: 'post', name: 'C', savedAt: 3 },
    { id: 'd', kind: 'event', name: 'D', savedAt: 9 },
    { id: 'e', kind: 'subtitles', name: 'E', savedAt: 5, summary: { profileId: 'other' } },
    { id: 'f', kind: 'subtitles', name: 'F', savedAt: 2, summary: { profileId: 'me' } },
  ];
  const cards = resumeCards(items, 'me');
  assert.deepEqual(cards.map((c) => c.project.id), ['b', 'c', 'f']);
  assert.deepEqual(cards.map((c) => c.tool), ['Murtali', 'Posts', 'Traskrittura']);
  assert.deepEqual(resumeCards(undefined, 'me'), []);
});
