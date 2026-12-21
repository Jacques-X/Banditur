// Ritratti: what to run for a folder. Pure, so it can be tested; the screen sends the steps to
// the photo lane (lib/photojob.svelte.js), which runs them one after the other.
//
//   JPG / PNG / … folder → process_images (watermark, size, duplicates)
//   RAW folder, nothing else asked → convert_raw_batch straight into the output folder
//   RAW folder + watermark, duplicates, blur or brightness → one step: process_images reads the RAW files' embedded
//     JPEG straight from memory (no intermediate folder; also faster and no second JPEG generation).
//     With `keepJpg` the old way: convert_raw_batch into "<folder>-jpg" (full size, quality 95, kept),
//     then process_images from there
//   both kinds in the folder → the user picks which to use (`use`)
//   with a culling grid (`cull` = { include, rejected, gamma, warm, contrast } from cull.js `runSelection`): the decisions are
//     frozen, so the run is always process_images with `includeFiles`, no duplicate/blur checks of its own, a gamma per photo
//     with a manual brightness, a warmth / contrast / shadows value, an angle or a crop per photo that has one (all by file name). Without a scan (`cull`
//     null) it behaves as before, with Rust deciding

export { RAW_EXT };
export const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'tif', 'tiff', 'bmp', 'webp'];

const ext = (p) => (p.match(/\.([^./\\]+)$/)?.[1] || '').toLowerCase();

/** files → { raw, images } counts */
export function countFiles(files = []) {
  let raw = 0, images = 0;
  for (const f of files) {
    const e = ext(f);
    if (RAW_EXT.includes(e)) raw++;
    else if (IMAGE_EXT.includes(e)) images++;
  }
  return { raw, images };
}

/** Which kind of file a run uses: 'raw' | 'jpg' | null (nothing usable). */
export function sourceOf({ raw, images }, use) {
  if (raw && images) return use === 'jpg' ? 'jpg' : 'raw';
  return raw ? 'raw' : images ? 'jpg' : null;
}

import { BLUR_LEVELS } from './cull.js';
import { basename, join } from '../../lib/paths.js';
import { RAW_EXT } from '../../lib/raw-ext.js';
/** "Neħħi l-mċajpra": the sharpness limit for each level (see sharpness() in image_processor.rs); the numbers live in cull.js. */
export { BLUR_LEVELS };

export const jpgFolderOf = (input) => `${input.replace(/[\\/]+$/, '')}-jpg`;

/**
 * → { steps: [{ kind, cmd, args }], keptJpg?: folder } or { error }
 * opts: { cull (null | { include: paths, rejected: names, gamma: { name: gamma }, warm: { name: -100..100 }, contrast: { name: -100..100 } }), input, output, counts, use, watermark, watermarkId, quality, maxDim, dedupe, blur (null | 'light' | 'normal' | 'strict'), bright (lift dark photos toward neutral), keepJpg }
 */
export function planRun(o) {
  if (!o.input) return { error: 'Agħżel il-folder tar-ritratti.' };
  const source = sourceOf(o.counts || { raw: 0, images: 0 }, o.use);
  if (!source) return { error: 'F’dan il-folder m’hemmx ritratti jew files RAW.' };
  const output = o.output || `${o.input.replace(/[\\/]+$/, '')}-riżultat`;
  const quality = Number(o.quality), maxDim = Number(o.maxDim);
  const cull = o.cull || null;
  if (cull && !cull.include?.length) return { error: 'L-ebda ritratt miżmum biex jiġi pproċessat.' };
  // What the culling grid decided, for photos named by `rename` (the RAW → JPG step renames them).
  const culled = (rename = (x) => x) => {
    if (!cull) return {};
    const byName = (m) => Object.fromEntries(Object.entries(m || {}).map(([k, v]) => [rename(k, true), v]));
    const gamma = byName(cull.gamma), warm = byName(cull.warm), contrast = byName(cull.contrast);
    const angle = byName(cull.angle), crop = byName(cull.crop), shadows = byName(cull.shadows);
    return {
      includeFiles: cull.include.map((p) => rename(p)),
      skipDuplicates: false,
      minSharpness: null,
      ...(Object.keys(gamma).length ? { gamma } : {}),
      ...(Object.keys(warm).length ? { warm } : {}),
      ...(Object.keys(contrast).length ? { contrast } : {}),
      ...(Object.keys(angle).length ? { angle } : {}),
      ...(Object.keys(crop).length ? { crop } : {}),
      ...(Object.keys(shadows).length ? { shadows } : {}),
      ...(cull.rejected?.length ? { rejected: [...cull.rejected] } : {}),
    };
  };
  const process = (inputDir, extra = {}) => ({
    kind: 'marka', cmd: 'process_images',
    args: { inputDir, outputDir: output, watermarkId: o.watermark ? o.watermarkId || '' : '', watermark: !!o.watermark, quality, maxDim, skipDuplicates: !!o.dedupe, minSharpness: o.blur ? BLUR_LEVELS[o.blur] ?? null : null, autoBright: !!o.bright, ...(o.straighten ? { straighten: true } : {}), ...extra },
  });
  if (source === 'jpg') return { steps: [process(o.input, { source: 'jpg', ...culled() })] };
  if (!cull && !o.watermark && !o.dedupe && !o.blur && !o.bright && !o.straighten) {
    return { steps: [{ kind: 'raw', cmd: 'convert_raw_batch', args: { inputDir: o.input, outputDir: output, quality, maxDim } }] };
  }
  if (!o.keepJpg) return { steps: [process(o.input, { source: 'raw', ...culled() })] };
  const jpg = jpgFolderOf(o.input);
  // convert_raw_batch writes <stem>.jpg into the kept folder, so the chosen files are renamed to match
  const jpgName = (x) => `${(basename(x) || x).replace(/\.[^.]+$/, '')}.jpg`;
  const toJpg = (x) => join(jpg, jpgName(x));
  const toJpgName = (x, isName) => (isName ? jpgName(x) : toJpg(x));
  return {
    keptJpg: jpg,
    steps: [
      { kind: 'raw', cmd: 'convert_raw_batch', args: { inputDir: o.input, outputDir: jpg, quality: 95, maxDim: 0 } },
      process(jpg, { source: 'jpg', ...culled(toJpgName) }),
    ],
  };
}

/** "1 ritratt", "5 ritratti", "24 ritratt" (Maltese counts: 2–10 plural, 11+ singular). */
export function photoCount(n) {
  return n === 1 ? '1 ritratt' : n >= 2 && n <= 10 ? `${n} ritratti` : `${n} ritratt`;
}

/** The big button's text: it names how many photos the run will take. */
export function runLabel({ count = 0, queued = false, convertOnly = false } = {}) {
  if (queued) return 'Żid fil-queue';
  if (!count) return convertOnly ? 'Ikkonverti għal JPG' : 'Ipproċessa r-ritratti';
  return convertOnly ? `Ikkonverti ${photoCount(count)} għal JPG` : `Ipproċessa ${photoCount(count)}`;
}

/** The first `max` files of the kind the run will use, for the preview grid ('raw' | 'jpg'). */
export function previewFiles(files = [], source, max = 12) {
  const want = source === 'raw' ? RAW_EXT : IMAGE_EXT;
  return files.filter((f) => want.includes(ext(f))).slice(0, max);
}
