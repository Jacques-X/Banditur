// The Każin website API (spec: Każin API 0.1.0, /v1/admin/…), answered from this computer until a real server
// address is set, so the pages work offline and a real URL needs no change. Covers what the Website page uses:
//   POST /v1/admin/auth/login · POST /v1/admin/auth/logout · GET /v1/admin/auth/me   (staff key `kz_…`)
//   POST /v1/admin/auth/register {username,password,displayName,device,inviteCode?} → the same as login (first-time sign-up; the key lasts until revoked)
//        or 202 {pending:true} when the server wants an administrator to approve the account first (proposed, not in the Każin API 0.1.0)
//   GET|POST /v1/admin/pages, GET|PATCH|DELETE /v1/admin/pages/item?route=&locale=   (PATCH needs `revision`; 409 → `current`)
//   GET|POST /v1/admin/activities, GET|PATCH|DELETE /v1/admin/activities/item?slug=&locale=
//   GET /v1/admin/forms?form=&status=, GET|PATCH /v1/admin/forms/:id                  (contact + membership submissions)
//   GET|POST /v1/admin/media, PATCH|DELETE /v1/admin/media/:id                         (multipart upload; 409 `usedBy`)
//   GET|PUT /v1/admin/settings · POST /v1/admin/publish                               (202)
// Errors are `{error:{code,message,fields?}}` in the real API; here they are Errors with `status`, `code`, `fields`.
// Left out on purpose: members, renewals, receipts, email, form approval (another project). Tested in backend.test.mjs.
import { fail, clone, createDoc, match } from './mock-core.js';

export const STORAGE_KEY = 'banditur_backend_website';
export const BLOCK_TYPES = ['heading', 'paragraph', 'list', 'image', 'gallery', 'link', 'legacy_html'];
export const SUBMISSION_STATUSES = ['new', 'read', 'handled', 'info_requested', 'approved', 'rejected', 'spam'];
const LOCALES = ['mt', 'en'], STATUSES = ['draft', 'published'];
const ROUTE = /^\/[a-z0-9\-_/]*$/, SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/, DATE = /^\d{4}-\d{2}-\d{2}$/;
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const seed = (t) => ({
  version: 2, keys: [], users: [], published_at: null,
  pages: [
    { route: '/', locale: 'mt', title: 'Bidu', status: 'published', revision: 1, updatedAt: t, description: null, ogImage: null, legacy: {}, blocks: [{ type: 'heading', level: 1, text: 'Merħba' }, { type: 'paragraph', text: 'Dan huwa test.' }] },
    { route: '/', locale: 'en', title: 'Home', status: 'draft', revision: 1, updatedAt: t, description: null, ogImage: null, legacy: {}, blocks: [{ type: 'heading', level: 1, text: 'Welcome' }] },
  ],
  activities: [
    { slug: 'festa', route: '/activities/festa/', locale: 'mt', title: 'Festa', excerpt: 'Il-festa annwali.', date: '2027-06-20', time: '19:00', image: null, blocks: [], status: 'draft', revision: 1, updatedAt: t },
  ],
  forms: [
    { id: 'f1', form: 'contact', page: '/kuntatt/', status: 'new', fields: { name: 'Marija', email: 'marija@example.com', message: 'Bonġu, kif nista nissieħeb?' }, idCardLast4: null, idCardNumber: null, receivedAt: t, decidedAt: null },
    { id: 'f2', form: 'membership', page: '/sieħeb/', status: 'new', fields: { name: 'Karl Borg', email: 'karl@example.com' }, idCardLast4: '123A', idCardNumber: null, receivedAt: t, decidedAt: null },
  ],
  media: [],
  settings: { membership_fee_cents: { socjeta: 1000, zghazagh: 500 }, currency: 'eur', renewal_month: 1, receipt_prefix: 'KZ', receipt_numbering: 'per_year', receipt_footer_text: '', receipt_signatory: '', club_name: 'Każin', club_address: '' },
});
const valid = (d) => d && Array.isArray(d.pages) && Array.isArray(d.activities) && Array.isArray(d.forms) && Array.isArray(d.media) && d.settings && Array.isArray(d.keys);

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

export function createWebsiteStore(storage, { newId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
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
      if (!MIMES.includes(file.type)) throw fail(415, 'Biss JPEG, PNG, WebP jew GIF.', { code: 'unsupported_media_type' });
      if (file.size > 10_000_000) throw fail(413, 'L-istampa hija kbira wisq.', { code: 'too_large' });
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
      const k = `kz_mock_${newId()}`;
      db.keys.push({ key: k, keyId: newId(), user: body.username });
      const user = { id: 'u-' + body.username, username: body.username, displayName: body.username, role: 'editor' };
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
      if (db.users.includes(u) || u === 'locked') throw fail(409, 'Dan l-isem tal-utent diġà jintuża.', { code: 'username_taken' });
      db.users.push(u);
      const k = `kz_mock_${newId()}`, keyId = newId();
      db.keys.push({ key: k, keyId, user: u });
      doc.write(db);
      return { key: k, keyId, expiresAt: null, user: { id: 'u-' + u, username: u, displayName: body.displayName.trim(), role: 'banditur' } };
    }
    const session = db.keys.find((k) => k.key === key);
    if (!session) throw fail(401, 'Id-dħul skada. Idħol mill-ġdid.', { code: 'unauthenticated' });
    if (path === '/v1/admin/auth/me' && method === 'GET') out = { id: 'u-' + session.user, username: session.user, displayName: session.user, role: 'editor' };
    else if (path === '/v1/admin/auth/logout' && method === 'POST') { db.keys.splice(db.keys.indexOf(session), 1); out = { ok: true }; }
    else if (path === '/v1/admin/publish' && method === 'POST') { db.published_at = now(); out = { ok: true, message: 'Qed jinbena s-sit.' }; }
    else if (path === '/v1/admin/settings') {
      if (method === 'PUT') {
        const p = body, s = db.settings;
        if (p.club_name !== undefined) s.club_name = text(p.club_name, 'club_name', 200, 1);
        if (p.club_address !== undefined) s.club_address = text(p.club_address, 'club_address', 500);
        if (p.receipt_footer_text !== undefined) s.receipt_footer_text = text(p.receipt_footer_text, 'receipt_footer_text', 1000);
        if (p.receipt_signatory !== undefined) s.receipt_signatory = text(p.receipt_signatory, 'receipt_signatory', 200);
        if (p.receipt_prefix !== undefined) { need(/^[A-Za-z0-9]{1,10}$/.test(p.receipt_prefix), 'receipt_prefix', 'Sa 10 ittri jew numri.'); s.receipt_prefix = p.receipt_prefix; }
        if (p.renewal_month !== undefined) { need(Number.isInteger(p.renewal_month) && p.renewal_month >= 1 && p.renewal_month <= 12, 'renewal_month', 'Xahar bejn 1 u 12.'); s.renewal_month = p.renewal_month; }
        for (const t of ['socjeta', 'zghazagh']) if (p.membership_fee_cents?.[t] !== undefined) { need(Number.isInteger(p.membership_fee_cents[t]) && p.membership_fee_cents[t] >= 0, 'membership_fee_cents', 'Ħlas mhux validu.'); s.membership_fee_cents[t] = p.membership_fee_cents[t]; }
      } else if (method !== 'GET') throw fail(405, 'Metodu mhux sapport.', { code: 'method_not_allowed' });
      out = { settings: clone(db.settings) };
    } else if (path === '/v1/admin/forms' && method === 'GET') {
      const rows = db.forms.filter((f) => (!query.form || f.form === query.form) && (!query.status || f.status === query.status)).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
      out = slice(rows, query, 'submissions');
    } else if ((m = match('/v1/admin/forms/:id', path))) {
      const f = db.forms.find((x) => x.id === m.id);
      if (!f) throw fail(404, 'Is-sottomissjoni ma nstabitx.', { code: 'not_found' });
      if (method === 'PATCH') {
        need(SUBMISSION_STATUSES.includes(body.status), 'status', 'Status mhux magħruf.');
        f.status = body.status; f.decidedAt = ['handled', 'approved', 'rejected', 'spam'].includes(body.status) ? now() : null;
      } else if (method !== 'GET') throw fail(405, 'Metodu mhux sapport.', { code: 'method_not_allowed' });
      out = clone(f);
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
