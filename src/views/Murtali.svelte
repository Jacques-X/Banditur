<script>
  // Murtali (Video → Murtali): drop a fireworks video → the sound alone says where each display is
  // (sidecar measures, views/murtali/segments.js decides) → review them as separate items → export one
  // full 16:9 video, or a 9:16 Reel from 6-7 picked items. The clip's own sound is always kept.
  import { onMount, untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import { Slider } from '$lib/components/ui/slider/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import { Label } from '$lib/components/ui/label/index.js';
  import { Kbd } from '$lib/components/ui/kbd/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import DropZone from '../components/DropZone.svelte';
  import VideoIcon from '@lucide/svelte/icons/video';
  import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
  import UndoIcon from '@lucide/svelte/icons/undo-2';
  import RedoIcon from '@lucide/svelte/icons/redo-2';
  import PlayIcon from '@lucide/svelte/icons/play';
  import PauseIcon from '@lucide/svelte/icons/pause';
  import MinusIcon from '@lucide/svelte/icons/minus';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import { modKey, keys } from '../lib/platform.js';
  import MenuButton from '../components/MenuButton.svelte';
  import { anyModalOpen } from '../components/Modal.svelte';
  import { app, toast } from '../lib/app.svelte.js';
  import { projects, saveProject, removeProject, getProject } from '../lib/projects.svelte.js';
  import { updateStudioJob } from '../lib/studio-jobs.svelte.js';
  import { invoke, listen, openDialog, saveDialog, openPath, fileSrc, onDragDrop, isMock, baseName, notify, allowFolder } from '../lib/tauri.js';
  import { ago } from '../lib/format.js';
  import { FW, friendlyError } from '../strings.js';
  import { activity, withLight, hasLight, findSegments, redetect, DISTANCE } from './murtali/segments.js';
  import * as I from './murtali/items.js';
  import { History } from './murtali/history.js';
  import { bestN, reelItems, totalDuration, exportJob, summary, clock } from './murtali/reel.js';
  import { handoffFw } from './murtali/handoff.svelte.js';
  import Timeline from './murtali/Timeline.svelte';
  import { jumpTarget } from './murtali/timeline.js';
  import ReelStrip from './murtali/ReelStrip.svelte';
  import CropWindow from './murtali/CropWindow.svelte';

  let { active } = $props();
  const EXT = ['mp4', 'mov', 'm4v'];
  const uuid = () => crypto.randomUUID();
  const stem = (p) => baseName(p).replace(/\.[^.]+$/, '');

  // ── state ────────────────────────────────────────────────────────────────
  let phase = $state('drop');                 // drop | analysing | edit
  let project = $state.raw(null);             // { id, name, status, sources: [{ path, duration, w, h, fps, fingerprint, curves }] }
  const defaults = () => ({ sensitivity: 0.5, distance: 'medju', useLight: true, size1080: false });
  const settings = $state(defaults());
  const hist = new History(I.emptyDoc());
  let doc = $state.raw(hist.present);         // { items, reel }: always hist.present
  let selectedId = $state(null);
  let thumbs = $state.raw({});                // id → { t, file }
  let markIn = $state(null);
  let over = $state(false);
  let armed = $state('');
  let missing = $state(false);
  let lastExport = $state(null);              // { path, kind, bytes }
  let job = $state(null);                     // { kind: 'analyse' | 'full' | 'reel', pct, status }
  let reqId = null;
  let taskId = '';
  let pending = $state(null);                 // { path, existing } while analysing

  const src = $derived(project?.sources?.[0] ?? null);
  // Sound alone is fooled by wind on the microphone, so a sound counts only when a light peak came just before it.
  const soundScore = $derived(src ? activity(src.curves) : []);
  const lightOk = $derived(hasLight(src?.curves));
  const score = $derived(src ? withLight(soundScore, src.curves, { sensitivity: settings.sensitivity, distance: settings.distance, useLight: settings.useLight !== false }) : []);
  const reelObjs = $derived(reelItems(doc));
  const reelOf = $derived(Object.fromEntries(doc.reel.map((id, k) => [id, k + 1])));
  const numberOf = $derived(Object.fromEntries(doc.items.map((it, k) => [it.id, k + 1])));
  const kept = $derived(doc.items.filter((i) => i.keep !== false));
  const reelTotal = $derived(totalDuration(reelObjs));
  const selected = $derived(doc.items.find((i) => i.id === selectedId) ?? null);
  const recent = $derived(projects.items.filter((p) => p.kind === 'fireworks'));
  const busy = $derived(!!job);

  // ── video, playhead, playback ────────────────────────────────────────────
  let video = $state();
  let tl = $state();
  let t = $state(0);
  let playing = $state(false);
  let playingId = $state(null);
  let playUntil = null;
  let playAll = $state(false);
  let raf = 0;
  function loop() {
    raf = requestAnimationFrame(loop);
    if (!video) return;
    t = video.currentTime;
    if (playUntil != null && t >= playUntil - 0.03) reachedEnd();
  }
  const startLoop = () => { if (!active) { video?.pause(); return; } playing = true; cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); };
  const stopLoop = () => { playing = false; cancelAnimationFrame(raf); if (video) t = video.currentTime; };
  onMount(() => () => cancelAnimationFrame(raf));
  $effect(() => {
    if (!active) {
      video?.pause();
      stopLoop();
      playUntil = null; playAll = false; playingId = null;
    }
  });
  function seek(to) {
    if (!video) return;
    video.currentTime = Math.max(0, Math.min(src?.duration ?? to, to));
    t = video.currentTime;
  }
  function playItem(id, all = false) {
    const it = doc.items.find((i) => i.id === id);
    if (!it || !video) return;
    selectedId = id; playingId = id; playAll = all; playUntil = it.end;
    seek(it.start);
    video.play().catch(() => {});
  }
  function reachedEnd() {
    if (playAll) {
      const cur = doc.items.find((i) => i.id === playingId);
      const next = kept.find((i) => cur && i.start >= cur.end - 1e-6 && i.id !== cur.id);
      if (next) { playItem(next.id, true); return; }
    }
    video?.pause();
    playUntil = null; playAll = false; playingId = null;
  }
  function togglePlay() {
    if (!video) return;
    if (!video.paused) { video.pause(); playUntil = null; playAll = false; playingId = null; return; }
    playUntil = null; playAll = false; playingId = null;
    video.play().catch(() => {});
  }
  function playEverything() {
    if (playAll && !video?.paused) { video.pause(); playAll = false; playUntil = null; playingId = null; return; }
    if (kept[0]) playItem(kept[0].id, true);
  }
  const atPlayhead = $derived(doc.items.find((i) => t >= i.start && t <= i.end) ?? null);
  // The firework being looked at: the one under the playhead, else the selected one. R / H act on it
  // and its 9:16 window is the one shown on the preview.
  const here = $derived(atPlayhead ?? selected);
  const previewItem = $derived(here);
  const target = () => here;
  function toggleReelHere() {
    const it = target();
    if (!it) { toast(FW.noneHere, 'info'); return; }
    if (it.keep === false && !reelOf[it.id]) { toast(FW.hiddenNoReel, 'warn'); return; }
    selectedId = it.id;                       // so its 9:16 window shows on the preview for aiming
    edit((d) => I.toggleReel(d, it.id));
  }
  function toggleKeepHere() {
    const it = target();
    if (!it) { toast(FW.noneHere, 'info'); return; }
    selectedId = it.id;
    const hiding = it.keep !== false;
    // a firework hidden from the full video leaves the Reel too
    edit((d) => { const n = I.toggleKeep(d, it.id); return hiding && n.reel.includes(it.id) ? I.toggleReel(n, it.id) : n; });
  }

  // stage: the video's own aspect ratio, as large as the box allows (the 9:16 window is positioned in percent of it)
  let boxW = $state(0), boxH = $state(0);
  const stage = $derived.by(() => {
    const ar = (src?.w || 16) / (src?.h || 9);
    let w = boxW, h = w / ar;
    if (h > boxH) { h = boxH; w = h * ar; }
    return { w: Math.max(0, Math.floor(w)), h: Math.max(0, Math.floor(h)) };
  });

  // ── editing (every edit is one undo step) ────────────────────────────────
  let rev = $state(0);                        // bumped on every history change: History is a plain class
  const sync = () => { doc = hist.present; rev++; };
  const canUndo = $derived.by(() => { rev; return hist.canUndo; });
  const canRedo = $derived.by(() => { rev; return hist.canRedo; });
  const edit = (fn) => { hist.commit(fn(hist.present)); sync(); };
  const live = (fn) => { hist.live(fn(hist.present)); sync(); };
  const begin = () => hist.begin();
  const end = () => { hist.end(); sync(); };
  function undo() { if (hist.undo()) sync(); }
  function redo() { if (hist.redo()) sync(); }

  const detectInto = (base) => {
    if (!src) return base;
    const segs = findSegments(score, { sensitivity: settings.sensitivity, distance: settings.distance, duration: src.duration });
    return I.setItems(base, redetect(base.items, segs, 0));
  };
  function onSensitivity(v) { settings.sensitivity = +v; begin(); live(detectInto); }
  function onSensitivityDone() { end(); document.activeElement?.blur?.(); }
  function onDistance(e) { settings.distance = e.currentTarget.value; edit(detectInto); }
  function onUseLight(on) { settings.useLight = on; edit(detectInto); }

  // The Murtali LUT is built into the engine and applied by itself in both exports and the thumbnails (sidecar/lut.py).
  async function videoError() {
    if (!isMock() && phase === 'edit') missing = true;
  }

  // ── opening, analysing ───────────────────────────────────────────────────
  async function openVideo(path) {
    if (busy) return;
    if (!EXT.includes(path.split('.').pop()?.toLowerCase())) { toast(FW.badFormat, 'warn'); return; }
    const saved = projects.items.find((p) => p.kind === 'fireworks' && p.summary?.sourcePath === path);
    if (saved) { await loadProject(saved); return; }
    await analyse(path, null);
  }
  const sameFile = (a, b) => !!a && !!b && a.size === b.size && a.mtimeMs === b.mtimeMs;

  async function loadProject(summary) {
    let p = summary;
    try { if (p.data === undefined) p = await getProject(summary.id); }   // the list holds summaries
    catch (err) { toast(String(err), 'error'); return; }
    const d = p.data || {};
    const source = d.sources?.[0];
    if (!source || !Array.isArray(d.items)) { toast(FW.saveFailed, 'error'); return; }
    let fp = null;
    try { fp = await invoke('fireworks_fingerprint', { path: source.path }); } catch { /* file gone: opened below with the missing notice */ }
    if (fp && source.fingerprint && !sameFile(fp, source.fingerprint)) {
      toast(FW.changed, 'info');
      await analyse(source.path, p);
      return;
    }
    if (fp && source.curves && source.curves.light === undefined) {   // saved before light was measured: read the picture once
      toast(FW.addLight, 'info');
      await analyse(source.path, p);
      return;
    }
    await allowFolder(source.path);
    show(p);
    missing = !fp && !isMock();
  }
  function show(p) {
    const d = p.data;
    project = { id: p.id, name: p.name, status: p.status || 'draft', sources: d.sources };
    Object.assign(settings, defaults(), d.settings || {});
    hist.reset({ items: d.items.filter((i) => i && typeof i === 'object'), reel: Array.isArray(d.reel) ? d.reel : [] }); sync();
    thumbs = {}; selectedId = null; markIn = null; lastExport = null; t = 0;
    phase = 'edit';
  }

  async function analyse(path, existing) {
    await allowFolder(path);
    pending = { path, existing };
    reqId = uuid();
    job = { kind: 'analyse', pct: -1, status: FW.analysing };
    phase = 'analysing';
    app.busy.export = true;
    taskId = uuid();
    updateStudioJob(taskId, { kind: 'murtali', name: FW.jobName(stem(path)), state: 'running', path });
    try { await invoke('analyse_fireworks', { path, requestId: reqId }); }
    catch (err) { fail(String(err)); }
  }

  async function analysed(d) {
    const { path, existing } = pending;
    let fp = null;
    try { fp = await invoke('fireworks_fingerprint', { path }); } catch { /* shown as unchanged next time */ }
    const source = {
      path, duration: d.duration, w: d.width, h: d.height, fps: d.fps, fingerprint: fp,
      curves: { rms: d.rms, transient: d.transient, low: d.low, light: d.light || [], peaks: d.peaks, peaksRate: d.peaks_rate, rate: d.rate },
    };
    project = existing
      ? { id: existing.id, name: existing.name, status: existing.status || 'draft', sources: [source] }
      : { id: `fw-${uuid()}`, name: stem(path), status: 'draft', sources: [source] };
    if (existing) Object.assign(settings, defaults(), existing.data?.settings || {});
    else Object.assign(settings, defaults());
    const base = existing ? { items: existing.data.items, reel: existing.data.reel || [] } : I.emptyDoc();
    hist.reset(detectInto(base)); sync();
    thumbs = {}; selectedId = null; markIn = null; lastExport = null; t = 0; missing = false;
    phase = 'edit';
    finishJob('done');
    if (!doc.items.length) toast(FW.noItems, 'info');
  }

  function finishJob(state, error) {
    if (taskId) updateStudioJob(taskId, { state, ...(error ? { error } : {}) });
    taskId = ''; job = null; reqId = null; pending = null;
    app.busy.export = false;
  }
  function fail(message) {
    const msg = friendlyError(message || '');
    const wasAnalysis = job?.kind === 'analyse';
    finishJob('failed', msg);
    if (wasAnalysis && phase === 'analysing') phase = project ? 'edit' : 'drop';
    toast(msg, 'error');
  }
  async function cancelJob() { try { await invoke('cancel_fireworks'); } catch (e) { toast(String(e), 'error'); } }

  // one listener for the life of the screen; the request id tells which job an event belongs to
  const thumbReqs = new Map();
  onMount(() => {
    const un = listen('fireworks-update', (e) => {
      const d = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
      if (d.id && thumbReqs.has(d.id)) { thumbsEvent(d); return; }
      if (!reqId || d.id !== reqId || !job) return;
      if (d.type === 'status') job.status = d.message;
      else if (d.type === 'progress') job.pct = d.value;
      else if (d.type === 'error') fail(d.message);
      else if (d.type === 'cancelled') { const was = job.kind; finishJob('cancelled'); if (was === 'analyse') phase = project ? 'edit' : 'drop'; toast(was === 'analyse' ? FW.cancelled : FW.exportCancelled, 'info'); }
      else if (d.type === 'done') { if (job.kind === 'analyse') analysed(d); else exported(d); }
    });
    return () => { un.then((f) => f()); };
  });

  // ── thumbnails: the frame just before the loudest bang (sound arrives late) ──
  const round1 = (v) => Math.round(v * 10) / 10;
  const wantT = (it) => round1(Math.max(it.start, Math.min(it.end - 0.1, (it.peakAt ?? it.start) - (DISTANCE[settings.distance] ?? 3))));
  $effect(() => {
    if (phase !== 'edit' || !src) return;
    const need = doc.items.filter((i) => doc.reel.includes(i.id)).map((i) => ({ id: i.id, t: wantT(i), k: `${wantT(i)}` })).filter((x) => thumbs[x.id]?.k !== x.k);
    if (!need.length) return;
    const h = setTimeout(() => untrack(() => requestThumbs(need)), 500);
    return () => clearTimeout(h);
  });
  function requestThumbs(need) {
    if (!src) return;
    const id = uuid();
    thumbReqs.set(id, need);
    thumbs = { ...thumbs, ...Object.fromEntries(need.map((n) => [n.id, { t: n.t, k: n.k, file: thumbs[n.id]?.file ?? null }])) };
    invoke('fireworks_thumbs', { path: src.path, times: need.map((n) => n.t), requestId: id }).catch(() => thumbReqs.delete(id));
  }
  function thumbsEvent(d) {
    if (d.type === 'progress' || d.type === 'status') return;
    const need = thumbReqs.get(d.id);
    thumbReqs.delete(d.id);
    if (d.type !== 'done' || !need) return;
    thumbs = { ...thumbs, ...Object.fromEntries(need.map((n, i) => [n.id, { t: n.t, k: n.k, file: d.files?.[i] ?? thumbs[n.id]?.file ?? null }])) };
  }

  // ── autosave ─────────────────────────────────────────────────────────────
  function save() {
    if (!project) return Promise.resolve();
    return saveProject({
      id: project.id, kind: 'fireworks', name: project.name, status: project.status, mediaPath: project.sources[0].path,
      data: { sources: project.sources, items: doc.items, reel: doc.reel, settings: { ...settings } },
    }).catch((e) => toast(`${FW.saveFailed} ${friendlyError(String(e))}`, 'error'));
  }
  $effect(() => {
    if (phase !== 'edit' || !project) return;
    doc; project; settings.sensitivity; settings.distance; settings.useLight; settings.size1080;
    const h = setTimeout(() => untrack(save), 700);
    return () => clearTimeout(h);
  });

  async function back() {
    if (busy) return;
    await save();
    video?.pause();
    project = null; hist.reset(I.emptyDoc()); sync(); phase = 'drop'; selectedId = null; thumbs = {}; lastExport = null; missing = false; t = 0;
  }

  // ── export ───────────────────────────────────────────────────────────────
  async function exportKind(kind) {
    if (busy || !project) return;
    if (kind === 'full' && !kept.length) { toast(FW.needItems, 'warn'); return; }
    if (kind === 'reel' && !doc.reel.length) { toast(FW.needReel, 'warn'); return; }
    let out = await saveDialog({ defaultPath: `${project.name}-${kind === 'reel' ? 'reel' : '16x9'}.mp4`, filters: [{ name: 'MP4', extensions: ['mp4'] }] });
    if (!out) return;
    if (!out.toLowerCase().endsWith('.mp4')) out += '.mp4';
    const payload = exportJob(kind, { sources: project.sources, items: doc.items, reel: doc.reel }, { output: out, size: settings.size1080 ? '1080p' : 'auto' });
    reqId = uuid();
    job = { kind, pct: 0, status: FW.exporting };
    lastExport = null;
    app.busy.export = true;
    taskId = uuid();
    updateStudioJob(taskId, { kind: `murtali-${kind}`, name: FW.jobName(project.name), state: 'running', path: out });
    try { await invoke('render_fireworks', { job: payload, requestId: reqId }); }
    catch (err) { fail(String(err)); }
  }
  async function exported(d) {
    const kind = job.kind;
    let bytes = 0;
    try { bytes = (await invoke('fireworks_fingerprint', { path: d.path })).size || 0; } catch { /* size check is a courtesy */ }
    finishJob('done');
    lastExport = { path: d.path, kind, bytes };
    project = { ...project, status: 'exported' };
    const what = kind === 'reel' ? FW.exportReel : FW.exportFull;
    toast(FW.exportDone(what), 'ok', { label: FW.open, onClick: () => openPath(d.path) });
    notify(FW.exportDone(what), project.name);
  }
  const exportItems = $derived([
    { label: FW.exportFull, onclick: () => exportKind('full'), disabled: busy || !kept.length },
    { label: FW.exportReel, onclick: () => exportKind('reel'), disabled: busy || !doc.reel.length },
  ]);

  // ── drop screen ──────────────────────────────────────────────────────────
  async function pick() {
    if (busy) return;
    const p = await openDialog({ multiple: false, filters: [{ name: 'Video', extensions: EXT }] });
    if (p) openVideo(Array.isArray(p) ? p[0] : p);
  }
  onMount(() => onDragDrop((p) => {
    if (!active || phase !== 'drop') return;
    if (p.type === 'enter' || p.type === 'over') over = !busy;
    else if (p.type === 'leave') over = false;
    else if (p.type === 'drop') { over = false; if (!busy && p.paths?.length) openVideo(p.paths[0]); }
  }));
  $effect(() => {
    if (!handoffFw.open) return;
    const id = handoffFw.open;
    handoffFw.open = '';
    const p = projects.items.find((x) => x.id === id);
    if (p) untrack(() => loadProject(p));
  });
  function del(p) {
    if (armed !== p.id) { armed = p.id; setTimeout(() => { if (armed === p.id) armed = ''; }, 3000); return; }
    armed = '';
    removeProject(p.id).catch((e) => toast(String(e), 'error'));
  }
  function clearAll() {
    if (armed !== '*') { armed = '*'; setTimeout(() => { if (armed === '*') armed = ''; }, 3000); return; }
    armed = '';
    Promise.all(recent.map((p) => removeProject(p.id))).catch((e) => toast(String(e), 'error'));
  }
  async function locate() {
    const p = await openDialog({ multiple: false, filters: [{ name: 'Video', extensions: EXT }] });
    const path = Array.isArray(p) ? p[0] : p;
    if (!path || !project) return;
    await allowFolder(path);
    let fp = null;
    try { fp = await invoke('fireworks_fingerprint', { path }); } catch { /* checked below */ }
    const moved = { ...src, path };
    if (fp && src.fingerprint && !sameFile(fp, src.fingerprint)) {
      toast(FW.changed, 'info');
      await analyse(path, { id: project.id, name: project.name, status: project.status, data: { sources: [moved], items: doc.items, reel: doc.reel, settings: { ...settings } } });
      return;
    }
    project = { ...project, sources: [moved, ...project.sources.slice(1)] };
    missing = false;
  }

  // ── keyboard ─────────────────────────────────────────────────────────────
  function keydown(e) {
    if (!active || phase !== 'edit' || anyModalOpen() || e.defaultPrevented) return;
    const el = e.target;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable || el.closest?.('[data-slot="slider"]')) return;
    const mod = modKey(e);
    if (mod) {
      if (e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      return;
    }
    if (e.altKey) return;
    const k = e.key;
    if (k === ' ') { if (el.tagName === 'BUTTON') return; e.preventDefault(); togglePlay(); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      e.preventDefault();
      const dir = k === 'ArrowLeft' ? -1 : 1;
      if (!e.shiftKey) { seek(t + dir); return; }
      // Shift: straight to the next / previous firework (or back to the start of this one)
      const to = jumpTarget(doc.items, t, dir);
      if (to) { selectedId = to.id; seek(to.start); tl?.show(to.start); }
    }
    else if (k === 'b' || k === 'B') edit((d) => I.split(d, t, 0));
    else if (k === 'j' || k === 'J') { if (selectedId) edit((d) => I.join(d, selectedId)); }
    else if (k === 'Delete' || k === 'Backspace') { if (selectedId) { e.preventDefault(); const id = selectedId; selectedId = null; edit((d) => I.remove(d, id)); } }
    else if (k === 'r' || k === 'R') toggleReelHere();
    else if (k === 'h' || k === 'H') toggleKeepHere();
    else if (k === 'i' || k === 'I') markIn = t;
    else if (k === 'o' || k === 'O') { if (markIn != null && t > markIn) { const a = markIn; markIn = null; edit((d) => I.add(d, 0, a, t, { duration: src.duration })); } }
    else if (k === '?') toast(FW.keysAll, 'info');
    else if (k === '+' || k === '=') tl?.zoom(1.5);
    else if (k === '-' || k === '_') tl?.zoom(1 / 1.5);
  }
</script>

<svelte:window onkeydown={keydown} />

<div class="mu bg-background text-foreground" data-sc>
  {#if phase !== 'edit'}
    <div class="flex flex-1 flex-col items-center gap-4 overflow-y-auto p-6">
      <div class="flex w-full max-w-[720px] flex-col gap-4">
        <h1 class="text-xl font-semibold tracking-tight">Murtali</h1>
        <DropZone icon={VideoIcon} title={phase === 'analysing' ? FW.analysing : FW.dropTitle} hint={phase === 'analysing' ? baseName(pending?.path || '') : FW.dropHint}
          {over} disabled={busy} class={phase === 'analysing' ? 'disabled:cursor-progress' : ''} onclick={pick} />
        {#if job}
          <Card.Root size="sm" class="shrink-0" role="status"><Card.Content class="grid gap-2.5">
            <span>{job.status}</span>
            <Progress value={job.pct < 0 ? 35 : job.pct} class={job.pct < 0 ? 'animate-pulse' : ''} />
            <div><Button variant="outline" size="sm" onclick={cancelJob}>{FW.cancel}</Button></div>
          </Card.Content></Card.Root>
        {:else}
          <p class="text-muted-foreground text-sm">{FW.dropExplain}</p>
        {/if}
        {#if recent.length && !busy}
          <section class="flex flex-col gap-2" aria-label={FW.recent}>
            <div class="flex items-center gap-3"><span class="text-sm font-medium">{FW.recent}</span><span class="flex-1"></span>
              <Button variant="link" size="sm" class="h-auto px-0" onclick={clearAll}>{armed === '*' ? FW.recentConfirm : FW.recentClear}</Button>
            </div>
            {#each recent as p (p.id)}
              <Card.Root size="sm" class="shrink-0 py-0"><Card.Content class="flex items-center gap-2 p-2">
                <button class="hover:bg-accent flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg p-1.5 text-left" type="button" title={p.summary?.sourcePath} onclick={() => loadProject(p)}>
                  <VideoIcon class="text-muted-foreground size-4 shrink-0" />
                  <span class="grid min-w-0"><strong class="truncate font-medium">{p.name}</strong><span class="text-muted-foreground text-xs">{FW.recentMeta(ago(p.savedAt || Date.now()), p.summary?.items || 0)}</span></span>
                </button>
                <Button variant="ghost" size="sm" aria-label={FW.recentDelete(p.name)} onclick={() => del(p)}>{armed === p.id ? FW.recentConfirm : FW.delete}</Button>
              </Card.Content></Card.Root>
            {/each}
          </section>
        {/if}
      </div>
    </div>
  {:else}
    <div class="flex items-center gap-2 border-b px-4 py-2">
      <Button variant="ghost" size="icon" onclick={back} disabled={busy} aria-label={FW.back} title={FW.back}><ChevronLeftIcon /></Button>
      <div class="grid max-w-[360px] min-w-0 leading-tight"><strong class="truncate font-medium" title={src?.path}>{project.name}</strong><span class="text-muted-foreground text-xs">{FW.headMeta(clock(src.duration), kept.length, clock(totalDuration(kept)))}</span></div>
      <span class="flex-1"></span>
      <Button variant="ghost" size="icon-sm" onclick={undo} disabled={!canUndo} title="{FW.undo} ({keys('⌘Z')})" aria-label={FW.undo}><UndoIcon /></Button>
      <Button variant="ghost" size="icon-sm" onclick={redo} disabled={!canRedo} title="{FW.redo} ({keys('⇧⌘Z')})" aria-label={FW.redo}><RedoIcon /></Button>
      <MenuButton variant="default" label={FW.export} items={exportItems} align="right" />
    </div>

    <div class="body">
      {#if missing}<Alert.Root class="shrink-0"><Alert.Description class="flex items-center gap-3">{FW.missingFile}<Button variant="outline" size="sm" onclick={locate}>{FW.findFile}</Button></Alert.Description></Alert.Root>{/if}

      <div class="cols">
        <div class="main">
          <div class="top">
        <div class="pv" bind:clientWidth={boxW} bind:clientHeight={boxH}>
          <div class="stage" style="width:{stage.w}px;height:{stage.h}px">
            <!-- svelte-ignore a11y_media_has_caption -->
            <video bind:this={video} src={src ? fileSrc(src.path) : undefined} preload="metadata"
                   onplay={startLoop} onpause={stopLoop} onseeked={() => (t = video.currentTime)} onended={() => { stopLoop(); reachedEnd(); }}
                   onerror={videoError}></video>
            {#if previewItem && reelOf[previewItem.id] && src}
              <CropWindow x={previewItem.crop?.x ?? null} srcW={src.w} srcH={src.h} onstart={begin} onchange={(x) => live((d) => I.setCrop(d, previewItem.id, x))} onend={end} />
            {/if}
          </div>
        </div>
            <div class="flex flex-wrap items-center gap-1.5">
              <Button variant="outline" size="icon-sm" onclick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>{#if playing}<PauseIcon />{:else}<PlayIcon />{/if}</Button>
              <span class="text-muted-foreground min-w-[9ch] text-xs tabular-nums">{clock(t)} / {clock(src.duration)}</span>
              <Button variant="outline" size="sm" onclick={() => edit((d) => I.split(d, t, 0))}>{FW.split}</Button>
              <Button variant="outline" size="sm" disabled title={FW.addClipSoon}>{FW.addClip}</Button>
              <Button variant={!!here && !reelOf[here.id] ? 'default' : 'outline'} size="sm" disabled={!here} onclick={toggleReelHere}>{here && reelOf[here.id] ? FW.forReelOut : FW.forReel}</Button>
              <Button variant="outline" size="sm" disabled={!selectedId} onclick={() => { const id = selectedId; selectedId = null; edit((d) => I.remove(d, id)); }}>{FW.remove} <Kbd>⌫</Kbd></Button>
              <span class="flex-1"></span>
              <Button variant="outline" size="sm" onclick={playEverything} disabled={!kept.length}>{playAll && playing ? FW.stopAll : FW.playAll}</Button>
              <Button variant="ghost" size="icon-sm" onclick={() => tl?.zoom(1 / 1.5)} title="{FW.zoomOut} (−)" aria-label={FW.zoomOut}><MinusIcon /></Button>
              <Button variant="ghost" size="icon-sm" onclick={() => tl?.zoom(1.5)} title="{FW.zoomIn} (+)" aria-label={FW.zoomIn}><PlusIcon /></Button>
            </div>
            <p class="text-muted-foreground text-xs">{FW.keysHint}</p>
          </div>

          <Timeline bind:this={tl} peaks={src.curves.peaks} peaksRate={src.curves.peaksRate} {score} rate={src.curves.rate || 10} duration={src.duration}
                    items={doc.items} {reelOf} {selectedId} {t} {markIn} {active} follow={playing}
                    onseek={seek} onselect={(id) => (selectedId = id)}
                    ontrimstart={begin} ontrim={(id, part) => live((d) => I.trim(d, id, part, { duration: src.duration }))} ontrimend={end} />

          <div class="text-muted-foreground shrink-0 text-xs">{summary({ sources: project.sources, items: doc.items, reel: doc.reel })}</div>

          {#if job}
            <Card.Root size="sm" class="shrink-0" role="status"><Card.Content class="grid gap-2.5">
              <span>{job.status}</span>
              <Progress value={job.pct < 0 ? 35 : job.pct} class={job.pct < 0 ? 'animate-pulse' : ''} />
              <div><Button variant="outline" size="sm" onclick={cancelJob}>{FW.cancel}</Button></div>
            </Card.Content></Card.Root>
          {:else if lastExport}
            <Alert.Root class="shrink-0"><Alert.Description class="flex flex-wrap items-center gap-2">
              <span>{FW.exportDone(lastExport.kind === 'reel' ? FW.exportReel : FW.exportFull)} <span class="text-muted-foreground text-xs">{baseName(lastExport.path)}</span></span>
              <Button variant="outline" size="sm" onclick={() => openPath(lastExport.path)}>{FW.open}</Button>
            </Alert.Description></Alert.Root>
          {/if}

        </div>

        <aside class="panels" aria-label={FW.analysis}>
          <ReelStrip reel={reelObjs} numbers={numberOf} {thumbs} {selectedId} total={reelTotal} canCopyCrop={!!selected?.crop && !!reelOf[selected.id]}
                   onselect={(id) => { selectedId = id; const it = doc.items.find((i) => i.id === id); if (it) seek(it.start); }}
                   onreorder={(a, b) => edit((d) => I.reorderReel(d, a, b))} onremove={(id) => edit((d) => I.toggleReel(d, id))}
                   onbest={() => edit((d) => I.setReel(d, bestN(d.items, 7).map((i) => i.id)))} oncopy={() => edit((d) => I.copyCropToAll(d, selectedId))} />

          <section aria-label={FW.analysis}>
          <Card.Root size="sm" class="shrink-0"><Card.Content>
            <Field.Group class="gap-3">
              <strong class="font-medium">{FW.analysis}</strong>
              <Field.Field title={FW.sensitivityTip}>
                <Field.Label>{FW.sensitivity}</Field.Label>
                <Slider type="single" min={0} max={1} step={0.01} value={+settings.sensitivity} aria-label={FW.sensitivity} disabled={busy}
                  onValueChange={onSensitivity} onValueCommit={onSensitivityDone} />
              </Field.Field>
              <Field.Field title={FW.distanceTip}>
                <Field.Label for="mu-dist">{FW.distance}</Field.Label>
                <NativeSelect.Root id="mu-dist" class="w-full" value={settings.distance} onchange={onDistance} disabled={busy}>
                  {#each Object.entries(FW.distances) as [id, label] (id)}<NativeSelect.Option value={id}>{label}</NativeSelect.Option>{/each}
                </NativeSelect.Root>
              </Field.Field>
              <Field.Field orientation="horizontal" title={lightOk ? FW.lightTip : FW.lightNone}>
                <Checkbox id="mu-light" checked={settings.useLight !== false && lightOk} onCheckedChange={(v) => onUseLight(v === true)} disabled={busy || !lightOk} />
                <Field.Label for="mu-light" class="font-normal">{FW.light}</Field.Label>
              </Field.Field>
              <Field.Field orientation="horizontal">
                <Checkbox id="mu-1080" bind:checked={settings.size1080} />
                <Field.Label for="mu-1080" class="font-normal">{FW.size1080}</Field.Label>
              </Field.Field>
            </Field.Group>
          </Card.Content></Card.Root>
          </section>
        </aside>
      </div>
    </div>
  {/if}
</div>

<style>
  .mu { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .cols { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; }
  .main { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  .panels { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
  .body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; padding: 12px 16px 24px; overflow-y: auto; }
  .top { display: flex; flex-direction: column; gap: 8px; flex-shrink: 0; }
  .pv { height: min(42vh, 420px); min-height: 160px; display: flex; align-items: center; justify-content: center; background: var(--stage); border-radius: var(--radius-lg); overflow: hidden; }
  .stage { position: relative; }
  .stage video { width: 100%; height: 100%; display: block; background: #000; }
</style>
