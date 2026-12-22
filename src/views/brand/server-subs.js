// Committee and season brands on the own server (/v1/admin/brand-guides). Pure, tested in server-subs.test.mjs.
// The server keeps each guide in the same shape the screen keeps on this computer (sub-brands.js), so a brand made
// offline moves up without loss. Soċjetà's own guide is the other route (server-brand.js).

import { clean, normHex } from './brand.js';
import { emptyGuide } from './sub-brands.js';

export const SUBS_PATH = '/v1/admin/brand-guides';
export const KIND = { committees: 'committee', seasons: 'season' };
/** Set once a computer's local brands have been offered to the server, so a brand deleted later does not come back. */
export const migratedKey = (profileId) => `banditur_brand_subs_migrated:${profileId}`;

const nameKey = (n) => String(n ?? '').trim().toLowerCase();
const shortUrl = (u) => (String(u ?? '').length > 500 ? '' : u);

/** The guide as the server accepts it (its limits: links up to 500 characters, whole numbers). */
export function toServerGuide(guide) {
  const g = clean({ ...emptyGuide(), ...(guide && typeof guide === 'object' ? guide : {}) });
  return {
    logos: g.logos.map((x) => ({ id: x.id, label: x.label, url: shortUrl(x.url), note: x.note })),
    colours: g.colours.map((x) => ({ id: x.id, name: x.name, hex: normHex(x.hex), use: x.use })),
    fonts: g.fonts.map((x) => ({ id: x.id, name: x.name, weights: x.weights, use: x.use, url: shortUrl(x.url) })),
    sizes: g.sizes.map((x) => ({ id: x.id, name: x.name, w: x.w, h: x.h, use: x.use })),
    templates: g.templates.map((x) => ({ id: x.id, label: x.label, url: shortUrl(x.url), note: x.note })),
    lut: { label: g.lut.label, url: shortUrl(g.lut.url), note: g.lut.note },
    tone: { ...g.tone },
    examples: [...g.examples], dos: [...g.dos], donts: [...g.donts],
  };
}

/** One server brand → what the screen keeps (id is the server's, `revision` is what a save must send back). */
export function fromServerBrand(b) {
  return { id: String(b.id), name: String(b.name ?? ''), guide: clean({ ...emptyGuide(), ...(b.guide && typeof b.guide === 'object' ? b.guide : {}) }), revision: Number(b.revision ?? 1) };
}

/** The list answer → `{committees, seasons}` in the server's order. */
export function fromServerList(res) {
  const out = { committees: [], seasons: [] };
  for (const b of Array.isArray(res?.brands) ? res.brands : []) {
    if (b?.kind === 'committee') out.committees.push(fromServerBrand(b));
    else if (b?.kind === 'season') out.seasons.push(fromServerBrand(b));
  }
  return out;
}

export const createBody = (kind, name, guide) => ({ kind: KIND[kind] ?? kind, name: String(name ?? '').trim().slice(0, 60), guide: toServerGuide(guide) });
export const patchBody = (revision, { name, guide } = {}) => ({
  revision,
  ...(name !== undefined ? { name: String(name).trim().slice(0, 60) } : {}),
  ...(guide !== undefined ? { guide: toServerGuide(guide) } : {}),
});

/** Local brands the server does not have yet (same kind, same name in any letter case): what to upload on first sign-in. */
export function migrationPlan(local, remote) {
  const plan = [];
  for (const kind of ['committees', 'seasons']) {
    const have = new Set((remote?.[kind] ?? []).map((x) => nameKey(x.name)));
    const room = Math.max(0, 24 - (remote?.[kind] ?? []).length);
    for (const sub of (local?.[kind] ?? []).filter((x) => !have.has(nameKey(x.name))).slice(0, room)) plan.push({ kind, sub });
  }
  return plan;
}
