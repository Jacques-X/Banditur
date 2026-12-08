<script>
  // Sign in / out of the app-wide account (lib/account.svelte.js). Used in Settings → Kont and by any page that
  // needs the server while signed out.
  import { account, signIn, signOut } from '../lib/account.svelte.js';
  import { toast } from '../lib/app.svelte.js';
  import { friendlyError } from '../strings.js';

  let username = $state('');
  let password = $state('');
  let busy = $state(false);

  async function submit() {
    busy = true;
    try { await signIn(username, password); password = ''; }
    catch (e) { toast(e.status === 423 ? 'L-account inqafel. Erġa’ pprova aktar tard.' : e.status === 401 ? 'Isem jew password ħażin.' : friendlyError(e.message), 'error'); }
    busy = false;
  }
</script>

{#if account.user}
  <div class="field-row"><span>Dħalt bħala <strong>{account.user.displayName}</strong></span><button class="btn sm" type="button" onclick={signOut}>Oħroġ</button></div>
{:else}
  <form class="stack" onsubmit={(e) => { e.preventDefault(); submit(); }}>
    <div class="field"><label class="label" for="acc-user">Isem tal-utent</label><input id="acc-user" class="input" autocomplete="username" bind:value={username} required /></div>
    <div class="field"><label class="label" for="acc-pass">Password</label><input id="acc-pass" class="input" type="password" autocomplete="current-password" bind:value={password} required /></div>
    {#if !account.url}<span class="help">Data ta’ eżempju: kwalunkwe isem u password jaħdmu.</span>{/if}
    <div class="field-row"><button class="btn primary" type="submit" disabled={busy}>Idħol</button></div>
  </form>
{/if}

<style>
  .stack { display: flex; flex-direction: column; gap: 12px; max-width: 340px; }
</style>
