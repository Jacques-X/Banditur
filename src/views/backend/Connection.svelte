<script>
  import { untrack } from 'svelte';
  // Where a backend lives: its address and the app key. Empty address = sample data on this computer.
  import { readConfig, writeConfig } from './api.js';
  import { toast } from '../../lib/app.svelte.js';
  let { name, client, onchange, appKey = true } = $props();

  let open = $state(false);
  const cfg = untrack(() => readConfig(localStorage, name));
  let url = $state(cfg.url);
  let key = $state(cfg.key);

  function save() {
    writeConfig(localStorage, name, { url, key });
    open = false;
    toast(url.trim() ? 'Indirizz issejvjat.' : 'Qed nuża data ta’ eżempju.', 'ok');
    onchange?.();
  }
</script>

<div class="conn">
  <span class="chip" class:live={client.live}>{client.live ? 'Konness' : 'Data ta’ eżempju'}</span>
  <button class="btn sm ghost" type="button" onclick={() => (open = !open)} aria-expanded={open}>Konnessjoni</button>
  {#if open}
    <div class="card pop">
      <div class="field"><label class="label" for="bk-url-{name}">Indirizz tal-API</label>
        <input id="bk-url-{name}" class="input" bind:value={url} placeholder="https://… (battal = data ta’ eżempju)" /></div>
      {#if appKey}<div class="field"><label class="label" for="bk-key-{name}">Ċavetta tal-app</label>
        <input id="bk-key-{name}" class="input" type="password" bind:value={key} autocomplete="off" />
        <span class="help">Tintbagħat ma’ kull talba (X-Banditur-Key) biex l-API ma tkunx miftuħa għal kulħadd. Ma hemmx login.</span></div>{/if}
      <div class="field-row"><button class="btn primary sm" type="button" onclick={save}>Issejvja</button>
        <button class="btn sm" type="button" onclick={() => (open = false)}>Ikkanċella</button></div>
    </div>
  {/if}
</div>

<style>
  .conn { position: relative; display: flex; align-items: center; gap: 6px; }
  .chip.live { border-color: var(--accent); }
  .pop { position: absolute; right: 0; top: 36px; z-index: 5; width: 340px; padding: 14px; display: flex; flex-direction: column; gap: 12px; box-shadow: var(--shadow, 0 8px 24px rgba(0,0,0,.2)); }
</style>
