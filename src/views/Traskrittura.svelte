<script>
  // Traskrittura: pick or drop a video → transcribe (Python sidecar) → the
  // subtitle editor (src/subtitles/editor.js), which brings its own markup.
  import { onMount, untrack } from 'svelte';
  import { updateStudioJob } from '../lib/studio-jobs.svelte.js';
  import Modal from '../components/Modal.svelte';
  import { projects, saveProject, exportProject, importProject, eventWork } from '../lib/projects.svelte.js';
  import MenuButton from '../components/MenuButton.svelte';
  import { parseSrt } from '../subtitles/import.js';
  import { wordsFromSidecar } from '../subtitles/model.js';
  import DropZone from '../components/DropZone.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Item from '$lib/components/ui/item/index.js';
  import * as NativeSelect from '$lib/components/ui/native-select/index.js';
  import AudioIcon from '@lucide/svelte/icons/audio-lines';
  import CaptionsIcon from '@lucide/svelte/icons/captions';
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
  const anchors = new Map();        // where each of those lives while no file is open

  // With a file open the header row's pieces move into the editor's top bar (one bar instead of two); back on close.
  function relocate(el, slotSel) {
    if (!el || !root) return;
    if (!anchors.has(el)) { const a = document.createComment(''); el.before(a); anchors.set(el, a); }
    const slot = root.querySelector(slotSel);
    if (open && slot) slot.appendChild(el);
    else if (anchors.get(el).parentNode) anchors.get(el).after(el);
  }
  $effect(() => { open; relocate(actionsEl, '#sub-bar-slot'); });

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
  <div class="vhead flex items-center justify-end gap-2" class:hidden={open} data-sc>
    <div class="tx-actions flex items-center gap-2" bind:this={actionsEl} data-sc>
      <MenuButton label="Proġett" items={projectItems} align="right" />
    </div>
  </div>
  {#if missing}
    <div class="px-4 pt-3" data-sc><Alert.Root><Alert.Description class="flex items-center gap-3">Il-file ma nstabx. Il-bidliet tiegħek għadhom miżmuma.<Button variant="outline" size="sm" onclick={()=>locate(missing.path)}>Sib il-file…</Button></Alert.Description></Alert.Root></div>
  {/if}
  {#if !open}
    <div class="scroll flex min-h-0 flex-1 flex-col items-center gap-4 overflow-y-auto px-10 py-12" data-sc>
      {#if needsModel}
        <Card.Root class="w-full max-w-2xl shrink-0" role="status">
          <Card.Header>
            <Card.Title>{MD.names[MALTESE]}</Card.Title>
            <Card.Description>{malteseModel.downloading ? `${MD.downloading} ${malteseModel.pct}%` : MD.tx_need}</Card.Description>
            <Card.Action><Button onclick={getModel} disabled={malteseModel.downloading}>{malteseModel.downloading ? `${malteseModel.pct}%` : MD.download}</Button></Card.Action>
          </Card.Header>
          {#if malteseModel.downloading || malteseModel.error}
            <Card.Content class="flex flex-col gap-2">
              {#if malteseModel.downloading}<Progress value={malteseModel.pct} />{/if}
              {#if malteseModel.error}<p class="text-destructive text-sm">{malteseModel.error}</p>{/if}
            </Card.Content>
          {/if}
        </Card.Root>
      {/if}
      <DropZone icon={AudioIcon} class="w-full max-w-2xl shrink-0" {over} disabled={processing} onclick={pick}
        title={processing ? 'Qed jittraskrivi…' : "Waqqa' video jew audio hawn"}
        hint={processing ? baseName(videoPath) : 'jew ikklikkja biex tagħżel · .mp4 .mov .mp3 .wav · bil-Malti'} />

      <Field.Field orientation="horizontal" class="w-full max-w-2xl">
        <Field.Label for="tx-lang">Lingwa</Field.Label>
        <NativeSelect.Root id="tx-lang" bind:value={language} disabled={processing}>{@render languages()}</NativeSelect.Root>
      </Field.Field>

      {#if status}
        <Alert.Root class="w-full max-w-2xl" role="status" variant={statusTone === 'error' ? 'destructive' : 'default'}>
          <Alert.Description class="flex flex-col gap-3">
            <span>{status}</span>
            {#if pct !== null}<Progress value={pct < 0 ? 35 : pct} class={pct < 0 ? 'animate-pulse' : ''} />{/if}
            {#if processing}
              <div><Button variant="outline" size="sm" onclick={cancelTx}>Ikkanċella</Button></div>
              <span class="text-muted-foreground text-xs">L-ewwel darba jista' jdum aktar għax jgħabbi il-model.</span>
            {/if}
          </Alert.Description>
        </Alert.Root>
      {/if}

      {#if resume}
        <Card.Root class="w-full max-w-2xl shrink-0" role="alertdialog" aria-labelledby="rs-t">
          <Card.Header>
            <Card.Title id="rs-t">{SUB.resume_title(baseName(resume.path))}</Card.Title>
            <Card.Description>{SUB.resume_meta(ago(resume.saved.savedAt || Date.now()), resume.saved.cues.length)}</Card.Description>
          </Card.Header>
          <Card.Footer class="justify-end gap-2">
            <Button variant="outline" onclick={() => resume.resolve(false)}>{SUB.resume_no}</Button>
            <Button onclick={() => resume.resolve(true)}>{SUB.resume_yes}</Button>
          </Card.Footer>
        </Card.Root>
      {/if}

      {#if recent.length && !processing}
        <section class="flex w-full max-w-2xl flex-col gap-2" aria-label="Riċenti">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-muted-foreground text-sm font-medium">Riċenti</h2>
            <Button variant="link" size="sm" onclick={() => { if (armed !== '*') { armed = '*'; setTimeout(() => { if (armed === '*') armed = ''; }, 3000); return; } armed = ''; clearSavedSessions(); recent = []; toast(SUB.recent_cleared, 'ok'); }}>{armed === '*' ? SUB.recent_confirm : SUB.recent_clear}</Button>
          </div>
          {#each recent as r (r.path)}
            <Item.Root variant="outline" size="sm">
              <button type="button" class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md text-left" title={r.path} onclick={async () => { const s = await loadSavedSession(r.path); if (s) openSaved(r.path, s); }}>
                <Item.Media variant="icon"><CaptionsIcon /></Item.Media>
                <Item.Content>
                  <Item.Title class="truncate">{r.name}</Item.Title>
                  <Item.Description>{SUB.resume_meta(ago(r.savedAt), r.cues)}</Item.Description>
                </Item.Content>
              </button>
              <Item.Actions>
                <Button variant="ghost" size="sm" onclick={()=>locate(r.path)}>Sib il-file…</Button>
                <Button variant="ghost" size="sm" title={SUB.recent_confirm_t} aria-label={SUB.recent_delete(r.name)} onclick={() => del(r.path)}>{armed === r.path ? SUB.recent_confirm : 'Ħassar'}</Button>
              </Item.Actions>
            </Item.Root>
          {/each}
        </section>
      {/if}
    </div>
  {/if}

  <div id="tx-editor-view" class="sub-editor" bind:this={root} hidden={!open}>
    {@html editorHtml}
  </div>
</div>

{#snippet languages()}
  <NativeSelect.Option value="mt">Malti</NativeSelect.Option>
  <NativeSelect.Option value="en">English</NativeSelect.Option>
  <NativeSelect.Option value="it">Italiano</NativeSelect.Option>
  <NativeSelect.Option value="auto">Agħraf il-lingwa</NativeSelect.Option>
{/snippet}

{#if passage}
  <Modal sc title="Erġa’ traskrivi l-passaġġ" onclose={()=>{if(!processing) {passage=null;replacement=null;}}} width={680}>
    <div class="flex flex-col gap-4">
      <Field.Group class="grid grid-cols-3 gap-3">
        <Field.Field><Field.Label for="tx-pl">Lingwa</Field.Label><NativeSelect.Root id="tx-pl" class="w-full" bind:value={language} disabled={processing}>{@render languages()}</NativeSelect.Root></Field.Field>
        <Field.Field><Field.Label for="tx-ps">Bidu (sekondi)</Field.Label><Input id="tx-ps" type="number" min="0" step="0.1" bind:value={passage.start} disabled={processing}/></Field.Field>
        <Field.Field><Field.Label for="tx-pe">Tmiem</Field.Label><Input id="tx-pe" type="number" min="0" step="0.1" bind:value={passage.end} disabled={processing}/></Field.Field>
      </Field.Group>
      <div class="flex justify-end"><Button disabled={processing} onclick={transcribePassage}>{processing?'Qed jittraskrivi…':'Traskrivi'}</Button></div>
      {#if replacement}
        <p class="text-sm"><strong class="font-medium">Issa</strong><br/>{editor.doc.cues.filter(c=>c.end>passage.start && c.start<passage.end).map(c=>c.words.map(w=>w.text).join(' ')).join(' ')}</p>
        <p class="text-sm"><strong class="font-medium">Proposta</strong><br/>{replacement.map(w=>w.text).join(' ')}</p>
        <div class="flex justify-end"><Button onclick={()=>{try {editor.replacePassage(passage.start,passage.end,replacement);passage=null;replacement=null;}catch(e){toast(e.message,'error');}}}>Applika · tista’ tirtira</Button></div>
      {/if}
      {#if statusTone==='error'}<Alert.Root variant="destructive"><Alert.Description>{status}</Alert.Description></Alert.Root>{/if}
    </div>
  </Modal>
{/if}
<style>
  .vhead { padding: 12px 16px 0; border: 0; background: transparent; }
  .tx { flex: 1; min-height: 0; display: flex; flex-direction: column; background: var(--background); }
  .tx :global(#tx-editor-view) { flex: 1; min-height: 0; }
</style>
