import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inputsFor } from './lib/pieces.mjs';

const TEST_FILE = /\.test\.m?js$/;
const ALWAYS = ['.github/workflows/ci.yml', 'scripts/windows-ci-artifacts.mjs'];
const ENGINE_SETUP = ['.github/actions/engine-python/', 'scripts/setup-engine-python.mjs', 'scripts/lib/python-env.mjs'];
const matches = (file, path) => file === path || file.startsWith(path.endsWith('/') ? path : path + '/');

function affects(file, piece) {
  const { paths, skip } = inputsFor(piece, 'win32');
  return !TEST_FILE.test(file) && !skip?.(file) && paths.some(path => matches(file, path));
}

export function windowsArtifacts(files, { manual = null } = {}) {
  if (manual !== null || files === null) {
    const build = manual ?? true;
    return { engine: build, installer: build };
  }
  if (files.some(file => ALWAYS.includes(file))) return { engine: true, installer: true };
  return {
    engine: files.some(file => affects(file, 'engine') || ENGINE_SETUP.some(path => matches(file, path))),
    installer: files.some(file => affects(file, 'ui') || affects(file, 'core')),
  };
}

function changedFiles(base, root) {
  // New branches and unavailable history get both artifacts. --no-renames includes the old path too.
  if (!/^[0-9a-f]{40}$/i.test(base ?? '') || /^0+$/.test(base)) return null;
  try {
    return execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--'], {
      cwd: root, encoding: 'utf8',
    }).split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const manual = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    ? process.env.WINDOWS_ARTIFACTS === 'true' : null;
  const files = manual === null ? changedFiles(process.env.BASE_SHA, root) : null;
  const result = windowsArtifacts(files, { manual });
  console.log(`Windows engine: ${result.engine}; Windows installer: ${result.installer}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `engine=${result.engine}\ninstaller=${result.installer}\n`);
}
