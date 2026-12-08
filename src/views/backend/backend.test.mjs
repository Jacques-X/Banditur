import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWebsiteStore } from './website-store.js';
import { createScreenStore } from './screen-store.js';
import { createBrandStore } from './brand-store.js';
import { createPacksStore } from './packs-store.js';
import { uploadFile, fileProblem, needsParts, kindOf } from './upload.js';
import { createSha256, sha256Blob } from './sha256.js';
import { createHash } from 'node:crypto';
import { createClient, writeServerUrl, readServerUrl, readSession, onSessionEnd } from './api.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
let n = 0;
const opts = { newId: () => `id${++n}`, now: () => '2026-12-07T10:00:00.000Z' };
const rejects = (p, status) => assert.rejects(p, (e) => e.status === status);

const A = '/v1/admin';
async function signedIn(st = mem()) {
  const store = createWebsiteStore(st, opts);
  const { key } = await store.request({ method: 'POST', path: `${A}/auth/login`, body: { username: 'maria', password: 'x', device: 'd' } });
  return (req) => store.request({ ...req, key });
}

test('website: staff login, locked account, no key → 401, logout ends the key', async () => {
  const store = createWebsiteStore(mem(), opts);
  await rejects(store.request({ path: `${A}/pages` }), 401);
  await rejects(store.request({ method: 'POST', path: `${A}/auth/login`, body: { username: 'locked', password: 'x', device: 'd' } }), 423);
  await rejects(store.request({ method: 'POST', path: `${A}/auth/login`, body: { username: '', password: 'x', device: 'd' } }), 400);
  const { key, user } = await store.request({ method: 'POST', path: `${A}/auth/login`, body: { username: 'maria', password: 'x', device: 'd' } });
  assert.ok(key.startsWith('kz_')); assert.equal(user.username, 'maria');
  assert.equal((await store.request({ path: `${A}/pages`, key })).total, 2);
  await store.request({ method: 'POST', path: `${A}/auth/logout`, key });
  await rejects(store.request({ path: `${A}/pages`, key }), 401);
});

test('register: no key, pending until approved; login says pending_approval; then it works', async () => {
  const store = createWebsiteStore(mem(), opts);
  const reg = (b) => store.request({ method: 'POST', path: `${A}/auth/register`, body: { username: 'Maria', displayName: 'Maria B', password: 'long enough pw', device: 'd', ...b } });
  const login = () => store.request({ method: 'POST', path: `${A}/auth/login`, body: { username: 'maria', password: 'long enough pw', device: 'd' } });
  assert.deepEqual(await reg({}), { status: 'pending' });
  await assert.rejects(login(), (e) => e.status === 403 && e.code === 'pending_approval');
  const { key, user } = await login();                                    // the mock's administrator approves on the second try
  assert.ok(key.startsWith('kz_')); assert.equal(user.displayName, 'Maria B'); assert.equal(user.role, 'banditur');
  await assert.rejects(reg({}), (e) => e.status === 409 && e.code === 'username_taken');
  await assert.rejects(reg({ username: 'x', password: 'long enough pw' }), (e) => e.status === 400 && !!e.fields.username);
  await assert.rejects(reg({ username: 'other', password: 'short' }), (e) => e.status === 400 && !!e.fields.password);
  await rejects(reg({ username: 'other', displayName: '' }), 400);
});

test('client: register keeps no session (waits for approval)', async () => {
  const st = mem(); const c = createClient('website', st);
  assert.equal(await c.register({ username: 'karl', displayName: 'Karl', password: 'long enough pw' }), undefined);
  assert.equal(c.session, null);
  await assert.rejects(c.login('karl', 'long enough pw'), (e) => e.code === 'pending_approval');
  assert.equal((await c.login('karl', 'long enough pw')).displayName, 'Karl'); assert.ok(c.session);
});

test('website: pages are per route and language, with revisions and conflicts', async () => {
  const r = await signedIn();
  const mt = { route: '/dwarna/', locale: 'mt', title: 'Dwarna', blocks: [{ type: 'list', items: ['a'] }] };
  const p = await r({ method: 'POST', path: `${A}/pages`, body: mt });
  assert.equal(p.revision, 1); assert.equal(p.status, 'draft'); assert.equal(p.blocks[0].ordered, false);
  await rejects(r({ method: 'POST', path: `${A}/pages`, body: mt }), 409);
  await r({ method: 'POST', path: `${A}/pages`, body: { ...mt, locale: 'en' } });
  await rejects(r({ method: 'POST', path: `${A}/pages`, body: { ...mt, route: 'Bad Route' } }), 400);
  await rejects(r({ method: 'POST', path: `${A}/pages`, body: { ...mt, route: '/x/', blocks: [{ type: 'nope' }] } }), 400);
  const q = { route: '/dwarna/', locale: 'mt' };
  const up = await r({ method: 'PATCH', path: `${A}/pages/item`, query: q, body: { revision: 1, title: 'Ġdid', status: 'published' } });
  assert.equal(up.revision, 2); assert.equal(up.title, 'Ġdid');
  await assert.rejects(r({ method: 'PATCH', path: `${A}/pages/item`, query: q, body: { revision: 1, title: 'Qadim' } }),
    (e) => e.status === 409 && e.code === 'conflict' && e.current.revision === 2);
  const list = await r({ path: `${A}/pages`, query: { locale: 'mt', status: 'published', q: 'dwar' } });
  assert.deepEqual(list.pages.map((x) => x.route), ['/dwarna/']); assert.equal(list.pages[0].blocks, undefined);
  await r({ method: 'DELETE', path: `${A}/pages/item`, query: q });
  await rejects(r({ path: `${A}/pages/item`, query: q }), 404);
});

test('website: activities validate slug and date; when filter', async () => {
  const r = await signedIn();
  const base = { slug: 'kwiz', locale: 'mt', title: 'Kwiz', date: '2020-01-01' };
  await rejects(r({ method: 'POST', path: `${A}/activities`, body: { ...base, slug: 'Bad Slug' } }), 400);
  await rejects(r({ method: 'POST', path: `${A}/activities`, body: { ...base, date: 'ghada' } }), 400);
  const a = await r({ method: 'POST', path: `${A}/activities`, body: base });
  assert.equal(a.route, '/activities/kwiz/');
  const past = await r({ path: `${A}/activities`, query: { when: 'past' } });
  assert.deepEqual(past.activities.map((x) => x.slug), ['kwiz']);
  assert.equal((await r({ path: `${A}/activities`, query: { when: 'upcoming' } })).activities.some((x) => x.slug === 'kwiz'), false);
});

test('website: forms are contact messages only; notes and handled; the secretary\'s statuses are refused', async () => {
  const r = await signedIn();
  const list = await r({ path: `${A}/forms`, query: { form: 'contact' } });
  assert.equal(list.total, 1); assert.equal((await r({ path: `${A}/forms` })).total, 1);      // the membership application is never listed
  assert.equal((await r({ path: `${A}/forms`, query: { form: 'membership' } })).total, 0);
  await rejects(r({ path: `${A}/forms/f2` }), 404);
  const f = await r({ method: 'PATCH', path: `${A}/forms/f1`, body: { status: 'handled', note: 'Wieġbt bl-email' } });
  assert.equal(f.status, 'handled'); assert.equal(f.note, 'Wieġbt bl-email'); assert.ok(f.decidedAt); assert.ok(f.handledBy.displayName);
  await rejects(r({ method: 'PATCH', path: `${A}/forms/f1`, body: { status: 'approved' } }), 403);
  await rejects(r({ method: 'PATCH', path: `${A}/forms/f1`, body: { status: 'zzz' } }), 400);
  assert.equal((await r({ path: `${A}/forms`, query: { status: 'new' } })).total, 0);
});

test('website: media upload, alt text, delete refused while in use', async () => {
  const r = await signedIn();
  await rejects(r({ method: 'POST', path: `${A}/media`, body: { file: { name: 'a.zip', type: 'application/zip', size: 5 } } }), 415);
  await rejects(r({ method: 'POST', path: `${A}/media`, body: { file: { name: 'a.mp4', type: 'video/mp4', size: 5 } } }), 400);   // videos go in parts
  await rejects(r({ method: 'POST', path: `${A}/media`, body: { file: { name: 'a.png', type: 'image/png', size: 99_000_000 } } }), 413);
  const m = await r({ method: 'POST', path: `${A}/media`, body: { file: { name: 'a.png', type: 'image/png', size: 5 }, alt_mt: 'x' } });
  assert.equal(m.altMt, 'x');
  assert.equal((await r({ method: 'PATCH', path: `${A}/media/${m.id}`, body: { alt_en: 'y' } })).altEn, 'y');
  await r({ method: 'POST', path: `${A}/pages`, body: { route: '/g/', locale: 'mt', title: 'G', blocks: [{ type: 'image', src: m.url }] } });
  await assert.rejects(r({ method: 'DELETE', path: `${A}/media/${m.id}` }), (e) => e.status === 409 && e.usedBy[0] === '/g/ (mt)');
  await r({ method: 'DELETE', path: `${A}/pages/item`, query: { route: '/g/', locale: 'mt' } });
  await r({ method: 'DELETE', path: `${A}/media/${m.id}` });
});

test('website: site settings use revisions; password change', async () => {
  const r = await signedIn();
  const s0 = await r({ path: `${A}/site-settings` });
  assert.equal(typeof s0.revision, 'number'); assert.ok(s0.siteTitle);
  const s = await r({ method: 'PUT', path: `${A}/site-settings`, body: { revision: s0.revision, siteTitle: { mt: 'Ġdid', en: 'New' }, social: { facebook: 'https://facebook.com/x' } } });
  assert.equal(s.siteTitle.mt, 'Ġdid'); assert.equal(s.revision, s0.revision + 1); assert.equal(s.social.facebook, 'https://facebook.com/x');
  await assert.rejects(r({ method: 'PUT', path: `${A}/site-settings`, body: { revision: s0.revision, contactPhone: '1' } }), (e) => e.status === 409 && !!e.current);
  await rejects(r({ path: `${A}/settings` }), 403);
  assert.equal((await r({ method: 'POST', path: `${A}/publish` })).ok, true);
  await rejects(r({ method: 'POST', path: `${A}/auth/password`, body: { current: 'x', new: 'short' } }), 400);
  assert.equal((await r({ method: 'POST', path: `${A}/auth/password`, body: { current: 'x', new: 'a long new password' } })).ok, true);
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

test('client: one shared server and staff session; mock without a URL, Bearer with one; 401 drops the session', async () => {
  const st = mem(); const calls = [];
  let status = 200;
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { ok: status === 200, status, json: async () => (status === 200 ? { hello: 1 } : { error: { code: 'unauthenticated', message: 'No' } }) }; };
  const web = createClient('website', st, { fetchImpl }), screen = createClient('screen', st, { fetchImpl });
  assert.equal(web.live, false); assert.equal(web.session, null);
  await web.login('maria', 'x'); assert.ok(web.session.key.startsWith('kz_mock'));
  assert.equal(screen.session.key, web.session.key);                       // the same account in every page
  assert.equal((await web.request({ path: '/v1/admin/pages' })).total, 2); assert.equal(calls.length, 0);
  assert.ok((await screen.request({ path: '/screens' })).length >= 1);
  writeServerUrl(st, 'https://x.test/');
  assert.equal(readServerUrl(st), 'https://x.test');
  assert.deepEqual(await web.request({ path: '/v1/admin/pages', query: { locale: 'mt', q: '' } }), { hello: 1 });
  assert.equal(calls[0].url, 'https://x.test/v1/admin/pages?locale=mt');
  assert.match(calls[0].init.headers.authorization, /^Bearer kz_mock/);
  await screen.request({ path: '/screens' });
  assert.equal(calls[1].url, 'https://x.test/api/screen/screens');
  assert.match(calls[1].init.headers.authorization, /^Bearer kz_mock/);
  let ended = 0; onSessionEnd(() => ended++);
  status = 401;
  await rejects(web.request({ path: '/v1/admin/pages' }), 401);
  assert.equal(web.session, null); assert.equal(ended, 1);
});

test('client: an old per-page address is still read; logout drops the key even when the server is down', async () => {
  const st = mem();
  st.setItem('banditur_backend', JSON.stringify({ website: { url: 'https://old.test/', key: 'k' } }));
  assert.equal(readServerUrl(st), 'https://old.test');
  const c = createClient('website', st, { fetchImpl: async () => { throw new Error('offline'); } });
  st.setItem('banditur_session', JSON.stringify({ key: 'kz_1', user: { displayName: 'M' } }));
  assert.ok(readSession(st));
  await c.logout();
  assert.equal(readSession(st), null);
});

test('brand: publish needs a revision after the first; 409 returns the current one', async () => {
  const { request: r } = createBrandStore(mem(), opts); const k = 'kz_x', A = '/v1/admin/brand';
  await rejects(r({ path: A }), 401);
  await rejects(r({ path: A, key: k }), 404);
  const a = await r({ method: 'PUT', path: A, body: { guide: { logos: [] } }, key: k });
  assert.equal(a.brand.revision, 1);
  await assert.rejects(r({ method: 'PUT', path: A, body: { guide: { logos: [1] } }, key: k }), (e) => e.status === 409 && e.current.revision === 1);
  const b = await r({ method: 'PUT', path: A, body: { revision: 1, guide: { logos: [1] } }, key: k });
  assert.equal(b.brand.revision, 2); assert.deepEqual((await r({ path: A, key: k })).brand.guide, { logos: [1] });
  await rejects(r({ method: 'PUT', path: A, body: { revision: 2, guide: 'x' }, key: k }), 400);
});

test('packs: publish, list, version must rise, download, unpublish', async () => {
  const { request: r } = createPacksStore(mem(), opts); const k = 'kz_x', A = '/v1/admin/watermark-packs';
  const form = (version, size = 4) => { const fd = new FormData(); fd.append('file', new File([new Uint8Array(size).fill(7)], 'k.bwpack')); fd.append('meta', JSON.stringify({ id: 'kumitat', name: 'Kumitat', version, watermarks: [{ id: 'w', name: 'W', portrait: true, landscape: true }] })); return fd; };
  await rejects(r({ path: A }), 401);
  assert.equal((await r({ method: 'POST', path: A, body: form(1), key: k })).version, 1);
  await assert.rejects(r({ method: 'POST', path: A, body: form(1), key: k }), (e) => e.status === 409 && e.code === 'version_not_newer');
  await rejects(r({ method: 'POST', path: A, body: form(2, 3_000_000), key: k }), 413);
  const p2 = await r({ method: 'POST', path: A, body: form(2), key: k });
  assert.equal(p2.version, 2); assert.equal(p2.data, undefined);
  const list = await r({ path: A, key: k }); assert.equal(list.total, 1); assert.equal(list.packs[0].data, undefined);
  const dl = await r({ path: `${A}/kumitat/download`, key: k }); assert.equal(atob(dl.base64).length, 4);
  await r({ method: 'DELETE', path: `${A}/kumitat`, key: k });
  await rejects(r({ path: `${A}/kumitat/download`, key: k }), 404);
});

test('client: a pack comes down as a Blob in mock mode', async () => {
  const st = mem(); const c = createClient('packs', st);
  await createClient('website', st).login('maria', 'x');
  const fd = new FormData(); fd.append('file', new File([new Uint8Array([1, 2, 3])], 'k.bwpack')); fd.append('meta', JSON.stringify({ id: 'k', name: 'K', version: 1, watermarks: [] }));
  await c.request({ method: 'POST', path: '/v1/admin/watermark-packs', body: fd });
  const blob = await c.blob({ path: '/v1/admin/watermark-packs/k/download' });
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3]);
});

test('sha256: the streaming hash equals Node\'s for many sizes and split points', async () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 100_000]) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);
    const want = createHash('sha256').update(bytes).digest('hex');
    for (const cut of [1, 7, 64, 100]) { const h = createSha256(); for (let i = 0; i < n; i += cut) h.update(bytes.subarray(i, i + cut)); assert.equal(h.hex(), want, `${n}/${cut}`); }
  }
  assert.equal(await sha256Blob(new Blob([new Uint8Array(20_000).fill(3)]), { slice: 4096 }), createHash('sha256').update(new Uint8Array(20_000).fill(3)).digest('hex'));
});

test('upload: images and pdfs go in one go, videos in parts; limits are checked first', async () => {
  const st = mem(); await createClient('website', st).login('maria', 'x');
  const c = createClient('website', st);
  const png = new File([new Uint8Array(10)], 'a.png', { type: 'image/png' });
  assert.equal(needsParts(png), false); assert.equal((await uploadFile(c, png)).filename, 'a.png');
  assert.equal(kindOf('application/pdf'), 'pdf'); assert.equal(needsParts(new File([new Uint8Array(3)], 'm.mp4', { type: 'video/mp4' })), true);
  assert.match(fileProblem(new File([new Uint8Array(1)], 'a.zip', { type: 'application/zip' })), /stampi/);
  assert.match(fileProblem({ type: 'image/png', size: 11 * 1024 * 1024 }), /10 MB/);
  assert.equal(fileProblem({ type: 'video/mp4', size: 3 * 1024 ** 3 }) !== '', true);
});

test('upload in parts: parts are sent, an interrupted upload resumes, the same file is the same upload', async () => {
  const st = mem(); await createClient('website', st).login('maria', 'x');
  // a store with 4-byte parts, so a 10-byte "video" is 3 parts
  const calls = [];
  const store = createWebsiteStore(st, { ...opts, chunkSize: 4 });
  const key = (await createClient('website', st).session).key;
  let failPart = 1, failed = 0;
  const client = { request: async (req) => {
    calls.push(`${req.method ?? 'GET'} ${req.path.replace(/.*uploads\/?[^/]*/, '')}`);
    if (req.method === 'PUT' && req.path.endsWith('/parts/1') && failed < 1 && failPart === 1) { failed++; throw Object.assign(new Error('net'), { status: 503 }); }
    return store.request({ ...req, key });
  } };
  const video = new File([Uint8Array.from({ length: 10 }, (_, i) => i)], 'v.mp4', { type: 'video/mp4' });
  const seen = [];
  const rec = await uploadFile(client, video, { onProgress: (p) => seen.push(p), wait: async () => {} });
  assert.equal(rec.filename, 'v.mp4'); assert.equal(rec.bytes, 10);
  assert.equal(calls.filter((c) => c.startsWith('PUT')).length, 4);   // part 1 retried once
  assert.equal(seen.at(-1), 1);
  // an interrupted upload: only part 0 arrives, then the same file is picked again → only the missing parts are sent
  const st2 = mem(); await createClient('website', st2).login('maria', 'x');
  const store2 = createWebsiteStore(st2, { ...opts, chunkSize: 4 }); const key2 = createClient('website', st2).session.key;
  let n = 0; const sent = [];
  const flaky = { request: async (req) => { if (req.method === 'PUT') { sent.push(req.path.split('/').pop()); if (++n === 2) throw Object.assign(new Error('gone'), { status: 400 }); } return store2.request({ ...req, key: key2 }); } };
  await rejects(uploadFile(flaky, video, { wait: async () => {} }), 400);
  const sent2 = []; const again = { request: async (req) => { if (req.method === 'PUT') sent2.push(req.path.split('/').pop()); return store2.request({ ...req, key: key2 }); } };
  assert.equal((await uploadFile(again, video, { wait: async () => {} })).bytes, 10);
  assert.deepEqual(sent2, ['1', '2']);
  // cancel
  const ctl = new AbortController(); ctl.abort();
  await assert.rejects(uploadFile(again, video, { signal: ctl.signal }), (e) => e.code === 'aborted');
});
