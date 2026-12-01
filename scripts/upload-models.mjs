#!/usr/bin/env node
// Publish models as GitHub release assets and fill their sizes and SHA-256 into src-tauri/models.json.
//
//   node scripts/upload-models.mjs maltese-whisper nemotron-reuse        (the Mac models, tag from models.json)
//   node scripts/upload-models.mjs maltese-whisper-ct2                   (Windows ASR model, from ct2-maltese-whisper/)
//   node scripts/upload-models.mjs nemotron-reuse-onnx --dir nemotron-reuse-onnx=D:\export\reuse
//   node scripts/upload-models.mjs --list | --dry-run <ids>
//
// Only the ids given are touched, each to its own tag (`tag` in models.json; the release is created when missing, as a
// prerelease that is never "latest", so the app's updater ignores it). Needs `gh` logged in. After the upload the
// `files` entries (bytes + sha256) are written into models.json and printed; commit the file. See RELEASE.md → Models.
// Every process is started with an argument array, never a shell.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CATALOGUE = join(ROOT, 'src-tauri', 'models.json');
const HF_REUSE = 'https://huggingface.co/nvidia/NVIDIA-NemotronLabs-RE-USE/resolve/main';

/** Where each model's files come from: a local folder (relative to the project) or a download. `--dir id=path` overrides a folder. */
export const SOURCES = {
  'maltese-whisper': { dir: 'mlx-maltese-whisper-4bit' },
  'nemotron-reuse': { url: HF_REUSE },
  'maltese-whisper-ct2': { dir: 'ct2-maltese-whisper' },
  'nemotron-reuse-onnx': { dir: 'nemotron-reuse-onnx' },
};

/** The catalogue entries for `ids`; throws for none given or an unknown id. */
export function selectModels(catalogue, ids) {
  if (!ids.length) throw new Error(`Name the models to upload: ${catalogue.models.map((m) => m.id).join(', ')}`);
  return ids.map((id) => {
    const m = catalogue.models.find((x) => x.id === id);
    if (!m) throw new Error(`Unknown model "${id}". Known: ${catalogue.models.map((x) => x.id).join(', ')}`);
    if (!m.tag) throw new Error(`${id} has no tag in models.json.`);
    return m;
  });
}

/** `--dir id=path` pairs → { id: path }. */
export function parseDirs(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--dir') continue;
    const m = /^([^=]+)=(.+)$/s.exec(args[i + 1] ?? '');
    if (!m) throw new Error('--dir needs id=path');
    out[m[1]] = m[2];
  }
  return out;
}

/** The `files` entries of a model with new sizes and checksums (other keys kept). `measured` = { <asset>: { bytes, sha256 } }. */
export function withMeasured(model, measured) {
  return model.files.map((f) => {
    const x = measured[f.asset];
    if (!x) throw new Error(`${model.id}: no file measured for ${f.asset}`);
    return { ...f, bytes: x.bytes, sha256: x.sha256 };
  });
}

export const releaseCreateArgs = (repo, tag, assetPaths, notes) => ['release', 'create', tag, ...assetPaths, '--repo', repo, '--latest=false', '--prerelease', '--title', `Banditur models ${tag.replace(/^models-/, '')}`, '--notes', notes];
export const releaseUploadArgs = (repo, tag, assetPaths) => ['release', 'upload', tag, ...assetPaths, '--repo', repo, '--clobber'];

const sha256 = (path) => new Promise((ok, fail) => {
  const h = createHash('sha256');
  createReadStream(path).on('data', (c) => h.update(c)).on('error', fail).on('end', () => ok(h.digest('hex')));
});

async function fetchTo(url, dest) {
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`Download failed (${r.status}): ${url}`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(dest));
}

/** Put `src` at `dest` without copying when the disk allows a hard link. */
function place(src, dest) { try { linkSync(src, dest); } catch { copyFileSync(src, dest); } }

export async function main(argv, { gh = (args) => execFileSync('gh', args, { stdio: 'inherit' }), ghQuiet = (args) => execFileSync('gh', args, { stdio: 'ignore' }) } = {}) {
  const dirs = parseDirs(argv);
  const ids = [];
  for (let i = 0; i < argv.length; i++) { if (argv[i] === '--dir') i++; else if (!argv[i].startsWith('--')) ids.push(argv[i]); }
  const catalogue = JSON.parse(readFileSync(CATALOGUE, 'utf8'));
  if (argv.includes('--list')) { for (const m of catalogue.models) console.log(`${m.id}  ${m.tag}  ${(m.platforms || []).join(',')}`); return; }
  const dry = argv.includes('--dry-run');
  const models = selectModels(catalogue, ids);
  if (!dry) { try { ghQuiet(['auth', 'status']); } catch { throw new Error('gh is not logged in (install GitHub CLI, then: gh auth login).'); } }

  const work = mkdtempSync(join(tmpdir(), 'banditur-models-'));
  try {
    const byTag = new Map();
    const printed = [];
    for (const model of models) {
      const src = SOURCES[model.id];
      if (!src) throw new Error(`No source known for ${model.id}: add it to SOURCES in scripts/upload-models.mjs.`);
      const folder = dirs[model.id] ? resolve(dirs[model.id]) : src.dir ? join(ROOT, src.dir) : null;
      const stage = join(work, model.id);
      mkdirSync(stage, { recursive: true });
      const measured = {};
      for (const f of model.files) {
        const staged = join(stage, f.asset);
        if (folder) {
          const from = join(folder, f.name);
          if (!existsSync(from)) throw new Error(`${model.id}: missing ${from}`);
          place(from, staged);
        } else {
          console.log(`Downloading ${f.name}…`);
          await fetchTo(`${src.url}/${f.name}`, staged);
        }
        measured[f.asset] = { bytes: statSync(staged).size, sha256: await sha256(staged) };
        console.log(`  ${f.asset}  ${measured[f.asset].bytes} bytes  ${measured[f.asset].sha256.slice(0, 12)}…`);
      }
      model.files = withMeasured(model, measured);
      const list = byTag.get(model.tag) ?? [];
      list.push(...model.files.map((f) => join(stage, f.asset)));
      byTag.set(model.tag, list);
      printed.push({ id: model.id, tag: model.tag, files: model.files });
    }
    if (!dry) {
      for (const [tag, paths] of byTag) {
        let exists = true;
        try { ghQuiet(['release', 'view', tag, '--repo', catalogue.repo]); } catch { exists = false; }
        if (exists) { console.log(`Release ${tag} exists: uploading (--clobber)…`); gh(releaseUploadArgs(catalogue.repo, tag, paths)); }
        else {
          console.log(`Creating release ${tag}…`);
          gh(releaseCreateArgs(catalogue.repo, tag, paths, 'Models for Banditur (downloaded on demand by the app, never part of an update). Licences are included with each model.'));
        }
      }
      writeFileSync(CATALOGUE, `${JSON.stringify(catalogue, null, 2)}\n`);
      console.log('\nWrote src-tauri/models.json; commit it.');
    } else console.log('\n(dry run: nothing uploaded, models.json unchanged)');
    console.log('\nfiles entries:');
    console.log(JSON.stringify(printed, null, 2));
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
