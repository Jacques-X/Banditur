// Ritratti culling: the decisions, in pure code. Rust (`scan_photos`) only measures each photo once; everything
// here is re-run instantly when a switch or the blur level changes, and every number can be tuned in one place.
//
// All limits below are STARTING VALUES, chosen to be harsher than the old in-run filter (one hash at <= 5 bits,
// blur 10 / 25 / 50). Tune them on real folders.

/** "Aqbeż mċajpra": the sharpness limit per level (`sharpness()` in image_processor.rs). Was 10 / 25 / 50. */
export const BLUR_LEVELS = { light: 20, normal: 45, strict: 90 };
/** Two photos are the same shot when both fingerprints are this close (bits of 64). Was one hash at <= 5. */
export const DUP_HASH = 10;
export const DUP_HASH_V = 12;
/** A burst: photos taken at most this many seconds apart whose horizontal fingerprints are within BURST_HASH bits. */
export const BURST_SECONDS = 2;
export const BURST_HASH = 14;
/** Inside a duplicate group, a photo below this share of the group's best sharpness is blurry even above the absolute limit. */
export const RELATIVE_BLUR = 0.4;
/** Between two equally sharp duplicates, the one whose median brightness is closest to this is kept. */
export const MEDIAN_NEUTRAL = 112;

/** Same numbers as `BRIGHT_*` in image_processor.rs (the Rust tests pin the same values). */
export const BRIGHT_BELOW = 90;
export const BRIGHT_FULL = 60;
export const BRIGHT_TARGET = 112;
/** Most a dark photo is lifted automatically, in stops (EV); same as `BRIGHT_MAX_EV` in Rust. */
export const BRIGHT_MAX_EV = 2.5;

// ── fingerprints ────────────────────────────────────────────────────────────
// A 64-bit hash arrives as 16 hex characters (a JS number cannot hold it); compare it as two 32-bit halves.
function parts(hex) {
  const s = String(hex || '').padStart(16, '0');
  return [parseInt(s.slice(0, 8), 16) >>> 0, parseInt(s.slice(8, 16), 16) >>> 0];
}
function pop32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
/** Hamming distance of two 16-character hex hashes (0..64). */
export function ham(a, b) {
  const [ah, al] = parts(a), [bh, bl] = parts(b);
  return pop32((ah ^ bh) >>> 0) + pop32((al ^ bl) >>> 0);
}

// ── duplicate groups ────────────────────────────────────────────────────────
/** True when two scanned photos are the same shot (or neighbours of one burst). */
export function sameShot(a, b) {
  const d = ham(a.hash, b.hash);
  if (d <= DUP_HASH && ham(a.hash_v, b.hash_v) <= DUP_HASH_V) return true;
  return Math.abs((a.taken || 0) - (b.taken || 0)) <= BURST_SECONDS && d <= BURST_HASH;
}

/**
 * Connected components of "same shot", folder-wide and deterministic (source order).
 * → { groupOf: number[] (index of the group's first photo, or -1 when alone), groups: number[][] (size >= 2) }
 */
export function groupDuplicates(items) {
  const n = items.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const ok = items.map((it) => !it.error);
  // Split the 64 bits into five disjoint bands. Any pair within 14 bits must
  // differ by at most two bits in at least one band (pigeonhole principle).
  // Probe those neighbours, then verify the full original predicate exactly.
  const hashes = items.map(it => parts(it.hash));
  const vertical = items.map(it => parts(it.hash_v));
  const bands = [13, 13, 13, 13, 12];
  const indexes = bands.map(() => new Map());
  const seen = new Uint32Array(n);
  const distance = (a, b) => pop32((a[0] ^ b[0]) >>> 0) + pop32((a[1] ^ b[1]) >>> 0);
  const bandValue = (hash, offset, width) => {
    // Extract without 64-bit Number conversion; bitwise operations retain all bits.
    if (offset >= 32) return (hash[0] >>> (offset - 32)) & ((1 << width) - 1);
    if (offset + width <= 32) return (hash[1] >>> offset) & ((1 << width) - 1);
    return ((hash[1] >>> offset) | (hash[0] << (32 - offset))) & ((1 << width) - 1);
  };
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue;
    let offset = 0;
    for (let band = 0; band < bands.length; band++) {
      const width = bands[band], value = bandValue(hashes[i], offset, width), index = indexes[band];
      const check = (key) => {
        const candidates = index.get(key);
        if (!candidates) return;
        for (const j of candidates) {
          if (seen[j] === i + 1) continue;
          seen[j] = i + 1;
          if (find(i) === find(j)) continue;
          const d = distance(hashes[i], hashes[j]);
          if (!((d <= DUP_HASH && distance(vertical[i], vertical[j]) <= DUP_HASH_V) ||
            (Math.abs((items[i].taken || 0) - (items[j].taken || 0)) <= BURST_SECONDS && d <= BURST_HASH))) continue;
          const a = find(i), b = find(j);
          if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
        }
      };
      check(value);
      for (let x = 0; x < width; x++) {
        check(value ^ (1 << x));
        for (let y = x + 1; y < width; y++) check(value ^ (1 << x) ^ (1 << y));
      }
      let bucket = index.get(value);
      if (!bucket) index.set(value, bucket = []);
      bucket.push(i);
      offset += width;
    }
  }
  const by = new Map();
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue;
    const r = find(i);
    if (!by.has(r)) by.set(r, []);
    by.get(r).push(i);
  }
  const groupOf = new Array(n).fill(-1);
  const groups = [];
  for (const members of by.values()) {
    if (members.length < 2) continue;
    groups.push(members);
    for (const m of members) groupOf[m] = members[0];
  }
  groups.sort((x, y) => x[0] - y[0]);
  return { groupOf, groups };
}

/** The best of a group: sharpest; a tie goes to the median closest to neutral; then the first. */
export function bestOf(items, members) {
  let best = members[0];
  for (const i of members.slice(1)) {
    const a = items[i], b = items[best];
    if (a.sharp > b.sharp) best = i;
    else if (a.sharp === b.sharp && Math.abs(a.median - MEDIAN_NEUTRAL) < Math.abs(b.median - MEDIAN_NEUTRAL)) best = i;
  }
  return best;
}

/**
 * The automatic verdict of every photo.
 * opts: { dedupe: bool, blur: null | 'light' | 'normal' | 'strict', groups?: the result of groupDuplicates(items) }
 * → [{ auto: 'keep' | 'duplicate' | 'blurry' | 'error', of: file name | null, group: first index of its group | -1 }]
 */
export function decide(items, { dedupe = false, blur = null, groups: known = null } = {}) {
  const limit = blur ? BLUR_LEVELS[blur] ?? null : null;
  const { groupOf, groups } = known || groupDuplicates(items); // `known`: groupDuplicates(items) done once, since the switches do not change it
  const out = items.map((it, i) => ({ auto: it.error ? 'error' : 'keep', of: null, group: groupOf[i] }));
  const bestSharp = new Map();
  for (const members of groups) {
    const best = bestOf(items, members);
    bestSharp.set(members[0], items[best].sharp);
    for (const i of members) {
      if (dedupe && i !== best) { out[i].auto = 'duplicate'; out[i].of = items[best].name; }
    }
  }
  items.forEach((it, i) => {
    if (it.error || limit == null) return;
    const rel = groupOf[i] >= 0 ? bestSharp.get(groupOf[i]) * RELATIVE_BLUR : -Infinity;
    if (it.sharp < limit || it.sharp < rel) { out[i].auto = 'blurry'; out[i].of = null; }
  });
  return out;
}

// ── brightness ──────────────────────────────────────────────────────────────
// A photo's brightness is one number k = 2^-EV (kept under the name "gamma" in the saved choices and the run):
// 1 = unchanged, below 1 brighter, above 1 darker. It is applied as an exposure change in linear light with a soft
// shoulder near white (exposureTable), the same curve as Rust's apply_gamma, so the preview is what gets written.
const s2l = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Port of `bright_gamma` (image_processor.rs): the k that lifts a dark photo toward neutral, null when it is not dark. */
export function brightGamma(median) {
  const m = Number(median);
  if (!(m < BRIGHT_BELOW)) return null;
  const gain = s2l(BRIGHT_TARGET / 255) / s2l(Math.max(m, 8) / 255);
  const full = Math.min(BRIGHT_MAX_EV, Math.max(0, Math.log2(gain)));
  const ramp = Math.min(1, Math.max(0, (BRIGHT_BELOW - m) / (BRIGHT_BELOW - BRIGHT_FULL)));
  return 2 ** (-full * ramp);
}

const l2s = (l) => (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
const unit = (v) => Math.min(1, Math.max(0, v));
/** Points of the look curves on sRGB values (Rust EXPOSURE_POINTS / look_tables). Each table is used as an SVG table in
 *  sRGB (and as a pixel LUT on the cover canvas), so the browser interpolates exactly the points the export does. */
export const EXPOSURE_POINTS = 65;
/** How far warmth moves the red and blue exposure at the slider's end, in stops (R +, B −). */
export const WARM_EV = 0.25;
/** Contrast exponent at the slider's end: p = 2^(1.2 · c). */
export const CONTRAST_EXP = 1.2;

/** One channel: sRGB → linear → exposure by `gain` with an extended-Reinhard shoulder (white point = `gain`, so white
 *  stays white) → sRGB. gain 1 is the identity. */
function exposureChannel(gain) {
  const t = Array.from({ length: EXPOSURE_POINTS }, (_, i) => {
    const v = gain * s2l(i / (EXPOSURE_POINTS - 1));
    return unit(l2s(unit((v * (1 + v / (gain * gain))) / (1 + v))));
  });
  t[0] = 0; t[EXPOSURE_POINTS - 1] = 1; // exact ends (black stays black, white stays white), whatever the rounding says
  return t;
}
/** Contrast on a sRGB value: x^p / (x^p + (1−x)^p). p = 1 is the identity; 0, 0.5 and 1 stay put. */
export function contrastCurve(x, c) {
  const p = 2 ** (CONTRAST_EXP * c);
  const a = x ** p, b = (1 - x) ** p;
  return a + b > 0 ? a / (a + b) : x;
}
/**
 * The look of a photo as three tables (R, G, B), 65 points each, on sRGB values 0..1.
 *   k: brightness (2^-EV, as `gamma`), warm / contrast: slider values −100..100.
 * Exposure per channel (gain = 1/k; R × 2^(+0.25 w), B × 2^(−0.25 w), w = warm/100), then contrast on the sRGB value.
 */
export function lookTables({ k = 1, warm = 0, contrast = 0, shadows = 0 } = {}) {
  const gain = 1 / Math.max(k, 1e-3);
  const w = Math.min(1, Math.max(-1, warm / 100)), c = Math.min(1, Math.max(-1, contrast / 100));
  const s = Math.min(1, Math.max(-1, shadows / 100));
  const gains = [gain * 2 ** (WARM_EV * w), gain, gain * 2 ** (-WARM_EV * w)];
  return gains.map((g) => {
    const t = exposureChannel(g);
    // Shadows (Ombri): the lift runs after the exposure, before the contrast; the ends stay exact, as in Rust.
    if (s !== 0) for (let i = 1; i < t.length - 1; i++) t[i] = unit(t[i] + s * SHADOW_LIFT * (1 - t[i]) ** 3);
    return c === 0 ? t : t.map((y) => unit(contrastCurve(y, c)));
  });
}
/** Shadows lift at the slider's end, as `SHADOW_LIFT` in image_processor.rs. */
export const SHADOW_LIFT = 0.25;
/** The brightness curve alone (the G table with no warmth and no contrast). */
export const exposureTable = (k) => lookTables({ k })[1];

/** True when a look changes nothing. */
export const isNeutralLook = ({ k = 1, warm = 0, contrast = 0, shadows = 0 } = {}) => Math.abs(k - 1) < 1e-4 && !warm && !contrast && !shadows;
/** One id per distinct look on screen: the rounded triple (k in thousandths). */
export const lookKey = ({ k = 1, warm = 0, contrast = 0, shadows = 0 } = {}) =>
  `${Math.round(k * 1000)}_${Math.round(warm)}_${Math.round(contrast)}${shadows ? `_${Math.round(shadows)}` : ''}`;

/** Tables → three 256-entry byte LUTs, interpolated piecewise-linearly exactly like Rust's `apply_look`. */
export function lutsFromTables(tables) {
  const n = EXPOSURE_POINTS - 1;
  return tables.map((t) => {
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * n;
      const j = Math.min(Math.floor(x), n - 1);
      const y = t[j] + (t[j + 1] - t[j]) * (x - j);
      lut[i] = Math.min(255, Math.max(0, Math.round(255 * y)));
    }
    return lut;
  });
}
/** Apply the three LUTs to RGBA pixel data (canvas ImageData.data) in place; alpha is left alone. */
export function applyLuts(data, [lr, lg, lb]) {
  for (let i = 0; i < data.length; i += 4) {
    data[i] = lr[data[i]];
    data[i + 1] = lg[data[i + 1]];
    data[i + 2] = lb[data[i + 2]];
  }
  return data;
}

export const SLIDER_MIN = -100, SLIDER_MAX = 100, SLIDER_STEP = 5;
/** The slider's ends, in stops. */
export const SLIDER_EV = 3;
const clampV = (v) => Math.min(SLIDER_MAX, Math.max(SLIDER_MIN, v));
/** Slider value (-100..+100, + is brighter) → k (±3 EV). */
export const gammaOf = (v) => 2 ** ((-clampV(v) / 100) * SLIDER_EV);
/** k → slider value, snapped to the slider's step. */
export const sliderOf = (g) => clampV(Math.round((-100 * Math.log2(g)) / SLIDER_EV / SLIDER_STEP) * SLIDER_STEP) + 0;
/** One step up (+1) or down (-1) from a photo's current gamma (null = automatic → start from its effective value). */
export function stepGamma(current, dir) {
  return gammaOf(clampV(sliderOf(current ?? 1) + dir * SLIDER_STEP));
}
/** The gamma to show for a photo: its own, else the automatic one when auto-brightness is on, else none (1). */
export function previewGamma(item, own, autoOn) {
  if (own != null) return own;
  return (autoOn ? brightGamma(item?.median) : null) ?? 1;
}
export const gammaLabel = (g) => { const v = sliderOf(g); return v > 0 ? `+${v}` : String(v); };

// Warmth (Sħana) and contrast (Kuntrast): whole numbers −100..+100 in steps of 5, 0 = unchanged.
export const cleanLook = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(SLIDER_MAX, Math.max(SLIDER_MIN, n)) : 0; };
export const signed = (v) => (v > 0 ? `+${v}` : String(v));
/** Straighten (Angolu): degrees counter-clockwise, −10..+10 in steps of 0.25; 0 = none (null). */
export const cleanAngle = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(Math.min(10, Math.max(-10, n)) * 4) / 4;
  return r === 0 ? 0 : r;
};
/** Crop (Qtugħ): insets [left, top, right, bottom] each 0..0.4 (so at most 0.8 of a side goes); null when none is set. */
export const cleanCrop = (c) => {
  if (!Array.isArray(c) || c.length !== 4) return null;
  const v = c.map((x) => Math.min(0.4, Math.max(0, Number(x) || 0)));
  return v.every((x) => x === 0) ? null : v;
};
/** The look a photo is shown with: its own brightness (or the automatic one), warmth and contrast. */
export function previewLook(item, st, autoOn) {
  return { k: previewGamma(item, st?.gamma ?? null, autoOn), warm: st?.warm ?? 0, contrast: st?.contrast ?? 0, shadows: st?.shadows ?? 0 };
}
/** "Dawl +20 · Sħana +10 · Kuntrast −5", the values a photo has of its own ('' when none). */
export function ownValues(st) {
  const out = [];
  if (st?.gamma != null) out.push(`Dawl ${gammaLabel(st.gamma)}`);
  if (st?.warm) out.push(`Sħana ${signed(st.warm)}`);
  if (st?.contrast) out.push(`Kuntrast ${signed(st.contrast)}`);
  if (st?.shadows) out.push(`Ombri ${signed(st.shadows)}`);
  if (st?.angle) out.push(`Angolu ${st.angle > 0 ? '+' : ''}${st.angle.toFixed(1)}°`);
  if (st?.crop) out.push('Qtugħ');
  return out.join(' · ');
}

// ── state of the grid ───────────────────────────────────────────────────────
/** Everything about a photo for the grid: automatic verdict + manual choice + own brightness, warmth and contrast. */
export function buildStates(items, decisions, edits = {}) {
  const manual = edits.manual || {}, gamma = edits.gamma || {}, warm = edits.warm || {}, contrast = edits.contrast || {};
  const angle = edits.angle || {}, crop = edits.crop || {}, shadows = edits.shadows || {};
  return items.map((it, i) => ({
    ...decisions[i],
    manual: manual[it.name] === 'keep' || manual[it.name] === 'reject' ? manual[it.name] : null,
    gamma: typeof gamma[it.name] === 'number' ? gamma[it.name] : null,
    warm: typeof warm[it.name] === 'number' ? warm[it.name] : 0,
    contrast: typeof contrast[it.name] === 'number' ? contrast[it.name] : 0,
    shadows: typeof shadows[it.name] === 'number' ? shadows[it.name] : 0,
    angle: typeof angle[it.name] === 'number' ? angle[it.name] : 0,
    crop: Array.isArray(crop[it.name]) ? crop[it.name] : null,
  }));
}
/** True when a photo has any value of its own (brightness, warmth, contrast, shadows, angle or crop): the ☀ badge. */
export const hasOwnLook = (st) => st?.gamma != null || !!st?.warm || !!st?.contrast || !!st?.shadows || !!st?.angle || !!st?.crop;
/** Manual choice wins; otherwise the automatic one. A photo that could not be read is never kept. */
export function isKept(st) {
  if (st.auto === 'error') return false;
  return st.manual === 'keep' ? true : st.manual === 'reject' ? false : st.auto === 'keep';
}
export const FILTERS = ['all', 'kept', 'rejected', 'duplicate', 'blurry'];
export function matches(filter, st) {
  switch (filter) {
    case 'kept': return isKept(st);
    case 'rejected': return st.manual === 'reject';
    case 'duplicate': return st.auto === 'duplicate';
    case 'blurry': return st.auto === 'blurry';
    default: return true;
  }
}
/** Names of the photos the scan suggests removing (duplicates, out of focus) that have no manual choice yet. */
export function suggestedNames(items, states) {
  const names = [];
  items.forEach((it, i) => { const st = states[i]; if (st && st.manual == null && (st.auto === 'duplicate' || st.auto === 'blurry')) names.push(it.name); });
  return names;
}
export function chipCounts(states) {
  const c = { all: states.length, kept: 0, rejected: 0, duplicate: 0, blurry: 0 };
  for (const st of states) for (const f of FILTERS.slice(1)) if (matches(f, st)) c[f]++;
  return c;
}
/** Indices shown for a filter. The duplicates view keeps the members of a group next to each other. */
export function visible(states, filter, hideOff = false) {
  const idx = [];
  // hideOff: the all-photos view leaves out what is not kept (the other chips still show it, to bring it back)
  states.forEach((st, i) => { if (matches(filter, st) && !(hideOff && filter === 'all' && !isKept(st))) idx.push(i); });
  if (filter === 'duplicate' || filter === 'blurry') {
    // a group's members (even a kept best one is not listed) stay together, ordered by the group's first photo
    idx.sort((a, b) => (states[a].group < 0 ? a : states[a].group) - (states[b].group < 0 ? b : states[b].group) || a - b);
  }
  return idx;
}
/** What to hand to `process_images`: the kept photos, the rejected names, and per kept photo with its own value a gamma,
 *  a warmth and a contrast (only non-zero warmth and contrast are listed). */
export function runSelection(items, states) {
  const include = [], rejected = [], gamma = {}, warm = {}, contrast = {}, angle = {}, crop = {}, shadows = {};
  items.forEach((it, i) => {
    if (isKept(states[i])) {
      include.push(it.path);
      if (states[i].gamma != null) gamma[it.name] = Math.round(states[i].gamma * 1000) / 1000;
      if (states[i].warm) warm[it.name] = states[i].warm;
      if (states[i].contrast) contrast[it.name] = states[i].contrast;
      if (states[i].angle) angle[it.name] = states[i].angle;
      if (states[i].crop) crop[it.name] = states[i].crop.map((v) => Math.round(v * 1000) / 1000);
      if (states[i].shadows) shadows[it.name] = states[i].shadows;
    } else if (states[i].manual === 'reject') rejected.push(it.name);
  });
  return { include, rejected, gamma, warm, contrast, angle, crop, shadows };
}

export const emptyEdits = () => ({ manual: {}, gamma: {}, warm: {}, contrast: {}, angle: {}, crop: {}, shadows: {}, cover: null });

/** Apply a choice to some photos (by name) on a copy of the edits.
 *  action: { manual?: 'keep'|'reject'|null, gamma?: number|null, warm?: number|null, contrast?: number|null } (null or 0 = back to none) */
export function applyEdit(edits, names, action) {
  const manual = { ...(edits.manual || {}) }, gamma = { ...(edits.gamma || {}) };
  const warm = { ...(edits.warm || {}) }, contrast = { ...(edits.contrast || {}) };
  const angle = { ...(edits.angle || {}) }, crop = { ...(edits.crop || {}) }, shadows = { ...(edits.shadows || {}) };
  for (const n of names) {
    if ('angle' in action) { const v = cleanAngle(action.angle); if (v) angle[n] = v; else delete angle[n]; }
    if ('crop' in action) { const v = cleanCrop(action.crop); if (v) crop[n] = v; else delete crop[n]; }
    if ('shadows' in action) { const v = cleanLook(action.shadows); if (v) shadows[n] = v; else delete shadows[n]; }
    if ('manual' in action) { if (action.manual) manual[n] = action.manual; else delete manual[n]; }
    if ('gamma' in action) { if (action.gamma != null) gamma[n] = action.gamma; else delete gamma[n]; }
    if ('warm' in action) { const v = cleanLook(action.warm); if (v) warm[n] = v; else delete warm[n]; }
    if ('contrast' in action) { const v = cleanLook(action.contrast); if (v) contrast[n] = v; else delete contrast[n]; }
  }
  return { manual, gamma, warm, contrast, angle, crop, shadows, cover: edits.cover ?? null };
}
/** The edits with another album cover setting (null = none). */
export const setCover = (edits, cover) => ({ ...edits, cover: cover ? cleanCover(cover) : null });

/** The cover settings kept per folder: { name, zoom, cx, cy, title, date }, or null when unusable. */
export function cleanCover(c) {
  if (!c || typeof c !== 'object' || typeof c.name !== 'string' || !c.name) return null;
  const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
  return {
    name: c.name,
    zoom: Math.min(8, Math.max(1, num(c.zoom, 1))),
    cx: num(c.cx, 540), cy: num(c.cy, 540),
    title: String(c.title ?? '').slice(0, 120),
    date: String(c.date ?? '').slice(0, 60),
  };
}

/** Saved per folder (app data): only what the user changed, keyed by file name. */
export const serializeEdits = (edits) => JSON.stringify({
  v: 1, manual: edits.manual || {}, gamma: edits.gamma || {}, warm: edits.warm || {}, contrast: edits.contrast || {},
  angle: edits.angle || {}, crop: edits.crop || {}, shadows: edits.shadows || {}, cover: edits.cover ?? null,
});
export function parseEdits(text) {
  try {
    const o = JSON.parse(text);
    const manual = {}, gamma = {}, warm = {}, contrast = {}, angle = {}, crop = {}, shadows = {};
    for (const [k, v] of Object.entries(o?.angle || {})) if (cleanAngle(v)) angle[k] = cleanAngle(v);
    for (const [k, v] of Object.entries(o?.crop || {})) if (cleanCrop(v)) crop[k] = cleanCrop(v);
    for (const [k, v] of Object.entries(o?.shadows || {})) if (typeof v === 'number' && cleanLook(v)) shadows[k] = cleanLook(v);
    for (const [k, v] of Object.entries(o?.manual || {})) if (v === 'keep' || v === 'reject') manual[k] = v;
    for (const [k, v] of Object.entries(o?.gamma || {})) if (typeof v === 'number' && v >= 0.125 && v <= 8) gamma[k] = v;
    for (const [k, v] of Object.entries(o?.warm || {})) if (typeof v === 'number' && cleanLook(v)) warm[k] = cleanLook(v);
    for (const [k, v] of Object.entries(o?.contrast || {})) if (typeof v === 'number' && cleanLook(v)) contrast[k] = cleanLook(v);
    return { manual, gamma, warm, contrast, angle, crop, shadows, cover: cleanCover(o?.cover) };
  } catch { return emptyEdits(); }
}

// ── keyboard / selection ────────────────────────────────────────────────────
/** Next index for an arrow key in a grid of `cols` columns and `n` cells (stays put at an edge). */
export function moveIndex(i, key, cols, n) {
  const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[key];
  if (d == null || n <= 0) return i;
  return Math.min(n - 1, Math.max(0, i + d));
}
/** Positions a..b inclusive, whichever way round. */
export function rangeBetween(a, b) {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
}
