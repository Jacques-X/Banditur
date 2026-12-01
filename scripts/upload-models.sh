#!/usr/bin/env bash
# Publish the models as a GitHub release and fill in src-tauri/models.json (sizes and SHA-256).
#
# Run it once on a Mac with `gh` logged in and the Maltese model in mlx-maltese-whisper-4bit/:
#   bash scripts/upload-models.sh            # tag models-v1 (the tag in models.json)
#   MODELS_TAG=models-v2 bash scripts/upload-models.sh
# Then commit src-tauri/models.json. See RELEASE.md → Models.
#
# It downloads NVIDIA's three RE-USE files from Hugging Face into a temporary folder, takes the local Maltese
# files, writes their sizes and checksums into models.json, and creates the release (a prerelease that is never
# "latest", so the app's updater ignores it). An existing release gets the files with --clobber.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CATALOGUE="${ROOT}/src-tauri/models.json"
MALTESE_DIR="${ROOT}/mlx-maltese-whisper-4bit"
HF="https://huggingface.co/nvidia/NVIDIA-NemotronLabs-RE-USE/resolve/main"
REPO="$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).repo)' "${CATALOGUE}")"
TAG="${MODELS_TAG:-$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).models[0].tag)' "${CATALOGUE}")}"

command -v gh >/dev/null || { echo "gh (GitHub CLI) is needed: brew install gh && gh auth login" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh is not logged in: run gh auth login" >&2; exit 1; }
for f in config.json weights.safetensors; do
  [[ -f "${MALTESE_DIR}/$f" ]] || { echo "Missing ${MALTESE_DIR}/$f" >&2; exit 1; }
done

WORK="$(mktemp -d "${TMPDIR:-/tmp}/banditur-models.XXXXXX")"
trap 'rm -rf "${WORK}"' EXIT
mkdir -p "${WORK}/assets"

echo "Downloading NVIDIA RE-USE from Hugging Face…"
for f in LICENSE config.json model.safetensors; do
  curl -fSL --retry 2 -o "${WORK}/assets/nemotron-reuse.$f" "${HF}/$f"
done

echo "Copying the Maltese model…"
cp "${MALTESE_DIR}/config.json" "${WORK}/assets/maltese-whisper.config.json"
cp "${MALTESE_DIR}/weights.safetensors" "${WORK}/assets/maltese-whisper.weights.safetensors"

echo "Writing sizes and checksums into ${CATALOGUE}…"
node - "${CATALOGUE}" "${WORK}/assets" "${TAG}" <<'NODE'
const { readFileSync, writeFileSync, statSync, createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const [catalogue, assets, tag] = process.argv.slice(2);
const sha = (p) => new Promise((ok, fail) => {
  const h = createHash('sha256');
  createReadStream(p).on('data', (c) => h.update(c)).on('error', fail).on('end', () => ok(h.digest('hex')));
});
(async () => {
  const cat = JSON.parse(readFileSync(catalogue, 'utf8'));
  for (const m of cat.models) {
    m.tag = tag;
    for (const f of m.files) {
      const p = join(assets, f.asset);
      f.bytes = statSync(p).size;
      f.sha256 = await sha(p);
      console.log(`  ${f.asset}  ${f.bytes} bytes  ${f.sha256.slice(0, 12)}…`);
    }
  }
  writeFileSync(catalogue, `${JSON.stringify(cat, null, 2)}\n`);
})().catch((e) => { console.error(e); process.exit(1); });
NODE

FILES=("${WORK}"/assets/*)
NOTES="Models for Banditur (downloaded on demand by the app, never part of an update). maltese-whisper: the Maltese Whisper model (MLX, 4-bit). nemotron-reuse: NVIDIA NemotronLabs RE-USE (OpenMDW-1.1 license, included)."
if gh release view "${TAG}" --repo "${REPO}" >/dev/null 2>&1; then
  echo "Release ${TAG} exists: uploading the files (--clobber)…"
  gh release upload "${TAG}" "${FILES[@]}" --repo "${REPO}" --clobber
else
  echo "Creating release ${TAG}…"
  gh release create "${TAG}" "${FILES[@]}" --repo "${REPO}" --latest=false --prerelease \
    --title "Banditur models ${TAG#models-}" --notes "${NOTES}"
fi

echo
echo "Done. Commit src-tauri/models.json (git add src-tauri/models.json) so the app knows the sizes and checksums."
