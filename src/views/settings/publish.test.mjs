import test from 'node:test';
import assert from 'node:assert/strict';
import { publishCard, publishTime } from './publish.js';

test('publishCard maps the status answer', () => {
  const card = publishCard({ state: 'failed', lastPublishedAt: '2026-12-14T09:00:00.000Z', lastError: 'build hook failed', pendingChanges: true, lastContentChangeAt: '2026-12-15T08:00:00.000Z' });
  assert.equal(card.state, 'failed');
  assert.equal(card.pendingChanges, true);
  assert.equal(card.lastPublishedAt, '2026-12-14T09:00:00.000Z');
  assert.equal(card.lastError, 'build hook failed');
  assert.equal(card.lastContentChangeAt, '2026-12-15T08:00:00.000Z');
});

test('publishCard drops lastError unless the state is failed', () => {
  assert.equal(publishCard({ state: 'idle', lastError: 'old', pendingChanges: false }).lastError, '');
  assert.equal(publishCard({ state: 'building', lastError: 'old' }).lastError, '');
});

test('publishCard tolerates a missing answer or an unknown state', () => {
  assert.equal(publishCard(null), null);
  assert.equal(publishCard('junk'), null);
  assert.equal(publishCard({ state: 'weird' }).state, 'idle');
  assert.equal(publishCard({ state: 'idle', pendingChanges: 'yes' }).pendingChanges, true);
});

test('publishTime reads an ISO timestamp, null for junk', () => {
  assert.equal(publishTime('2026-12-14T09:00:00.000Z'), Date.parse('2026-12-14T09:00:00.000Z'));
  assert.equal(publishTime(null), null);
  assert.equal(publishTime('not-a-date'), null);
});
