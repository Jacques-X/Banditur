// The notice-board screens, answered from this computer until the real screen API exists. Paths (under /api/screen):
//   GET|POST /screens, PATCH|DELETE /screens/:id                (name, location, enabled)
//   GET|POST /screens/:id/views, PATCH|DELETE /screens/:id/views/:vid
//        view = { kind poster|splash|text, title, text, image, seconds, enabled, from, to, source? }
//   POST /screens/:id/views/reorder { ids }                     the playlist order
//   PUT|DELETE /screens/:id/override                            { title, text, minutes }: shown on top, then cleared
// A change raises `rev`; the screen reports it applied on a later poll (`pending` is true until then).
// Tested in screen-store.test.mjs.
import { fail, clone, createDoc, match, pick } from './mock-core.js';

export const STORAGE_KEY = 'banditur_backend_screen';
export const KINDS = ['poster', 'splash', 'text'];
const VIEW_FIELDS = ['kind', 'title', 'text', 'image', 'seconds', 'enabled', 'from', 'to', 'source'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const seed = (now) => ({
  version: 1,
  screens: [{ id: 's1', name: 'Dħul', location: 'Bieb ewlieni', enabled: true, rev: 1, applied_rev: 1, last_seen: now, override: null, views: [
    { id: 'v1', kind: 'splash', title: 'Merħba Każin', text: '', image: '', seconds: 8, enabled: true, from: '', to: '' },
  ] }],
});
const valid = (d) => d && Array.isArray(d.screens);

export function createScreenStore(storage, { newId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
  const doc = createDoc(storage, STORAGE_KEY, () => seed(now()), valid);
  const bump = (s) => { s.rev += 1; };

  function checkView(v) {
    if (!KINDS.includes(v.kind)) throw fail(400, 'Tip ta’ veduta mhux magħruf.');
    if (!v.title && !v.text && !v.image) throw fail(400, 'Il-veduta tkun vojta: żid titlu, test jew stampa.');
    if (!(v.seconds >= 3 && v.seconds <= 600)) throw fail(400, 'Is-sekondi jridu jkunu bejn 3 u 600.');
    for (const d of [v.from, v.to]) if (d && !DATE.test(d)) throw fail(400, 'Data mhux valida.');
    if (v.from && v.to && v.from > v.to) throw fail(400, 'Id-data tal-bidu hija wara t-tmiem.');
  }

  function views(s, method, vid, body) {
    if (method === 'GET' && !vid) return clone(s.views);
    if (method === 'POST' && vid === 'reorder') {
      const ids = Array.isArray(body.ids) ? body.ids : [];
      if (ids.length !== s.views.length || !s.views.every((v) => ids.includes(v.id))) throw fail(400, 'L-ordni mhux kompla.');
      s.views = ids.map((id) => s.views.find((v) => v.id === id)); bump(s);
      return clone(s.views);
    }
    if (method === 'POST' && !vid) {
      const v = { kind: 'poster', title: '', text: '', image: '', seconds: 10, enabled: true, from: '', to: '', ...pick(body, VIEW_FIELDS) };
      checkView(v); v.id = newId(); s.views.push(v); bump(s);
      return clone(v);
    }
    const v = s.views.find((x) => x.id === vid);
    if (!v) throw fail(404, 'Il-veduta tneħħiet.');
    if (method === 'PATCH') { const next = { ...v, ...pick(body, VIEW_FIELDS) }; checkView(next); Object.assign(v, next); bump(s); return clone(v); }
    if (method === 'DELETE') { s.views.splice(s.views.indexOf(v), 1); bump(s); return { ok: true }; }
    throw fail(405, 'Metodu mhux sapport.');
  }

  function override(s, method, body) {
    if (method === 'PUT') {
      const o = pick(body, ['title', 'text', 'image']);
      const minutes = Number(body.minutes);
      if (!o.title && !o.text && !o.image) throw fail(400, 'Ikteb xi ħaġa biex turi.');
      if (!(minutes >= 1 && minutes <= 1440)) throw fail(400, 'Il-minuti jridu jkunu bejn 1 u 1440.');
      s.override = { ...o, until: new Date(Date.parse(now()) + minutes * 60000).toISOString() }; bump(s);
      return clone(s.override);
    }
    if (method === 'DELETE') { s.override = null; bump(s); return { ok: true }; }
    throw fail(405, 'Metodu mhux sapport.');
  }

  const publicScreen = (s) => {
    const { views: list, ...rest } = s;
    const o = s.override && s.override.until > now() ? s.override : null;
    return { ...rest, override: o, view_count: list.length, pending: s.rev > s.applied_rev, online: s.enabled };
  };

  async function request({ method = 'GET', path, body = {} }) {
    const db = doc.read();
    let out, m;
    if (path === '/screens' && method === 'GET') {
      out = clone(db.screens.map(publicScreen));
      for (const s of db.screens) { s.applied_rev = s.rev; s.last_seen = now(); }   // the screen polls and catches up
    } else if (path === '/screens' && method === 'POST') {
      const f = pick(body, ['name', 'location'], 80);
      if (!f.name) throw fail(400, 'Ħu isem lill-iskrin.');
      const s = { id: newId(), location: '', ...f, enabled: true, rev: 1, applied_rev: 0, last_seen: null, override: null, views: [] };
      db.screens.push(s); out = clone(publicScreen(s));
    } else if ((m = match('/screens/:id/views/:vid', path) || match('/screens/:id/views', path) || match('/screens/:id/override', path) || match('/screens/:id', path))) {
      const s = db.screens.find((x) => x.id === m.id);
      if (!s) throw fail(404, 'L-iskrin tneħħa.');
      if (path.endsWith('/override')) out = override(s, method, body);
      else if (path.includes('/views')) out = views(s, method, m.vid, body);
      else if (method === 'PATCH') {
        const f = pick(body, ['name', 'location', 'enabled'], 80);
        if (f.name === '') throw fail(400, 'Ħu isem lill-iskrin.');
        Object.assign(s, f); bump(s); out = clone(publicScreen(s));
      } else if (method === 'DELETE') { db.screens.splice(db.screens.indexOf(s), 1); out = { ok: true }; }
      else throw fail(405, 'Metodu mhux sapport.');
    } else throw fail(404, 'Mhux magħruf.');
    doc.write(db);
    return out;
  }
  return { request };
}
