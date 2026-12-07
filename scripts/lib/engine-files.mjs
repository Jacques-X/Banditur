// The engine's file list for delta updates (README → In-app updates). Written by scripts/release-pack.mjs next to
// engine.zip; src-tauri/src/engine_delta.rs is the other side of this format.
//
//   { schema: 1, zip: { asset, bytes, sha256 },
//     files: [ { path, size, sha256, mode, offset, packed, method } ],   regular files, sorted by path
//     links: [ { path, target } ] }                                      symlinks (the Mac engine has a few)
//
// `offset`/`packed`/`method` say where the file's bytes sit INSIDE engine.zip (the data after its local header, its
// compressed length, 0 = stored, 8 = deflate), so the app can fetch only the files it lacks with HTTP Range requests on
// the one asset that is already published: nothing is uploaded twice. `sha256` and `size` are of the unpacked file.
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, readSync } from 'node:fs';
import { join } from 'node:path';

export const LIST_SCHEMA = 1;

const sha256File = (path) => new Promise((ok, fail) => {
  const h = createHash('sha256');
  createReadStream(path).on('data', (c) => h.update(c)).on('error', fail).on('end', () => ok(h.digest('hex')));
});

/** Every file and symlink under `dir`, with `/`-separated relative paths (sorted). Other kinds are refused. */
export function walkEngine(dir) {
  const files = [];
  const links = [];
  const visit = (abs, rel) => {
    for (const name of readdirSync(abs).sort()) {
      const a = join(abs, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(a);
      if (st.isSymbolicLink()) links.push({ path: r, target: readlinkSync(a) });
      else if (st.isDirectory()) visit(a, r);
      else if (st.isFile()) files.push({ path: r, abs: a, size: st.size, mode: st.mode & 0o777 });
      else throw new Error(`${r}: not a regular file, folder or symlink.`);
    }
  };
  visit(dir, '');
  return { files, links };
}

const u16 = (b, o) => b.readUInt16LE(o);
const u32 = (b, o) => b.readUInt32LE(o);

/**
 * Where each entry's data sits in a zip: Map name → { offset, packed, size, method }, from the central directory (the
 * local headers are read for their name and extra lengths). Plain zips only: a zip64 archive (4+ GiB, or 65,535+ entries)
 * is refused, GitHub's 2 GiB asset limit keeps ours below it.
 */
export function readZipIndex(zipPath) {
  const fd = openSync(zipPath, 'r');
  try {
    const total = fstatSync(fd).size;
    const tailLen = Math.min(total, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, total - tailLen);
    let e = tailLen - 22;
    while (e >= 0 && u32(tail, e) !== 0x06054b50) e--;
    if (e < 0) throw new Error('No end-of-central-directory record: not a zip.');
    const count = u16(tail, e + 10);
    const cdSize = u32(tail, e + 12);
    const cdOffset = u32(tail, e + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('zip64 archives are not supported.');
    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOffset);
    const index = new Map();
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (u32(cd, p) !== 0x02014b50) throw new Error('Damaged central directory.');
      const method = u16(cd, p + 10);
      const packed = u32(cd, p + 20);
      const size = u32(cd, p + 24);
      const nameLen = u16(cd, p + 28);
      const extraLen = u16(cd, p + 30);
      const commentLen = u16(cd, p + 32);
      const local = u32(cd, p + 42);
      if (packed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new Error('zip64 entries are not supported.');
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen);
      p += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith('/')) continue;
      const head = Buffer.alloc(30);
      readSync(fd, head, 0, 30, local);
      if (u32(head, 0) !== 0x04034b50) throw new Error(`${name}: damaged local header.`);
      index.set(name, { offset: local + 30 + u16(head, 26) + u16(head, 28), packed, size, method });
    }
    return index;
  } finally {
    closeSync(fd);
  }
}

/**
 * The list for an engine folder and the zip made from it. Throws when a file is not in the zip, has another size
 * there, or uses a method the app cannot read (only stored and deflate); the caller then ships the release without a
 * list and the app downloads the whole zip.
 */
export async function buildEngineList({ engineDir, zipPath, zip }) {
  const { files, links } = walkEngine(engineDir);
  const index = readZipIndex(zipPath);
  const out = [];
  for (const f of files) {
    const z = index.get(f.path);
    if (!z) throw new Error(`${f.path} is not in the engine zip.`);
    if (z.size !== f.size) throw new Error(`${f.path}: ${f.size} bytes on disk, ${z.size} in the zip.`);
    if (z.method !== 0 && z.method !== 8) throw new Error(`${f.path}: zip method ${z.method} is not supported.`);
    out.push({ path: f.path, size: f.size, sha256: await sha256File(f.abs), mode: f.mode, offset: z.offset, packed: z.packed, method: z.method });
  }
  return { schema: LIST_SCHEMA, zip, files: out, links };
}
