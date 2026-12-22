<script>
  // Brand guide: logos, colours, fonts, formats, templates, a LUT folder, tone and do/don't. Tabs for Soċjetà
  // (the main brand, with seasonal sub-brands under it) and for each committee's sub-brand (brand/sub-brands.js). Kept per profile on this computer (brand/brand.js); files are pasted Google Drive links that the
  // app only opens (no Drive access, DECISIONS.md 2026-12-07). "Biddel" edits a draft; "Issejvja" stores it.
  // While signed in to the own server the guide is read from /v1/admin/brand-guide and saved back with
  // PUT (partial + revision); a 409 reloads the server copy and lets the user re-apply. Signed out, the
  // local per-profile guide below stays exactly as it was. Server mapping: views/brand/server-brand.js.
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import PenIcon from '@lucide/svelte/icons/pencil';
  import ImageIcon from '@lucide/svelte/icons/image';
  import DownloadIcon from '@lucide/svelte/icons/download';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import TrashIcon from '@lucide/svelte/icons/trash-2';
  import ExternalIcon from '@lucide/svelte/icons/external-link';
  import FolderIcon from '@lucide/svelte/icons/folder';
  import { app, ls, toast, confirm } from '../lib/app.svelte.js';
  import { openUrl } from '../lib/tauri.js';
  import { store, cal, load } from './kalendarju/calendar.svelte.js';
  import { SERVER_MARKER } from './kalendarju/server-store.js';
  import { storageKey, parse, clean, newId, driveLink, isDriveFolder, thumbnailUrl, rgbOf, readableOn, sizeLabel, ratioOf, campaignColours, defaults } from './brand/brand.js';
  import { server } from '../lib/server/session.svelte.js';
  import { request } from '../lib/server/client.js';
  import { defaultProfileId } from '../lib/server/profiles.js';
  import { fromGuide, toPutBody } from './brand/server-brand.js';
  import { subsKey, parseSubs, newSub, withFallback } from './brand/sub-brands.js';
  import { SUBS_PATH, migratedKey, fromServerList, fromServerBrand, createBody, patchBody, migrationPlan } from './brand/server-subs.js';
  import { BRAND_SERVER, serverError } from '../strings.js';

  let { active } = $props();
  let saved = $state(parse(ls.get(storageKey(app.profileId), '')));
  let draft = $state(null);           // a copy being edited, or null
  let loadedFor = app.profileId;
  let campaigns = $state([]);
  let broken = $state({});            // thumbnails Drive refused → plain card
  let srv = $state(null);             // the server guide's view model, or null (signed out / load failed)
  let srvError = $state('');
  let srvTried = false;

  let subs = $state(parseSubs(ls.get(subsKey(app.profileId), '')));
  let committee = $state('');         // '' = Soċjetà
  let season = $state('');            // '' = Soċjetà's main brand
  let draftName = $state('');
  let subsLoaded = $state(false);     // the committee and season brands are the server's (signed in, read ok)
  let subsTried = false;
  const subsOnServer = $derived(server.signedIn && subsLoaded);

  const current = $derived(committee ? subs.committees.find((x) => x.id === committee) : subs.seasons.find((x) => x.id === season));
  const isMain = $derived(!current);
  const isSeason = $derived(!committee && !!current);
  const serverMode = $derived(server.signedIn && srv !== null && isMain);
  // The server guide has no templates/sizes/LUT/tone fields: while signed out (or while the read
  // failed) the screen renders the local guide, never the server-shaped one.
  const main = $derived(serverMode ? (srv ?? saved) : saved);
  // A season borrows from Soċjetà whatever it lacks; signed in, the colours and fonts are the server's.
  const seasonView = $derived(isSeason ? withFallback(current.guide, server.signedIn && srv ? { ...saved, colours: srv.colours, fonts: srv.fonts } : saved) : null);
  const g = $derived(draft ?? (isMain ? main : (seasonView?.guide ?? current.guide)));
  const borrowed = $derived(!draft && seasonView ? seasonView.from : new Set());
  const editing = $derived(draft !== null);
  const campaignSwatches = $derived(committee ? [] : campaignColours(campaigns));

  function show(c, s = '') { committee = c; season = s; draft = null; broken = {}; }
  // Signed out the brands live in localStorage; signed in the server's copy is shown and the local one stays as it was.
  const storeSubs = () => { if (!subsOnServer) ls.set(subsKey(app.profileId), JSON.stringify($state.snapshot(subs))); };
  // Signed in: the brands of the committees and seasons are the server's, read once per sign-in. The first time,
  // the ones kept on this computer that the server lacks are uploaded (never again: a brand removed later stays removed).
  async function loadSubs() {
    let remote = fromServerList(await request('GET', SUBS_PATH));
    const flag = migratedKey(app.profileId);
    if (!ls.get(flag, '')) {
      const local = parseSubs(ls.get(subsKey(app.profileId), ''));
      let failed = 0;
      for (const { kind, sub } of migrationPlan(local, remote)) {
        try { await request('POST', SUBS_PATH, { body: createBody(kind, sub.name, sub.guide) }); } catch { failed++; }
      }
      if (failed) toast(BRAND_SERVER.subs_upload_failed(failed), 'warn');
      else ls.set(flag, '1');
      remote = fromServerList(await request('GET', SUBS_PATH));
    }
    subs = remote;
    subsLoaded = true;
    show('');
  }
  async function reloadSubs() {
    try { subs = fromServerList(await request('GET', SUBS_PATH)); } catch { /* keeps what is shown */ }
  }
  async function addSub(kind) {
    if (editing) await save();
    const list = kind === 'committees' ? subs.committees : subs.seasons;
    let item = newSub(kind === 'committees' ? 'Kumitat ġdid' : 'Staġun ġdid');
    if (subsOnServer) {
      // The name must be free on the server: "Kumitat ġdid 2", …
      let n = 1;
      const taken = (t) => list.some((x) => x.name.toLowerCase() === t.toLowerCase());
      while (taken(n === 1 ? item.name : `${item.name} ${n}`)) n++;
      if (n > 1) item = { ...item, name: `${item.name} ${n}` };
      try { item = fromServerBrand(await request('POST', SUBS_PATH, { body: createBody(kind, item.name, item.guide) })); } catch (e) { toast(serverError(e), 'error'); return; }
    }
    list.push(item);
    storeSubs();
    if (kind === 'committees') show(item.id); else show('', item.id);
    edit();
  }
  async function removeSub() {
    const { id, name } = current;
    if (!(await confirm(`Tneħħi “${name}” bil-kontenut kollu tiegħu?`, { yes: 'Neħħi', no: 'Żomm', danger: true }))) return;
    const kind = committee ? 'committees' : 'seasons';
    if (subsOnServer) {
      try { await request('DELETE', `${SUBS_PATH}/${id}`); } catch (e) { if (e.status !== 404) { toast(serverError(e), 'error'); return; } }
    }
    subs[kind] = subs[kind].filter((x) => x.id !== id);
    storeSubs();
    show('');
  }

  $effect(() => {
    const id = app.profileId;
    if (!active) return;
    // Campaign colours come from the lists on screen: the server's while signed in (loaded once
    // when the view opens), the local store when signed out, exactly as before.
    if (server.signedIn && cal.loadedFor !== SERVER_MARKER) untrack(load);
    untrack(() => {
      if (id !== loadedFor) { loadedFor = id; saved = parse(ls.get(storageKey(id), '')); subs = parseSubs(ls.get(subsKey(id), '')); show(''); }
    });
    try { campaigns = server.signedIn ? cal.campaigns : store.list(id).campaigns; } catch { campaigns = []; }
  });

  // Signed in: read the server guide once per sign-in; a failed read falls back to the local copy.
  $effect(() => {
    if (!active) return;
    untrack(async () => {
      if (!server.signedIn) {
        const wasServer = subsLoaded;
        srv = null; srvError = ''; srvTried = false; draft = null; subsTried = false; subsLoaded = false;
        if (wasServer) { subs = parseSubs(ls.get(subsKey(app.profileId), '')); show(''); }
        return;
      }
      if (!subsTried) {
        subsTried = true;
        try { await loadSubs(); } catch (e) { toast(serverError(e), 'error'); }
      }
      if (srvTried) return;
      srvTried = true;
      try {
        srv = fromGuide(await request('GET', '/v1/admin/brand-guide', { query: { profile_id: defaultProfileId() } }));
        srvError = '';
      } catch (e) {
        srvError = serverError(e);
        toast(srvError, 'error');
      }
    });
  });

  const edit = () => { draft = $state.snapshot(current ? current.guide : g); draftName = current?.name ?? ''; };
  // The server's guide holds colours, fonts, logos and one notes text: the built-in starter fills those,
  // and its sizes, do's, don'ts and tone go into the notes text.
  function starterGuide() {
    const d = defaults();
    return {
      ...srv,
      colours: d.colours.map((c) => ({ id: c.id, name: c.name, hex: c.hex, use: c.use, role: '' })),
      fonts: d.fonts.map((f) => ({ id: f.id, name: f.name, family: f.name, weights: f.weights, use: f.use, role: '' })),
      logos: [],
      notes: [
        d.tone.voice, d.tone.rules,
        `Daqsijiet: ${d.sizes.map((x) => `${x.name} ${x.w}×${x.h}`).join(', ')}`,
        `Ħu: ${d.dos.join(' ')}`, `Tiġix: ${d.donts.join(' ')}`,
      ].join('\n\n'),
    };
  }
  async function useStarter() {
    if (!(await confirm('Din tħejji l-gwida tal-bidu fuq is-server? Dak li hemm issa fuq is-server (kuluri, fonts, logos u noti) jinbidel.', { danger: true }))) return;
    saveServer(starterGuide());
  }
  const cancel = () => { draft = null; };
  async function reloadServerGuide() {
    try { srv = fromGuide(await request('GET', '/v1/admin/brand-guide', { query: { profile_id: defaultProfileId() } })); } catch { /* the banner keeps the last error */ }
  }
  async function saveServer(d) {
    const { body, dropped } = toPutBody(d, srv.revision);
    try {
      const res = await request('PUT', '/v1/admin/brand-guide', { body });
      srv = fromGuide(res);
      draft = null;
      toast(dropped ? `${BRAND_SERVER.dropped(dropped)} ${BRAND_SERVER.saved}` : BRAND_SERVER.saved, dropped ? 'warn' : 'ok');
    } catch (e) {
      if (e.status === 409 && e.code === 'conflict') {
        // Someone else saved first: reload the server copy, drop the draft, let the user re-apply.
        await reloadServerGuide();
        draft = null;
        toast(BRAND_SERVER.stale, 'warn');
      } else {
        toast(serverError(e), 'error');
      }
    }
  }
  async function saveSub(d) {
    const sub = current;
    const kind = committee ? 'committees' : 'seasons';
    try {
      const name = draftName.trim() || sub.name;
      const res = fromServerBrand(await request('PATCH', `${SUBS_PATH}/${sub.id}`, { body: patchBody(sub.revision, { name, guide: d }) }));
      subs[kind] = subs[kind].map((x) => (x.id === res.id ? res : x));
      draft = null;
      toast(BRAND_SERVER.saved, 'ok');
    } catch (e) {
      if (e.status === 409 && e.code === 'conflict') {
        // Someone else saved first (or the name is taken): show the server's copy and let the user re-apply.
        await reloadSubs();
        draft = null;
        toast(BRAND_SERVER.sub_conflict, 'warn');
      } else toast(serverError(e), 'error');
    }
  }
  function save() {
    if (serverMode) return saveServer($state.snapshot(draft));
    if (current && subsOnServer) return saveSub($state.snapshot(draft));
    const d = $state.snapshot(draft);
    const bad = [...d.logos, ...d.templates, ...d.fonts, d.lut].filter((x) => String(x.url ?? '').trim() && !driveLink(x.url)).length;
    if (current) {
      current.guide = clean(d);
      current.name = draftName.trim() || current.name;
      storeSubs();
    } else {
      saved = clean(d);
      ls.set(storageKey(app.profileId), JSON.stringify(saved));
    }
    draft = null;
    toast(bad ? `Tiżżamm, imma ${bad} link li mhux Google Drive tneħħa.` : 'Il-brand guide tissejvjat.', bad ? 'warn' : 'ok');
  }
  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); toast(`${what} ikkupjat.`, 'ok'); } catch { toast('Ma stajtx nikkopja.', 'error'); }
  }
  const open = (url) => openUrl(url);
  const del = (list, i) => list.splice(i, 1);
  const addTo = (list, item) => list.push({ id: newId(), ...item });
</script>

<div class="brand bg-background text-foreground">
  <header class="top">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Brand guide</h1>
      <p class="text-muted-foreground">Il-marka tal-grupp f’post wieħed. Il-fajls jgħixu fi Drive; hawn il-links, il-kuluri u r-regoli.</p>
      {#if serverMode}
        <p class="text-muted-foreground text-xs">{BRAND_SERVER.hint}{srv.updatedAt ? ` · ${BRAND_SERVER.updated(new Date(srv.updatedAt).toLocaleString())}` : ''}</p>
      {/if}
      {#if srvError && !serverMode}
        <Alert.Root variant="destructive"><Alert.Description>{srvError}</Alert.Description></Alert.Root>
      {/if}
    </div>
    <div class="actions">
      {#if editing}
        <Button variant="outline" onclick={cancel}>Ikkanċella</Button>
        <Button onclick={save}>Issejvja</Button>
      {:else}
        {#if serverMode}<Button variant="outline" onclick={useStarter}>Ħejji l-gwida tal-bidu</Button>{/if}
        <Button variant="outline" onclick={edit}><PenIcon data-icon="inline-start" />Biddel</Button>
      {/if}
    </div>
  </header>

  <nav class="flex shrink-0 flex-col gap-2" aria-label="Il-marki">
    <div class="flex flex-wrap items-center gap-2">
      <Tabs.Root value={committee || 'main'} onValueChange={(v) => show(v === 'main' ? '' : v)}>
        <Tabs.List class="h-auto! flex-wrap">
          <Tabs.Trigger value="main" disabled={editing && !!committee}>Soċjetà</Tabs.Trigger>
          {#each subs.committees as c (c.id)}<Tabs.Trigger value={c.id} disabled={editing && committee !== c.id}>{c.name}</Tabs.Trigger>{/each}
        </Tabs.List>
      </Tabs.Root>
      {#if editing}<Button variant="outline" size="sm" onclick={() => addSub('committees')}><PlusIcon data-icon="inline-start" />Żid kumitat</Button>{/if}
    </div>
    {#if !committee && (subs.seasons.length || editing)}
      <div class="flex flex-wrap items-center gap-2">
        <Tabs.Root value={season || 'main'} onValueChange={(v) => show('', v === 'main' ? '' : v)}>
          <Tabs.List variant="line" class="h-auto! flex-wrap">
            <Tabs.Trigger value="main" disabled={editing && !!season}>Prinċipali</Tabs.Trigger>
            {#each subs.seasons as x (x.id)}<Tabs.Trigger value={x.id} disabled={editing && season !== x.id}>{x.name}</Tabs.Trigger>{/each}
          </Tabs.List>
        </Tabs.Root>
        {#if editing}<Button variant="outline" size="sm" onclick={() => addSub('seasons')}><PlusIcon data-icon="inline-start" />Żid staġun</Button>{/if}
      </div>
    {/if}
  </nav>

  {#if current && editing}
    <div class="flex shrink-0 flex-wrap items-end gap-2">
      <Field.Field class="w-64"><Field.Label for="b-sub">{committee ? 'Isem tal-kumitat' : 'Isem tal-istaġun'}</Field.Label><Input id="b-sub" maxlength="60" bind:value={draftName} /></Field.Field>
      <Button variant="ghost" class="text-destructive" onclick={removeSub}><TrashIcon data-icon="inline-start" />Neħħi</Button>
    </div>
  {/if}
  {#if current}
    <p class="text-muted-foreground shrink-0 text-xs">{isSeason ? 'Dak li dan l-istaġun m’għandux tiegħu jidher mill-marka ta’ Soċjetà.' : 'Il-marka ta’ dan il-kumitat.'}{server.signedIn && !subsOnServer ? ' Ma setgħux jinqraw mis-server: jidhru dawk ta’ dan il-kompjuter biss.' : ''}</p>
  {/if}

  <!-- Logos -->
  <section aria-labelledby="b-logos">
    <h2 id="b-logos" class="text-base font-semibold tracking-tight">Logos {@render from('logos')}</h2>
    {#if serverMode}<p class="text-muted-foreground text-xs">{BRAND_SERVER.logos_hint}</p>{/if}
    {#if !g.logos.length && !editing}<p class="text-muted-foreground">Għad m’hemmx logos. Żidhom bil-Biddel.</p>{/if}
    <div class="grid">
      {#each g.logos as logo, i (logo.id)}
        {@const thumb = serverMode ? '' : thumbnailUrl(logo.url, 400)}
        <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="box">
          {#if !serverMode}
            <div class="thumb">
              {#if thumb && !broken[logo.id]}<img src={thumb} alt={logo.label} onerror={() => (broken[logo.id] = true)} />{:else}<ImageIcon class="size-7" />{/if}
            </div>
          {/if}
          {#if editing}
            <Input aria-label="Isem tal-logo" bind:value={logo.label} />
            {#if !serverMode}<Input aria-label="Link ta’ Drive" placeholder="https://drive.google.com/…" bind:value={logo.url} />{/if}
            <Input aria-label="Nota" placeholder="Nota" bind:value={logo.note} />
            <Button variant="link" size="sm" class="text-destructive h-auto px-0" onclick={() => del(draft.logos, i)}>Neħħi</Button>
          {:else}
            <strong>{logo.label}</strong>
            {#if logo.note}<span class="text-muted-foreground text-xs">{logo.note}</span>{/if}
            {#if !serverMode && logo.url}<Button variant="outline" size="sm" onclick={() => open(logo.url)}><DownloadIcon data-icon="inline-start" />Niżżel</Button>
            {:else if !serverMode}<span class="text-muted-foreground text-xs">Għad m’hemmx link.</span>{/if}
          {/if}
        </Card.Content></Card.Root>
      {/each}
    </div>
    {#if editing && !serverMode}<Button variant="outline" size="sm" class="self-start" onclick={() => addTo(draft.logos, { label: 'Logo ġdid', url: '', note: '' })}><PlusIcon data-icon="inline-start" />Żid logo</Button>{/if}
  </section>

  <!-- Colours -->
  <section aria-labelledby="b-colours">
    <h2 id="b-colours" class="text-base font-semibold tracking-tight">Kuluri {@render from('colours')}</h2>
    {#if !g.colours.length && !editing}<p class="text-muted-foreground">Għad m’hemmx kuluri. Żidhom bil-Biddel.</p>{/if}
    <div class="swatches">
      {#each g.colours as c, i (c.id)}
        {#if editing}
          <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="edit-row box">
            <input type="color" aria-label="Kulur" value={c.hex} oninput={(e) => (c.hex = e.currentTarget.value.toUpperCase())} />
            <Input aria-label="Hex" bind:value={c.hex} />
            <Input aria-label="Isem" bind:value={c.name} />
            <Input class="wide" aria-label="Użu" placeholder="Użu" bind:value={c.use} />
            <Button variant="ghost" size="icon" aria-label="Neħħi" onclick={() => del(draft.colours, i)}><TrashIcon /></Button>
          </Card.Content></Card.Root>
        {:else}
          <button class="swatch" type="button" style:background={c.hex} style:color={readableOn(c.hex)} onclick={() => copy(c.hex, c.hex)} aria-label="Ikkopja {c.hex} ({c.name})">
            <strong>{c.name}</strong>
            <span class="font-mono text-xs">{c.hex}</span>
            <span class="font-mono text-xs">{rgbOf(c.hex)?.join(', ')}</span>
            {#if c.use}<span class="text-xs">{c.use}</span>{/if}
          </button>
        {/if}
      {/each}
    </div>
    {#if editing}<Button variant="outline" size="sm" class="self-start" onclick={() => addTo(draft.colours, { name: 'Kulur ġdid', hex: '#888888', use: '' })}><PlusIcon data-icon="inline-start" />Żid kulur</Button>{/if}
    {#if campaignSwatches.length}
      <h3 class="text-sm font-medium">Kuluri tal-kampanji <span class="text-muted-foreground text-xs">(mill-Kalendarju, jinbidlu hemm)</span></h3>
      <div class="chips">
        {#each campaignSwatches as c (c.id)}
          <button class="chip" type="button" onclick={() => copy(c.hex, c.hex)} aria-label="Ikkopja {c.hex} ({c.name})"><i style:background={c.hex}></i>{c.name} <span class="text-muted-foreground font-mono text-xs">{c.hex}</span></button>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Fonts -->
  <section aria-labelledby="b-fonts">
    <h2 id="b-fonts" class="text-base font-semibold tracking-tight">Fonts {@render from('fonts')}</h2>
    {#if !g.fonts.length && !editing}<p class="text-muted-foreground">Għad m’hemmx fonts. Żidhom bil-Biddel.</p>{/if}
    {#each g.fonts as f, i (f.id)}
      {#if editing}
        <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="edit-row box">
          <Input aria-label="Font" bind:value={f.name} />
          <Input aria-label="Weights" placeholder="Bold 700" bind:value={f.weights} />
          <Input class="wide" aria-label="Użu" placeholder="Użu" bind:value={f.use} />
          {#if !serverMode}<Input class="wide" aria-label="Link ta’ Drive" placeholder="Link tal-fajl (mhux obbligatorju)" bind:value={f.url} />{/if}
          <Button variant="ghost" size="icon" aria-label="Neħħi" onclick={() => del(draft.fonts, i)}><TrashIcon /></Button>
        </Card.Content></Card.Root>
      {:else}
        <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="font box">
          <span class="sample" style:font-family="'{f.name}', var(--font-sans)">Aa Għ ħ ż Festa 2027</span>
          <span><strong>{f.name}</strong> <span class="text-muted-foreground">{f.weights}</span><br /><span class="text-muted-foreground text-xs">{f.use}</span></span>
          {#if !serverMode && f.url}<Button variant="outline" size="sm" onclick={() => open(f.url)}><DownloadIcon data-icon="inline-start" />Niżżel</Button>{/if}
        </Card.Content></Card.Root>
      {/if}
    {/each}
    {#if editing}<Button variant="outline" size="sm" class="self-start" onclick={() => addTo(draft.fonts, { name: '', weights: '', use: '', url: '' })}><PlusIcon data-icon="inline-start" />Żid font</Button>{/if}
  </section>

  <!-- Daqsijiet / templates / LUT / ton / do-don't: local guide only; the server guide has
       one `notes` text instead (while signed in those sections are replaced by the notes card). -->
  {#if !serverMode}
  <!-- Sizes -->
  <section aria-labelledby="b-sizes">
    <h2 id="b-sizes" class="text-base font-semibold tracking-tight">Daqsijiet {@render from('sizes')}</h2>
    {#if !g.sizes.length && !editing}<p class="text-muted-foreground">Għad m’hemmx daqsijiet. Żidhom bil-Biddel.</p>{/if}
    <div class="sizes">
      {#each g.sizes as s, i (s.id)}
        {#if editing}
          <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="edit-row box">
            <Input aria-label="Isem" bind:value={s.name} />
            <Input class="num" type="number" min="1" aria-label="Wisa’" bind:value={s.w} /> ×
            <Input class="num" type="number" min="1" aria-label="Għoli" bind:value={s.h} />
            <Input class="wide" aria-label="Użu" bind:value={s.use} />
            <Button variant="ghost" size="icon" aria-label="Neħħi" onclick={() => del(draft.sizes, i)}><TrashIcon /></Button>
          </Card.Content></Card.Root>
        {:else}
          <button class="size bg-card text-card-foreground ring-foreground/10 rounded-xl p-3 ring-1" type="button" onclick={() => copy(`${s.w}x${s.h}`, sizeLabel(s))} aria-label="Ikkopja {sizeLabel(s)} ({s.name})">
            <i class="frame" style:aspect-ratio="{s.w} / {s.h}"></i>
            <strong>{s.name}</strong><span class="font-mono text-xs">{sizeLabel(s)}</span><span class="text-muted-foreground text-xs">{ratioOf(s)} · {s.use}</span>
          </button>
        {/if}
      {/each}
    </div>
    {#if editing}<Button variant="outline" size="sm" class="self-start" onclick={() => addTo(draft.sizes, { name: '', w: 1080, h: 1080, use: '' })}><PlusIcon data-icon="inline-start" />Żid daqs</Button>{/if}
  </section>

  <!-- Templates -->
  <section aria-labelledby="b-templates">
    <h2 id="b-templates" class="text-base font-semibold tracking-tight">Templates (posters u videos) {@render from('templates')}</h2>
    {#if !g.templates.length && !editing}<p class="text-muted-foreground">Għad m’hemm l-ebda template. Żidhom bil-Biddel.</p>{/if}
    {#each g.templates as t, i (t.id)}
      {#if editing}
        <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="edit-row box">
          <Input aria-label="Isem" bind:value={t.label} />
          <Input class="wide" aria-label="Link ta’ Drive" placeholder="https://drive.google.com/…" bind:value={t.url} />
          <Input class="wide" aria-label="Nota" placeholder="Nota" bind:value={t.note} />
          <Button variant="ghost" size="icon" aria-label="Neħħi" onclick={() => del(draft.templates, i)}><TrashIcon /></Button>
        </Card.Content></Card.Root>
      {:else}
        <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="font box">
          <span><strong>{t.label}</strong>{#if t.note}<br /><span class="text-muted-foreground text-xs">{t.note}</span>{/if}</span>
          {#if t.url}<Button variant="outline" size="sm" onclick={() => open(t.url)}><ExternalIcon data-icon="inline-start" />Iftaħ</Button>{:else}<span class="text-muted-foreground text-xs">Għad m’hemmx link.</span>{/if}
        </Card.Content></Card.Root>
      {/if}
    {/each}
    {#if editing}<Button variant="outline" size="sm" class="self-start" onclick={() => addTo(draft.templates, { label: '', url: '', note: '' })}><PlusIcon data-icon="inline-start" />Żid template</Button>{/if}
  </section>

  <!-- LUT folder -->
  <section aria-labelledby="b-lut">
    <h2 id="b-lut" class="text-base font-semibold tracking-tight">Pakkett tal-LUTs {@render from('lut')}</h2>
    {#if editing}
      <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="edit-row box">
        <Input aria-label="Isem" bind:value={draft.lut.label} />
        <Input class="wide" aria-label="Link tal-folder ta’ Drive" placeholder="https://drive.google.com/drive/folders/…" bind:value={draft.lut.url} />
        <Input class="wide" aria-label="Nota" bind:value={draft.lut.note} />
      </Card.Content></Card.Root>
    {:else}
      <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="font box">
        <span><strong>{g.lut.label}</strong>{#if g.lut.note}<br /><span class="text-muted-foreground text-xs">{g.lut.note}</span>{/if}</span>
        {#if g.lut.url}<Button variant="outline" size="sm" onclick={() => open(g.lut.url)}>{#if isDriveFolder(g.lut.url)}<FolderIcon data-icon="inline-start" />{:else}<DownloadIcon data-icon="inline-start" />{/if}Niżżel il-folder</Button>{:else}<span class="text-muted-foreground text-xs">Għad m’hemmx link.</span>{/if}
      </Card.Content></Card.Root>
    {/if}
  </section>

  <!-- Tone -->
  <section aria-labelledby="b-tone">
    <h2 id="b-tone" class="text-base font-semibold tracking-tight">Ton u captions {@render from('tone')}</h2>
    {#if editing}
      <Field.Field><Field.Label for="b-voice">Leħen</Field.Label><Textarea id="b-voice" rows={2} bind:value={draft.tone.voice} /></Field.Field>
      <Field.Field><Field.Label for="b-rules">Regoli tal-captions</Field.Label><Textarea id="b-rules" rows={3} bind:value={draft.tone.rules} /></Field.Field>
      <Field.Field><Field.Label for="b-tags">Hashtags</Field.Label><Input id="b-tags" placeholder="#festa #malta" bind:value={draft.tone.hashtags} /></Field.Field>
      <h3 class="text-sm font-medium">Eżempji ta’ captions</h3>
      {#each draft.examples as _, i (i)}
        <div class="edit-row"><Textarea class="flex-1" rows={2} aria-label="Eżempju {i + 1}" bind:value={draft.examples[i]} /><Button variant="ghost" size="icon" aria-label="Neħħi" onclick={() => del(draft.examples, i)}><TrashIcon /></Button></div>
      {/each}
      <Button variant="outline" size="sm" class="self-start" onclick={() => draft.examples.push('')}><PlusIcon data-icon="inline-start" />Żid eżempju</Button>
    {:else}
      {#if g.tone.voice}<p><strong>Leħen.</strong> {g.tone.voice}</p>{/if}
      {#if g.tone.rules}<p><strong>Regoli.</strong> {g.tone.rules}</p>{/if}
      {#if g.tone.hashtags}<p><strong>Hashtags.</strong> <Button variant="link" class="h-auto p-0" onclick={() => copy(g.tone.hashtags, 'Il-hashtags')}>{g.tone.hashtags}</Button></p>{/if}
      {#each g.examples as ex}<blockquote>{ex} <Button variant="link" size="sm" class="h-auto p-0" onclick={() => copy(ex, 'Il-caption')}>Ikkopja</Button></blockquote>{/each}
    {/if}
  </section>

  <!-- Do / don't -->
  <section aria-labelledby="b-do">
    <h2 id="b-do" class="text-base font-semibold tracking-tight">Agħmel u tagħmilx {@render from('dos')}</h2>
    <div class="two">
      {#each [['dos', 'Agħmel', 'ok'], ['donts', 'Tagħmilx', 'danger']] as [k, title, tone] (k)}
        <Card.Root size="sm" class="shrink-0 self-stretch" ><Card.Content class="dd box">
          <h3 class="text-sm font-medium {tone === 'danger' ? 'text-destructive' : ''}">{title}</h3>
          {#if editing}
            {#each draft[k] as _, i (i)}
              <div class="edit-row"><Input class="wide" aria-label="{title} {i + 1}" bind:value={draft[k][i]} /><Button variant="ghost" size="icon" aria-label="Neħħi" onclick={() => del(draft[k], i)}><TrashIcon /></Button></div>
            {/each}
            <Button variant="outline" size="sm" class="self-start" onclick={() => draft[k].push('')}><PlusIcon data-icon="inline-start" />Żid</Button>
          {:else}
            <ul>{#each g[k] as line}<li>{line}</li>{/each}</ul>
          {/if}
        </Card.Content></Card.Root>
      {/each}
    </div>
  </section>
  {/if}

  <!-- Notes: the server guide's one text field (while signed in). -->
  {#if serverMode}
  <section aria-labelledby="b-notes">
    <h2 id="b-notes" class="text-base font-semibold tracking-tight">{BRAND_SERVER.notes_label}</h2>
    <p class="text-muted-foreground text-xs">{BRAND_SERVER.notes_hint}</p>
    {#if editing}
      <Textarea rows={8} aria-label={BRAND_SERVER.notes_label} bind:value={draft.notes} />
    {:else}
      {#if g.notes}<blockquote class="notes">{g.notes}</blockquote>{/if}
    {/if}
  </section>
  {/if}
</div>

{#snippet from(key)}
  {#if borrowed.has(key)}<Badge variant="secondary" class="ml-1 align-middle">Minn Soċjetà</Badge>{/if}
{/snippet}

<style>
  .brand { flex: 1; min-height: 0; overflow: auto; padding: 20px 24px 48px; display: flex; flex-direction: column; gap: 32px; max-width: 1100px; width: 100%; margin: 0 auto; box-sizing: border-box; }
  .top { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  section { display: flex; flex-direction: column; gap: 12px; align-items: flex-start; flex-shrink: 0; }
  section > :global(*) { max-width: 100%; }
  .actions { display: flex; gap: 8px; }
  .mono { font-family: var(--font-mono); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; align-self: stretch; }
  :global(.brand .box) { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
  .thumb { width: 100%; height: 110px; display: grid; place-items: center; background: repeating-conic-gradient(var(--muted) 0 25%, var(--background) 0 50%) 0 0 / 16px 16px; border-radius: var(--radius-md); color: var(--muted-foreground); overflow: hidden; }
  .thumb img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; align-self: stretch; }
  .swatches :global([data-slot='card']) { grid-column: 1 / -1; }
  .swatch { display: flex; flex-direction: column; gap: 2px; align-items: flex-start; text-align: left; min-height: 120px; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-xl); cursor: pointer; }
  .swatch:hover { box-shadow: 0 4px 16px rgb(0 0 0 / .14); }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { display: inline-flex; gap: 6px; align-items: center; padding: 4px 10px; border: 1px solid var(--border); border-radius: 999px; background: var(--card); cursor: pointer; font-size: 13px; }
  .chip:hover { background: var(--accent); }
  .chip i { width: 12px; height: 12px; border-radius: 50%; border: 1px solid var(--border); }
  :global(.brand .box.font) { flex-direction: row; align-items: center; gap: 16px; }
  :global(.brand .box.font) > span:first-child { flex: 1; }
  .sample { font-size: 22px; min-width: 260px; }
  .sizes { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; align-self: stretch; }
  .sizes :global([data-slot='card']) { grid-column: 1 / -1; }
  .size { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; text-align: left; cursor: pointer; }
  .size:hover { background: var(--accent); }
  .frame { display: block; height: 56px; max-width: 100%; border: 2px solid var(--primary); border-radius: 3px; background: color-mix(in srgb, var(--primary) 10%, transparent); }
  .edit-row, :global(.brand .box.edit-row) { display: flex; gap: 8px; align-items: center; flex-direction: row; flex-wrap: wrap; align-self: stretch; }
  .edit-row :global(input), :global(.brand .box.edit-row input) { flex: 1 1 140px; width: auto; }
  .edit-row :global(.wide), :global(.brand .box.edit-row .wide) { flex: 3 1 240px; }
  .edit-row :global(.num), :global(.brand .box.edit-row .num) { flex: 0 0 90px; }
  :global(.brand .box.edit-row input[type='color']) { flex: 0 0 40px; width: 40px; height: 32px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; align-self: stretch; align-items: start; }
  .dd ul { margin: 0; padding-left: 18px; list-style: disc; }
  blockquote { margin: 0; padding: 8px 12px; border-left: 3px solid var(--primary); background: var(--muted); border-radius: 0 var(--radius-md) var(--radius-md) 0; }
  blockquote.notes { white-space: pre-wrap; }
</style>
