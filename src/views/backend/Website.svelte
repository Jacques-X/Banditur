<script>
  // Website: the admin for the Każin website (Każin API, /v1/admin). Staff sign in first. Tabs: Paġni, Attivitajiet,
  // Formoli (contact messages: handle and add notes; membership applications belong to the secretary), Midja (images, PDFs,
  // videos; big files go up in parts), Settings (the site's title, contact, social links, share image). "Ippubblika" rebuilds the static site.
  import { untrack } from 'svelte';
  import { accountClient, account } from '../../lib/account.svelte.js';
  import { SUBMISSION_STATUSES } from './website-store.js';
  import { uploadFile, fileProblem, needsParts } from './upload.js';
  import { toast, confirm, openSettings } from '../../lib/app.svelte.js';
  import { friendlyError } from '../../strings.js';
  import AccountForm from '../../components/AccountForm.svelte';
  import BlockEditor from './BlockEditor.svelte';
  import Icon from '../../components/Icon.svelte';

  const A = '/v1/admin';
  const client = accountClient('website');
  const api = (method, path, body, query) => client.request({ method, path, body, query });
  const TABS = [['pages', 'Paġni'], ['activities', 'Attivitajiet'], ['forms', 'Formoli'], ['media', 'Midja'], ['settings', 'Settings']];
  const STATUS_LABEL = { new: 'Ġdid', read: 'Moqri', handled: 'Mimli', spam: 'Spam' };

  const user = $derived(account.user);   // the app-wide account; a refused key (401) clears it
  let tab = $state('pages');
  let locale = $state('mt');
  let items = $state([]);
  let total = $state(0);
  let editing = $state(null);   // the full record open in the form; `isNew` marks an unsaved one
  let settings = $state(null);
  let uploading = $state(null);   // { name, pct } while a file goes up
  let images = $state([]);        // for the share-image picker
  let loading = $state(false);
  let error = $state('');

  const isContent = $derived(tab === 'pages' || tab === 'activities');
  const idKey = $derived(tab === 'pages' ? 'route' : 'slug');

  /** One place for failures: a refused key goes back to the sign-in, the rest is shown. */
  function handle(e) {
    if (e.status === 401) return;
    const msg = e.fields ? Object.values(e.fields)[0] : friendlyError(e.message);
    toast(msg, 'error');
  }
  async function load() {
    if (!user) return;
    loading = true; error = '';
    try {
      if (tab === 'settings') { settings = await api('GET', `${A}/site-settings`); images = (await api('GET', `${A}/media`, undefined, { limit: 200 })).media.filter((m) => m.mime.startsWith('image/')); }
      else {
        const query = isContent ? { locale, limit: 200 } : tab === 'forms' ? { form: 'contact', limit: 200 } : { limit: 200 };
        const r = await api('GET', `${A}/${tab}`, undefined, query);
        items = r[tab === 'forms' ? 'submissions' : tab]; total = r.total;
      }
    } catch (e) { if (e.status !== 401) error = friendlyError(e.message); }
    loading = false;
  }
  $effect(() => { if (account.user) untrack(load); });   // on open and after signing in
  const pick = (t) => { tab = t; editing = null; items = []; load(); };

  async function open(rec) {
    try { editing = await api('GET', `${A}/${tab}/item`, undefined, { [idKey]: rec[idKey], locale: rec.locale }); }
    catch (e) { handle(e); }
  }
  const blank = () => (tab === 'pages'
    ? { isNew: true, route: '/', locale, title: '', description: '', ogImage: '', status: 'draft', blocks: [] }
    : { isNew: true, slug: '', locale, title: '', excerpt: '', date: '', time: '', image: '', status: 'draft', blocks: [] });

  async function save() {
    const e = editing, nul = (v) => (v === '' || v === undefined ? null : v);
    try {
      let saved;
      if (e.isNew) {
        const body = tab === 'pages'
          ? { route: e.route, locale: e.locale, title: e.title, description: nul(e.description), ogImage: nul(e.ogImage), blocks: e.blocks, status: e.status }
          : { slug: e.slug, locale: e.locale, title: e.title, excerpt: e.excerpt, date: nul(e.date), time: nul(e.time), image: nul(e.image), blocks: e.blocks, status: e.status };
        saved = await api('POST', `${A}/${tab}`, body);
      } else {
        const body = tab === 'pages'
          ? { revision: e.revision, title: e.title, description: nul(e.description), ogImage: nul(e.ogImage), blocks: e.blocks, status: e.status }
          : { revision: e.revision, title: e.title, excerpt: e.excerpt, date: nul(e.date), time: nul(e.time), image: nul(e.image), blocks: e.blocks, status: e.status };
        saved = await api('PATCH', `${A}/${tab}/item`, body, { [idKey]: e[idKey], locale: e.locale });
      }
      editing = null; toast('Issejvjat.', 'ok'); await load();
      return saved;
    } catch (err) {
      if (err.status === 409 && err.current) {
        const reload = await confirm('Xi ħadd ieħor biddel dan l-oġġett. Tixtieq tgħabbi l-verżjoni l-ġdida? Il-bidliet tiegħek jintilfu.', { yes: 'Ġib il-ġdida', no: 'Żomm li għandi' });
        if (reload) editing = err.current;
      } else handle(err);
    }
  }
  async function removeContent(rec) {
    if (!(await confirm(`Ineħħi “${rec.title}”?`, { yes: 'Neħħi', danger: true }))) return;
    try { await api('DELETE', `${A}/${tab}/item`, undefined, { [idKey]: rec[idKey], locale: rec.locale }); await load(); } catch (e) { handle(e); }
  }
  async function setStatus(f, status) {
    try { await api('PATCH', `${A}/forms/${f.id}`, { status }); await load(); } catch (e) { handle(e); }
  }
  async function saveNote(f, note) {
    if (note === (f.note ?? '')) return;
    try { await api('PATCH', `${A}/forms/${f.id}`, { note }); f.note = note; } catch (e) { handle(e); }
  }
  async function upload(e) {
    const file = e.currentTarget.files?.[0]; e.currentTarget.value = '';
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) { toast(problem, 'warn'); return; }
    uploading = { name: file.name, pct: 0, parts: needsParts(file) };
    try { await uploadFile(client, file, { onProgress: (p) => (uploading.pct = Math.round(p * 100)) }); toast('Il-fajl tela’.', 'ok'); await load(); }
    catch (err) { handle(err); }
    uploading = null;
  }
  async function saveAlt(m, field, value) {
    try { await api('PATCH', `${A}/media/${m.id}`, { [field]: value }); } catch (e) { handle(e); }
  }
  async function removeMedia(m) {
    if (!(await confirm(`Ineħħi “${m.filename}”?`, { yes: 'Neħħi', danger: true }))) return;
    try { await api('DELETE', `${A}/media/${m.id}`); await load(); }
    catch (e) { if (e.usedBy) toast(`Għadha tintuża f’: ${e.usedBy.join(', ')}`, 'error'); else handle(e); }
  }
  async function saveSettings() {
    try { settings = await api('PUT', `${A}/site-settings`, settings); toast('Issejvjat.', 'ok'); }
    catch (e) {
      if (e.status === 409 && e.current) {
        if (await confirm('Xi ħadd ieħor biddel is-settings. Nagħmel użu tal-verżjoni l-ġdida (it-tibdil tiegħek jintilef)?', { yes: 'Uża l-ġdida' })) settings = e.current;
      } else handle(e);
    }
  }
  async function publish() {
    try { const r = await api('POST', `${A}/publish`); toast(r.message || 'Qed jinbena s-sit.', 'ok'); } catch (e) { handle(e); }
  }
  const when = (iso) => (iso ? new Date(iso).toLocaleString('mt-MT', { dateStyle: 'medium', timeStyle: 'short' }) : '');
</script>

<div class="head">
  <h1>Website</h1>
  <span class="spacer"></span>
  {#if !account.url}<span class="chip">Data ta’ eżempju</span>{/if}
  {#if user}<button class="btn primary sm" type="button" onclick={publish}>Ippubblika</button>{/if}
  <button class="btn sm ghost" type="button" onclick={() => openSettings('kont')}>Kont</button>
</div>

{#if !user}
  <div class="card form login"><strong>Idħol biex tuża s-sit</strong><AccountForm /></div>
{:else}
  <div class="field-row bar">
    <div class="seg" role="tablist">
      {#each TABS as [id, label]}<button type="button" role="tab" aria-selected={tab === id} onclick={() => pick(id)}>{label}</button>{/each}
    </div>
    {#if isContent}
      <div class="seg" role="group" aria-label="Lingwa">
        {#each ['mt', 'en'] as l}<button type="button" aria-pressed={locale === l} onclick={() => { locale = l; editing = null; load(); }}>{l.toUpperCase()}</button>{/each}
      </div>
    {/if}
  </div>

  {#if error}<p class="field-error">{error} <button class="btn sm" type="button" onclick={load}>Erġa’ pprova</button></p>{/if}

  {#if isContent}
    {#if editing}
      <form class="card form" onsubmit={(e) => { e.preventDefault(); save(); }}>
        <div class="field-row">
          <div class="field grow">
            <label class="label" for="c-id">{tab === 'pages' ? 'Rotta' : 'Slug'}</label>
            <input id="c-id" class="input" bind:value={editing[idKey]} disabled={!editing.isNew} placeholder={tab === 'pages' ? '/dwarna/' : 'festa-2027'} />
          </div>
          <div class="field"><span class="label">Lingwa</span><span class="chip">{editing.locale.toUpperCase()}</span></div>
        </div>
        <div class="field"><label class="label" for="c-title">Titlu</label><input id="c-title" class="input" bind:value={editing.title} required /></div>
        {#if tab === 'pages'}
          <div class="field"><label class="label" for="c-desc">Deskrizzjoni</label><input id="c-desc" class="input" bind:value={editing.description} /></div>
          <div class="field"><label class="label" for="c-og">Stampa għal-link (og)</label><input id="c-og" class="input" bind:value={editing.ogImage} /></div>
        {:else}
          <div class="field"><label class="label" for="c-ex">Qosor</label><textarea id="c-ex" class="textarea" rows="2" bind:value={editing.excerpt}></textarea></div>
          <div class="field-row">
            <div class="field"><label class="label" for="c-date">Data</label><input id="c-date" class="input" type="date" bind:value={editing.date} /></div>
            <div class="field"><label class="label" for="c-time">Ħin</label><input id="c-time" class="input" bind:value={editing.time} placeholder="19:00" /></div>
            <div class="field grow"><label class="label" for="c-img">Stampa</label><input id="c-img" class="input" bind:value={editing.image} /></div>
          </div>
        {/if}
        <span class="label">Kontenut</span>
        <BlockEditor bind:blocks={editing.blocks} />
        <div class="field-row">
          <label class="check"><input type="checkbox" checked={editing.status === 'published'} onchange={(e) => (editing.status = e.currentTarget.checked ? 'published' : 'draft')} /> Pubbliku</label>
          <span class="spacer"></span>
          <button class="btn" type="button" onclick={() => (editing = null)}>Ikkanċella</button>
          <button class="btn primary" type="submit">Issejvja</button>
        </div>
      </form>
    {:else}
      <div class="top"><button class="btn primary sm" type="button" onclick={() => (editing = blank())}><Icon name="plus" size={14} />{tab === 'pages' ? 'Paġna ġdida' : 'Attività ġdida'}</button></div>
      {#each items as rec (rec[idKey] + rec.locale)}
        <div class="row card">
          <button class="link-btn" type="button" onclick={() => open(rec)}>
            <strong>{rec.title}</strong>
            <span class="muted">{rec[idKey]}{rec.date ? ` · ${rec.date}` : ''} · {rec.status === 'published' ? 'pubbliku' : 'abbozz'}</span>
          </button>
          <button class="btn sm danger" type="button" onclick={() => removeContent(rec)} aria-label="Neħħi"><Icon name="trash" size={14} /></button>
        </div>
      {:else}
        {#if !loading}<div class="empty"><strong>Xejn hawn</strong><p>Għal din il-lingwa għad m’hemm xejn.</p></div>{/if}
      {/each}
    {/if}
  {:else if tab === 'forms'}
    <p class="help">Messaġġi tal-kuntatt: aqrahom, immarkahom u żid noti. L-applikazzjonijiet tas-sħubija huma tas-segretarju.</p>
    {#each items as f (f.id)}
      <div class="row card" class:unread={f.status === 'new'}>
        <div class="grow">
          <strong>{f.fields.name || f.fields.email || '—'}</strong>
          <span class="muted">{when(f.receivedAt)}</span>
          {#each Object.entries(f.fields).filter(([k]) => k !== 'name') as [k, v]}<div class="kv"><span class="muted">{k}</span> {v}</div>{/each}
          {#if f.handledBy}<div class="muted">Mimli minn {f.handledBy.displayName}</div>{/if}
          <textarea class="textarea note" rows="2" aria-label="Nota" placeholder="Nota (mhux obbligatorju)" value={f.note ?? ''} onchange={(e) => saveNote(f, e.currentTarget.value)}></textarea>
        </div>
        <select class="select st" aria-label="Status" value={f.status} onchange={(e) => setStatus(f, e.currentTarget.value)}>
          {#each SUBMISSION_STATUSES as st}<option value={st}>{STATUS_LABEL[st]}</option>{/each}
        </select>
      </div>
    {:else}
      {#if !loading}<div class="empty"><strong>Ebda messaġġ</strong></div>{/if}
    {/each}
  {:else if tab === 'media'}
    <div class="top"><label class="btn primary sm"><Icon name="plus" size={14} />Tella’ fajl<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm,application/pdf" hidden disabled={!!uploading} onchange={upload} /></label>
      <span class="help">Stampi sa 10 MB, PDFs sa 200 MB, videos sa 2 GB (jitilgħu f’partijiet).</span></div>
    {#if uploading}<div class="card up" role="status"><span class="grow">{uploading.name}{uploading.parts ? ' · f’partijiet' : ''}</span><progress max="100" value={uploading.pct}></progress><span class="muted">{uploading.pct}%</span></div>{/if}
    {#each items as m (m.id)}
      <div class="row card">
        {#if m.mime.startsWith('image/')}<img class="thumb" src={client.live ? m.url : ''} alt="" onerror={(e) => (e.currentTarget.style.visibility = 'hidden')} />{:else}<span class="thumb kind">{m.mime.startsWith('video/') ? 'VIDEO' : 'PDF'}</span>{/if}
        <div class="grow">
          <strong>{m.filename}</strong> <span class="muted">{m.width && m.height ? `${m.width}×${m.height} · ` : ''}{m.bytes >= 1048576 ? `${(m.bytes / 1048576).toFixed(1)} MB` : `${Math.round(m.bytes / 1024)} KB`}</span>
          <div class="field-row">
            <input class="input" aria-label="Test alternattiv (MT)" placeholder="Alt MT" value={m.altMt} onchange={(e) => saveAlt(m, 'alt_mt', e.currentTarget.value)} />
            <input class="input" aria-label="Test alternattiv (EN)" placeholder="Alt EN" value={m.altEn} onchange={(e) => saveAlt(m, 'alt_en', e.currentTarget.value)} />
          </div>
          <span class="help">{m.url}</span>
        </div>
        <button class="btn sm danger" type="button" onclick={() => removeMedia(m)} aria-label="Neħħi"><Icon name="trash" size={14} /></button>
      </div>
    {:else}
      {#if !loading}<div class="empty"><strong>Ebda fajl</strong></div>{/if}
    {/each}
  {:else if settings}
    <form class="card form" onsubmit={(e) => { e.preventDefault(); saveSettings(); }}>
      <div class="field-row">
        <div class="field grow"><label class="label" for="s-title-mt">Titlu tas-sit (MT)</label><input id="s-title-mt" class="input" bind:value={settings.siteTitle.mt} /></div>
        <div class="field grow"><label class="label" for="s-title-en">Titlu tas-sit (EN)</label><input id="s-title-en" class="input" bind:value={settings.siteTitle.en} /></div>
      </div>
      <div class="field-row">
        <div class="field grow"><label class="label" for="s-mail">Email</label><input id="s-mail" class="input" type="email" bind:value={settings.contactEmail} /></div>
        <div class="field grow"><label class="label" for="s-tel">Telefon</label><input id="s-tel" class="input" bind:value={settings.contactPhone} /></div>
      </div>
      <div class="field-row">
        <div class="field grow"><label class="label" for="s-fb">Facebook</label><input id="s-fb" class="input" placeholder="https://…" bind:value={settings.social.facebook} /></div>
        <div class="field grow"><label class="label" for="s-ig">Instagram</label><input id="s-ig" class="input" placeholder="https://…" bind:value={settings.social.instagram} /></div>
      </div>
      <div class="field-row">
        <div class="field grow"><label class="label" for="s-yt">YouTube</label><input id="s-yt" class="input" placeholder="https://…" bind:value={settings.social.youtube} /></div>
        <div class="field grow"><label class="label" for="s-tt">TikTok</label><input id="s-tt" class="input" placeholder="https://…" bind:value={settings.social.tiktok} /></div>
        <div class="field grow"><label class="label" for="s-x">X</label><input id="s-x" class="input" placeholder="https://…" bind:value={settings.social.x} /></div>
      </div>
      <div class="field"><label class="label" for="s-share">Stampa għall-kondiviżjoni (link ta’ Facebook, WhatsApp…)</label>
        <select id="s-share" class="select" bind:value={settings.defaultOgImage}><option value="">Xejn</option>{#each images as m (m.id)}<option value={m.url}>{m.filename}</option>{/each}</select></div>
      <div class="field-row"><button class="btn primary" type="submit">Issejvja</button></div>
    </form>
  {/if}
{/if}

<style>
  .head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
  .head h1 { font-size: 20px; margin: 0; }
  .spacer { flex: 1; }
  .grow { flex: 1; min-width: 0; }
  .bar { margin-bottom: 12px; flex-wrap: wrap; }
  .top { margin: 4px 0 10px; }
  .form { margin-top: 8px; padding: 16px; display: flex; flex-direction: column; gap: 12px; max-width: 720px; }
  .login { max-width: 400px; }
  .row { display: flex; align-items: center; gap: 8px; padding: 10px 14px; margin-top: 8px; }
  .row.unread { border-color: var(--accent); }
  .kv { margin-top: 2px; white-space: pre-wrap; }
  .st { width: 150px; flex: none; }
  .note { margin-top: 6px; }
  .up { display: flex; align-items: center; gap: 10px; padding: 8px 14px; margin-bottom: 8px; }
  .up progress { width: 160px; accent-color: var(--accent); }
  .kind { display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 700; color: var(--muted); }
  .thumb { width: 56px; height: 56px; object-fit: cover; border-radius: 6px; background: var(--track); flex: none; }
  .link-btn { all: unset; flex: 1; min-width: 0; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
  .link-btn:focus-visible { box-shadow: var(--focus); }
</style>
