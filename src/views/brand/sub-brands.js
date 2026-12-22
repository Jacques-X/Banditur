// The Brand guide's tabs: Soċjetà (the main brand, brand.js) with its seasonal sub-brands, and one sub-brand per
// committee. Pure, tested in sub-brands.test.mjs. Each sub-brand holds a guide of its own, stored per profile apart
// from the main guide, on this computer only (the server has one guide per profile).

import { clean, newId } from './brand.js';

export const subsKey = (profileId) => `banditur_brand_subs:${profileId}`;
const MAX = 24;
const name = (v) => String(v ?? '').trim().slice(0, 60);

/** A sub-brand starts with nothing: no colours, fonts or text are made up for it. */
export function emptyGuide() {
  return {
    logos: [], colours: [], fonts: [], sizes: [], templates: [],
    lut: { label: '', url: '', note: '' }, tone: { voice: '', rules: '', hashtags: '' },
    examples: [], dos: [], donts: [],
  };
}

export const newSub = (label) => ({ id: newId(), name: name(label), guide: clean(emptyGuide()) });

/** The committees a new install starts with; no seasons. */
export function defaultSubs() {
  return {
    committees: [['k-zghazagh', 'Żgħażagħ'], ['k-armar', 'Armar']].map(([id, n]) => ({ id, name: n, guide: clean(emptyGuide()) })),
    seasons: [],
  };
}

const cleanSub = (x) => (x && typeof x === 'object' && name(x.name)
  ? { id: String(x.id || newId()).slice(0, 40), name: name(x.name), guide: clean({ ...emptyGuide(), ...(x.guide && typeof x.guide === 'object' ? x.guide : {}) }) }
  : null);
const cleanList = (v) => (Array.isArray(v) ? v : []).slice(0, MAX).map(cleanSub).filter(Boolean);

/** Stored JSON text; empty or damaged data gives the defaults, an emptied list stays empty. */
export function parseSubs(json) {
  let raw;
  try { raw = JSON.parse(json || 'null'); } catch { return defaultSubs(); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaultSubs();
  const d = defaultSubs();
  return {
    committees: Array.isArray(raw.committees) ? cleanList(raw.committees) : d.committees,
    seasons: cleanList(raw.seasons),
  };
}

const LISTS = ['logos', 'colours', 'fonts', 'sizes', 'templates', 'examples', 'dos', 'donts'];

/** What a season shows: its own content, and Soċjetà's wherever it has none. `from` names what was borrowed. */
export function withFallback(own, main) {
  const guide = { ...own };
  const from = new Set();
  const borrow = (k) => { guide[k] = main[k]; from.add(k); };
  for (const k of LISTS) if (!own[k]?.length && main[k]?.length) borrow(k);
  if (!own.lut?.url && main.lut?.url) borrow('lut');
  if (!Object.values(own.tone ?? {}).some(Boolean) && Object.values(main.tone ?? {}).some(Boolean)) borrow('tone');
  return { guide, from };
}
