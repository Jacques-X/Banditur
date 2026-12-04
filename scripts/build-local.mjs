#!/usr/bin/env node
// npm run build:local — build only what changed and install it on this Mac.
//
//   npm run build:local                 plan, ask, build + install what changed
//   npm run build:local -- --dry-run    only show the plan
//   npm run build:local -- --force engine,core   redo pieces even if unchanged
//   npm run build:local -- --yes        don't ask
//   npm run build:local -- --app ~/Applications/Banditur.app   where the app goes
//   npm run build:local -- --no-app     leave the installed app alone
//   npm run build:local -- --dry-run --json   print one JSON line { work, core, ui, engine, model } (log goes to stderr)
//
// On Windows (x64): the same flow, no /Applications and no `open`. The app core is built as an NSIS installer
// (`tauri build --bundles nsis`, its path is printed); `--install` runs it silently (per user) after the build. The
// engine is built by scripts/build-engine.mjs; the interface and engine go into %LOCALAPPDATA%\\app.banditur.desktop\\components.
// There is no model piece on Windows (the Maltese model is downloaded by the app).
//   npm run build:local -- --install    Windows: run the installer it just built
//
// Pieces: see scripts/lib/pieces.mjs. The engine and model are copied into the
// app's components folder (scripts/lib/components.mjs), and so is the interface
// (the app serves the newest installed one; a screen change needs no new app).
// The app core is built with `tauri build --bundles app` and replaces the installed app.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { ROOT, UI_LOADER, fingerprintAll, makePlan, describePlan } from './lib/pieces.mjs';
import { depsChanged, depsStamp, describeEnv, ensurePythonEnv, planEnv, planPythonEnv, readDeps, realPythonEnv, writeDeps } from './lib/python-env.mjs';
import { componentsDir, copyTree, engineExeName, inlineScriptProblems, installPiece, readCoreApi, readInstalled, readPieces, writePieces } from './lib/components.mjs';
import { buildEngine } from './build-engine.mjs';

const BUILT_APP = (root) => join(root, 'src-tauri', 'target', 'release', 'bundle', 'macos', 'Banditur.app');
export const DEFAULT_APP = '/Applications/Banditur.app';

/** Where `tauri build --bundles nsis` leaves the installer (Banditur_<version>_x64-setup.exe): the newest one, or null. */
export function builtInstaller(root) {
  const dir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((n) => /-setup\.exe$/i.test(n)).map((n) => join(dir, n));
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return files[0] ?? null;
}

/** What the core build produces: the .app on macOS, the NSIS installer on Windows (null when there is none). */
export const builtCore = (root, platform = process.platform) => (platform === 'win32' ? builtInstaller(root) : (existsSync(BUILT_APP(root)) ? BUILT_APP(root) : null));

export const loadCache = (root) => {
  try { return JSON.parse(readFileSync(join(root, '.build-cache', 'manifest.json'), 'utf8')); } catch { return {}; }
};
export function saveCache(root, cache) {
  mkdirSync(join(root, '.build-cache'), { recursive: true });
  const tmp = join(root, '.build-cache', 'manifest.json.tmp');
  writeFileSync(tmp, `${JSON.stringify(cache, null, 2)}\n`);
  renameSync(tmp, join(root, '.build-cache', 'manifest.json'));
}

/** The real build steps. Tests pass fakes. */
export function realSteps(root, platform = process.platform) {
  const win = platform === 'win32';
  const sh = (cmd, args) => {
    console.log(`$ ${[cmd, ...args].join(' ')}`);
    const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status}).`);
  };
  // npm is npm.cmd on Windows, which Node only starts through a shell: the string holds fixed words only (the project
  // folder is `cwd`, never part of it).
  const npm = (words) => {
    if (!win) return sh('npm', words);
    const line = ['npm', ...words].join(' ');
    console.log(`$ ${line}`);
    const r = spawnSync(line, { cwd: root, stdio: 'inherit', shell: true });
    if (r.status !== 0) throw new Error(`${line} failed (exit ${r.status}).`);
  };
  const python = realPythonEnv(root, { platform });
  return {
    python,
    buildEngine: win ? () => buildEngine({ root, platform }) : () => sh('bash', ['scripts/build-transcribe-sidecar.sh']),
    buildUi: () => npm(['run', 'build']),
    buildCore: () => {
      if (win) npm(['run', 'tauri', '--', 'build', '--bundles', 'nsis', '--config', 'src-tauri/tauri.local.json']);
      else npm(['run', 'tauri', '--', 'build', '--bundles', 'app', '--config', 'src-tauri/tauri.local.json']);
    },
    isAppRunning: () => {
      if (win) {
        try { return /banditur\.exe/i.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq banditur.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' })); } catch { return false; }
      }
      try { execFileSync('pgrep', ['-f', 'Banditur.app/Contents/MacOS/']); return true; } catch { return false; }
    },
    // macOS: replace the .app. Windows: `src` is the NSIS installer; run it silently (current user), `dest` is unused.
    installApp: (src, dest) => {
      if (win) {
        const r = spawnSync(src, ['/S'], { cwd: root, stdio: 'inherit' });
        if (r.status !== 0) throw new Error(`The installer ${src} failed (exit ${r.status}).`);
        return;
      }
      const staged = `${dest}.new`;
      mkdirSync(dirname(dest), { recursive: true });
      rmSync(staged, { recursive: true, force: true });
      copyTree(src, staged);
      rmSync(dest, { recursive: true, force: true });
      renameSync(staged, dest);
    },
  };
}

/** What a plan would do, as the one JSON line `--dry-run --json` prints (the app reads it). */
export function summarizePlan(plan) {
  const core = !!(plan.core.build || plan.core.install);
  const ui = !!(plan.ui.build || plan.ui.install);
  const engine = !!(plan.engine.build || plan.engine.install);
  const model = !!plan.model.install;
  return { work: core || ui || engine || model, core, ui, engine, model };
}

const nextVersion = (...seen) => Math.max(0, ...seen.filter(Number.isInteger)) + 1;

export async function runBuild({
  root = ROOT, dir = componentsDir(), appPath = DEFAULT_APP, installApp = true,
  dryRun = false, force = [], log = console.log, confirm = async () => true,
  platform = process.platform, steps = realSteps(root, platform), uiLoader = UI_LOADER, python,
} = {}) {
  const win = platform === 'win32';
  const exeName = engineExeName(platform);
  let current = await fingerprintAll({ root, ...(python !== undefined ? { python } : {}), uiLoader, platform });
  const cache = loadCache(root);
  const installed = readInstalled(dir);
  const exists = (...p) => existsSync(join(...p));
  const have = {
    engineBuilt: exists(root, 'sidecar-dist', 'transcribe-bundle', exeName),
    modelPresent: exists(root, 'mlx-maltese-whisper-4bit', 'config.json') && exists(root, 'mlx-maltese-whisper-4bit', 'weights.safetensors'),
    engineInstalled: !!installed.engine && exists(dir, 'engine', String(installed.engine), exeName),
    modelInstalled: !!installed.model && exists(dir, 'model', String(installed.model), 'weights.safetensors'),
    uiBuilt: exists(root, 'dist', 'index.html'),
    uiInstalled: !!installed.ui && exists(dir, 'ui', installed.ui, 'index.html'),
    appBuilt: !!builtCore(root, platform),
    // macOS: the app is in appPath. Windows has no fixed place: the installer ran when pieces.json holds this core's fingerprint.
    appInstalled: !installApp || (win ? readPieces(dir).core === current.core : existsSync(appPath)),
  };
  const plan = makePlan({ current, cache, installed, have, force, uiLoader });
  if (!installApp) plan.core.install = false;
  // Windows has no model piece: the app downloads its model.
  if (win) { plan.model.install = false; plan.model.reason = ''; }

  log('Banditur — what will happen:');
  log(describePlan(plan, { uiLoader }));
  // The engine is built with venv/bin/python: say what state that is in (only when the engine is about to be built).
  let envPlan = null;
  let reinstall = false;
  const depsNow = (version) => (steps.python?.requirementsText ? depsStamp(steps.python.requirementsText(), version) : null);
  if (plan.engine.build && steps.python) {
    envPlan = await planPythonEnv({ steps: steps.python });
    // A changed requirements file or Python minor version (compared with .build-cache/deps.json) means: pip install again.
    const stamp = envPlan.action === 'none' ? depsNow(envPlan.info?.version) : null;
    if (stamp && depsChanged(readDeps(root, platform), stamp)) {
      reinstall = true;
      envPlan = { ...envPlan, ...planEnv({ info: envPlan.info, reinstall }) };
    }
    log(`  ${describeEnv(envPlan, platform)}`);
  }
  const { work } = summarizePlan(plan);
  // pieces.json tells the in-app update what this Mac has (a local build counts as installed).
  const recordPieces = () => {
    if (dryRun) return;
    const patch = { engine: current.engine };
    if (uiLoader) patch.ui = current.ui;
    if (installApp) {
      patch.core = current.core;
      try { patch.version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version; } catch { /* no package.json: keep the old one */ }
    }
    writePieces(dir, patch);
  };
  if (!work) { log('\nNothing to do: everything is up to date.'); recordPieces(); return { plan, done: [] }; }
  if (dryRun) { log('\n(dry run: nothing was changed)'); return { plan, done: [] }; }
  if (plan.model.install && !have.modelPresent) throw new Error('The model is missing: mlx-maltese-whisper-4bit/ needs config.json and weights.safetensors.');
  if (plan.core.install && installApp && steps.isAppRunning()) throw new Error('Banditur is running. Quit it first, then run this again.');
  if (!(await confirm())) { log('Cancelled.'); return { plan, done: [] }; }

  const done = [];
  const next = { ...cache };

  // Engine: build (slow), copy into the components folder.
  if (plan.engine.build) {
    if (steps.python && envPlan && envPlan.action !== 'none') {
      log('\n▸ Preparing the Python environment…');
      const env = await ensurePythonEnv({ steps: steps.python, root, log, reinstall, platform });
      const stamp = depsNow(env.version);
      if (stamp) writeDeps(root, stamp, platform);
      // A new venv may run another Python, which is part of the engine's fingerprint.
      current = { ...current, engine: (await fingerprintAll({ root, ...(python !== undefined ? { python } : {}), uiLoader, platform })).engine };
    } else if (envPlan) {
      const stamp = depsNow(envPlan.info?.version);
      if (stamp && !readDeps(root, platform)) writeDeps(root, stamp, platform);
    }
    log('\n▸ Building the transcription engine…');
    steps.buildEngine();
  }
  if (plan.engine.install) {
    const version = plan.engine.build || !cache.engine?.version || (!have.engineInstalled && cache.engine.version === installed.engine)
      ? nextVersion(cache.engine?.version, installed.engine) : cache.engine.version;
    log('\n▸ Installing the engine…');
    const installedPath = await installPiece({ dir, kind: 'engine', version, srcDir: join(root, 'sidecar-dist', 'transcribe-bundle'), log });
    const installedVersion = Number(installedPath.split(/[\\/]/).pop());
    next.engine = { fingerprint: current.engine, version: installedVersion };
    saveCache(root, next);
    done.push(`engine ${installedVersion}`);
  } else if (!cache.engine) {
    next.engine = { fingerprint: current.engine, version: installed.engine };
  }

  // Model: copy only.
  if (plan.model.install) {
    const changed = cache.model?.fingerprint !== current.model;
    const version = changed || !cache.model?.version ? nextVersion(cache.model?.version, installed.model) : cache.model.version;
    log('\n▸ Installing the model…');
    await installPiece({ dir, kind: 'model', version, srcDir: join(root, 'mlx-maltese-whisper-4bit'), log });
    next.model = { fingerprint: current.model, version };
    saveCache(root, next);
    done.push(`model ${version}`);
  }

  // Interface: build once (the core embeds the result as its fallback), copy into the components folder.
  if (plan.ui.build) {
    log('\n▸ Building the interface…');
    steps.buildUi();
    const problems = inlineScriptProblems(join(root, 'dist'));
    if (problems.length) throw new Error(`The built interface has ${problems.join(' and ')}; the app only allows script files. Nothing was installed.`);
  }
  if (plan.ui.install) {
    const changed = cache.ui?.fingerprint !== current.ui || plan.ui.build;
    const version = changed || !cache.ui?.version ? nextVersion(cache.ui?.version, Number(installed.ui)) : cache.ui.version;
    log('\n▸ Installing the interface…');
    const needsCoreApi = readCoreApi(root);
    await installPiece({
      dir, kind: 'ui', version: String(version), srcDir: join(root, 'dist'), log,
      extra: { 'ui.json': `${JSON.stringify({ version: String(version), needsCoreApi })}\n` },
    });
    next.ui = { fingerprint: current.ui, version };
    saveCache(root, next);
    done.push(`interface ${version}`);
  }

  // App core.
  if (plan.core.build) {
    log('\n▸ Building the app…');
    steps.buildCore();
    next.core = { fingerprint: current.core };
    if (!uiLoader) next.ui = { fingerprint: current.ui };
    saveCache(root, next);
    done.push('app core');
  }
  if (win && plan.core.build) {
    const installer = builtCore(root, platform);
    if (installer) log(`\nInstaller: ${installer}`);
  }
  if (plan.core.install && installApp) {
    if (win) {
      const installer = builtCore(root, platform);
      if (!installer) throw new Error('The NSIS installer was not found under src-tauri/target/release/bundle/nsis.');
      log(`\n▸ Running the installer (silent, current user)…`);
      if (steps.isAppRunning()) throw new Error('Banditur is running. Quit it first, then run this again.');
      steps.installApp(installer, null);
      done.push('installed the app');
    } else {
      log(`\n▸ Replacing ${appPath}…`);
      if (steps.isAppRunning()) throw new Error('Banditur is running. Quit it first, then run this again.');
      steps.installApp(BUILT_APP(root), appPath);
      done.push(`installed ${appPath}`);
    }
  }
  if (!uiLoader && !plan.core.build) { next.ui = { fingerprint: current.ui }; saveCache(root, next); }

  recordPieces();
  const now = readInstalled(dir);
  log(`\nDone: ${done.join(', ') || 'nothing'}.`);
  log(`Installed pieces: interface ${now.ui ?? '—'}, engine ${now.engine ?? '—'}${win ? '' : `, model ${now.model ?? '—'}`}.`);
  if (plan.ui.install && !plan.core.install) log('The new interface shows the next time Banditur starts (or Settings → Updates → Reload the interface).');
  return { plan, done };
}

// ── CLI ─────────────────────────────────────────────────────────────────────
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const val = (flag) => { const i = a.indexOf(flag); return i >= 0 ? a[i + 1] : undefined; };
  const untilde = (p) => (p && p.startsWith('~') ? join(homedir(), p.slice(1)) : p);
  const force = (val('--force') || '').split(',').filter(Boolean);
  const bad = force.filter((p) => !['ui', 'core', 'engine', 'model'].includes(p));
  if (bad.length) { console.error(`Unknown piece to force: ${bad.join(', ')} (use ui, core, engine, model)`); process.exit(1); }
  const yes = a.includes('--yes') || !process.stdin.isTTY;
  const win = process.platform === 'win32';
  const json = a.includes('--json');
  try {
    const result = await runBuild({
      dryRun: a.includes('--dry-run'), force, log: json ? console.error : console.log, installApp: win ? a.includes('--install') : !a.includes('--no-app'),
      appPath: untilde(val('--app')) || DEFAULT_APP,
      confirm: async () => {
        if (yes) return true;
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = (await rl.question('\nContinue? [Y/n] ')).trim().toLowerCase();
        rl.close();
        return answer === '' || answer === 'y' || answer === 'yes';
      },
    });
    if (json && a.includes('--dry-run')) console.log(JSON.stringify(summarizePlan(result.plan)));
  } catch (e) {
    console.error(`\n${e.message}`);
    process.exit(1);
  }
}
