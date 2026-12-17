import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busyReason, needsAttention, updateState, stateLines, buttonState, resultNotice, nextStep, sizeText, piecesText, progressText, updateChannel, setUpdateChannel, UPDATE_CHANNEL_KEY } from './updates.js';
import { UPD } from '../strings.js';

const ok = { configured: true, current: '2.4.0', latest: '2.4.0', available: false, pending: false, busy: false, fetchError: null, pieces: {}, bytes: 0 };
const avail = { ...ok, latest: '2.4.1', available: true, pieces: { ui: true, core: true, engine: false }, bytes: 50_000_000 };

test('busyReason: a running tool lane blocks the update', () => {
  assert.equal(busyReason({ photos: false, youtube: false }), '');
  assert.equal(busyReason({ photos: false, youtube: true }), UPD.busy_work);
  assert.equal(busyReason(), '');
});

test('updateState picks the most important state', () => {
  assert.equal(updateState(null), 'unconfigured');
  assert.equal(updateState({ configured: false }), 'unconfigured');
  assert.equal(updateState(ok, { running: true }), 'running');
  assert.equal(updateState({ ...ok, busy: true }), 'running');
  assert.equal(updateState({ ...avail, pending: true }), 'pending');
  assert.equal(updateState(avail), 'available');
  assert.equal(updateState({ ...ok, latest: null, fetchError: 'x' }), 'offline');
  assert.equal(updateState({ ...ok, fetchError: 'x' }), 'current', 'a known latest wins over a later failed check');
  assert.equal(updateState(ok), 'current');
});

test('needsAttention: a release waiting or a staged app, never while installing or unconfigured', () => {
  assert.equal(needsAttention(null), false);
  assert.equal(needsAttention({ ...avail, configured: false }), false);
  assert.equal(needsAttention(ok), false);
  assert.equal(needsAttention(avail), true);
  assert.equal(needsAttention({ ...ok, pending: true }), true);
  assert.equal(needsAttention({ ...avail, busy: true }), false);
});

test('stateLines say what is going on', () => {
  assert.deepEqual(stateLines(avail), [UPD.available('2.4.1')]);
  assert.deepEqual(stateLines(ok), [UPD.up_to_date]);
  assert.deepEqual(stateLines({ configured: false }), [UPD.not_set_up]);
  assert.deepEqual(stateLines({ ...ok, pending: true }), [UPD.pending]);
  assert.deepEqual(stateLines({ ...ok, latest: null, fetchError: 'Ma stajtx' }), ['Ma stajtx']);
  assert.deepEqual(stateLines(avail, { running: true }), [UPD.updating]);
});

test('buttonState: enabled only for an available update or a staged restart', () => {
  assert.deepEqual(buttonState(avail), { label: UPD.update, disabled: false, reason: '' });
  assert.deepEqual(buttonState({ ...ok, pending: true }), { label: UPD.restart_now, disabled: false, reason: '' });
  assert.equal(buttonState(ok).disabled, true);
  assert.equal(buttonState({ configured: false }).disabled, true);
  assert.equal(buttonState(avail, { checking: true }).disabled, true);
  assert.deepEqual(buttonState(avail, { running: true }), { label: UPD.updating, disabled: true, reason: '' });
  assert.deepEqual(buttonState(avail, { busy: UPD.busy_work }), { label: UPD.update, disabled: true, reason: UPD.busy_work });
  assert.equal(buttonState({ ...avail, busy: true }).reason, UPD.busy_update);
});

test('resultNotice: ok with the new version, or the error', () => {
  assert.equal(resultNotice(null), null);
  assert.deepEqual(resultNotice({ ok: true, version: '2.4.1' }), { type: 'ok', msg: UPD.done_ok('2.4.1') });
  assert.match(resultNotice({ ok: true, version: '2.4.1' }, { ui: true }).msg, /qed tinġarr/);
  const bad = resultNotice({ ok: false, error: 'boom' });
  assert.equal(bad.type, 'error');
  assert.match(bad.msg, /boom/);
  assert.match(resultNotice({ ok: false }).msg, /\?/);
});

test('nextStep: restart wins over reload', () => {
  assert.equal(nextStep({ restart: true, ui: true }), 'restart');
  assert.equal(nextStep({ restart: false, ui: true }), 'reload');
  assert.equal(nextStep({ restart: false, ui: false }), 'none');
  assert.equal(nextStep(null), 'none');
});

test('sizes, piece lists and progress lines', () => {
  assert.equal(sizeText(0), '');
  assert.equal(sizeText(1), '1 MB');
  assert.equal(sizeText(50_000_000), '48 MB');
  assert.equal(sizeText(1_400_000_000), '1.4 GB');
  assert.equal(piecesText({ ui: true, core: true, engine: false }), `${UPD.piece.ui}, ${UPD.piece.core}`);
  assert.equal(piecesText({ engine: true, ui: true }), `${UPD.piece.engine}, ${UPD.piece.ui}`);
  assert.equal(piecesText(null), '');
  assert.equal(progressText({ piece: 'ui', pct: 41.6 }), UPD.downloading(UPD.piece.ui, 41.6));
  assert.match(progressText({ piece: 'ui', pct: 41.6 }), /42%/);
  assert.equal(progressText(null), UPD.updating);
  assert.equal(progressText({ piece: 'nope' }), UPD.updating);
});

test('shouldPrompt: once per launch, only when something waits', async () => {
  const { shouldPrompt } = await import('./updates.js');
  assert.equal(shouldPrompt(avail, ''), true);
  assert.equal(shouldPrompt({ ...avail, pending: true, available: false }, ''), true);
  assert.equal(shouldPrompt(avail, '2.4.1'), false);
  assert.equal(shouldPrompt(ok, ''), false);
  assert.equal(shouldPrompt({ ...avail, configured: false }, ''), false);
  assert.equal(shouldPrompt({ ...avail, busy: true }, ''), false);
  assert.equal(shouldPrompt(null, ''), false);
});

test('noteLines: trims, drops empty lines and list markers', async () => {
  const { noteLines } = await import('./updates.js');
  assert.deepEqual(noteLines('Ġdid\n\n- Album: culling\n  * Murtali  \n'), ['Ġdid', 'Album: culling', 'Murtali']);
  assert.deepEqual(noteLines(''), []);
  assert.deepEqual(noteLines(null), []);
});

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

test('updateChannel: beta only when the stored value is beta, else stable', () => {
  assert.equal(updateChannel(fakeStorage()), 'stable', 'nothing stored yet');
  assert.equal(updateChannel(fakeStorage({ [UPDATE_CHANNEL_KEY]: 'beta' })), 'beta');
  assert.equal(updateChannel(fakeStorage({ [UPDATE_CHANNEL_KEY]: 'stable' })), 'stable');
  assert.equal(updateChannel(fakeStorage({ [UPDATE_CHANNEL_KEY]: 'Beta' })), 'stable', 'the stored value must be exactly beta');
  assert.equal(updateChannel(fakeStorage({ [UPDATE_CHANNEL_KEY]: 'other' })), 'stable');
});

test('setUpdateChannel stores the channel and updateChannel reads it back', () => {
  const s = fakeStorage();
  setUpdateChannel(s, 'beta');
  assert.equal(s.getItem(UPDATE_CHANNEL_KEY), 'beta');
  assert.equal(updateChannel(s), 'beta');
  setUpdateChannel(s, 'stable');
  assert.equal(s.getItem(UPDATE_CHANNEL_KEY), 'stable');
  assert.equal(updateChannel(s), 'stable');
  setUpdateChannel(s, 'nonsense');
  assert.equal(updateChannel(s), 'stable', 'anything but beta stays stable');
});
