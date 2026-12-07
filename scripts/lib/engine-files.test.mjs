import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, crc32 } from 'node:zlib';
import { buildEngineList, readZipIndex, walkEngine } from './engine-files.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'banditur-engfiles-'));
const sha = (b) => createHash('sha256').update(b).digest('hex');

/** A plain zip (stored or deflate per entry) with the local-header extra field some tools add. */
function makeZip(path, entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data, method = 8, extra = Buffer.alloc(0) } of entries) {
    const nameBuf = Buffer.from(name);
    const packed = method === 8 ? deflateRawSync(data) : data;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(extra.length, 28);
    parts.push(lh, nameBuf, extra, packed);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc32(data), 16); ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += 30 + nameBuf.length + extra.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  writeFileSync(path, Buffer.concat([...parts, cd, end]));
}

test('the zip index says where each entry\'s bytes are, extra fields included', () => {
  const dir = tmp();
  const zip = join(dir, 'e.zip');
  const a = Buffer.from('hello hello hello hello'.repeat(20));
  const b = Buffer.from('stored bytes');
  makeZip(zip, [{ name: 'a.txt', data: a, extra: Buffer.from([1, 2, 3, 4]) }, { name: 'sub/', data: Buffer.alloc(0), method: 0 }, { name: 'sub/b.bin', data: b, method: 0 }]);
  const idx = readZipIndex(zip);
  assert.deepEqual([...idx.keys()], ['a.txt', 'sub/b.bin']);
  const buf = readFileSync(zip);
  const za = idx.get('a.txt');
  assert.equal(za.size, a.length);
  assert.deepEqual(buf.subarray(za.offset, za.offset + za.packed), deflateRawSync(a));
  const zb = idx.get('sub/b.bin');
  assert.deepEqual(buf.subarray(zb.offset, zb.offset + zb.packed), b);
});



test('the list holds size, checksum, mode, zip position and symlinks, sorted', async () => {
  const dir = tmp();
  const eng = join(dir, 'engine');
  mkdirSync(join(eng, 'lib'), { recursive: true });
  const exe = Buffer.from('#!bin');
  const lib = Buffer.from('library'.repeat(100));
  writeFileSync(join(eng, 'run'), exe); chmodSync(join(eng, 'run'), 0o755);
  writeFileSync(join(eng, 'lib', 'x.so'), lib); chmodSync(join(eng, 'lib', 'x.so'), 0o644);
  symlinkSync('x.so', join(eng, 'lib', 'x.so.1'));
  const zip = join(dir, 'engine.zip');
  makeZip(zip, [{ name: 'lib/x.so', data: lib }, { name: 'run', data: exe, method: 0 }, { name: 'lib/x.so.1', data: Buffer.from('x.so'), method: 0 }]);
  const list = await buildEngineList({ engineDir: eng, zipPath: zip, zip: { asset: 'engine.zip', bytes: 1, sha256: 'a'.repeat(64) } });
  assert.equal(list.schema, 1);
  assert.deepEqual(list.files.map((f) => f.path), ['lib/x.so', 'run']);
  assert.deepEqual(list.links, [{ path: 'lib/x.so.1', target: 'x.so' }]);
  const run = list.files.find((f) => f.path === 'run');
  assert.equal(run.sha256, sha(exe));
  assert.equal(run.mode, 0o755);
  assert.equal(run.method, 0);
  assert.equal(run.packed, exe.length);
  assert.equal(list.files[0].method, 8);
  assert.equal(list.files[0].size, lib.length);
});

test('a file the zip does not hold, or holds with another size, refuses the list', async () => {
  const dir = tmp();
  const eng = join(dir, 'engine');
  mkdirSync(eng);
  writeFileSync(join(eng, 'a'), 'aaaa');
  const zip = join(dir, 'z.zip');
  makeZip(zip, [{ name: 'b', data: Buffer.from('bbbb') }]);
  await assert.rejects(buildEngineList({ engineDir: eng, zipPath: zip, zip: {} }), /not in the engine zip/);
  makeZip(zip, [{ name: 'a', data: Buffer.from('aaaaa') }]);
  await assert.rejects(buildEngineList({ engineDir: eng, zipPath: zip, zip: {} }), /bytes on disk/);
});

test('walkEngine lists nested files with / paths', () => {
  const dir = tmp();
  mkdirSync(join(dir, 'a', 'b'), { recursive: true });
  writeFileSync(join(dir, 'a', 'b', 'c'), 'x');
  writeFileSync(join(dir, 'top'), 'y');
  assert.deepEqual(walkEngine(dir).files.map((f) => f.path), ['a/b/c', 'top']);
});
