// node:test for src/lib/server/account.js, driven with a fake request that records calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changePassword, validatePasswordChange, listKeys, revokeKey, checkServer } from './account.js';

function fakeRequest(answers = {}) {
  const calls = [];
  return {
    calls,
    async request(method, path, opts) {
      calls.push({ method, path, opts });
      const a = answers[`${method} ${path}`];
      if (typeof a === 'function') return a(method, path, opts);
      if (a instanceof Error) throw a;
      return a ?? null;
    },
  };
}

const LONG = 'x'.repeat(12);

test('validatePasswordChange: current missing → current required', () => {
  assert.deepEqual(validatePasswordChange({ current: '', next: LONG, confirm: LONG }), { current: 'required' });
  assert.deepEqual(validatePasswordChange({ next: LONG, confirm: LONG }), { current: 'required' });
});

test('validatePasswordChange: next too short or too long → next bad', () => {
  assert.deepEqual(validatePasswordChange({ current: 'old', next: 'x'.repeat(11), confirm: 'x'.repeat(11) }), { next: 'bad' });
  assert.deepEqual(validatePasswordChange({ current: 'old', next: 'x'.repeat(257), confirm: 'x'.repeat(257) }), { next: 'bad' });
});

test('validatePasswordChange: next !== confirm → confirm mismatch', () => {
  assert.deepEqual(validatePasswordChange({ current: 'old', next: LONG, confirm: 'different' }), { confirm: 'mismatch' });
});

test('validatePasswordChange: next equals current → next same', () => {
  assert.deepEqual(validatePasswordChange({ current: LONG, next: LONG, confirm: LONG }), { next: 'same' });
});

test('validatePasswordChange: fine → empty object', () => {
  assert.deepEqual(validatePasswordChange({ current: 'old', next: LONG, confirm: LONG }), {});
});

test('changePassword sends POST with current and new keys', async () => {
  const fake = fakeRequest({ 'POST /v1/admin/auth/password': { ok: true } });
  const res = await changePassword(fake.request, { current: 'old-pw', next: 'new-pw' });
  assert.equal(res.ok, true);
  assert.equal(fake.calls.length, 1);
  const call = fake.calls[0];
  assert.equal(call.method, 'POST');
  assert.equal(call.path, '/v1/admin/auth/password');
  assert.deepEqual(call.opts.body, { current: 'old-pw', new: 'new-pw' });
});

test('listKeys: array answer used as is', async () => {
  const entries = [{ id: 'a' }, { id: 'b' }];
  const fake = fakeRequest({ 'GET /v1/admin/keys': entries });
  assert.deepEqual(await listKeys(fake.request), entries);
});

test('listKeys: object with keys gives that list', async () => {
  const fake = fakeRequest({ 'GET /v1/admin/keys': { keys: [{ id: 'c' }] } });
  assert.deepEqual(await listKeys(fake.request), [{ id: 'c' }]);
});

test('listKeys: anything else → []', async () => {
  assert.deepEqual(await listKeys(fakeRequest({ 'GET /v1/admin/keys': {} }).request), []);
  assert.deepEqual(await listKeys(fakeRequest({ 'GET /v1/admin/keys': 'oops' }).request), []);
  assert.deepEqual(await listKeys(fakeRequest({ 'GET /v1/admin/keys': null }).request), []);
});

test('revokeKey sends DELETE with the encoded id', async () => {
  const fake = fakeRequest({ 'DELETE /v1/admin/keys/a%2Fb': { revoked: true } });
  const res = await revokeKey(fake.request, 'a/b');
  assert.equal(res.revoked, true);
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].method, 'DELETE');
  assert.equal(fake.calls[0].path, '/v1/admin/keys/a%2Fb');
});

test('checkServer: ok when /health and /ready both answer', async () => {
  const fake = fakeRequest({ 'GET /health': { version: '1.2.3' }, 'GET /ready': { status: 'ok' } });
  assert.deepEqual(await checkServer(fake.request), { ok: true, version: '1.2.3' });
  assert.deepEqual(fake.calls.map((c) => `${c.method} ${c.path}`), ['GET /health', 'GET /ready']);
});

test('checkServer: version absent → empty string', async () => {
  assert.deepEqual(await checkServer(fakeRequest({ 'GET /health': {}, 'GET /ready': {} }).request), { ok: true, version: '' });
});

test('checkServer: not ok when /ready throws', async () => {
  const fake = fakeRequest({ 'GET /health': { version: '1.2.3' }, 'GET /ready': new Error('boom') });
  assert.deepEqual(await checkServer(fake.request), { ok: false, version: '' });
});

test('checkServer: not ok when /health throws', async () => {
  const fake = fakeRequest({ 'GET /health': new Error('boom') });
  assert.deepEqual(await checkServer(fake.request), { ok: false, version: '' });
});
