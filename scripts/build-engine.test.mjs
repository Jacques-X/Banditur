import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FORBIDDEN_PACKAGES, forbiddenFor, pyInstallerArgs, bundleProblems, venvProblem, buildEngine, hasBundledFfmpeg } from './build-engine.mjs';

const bundle = (files) => {
  const dir = mkdtempSync(join(tmpdir(), 'bt-be-'));
  for (const f of files) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), 'x'); }
  return dir;
};
const GOOD = ['transcribe-bundle.exe', '_internal/nvidia/cublas/bin/cublas64_12.dll', '_internal/nvidia/cudnn/bin/cudnn64_9.dll', '_internal/ctranslate2/x.dll', '_internal/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe', '_internal/numpy/a.py'];

test('the forbidden list matches the shell script; Windows also forbids mlx', () => {
  assert.deepEqual(FORBIDDEN_PACKAGES, ['torch', 'torchaudio', 'scipy', 'hf_xet', 'transformers', 'tokenizers', 'nltk', 'ctc_forced_aligner', 'pyannote', 'numba', 'llvmlite']);
  assert.ok(!forbiddenFor('darwin').includes('mlx'));
  assert.ok(forbiddenFor('win32').includes('mlx'));
  for (const ok of ['tokenizers', 'av', 'huggingface_hub']) assert.ok(!forbiddenFor('win32').includes(ok), ok);
  assert.ok(forbiddenFor('darwin').includes('tokenizers'));
  for (const bad of ['torch', 'torchaudio', 'scipy', 'hf_xet', 'transformers', 'nltk', 'ctc_forced_aligner', 'pyannote', 'numba', 'llvmlite', 'mlx_whisper']) assert.ok(forbiddenFor('win32').includes(bad), bad);
});

test('PyInstaller runs with the same flags as the script, as an argument array (paths with spaces and non-ASCII stay whole)', () => {
  const root = '/home/Xogħoli/Proġetti Code/Banditur';
  const a = pyInstallerArgs(root);
  assert.deepEqual(a.slice(0, 4), ['-m', 'PyInstaller', '--noconfirm', '--clean']);
  assert.ok(a.includes(join(root, 'sidecar-dist')) && a.includes(join(root, 'build')));
  assert.equal(a.at(-1), join(root, 'transcribe-bundle.spec'));
  assert.ok(a.every((x) => !/\n/.test(x)));
});

test('bundleProblems on Windows: good bundle, missing exe, forbidden package, missing ffmpeg', () => {
  const ok = bundle(GOOD);
  assert.deepEqual(bundleProblems(ok, 'win32'), []);
  assert.equal(hasBundledFfmpeg(ok, 'win32'), true);
  rmSync(ok, { recursive: true });

  const noExe = bundle(GOOD.slice(1));
  const noCuda = bundle(GOOD.filter((f) => !/cudnn/.test(f)));
  assert.match(bundleProblems(noCuda, 'win32').join(), /nvidia\/cudnn\/bin/);
  rmSync(noCuda, { recursive: true });
  assert.match(bundleProblems(noExe, 'win32')[0], /did not produce an executable/);
  rmSync(noExe, { recursive: true });

  for (const pkg of ['torch', 'scipy', 'pyannote', 'mlx']) {
    const bad = bundle([...GOOD, `_internal/${pkg}/x.py`]);
    assert.match(bundleProblems(bad, 'win32').join(), new RegExp(`excluded heavyweight package \\(${pkg}\\)`));
    rmSync(bad, { recursive: true });
  }
  const noFf = bundle(GOOD.filter((f) => !/ffmpeg/.test(f)));
  assert.match(bundleProblems(noFf, 'win32').join(), /ffmpeg/);
  rmSync(noFf, { recursive: true });
});

test('venvProblem: missing, broken, unsupported, incomplete; Windows hint names winget', () => {
  assert.match(venvProblem({ exists: false }, { platform: 'win32' }), /winget install Python\.Python\.3\.13/);
  assert.match(venvProblem({ exists: true, version: null }, { platform: 'win32' }), /does not run/);
  assert.match(venvProblem({ exists: true, version: '3.14.0', missing: [] }, { platform: 'win32' }), /Python 3\.14\.0.*3\.10–3\.13/);
  assert.match(venvProblem({ exists: true, version: '3.13.1', missing: ['faster_whisper'] }, { platform: 'win32' }), /faster_whisper/);
  assert.equal(venvProblem({ exists: true, version: '3.13.1', missing: [] }, { platform: 'win32' }), null);
});

test('buildEngine on macOS only runs the shell script', async () => {
  const calls = [];
  await buildEngine({ root: '/r', platform: 'darwin', run: (c, a) => { calls.push([c, ...a]); return 0; } });
  assert.deepEqual(calls, [['bash', join('/r', 'scripts', 'build-transcribe-sidecar.sh')]]);
  await assert.rejects(buildEngine({ root: '/r', platform: 'darwin', run: () => 3 }), /exit 3/);
});

test('buildEngine on Windows: venv python, PyInstaller, then the guards', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bt-be-w-'));
  const calls = [];
  const inspect = async () => ({ exists: true, version: '3.13.5', missing: [] });
  const run = (cmd, args) => {
    calls.push([cmd, ...args]);
    for (const f of GOOD) { mkdirSync(join(root, 'sidecar-dist/transcribe-bundle', f, '..'), { recursive: true }); writeFileSync(join(root, 'sidecar-dist/transcribe-bundle', f), 'x'); }
    return 0;
  };
  await buildEngine({ root, platform: 'win32', run, inspect, log: () => {} });
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /venv[\\/]Scripts[\\/]python\.exe$/);
  assert.deepEqual(calls[0].slice(1, 5), ['-m', 'PyInstaller', '--noconfirm', '--clean']);

  await assert.rejects(buildEngine({ root, platform: 'win32', run: () => 1, inspect, log: () => {} }), /PyInstaller failed/);
  await assert.rejects(buildEngine({ root, platform: 'win32', run: () => 0, inspect, log: () => {} }), /did not produce an executable/);
  await assert.rejects(buildEngine({ root, platform: 'win32', run, inspect: async () => ({ exists: false }), log: () => {} }), /Missing Python environment/);
  assert.ok(existsSync(root));
  rmSync(root, { recursive: true });
});
