import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCapabilities, awdjoAvailable, matteAvailable, deviceLabel, usableParts, screenFor } from './capabilities.js';
import { VIDEO_PARTS } from './video-parts.js';

const WIN = { asr: 'ct2', device: 'cuda', awdjo: false, matte: true };
const MAC = { asr: 'mlx', device: 'metal', awdjo: true, matte: true };

test('parseCapabilities: clean object, or null for anything that is not an answer', () => {
  assert.deepEqual(parseCapabilities(WIN), { ...WIN, detail: '' });
  assert.deepEqual(parseCapabilities({ asr: 'x', device: 'tpu' }), { asr: '', device: '', awdjo: false, matte: false, detail: '' });
  assert.equal(parseCapabilities({ ...WIN, matte: false, detail: 'ImportError: DLL load failed' }).detail, 'ImportError: DLL load failed');
  assert.equal(parseCapabilities(null), null);
  assert.equal(parseCapabilities('nope'), null);
  assert.equal(parseCapabilities(undefined), null);
});

test('unknown capabilities (no engine yet, old core) hide nothing', () => {
  assert.equal(awdjoAvailable(null), true);
  assert.equal(matteAvailable(null), true);
  assert.deepEqual(usableParts(VIDEO_PARTS, null), VIDEO_PARTS);
  assert.equal(screenFor('awdjo', null), 'awdjo');
});

test('only an explicit false switches a tool off', () => {
  assert.equal(awdjoAvailable(WIN), false);
  assert.equal(matteAvailable(WIN), true);
  assert.equal(awdjoAvailable(MAC), true);
  assert.equal(matteAvailable({ ...MAC, matte: false }), false);
});

test('without Awdjo the Video parts and "last used" skip it', () => {
  assert.deepEqual(usableParts(VIDEO_PARTS, WIN), ['traskrittura', 'murtali', 'ordna']);
  assert.equal(screenFor('awdjo', WIN), 'traskrittura');
  assert.equal(screenFor('murtali', WIN), 'murtali');
  assert.equal(screenFor('awdjo', MAC), 'awdjo');
  assert.equal(screenFor(null, WIN), null);
});

test('device label', () => {
  assert.equal(deviceLabel(WIN), 'CUDA');
  assert.equal(deviceLabel(MAC), 'Metal');
  assert.equal(deviceLabel({ device: 'cpu' }), 'CPU');
  assert.equal(deviceLabel(null), '');
  assert.equal(deviceLabel({ device: '' }), '');
});
