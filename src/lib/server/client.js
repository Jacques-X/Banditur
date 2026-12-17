// Thin fetch wrapper for the kazin server API. Plain JS, no framework deps, so the node
// tests can import it. Reads the base URL and the session token from localStorage
// (`banditur_server_url`, `banditur_server_session`); every non-2xx answer becomes an
// ApiError built from the `{error:{code,message,fields}}` envelope. Idempotent POSTs send an
// `Idempotency-Key` uuid, honour `Idempotent-Replay` and retry once on 409 `request_in_progress`
// after the `Retry-After` hint. See README → Technical reference and DECISIONS.md.

const DEFAULT_URL = 'https://api.stcatherineband.org.mt';
const URL_KEY = 'banditur_server_url';
const SESSION_KEY = 'banditur_server_session';

/** localStorage when there is one (browser / Tauri webview); null in a plain node test. */
const store = () => (typeof globalThis !== 'undefined' && globalThis.localStorage) ? globalThis.localStorage : null;

export function baseUrl() {
  const v = store()?.getItem(URL_KEY);
  return v && v.trim() ? v.trim() : DEFAULT_URL;
}

/** True for an https URL, or an http one on this machine (localhost, 127.x, ::1): the session
 *  token travels in a Bearer header, so a remote server must be https. */
export function isSafeBaseUrl(url) {
  let u;
  try { u = new URL(String(url ?? '').trim()); } catch { return false; }
  if (u.protocol === 'https:') return true;
  if (u.protocol !== 'http:') return false;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

/** Save the API base URL. An empty value drops the stored one (back to the default).
 *  → false (nothing saved) when the URL is not safe (see isSafeBaseUrl). */
export function setBaseUrl(url) {
  const u = String(url ?? '').trim();
  if (!u) { store()?.removeItem(URL_KEY); return true; }
  if (!isSafeBaseUrl(u)) return false;
  store()?.setItem(URL_KEY, u);
  return true;
}

export function token() {
  const v = store()?.getItem(SESSION_KEY);
  return v || null;
}

/** Store (or, with null, drop) the session token. */
export function setToken(t) {
  if (t) store()?.setItem(SESSION_KEY, t);
  else store()?.removeItem(SESSION_KEY);
}

/** Set by the app (session.svelte.js) so a 401 can sign out and open Settings → Server. */
let onUnauthorized = null;

export function setOnUnauthorized(fn) {
  onUnauthorized = typeof fn === 'function' ? fn : null;
}

/** A 401 outside the auth routes means the session is gone: tell the app (once per failed call). */
export function reportUnauthorized(status, path) {
  if (Number(status) !== 401) return;
  const p = String(path ?? '');
  if (p.startsWith('/v1/admin/auth/')) return;
  if (onUnauthorized) onUnauthorized();
}

/** One API failure. `message` is the server's raw text; read it through friendlyError() or
 *  serverError(code, message) so the user sees a Maltese sentence. */
export class ApiError extends Error {
  constructor(status, code, message, fields = {}, retryAfter = null) {
    super(String(message ?? ''));
    this.name = 'ApiError';
    this.status = status;
    this.code = String(code ?? '');
    this.fields = fields && typeof fields === 'object' ? fields : {};
    this.retryAfter = retryAfter;
  }
}

function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function buildUrl(path, query) {
  const base = baseUrl().replace(/\/+$/, '');
  let url = base + (String(path).startsWith('/') ? path : `/${path}`);
  if (query && Object.keys(query).length) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) qs.set(k, String(v));
    const s = qs.toString();
    if (s) url += (url.includes('?') ? '&' : '?') + s;
  }
  return url;
}

/** Retry-After in seconds: a plain number, or an HTTP-date. Null when absent or unreadable. */
function retryAfterSeconds(res) {
  const raw = res?.headers?.get?.('retry-after');
  if (raw == null) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0) return n;
  const d = Date.parse(raw);
  if (Number.isFinite(d)) return Math.max(0, Math.ceil((d - Date.now()) / 1000));
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readJson(res) {
  try { return await res.json(); } catch { return null; }
}

/**
 * request(method, path, {body, query, idempotencyKey, signal, fetchImpl, sleepFn, idempotent})
 * → parsed JSON, or throws ApiError. `fetchImpl` / `sleepFn` are injectable for the tests;
 * `idempotent` (or an explicit `idempotencyKey`) sends an Idempotency-Key uuid on a POST, and
 * the same key as `requestId` in a plain-object JSON body that has none.
 */
export async function request(method, path, opts = {}) {
  const { body, query, idempotencyKey, signal, fetchImpl, sleepFn = sleep, idempotent = false } = opts;
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') throw new ApiError(0, 'network', 'fetch mhux disponibbli');

  const methodUp = String(method).toUpperCase();
  const headers = {};
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  let key = idempotencyKey || null;
  if (methodUp === 'POST' && (idempotent || key)) {
    if (!key) key = uuid();
    headers['Idempotency-Key'] = key;
  }
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    // An idempotent POST carries the key in the body too (requestId), so a replay of the
    // request returns the record the key created; a body that already has one is left alone.
    if (key && body !== null && typeof body === 'object' && !Array.isArray(body) && body.requestId === undefined) {
      payload = JSON.stringify({ ...body, requestId: key });
    } else {
      payload = JSON.stringify(body);
    }
  }

  const send = () => doFetch(buildUrl(path, query), { method: methodUp, headers, body: payload, signal });

  let res = await send();
  let data = await readJson(res);

  // Idempotent retry: the first request with this key is still running → wait the hint, send once more.
  if (methodUp === 'POST' && key && res.status === 409 && data?.error?.code === 'request_in_progress') {
    const wait = retryAfterSeconds(res);
    await sleepFn((wait ?? 1) * 1000);   // no hint: wait 1 s rather than hammer the server
    res = await send();
    data = await readJson(res);
  }

  if (!res.ok) reportUnauthorized(res.status, path);
  if (!res.ok) {
    const err = (data && data.error) || {};
    throw new ApiError(res.status, err.code, err.message, err.fields, retryAfterSeconds(res));
  }
  return data;
}
