<script>
  // Posts → template editor: pick the overlay PNG and place / style the one or
  // two text boxes on the canvas. Same drawPost() as the make screen and export.
  import { onMount } from 'svelte';
  import { MAX_ZONES, ALIGNS, VALIGNS, CASES, newZone, normalizeZone, normalizeTemplate, makeId } from '../../postmaker/model.js';
  import { drawPost, loadFonts } from '../../postmaker/render.js';
  import { FONTS } from '../../subtitles/styles.js';
  import { invoke, openDialog, fileSrc, baseName, allowFolder } from '../../lib/tauri.js';
  import { toast } from '../../lib/app.svelte.js';
  import { PM as S } from '../../strings.js';
  import './stage.css';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import * as Tabs from '$lib/components/ui/tabs/index.js';

  /** tpl: the template to edit, or null for a new one. onclose(savedId?) */
  let { tpl, overlay = null, templates, onclose, onremove = null } = $props();

  const fontOptions = FONTS.filter(f => f.bundled).map(f => [f.family, f.family.replace('Montserrat', '').trim() || 'Regular']);
  const NUMBERS = [['minSize', 8, 400, 1], ['maxSize', 8, 400, 1], ['maxLines', 1, 4, 1], ['lineHeight', 0.8, 2, 0.02]];

  // svelte-ignore state_referenced_locally
  const isNew = !tpl;
  // svelte-ignore state_referenced_locally
  let draft = $state(tpl ? JSON.parse(JSON.stringify(tpl)) : { version: 1, id: '', name: '', zones: [newZone({ id: 'isem' })] });
  let sel = $state(0);
  // svelte-ignore state_referenced_locally
  let overlayImg = $state.raw(overlay);
  let overlayPath = $state(null);
  // svelte-ignore state_referenced_locally
  let overlayName = $state(tpl ? S.overlayOk : S.overlayNone);
  let canvas = $state();
  let fontsReady = $state(false);

  const W = $derived(draft.width || 1080);
  const H = $derived(draft.height || 1350);
  const zone = $derived(draft.zones[sel]);

  onMount(async () => { await loadFonts(FONTS.filter(f => f.bundled).map(f => f.family)); fontsReady = true; });

  $effect(() => {
    if (!canvas || !fontsReady) return;
    const snapshot = $state.snapshot(draft);
    drawPost(canvas.getContext('2d'), {
      photo: null, overlay: overlayImg, template: snapshot,
      texts: Object.fromEntries(snapshot.zones.map(z => [z.id, z.sample])), showOverlay: true, ghost: false,
    });
  });

  function setField(key, raw) {
    draft.zones[sel] = normalizeZone({ ...$state.snapshot(draft.zones[sel]), [key]: raw }, sel, W, H);
  }
  function addZone() {
    draft.zones.push(newZone({ id: `z${Date.now() % 100000}`, label: S.zoneDefault2, y: 960, h: 110, maxSize: 56, sample: '' }));
    sel = draft.zones.length - 1;
  }
  function removeZone() { draft.zones.splice(sel, 1); sel = 0; }

  async function pickOverlay() {
    const path = await openDialog({ multiple: false, filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (!path || Array.isArray(path)) return;
    await allowFolder(path);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = fileSrc(path); });
      if (img.naturalWidth !== W || img.naturalHeight !== H) { toast(S.overlayBadSize(img.naturalWidth, img.naturalHeight), 'warn'); return; }
      overlayPath = path;
      overlayImg = img;
      overlayName = baseName(path);
    } catch {
      toast(S.overlayBad, 'warn');
    }
  }

  async function save() {
    if (!draft.name.trim()) return toast(S.needTemplateName, 'warn');
    if (!overlayImg) return toast(S.needOverlay, 'warn');
    const d = $state.snapshot(draft);
    if (isNew) d.id = makeId(d.name, templates.map(t => t.id));
    const manifest = normalizeTemplate({ ...d, name: d.name.trim() });
    if (!manifest) return toast(S.saveFail, 'error');
    try {
      await invoke('save_post_template', { manifest, overlayPath });
      toast(S.saved, 'ok');
      onclose(manifest.id);
    } catch (err) {
      toast(`${S.saveFail} (${err})`, 'error');
    }
  }

  // Move / resize the text boxes on the canvas.
  let zdrag = null;
  function zoneDown(e, i) {
    if (e.button !== 0) return;
    sel = i;
    e.currentTarget.parentElement.setPointerCapture(e.pointerId);
    zdrag = { id: e.pointerId, i, handle: e.target.dataset.h || null, x: e.clientX, y: e.clientY };
    e.preventDefault();
  }
  function zoneMove(e) {
    if (!zdrag || zdrag.id !== e.pointerId) return;
    const r = canvas.getBoundingClientRect();
    const dx = (e.clientX - zdrag.x) * W / r.width, dy = (e.clientY - zdrag.y) * H / r.height;
    zdrag.x = e.clientX; zdrag.y = e.clientY;
    const z = { ...$state.snapshot(draft.zones[zdrag.i]) };
    const h = zdrag.handle;
    if (!h) { z.x += dx; z.y += dy; }
    else {
      if (h.includes('w')) { z.x += dx; z.w -= dx; }
      if (h.includes('e')) z.w += dx;
      if (h.includes('n')) { z.y += dy; z.h -= dy; }
      if (h.includes('s')) z.h += dy;
    }
    z.w = Math.max(40, z.w); z.h = Math.max(40, z.h);
    draft.zones[zdrag.i] = normalizeZone(z, zdrag.i, W, H);
  }
  const zoneUp = e => { if (zdrag && zdrag.id === e.pointerId) zdrag = null; };

  function keydown(e) { if (e.key === 'Escape' && !e.target.matches('select')) onclose(); }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-6 max-[900px]:grid-cols-1" onkeydown={keydown}>
  <div class="flex min-w-0 flex-col items-center justify-center gap-3">
    <div class="pm-stage pm-stage-edit">
      <canvas bind:this={canvas} width={W} height={H} style:aspect-ratio="{W}/{H}"></canvas>
      <div class="pm-zones" onpointermove={zoneMove} onpointerup={zoneUp} onpointercancel={zoneUp}>
        {#each draft.zones as z, i (z.id)}
          <div class="pm-zone" data-sel={i === sel} onpointerdown={e => zoneDown(e, i)}
               style="left:{z.x / W * 100}%;top:{z.y / H * 100}%;width:{z.w / W * 100}%;height:{z.h / H * 100}%">
            <span class="pm-zone-tag">{z.label || i + 1}</span>
            {#each ['nw', 'ne', 'sw', 'se'] as h}<i class="pm-handle pm-h-{h}" data-h={h}></i>{/each}
          </div>
        {/each}
      </div>
    </div>
    <p class="text-muted-foreground text-xs">{S.zoneHint}</p>
  </div>

  <aside class="flex min-w-0 flex-col gap-4 p-0.5">
    <Card.Root class="shrink-0">
      <Card.Header><Card.Title>{isNew ? S.newTemplateTitle : S.editTemplateTitle}</Card.Title></Card.Header>
      <Card.Content>
        <Field.Group class="gap-3">
          <Field.Field><Field.Label for="pm-t-name">{S.templateName}</Field.Label>
            <Input id="pm-t-name" maxlength="60" bind:value={draft.name} placeholder="Awguri" autocomplete="off" /></Field.Field>
          <Field.Field><Field.Title>{S.overlayFile}</Field.Title>
            <div class="flex min-w-0 items-center gap-3"><Button variant="outline" size="sm" onclick={pickOverlay}>{S.pickOverlay}</Button>
              <span class="text-muted-foreground min-w-0 flex-1 truncate text-xs">{overlayName}</span></div></Field.Field>
        </Field.Group>
      </Card.Content>
    </Card.Root>

    <Card.Root class="shrink-0">
      <Card.Header><Card.Title>{S.zones}</Card.Title></Card.Header>
      <Card.Content>
        <Field.Group class="gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <Tabs.Root value={String(sel)} onValueChange={(v) => (sel = Number(v))}>
              <Tabs.List>
                {#each draft.zones as z, i (z.id)}<Tabs.Trigger value={String(i)}>{z.label || i + 1}</Tabs.Trigger>{/each}
              </Tabs.List>
            </Tabs.Root>
            {#if draft.zones.length < MAX_ZONES}<Button variant="outline" size="sm" class="border-dashed" onclick={addZone}>{S.addZone}</Button>{/if}
          </div>
          {#key sel}
            <Field.Field><Field.Label for="pm-z-label">{S.zoneLabel}</Field.Label>
              <Input id="pm-z-label" maxlength="40" value={zone.label} oninput={e => setField('label', e.currentTarget.value)} /></Field.Field>
            <Field.Field><Field.Label for="pm-z-sample">{S.sample}</Field.Label>
              <Input id="pm-z-sample" maxlength="80" value={zone.sample} oninput={e => setField('sample', e.currentTarget.value)} /></Field.Field>
            <div class="grid grid-cols-2 gap-3">
            <Field.Field><Field.Label for="pm-z-font">{S.font}</Field.Label>
              <NativeSelect.Root id="pm-z-font" class="w-full" value={zone.font} onchange={e => setField('font', e.currentTarget.value)}>
                {#each fontOptions as [v, l]}<NativeSelect.Option value={v}>{l}</NativeSelect.Option>{/each}
              </NativeSelect.Root></Field.Field>
            <Field.Field><Field.Label for="pm-z-color">{S.color}</Field.Label>
              <Input id="pm-z-color" type="color" class="p-1" value={zone.color} oninput={e => setField('color', e.currentTarget.value)} /></Field.Field>
            <Field.Field><Field.Label for="pm-z-align">{S.align}</Field.Label>
              <NativeSelect.Root id="pm-z-align" class="w-full" value={zone.align} onchange={e => setField('align', e.currentTarget.value)}>
                {#each ALIGNS as a}<NativeSelect.Option value={a}>{S.aligns[a]}</NativeSelect.Option>{/each}
              </NativeSelect.Root></Field.Field>
            <Field.Field><Field.Label for="pm-z-valign">{S.valign}</Field.Label>
              <NativeSelect.Root id="pm-z-valign" class="w-full" value={zone.valign} onchange={e => setField('valign', e.currentTarget.value)}>
                {#each VALIGNS as a}<NativeSelect.Option value={a}>{S.valigns[a]}</NativeSelect.Option>{/each}
              </NativeSelect.Root></Field.Field>
            <Field.Field><Field.Label for="pm-z-case">{S.letters}</Field.Label>
              <NativeSelect.Root id="pm-z-case" class="w-full" value={zone.case} onchange={e => setField('case', e.currentTarget.value)}>
                {#each CASES as a}<NativeSelect.Option value={a}>{S.cases[a]}</NativeSelect.Option>{/each}
              </NativeSelect.Root></Field.Field>
              {#each NUMBERS as [key, min, max, step]}
                <!-- Numbers apply when committed (Enter, blur, spinner), so typing isn't clamped mid-way. -->
                <Field.Field><Field.Label for="pm-z-{key}">{S[key]}</Field.Label>
                  <Input type="number" id="pm-z-{key}" {min} {max} {step} value={zone[key]} onchange={e => setField(key, e.currentTarget.value)} /></Field.Field>
              {/each}
            </div>
            <Field.Field orientation="horizontal">
              <Checkbox id="pm-z-shadow" checked={zone.shadow} onCheckedChange={(v) => setField('shadow', v)} />
              <Field.Label for="pm-z-shadow" class="font-normal">{S.shadow}</Field.Label>
            </Field.Field>
            <Field.Field>
              <Field.Title>{S.box}</Field.Title>
              <div class="grid grid-cols-4 gap-2">
                {#each ['x', 'y', 'w', 'h'] as k}
                  <Field.Field><Field.Label for="pm-z-{k}">{k}</Field.Label>
                    <Input type="number" id="pm-z-{k}" step="1" value={Math.round(zone[k])} onchange={e => setField(k, e.currentTarget.value)} /></Field.Field>
                {/each}
              </div>
            </Field.Field>
            {#if draft.zones.length > 1}<Button variant="link" size="sm" class="text-destructive h-auto w-fit! px-0" onclick={removeZone}>{S.removeZone}</Button>{/if}
          {/key}
        </Field.Group>
      </Card.Content>
    </Card.Root>

    <div class="flex gap-2">
      <Button size="lg" class="flex-1" onclick={save}>{S.saveTemplate}</Button>
      <Button size="lg" variant="outline" class="flex-1" onclick={() => onclose()}>{S.cancel}</Button>
    </div>
    {#if !isNew && onremove}<div><Button variant="link" size="sm" class="text-destructive h-auto px-0" onclick={onremove}>{S.remove} (template)</Button></div>{/if}
  </aside>
</div>
