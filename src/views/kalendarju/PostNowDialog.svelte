<script>
  import { onMount } from 'svelte';
  import Modal from '../../components/Modal.svelte';
  import { request } from '../../lib/server/client.js';
  import { openUrl } from '../../lib/tauri.js';
  import { POSTNOW, serverError } from '../../strings.js';
  import { listAccounts } from '../settings/social.js';
  import { accountsForSlot, postToAccounts, isDirectMediaUrl, SOCIAL_OF } from './scheduling.js';
  import { formatOf } from './campaigns.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';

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

<Modal sc title={POSTNOW.title} width={520} {onclose} dismissable={!running}>
  {#if results}
    <ul class="grid gap-2 text-sm">
      {#each results as r}
        <li>
          <strong>{name(r.account)}</strong>
          {#if r.ok}
            · {r.sentToDrafts ? POSTNOW.drafts : POSTNOW.done(1)}
            {#if r.url} <a class="text-primary underline" href={r.url} onclick={(e) => { e.preventDefault(); openUrl(r.url); }}>{POSTNOW.open}</a>{/if}
          {:else}
            <span class="text-destructive"> · {POSTNOW.failed('', serverError(r.error)).replace(/^: /, '')}</span>
          {/if}
        </li>
      {/each}
    </ul>
  {:else}
    <Field.Group class="gap-4">
      <Field.Description>{POSTNOW.intro}</Field.Description>
      {#if error}<Alert.Root variant="destructive"><Alert.Description>{error}</Alert.Description></Alert.Root>{/if}
      {#if !direct}<Alert.Root variant="destructive"><Alert.Description>{POSTNOW.drive}</Alert.Description></Alert.Root>{/if}
      {#if groups}
        {#each Object.entries(groups) as [code, list]}
          <Field.Set class="gap-2">
            <Field.Legend variant="label">{POSTNOW.platform[code]}</Field.Legend>
            {#each list as a (a.id)}
              <Field.Field orientation="horizontal">
                <Checkbox id="pn-{a.id}" checked={!!picked[a.id]} onCheckedChange={(v) => { picked[a.id] = v; }} />
                <Field.Label for="pn-{a.id}" class="font-normal">{name(a)} <span class="text-muted-foreground text-xs">· {a.shared ? POSTNOW.shared : POSTNOW.mine}</span></Field.Label>
              </Field.Field>
            {:else}
              <Field.Description>{POSTNOW.none}</Field.Description>
            {/each}
          </Field.Set>
        {/each}
        {#if webOnly}<Field.Description>{POSTNOW.web}</Field.Description>{/if}
        {#if hasTikTok}<Field.Description>{POSTNOW.tiktok}</Field.Description>{/if}
        {#if tiktokBlocked}<Field.Error>{POSTNOW.tiktok_video}</Field.Error>{/if}
      {:else if !error}
        <Field.Description>…</Field.Description>
      {/if}
    </Field.Group>
  {/if}
  {#snippet footer()}
    {#if results}
      <Button onclick={() => onclose?.()}>{POSTNOW.close}</Button>
    {:else}
      <Button variant="outline" disabled={running} onclick={() => onclose?.()}>{POSTNOW.cancel}</Button>
      <Button disabled={running || !chosen.length || !direct || tiktokBlocked} title={chosen.length ? '' : POSTNOW.pick_one} onclick={publish}>{POSTNOW.publish}</Button>
    {/if}
  {/snippet}
</Modal>
