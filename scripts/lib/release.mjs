// Pure parts of scripts/release-pack.mjs (the release workflow): the tag check and the manifest the app reads
// (src-tauri/src/release_update.rs `parse_manifest` is the other side of this format). Tested in release.test.mjs.

export const SCHEMA = 1;

export const PLATFORMS = ['macos-aarch64', 'windows-x86_64'];
export const MAC = 'macos-aarch64';

/**
 * The release assets, by platform and piece. The interface is the same asset on every platform;
 * the Mac's names and manifest are what Macs already on 2.4.x read, so they never change. The Windows core is the NSIS
 * installer itself (not a zip).
 */
export const ASSETS_BY_PLATFORM = {
  'macos-aarch64': { ui: 'ui.zip', core: 'Banditur.app.zip', engine: 'engine.zip' },
  'windows-x86_64': { ui: 'ui.zip', core: 'Banditur-setup-windows-x86_64.exe', engine: 'engine-windows-x86_64.zip' },
};
/** The Mac's assets (kept under the old name). */
export const ASSETS = ASSETS_BY_PLATFORM[MAC];

export function checkPlatform(platform) {
  if (!PLATFORMS.includes(platform)) throw new Error(`Unknown platform "${platform}": expected ${PLATFORMS.join(' or ')}.`);
  return platform;
}

export const assetsFor = (platform) => ASSETS_BY_PLATFORM[checkPlatform(platform)];

/**
 * The engine's file list (delta updates, scripts/lib/engine-files.mjs): `engine-files.json` for the Mac,
 * `engine-files-<platform>.json` for the others. Optional: a release without it is updated with the whole engine zip.
 */
export const engineFilesName = (platform) => (checkPlatform(platform) === MAC ? 'engine-files.json' : `engine-files-${platform}.json`);

/** The manifest's file name: `manifest.json` for the Mac (as before), `manifest-<platform>.json` for the others. */
export const manifestName = (platform) => (checkPlatform(platform) === MAC ? 'manifest.json' : `manifest-${platform}.json`);

/** `win32` → `windows-x86_64`, anything else → `macos-aarch64` (the same mapping as scripts/lib/python-env.mjs). */
export const platformFromNode = (nodePlatform = process.platform) => (nodePlatform === 'win32' ? 'windows-x86_64' : MAC);

/** GitHub refuses a release asset of 2 GiB or more. */
export const MAX_ASSET_BYTES = 2 * 1024 ** 3 - 1;

export function checkAssetSize(name, bytes) {
  if (bytes > MAX_ASSET_BYTES) {
    throw new Error(`${name} is ${(bytes / 1024 ** 3).toFixed(2)} GiB: GitHub accepts release assets below 2 GiB. Slim the engine (fewer or smaller CUDA libraries) or split it into two pieces.`);
  }
}

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const SEMVER_BETA = /^\d+\.\d+\.\d+-beta\.\d+$/;

/**
 * The tag must be `v` + package.json's version, or the app would offer a release that says another version.
 * With `beta` the version must be X.Y.Z-beta.N (like `2.8.0-beta.1`) instead of plain X.Y.Z.
 */
export function checkTag(tag, version, { beta = false } = {}) {
  if (beta ? !SEMVER_BETA.test(String(version)) : !SEMVER.test(String(version))) {
    throw new Error(beta
      ? `package.json version "${version}" is not X.Y.Z-beta.N (like 2.8.0-beta.1).`
      : `package.json version "${version}" is not X.Y.Z.`);
  }
  if (tag !== `v${version}`) {
    throw new Error(`The tag is "${tag || ''}" but package.json says ${version}: expected "v${version}". Bump the version in all five places, or tag the right commit.`);
  }
  return tag;
}

/** Release notes from the annotated tag's message: trimmed, no more than `max` characters. */
export function cleanNotes(text, max = 4000) {
  const t = String(text || '').replace(/\r\n/g, '\n').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/**
 * The manifest. `files` = { ui, core, engine }, each { bytes, sha256 }; `fingerprints` from pieces.mjs
 * `fingerprintAll()` (only ui, core and engine are used: the model is not part of a release). `engineFiles`
 * ({ bytes, sha256 }, optional) is the engine's file list asset: `pieces.engine.files` points at it (schema stays 1: apps
 * that do not know the field ignore it and download the zip).
 */
export function buildManifest({ platform = MAC, version, tag, coreApi, notes = '', fingerprints, files, engineFiles, beta = false }) {
  const assets = assetsFor(platform);
  checkTag(tag, version, { beta });
  if (fingerprints?.platform && fingerprints.platform !== platform) {
    throw new Error(`The fingerprints are for ${fingerprints.platform}, the manifest for ${platform}.`);
  }
  if (!Number.isInteger(coreApi) || coreApi < 1) throw new Error('coreApi must be a positive integer.');
  const pieces = {};
  for (const piece of ['ui', 'core', 'engine']) {
    const fingerprint = fingerprints?.[piece];
    const f = files?.[piece];
    if (!fingerprint) throw new Error(`No fingerprint for ${piece}.`);
    if (!f || !Number.isInteger(f.bytes) || f.bytes <= 0) throw new Error(`The ${piece} asset is empty or missing.`);
    if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) throw new Error(`The ${piece} checksum is not a SHA-256.`);
    pieces[piece] = { fingerprint, asset: assets[piece], bytes: f.bytes, sha256: f.sha256 };
    if (!SAFE.test(pieces[piece].asset)) throw new Error(`Bad asset name ${pieces[piece].asset}.`);
  }
  if (engineFiles) {
    if (!Number.isInteger(engineFiles.bytes) || engineFiles.bytes <= 0) throw new Error('The engine file list is empty.');
    if (!/^[0-9a-f]{64}$/.test(engineFiles.sha256 || '')) throw new Error('The engine file list checksum is not a SHA-256.');
    pieces.engine.files = { asset: engineFilesName(platform), bytes: engineFiles.bytes, sha256: engineFiles.sha256 };
  }
  return { schema: SCHEMA, version, tag, coreApi, notes: cleanNotes(notes), pieces };
}

/**
 * The Windows manifest points its `ui` at the Mac job's `ui.zip` (the one asset that is uploaded): the two zips are built
 * by different tools, so their bytes differ although the interface is the same. Refuses when the two builds do not agree
 * on the interface (fingerprint), the version, the tag or the core API; returns a copy of `other` with `ui` taken from `shared`.
 */
export function adoptSharedUi(other, shared) {
  for (const key of ['schema', 'version', 'tag', 'coreApi']) {
    if (other[key] !== shared[key]) throw new Error(`The manifests disagree on ${key}: ${other[key]} / ${shared[key]}.`);
  }
  if (other.pieces?.ui?.fingerprint !== shared.pieces?.ui?.fingerprint) {
    throw new Error('The platforms built different interfaces (fingerprints differ). Check line endings (core.autocrlf=false on the Windows runner) and that both jobs build the same commit.');
  }
  if (other.pieces.ui.asset !== shared.pieces.ui.asset) throw new Error('The interface asset has a different name on the two platforms.');
  return { ...other, pieces: { ...other.pieces, ui: { ...shared.pieces.ui } } };
}
