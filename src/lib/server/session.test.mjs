import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request as clientRequest, ApiError, setToken } from './client.js';
import { attemptLogin, attemptRegister, validateSignup, SIGNUP, restoreState, signOutState, compareSemver, needsUpdate, OUTCOME } from './session.js';

// A fake localStorage so client.request reads baseUrl/token under node:test.
const map = new Map();
globalThis.localStorage = {
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
};

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

// A request bound to a fake fetch that dispatches on "METHOD /pathname".
function reqFrom(handlers) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ method: opts.method, headers: opts.headers, body: opts.body });
    const u = new URL(url);
    const h = handlers[`${opts.method} ${u.pathname}`];
    if (!h) return json({ error: { code: 'not_found', message: 'no route' } }, 404);
    const r = typeof h === 'function' ? h(opts) : h;
    return json(r.body, r.status ?? 200, r.headers ?? {});
  };
  const request = (method, path, opts) => clientRequest(method, path, { ...opts, fetchImpl });
  return { request, calls };
}

const USER = { id: 'u1', username: 'banditur-test', displayName: 'Banditur Test', access: ['banditur'], mustChangePassword: false };
const creds = { username: 'banditur-test', password: 'x', device: 'Banditur · Mac' };

test('a right password signs in and returns the user and key', async () => {
  const { request } = reqFrom({ 'POST /v1/admin/auth/login': { status: 200, body: { key: 'k1', keyId: 's1', expiresAt: null, user: USER } } });
  const res = await attemptLogin(request, creds);
  assert.equal(res.outcome, OUTCOME.SIGNED_IN);
  assert.equal(res.key, 'k1');
  assert.deepEqual(res.user, USER);
});

test('the login body carries username, password and device', async () => {
  const { request, calls } = reqFrom({ 'POST /v1/admin/auth/login': { status: 200, body: { key: 'k', user: USER } } });
  await attemptLogin(request, creds);
  const body = JSON.parse(calls[0].body);
  assert.equal(body.username, 'banditur-test');
  assert.equal(body.password, 'x');
  assert.equal(body.device, 'Banditur · Mac');
  assert.equal(body.totp, undefined, 'no totp on the first try');
});

test('401 two_factor_required asks for the code, then a right code signs in', async () => {
  const { request } = reqFrom({
    'POST /v1/admin/auth/login': (opts) => {
      const body = JSON.parse(opts.body);
      if (body.totp === '123456') return { status: 200, body: { key: 'k2', keyId: 's2', expiresAt: null, user: USER } };
      return { status: 401, body: { error: { code: 'two_factor_required', message: 'Enter the code' } } };
    },
  });
  const first = await attemptLogin(request, creds);
  assert.equal(first.outcome, OUTCOME.TOTP);
  const second = await attemptLogin(request, { ...creds, totp: '123456' });
  assert.equal(second.outcome, OUTCOME.SIGNED_IN);
  assert.equal(second.key, 'k2');
});

test('403 pending_approval / account_rejected / account_disabled map to their states', async () => {
  for (const [code, outcome] of [['pending_approval', OUTCOME.PENDING], ['account_rejected', OUTCOME.REJECTED], ['account_disabled', OUTCOME.DISABLED]]) {
    const { request } = reqFrom({ 'POST /v1/admin/auth/login': { status: 403, body: { error: { code, message: code } } } });
    const res = await attemptLogin(request, creds);
    assert.equal(res.outcome, outcome, code);
  }
});

test('423 locked carries the Retry-After', async () => {
  const { request } = reqFrom({ 'POST /v1/admin/auth/login': { status: 423, body: { error: { code: 'locked', message: 'locked' } }, headers: { 'retry-after': '900' } } });
  const res = await attemptLogin(request, creds);
  assert.equal(res.outcome, OUTCOME.LOCKED);
  assert.equal(res.retryAfter, 900);
});

test('429 rate_limited carries the Retry-After', async () => {
  const { request } = reqFrom({ 'POST /v1/admin/auth/login': { status: 429, body: { error: { code: 'rate_limited', message: 'slow' } }, headers: { 'retry-after': '30' } } });
  const res = await attemptLogin(request, creds);
  assert.equal(res.outcome, OUTCOME.RATE_LIMITED);
  assert.equal(res.retryAfter, 30);
});

test('401 unauthorized is a wrong username/password', async () => {
  const { request } = reqFrom({ 'POST /v1/admin/auth/login': { status: 401, body: { error: { code: 'unauthorized', message: 'no' } } } });
  const res = await attemptLogin(request, creds);
  assert.equal(res.outcome, OUTCOME.UNAUTHORIZED);
});

test('a network failure is outcome error, not a crash', async () => {
  const request = async () => { throw new TypeError('Failed to fetch'); };
  const res = await attemptLogin(request, creds);
  assert.equal(res.outcome, OUTCOME.ERROR);
  assert.ok(res.error);
});

test('restore with a stored token loads /v1/admin/auth/me', async () => {
  const { request } = reqFrom({ 'GET /v1/admin/auth/me': { status: 200, body: USER } });
  const res = await restoreState(request, 'k1');
  assert.equal(res.signedIn, true);
  assert.deepEqual(res.user, USER);
});

test('restore with a 401 clears the token', async () => {
  const { request } = reqFrom({ 'GET /v1/admin/auth/me': { status: 401, body: { error: { code: 'unauthorized', message: 'expired' } } } });
  const res = await restoreState(request, 'k1');
  assert.equal(res.signedIn, false);
  assert.equal(res.cleared, true);
});

test('restore without a token does nothing', async () => {
  const { request } = reqFrom({});
  const res = await restoreState(request, null);
  assert.equal(res.signedIn, false);
  assert.equal(res.cleared, undefined);
});

test('restore when the API is down stays signed-out without clearing', async () => {
  const request = async () => { throw new ApiError(0, 'network', 'down'); };
  const res = await restoreState(request, 'k1');
  assert.equal(res.signedIn, false);
  assert.equal(res.cleared, undefined, 'a network failure keeps the token');
});

test('signOut posts logout and ignores any failure', async () => {
  const { request, calls } = reqFrom({ 'POST /v1/admin/auth/logout': { status: 200, body: { ok: true } } });
  await signOutState(request);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  // a failing logout must not throw
  const bad = async () => { throw new ApiError(500, 'internal', 'boom'); };
  await signOutState(bad);
});

test('compareSemver and needsUpdate', () => {
  assert.equal(compareSemver('2.7.5', '2.7.5'), 0);
  assert.equal(compareSemver('2.8.0', '2.7.5'), 1);
  assert.equal(compareSemver('2.7.4', '2.7.5'), -1);
  assert.equal(compareSemver('3', '2.7.5'), 1);
  assert.equal(needsUpdate({ minimumAppVersion: '2.8.0' }, '2.7.5'), true, 'server needs a newer app');
  assert.equal(needsUpdate({ minimumAppVersion: '2.7.5' }, '2.7.5'), false);
  assert.equal(needsUpdate({ minimumAppVersion: '0.0.0' }, '2.7.5'), false);
  assert.equal(needsUpdate(null, '2.7.5'), false);
  assert.equal(needsUpdate({ minimumAppVersion: '2.8.0' }, ''), true, 'unknown app version is too old');
});

const good = { username: 'maria', displayName: 'Maria', password: 'x'.repeat(12), confirm: 'x'.repeat(12) };

test('validateSignup: username 3–40, name required, password 12–256 and matching', () => {
  assert.deepEqual(validateSignup(good), {});
  assert.equal(validateSignup({ ...good, username: 'ab' }).username, 'bad');
  assert.equal(validateSignup({ ...good, username: 'a'.repeat(41) }).username, 'bad');
  for (const u of ['Maria', 'ma ria', 'mária', 'ma@ria']) assert.equal(validateSignup({ ...good, username: u }).username, 'bad', u);
  assert.deepEqual(validateSignup({ ...good, username: 'ma.ri_a-1' }), {});
  assert.equal(validateSignup({ ...good, displayName: '  ' }).displayName, 'bad');
  assert.equal(validateSignup({ ...good, password: 'short', confirm: 'short' }).password, 'bad');
  assert.equal(validateSignup({ ...good, confirm: 'y'.repeat(12) }).confirm, 'mismatch');
});

test('register: 202 pending sends the body, never a key', async () => {
  const { request, calls } = reqFrom({ 'POST /v1/admin/auth/register': { status: 202, body: { status: 'pending' } } });
  const res = await attemptRegister(request, { ...good, username: ' maria ', device: 'Banditur · Mac' });
  assert.equal(res.outcome, SIGNUP.PENDING);
  assert.equal(res.key, undefined);
  assert.deepEqual(JSON.parse(calls[0].body), { username: 'maria', displayName: 'Maria', password: good.password, device: 'Banditur · Mac' });
});

test('register: 400 carries the fields, 409 username_taken and 429 are errors', async () => {
  let r = reqFrom({ 'POST /v1/admin/auth/register': { status: 400, body: { error: { code: 'bad_request', message: 'x', fields: { username: 'invalid' } } } } });
  let res = await attemptRegister(r.request, good);
  assert.equal(res.outcome, SIGNUP.INVALID);
  assert.deepEqual(res.fields, { username: 'invalid' });
  for (const [status, code] of [[409, 'username_taken'], [429, 'rate_limited'], [403, 'signup_disabled']]) {
    r = reqFrom({ 'POST /v1/admin/auth/register': { status, body: { error: { code, message: code } } } });
    res = await attemptRegister(r.request, good);
    assert.equal(res.outcome, SIGNUP.ERROR, code);
    assert.equal(res.error.code, code);
  }
});
