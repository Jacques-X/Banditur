#!/usr/bin/env node
// Publish models as GitHub release assets and fill their sizes and SHA-256 into src-tauri/models.json.
//
//   node scripts/upload-models.mjs maltese-whisper nemotron-reuse        (the Mac models, tag from models.json)
//   node scripts/upload-models.mjs maltese-whisper-ct2                   (Windows ASR model, from ct2-maltese-whisper/)
//   node scripts/upload-models.mjs nemotron-reuse-onnx --dir nemotron-reuse-onnx=D:\export\reuse
//   node scripts/upload-models.mjs --list | --dry-run <ids>
//   node scripts/upload-models.mjs maltese-whisper-ct2 --part-size 1.9e9      (the default; see below)
//
// A file bigger than the part size (default 1.9e9 bytes; a GitHub release asset must stay under 2 GiB) is cut into
// `<asset>.001`, `.002`, … (streamed, into the temp folder), the parts are uploaded instead of the file, and models.json
// gets `parts` (asset, bytes, sha256) next to the whole file's bytes and sha256. The app joins them (models.rs).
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

/** Files bigger than this are split into parts (GitHub release assets must stay under 2 GiB = 2.147e9 bytes). */
export const DEFAULT_PART_SIZE = 1.9e9;

/** `--part-size <bytes>` (`1.9e9` and plain integers both work) → bytes; the default when absent. */
export function parsePartSize(args) {
  const i = args.indexOf('--part-size');
  if (i < 0) return DEFAULT_PART_SIZE;
  const n = Number(args[i + 1]);
  if (!Number.isFinite(n) || n < 1) throw new Error('--part-size needs a number of bytes (e.g. 1.9e9)');
  return Math.floor(n);
}

/** `<asset>.001`, `.002`, … (three digits at least). */
export const partAsset = (asset, index) => `${asset}.${String(index + 1).padStart(3, '0')}`;

/** How a file of `size` bytes is cut with parts of at most `limit` bytes: [] when it fits in one asset. Pure. */
export function planParts(asset, size, limit) {
  if (!(size > limit)) return [];
  const out = [];
  for (let start = 0, i = 0; start < size; start += limit, i++) {
    out.push({ asset: partAsset(asset, i), start, bytes: Math.min(limit, size - start) });
  }
  return out;
}

/** The `files` entries of a model with new sizes and checksums (other keys kept). `measured` = { <asset>: { bytes, sha256, parts? } };
 * `parts` ([{ asset, bytes, sha256 }]) is written for a split file and removed from one that no longer is. */
export function withMeasured(model, measured) {
  return model.files.map((f) => {
    const x = measured[f.asset];
    if (!x) throw new Error(`${model.id}: no file measured for ${f.asset}`);
    const { parts: _old, ...rest } = f;
    const entry = { ...rest, bytes: x.bytes, sha256: x.sha256 };
    if (x.parts?.length) entry.parts = x.parts.map(({ asset, bytes, sha256 }) => ({ asset, bytes, sha256 }));
    return entry;
  });
}

/** Cut `src` into the planned parts inside `dir` (streamed), hashing each. Returns [{ asset, bytes, sha256 }]. */
export async function splitFile(src, dir, plan) {
  const out = [];
  for (const p of plan) {
    const dest = join(dir, p.asset);
    const h = createHash('sha256');
    const rs = createReadStream(src, { start: p.start, end: p.start + p.bytes - 1 });
    rs.on('data', (c) => h.update(c));
    await pipeline(rs, createWriteStream(dest));
    out.push({ asset: p.asset, bytes: statSync(dest).size, sha256: h.digest('hex') });
  }
  return out;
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
  const limit = parsePartSize(argv);
  const ids = [];
  for (let i = 0; i < argv.length; i++) { if (argv[i] === '--dir' || argv[i] === '--part-size') i++; else if (!argv[i].startsWith('--')) ids.push(argv[i]); }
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
      const uploads = [];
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
        const size = statSync(staged).size;
        const plan = planParts(f.asset, size, limit);
        if (!plan.length) {
          measured[f.asset] = { bytes: size, sha256: await sha256(staged) };
          console.log(`  ${f.asset}  ${size} bytes  ${measured[f.asset].sha256.slice(0, 12)}…`);
          uploads.push(staged);
        } else if (dry) {
          // Plan only: nothing is cut or hashed.
          measured[f.asset] = { bytes: size, sha256: '', parts: plan.map((p) => ({ asset: p.asset, bytes: p.bytes, sha256: '' })) };
          console.log(`  ${f.asset}  ${size} bytes  -> ${plan.length} parts of at most ${limit} bytes:`);
          for (const p of plan) console.log(`    ${p.asset}  ${p.bytes} bytes`);
        } else {
          console.log(`  ${f.asset}  ${size} bytes  -> splitting into ${plan.length} parts…`);
          const whole = await sha256(staged);
          const parts = await splitFile(staged, stage, plan);
          rmSync(staged, { force: true });
          measured[f.asset] = { bytes: size, sha256: whole, parts };
          for (const p of parts) { console.log(`    ${p.asset}  ${p.bytes} bytes  ${p.sha256.slice(0, 12)}…`); uploads.push(join(stage, p.asset)); }
          console.log(`    whole file  ${whole.slice(0, 12)}…`);
        }
      }
      model.files = withMeasured(model, measured);
      const list = byTag.get(model.tag) ?? [];
      list.push(...uploads);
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
