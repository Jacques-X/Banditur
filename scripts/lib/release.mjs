// Pure parts of scripts/release-pack.mjs (the release workflow): the tag check and the manifest the app reads
// (src-tauri/src/release_update.rs `parse_manifest` is the other side of this format). Tested in release.test.mjs.

export const SCHEMA = 1;

/** The release assets, by piece. `manifest.json` is the fifth. */
export const ASSETS = { ui: 'ui.zip', core: 'Banditur.app.zip', engine: 'engine.zip' };

const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;

/** The tag must be `v` + package.json's version, or the app would offer a release that says another version. */
export function checkTag(tag, version) {
  if (!SEMVER.test(String(version))) throw new Error(`package.json version "${version}" is not X.Y.Z.`);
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
 * `fingerprintAll()` (only ui, core and engine are used: the model is not part of a release).
 */
export function buildManifest({ version, tag, coreApi, notes = '', fingerprints, files }) {
  checkTag(tag, version);
  if (!Number.isInteger(coreApi) || coreApi < 1) throw new Error('coreApi must be a positive integer.');
  const pieces = {};
  for (const piece of ['ui', 'core', 'engine']) {
    const fingerprint = fingerprints?.[piece];
    const f = files?.[piece];
    if (!fingerprint) throw new Error(`No fingerprint for ${piece}.`);
    if (!f || !Number.isInteger(f.bytes) || f.bytes <= 0) throw new Error(`The ${piece} asset is empty or missing.`);
    if (!/^[0-9a-f]{64}$/.test(f.sha256 || '')) throw new Error(`The ${piece} checksum is not a SHA-256.`);
    pieces[piece] = { fingerprint, asset: ASSETS[piece], bytes: f.bytes, sha256: f.sha256 };
    if (!SAFE.test(pieces[piece].asset)) throw new Error(`Bad asset name ${pieces[piece].asset}.`);
  }
  return { schema: SCHEMA, version, tag, coreApi, notes: cleanNotes(notes), pieces };
}
