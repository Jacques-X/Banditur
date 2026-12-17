import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, setToken } from './client.js';
import {
  DEFAULT_LIMITS, kindOf, partSize, totalParts, sha256Hex, readLimits, startUpload, uploadState,
  sendPart, completeUpload, abortUpload, uploadFile,
} from './uploads.js';

const map = new Map();
globalThis.localStorage = {
  getItem: (k) => (map.has(k) ? map.get(k) : null),
  setItem: (k, v) => map.set(k, String(v)),
  removeItem: (k) => map.delete(k),
};
setToken('kz_test');

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const bytes = (n) => new Uint8Array(n).fill(7);

/** A fake server: start, state, parts (numbered from 0), complete, abort. Records what was sent. */
function fakeServer({ chunkSize = 4, size = 10, partsHave = [], completeStatus = 201 } = {}) {
  const calls = [];
  const total = totalParts(size, chunkSize);
  return {
    calls,
    fetchImpl: async (url, opts) => {
      calls.push({ method: opts.method, url: String(url), headers: opts.headers || {}, body: opts.body });
      const u = String(url);
      if (u.endsWith('/v1/admin/media/uploads') && opts.method === 'POST') {
        return json({ uploadId: 'up-1', chunkSize, totalParts: total, expiresAt: '2026-12-16T00:00:00Z' }, 201);
      }
      if (u.endsWith('/v1/admin/media') && opts.method === 'POST') {
        return json({ media: { id: 'm9', url: '/v1/media/m9' } }, 201);
      }
      if (/\/v1\/admin\/media\/uploads\/up-1\/parts\/\d+$/.test(u) && opts.method === 'PUT') {
        return json({ uploadId: 'up-1', part: Number(u.split('/').pop()), bytes: opts.body?.byteLength ?? 0, received: 1 });
      }
      if (u.endsWith('/v1/admin/media/uploads/up-1') && opts.method === 'GET') {
        return json({ uploadId: 'up-1', status: 'open', filename: 'a.jpg', contentType: 'image/jpeg', kind: 'image', chunkSize, size, totalParts: total, parts: [...partsHave], expiresAt: '2026-12-16T00:00:00Z' });
      }
      if (u.endsWith('/v1/admin/media/uploads/up-1/complete') && opts.method === 'POST') {
        return json({ kind: 'image', media: { id: 'm-1', url: '/v1/media/m-1/a.webp', width: 100, height: 200 } }, completeStatus);
      }
      if (u.endsWith('/v1/admin/media/uploads/up-1') && opts.method === 'DELETE') return json({ ok: true });
      return json({ error: { code: 'not_found', message: 'no route' } }, 404);
    },
  };
}

test('kindOf maps the accepted types and refuses the rest', () => {
  assert.equal(kindOf('image/jpeg'), 'image');
  assert.equal(kindOf('video/mp4'), 'video');
  assert.equal(kindOf('application/zip'), 'zip');
  assert.equal(kindOf('text/plain'), null);
});

test('partSize: every part is chunkSize, the last (index totalParts - 1) carries the rest', () => {
  assert.equal(totalParts(10, 4), 3);
  assert.equal(partSize(0, 10, 4), 4);
  assert.equal(partSize(1, 10, 4), 4);
  assert.equal(partSize(2, 10, 4), 2, 'last part = size - (totalParts - 1) * chunkSize');
});

test('sha256Hex is lowercase hex', async () => {
  const h = await sha256Hex(new Uint8Array([1, 2, 3]));
  assert.match(h, /^[0-9a-f]{64}$/);
});

test('the whole flow: start → parts → complete', async () => {
  const srv = fakeServer({ chunkSize: 4, size: 10 });
  const progress = [];
  const result = await uploadFile({
    name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10),
    fetchImpl: srv.fetchImpl,
    onProgress: (done, total) => progress.push([done, total]),
  });
  assert.equal(result.kind, 'image');
  assert.equal(result.url, '/v1/media/m-1/a.webp');
  assert.equal(result.id, 'm-1');
  const puts = srv.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 3, 'one PUT per part');
  assert.equal(puts[2].body.byteLength, 2, 'the last part carries the rest');
  assert.deepEqual(progress.at(-1), [10, 10], 'progress ends at the whole size');
  assert.ok(srv.calls.some((c) => c.method === 'POST' && c.url.endsWith('/complete')));
});

test('each upload starts with a fresh Idempotency-Key uuid and requestId', async () => {
  const srv = fakeServer();
  await uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10), fetchImpl: srv.fetchImpl });
  await uploadFile({ name: 'b.mp4', contentType: 'video/mp4', bytes: bytes(10), fetchImpl: srv.fetchImpl });
  const starts = srv.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/v1/admin/media/uploads'));
  const keys = starts.map((c) => c.headers['Idempotency-Key']);
  assert.equal(keys.length, 2);
  for (const k of keys) assert.match(k, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(keys[0], keys[1], 'a fresh key per upload');
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  for (const c of starts) {
    const body = JSON.parse(c.body);
    assert.match(body.requestId, uuidRe, 'the start body carries a fresh requestId');
  }
});

test('resume: a stored uploadId sends only the parts the server lacks', async () => {
  const srv = fakeServer({ chunkSize: 4, size: 10, partsHave: [0, 1] });
  let stored = null;
  const persist = {
    load: () => stored,
    save: (s) => { stored = s; },
    clear: () => { stored = null; },
  };
  const sha = await sha256Hex(bytes(10));
  stored = { uploadId: 'up-1', filename: 'a.mp4', contentType: 'video/mp4', size: 10, sha256: sha, path: '/x/a.mp4', chunkSize: 4, totalParts: 3, sent: [] };
  const result = await uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10), persist, fetchImpl: srv.fetchImpl });
  assert.equal(result.url, '/v1/media/m-1/a.webp');
  const puts = srv.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 1, 'only the missing part is sent');
  assert.ok(String(puts[0].url).endsWith('/parts/2'), 'the last part (index 2) is the one missing');
  assert.equal(stored, null, 'the stored state is cleared on completion');
  assert.ok(!srv.calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/admin/media/uploads')), 'no fresh start on resume');
});

test('resume: a state endpoint that 404s (expired/aborted) starts a fresh upload', async () => {
  const srv = fakeServer();
  const sha = await sha256Hex(bytes(10));
  let stored = { uploadId: 'up-1', filename: 'a.mp4', contentType: 'video/mp4', size: 10, sha256: sha, chunkSize: 4, totalParts: 3, sent: [] };
  const persist = { load: () => stored, save: (s) => { stored = s; }, clear: () => { stored = null; } };
  const fetchImpl = async (url, opts) => {
    if (String(url).endsWith('/v1/admin/media/uploads/up-1') && opts.method === 'GET') {
      return json({ error: { code: 'not_found', message: 'gone' } }, 404);
    }
    return srv.fetchImpl(url, opts);
  };
  const result = await uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10), persist, fetchImpl });
  assert.equal(result.url, '/v1/media/m-1/a.webp');
  assert.equal(srv.calls.filter((c) => c.method === 'PUT').length, 3, 'every part sent again');
});

test('a stored state for a different file starts fresh instead of resuming', async () => {
  const srv = fakeServer();
  let stored = { uploadId: 'up-1', filename: 'other.png', contentType: 'image/png', size: 99, sha256: 'x', chunkSize: 4, totalParts: 25, sent: [0] };
  const persist = { load: () => stored, save: (s) => { stored = s; }, clear: () => { stored = null; } };
  await uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10), persist, fetchImpl: srv.fetchImpl });
  const puts = srv.calls.filter((c) => c.method === 'PUT');
  assert.equal(puts.length, 3, 'all parts sent for the new file');
});

test('cancel (abort) deletes the upload and clears the stored state', async () => {
  const srv = fakeServer();
  let stored = null;
  const persist = { load: () => stored, save: (s) => { stored = s; }, clear: () => { stored = null; } };
  const controller = new AbortController();
  const p = uploadFile({
    name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10), persist, fetchImpl: srv.fetchImpl,
    signal: controller.signal,
    onProgress: () => controller.abort(),
  });
  await assert.rejects(p, (e) => e.name === 'AbortError' || controller.signal.aborted);
  assert.ok(srv.calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/v1/admin/media/uploads/up-1')), 'the upload was aborted on the server');
  assert.equal(stored, null, 'nothing stays stored');
});

test('a server error becomes an ApiError from the envelope', async () => {
  const srv = fakeServer();
  const fetchImpl = async (url, opts) => {
    if (String(url).endsWith('/complete')) return json({ error: { code: 'bad_request', message: 'sha mismatch', fields: { sha256: 'bad' } }, }, 400);
    return srv.fetchImpl(url, opts);
  };
  await assert.rejects(uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10), fetchImpl }), (e) => {
    assert.ok(e instanceof ApiError);
    assert.equal(e.status, 400);
    assert.equal(e.code, 'bad_request');
    assert.deepEqual(e.fields, { sha256: 'bad' });
    return true;
  });
});

test('a size over the kind limit is refused before anything is sent', async () => {
  const srv = fakeServer({ chunkSize: 4, size: 10 });
  const big = bytes(DEFAULT_LIMITS.imageMaxBytes + 1);   // over the 10 MiB image default
  await assert.rejects(
    uploadFile({ name: 'big.jpg', contentType: 'image/jpeg', bytes: big, fetchImpl: srv.fetchImpl }),
    (e) => e.status === 413 && e.code === 'too_large' && /too large/.test(e.message),
  );
  assert.equal(srv.calls.filter((c) => c.method === 'POST').length, 0, 'no start was sent');
});

test('an unsupported content type is refused', async () => {
  await assert.rejects(
    uploadFile({ name: 'a.txt', contentType: 'text/plain', bytes: bytes(10), fetchImpl: fakeServer().fetchImpl }),
    (e) => e.status === 400 && e.code === 'bad_request',
  );
});

test('readLimits falls back to the defaults when the server cannot be reached', async () => {
  const limits = await readLimits({ fetchImpl: async () => json({ error: { code: 'unauthorized', message: 'no' } }, 401) });
  assert.equal(limits.chunkSize, 50 * 1024 * 1024);
  assert.equal(limits.imageMaxBytes, 10 * 1024 * 1024);
});

test('sendPart carries the auth header and octet-stream content type', async () => {
  let seen = null;
  await sendPart('up-1', 2, bytes(4), { fetchImpl: async (url, opts) => { seen = { url: String(url), ...opts }; return json({ ok: true }); } });
  assert.equal(seen.headers.Authorization, 'Bearer kz_test');
  assert.equal(seen.headers['Content-Type'], 'application/octet-stream');
  assert.ok(seen.url.endsWith('/v1/admin/media/uploads/up-1/parts/2'));
});

test('a completed stored file (video/PDF/zip) returns its downloadUrl', async () => {
  const srv = fakeServer({ chunkSize: 4, size: 10 });
  const fetchImpl = async (url, opts) => {
    if (String(url).endsWith('/complete')) return json({ kind: 'file', file: { id: 'f-1', downloadUrl: '/v1/admin/media/files/f-1' } }, 201);
    return srv.fetchImpl(url, opts);
  };
  const result = await uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: bytes(10), fetchImpl });
  assert.equal(result.kind, 'file');
  assert.equal(result.url, '/v1/admin/media/files/f-1');
});

test('resume: part numbers the server returns as strings still count as sent', async () => {
  const data = bytes(10);
  const sha256 = await sha256Hex(data);
  const srv = fakeServer({ chunkSize: 4, size: 10, partsHave: ['0', '1'] });
  let saved = { uploadId: 'up-1', filename: 'a.mp4', contentType: 'video/mp4', size: 10, sha256, path: '', chunkSize: 4, totalParts: 3, sent: [] };
  const persist = { load: () => saved, save: (s) => { saved = s; }, clear: () => { saved = null; } };
  await uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: data, fetchImpl: srv.fetchImpl, persist });
  assert.equal(srv.calls.filter((c) => c.method === 'PUT').length, 1, 'only part 2 was sent');
});

test('a 413 on a part aborts the server upload and clears the stored state', async () => {
  const data = bytes(10);
  const srv = fakeServer({ chunkSize: 4, size: 10 });
  const inner = srv.fetchImpl;
  let saved = null;
  const persist = { load: () => saved, save: (s) => { saved = s; }, clear: () => { saved = null; } };
  const fetchImpl = async (url, opts) => (opts.method === 'PUT'
    ? json({ error: { code: 'too_large', message: 'part too large' } }, 413)
    : inner(url, opts));
  await assert.rejects(uploadFile({ name: 'a.mp4', contentType: 'video/mp4', bytes: data, fetchImpl, persist }), (e) => e.status === 413);
  assert.equal(saved, null, 'state cleared');
  assert.ok(srv.calls.some((c) => c.method === 'DELETE'), 'server upload aborted');
});

test('a small jpeg goes up in one shot: POST /v1/admin/media, no parts', async () => {
  const srv = fakeServer();
  const result = await uploadFile({ name: 'a.jpg', contentType: 'image/jpeg', bytes: bytes(10), fetchImpl: srv.fetchImpl });
  assert.equal(result.kind, 'image');
  assert.equal(result.url, '/v1/media/m9');
  assert.equal(result.id, 'm9');
  assert.equal(srv.calls.filter((c) => c.method === 'PUT').length, 0, 'no part was sent');
  assert.ok(srv.calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/admin/media')), 'the one-shot request went to /v1/admin/media');
  assert.ok(!srv.calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/admin/media/uploads')), 'no chunked start');
});
