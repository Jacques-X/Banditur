<script>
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
  const TONE = {
    ok: 'border-[var(--ok)]/30 bg-[var(--ok-bg)] text-[var(--ok-fg)]',
    warn: 'border-[var(--warn)]/30 bg-[var(--warn-bg)] text-[var(--warn-fg)]',
    danger: 'border-[var(--danger-line)] bg-[var(--danger-bg)] text-[var(--danger-fg)]',
    info: 'border-transparent bg-accent text-foreground',
  };
</script>

<div class="settings" data-sc>
  <nav class="flex w-[200px] shrink-0 flex-col gap-0.5" aria-label="Taqsimiet tas-Settings">
    <h1 class="mb-3.5 ml-2.5">Settings</h1>
    {#each SECTIONS as [id, label]}
      <Button variant={app.settingsSection === id ? 'secondary' : 'ghost'} class="justify-start {app.settingsSection === id ? 'bg-[var(--accent-soft-2)] text-foreground font-semibold' : 'text-muted-foreground'}" aria-current={app.settingsSection === id ? 'page' : undefined} onclick={() => (app.settingsSection = id)}>{label}</Button>
    {/each}
  </nav>

  <section class="content scroll">
    {#if app.settingsSection === 'sistema'}
      <div class="flex items-center gap-2.5"><h2>Sistema</h2><span class="muted small">{health.at ? `iċċekkjat ${ago(health.at)}` : ''}</span><span class="spacer"></span>
        <Button variant="outline" disabled={health.running} onclick={runHealth}><Icon name="refresh" size={14} />{health.running ? 'Qed niċċekkja…' : 'Iċċekkja mill-ġdid'}</Button>
        <Button variant="outline" onclick={async () => {
     const text = [`Banditur ${app.version || '?'} · ${navigator.userAgent}`, ...health.checks.map(c => `[${c.tone}] ${c.name}: ${c.detail}${c.ver ? ` (${c.ver})` : ''}`)].join('\n');
     try { await navigator.clipboard.writeText(text); toast('Ir-rapport ġie kkupjat. Waħħlu f\'email jew messaġġ.', 'ok'); } catch { toast('Ma stajtx nikkopja.', 'error'); }
    }}>Ikkopja rapport għall-appoġġ</Button>
      </div>
      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="">
        {#each health.checks as c (c.id)}
          <div class="chk {c.tone}">
            <span class="dot" aria-hidden="true">{c.tone === 'ok' ? '✓' : '!'}</span>
            <span class="ct"><strong>{c.name}</strong><span class="muted small">{c.detail}</span></span>
            <span class="mono muted">{c.ver || ''}</span>
            {#if c.fix}<Button size="sm" onclick={() => (app.settingsSection = c.fix)}>Irranġa</Button>{/if}
          </div>
        {:else}
          <div class="empty">Qed niċċekkja…</div>
        {/each}
      </Card.Content></Card.Root>
      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
        <div style="display:flex;align-items:center;gap:8px">
          <span><strong>Cache tar-ritratti</strong> <span class="muted small">· {photoCache.loaded ? `${sizeText(photoCache.bytes) || '0 MB'} minn massimu ta’ ${sizeText(photoCache.limit)}` : 'qed jgħabbi…'}</span></span>
          <span class="spacer"></span>
          <Button variant="outline" size="sm" disabled={photoCache.busy || !photoCache.bytes} onclick={clearCache}>Naddaf</Button>
        </div>
        <p class="muted small">Thumbnails u previews ta’ Ritratti. Dejjem jistgħu jinbnew mill-ġdid mir-ritratti; l-eqdem jitneħħew waħedhom meta tinqabeż il-limitu.</p>
      </Card.Content></Card.Root>
      <p class="text-muted-foreground text-xs leading-snug">yt-dlp, ffmpeg u il-model tat-traskrizzjoni jiġu ċċekkjati meta tużahom: jekk xi ħaġa nieqsa, l-għodda tgħidlek x'għandek tagħmel.</p>

    {:else if app.settingsSection === 'dehra'}
      <div class="flex items-center gap-2.5"><h2>Dehra</h2></div>
      <ToggleGroup.Root type="single" variant="outline" spacing={3} class="w-auto" aria-label="Tema" value={app.theme} onValueChange={(v) => v && setTheme(v)}>
        {#each [['light', 'Light'], ['dark', 'Dark'], ['system', `System (${isWindows() ? 'bħal Windows' : 'bħall-Mac'})`]] as [id, label]}
          <ToggleGroup.Item value={id} class="data-[state=on]:border-primary data-[state=on]:bg-accent h-auto w-40 flex-col items-stretch gap-2 rounded-xl border p-2 text-left font-normal data-[state=on]:font-semibold">
            <span class="sw {id}" aria-hidden="true"></span><span>{label}{app.theme === id ? ' ✓' : ''}</span>
          </ToggleGroup.Item>
        {/each}
      </ToggleGroup.Root>
      <Label class="font-normal"><Checkbox checked={app.studioDark} onCheckedChange={(v) => setStudioDark(!!v)} />Traskrittura, Murtali u Posts dejjem f'Dark mode — ir-ritratti u l-videos jidhru aħjar fuq sfond skur</Label>

    {:else if app.settingsSection === 'server'}
      <div class="flex items-center gap-2.5"><h2>{SERVER.title}</h2></div>

      {#if server.needsUpdate}
        <Alert.Root class={TONE.warn} role="status"><Alert.Description class="text-inherit"><span>{SERVER.needs_update(server.meta?.minimumAppVersion)}</span></Alert.Description></Alert.Root>
      {/if}

      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
        <div class="flex flex-col gap-1.5">
          <Label>{SERVER.url_label}</Label>
          <div class="flex items-center gap-2">
            <Input type="text" bind:value={urlDraft} placeholder="https://api.stcatherineband.org.mt" />
            <Button variant="outline" onclick={saveUrl}>{SERVER.save_url}</Button>
          </div>
          <p class="muted small">{SERVER.url_hint}</p>
        </div>
      </Card.Content></Card.Root>

      {#if server.signedIn}
        <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
          <p><strong>{SERVER.signed_in_as(server.user?.displayName || server.user?.username || '')}</strong></p>
          <p class="muted small">{SERVER.status_signed_in}</p>
          <div class="flex items-center gap-2.5"><Button variant="outline" onclick={doSignOut}>{SERVER.signout}</Button></div>
        </Card.Content></Card.Root>

        <AccountCard />
        <ImportCard />
        <SocialCard />

        <div class="flex items-center gap-2.5"><h2>{PUBLISH.title}</h2><span class="spacer"></span>
          <Button variant="outline" disabled={publishBusy} onclick={refreshPublish}><Icon name="refresh" size={14} />{publishBusy ? PUBLISH.checking : PUBLISH.refresh}</Button>
        </div>
        {#if publishError}
          <Alert.Root class={TONE.danger} role="alert"><Alert.Description class="text-inherit"><span>{publishError}</span></Alert.Description></Alert.Root>
        {:else if publish}
          <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
            <Alert.Root class={TONE[publish.state === 'failed' ? 'danger' : publish.state === 'building' ? 'info' : 'ok']} role="status"><Alert.Description class="text-inherit">
              <span>{publish.state === 'failed' ? PUBLISH.state_failed : publish.state === 'building' ? PUBLISH.state_building : PUBLISH.state_idle}</span>
            </Alert.Description></Alert.Root>
            <p class="muted small">{publish.pendingChanges ? PUBLISH.pending_yes : PUBLISH.pending_no}</p>
            <p class="muted small">{publishTime(publish.lastPublishedAt) ? PUBLISH.published(ago(publishTime(publish.lastPublishedAt))) : PUBLISH.never}</p>
            {#if publish.lastError}<Alert.Root class={TONE.danger} role="alert"><Alert.Description class="text-inherit"><span>{publish.lastError}</span></Alert.Description></Alert.Root>{/if}
            <p class="muted small">{PUBLISH.display_only}</p>
          </Card.Content></Card.Root>
        {:else}
          <Alert.Root class={TONE.info} role="status"><Alert.Description class="text-inherit"><span>{PUBLISH.checking}</span></Alert.Description></Alert.Root>
        {/if}

      {:else if server.status === 'pending'}
        <Alert.Root class={TONE.info} role="status"><Alert.Description class="text-inherit"><span>{SERVER.pending}</span></Alert.Description></Alert.Root>
        <div class="flex items-center gap-2.5"><Button variant="outline" onclick={backToSignIn}>{SERVER.back_signin}</Button></div>
      {:else if server.status === 'rejected'}
        <Alert.Root class={TONE.danger} role="alert"><Alert.Description class="text-inherit"><span>{SERVER.rejected}</span></Alert.Description></Alert.Root>
      {:else if server.status === 'disabled'}
        <Alert.Root class={TONE.danger} role="alert"><Alert.Description class="text-inherit"><span>{SERVER.disabled}</span></Alert.Description></Alert.Root>
      {:else}
        <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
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
              <p class="muted small">{SERVER.signup_hint}</p>
            </div>
          {/if}
          {#if server.totpPrompt && mode === 'signin'}
            <div class="flex flex-col gap-1.5">
              <Label id="sv-code">{SERVER.code}</Label>
              <Input type="text" inputmode="numeric" bind:value={code} aria-labelledby="sv-code" />
              <p class="muted small">{SERVER.code_hint}</p>
            </div>
          {/if}
          {#if server.error}<Alert.Root class={TONE.danger} role="alert"><Alert.Description class="text-inherit"><span>{server.error}</span></Alert.Description></Alert.Root>{/if}
          <div class="flex items-center gap-2.5">
            {#if mode === 'signup'}
              <Button disabled={server.busy} onclick={doSignUp}>{server.busy ? SERVER.signing_up : SERVER.signup}</Button>
            {:else}
              <Button disabled={server.busy} onclick={doSignIn}>{server.busy ? SERVER.signing_in : SERVER.signin}</Button>
            {/if}
          </div>
        </Card.Content></Card.Root>
      {/if}

    {:else if app.settingsSection === 'marki'}
      <div class="flex items-center gap-2.5"><h2>Watermarks</h2><span class="spacer"></span>
        {#if !server.signedIn}
          <Button variant="outline" onclick={() => openPacks('add')}>Watermark wieħed</Button>
          <Button variant="outline" onclick={() => openPacks('bulk')}>Ħafna f'daqqa</Button>
        {/if}
        <Button onclick={() => openPacks('list')}>Immaniġġja l-watermarks</Button></div>
      <p class="text-muted-foreground text-xs leading-snug">Il-watermarks tal-fotografi ma jiġux mal-app. Żid watermark wieħed jew ħafna mill-PNGs, jew importa pack (.bwpack) minn "Immaniġġja l-watermarks". Dan jista' jsir ukoll minn Album.</p>
      {#if server.signedIn}
        <div class="flex items-center gap-2.5"><h2>{PACKS_SERVER.list_title}</h2></div>
        <p class="text-muted-foreground text-xs leading-snug">{PACKS_SERVER.add_hint} Iżżid, niżżel u ħassar mill-modal "Immaniġġja l-watermarks".</p>
        {#if srvPacks.error}<Alert.Root class={TONE.danger} role="alert"><Alert.Description class="text-inherit"><span>{srvPacks.error}</span></Alert.Description></Alert.Root>{/if}
        <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="px-4.5 py-2">
          {#each srvPacks.packs as p (p.id)}
            <div class="srow"><span><strong>{p.name}</strong> <span class="muted small">· {PACKS_SERVER.meta(p.version, p.fileCount, p.bytes)}</span></span></div>
          {:else}
            <div class="empty">{srvPacks.loaded ? PACKS_SERVER.empty : 'Qed jgħabbi…'}</div>
          {/each}
        </Card.Content></Card.Root>
      {/if}
      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="px-4.5 py-2">
        {#each marks.packs as p (p.id)}
          <div class="prow"><span><strong>{p.name}</strong> <span class="muted small">· version {p.version} · {p.watermarks.length} watermarks</span></span></div>
        {:else}
          <div class="empty">{marks.loaded ? 'L-ebda pack installat.' : 'Qed jgħabbi…'}</div>
        {/each}
      </Card.Content></Card.Root>
      <p class="muted small">{markCount()} watermarks installati b'kollox.</p>

      <div class="flex items-center gap-2.5"><h2>Album cover</h2></div>
      <p class="text-muted-foreground text-xs leading-snug">Album jista’ jagħmel cover kwadru (1080 × 1080) minn ritratt, taħt overlay PNG fiss, b’titlu u data. Agħżel l-overlay hawn; il-cover jinħadem mill-grid ta’ Ritratti (it-tast <kbd>C</kbd>).</p>
      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
        <div class="cover-row">
          <div class="cover-thumb" aria-label="L-overlay tal-album cover">
            {#if album.url}<img src={album.url} alt="Overlay tal-album cover" />{:else}<span class="muted small">{album.loaded ? 'L-ebda overlay' : 'Qed jgħabbi…'}</span>{/if}
          </div>
          <div class="cover-actions">
            <p class="muted small">PNG, preferibbilment 1080 × 1080 bi trasparenza; kull daqs kwadru jiġi skalat.</p>
            <div class="flex items-center gap-2.5">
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
        <label class="check"><input type="color" value={album.style.color} oninput={(e) => setStyle({ color: e.currentTarget.value })} aria-label="Kulur tat-test" />Kulur tat-test<span class="muted small"> · Montserrat, titlu ExtraBold u data SemiBold, f’nofs</span></label>
      </Card.Content></Card.Root>

    {:else if app.settingsSection === 'aggornamenti'}
      <div class="flex items-center gap-2.5"><h2>{UPD.title}</h2><span class="spacer"></span>
        <Button variant="outline" disabled={upd.checking || upd.running} onclick={checkUpdates}><Icon name="refresh" size={14} />{upd.checking ? UPD.checking : UPD.check}</Button>
        <Button disabled={upBtn.disabled} onclick={startUpdate}>{upBtn.label}</Button>
      </div>
      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
        <Label class="font-normal"><Checkbox checked={betaOn} onCheckedChange={(v) => toggleBeta(!!v)} /><span>{BETA.label}</span></Label>
        <p class="muted small">{BETA.hint}</p>
        {#if betaOn}<Alert.Root class={TONE.warn} role="status"><Alert.Description class="text-inherit"><span>{BETA.on_note}</span></Alert.Description></Alert.Root>{/if}
        {#if upd.status?.configured}
          <p><strong>{UPD.versions(upd.status.current, upd.status.latest)}</strong></p>
        {/if}
        {#if UPD.core_note && upd.status?.pieces?.core && (upState === 'available' || upState === 'pending')}
          <p class="muted small">{UPD.core_note}</p>
        {/if}
        <Alert.Root class={TONE[upTone]} role="status"><Alert.Description class="text-inherit">
          <span>{#if upd.running}{upd.progress || UPD.updating}{:else}{#each upLines as line}{line}{' '}{/each}{/if}</span>
        </Alert.Description></Alert.Root>
        {#if upd.running}<div class="progress indeterminate" aria-hidden="true"><span></span></div>{/if}
        {#if upBtn.reason}<p class="text-muted-foreground text-xs leading-snug">{upBtn.reason}</p>{/if}
        {#if upState === 'available'}
          <p class="muted small">{piecesText(upd.status.pieces)}{upSize ? ` · ${UPD.size(upSize)}` : ''}</p>
        {/if}
        {#if upd.status?.configured && upd.status.notes && (upState === 'available' || upState === 'pending')}
          <div>
            <p class="muted small">{UPD.notes}</p>
            <p class="notes">{upd.status.notes}</p>
          </div>
        {/if}
        {#if upd.error}
          <Alert.Root class={TONE.danger} role="alert"><Alert.Description class="text-inherit">
            <div>
              <strong>{UPD.failed_title}</strong>
              <div>{upd.error.msg}</div>
              <p class="text-muted-foreground text-xs leading-snug">{UPD.log_hint}</p>
            </div>
          </Alert.Description></Alert.Root>
        {/if}
      </Card.Content></Card.Root>

      <div class="flex items-center gap-2.5"><h2>Komponenti</h2></div>
      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="flex flex-col gap-3.5 p-4.5 ">
        <p>Banditur <span class="mono">{app.version ? `v${app.version}` : ''}</span></p>
        {#if comps}
          <table class="pieces">
            <thead><tr><th>Isem</th><th>Stat</th><th>Azzjoni</th></tr></thead>
            <tbody>
              {#if comps.uiBad?.length}<tr><td>Interface (screens)</td><td class="bad">ma ħdimtx: {comps.uiBad.join(', ')}</td><td></td></tr>{/if}
              <tr><td>Transcription engine</td><td class:bad={comps.engine === 'missing'}>{pieceText(comps.engine)}{#if deviceLabel(caps.value)}{' · '}<span class="dev" title={MD.deviceTip}>{deviceLabel(caps.value)}</span>{/if}</td><td></td></tr>
              {#each Object.entries(models).filter(([id]) => id !== NEMOTRON || awdjoOk()) as [id, m] (id)}
                <tr><td>{MD.names[id]}</td>
                  <td class:bad={m.error}>{modelText(m)}{#if m.error} · {m.error}{/if}</td>
                  <td>{#if modelAction(m) === 'remove'}<Button variant="outline" size="sm" onclick={() => dropModel(id)}>{MD.remove}</Button>
                    {:else if modelAction(m) === 'download'}<Button variant="outline" size="sm" onclick={() => getModel(id)}>{MD.download}</Button>{/if}</td></tr>
              {/each}
            </tbody>
          </table>
          <p class="text-muted-foreground text-xs leading-snug">{MD.help} {AW.settingsHelp}</p>
          <p class="text-muted-foreground text-xs leading-snug">Il-komponenti (interface, engine) jinsabu barra mill-app (<span class="mono">{comps.dir}</span>) u jinbidlu meta taġġorna.</p>
        {/if}
        {#if comps}<div class="flex items-center gap-2.5"><Button variant="outline" disabled={reloading} onclick={reloadUi}>Erġa’ ikkarga l-interface</Button></div>{/if}
      </Card.Content></Card.Root>

    {:else}
      <div class="flex items-center gap-2.5"><h2>Shortcuts</h2></div>
      <Card.Root class="shrink-0 gap-0 py-0 shadow-xs"><Card.Content class="px-4 py-2 ">
        {#each [['⌘1', 'Kalendarju (u t-tab To-do)'], ['⌘2', 'Pjana'], ...TOOLS.filter(t => t.key).map(t => [`⌘${t.key}`, t.label]), ['⌘B', 'Uri jew aħbi s-sidebar'], ['⌘K', 'Mur fejn trid: screens, avvenimenti, proġetti'], ['⌘,', 'Settings'], ['Esc', 'Agħlaq dijalogu jew menu'], ['?', 'Ix-shortcuts tal-editur tas-subtitles']] as [k, d]}
          <div class="krow"><kbd>{keys(k)}</kbd><span>{d}</span></div>
        {/each}
      </Card.Content></Card.Root>
    {/if}
  </section>
</div>

{#if packsOpen}<WatermarkPacks start={packsStart} onclose={() => (packsOpen = false)} />{/if}

<style>
  .settings { flex: 1; min-height: 0; display: flex; justify-content: center; gap: 40px; padding: 28px 40px 0; }
  .content { width: 760px; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding: 44px 2px 32px; }
  .checks { overflow: hidden; }
  .chk { display: flex; align-items: center; gap: 14px; padding: 13px 16px; border-bottom: 1px solid var(--line-soft); }
  .chk:last-child { border-bottom: 0; }
  .chk .dot { width: 22px; height: 22px; border-radius: 11px; display: grid; place-items: center; font-size: 12px; font-weight: 700; color: #fff; background: var(--ok); flex-shrink: 0; }
  .chk.warn { background: var(--warn-bg); } .chk.warn .dot { background: var(--warn); }
  .chk.error { background: var(--danger-bg); } .chk.error .dot { background: var(--danger); }
  .ct { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .pieces { width: 100%; border-collapse: collapse; margin: 4px 0 10px; }
  .pieces th { text-align: left; font-size: 12px; font-weight: 600; color: var(--muted); padding: 4px 8px 6px 0; border-bottom: 1px solid var(--line-soft); }
  .pieces td { padding: 8px 8px 8px 0; border-bottom: 1px solid var(--line-soft); font-weight: 600; }
  .pieces td:first-child { color: var(--muted); font-weight: 500; }
  .pieces td.bad { color: var(--danger-fg); }
  .dev { font-family: var(--font-mono, ui-monospace, monospace); font-weight: 600; }
  .notes { margin: 2px 0 0; white-space: pre-wrap; line-height: 1.5; }
  .list { overflow: hidden; }
  .srow { padding: 9px 0; border-bottom: 1px solid var(--line-soft); }
  .srow:last-child { border-bottom: 0; }
  .cover-row { display: flex; gap: 16px; align-items: center; }
  .cover-thumb { width: 120px; height: 120px; flex-shrink: 0; border-radius: 8px; border: 1px solid var(--line); display: grid; place-items: center; overflow: hidden; background: repeating-conic-gradient(var(--bg-sunken) 0% 25%, var(--card) 0% 50%) 0 0 / 16px 16px; }
  .cover-thumb img { width: 100%; height: 100%; object-fit: contain; }
  .cover-actions { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .sw { height: 64px; border-radius: 7px; border: 1px solid var(--line); }
  .sw.light { background: #F1EDE8; }
  .sw.dark { background: #1B1917; }
  .sw.system { background: linear-gradient(90deg, #F1EDE8 50%, #1B1917 50%); }
  .keys { padding: 8px 16px; }
  .krow { display: grid; grid-template-columns: 110px 1fr; gap: 12px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--line-soft); }
  .krow:last-child { border-bottom: 0; }
  .krow kbd { justify-self: start; }
</style>
