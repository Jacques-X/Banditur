import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectModels, parseDirs, withMeasured, releaseCreateArgs, releaseUploadArgs, SOURCES } from './upload-models.mjs';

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
