// Watermark packs offered by the server (2026-12-08): pure rules, tested in server-packs.test.mjs. A pack another
// user pushed is only an offer; installing it is the person's choice, and "Mhux issa" hides that version
// (a newer version is offered again).

export const DISMISSED_KEY = 'banditur_pack_offers_dismissed';

/** { [packId]: highestVersionDismissed } from storage text; anything else is {}. */
export function readDismissed(raw) {
  try {
    const o = JSON.parse(raw || 'null');
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
    return Object.fromEntries(Object.entries(o).filter(([, v]) => Number.isInteger(v)));
  } catch { return {}; }
}

/**
 * The packs worth offering: not installed (`new`) or installed with a lower version (`update`), unless the person
 * already said "not now" to this version or a higher one. `installed` is [{ id, version }].
 */
export function offers(serverPacks, installed, dismissed = {}) {
  const have = new Map(installed.map((p) => [p.id, p.version]));
  const out = [];
  for (const pack of serverPacks) {
    if (!pack || typeof pack.id !== 'string' || !Number.isInteger(pack.version)) continue;
    if ((dismissed[pack.id] ?? 0) >= pack.version) continue;
    if (!have.has(pack.id)) out.push({ pack, kind: 'new', installedVersion: null });
    else if (have.get(pack.id) < pack.version) out.push({ pack, kind: 'update', installedVersion: have.get(pack.id) });
  }
  return out;
}

/** Which installed packs the server lacks or has only older: what "Ippubblika" would add. */
export function pushable(installed, serverPacks) {
  const onServer = new Map(serverPacks.map((p) => [p.id, p.version]));
  return installed.filter((p) => !onServer.has(p.id) || onServer.get(p.id) < p.version).map((p) => p.id);
}
