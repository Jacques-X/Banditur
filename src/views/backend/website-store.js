// The Każin website, answered from this computer until the real website API exists. Paths (under /api/website):
//   GET /overview · POST /publish
//   GET|POST /news, PATCH|DELETE /news/:id         (title, body, date, image, status draft|published, source?)
//   GET|POST /pages, PATCH|DELETE /pages/:id       (title, slug, body, status)
//   GET /messages, PATCH|DELETE /messages/:id      (contact-form inbox; PATCH { read })
//   GET|PATCH /settings                            (site_title, contact_email, phone, address, facebook, instagram)
// Writes may carry `request_id`: a repeated create answers the same record. Tested in website-store.test.mjs.
import { fail, clone, createDoc, match, pick, slugify } from './mock-core.js';

export const STORAGE_KEY = 'banditur_backend_website';
const STATUSES = ['draft', 'published'];
const COLLECTIONS = {
  news: { fields: ['title', 'body', 'date', 'image', 'status', 'source'], gone: 'L-aħbar tneħħa.' },
  pages: { fields: ['title', 'slug', 'body', 'status'], gone: 'Il-paġna tneħħiet.' },
};
const SETTINGS = ['site_title', 'contact_email', 'phone', 'address', 'facebook', 'instagram'];

const seed = (now) => ({
  version: 1, published_at: null, dirty: false,
  settings: { site_title: 'Każin', contact_email: '', phone: '', address: '', facebook: '', instagram: '' },
  news: [{ id: 'n1', title: 'Merħba fuq is-sit il-ġdid', body: 'Dan huwa test.', date: now.slice(0, 10), image: '', status: 'draft', created_at: now, updated_at: now }],
  pages: [{ id: 'p1', title: 'Dwarna', slug: 'dwarna', body: '', status: 'draft', created_at: now, updated_at: now }],
  messages: [{ id: 'm1', name: 'Marija', email: 'marija@example.com', body: 'Bonġu, kif nista nissieħeb?', read: false, created_at: now }],
  requests: {},
});
const valid = (d) => d && Array.isArray(d.news) && Array.isArray(d.pages) && Array.isArray(d.messages) && d.settings && typeof d.settings === 'object';

export function createWebsiteStore(storage, { newId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
  const doc = createDoc(storage, STORAGE_KEY, () => seed(now()), valid);

  function validate(kind, rec, db, self) {
    if (!rec.title) throw fail(400, 'Ħu titlu.');
    if (rec.status && !STATUSES.includes(rec.status)) throw fail(400, 'Status mhux magħruf.');
    if (kind === 'pages') {
      if (!rec.slug) throw fail(400, 'Il-paġna teħtieġ slug.');
      if (db.pages.some((p) => p.slug === rec.slug && p.id !== self)) throw fail(409, 'Dan is-slug diġà jintuża.');
    }
  }

  function collection(kind, method, id, body, db) {
    const spec = COLLECTIONS[kind], list = db[kind];
    if (method === 'GET' && !id) return clone([...list].sort((a, b) => (b.date || b.created_at).localeCompare(a.date || a.created_at)));
    if (method === 'POST' && !id) {
      if (body.request_id && db.requests[body.request_id]) return clone(list.find((r) => r.id === db.requests[body.request_id]) ?? fail(409, 'Diġà maħluq.'));
      const rec = { status: 'draft', ...pick(body, spec.fields) };
      if (kind === 'pages' && !rec.slug && rec.title) rec.slug = slugify(rec.title);
      if (kind === 'news' && !rec.date) rec.date = now().slice(0, 10);
      validate(kind, rec, db);
      Object.assign(rec, { id: newId(), created_at: now(), updated_at: now() });
      list.push(rec); db.dirty = true;
      if (body.request_id) db.requests[body.request_id] = rec.id;
      return clone(rec);
    }
    const rec = list.find((r) => r.id === id);
    if (!rec) throw fail(404, spec.gone);
    if (method === 'PATCH') {
      const next = { ...rec, ...pick(body, spec.fields), updated_at: now() };
      validate(kind, next, db, id);
      Object.assign(rec, next); db.dirty = true;
      return clone(rec);
    }
    if (method === 'DELETE') { list.splice(list.indexOf(rec), 1); db.dirty = true; return { ok: true }; }
    throw fail(405, 'Metodu mhux sapport.');
  }

  /** request({ method, path, body }) → the same shapes as the website API. */
  async function request({ method = 'GET', path, body = {} }) {
    const db = doc.read();
    let out, m;
    if (path === '/overview' && method === 'GET') {
      out = {
        online: true, site_title: db.settings.site_title, published_at: db.published_at, unpublished_changes: db.dirty,
        counts: { news: db.news.length, pages: db.pages.length, unread_messages: db.messages.filter((x) => !x.read).length },
      };
    } else if (path === '/publish' && method === 'POST') {
      db.published_at = now(); db.dirty = false; out = { published_at: db.published_at };
    } else if (path === '/settings') {
      if (method === 'PATCH') Object.assign(db.settings, pick(body, SETTINGS, 300)), db.dirty = true;
      else if (method !== 'GET') throw fail(405, 'Metodu mhux sapport.');
      out = clone(db.settings);
    } else if ((m = match('/messages/:id', path) || (path === '/messages' ? {} : null))) {
      if (method === 'GET' && !m.id) out = clone([...db.messages].sort((a, b) => b.created_at.localeCompare(a.created_at)));
      else {
        const msg = db.messages.find((x) => x.id === m.id);
        if (!msg) throw fail(404, 'Il-messaġġ tneħħa.');
        if (method === 'PATCH') { msg.read = body.read !== false; out = clone(msg); }
        else if (method === 'DELETE') { db.messages.splice(db.messages.indexOf(msg), 1); out = { ok: true }; }
        else throw fail(405, 'Metodu mhux sapport.');
      }
    } else if ((m = match('/:kind/:id', path) || match('/:kind', path)) && COLLECTIONS[m.kind]) {
      out = collection(m.kind, method, m.id, body, db);
    } else throw fail(404, 'Mhux magħruf.');
    doc.write(db);
    return out;
  }
  return { request };
}
