<script>
  // Ritratti album cover editor: opens in the culling grid's right pane (like the loupe). A square 1080 × 1080 canvas with
  // the photo (with its own Dawl / Sħana / Kuntrast) under the fixed PNG overlay, and the title and date on top. Drag to
  // move the photo, wheel / pinch / the slider to zoom. Preview and JPEG both come from cover-draw.js. Pure rules: cover.js.
  import { untrack } from 'svelte';
  import { invoke, saveDialog, fileSrc, baseName } from '../../lib/tauri.js';
  import { app, toast } from '../../lib/app.svelte.js';
  import { eventsFor } from '../kalendarju/calendar.svelte.js';
  import { initialPhoto, clampPhoto, panPhoto, zoomPhotoAt, resolutionLevel } from '../../postmaker/model.js';
  import { COVER_SIZE, defaultCover, dayFromTaken, nextCoverName } from './cover.js';
  import { drawCover, loadCoverFonts } from './cover-draw.js';
  import { album, overlayImage } from './album.svelte.js';

  /** item: the scanned photo; look: { k, warm, contrast }; saved: the folder's cover setting (or null); folder: the photo folder;
   *  output: the run's output folder ('' when none); onsave(cover): remember the setting; onclose(): back to the grid / loupe. */
  let { item, look, saved, folder, output = '', onsave, onclose } = $props();
  const S = COVER_SIZE;

  let canvas = $state();
  let photo = $state.raw(null);   // { bitmap, w, h }
  let st = $state(initialPhoto(S, S));
  let overlay = $state.raw(null);
  let title = $state('');
  let date = $state('');
  let choices = $state([]);
  let choiceKey = $state('');
  let ready = $state(false);
  let dragging = $state(false);
  let busy = $state(false);

  const level = $derived(photo ? resolutionLevel(photo.w, photo.h, st, S, S) : 'ok');

  async function loadBitmap(src) {
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error('fetch');
      const bm = await createImageBitmap(await res.blob(), { imageOrientation: 'from-image' });
      return { bitmap: bm, w: bm.width, h: bm.height };
    } catch {
      return new Promise((ok, no) => {
        const i = new Image();
        i.onload = () => ok({ bitmap: i, w: i.naturalWidth, h: i.naturalHeight });
        i.onerror = () => no(new Error('image failed to load'));
        i.src = src;
      });
    }
  }

  // Load the 2048 px preview (enough for 1080), the overlay and the fonts; start from the saved setting or the calendar.
  $effect(() => {
    const it = item;
    let dead = false;
    untrack(async () => {
      try {
        const [file, ov] = await Promise.all([invoke('photo_preview', { path: it.path }), overlayImage(), loadCoverFonts()]);
        const p = await loadBitmap(fileSrc(file));
        if (dead) return;
        photo = p; overlay = ov;
        let events = [];
        try { events = eventsFor(app.profileId); } catch { /* unreadable calendar */ }
        const def = defaultCover({ events, day: dayFromTaken(it.taken), folder });
        choices = def.choices;
        const own = saved && saved.name === it.name;
        st = own ? clampPhoto(p.w, p.h, saved, S, S) : initialPhoto(S, S);
        if (saved) { title = saved.title; date = saved.date; } else { title = def.title; date = def.date; }
        choiceKey = choices.find((c) => c.title === title && c.date === date)?.key ?? '';
        ready = true;
      } catch (e) {
        if (dead) return;
        toast(`Ma stajtx nuri r-ritratt (${e?.message || e})`, 'error');
        onclose();
      }
    });
    return () => { dead = true; };
  });

  // Draw (at most once per frame).
  let raf = 0;
  const paint = () => { raf = 0; if (canvas && ready) drawCover(canvas.getContext('2d'), { photo: photo && { ...photo, state: st }, look, overlay, text: { title, date, style: album.style } }); };
  $effect(() => {
    void [ready, photo, st.zoom, st.cx, st.cy, look.k, look.warm, look.contrast, overlay, title, date, album.style.pos, album.style.color, album.style.size, canvas];
    if (!raf) raf = requestAnimationFrame(paint);
  });
  $effect(() => () => { if (raf) cancelAnimationFrame(raf); });

  const persist = () => { if (photo) onsave({ name: item.name, zoom: st.zoom, cx: st.cx, cy: st.cy, title, date }); };
  const setState = (s) => { st = s; persist(); };
  const pan = (dx, dy) => setState(panPhoto(photo.w, photo.h, st, dx, dy, S, S));
  const zoomTo = (z, fx = S / 2, fy = S / 2) => setState(zoomPhotoAt(photo.w, photo.h, st, z, fx, fy, S, S));
  const toFrame = (e) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) * S) / r.width, y: ((e.clientY - r.top) * S) / r.height, k: S / r.width }; };

  let drag = null;
  function down(e) {
    if (!photo || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    dragging = true;
  }
  function move(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const k = toFrame(e).k;
    pan((e.clientX - drag.x) * k, (e.clientY - drag.y) * k);
    drag.x = e.clientX; drag.y = e.clientY;
  }
  const up = (e) => { if (drag && drag.id === e.pointerId) { drag = null; dragging = false; } };
  function wheel(e) {
    if (!photo) return;
    e.preventDefault();
    const f = toFrame(e);
    zoomTo(st.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), f.x, f.y); // a pinch arrives as ctrl + wheel
  }
  function keydown(e) {
    if (!photo) return;
    const step = e.shiftKey ? 24 : 4;
    const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (arrows[e.key]) { e.preventDefault(); pan(...arrows[e.key]); }
    else if (e.key === '+' || e.key === '=') zoomTo(st.zoom * 1.05);
    else if (e.key === '-') zoomTo(st.zoom / 1.05);
    else if (e.key === '0') setState(initialPhoto(S, S));
  }

  function chooseEvent(key) {
    choiceKey = key;
    const c = choices.find((x) => x.key === key);
    if (c) { title = c.title; date = c.date; persist(); }
  }
  const typed = () => { choiceKey = choices.find((c) => c.title === title && c.date === date)?.key ?? ''; persist(); };

  const sep = (p) => (p.includes('\\') ? '\\' : '/');
  const parentOf = (p) => p.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '') || p;

  async function save() {
    if (!photo || busy) return;
    busy = true;
    try {
      await loadCoverFonts();
      const c = document.createElement('canvas');
      c.width = S; c.height = S;
      drawCover(c.getContext('2d'), { photo: { ...photo, state: st }, look, overlay, text: { title, date, style: album.style } });
      const blob = await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('toBlob failed'))), 'image/jpeg', 0.92));
      // Into the run's output folder when it exists (the run makes it later otherwise); else a save dialog next to the photo folder.
      let existing = null;
      if (output) { try { existing = await invoke('list_media_files', { path: output }); } catch { existing = null; } }
      let path;
      if (existing) path = `${output.replace(/[\\/]+$/, '')}${sep(output)}${nextCoverName(existing)}`;
      else {
        const base = parentOf(folder);
        path = await saveDialog({ defaultPath: `${base}${sep(base)}${nextCoverName([])}`, filters: [{ name: 'JPG', extensions: ['jpg'] }] });
        if (!path) { busy = false; return; }
        if (!/\.jpe?g$/i.test(path)) path += '.jpg';
      }
      await invoke('save_post_image', new Uint8Array(await blob.arrayBuffer()), { headers: { path: encodeURIComponent(path) } });
      persist();
      toast(`L-album cover tnaqqas: ${baseName(path)}`, 'ok', { label: 'Uri fil-Finder', onClick: () => invoke('reveal_in_finder', { path }).catch(() => {}) });
    } catch (e) {
      toast(`Ma setax insejvja l-cover (${e?.message || e})`, 'error');
    }
    busy = false;
  }
</script>

<div class="cover">
  <div class="lbar">
    <button class="btn sm" type="button" onclick={onclose}>← Lura (Esc)</button>
    <strong class="truncate">Album cover</strong>
    <span class="muted small truncate" title={item.path}>{item.name}</span>
  </div>
  <div class="lbody">
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="stage" role="application" aria-label="Il-pożizzjoni tar-ritratt taħt l-overlay" tabindex="0" class:dragging
      onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onwheel={wheel} onkeydown={keydown}>
      <canvas bind:this={canvas} width={S} height={S}></canvas>
      {#if !ready}<span class="wait muted small">Qed jgħabbi…</span>{/if}
    </div>
    <aside class="side">
      {#if choices.length > 1}
        <div class="field">
          <label class="label" for="cv-ev">Avveniment</label>
          <select id="cv-ev" value={choiceKey} onchange={(e) => chooseEvent(e.currentTarget.value)}>
            {#if !choiceKey}<option value="">— bidla bil-id —</option>{/if}
            {#each choices as c (c.key)}<option value={c.key}>{c.title}</option>{/each}
          </select>
        </div>
      {/if}
      <div class="field">
        <label class="label" for="cv-title">Titlu</label>
        <input id="cv-title" type="text" maxlength="120" value={title} oninput={(e) => { title = e.currentTarget.value; typed(); }} />
      </div>
      <div class="field">
        <label class="label" for="cv-date">Data</label>
        <input id="cv-date" type="text" maxlength="60" value={date} oninput={(e) => { date = e.currentTarget.value; typed(); }} />
      </div>
      <div class="field">
        <div class="lrow"><label class="label" for="cv-zoom">Zoom</label><span class="spacer"></span><span class="mono small">{st.zoom.toFixed(2)}×</span></div>
        <input id="cv-zoom" type="range" min="1" max="4" step="0.01" value={Math.min(4, st.zoom)} disabled={!photo}
          oninput={(e) => zoomTo(+e.currentTarget.value)} />
        <div class="lrow"><button class="link small" type="button" disabled={!photo} onclick={() => setState(initialPhoto(S, S))}>Ċentra</button></div>
      </div>
      {#if level !== 'ok'}<p class="notice warn small">{level === 'bad' ? 'Ir-ritratt huwa mkabbar wisq: jidher imċajpar.' : 'Ir-ritratt huwa kemxejn mkabbar.'}</p>{/if}
      <p class="muted small">Ħu r-ritratt biex tbiddlu l-post; ir-rota jew il-pinch iżżoomja. L-overlay u l-istil tat-test (Fuq / Nofs / Isfel, kulur, daqs) jinbidlu fis-Settings → Watermarks.</p>
      <button class="btn primary" type="button" disabled={!ready || busy} onclick={save}>{busy ? 'Qed isalva…' : 'Salva l-cover'}</button>
      <p class="muted small">JPG 1080 × 1080, f’{output ? 'folder tar-riżultat' : 'post li tagħżel'}.</p>
    </aside>
  </div>
</div>

<style>
  .cover { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; }
  .lbar { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .lbody { flex: 1; min-height: 0; display: flex; gap: 14px; }
  .stage { position: relative; flex: 1; min-width: 0; min-height: 0; background: var(--stage); border-radius: 10px; overflow: hidden; display: grid; place-items: center; container-type: size; cursor: grab; outline: none; touch-action: none; }
  .stage.dragging { cursor: grabbing; }
  .stage:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
  canvas { width: min(100cqw, 100cqh); height: min(100cqw, 100cqh); display: block; }
  .wait { position: absolute; }
  .side { width: 250px; flex-shrink: 0; display: flex; flex-direction: column; gap: 14px; overflow: auto; }
  .lrow { display: flex; align-items: center; gap: 8px; }
  input[type="range"] { width: 100%; accent-color: var(--accent); }
  .field input[type="text"], .field select { width: 100%; }
</style>
