<script>
  // Sign in / sign up / sign out of the app-wide account (lib/account.svelte.js). Used in Settings → Kont and by any
  // page that needs the server while signed out. After signing in or up the person stays signed in (the key is kept
  // until they sign out or the server revokes it).
  import { account, signIn, signUp, signOut } from '../lib/account.svelte.js';
  import { toast } from '../lib/app.svelte.js';
  import { friendlyError } from '../strings.js';

  let mode = $state('in');            // in | up
  let username = $state('');
  let displayName = $state('');
  let password = $state('');
  let again = $state('');
  let inviteCode = $state('');
  let busy = $state(false);
  let fields = $state({});            // the server's per-field messages

  function fail(e) {
    fields = e.fields ?? {};
    toast(e.status === 423 ? 'L-account inqafel. Erġa’ pprova aktar tard.'
      : e.status === 401 && mode === 'in' ? 'Isem jew password ħażin.'
      : e.code === 'username_taken' ? 'Dan l-isem tal-utent diġà jintuża.'
      : e.code === 'invalid_invite' || e.status === 403 ? 'Il-kodiċi tal-invit mhux tajjeb.'
      : e.fields ? Object.values(e.fields)[0] : friendlyError(e.message), 'error');
  }
  async function submit() {
    fields = {};
    if (mode === 'up' && password !== again) { fields = { password: 'Iż-żewġ passwords ma jaqblux.' }; toast(fields.password, 'warn'); return; }
    busy = true;
    try {
      if (mode === 'in') await signIn(username, password);
      else if (await signUp({ username, displayName, password, inviteCode: inviteCode.trim() })) toast('Il-kont inħoloq. Dħalt.', 'ok');
      else toast('Il-kont inħoloq u jistenna approvazzjoni. Idħol wara li tiġi approvata.', 'info');
      password = ''; again = '';
    } catch (e) { fail(e); }
    busy = false;
  }
</script>

{#if account.user}
  <div class="field-row"><span>Dħalt bħala <strong>{account.user.displayName}</strong></span><button class="btn sm" type="button" onclick={signOut}>Oħroġ</button></div>
{:else}
  <form class="stack" onsubmit={(e) => { e.preventDefault(); submit(); }}>
    <div class="seg" role="group" aria-label="Kont">
      <button type="button" aria-pressed={mode === 'in'} onclick={() => { mode = 'in'; fields = {}; }}>Idħol</button>
      <button type="button" aria-pressed={mode === 'up'} onclick={() => { mode = 'up'; fields = {}; }}>Kont ġdid</button>
    </div>
    <div class="field"><label class="label" for="acc-user">Isem tal-utent</label>
      <input id="acc-user" class="input" autocomplete="username" autocapitalize="none" bind:value={username} aria-invalid={fields.username ? 'true' : undefined} required />
      {#if fields.username}<span class="field-error">{fields.username}</span>{/if}</div>
    {#if mode === 'up'}
      <div class="field"><label class="label" for="acc-name">Isem li jidher</label>
        <input id="acc-name" class="input" autocomplete="name" bind:value={displayName} aria-invalid={fields.displayName ? 'true' : undefined} required />
        {#if fields.displayName}<span class="field-error">{fields.displayName}</span>{/if}</div>
    {/if}
    <div class="field"><label class="label" for="acc-pass">Password</label>
      <input id="acc-pass" class="input" type="password" autocomplete={mode === 'up' ? 'new-password' : 'current-password'} bind:value={password} aria-invalid={fields.password ? 'true' : undefined} required />
      {#if fields.password}<span class="field-error">{fields.password}</span>{:else if mode === 'up'}<span class="help">Tal-anqas 10 karattri.</span>{/if}</div>
    {#if mode === 'up'}
      <div class="field"><label class="label" for="acc-again">Erġa’ ikteb il-password</label>
        <input id="acc-again" class="input" type="password" autocomplete="new-password" bind:value={again} required /></div>
      <div class="field"><label class="label" for="acc-invite">Kodiċi tal-invit</label>
        <input id="acc-invite" class="input" autocomplete="off" bind:value={inviteCode} aria-invalid={fields.inviteCode ? 'true' : undefined} />
        <span class="help">Jekk is-server jitlob wieħed, jagħtih l-amministratur tal-grupp.</span></div>
    {/if}
    {#if !account.url}<span class="help">Data ta’ eżempju: {mode === 'in' ? 'kwalunkwe isem u password jaħdmu' : 'il-kont jinħoloq biss fuq dan il-kompjuter'}.</span>{/if}
    <div class="field-row"><button class="btn primary" type="submit" disabled={busy}>{mode === 'in' ? 'Idħol' : 'Oħloq il-kont'}</button></div>
  </form>
{/if}

<style>
  .stack { display: flex; flex-direction: column; gap: 12px; max-width: 340px; }
</style>
