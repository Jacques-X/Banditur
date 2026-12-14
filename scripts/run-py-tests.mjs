#!/usr/bin/env node
// npm run test:py — run the sidecar's Python tests one after the other and fail if any failed.
// Python: the engine's venv when it exists, else python3, python, or `py -3` (Windows). No shell, so it works in cmd.exe and bash alike.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { venvPython } from './lib/python-env.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export const PY_TESTS = [
  'test_maltese.py', 'test_passage.py', 'test_serve.py', 'test_fireworks.py', 'test_matte.py', 'test_cutout.py',
  'test_awdjo.py', 'test_reuse.py', 'test_asr_backend.py', 'test_peaks.py', 'test_footage.py',
  'test_normalize_engine_zip.py', 'test_ytdlp_run.py',
];
/** Added by the Windows Awdjo work; run only when the file exists. */
export const OPTIONAL_PY_TESTS = ['test_reuse_onnx.py'];
export const testFiles = (exists = (f) => existsSync(join(ROOT, 'sidecar', f))) => [...PY_TESTS, ...OPTIONAL_PY_TESTS.filter(exists)];

/** Interpreters to try, in order: { cmd, args } (args come before the script). */
export function interpreterCandidates(root, platform = process.platform, exists = existsSync) {
  const venv = venvPython(root, platform);
  return [
    ...(exists(venv) ? [{ cmd: venv, args: [] }] : []),
    { cmd: 'python3', args: [] }, { cmd: 'python', args: [] },
    ...(platform === 'win32' ? [{ cmd: 'py', args: ['-3'] }] : []),
  ];
}

/** The first candidate for which `works(candidate)` is true, or null. */
export const pickInterpreter = (candidates, works) => candidates.find((c) => works(c)) ?? null;

const runs = (c) => spawnSync(c.cmd, [...c.args, '-c', 'import sys'], { stdio: 'ignore', windowsHide: true }).status === 0;

/** Run every test file; → names of the ones that failed. `run(interp, file)` → exit status. */
export function runAll(interp, files, run) {
  const failed = [];
  for (const f of files) {
    console.log(`\n▸ ${f}`);
    if (run(interp, f) !== 0) failed.push(f);
  }
  return failed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const interp = pickInterpreter(interpreterCandidates(ROOT), runs);
  if (!interp) { console.error('No Python found (venv, python3, python or py -3). Run npm run build:local, or install Python 3.13.'); process.exit(1); }
  console.log(`Python: ${[interp.cmd, ...interp.args].join(' ')}`);
  const env = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
  const failed = runAll(interp, testFiles(), (c, f) => spawnSync(c.cmd, [...c.args, join('sidecar', f)], { cwd: ROOT, stdio: 'inherit', env, windowsHide: true }).status ?? 1);
  if (failed.length) { console.error(`\nFailed: ${failed.join(', ')}`); process.exit(1); }
  console.log(`\nAll ${testFiles().length} Python test files passed.`);
}
