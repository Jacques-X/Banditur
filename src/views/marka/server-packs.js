// Watermark packs on the server (/v1/admin/watermark-packs): list, upload a zip (multipart,
// the zip in the part `file`, a FRESH Idempotency-Key uuid per upload), download the zip's
// bytes, delete. Plain JS with an injectable fetchImpl so the tests run without a server.
// The local packs (packs.svelte.js / wm_pack.rs, the .bwpack format) stay untouched on disk;
// while signed in the list shown is the server's, which is a different format (manifest.json
// with name + whole-number version, not the local banditur-watermark-pack).

import { request, ApiError, baseUrl, token } from '../../lib/server/client.js';

const P = '/v1/admin/watermark-packs';

const pickFetch = (impl) => impl || globalThis.fetch;

function authHeaders(extra = {}) {
  const t = token();
  return t ? { Authorization: `Bearer ${t}`, ...extra } : { ...extra };
}

async function readJson(res) {
  try { return await res.json(); } catch { return null; }
}

/** The {error:{code,message,fields}} envelope → ApiError; a 409 version conflict keeps `current`. */
function toApiError(res, data) {
  const err = (data && data.error) || {};
  const e = new ApiError(res.status, err.code, err.message, err.fields);
  if (data && data.current) e.current = data.current;
  return e;
}

function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** GET /v1/admin/watermark-packs?latest=true → the packs (highest version of each name). */
export async function listPacks(opts = {}) {
  const res = await request('GET', P, { query: { latest: 'true', limit: 200 }, fetchImpl: opts.fetchImpl });
  return Array.isArray(res?.packs) ? res.packs : [];
}

/** POST /v1/admin/watermark-packs, multipart, the zip in the part `file`. A fresh Idempotency-Key
 *  uuid per upload (unless one is given); a 409 version conflict throws an ApiError carrying
 *  `current` (the stored pack of that name). */
export async function uploadPack(zip, filename, opts = {}) {
  const fetch = pickFetch(opts.fetchImpl);
  if (typeof fetch !== 'function') throw new ApiError(0, 'network', 'fetch mhux disponibbli');
  const fd = new FormData();
  fd.append('file', zip, filename);
  const key = opts.idempotencyKey || uuid();
  const res = await fetch(`${baseUrl()}${P}`, { method: 'POST', headers: { ...authHeaders(), 'Idempotency-Key': key }, body: fd });
  const data = await readJson(res);
  if (!res.ok) throw toApiError(res, data);
  return data;
}

/** GET /v1/admin/watermark-packs/:id/download → the zip's bytes. */
export async function packBytes(pack, opts = {}) {
  const fetch = pickFetch(opts.fetchImpl);
  if (typeof fetch !== 'function') throw new ApiError(0, 'network', 'fetch mhux disponibbli');
  const id = pack?.id ? String(pack.id) : '';
  if (!id) throw new ApiError(400, 'bad_request', 'missing pack id');
  const res = await fetch(`${baseUrl()}${P}/${encodeURIComponent(id)}/download`, { headers: authHeaders() });
  if (!res.ok) throw toApiError(res, await readJson(res));
  return new Uint8Array(await res.arrayBuffer());
}

/** DELETE /v1/admin/watermark-packs/:id. */
export async function deletePack(id, opts = {}) {
  return request('DELETE', `${P}/${encodeURIComponent(String(id ?? ''))}`, { fetchImpl: opts.fetchImpl });
}
