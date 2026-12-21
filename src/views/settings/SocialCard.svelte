<script>
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import { Checkbox } from '$lib/components/ui/checkbox/index.js';
  import { onMount, onDestroy } from 'svelte';
  import { request } from '../../lib/server/client.js';
  import { toast, confirm } from '../../lib/app.svelte.js';
  import { openUrl } from '../../lib/tauri.js';
  import { SOCIAL, serverError } from '../../strings.js';
  import { listAccounts, startLink, waitForLink, chooseLink, removeAccount, pasteAccount, validatePaste, stepParts, META_LINKS } from './social.js';

  let shared = $state([]);
  let mine = $state([]);
  let error = $state('');
  let busy = $state(false);
  let waiting = $state(false);
  let choosing = $state(null); // { linkId, pages }
  let picked = $state({});
  let stop = false;

  let pasting = $state(false);
  let pageId = $state('');
  let instagramId = $state('');
  let token = $state('');
  let bad = $state({});
  const LINK_LABEL = { apps: SOCIAL.link_apps, explorer: SOCIAL.link_explorer, debugger: SOCIAL.link_debugger };

  async function savePaste() {
    bad = validatePaste({ pageId, instagramId, token });
    if (Object.keys(bad).length) return;
    busy = true;
    try {
      await pasteAccount(request, { pageId, instagramId, token });
      token = ''; pageId = ''; instagramId = ''; pasting = false;
      toast(SOCIAL.linked, 'ok');
      await load();
    } catch (e) {
      toast(e?.status === 422 ? SOCIAL.paste_rejected : problem(e), 'error');
    } finally {
      busy = false;
    }
  }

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
    <div class="flex items-center gap-3 border-b pb-2 text-sm last:border-b-0 last:pb-0">
      <span class="min-w-0 flex-1">
        <strong class="font-medium">{a.name || a.handle}</strong>
        <span class="text-muted-foreground text-xs"> · {SOCIAL.platform[a.platform]}{a.handle && a.name ? ` · ${a.handle}` : ''}{a.linkedBy && a.shared ? ` · ${a.linkedBy}` : ''}</span>
        {#if a.needsReauth}<span class="text-destructive text-xs"> · {SOCIAL.reauth}</span>{/if}
      </span>
      {#if a.canRemove}<Button variant="outline" size="sm" onclick={() => remove(a)}>{SOCIAL.remove}</Button>{/if}
    </div>
  {:else}
    <p class="text-muted-foreground text-sm">{empty}</p>
  {/each}
{/snippet}

<div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{SOCIAL.title}</h2></div>
{#if error}<Alert.Root variant="destructive"><Alert.Description>{error}</Alert.Description></Alert.Root>{/if}
<Card.Root class="shrink-0"><Card.Content>
  <Field.Group class="gap-4">
    <Field.Description>{SOCIAL.hint}</Field.Description>
    <div class="grid gap-2"><h3 class="text-sm font-medium">{SOCIAL.shared}</h3>{@render rows(shared, SOCIAL.none_shared)}</div>
    <div class="grid gap-2"><h3 class="text-sm font-medium">{SOCIAL.mine}</h3>{@render rows(mine, SOCIAL.none_mine)}</div>

    {#if choosing}
      <Field.Set class="gap-2">
        <Field.Legend variant="label">{SOCIAL.choose}</Field.Legend>
        {#each choosing.pages as p (p.id)}
          <Field.Field orientation="horizontal"><Checkbox id="so-{p.id}" checked={!!picked[p.id]} onCheckedChange={(v) => { picked[p.id] = v; }} /><Field.Label for="so-{p.id}" class="font-normal">{p.name}{p.instagram ? ` · ${SOCIAL.with_ig(p.instagram)}` : ''}</Field.Label></Field.Field>
        {/each}
        <div><Button disabled={busy} onclick={savePages}>{SOCIAL.choose_save}</Button></div>
      </Field.Set>
    {:else if waiting}
      <p class="text-muted-foreground text-sm" role="status">{SOCIAL.waiting}</p>
      <div><Button variant="outline" onclick={cancel}>{SOCIAL.cancel}</Button></div>
    {:else if pasting}
      <Field.Field><Field.Label for="so-tok">{SOCIAL.paste_token}</Field.Label><Input id="so-tok" type="password" autocomplete="off" bind:value={token} aria-invalid={!!bad.token} /></Field.Field>
      <Field.Field><Field.Label for="so-page">{SOCIAL.paste_page}</Field.Label><Input id="so-page" inputmode="numeric" bind:value={pageId} aria-invalid={!!bad.pageId} /></Field.Field>
      <Field.Field><Field.Label for="so-ig">{SOCIAL.paste_ig}</Field.Label><Input id="so-ig" inputmode="numeric" bind:value={instagramId} aria-invalid={!!bad.instagramId} /></Field.Field>
      {#if Object.keys(bad).length}<Field.Error>{SOCIAL.paste_bad}</Field.Error>{/if}
      <Field.Description>{SOCIAL.paste_hint}</Field.Description>
      <div class="flex gap-2">
        <Button disabled={busy} onclick={savePaste}>{SOCIAL.paste_save}</Button>
        <Button variant="outline" disabled={busy} onclick={() => { pasting = false; bad = {}; }}>{SOCIAL.paste_close}</Button>
      </div>
    {:else}
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy} onclick={() => link('meta')}>{SOCIAL.link_meta}</Button>
        <Button variant="outline" disabled={busy} onclick={() => link('tiktok')}>{SOCIAL.link_tiktok}</Button>
        <Button variant="outline" disabled={busy} onclick={() => { pasting = true; }}>{SOCIAL.paste_open}</Button>
      </div>
    {/if}

    <details class="text-sm">
      <summary class="cursor-pointer font-medium">{SOCIAL.steps_title}</summary>
      <ol class="mt-2 grid list-decimal! gap-1 pl-5!">
        {#each SOCIAL.steps as step}
          <li class="list-item">
            {#each stepParts(step) as part}
              {#if part.link}<a class="text-primary! underline" href={META_LINKS[part.link]} onclick={(e) => { e.preventDefault(); openUrl(META_LINKS[part.link]); }}>{LINK_LABEL[part.link]}</a>{:else}{part.text}{/if}
            {/each}
          </li>
        {/each}
      </ol>
    </details>
  </Field.Group>
</Card.Content></Card.Root>
