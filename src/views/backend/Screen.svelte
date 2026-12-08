<script>
  // Screen: control of the notice-board screens (several; posters, splash screens and notices). Pick a screen, edit
  // its playlist of views, or show a notice on top for a while. A change is "applied" once the screen has polled.
  import { onDestroy, untrack } from 'svelte';
  import { accountClient, account } from '../../lib/account.svelte.js';
  import { KINDS } from './screen-store.js';
  import { toast, confirm, openSettings } from '../../lib/app.svelte.js';
  import { friendlyError } from '../../strings.js';
  import AccountForm from '../../components/AccountForm.svelte';
  import Icon from '../../components/Icon.svelte';

  const client = accountClient('screen');
  const api = (method, path, body) => client.request({ method, path, body });
  const KIND_LABEL = { poster: 'Poster', splash: 'Splash', text: 'Avviż' };

  let screens = $state([]);
  let currentId = $state(null);
  let views = $state([]);
  let editing = $state(null);
  let notice = $state({ title: '', text: '', minutes: 30 });
  let newName = $state(null);
  let error = $state('');
  let timer;

  const current = $derived(screens.find((s) => s.id === currentId) ?? screens[0]);

  async function load() {
    error = '';
    try {
      screens = await api('GET', '/screens');
      if (!screens.some((s) => s.id === currentId)) currentId = screens[0]?.id ?? null;
      views = current ? await api('GET', `/screens/${current.id}/views`) : [];
    } catch (e) { error = friendlyError(e.message); }
    clearTimeout(timer);
    if (screens.some((s) => s.pending)) timer = setTimeout(load, account.url ? 10000 : 2500);   // wait for the screen to confirm (real screens poll every 30–60 s)
  }
  $effect(() => { if (account.user) untrack(load); });   // on open and after signing in
  onDestroy(() => clearTimeout(timer));

  const run = async (fn) => { try { await fn(); await load(); } catch (e) { toast(friendlyError(e.message), 'error'); } };
  const base = () => `/screens/${current.id}`;
  const blank = () => ({ kind: 'poster', title: '', text: '', image: '', seconds: 10, enabled: true, from: '', to: '' });

  const saveView = () => run(async () => {
    const { id, ...body } = editing;
    await api(id ? 'PATCH' : 'POST', `${base()}/views${id ? '/' + id : ''}`, { ...body, seconds: Number(body.seconds) });
    editing = null;
  });
  const removeView = (v) => run(async () => {
    if (await confirm(`Ineħħi “${v.title || KIND_LABEL[v.kind]}”?`, { yes: 'Neħħi', danger: true })) await api('DELETE', `${base()}/views/${v.id}`);
  });
  const move = (i, d) => run(() => {
    const ids = views.map((v) => v.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    return api('POST', `${base()}/views/reorder`, { ids });
  });
  const toggle = (v) => run(() => api('PATCH', `${base()}/views/${v.id}`, { enabled: !v.enabled }));
  const showNow = () => run(async () => { await api('PUT', `${base()}/override`, notice); notice = { title: '', text: '', minutes: 30 }; });
  const clearNow = () => run(() => api('DELETE', `${base()}/override`));
  const addScreen = () => run(async () => { const s = await api('POST', '/screens', { name: newName }); newName = null; currentId = s.id; });
  const removeScreen = () => run(async () => {
    if (await confirm(`Ineħħi l-iskrin “${current.name}”?`, { yes: 'Neħħi', danger: true })) { await api('DELETE', base()); currentId = null; }
  });
</script>

<div class="head">
  <h1>Screen</h1>
  <span class="spacer"></span>
  {#if !account.url}<span class="chip">Data ta’ eżempju</span>{/if}
  <button class="btn sm ghost" type="button" onclick={() => openSettings('kont')}>Kont</button>
</div>

{#if !account.user}
  <div class="card form"><strong>Idħol biex tuża l-iskrins</strong><AccountForm /></div>
{:else}
{#if error}<p class="field-error">{error} <button class="btn sm" type="button" onclick={load}>Erġa’ pprova</button></p>{/if}

<div class="field-row tabs">
  {#each screens as s (s.id)}
    <button class="chip round" type="button" aria-pressed={s.id === current?.id} onclick={() => { currentId = s.id; editing = null; load(); }}>{s.name}</button>
  {/each}
  {#if newName === null}
    <button class="btn sm ghost" type="button" onclick={() => (newName = '')}><Icon name="plus" size={14} />Skrin ġdid</button>
  {:else}
    <form class="field-row" onsubmit={(e) => { e.preventDefault(); addScreen(); }}>
      <input class="input" aria-label="Isem l-iskrin" bind:value={newName} placeholder="Isem" />
      <button class="btn sm primary" type="submit">Żid</button><button class="btn sm" type="button" onclick={() => (newName = null)}>X</button>
    </form>
  {/if}
</div>

{#if current}
  <div class="status card">
    <span><strong>{current.name}</strong>{current.location ? ' · ' + current.location : ''}</span>
    <span class="muted">{current.pending ? (account.url ? 'Qed jitwettaq… (sa minuta)' : 'Qed jitwettaq…') : 'Mgħodda'} · {current.view_count} veduti</span>
    <span class="spacer"></span>
    <label class="check"><input type="checkbox" checked={current.enabled} onchange={(e) => run(() => api('PATCH', base(), { enabled: e.currentTarget.checked }))} /> Mixgħul</label>
    <button class="btn sm danger" type="button" onclick={removeScreen}>Neħħi l-iskrin</button>
  </div>

  <h2>Uri issa</h2>
  {#if current.override}
    <div class="card now"><span><strong>{current.override.title || current.override.text}</strong> · sa {new Date(current.override.until).toLocaleTimeString('mt-MT', { timeStyle: 'short' })}</span>
      <span class="spacer"></span><button class="btn sm" type="button" onclick={clearNow}>Waqqaf</button></div>
  {:else}
    <form class="card form" onsubmit={(e) => { e.preventDefault(); showNow(); }}>
      <div class="field-row">
        <input class="input grow" aria-label="Titlu" placeholder="Titlu" bind:value={notice.title} />
        <input class="input mins" aria-label="Minuti" type="number" min="1" max="1440" bind:value={notice.minutes} /><span class="muted">min</span>
        <button class="btn primary" type="submit">Uri</button>
      </div>
      <input class="input" aria-label="Test" placeholder="Test (mhux obbligatorju)" bind:value={notice.text} />
    </form>
  {/if}

  <h2>Veduti</h2>
  {#if editing}
    <form class="card form" onsubmit={(e) => { e.preventDefault(); saveView(); }}>
      <div class="seg" role="group" aria-label="Tip">
        {#each KINDS as k}<button type="button" aria-pressed={editing.kind === k} onclick={() => (editing.kind = k)}>{KIND_LABEL[k]}</button>{/each}
      </div>
      <input class="input" aria-label="Titlu" placeholder="Titlu" bind:value={editing.title} />
      <textarea class="textarea" aria-label="Test" rows="3" placeholder="Test" bind:value={editing.text}></textarea>
      <input class="input" aria-label="Stampa" placeholder="Stampa (indirizz jew post mill-Kalendarju)" bind:value={editing.image} />
      <div class="field-row">
        <label class="label" for="v-sec">Sekondi</label><input id="v-sec" class="input mins" type="number" min="3" max="600" bind:value={editing.seconds} />
        <label class="label" for="v-from">Minn</label><input id="v-from" class="input" type="date" bind:value={editing.from} />
        <label class="label" for="v-to">Sa</label><input id="v-to" class="input" type="date" bind:value={editing.to} />
      </div>
      <div class="field-row"><span class="spacer"></span><button class="btn" type="button" onclick={() => (editing = null)}>Ikkanċella</button><button class="btn primary" type="submit">Issejvja</button></div>
    </form>
  {:else}
    <button class="btn primary sm" type="button" onclick={() => (editing = blank())}><Icon name="plus" size={14} />Veduta ġdida</button>
    {#each views as v, i (v.id)}
      <div class="row card" class:off={!v.enabled}>
        <span class="chip">{KIND_LABEL[v.kind]}</span>
        <button class="grow link-btn" type="button" onclick={() => (editing = { ...v })}>
          <strong>{v.title || v.text || v.image}</strong>
          <span class="muted">{v.seconds}s{v.from || v.to ? ` · ${v.from || '…'} → ${v.to || '…'}` : ''}</span>
        </button>
        <button class="btn sm ghost" type="button" disabled={i === 0} onclick={() => move(i, -1)} aria-label="Għolli">↑</button>
        <button class="btn sm ghost" type="button" disabled={i === views.length - 1} onclick={() => move(i, 1)} aria-label="Niżżel">↓</button>
        <label class="check"><input type="checkbox" checked={v.enabled} onchange={() => toggle(v)} />Mixgħul</label>
        <button class="btn sm danger" type="button" onclick={() => removeView(v)} aria-label="Neħħi"><Icon name="trash" size={14} /></button>
      </div>
    {:else}
      <div class="empty"><strong>L-iskrin m’għandux veduti</strong><p>Żid poster, splash jew avviż.</p></div>
    {/each}
  {/if}
{:else}
  <div class="empty"><strong>Ebda skrin</strong><p>Żid l-ewwel skrin.</p></div>
{/if}
{/if}

<style>
  .head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
  .head h1 { font-size: 20px; margin: 0; }
  h2 { font-size: 14px; margin: 18px 0 8px; }
  .spacer { flex: 1; }
  .grow { flex: 1; min-width: 0; }
  .tabs { margin-bottom: 12px; flex-wrap: wrap; }
  .status, .now { display: flex; align-items: center; gap: 12px; padding: 10px 14px; }
  .form { padding: 14px; display: flex; flex-direction: column; gap: 10px; max-width: 640px; }
  .mins { width: 80px; flex: none; }
  .row { display: flex; align-items: center; gap: 8px; padding: 8px 14px; margin-top: 8px; }
  .row.off { opacity: .55; }
  .link-btn { all: unset; flex: 1; min-width: 0; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
  .link-btn:focus-visible { box-shadow: var(--focus); }
</style>