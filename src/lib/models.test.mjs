import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MALTESE, NEMOTRON, roleOf, applyStatus, blankModel, malteseMissing, modelAction, modelState, modelText, mb } from './models.js';
import { MD } from '../strings.js';

const m = (patch) => ({ ...blankModel(), known: true, ...patch });

test('modelState: downloading beats installed beats a local copy beats missing', () => {
  assert.equal(modelState(blankModel()), 'unknown');
  assert.equal(modelState(null), 'unknown');
  assert.equal(modelState(m({ downloading: true, installed: true })), 'downloading');
  assert.equal(modelState(m({ installed: true, elsewhere: true })), 'installed');
  assert.equal(modelState(m({ elsewhere: true })), 'elsewhere');
  assert.equal(modelState(m({ published: false })), 'unpublished');
  assert.equal(modelState(m({})), 'missing');
});

test('modelText and modelAction', () => {
  assert.equal(modelText(m({ installed: true, bytes: 877326617 })), MD.installed('837 MB'));
  assert.equal(modelText(m({ elsewhere: true })), MD.elsewhere);
  assert.equal(modelText(m({ downloading: true, pct: 41.6 })), `${MD.downloading} 42%`);
  assert.equal(modelText(m({})), MD.missing);
  assert.equal(modelText(blankModel()), '—');
  assert.equal(modelAction(m({ installed: true })), 'remove');
  assert.equal(modelAction(m({})), 'download');
  assert.equal(modelAction(m({ elsewhere: true })), null);
  assert.equal(modelAction(m({ downloading: true })), null);
  assert.equal(modelAction(m({ published: false })), null);
  assert.equal(modelAction(blankModel()), null);
  assert.equal(mb(38_600_000), '37 MB');
});

test('malteseMissing: only when nothing usable exists', () => {
  assert.equal(malteseMissing(m({})), true);
  assert.equal(malteseMissing(m({ published: false })), true);
  assert.equal(malteseMissing(m({ elsewhere: true })), false);
  assert.equal(malteseMissing(m({ installed: true })), false);
  assert.equal(malteseMissing(blankModel()), false, 'not known yet: do not nag');
});

test('applyStatus keeps known ids and lenient values', () => {
  const got = applyStatus([
    { id: MALTESE, label: 'Maltese model', installed: true, bytes: 12, dir: '/d', elsewhere: false, published: true },
    { id: NEMOTRON, installed: false, published: false },
    { id: 'other', installed: true },
  ]);
  assert.deepEqual(Object.keys(got), [MALTESE, NEMOTRON]);
  assert.equal(got[MALTESE].installed, true);
  assert.equal(got[NEMOTRON].published, false);
  assert.equal(got[NEMOTRON].known, true);
  assert.deepEqual(applyStatus(null), {});
  assert.deepEqual(applyStatus('x'), {});
});

test('roleOf accepts the Mac and the Windows ids; applyStatus keeps the real id', () => {
  assert.equal(roleOf('maltese-whisper'), MALTESE);
  assert.equal(roleOf('maltese-whisper-ct2'), MALTESE);
  assert.equal(roleOf('nemotron-reuse'), NEMOTRON);
  assert.equal(roleOf('nemotron-reuse-onnx'), NEMOTRON);
  assert.equal(roleOf('whisper-x'), null);
  assert.equal(roleOf(undefined), null);
  const got = applyStatus([{ id: 'maltese-whisper-ct2', installed: true, bytes: 5 }, { id: 'nemotron-reuse-onnx', installed: false }]);
  assert.deepEqual(Object.keys(got), [MALTESE, NEMOTRON]);
  assert.equal(got[MALTESE].id, 'maltese-whisper-ct2');
  assert.equal(got[NEMOTRON].id, 'nemotron-reuse-onnx');
  assert.equal(got[MALTESE].installed, true);
});
