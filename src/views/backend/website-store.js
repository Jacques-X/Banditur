// The Każin website API (spec: Każin API 0.1.0, /v1/admin/…), answered from this computer until a real server
// address is set, so the pages work offline and a real URL needs no change. Covers what the Website page uses:
//   POST /v1/admin/auth/login · POST /v1/admin/auth/logout · GET /v1/admin/auth/me   (staff key `kz_…`)
//   POST /v1/admin/auth/register {username,password,displayName,device} → 202 {status:"pending"}, no key: an administrator approves or rejects
//        the account; until then login answers 403 `pending_approval`; unapproved sign-ups expire after 30 days (backend, 2026-12-08).
//        The mock plays the administrator: a pending account is approved the SECOND time it tries to sign in.
//   GET|POST /v1/admin/pages, GET|PATCH|DELETE /v1/admin/pages/item?route=&locale=   (PATCH needs `revision`; 409 → `current`)
//   GET|POST /v1/admin/activities, GET|PATCH|DELETE /v1/admin/activities/item?slug=&locale=
//   GET /v1/admin/forms?form=contact&status=, GET|PATCH /v1/admin/forms/:id {status?, note?}   (contact messages only: the Banditur role
//        gets 403 on membership applications and on the statuses approved / rejected / info_requested)
//   GET|POST /v1/admin/media, PATCH|DELETE /v1/admin/media/:id          (one-go multipart upload for images ≤ 10 MB and files < 90 MB; 409 `usedBy`)
//   POST /v1/admin/media/uploads, PUT …/uploads/:id/parts/:n, GET|DELETE …/uploads/:id, POST …/uploads/:id/complete   (videos and files > 90 MB, in parts)
//   GET|PUT /v1/admin/settings          (the SITE settings: title, contact, social links, share image; club/receipt/email settings are admin-only)
//   POST /v1/admin/auth/password {current,new} · POST /v1/admin/publish                  (202)
// Errors are `{error:{code,message,fields?}}` in the real API; here they are Errors with `status`, `code`, `fields`.
// Left out on purpose: members, renewals, receipts, email, form approval (another project). Tested in backend.test.mjs.
import { fail, clone, createDoc, match } from './mock-core.js';
import { kindOf, LIMITS } from './upload.js';

export const STORAGE_KEY = 'banditur_backend_website';
export const BLOCK_TYPES = ['heading', 'paragraph', 'list', 'image', 'gallery', 'link', 'legacy_html'];
export const SUBMISSION_STATUSES = ['new', 'read', 'handled', 'spam'];   // what the Banditur role may set on a contact message
const ALL_STATUSES = ['new', 'read', 'handled', 'info_requested', 'approved', 'rejected', 'spam'];
const LOCALES = ['mt', 'en'], STATUSES = ['draft', 'published'];
const ROUTE = /^\/[a-z0-9\-_/]*$/, SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime', 'video/webm', 'application/pdf'];
const SITE_FIELDS = ['site_title', 'contact_email', 'contact_phone', 'contact_address', 'facebook_url', 'instagram_url', 'share_image'];

const seed = (t) => ({
  version: 3, keys: [], users: [], published_at: null,
  pages: [
    { route: '/', locale: 'mt', title: 'Bidu', status: 'published', revision: 1, updatedAt: t, description: null, ogImage: null, legacy: {}, blocks: [{ type: 'heading', level: 1, text: 'Merħba' }, { type: 'paragraph', text: 'Dan huwa test.' }] },
    { route: '/', locale: 'en', title: 'Home', status: 'draft', revision: 1, updatedAt: t, description: null, ogImage: null, legacy: {}, blocks: [{ type: 'heading', level: 1, text: 'Welcome' }] },
  ],
  activities: [
    { slug: 'festa', route: '/activities/festa/', locale: 'mt', title: 'Festa', excerpt: 'Il-festa annwali.', date: '2027-06-20', time: '19:00', image: null, blocks: [], status: 'draft', revision: 1, updatedAt: t },
  ],
  forms: [
    { id: 'f1', form: 'contact', page: '/kuntatt/', status: 'new', fields: { name: 'Marija', email: 'marija@example.com', message: 'Bonġu, kif nista nissieħeb?' }, idCardLast4: null, idCardNumber: null, note: '', receivedAt: t, decidedAt: null },
    { id: 'f2', form: 'membership', page: '/sieħeb/', status: 'new', fields: { name: 'Karl Borg', email: 'karl@example.com' }, idCardLast4: '123A', idCardNumber: null, note: '', receivedAt: t, decidedAt: null },
  ],
  media: [],
  settings: { site_title: 'Każin', contact_email: '', contact_phone: '', contact_address: '', facebook_url: '', instagram_url: '', share_image: '' },
  uploads: {},
});
const valid = (d) => d && d.version >= 3 && d.uploads && Array.isArray(d.pages) && Array.isArray(d.activities) && Array.isArray(d.forms) && Array.isArray(d.media) && d.settings && Array.isArray(d.keys);

const bad = (fields) => fail(400, Object.values(fields)[0], { code: 'invalid', fields });
const need = (cond, field, msg) => { if (!cond) throw bad({ [field]: msg }); };

function checkBlocks(blocks) {
  need(Array.isArray(blocks) && blocks.length <= 500, 'blocks', 'Il-blokok mhumiex validi.');
  for (const b of blocks) {
    need(b && BLOCK_TYPES.includes(b.type), 'blocks', 'Tip ta’ blokk mhux magħruf.');
    if (b.type === 'heading') need(b.level >= 1 && b.level <= 4 && typeof b.text === 'string', 'blocks', 'Intestatura mhix valida.');
    if (b.type === 'list') need(Array.isArray(b.items), 'blocks', 'Il-lista mhix valida.');
    if (b.type === 'image') need(typeof b.src === 'string' && b.src, 'blocks', 'Stampa bla indirizz.');
    if (b.type === 'link') need(b.href && typeof b.text === 'string', 'blocks', 'Link mhux sħiħ.');
  }
}
const normBlocks = (blocks) => blocks.map((b) => (b.type === 'list' ? { ordered: false, ...b } : b.type === 'image' ? { alt: '', ...b } : b));
const text = (v, field, max, min = 0) => { need(typeof v === 'string' && v.length >= min && v.length <= max, field, min ? 'Dan il-qasam huwa meħtieġ.' : 'Twil wisq.'); return v; };

function slice(list, query, key) {
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 50)), offset = Math.max(0, Number(query.offset) || 0);
  return { [key]: clone(list.slice(offset, offset + limit)), total: list.length };
}
const summary = ({ blocks, description, ogImage, legacy, ...rest }) => rest;

export function createWebsiteStore(storage, { newId = () => crypto.randomUUID(), now = () => new Date().toISOString(), chunkSize = 50_000_000 } = {}) {
  const doc = createDoc(storage, STORAGE_KEY, () => seed(now()), valid);

  /** A content item (page or activity) addressed by (idKey, locale), with revisions. */
  function content(kind, method, query, body, db) {
    const isPage = kind === 'pages', idKey = isPage ? 'route' : 'slug', list = db[kind];
    const gone = isPage ? 'Il-paġna ma nstabitx.' : 'L-attività ma nstabitx.';
    const find = (id, locale) => list.find((x) => x[idKey] === id && x.locale === locale);
    const base = isPage ? '/v1/admin/pages' : '/v1/admin/activities';
    if (method === 'GET' && match(base, query._path)) {
      let rows = list.filter((x) => (!query.locale || x.locale === query.locale) && (!query.status || x.status === query.status));
      if (isPage && query.q) rows = rows.filter((x) => (x.route + ' ' + x.title).toLowerCase().includes(String(query.q).toLowerCase()));
      const today = now().slice(0, 10);
      if (!isPage && query.when === 'upcoming') rows = rows.filter((x) => x.date && x.date >= today);
      if (!isPage && query.when === 'past') rows = rows.filter((x) => x.date && x.date < today);
      rows = [...rows].sort((a, b) => (isPage ? a.route.localeCompare(b.route) : (b.date || '').localeCompare(a.date || '')));
      return slice(isPage ? rows.map(summary) : rows.map(({ blocks, ...r }) => r), query, isPage ? 'pages' : 'activities');
    }
    if (method === 'POST') {
      const id = body[idKey];
      need(isPage ? ROUTE.test(id ?? '') : SLUG.test(id ?? ''), idKey, isPage ? 'Ir-rotta mhix valida.' : 'Is-slug mhux validu.');
      need(LOCALES.includes(body.locale), 'locale', 'Lingwa mhux magħrufa.');
      text(body.title, 'title', 300, 1);
      if (body.status !== undefined) need(STATUSES.includes(body.status), 'status', 'Status mhux magħruf.');
      if (!isPage) { need(body.date === null || DATE.test(body.date ?? ''), 'date', 'Data mhix valida.'); }
      checkBlocks(body.blocks ?? []);
      if (find(id, body.locale)) throw fail(409, 'Diġà teżisti.', { code: 'conflict' });
      const rec = isPage
        ? { route: id, locale: body.locale, title: body.title, status: body.status ?? 'draft', revision: 1, updatedAt: now(), description: body.description ?? null, ogImage: body.ogImage ?? null, blocks: normBlocks(body.blocks ?? []), legacy: {} }
        : { slug: id, route: `/activities/${id}/`, locale: body.locale, title: body.title, excerpt: body.excerpt ?? '', date: body.date, time: body.time ?? null, image: body.image ?? null, blocks: normBlocks(body.blocks ?? []), status: body.status ?? 'draft', revision: 1, updatedAt: now() };
      list.push(rec); 
      return clone(rec);
    }
    const rec = find(query[idKey], query.locale);
    if (!rec) throw fail(404, gone, { code: 'not_found' });
    if (method === 'GET') return clone(rec);
    if (method === 'DELETE') { list.splice(list.indexOf(rec), 1); return { ok: true }; }
    if (method === 'PATCH') {
      need(Number.isInteger(body.revision) && body.revision >= 1, 'revision', 'Meħtieġ in-numru tar-reviżjoni.');
      if (body.revision !== rec.revision) throw fail(409, 'Xi ħadd ieħor biddel dan l-oġġett.', { code: 'conflict', current: clone(rec) });
      const next = { ...rec };
      if (body.title !== undefined) next.title = text(body.title, 'title', 300, 1);
      if (body.status !== undefined) { need(STATUSES.includes(body.status), 'status', 'Status mhux magħruf.'); next.status = body.status; }
      if (body.blocks !== undefined) { checkBlocks(body.blocks); next.blocks = normBlocks(body.blocks); }
      for (const f of isPage ? ['description', 'ogImage'] : ['excerpt', 'date', 'time', 'image']) if (body[f] !== undefined) next[f] = body[f];
      if (!isPage && next.date !== null) need(DATE.test(next.date ?? ''), 'date', 'Data mhix valida.');
      Object.assign(rec, next, { revision: rec.revision + 1, updatedAt: now() }); 
      return clone(rec);
    }
    throw fail(405, 'Metodu mhux sapport.', { code: 'method_not_allowed' });
  }

  /** The limits the server settings hold: image 10 MB, PDF 200 MB, video 2 GB; other types are refused. */
  function checkFile(type, size) {
    if (!MIMES.includes(type)) throw fail(415, 'Biss stampi (JPEG, PNG, WebP, GIF), videos u PDFs.', { code: 'unsupported_media_type' });
    if (size > LIMITS[kindOf(type)]) throw fail(413, 'Il-fajl huwa kbir wisq.', { code: 'too_large' });
  }
  const sizeOf = (b) => (b && (b.size ?? b.byteLength ?? b.length)) || 0;

  /** Uploads in parts. The mock keeps part sizes only (not bytes) and cannot check the sha256. */
  function uploads(method, path, body, db) {
    const U = '/v1/admin/media/uploads';
    if (path === U && method === 'POST') {
      need(body.filename && typeof body.filename === 'string', 'filename', 'Meħtieġ l-isem tal-fajl.');
      need(Number.isInteger(body.size) && body.size > 0, 'size', 'Id-daqs mhux validu.');
      need(typeof body.sha256 === 'string' && /^[0-9a-f]{64}$/.test(body.sha256), 'sha256', 'Is-sha256 mhux validu.');
      checkFile(body.contentType, body.size);
      const same = body.requestId && Object.values(db.uploads).find((u) => u.requestId === body.requestId);
      if (same) return { uploadId: same.id, chunkSize: same.chunkSize };
      const id = newId();
      db.uploads[id] = { id, requestId: body.requestId ?? null, filename: body.filename, contentType: body.contentType, size: body.size, sha256: body.sha256, chunkSize, parts: {}, createdAt: now() };
      return { uploadId: id, chunkSize };
    }
    let m;
    if ((m = match(`${U}/:id/parts/:n`, path)) && method === 'PUT') {
      const u = db.uploads[m.id]; if (!u) throw fail(404, 'Il-ħatt tal-fajl ma nstabx jew skada.', { code: 'not_found' });
      const n = Number(m.n), count = Math.ceil(u.size / u.chunkSize), len = sizeOf(body);
      need(Number.isInteger(n) && n >= 0 && n < count, 'part', 'In-numru tal-parti mhux validu.');
      const expected = n === count - 1 ? u.size - n * u.chunkSize : u.chunkSize;
      if (len !== expected) throw fail(400, 'Id-daqs tal-parti mhux korrett.', { code: 'invalid', fields: { part: 'Id-daqs tal-parti mhux korrett.' } });
      u.parts[n] = len;
      return { received: Object.keys(u.parts).length };
    }
    if ((m = match(`${U}/:id/complete`, path)) && method === 'POST') {
      const u = db.uploads[m.id]; if (!u) throw fail(404, 'Il-ħatt tal-fajl ma nstabx jew skada.', { code: 'not_found' });
      const count = Math.ceil(u.size / u.chunkSize);
      if (Object.keys(u.parts).length !== count) throw fail(409, 'Għad hemm partijiet nieqsa.', { code: 'incomplete', missing: [...Array(count).keys()].filter((i) => u.parts[i] === undefined) });
      const mid = newId(), rec = { id: mid, sha256: u.sha256, filename: u.filename, mime: u.contentType, bytes: u.size, width: 0, height: 0, altMt: '', altEn: '', url: `/v1/media/${mid}/${encodeURIComponent(u.filename)}`, createdAt: now() };
      db.media.push(rec); delete db.uploads[u.id];
      return clone(rec);
    }
    if ((m = match(`${U}/:id`, path))) {
      const u = db.uploads[m.id]; if (!u) throw fail(404, 'Il-ħatt tal-fajl ma nstabx jew skada.', { code: 'not_found' });
      if (method === 'GET') return { uploadId: u.id, size: u.size, chunkSize: u.chunkSize, parts: Object.keys(u.parts).map(Number).sort((a, b) => a - b) };
      if (method === 'DELETE') { delete db.uploads[u.id]; return { ok: true }; }
    }
    throw fail(404, 'Mhux magħruf.', { code: 'not_found' });
  }

  function media(method, id, body, query, db) {
    if (method === 'GET' && !id) {
      const q = String(query.q ?? '').toLowerCase();
      const rows = db.media.filter((m) => !q || `${m.filename} ${m.altMt} ${m.altEn}`.toLowerCase().includes(q)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return slice(rows, { limit: 60, ...query }, 'media');
    }
    if (method === 'POST' && !id) {
      const f = body instanceof FormData ? Object.fromEntries(body.entries()) : body;
      const file = f.file;
      need(file && file.name, 'file', 'Agħżel stampa.');
      checkFile(file.type, file.size);
      if (kindOf(file.type) === 'video' || file.size > 90 * 1024 * 1024) throw fail(400, 'Dan il-fajl jitla’ f’partijiet.', { code: 'use_parts' });
      const mid = newId(), m = { id: mid, sha256: mid, filename: file.name, mime: file.type, bytes: file.size, width: 0, height: 0, altMt: String(f.alt_mt ?? ''), altEn: String(f.alt_en ?? ''), url: `/v1/media/${mid}/${encodeURIComponent(file.name)}`, createdAt: now() };
      db.media.push(m);
      return clone(m);
    }
    const m = db.media.find((x) => x.id === id);
    if (!m) throw fail(404, 'L-istampa ma nstabitx.', { code: 'not_found' });
    if (method === 'PATCH') {
      if (body.alt_mt !== undefined) m.altMt = text(body.alt_mt, 'alt_mt', 500);
      if (body.alt_en !== undefined) m.altEn = text(body.alt_en, 'alt_en', 500);
      if (body.filename !== undefined) m.filename = text(body.filename, 'filename', 200, 1);
      return clone(m);
    }
    if (method === 'DELETE') {
      const usedBy = [...db.pages, ...db.activities].filter((x) => x.image === m.url || x.ogImage === m.url || JSON.stringify(x.blocks).includes(m.url)).map((x) => `${x.route} (${x.locale})`);
      if (usedBy.length) throw fail(409, 'L-istampa għadha tintuża.', { code: 'conflict', usedBy });
      db.media.splice(db.media.indexOf(m), 1);
      return { ok: true };
    }
    throw fail(405, 'Metodu mhux sapport.', { code: 'method_not_allowed' });
  }

  /** request({ method, path, query, body, key }) → the same shapes as the API. */
  async function request({ method = 'GET', path, query = {}, body = {}, key = null }) {
    const db = doc.read();
    let out, m;
    if (path === '/v1/admin/auth/login' && method === 'POST') {
      text(body.username, 'username', 64, 1); text(body.password, 'password', 256, 1); text(body.device, 'device', 80, 1);
      if (body.username === 'locked') throw fail(423, 'L-account inqafel wara wisq tentattivi.', { code: 'locked' });
      const name = body.username.trim().toLowerCase(), pend = db.pending?.[name];
      if (pend && pend.tries++ < 1) { doc.write(db); throw fail(403, 'Il-kont għadu qed jistenna approvazzjoni.', { code: 'pending_approval' }); }   // the mock approves on the second try
      if (pend) { delete db.pending[name]; db.users.push(name); }
      const k = `kz_mock_${newId()}`;
      db.keys.push({ key: k, keyId: newId(), user: name });
      const user = { id: 'u-' + name, username: name, displayName: pend?.displayName ?? name, role: 'banditur' };
      doc.write(db);
      return { key: k, keyId: db.keys.at(-1).keyId, expiresAt: null, user };
    }
    if (path === '/v1/admin/auth/register' && method === 'POST') {
      const u = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
      need(/^[a-z0-9._-]{3,32}$/.test(u), 'username', 'Isem tal-utent: 3 sa 32 ittra żgħira, numri, punt, "-" jew "_".');
      text(body.displayName, 'displayName', 80, 1);
      need(typeof body.password === 'string' && body.password.length >= 10 && body.password.length <= 256, 'password', 'Il-password trid tkun tal-anqas 10 karattri.');
      text(body.device, 'device', 80, 1);
      if (!Array.isArray(db.users)) db.users = [];
      if (!db.pending) db.pending = {};
      if (db.users.includes(u) || db.pending[u] || u === 'locked') throw fail(409, 'Dan l-isem tal-utent diġà jintuża.', { code: 'username_taken' });
      db.pending[u] = { displayName: body.displayName.trim(), tries: 0 };
      doc.write(db);
      return { status: 'pending' };
    }
    const session = db.keys.find((k) => k.key === key);
    if (!session) throw fail(401, 'Id-dħul skada. Idħol mill-ġdid.', { code: 'unauthenticated' });
    if (path === '/v1/admin/auth/me' && method === 'GET') out = { id: 'u-' + session.user, username: session.user, displayName: session.user, role: 'editor' };
    else if (path === '/v1/admin/auth/logout' && method === 'POST') { db.keys.splice(db.keys.indexOf(session), 1); out = { ok: true }; }
    else if (path === '/v1/admin/publish' && method === 'POST') { db.published_at = now(); out = { ok: true, message: 'Qed jinbena s-sit.' }; }
    else if (path === '/v1/admin/settings') {
      if (method === 'PUT') {
        const p = body, st = db.settings;
        for (const f of SITE_FIELDS) {
          if (p[f] === undefined) continue;
          text(p[f], f, f === 'contact_address' ? 500 : 300, f === 'site_title' ? 1 : 0);
          if (['facebook_url', 'instagram_url'].includes(f)) need(p[f] === '' || /^https:\/\/\S+$/.test(p[f]), f, 'Il-link irid jibda b’https://.');
          if (f === 'contact_email') need(p[f] === '' || /^\S+@\S+\.\S+$/.test(p[f]), f, 'L-email mhix valida.');
          st[f] = p[f];
        }
      } else if (method !== 'GET') throw fail(405, 'Metodu mhux sapport.', { code: 'method_not_allowed' });
      out = { settings: clone(db.settings) };
    } else if (path === '/v1/admin/auth/password' && method === 'POST') {
      need(typeof body.current === 'string' && body.current.length > 0, 'current', 'Ikteb il-password preżenti.');
      need(typeof body.new === 'string' && body.new.length >= 10 && body.new.length <= 256, 'new', 'Il-password il-ġdida trid tkun tal-anqas 10 karattri.');
      out = { ok: true };
    } else if (path === '/v1/admin/forms' && method === 'GET') {
      if (query.form && query.form !== 'contact') throw fail(403, 'Dan mhux għall-kont tiegħek.', { code: 'forbidden' });
      const rows = db.forms.filter((f) => f.form === 'contact' && (!query.status || f.status === query.status)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      out = slice(rows, query, 'submissions');
    } else if ((m = match('/v1/admin/forms/:id', path))) {
      const f = db.forms.find((x) => x.id === m.id);
      if (!f) throw fail(404, 'Is-sottomissjoni ma nstabitx.', { code: 'not_found' });
      if (f.form !== 'contact') throw fail(403, 'L-applikazzjonijiet tas-sħubija huma tas-segretarju.', { code: 'forbidden' });
      if (method === 'PATCH') {
        if (body.status !== undefined) {
          need(ALL_STATUSES.includes(body.status), 'status', 'Status mhux magħruf.');
          if (!SUBMISSION_STATUSES.includes(body.status)) throw fail(403, 'Dan l-istatus huwa tas-segretarju.', { code: 'forbidden' });
          f.status = body.status; f.decidedAt = ['handled', 'spam'].includes(body.status) ? now() : null;
        }
        if (body.note !== undefined) f.note = text(body.note, 'note', 2000);
      } else if (method !== 'GET') throw fail(405, 'Metodu mhux sapport.', { code: 'method_not_allowed' });
      out = clone(f);
    } else if (path.startsWith('/v1/admin/media/uploads')) {
      out = uploads(method, path, body, db);
    } else if (path === '/v1/admin/media' || (m = match('/v1/admin/media/:id', path))) {
      out = media(method, m?.id, body, query, db);
    } else if (/^\/v1\/admin\/pages(\/item)?$/.test(path)) out = content('pages', method, { ...query, _path: path }, body, db);
    else if (/^\/v1\/admin\/activities(\/item)?$/.test(path)) out = content('activities', method, { ...query, _path: path }, body, db);
    else throw fail(404, 'Mhux magħruf.', { code: 'not_found' });
    doc.write(db);
    return out;
  }
  return { request };
}
