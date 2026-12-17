#!/usr/bin/env node
// node scripts/release-pack.mjs [--platform macos-aarch64|windows-x86_64] [tag] — run by .github/workflows/release.yml
// after the build, on the platform's own runner (the default platform is the machine's).
//
// macOS (exactly as in 2.4.x; Macs on 2.4.x read these names):
//   release/ui.zip            dist/                                  (contents at the root)
//   release/engine.zip        sidecar-dist/transcribe-bundle/        (contents at the root)
//   release/Banditur.app.zip  the built Banditur.app                 (Banditur.app at the root)
//   release/manifest.json     version, tag, coreApi, notes, and per piece fingerprint, asset, bytes, sha256
//   release/engine-files.json the engine's file list for delta updates (scripts/lib/engine-files.mjs); optional
// Windows:
//   release/ui.zip                            dist/ (the same interface; the publish step keeps the Mac's copy, see `merge`)
//   release/engine-windows-x86_64.zip         sidecar-dist/transcribe-bundle/ (contents at the root; below 2 GiB or it fails)
//   release/Banditur-setup-windows-x86_64.exe the NSIS installer from src-tauri/target/release/bundle/nsis/
//   release/manifest-windows-x86_64.json      the same shape as manifest.json
//   release/engine-files-windows-x86_64.json  the engine's file list
//
// node scripts/release-pack.mjs merge <macDir> <windowsDir> <outDir> — the publish job: checks both packs against their
// manifests, keeps the Mac's ui.zip (the Windows manifest is pointed at it), writes the final set of assets into outDir.
//
// The tag comes from RELEASE_TAG, else GITHUB_REF_NAME, else the first plain argument; it must be `v` + package.json's
// version. The notes are the annotated tag's message. Nothing is published here: the workflow does that.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, fingerprintAll } from './lib/pieces.mjs';
import { readCoreApi } from './lib/components.mjs';
import { buildEngineList } from './lib/engine-files.mjs';
import {
  MAC, adoptSharedUi, assetsFor, buildManifest, checkAssetSize, checkPlatform, checkTag, engineFilesName, manifestName, platformFromNode,
} from './lib/release.mjs';

const sha256File = (path) => new Promise((ok, fail) => {
  const h = createHash('sha256');
  createReadStream(path).on('data', (c) => h.update(c)).on('error', fail).on('end', () => ok(h.digest('hex')));
});

const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

/** The annotated tag's message, or '' for a lightweight tag (whose "message" would be a commit's). */
function tagNotes(root, tag) {
  try {
    if (git(root, 'cat-file', '-t', `refs/tags/${tag}`) !== 'tag') return '';
    return git(root, 'tag', '-l', '--format=%(contents)', tag);
  } catch { return ''; }
}

/** Zip `dir`'s contents (at the root of the zip) with Windows' own bsdtar (System32\\tar.exe: zip64, no 2 GiB limit of Compress-Archive). */
export function zipWindows(dir, dest, { exec = execFileSync, env = process.env } = {}) {
  const tar = join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'); // not Git's GNU tar, which cannot write zips
  rmSync(dest, { force: true });
  exec(tar, ['-a', '-c', '-f', dest, '-C', dir, ...readdirSync(dir)], { stdio: 'inherit' });
}

/** The NSIS installer Tauri built: `*-setup.exe` in bundle/nsis, the one for this version when there are several. */
export function findInstaller(root, version) {
  const dir = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
  const all = existsSync(dir) ? readdirSync(dir).filter((n) => /-setup\.exe$/i.test(n)) : [];
  const mine = all.filter((n) => n.includes(`_${version}_`));
  const pick = mine.length ? mine : all;
  if (pick.length !== 1) throw new Error(pick.length ? `More than one installer in ${dir}: ${pick.join(', ')}.` : `The core build is missing: no *-setup.exe in ${dir}`);
  return join(dir, pick[0]);
}

export async function pack({ root = ROOT, tag, out = join(root, 'release'), platform = platformFromNode(), beta = process.env.RELEASE_CHANNEL === 'beta', zip = zipWindows } = {}) {
  checkPlatform(platform);
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  // A beta release's tag is not pushed as a plain version: when nothing says otherwise it is `v` + the version.
  if (beta && !tag) tag = `v${version}`;
  checkTag(tag, version, { beta });
  const ASSETS = assetsFor(platform);
  const win = platform !== MAC;

  const sources = {
    ui: join(root, 'dist'),
    engine: join(root, 'sidecar-dist', 'transcribe-bundle'),
    core: win ? findInstaller(root, version) : join(root, 'src-tauri', 'target', 'release', 'bundle', 'macos', 'Banditur.app'),
  };
  for (const [piece, path] of Object.entries(sources)) {
    if (!existsSync(path)) throw new Error(`The ${piece} build is missing: ${path}`);
  }
  const exe = win ? 'transcribe-bundle.exe' : 'transcribe-bundle';
  if (!existsSync(join(sources.engine, exe))) throw new Error(`The engine build has no ${exe} executable.`);
  if (!existsSync(join(sources.ui, 'index.html'))) throw new Error('The interface build has no index.html.');

  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  if (win) {
    zip(sources.ui, join(out, ASSETS.ui));
    zip(sources.engine, join(out, ASSETS.engine));
    copyFileSync(sources.core, join(out, ASSETS.core));
  } else {
    const ditto = (args) => execFileSync('/usr/bin/ditto', args, { stdio: 'inherit' });
    ditto(['-c', '-k', sources.ui, join(out, ASSETS.ui)]);
    ditto(['-c', '-k', sources.engine, join(out, ASSETS.engine)]);
    ditto(['-c', '-k', '--keepParent', sources.core, join(out, ASSETS.core)]);
  }

  const files = {};
  for (const piece of ['ui', 'core', 'engine']) {
    const path = join(out, ASSETS[piece]);
    const bytes = statSync(path).size;
    checkAssetSize(ASSETS[piece], bytes);
    files[piece] = { bytes, sha256: await sha256File(path) };
  }
  // The engine's file list lets the app download only the files that changed. It is an extra: if it cannot be made the
  // release still ships and the app takes the whole zip (a loud warning, not a failure).
  let engineFiles;
  try {
    const list = await buildEngineList({
      engineDir: sources.engine, zipPath: join(out, ASSETS.engine), zip: { asset: ASSETS.engine, ...files.engine },
    });
    const text = `${JSON.stringify(list)}\n`;
    writeFileSync(join(out, engineFilesName(platform)), text);
    engineFiles = { bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') };
  } catch (e) {
    console.warn(`::warning::No engine file list (delta updates off for this release): ${e.message}`);
  }
  const manifest = buildManifest({
    platform, version, tag, coreApi: readCoreApi(root), notes: tagNotes(root, tag), beta,
    fingerprints: await fingerprintAll({ root, platform: win ? 'win32' : 'darwin' }), files, engineFiles,
  });
  writeFileSync(join(out, manifestName(platform)), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

/** Check that every piece of `manifest` is in `dir` with its recorded size and checksum. */
async function verifyPack(dir, manifest) {
  for (const p of Object.values(manifest.pieces)) {
    for (const a of [p, p.files].filter(Boolean)) {
      const path = join(dir, a.asset);
      if (!existsSync(path) || statSync(path).size !== a.bytes || (await sha256File(path)) !== a.sha256) {
        throw new Error(`${path} is missing or does not match its manifest.`);
      }
    }
  }
}

/**
 * The publish job: the Mac pack and the Windows pack → one folder of assets. The Mac's files and manifest are copied as
 * they are; the Windows manifest is pointed at the Mac's ui.zip (the one shared asset) after both agree on the interface.
 * → the file names to upload.
 */
export async function merge({ mac, windows, out }) {
  const WIN = 'windows-x86_64';
  const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const macManifest = readJson(join(mac, manifestName(MAC)));
  const winManifest = readJson(join(windows, manifestName(WIN)));
  const winFinal = adoptSharedUi(winManifest, macManifest);
  await verifyPack(mac, macManifest);
  // The Windows pack's own ui.zip is not uploaded: check its other pieces, then the shared one through the Mac's pack.
  await verifyPack(windows, { pieces: { engine: winManifest.pieces.engine, core: winManifest.pieces.core } });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const names = [];
  for (const p of Object.values(macManifest.pieces)) { copyFileSync(join(mac, p.asset), join(out, p.asset)); names.push(p.asset); }
  for (const piece of ['engine', 'core']) {
    const a = winFinal.pieces[piece].asset;
    copyFileSync(join(windows, a), join(out, a));
    names.push(a);
  }
  // The engines' file lists (when a pack has one), each next to its zip.
  for (const m of [macManifest, winFinal]) {
    const list = m.pieces.engine.files?.asset;
    if (list) { copyFileSync(join(m === macManifest ? mac : windows, list), join(out, list)); names.push(list); }
  }
  copyFileSync(join(mac, manifestName(MAC)), join(out, manifestName(MAC)));
  writeFileSync(join(out, manifestName(WIN)), `${JSON.stringify(winFinal, null, 2)}\n`);
  names.push(manifestName(MAC), manifestName(WIN));
  if (new Set(names).size !== names.length) throw new Error(`Two assets with the same name: ${names.join(', ')}`);
  return names;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args[0] === 'merge') {
      const [, mac, windows, out] = args;
      if (!mac || !windows || !out) throw new Error('Usage: release-pack.mjs merge <macDir> <windowsDir> <outDir>');
      const names = await merge({ mac, windows, out });
      console.log(`Merged into ${out}:\n  ${names.join('\n  ')}`);
    } else {
      const i = args.indexOf('--platform');
      const platform = i >= 0 ? args.splice(i, 2)[1] : platformFromNode();
      // A beta run has no tag to take: GITHUB_REF_NAME is the branch name of the manual run, so the tag is always
      // `v` + package.json's version, whatever a RELEASE_TAG-less fallback or an argument would say.
      const tag = process.env.RELEASE_CHANNEL === 'beta'
        ? `v${JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version}`
        : (process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME || args[0]);
      const m = await pack({ tag, platform });
      console.log(`Packed ${m.tag} (${platform}) into release/:`);
      for (const [piece, p] of Object.entries(m.pieces)) console.log(`  ${p.asset.padEnd(40)} ${String(p.bytes).padStart(11)} bytes  ${piece}  ${p.sha256.slice(0, 12)}`);
    }
  } catch (e) {
    console.error(`\n${e.message}`);
    process.exit(1);
  }
}
