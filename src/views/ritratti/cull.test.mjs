import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ham, groupDuplicates, bestOf, decide, brightGamma, exposureTable, EXPOSURE_POINTS, BRIGHT_MAX_EV, gammaOf, sliderOf, stepGamma, previewGamma, BLUR_LEVELS,
  buildStates, suggestedNames, isKept, chipCounts, visible, runSelection, applyEdit, serializeEdits, parseEdits, moveIndex, rangeBetween, gammaLabel,
  lookTables, lutsFromTables, applyLuts, isNeutralLook, lookKey, contrastCurve, previewLook, ownValues, hasOwnLook, setCover, cleanCover, emptyEdits, cleanLook, cleanAngle, cleanCrop,
} from './cull.js';

const hex = (n) => n.toString(16).padStart(16, '0');
// a hash differing from `base` in the lowest `bits` bits
const flip = (bits) => hex((1n << BigInt(bits)) - 1n);
const mk = (name, o = {}) => ({ name, path: `/p/${name}`, hash: hex(0n), hash_v: hex(0n), sharp: 100, median: 112, taken: 1000, ...o });
// far-apart fingerprints for unrelated photos
const far = (k) => ({ hash: hex((BigInt(k) * 0x0f0f0f0f0f0f0f0fn * 0x9e3779b97n) & 0xffffffffffffffffn), hash_v: hex((BigInt(k) * 0xf0f0f0f0f0f0f0f1n * 0x7f4a7c15n) & 0xffffffffffffffffn), taken: 1000 + k * 600 });

test('hamming distance on 64-bit hex hashes', () => {
  assert.equal(ham(hex(0n), hex(0n)), 0);
  assert.equal(ham(flip(10), hex(0n)), 10);
  assert.equal(ham('ffffffffffffffff', hex(0n)), 64);
  assert.equal(ham('8000000000000001', hex(0n)), 2);
});

test('groups: pairs, chains and loners; order is deterministic', () => {
  const items = [
    mk('a', { ...far(1) }),
    mk('b', { hash: hex(0n), hash_v: hex(0n), taken: 5000 }),
    mk('c', { hash: flip(8), hash_v: flip(8), taken: 9000 }),   // near b
    mk('d', { hash: flip(16), hash_v: flip(16), taken: 12000 }), // near c (8 bits apart), far from b: a chain
    mk('e', { ...far(7) }),
  ];
  const { groupOf, groups } = groupDuplicates(items);
  assert.deepEqual(groups, [[1, 2, 3]]);
  assert.deepEqual(groupOf, [-1, 1, 1, 1, -1]);
});

test('both fingerprints must agree; a burst needs only the first, within 2 s and 14 bits', () => {
  const a = mk('a', { taken: 100 });
  const sameH = mk('b', { hash: flip(6), hash_v: flip(30), taken: 9000 }); // vertical hash disagrees
  assert.deepEqual(groupDuplicates([a, sameH]).groups, []);
  const burst = mk('c', { hash: flip(13), hash_v: flip(40), taken: 101 }); // 13 bits <= 14, 1 s apart
  assert.deepEqual(groupDuplicates([a, burst]).groups, [[0, 1]]);
  const slow = mk('d', { hash: flip(13), hash_v: flip(40), taken: 110 });
  assert.deepEqual(groupDuplicates([a, slow]).groups, []);
  const tooFar = mk('e', { hash: flip(15), hash_v: flip(40), taken: 101 });
  assert.deepEqual(groupDuplicates([a, tooFar]).groups, []);
});

test('best of a group: sharpest, then median nearest neutral, then first', () => {
  const items = [mk('a', { sharp: 80 }), mk('b', { sharp: 120 }), mk('c', { sharp: 120, median: 60 })];
  assert.equal(bestOf(items, [0, 1, 2]), 1);
  const tie = [mk('a', { sharp: 90, median: 60 }), mk('b', { sharp: 90, median: 110 }), mk('c', { sharp: 90, median: 110 })];
  assert.equal(bestOf(tie, [0, 1, 2]), 1);
  assert.equal(bestOf([mk('a'), mk('b')], [0, 1]), 0);
});

test('duplicates keep the best, not the first, and name it', () => {
  const items = [mk('a', { sharp: 70 }), mk('b', { sharp: 200 }), mk('c', { sharp: 150 })];
  const d = decide(items, { dedupe: true });
  assert.deepEqual(d.map((x) => x.auto), ['duplicate', 'keep', 'duplicate']);
  assert.equal(d[0].of, 'b');
  // switched off: nothing is a duplicate
  assert.deepEqual(decide(items, { dedupe: false }).map((x) => x.auto), ['keep', 'keep', 'keep']);
});

test('blur: absolute limit per level, and the relative rule inside a group', () => {
  assert.deepEqual(BLUR_LEVELS, { light: 20, normal: 45, strict: 90 });
  const solo = [mk('a', { ...far(1), sharp: 30 }), mk('b', { ...far(2), sharp: 60 }), mk('c', { ...far(3), sharp: 100 })];
  assert.deepEqual(decide(solo, { blur: 'light' }).map((x) => x.auto), ['keep', 'keep', 'keep']);
  assert.deepEqual(decide(solo, { blur: 'normal' }).map((x) => x.auto), ['blurry', 'keep', 'keep']);
  assert.deepEqual(decide(solo, { blur: 'strict' }).map((x) => x.auto), ['blurry', 'blurry', 'keep']);
  assert.deepEqual(decide(solo, { blur: null }).map((x) => x.auto), ['keep', 'keep', 'keep']);
  // in a group of 400 / 150 / 170 (all above 45): 150 and 170 are below 40 % of 400? 160 -> only 150 is
  const g = [mk('a', { sharp: 400 }), mk('b', { sharp: 150 }), mk('c', { sharp: 170 })];
  assert.deepEqual(decide(g, { dedupe: false, blur: 'normal' }).map((x) => x.auto), ['keep', 'blurry', 'keep']);
  // with duplicates on, the unblurry non-best is a duplicate and the blurry one stays blurry
  assert.deepEqual(decide(g, { dedupe: true, blur: 'normal' }).map((x) => x.auto), ['keep', 'blurry', 'duplicate']);
});

test('errors are never kept and never join groups', () => {
  const items = [mk('a'), { name: 'x', path: '/p/x', error: 'bad' }, mk('b')];
  const d = decide(items, { dedupe: true });
  assert.equal(d[1].auto, 'error');
  assert.equal(isKept(buildStates(items, d)[1]), false);
});

test('manual choice always wins; counts and filters per chip', () => {
  const items = [mk('a', { sharp: 90 }), mk('b', { sharp: 200 }), mk('c', { ...far(4), sharp: 10 }), mk('d', { ...far(5) })];
  const dec = decide(items, { dedupe: true, blur: 'normal' }); // a duplicate, b keep, c blurry, d keep
  let edits = { manual: {}, gamma: {} };
  let st = buildStates(items, dec, edits);
  assert.deepEqual(st.map(isKept), [false, true, false, true]);
  assert.deepEqual(chipCounts(st), { all: 4, kept: 2, rejected: 0, duplicate: 1, blurry: 1 });
  edits = applyEdit(edits, ['a'], { manual: 'keep' });
  edits = applyEdit(edits, ['d'], { manual: 'reject' });
  st = buildStates(items, dec, edits);
  assert.deepEqual(st.map(isKept), [true, true, false, false]);
  assert.deepEqual(chipCounts(st), { all: 4, kept: 2, rejected: 1, duplicate: 1, blurry: 1 });
  assert.deepEqual(visible(st, 'kept'), [0, 1]);
  assert.deepEqual(visible(st, 'rejected'), [3]);
  // back to automatic
  edits = applyEdit(edits, ['a', 'd'], { manual: null });
  assert.deepEqual(buildStates(items, dec, edits).map(isKept), [false, true, false, true]);
  // toggling a switch re-decides without losing manual choices
  edits = applyEdit(edits, ['a'], { manual: 'reject' });
  assert.equal(isKept(buildStates(items, decide(items, { dedupe: false }), edits)[0]), false);
});

test('the duplicates view keeps a group together', () => {
  const items = [mk('a', { sharp: 10 }), mk('x', { ...far(3), sharp: 5 }), mk('b', { sharp: 90 }), mk('y', { ...far(5), sharp: 5 }), mk('c', { sharp: 20 })];
  const st = buildStates(items, decide(items, { dedupe: true }));
  assert.deepEqual(visible(st, 'duplicate'), [0, 4]);
});

test('run selection: kept paths, rejected names, own gamma only for kept photos', () => {
  const items = [mk('a'), mk('b'), mk('c')];
  const dec = decide(items, { dedupe: false });
  let edits = applyEdit({ manual: {}, gamma: {} }, ['a'], { gamma: gammaOf(50) });
  edits = applyEdit(edits, ['b'], { manual: 'reject' });
  edits = applyEdit(edits, ['b'], { gamma: 0.7 });
  const sel = runSelection(items, buildStates(items, dec, edits));
  assert.deepEqual(sel.include, ['/p/a', '/p/c']);
  assert.deepEqual(sel.rejected, ['b']);
  assert.deepEqual(Object.keys(sel.gamma), ['a']);
  assert.ok(Math.abs(sel.gamma.a - 2 ** -1.5) < 1e-3);
});

test('brightGamma gives the same numbers as the Rust bright_gamma (exposure, capped at 2.5 EV)', () => {
  const cap = 2 ** -BRIGHT_MAX_EV;
  assert.equal(brightGamma(90), null);
  assert.equal(brightGamma(200), null);
  assert.ok(brightGamma(89) > 0.95);
  assert.ok(Math.abs(brightGamma(5) - cap) < 1e-9);
  assert.ok(Math.abs(brightGamma(30) - cap) < 1e-9);
  assert.ok(Math.abs(brightGamma(75) - 0.659) < 2e-3, String(brightGamma(75)));
  let last = 1;
  for (let m = 89; m >= 0; m--) { const g = brightGamma(m); assert.ok(g <= last + 1e-9 && g >= cap - 1e-9); last = g; }
});

test('the exposure curve: identity at 1, black and white fixed, brighter in between', () => {
  const id = exposureTable(1);
  assert.equal(id.length, EXPOSURE_POINTS);
  id.forEach((y, i) => assert.ok(Math.abs(y - i / (EXPOSURE_POINTS - 1)) < 1e-6));
  for (const k of [0.125, 0.5, 2, 8]) {
    const t = exposureTable(k);
    assert.equal(t[0], 0);
    assert.ok(Math.abs(t.at(-1) - 1) < 1e-9, `white stays white at ${k}`);
    for (let i = 1; i < t.length; i++) assert.ok(t[i] > t[i - 1], 'rising');
    assert.ok(k < 1 ? t[8] > id[8] : t[8] < id[8]);
  }
});

test('slider <-> brightness mapping, both ways (±3 EV)', () => {
  assert.equal(gammaOf(0), 1);
  assert.equal(gammaOf(100), 0.125);
  assert.equal(gammaOf(-100), 8);
  assert.equal(gammaOf(500), 0.125); // clamped
  assert.equal(sliderOf(0.125), 100);
  assert.equal(sliderOf(8), -100);
  assert.equal(sliderOf(1), 0);
  assert.equal(sliderOf(gammaOf(35)), 35);
  assert.equal(sliderOf(brightGamma(75)), 20); // the auto value of a median-75 photo, snapped to the 5-step grid
  assert.equal(gammaLabel(gammaOf(25)), '+25');
  assert.equal(gammaLabel(gammaOf(-10)), '-10');
});

test('[ and ] step the brightness by one slider step; automatic starts from the automatic value', () => {
  assert.equal(sliderOf(stepGamma(1, +1)), 5);
  assert.equal(sliderOf(stepGamma(1, -1)), -5);
  assert.equal(sliderOf(stepGamma(gammaOf(100), +1)), 100);
  assert.equal(sliderOf(stepGamma(0.125, -1)), 95);
  const dark = mk('d', { median: 30 });
  assert.ok(Math.abs(previewGamma(dark, null, true) - 2 ** -BRIGHT_MAX_EV) < 1e-9);
  assert.equal(previewGamma(dark, null, false), 1);
  assert.equal(previewGamma(dark, 0.8, true), 0.8);
  assert.equal(previewGamma(mk('n', { median: 120 }), null, true), 1);
});

test('saved edits round-trip and bad data is dropped', () => {
  const e = { manual: { 'a.jpg': 'reject', 'b.jpg': 'keep' }, gamma: { 'b.jpg': 0.7 }, warm: { 'b.jpg': 15 }, contrast: { 'a.jpg': -40 }, angle: {}, crop: {}, shadows: {}, cover: null };
  assert.deepEqual(parseEdits(serializeEdits(e)), e);
  assert.deepEqual(parseEdits('nope'), emptyEdits());
  assert.deepEqual(parseEdits('{"manual":{"a":"x"},"gamma":{"a":99},"warm":{"a":"hot","b":0},"contrast":{"a":900}}'), { manual: {}, gamma: {}, warm: {}, contrast: { a: 100 }, angle: {}, crop: {}, shadows: {}, cover: null });
  // a folder saved before warmth, contrast and the cover existed
  assert.deepEqual(parseEdits('{"v":1,"manual":{"a":"keep"},"gamma":{"a":0.125}}'), { manual: { a: 'keep' }, gamma: { a: 0.125 }, warm: {}, contrast: {}, angle: {}, crop: {}, shadows: {}, cover: null });
});

test('straighten, crop and shadows: clean, apply, save and send to the run', () => {
  assert.equal(cleanAngle(3.1), 3.0);
  assert.equal(cleanAngle(-20), -10);
  assert.equal(cleanAngle(0), 0);
  assert.deepEqual(cleanCrop([0.1, 0, 0, 0]), [0.1, 0, 0, 0]);
  assert.deepEqual(cleanCrop([0.5, 0, 0.5, 0]), [0.4, 0, 0.4, 0], 'each inset is capped at 0.4');
  assert.equal(cleanCrop([0, 0, 0, 0]), null);
  const items = [mk('a'), mk('b')];
  const dec = decide(items, {});
  let e = applyEdit(emptyEdits(), ['a'], { angle: -2, shadows: 30, crop: [0.1, 0.05, 0.1, 0.05] });
  assert.deepEqual(e.angle, { 'a': -2 });
  assert.equal(e.shadows['a'], 30);
  assert.deepEqual(parseEdits(serializeEdits(e)), e);
  const st = buildStates(items, dec, e);
  assert.equal(st[0].angle, -2);
  assert.ok(hasOwnLook(st[0]));
  assert.equal(hasOwnLook(st[1]), false);
  const sel = runSelection(items, st);
  assert.deepEqual(sel.angle, { 'a': -2 });
  assert.deepEqual(sel.shadows, { 'a': 30 });
  assert.deepEqual(sel.crop, { 'a': [0.1, 0.05, 0.1, 0.05] });
});

test('shadows lift the darks in the preview tables and leave white', () => {
  const plain = lookTables({ k: 1 })[1];
  const lifted = lookTables({ k: 1, shadows: 50 })[1];
  assert.ok(lifted[8] > plain[8], 'a dark tone is lifted');
  assert.equal(lifted[64], 1);
  assert.equal(lifted[0], 0);
  assert.ok(Math.abs(lifted[64] - plain[64]) < 1e-9);
});

test('arrow keys move in a grid and stop at the edges; ranges run both ways', () => {
  assert.equal(moveIndex(0, 'ArrowRight', 4, 10), 1);
  assert.equal(moveIndex(0, 'ArrowLeft', 4, 10), 0);
  assert.equal(moveIndex(1, 'ArrowDown', 4, 10), 5);
  assert.equal(moveIndex(8, 'ArrowDown', 4, 10), 9);
  assert.equal(moveIndex(2, 'ArrowUp', 4, 10), 0);
  assert.equal(moveIndex(3, 'x', 4, 10), 3);
  assert.deepEqual(rangeBetween(2, 5), [2, 3, 4, 5]);
  assert.deepEqual(rangeBetween(5, 3), [3, 4, 5]);
});

// ── warmth, contrast, the look tables ───────────────────────────────────────
const grey = (t, i) => t.map((c) => c[i]);

test('look tables: the identity at (1, 0, 0), and exposureTable is the G table', () => {
  const t = lookTables({ k: 1, warm: 0, contrast: 0 });
  assert.equal(t.length, 3);
  for (const c of t) {
    assert.equal(c.length, EXPOSURE_POINTS);
    c.forEach((y, i) => assert.ok(Math.abs(y - i / (EXPOSURE_POINTS - 1)) < 1e-6));
  }
  assert.deepEqual(lookTables({ k: 0.5, warm: 30, contrast: 20 })[1], lookTables({ k: 0.5, warm: 0, contrast: 20 })[1], 'green ignores warmth');
  assert.deepEqual(exposureTable(0.5), lookTables({ k: 0.5 })[1]);
  assert.deepEqual(lookTables(), lookTables({ k: 1, warm: 0, contrast: 0 }));
  assert.ok(isNeutralLook({}) && !isNeutralLook({ warm: 5 }) && !isNeutralLook({ contrast: -5 }) && !isNeutralLook({ k: 0.9 }));
  assert.equal(lookKey({ k: 0.7071, warm: 10, contrast: -5 }), '707_10_-5');
});

test('look tables: black and white stay fixed on every channel at any warmth, brightness and contrast', () => {
  for (const k of [0.125, 0.5, 1, 2, 8]) for (const warm of [-100, -35, 0, 60, 100]) for (const contrast of [-100, 0, 45, 100]) {
    for (const c of lookTables({ k, warm, contrast })) {
      assert.equal(c[0], 0);
      assert.ok(Math.abs(c.at(-1) - 1) < 1e-9, `white at k=${k} w=${warm} c=${contrast}: ${c.at(-1)}`);
    }
  }
});

test('warmth: warmer lifts red over blue on a grey, cooler does the opposite, green is untouched by it', () => {
  const mid = 24; // a dark-ish grey, where exposure shows
  const warm = lookTables({ warm: 60 }), cool = lookTables({ warm: -60 });
  const [r, g, b] = grey(warm, mid);
  assert.ok(r > g && g > b, `warm ${r} ${g} ${b}`);
  const [r2, g2, b2] = grey(cool, mid);
  assert.ok(r2 < g2 && g2 < b2, `cool ${r2} ${g2} ${b2}`);
  assert.deepEqual(warm[1], lookTables({})[1]);
  assert.deepEqual(cool[1], lookTables({})[1]);
  // symmetrical: +w on red is −w on blue
  assert.ok(Math.abs(warm[0][mid] - cool[2][mid]) < 1e-9);
  // warmth rides on the brightness: the same gain ratio at +1 EV
  const bright = lookTables({ k: 0.5, warm: 60 });
  assert.ok(bright[0][mid] > bright[1][mid] && bright[1][mid] > bright[2][mid]);
});

test('contrast: 0, 0.5 and 1 stay put, the middle gets steeper, the curve rises, and 0 is the identity', () => {
  for (const c of [-1, -0.5, 0.3, 1]) {
    assert.equal(contrastCurve(0, c), 0);
    assert.equal(contrastCurve(1, c), 1);
    assert.ok(Math.abs(contrastCurve(0.5, c) - 0.5) < 1e-12);
  }
  assert.equal(contrastCurve(0.3, 0), 0.3);
  const slope = (c) => (contrastCurve(0.51, c) - contrastCurve(0.49, c)) / 0.02;
  assert.ok(slope(0.5) > 1.3 && slope(-0.5) < 0.8, `${slope(0.5)} ${slope(-0.5)}`);
  assert.ok(contrastCurve(0.25, 0.5) < 0.25 && contrastCurve(0.75, 0.5) > 0.75, 'S shape');
  assert.ok(contrastCurve(0.25, -0.5) > 0.25 && contrastCurve(0.75, -0.5) < 0.75, 'flatter');
  const t = lookTables({ contrast: 70 })[0];
  assert.ok(Math.abs(t[32] - 0.5) < 1e-6, 'the middle of the table');
});

test('every look table is monotonic, also at the extremes', () => {
  for (const k of [0.125, 1, 8]) for (const warm of [-100, 0, 100]) for (const contrast of [-100, 0, 100]) {
    for (const c of lookTables({ k, warm, contrast })) for (let i = 1; i < c.length; i++) assert.ok(c[i] >= c[i - 1] - 1e-12, `k=${k} w=${warm} c=${contrast} at ${i}`);
  }
});

test('pinned numbers: the same table Rust pins in `look_tables_match_the_webview` (k 0.5, warm 40, contrast 30)', () => {
  const t = lookTables({ k: 0.5, warm: 40, contrast: 30 });
  const want = [
    [0, 0.134481, 0.311579, 0.494278, 0.655665, 0.785694, 0.885036, 0.957153, 1],
    [0, 0.127996, 0.299318, 0.479077, 0.641266, 0.774696, 0.878388, 0.954525, 1],
    [0, 0.121768, 0.287415, 0.464082, 0.626816, 0.763496, 0.871545, 0.951804, 1],
  ];
  t.forEach((c, ch) => [0, 8, 16, 24, 32, 40, 48, 56, 64].forEach((i, n) => assert.ok(Math.abs(c[i] - want[ch][n]) < 2e-6)));
});

test('canvas LUTs: identity, white stays 255, and RGBA pixels are changed per channel with alpha untouched', () => {
  const id = lutsFromTables(lookTables({}));
  for (let i = 0; i < 256; i++) assert.equal(id[0][i], i);
  const px = new Uint8ClampedArray([200, 200, 200, 255, 0, 0, 0, 7, 255, 255, 255, 9, 60, 60, 60, 128]);
  applyLuts(px, lutsFromTables(lookTables({ warm: 80 })));
  assert.ok(px[0] > px[2], 'a warm grey: red above blue');
  assert.deepEqual([px[4], px[5], px[6], px[7]], [0, 0, 0, 7]);
  assert.deepEqual([px[8], px[9], px[10], px[11]], [255, 255, 255, 9]);
  assert.equal(px[3], 255);
  assert.equal(px[15], 128);
  // a brighter exposure lifts a dark grey, as the preview and export both do
  const dark = new Uint8ClampedArray([40, 40, 40, 255]);
  applyLuts(dark, lutsFromTables(lookTables({ k: 0.5 })));
  assert.ok(dark[0] > 40);
});

test('edits: warm and contrast set, step, clear (0 clears), and never touch the other photos or the cover', () => {
  let e = emptyEdits();
  e = setCover(e, { name: 'a.jpg', zoom: 2, cx: 500, cy: 600, title: 'T', date: 'D' });
  e = applyEdit(e, ['a.jpg', 'b.jpg'], { warm: 20 });
  e = applyEdit(e, ['b.jpg'], { contrast: -35 });
  assert.deepEqual(e.warm, { 'a.jpg': 20, 'b.jpg': 20 });
  assert.deepEqual(e.contrast, { 'b.jpg': -35 });
  assert.equal(e.cover.name, 'a.jpg');
  e = applyEdit(e, ['a.jpg'], { warm: 0 });
  e = applyEdit(e, ['b.jpg'], { contrast: null });
  assert.deepEqual(e.warm, { 'b.jpg': 20 });
  assert.deepEqual(e.contrast, {});
  assert.equal(cleanLook(250), 100);
  assert.equal(cleanLook('x'), 0);
  // the other fields survive a warm edit
  e = applyEdit(e, ['b.jpg'], { gamma: 0.7 });
  e = applyEdit(e, ['b.jpg'], { warm: 5 });
  assert.equal(e.gamma['b.jpg'], 0.7);
  assert.equal(e.cover.title, 'T');
});

test('states carry warm and contrast; the badge and the tooltip list a photo\'s own values', () => {
  const items = [mk('a'), mk('b')];
  const dec = decide(items, {});
  let e = applyEdit(emptyEdits(), ['a'], { warm: 10 });
  e = applyEdit(e, ['a'], { gamma: gammaOf(20) });
  const st = buildStates(items, dec, e);
  assert.equal(st[0].warm, 10);
  assert.equal(st[0].contrast, 0);
  assert.equal(st[1].warm, 0);
  assert.equal(st[0].shadows, 0);
  assert.ok(hasOwnLook(st[0]) && !hasOwnLook(st[1]));
  assert.equal(ownValues(st[0]), 'Dawl +20 · Sħana +10');
  assert.equal(ownValues({ contrast: -5 }), 'Kuntrast -5');
  assert.equal(ownValues(st[1]), '');
  assert.deepEqual(previewLook(items[0], st[0], false), { k: gammaOf(20), warm: 10, contrast: 0, shadows: 0 });
  assert.deepEqual(previewLook(items[1], st[1], false), { k: 1, warm: 0, contrast: 0, shadows: 0 });
});

test('run selection: warm and contrast only for kept photos and only when not zero', () => {
  const items = [mk('a'), mk('b'), mk('c')];
  const dec = decide(items, {});
  let e = applyEdit(emptyEdits(), ['a', 'b', 'c'], { warm: 25 });
  e = applyEdit(e, ['a'], { contrast: 40 });
  e = applyEdit(e, ['b'], { manual: 'reject' });
  const sel = runSelection(items, buildStates(items, dec, e));
  assert.deepEqual(sel.warm, { a: 25, c: 25 });
  assert.deepEqual(sel.contrast, { a: 40 });
  assert.deepEqual(sel.gamma, {});
  assert.deepEqual(runSelection(items, buildStates(items, dec, emptyEdits())).warm, {});
});

test('the cover setting is cleaned and saved with the folder', () => {
  assert.equal(cleanCover(null), null);
  assert.equal(cleanCover({ name: '' }), null);
  assert.deepEqual(cleanCover({ name: 'a.jpg', zoom: 99, cx: 'x', title: 5 }), { name: 'a.jpg', zoom: 8, cx: 540, cy: 540, title: '5', date: '' });
  const e = setCover(emptyEdits(), { name: 'a.jpg', zoom: 1.5, cx: 400, cy: 500, title: 'Festa', date: "29 ta' Novembru 2026" });
  assert.deepEqual(parseEdits(serializeEdits(e)).cover, e.cover);
  assert.equal(setCover(e, null).cover, null);
});

test('indexed groups match the original all-pairs rule on boundary and seeded folders', async () => {
  const { sameShot } = await import('./cull.js');
  function reference(items) {
    const parent = items.map((_, i) => i);
    const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      if (items[i].error || items[j].error || !sameShot(items[i], items[j])) continue;
      const a = find(i), b = find(j); parent[Math.max(a, b)] = Math.min(a, b);
    }
    const by = new Map(), groupOf = items.map(() => -1);
    items.forEach((it, i) => { if (!it.error) { const root = find(i); if (!by.has(root)) by.set(root, []); by.get(root).push(i); } });
    const groups = [...by.values()].filter(g => g.length > 1).sort((a, b) => a[0] - b[0]);
    for (const g of groups) for (const i of g) groupOf[i] = g[0];
    return { groupOf, groups };
  }
  let seed = 1234567;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let round = 0; round < 12; round++) {
    const itemsPlaceholder = [];
    const items = Array.from({ length: 130 }, (_, i) => {
      const base = (BigInt(random()) << 32n) | BigInt(random());
      const prior = i && i % 3 === 0 ? BigInt('0x' + itemsPlaceholder[i - 1]) : base;
      const bits = i % 17;
      const h = prior ^ ((1n << BigInt(bits)) - 1n);
      itemsPlaceholder[i] = hex(h);
      return mk(String(i), { hash: hex(h), hash_v: hex(base), taken: i % 5 ? i : undefined, error: i % 31 === 0 ? 'failed' : null });
    });
    assert.deepEqual(groupDuplicates(items), reference(items));
  }
});

test('index finds a 14-bit burst spread across all five bands and a transitive link', () => {
  const spread = [0, 1, 2, 13, 14, 15, 26, 27, 28, 39, 40, 41, 52, 63].reduce((v, bit) => v | (1n << BigInt(bit)), 0n);
  const items = [mk('a', { taken: undefined }), mk('b', { hash: hex(spread), hash_v: flip(40), taken: undefined }),
    mk('c', { hash: hex(spread ^ 1n), hash_v: flip(40), taken: 100 }), mk('failed', { error: 'bad' })];
  assert.deepEqual(groupDuplicates(items), { groupOf: [0, 0, 0, -1], groups: [[0, 1, 2]] });
});

test('rejecting the suggested photos: only unchosen duplicates / blurry, then hidden from the all view', () => {
  const items = [mk('a', { sharp: 90 }), mk('b', { sharp: 200 }), mk('c', { ...far(4), sharp: 10 }), mk('d', { ...far(5), sharp: 10 })];
  const dec = decide(items, { dedupe: true, blur: 'normal' }); // a duplicate, b keep, c and d blurry
  let edits = applyEdit({ manual: {}, gamma: {} }, ['d'], { manual: 'keep' }); // d is kept by hand: left alone
  let st = buildStates(items, dec, edits);
  assert.deepEqual(suggestedNames(items, st), ['a', 'c']);
  edits = applyEdit(edits, suggestedNames(items, st), { manual: 'reject' });
  st = buildStates(items, dec, edits);
  assert.deepEqual(suggestedNames(items, st), []);
  assert.deepEqual(visible(st, 'all'), [0, 1, 2, 3]);
  assert.deepEqual(visible(st, 'all', true), [1, 3]);
  assert.deepEqual(visible(st, 'rejected', true), [0, 2]);
});
