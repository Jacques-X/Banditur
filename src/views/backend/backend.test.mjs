import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWebsiteStore } from './website-store.js';
import { createScreenStore } from './screen-store.js';
import { createClient, writeConfig } from './api.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
let n = 0;
const opts = { newId: () => `id${++n}`, now: () => '2026-12-07T10:00:00.000Z' };
const rejects = (p, status) => assert.rejects(p, (e) => e.status === status);

test('website: news and pages CRUD, slug rules, idempotent create', async () => {
  const { request: r } = createWebsiteStore(mem(), opts);
  const a = await r({ method: 'POST', path: '/news', body: { title: ' Aħbar ', request_id: 'x' } });
  assert.equal(a.title, 'Aħbar'); assert.equal(a.status, 'draft');
  assert.equal((await r({ method: 'POST', path: '/news', body: { title: 'Aħbar', request_id: 'x' } })).id, a.id);
  await rejects(r({ method: 'POST', path: '/news', body: { title: '' } }), 400);
  const p = await r({ method: 'POST', path: '/pages', body: { title: 'Ċentru Ġdid' } });
  assert.equal(p.slug, 'centru-gdid');
  await rejects(r({ method: 'POST', path: '/pages', body: { title: 'x', slug: 'centru-gdid' } }), 409);
  await rejects(r({ method: 'PATCH', path: '/pages/nope', body: {} }), 404);
  await r({ method: 'DELETE', path: `/news/${a.id}` });
  assert.ok(!(await r({ path: '/news' })).some((x) => x.id === a.id));
});

test('website: changes mark unpublished, publish clears, messages and settings', async () => {
  const { request: r } = createWebsiteStore(mem(), opts);
  assert.equal((await r({ path: '/overview' })).unpublished_changes, false);
  await r({ method: 'PATCH', path: '/settings', body: { site_title: 'X', evil: 1 } });
  const o = await r({ path: '/overview' });
  assert.equal(o.unpublished_changes, true); assert.equal(o.counts.unread_messages, 1);
  assert.equal((await r({ method: 'POST', path: '/publish' })).published_at, opts.now());
  assert.equal((await r({ path: '/overview' })).unpublished_changes, false);
  assert.equal((await r({ path: '/settings' })).evil, undefined);
  await r({ method: 'PATCH', path: '/messages/m1', body: { read: true } });
  assert.equal((await r({ path: '/overview' })).counts.unread_messages, 0);
});

test('screen: views validate, reorder, apply on the next poll', async () => {
  const { request: r } = createScreenStore(mem(), opts);
  const v = await r({ method: 'POST', path: '/screens/s1/views', body: { kind: 'poster', title: 'Festa', seconds: 12 } });
  await rejects(r({ method: 'POST', path: '/screens/s1/views', body: { kind: 'poster' } }), 400);
  await rejects(r({ method: 'POST', path: '/screens/s1/views', body: { kind: 'poster', title: 'a', seconds: 1 } }), 400);
  await rejects(r({ method: 'POST', path: '/screens/s1/views', body: { kind: 'text', text: 'a', from: '2026-12-09', to: '2026-12-01' } }), 400);
  assert.equal((await r({ path: '/screens' }))[0].pending, true);
  assert.equal((await r({ path: '/screens' }))[0].pending, false);
  await r({ method: 'POST', path: '/screens/s1/views/reorder', body: { ids: [v.id, 'v1'] } });
  assert.deepEqual((await r({ path: '/screens/s1/views' })).map((x) => x.id), [v.id, 'v1']);
  await rejects(r({ method: 'POST', path: '/screens/s1/views/reorder', body: { ids: ['v1'] } }), 400);
});

test('screen: override shows, expires and clears; screens add and remove', async () => {
  let t = '2026-12-07T10:00:00.000Z';
  const { request: r } = createScreenStore(mem(), { ...opts, now: () => t });
  await rejects(r({ method: 'PUT', path: '/screens/s1/override', body: { title: 'a', minutes: 0 } }), 400);
  await r({ method: 'PUT', path: '/screens/s1/override', body: { title: 'Għalaq', minutes: 30 } });
  assert.equal((await r({ path: '/screens' }))[0].override.title, 'Għalaq');
  t = '2026-12-07T11:00:00.000Z';
  assert.equal((await r({ path: '/screens' }))[0].override, null);
  const s = await r({ method: 'POST', path: '/screens', body: { name: 'Bar' } });
  await r({ method: 'DELETE', path: `/screens/${s.id}` });
  await rejects(r({ path: `/screens/${s.id}/views` }), 404);
});

test('client: mock without a URL, fetch with the app key when set', async () => {
  const st = mem(); const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => ({ hello: 1 }) }; };
  const c = createClient('website', st, { fetchImpl });
  assert.equal(c.live, false); assert.ok((await c.request({ path: '/overview' })).online); assert.equal(calls.length, 0);
  writeConfig(st, 'website', { url: 'https://x.test/', key: 'k1' });
  assert.deepEqual(await c.request({ path: '/overview' }), { hello: 1 });
  assert.equal(calls[0].url, 'https://x.test/api/website/overview'); assert.equal(calls[0].init.headers['x-banditur-key'], 'k1');
});
