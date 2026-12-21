<script module>
  // The last search, kept while the app is open (not saved to disk).
  const session = { q: '', results: [], searched: '' };
  // Hits per search text (lower case), kept while the app is open: the same search again answers at once.
  // Capped, oldest first out. `warmed` makes sure the search is prepared only once per launch.
  const cache = new Map();
  const CACHE_MAX = 30;
  let warmed = false;
</script>

<script>
  import { onMount } from 'svelte';
  import { updateStudioJob } from '../lib/studio-jobs.svelte.js';
  import { openTool } from '../lib/app.svelte.js';
  import { handoffTx } from './traskrittura/handoff.svelte.js';
  import Icon from '../components/Icon.svelte';
  import FolderField from '../components/FolderField.svelte';
  import { app, ls, toast } from '../lib/app.svelte.js';
  import { invoke, listen, openPath, openUrl, openDialog, notify } from '../lib/tauri.js';
  import { fieldAction, durationLabel, cleanResults } from './youtube/query.js';
  import { YT, friendlyError } from '../strings.js';

  let { active } = $props();
  let url = $state(session.q);          // the one field: a link to download, or a song name to search
  let results = $state(session.results); // hits of the last search
  let searched = $state(session.searched); // the text those hits were for
  let searching = $state(false);
  let doneByUrl = $state({});            // link → file, for the rows that finished
  const action = $derived(fieldAction(url));
  let format = $state(ls.get('banditur_yt_format', 'mp4'));
  let folder = $state(ls.get('banditur_yt_dir', ''));
  let error = $state('');
  // Downloads still in hand, newest first: { id, url, format, state: queued|prep|run|convert|error|interrupted, pct, title, path, message }.
  // No history: a finished download leaves the list (the last one stays as `last` with its actions until dismissed),
  // and only unfinished or failed ones are remembered across launches.
  const OPEN = ['queued', 'prep', 'run', 'convert', 'error', 'interrupted'];
  let items = $state(ls.list('banditur_downloads').map(i=>({...i,state:['run','prep','convert','queued'].includes(i.state)?'interrupted':i.state})).filter(i=>OPEN.includes(i.state)));
  let last = $state(null);
  const shown = $derived(items.filter(i => OPEN.includes(i.state)));
  let pumping=false;
  // Only the latest downloads are remembered, so the saved list cannot grow without end.
  let downloadTimer = 0, lastDownloadStates = '';
  function saveDownloads() {
    clearTimeout(downloadTimer); downloadTimer = 0;
    ls.set('banditur_downloads', JSON.stringify(items.filter(i => OPEN.includes(i.state)).slice(0, 50)));
  }
  $effect(() => {
    // Reading the snapshot tracks progress; changes in queue/state are saved immediately.
    const snapshot = JSON.stringify(shown.slice(0, 50));
    const states = JSON.stringify(shown.slice(0, 50).map(i => [i.id, i.state]));
    if (states !== lastDownloadStates) {
      lastDownloadStates = states;
      clearTimeout(downloadTimer); downloadTimer = 0;
      ls.set('banditur_downloads', snapshot);
    } else if (!downloadTimer) downloadTimer = setTimeout(saveDownloads, 1000);
  });
  onMount(() => {
    const flush = () => { if (downloadTimer) saveDownloads(); };
    addEventListener('pagehide', flush);
    return () => { removeEventListener('pagehide', flush); flush(); };
  });
  const current = $derived(items.find(i => ['prep','run','convert'].includes(i.state)));

  $effect(() => { session.q = url; session.results = results; session.searched = searched; });
  $effect(() => { ls.set('banditur_yt_format', format); });
  $effect(() => { if (folder) ls.set('banditur_yt_dir', folder); });

  onMount(() => {
    // Get the search ready in the background (yt-dlp fetched and loaded once) so the first search is not the slow one.
    // Silent on purpose: no message, and a failure here is ignored; the search itself shows real problems.
    if (!warmed) { warmed = true; invoke('yt_warm').catch(() => {}); }
  });

  onMount(() => {
    const un = listen('yt-update', e => {
      const p = e.payload;
      if (p.job_id === 'yt-search') return;   // tool downloads for a search say nothing about a download
      const it = items.find(i => i.id===p.job_id) || items.find(i => ['prep','run','convert'].includes(i.state));
      if (!it) return;
      updateStudioJob(it.id,{kind:'youtube',name:it.title || it.url,state:p.type==='done'?'done':p.type==='error'?'failed':'running',progress:p.value || 0,path:p.path || ''});
      if (p.type === 'preparing') { it.state = 'prep'; it.note = p.message || ''; }
      else if (p.type === 'progress') { it.state = 'run'; it.pct = p.value ?? 0; }
      else if (p.type === 'converting') { it.state = 'convert'; it.pct = 99; }
      else if (p.type === 'done') { Object.assign(it, { state: 'done', pct: 100, title: p.title || it.url, path: p.path || '' }); app.busy.youtube = false; doneByUrl[it.url] = p.path || ''; last = { ...it }; items.splice(items.indexOf(it), 1); notify('Download lest', it.title); }
      else if (p.type === 'error') { Object.assign(it, { state: 'error', message: friendlyError(p.message || '') }); app.busy.youtube = false; notify('Id-download falla', it.title || it.url); }
    });
    return () => un.then(f => f());
  });

  async function submit() {
    error = '';
    const act = fieldAction(url);
    if (act === 'empty') { error = 'Waħħal link jew ikteb isem ta\' kanzunetta.'; return; }
    if (act === 'search') { await search(url.trim()); return; }
    if (await enqueue(url.trim())) url = '';
  }
  async function search(q) {
    if (searching) return;
    const key = q.toLowerCase();
    if (cache.has(key)) { results = cache.get(key); searched = q; error = ''; return; }
    searching = true; error = '';
    try {
      results = cleanResults(await invoke('yt_search', { query: q, limit: 5 }));
      searched = q;
      cache.delete(key); cache.set(key, results);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    } catch (e) { error = friendlyError(String(e?.message || e)); }
    finally { searching = false; }
  }
  /** Put a link in the queue (asks for the folder first). Returns false when the user gave none. */
  async function enqueue(u) {
    if (!folder) {
      const picked = await openDialog({ directory: true, title: YT.choose_output });
      if (!picked) return false;
      folder = picked;
    }
    const item = { id: crypto.randomUUID(), url: u, format, folder, state: 'queued', pct: 0, title: '', path: '', message: '' };
    items.unshift(item);
    delete doneByUrl[u];
    updateStudioJob(item.id,{kind:'youtube',name:u,state:'queued'});pump();
    return true;
  }
  // A result row's own state: waiting/downloading, finished (with its file), or nothing yet.
  const busyOf = (r) => items.find(i => i.url === r.url && ['queued','prep','run','convert'].includes(i.state));
  const failedOf = (r) => items.find(i => i.url === r.url && ['error','interrupted'].includes(i.state));
  async function pump() {
    if(pumping)return;
    const it=[...items].reverse().find(i=>i.state==='queued');if(!it)return;
    pumping=true;it.state='run';app.busy.youtube=true;
    try {await invoke('yt_download',{url:it.url,outputDir:it.folder,format:it.format,jobId:it.id});}
    catch(e){it.state=it.cancelled?'cancelled':'error';it.message=friendlyError(String(e));updateStudioJob(it.id,{kind:'youtube',name:it.url,state:it.state==='error'?'failed':'cancelled',error:it.message});}
    finally {app.busy.youtube=false;pumping=false;pump();}
  }
  async function cancel(it) {
    if(it.state==='queued'){it.state='cancelled';updateStudioJob(it.id,{state:'cancelled'});return;}
    it.cancelled=true;try{await invoke('cancel_download',{id:it.id});}catch(e){toast(String(e),'error');}
  }
  function dismiss(it){it.state='cancelled';updateStudioJob(it.id,{state:'cancelled'});}
  function retry(it){it.cancelled=false;it.state='queued';it.pct=0;updateStudioJob(it.id,{kind:'youtube',name:it.url,state:'queued'});pump();}

</script>

<div class="yt scroll">
  <section class="card main" aria-label="Niżżel minn YouTube">
    <div><h1>YouTube</h1></div>
    <div class="row">
      <label class="url" class:invalid={!!error}>
        <Icon name={action === 'search' ? 'search' : 'link'} size={16} />
        <input type="text" placeholder="Waħħal link jew ikteb isem ta' kanzunetta" aria-label="Link ta' YouTube jew isem ta' kanzunetta" bind:value={url}
               onkeydown={e => { if (e.key === 'Enter') submit(); }} aria-invalid={error ? 'true' : undefined} />
      </label>
      <button class="btn primary lg" type="button" disabled={searching} onclick={submit}>{searching ? 'Qed infittex…' : action === 'search' ? 'Fittex' : current && action === 'download' ? 'Żid fil-queue' : 'Niżżel'}</button>
    </div>
    {#if error}<span class="field-error" role="alert">{error}</span>{/if}
    <div class="row bottom">
      <div class="seg" role="group" aria-label="Format">
        <button type="button" aria-pressed={format === 'mp4'} onclick={() => (format = 'mp4')}>Video (MP4)</button>
        <button type="button" aria-pressed={format === 'mp3'} onclick={() => (format = 'mp3')}>Awdjo (MP3)</button>
      </div>
      <div class="dest"><FolderField id="yt-dir" label="Fejn" bind:value={folder} /></div>
    </div>
    <p class="help">{format === 'mp4' ? 'L-aħjar kwalità ta\' video u audio, f\'MP4.' : 'Audio biss, MP3 ta\' 192 kbps.'}</p>
  </section>

  {#if searched}
    <section class="results" aria-label="Riżultati tat-tiftix">
      {#each results as r (r.id)}
        {@const busy = busyOf(r)}
        {@const failed = failedOf(r)}
        <div class="hit card">
          <div class="thumb" aria-hidden="true">
            {#if r.thumbnail}<img src={r.thumbnail} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
            {#if r.duration_s}<span class="dur mono">{durationLabel(r.duration_s)}</span>{/if}
          </div>
          <div class="meta">
            <strong class="line" title={r.title}>{r.title}</strong>
            <span class="muted small line">{r.channel}</span>
          </div>
          <button class="btn ghost icon sm" type="button" aria-label="Iftaħ fil-browser" title="Iftaħ fil-browser" onclick={() => openUrl(r.url)}>↗</button>
          {#if busy}
            <span class="state muted small">Qed jinżel…{busy.state === 'run' ? ` ${Math.round(busy.pct)}%` : ''}</span>
          {:else if doneByUrl[r.url]}
            <button class="btn" type="button" onclick={() => openPath(doneByUrl[r.url])}>✓ Iftaħ</button>
          {:else}
            <button class="btn primary" type="button" onclick={() => enqueue(r.url)}>{failed ? 'Erġa’ pprova' : `Niżżel ${format.toUpperCase()}`}</button>
          {/if}
        </div>
      {:else}
        <p class="muted none">Ma nstab xejn għal “{searched}”.</p>
      {/each}
    </section>
  {/if}

  {#if last || shown.length}
    <section class="list" aria-label="Downloads">
      {#if last}
        <div class="item card">
          <div class="ih">
            <span class="ok small">✓</span><strong class="truncate">{last.title || last.url}</strong><span class="pill">{last.format.toUpperCase()}</span><span class="spacer"></span>
            <button class="link small" type="button" onclick={() => openPath(last.path)}>Iftaħ il-file</button>
            <button class="link small" type="button" onclick={()=>{handoffTx.open=last.path;openTool('traskrittura');}}>Traskrivi</button>
            <button class="btn ghost icon sm" type="button" aria-label="Agħlaq" onclick={() => (last = null)}><Icon name="x" size={13} /></button>
          </div>
        </div>
      {/if}
      {#each shown as it (it.id)}
        <div class="item card" class:err={it.state === 'error'}>
          <div class="ih">
            <strong class="truncate">{it.title || it.url}</strong>
            <span class="pill">{it.format.toUpperCase()}</span>
            <span class="spacer"></span>
            {#if it.state === 'run'}<span class="mono muted">{Math.round(it.pct)}%</span>
            {:else if it.state === 'prep'}<span class="muted small">{it.note}</span>
            {:else if it.state === 'convert'}<span class="muted small">{YT.converting(it.format.toUpperCase())}</span>
            {:else if it.state==='queued'}<span class="muted small">Fil-queue</span>{:else}<span class="small" style="color: var(--danger-fg)">{it.message}</span>{/if}
            {#if ['prep','run','convert','queued'].includes(it.state)}<button class="link small" onclick={()=>cancel(it)}>Ikkanċella</button>{:else if ['error','interrupted','cancelled'].includes(it.state)}<button class="link small" onclick={()=>retry(it)}>Erġa’ pprova</button><button class="link small" onclick={()=>dismiss(it)}>Neħħi</button>{/if}
          </div>
          {#if ['prep','run','convert'].includes(it.state)}
            <div class="progress" class:indeterminate={it.state !== 'run'}><span style="width: {it.pct}%"></span></div>
          {/if}
        </div>
      {/each}
    </section>
  {/if}
</div>

<style>
  .yt { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 20px; padding: 48px 40px; background: var(--bg-sunken); }
  .main { width: min(720px, 100%); padding: 28px; display: flex; flex-direction: column; gap: 16px; }
  .row { display: flex; gap: 10px; align-items: center; }
  .row.bottom { align-items: flex-end; }
  .results { width: min(720px, 100%); display: flex; flex-direction: column; gap: 8px; }
  .hit { display: flex; align-items: center; gap: 12px; padding: 10px 12px; }
  .thumb { position: relative; flex: none; width: 96px; height: 54px; border-radius: 6px; background: var(--track); overflow: hidden; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .dur { position: absolute; right: 4px; bottom: 4px; padding: 0 5px; border-radius: 4px; background: rgba(0, 0, 0, .75); color: #fff; font-size: 11px; }
  .meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .line { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state { flex: none; min-width: 90px; text-align: right; }
  .none { text-align: center; padding: 12px; }
  .url { flex: 1; display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: 9px; background: var(--lg-input); color: var(--lg-muted); }
  .url:focus-within { border-color: var(--lg-accent); box-shadow: var(--focus); }
  .url.invalid { border-color: var(--danger); }
  .url input { flex: 1; border: 0; outline: none; background: transparent; color: var(--fg); font-family: var(--font-mono); font-size: 12px; }
  .dest { flex: 1; }
  .list { width: min(720px, 100%); display: flex; flex-direction: column; gap: 8px; }
  .item { padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; }
  .item.err { background: var(--danger-bg); border-color: var(--danger-line); }
  .ih { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .ok { color: var(--ok-fg); }
</style>
