import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSync, makeSync, pullDecision, hasUnpublished } from './sync.js';

const blank = { logos: [] };
const g1 = { logos: [{ id: 'a' }] };

test('readSync reads a good record and ignores damage', () => {
  assert.deepEqual(readSync(makeSync(3, g1)), { revision: 3, hash: JSON.stringify(g1) });
  for (const bad of [null, '', '{', '[]', '{"revision":-1,"hash":"x"}', '{"revision":1}']) assert.equal(readSync(bad), null);
});

test('pullDecision: nothing newer, clean pull, or ask when this computer has edits', () => {
  const sync = readSync(makeSync(2, g1));
  assert.equal(pullDecision(sync, 2, g1, blank), 'none');
  assert.equal(pullDecision(sync, 1, g1, blank), 'none');
  assert.equal(pullDecision(sync, undefined, g1, blank), 'none');
  assert.equal(pullDecision(sync, 3, g1, blank), 'pull');
  assert.equal(pullDecision(sync, 3, { logos: [{ id: 'edited' }] }, blank), 'ask');
});

test('pullDecision: a computer that never synced pulls only when its guide is still empty', () => {
  assert.equal(pullDecision(null, 1, blank, blank), 'pull');
  assert.equal(pullDecision(null, 1, g1, blank), 'ask');
});

test('hasUnpublished compares with the last synced guide', () => {
  assert.equal(hasUnpublished(null, blank, blank), false);
  assert.equal(hasUnpublished(null, g1, blank), true);
  assert.equal(hasUnpublished(readSync(makeSync(1, g1)), g1, blank), false);
});
