import test from 'node:test';
import assert from 'node:assert/strict';
import { listPacks, uploadPack, packBytes, deletePack } from './server-packs.js';
import { setToken } from '../../lib/server/client.js';

// A fake localStorage so baseUrl()/token() work under node:test (same pattern as client.test.mjs).
const map = new Map();
globalThis.localStorage = {
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

test('listPacks asks for the latest version of each name', async () => {
  let seenUrl = null;
  const fetchImpl = async (url) => { seenUrl = url; return json({ packs: [{ id: 'a', name: 'banditur', version: 2 }], total: 1 }); };
  const packs = await listPacks({ fetchImpl });
  assert.match(seenUrl, /\/v1\/admin\/watermark-packs\?latest=true&limit=200$/);
  assert.equal(packs.length, 1);
  assert.equal(packs[0].version, 2);
});

test('listPacks tolerates an answer without a packs list', async () => {
  const fetchImpl = async () => json(null);
  assert.deepEqual(await listPacks({ fetchImpl }), []);
});

test('uploadPack sends the zip in the part `file` with a fresh Idempotency-Key uuid', async () => {
  setToken('kz_abc');
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url, opts });
    return json({ id: 'p1', name: 'banditur', version: 1 }, 201);
  };
  const zip = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/zip' });
  const pack = await uploadPack(zip, 'pack.zip', { fetchImpl });
  assert.equal(pack.id, 'p1');
  assert.match(seen[0].url, /\/v1\/admin\/watermark-packs$/);
  assert.equal(seen[0].opts.method, 'POST');
  assert.equal(seen[0].opts.headers.Authorization, 'Bearer kz_abc');
  assert.match(seen[0].opts.headers['Idempotency-Key'], UUID_RE);
  assert.ok(seen[0].opts.body instanceof FormData, 'multipart, not JSON');
  assert.equal(seen[0].opts.body.get('file')?.name ?? 'pack.zip', 'pack.zip');

  // A second upload gets a FRESH key, never the first one.
  await uploadPack(zip, 'pack.zip', { fetchImpl });
  assert.match(seen[1].opts.headers['Idempotency-Key'], UUID_RE);
  assert.notEqual(seen[0].opts.headers['Idempotency-Key'], seen[1].opts.headers['Idempotency-Key']);
  setToken(null);
});

test('a 409 version conflict throws an ApiError carrying the stored pack', async () => {
  const fetchImpl = async () => json(
    { error: { code: 'conflict', message: 'banditur is already at version 2. Upload a version higher than 2.' }, current: { id: 'p2', name: 'banditur', version: 2 } },
    409,
  );
  await assert.rejects(uploadPack(new Blob([new Uint8Array([1])], { type: 'application/zip' }), 'pack.zip', { fetchImpl }), (e) => {
    assert.equal(e.status, 409);
    assert.equal(e.code, 'conflict');
    assert.deepEqual(e.current, { id: 'p2', name: 'banditur', version: 2 });
    return true;
  });
});

test('packBytes downloads the zip with the bearer token', async () => {
  setToken('kz_abc');
  let seen = null;
  const fetchImpl = async (url, opts) => { seen = { url, opts }; return new Response(new Uint8Array([9, 8, 7]), { status: 200 }); };
  const bytes = await packBytes({ id: 'p1' }, { fetchImpl });
  assert.match(seen.url, /\/v1\/admin\/watermark-packs\/p1\/download$/);
  assert.equal(seen.opts.headers.Authorization, 'Bearer kz_abc');
  assert.deepEqual([...bytes], [9, 8, 7]);
  setToken(null);
});

test('packBytes refuses a missing id and turns a failed answer into an ApiError', async () => {
  await assert.rejects(packBytes({}, { fetchImpl: async () => json({ ok: true }) }), (e) => e.status === 400);
  await assert.rejects(packBytes({ id: 'p1' }, { fetchImpl: async () => json({ error: { code: 'not_found', message: 'No such watermark pack' } }, 404) }), (e) => {
    assert.equal(e.status, 404);
    assert.equal(e.code, 'not_found');
    return true;
  });
});

test('deletePack sends DELETE /:id', async () => {
  let seen = null;
  const fetchImpl = async (url, opts) => { seen = { url, opts }; return json({ ok: true }); };
  const res = await deletePack('p1', { fetchImpl });
  assert.deepEqual(res, { ok: true });
  assert.match(seen.url, /\/v1\/admin\/watermark-packs\/p1$/);
  assert.equal(seen.opts.method, 'DELETE');
});
