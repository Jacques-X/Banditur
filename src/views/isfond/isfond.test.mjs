import test from 'node:test';
import assert from 'node:assert/strict';
import * as I from './isfond.js';

test('which photos fit', () => {
  for (const p of ['/a/b.JPG', 'C:\\x\\y.webp', '/a/b.tiff', 'c.png']) assert.ok(I.isSupported(p), p);
  for (const p of ['/a/b.cr3', '/a/b.mp4', '/a/noext', '/a/.jpg']) assert.ok(!I.isSupported(p), p);
});

test('the dust amount is clamped and falls back to the default', () => {
  assert.equal(I.clampDust(250), 100);
  assert.equal(I.clampDust(-5), 0);
  assert.equal(I.clampDust('abc'), I.DEFAULT_DUST);
  assert.equal(I.clampDust(33.6), 34);
  assert.equal(I.dustFraction(60), 0.6);
});

test('the saved name sits next to the original, keeps its separator and never ends in the original name', () => {
  assert.deepEqual(I.outputCandidates('/p/IMG 1.jpg', 3), ['/p/IMG 1 (bla isfond).png', '/p/IMG 1 (bla isfond) 2.png', '/p/IMG 1 (bla isfond) 3.png']);
  assert.equal(I.outputCandidates('C:\\p\\IMG.JPG', 1)[0], 'C:\\p\\IMG (bla isfond).png');
  assert.equal(I.outputCandidates('IMG.png', 1)[0], 'IMG (bla isfond).png');
});

test('freeOutput skips taken names and gives up after 200', async () => {
  const taken = new Set(['/p/a (bla isfond).png', '/p/a (bla isfond) 2.png']);
  assert.equal(await I.freeOutput('/p/a.jpg', async (ps) => ps.map((x) => taken.has(x))), '/p/a (bla isfond) 3.png');
  await assert.rejects(I.freeOutput('/p/a.jpg', async (ps) => ps.map(() => true)), /too-many/);
});

test('adding photos skips repeats and reports what does not fit', () => {
  let n = 0;
  const id = () => `i${++n}`;
  const r = I.addFiles([], ['/a/1.jpg', '/a/2.cr3', '/a/1.jpg', '/a/3.png', ''], id);
  assert.deepEqual(r.list.map((q) => q.name), ['1.jpg', '3.png']);
  assert.deepEqual(r.rejected, ['2.cr3']);
  assert.equal(r.added, 2);
  assert.equal(I.addFiles(r.list, ['/a/1.jpg'], id).added, 0);
});

test('removing: a photo being saved stays, and the selection moves on', () => {
  const list = [{ id: 'a', state: 'wait' }, { id: 'b', state: 'run' }, { id: 'c', state: 'done' }];
  assert.deepEqual(I.removeItem(list, 'b').map((q) => q.id), ['a', 'b', 'c']);
  assert.deepEqual(I.removeItem(list, 'a').map((q) => q.id), ['b', 'c']);
  assert.equal(I.afterRemoval(list, 'a', 'a'), 'b');
  assert.equal(I.afterRemoval(list, 'c', 'c'), 'b');
  assert.equal(I.afterRemoval(list, 'a', 'c'), 'c');
  assert.equal(I.afterRemoval([{ id: 'a' }], 'a', 'a'), null);
});

test('a preview is current only for the dust amount it was made with', () => {
  assert.ok(I.previewIsCurrent({ preview: { dust: 60 } }, '60'));
  assert.ok(!I.previewIsCurrent({ preview: { dust: 60 } }, 70));
  assert.ok(!I.previewIsCurrent({}, 60));
});

test('what still needs saving', () => {
  const c = I.counts([{ state: 'wait' }, { state: 'done' }, { state: 'error' }]);
  assert.deepEqual(c, { wait: 1, run: 0, done: 1, error: 1, cancelled: 0 });
  assert.ok(I.needsSave({ state: 'error' }) && !I.needsSave({ state: 'done' }) && !I.needsSave({ state: 'run' }));
});
