<script>
  // Pjana (Xogħol) — boards of work, its own page in the Soċjali section. Each profile has any number of boards the user
  // creates (e.g. Videos, Elementi), each with columns of cards; drag a card
  // (or Alt+arrows) to move it. The Gantt view shows the same cards on a
  // calendar (xoghol/GanttView.svelte). Kept on this computer (xoghol/local-store.js).
  import { untrack, tick } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { Input } from '$lib/components/ui/input/index.js';
  import { Textarea } from '$lib/components/ui/textarea/index.js';
  import { Badge } from '$lib/components/ui/badge/index.js';
  import * as Card from '$lib/components/ui/card/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import * as ToggleGroup from '$lib/components/ui/toggle-group/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import PlusIcon from '@lucide/svelte/icons/plus';
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
  import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
  import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
  import PenIcon from '@lucide/svelte/icons/pencil';
  import TrashIcon from '@lucide/svelte/icons/trash-2';
  import { app, ls } from '../lib/app.svelte.js';
  import {
    board, load, addTask, moveTask, toggleItem, addColumn, deleteColumn, isTemp,
    addBoard, deleteBoard, selectBoard, rename, shift, undoable,
  } from './xoghol/board.svelte.js';
  import { sortedColumns, cardsIn, dropIndex, keyboardTarget, maltaToday, budgetTotals, moneyText, TASK_LIMITS } from './xoghol/model.js';
  import TaskCard from './xoghol/TaskCard.svelte';
  import TaskDialog from './xoghol/TaskDialog.svelte';
  import GanttView from './xoghol/GanttView.svelte';

  let { active } = $props();

  let today = $state(maltaToday());
  let editing = $state(null);   // task open in the dialog
  let adding = $state(null);    // column id with the quick-add box open
  let addText = $state('');
  let renaming = $state(null);  // column id being renamed
  let renameText = $state('');
  let newColumn = $state(null); // '' while the "+ Kolonna" box is open
  let newBoard = $state(null);  // '' while the "+ Board" box is open
  let firstBoard = $state('');  // the empty-state name field
  let renamingBoard = $state(null);
  let boardEl = $state();
  let tabsEl = $state();
  const MODE_KEY = 'banditur_xoghol_view';
  let mode = $state(ls.get(MODE_KEY, 'board') === 'gantt' ? 'gantt' : 'board');
  function setMode(m) { mode = m; ls.set(MODE_KEY, m); }

  const boards = $derived(sortedColumns(board.boards));
  const current = $derived(boards.find(b => b.id === board.boardId));
  const columns = $derived(sortedColumns(board.columns.filter(c => c.board_id === board.boardId)));
  const lastId = $derived(columns.at(-1)?.id);
  const colIds = $derived(new Set(columns.map(c => c.id)));
  const openCount = $derived(board.tasks.filter(t => colIds.has(t.column_id) && t.column_id !== lastId).length);

  // Open tasks per board (everything but the last column), for the board chips.
  const openIn = (b) => {
    const cols = sortedColumns(board.columns.filter((c) => c.board_id === b.id));
    const ids = new Set(cols.slice(0, -1).map((c) => c.id));
    return board.tasks.filter((t) => ids.has(t.column_id)).length;
  };
  const money = $derived(budgetTotals(board.tasks.filter(t => colIds.has(t.column_id))));

  $effect(() => {
    if (!active) return;
    app.profileId;
    untrack(() => load(app.profileId, { quiet: board.loaded && board.profileId === app.profileId }));
  });
  // Recompute due-date colours when the screen is shown again (e.g. the next day).
  $effect(() => { if (active) today = maltaToday(); });

  // ── Drag & drop (pointer events: the window's file-drop handling gets in the
  //    way of HTML5 drag-and-drop in the Tauri webview) ─────────────────────
  let drag = $state(null);  // { task, x, y, offX, offY, w, h, colId, index, from, fromIndex }
  let press = null;
  let suppressClick = false;
  let raf = 0;

  function down(e, task, el) {
    if (e.button !== 0 || isTemp(task.id) || e.target.closest('input, label, button, a, textarea, select')) return;
    press = { task, el, x0: e.clientX, y0: e.clientY };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }
  function move(e) {
    if (!press) return;
    if (!drag) {
      if (Math.hypot(e.clientX - press.x0, e.clientY - press.y0) < 5) return;
      const r = press.el.getBoundingClientRect();
      const own = cardsIn(board.tasks, press.task.column_id);
      const fromIndex = own.findIndex(t => t.id === press.task.id);
      drag = {
        task: press.task, x: e.clientX, y: e.clientY, offX: press.x0 - r.left, offY: press.y0 - r.top,
        w: r.width, h: r.height, colId: press.task.column_id, index: fromIndex, from: press.task.column_id, fromIndex,
      };
      board.dragging = true;
      document.body.classList.add('xg-dragging');
      window.addEventListener('keydown', escDrag, true);
      raf = requestAnimationFrame(frame);
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    locate();
  }
  function locate() {
    if (!drag || !boardEl) return;
    const cols = [...boardEl.querySelectorAll('[data-col]')];
    const hit = cols.find(c => { const r = c.getBoundingClientRect(); return drag.x >= r.left && drag.x <= r.right; });
    if (!hit) return;
    const boxes = [...hit.querySelectorAll('[data-card]')]
      .filter(c => c.dataset.card !== drag.task.id)
      .map(c => { const r = c.getBoundingClientRect(); return { top: r.top, height: r.height }; });
    drag.colId = hit.dataset.col;
    drag.index = dropIndex(boxes, drag.y);
  }
  // Scroll the board sideways, and the column under the pointer up/down, near the edges.
  function frame() {
    if (!drag) return;
    const edge = 60, speed = 14;
    const b = boardEl?.getBoundingClientRect();
    if (b) {
      if (drag.x < b.left + edge) boardEl.scrollLeft -= speed;
      else if (drag.x > b.right - edge) boardEl.scrollLeft += speed;
    }
    const list = boardEl?.querySelector(`[data-col="${drag.colId}"] .cards`);
    const l = list?.getBoundingClientRect();
    if (l) {
      if (drag.y < l.top + edge) list.scrollTop -= speed;
      else if (drag.y > l.bottom - edge) list.scrollTop += speed;
    }
    locate();
    raf = requestAnimationFrame(frame);
  }
  function finish(commit) {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', escDrag, true);
    cancelAnimationFrame(raf);
    if (drag) {
      const { task, colId, index, from, fromIndex } = drag;
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      if (commit && !(colId === from && index === fromIndex)) moveTask(task.id, colId, index);
      document.body.classList.remove('xg-dragging');
    }
    drag = null;
    press = null;
    board.dragging = false;
  }
  const up = () => finish(true);
  const cancel = () => finish(false);
  function escDrag(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } }

  // ── Card actions ─────────────────────────────────────────────────────────
  function open(task) {
    if (suppressClick || isTemp(task.id)) return;
    editing = task;
  }
  async function cardKey(e, task) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(task); return; }
    if (!e.altKey || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const to = keyboardTarget(columns, board.tasks, task.id, e.key);
    if (!to || isTemp(task.id)) return;
    moveTask(task.id, to.columnId, to.index);
    await tick();
    boardEl?.querySelector(`[data-card="${task.id}"]`)?.focus();
  }

  async function startAdd(colId) {
    adding = colId;
    addText = '';
    await tick();
    boardEl?.querySelector(`[data-col="${colId}"] .quick textarea`)?.focus();
  }
  function submitAdd(keepOpen = true) {
    const text = addText.trim();
    if (text) addTask(adding, text);
    addText = '';
    if (!keepOpen || !text) adding = null;
  }
  function addKey(e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitAdd(true); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); adding = null; }
  }

  // ── Column actions ───────────────────────────────────────────────────────
  async function startRename(col) {
    if (isTemp(col.id)) return;
    renaming = col.id;
    renameText = col.title;
    await tick();
    boardEl?.querySelector(`[data-col="${col.id}"] .rename`)?.select();
  }
  function submitRename() {
    if (renaming) rename('column', renaming, renameText);
    renaming = null;
  }
  async function removeColumn(col) {
    if (cardsIn(board.tasks, col.id).length) return;
    undoable(`Il-kolonna “${col.title}” tħassret.`, () => deleteColumn(col.id));
  }
  async function startColumn() {
    newColumn = '';
    await tick();
    boardEl?.querySelector('.newcol input')?.focus();
  }
  function submitColumn() {
    if (newColumn?.trim()) addColumn(newColumn);
    newColumn = null;
  }

  // ── Boards ───────────────────────────────────────────────────────────────
  async function startBoard() {
    newBoard = '';
    await tick();
    tabsEl?.querySelector('.newboard')?.focus();
  }
  function submitBoard() {
    if (newBoard?.trim()) addBoard(newBoard);
    newBoard = null;
  }
  async function startRenameBoard() {
    if (!current || isTemp(current.id)) return;
    renamingBoard = current.id;
    renameText = current.title;
    await tick();
    tabsEl?.querySelector('.tabrename')?.select();
  }
  function submitRenameBoard() {
    if (renamingBoard) rename('board', renamingBoard, renameText);
    renamingBoard = null;
  }
  async function removeBoard() {
    if (!current) return;
    const n = board.tasks.filter(t => colIds.has(t.column_id)).length;
    const what = n ? ` (${n === 1 ? 'b’kompitu wieħed' : `bil-${n} kompiti`})` : '';
    undoable(`Il-board “${current.title}”${what} tħassar.`, () => deleteBoard(current.id));
  }
  function tabKey(e, i) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const next = boards[(i + (e.key === 'ArrowRight' ? 1 : -1) + boards.length) % boards.length];
    if (!next) return;
    selectBoard(next.id);
    tick().then(() => tabsEl?.querySelector(`[data-board="${next.id}"]`)?.focus());
  }

  const visible = col => cardsIn(board.tasks, col.id).filter(t => !drag || t.id !== drag.task.id);
</script>

<div class="xg bg-background text-foreground" data-sc>
  <div class="flex flex-wrap items-center gap-3 px-6 pt-5 pb-3">
    <h1 class="text-xl font-semibold tracking-tight">Pjana</h1>
    {#if board.loaded && current}<span class="text-muted-foreground text-sm">{openCount === 1 ? '1 kompitu miftuħ' : `${openCount} kompiti miftuħa`}</span>{/if}
    {#if money.count}
      <Badge variant={money.left < 0 ? 'destructive' : 'secondary'} title="Total tal-kompiti b’ammont f’dan il-board ({money.count})">
        Budget {moneyText(money.budget)} · Spent {moneyText(money.spent)} · {money.left < 0 ? 'Over' : 'Left'} {moneyText(Math.abs(money.left))}
      </Badge>
    {/if}
    <span class="flex-1"></span>
    {#if boards.length}
      <ToggleGroup.Root type="single" variant="outline" aria-label="Veduta" value={mode} onValueChange={(v) => { if (v) setMode(v); }}>
        <ToggleGroup.Item value="board">Board</ToggleGroup.Item>
        <ToggleGroup.Item value="gantt">Gantt</ToggleGroup.Item>
      </ToggleGroup.Root>
    {/if}
  </div>

  {#if board.loaded && boards.length}
    <div class="flex flex-wrap items-center gap-1 px-6 pb-3" role="tablist" aria-label="Boards" bind:this={tabsEl}>
      {#each boards as b, i (b.id)}
        {#if renamingBoard === b.id}
          <Input class="tabrename w-44" bind:value={renameText} maxlength={TASK_LIMITS.column} aria-label="Isem il-board"
            onblur={submitRenameBoard}
            onkeydown={(e) => { if (e.key === 'Enter') submitRenameBoard(); if (e.key === 'Escape') { e.stopPropagation(); renamingBoard = null; } }} />
        {:else}
          <Button variant={b.id === board.boardId ? 'secondary' : 'ghost'} class="max-w-56" role="tab" data-board={b.id} aria-selected={b.id === board.boardId}
            tabindex={b.id === board.boardId ? 0 : -1}
            onclick={() => selectBoard(b.id)} ondblclick={() => { selectBoard(b.id); startRenameBoard(); }}
            onkeydown={(e) => tabKey(e, i)}><span class="truncate">{b.title}</span><span class="text-muted-foreground text-xs">{openIn(b)}</span></Button>
        {/if}
        {#if b.id === board.boardId && renamingBoard !== b.id}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger disabled={isTemp(b.id)}>
              {#snippet child({ props })}
                <Button {...props} variant="ghost" size="icon-sm" aria-label="Għażliet tal-board" title="Għażliet tal-board"><ChevronDownIcon /></Button>
              {/snippet}
            </DropdownMenu.Trigger>
            <!-- Focus stays where the action put it (the rename box), not back on the trigger. -->
            <DropdownMenu.Content align="start" class="w-56" portalProps={{ to: '#sc-portal' }} onCloseAutoFocus={(e) => e.preventDefault()}>
              <DropdownMenu.Item onSelect={startRenameBoard}><PenIcon />Ibdel l-isem</DropdownMenu.Item>
              <DropdownMenu.Item disabled={i === 0} onSelect={() => shift('board', b.id, -1)}><ChevronLeftIcon />Ċaqlaq lejn ix-xellug</DropdownMenu.Item>
              <DropdownMenu.Item disabled={i === boards.length - 1} onSelect={() => shift('board', b.id, 1)}><ChevronRightIcon />Ċaqlaq lejn il-lemin</DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item variant="destructive" onSelect={removeBoard}><TrashIcon />Ħassar il-board</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        {/if}
      {/each}
      {#if boards.length < TASK_LIMITS.boards}
        {#if newBoard !== null}
          <Input class="newboard w-44" placeholder="Isem il-board" bind:value={newBoard} maxlength={TASK_LIMITS.column}
            onblur={submitBoard}
            onkeydown={(e) => { if (e.key === 'Enter') submitBoard(); if (e.key === 'Escape') { e.stopPropagation(); newBoard = null; } }} />
        {:else}
          <Button variant="outline" size="icon-sm" class="border-dashed" aria-label="Board ġdid" title="Board ġdid" onclick={startBoard}><PlusIcon /></Button>
        {/if}
      {/if}
    </div>
  {/if}

  {#if board.error && !board.loaded}
    <div class="px-6">
      <Alert.Root variant="destructive"><Alert.Description class="flex items-center gap-3"><span>{board.error}</span><Button variant="link" class="h-auto px-0" onclick={() => load(app.profileId)}>Erġa’ pprova</Button></Alert.Description></Alert.Root>
    </div>
  {:else if !board.loaded}
    <Empty.Root><Empty.Header><Empty.Description>Qed jitgħabba…</Empty.Description></Empty.Header></Empty.Root>
  {:else if !boards.length}
    <div class="grid flex-1 place-items-start justify-center p-6 pt-12">
      <Card.Root class="w-[460px] max-w-full">
        <Card.Header>
          <Card.Title>L-ewwel board</Card.Title>
          <Card.Description>Agħmel board għal kull tip ta’ xogħol — per eżempju <strong>Videos</strong> jew <strong>Elementi</strong>.
            Kull board jibda b’kolonni Biex isir, Għaddej u Lest, u jinqasam ma’ kulħadd fuq dan il-profil.</Card.Description>
        </Card.Header>
        <Card.Content>
          <form class="flex gap-2" onsubmit={(e) => { e.preventDefault(); if (firstBoard.trim()) { addBoard(firstBoard); firstBoard = ''; } }}>
            <Input placeholder="Isem il-board" bind:value={firstBoard} maxlength={TASK_LIMITS.column} aria-label="Isem il-board" />
            <Button type="submit" disabled={!firstBoard.trim()}>Oħloq</Button>
          </form>
        </Card.Content>
      </Card.Root>
    </div>
  {:else if current && isTemp(current.id)}
    <Empty.Root><Empty.Header><Empty.Description>Qed jinħoloq il-board…</Empty.Description></Empty.Header></Empty.Root>
  {:else if mode === 'gantt'}
    <GanttView {columns} {lastId} {today} title={current?.title} onopen={(t) => (editing = t)} />
    <p class="text-muted-foreground shrink-0 px-6 pb-3 text-xs">Kaxkar il-bar biex iċċaqlaq · it-truf biex tibdel id-dati</p>
  {:else}
    <div class="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto overflow-y-hidden px-6 pt-1 pb-4" bind:this={boardEl}>
      {#each columns as col (col.id)}
        {@const list = visible(col)}
        {@const total = cardsIn(board.tasks, col.id).length}
        <section class="group/col bg-muted/60 flex max-h-full w-[292px] shrink-0 flex-col rounded-xl border {drag?.colId === col.id ? 'border-ring' : ''}" data-col={col.id} aria-label={col.title}>
          <header class="flex min-h-11 items-center gap-1.5 py-2 pr-2 pl-3">
            {#if renaming === col.id}
              <Input class="rename bg-background flex-1" bind:value={renameText} maxlength={TASK_LIMITS.column} aria-label="Isem il-kolonna"
                onblur={submitRename}
                onkeydown={(e) => { if (e.key === 'Enter') submitRename(); if (e.key === 'Escape') { e.stopPropagation(); renaming = null; } }} />
            {:else}
              <Button variant="ghost" size="sm" class="-ml-2 min-w-0 cursor-text font-semibold" title="Ibdel l-isem" onclick={() => startRename(col)}><span class="truncate">{col.title}</span></Button>
              <span class="text-muted-foreground text-xs">{total}</span>
              <span class="flex-1"></span>
              <span class="flex opacity-0 transition-opacity group-focus-within/col:opacity-100 group-hover/col:opacity-100">
                <Button variant="ghost" size="icon-xs" aria-label="Ċaqlaq lejn ix-xellug" title="Ċaqlaq lejn ix-xellug" disabled={col.id === columns[0].id} onclick={() => shift('column', col.id, -1)}><ChevronLeftIcon /></Button>
                <Button variant="ghost" size="icon-xs" aria-label="Ċaqlaq lejn il-lemin" title="Ċaqlaq lejn il-lemin" disabled={col.id === lastId} onclick={() => shift('column', col.id, 1)}><ChevronRightIcon /></Button>
                <Button variant="ghost" size="icon-xs" aria-label="Ħassar il-kolonna"
                  title={total ? 'Ċaqlaq jew ħassar il-kompiti l-ewwel' : columns.length < 2 ? 'Board irid ikollu mill-inqas kolonna waħda' : 'Ħassar il-kolonna'}
                  disabled={!!total || columns.length < 2} onclick={() => removeColumn(col)}><TrashIcon /></Button>
              </span>
            {/if}
          </header>

          <div class="cards flex min-h-6 flex-1 flex-col gap-2 overflow-y-auto px-2 pt-0.5 pb-2">
            {#each list as task, i (task.id)}
              {#if drag?.colId === col.id && drag.index === i}<div class="border-primary bg-primary/10 shrink-0 rounded-xl border-2 border-dashed" style="height: {drag.h}px"></div>{/if}
              <TaskCard {task} {today} finished={col.id === lastId && columns.length > 1} temp={isTemp(task.id)}
                ondown={down} onopen={open} ontoggle={toggleItem} onkey={cardKey} />
            {/each}
            {#if drag?.colId === col.id && drag.index >= list.length}<div class="border-primary bg-primary/10 shrink-0 rounded-xl border-2 border-dashed" style="height: {drag.h}px"></div>{/if}
            {#if !list.length && !(drag?.colId === col.id) && adding !== col.id}
              {#if col.id === lastId && columns.length > 1}<p class="text-muted-foreground rounded-lg border border-dashed px-2.5 py-3.5 text-center text-xs">Kaxkar hawn il-kompiti lesti</p>
              {:else}<p class="text-muted-foreground px-1 text-xs">M’hemm xejn hawn.</p>{/if}
            {/if}
          </div>

          {#if adding === col.id}
            <div class="quick flex flex-col gap-2 px-2 pb-2">
              <Textarea class="bg-background" rows={2} placeholder="X’hemm bżonn isir? (Enter)" bind:value={addText} maxlength={TASK_LIMITS.title} onkeydown={addKey} />
              <div class="flex gap-2">
                <Button size="sm" onclick={() => submitAdd(true)}>Żid</Button>
                <Button variant="ghost" size="sm" onclick={() => (adding = null)}>Agħlaq</Button>
              </div>
            </div>
          {:else}
            <Button variant="ghost" size="sm" class="text-muted-foreground mx-2 mb-2 justify-start" disabled={isTemp(col.id)} onclick={() => startAdd(col.id)}><PlusIcon data-icon="inline-start" />Żid kompitu</Button>
          {/if}
        </section>
      {/each}

      {#if columns.length < TASK_LIMITS.columns}
        <div class="newcol shrink-0">
          {#if newColumn !== null}
            <Input class="w-56" placeholder="Isem il-kolonna" bind:value={newColumn} maxlength={TASK_LIMITS.column}
              onblur={submitColumn}
              onkeydown={(e) => { if (e.key === 'Enter') submitColumn(); if (e.key === 'Escape') { e.stopPropagation(); newColumn = null; } }} />
          {:else}
            <Button variant="outline" class="border-dashed" onclick={startColumn}><PlusIcon data-icon="inline-start" />Kolonna</Button>
          {/if}
        </div>
      {/if}
    </div>
    <p class="text-muted-foreground shrink-0 px-6 pb-3 text-xs">Ikklikkja biex teditja · kaxkar biex iċċaqlaq · ⌥ + vleġeġ bit-tastiera</p>
  {/if}
</div>

{#if drag}
  <div class="drag-ghost" data-sc style="left: {drag.x - drag.offX}px; top: {drag.y - drag.offY}px; width: {drag.w}px">
    <TaskCard task={drag.task} {today} />
  </div>
{/if}

{#if editing}
  <TaskDialog task={editing} onclose={() => (editing = null)} />
{/if}

<style>
  .xg { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .drag-ghost { position: fixed; z-index: 90; pointer-events: none; transform: rotate(2deg); filter: drop-shadow(0 10px 22px rgba(16, 24, 40, .22)); }
  :global(body.xg-dragging), :global(body.xg-dragging *) { cursor: grabbing !important; -webkit-user-select: none !important; user-select: none !important; }
</style>
