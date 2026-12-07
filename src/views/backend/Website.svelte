<script>
  // Website: the admin for the Każin website's backend. Tabs: Aħbarijiet (news), Paġni, Messaġġi, Sit (settings + publish).
  import { onMount } from 'svelte';
  import { createClient } from './api.js';
  import { toast, confirm } from '../../lib/app.svelte.js';
  import { friendlyError } from '../../strings.js';
  import Connection from './Connection.svelte';
  import Icon from '../../components/Icon.svelte';

  const client = createClient('website', localStorage);
  const api = (method, path, body) => client.request({ method, path, body });
  const TABS = [['news', 'Aħbarijiet'], ['pages', 'Paġni'], ['messages', 'Messaġġi'], ['site', 'Sit']];

  let tab = $state('news');
  let overview = $state(null);
  let items = $state([]);
  let editing = $state(null);   // a draft record open in the form
  let settings = $state({});
  let loading = $state(false);
  let error = $state('');

  async function load() {
    loading = true; error = '';
    try {
      overview = await api('GET', '/overview');
      if (tab === 'site') settings = await api('GET', '/settings');
      else items = await api('GET', '/' + tab);
    } catch (e) { error = friendlyError(e.message); }
    loading = false;
  }
  onMount(load);
  function pick(t) { tab = t; editing = null; load(); }

  const blank = () => (tab === 'news' ? { title: '', body: '', date: '', image: '', status: 'draft' } : { title: '', slug: '', body: '', status: 'draft' });
  async function save() {
    try {
      const { id, ...body } = editing;
      await api(id ? 'PATCH' : 'POST', `/${tab}${id ? '/' + id : ''}`, id ? body : { ...body, request_id: crypto.randomUUID() });
      editing = null; await load();
    } catch (e) { toast(friendlyError(e.message), 'error'); }
  }
  async function remove(rec) {
    if (!(await confirm(`Ineħħi “${rec.title}”?`, { yes: 'Neħħi', danger: true }))) return;
    try { await api('DELETE', `/${tab}/${rec.id}`); await load(); } catch (e) { toast(friendlyError(e.message), 'error'); }
  }
  async function toggleRead(m) {
    try { await api('PATCH', `/messages/${m.id}`, { read: !m.read }); await load(); } catch (e) { toast(friendlyError(e.message), 'error'); }
  }
  async function saveSettings() {
    try { settings = await api('PATCH', '/settings', settings); toast('Issejvjat.', 'ok'); await load(); } catch (e) { toast(friendlyError(e.message), 'error'); }
  }
  async function publish() {
    try { await api('POST', '/publish'); toast('Is-sit ippubblikat.', 'ok'); await load(); } catch (e) { toast(friendlyError(e.message), 'error'); }
  }
  const when = (iso) => (iso ? new Date(iso).toLocaleString('mt-MT', { dateStyle: 'medium', timeStyle: 'short' }) : 'qatt');
</script>

<div class="head">
  <h1>Website</h1>
  <span class="spacer"></span>
  {#if overview}
    <span class="muted">Ippubblikat: {when(overview.published_at)}{overview.unpublished_changes ? ' · bil-bidliet mhux ippubblikati' : ''}</span>
    <button class="btn primary sm" type="button" disabled={!overview.unpublished_changes} onclick={publish}>Ippubblika</button>
  {/if}
  <Connection name="website" {client} onchange={load} />
</div>

<div class="seg" role="tablist">
  {#each TABS as [id, label]}
    <button type="button" role="tab" aria-selected={tab === id} onclick={() => pick(id)}>
      {label}{#if id === 'messages' && overview?.counts.unread_messages} ({overview.counts.unread_messages}){/if}
    </button>
  {/each}
</div>

{#if error}<p class="field-error">{error} <button class="btn sm" type="button" onclick={load}>Erġa’ pprova</button></p>{/if}

{#if tab === 'news' || tab === 'pages'}
  {#if editing}
    <form class="card form" onsubmit={(e) => { e.preventDefault(); save(); }}>
      <div class="field"><label class="label" for="w-title">Titlu</label><input id="w-title" class="input" bind:value={editing.title} required /></div>
      {#if tab === 'pages'}
        <div class="field"><label class="label" for="w-slug">Slug</label><input id="w-slug" class="input" bind:value={editing.slug} placeholder="awtomatiku mit-titlu" /></div>
      {:else}
        <div class="field-row">
          <div class="field"><label class="label" for="w-date">Data</label><input id="w-date" class="input" type="date" bind:value={editing.date} /></div>
          <div class="field grow"><label class="label" for="w-img">Stampa (indirizz)</label><input id="w-img" class="input" bind:value={editing.image} /></div>
        </div>
      {/if}
      <div class="field"><label class="label" for="w-body">Test</label><textarea id="w-body" class="textarea" rows="8" bind:value={editing.body}></textarea></div>
      <div class="field-row">
        <label class="check"><input type="checkbox" checked={editing.status === 'published'} onchange={(e) => (editing.status = e.currentTarget.checked ? 'published' : 'draft')} /> Pubbliku</label>
        <span class="spacer"></span>
        <button class="btn" type="button" onclick={() => (editing = null)}>Ikkanċella</button>
        <button class="btn primary" type="submit">Issejvja</button>
      </div>
    </form>
  {:else}
    <div class="bar"><button class="btn primary sm" type="button" onclick={() => (editing = blank())}><Icon name="plus" size={14} />{tab === 'news' ? 'Aħbar ġdid' : 'Paġna ġdida'}</button></div>
    {#each items as rec (rec.id)}
      <div class="row card">
        <button class="grow link-btn" type="button" onclick={() => (editing = { ...rec })}>
          <strong>{rec.title}</strong>
          <span class="muted">{tab === 'news' ? rec.date : '/' + rec.slug} · {rec.status === 'published' ? 'pubbliku' : 'abbozz'}</span>
        </button>
        <button class="btn sm danger" type="button" onclick={() => remove(rec)} aria-label="Neħħi"><Icon name="trash" size={14} /></button>
      </div>
    {:else}
      {#if !loading}<div class="empty"><strong>Xejn hawn</strong><p>Żid l-ewwel {tab === 'news' ? 'aħbar' : 'paġna'}.</p></div>{/if}
    {/each}
  {/if}
{:else if tab === 'messages'}
  {#each items as m (m.id)}
    <div class="row card" class:unread={!m.read}>
      <div class="grow"><strong>{m.name}</strong> <span class="muted">{m.email} · {when(m.created_at)}</span><p>{m.body}</p></div>
      <button class="btn sm" type="button" onclick={() => toggleRead(m)}>{m.read ? 'Immarka mhux moqri' : 'Immarka moqri'}</button>
      <button class="btn sm danger" type="button" onclick={() => remove({ ...m, title: m.name })} aria-label="Neħħi"><Icon name="trash" size={14} /></button>
    </div>
  {:else}
    {#if !loading}<div class="empty"><strong>Ebda messaġġ</strong></div>{/if}
  {/each}
{:else}
  <form class="card form" onsubmit={(e) => { e.preventDefault(); saveSettings(); }}>
    {#each [['site_title', 'Isem is-sit'], ['contact_email', 'Email'], ['phone', 'Telefon'], ['address', 'Indirizz'], ['facebook', 'Facebook'], ['instagram', 'Instagram']] as [k, label]}
      <div class="field"><label class="label" for="s-{k}">{label}</label><input id="s-{k}" class="input" bind:value={settings[k]} /></div>
    {/each}
    <div class="field-row"><button class="btn primary" type="submit">Issejvja</button></div>
  </form>
{/if}

<style>
  .head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
  .head h1 { font-size: 20px; margin: 0; }
  .spacer { flex: 1; }
  .grow { flex: 1; min-width: 0; }
  .bar { margin: 14px 0 10px; }
  .form { margin-top: 14px; padding: 16px; display: flex; flex-direction: column; gap: 12px; max-width: 640px; }
  .row { display: flex; align-items: center; gap: 8px; padding: 10px 14px; margin-top: 8px; }
  .row.unread { border-color: var(--accent); }
  .row p { margin: 4px 0 0; white-space: pre-wrap; }
  .link-btn { all: unset; flex: 1; min-width: 0; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
  .link-btn:focus-visible { box-shadow: var(--focus); }
</style>
