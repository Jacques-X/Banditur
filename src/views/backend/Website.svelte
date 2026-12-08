<script>
  // Website: the admin for the Każin website (Każin API, /v1/admin). Staff sign in first. Tabs: Paġni, Attivitajiet,
  // Formoli (contact and membership submissions), Midja, Settings (club). "Ippubblika" rebuilds the static site.
  import { onMount } from 'svelte';
  import { createClient } from './api.js';
  import { SUBMISSION_STATUSES } from './website-store.js';
  import { toast, confirm } from '../../lib/app.svelte.js';
  import { friendlyError } from '../../strings.js';
  import Connection from './Connection.svelte';
  import BlockEditor from './BlockEditor.svelte';
  import Icon from '../../components/Icon.svelte';

  const A = '/v1/admin';
  const client = createClient('website', localStorage);
  const api = (method, path, body, query) => client.request({ method, path, body, query });
  const TABS = [['pages', 'Paġni'], ['activities', 'Attivitajiet'], ['forms', 'Formoli'], ['media', 'Midja'], ['settings', 'Settings']];
  const STATUS_LABEL = { new: 'Ġdid', read: 'Moqri', handled: 'Mimli', info_requested: 'Mitluba info', approved: 'Approvat', rejected: 'Miċħud', spam: 'Spam' };

  let user = $state(client.session?.user ?? null);
  let tab = $state('pages');
  let locale = $state('mt');
  let items = $state([]);
  let total = $state(0);
  let editing = $state(null);   // the full record open in the form; `isNew` marks an unsaved one
  let settings = $state(null);
  let formFilter = $state('');
  let loading = $state(false);
  let error = $state('');
  let login = $state({ username: '', password: '' });
  let busy = $state(false);

  const isContent = $derived(tab === 'pages' || tab === 'activities');
  const idKey = $derived(tab === 'pages' ? 'route' : 'slug');

  /** One place for failures: a refused key goes back to the sign-in, the rest is shown. */
  function handle(e) {
    if (e.status === 401) { user = null; return; }
    const msg = e.fields ? Object.values(e.fields)[0] : friendlyError(e.message);
    toast(msg, 'error');
  }
  async function load() {
    if (!user) return;
    loading = true; error = '';
    try {
      if (tab === 'settings') settings = (await api('GET', `${A}/settings`)).settings;
      else {
        const query = isContent ? { locale, limit: 200 } : tab === 'forms' ? { form: formFilter, limit: 200 } : { limit: 200 };
        const r = await api('GET', `${A}/${tab}`, undefined, query);
        items = r[tab === 'forms' ? 'submissions' : tab]; total = r.total;
      }
    } catch (e) { if (e.status === 401) user = null; else error = friendlyError(e.message); }
    loading = false;
  }
  onMount(load);
  const pick = (t) => { tab = t; editing = null; items = []; load(); };

  async function signIn() {
    busy = true;
    try { user = await client.login(login.username, login.password, 'Banditur'); login.password = ''; await load(); }
    catch (e) { toast(e.status === 423 ? 'L-account inqafel. Erġa’ pprova aktar tard.' : e.status === 401 ? 'Isem jew password ħażin.' : friendlyError(e.message), 'error'); }
    busy = false;
  }
  async function signOut() { await client.logout(); user = null; items = []; editing = null; }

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
  async function upload(e) {
    const file = e.currentTarget.files?.[0]; e.currentTarget.value = '';
    if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    try { await api('POST', `${A}/media`, fd); toast('Stampa mgħoddija.', 'ok'); await load(); } catch (err) { handle(err); }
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
    try { settings = (await api('PUT', `${A}/settings`, settings)).settings; toast('Issejvjat.', 'ok'); } catch (e) { handle(e); }
  }
  async function publish() {
    try { const r = await api('POST', `${A}/publish`); toast(r.message || 'Qed jinbena s-sit.', 'ok'); } catch (e) { handle(e); }
  }
  const money = (c) => (c / 100).toFixed(2);
  const cents = (v) => Math.round(Number(v) * 100);
  const when = (iso) => (iso ? new Date(iso).toLocaleString('mt-MT', { dateStyle: 'medium', timeStyle: 'short' }) : '');
</script>

<div class="head">
  <h1>Website</h1>
  <span class="spacer"></span>
  {#if user}
    <span class="muted">{user.displayName}</span>
    <button class="btn primary sm" type="button" onclick={publish}>Ippubblika</button>
    <button class="btn sm" type="button" onclick={signOut}>Oħroġ</button>
  {/if}
  <Connection name="website" {client} appKey={false} onchange={load} />
</div>

{#if !user}
  <form class="card form login" onsubmit={(e) => { e.preventDefault(); signIn(); }}>
    <strong>Idħol bħala staff</strong>
    <div class="field"><label class="label" for="l-user">Isem tal-utent</label><input id="l-user" class="input" autocomplete="username" bind:value={login.username} required /></div>
    <div class="field"><label class="label" for="l-pass">Password</label><input id="l-pass" class="input" type="password" autocomplete="current-password" bind:value={login.password} required /></div>
    {#if !client.live}<span class="help">Data ta’ eżempju: kwalunkwe isem u password jaħdmu.</span>{/if}
    <button class="btn primary" type="submit" disabled={busy}>Idħol</button>
  </form>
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
    {#if tab === 'forms'}
      <select class="select" aria-label="Formola" bind:value={formFilter} onchange={load}><option value="">Kollox</option><option value="contact">Kuntatt</option><option value="membership">Sħubija</option></select>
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
    {#each items as f (f.id)}
      <div class="row card" class:unread={f.status === 'new'}>
        <div class="grow">
          <strong>{f.fields.name || f.fields.email || '—'}</strong>
          <span class="muted">{f.form === 'contact' ? 'Kuntatt' : 'Sħubija'} · {when(f.receivedAt)}{f.idCardLast4 ? ` · ID …${f.idCardLast4}` : ''}</span>
          {#each Object.entries(f.fields).filter(([k]) => k !== 'name') as [k, v]}<div class="kv"><span class="muted">{k}</span> {v}</div>{/each}
        </div>
        <select class="select st" aria-label="Status" value={f.status} onchange={(e) => setStatus(f, e.currentTarget.value)}>
          {#each SUBMISSION_STATUSES as s}<option value={s}>{STATUS_LABEL[s]}</option>{/each}
        </select>
      </div>
    {:else}
      {#if !loading}<div class="empty"><strong>Xejn hawn</strong></div>{/if}
    {/each}
    {#if items.some((f) => f.form === 'membership')}<p class="help">L-approvazzjoni tal-applikazzjonijiet tas-sħubija ssir fl-app tal-membri, mhux hawn.</p>{/if}
  {:else if tab === 'media'}
    <div class="top"><label class="btn primary sm"><Icon name="plus" size={14} />Tella’ stampa<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onchange={upload} /></label></div>
    {#each items as m (m.id)}
      <div class="row card">
        <img class="thumb" src={client.live ? m.url : ''} alt="" onerror={(e) => (e.currentTarget.style.visibility = 'hidden')} />
        <div class="grow">
          <strong>{m.filename}</strong> <span class="muted">{m.width && m.height ? `${m.width}×${m.height} · ` : ''}{Math.round(m.bytes / 1024)} KB</span>
          <div class="field-row">
            <input class="input" aria-label="Test alternattiv (MT)" placeholder="Alt MT" value={m.altMt} onchange={(e) => saveAlt(m, 'alt_mt', e.currentTarget.value)} />
            <input class="input" aria-label="Test alternattiv (EN)" placeholder="Alt EN" value={m.altEn} onchange={(e) => saveAlt(m, 'alt_en', e.currentTarget.value)} />
          </div>
          <span class="help">{m.url}</span>
        </div>
        <button class="btn sm danger" type="button" onclick={() => removeMedia(m)} aria-label="Neħħi"><Icon name="trash" size={14} /></button>
      </div>
    {:else}
      {#if !loading}<div class="empty"><strong>Ebda stampa</strong></div>{/if}
    {/each}
  {:else if settings}
    <form class="card form" onsubmit={(e) => { e.preventDefault(); saveSettings(); }}>
      <div class="field"><label class="label" for="s-name">Isem tal-każin</label><input id="s-name" class="input" bind:value={settings.club_name} required /></div>
      <div class="field"><label class="label" for="s-addr">Indirizz</label><input id="s-addr" class="input" bind:value={settings.club_address} /></div>
      <div class="field-row">
        <div class="field"><label class="label" for="s-f1">Ħlas Soċjetà (€)</label><input id="s-f1" class="input" type="number" min="0" step="0.01" value={money(settings.membership_fee_cents.socjeta)} onchange={(e) => (settings.membership_fee_cents.socjeta = cents(e.currentTarget.value))} /></div>
        <div class="field"><label class="label" for="s-f2">Ħlas Żgħażagħ (€)</label><input id="s-f2" class="input" type="number" min="0" step="0.01" value={money(settings.membership_fee_cents.zghazagh)} onchange={(e) => (settings.membership_fee_cents.zghazagh = cents(e.currentTarget.value))} /></div>
        <div class="field"><label class="label" for="s-mo">Xahar tat-tiġdid</label><input id="s-mo" class="input" type="number" min="1" max="12" bind:value={settings.renewal_month} /></div>
      </div>
      <div class="field-row">
        <div class="field"><label class="label" for="s-pre">Prefiss tal-irċevuti</label><input id="s-pre" class="input" bind:value={settings.receipt_prefix} /></div>
        <div class="field grow"><label class="label" for="s-sig">Firmatarju</label><input id="s-sig" class="input" bind:value={settings.receipt_signatory} /></div>
      </div>
      <div class="field"><label class="label" for="s-foot">Test fil-qiegħ tal-irċevuta</label><textarea id="s-foot" class="textarea" rows="2" bind:value={settings.receipt_footer_text}></textarea></div>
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
  .login { max-width: 360px; }
  .row { display: flex; align-items: center; gap: 8px; padding: 10px 14px; margin-top: 8px; }
  .row.unread { border-color: var(--accent); }
  .kv { margin-top: 2px; white-space: pre-wrap; }
  .st { width: 150px; flex: none; }
  .thumb { width: 56px; height: 56px; object-fit: cover; border-radius: 6px; background: var(--track); flex: none; }
  .link-btn { all: unset; flex: 1; min-width: 0; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
  .link-btn:focus-visible { box-shadow: var(--focus); }
</style>
