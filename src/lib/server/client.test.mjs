import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request, ApiError, baseUrl, setBaseUrl, isSafeBaseUrl, token, setToken, setOnUnauthorized } from './client.js';

// A fake localStorage so baseUrl()/token() work under node:test.
const map = new Map();
globalThis.localStorage = {
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
};

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('baseUrl: default, override, and blank drops back to the default', () => {
  assert.equal(baseUrl(), 'https://api.stcatherineband.org.mt');
  setBaseUrl('http://localhost:4000');
  assert.equal(baseUrl(), 'http://localhost:4000');
  setBaseUrl('   ');
  assert.equal(baseUrl(), 'https://api.stcatherineband.org.mt', 'blank drops the stored value');
});

test('token: store, read, clear', () => {
  assert.equal(token(), null);
  setToken('kz_abc');
  assert.equal(token(), 'kz_abc');
  setToken(null);
  assert.equal(token(), null);
});

test('ApiError is built from the {error:{code,message,fields}} envelope', async () => {
  const fetchImpl = async () => json({ error: { code: 'bad_request', message: 'Invalid login request', fields: { username: 'bad' } } }, 400);
  await assert.rejects(request('POST', '/v1/admin/auth/login', { body: {}, fetchImpl }), (e) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.status, 400);
    assert.equal(e.code, 'bad_request');
    assert.equal(e.message, 'Invalid login request');
    assert.deepEqual(e.fields, { username: 'bad' });
    return true;
  });
});

test('the stored token is sent as Authorization: Bearer', async () => {
  setToken('kz_abc');
  let seen = null;
  const fetchImpl = async (url, opts) => { seen = opts; return json({ ok: true }); };
  await request('GET', '/v1/admin/auth/me', { fetchImpl });
  assert.equal(seen.headers.Authorization, 'Bearer kz_abc');
  setToken(null);
});

test('query params are appended', async () => {
  let seenUrl = null;
  const fetchImpl = async (url) => { seenUrl = url; return json({ ok: true }); };
  await request('GET', '/v1/admin/users', { query: { status: 'active' }, fetchImpl });
  assert.match(seenUrl, /\/v1\/admin\/users\?status=active$/);
});

test('an idempotent POST sends an Idempotency-Key uuid and the same key as requestId in the body', async () => {
  let headers = null;
  let sentBody = null;
  const fetchImpl = async (url, opts) => { headers = opts.headers; sentBody = JSON.parse(opts.body); return json({ ok: true }); };
  await request('POST', '/v1/admin/events', { body: { a: 1 }, idempotent: true, fetchImpl });
  assert.match(headers['Idempotency-Key'], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(sentBody.requestId, headers['Idempotency-Key'], 'the body carries the same key as requestId');
  assert.equal(sentBody.a, 1, 'the rest of the body is untouched');
});

test('a body that already has a requestId keeps it', async () => {
  let sentBody = null;
  const fetchImpl = async (url, opts) => { sentBody = JSON.parse(opts.body); return json({ ok: true }); };
  await request('POST', '/v1/admin/events', { body: { requestId: 'keep-me', a: 1 }, idempotent: true, fetchImpl });
  assert.equal(sentBody.requestId, 'keep-me');
});

test('an explicit idempotencyKey is used as-is', async () => {
  let headers = null;
  const fetchImpl = async (url, opts) => { headers = opts.headers; return json({ ok: true }); };
  const key = '11111111-1111-4111-8111-111111111111';
  await request('POST', '/v1/admin/events', { body: {}, idempotencyKey: key, fetchImpl });
  assert.equal(headers['Idempotency-Key'], key);
});

test('a GET never carries an Idempotency-Key', async () => {
  let headers = null;
  const fetchImpl = async (url, opts) => { headers = opts.headers; return json({ ok: true }); };
  await request('GET', '/v1/meta', { idempotent: true, fetchImpl });
  assert.equal(headers['Idempotency-Key'], undefined);
});

test('an Idempotent-Replay answer is returned as the normal result', async () => {
  const fetchImpl = async () => json({ id: 5 }, 200, { 'idempotent-replay': 'true' });
  const data = await request('POST', '/v1/admin/events', { body: {}, idempotent: true, fetchImpl });
  assert.deepEqual(data, { id: 5 });
});

test('409 request_in_progress retries once after the Retry-After hint', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) return json({ error: { code: 'request_in_progress', message: 'still running' } }, 409, { 'retry-after': '1' });
    return json({ ok: true });
  };
  let slept = 0;
  const data = await request('POST', '/v1/admin/events', {
    body: {}, idempotent: true, fetchImpl,
    sleepFn: (ms) => { slept += ms; return Promise.resolve(); },
  });
  assert.equal(calls, 2, 'sent once, then retried');
  assert.equal(slept, 1000, 'waited the Retry-After (1s)');
  assert.deepEqual(data, { ok: true });
});

test('ApiError.retryAfter is attached when the header is present', async () => {
  const fetchImpl = async () => json({ error: { code: 'rate_limited', message: 'slow down' } }, 429, { 'retry-after': '30' });
  await assert.rejects(request('GET', '/v1/meta', { fetchImpl }), (e) => {
    assert.equal(e.status, 429);
    assert.equal(e.code, 'rate_limited');
    assert.equal(e.retryAfter, 30);
    return true;
  });
});

test('an empty (204) body reads as null, not a crash', async () => {
  const fetchImpl = async () => new Response(null, { status: 204 });
  const data = await request('POST', '/v1/admin/auth/logout', { fetchImpl });
  assert.equal(data, null);
});

test('setBaseUrl refuses plain http to a remote host, accepts https and local http', () => {
  setBaseUrl('');
  assert.equal(setBaseUrl('http://kazin.example.com'), false);
  assert.equal(baseUrl(), 'https://api.stcatherineband.org.mt', 'nothing saved');
  assert.equal(setBaseUrl('https://kazin.example.com'), true);
  assert.equal(baseUrl(), 'https://kazin.example.com');
  for (const u of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) assert.equal(isSafeBaseUrl(u), true, u);
  for (const u of ['ftp://x.com', 'kazin.example.com', 'http://127.0.0.1.evil.com']) assert.equal(isSafeBaseUrl(u), false, u);
  setBaseUrl('');
});

test('409 request_in_progress without Retry-After waits 1 s before the retry', async () => {
  let calls = 0;
  const fetchImpl = async () => (++calls === 1 ? json({ error: { code: 'request_in_progress', message: 'x' } }, 409) : json({ ok: true }));
  let slept = 0;
  await request('POST', '/v1/x', { body: {}, idempotent: true, fetchImpl, sleepFn: (ms) => { slept += ms; return Promise.resolve(); } });
  assert.equal(slept, 1000);
});

test('a 401 reports through setOnUnauthorized, except on the auth routes', async () => {
  let calls = 0;
  setOnUnauthorized(() => calls++);
  const fetchImpl = async () => json({ error: { code: 'unauthorized', message: 'expired' } }, 401);
  await assert.rejects(request('GET', '/v1/admin/boards', { fetchImpl }), () => true);
  assert.equal(calls, 1, 'a failed non-auth call reports once');
  await assert.rejects(request('POST', '/v1/admin/auth/login', { body: {}, fetchImpl }), () => true);
  assert.equal(calls, 1, 'the auth route never reports');
  setOnUnauthorized(null);
});
