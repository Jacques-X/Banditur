// The public website settings (GET/PUT /v1/admin/site-settings): the Settings → Server card
// edits siteTitle (mt/en), contactEmail, contactPhone, the socials (https links only) and the
// default OG image. The PUT is partial with the revision the client last read; a stale one
// answers 409 with `current` (the screen refetches and lets the user re-apply). Pure mapping,
// tested in site.test.mjs; the Maltese text lives in strings.js (SITE).

export const SOCIAL_KEYS = ['facebook', 'instagram', 'youtube', 'tiktok', 'x'];

const MEDIA_PATH_RE = /^\/v1\/media\/[^\s?#]+$/;

/** True for '' or an https URL without credentials (the server's social rule). */
export function httpsOk(v) {
  const s = String(v ?? '').trim();
  if (!s) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
}

/** True for '' or a media-library URL: a /v1/media/… path, or an https URL with that path. */
export function ogImageOk(v) {
  const s = String(v ?? '').trim();
  if (!s) return true;
  if (MEDIA_PATH_RE.test(s)) return true;
  return httpsOk(s) && MEDIA_PATH_RE.test(new URL(s).pathname);
}

/** The server answer (SiteSettingsResponse) → the flat form the card binds to. */
export function formFromSite(res) {
  const s = res && typeof res === 'object' ? res : {};
  const text = (v) => String(v ?? '');
  return {
    siteTitleMt: text(s.siteTitle?.mt),
    siteTitleEn: text(s.siteTitle?.en),
    contactEmail: text(s.contactEmail),
    contactPhone: text(s.contactPhone),
    social: Object.fromEntries(SOCIAL_KEYS.map((k) => [k, text(s.social?.[k])])),
    defaultOgImage: text(s.defaultOgImage),
    revision: Number(s.revision ?? 0),
  };
}

/** The form → the partial PUT body: only what differs from `base` (siteTitle and social may
 *  carry one key each). An empty patch means nothing changed. */
export function sitePatch(form, base) {
  const f = form && typeof form === 'object' ? form : {};
  const b = base && typeof base === 'object' ? base : {};
  const t = (x) => String(x ?? '').trim();
  const patch = {};
  if (t(f.siteTitleMt) !== t(b.siteTitle?.mt)) patch.siteTitle = { ...(patch.siteTitle || {}), mt: t(f.siteTitleMt) };
  if (t(f.siteTitleEn) !== t(b.siteTitle?.en)) patch.siteTitle = { ...(patch.siteTitle || {}), en: t(f.siteTitleEn) };
  if (t(f.contactEmail) !== t(b.contactEmail)) patch.contactEmail = t(f.contactEmail);
  if (t(f.contactPhone) !== t(b.contactPhone)) patch.contactPhone = t(f.contactPhone);
  if (t(f.defaultOgImage) !== t(b.defaultOgImage)) patch.defaultOgImage = t(f.defaultOgImage);
  for (const k of SOCIAL_KEYS) {
    if (t(f.social?.[k]) !== t(b.social?.[k])) (patch.social ??= {})[k] = t(f.social?.[k]);
  }
  return patch;
}
