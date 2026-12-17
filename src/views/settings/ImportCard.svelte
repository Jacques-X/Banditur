<script>
  import { request } from '../../lib/server/client.js';
  import { importCalendarLocal } from '../kalendarju/import.js';
  import { importBoardsLocal } from '../xoghol/import.js';
  import { confirm, toast } from '../../lib/app.svelte.js';
  import { IMPORT, serverError } from '../../strings.js';

  let busy = $state('');
  let result = $state(null);

  async function run(kind) {
    const ask = kind === 'calendar' ? IMPORT.ask_cal : IMPORT.ask_boards;
    if (!await confirm(ask, { yes: IMPORT.go })) return;
    busy = kind;
    result = null;
    try {
      const r = kind === 'calendar' ? await importCalendarLocal(request) : await importBoardsLocal(request);
      result = { kind, ...r, total: (r.items || []).length };
      toast(IMPORT.done, 'ok');
    } catch (e) {
      toast(e?.message === 'too-many' ? IMPORT.too_many : serverError(e), 'error');
    } finally {
      busy = '';
    }
  }
</script>

<div class="h"><h2>{IMPORT.title}</h2></div>
<div class="card form">
  <p class="muted small">{IMPORT.help}</p>
  <div class="actions">
    <button class="btn" type="button" disabled={!!busy} onclick={() => run('calendar')}>{IMPORT.cal_btn}</button>
    <button class="btn" type="button" disabled={!!busy} onclick={() => run('boards')}>{IMPORT.boards_btn}</button>
  </div>
  {#if result}
    <div class="notice ok" role="status"><span>{IMPORT.result(result)}</span></div>
  {/if}
</div>
