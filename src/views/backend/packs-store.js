// Shared watermark packs, answered from this computer until the server has them (2026-12-08). Paths (under /v1/admin):
//   GET    /watermark-packs                → { packs: PackDto[], total }
//   POST   /watermark-packs  multipart `file` (.bwpack)  → PackDto   (the server reads id, name, version and watermarks from the
//                                                          file's manifest; the app also sends `meta` as a hint, which the mock uses)
//                                                          409 `version_not_newer` unless the version is higher than the published one
//   GET    /watermark-packs/:id/download   → the .bwpack bytes (the mock answers { base64 })
//   DELETE /watermark-packs/:id            → { ok: true }   (stops offering it; installed copies stay)
// PackDto = { id, name, version, watermarks: [{ id, name, portrait, landscape }], bytes, sha256, publishedAt, publishedBy }
// The mock keeps the file bytes (base64) only up to 2 MB, because it lives in localStorage. Tested in backend.test.mjs.
import { fail, clone, createDoc, match } from './mock-core.js';

export const STORAGE_KEY = 'banditur_backend_packs';
export const MOCK_MAX_BYTES = 2_000_000;
const valid = (d) => d && Array.isArray(d.packs);
const dto = ({ data, ...p }) => p;

function toBase64(bytes) {
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function createPacksStore(storage, { now = () => new Date().toISOString() } = {}) {
  const doc = createDoc(storage, STORAGE_KEY, () => ({ version: 1, packs: [] }), valid);
  async function request({ method = 'GET', path, body, key = null }) {
    if (!key) throw fail(401, 'Id-dħul skada. Idħol mill-ġdid.', { code: 'unauthenticated' });
    const db = doc.read();
    let m;
    if (path === '/v1/admin/watermark-packs' && method === 'GET') return { packs: clone(db.packs.map(dto)), total: db.packs.length };
    if (path === '/v1/admin/watermark-packs' && method === 'POST') {
      const f = body instanceof FormData ? Object.fromEntries(body.entries()) : body;
      const file = f?.file;
      if (!file || !file.name) throw fail(400, 'Agħżel pack.', { code: 'invalid', fields: { file: 'Agħżel pack.' } });
      let meta; try { meta = JSON.parse(f.meta); } catch { meta = null; }
      if (!meta || !meta.id || !meta.name || !Number.isInteger(meta.version) || !Array.isArray(meta.watermarks)) throw fail(400, 'Il-pack mhux valid.', { code: 'invalid', fields: { file: 'Il-pack mhux valid.' } });
      if (file.size > MOCK_MAX_BYTES) throw fail(413, 'Il-pack huwa kbir wisq għall-eżempju.', { code: 'too_large' });
      const cur = db.packs.find((p) => p.id === meta.id);
      if (cur && meta.version <= cur.version) throw fail(409, `Is-server diġà għandu l-verżjoni ${cur.version}.`, { code: 'version_not_newer', current: dto(clone(cur)) });
      const bytes = new Uint8Array(await file.arrayBuffer());
      const rec = { id: meta.id, name: meta.name, version: meta.version, watermarks: meta.watermarks, bytes: bytes.length, sha256: `mock-${bytes.length}`, publishedAt: now(), publishedBy: 'mock', data: toBase64(bytes) };
      db.packs = [...db.packs.filter((p) => p.id !== meta.id), rec];
      doc.write(db);
      return dto(clone(rec));
    }
    if ((m = match('/v1/admin/watermark-packs/:id/download', path)) && method === 'GET') {
      const p = db.packs.find((x) => x.id === m.id);
      if (!p) throw fail(404, 'Il-pack ma nstabx.', { code: 'not_found' });
      return { base64: p.data, filename: `${p.id}.bwpack` };
    }
    if ((m = match('/v1/admin/watermark-packs/:id', path)) && method === 'DELETE') {
      const i = db.packs.findIndex((x) => x.id === m.id);
      if (i < 0) throw fail(404, 'Il-pack ma nstabx.', { code: 'not_found' });
      db.packs.splice(i, 1); doc.write(db);
      return { ok: true };
    }
    throw fail(404, 'Mhux magħruf.', { code: 'not_found' });
  }
  return { request };
}
