import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RAW_EXT } from './raw-ext.js';
import { RAW_EXT as dropExt } from './drop-route.js';
import { RAW_EXT as planExt } from '../views/ritratti/plan.js';

test('one RAW list serves the drop router, the album plan and the native converter', () => {
  const file = JSON.parse(readFileSync(new URL('../../shared/raw-extensions.json', import.meta.url), 'utf8'));
  assert.deepEqual(RAW_EXT, file);
  assert.equal(dropExt, RAW_EXT);
  assert.equal(planExt, RAW_EXT);
  assert.ok(RAW_EXT.every((e) => /^[a-z0-9]+$/.test(e)));
});
