<script>
  // The sidebar, built from shadcn-svelte's Sidebar: Home and Kalendarju at the top, then the groups Admin, Video and Photo
  // (lib/nav-sections.js), search and Settings at the bottom. ⌘B (or the button) hides it completely; a group's name folds it.
  import * as Sidebar from '$lib/components/ui/sidebar/index.js';
  import * as Collapsible from '$lib/components/ui/collapsible/index.js';
  import { Calendar, LayoutGrid, Flag, Captions, Video, Download, Camera, Image, LayoutTemplate, SlidersHorizontal, Search, PanelLeft, ChevronRight } from '@lucide/svelte';
  import { app, ls, openPage, openSettings, toggleSidebar } from '../lib/app.svelte.js';
  import { TOP, GROUPS, itemActive, activeGroup } from '../lib/nav-sections.js';
  import { awdjoOk } from '../lib/capabilities.svelte.js';
  import { keys, isMac } from '../lib/platform.js';
  import { upd } from '../lib/updates.svelte.js';
  import { needsAttention } from '../lib/updates.js';

  const drag = isMac() ? '' : undefined;   // data-tauri-drag-region only with the overlay title bar
  const ICONS = { calendar: Calendar, grid: LayoutGrid, flag: Flag, captions: Captions, video: Video, download: Download, camera: Camera, image: Image, template: LayoutTemplate };

  // A dot on the Settings button while commits wait on GitHub or an update was built but not installed.
  const update = $derived(needsAttention(upd.status) && !upd.running);

  const groups = $derived(GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => i.id !== 'awdjo' || awdjoOk()) })));
  const here = $derived(activeGroup(app));

  // Folded groups are remembered. Opening a page inside a folded group unfolds it.
  let folded = $state(new Set((ls.json('banditur_nav_folded', []) || []).filter((x) => typeof x === 'string')));
  const save = () => ls.set('banditur_nav_folded', JSON.stringify([...folded]));
  function toggle(id) {
    const next = new Set(folded);
    if (next.has(id)) next.delete(id); else next.add(id);
    folded = next; save();
  }
  $effect(() => {
    if (here && folded.has(here)) { const next = new Set(folded); next.delete(here); folded = next; save(); }
  });

  const tip = (t) => (t.key ? `${t.label} (${keys('⌘' + t.key)}): ${t.desc}` : `${t.label}: ${t.desc}`);
</script>

<div data-sc style="display: contents">
  <Sidebar.Root aria-label="Navigazzjoni">
    <Sidebar.Header>
      <div class="flex items-center gap-2" data-tauri-drag-region={drag}>
        {#if isMac()}<div class="w-16 self-stretch" data-tauri-drag-region={drag} aria-hidden="true"></div>{/if}
        <span class="flex-1 truncate pl-1 text-sm font-semibold" data-tauri-drag-region={drag}>Banditur</span>
        <Sidebar.Trigger title="Aħbi l-sidebar ({keys('⌘B')})" aria-label="Aħbi l-sidebar" />
      </div>
      <Sidebar.Menu>
        <Sidebar.MenuItem>
          <Sidebar.MenuButton variant="outline" title="Mur fejn trid ({keys('⌘K')})" aria-label="Mur fejn trid ({keys('⌘K')})" onclick={() => (app.palette = true)}>
            <Search /><span>Fittex</span><kbd class="text-muted-foreground ml-auto font-mono text-xs">{keys('⌘K')}</kbd>
          </Sidebar.MenuButton>
        </Sidebar.MenuItem>
      </Sidebar.Menu>
    </Sidebar.Header>

    <Sidebar.Content>
      <Sidebar.Group>
        <Sidebar.Menu>
          {#each TOP as t (t.id)}
            {@const Ico = ICONS[t.icon]}
            <Sidebar.MenuItem>
              <Sidebar.MenuButton isActive={itemActive(t, app)} title={tip(t)} onclick={() => openPage(t)}><Ico /><span>{t.label}</span></Sidebar.MenuButton>
            </Sidebar.MenuItem>
          {/each}
        </Sidebar.Menu>
      </Sidebar.Group>

      {#each groups as g (g.id)}
        <Collapsible.Root open={!folded.has(g.id)} onOpenChange={() => toggle(g.id)} class="group/collapsible">
          <Sidebar.Group>
            <Sidebar.GroupLabel>
              {#snippet child({ props })}
                <Collapsible.Trigger {...props}>
                  {g.label}
                  <ChevronRight class="ml-auto transition-transform group-data-[state=open]/collapsible:rotate-90" />
                </Collapsible.Trigger>
              {/snippet}
            </Sidebar.GroupLabel>
            <Collapsible.Content>
              <Sidebar.GroupContent>
                <Sidebar.Menu>
                  {#each g.items as t (t.id)}
                    {@const Ico = ICONS[t.icon]}
                    <Sidebar.MenuItem>
                      <Sidebar.MenuButton isActive={itemActive(t, app)} title={tip(t)} onclick={() => openPage(t)}><Ico /><span>{t.label}</span></Sidebar.MenuButton>
                    </Sidebar.MenuItem>
                  {/each}
                </Sidebar.Menu>
              </Sidebar.GroupContent>
            </Collapsible.Content>
          </Sidebar.Group>
        </Collapsible.Root>
      {/each}
    </Sidebar.Content>

    <Sidebar.Footer>
      <Sidebar.Menu>
        <Sidebar.MenuItem>
          <Sidebar.MenuButton isActive={app.view === 'settings'}
            title={update ? `Settings (${keys('⌘,')}): hemm aġġornament li jistenna` : `Settings (${keys('⌘,')})`}
            aria-label={update ? `Settings (${keys('⌘,')}): hemm aġġornament` : `Settings (${keys('⌘,')})`} onclick={() => openSettings()}>
            <SlidersHorizontal /><span>Settings</span>
            {#if update}<span class="bg-primary ml-auto size-2 rounded-full" aria-hidden="true"></span>{/if}
          </Sidebar.MenuButton>
        </Sidebar.MenuItem>
      </Sidebar.Menu>
    </Sidebar.Footer>
  </Sidebar.Root>
</div>
