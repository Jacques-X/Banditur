<script>
  // Brand guide (Soċjali): logos, colours, fonts, formats, templates, a LUT folder, tone and do/don't for the
  // committee. Kept per profile on this computer (brand/brand.js); files are pasted Google Drive links that the
  // app only opens (no Drive access, DECISIONS.md 2026-12-07). "Biddel" edits a draft; "Issejvja" stores it.
  // While signed in to the own server the guide is read from /v1/admin/brand-guide and saved back with
  // PUT (partial + revision); a 409 reloads the server copy and lets the user re-apply. Signed out, the
  // local per-profile guide below stays exactly as it was. Server mapping: views/brand/server-brand.js.
  import { untrack } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { app, ls, toast, confirm } from '../lib/app.svelte.js';
  import { openUrl } from '../lib/tauri.js';
  import { store, cal, load } from './kalendarju/calendar.svelte.js';
  import { SERVER_MARKER } from './kalendarju/server-store.js';
  import { storageKey, parse, clean, newId, driveLink, isDriveFolder, thumbnailUrl, rgbOf, readableOn, sizeLabel, ratioOf, campaignColours, defaults } from './brand/brand.js';
  import { server } from '../lib/server/session.svelte.js';
  import { request } from '../lib/server/client.js';
  import { defaultProfileId } from '../lib/server/profiles.js';
  import { fromGuide, toPutBody } from './brand/server-brand.js';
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

  const serverMode = $derived(server.signedIn && srv !== null);
  // The server guide has no templates/sizes/LUT/tone fields: while signed out (or while the read
  // failed) the screen renders the local guide, never the server-shaped one.
  const g = $derived(serverMode ? (draft ?? srv ?? saved) : (draft ?? saved));
  const editing = $derived(draft !== null);
  const campaignSwatches = $derived(campaignColours(campaigns));

  $effect(() => {
    const id = app.profileId;
    if (!active) return;
    // Campaign colours come from the lists on screen: the server's while signed in (loaded once
    // when the view opens), the local store when signed out, exactly as before.
    if (server.signedIn && cal.loadedFor !== SERVER_MARKER) untrack(load);
    untrack(() => {
      if (id !== loadedFor) { loadedFor = id; draft = null; saved = parse(ls.get(storageKey(id), '')); broken = {}; }
    });
    try { campaigns = server.signedIn ? cal.campaigns : store.list(id).campaigns; } catch { campaigns = []; }
  });

  // Signed in: read the server guide once per sign-in; a failed read falls back to the local copy.
  $effect(() => {
    if (!active) return;
    untrack(async () => {
      if (!server.signedIn) { srv = null; srvError = ''; srvTried = false; draft = null; return; }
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

  const edit = () => { draft = $state.snapshot(g); };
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
  function save() {
    if (serverMode) { saveServer($state.snapshot(draft)); return; }
    const d = $state.snapshot(draft);
    const bad = [...d.logos, ...d.templates, ...d.fonts, d.lut].filter((x) => String(x.url ?? '').trim() && !driveLink(x.url)).length;
    saved = clean(d);
    ls.set(storageKey(app.profileId), JSON.stringify(saved));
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

<div class="brand">
  <header class="top">
    <div>
      <h1>Brand guide</h1>
      <p class="muted">Il-marka tal-grupp f’post wieħed. Il-fajls jgħixu fi Drive; hawn il-links, il-kuluri u r-regoli.</p>
      {#if serverMode}
        <p class="muted small">{BRAND_SERVER.hint}{srv.updatedAt ? ` · ${BRAND_SERVER.updated(new Date(srv.updatedAt).toLocaleString())}` : ''}</p>
      {/if}
      {#if srvError && !serverMode}
        <div class="notice danger" role="alert"><span>{srvError}</span></div>
      {/if}
    </div>
    <div class="actions">
      {#if editing}
        <button class="btn" type="button" onclick={cancel}>Ikkanċella</button>
        <button class="btn primary" type="button" onclick={save}>Issejvja</button>
      {:else}
        {#if serverMode}<button class="btn" type="button" onclick={useStarter}>Ħejji l-gwida tal-bidu</button>{/if}
        <button class="btn" type="button" onclick={edit}><Icon name="pen" size={14} /> Biddel</button>
      {/if}
    </div>
  </header>

  <!-- Logos -->
  <section aria-labelledby="b-logos">
    <h2 id="b-logos">Logos</h2>
    {#if serverMode}<p class="muted small">{BRAND_SERVER.logos_hint}</p>{/if}
    <div class="grid">
      {#each g.logos as logo, i (logo.id)}
        {@const thumb = serverMode ? '' : thumbnailUrl(logo.url, 400)}
        <article class="card">
          {#if !serverMode}
            <div class="thumb">
              {#if thumb && !broken[logo.id]}<img src={thumb} alt={logo.label} onerror={() => (broken[logo.id] = true)} />{:else}<Icon name="image" size={28} />{/if}
            </div>
          {/if}
          {#if editing}
            <input class="input" aria-label="Isem tal-logo" bind:value={logo.label} />
            {#if !serverMode}<input class="input" aria-label="Link ta’ Drive" placeholder="https://drive.google.com/…" bind:value={logo.url} />{/if}
            <input class="input" aria-label="Nota" placeholder="Nota" bind:value={logo.note} />
            <button class="link danger" type="button" onclick={() => del(draft.logos, i)}>Neħħi</button>
          {:else}
            <strong>{logo.label}</strong>
            {#if logo.note}<span class="muted small">{logo.note}</span>{/if}
            {#if !serverMode && logo.url}<button class="btn sm" type="button" onclick={() => open(logo.url)}><Icon name="download" size={13} /> Niżżel</button>
            {:else if !serverMode}<span class="muted small">Għad m’hemmx link.</span>{/if}
          {/if}
        </article>
      {/each}
    </div>
    {#if editing && !serverMode}<button class="btn sm" type="button" onclick={() => addTo(draft.logos, { label: 'Logo ġdid', url: '', note: '' })}><Icon name="plus" size={13} /> Żid logo</button>{/if}
  </section>

  <!-- Colours -->
  <section aria-labelledby="b-colours">
    <h2 id="b-colours">Kuluri</h2>
    <div class="swatches">
      {#each g.colours as c, i (c.id)}
        {#if editing}
          <div class="card edit-row">
            <input type="color" aria-label="Kulur" value={c.hex} oninput={(e) => (c.hex = e.currentTarget.value.toUpperCase())} />
            <input class="input" aria-label="Hex" bind:value={c.hex} />
            <input class="input" aria-label="Isem" bind:value={c.name} />
            <input class="input wide" aria-label="Użu" placeholder="Użu" bind:value={c.use} />
            <button class="btn ghost icon" type="button" aria-label="Neħħi" onclick={() => del(draft.colours, i)}><Icon name="trash" size={14} /></button>
          </div>
        {:else}
          <button class="swatch" type="button" style:background={c.hex} style:color={readableOn(c.hex)} onclick={() => copy(c.hex, c.hex)} aria-label="Ikkopja {c.hex} ({c.name})">
            <strong>{c.name}</strong>
            <span class="mono">{c.hex}</span>
            <span class="mono small">{rgbOf(c.hex)?.join(', ')}</span>
            {#if c.use}<span class="small">{c.use}</span>{/if}
          </button>
        {/if}
      {/each}
    </div>
    {#if editing}<button class="btn sm" type="button" onclick={() => addTo(draft.colours, { name: 'Kulur ġdid', hex: '#888888', use: '' })}><Icon name="plus" size={13} /> Żid kulur</button>{/if}
    {#if campaignSwatches.length}
      <h3>Kuluri tal-kampanji <span class="muted small">(mill-Kalendarju, jinbidlu hemm)</span></h3>
      <div class="chips">
        {#each campaignSwatches as c (c.id)}
          <button class="chip" type="button" onclick={() => copy(c.hex, c.hex)} aria-label="Ikkopja {c.hex} ({c.name})"><i style:background={c.hex}></i>{c.name} <span class="mono small muted">{c.hex}</span></button>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Fonts -->
  <section aria-labelledby="b-fonts">
    <h2 id="b-fonts">Fonts</h2>
    {#each g.fonts as f, i (f.id)}
      {#if editing}
        <div class="card edit-row">
          <input class="input" aria-label="Font" bind:value={f.name} />
          <input class="input" aria-label="Weights" placeholder="Bold 700" bind:value={f.weights} />
          <input class="input wide" aria-label="Użu" placeholder="Użu" bind:value={f.use} />
          {#if !serverMode}<input class="input wide" aria-label="Link ta’ Drive" placeholder="Link tal-fajl (mhux obbligatorju)" bind:value={f.url} />{/if}
          <button class="btn ghost icon" type="button" aria-label="Neħħi" onclick={() => del(draft.fonts, i)}><Icon name="trash" size={14} /></button>
        </div>
      {:else}
        <div class="card font">
          <span class="sample" style:font-family="'{f.name}', var(--font-sans)">Aa Għ ħ ż Festa 2027</span>
          <span><strong>{f.name}</strong> <span class="muted">{f.weights}</span><br /><span class="muted small">{f.use}</span></span>
          {#if !serverMode && f.url}<button class="btn sm" type="button" onclick={() => open(f.url)}><Icon name="download" size={13} /> Niżżel</button>{/if}
        </div>
      {/if}
    {/each}
    {#if editing}<button class="btn sm" type="button" onclick={() => addTo(draft.fonts, { name: '', weights: '', use: '', url: '' })}><Icon name="plus" size={13} /> Żid font</button>{/if}
  </section>

  <!-- Daqsijiet / templates / LUT / ton / do-don't: local guide only; the server guide has
       one `notes` text instead (while signed in those sections are replaced by the notes card). -->
  {#if !serverMode}
  <!-- Sizes -->
  <section aria-labelledby="b-sizes">
    <h2 id="b-sizes">Daqsijiet</h2>
    <div class="sizes">
      {#each g.sizes as s, i (s.id)}
        {#if editing}
          <div class="card edit-row">
            <input class="input" aria-label="Isem" bind:value={s.name} />
            <input class="input num" type="number" min="1" aria-label="Wisa’" bind:value={s.w} /> ×
            <input class="input num" type="number" min="1" aria-label="Għoli" bind:value={s.h} />
            <input class="input wide" aria-label="Użu" bind:value={s.use} />
            <button class="btn ghost icon" type="button" aria-label="Neħħi" onclick={() => del(draft.sizes, i)}><Icon name="trash" size={14} /></button>
          </div>
        {:else}
          <button class="card size" type="button" onclick={() => copy(`${s.w}x${s.h}`, sizeLabel(s))} aria-label="Ikkopja {sizeLabel(s)} ({s.name})">
            <i class="frame" style:aspect-ratio="{s.w} / {s.h}"></i>
            <strong>{s.name}</strong><span class="mono">{sizeLabel(s)}</span><span class="muted small">{ratioOf(s)} · {s.use}</span>
          </button>
        {/if}
      {/each}
    </div>
    {#if editing}<button class="btn sm" type="button" onclick={() => addTo(draft.sizes, { name: '', w: 1080, h: 1080, use: '' })}><Icon name="plus" size={13} /> Żid daqs</button>{/if}
  </section>

  <!-- Templates -->
  <section aria-labelledby="b-templates">
    <h2 id="b-templates">Templates (posters u videos)</h2>
    {#if !g.templates.length && !editing}<p class="muted">Għad m’hemm l-ebda template. Żidhom bil-Biddel.</p>{/if}
    {#each g.templates as t, i (t.id)}
      {#if editing}
        <div class="card edit-row">
          <input class="input" aria-label="Isem" bind:value={t.label} />
          <input class="input wide" aria-label="Link ta’ Drive" placeholder="https://drive.google.com/…" bind:value={t.url} />
          <input class="input wide" aria-label="Nota" placeholder="Nota" bind:value={t.note} />
          <button class="btn ghost icon" type="button" aria-label="Neħħi" onclick={() => del(draft.templates, i)}><Icon name="trash" size={14} /></button>
        </div>
      {:else}
        <div class="card font">
          <span><strong>{t.label}</strong>{#if t.note}<br /><span class="muted small">{t.note}</span>{/if}</span>
          {#if t.url}<button class="btn sm" type="button" onclick={() => open(t.url)}><Icon name="external" size={13} /> Iftaħ</button>{:else}<span class="muted small">Għad m’hemmx link.</span>{/if}
        </div>
      {/if}
    {/each}
    {#if editing}<button class="btn sm" type="button" onclick={() => addTo(draft.templates, { label: '', url: '', note: '' })}><Icon name="plus" size={13} /> Żid template</button>{/if}
  </section>

  <!-- LUT folder -->
  <section aria-labelledby="b-lut">
    <h2 id="b-lut">Pakkett tal-LUTs</h2>
    {#if editing}
      <div class="card edit-row">
        <input class="input" aria-label="Isem" bind:value={draft.lut.label} />
        <input class="input wide" aria-label="Link tal-folder ta’ Drive" placeholder="https://drive.google.com/drive/folders/…" bind:value={draft.lut.url} />
        <input class="input wide" aria-label="Nota" bind:value={draft.lut.note} />
      </div>
    {:else}
      <div class="card font">
        <span><strong>{g.lut.label}</strong>{#if g.lut.note}<br /><span class="muted small">{g.lut.note}</span>{/if}</span>
        {#if g.lut.url}<button class="btn sm" type="button" onclick={() => open(g.lut.url)}><Icon name={isDriveFolder(g.lut.url) ? 'folder' : 'download'} size={13} /> Niżżel il-folder</button>{:else}<span class="muted small">Għad m’hemmx link.</span>{/if}
      </div>
    {/if}
  </section>

  <!-- Tone -->
  <section aria-labelledby="b-tone">
    <h2 id="b-tone">Ton u captions</h2>
    {#if editing}
      <div class="field"><label class="label" for="b-voice">Leħen</label><textarea id="b-voice" class="textarea" rows="2" bind:value={draft.tone.voice}></textarea></div>
      <div class="field"><label class="label" for="b-rules">Regoli tal-captions</label><textarea id="b-rules" class="textarea" rows="3" bind:value={draft.tone.rules}></textarea></div>
      <div class="field"><label class="label" for="b-tags">Hashtags</label><input id="b-tags" class="input" placeholder="#festa #malta" bind:value={draft.tone.hashtags} /></div>
      <h3>Eżempji ta’ captions</h3>
      {#each draft.examples as _, i (i)}
        <div class="edit-row"><textarea class="textarea" rows="2" aria-label="Eżempju {i + 1}" bind:value={draft.examples[i]}></textarea><button class="btn ghost icon" type="button" aria-label="Neħħi" onclick={() => del(draft.examples, i)}><Icon name="trash" size={14} /></button></div>
      {/each}
      <button class="btn sm" type="button" onclick={() => draft.examples.push('')}><Icon name="plus" size={13} /> Żid eżempju</button>
    {:else}
      {#if g.tone.voice}<p><strong>Leħen.</strong> {g.tone.voice}</p>{/if}
      {#if g.tone.rules}<p><strong>Regoli.</strong> {g.tone.rules}</p>{/if}
      {#if g.tone.hashtags}<p><strong>Hashtags.</strong> <button class="link" type="button" onclick={() => copy(g.tone.hashtags, 'Il-hashtags')}>{g.tone.hashtags}</button></p>{/if}
      {#each g.examples as ex}<blockquote>{ex} <button class="link small" type="button" onclick={() => copy(ex, 'Il-caption')}>Ikkopja</button></blockquote>{/each}
    {/if}
  </section>

  <!-- Do / don't -->
  <section aria-labelledby="b-do">
    <h2 id="b-do">Agħmel u tagħmilx</h2>
    <div class="two">
      {#each [['dos', 'Agħmel', 'ok'], ['donts', 'Tagħmilx', 'danger']] as [k, title, tone] (k)}
        <div class="card dd {tone}">
          <h3>{title}</h3>
          {#if editing}
            {#each draft[k] as _, i (i)}
              <div class="edit-row"><input class="input wide" aria-label="{title} {i + 1}" bind:value={draft[k][i]} /><button class="btn ghost icon" type="button" aria-label="Neħħi" onclick={() => del(draft[k], i)}><Icon name="trash" size={14} /></button></div>
            {/each}
            <button class="btn sm" type="button" onclick={() => draft[k].push('')}><Icon name="plus" size={13} /> Żid</button>
          {:else}
            <ul>{#each g[k] as line}<li>{line}</li>{/each}</ul>
          {/if}
        </div>
      {/each}
    </div>
  </section>
  {/if}

  <!-- Notes: the server guide's one text field (while signed in). -->
  {#if serverMode}
  <section aria-labelledby="b-notes">
    <h2 id="b-notes">{BRAND_SERVER.notes_label}</h2>
    <p class="muted small">{BRAND_SERVER.notes_hint}</p>
    {#if editing}
      <textarea class="textarea" rows="8" aria-label={BRAND_SERVER.notes_label} bind:value={draft.notes}></textarea>
    {:else}
      {#if g.notes}<blockquote class="notes">{g.notes}</blockquote>{/if}
    {/if}
  </section>
  {/if}
</div>

<style>
  .brand { flex: 1; min-height: 0; overflow: auto; padding: 24px 32px 48px; display: flex; flex-direction: column; gap: 28px; max-width: 1100px; width: 100%; margin: 0 auto; box-sizing: border-box; }
  .top { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  h2 { margin: 0 0 12px; font-size: 16px; }
  h3 { margin: 16px 0 8px; font-size: 13px; }
  p { margin: 0 0 8px; }
  section { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; }
  section > :global(*) { max-width: 100%; }
  .actions { display: flex; gap: 8px; }
  .small { font-size: 12px; }
  .mono { font-family: var(--font-mono); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; align-self: stretch; }
  .card { border: 1px solid var(--line); border-radius: var(--lg-radius); background: var(--lg-card); padding: 12px; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; text-align: left; }
  .thumb { width: 100%; height: 110px; display: grid; place-items: center; background: repeating-conic-gradient(var(--bg-sunken) 0 25%, var(--bg) 0 50%) 0 0 / 16px 16px; border-radius: var(--lg-radius-sm); color: var(--lg-muted); overflow: hidden; }
  .thumb img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; align-self: stretch; }
  .swatch { display: flex; flex-direction: column; gap: 2px; align-items: flex-start; text-align: left; min-height: 120px; padding: 12px; border: 1px solid var(--line-strong); border-radius: var(--lg-radius); cursor: pointer; font: inherit; }
  .swatch:hover { box-shadow: var(--shadow-pop); }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; }
  .chip { display: inline-flex; gap: 6px; align-items: center; padding: 4px 10px; border: 1px solid var(--line); border-radius: 999px; background: var(--lg-card); font: inherit; cursor: pointer; }
  .chip i { width: 12px; height: 12px; border-radius: 50%; border: 1px solid var(--line-strong); }
  .font { flex-direction: row; align-items: center; gap: 16px; align-self: stretch; }
  .font > span:first-child { flex: 1; }
  .sample { font-size: 22px; min-width: 260px; }
  .sizes { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; align-self: stretch; }
  .size { cursor: pointer; font: inherit; color: inherit; }
  .size:hover { box-shadow: var(--shadow-pop); }
  .frame { display: block; height: 56px; max-width: 100%; border: 2px solid var(--lg-accent); border-radius: 3px; background: var(--accent-soft); }
  .edit-row { display: flex; gap: 8px; align-items: center; flex-direction: row; flex-wrap: wrap; align-self: stretch; }
  .edit-row .input { flex: 1 1 140px; }
  .edit-row .wide { flex: 3 1 240px; }
  .edit-row .num { flex: 0 0 90px; }
  .edit-row textarea { flex: 1; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; align-self: stretch; }
  .dd h3 { margin-top: 0; }
  .dd ul { margin: 0; padding-left: 18px; }
  .dd.ok { border-top: 3px solid var(--ok); }
  .dd.danger { border-top: 3px solid var(--danger); }
  blockquote { margin: 0 0 8px; padding: 6px 12px; border-left: 3px solid var(--lg-accent); background: var(--bg-sunken); border-radius: 0 var(--lg-radius-sm) var(--lg-radius-sm) 0; }
  blockquote.notes { white-space: pre-wrap; }
  .field { display: flex; flex-direction: column; gap: 4px; align-self: stretch; }
  :global(.brand .btn.sm) { align-self: flex-start; }
</style>
