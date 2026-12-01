import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { selectModels, parseDirs, withMeasured, releaseCreateArgs, releaseUploadArgs, SOURCES, planParts, partAsset, parsePartSize, splitFile, DEFAULT_PART_SIZE } from './upload-models.mjs';

const cat = { repo: 'o/r', models: [
  { id: 'a', tag: 'models-v1', files: [{ name: 'x', asset: 'a.x', bytes: 1, sha256: 's' }] },
  { id: 'b', tag: 'models-v2', files: [{ name: 'y', asset: 'b.y', bytes: 0, sha256: '' }] },
] };

test('only the ids given are selected, each keeps its own tag', () => {
  assert.deepEqual(selectModels(cat, ['b']).map((m) => [m.id, m.tag]), [['b', 'models-v2']]);
  assert.throws(() => selectModels(cat, []), /Name the models/);
  assert.throws(() => selectModels(cat, ['nope']), /Unknown model "nope"/);
});

test('--dir id=path, with spaces and non-ASCII kept whole', () => {
  assert.deepEqual(parseDirs(['a', '--dir', 'b=D:\\Proġetti Code\\m', '--dry-run']), { b: 'D:\\Proġetti Code\\m' });
  assert.throws(() => parseDirs(['--dir', 'nopath']), /id=path/);
});

test('withMeasured fills bytes and sha256 and keeps the other keys', () => {
  const f = withMeasured(cat.models[1], { 'b.y': { bytes: 5, sha256: 'abc' } });
  assert.deepEqual(f, [{ name: 'y', asset: 'b.y', bytes: 5, sha256: 'abc' }]);
  assert.throws(() => withMeasured(cat.models[1], {}), /no file measured/);
});

test('gh arguments are arrays; the release is a never-latest prerelease', () => {
  const c = releaseCreateArgs('o/r', 'models-v2', ['/tmp/a b/x'], 'n');
  assert.ok(c.includes('--latest=false') && c.includes('--prerelease') && c.includes('/tmp/a b/x'));
  assert.deepEqual(releaseUploadArgs('o/r', 'models-v2', ['p']), ['release', 'upload', 'models-v2', 'p', '--repo', 'o/r', '--clobber']);
  for (const id of ['maltese-whisper', 'nemotron-reuse', 'maltese-whisper-ct2', 'nemotron-reuse-onnx']) assert.ok(SOURCES[id], id);
});

test('parts are planned in order, and only for a file over the limit', () => {
  assert.deepEqual(planParts('m.w.bin', 10, 10), []);
  assert.deepEqual(planParts('m.w.bin', 10, 4), [
    { asset: 'm.w.bin.001', start: 0, bytes: 4 }, { asset: 'm.w.bin.002', start: 4, bytes: 4 }, { asset: 'm.w.bin.003', start: 8, bytes: 2 },
  ]);
  const plan = planParts('maltese-whisper-ct2.model.bin', 3086913008, DEFAULT_PART_SIZE);
  assert.deepEqual(plan.map((p) => [p.asset, p.bytes]), [['maltese-whisper-ct2.model.bin.001', 1.9e9], ['maltese-whisper-ct2.model.bin.002', 1186913008]]);
  assert.equal(plan.reduce((a, p) => a + p.bytes, 0), 3086913008);
  assert.ok(plan.every((p) => p.bytes < 2 ** 31));
  assert.equal(partAsset('a', 11), 'a.012');
});

test('--part-size', () => {
  assert.equal(parsePartSize(['x']), 1.9e9);
  assert.equal(parsePartSize(['--part-size', '1.5e9']), 1.5e9);
  assert.equal(parsePartSize(['--part-size', '1000']), 1000);
  assert.throws(() => parsePartSize(['--part-size', 'big']), /number of bytes/);
  assert.throws(() => parsePartSize(['--part-size']), /number of bytes/);
});

test('withMeasured writes parts for a split file and drops stale ones', () => {
  const model = { id: 'c', files: [
    { name: 'w.bin', asset: 'c.w.bin', bytes: 0, sha256: '' },
    { name: 'k.json', asset: 'c.k.json', bytes: 0, sha256: '', parts: [{ asset: 'old', bytes: 1, sha256: 'x' }] },
  ] };
  const f = withMeasured(model, {
    'c.w.bin': { bytes: 10, sha256: 'W', parts: [{ asset: 'c.w.bin.001', bytes: 6, sha256: 'A', extra: 1 }, { asset: 'c.w.bin.002', bytes: 4, sha256: 'B' }] },
    'c.k.json': { bytes: 2, sha256: 'K' },
  });
  assert.deepEqual(f[0], { name: 'w.bin', asset: 'c.w.bin', bytes: 10, sha256: 'W', parts: [{ asset: 'c.w.bin.001', bytes: 6, sha256: 'A' }, { asset: 'c.w.bin.002', bytes: 4, sha256: 'B' }] });
  assert.deepEqual(f[1], { name: 'k.json', asset: 'c.k.json', bytes: 2, sha256: 'K' });
});

test('splitFile cuts a real file into parts that join back to it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'banditur-split-test-'));
  try {
    const data = Buffer.from('0123456789abcdefghij!');
    const src = join(dir, 'src.bin');
    writeFileSync(src, data);
    const parts = await splitFile(src, dir, planParts('p', data.length, 8));
    assert.deepEqual(parts.map((p) => [p.asset, p.bytes]), [['p.001', 8], ['p.002', 8], ['p.003', 5]]);
    const joined = Buffer.concat(parts.map((p) => readFileSync(join(dir, p.asset))));
    assert.ok(joined.equals(data));
    for (const p of parts) assert.equal(p.sha256, createHash('sha256').update(readFileSync(join(dir, p.asset))).digest('hex'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the Windows Maltese model comes from ct2-maltese-whisper', () => {
  assert.equal(SOURCES['maltese-whisper-ct2'].dir, 'ct2-maltese-whisper');
  const models = JSON.parse(readFileSync(new URL('../src-tauri/models.json', import.meta.url), 'utf8')).models;
  const ct2 = models.find((m) => m.id === 'maltese-whisper-ct2');
  assert.deepEqual(ct2.files.map((f) => f.name), ['config.json', 'vocabulary.json', 'tokenizer.json', 'README.md', 'model.bin']);
});
