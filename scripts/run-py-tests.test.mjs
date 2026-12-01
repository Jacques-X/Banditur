import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PY_TESTS, testFiles, interpreterCandidates, pickInterpreter, runAll } from './run-py-tests.mjs';

test('the same test files as before', () => {
  assert.deepEqual(PY_TESTS, ['test_maltese.py', 'test_passage.py', 'test_serve.py', 'test_fireworks.py', 'test_matte.py', 'test_awdjo.py', 'test_reuse.py', 'test_asr_backend.py']);
  assert.ok(!testFiles(() => false).includes('test_reuse_onnx.py'));
  assert.ok(testFiles(() => true).includes('test_reuse_onnx.py'));
});

test('interpreters: the venv first when it exists; py -3 only on Windows', () => {
  const none = interpreterCandidates('/r', 'darwin', () => false);
  assert.deepEqual(none.map((c) => c.cmd), ['python3', 'python']);
  const mac = interpreterCandidates('/r', 'darwin', () => true);
  assert.match(mac[0].cmd, /venv[\\/]bin[\\/]python$/);
  const win = interpreterCandidates('C:\\r', 'win32', () => true);
  assert.match(win[0].cmd, /venv[\\/]Scripts[\\/]python\.exe$/);
  assert.deepEqual(win.at(-1), { cmd: 'py', args: ['-3'] });
});

test('pickInterpreter takes the first that runs', () => {
  const c = [{ cmd: 'a', args: [] }, { cmd: 'b', args: [] }, { cmd: 'c', args: [] }];
  assert.equal(pickInterpreter(c, (x) => x.cmd !== 'a').cmd, 'b');
  assert.equal(pickInterpreter(c, () => false), null);
});

test('runAll runs everything and reports every failure', () => {
  const seen = [];
  const failed = runAll({ cmd: 'p', args: [] }, ['a.py', 'b.py', 'c.py'], (_i, f) => { seen.push(f); return f === 'b.py' || f === 'c.py' ? 1 : 0; });
  assert.deepEqual(seen, ['a.py', 'b.py', 'c.py']);
  assert.deepEqual(failed, ['b.py', 'c.py']);
});
