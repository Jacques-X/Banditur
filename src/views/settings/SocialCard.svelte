<script>
  import { onMount, onDestroy } from 'svelte';
  import { request } from '../../lib/server/client.js';
  import { toast, confirm } from '../../lib/app.svelte.js';
  import { openUrl } from '../../lib/tauri.js';
  import { SOCIAL, serverError } from '../../strings.js';
  import { listAccounts, startLink, waitForLink, chooseLink, removeAccount } from './social.js';

  let shared = $state([]);
  let mine = $state([]);
  let error = $state('');
  let busy = $state(false);
  let waiting = $state(false);
  let choosing = $state(null); // { linkId, pages }
  let picked = $state({});
  let stop = false;

  async function load() {
    try {
      const r = await listAccounts(request);
      shared = r.shared; mine = r.mine; error = '';
    } catch (e) {
      error = serverError(e);
    }
  }
  onMount(load);
  onDestroy(() => { stop = true; });

  function problem(e) {
    if (e?.status === 503) return SOCIAL.not_configured;
    if (e?.status === 410) return SOCIAL.expired;
    return serverError(e);
  }

  async function link(provider) {
    if (busy) return;
    busy = true; stop = false;
    try {
      const { linkId, url } = await startLink(request, provider);
      await openUrl(url);
      waiting = true;
      const v = await waitForLink(request, linkId, { cancelled: () => stop });
      waiting = false;
      if (!v) return;
      if (v.step === 'failed') { toast(SOCIAL.failed, 'error'); return; }
      if (v.step === 'choose') {
        choosing = { linkId: v.linkId, pages: v.pages };
        picked = Object.fromEntries(v.pages.map((p) => [p.id, true]));
        return;
      }
      toast(SOCIAL.linked, 'ok');
      await load();
    } catch (e) {
      waiting = false;
      toast(problem(e), 'error');
    } finally {
      busy = false;
    }
  }

  function cancel() { stop = true; waiting = false; }

  async function savePages() {
    if (!choosing) return;
    const ids = Object.keys(picked).filter((id) => picked[id]);
    if (!ids.length) { choosing = null; return; }
    busy = true;
    try {
      await chooseLink(request, choosing.linkId, ids);
      choosing = null;
      toast(SOCIAL.linked, 'ok');
      await load();
    } catch (e) {
      toast(problem(e), 'error');
    } finally {
      busy = false;
    }
  }

  async function remove(a) {
    if (!(await confirm(SOCIAL.remove_ask(a.name || a.handle), { yes: SOCIAL.remove, danger: true }))) return;
    try {
      await removeAccount(request, a.id);
      toast(SOCIAL.removed, 'ok');
      await load();
    } catch (e) {
      toast(problem(e), 'error');
    }
  }
</script>

{#snippet rows(list, empty)}
  {#each list as a (a.id)}
    <div class="srow">
      <span>
        <strong>{a.name || a.handle}</strong>
        <span class="muted small"> · {SOCIAL.platform[a.platform]}{a.handle && a.name ? ` · ${a.handle}` : ''}{a.linkedBy && a.shared ? ` · ${a.linkedBy}` : ''}</span>
        {#if a.needsReauth}<span class="small"> · {SOCIAL.reauth}</span>{/if}
      </span>
      {#if a.canRemove}<button class="btn" type="button" onclick={() => remove(a)}>{SOCIAL.remove}</button>{/if}
    </div>
  {:else}
    <p class="muted small">{empty}</p>
  {/each}
{/snippet}

<div class="h"><h2>{SOCIAL.title}</h2></div>
{#if error}<div class="notice danger" role="alert"><span>{error}</span></div>{/if}
<div class="card list">
  <p class="muted small">{SOCIAL.hint}</p>
  <h3 class="small">{SOCIAL.shared}</h3>
  {@render rows(shared, SOCIAL.none_shared)}
  <h3 class="small">{SOCIAL.mine}</h3>
  {@render rows(mine, SOCIAL.none_mine)}

  {#if choosing}
    <div class="field">
      <span class="label">{SOCIAL.choose}</span>
      {#each choosing.pages as p (p.id)}
        <label class="check"><input type="checkbox" bind:checked={picked[p.id]} /> {p.name}{p.instagram ? ` · ${SOCIAL.with_ig(p.instagram)}` : ''}</label>
      {/each}
      <div class="actions"><button class="btn primary" type="button" disabled={busy} onclick={savePages}>{SOCIAL.choose_save}</button></div>
    </div>
  {:else if waiting}
    <p class="muted small" role="status">{SOCIAL.waiting}</p>
    <div class="actions"><button class="btn" type="button" onclick={cancel}>{SOCIAL.cancel}</button></div>
  {:else}
    <div class="actions">
      <button class="btn" type="button" disabled={busy} onclick={() => link('meta')}>{SOCIAL.link_meta}</button>
      <button class="btn" type="button" disabled={busy} onclick={() => link('tiktok')}>{SOCIAL.link_tiktok}</button>
    </div>
  {/if}
</div>
