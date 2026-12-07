<script>
  // Traskrittura: pick or drop a video → transcribe (Python sidecar) → the
  // subtitle editor (src/subtitles/editor.js), which brings its own markup.
  import { onMount, untrack } from 'svelte';
  import { updateStudioJob } from '../lib/studio-jobs.svelte.js';
  import Modal from '../components/Modal.svelte';
  import { projects, saveProject, exportProject, importProject, eventWork } from '../lib/projects.svelte.js';
  import MenuButton from '../components/MenuButton.svelte';
  import VideoTabs from '../components/VideoTabs.svelte';
  import { parseSrt } from '../subtitles/import.js';
  import { wordsFromSidecar } from '../subtitles/model.js';
  import Icon from '../components/Icon.svelte';
  import { app, toast } from '../lib/app.svelte.js';
  import { invoke, listen, openDialog, saveDialog, openPath, fileSrc, onDragDrop, isMock, baseName, notify, allowFolder } from '../lib/tauri.js';
  import { createSubtitleEditor, loadSavedSession, listRecentSessions, deleteSavedSession, clearSavedSessions } from '../subtitles/editor.js';
  import { SUB, TX, ERR, MD } from '../strings.js';
  import { matteOk } from '../lib/capabilities.svelte.js';
  import { malteseModel, refreshModels, downloadModel, MALTESE } from '../lib/models.svelte.js';
  import { malteseMissing } from '../lib/models.js';
  import { ago } from '../lib/format.js';
  import { handoffTx } from './traskrittura/handoff.svelte.js';
  import editorHtml from './traskrittura/editor.html?raw';

  let { active } = $props();
  const EXT = ['mp4', 'mov', 'mp3', 'wav'];

  let root = $state();
  let editor = $state.raw(null);
  let video = null;
  let open = $state(false);
  let videoPath = $state('');
  let processing = $state(false);
  let status = $state('');
  let statusTone = $state('idle');
  let pct = $state(null);           // null = hidden, -1 = indeterminate
  let over = $state(false);
  let resume = $state(null);        // { path, saved, resolve }
  let recent = $state(listRecentSessions(6));
  let taskId='';
  let language=$state('mt'), missing=$state(null), passage=$state(null), replacement=$state(null);
  let docLang = $state('');         // language of the open file (shown in the subtitle line under its name)
  const LANGS = { mt: 'Malti', en: 'English', it: 'Italiano', auto: 'Lingwa awtomatika' };
  let armed = $state('');           // path whose × was clicked once
  let actionsEl = $state();         // Proġett
  let tabsEl = $state();            // the Video tabs
  const anchors = new Map();        // where each of those lives while no file is open

  // With a file open the header row's pieces move into the editor's top bar (one bar instead of two); back on close.
  function relocate(el, slotSel) {
    if (!el || !root) return;
    if (!anchors.has(el)) { const a = document.createComment(''); el.before(a); anchors.set(el, a); }
    const slot = root.querySelector(slotSel);
    if (open && slot) slot.appendChild(el);
    else if (anchors.get(el).parentNode) anchors.get(el).after(el);
  }
  $effect(() => { open; relocate(actionsEl, '#sub-bar-slot'); relocate(tabsEl, '#sub-tabs-slot'); });

  // Behind-speaker captions need the engine's matte tool; without it the option is off, with its reason in the tooltip.
  $effect(() => {
    const ok = matteOk();
    const box = root?.querySelector('input[data-look="behind"]');
    if (!box) return;
    const label = box.closest('label');
    box.disabled = !ok;
    if (label) {
      label.dataset.title ??= label.title;
      label.title = ok ? label.dataset.title : SUB.matte_off;
      label.classList.toggle('is-disabled', !ok);
    }
  });

  onMount(() => {
    video = root.querySelector('#tx-video');
    editor = createSubtitleEditor({
      root, video, invoke, saveDialog, openDialog, openPath, fileSrc, listen,
      toast: (m, t) => toast(m, t), S: SUB, notify,
      onRetranscribe: (c) => { if (processing) { toast('Traskrizzjoni oħra għaddejja.', 'warn'); return; } if (c) passage = { start: c.start, end: c.end }; },
      metaExtra: () => LANGS[docLang] || '',
      getLang: () => docLang,
      canMatte: () => matteOk(),
    });
    root.querySelector('#tx-btn-back').addEventListener('click', close);
    video.addEventListener('error', () => {
      if (!open || !video.getAttribute('src') || isMock()) return;
      const gone=videoPath;
      missing={path:gone,saved:null};
      loadSavedSession(gone).then(saved=>{ if(missing?.path===gone) missing={...missing,saved}; });
      toast(SUB.missing_file, 'error');
      close();
    });
    // Track a running export so the window asks before closing.
    const cancel = root.querySelector('#sub-export-cancel');
    const bar = root.querySelector('#sub-export-status');
    const mo = new MutationObserver(() => { app.busy.export = !bar.hidden && !cancel.hidden; });
    mo.observe(bar, { attributes: true, attributeFilter: ['hidden'] });
    mo.observe(cancel, { attributes: true, attributeFilter: ['hidden'] });
    return () => { mo.disconnect(); editor?.destroy(); };
  });

  $effect(() => { const instance = editor, visible = active; untrack(() => instance?.setActive(visible)); });

  // The Maltese model is downloaded on demand (Settings → Komponenti has the same row).
  const needsModel = $derived(malteseMissing(malteseModel));
  $effect(() => { if (active) refreshModels(); });
  async function getModel() {
    if (await downloadModel(MALTESE)) { toast(MD.done(MD.names[MALTESE]), 'ok'); invoke('preload_transcribe').catch(() => {}); }
    else if (malteseModel.error) toast(`${MD.failed} ${malteseModel.error}`, 'error');
  }

  // Warm the model while the user picks a file.
  $effect(() => { if (active && !open && !needsModel) invoke('preload_transcribe').catch(() => {}); });
  $effect(() => { if (handoffTx.open && editor) { const p = handoffTx.open; handoffTx.open = ''; loadSavedSession(p).then(s => { if (s) openSaved(p, s); else start(p); }); } });

  onMount(() => onDragDrop(p => {
    if (!active || open) return;
    if (p.type === 'enter' || p.type === 'over') over = !processing;
    else if (p.type === 'leave') over = false;
    else if (p.type === 'drop') { over = false; if (!processing && p.paths?.length) start(p.paths[0]); }
  }));

  function show(path) {
    open = true;
    // The folder must be readable by the webview first (Windows asset scope; a no-op on a Mac).
    allowFolder(path).then(() => {
      if (!open || !video || videoPath !== path) return;
      // A fresh address per open: WKWebView can otherwise reuse a cached copy of the file (e.g. the speaker
      // cut-out's crossorigin twin, subtitles/mirror.js) and play the sound with no picture.
      const u = fileSrc(path);
      video.src = u ? `${u}${u.includes('?') ? '&' : '?'}open=${Date.now()}` : u;
    });
  }
  function close() {
    video.pause();
    video.removeAttribute('src');
    video.load();
    editor.clear();
    videoPath = '';
    open = false;
    status = ''; statusTone = 'idle'; pct = null;
    recent = listRecentSessions(6);
  }
  function openSaved(path, saved) {
    editor.flushSave();
    videoPath = path;
    docLang = saved.lang || '';
    show(path);
    editor.load({ cues: saved.cues, session: saved, videoPath: path, srtPath: path.replace(/\.[^./\\]+$/, '') + '.srt' });
  }

  async function pick() {
    if (processing) return;
    const p = await openDialog({ multiple: false, filters: [{ name: 'Video jew audio', extensions: EXT }] });
    if (p) start(p);
  }

  // One listener for the life of the screen; only events of the request in flight are used
  // (the engine stays loaded between videos and tags every event with the request's id).
  let reqId = null;
  onMount(() => {
    const un = listen('transcribe-update', e => {
      const d = typeof e.payload === 'string' ? JSON.parse(e.payload) : e.payload;
      if (!reqId || (d.id && d.id !== reqId)) return;
      handle(d);
    });
    return () => { un.then(f => f()); };
  });
  async function cancelTx() {
    try { await invoke('cancel_transcribe'); } catch (e) { toast(String(e), 'error'); }
  }
  async function start(path) {
    if (processing) return;
    if (!EXT.includes(path.split('.').pop()?.toLowerCase())) { status = ERR.video_format; statusTone = 'error'; return; }
    const saved = await loadSavedSession(path);
    if (!saved && language === 'mt' && needsModel) { status = MD.tx_blocked; statusTone = 'error'; return; }
    if (saved) {
      const go = await new Promise(resolve => (resume = { path, saved, resolve }));
      resume = null;
      if (go) { openSaved(path, saved); return; }
    }
    videoPath = path;
    taskId=crypto.randomUUID();updateStudioJob(taskId,{kind:'traskrittura',name:baseName(path),state:'running',path});
    processing = true;
    app.busy.transcribe = true;
    status = TX.starting; statusTone = 'active'; pct = -1;
    reqId = crypto.randomUUID();
    try { await invoke('process_video', { videoPath: path, language, requestId: reqId }); }
    catch (err) { handle({ type: 'error', message: String(err) }); }
  }
  function stop() { reqId = null; processing = false; app.busy.transcribe = false; }
  function handle(d) {
    if (d.type === 'status') { status = d.message; statusTone = 'active'; }
    else if (d.type === 'progress') {
      if (d.value < 0) pct = -1; else if (d.value === 0) pct = null;
      else { pct = d.value; status = TX.transcribing(d.value); }
    } else if (d.type === 'done') {
      if(taskId)updateStudioJob(taskId,{state:'done'});
      stop();
      notify('Traskrizzjoni lesta', baseName(videoPath || ''));
      if(passage) {replacement=wordsFromSidecar(d.all_words || []);return;}
      editor.flushSave();
      docLang = language;
      show(videoPath);
      editor.load({
        words: d.all_words || [], videoPath, srtPath: d.srt_path,
        peaks: d.peaks?.length ? { rate: d.peaks_rate || 50, peaks: d.peaks } : null,
      });
      invoke('preload_transcribe').catch(() => {});
    } else if (d.type === 'cancelled') {
      if(taskId)updateStudioJob(taskId,{state:'cancelled'});
      stop();
      status = 'It-traskrizzjoni ġiet ikkanċellata.'; statusTone = ''; pct = null;
    } else if (d.type === 'error') {
      if(taskId)updateStudioJob(taskId,{state:'failed',error:d.message});
      stop();
      status = TX.error(String(d.message).split('\n')[0]); statusTone = 'error'; pct = null;
      notify('It-traskrizzjoni falliet', String(d.message).split('\n')[0]);
    }
  }

  async function locate(path) {
    const saved=await loadSavedSession(path);if(!saved) return;
    const picked=await openDialog({filters:[{name:'Video / audio',extensions:EXT}]});if(!picked) return;
    try {
      const id=saved.projectId || crypto.randomUUID();
      await saveProject({id,version:1,kind:'subtitles',name:baseName(picked),mediaPath:picked,data:{...saved,projectId:id},eventId:saved.eventId ?? eventWork.id});
      localStorage.removeItem(`banditur_subs:${path}`);missing=null;openSaved(picked,{...saved,projectId:id});recent=listRecentSessions(6);
    } catch(e) {toast(e.message,'error');}
  }
  async function openPortable() {
    try {const p=await importProject();if(p?.kind==='subtitles') {if(p.logoPath && p.data.logo)p.data.logo.path=p.logoPath;openSaved(p.mediaPath,{...p.data,projectId:p.id,eventId:p.eventId,projectState:p.status});}else if(p) toast('Dan il-proġett jinfetaħ minn Posts.','info');}
    catch(e) {toast(String(e),'error');}
  }
  async function importSrt(withVideo=false) {
    try {
      if(withVideo) {const p=await openDialog({filters:[{name:'Video / audio',extensions:EXT}]});if(!p) return;videoPath=p;}
      const p=await openDialog({filters:[{name:'SRT',extensions:['srt']}]});if(!p) return;
      const cues=parseSrt(await invoke('read_work_text',{path:p}));
      if(withVideo) {show(videoPath);await editor.load({cues,videoPath,srtPath:p});} else editor.importCues(cues);
    } catch(e) {toast(String(e),'error');}
  }
  async function transcribePassage() {
    if(processing) return;
    if(!(passage.end>passage.start && passage.start>=0)) {toast('Agħżel ħinijiet validi.','error');return;}
    processing=true;app.busy.transcribe=true;replacement=null;
    reqId=crypto.randomUUID();
    try {await invoke('process_video',{videoPath,language,start:passage.start,end:passage.end,requestId:reqId});}
    catch(e) {stop();toast(String(e),'error');}
  }
  function del(path) {
    if (armed !== path) { armed = path; setTimeout(() => { if (armed === path) armed = ''; }, 3000); return; }
    armed = '';
    deleteSavedSession(path);
    recent = listRecentSessions(6);
  }

  const saveProj = media => async () => { try { await exportProject(editor.getProject(), media); } catch (e) { toast(String(e), 'error'); } };
  const projectItems = $derived([
    { label: 'Iftaħ proġett…', onclick: openPortable },
    { label: 'Import SRT…', onclick: () => importSrt(!open) },
    { sep: true },
    { label: 'Save project…', onclick: saveProj(false), disabled: !open },
    { label: 'Save project bil-media…', onclick: saveProj(true), disabled: !open },
  ]);
</script>

<div class="tx">
  <div class="vhead" class:hidden-head={open}>
    <div class="tabs-box" bind:this={tabsEl}><VideoTabs /></div>
    <span class="spacer"></span>
    <div class="tx-actions in-bar" bind:this={actionsEl}>
      <MenuButton cls="btn sm" label="Proġett" items={projectItems} align="right" />
    </div>
  </div>
  {#if missing}<div class="notice warn">Il-file ma nstabx. Il-bidliet tiegħek għadhom miżmuma.<button class="btn sm" onclick={()=>locate(missing.path)}>Sib il-file…</button></div>{/if}
  {#if !open}
    <div class="drop-view vdrop-wrap scroll">
      {#if needsModel}
        <div class="card model" role="status">
          <div class="mt">
            <strong>{MD.names[MALTESE]}</strong>
            <span class="small muted">{malteseModel.downloading ? `${MD.downloading} ${malteseModel.pct}%` : MD.tx_need}</span>
            {#if malteseModel.downloading}<div class="progress"><span style="width: {malteseModel.pct}%"></span></div>{/if}
            {#if malteseModel.error}<span class="small err">{malteseModel.error}</span>{/if}
          </div>
          <button class="btn primary" type="button" onclick={getModel} disabled={malteseModel.downloading}>{malteseModel.downloading ? `${malteseModel.pct}%` : MD.download}</button>
        </div>
      {/if}
      <button class="drop vdrop" class:over class:busy={processing} type="button" onclick={pick} disabled={processing}>
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/></svg>
        <strong>{processing ? 'Qed jittraskrivi…' : "Waqqa' video jew audio hawn"}</strong>
        <span class="muted">{processing ? baseName(videoPath) : 'jew ikklikkja biex tagħżel · .mp4 .mov .mp3 .wav · bil-Malti'}</span>
      </button>

      <label class="lang small">Lingwa <select class="input" bind:value={language} disabled={processing}><option value="mt">Malti</option><option value="en">English</option><option value="it">Italiano</option><option value="auto">Agħraf il-lingwa</option></select></label>

      {#if status}
        <div class="status card" class:err={statusTone === 'error'} role="status">
          <span>{status}</span>
          {#if pct !== null}<div class="progress" class:indeterminate={pct < 0}><span style="width: {pct < 0 ? 35 : pct}%"></span></div>{/if}
          {#if processing}<div><button class="btn sm" type="button" onclick={cancelTx}>Ikkanċella</button></div>{/if}
          {#if processing}<span class="muted small">L-ewwel darba jista' jdum aktar għax jgħabbi il-model.</span>{/if}
        </div>
      {/if}

      {#if resume}
        <div class="card resume" role="alertdialog" aria-labelledby="rs-t">
          <div><strong id="rs-t">{SUB.resume_title(baseName(resume.path))}</strong><div class="muted small">{SUB.resume_meta(ago(resume.saved.savedAt || Date.now()), resume.saved.cues.length)}</div></div>
          <span class="spacer"></span>
          <button class="btn" type="button" onclick={() => resume.resolve(false)}>{SUB.resume_no}</button>
          <button class="btn primary" type="button" onclick={() => resume.resolve(true)}>{SUB.resume_yes}</button>
        </div>
      {/if}

      {#if recent.length && !processing}
        <section class="recent" aria-label="Riċenti">
          <div class="rh"><span class="label">Riċenti</span><span class="spacer"></span>
            <button class="link small" type="button" onclick={() => { if (armed !== '*') { armed = '*'; setTimeout(() => { if (armed === '*') armed = ''; }, 3000); return; } armed = ''; clearSavedSessions(); recent = []; toast(SUB.recent_cleared, 'ok'); }}>{armed === '*' ? SUB.recent_confirm : SUB.recent_clear}</button>
          </div>
          {#each recent as r (r.path)}
            <div class="rr card">
              <button class="ro" type="button" title={r.path} onclick={async () => { const s = await loadSavedSession(r.path); if (s) openSaved(r.path, s); }}>
                <Icon name="captions" size={18} />
                <span class="rt"><strong class="truncate">{r.name}</strong><span class="muted small">{SUB.resume_meta(ago(r.savedAt), r.cues)}</span></span>
              </button>
              <button class="btn ghost sm" type="button" onclick={()=>locate(r.path)}>Sib il-file…</button>
              <button class="btn ghost sm" type="button" title={SUB.recent_confirm_t} aria-label={SUB.recent_delete(r.name)} onclick={() => del(r.path)}>{armed === r.path ? SUB.recent_confirm : 'Ħassar'}</button>
            </div>
          {/each}
        </section>
      {/if}
    </div>
  {/if}

  <div id="tx-editor-view" class="sub-editor" bind:this={root} hidden={!open}>
    {@html editorHtml}
  </div>
</div>

{#if passage}
  <Modal title="Erġa’ traskrivi l-passaġġ" onclose={()=>{if(!processing) {passage=null;replacement=null;}}} width={680}>
    <div class="tx-actions"><label>Lingwa <select class="input" bind:value={language} disabled={processing}><option value="mt">Malti</option><option value="en">English</option><option value="it">Italiano</option><option value="auto">Agħraf il-lingwa</option></select></label><label>Bidu (sekondi)<input class="input" type="number" min="0" step="0.1" bind:value={passage.start} disabled={processing}/></label><label>Tmiem<input class="input" type="number" min="0" step="0.1" bind:value={passage.end} disabled={processing}/></label><button class="btn primary" disabled={processing} onclick={transcribePassage}>{processing?'Qed jittraskrivi…':'Traskrivi'}</button></div>
    {#if replacement}<p><strong>Issa</strong><br/>{editor.doc.cues.filter(c=>c.end>passage.start && c.start<passage.end).map(c=>c.words.map(w=>w.text).join(' ')).join(' ')}</p><p><strong>Proposta</strong><br/>{replacement.map(w=>w.text).join(' ')}</p><button class="btn primary" onclick={()=>{try {editor.replacePassage(passage.start,passage.end,replacement);passage=null;replacement=null;}catch(e){toast(e.message,'error');}}}>Applika · tista’ tirtira</button>{/if}
    {#if statusTone==='error'}<p class="notice danger">{status}</p>{/if}
  </Modal>
{/if}
<style>
  .tx-actions {display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 16px;border-bottom:1px solid var(--line);}
  .tx-actions label {display:flex;align-items:center;gap:6px;}
  .tx-actions.in-bar {padding:0;border-bottom:0;gap:6px;flex-wrap:nowrap;}
  .vhead.hidden-head {display:none;}
  .tabs-box {display:flex;align-items:center;}
  .lang {display:flex;align-items:center;gap:8px;width:min(720px,100%);}
  .tx-actions.in-bar :global(select) {max-width:120px;}

  .tx { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .tx :global(#tx-editor-view) { flex: 1; min-height: 0; }
  .drop-view { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 48px 40px; }
  .drop {
    border-radius: 16px; border: 1.5px dashed var(--line-strong); background: var(--bg-sunken);
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--fg);
  }
  .drop svg { color: var(--accent-fg); margin-bottom: 6px; }
  .drop strong { font-size: 15px; }
  .drop:hover:not(:disabled), .drop.over { border-color: var(--accent); background: var(--accent-soft); }
  .drop.busy { cursor: progress; }
  .model { width: min(720px, 100%); display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 16px; }
  .mt { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; }
  .err { color: var(--danger-fg); }
  .status { width: min(720px, 100%); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  .status.err { background: var(--danger-bg); border-color: var(--danger-line); color: var(--danger-fg); }
  .resume { width: min(720px, 100%); padding: 14px 16px; display: flex; align-items: center; gap: 10px; }
  .recent { width: min(720px, 100%); display: flex; flex-direction: column; gap: 8px; }
  .rh { display: flex; align-items: baseline; }
  .rr { display: flex; align-items: center; gap: 6px; padding: 4px 8px 4px 4px; }
  .ro { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 8px 10px; border: 0; background: none; color: var(--fg); text-align: left; border-radius: 8px; }
  .ro:hover { background: var(--hover); }
  .ro :global(svg) { color: var(--accent-fg); flex-shrink: 0; }
  .rt { display: flex; flex-direction: column; min-width: 0; }
</style>
