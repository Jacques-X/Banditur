// The Backend pages' API client, one per backend (website, screen). With no address set it answers from the local
// mock store; with an address it sends the same request over fetch.
//  · website: the Każin API. Staff sign in (`POST /v1/admin/auth/login`) and the returned key goes out as
//    `Authorization: Bearer kz_…`; the session is kept in storage until it ends or is refused (401).
//  · screen: its API is still to be developed; it keeps the shared app key (`X-Banditur-Key`) for now.
import { createWebsiteStore } from './website-store.js';
import { createScreenStore } from './screen-store.js';

export const CONFIG_KEY = 'banditur_backend';
export const SESSION_KEY = 'banditur_backend_session';
export const BACKENDS = {
  website: { prefix: '', auth: 'staff', mock: createWebsiteStore },
  screen: { prefix: '/api/screen', auth: 'appkey', mock: createScreenStore },
};

const readJson = (storage, k) => { try { return JSON.parse(storage.getItem(k) || 'null') ?? {}; } catch { return {}; } };

/** { url, key } for a backend, from storage; anything unreadable reads as "not set" (mock). */
export function readConfig(storage, name) {
  const c = readJson(storage, CONFIG_KEY)[name];
  return { url: String(c?.url ?? '').trim().replace(/\/+$/, ''), key: String(c?.key ?? '').trim() };
}
export function writeConfig(storage, name, cfg) {
  storage.setItem(CONFIG_KEY, JSON.stringify({ ...readJson(storage, CONFIG_KEY), [name]: { url: cfg.url.trim(), key: cfg.key.trim() } }));
}

/** The staff session of a backend: { key, user, expiresAt } or null. */
export function readSession(storage, name) {
  const s = readJson(storage, SESSION_KEY)[name];
  return s && typeof s.key === 'string' && s.key ? s : null;
}
export function writeSession(storage, name, session) {
  const all = readJson(storage, SESSION_KEY);
  if (session) all[name] = session; else delete all[name];
  storage.setItem(SESSION_KEY, JSON.stringify(all));
}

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
    get live() { return !!readConfig(storage, name).url; },
    get session() { return spec.auth === 'staff' ? readSession(storage, name) : null; },
    /** Staff sign in; keeps the key. Resolves to the staff profile. */
    async login(username, password, device = 'Banditur') {
      const r = await this.request({ method: 'POST', path: '/v1/admin/auth/login', body: { username, password, device } });
      writeSession(storage, name, { key: r.key, user: r.user, expiresAt: r.expiresAt });
      return r.user;
    },
    /** End the session; the key is dropped even when the server cannot be reached. */
    async logout() {
      try { await this.request({ method: 'POST', path: '/v1/admin/auth/logout' }); } catch { /* the key goes either way */ }
      writeSession(storage, name, null);
    },
    async request({ method = 'GET', path, query, body }) {
      const { url, key } = readConfig(storage, name);
      const staffKey = spec.auth === 'staff' ? readSession(storage, name)?.key ?? null : null;
      try {
        if (!url) return await mock.request({ method, path, query, body, key: staffKey });
        const headers = spec.auth === 'staff' ? (staffKey ? { authorization: `Bearer ${staffKey}` } : {}) : { 'x-banditur-key': key };
        const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
        if (body && !isForm) headers['content-type'] = 'application/json';
        const res = await fetchImpl(url + spec.prefix + withQuery(path, query), {
          method, headers, body: method !== 'GET' && body ? (isForm ? body : JSON.stringify(body)) : undefined,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw apiError(res.status, data);
        return data;
      } catch (e) {
        if (e.status === 401 && spec.auth === 'staff' && path !== '/v1/admin/auth/login') writeSession(storage, name, null);   // the key is no good any more
        throw e;
      }
    },
  };
}
