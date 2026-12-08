// The shared brand guide, answered from this computer until the server has it (2026-12-08). Paths (under /v1/admin):
//   GET /brand            → { brand: { revision, updatedAt, updatedBy, guide } }   (404 when never published; one guide shared by all accounts)
//   PUT /brand { revision?, guide }   → { brand }   (first publish: no revision; later: the revision you last saw, else 409 + current)
// `guide` is the object views/brand/brand.js `clean()` produces. Tested in backend.test.mjs.
import { fail, clone, createDoc } from './mock-core.js';

export const STORAGE_KEY = 'banditur_backend_brand';
const valid = (d) => d && typeof d === 'object' && !Array.isArray(d);

export function createBrandStore(storage, { now = () => new Date().toISOString() } = {}) {
  const doc = createDoc(storage, STORAGE_KEY, () => ({ version: 2, brand: null }), valid);
  async function request({ method = 'GET', path, body = {}, key = null }) {
    if (!key) throw fail(401, 'Id-dħul skada. Idħol mill-ġdid.', { code: 'unauthenticated' });
    if (path !== '/v1/admin/brand') throw fail(404, 'Mhux magħruf.', { code: 'not_found' });
    const db = doc.read();
    if (method === 'GET') {
      if (!db.brand) throw fail(404, 'Il-brand guide għadha ma ġietx ippubblikata.', { code: 'not_found' });
      return { brand: clone(db.brand) };
    }
    if (method === 'PUT') {
      if (!body.guide || typeof body.guide !== 'object' || Array.isArray(body.guide)) throw fail(400, 'Il-brand guide mhix valida.', { code: 'invalid', fields: { guide: 'Il-brand guide mhix valida.' } });
      const cur = db.brand;
      if (cur && body.revision !== cur.revision) throw fail(409, 'Xi ħadd ieħor ippubblika verżjoni aktar ġdida.', { code: 'conflict', current: clone(cur) });
      if (!cur && body.revision !== undefined && body.revision !== null) throw fail(409, 'Mhemmx verżjoni b’din ir-reviżjoni.', { code: 'conflict' });
      db.brand = { revision: (cur?.revision ?? 0) + 1, updatedAt: now(), updatedBy: 'mock', guide: clone(body.guide) };
      doc.write(db);
      return { brand: clone(db.brand) };
    }
    throw fail(405, 'Metodu mhux sapport.', { code: 'method_not_allowed' });
  }
  return { request };
}
