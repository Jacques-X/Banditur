// The brand guide on the server (GET/PUT /v1/admin/brand-guide): maps the server document
// (colors, fonts, logos keyed by a media-library id, one `notes` text) to the shape the Brand
// screen renders, and back into a PUT body. Pure, tested in server-brand.test.mjs. The local
// per-profile guide (brand.js) stays as it is and is what the screen uses when signed out.
//
// What does not travel: a server logo is a media-library image (a uuid `mediaId`), not a Drive
// link, so while signed in the screen cannot add a logo (that needs the media library); the
// local guide's sizes, templates, LUT folder, tone/examples/do-don't have no server field —
// while signed in the screen edits colors, fonts, logo labels/notes and one `notes` text.

import { defaultProfileId } from '../../lib/server/profiles.js';
import { normHex } from './brand.js';

export const NOTES_MAX = 20000; // BRAND_NOTES_MAX on the server

const COLOR_ROLES = ['primary', 'secondary', 'accent', 'background', 'text', 'other'];
const FONT_ROLES = ['heading', 'body', 'accent', 'other'];
const LOGO_VARIANTS = ['primary', 'secondary', 'mono', 'icon', 'other'];
const roleOf = (v, allowed) => (allowed.includes(v) ? v : 'other');

/** "Bold 700, Medium 500" → [700, 500]: whole hundreds 100–900, unique, at most 9. */
export function weightsFromText(text) {
  const out = [];
  for (const m of String(text ?? '').match(/\b[1-9]00\b/g) || []) {
    const v = Number(m);
    if (!out.includes(v) && out.length < 9) out.push(v);
  }
  return out;
}

/** [700, 500] → "700, 500" ('' when empty). */
export const weightsToText = (list) => (Array.isArray(list) ? list : []).map(String).join(', ');

/** The server answer (BrandGuideResponse) → the view model the Brand screen renders. */
export function fromGuide(res) {
  const g = res && typeof res === 'object' ? res : {};
  const list = (v) => (Array.isArray(v) ? v : []);
  const text = (v) => String(v ?? '');
  return {
    colours: list(g.colors).map((c, i) => ({ id: `sc${i}`, name: text(c?.name), hex: normHex(c?.hex) || '#888888', use: text(c?.notes), role: roleOf(c?.role, COLOR_ROLES) })),
    fonts: list(g.fonts).map((f, i) => ({ id: `sf${i}`, name: text(f?.name), family: text(f?.family), weights: weightsToText(f?.weights), use: text(f?.notes), role: roleOf(f?.role, FONT_ROLES) })),
    logos: list(g.logos).map((l, i) => ({ id: `sl${i}`, label: text(l?.label), mediaId: text(l?.mediaId), variant: roleOf(l?.variant, LOGO_VARIANTS), note: text(l?.notes) })),
    notes: text(g.notes),
    revision: Number(g.revision ?? 0),
    updatedAt: g.updatedAt ?? null,
  };
}

/** The view model → PUT body `{profile_id, revision, colors, fonts, logos, notes}` (each list
 *  or text replaces the stored one as a whole). Entries that cannot be sent (bad hex, missing
 *  name/family/mediaId) are dropped; `dropped` counts them so the screen can warn. */
export function toPutBody(vm, revision) {
  const v = vm && typeof vm === 'object' ? vm : {};
  const t = (x, n) => String(x ?? '').trim().slice(0, n);
  let dropped = 0;
  const colors = [];
  const fonts = [];
  const logos = [];
  for (const c of Array.isArray(v.colours) ? v.colours : []) {
    const hex = normHex(c?.hex);
    const name = t(c?.name, 60);
    if (!hex || !name) { dropped++; continue; }
    colors.push({ name, hex, role: roleOf(c?.role, COLOR_ROLES), notes: t(c?.use, 300) });
  }
  for (const f of Array.isArray(v.fonts) ? v.fonts : []) {
    const name = t(f?.name, 80);
    const family = t(f?.family, 120) || name;
    if (!name || !family) { dropped++; continue; }
    fonts.push({ name, family, role: roleOf(f?.role, FONT_ROLES), weights: weightsFromText(f?.weights), notes: t(f?.use, 300) });
  }
  for (const l of Array.isArray(v.logos) ? v.logos : []) {
    const label = t(l?.label, 80);
    const mediaId = t(l?.mediaId, 64);
    if (!label || !mediaId) { dropped++; continue; }
    logos.push({ mediaId, label, variant: roleOf(l?.variant, LOGO_VARIANTS), notes: t(l?.note, 300) });
  }
  return {
    body: { profile_id: defaultProfileId(), revision: Number(revision ?? 0), colors, fonts, logos, notes: t(v.notes, NOTES_MAX) },
    dropped,
  };
}
