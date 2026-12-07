#!/usr/bin/env node
// npm run build:transcribe — build the transcription engine (PyInstaller onedir bundle) into sidecar-dist/transcribe-bundle/.
//
//   macOS    runs scripts/build-transcribe-sidecar.sh unchanged (MLX library discovery, install_name_tool, codesign).
//   Windows  runs `venv\Scripts\python.exe -m PyInstaller transcribe-bundle.spec …` (the same flags as the script), then the
//            same guards: the executable exists, no excluded heavyweight package, a bundled ffmpeg.
//
// The venv comes from `npm run build:local` (it creates and repairs it) or by hand, see requirements-windows.txt.
// Every process is started with an argument array: paths hold spaces and non-ASCII characters.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineExeName } from './lib/components.mjs';
import { RANGE_TEXT, WINGET_ID, isSupported, realPythonEnv, requirementsFile, venvPython } from './lib/python-env.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Packages the release engine must not contain (same list as scripts/build-transcribe-sidecar.sh); Windows also never ships MLX. */
export const FORBIDDEN_PACKAGES = ['torch', 'torchaudio', 'scipy', 'hf_xet', 'transformers', 'tokenizers', 'nltk', 'ctc_forced_aligner', 'pyannote', 'numba', 'llvmlite'];
/** On Windows faster-whisper needs `tokenizers`, `av` and `huggingface_hub`, so `tokenizers` is allowed there; MLX is never shipped. */
export const forbiddenFor = (platform = process.platform) => (platform === 'win32'
  ? [...FORBIDDEN_PACKAGES.filter((n) => n !== 'tokenizers'), 'mlx', 'mlx_whisper'] : FORBIDDEN_PACKAGES);

/** Folders the Windows engine must contain (CUDA runtime from the NVIDIA wheels, and CTranslate2), relative to the bundle. */
export const REQUIRED_WINDOWS = ['_internal/nvidia/cublas/bin', '_internal/nvidia/cudnn/bin', '_internal/ctranslate2'];

/** The PyInstaller command line (after the interpreter). */
export const pyInstallerArgs = (root) => [
  '-m', 'PyInstaller', '--noconfirm', '--clean',
  '--distpath', join(root, 'sidecar-dist'), '--workpath', join(root, 'build'),
  join(root, 'transcribe-bundle.spec'),
];

/** Is there a file called `ffmpeg-*` (on Windows an .exe) anywhere under `dir`? */
export function hasBundledFfmpeg(dir, platform = process.platform) {
  const want = platform === 'win32' ? /^ffmpeg-.*\.exe$/i : /^ffmpeg-/;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) { if (walk(full)) return true; } else if (want.test(name) && (platform === 'win32' || (st.mode & 0o111))) return true;
    }
    return false;
  };
  return existsSync(dir) && walk(dir);
}

/** What is wrong with a built bundle (empty list = fine). The Windows checks; macOS has its own in the shell script. */
export function bundleProblems(outputDir, platform = process.platform) {
  const problems = [];
  const exe = join(outputDir, engineExeName(platform));
  if (!existsSync(exe)) problems.push('Transcription sidecar build did not produce an executable.');
  const internal = join(outputDir, '_internal');
  const found = forbiddenFor(platform).filter((n) => existsSync(join(internal, n)));
  if (found.length) problems.push(`Transcription sidecar contains an excluded heavyweight package (${found.join(', ')}).`);
  if (platform === 'win32') {
    const missing = REQUIRED_WINDOWS.filter((r) => !existsSync(join(outputDir, ...r.split('/'))));
    if (missing.length) problems.push(`Transcription sidecar is missing ${missing.join(', ')} (CUDA libraries from the nvidia-* wheels and CTranslate2 must be bundled).`);
  }
  if (!hasBundledFfmpeg(outputDir, platform)) problems.push('Transcription sidecar is missing its bundled ffmpeg executable.');
  return problems;
}

/** Why the venv cannot build the engine, or null. `info` = { exists, version, missing } from python-env's inspect(). */
export function venvProblem(info, { platform = process.platform } = {}) {
  const hint = platform === 'win32'
    ? `Run: npm run build:local (it creates the venv; Python ${RANGE_TEXT} needed: winget install ${WINGET_ID}), or: py -3.13 -m venv venv, then venv\\Scripts\\python.exe -m pip install -r ${requirementsFile(platform)} pyinstaller`
    : 'Run: npm run build:local';
  if (!info.exists) return `Missing Python environment (venv). ${hint}`;
  if (!info.version) return `The venv's Python does not run. ${hint}`;
  if (!isSupported(info.version)) return `The venv uses Python ${info.version}; Banditur needs ${RANGE_TEXT}. ${hint}`;
  if (info.missing?.length) return `The venv is missing packages the engine needs (${info.missing.join(', ')}). ${hint}`;
  return null;
}

/** Build the engine. `run(cmd, args)` → exit status; injectable for tests. */
export async function buildEngine({
  root = ROOT, platform = process.platform, log = console.log,
  run = (cmd, args) => spawnSync(cmd, args, { cwd: root, stdio: 'inherit', windowsHide: true }).status,
  inspect = () => realPythonEnv(root, { platform }).inspect(),
} = {}) {
  if (platform !== 'win32') {
    const status = run('bash', [join(root, 'scripts', 'build-transcribe-sidecar.sh')]);
    if (status !== 0) throw new Error(`The engine build failed (exit ${status}).`);
    return;
  }
  const py = venvPython(root, platform);
  const problem = venvProblem(await inspect(), { platform });
  if (problem) throw new Error(problem);
  const out = join(root, 'sidecar-dist', 'transcribe-bundle');
  rmSync(out, { recursive: true, force: true });
  log(`$ ${[py, ...pyInstallerArgs(root)].join(' ')}`);
  const status = run(py, pyInstallerArgs(root));
  if (status !== 0) throw new Error(`PyInstaller failed (exit ${status}).`);
  const problems = bundleProblems(out, platform);
  if (problems.length) throw new Error(problems.join('\n'));
  log(`Engine built: ${out}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await buildEngine(); } catch (e) { console.error(e.message); process.exit(1); }
}
