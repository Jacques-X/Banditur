<script>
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

<div class="h"><h2>{ACCOUNT.password_title}</h2></div>
<div class="card form">
  <div class="field">
    <span class="label" id="ac-cur">{ACCOUNT.current}</span>
    <input class="input" type="password" bind:value={current} autocomplete="current-password" aria-labelledby="ac-cur" aria-invalid={!!bad.current} />
    {#if bad.current}<p class="muted small">{BAD_TEXT.current}</p>{/if}
  </div>
  <div class="field">
    <span class="label" id="ac-new">{ACCOUNT.next}</span>
    <input class="input" type="password" bind:value={next} autocomplete="new-password" aria-labelledby="ac-new" aria-invalid={!!bad.next} />
    {#if bad.next}<p class="muted small">{BAD_TEXT.next}</p>{/if}
  </div>
  <div class="field">
    <span class="label" id="ac-conf">{ACCOUNT.confirm}</span>
    <input class="input" type="password" bind:value={confirmPw} autocomplete="new-password" aria-labelledby="ac-conf" aria-invalid={!!bad.confirm} />
    {#if bad.confirm}<p class="muted small">{BAD_TEXT.confirm}</p>{/if}
  </div>
  <div class="actions">
    <button class="btn primary" type="button" disabled={busy} onclick={savePassword}>{ACCOUNT.password_save}</button>
  </div>
</div>

<div class="h">
  <h2>{ACCOUNT.devices_title}</h2><span class="spacer"></span>
  <button class="btn" type="button" disabled={devicesBusy} onclick={loadDevices}>{ACCOUNT.refresh}</button>
</div>
{#if devicesError}<div class="notice danger" role="alert"><span>{devicesError}</span></div>{/if}
<div class="card list">
  {#each devices as d (d.id)}
    <div class="srow">
      <span>
        <strong>{d.device || d.id}</strong>
        {#if d.lastUsedAt}<span class="muted small"> · {ACCOUNT.last_used(d.lastUsedAt)}</span>{/if}
      </span>
      <button class="btn" type="button" onclick={() => removeDevice(d)}>{ACCOUNT.revoke}</button>
    </div>
  {:else}
    <p class="muted small">{ACCOUNT.devices_empty}</p>
  {/each}
</div>

<div class="h">
  <h2>{ACCOUNT.server_title}</h2><span class="spacer"></span>
  <button class="btn" type="button" onclick={runCheck}>{ACCOUNT.check}</button>
</div>
{#if health}
  <div class="notice {health.ok ? 'ok' : 'danger'}" role="status"><span>{health.ok ? ACCOUNT.check_ok(health.version) : ACCOUNT.check_failed}</span></div>
{/if}
