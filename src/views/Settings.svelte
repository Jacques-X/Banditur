<script>
  import { untrack } from 'svelte';
  import Icon from '../components/Icon.svelte';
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
  import { UPD, MD, AW, SERVER, PUBLISH, SITE, PACKS_SERVER, serverError } from '../strings.js';
  import { models, refreshModels, downloadModel, removeModel, NEMOTRON } from '../lib/models.svelte.js';
  import { modelText, modelAction } from '../lib/models.js';
  import { upd, checkUpdates, startUpdate, busyNow } from '../lib/updates.svelte.js';
  import { buttonState, stateLines, updateState, sizeText, piecesText, updateChannel, setUpdateChannel } from '../lib/updates.js';
  import { BETA } from '../strings.js';
  import { server, signIn, signUp, backToSignIn, signOut, meta } from '../lib/server/session.svelte.js';
  import { baseUrl, setBaseUrl, request } from '../lib/server/client.js';
  import { publishCard, publishTime } from './settings/publish.js';
  import { formFromSite, sitePatch, httpsOk, ogImageOk, SOCIAL_KEYS } from './settings/site.js';

  let { active } = $props();
  const SECTIONS = [
    ['sistema', 'Sistema'], ['dehra', 'Dehra'], ['server', 'Server'],
    ['marki', 'Watermarks'], ['aggornamenti', 'Aġġornamenti'], ['shortcuts', 'Shortcuts'],
  ];
  let packsOpen = $state(false);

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
  function saveUrl() {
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
  let publishError = '';
  let publishBusy = false;
  async function refreshPublish() {
    publishBusy = true;
    try { publish = publishCard(await request('GET', '/v1/admin/publish/status')); publishError = ''; }
    catch (e) { publishError = serverError(e); }
    publishBusy = false;
  }
  $effect(() => { if (active && app.settingsSection === 'server' && server.signedIn && !publish) untrack(refreshPublish); });

  // ── Site settings (signed in): partial PUT with revision; a 409 reloads and lets the user re-apply ──
  let site = $state(null);
  let siteForm = $state(null);
  let siteBusy = false;
  async function loadSite() {
    try { const s = await request('GET', '/v1/admin/site-settings'); site = s; siteForm = formFromSite(s); }
    catch (e) { site = null; siteForm = null; toast(serverError(e), 'error'); }
  }
  async function saveSite() {
    if (!site || siteBusy) return;
    if (SOCIAL_KEYS.some((k) => siteForm.social[k] && !httpsOk(siteForm.social[k]))) return toast(SITE.social_bad, 'warn');
    if (!ogImageOk(siteForm.defaultOgImage)) return toast(SITE.og_bad, 'warn');
    const patch = sitePatch(siteForm, site);
    if (!Object.keys(patch).length) return toast(SITE.no_change, 'info');
    siteBusy = true;
    try {
      const res = await request('PUT', '/v1/admin/site-settings', { body: { ...patch, revision: site.revision } });
      site = res; siteForm = formFromSite(res);
      toast(SITE.saved, 'ok');
    } catch (e) {
      if (e.status === 409 && e.code === 'conflict') {
        await loadSite(); // reload from the server; the user re-applies the changes
        toast(SITE.stale, 'warn');
      } else {
        toast(serverError(e), 'error');
      }
    }
    siteBusy = false;
  }
  $effect(() => { if (active && app.settingsSection === 'server' && server.signedIn && !site) untrack(loadSite); });

  const tone = { ok: 'ok', warn: 'warn', error: 'danger' };
</script>

<div class="settings">
  <nav class="side" aria-label="Taqsimiet tas-Settings">
    <h1>Settings</h1>
    {#each SECTIONS as [id, label]}
      <button type="button" class="sec" aria-current={app.settingsSection === id ? 'page' : undefined} onclick={() => (app.settingsSection = id)}>{label}</button>
    {/each}
  </nav>

  <section class="content scroll">
    {#if app.settingsSection === 'sistema'}
      <div class="h"><h2>Sistema</h2><span class="muted small">{health.at ? `iċċekkjat ${ago(health.at)}` : ''}</span><span class="spacer"></span>
        <button class="btn" type="button" disabled={health.running} onclick={runHealth}><Icon name="refresh" size={14} />{health.running ? 'Qed niċċekkja…' : 'Iċċekkja mill-ġdid'}</button>
        <button class="btn" type="button" onclick={async () => {
          const text = [`Banditur ${app.version || '?'} · ${navigator.userAgent}`, ...health.checks.map(c => `[${c.tone}] ${c.name}: ${c.detail}${c.ver ? ` (${c.ver})` : ''}`)].join('\n');
          try { await navigator.clipboard.writeText(text); toast('Ir-rapport ġie kkupjat. Waħħlu f\'email jew messaġġ.', 'ok'); } catch { toast('Ma stajtx nikkopja.', 'error'); }
        }}>Ikkopja rapport għall-appoġġ</button>
      </div>
      <div class="card checks">
        {#each health.checks as c (c.id)}
          <div class="chk {c.tone}">
            <span class="dot" aria-hidden="true">{c.tone === 'ok' ? '✓' : '!'}</span>
            <span class="ct"><strong>{c.name}</strong><span class="muted small">{c.detail}</span></span>
            <span class="mono muted">{c.ver || ''}</span>
            {#if c.fix}<button class="btn sm primary" type="button" onclick={() => (app.settingsSection = c.fix)}>Irranġa</button>{/if}
          </div>
        {:else}
          <div class="empty">Qed niċċekkja…</div>
        {/each}
      </div>
      <div class="card form">
        <div style="display:flex;align-items:center;gap:8px">
          <span><strong>Cache tar-ritratti</strong> <span class="muted small">· {photoCache.loaded ? `${sizeText(photoCache.bytes) || '0 MB'} minn massimu ta’ ${sizeText(photoCache.limit)}` : 'qed jgħabbi…'}</span></span>
          <span class="spacer"></span>
          <button class="btn sm" type="button" disabled={photoCache.busy || !photoCache.bytes} onclick={clearCache}>Naddaf</button>
        </div>
        <p class="muted small">Thumbnails u previews ta’ Ritratti. Dejjem jistgħu jinbnew mill-ġdid mir-ritratti; l-eqdem jitneħħew waħedhom meta tinqabeż il-limitu.</p>
      </div>
      <p class="help">yt-dlp, ffmpeg u il-model tat-traskrizzjoni jiġu ċċekkjati meta tużahom: jekk xi ħaġa nieqsa, l-għodda tgħidlek x'għandek tagħmel.</p>

    {:else if app.settingsSection === 'dehra'}
      <div class="h"><h2>Dehra</h2></div>
      <div class="themes" role="radiogroup" aria-label="Tema">
        {#each [['light', 'Light'], ['dark', 'Dark'], ['system', `System (${isWindows() ? 'bħal Windows' : 'bħall-Mac'})`]] as [id, label]}
          <button type="button" role="radio" aria-checked={app.theme === id} class="theme" onclick={() => setTheme(id)}>
            <span class="sw {id}" aria-hidden="true"></span>{label}{app.theme === id ? ' ✓' : ''}
          </button>
        {/each}
      </div>
      <label class="check"><input type="checkbox" checked={app.studioDark} onchange={e => setStudioDark(e.currentTarget.checked)} />Traskrittura, Murtali u Posts dejjem f'Dark mode — ir-ritratti u l-videos jidhru aħjar fuq sfond skur</label>

    {:else if app.settingsSection === 'server'}
      <div class="h"><h2>{SERVER.title}</h2></div>

      {#if server.needsUpdate}
        <div class="notice warn" role="status"><span>{SERVER.needs_update(server.meta?.minimumAppVersion)}</span></div>
      {/if}

      <div class="card form">
        <div class="field">
          <span class="label">{SERVER.url_label}</span>
          <div class="field-row">
            <input class="input" type="text" bind:value={urlDraft} placeholder="https://api.stcatherineband.org.mt" />
            <button class="btn" type="button" onclick={saveUrl}>{SERVER.save_url}</button>
          </div>
          <p class="muted small">{SERVER.url_hint}</p>
        </div>
      </div>

      {#if server.signedIn}
        <div class="card form">
          <p><strong>{SERVER.signed_in_as(server.user?.displayName || server.user?.username || '')}</strong></p>
          <p class="muted small">{SERVER.status_signed_in}</p>
          <div class="actions"><button class="btn" type="button" onclick={doSignOut}>{SERVER.signout}</button></div>
        </div>

        <div class="h"><h2>{PUBLISH.title}</h2><span class="spacer"></span>
          <button class="btn" type="button" disabled={publishBusy} onclick={refreshPublish}><Icon name="refresh" size={14} />{publishBusy ? PUBLISH.checking : PUBLISH.refresh}</button>
        </div>
        {#if publishError}
          <div class="notice danger" role="alert"><span>{publishError}</span></div>
        {:else if publish}
          <div class="card form">
            <div class="notice {publish.state === 'failed' ? 'danger' : publish.state === 'building' ? 'info' : 'ok'}" role="status">
              <span>{publish.state === 'failed' ? PUBLISH.state_failed : publish.state === 'building' ? PUBLISH.state_building : PUBLISH.state_idle}</span>
            </div>
            <p class="muted small">{publish.pendingChanges ? PUBLISH.pending_yes : PUBLISH.pending_no}</p>
            <p class="muted small">{publishTime(publish.lastPublishedAt) ? PUBLISH.published(ago(publishTime(publish.lastPublishedAt))) : PUBLISH.never}</p>
            {#if publish.lastError}<div class="notice danger" role="alert"><span>{publish.lastError}</span></div>{/if}
            <p class="muted small">{PUBLISH.display_only}</p>
          </div>
        {:else}
          <div class="notice info" role="status"><span>{PUBLISH.checking}</span></div>
        {/if}

        <div class="h"><h2>{SITE.title}</h2></div>
        {#if site && siteForm}
          <div class="card form">
            <div class="field">
              <span class="label" id="st-mt">{SITE.name_mt}</span>
              <input class="input" type="text" bind:value={siteForm.siteTitleMt} aria-labelledby="st-mt" maxlength="120" />
            </div>
            <div class="field">
              <span class="label" id="st-en">{SITE.name_en}</span>
              <input class="input" type="text" bind:value={siteForm.siteTitleEn} aria-labelledby="st-en" maxlength="120" />
            </div>
            <div class="field">
              <span class="label" id="st-email">{SITE.email}</span>
              <input class="input" type="text" bind:value={siteForm.contactEmail} aria-labelledby="st-email" maxlength="254" autocomplete="email" />
            </div>
            <div class="field">
              <span class="label" id="st-phone">{SITE.phone}</span>
              <input class="input" type="text" bind:value={siteForm.contactPhone} aria-labelledby="st-phone" maxlength="40" />
            </div>
            <div class="field">
              <span class="label">{SITE.social_label}</span>
              {#each SOCIAL_KEYS as k (k)}
                <div class="field">
                  <span class="label" id={`soc-${k}`}>{SITE[k]}</span>
                  <input class="input" type="url" placeholder="https://…" bind:value={siteForm.social[k]} aria-labelledby={`soc-${k}`} maxlength="300" />
                </div>
              {/each}
            </div>
            <div class="field">
              <span class="label" id="st-og">{SITE.og_image}</span>
              <input class="input" type="text" bind:value={siteForm.defaultOgImage} aria-labelledby="st-og" maxlength="500" />
              <p class="muted small">{SITE.og_hint}</p>
            </div>
            <div class="actions">
              <button class="btn primary" type="button" disabled={siteBusy} onclick={saveSite}>{SITE.save}</button>
            </div>
          </div>
        {/if}
      {:else if server.status === 'pending'}
        <div class="notice info" role="status"><span>{SERVER.pending}</span></div>
        <div class="actions"><button class="btn" type="button" onclick={backToSignIn}>{SERVER.back_signin}</button></div>
      {:else if server.status === 'rejected'}
        <div class="notice danger" role="alert"><span>{SERVER.rejected}</span></div>
      {:else if server.status === 'disabled'}
        <div class="notice danger" role="alert"><span>{SERVER.disabled}</span></div>
      {:else}
        <div class="card form">
          <div class="seg" role="tablist">
            <button class="btn" class:active={mode === 'signin'} role="tab" aria-selected={mode === 'signin'} type="button" onclick={() => { mode = 'signin'; server.error = ''; bad = {}; }}>{SERVER.tab_signin}</button>
            <button class="btn" class:active={mode === 'signup'} role="tab" aria-selected={mode === 'signup'} type="button" onclick={() => { mode = 'signup'; server.error = ''; bad = {}; }}>{SERVER.tab_signup}</button>
          </div>
          <div class="field">
            <span class="label" id="sv-user">{SERVER.username}</span>
            <input class="input" type="text" bind:value={uname} autocomplete="username" aria-labelledby="sv-user" aria-invalid={!!bad.username} />
          </div>
          {#if mode === 'signup'}
            <div class="field">
              <span class="label" id="sv-dname">{SERVER.display_name}</span>
              <input class="input" type="text" bind:value={dname} autocomplete="name" aria-labelledby="sv-dname" aria-invalid={!!bad.displayName} />
            </div>
          {/if}
          <div class="field">
            <span class="label" id="sv-pass">{SERVER.password}</span>
            <input class="input" type="password" bind:value={pass} autocomplete={mode === 'signup' ? 'new-password' : 'current-password'} aria-labelledby="sv-pass" aria-invalid={!!bad.password} />
          </div>
          {#if mode === 'signup'}
            <div class="field">
              <span class="label" id="sv-pass2">{SERVER.password_confirm}</span>
              <input class="input" type="password" bind:value={pass2} autocomplete="new-password" aria-labelledby="sv-pass2" aria-invalid={!!bad.confirm} />
              <p class="muted small">{SERVER.signup_hint}</p>
            </div>
          {/if}
          {#if server.totpPrompt && mode === 'signin'}
            <div class="field">
              <span class="label" id="sv-code">{SERVER.code}</span>
              <input class="input" type="text" inputmode="numeric" bind:value={code} aria-labelledby="sv-code" />
              <p class="muted small">{SERVER.code_hint}</p>
            </div>
          {/if}
          {#if server.error}<div class="notice danger" role="alert"><span>{server.error}</span></div>{/if}
          <div class="actions">
            {#if mode === 'signup'}
              <button class="btn primary" type="button" disabled={server.busy} onclick={doSignUp}>{server.busy ? SERVER.signing_up : SERVER.signup}</button>
            {:else}
              <button class="btn primary" type="button" disabled={server.busy} onclick={doSignIn}>{server.busy ? SERVER.signing_in : SERVER.signin}</button>
            {/if}
          </div>
        </div>
      {/if}

    {:else if app.settingsSection === 'marki'}
      <div class="h"><h2>Watermarks</h2><span class="spacer"></span><button class="btn primary" type="button" onclick={() => (packsOpen = true)}>Manage watermarks</button></div>
      <p class="help">Il-watermarks tal-fotografi ma jiġux mal-app: jiġu f'packs (.bwpack) li tinstalla hawn jew minn Album.</p>
      {#if server.signedIn}
        <div class="h"><h2>{PACKS_SERVER.list_title}</h2></div>
        <p class="help">{PACKS_SERVER.add_hint} Iżżid, niżżel u ħassar mill-modal "Manage watermarks".</p>
        {#if srvPacks.error}<div class="notice danger" role="alert"><span>{srvPacks.error}</span></div>{/if}
        <div class="card list">
          {#each srvPacks.packs as p (p.id)}
            <div class="srow"><span><strong>{p.name}</strong> <span class="muted small">· {PACKS_SERVER.meta(p.version, p.fileCount, p.bytes)}</span></span></div>
          {:else}
            <div class="empty">{srvPacks.loaded ? PACKS_SERVER.empty : 'Qed jgħabbi…'}</div>
          {/each}
        </div>
      {/if}
      <div class="card list">
        {#each marks.packs as p (p.id)}
          <div class="prow"><span><strong>{p.name}</strong> <span class="muted small">· version {p.version} · {p.watermarks.length} watermarks</span></span></div>
        {:else}
          <div class="empty">{marks.loaded ? 'L-ebda pack installat.' : 'Qed jgħabbi…'}</div>
        {/each}
      </div>
      <p class="muted small">{markCount()} watermarks installati b'kollox.</p>

      <div class="h"><h2>Album cover</h2></div>
      <p class="help">Album jista’ jagħmel cover kwadru (1080 × 1080) minn ritratt, taħt overlay PNG fiss, b’titlu u data. Agħżel l-overlay hawn; il-cover jinħadem mill-grid ta’ Ritratti (it-tast <kbd>C</kbd>).</p>
      <div class="card form">
        <div class="cover-row">
          <div class="cover-thumb" aria-label="L-overlay tal-album cover">
            {#if album.url}<img src={album.url} alt="Overlay tal-album cover" />{:else}<span class="muted small">{album.loaded ? 'L-ebda overlay' : 'Qed jgħabbi…'}</span>{/if}
          </div>
          <div class="cover-actions">
            <p class="muted small">PNG, preferibbilment 1080 × 1080 bi trasparenza; kull daqs kwadru jiġi skalat.</p>
            <div class="actions">
              <button class="btn" type="button" disabled={album.busy} onclick={pickOverlay}>Agħżel overlay…</button>
              {#if album.path}<button class="btn" type="button" disabled={album.busy} onclick={removeOverlay}>Neħħi</button>{/if}
            </div>
          </div>
        </div>
        <div class="field">
          <span class="label" id="ac-pos">Pożizzjoni tat-test</span>
          <div class="seg" role="group" aria-labelledby="ac-pos">
            {#each POSITIONS as [v, label]}<button type="button" aria-pressed={album.style.pos === v} onclick={() => setStyle({ pos: v })}>{label}</button>{/each}
          </div>
        </div>
        <div class="field">
          <span class="label" id="ac-size">Daqs tat-titlu</span>
          <div class="seg" role="group" aria-labelledby="ac-size">
            {#each Object.keys(TITLE_SIZES) as v}<button type="button" aria-pressed={album.style.size === v} onclick={() => setStyle({ size: v })}>{v}</button>{/each}
          </div>
        </div>
        <label class="check"><input type="color" value={album.style.color} oninput={(e) => setStyle({ color: e.currentTarget.value })} aria-label="Kulur tat-test" />Kulur tat-test<span class="muted small"> · Montserrat, titlu ExtraBold u data SemiBold, f’nofs</span></label>
      </div>

    {:else if app.settingsSection === 'aggornamenti'}
      <div class="h"><h2>{UPD.title}</h2><span class="spacer"></span>
        <button class="btn" type="button" disabled={upd.checking || upd.running} onclick={checkUpdates}><Icon name="refresh" size={14} />{upd.checking ? UPD.checking : UPD.check}</button>
        <button class="btn primary" type="button" disabled={upBtn.disabled} onclick={startUpdate}>{upBtn.label}</button>
      </div>
      <div class="card form">
        <label class="check">
          <input type="checkbox" checked={betaOn} onchange={(e) => toggleBeta(e.currentTarget.checked)} />
          <span>{BETA.label}</span>
        </label>
        <p class="muted small">{BETA.hint}</p>
        {#if betaOn}<div class="notice warn" role="status"><span>{BETA.on_note}</span></div>{/if}
        {#if upd.status?.configured}
          <p><strong>{UPD.versions(upd.status.current, upd.status.latest)}</strong></p>
        {/if}
        {#if UPD.core_note && upd.status?.pieces?.core && (upState === 'available' || upState === 'pending')}
          <p class="muted small">{UPD.core_note}</p>
        {/if}
        <div class="notice {upTone}" role="status">
          <span>{#if upd.running}{upd.progress || UPD.updating}{:else}{#each upLines as line}{line}{' '}{/each}{/if}</span>
        </div>
        {#if upd.running}<div class="progress indeterminate" aria-hidden="true"><span></span></div>{/if}
        {#if upBtn.reason}<p class="help">{upBtn.reason}</p>{/if}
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
          <div class="notice danger" role="alert">
            <div>
              <strong>{UPD.failed_title}</strong>
              <div>{upd.error.msg}</div>
              <p class="help">{UPD.log_hint}</p>
            </div>
          </div>
        {/if}
      </div>

      <div class="h"><h2>Komponenti</h2></div>
      <div class="card form">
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
                  <td>{#if modelAction(m) === 'remove'}<button class="btn sm" type="button" onclick={() => dropModel(id)}>{MD.remove}</button>
                    {:else if modelAction(m) === 'download'}<button class="btn sm" type="button" onclick={() => getModel(id)}>{MD.download}</button>{/if}</td></tr>
              {/each}
            </tbody>
          </table>
          <p class="help">{MD.help} {AW.settingsHelp}</p>
          <p class="help">Il-komponenti (interface, engine) jinsabu barra mill-app (<span class="mono">{comps.dir}</span>) u jinbidlu meta taġġorna.</p>
        {/if}
        {#if comps}<div class="actions"><button class="btn" type="button" disabled={reloading} onclick={reloadUi}>Erġa’ ikkarga l-interface</button></div>{/if}
      </div>

    {:else}
      <div class="h"><h2>Shortcuts</h2></div>
      <div class="card keys">
        {#each [['⌘0', 'Home'], ['⌘1', 'Kalendarju (u t-tab To-do)'], ['⌘2', 'Pjana'], ...TOOLS.filter(t => t.key).map(t => [`⌘${t.key}`, t.label]), ['⌘B', 'Uri jew aħbi s-sidebar'], ['⌘K', 'Mur fejn trid: screens, avvenimenti, proġetti'], ['⌘,', 'Settings'], ['Esc', 'Agħlaq dijalogu jew menu'], ['?', 'Ix-shortcuts tal-editur tas-subtitles']] as [k, d]}
          <div class="krow"><kbd>{keys(k)}</kbd><span>{d}</span></div>
        {/each}
      </div>
    {/if}
  </section>
</div>

{#if packsOpen}<WatermarkPacks onclose={() => (packsOpen = false)} />{/if}

<style>
  .settings { flex: 1; min-height: 0; display: flex; justify-content: center; gap: 40px; padding: 28px 40px 0; }
  .side { width: 200px; flex-shrink: 0; display: flex; flex-direction: column; gap: 2px; }
  .side h1 { margin: 0 0 14px 10px; }
  .sec { text-align: left; padding: 7px 10px; border-radius: 7px; border: 0; background: transparent; color: var(--fg-2); }
  .sec:hover { background: var(--hover); }
  .sec[aria-current="page"] { background: var(--accent-soft-2); color: var(--fg); font-weight: 600; }
  .content { width: 760px; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding: 44px 2px 32px; }
  .h { display: flex; align-items: center; gap: 10px; }
  .checks { overflow: hidden; }
  .chk { display: flex; align-items: center; gap: 14px; padding: 13px 16px; border-bottom: 1px solid var(--line-soft); }
  .chk:last-child { border-bottom: 0; }
  .chk .dot { width: 22px; height: 22px; border-radius: 11px; display: grid; place-items: center; font-size: 12px; font-weight: 700; color: #fff; background: var(--ok); flex-shrink: 0; }
  .chk.warn { background: var(--warn-bg); } .chk.warn .dot { background: var(--warn); }
  .chk.error { background: var(--danger-bg); } .chk.error .dot { background: var(--danger); }
  .ct { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .form { padding: 18px; display: flex; flex-direction: column; gap: 14px; }
  .pieces { width: 100%; border-collapse: collapse; margin: 4px 0 10px; }
  .pieces th { text-align: left; font-size: 12px; font-weight: 600; color: var(--muted); padding: 4px 8px 6px 0; border-bottom: 1px solid var(--line-soft); }
  .pieces td { padding: 8px 8px 8px 0; border-bottom: 1px solid var(--line-soft); font-weight: 600; }
  .pieces td:first-child { color: var(--muted); font-weight: 500; }
  .pieces td.bad { color: var(--danger-fg); }
  .dev { font-family: var(--font-mono, ui-monospace, monospace); font-weight: 600; }
  .actions { display: flex; gap: 10px; align-items: center; }
  .notes { margin: 2px 0 0; white-space: pre-wrap; line-height: 1.5; }
  .list { overflow: hidden; }
  .srow { padding: 9px 0; border-bottom: 1px solid var(--line-soft); }
  .srow:last-child { border-bottom: 0; }
  .cover-row { display: flex; gap: 16px; align-items: center; }
  .cover-thumb { width: 120px; height: 120px; flex-shrink: 0; border-radius: 8px; border: 1px solid var(--line); display: grid; place-items: center; overflow: hidden; background: repeating-conic-gradient(var(--bg-sunken) 0% 25%, var(--card) 0% 50%) 0 0 / 16px 16px; }
  .cover-thumb img { width: 100%; height: 100%; object-fit: contain; }
  .cover-actions { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .themes { display: flex; gap: 12px; }
  .theme { width: 160px; display: flex; flex-direction: column; gap: 8px; padding: 8px; border-radius: 12px; border: 1px solid var(--line); background: var(--card); color: var(--fg); text-align: left; }
  .theme[aria-checked="true"] { border: 2px solid var(--accent); background: var(--accent-soft); font-weight: 600; }
  .sw { height: 64px; border-radius: 7px; border: 1px solid var(--line); }
  .sw.light { background: #F1EDE8; }
  .sw.dark { background: #1B1917; }
  .sw.system { background: linear-gradient(90deg, #F1EDE8 50%, #1B1917 50%); }
  .keys { padding: 8px 16px; }
  .krow { display: grid; grid-template-columns: 110px 1fr; gap: 12px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--line-soft); }
  .krow:last-child { border-bottom: 0; }
  .krow kbd { justify-self: start; }
</style>
