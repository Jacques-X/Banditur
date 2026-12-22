<script>
  // Posts → make a "repetitive" post (Awguri, Kondoljanzi…) from a template:
  // drop in a portrait, move/zoom it behind the overlay, type the name, export
  // The projects/batch panel is WorkPanel.svelte; it drives
  // this screen through the `maker` callbacks below.
  import { onMount, flushSync, tick } from 'svelte';
  import {
    MAX_ZOOM, normalizeZone, normalizeTemplate, fileSlug,
    initialPhoto, clampPhoto, panPhoto, zoomPhotoAt, resolutionLevel,
  } from '../../postmaker/model.js';
  import { drawPost, loadFonts } from '../../postmaker/render.js';
  import { overlaySource, photoSource, sourceState } from '../../postmaker/draft.js';
  import { ensureFonts } from '../../subtitles/preview.js';
  import { invoke, saveDialog, openDialog, fileSrc, baseName, allowFolder } from '../../lib/tauri.js';
  import { toast, confirm, ls } from '../../lib/app.svelte.js';
  import { PM as S } from '../../strings.js';
  import TemplateEditor from './TemplateEditor.svelte';
  import WorkPanel from './WorkPanel.svelte';
  import './stage.css';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Slider } from '$lib/components/ui/slider/index.js';
  import { Toggle } from '$lib/components/ui/toggle/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import * as Tabs from '$lib/components/ui/tabs/index.js';

  /** ontoast(message, type) logs exports. */
  let { ontoast = toast } = $props();

  const LAST_TEMPLATE_KEY = 'banditur_pm_template';
  const loadImage = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('image failed to load')); i.src = src; });

  let templates = $state.raw([]);
  let current = $state.raw(null);         // the selected template
  const overlays = new Map();             // template id → overlay image
  let overlayTick = $state(0);            // bumps when an overlay finishes loading
  // The overlay revision an opened draft was made with ({ tid, img, url }): drawn instead of the
  // template's current overlay for that template only, until another template is chosen or the
  // template is edited, so editing a template never changes an existing draft.
  let pinned = null;
  let epoch = 0;                          // bumps whenever the overlay in use may have changed
  const overlayOf = id => (pinned?.tid === id ? pinned.img : overlays.get(id) || null);
  let photo = $state.raw(null);           // { bitmap, w, h, path, name, state }
  let texts = $state({});                 // zone id → typed text
  let hideOverlay = $state(false);
  let editing = $state.raw(undefined);    // undefined = make screen; null = new template; else template
  let report = $state.raw({});            // drawPost's fit report per zone
  let dropping = $state(false);
  let dragging = $state(false);
  let loaded = false;

  let root = $state(), stage = $state(), canvas = $state(), fileInput = $state();
  let panel = $state();          // WorkPanel: projects, packs, batch
  let busy = $state(false);      // a batch is being reviewed or produced

  const W = $derived(current?.width || 1080);
  const H = $derived(current?.height || 1350);

  // ── Drawing ────────────────────────────────────────────────────────────────
  function draw() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!current) { ctx.clearRect(0, 0, W, H); report = {}; return; }
    overlayTick;
    report = drawPost(ctx, {
      photo, overlay: overlayOf(current.id), template: current, texts: $state.snapshot(texts),
      showOverlay: !hideOverlay, ghost: true, guides: true,
    });
  }
  $effect(draw);

  const level = $derived(photo ? resolutionLevel(photo.w, photo.h, photo.state, W, H) : 'ok');
  const tooLong = $derived(current ? current.zones.filter(z => (texts[z.id] || '').trim() && report[z.id] && !report[z.id].fits) : []);
  const reason = $derived(
    !current ? '' : !photo ? S.needPhoto : !(texts[current.zones[0].id] || '').trim() ? S.needText(current.zones[0].label) : '',
  );

  // ── Templates ──────────────────────────────────────────────────────────────
  function setCurrent(tpl) {
    current = tpl;
    if (photo) photo = { ...photo, state: clampPhoto(photo.w, photo.h, photo.state, tpl?.width || 1080, tpl?.height || 1350) };
  }

  async function reload(selectId) {
    try {
      templates = (await invoke('list_post_templates')).map(normalizeTemplate).filter(Boolean);
    } catch (err) {
      templates = [];
      toast(`${S.loadFail} (${err})`, 'error');
    }
    loaded = true;
    const want = selectId || current?.id || ls.get(LAST_TEMPLATE_KEY);
    await select(templates.find(t => t.id === want) || templates[0] || null);
  }

  async function overlayFor(tpl) {
    if (!tpl) return null;
    if (pinned?.tid === tpl.id) return pinned.img;
    if (overlays.has(tpl.id)) return overlays.get(tpl.id);
    try {
      const img = await loadImage(await invoke('get_post_template_overlay', { id: tpl.id }));
      overlays.set(tpl.id, img);
      overlayTick++;
      return img;
    } catch (err) {
      toast(`${S.overlayLoadFail} (${err})`, 'error');
      return null;
    }
  }

  async function select(tpl) {
    if (pinned && pinned.tid !== tpl?.id) pinned = null;
    epoch++;
    setCurrent(tpl);
    texts = {};
    if (tpl) ls.set(LAST_TEMPLATE_KEY, tpl.id);
    if (tpl) await Promise.all([overlayFor(tpl), loadFonts(tpl.zones.map(z => z.font))]);
    overlayTick++;
  }

  /** Returns true when the template was deleted. */
  async function removeTemplate() {
    if (!current || !await confirm(S.deleteConfirm(current.name), { yes: S.remove, no: S.keep, danger: true })) return false;
    try {
      const id = current.id;
      await invoke('delete_post_template', { id });
      overlays.delete(id);
      if (pinned?.tid === id) pinned = null;
      epoch++;
      current = null;
      toast(S.deleted, 'ok');
      await reload();
      return true;
    } catch (err) {
      toast(`${S.saveFail} (${err})`, 'error');
      return false;
    }
  }

  async function closeEditor(savedId) {
    editing = undefined;
    if (savedId) { overlays.delete(savedId); if (pinned?.tid === savedId) pinned = null; epoch++; await reload(savedId); }
  }

  // ── Photo: load, pan, zoom ─────────────────────────────────────────────────
  let photoRequest = 0;
  function clearPhoto() {
    photoRequest++;
    const old = photo;
    photo = null;
    old?.bitmap.close();
  }
  async function loadPhoto(input, { required = false } = {}) {
    if (!input) return;
    const request = ++photoRequest;
    try {
      let file = input;
      if (typeof input === 'string') {
        await allowFolder(input);
        const response = await fetch(fileSrc(input));
        if (!response.ok) throw new Error('image failed to load');
        const blob = await response.blob();
        file = new File([blob], baseName(input), { type: blob.type });
        file.sourcePath = input;
      }
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (request !== photoRequest) { bitmap.close(); if (required) throw new Error('Photo load superseded'); return; }
      const old = photo;
      photo = { bitmap, w: bitmap.width, h: bitmap.height, path: file.sourcePath || '', name: file.name || 'Ritratt', state: initialPhoto(W, H) };
      old?.bitmap.close();
      await tick();
      stage?.focus();
      panel?.autosave();
    } catch (e) {
      if (request === photoRequest) clearPhoto();
      if (required) throw e;
      toast(S.badImage, 'warn');
    }
  }
  async function pickPhoto() {
    try {
      const path = await openDialog({ filters: [{ name: 'Ritratti', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
      if (!path) return;
      await allowFolder(path);
      const blob = await (await fetch(fileSrc(path))).blob();
      const file = new File([blob], baseName(path));
      file.sourcePath = path;
      await loadPhoto(file);
    } catch (e) {
      toast(String(e), 'error');
    }
  }

  const setState = st => { photo = { ...photo, state: st }; };
  const pan = (dx, dy) => setState(panPhoto(photo.w, photo.h, photo.state, dx, dy, W, H));
  const zoomTo = (z, fx = W / 2, fy = H / 2) => setState(zoomPhotoAt(photo.w, photo.h, photo.state, z, fx, fy, W, H));
  const toFrame = e => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height, k: W / r.width };
  };

  let drag = null;
  function down(e) {
    if (!photo || e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    dragging = true;
  }
  function move(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const k = toFrame(e).k;
    pan((e.clientX - drag.x) * k, (e.clientY - drag.y) * k);
    drag.x = e.clientX; drag.y = e.clientY;
  }
  const up = e => { if (drag && drag.id === e.pointerId) { drag = null; dragging = false; } };
  function wheel(e) {
    if (!photo) return;
    e.preventDefault();
    const f = toFrame(e);
    const rate = e.ctrlKey ? 0.01 : 0.0015;   // pinch gestures arrive as ctrl+wheel
    zoomTo(photo.state.zoom * Math.exp(-e.deltaY * rate), f.x, f.y);
  }
  // Arrows pan (Shift = faster), +/− zoom, 0 resets; hold H to see the photo alone.
  function keydown(e) {
    if (!photo) return;
    const step = e.shiftKey ? 24 : 4;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (arrows[e.key]) { e.preventDefault(); pan(...arrows[e.key]); }
    else if (e.key === '+' || e.key === '=') zoomTo(photo.state.zoom * 1.05);
    else if (e.key === '-') zoomTo(photo.state.zoom / 1.05);
    else if (e.key === '0') setState(initialPhoto(W, H));
    else if ((e.key === 'h' || e.key === 'H') && !e.repeat) hideOverlay = true;
  }
  function keyup(e) { if ((e.key === 'h' || e.key === 'H') && hideOverlay) hideOverlay = false; }
  function drop(e) {
    e.preventDefault();
    dropping = false;
    const f = [...e.dataTransfer.files].find(x => x.type.startsWith('image/'));
    if (f) loadPhoto(f); else toast(S.badImage, 'warn');
  }

  // ── Export and hand-off ────────────────────────────────────────────────────
  async function renderBlob() {
    await loadFonts(current.zones.map(z => z.font));
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    drawPost(c.getContext('2d'), {
      photo, overlay: overlayOf(current.id), template: current, texts: $state.snapshot(texts), showOverlay: true, ghost: false,
    });
    return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('toBlob failed'))), 'image/jpeg', 0.93));
  }
  const baseFileName = () => `${fileSlug(current.name) || 'post'}-${fileSlug(texts[current.zones[0].id]) || 'isem'}`;

  async function exportImage() {
    if (reason) return;
    try {
      const blob = await renderBlob();
      let path = await saveDialog({ defaultPath: `${baseFileName()}.jpg`, filters: [{ name: 'JPG', extensions: ['jpg'] }] });
      if (!path) return;
      if (!/\.jpe?g$/i.test(path)) path += '.jpg';
      await invoke('save_post_image', new Uint8Array(await blob.arrayBuffer()), { headers: { path: encodeURIComponent(path) } });
      await panel.complete();
      ontoast(S.exported(baseName(path)), 'ok');
    } catch (err) {
      toast(`${S.exportFail} (${err})`, 'error');
    }
  }
  // ── What the projects / batch panel may do with this screen ────────────────
  const maker = {
    state: () => ({ current, photo, texts: $state.snapshot(texts), templates, frameW: W, frameH: H }),
    loadPhoto, renderBlob, reload, overlayFor,
    newProject: () => { clearPhoto(); texts = {}; pinned = null; epoch++; },
    /** The data URL of the overlay revision an opened draft carries (empty: the template's own). */
    pinnedOverlay: id => (pinned?.tid === id ? pinned.url : ''),
    overlayEpoch: () => epoch,
    restore: async p => {
      clearPhoto();
      pinned = null;
      const tpl = normalizeTemplate(p.data.template);
      if (!tpl) throw new Error('Template mhux valida.');
      await select(tpl);
      // The overlay revision the draft was made with: its pinned file (or an old inline copy).
      const from = overlaySource(p.data);
      if (from !== 'template') {
        try {
          const url = from === 'pinned' ? await invoke('read_project_asset', { id: p.id, file: p.data.overlayRef.file }) : p.data.overlay;
          pinned = { tid: tpl.id, img: await loadImage(url), url };
          overlayTick++;
        } catch { toast(S.draftOverlayLost, 'warn'); }
      }
      texts = p.data.texts || {};
      const where = photoSource(p);
      if (where === 'file') {
        // A reference to a file on disk: verified before it is used.
        let fp = null;
        try { fp = await invoke('file_fingerprint', { path: p.mediaPath }); } catch { /* gone */ }
        const state = sourceState(p.data.photoSource, fp);
        if (state === 'missing') toast(S.draftPhotoGone, 'warn');
        else {
          if (state === 'changed') toast(S.draftPhotoChanged, 'warn');
          await allowFolder(p.mediaPath);
          const file = await (await fetch(fileSrc(p.mediaPath))).blob();
          file.sourcePath = p.mediaPath;
          await loadPhoto(file);
        }
      } else if (where === 'asset') {
        try { await loadPhoto(await (await fetch(await invoke('read_project_asset', { id: p.id, file: p.data.photoAsset.file }))).blob()); }
        catch { toast(S.draftPhotoCopyLost, 'warn'); }
      } else if (where === 'inline') await loadPhoto(await (await fetch(p.data.photo)).blob());
      if (photo && p.data.placement) setState(clampPhoto(photo.w, photo.h, p.data.placement, W, H));
    },
    setFormat: height => {
      if (!current) return;
      const old = current.height || 1350;
      setCurrent({ ...current, width: 1080, height, zones: current.zones.map(z => normalizeZone({ ...z, y: z.y * height / old, h: z.h * height / old }, 0, 1080, height)) });
    },
    setBatch: async (file, name, placement) => {
      await loadPhoto(file, { required: true });
      texts = Object.fromEntries(current.zones.map((z, i) => [z.id, i ? '' : name]));
      if (placement && photo) setState(clampPhoto(photo.w, photo.h, placement, W, H));
      flushSync();   // draw now, so the fit report is for this row
      return report;
    },
  };

  onMount(() => { ensureFonts(); return clearPhoto; });

  /** Called each time the Posts tab is shown. */
  export async function show() {
    if (!loaded) { await reload(); await panel.resume(); }
    else { await panel.refreshBrand(); draw(); }
  }
  /** Open a saved Posts project (from Home). */
  export const open = p => panel.open(p);
</script>

<!-- Any typing on this screen (names, panel fields) autosaves the project, as before. -->
<div class="mx-auto w-full max-w-[1180px]" bind:this={root} oninput={() => panel?.autosave()}>
  <div hidden={editing !== undefined}>
    <div class="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-6 max-[900px]:grid-cols-1">
      <div class="col-span-full flex flex-wrap items-center gap-4">
        <h1 class="text-xl font-semibold tracking-tight" title="Awguri, kondoljanzi u posts oħra li jirrepetu: template + ritratt + isem.">Posts</h1>
        <Tabs.Root value={current?.id ?? ''} onValueChange={(id) => { const t = templates.find((x) => x.id === id); if (t && t.id !== current?.id) select(t); }}>
          <Tabs.List aria-label={S.templates} class="h-auto flex-wrap">
            {#each templates as t (t.id)}<Tabs.Trigger value={t.id} disabled={busy}>{t.name}</Tabs.Trigger>{/each}
          </Tabs.List>
        </Tabs.Root>
        <Button variant="outline" size="sm" class="border-dashed" disabled={busy} onclick={() => (editing = null)}>{S.newTemplate}</Button>
      </div>

      <div class="flex min-w-0 flex-col items-center justify-center gap-3">
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div class="pm-stage" id="pm-stage" tabindex="0" role="application" aria-label={S.stageLabel}
             class:pm-stage-none={!current} class:is-dragging={dragging} bind:this={stage} inert={busy}
             onpointerdown={down} onpointermove={move} onpointerup={e => { up(e); panel?.placementChanged(); }} onpointercancel={up}
             onwheel={e => { wheel(e); panel?.placementChanged(); }}
             onkeydown={e => { const before = photo?.state; keydown(e); if (photo?.state !== before) panel?.placementChanged(); }} onkeyup={keyup}
             ondragover={e => { e.preventDefault(); dropping = true; }} ondragleave={() => (dropping = false)} ondrop={drop}>
          <canvas bind:this={canvas} width={W} height={H} style:aspect-ratio="{W}/{H}"></canvas>
          <div class="pm-drop" hidden={!dropping}>{S.dropHint}</div>
        </div>
      </div>

      <aside class="flex min-w-0 flex-col gap-4 p-0.5">
        {#if !current}
          <Card.Root>
            <Card.Content>
              <Empty.Root class="p-0">
                <Empty.Header><Empty.Title>{S.emptyTitle}</Empty.Title><Empty.Description>{S.emptyBody}</Empty.Description></Empty.Header>
                <Empty.Content><Button disabled={busy} onclick={() => (editing = null)}>{S.newTemplate}</Button></Empty.Content>
              </Empty.Root>
            </Card.Content>
          </Card.Root>
        {:else}
          <div id="pm-controls" class="flex flex-col gap-4">
            <Card.Root class="shrink-0">
              <Card.Header><Card.Title>1 · {S.photo}</Card.Title></Card.Header>
              <Card.Content>
                <Field.Group class="gap-3">
                  <div class="flex min-w-0 items-center gap-3">
                    <Button variant="outline" size="sm" disabled={busy} onclick={pickPhoto}>{photo ? S.changePhoto : S.pickPhoto}</Button>
                    <span class="text-muted-foreground min-w-0 flex-1 truncate text-xs">{photo?.name || ''}</span>
                  </div>
                  <Field.Field>
                    <div class="flex items-center gap-2"><Field.Title>{S.zoom}</Field.Title><span class="flex-1"></span><span class="text-muted-foreground font-mono text-xs">{Math.round((photo?.state.zoom || 1) * 100)}%</span></div>
                    <Slider type="single" min={100} max={MAX_ZOOM * 100} step={1} disabled={!photo || busy} aria-label={S.zoom}
                      value={Math.round((photo?.state.zoom || 1) * 100)} onValueChange={(v) => { if (photo) { zoomTo(v / 100); panel?.placementChanged(); } }} />
                  </Field.Field>
                  <div class="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" disabled={!photo || busy} onclick={() => { setState(initialPhoto(W, H)); panel?.placementChanged(); }}>{S.reset}</Button>
                    <Toggle variant="outline" size="sm" id="pm-hide" disabled={busy} bind:pressed={hideOverlay}>{S.hideOverlay}</Toggle>
                  </div>
                  <Field.Description>{S.photoHint}</Field.Description>
                  {#if level !== 'ok'}<Alert.Root variant={level === 'bad' ? 'destructive' : 'default'}><Alert.Description>{level === 'bad' ? S.lowResBad : S.lowResSoft}</Alert.Description></Alert.Root>{/if}
                </Field.Group>
              </Card.Content>
            </Card.Root>
            <Card.Root class="shrink-0">
              <Card.Header><Card.Title>2 · {S.text}</Card.Title></Card.Header>
              <Card.Content>
                <Field.Group class="gap-3" id="pm-fields">
                  {#each current.zones as z, i (z.id)}
                    <Field.Field>
                      <Field.Label for="pm-text-{i}">{z.label}{#if i}<span class="text-muted-foreground font-normal">({S.optional})</span>{/if}</Field.Label>
                      <Input id="pm-text-{i}" autocomplete="off" disabled={busy} placeholder={z.sample || z.label} bind:value={texts[z.id]} />
                    </Field.Field>
                  {/each}
                  {#if tooLong.length}<Alert.Root variant="destructive"><Alert.Description>{tooLong.map(z => S.tooLong(z.label)).join(' ')}</Alert.Description></Alert.Root>{/if}
                </Field.Group>
              </Card.Content>
            </Card.Root>
            <div title={reason}><Button size="lg" class="w-full" disabled={!!reason || busy} title={reason || undefined} onclick={exportImage}>{S.exportBtn}</Button></div>
            <div><Button variant="link" size="sm" class="h-auto px-0" disabled={busy} onclick={() => (editing = current)}>{S.edit}</Button></div>
          </div>
        {/if}
        <WorkPanel bind:this={panel} bind:busy {maker} />
      </aside>
      <input type="file" id="pm-file" accept="image/*" hidden bind:this={fileInput} onchange={e => { loadPhoto(e.currentTarget.files[0]); e.currentTarget.value = ''; }} />
    </div>
  </div>

  {#if editing !== undefined}
    {#await overlayFor(editing) then overlay}
      <TemplateEditor tpl={editing} overlay={editing ? overlay : null} {templates} onclose={closeEditor} onremove={async () => { if (await removeTemplate()) editing = undefined; }} />
    {/await}
  {/if}
</div>
