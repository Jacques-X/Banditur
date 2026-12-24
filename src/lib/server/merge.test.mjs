// merge.test.mjs — two people saving the same row: what is kept, what is a clash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merge3, changedFields, mergeChecklist } from './merge.js';

test('merge3 keeps both sides and reports only a field both changed differently', () => {
  const base = { title: 'Festa', notes: 'old', day: '1' };
  assert.deepEqual(merge3(base, { title: 'Festa 2026', notes: 'old' }, { ...base, notes: 'theirs', day: '2' }),
    { row: { title: 'Festa 2026', notes: 'theirs', day: '2' }, clashes: [] });
  assert.deepEqual(merge3(base, { title: 'same' }, { ...base, title: 'same' }).clashes, [], 'the same edit twice is no clash');
  const clash = merge3(base, { title: 'mine' }, { ...base, title: 'theirs' });
  assert.deepEqual(clash.clashes, ['title']);
  assert.equal(clash.row.title, 'mine', 'an overwrite takes this one');
});

test('merge3 takes a group from one side as a whole', () => {
  const base = { start: 1, end: 2, title: 'x' };
  const g = [['start', 'end']];
  assert.deepEqual(merge3(base, { start: 5, end: 6 }, { ...base, title: 'y' }, g), { row: { start: 5, end: 6, title: 'y' }, clashes: [] });
  assert.deepEqual(merge3(base, { start: 1, end: 3 }, { ...base, start: 0 }, g).clashes, ['start', 'end']);
});

test('changedFields sends the difference and null for a field that went', () => {
  assert.deepEqual(changedFields({ a: 1, b: [1], c: 'x', d: null }, { a: 1, b: [2] }), { b: [2], c: null });
});

const step = (id, text = id, done = false) => ({ id, text, done });
const ids = (r) => r.list.map((x) => x.id);

test('mergeChecklist keeps steps, ticks and names from both sides', () => {
  const base = [step('a'), step('b'), step('c')];
  // here: b renamed, c removed, m added after a. There: a ticked, t added at the end.
  const r = mergeChecklist(base, [step('a'), step('m'), step('b', 'B2')], [step('a', 'a', true), step('b'), step('c'), step('t')]);
  assert.deepEqual(r.list, [step('a', 'a', true), step('m'), step('b', 'B2'), step('t')]);
  assert.deepEqual(r.clashes, []);
});

test('mergeChecklist: a tick undone here is kept, a step removed there goes unless it was edited here', () => {
  assert.equal(mergeChecklist([step('a', 'a', true)], [step('a')], [step('a', 'a', true)]).list[0].done, false);
  const base = [step('a'), step('b')];
  assert.deepEqual(ids(mergeChecklist(base, base, [step('b')])), ['b']);
  assert.deepEqual(ids(mergeChecklist(base, [step('a', 'A!'), step('b')], [step('b')])).sort(), ['a', 'b']);
  assert.deepEqual(ids(mergeChecklist(base, [step('b')], [step('a', 'A!'), step('b')])), ['a', 'b'], 'removed here, edited there: kept');
});

test('mergeChecklist: the order is mine only if I reordered; the same step renamed twice is a clash', () => {
  const base = [step('a'), step('b'), step('c')];
  assert.deepEqual(ids(mergeChecklist(base, base, [step('c'), step('a'), step('b')])), ['c', 'a', 'b']);
  assert.deepEqual(ids(mergeChecklist(base, [step('b'), step('a'), step('c')], [...base, step('t')])), ['b', 'a', 'c', 't']);
  assert.deepEqual(mergeChecklist(base, [step('a', 'x'), step('b'), step('c')], [step('a', 'y'), step('b'), step('c')]).clashes, ['a']);
});
