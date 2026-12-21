<script>
  import { onMount } from 'svelte';
  import Modal from '../../components/Modal.svelte';
  import { request } from '../../lib/server/client.js';
  import { openUrl } from '../../lib/tauri.js';
  import { POSTNOW, serverError } from '../../strings.js';
  import { listAccounts } from '../settings/social.js';
  import { accountsForSlot, postToAccounts, isDirectMediaUrl, SOCIAL_OF } from './scheduling.js';
  import { formatOf } from './campaigns.js';

  /** The saved post to publish now. */
  let { slot, onclose } = $props();

  let groups = $state(null); // { fb: [...], ig: [...], tt: [...] }
  let error = $state('');
  let picked = $state({});
  let running = $state(false);
  let results = $state(null); // [{ account, ok, url, sentToDrafts, error }]

  const direct = $derived(isDirectMediaUrl(slot.media_url));
  const isVideo = $derived(formatOf(slot.category) === 'video');
  const webOnly = $derived((slot.platforms || []).includes('web'));

  onMount(async () => {
    try {
      groups = accountsForSlot($state.snapshot(slot), await listAccounts(request));
      // One account on a platform needs no choosing.
      picked = Object.fromEntries(Object.values(groups).filter((l) => l.length === 1).map((l) => [l[0].id, true]));
    } catch (e) {
      error = serverError(e);
    }
  });

  const all = $derived(Object.values(groups || {}).flat());
  const chosen = $derived(all.filter((a) => picked[a.id]));
  const hasTikTok = $derived(chosen.some((a) => a.platform === 'tiktok'));
  const tiktokBlocked = $derived(chosen.some((a) => a.platform === 'tiktok') && !isVideo);

  async function publish() {
    if (!chosen.length || !direct || tiktokBlocked) return;
    running = true;
    const out = await postToAccounts(request, $state.snapshot(slot), chosen.map((a) => a.id));
    results = out.map((r) => ({ ...r, account: all.find((a) => a.id === r.accountId) }));
    running = false;
  }
  const name = (a) => `${a?.name || a?.handle || ''}`;
</script>

<Modal title={POSTNOW.title} width={520} {onclose} dismissable={!running}>
  {#if results}
    <ul class="results">
      {#each results as r}
        <li>
          <strong>{name(r.account)}</strong>
          {#if r.ok}
            · {r.sentToDrafts ? POSTNOW.drafts : POSTNOW.done(1)}
            {#if r.url} <a href={r.url} onclick={(e) => { e.preventDefault(); openUrl(r.url); }}>{POSTNOW.open}</a>{/if}
          {:else}
            <span class="danger-text"> · {POSTNOW.failed('', serverError(r.error)).replace(/^: /, '')}</span>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted small">{POSTNOW.intro}</p>
    {#if error}<div class="notice danger" role="alert"><span>{error}</span></div>{/if}
    {#if !direct}<div class="notice danger" role="alert"><span>{POSTNOW.drive}</span></div>{/if}
    {#if groups}
      {#each Object.entries(groups) as [code, list]}
        <div class="field">
          <span class="label">{POSTNOW.platform[code]}</span>
          {#each list as a (a.id)}
            <label class="check"><input type="checkbox" bind:checked={picked[a.id]} /> {name(a)} <span class="muted small">· {a.shared ? POSTNOW.shared : POSTNOW.mine}</span></label>
          {:else}
            <p class="muted small">{POSTNOW.none}</p>
          {/each}
        </div>
      {/each}
      {#if webOnly}<p class="muted small">{POSTNOW.web}</p>{/if}
      {#if hasTikTok}<p class="muted small">{POSTNOW.tiktok}</p>{/if}
      {#if tiktokBlocked}<p class="danger-text small" role="alert">{POSTNOW.tiktok_video}</p>{/if}
    {:else if !error}
      <p class="muted small">…</p>
    {/if}
  {/if}
  {#snippet footer()}
    {#if results}
      <button class="btn primary" type="button" onclick={() => onclose?.()}>{POSTNOW.close}</button>
    {:else}
      <button class="btn" type="button" disabled={running} onclick={() => onclose?.()}>{POSTNOW.cancel}</button>
      <button class="btn primary" type="button" disabled={running || !chosen.length || !direct || tiktokBlocked} title={chosen.length ? '' : POSTNOW.pick_one} onclick={publish}>{POSTNOW.publish}</button>
    {/if}
  {/snippet}
</Modal>
