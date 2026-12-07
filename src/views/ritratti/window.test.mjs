import test from 'node:test';
import assert from 'node:assert/strict';
import { gridLayout, windowRange, scrollToCell, distinctLooks, GAP, PAD } from './window.js';
import { buildStates, visible, applyEdit, emptyEdits, chipCounts, lookKey, isNeutralLook, rangeBetween, moveIndex } from './cull.js';

test('columns follow the width, the cell keeps 3:2 and the row height is whole pixels', () => {
  const a = gridLayout(1000);
  assert.equal(a.cols, 6);
  assert.ok(a.cellW >= 140);
  assert.ok(Number.isInteger(a.rowH));
  assert.equal(gridLayout(100).cols, 1);
  assert.equal(gridLayout(0).cols, 1);
});

test('only the rows near the viewport are rendered, the spacers keep the scroll height', () => {
  const lay = gridLayout(1000), n = 10000, stride = lay.rowH + GAP;
  const rows = Math.ceil(n / lay.cols);
  const w = windowRange(n, lay, 0, 600);
  assert.equal(w.first, 0);
  assert.equal(w.padTop, 0);
  assert.ok(w.last - w.first < 100);
  assert.equal(w.padTop + (Math.ceil((w.last - w.first) / lay.cols)) * stride + w.padBottom, rows * stride);
  const mid = windowRange(n, lay, 40000, 600);
  assert.ok(mid.first % lay.cols === 0 && mid.first > 0);
  assert.ok(mid.first <= Math.floor(40000 / stride) * lay.cols);
  assert.ok(mid.last >= Math.ceil((40000 + 600) / stride) * lay.cols - lay.cols);
  const end = windowRange(n, lay, rows * stride, 600);
  assert.equal(end.last, n);
  assert.equal(end.padBottom, 0);
  assert.deepEqual(windowRange(0, lay, 0, 600), { first: 0, last: 0, padTop: 0, padBottom: 0 });
});

test('a short list renders whole', () => {
  const lay = gridLayout(1000);
  const w = windowRange(5, lay, 0, 600);
  assert.deepEqual([w.first, w.last, w.padBottom], [0, 5, 0]);
});

test('scrollToCell brings an unrendered cell into view, and leaves a visible one alone', () => {
  const lay = gridLayout(1000), stride = lay.rowH + GAP;
  assert.equal(scrollToCell(0, lay, 0, 600), null);
  const t = scrollToCell(lay.cols * 500, lay, 0, 600);
  assert.ok(t > 0);
  const w = windowRange(10000, lay, t, 600);
  assert.ok(w.first <= lay.cols * 500 && w.last > lay.cols * 500);
  assert.equal(scrollToCell(lay.cols * 500, lay, t, 600), null);
  const up = scrollToCell(0, lay, 5000, 600);
  assert.equal(up, 0);
  assert.equal(stride, lay.rowH + GAP);
  assert.equal(PAD, 2);
});

test('10,000 photos: filters, selection ranges and keyboard moves keep working on the full list', () => {
  const n = 10000;
  const items = Array.from({ length: n }, (_, i) => ({ name: `P${i}.jpg`, path: `/p/P${i}.jpg`, median: 100 }));
  const decisions = items.map((_, i) => ({ auto: i % 10 === 0 ? 'duplicate' : i % 25 === 0 ? 'blurry' : 'keep', of: null, group: -1 }));
  const names = items.filter((_, i) => i % 7 === 0).map((it) => it.name);
  const t0 = performance.now();
  let edits = applyEdit(emptyEdits(), names, { manual: 'reject' });
  edits = applyEdit(edits, items.slice(0, 3000).map((it) => it.name), { warm: 20 });
  const states = buildStates(items, decisions, edits);
  const counts = chipCounts(states);
  const vis = visible(states, 'all', true);
  assert.equal(counts.all, n);
  assert.equal(vis.length, states.filter((s) => s.manual !== 'reject' && s.auto === 'keep').length);
  // a range selection across thousands of positions is exact
  const a = 120, b = vis.length - 100;
  assert.equal(rangeBetween(vis.indexOf(vis[a]), vis.indexOf(vis[b])).length, b - a + 1);
  const lay = gridLayout(1200);
  assert.equal(moveIndex(0, 'ArrowDown', lay.cols, vis.length), lay.cols);
  assert.equal(moveIndex(vis.length - 1, 'ArrowDown', lay.cols, vis.length), vis.length - 1);
  // only the filters of rendered cells are built
  const w = windowRange(vis.length, lay, 20000, 700);
  const looks = distinctLooks(vis, w.first, w.last, (i) => ({ k: 1, warm: states[i].warm, contrast: 0 }), lookKey, isNeutralLook);
  assert.ok(looks.size <= 1);
  assert.ok(performance.now() - t0 < 2000, 'a 10,000-photo fixture is handled in well under 2 s');
});
