<script>
  // Installed watermark packs: import / export / delete a pack, add or remove
  // single watermarks, or add many photographers in one go from their PNGs.
  // While signed in to the own server the list is the server's (zip packs uploaded to
  // /v1/admin/watermark-packs); the local packs and this add/bulk flow are the signed-out behaviour.
  import { onMount, untrack } from 'svelte';
  import Modal from '../../components/Modal.svelte';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import RefreshIcon from '@lucide/svelte/icons/refresh-cw';
  import DownloadIcon from '@lucide/svelte/icons/download';
  import XIcon from '@lucide/svelte/icons/x';
  import ImageIcon from '@lucide/svelte/icons/image';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Item from '$lib/components/ui/item/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { invoke, openDialog, saveDialog, fileSrc, allowFolder } from '../../lib/tauri.js';
  import { toast, confirm } from '../../lib/app.svelte.js';
  import { groupWatermarks, baseName as wmBaseName } from '../../wm-bulk.js';
  import { WM, PACKS_SERVER } from '../../strings.js';
  import { server } from '../../lib/server/session.svelte.js';
  import { marks, refreshPacks, srvPacks, refreshServerPacks, uploadServerPack, downloadServerPack, deleteServerPack } from './packs.svelte.js';

  // `start`: 'list' (default), 'add' (one watermark) or 'bulk' (many at once) — opened straight into that screen.
  let { onclose, start = 'list' } = $props();
  let mode = $state('list');           // list | add | bulk
  let busy = $state('');
  const NEW = '__new__';
  onMount(() => {
    if (start === 'add') openAdd();
    else if (start === 'bulk') openBulk();
  });

  $effect(() => { if (server.signedIn) untrack(refreshServerPacks); });

  async function uploadPackZip() {
    const path = await openDialog({ multiple: false, directory: false, filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (!path) return;
    await allowFolder(path);
    await uploadServerPack(path);
  }

  // ── List ─────────────────────────────────────────────────────────────────
  async function exportPack(p) {
    let dest = await saveDialog({ defaultPath: `${p.name}.bwpack`, filters: [{ name: WM.file_filter, extensions: ['bwpack'] }] });
    if (!dest) return;
    if (!/\.bwpack$/i.test(dest)) dest += '.bwpack';
    busy = p.id;
    try { await invoke('export_watermark_pack', { packId: p.id, dest }); toast(WM.exported(p.name), 'ok'); }
    catch (e) { toast(WM.error(e), 'error'); }
    busy = '';
  }
  async function deletePack(p) {
    if (!await confirm(WM.confirm_delete(p.name, p.watermarks.length), { yes: 'Ħassar', no: 'Żomm', danger: true })) return;
    try { await invoke('delete_watermark_pack', { packId: p.id }); toast(WM.deleted(p.name), 'ok'); await refreshPacks(); }
    catch (e) { toast(WM.error(e), 'error'); }
  }
  async function removeMark(p, w) {
    if (!await confirm(WM.confirm_remove(w.name, p.name), { yes: 'Neħħi', no: 'Żomm', danger: true })) return;
    try { await invoke('remove_watermark', { packId: p.id, watermarkId: w.id }); toast(WM.removed(w.name), 'ok'); await refreshPacks(); }
    catch (e) { toast(WM.error(e), 'error'); }
  }
  async function importPack() {
    const path = await openDialog({ multiple: false, directory: false, filters: [{ name: WM.file_filter, extensions: ['bwpack', 'zip'] }] });
    if (!path) return;
    busy = 'import';
    try {
      const { pack, installedVersion } = await invoke('inspect_watermark_pack', { path });
      const msg = installedVersion == null ? WM.confirm_install(pack.name, pack.version, pack.watermarks.length)
        : pack.version > installedVersion ? WM.confirm_update(pack.name, installedVersion, pack.version)
        : WM.confirm_downgrade(pack.name, pack.version, installedVersion);
      if (await confirm(msg, { yes: 'Installa', no: 'Le' })) {
        await invoke('import_watermark_pack', { path });
        toast(WM.imported(pack.name), 'ok');
        await refreshPacks();
      }
    } catch (e) { toast(WM.error(e), 'error'); }
    busy = '';
  }

  // ── Add one ──────────────────────────────────────────────────────────────
  let add = $state({ pack: '', newPack: '', name: '', portrait: null, landscape: null });
  function openAdd() { add = { pack: marks.packs[0]?.id ?? NEW, newPack: '', name: '', portrait: null, landscape: null }; mode = 'add'; }
  async function pickPng(which) {
    const p = await openDialog({ multiple: false, directory: false, filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (p) { await allowFolder(p); add[which] = p; }
  }
  async function saveAdd() {
    const isNew = add.pack === NEW;
    if (!add.name.trim()) return toast(WM.need_name, 'warn');
    if (isNew && !add.newPack.trim()) return toast(WM.need_pack_name, 'warn');
    if (!add.portrait && !add.landscape) return toast(WM.need_file, 'warn');
    busy = 'add';
    try {
      const info = await invoke('add_watermark', { packId: isNew ? null : add.pack, newPackName: isNew ? add.newPack.trim() : null, name: add.name.trim(), portraitPath: add.portrait, landscapePath: add.landscape });
      toast(WM.added(add.name.trim()), 'ok');
      await refreshPacks();
      const w = info.watermarks.find(x => x.name === add.name.trim());
      if (w) marks.selected = `${info.id}/${w.id}`;
      mode = 'list';
    } catch (e) { toast(WM.error(e), 'error'); }
    busy = '';
  }

  // ── Add many ─────────────────────────────────────────────────────────────
  let bulk = $state({ pack: '', newPack: '', rows: [], exportAfter: false });
  function openBulk() { bulk = { pack: marks.packs[0]?.id ?? NEW, newPack: marks.packs.length ? '' : 'Banditur', rows: [], exportAfter: false }; mode = 'bulk'; }
  const pngSize = path => new Promise(res => { const i = new Image(); i.onload = () => res({ path, w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => res({ path, w: 0, h: 0 }); i.src = fileSrc(path); });
  async function pickBulk() {
    const picked = await openDialog({ multiple: true, directory: false, filters: [{ name: 'PNG', extensions: ['png'] }] });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    if (!paths.length) return;
    await Promise.all(paths.map(allowFolder));
    const sizes = await Promise.all(paths.map(pngSize));
    // A picture outside the home folder can't be read here; fall back to the word in its name.
    const guess = f => (/portrait|portrett|vertical|vert\b|port\b/i.test(wmBaseName(f.path)) ? { ...f, w: 2, h: 3 }
      : /landscape|pajsa|horizontal|horiz|land\b/i.test(wmBaseName(f.path)) ? { ...f, w: 3, h: 2 } : f);
    const fixed = sizes.map(f => (f.w ? f : guess(f)));
    const bad = fixed.filter(f => !f.w);
    bulk.rows = groupWatermarks(fixed.filter(f => f.w));
    if (bad.length) toast(`${bad.length} ${bad.length === 1 ? 'file tqabbeż' : 'files tqabbżu'}: ma stajtx ngħid jekk huwiex portrait jew landscape. Poġġi "portrait" jew "landscape" fl-isem.`, 'warn');
  }
  const todo = $derived(bulk.rows.filter(r => r.state !== 'ok'));
  async function runBulk() {
    const isNew = bulk.pack === NEW;
    if (isNew && !bulk.newPack.trim()) return toast(WM.need_pack_name, 'warn');
    if (todo.some(r => !r.name.trim())) return toast('Kull ringiela teħtieġ isem.', 'warn');
    busy = 'bulk';
    let packId = isNew ? null : bulk.pack;
    let packName = isNew ? bulk.newPack.trim() : marks.packs.find(p => p.id === packId)?.name || '';
    let added = 0;
    for (const r of todo) {
      try {
        const info = await invoke('add_watermark', { packId, newPackName: packId ? null : bulk.newPack.trim(), name: r.name.trim(), portraitPath: r.portrait, landscapePath: r.landscape });
        packId = info.id; packName = info.name; r.state = 'ok'; added++;
      } catch (e) { r.state = 'error'; r.error = String(e); }
    }
    busy = '';
    await refreshPacks();
    if (packId) bulk.pack = packId;
    if (added) toast(`Żdiedu ${added} ${added === 1 ? 'watermark' : 'watermarks'} mal-pack "${packName}".`, 'ok');
    const failed = bulk.rows.filter(r => r.state === 'error').length;
    if (failed) toast(`${failed} ${failed === 1 ? 'ma setgħetx tiżdied' : 'ma setgħux jiżdiedu'}. Ara t-test aħmar fil-lista.`, 'error');
    if (added && !failed && bulk.exportAfter && packId) await exportPack({ id: packId, name: packName });
    if (!failed) mode = 'list';
  }
</script>

{#if mode === 'list'}
  <Modal sc title={server.signedIn ? PACKS_SERVER.list_title : 'Watermarks (packs)'} width={640} {onclose}>
    <div class="flex flex-col gap-4">
    {#if server.signedIn}
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" disabled={srvPacks.busy} onclick={uploadPackZip}><PlusIcon data-icon="inline-start" />{PACKS_SERVER.add}</Button>
        <Button variant="outline" disabled={srvPacks.busy} onclick={refreshServerPacks}><RefreshIcon data-icon="inline-start" />Aġġorna</Button>
      </div>
      <p class="text-muted-foreground text-sm">{PACKS_SERVER.add_hint}</p>
      {#if srvPacks.error}
        <Alert.Root variant="destructive"><Alert.Description>{srvPacks.error}</Alert.Description></Alert.Root>
      {/if}
      {#if !srvPacks.packs.length && !srvPacks.busy}
        <Empty.Root><Empty.Header><Empty.Title>{PACKS_SERVER.empty}</Empty.Title></Empty.Header></Empty.Root>
      {:else}
        <Item.Group class="gap-2">
          {#each srvPacks.packs as p (p.id)}
            <Item.Root variant="outline">
              <Item.Content>
                <Item.Title>{p.name}</Item.Title>
                <Item.Description>{PACKS_SERVER.meta(p.version, p.fileCount, p.bytes)}</Item.Description>
                {#if p.description}<Item.Description>{p.description}</Item.Description>{/if}
              </Item.Content>
              <Item.Actions>
                <Button variant="outline" size="sm" disabled={srvPacks.busy} onclick={() => downloadServerPack(p)}><DownloadIcon data-icon="inline-start" />{PACKS_SERVER.download}</Button>
                <Button variant="ghost" size="sm" onclick={() => deleteServerPack(p)}>{PACKS_SERVER.delete}</Button>
              </Item.Actions>
            </Item.Root>
          {/each}
        </Item.Group>
      {/if}
    {:else}
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy === 'import'} onclick={importPack}><DownloadIcon data-icon="inline-start" />Import pack (.bwpack)</Button>
        <Button variant="outline" onclick={openAdd}><PlusIcon data-icon="inline-start" />Watermark wieħed</Button>
        <Button variant="outline" onclick={openBulk}><PlusIcon data-icon="inline-start" />Ħafna f'daqqa</Button>
      </div>
      {#if !marks.packs.length}
        <Empty.Root><Empty.Header><Empty.Title>L-ebda pack installat għadu.</Empty.Title><Empty.Description>{WM.empty_list}</Empty.Description></Empty.Header></Empty.Root>
      {:else}
        <Item.Group class="gap-2">
          {#each marks.packs as p (p.id)}
            <Item.Root variant="outline">
              <Item.Content>
                <Item.Title>{p.name}</Item.Title>
                <Item.Description>{WM.meta(p.version, p.watermarks.length)}</Item.Description>
              </Item.Content>
              <Item.Actions>
                <Button variant="outline" size="sm" disabled={busy === p.id} onclick={() => exportPack(p)}>Export</Button>
                <Button variant="ghost" size="sm" onclick={() => deletePack(p)}>Ħassar</Button>
              </Item.Actions>
              {#if p.watermarks.length}
                <Item.Footer class="flex-col items-stretch gap-0">
                  {#each p.watermarks as w (w.id)}
                    <div class="flex items-center gap-2 border-t py-1">
                      <span class="min-w-0 flex-1 truncate">{w.name}</span>
                      <span class="text-muted-foreground text-xs">{[w.portrait && WM.portrait, w.landscape && WM.landscape].filter(Boolean).join(' · ')}</span>
                      <Button variant="ghost" size="icon-sm" aria-label="Neħħi {w.name}" title="Neħħi" onclick={() => removeMark(p, w)}><XIcon /></Button>
                    </div>
                  {/each}
                </Item.Footer>
              {/if}
            </Item.Root>
          {/each}
        </Item.Group>
      {/if}
    {/if}
    </div>
  </Modal>
{:else if mode === 'add'}
  <Modal sc title="Żid watermark" width={500} onclose={() => (mode = 'list')}>
    <Field.Group>
      <Field.Field>
        <Field.Label for="wa-pack">Pack</Field.Label>
        <NativeSelect.Root id="wa-pack" class="w-full" bind:value={add.pack}>
          {#each marks.packs as p}<NativeSelect.Option value={p.id}>{p.name}</NativeSelect.Option>{/each}
          <NativeSelect.Option value={NEW}>{WM.new_pack_opt}</NativeSelect.Option>
        </NativeSelect.Root>
      </Field.Field>
      {#if add.pack === NEW}<Field.Field><Field.Label for="wa-np">Isem tal-pack il-ġdid</Field.Label><Input id="wa-np" bind:value={add.newPack} /></Field.Field>{/if}
      <Field.Field><Field.Label for="wa-name">Isem tal-fotografu/a</Field.Label><Input id="wa-name" bind:value={add.name} maxlength="80" /></Field.Field>
      <div class="grid grid-cols-2 gap-3">
        <Field.Field><Field.Title>Portrait (PNG)</Field.Title><Button variant="outline" onclick={() => pickPng('portrait')}><span class="truncate">{add.portrait ? wmBaseName(add.portrait) : 'Agħżel…'}</span></Button></Field.Field>
        <Field.Field><Field.Title>Landscape (PNG)</Field.Title><Button variant="outline" onclick={() => pickPng('landscape')}><span class="truncate">{add.landscape ? wmBaseName(add.landscape) : 'Agħżel…'}</span></Button></Field.Field>
      </div>
      <Field.Description>Tal-inqas waħda. Jekk tagħżel waħda biss, tintuża għal kull ritratt. Kull PNG irid ikollu sfond trasparenti u proporzjon <strong>3:2</strong> (portrait: 2:3, eż. 6000×4000); inkella ma jiġix miżjud.</Field.Description>
    </Field.Group>
    {#snippet footer()}
      <Button variant="outline" onclick={() => (mode = 'list')}>Lura</Button>
      <Button disabled={busy === 'add'} onclick={saveAdd}>Żid</Button>
    {/snippet}
  </Modal>
{:else}
  <Modal sc title="Żid ħafna watermarks" width={680} onclose={() => { if (!busy) mode = 'list'; }}>
    <Field.Group>
      <Field.Description>Agħżel il-PNGs kollha f'daqqa. Il-files jingħaqdu skont l-isem (eż. <span class="font-mono">Ganni-portrait.png</span> u <span class="font-mono">Ganni-landscape.png</span>). Kull PNG irid ikollu sfond trasparenti u proporzjon 3:2 / 2:3.</Field.Description>
      <div class="grid grid-cols-2 gap-3">
        <Field.Field>
          <Field.Label for="wb-pack">Fil-pack</Field.Label>
          <NativeSelect.Root id="wb-pack" class="w-full" bind:value={bulk.pack} disabled={!!busy}>
            {#each marks.packs as p}<NativeSelect.Option value={p.id}>{p.name}</NativeSelect.Option>{/each}
            <NativeSelect.Option value={NEW}>{WM.new_pack_opt}</NativeSelect.Option>
          </NativeSelect.Root>
        </Field.Field>
        {#if bulk.pack === NEW}<Field.Field><Field.Label for="wb-np">Isem tal-pack il-ġdid</Field.Label><Input id="wb-np" bind:value={bulk.newPack} disabled={!!busy} /></Field.Field>{/if}
      </div>
      <Button variant="outline" disabled={!!busy} onclick={pickBulk}><ImageIcon data-icon="inline-start" />Agħżel il-PNGs…</Button>
      {#if bulk.rows.length}
        <div class="flex max-h-[300px] flex-col gap-2 overflow-auto p-0.5">
          {#each bulk.rows as r, i}
            <div class="grid grid-cols-[minmax(0,1fr)_auto_auto_minmax(0,1fr)_auto] items-center gap-2">
              <Input bind:value={r.name} maxlength="80" aria-label="Isem tal-fotografu/a" disabled={!!busy || r.state === 'ok'} />
              <Badge variant={r.portrait ? 'secondary' : 'outline'} class={r.portrait ? '' : 'text-muted-foreground line-through'}>portrait</Badge>
              <Badge variant={r.landscape ? 'secondary' : 'outline'} class={r.landscape ? '' : 'text-muted-foreground line-through'}>landscape</Badge>
              <span class="text-xs {r.state === 'error' ? 'text-destructive' : 'text-muted-foreground'}">{r.state === 'ok' ? 'Miżjud' : r.state === 'error' ? r.error : r.notes.join(' · ')}</span>
              <Button variant="ghost" size="icon-sm" aria-label="Neħħi {r.name}" disabled={!!busy} onclick={() => bulk.rows.splice(i, 1)}><XIcon /></Button>
            </div>
          {/each}
        </div>
      {:else}
        <p class="text-muted-foreground text-sm">Ma ntgħażel l-ebda file għadu.</p>
      {/if}
      <Field.Field orientation="horizontal">
        <Checkbox id="wb-export" bind:checked={bulk.exportAfter} />
        <Field.Label for="wb-export" class="font-normal">Export il-pack wara (biex taqsmu ma' oħrajn)</Field.Label>
      </Field.Field>
    </Field.Group>
    {#snippet footer()}
      <Button variant="outline" disabled={!!busy} onclick={() => (mode = 'list')}>Lura</Button>
      <Button disabled={!!busy || !todo.length} onclick={runBulk}>{todo.length ? `Żid ${todo.length} ${todo.length === 1 ? 'watermark' : 'watermarks'}` : 'Żid'}</Button>
    {/snippet}
  </Modal>
{/if}
