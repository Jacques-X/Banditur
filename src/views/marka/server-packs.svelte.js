// Watermark packs shared through the server (2026-12-08): push an installed pack to everyone, and install packs
// others pushed. Opt-in: a pack from the server is only an offer. The rules are pure in server-packs.js.
import { invoke, isMock, fileFromPath, baseName } from '../../lib/tauri.js';
import { ls, toast, confirm, openSettings } from '../../lib/app.svelte.js';
import { account, accountClient } from '../../lib/account.svelte.js';
import { friendlyError, WM } from '../../strings.js';
import { marks, refreshPacks } from './packs.svelte.js';
import { DISMISSED_KEY, readDismissed, offers as computeOffers } from './server-packs.js';

const A = '/v1/admin/watermark-packs';
const client = accountClient('packs');

export const server = $state({ packs: [], offers: [], checking: false, busy: '' });

const installedList = () => marks.packs.map((p) => ({ id: p.id, version: p.version }));
export const onServer = (id) => server.packs.find((p) => p.id === id) ?? null;

/** Ask the server which packs exist and work out what to offer. Returns the offers (empty when signed out or on error). */
export async function checkOffers() {
  if (!account.user) { server.packs = []; server.offers = []; return []; }
  server.checking = true;
  try {
    if (!marks.loaded) await refreshPacks();
    server.packs = (await client.request({ path: A, query: { limit: 200 } })).packs;
    server.offers = computeOffers(server.packs, installedList(), readDismissed(ls.get(DISMISSED_KEY, '')));
  } catch (e) {
    if (e.status !== 401) console.warn('watermark packs from server:', e.message);
    server.offers = [];
  }
  server.checking = false;
  return server.offers;
}

/** At app start: tell the person once if the server has packs they do not have. Silent on any failure. */
export async function announceOffers() {
  const found = await checkOffers();
  if (found.length) {
    toast(found.length === 1 ? `Pack ġdid mis-server: ${found[0].pack.name}.` : `${found.length} packs ġodda mis-server.`, 'info', { label: 'Ara', onClick: () => openSettings('marki') });
  }
}

export function dismiss(offer) {
  const d = readDismissed(ls.get(DISMISSED_KEY, ''));
  d[offer.pack.id] = Math.max(d[offer.pack.id] ?? 0, offer.pack.version);
  ls.set(DISMISSED_KEY, JSON.stringify(d));
  server.offers = server.offers.filter((o) => o.pack.id !== offer.pack.id);
}

/** Download an offered pack, show what it holds, and install it if the person says so. */
export async function installOffer(offer) {
  server.busy = offer.pack.id;
  try {
    const blob = await client.blob({ path: `${A}/${encodeURIComponent(offer.pack.id)}/download` });
    const path = await invoke('save_downloaded_pack', new Uint8Array(await blob.arrayBuffer()));
    const { pack, installedVersion } = await invoke('inspect_watermark_pack', { path });
    const msg = installedVersion == null ? WM.confirm_install(pack.name, pack.version, pack.watermarks.length)
      : pack.version > installedVersion ? WM.confirm_update(pack.name, installedVersion, pack.version)
      : WM.confirm_downgrade(pack.name, pack.version, installedVersion);
    if (await confirm(msg, { yes: 'Installa', no: 'Le' })) {
      await invoke('import_watermark_pack', { path });
      toast(WM.imported(pack.name), 'ok');
      await refreshPacks();
      await checkOffers();
    }
  } catch (e) { toast(e.status ? friendlyError(e.message) : WM.error(e), 'error'); }
  server.busy = '';
}

/** Send an installed pack to the server so others are offered it. */
export async function pushPack(p) {
  server.busy = p.id;
  try {
    const path = await invoke('stage_watermark_pack', { packId: p.id });
    let file;
    try { await invoke('allow_file', { path }).catch(() => {}); file = await fileFromPath(path); }
    catch (e) { if (!isMock()) throw e; file = new File([`mock ${p.id}`], baseName(path)); }   // the browser dev mock has no files
    if (file.size > 90 * 1024 * 1024) { toast(`Il-pack "${p.name}" huwa kbir wisq biex jintbagħat (aktar minn 90 MB). Pakketti kbar għadhom ma jistgħux jiġu ppubblikati.`, 'warn'); server.busy = ''; return; }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('meta', JSON.stringify({ id: p.id, name: p.name, version: p.version, watermarks: p.watermarks }));   // a hint: the server reads the file's own manifest
    await client.request({ method: 'POST', path: A, body: fd });
    toast(`Il-pack "${p.name}" (version ${p.version}) ġie ppubblikat. L-oħrajn jingħataw l-għażla li jinstallawh.`, 'ok');
    await checkOffers();
  } catch (e) {
    if (e.code === 'version_not_newer') toast(`Is-server diġà għandu l-pack "${p.name}" b’version ${e.current?.version ?? ''} jew ogħla. Għolli l-version qabel.`, 'warn');
    else toast(e.status ? friendlyError(e.message) : WM.error(e), 'error');
  }
  server.busy = '';
}

/** Stop offering a pack (installed copies stay). */
export async function unpublish(p) {
  if (!await confirm(`Ineħħi l-pack "${p.name}" mis-server? Min diġà installah iżommu.`, { yes: 'Neħħi', no: 'Żomm', danger: true })) return;
  try { await client.request({ method: 'DELETE', path: `${A}/${encodeURIComponent(p.id)}` }); await checkOffers(); }
  catch (e) { toast(friendlyError(e.message), 'error'); }
}
