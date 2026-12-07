// The Backend pages' API client. One client per backend (website, screen). With no URL set it answers from the
// local mock store; with a URL it sends the same request over fetch. Every call carries the app key
// (`X-Banditur-Key`) so the real APIs are not open to anyone who finds the address. No user logins (DECISIONS 2026-12-07).
import { createWebsiteStore } from './website-store.js';
import { createScreenStore } from './screen-store.js';

export const CONFIG_KEY = 'banditur_backend';
export const BACKENDS = { website: { prefix: '/api/website', mock: createWebsiteStore }, screen: { prefix: '/api/screen', mock: createScreenStore } };

/** { url, key } for a backend, from storage; anything unreadable reads as "not set" (mock). */
export function readConfig(storage, name) {
  try {
    const c = JSON.parse(storage.getItem(CONFIG_KEY) || 'null')?.[name];
    return { url: String(c?.url ?? '').trim().replace(/\/+$/, ''), key: String(c?.key ?? '').trim() };
  } catch { return { url: '', key: '' }; }
}
export function writeConfig(storage, name, cfg) {
  let all = {};
  try { all = JSON.parse(storage.getItem(CONFIG_KEY) || '{}') || {}; } catch { /* start over */ }
  storage.setItem(CONFIG_KEY, JSON.stringify({ ...all, [name]: { url: cfg.url.trim(), key: cfg.key.trim() } }));
}

/** request({ method, path, body }) → parsed JSON; throws Error with `.status` on a refusal. */
export function createClient(name, storage, { fetchImpl = globalThis.fetch } = {}) {
  const mock = BACKENDS[name].mock(storage);
  return {
    get live() { return !!readConfig(storage, name).url; },
    async request(req) {
      const { url, key } = readConfig(storage, name);
      if (!url) return mock.request(req);
      const res = await fetchImpl(url + BACKENDS[name].prefix + req.path, {
        method: req.method || 'GET',
        headers: { 'content-type': 'application/json', 'x-banditur-key': key },
        body: req.method && req.method !== 'GET' && req.body ? JSON.stringify(req.body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data.error || `Żball ${res.status}`), { status: res.status });
      return data;
    },
  };
}
