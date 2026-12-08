// The app's server client. ONE server and ONE staff account for the whole app (lib/account.svelte.js, Settings → Kont);
// every server-backed page (Website now, Screen and Kalendarju later) shares them. With no server address a page
// answers from its local mock store; with an address the same request goes over fetch with
// `Authorization: Bearer kz_…` (the key from `POST /v1/admin/auth/login`). The server owns the accounts.
import { createWebsiteStore } from './website-store.js';
import { createScreenStore } from './screen-store.js';
import { createBrandStore } from './brand-store.js';
import { createPacksStore } from './packs-store.js';

export const SERVER_KEY = 'banditur_server';           // { url }
export const SESSION_KEY = 'banditur_session';         // { key, user, expiresAt }
const LEGACY_CONFIG_KEY = 'banditur_backend';           // before 2026-12-08 each page had its own address
export const BACKENDS = {
  website: { prefix: '', mock: createWebsiteStore },
  screen: { prefix: '/api/screen', mock: createScreenStore },   // its API is still to be developed
  brand: { prefix: '', mock: createBrandStore },
  packs: { prefix: '', mock: createPacksStore },
};

const readJson = (storage, k) => { try { return JSON.parse(storage.getItem(k) || 'null') ?? {}; } catch { return {}; } };

/** The server address, or '' (= sample data on this computer). Anything unreadable reads as "not set". */
export function readServerUrl(storage) {
  const url = readJson(storage, SERVER_KEY).url ?? readJson(storage, LEGACY_CONFIG_KEY).website?.url ?? '';
  return String(url).trim().replace(/\/+$/, '');
}
export function writeServerUrl(storage, url) {
  storage.setItem(SERVER_KEY, JSON.stringify({ url: String(url).trim() }));
}

/** The staff session: { key, user, expiresAt } or null. */
export function readSession(storage) {
  const s = readJson(storage, SESSION_KEY);
  return s && typeof s.key === 'string' && s.key ? s : null;
}
export function writeSession(storage, session) {
  storage.setItem(SESSION_KEY, JSON.stringify(session ?? null));
}

const endListeners = new Set();
/** Called when the server refuses the key (401) and the session is dropped. Returns an unsubscribe function. */
export function onSessionEnd(fn) { endListeners.add(fn); return () => endListeners.delete(fn); }

const withQuery = (path, query) => {
  const q = new URLSearchParams(Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  return q ? `${path}?${q}` : path;
};

/** Turn an `{error:{code,message,fields?}}` body into an Error with status, code, fields (+ `current`, `usedBy`). */
export function apiError(status, data) {
  const { error, ...extra } = data ?? {};
  return Object.assign(new Error(error?.message || `Żball ${status}`), { status, code: error?.code, fields: error?.fields, ...extra });
}

/** request({ method, path, query, body }) → parsed JSON (body may be FormData); throws Error with `.status`. */
export function createClient(name, storage, { fetchImpl = globalThis.fetch } = {}) {
  const spec = BACKENDS[name];
  const mock = spec.mock(storage);
  return {
    get live() { return !!readServerUrl(storage); },
    get session() { return readSession(storage); },
    /** Staff sign in (an account endpoint of the Każin API); keeps the key. Resolves to the staff profile. */
    async login(username, password, device = 'Banditur') {
      const r = await this.request({ method: 'POST', path: '/v1/admin/auth/login', body: { username, password, device } }, 'website');
      writeSession(storage, { key: r.key, user: r.user, expiresAt: r.expiresAt });
      return r.user;
    },
    /**
     * First-time sign-up (`POST /v1/admin/auth/register`): the account is made and the person is signed in at once
     * (the key stays until it is revoked). Resolves to the profile, or to null when the server wants an administrator
     * to approve the account first (`202 { pending: true }`).
     */
    async register({ username, displayName, password, inviteCode = '', device = 'Banditur' }) {
      const body = { username, displayName, password, device, ...(inviteCode ? { inviteCode } : {}) };
      const r = await this.request({ method: 'POST', path: '/v1/admin/auth/register', body }, 'website');
      if (r.pending || !r.key) return null;
      writeSession(storage, { key: r.key, user: r.user, expiresAt: r.expiresAt });
      return r.user;
    },
    /** Change the signed-in account's password (`POST /v1/admin/auth/password`). */
    async changePassword(current, next) {
      await this.request({ method: 'POST', path: '/v1/admin/auth/password', body: { current, new: next } }, 'website');
    },
    /** End the session; the key is dropped even when the server cannot be reached. */
    async logout() {
      try { await this.request({ method: 'POST', path: '/v1/admin/auth/logout' }, 'website'); } catch { /* the key goes either way */ }
      writeSession(storage, null);
    },
    /** A binary download (a watermark pack): resolves to a Blob. The mock answers { base64 }. */
    async blob(req) {
      const url = readServerUrl(storage), key = readSession(storage)?.key ?? null;
      if (!url) {
        const { base64 } = await this.request(req);
        return new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'application/zip' });
      }
      const res = await fetchImpl(url + spec.prefix + withQuery(req.path, req.query), { headers: key ? { authorization: `Bearer ${key}` } : {} });
      if (!res.ok) {
        if (res.status === 401 && key) { writeSession(storage, null); endListeners.forEach((fn) => fn()); }
        throw apiError(res.status, await res.json().catch(() => ({})));
      }
      return res.blob();
    },
    async request({ method = 'GET', path, query, body }, as = name) {
      const url = readServerUrl(storage), key = readSession(storage)?.key ?? null, target = BACKENDS[as];
      try {
        if (!url) return await (as === name ? mock : target.mock(storage)).request({ method, path, query, body, key });
        const headers = key ? { authorization: `Bearer ${key}` } : {};
        const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
        const isRaw = (typeof Blob !== 'undefined' && body instanceof Blob) || ArrayBuffer.isView(body);   // one part of an upload
        if (body && !isForm) headers['content-type'] = isRaw ? 'application/octet-stream' : 'application/json';
        const res = await fetchImpl(url + target.prefix + withQuery(path, query), {
          method, headers, body: method !== 'GET' && body ? (isForm || isRaw ? body : JSON.stringify(body)) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw apiError(res.status, data);
        return data;
      } catch (e) {
        if (e.status === 401 && path !== '/v1/admin/auth/login' && key) { writeSession(storage, null); endListeners.forEach((fn) => fn()); }   // the key is no good any more
        throw e;
      }
    },
  };
}
