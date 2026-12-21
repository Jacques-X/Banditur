<script>
  // Posts (post maker): the screens are in posts/ (PostMaker, TemplateEditor, WorkPanel); the logic in postmaker/.
  import { handoffPost } from '../lib/handoff.svelte.js';
  import { projects } from '../lib/projects.svelte.js';
  import { toast, app } from '../lib/app.svelte.js';
  import PostMaker from './posts/PostMaker.svelte';

  let { active } = $props();
  let maker = $state();

  function ontoast(m, t) {
    toast(m, t);
  }

  $effect(() => { app.profileId; if (active && maker) maker.show(); });
  $effect(() => {
    if (!handoffPost.id || !maker) return;
    const id = handoffPost.id;
    handoffPost.id = '';
    const p = projects.items.find(p => p.id === id);
    if (p) maker.show().then(() => maker.open(p)).catch(e => toast(e.message, 'error'));
  });
</script>

<div class="bg-background text-foreground flex min-h-0 flex-1 flex-col overflow-y-auto p-5" data-sc>
  <PostMaker bind:this={maker} {ontoast} />
</div>
