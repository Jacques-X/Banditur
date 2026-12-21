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
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import XIcon from '@lucide/svelte/icons/x';
  import ExternalIcon from '@lucide/svelte/icons/external-link';
  import SearchIcon from '@lucide/svelte/icons/search';
  import LinkIcon from '@lucide/svelte/icons/link';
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

<div class="bg-background text-foreground flex min-h-0 flex-1 flex-col items-center gap-4 overflow-auto p-6" data-sc>
  <section class="flex w-full max-w-[720px] shrink-0 flex-col gap-4" aria-label="Niżżel minn YouTube">
    <h1 class="text-xl font-semibold tracking-tight">YouTube</h1>
    <Card.Root class="shrink-0"><Card.Content>
      <Field.Group class="gap-4">
        <Field.Field data-invalid={error ? 'true' : undefined}>
          <div class="flex gap-2">
            <div class="relative flex-1">
              <span class="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2">{#if action === 'search'}<SearchIcon class="size-4" />{:else}<LinkIcon class="size-4" />{/if}</span>
              <Input class="h-9 pl-8" placeholder="Waħħal link jew ikteb isem ta' kanzunetta" aria-label="Link ta' YouTube jew isem ta' kanzunetta" bind:value={url}
                onkeydown={(e) => { if (e.key === 'Enter') submit(); }} aria-invalid={error ? 'true' : undefined} />
            </div>
            <Button size="lg" disabled={searching} onclick={submit}>{searching ? 'Qed infittex…' : action === 'search' ? 'Fittex' : current && action === 'download' ? 'Żid fil-queue' : 'Niżżel'}</Button>
          </div>
          {#if error}<Field.Error>{error}</Field.Error>{/if}
        </Field.Field>
        <div class="flex flex-wrap items-end gap-4">
          <ToggleGroup.Root type="single" variant="outline" aria-label="Format" value={format} onValueChange={(v) => { if (v) format = v; }}>
            <ToggleGroup.Item value="mp4">Video (MP4)</ToggleGroup.Item>
            <ToggleGroup.Item value="mp3">Awdjo (MP3)</ToggleGroup.Item>
          </ToggleGroup.Root>
          <div class="min-w-60 flex-1"><FolderField id="yt-dir" label="Fejn" bind:value={folder} /></div>
        </div>
        <Field.Description>{format === 'mp4' ? 'L-aħjar kwalità ta\' video u audio, f\'MP4.' : 'Audio biss, MP3 ta\' 192 kbps.'}</Field.Description>
      </Field.Group>
    </Card.Content></Card.Root>
  </section>

  {#if searched}
    <section class="flex w-full max-w-[720px] shrink-0 flex-col gap-2" aria-label="Riżultati tat-tiftix">
      {#each results as r (r.id)}
        {@const busy = busyOf(r)}
        {@const failed = failedOf(r)}
        <Card.Root size="sm" class="shrink-0"><Card.Content class="flex items-center gap-3">
          <div class="bg-muted relative h-[54px] w-24 flex-none overflow-hidden rounded-md" aria-hidden="true">
            {#if r.thumbnail}<img class="size-full object-cover" src={r.thumbnail} alt="" loading="lazy" referrerpolicy="no-referrer" />{/if}
            {#if r.duration_s}<span class="absolute right-1 bottom-1 rounded bg-black/75 px-1 font-mono text-[11px] text-white">{durationLabel(r.duration_s)}</span>{/if}
          </div>
          <div class="grid min-w-0 flex-1 gap-0.5">
            <strong class="truncate font-medium" title={r.title}>{r.title}</strong>
            <span class="text-muted-foreground truncate text-xs">{r.channel}</span>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="Iftaħ fil-browser" title="Iftaħ fil-browser" onclick={() => openUrl(r.url)}><ExternalIcon /></Button>
          {#if busy}
            <span class="text-muted-foreground min-w-24 flex-none text-right text-xs">Qed jinżel…{busy.state === 'run' ? ` ${Math.round(busy.pct)}%` : ''}</span>
          {:else if doneByUrl[r.url]}
            <Button variant="outline" onclick={() => openPath(doneByUrl[r.url])}>✓ Iftaħ</Button>
          {:else}
            <Button onclick={() => enqueue(r.url)}>{failed ? 'Erġa’ pprova' : `Niżżel ${format.toUpperCase()}`}</Button>
          {/if}
        </Card.Content></Card.Root>
      {:else}
        <p class="text-muted-foreground py-3 text-center text-sm">Ma nstab xejn għal “{searched}”.</p>
      {/each}
    </section>
  {/if}

  {#if last || shown.length}
    <section class="flex w-full max-w-[720px] shrink-0 flex-col gap-2" aria-label="Downloads">
      {#if last}
        <Card.Root size="sm" class="shrink-0"><Card.Content class="flex min-w-0 items-center gap-2">
          <span aria-hidden="true">✓</span><strong class="truncate font-medium">{last.title || last.url}</strong><Badge variant="outline">{last.format.toUpperCase()}</Badge><span class="flex-1"></span>
          <Button variant="link" size="sm" class="h-auto px-0" onclick={() => openPath(last.path)}>Iftaħ il-file</Button>
          <Button variant="link" size="sm" class="h-auto px-0" onclick={() => { handoffTx.open = last.path; openTool('traskrittura'); }}>Traskrivi</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Agħlaq" onclick={() => (last = null)}><XIcon /></Button>
        </Card.Content></Card.Root>
      {/if}
      {#each shown as it (it.id)}
        <Card.Root size="sm" class="shrink-0 {it.state === 'error' ? 'ring-destructive/50' : ''}"><Card.Content class="grid gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <strong class="truncate font-medium">{it.title || it.url}</strong>
            <Badge variant="outline">{it.format.toUpperCase()}</Badge>
            <span class="flex-1"></span>
            {#if it.state === 'run'}<span class="text-muted-foreground font-mono text-xs">{Math.round(it.pct)}%</span>
            {:else if it.state === 'prep'}<span class="text-muted-foreground text-xs">{it.note}</span>
            {:else if it.state === 'convert'}<span class="text-muted-foreground text-xs">{YT.converting(it.format.toUpperCase())}</span>
            {:else if it.state === 'queued'}<span class="text-muted-foreground text-xs">Fil-queue</span>{:else}<span class="text-destructive text-xs">{it.message}</span>{/if}
            {#if ['prep','run','convert','queued'].includes(it.state)}<Button variant="link" size="sm" class="h-auto px-0" onclick={() => cancel(it)}>Ikkanċella</Button>{:else if ['error','interrupted','cancelled'].includes(it.state)}<Button variant="link" size="sm" class="h-auto px-0" onclick={() => retry(it)}>Erġa’ pprova</Button><Button variant="link" size="sm" class="h-auto px-0" onclick={() => dismiss(it)}>Neħħi</Button>{/if}
          </div>
          {#if ['prep','run','convert'].includes(it.state)}
            <Progress value={it.pct} class={it.state !== 'run' ? 'animate-pulse' : ''} />
          {/if}
        </Card.Content></Card.Root>
      {/each}
    </section>
  {/if}
</div>
