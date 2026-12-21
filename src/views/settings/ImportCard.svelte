<script>
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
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

<div class="flex items-center gap-2"><h2 class="text-base font-semibold tracking-tight">{IMPORT.title}</h2></div>
<Card.Root class="shrink-0"><Card.Content class="grid gap-4">
  <p class="text-muted-foreground text-sm">{IMPORT.help}</p>
  <div class="flex flex-wrap gap-2">
    <Button variant="outline" disabled={!!busy} onclick={() => run('calendar')}>{IMPORT.cal_btn}</Button>
    <Button variant="outline" disabled={!!busy} onclick={() => run('boards')}>{IMPORT.boards_btn}</Button>
  </div>
  {#if result}<Alert.Root role="status"><Alert.Description>{IMPORT.result(result)}</Alert.Description></Alert.Root>{/if}
</Card.Content></Card.Root>
