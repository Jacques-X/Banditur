<script>
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Field from '$lib/components/ui/field/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import { onMount } from 'svelte';
  import { request } from '../../lib/server/client.js';
  import { changePassword, validatePasswordChange, listKeys, revokeKey, checkServer } from '../../lib/server/account.js';
  import { toast, confirm } from '../../lib/app.svelte.js';
  import { ACCOUNT, serverError } from '../../strings.js';

  let current = $state('');
  let next = $state('');
  let confirmPw = $state('');
  let bad = $state({});
  let busy = $state(false);

  let devices = $state([]);
  let devicesError = $state('');
  let devicesBusy = $state(false);

  let health = $state(null);

  const BAD_TEXT = { current: ACCOUNT.bad_current, next: ACCOUNT.bad_next, confirm: ACCOUNT.bad_confirm };

  async function savePassword() {
    bad = validatePasswordChange({ current, next, confirm: confirmPw });
    if (Object.keys(bad).length) return;
    busy = true;
    try {
      await changePassword(request, { current, next });
      current = ''; next = ''; confirmPw = '';
      toast(ACCOUNT.password_saved, 'ok');
    } catch (e) {
      toast(e?.status === 401 ? ACCOUNT.password_wrong : serverError(e), 'error');
    } finally {
      busy = false;
    }
  }

  async function loadDevices() {
    devicesBusy = true;
    devicesError = '';
    try {
      devices = await listKeys(request);
    } catch (e) {
      devicesError = serverError(e);
    } finally {
      devicesBusy = false;
    }
  }

  async function removeDevice(d) {
    if (!await confirm(ACCOUNT.revoke_confirm(d.device || d.id), { yes: ACCOUNT.revoke, danger: true })) return;
    try {
      await revokeKey(request, d.id);
      toast(ACCOUNT.revoked, 'ok');
      await loadDevices();
    } catch (e) {
      toast(serverError(e), 'error');
    }
  }

  async function runCheck() {
    health = await checkServer(request);
  }

  onMount(() => { loadDevices(); runCheck(); });
</script>

<div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{ACCOUNT.password_title}</h2></div>
<Card.Root class="shrink-0"><Card.Content>
  <Field.Group class="gap-4">
    <Field.Field data-invalid={bad.current ? 'true' : undefined}>
      <Field.Label for="ac-cur">{ACCOUNT.current}</Field.Label>
      <Input id="ac-cur" type="password" bind:value={current} autocomplete="current-password" aria-invalid={!!bad.current} />
      {#if bad.current}<Field.Error>{BAD_TEXT.current}</Field.Error>{/if}
    </Field.Field>
    <Field.Field data-invalid={bad.next ? 'true' : undefined}>
      <Field.Label for="ac-new">{ACCOUNT.next}</Field.Label>
      <Input id="ac-new" type="password" bind:value={next} autocomplete="new-password" aria-invalid={!!bad.next} />
      {#if bad.next}<Field.Error>{BAD_TEXT.next}</Field.Error>{/if}
    </Field.Field>
    <Field.Field data-invalid={bad.confirm ? 'true' : undefined}>
      <Field.Label for="ac-conf">{ACCOUNT.confirm}</Field.Label>
      <Input id="ac-conf" type="password" bind:value={confirmPw} autocomplete="new-password" aria-invalid={!!bad.confirm} />
      {#if bad.confirm}<Field.Error>{BAD_TEXT.confirm}</Field.Error>{/if}
    </Field.Field>
    <div><Button disabled={busy} onclick={savePassword}>{ACCOUNT.password_save}</Button></div>
  </Field.Group>
</Card.Content></Card.Root>

<div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{ACCOUNT.devices_title}</h2><span class="flex-1"></span>
  <Button variant="outline" size="sm" disabled={devicesBusy} onclick={loadDevices}>{ACCOUNT.refresh}</Button></div>
{#if devicesError}<Alert.Root variant="destructive"><Alert.Description>{devicesError}</Alert.Description></Alert.Root>{/if}
<Card.Root class="shrink-0"><Card.Content class="grid gap-2">
  {#each devices as d (d.id)}
    <div class="flex items-center gap-3 border-b pb-2 text-sm last:border-b-0 last:pb-0">
      <span class="min-w-0 flex-1"><strong class="font-medium">{d.device || d.id}</strong>{#if d.lastUsedAt}<span class="text-muted-foreground text-xs"> · {ACCOUNT.last_used(d.lastUsedAt)}</span>{/if}</span>
      <Button variant="outline" size="sm" onclick={() => removeDevice(d)}>{ACCOUNT.revoke}</Button>
    </div>
  {:else}
    <p class="text-muted-foreground text-sm">{ACCOUNT.devices_empty}</p>
  {/each}
</Card.Content></Card.Root>

<div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{ACCOUNT.server_title}</h2><span class="flex-1"></span>
  <Button variant="outline" size="sm" onclick={runCheck}>{ACCOUNT.check}</Button></div>
{#if health}
  <Alert.Root variant={health.ok ? 'default' : 'destructive'} role="status"><Alert.Description>{health.ok ? ACCOUNT.check_ok(health.version) : ACCOUNT.check_failed}</Alert.Description></Alert.Root>
{/if}
