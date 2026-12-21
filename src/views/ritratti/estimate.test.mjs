import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesPerPixel, estimateMB } from './estimate.js';

test('higher quality costs more bytes per pixel', () => {
  assert.ok(bytesPerPixel(95) > bytesPerPixel(85));
  assert.ok(bytesPerPixel(85) > bytesPerPixel(60));
});

test('a 1600 px photo is a few hundred kB, the original several MB', () => {
  const small = estimateMB(85, 1600);
  const full = estimateMB(85, 0);
  assert.ok(small > 0.2 && small < 1, `1600 px ~${small} MB`);
  assert.ok(full > 4 && full < 15, `original ~${full} MB`);
  assert.ok(estimateMB(85, 4096) > small);
});

test('bad input gives null, not NaN', () => {
  assert.equal(estimateMB(85, NaN), null);
});
