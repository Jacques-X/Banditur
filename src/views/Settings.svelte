<script>
  import { Progress } from '$lib/components/ui/progress/index.js';
  import { untrack } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Label } from '$lib/components/ui/label/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import { Separator } from '$lib/components/ui/separator/index.js';
  import * as Table from '$lib/components/ui/table/index.js';
  import * as RadioGroup from '$lib/components/ui/radio-group/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import WatermarkPacks from './marka/WatermarkPacks.svelte';
  import { marks, refreshPacks, markCount, srvPacks, refreshServerPacks, downloadServerPack, deleteServerPack } from './marka/packs.svelte.js';
  import { photoCache, refreshPhotoCache, clearPhotoCache } from './ritratti/scan.svelte.js';
  import { album, refreshOverlay, pickOverlay, removeOverlay, setStyle } from './ritratti/album.svelte.js';
  import { POSITIONS, TITLE_SIZES } from './ritratti/cover.js';
  import { app, toast, confirm, setTheme, setStudioDark, TOOLS } from '../lib/app.svelte.js';
  import { health, runHealth } from '../lib/health.svelte.js';
  import { invoke } from '../lib/tauri.js';
  import { ago } from '../lib/format.js';
  import { keys, isWindows } from '../lib/platform.js';
  import { caps, awdjoOk, refreshCapabilities } from '../lib/capabilities.svelte.js';
  import { deviceLabel } from '../lib/capabilities.js';
  import { UPD, MD, AW, SERVER, PUBLISH, PACKS_SERVER, serverError } from '../strings.js';
  import { models, refreshModels, downloadModel, removeModel, NEMOTRON } from '../lib/models.svelte.js';
  import { modelText, modelAction } from '../lib/models.js';
  import { upd, checkUpdates, startUpdate, busyNow } from '../lib/updates.svelte.js';
  import { buttonState, stateLines, updateState, sizeText, piecesText, updateChannel, setUpdateChannel } from '../lib/updates.js';
  import { BETA } from '../strings.js';
  import { server, signIn, signUp, backToSignIn, signOut, meta } from '../lib/server/session.svelte.js';
  import { baseUrl, setBaseUrl, request } from '../lib/server/client.js';
  import { publishCard, publishTime } from './settings/publish.js';
  import AccountCard from './settings/AccountCard.svelte';
  import ImportCard from './settings/ImportCard.svelte';
  import SocialCard from './settings/SocialCard.svelte';

  let { active } = $props();
  const SECTIONS = [
    ['sistema', 'Sistema'], ['dehra', 'Dehra'], ['server', 'Server'],
    ['marki', 'Watermarks'], ['aggornamenti', 'Aġġornamenti'], ['shortcuts', 'Shortcuts'],
  ];
  let packsOpen = $state(false);
  let packsStart = $state('list');
  function openPacks(start) { packsStart = start; packsOpen = true; }

  $effect(() => { if (active && app.settingsSection === 'sistema' && !health.running && Date.now() - health.at > 60000) untrack(runHealth); });
  $effect(() => { if (active && app.settingsSection === 'sistema') untrack(refreshPhotoCache); });
  async function clearCache() {
    const freed = await clearPhotoCache();
    if (freed < 0) toast('Ma stajtx innaddaf il-cache: ix-xogħol tar-ritratti għadu għaddej.', 'warn');
    else toast(`Il-cache tar-ritratti tnaddfet (${sizeText(freed)}). Tinbena mill-ġdid meta tiftaħ folder.`, 'ok');
  }
  $effect(() => { if (active && app.settingsSection === 'marki' && !marks.loaded) untrack(refreshPacks); });
  $effect(() => { if (active && app.settingsSection === 'marki' && server.signedIn && !srvPacks.loaded) untrack(refreshServerPacks); });
  $effect(() => { if (active && app.settingsSection === 'marki' && !album.loaded) untrack(refreshOverlay); });

  // ── Installed pieces (engine and model live outside the app: npm run build:local) ──
  let comps = $state(null);
  $effect(() => {
    if (!active || app.settingsSection !== 'aggornamenti') return;
    untrack(async () => { try { comps = await invoke('components_status'); } catch { comps = null; } refreshModels(); refreshCapabilities(); });
  });
  // GitHub updates: look again when the section opens.
  $effect(() => { if (active && app.settingsSection === 'aggornamenti') untrack(checkUpdates); });
  const upBtn = $derived(buttonState(upd.status, { running: upd.running, checking: upd.checking, busy: busyNow() }));
  const upLines = $derived(upd.running ? [upd.progress || UPD.updating] : stateLines(upd.status));
  const upState = $derived(updateState(upd.status, { running: upd.running }));
  const upTone = $derived({ offline: 'warn', unconfigured: 'warn', available: 'info', pending: 'info', current: 'ok' }[upState] || 'info');
  const upSize = $derived(sizeText(upd.status?.bytes));
  let reloading = $state(false);
  let betaOn = $state(updateChannel(typeof localStorage !== 'undefined' ? localStorage : null) === 'beta');
  function toggleBeta(on) {
    betaOn = on;
    setUpdateChannel(typeof localStorage !== 'undefined' ? localStorage : null, on ? 'beta' : 'stable');
    untrack(checkUpdates);
  }
  async function reloadUi() {
    reloading = true;
    try { await invoke('reload_interface'); } catch { reloading = false; }
  }
  async function getModel(id) {
    if (await downloadModel(id)) toast(MD.done(MD.names[id]), 'ok');
    else if (models[id].error) toast(`${MD.failed} ${models[id].error}`, 'error');
  }
  async function dropModel(id) {
    if (!await confirm(MD.removeAsk(MD.names[id]), { yes: MD.remove, no: MD.keep, danger: true })) return;
    if (!await removeModel(id) && models[id].error) toast(models[id].error, 'error');
  }
  // Only the app's own version is shown; the pieces show whether they are there.
  const FROM = { installed: 'installat', bundled: 'mill-app (qadim)', dev: 'mill-proġett (żvilupp)', missing: 'mhux installat' };
  const pieceText = (source) => FROM[source] || '—';

  // ── Server (Settings → Server): API URL, staff sign-in, the signed-in card ──
  let urlDraft = $state(baseUrl());
  let uname = $state('');
  let pass = $state('');
  let code = $state('');
  $effect(() => { if (active && app.settingsSection === 'server') untrack(meta); });
  async function saveUrl() {
    // Sign out on the old URL first (signOut sends the logout to the URL still stored).
    if (urlDraft.trim() !== baseUrl() && server.signedIn) {
      await signOut();
      uname = ''; pass = ''; code = '';
    }
    if (setBaseUrl(urlDraft)) toast(SERVER.url_saved, 'ok');
    else toast(SERVER.url_unsafe, 'warn');
  }
  let mode = $state('signin');          // 'signin' | 'signup' (Kont ġdid tab)
  let dname = $state('');
  let pass2 = $state('');
  let bad = $state({});                  // problem inputs of the last sign-up try
  async function doSignUp() {
    const r = await signUp({ username: uname, displayName: dname, password: pass, confirm: pass2 });
    bad = r.fields;
    if (r.ok) { pass = ''; pass2 = ''; mode = 'signin'; }
  }
  async function doSignIn() { await signIn(uname, pass, server.totpPrompt ? code : undefined); }
  async function doSignOut() { await signOut(); uname = ''; pass = ''; code = ''; }

  // ── Publish status (display-only card): state, pending changes, last publish, last error ──
  let publish = $state(null);
  let publishError = $state('');
  let publishBusy = $state(false);
  async function refreshPublish() {
    publishBusy = true;
    try { publish = publishCard(await request('GET', '/v1/admin/publish/status')); publishError = ''; }
    catch (e) { publishError = serverError(e); }
    publishBusy = false;
  }
  $effect(() => { if (active && app.settingsSection === 'server' && server.signedIn && !publish) untrack(refreshPublish); });

  const tone = { ok: 'ok', warn: 'warn', error: 'danger' };
</script>

<div class="settings bg-background text-foreground">
  <nav class="flex w-[200px] shrink-0 flex-col gap-0.5" aria-label="Taqsimiet tas-Settings">
    <h1 class="mb-4 text-xl font-semibold tracking-tight">Settings</h1>
    <Tabs.Root orientation="vertical" value={app.settingsSection} onValueChange={(v) => (app.settingsSection = v)}>
      <Tabs.List class="h-auto w-full flex-col items-stretch">
        {#each SECTIONS as [id, label]}<Tabs.Trigger value={id} class="justify-start">{label}</Tabs.Trigger>{/each}
      </Tabs.List>
    </Tabs.Root>
  </nav>

  <section class="content min-h-0 overflow-auto">
    {#if app.settingsSection === 'sistema'}
      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">Sistema</h2><span class="text-muted-foreground text-sm">{health.at ? `iċċekkjat ${ago(health.at)}` : ''}</span><span class="flex-1"></span>
        <Button variant="outline" disabled={health.running} onclick={runHealth}><Icon name="refresh" size={14} />{health.running ? 'Qed niċċekkja…' : 'Iċċekkja mill-ġdid'}</Button>
        <Button variant="outline" onclick={async () => {
     const text = [`Banditur ${app.version || '?'} · ${navigator.userAgent}`, ...health.checks.map(c => `[${c.tone}] ${c.name}: ${c.detail}${c.ver ? ` (${c.ver})` : ''}`)].join('\n');
     try { await navigator.clipboard.writeText(text); toast('Ir-rapport ġie kkupjat. Waħħlu f\'email jew messaġġ.', 'ok'); } catch { toast('Ma stajtx nikkopja.', 'error'); }
    }}>Ikkopja rapport għall-appoġġ</Button>
      </div>
      <Card.Root class="shrink-0"><Card.Content class="grid gap-0">
        {#each health.checks as c, i (c.id)}
          {@const first = i === 0}
          {#if !first}<Separator />{/if}
          <div class="flex items-center gap-3 py-3">
            <Badge variant={c.tone === 'ok' ? 'secondary' : c.tone === 'error' ? 'destructive' : 'outline'}>{c.tone === 'ok' ? '✓' : '!'}</Badge>
            <span class="grid flex-1 gap-0.5"><strong class="text-sm font-medium">{c.name}</strong><span class="text-muted-foreground text-sm">{c.detail}</span></span>
            <span class="text-muted-foreground font-mono text-xs">{c.ver || ''}</span>
            {#if c.fix}<Button size="sm" onclick={() => (app.settingsSection = c.fix)}>Irranġa</Button>{/if}
          </div>
        {:else}
          <div class="text-muted-foreground text-sm">Qed niċċekkja…</div>
        {/each}
      </Card.Content></Card.Root>
      <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
        <div style="display:flex;align-items:center;gap:8px">
          <span><strong>Cache tar-ritratti</strong> <span class="text-muted-foreground text-sm">· {photoCache.loaded ? `${sizeText(photoCache.bytes) || '0 MB'} minn massimu ta’ ${sizeText(photoCache.limit)}` : 'qed jgħabbi…'}</span></span>
          <span class="flex-1"></span>
          <Button variant="outline" size="sm" disabled={photoCache.busy || !photoCache.bytes} onclick={clearCache}>Naddaf</Button>
        </div>
        <p class="text-muted-foreground text-sm">Thumbnails u previews ta’ Ritratti. Dejjem jistgħu jinbnew mill-ġdid mir-ritratti; l-eqdem jitneħħew waħedhom meta tinqabeż il-limitu.</p>
      </Card.Content></Card.Root>
      <p class="text-muted-foreground text-sm">yt-dlp, ffmpeg u il-model tat-traskrizzjoni jiġu ċċekkjati meta tużahom: jekk xi ħaġa nieqsa, l-għodda tgħidlek x'għandek tagħmel.</p>

    {:else if app.settingsSection === 'dehra'}
      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">Dehra</h2></div>
      <RadioGroup.Root value={app.theme} onValueChange={(v) => setTheme(v)} aria-label="Tema" class="flex gap-3">
        {#each [['light', 'Light'], ['dark', 'Dark'], ['system', `System (${isWindows() ? 'bħal Windows' : 'bħall-Mac'})`]] as [id, label]}
          <Label for="theme-{id}" class="has-data-[state=checked]:border-primary w-40 flex-col items-stretch gap-2 rounded-lg border p-2 font-normal">
            <span class="sw {id}" aria-hidden="true"></span>
            <span class="flex items-center gap-2"><RadioGroup.Item value={id} id="theme-{id}" />{label}</span>
          </Label>
        {/each}
      </RadioGroup.Root>
      <Label class="font-normal"><Checkbox checked={app.studioDark} onCheckedChange={(v) => setStudioDark(!!v)} />Traskrittura, Murtali u Posts dejjem f'Dark mode — ir-ritratti u l-videos jidhru aħjar fuq sfond skur</Label>

    {:else if app.settingsSection === 'server'}
      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{SERVER.title}</h2></div>

      {#if server.needsUpdate}
        <Alert.Root role="status"><Alert.Description><span>{SERVER.needs_update(server.meta?.minimumAppVersion)}</span></Alert.Description></Alert.Root>
      {/if}

      <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
        <div class="flex flex-col gap-1.5">
          <Label>{SERVER.url_label}</Label>
          <div class="flex items-center gap-2">
            <Input type="text" bind:value={urlDraft} placeholder="https://api.stcatherineband.org.mt" />
            <Button variant="outline" onclick={saveUrl}>{SERVER.save_url}</Button>
          </div>
          <p class="text-muted-foreground text-sm">{SERVER.url_hint}</p>
        </div>
      </Card.Content></Card.Root>

      {#if server.signedIn}
        <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
          <p><strong>{SERVER.signed_in_as(server.user?.displayName || server.user?.username || '')}</strong></p>
          <p class="text-muted-foreground text-sm">{SERVER.status_signed_in}</p>
          <div class="flex items-center gap-2"><Button variant="outline" onclick={doSignOut}>{SERVER.signout}</Button></div>
        </Card.Content></Card.Root>

        <AccountCard />
        <ImportCard />
        <SocialCard />

        <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{PUBLISH.title}</h2><span class="flex-1"></span>
          <Button variant="outline" disabled={publishBusy} onclick={refreshPublish}><Icon name="refresh" size={14} />{publishBusy ? PUBLISH.checking : PUBLISH.refresh}</Button>
        </div>
        {#if publishError}
          <Alert.Root variant="destructive" role="alert"><Alert.Description><span>{publishError}</span></Alert.Description></Alert.Root>
        {:else if publish}
          <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
            <Alert.Root variant={publish.state === 'failed' ? 'destructive' : 'default'} role="status"><Alert.Description>
              <span>{publish.state === 'failed' ? PUBLISH.state_failed : publish.state === 'building' ? PUBLISH.state_building : PUBLISH.state_idle}</span>
            </Alert.Description></Alert.Root>
            <p class="text-muted-foreground text-sm">{publish.pendingChanges ? PUBLISH.pending_yes : PUBLISH.pending_no}</p>
            <p class="text-muted-foreground text-sm">{publishTime(publish.lastPublishedAt) ? PUBLISH.published(ago(publishTime(publish.lastPublishedAt))) : PUBLISH.never}</p>
            {#if publish.lastError}<Alert.Root variant="destructive" role="alert"><Alert.Description><span>{publish.lastError}</span></Alert.Description></Alert.Root>{/if}
            <p class="text-muted-foreground text-sm">{PUBLISH.display_only}</p>
          </Card.Content></Card.Root>
        {:else}
          <Alert.Root role="status"><Alert.Description><span>{PUBLISH.checking}</span></Alert.Description></Alert.Root>
        {/if}

      {:else if server.status === 'pending'}
        <Alert.Root role="status"><Alert.Description><span>{SERVER.pending}</span></Alert.Description></Alert.Root>
        <div class="flex items-center gap-2"><Button variant="outline" onclick={backToSignIn}>{SERVER.back_signin}</Button></div>
      {:else if server.status === 'rejected'}
        <Alert.Root variant="destructive" role="alert"><Alert.Description><span>{SERVER.rejected}</span></Alert.Description></Alert.Root>
      {:else if server.status === 'disabled'}
        <Alert.Root variant="destructive" role="alert"><Alert.Description><span>{SERVER.disabled}</span></Alert.Description></Alert.Root>
      {:else}
        <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
          <Tabs.Root value={mode} onValueChange={(v) => { mode = v; server.error = ''; bad = {}; }}>
            <Tabs.List class="w-full"><Tabs.Trigger value="signin">{SERVER.tab_signin}</Tabs.Trigger><Tabs.Trigger value="signup">{SERVER.tab_signup}</Tabs.Trigger></Tabs.List>
          </Tabs.Root>
          <div class="flex flex-col gap-1.5">
            <Label id="sv-user">{SERVER.username}</Label>
            <Input type="text" bind:value={uname} autocomplete="username" aria-labelledby="sv-user" aria-invalid={!!bad.username} />
          </div>
          {#if mode === 'signup'}
            <div class="flex flex-col gap-1.5">
              <Label id="sv-dname">{SERVER.display_name}</Label>
              <Input type="text" bind:value={dname} autocomplete="name" aria-labelledby="sv-dname" aria-invalid={!!bad.displayName} />
            </div>
          {/if}
          <div class="flex flex-col gap-1.5">
            <Label id="sv-pass">{SERVER.password}</Label>
            <Input type="password" bind:value={pass} autocomplete={mode === 'signup' ? 'new-password' : 'current-password'} aria-labelledby="sv-pass" aria-invalid={!!bad.password} />
          </div>
          {#if mode === 'signup'}
            <div class="flex flex-col gap-1.5">
              <Label id="sv-pass2">{SERVER.password_confirm}</Label>
              <Input type="password" bind:value={pass2} autocomplete="new-password" aria-labelledby="sv-pass2" aria-invalid={!!bad.confirm} />
              <p class="text-muted-foreground text-sm">{SERVER.signup_hint}</p>
            </div>
          {/if}
          {#if server.totpPrompt && mode === 'signin'}
            <div class="flex flex-col gap-1.5">
              <Label id="sv-code">{SERVER.code}</Label>
              <Input type="text" inputmode="numeric" bind:value={code} aria-labelledby="sv-code" />
              <p class="text-muted-foreground text-sm">{SERVER.code_hint}</p>
            </div>
          {/if}
          {#if server.error}<Alert.Root variant="destructive" role="alert"><Alert.Description><span>{server.error}</span></Alert.Description></Alert.Root>{/if}
          <div class="flex items-center gap-2">
            {#if mode === 'signup'}
              <Button disabled={server.busy} onclick={doSignUp}>{server.busy ? SERVER.signing_up : SERVER.signup}</Button>
            {:else}
              <Button disabled={server.busy} onclick={doSignIn}>{server.busy ? SERVER.signing_in : SERVER.signin}</Button>
            {/if}
          </div>
        </Card.Content></Card.Root>
      {/if}

    {:else if app.settingsSection === 'marki'}
      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">Watermarks</h2><span class="flex-1"></span>
        {#if !server.signedIn}
          <Button variant="outline" onclick={() => openPacks('add')}>Watermark wieħed</Button>
          <Button variant="outline" onclick={() => openPacks('bulk')}>Ħafna f'daqqa</Button>
        {/if}
        <Button onclick={() => openPacks('list')}>Immaniġġja l-watermarks</Button></div>
      <p class="text-muted-foreground text-sm">Il-watermarks tal-fotografi ma jiġux mal-app. Żid watermark wieħed jew ħafna mill-PNGs, jew importa pack (.bwpack) minn "Immaniġġja l-watermarks". Dan jista' jsir ukoll minn Album.</p>
      {#if server.signedIn}
        <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{PACKS_SERVER.list_title}</h2></div>
        <p class="text-muted-foreground text-sm">{PACKS_SERVER.add_hint} Iżżid, niżżel u ħassar mill-modal "Immaniġġja l-watermarks".</p>
        {#if srvPacks.error}<Alert.Root variant="destructive" role="alert"><Alert.Description><span>{srvPacks.error}</span></Alert.Description></Alert.Root>{/if}
        <Card.Root class="shrink-0"><Card.Content class="grid gap-2">
          {#each srvPacks.packs as p (p.id)}
            <div class="text-sm"><span><strong>{p.name}</strong> <span class="text-muted-foreground text-sm">· {PACKS_SERVER.meta(p.version, p.fileCount, p.bytes)}</span></span></div>
          {:else}
            <div class="text-muted-foreground text-sm">{srvPacks.loaded ? PACKS_SERVER.empty : 'Qed jgħabbi…'}</div>
          {/each}
        </Card.Content></Card.Root>
      {/if}
      <Card.Root class="shrink-0"><Card.Content class="grid gap-2">
        {#each marks.packs as p (p.id)}
          <div class="text-sm"><span><strong>{p.name}</strong> <span class="text-muted-foreground text-sm">· version {p.version} · {p.watermarks.length} watermarks</span></span></div>
        {:else}
          <div class="text-muted-foreground text-sm">{marks.loaded ? 'L-ebda pack installat.' : 'Qed jgħabbi…'}</div>
        {/each}
      </Card.Content></Card.Root>
      <p class="text-muted-foreground text-sm">{markCount()} watermarks installati b'kollox.</p>

      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">Album cover</h2></div>
      <p class="text-muted-foreground text-sm">Album jista’ jagħmel cover kwadru (1080 × 1080) minn ritratt, taħt overlay PNG fiss, b’titlu u data. Agħżel l-overlay hawn; il-cover jinħadem mill-grid ta’ Ritratti (il-buttuna “Album cover”).</p>
      <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
        <div class="cover-row">
          <div class="cover-thumb" aria-label="L-overlay tal-album cover">
            {#if album.url}<img src={album.url} alt="Overlay tal-album cover" />{:else}<span class="text-muted-foreground text-sm">{album.loaded ? 'L-ebda overlay' : 'Qed jgħabbi…'}</span>{/if}
          </div>
          <div class="cover-actions">
            <p class="text-muted-foreground text-sm">PNG, preferibbilment 1080 × 1080 bi trasparenza; kull daqs kwadru jiġi skalat.</p>
            <div class="flex items-center gap-2">
              <Button variant="outline" disabled={album.busy} onclick={pickOverlay}>Agħżel overlay…</Button>
              {#if album.path}<Button variant="outline" disabled={album.busy} onclick={removeOverlay}>Neħħi</Button>{/if}
            </div>
          </div>
        </div>
        <div class="flex flex-col gap-1.5">
          <Label id="ac-pos">Pożizzjoni tat-test</Label>
          <ToggleGroup.Root type="single" variant="outline" aria-labelledby="ac-pos" value={album.style.pos} onValueChange={(v) => v && setStyle({ pos: v })}>
            {#each POSITIONS as [v, label]}<ToggleGroup.Item value={v}>{label}</ToggleGroup.Item>{/each}
          </ToggleGroup.Root>
        </div>
        <div class="flex flex-col gap-1.5">
          <Label id="ac-size">Daqs tat-titlu</Label>
          <ToggleGroup.Root type="single" variant="outline" aria-labelledby="ac-size" value={album.style.size} onValueChange={(v) => v && setStyle({ size: v })}>
            {#each Object.keys(TITLE_SIZES) as v}<ToggleGroup.Item value={v}>{v}</ToggleGroup.Item>{/each}
          </ToggleGroup.Root>
        </div>
        <Label class="font-normal"><Input type="color" class="h-8 w-12 p-1" value={album.style.color} oninput={(e) => setStyle({ color: e.currentTarget.value })} aria-label="Kulur tat-test" />Kulur tat-test<span class="text-muted-foreground text-sm"> · Montserrat, titlu ExtraBold u data SemiBold, f’nofs</span></Label>
      </Card.Content></Card.Root>

    {:else if app.settingsSection === 'aggornamenti'}
      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{UPD.title}</h2><span class="flex-1"></span>
        <Button variant="outline" disabled={upd.checking || upd.running} onclick={checkUpdates}><Icon name="refresh" size={14} />{upd.checking ? UPD.checking : UPD.check}</Button>
        <Button disabled={upBtn.disabled} onclick={startUpdate}>{upBtn.label}</Button>
      </div>
      <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
        <Label class="font-normal"><Checkbox checked={betaOn} onCheckedChange={(v) => toggleBeta(!!v)} /><span>{BETA.label}</span></Label>
        <p class="text-muted-foreground text-sm">{BETA.hint}</p>
        {#if betaOn}<Alert.Root role="status"><Alert.Description><span>{BETA.on_note}</span></Alert.Description></Alert.Root>{/if}
        {#if upd.status?.configured}
          <p><strong>{UPD.versions(upd.status.current, upd.status.latest)}</strong></p>
        {/if}
        {#if UPD.core_note && upd.status?.pieces?.core && (upState === 'available' || upState === 'pending')}
          <p class="text-muted-foreground text-sm">{UPD.core_note}</p>
        {/if}
        <Alert.Root role="status"><Alert.Description>
          <span>{#if upd.running}{upd.progress || UPD.updating}{:else}{#each upLines as line}{line}{' '}{/each}{/if}</span>
        </Alert.Description></Alert.Root>
        {#if upd.running}<Progress value={35} class="animate-pulse" aria-hidden="true" />{/if}
        {#if upBtn.reason}<p class="text-muted-foreground text-sm">{upBtn.reason}</p>{/if}
        {#if upState === 'available'}
          <p class="text-muted-foreground text-sm">{piecesText(upd.status.pieces)}{upSize ? ` · ${UPD.size(upSize)}` : ''}</p>
        {/if}
        {#if upd.status?.configured && upd.status.notes && (upState === 'available' || upState === 'pending')}
          <div>
            <p class="text-muted-foreground text-sm">{UPD.notes}</p>
            <p class="notes">{upd.status.notes}</p>
          </div>
        {/if}
        {#if upd.error}
          <Alert.Root variant="destructive" role="alert"><Alert.Description>
            <div>
              <strong>{UPD.failed_title}</strong>
              <div>{upd.error.msg}</div>
              <p class="text-muted-foreground text-sm">{UPD.log_hint}</p>
            </div>
          </Alert.Description></Alert.Root>
        {/if}
      </Card.Content></Card.Root>

      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">Komponenti</h2></div>
      <Card.Root class="shrink-0"><Card.Content class="grid gap-4">
        <p>Banditur <span class="font-mono text-xs">{app.version ? `v${app.version}` : ''}</span></p>
        {#if comps}
          <Table.Root>
            <Table.Header><Table.Row><Table.Head>Isem</Table.Head><Table.Head>Stat</Table.Head><Table.Head>Azzjoni</Table.Head></Table.Row></Table.Header>
            <Table.Body>
              {#if comps.uiBad?.length}<Table.Row><Table.Cell>Interface (screens)</Table.Cell><Table.Cell class="text-destructive">ma ħdimtx: {comps.uiBad.join(', ')}</Table.Cell><Table.Cell></Table.Cell></Table.Row>{/if}
              <Table.Row><Table.Cell class="text-muted-foreground">Transcription engine</Table.Cell><Table.Cell class={comps.engine === 'missing' ? 'text-destructive' : ''}>{pieceText(comps.engine)}{#if deviceLabel(caps.value)}{' · '}<Badge variant="secondary" title={MD.deviceTip}>{deviceLabel(caps.value)}</Badge>{/if}</Table.Cell><Table.Cell></Table.Cell></Table.Row>
              {#each Object.entries(models).filter(([id]) => id !== NEMOTRON || awdjoOk()) as [id, m] (id)}
                <Table.Row><Table.Cell class="text-muted-foreground">{MD.names[id]}</Table.Cell>
                  <Table.Cell class={m.error ? 'text-destructive' : ''}>{modelText(m)}{#if m.error} · {m.error}{/if}</Table.Cell>
                  <Table.Cell>{#if modelAction(m) === 'remove'}<Button variant="outline" size="sm" onclick={() => dropModel(id)}>{MD.remove}</Button>
                    {:else if modelAction(m) === 'download'}<Button variant="outline" size="sm" onclick={() => getModel(id)}>{MD.download}</Button>{/if}</Table.Cell></Table.Row>
              {/each}
            </Table.Body>
          </Table.Root>
          <p class="text-muted-foreground text-sm">{MD.help} {AW.settingsHelp}</p>
          <p class="text-muted-foreground text-sm">Il-komponenti (interface, engine) jinsabu barra mill-app (<span class="font-mono text-xs">{comps.dir}</span>) u jinbidlu meta taġġorna.</p>
        {/if}
        {#if comps}<div class="flex items-center gap-2"><Button variant="outline" disabled={reloading} onclick={reloadUi}>Erġa’ ikkarga l-interface</Button></div>{/if}
      </Card.Content></Card.Root>

    {:else}
      <div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">Shortcuts</h2></div>
      <Card.Root class="shrink-0"><Card.Content><Table.Root><Table.Body>
        {#each [['⌘1', 'Kalendarju (u t-tab To-do)'], ['⌘2', 'Pjana'], ...TOOLS.filter(t => t.key).map(t => [`⌘${t.key}`, t.label]), ['⌘B', 'Uri jew aħbi s-sidebar'], ['⌘K', 'Mur fejn trid: screens, avvenimenti, proġetti'], ['⌘,', 'Settings'], ['Esc', 'Agħlaq dijalogu jew menu'], ['?', 'Ix-shortcuts tal-editur tas-subtitles']] as [k, d]}
          <Table.Row><Table.Cell class="w-32"><kbd class="bg-muted rounded border px-1.5 py-0.5 font-mono text-xs">{keys(k)}</kbd></Table.Cell><Table.Cell>{d}</Table.Cell></Table.Row>
        {/each}
      </Table.Body></Table.Root></Card.Content></Card.Root>
    {/if}
  </section>
</div>

{#if packsOpen}<WatermarkPacks start={packsStart} onclose={() => (packsOpen = false)} />{/if}

<style>
  .settings { flex: 1; min-height: 0; display: flex; justify-content: flex-start; gap: 32px; padding: 16px 20px 0; }
  .content { flex: 1; max-width: 820px; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding: 4px 2px 32px; }
  .cover-row { display: flex; gap: 16px; align-items: center; }
  .cover-thumb { width: 120px; height: 120px; flex-shrink: 0; border-radius: 8px; border: 1px solid var(--border); display: grid; place-items: center; overflow: hidden; }
  .cover-thumb img { width: 100%; height: 100%; object-fit: contain; }
  .cover-actions { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .notes { margin: 2px 0 0; white-space: pre-wrap; line-height: 1.5; }
  .sw { height: 64px; border-radius: 6px; border: 1px solid var(--border); display: block; }
  .sw.light { background: #F1EDE8; }
  .sw.dark { background: #1B1917; }
  .sw.system { background: linear-gradient(90deg, #F1EDE8 50%, #1B1917 50%); }
</style>
