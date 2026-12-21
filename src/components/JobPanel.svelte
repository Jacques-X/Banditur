<script>
  import { Image as ImageIcon, FolderOpen } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Alert from '$lib/components/ui/alert/index.js';
  import * as Empty from '$lib/components/ui/empty/index.js';
  import { Progress } from '$lib/components/ui/progress/index.js';
  import { job, photoTasks, cancelTask, retryTask } from '../lib/photojob.svelte.js';
  import { openPath } from '../lib/tauri.js';

  /** Progress, result and log of the photo runs of this `kind` (or list of kinds). */
  let { kind, idle = 'Agħżel folder u ibda.', extra, plan } = $props();
  const kinds = $derived(Array.isArray(kind) ? kind : [kind]);
  const mine = $derived(kinds.includes(job.kind));
  let logEl = $state();
  $effect(() => { if (mine && job.log.length && logEl) logEl.scrollTop = logEl.scrollHeight; });
  const STATE = { queued: 'Fil-queue', done: 'Lest', failed: 'Hemm files li fallew', interrupted: 'Ġie interrott', cancelled: 'Ikkanċellat' };
</script>

<section class="flex min-h-0 flex-1 flex-col gap-4" aria-label="Progress" data-sc>
  {#if mine && (job.running || job.result)}
    <div class="flex min-h-8 items-center gap-3">
      <h2 class="text-base font-semibold">{job.running ? 'Qed jipproċessa…' : job.result.title}</h2>
      {#if job.running}<span class="text-muted-foreground font-mono text-sm">{Math.round(job.fraction * 100)}%</span>{/if}
      <span class="flex-1"></span>
      {#if job.running}<Button variant="outline" size="sm" onclick={() => cancelTask(photoTasks.find((t) => t.state === 'running'))}>Ikkanċella</Button>{/if}
      {#if !job.running && job.outputDir}
        {@render extra?.()}
        <Button variant="outline" onclick={() => openPath(job.outputDir)}><FolderOpen />Iftaħ il-folder</Button>
      {/if}
    </div>
    <Progress value={Math.round(job.fraction * 100)} aria-hidden="true" />
    {#if job.result?.detail}<Alert.Root variant={job.result.tone === 'error' ? 'destructive' : 'default'}><Alert.Description>{job.result.detail}</Alert.Description></Alert.Root>{/if}
  {:else if job.running}
    <Alert.Root><Alert.Description>Għaddej xogħol ieħor. Dan jibda meta jispiċċa.</Alert.Description></Alert.Root>
  {:else if plan}
    {@render plan()}
  {:else}
    <Empty.Root><Empty.Header><Empty.Media variant="icon"><ImageIcon /></Empty.Media><Empty.Description>{idle}</Empty.Description></Empty.Header></Empty.Root>
  {/if}
  <!-- finished runs are not listed: only those waiting, failed or stopped, which have something to do -->
  {#each photoTasks.filter((t) => kinds.includes(t.kind) && !['running', 'done'].includes(t.state)).slice(0, 6) as t (t.id)}
    <Alert.Root>
      <Alert.Description class="flex items-center gap-3"><span class="flex-1">{t.name} · {STATE[t.state]}</span>
        {#if t.state === 'queued'}<Button variant="link" size="sm" onclick={() => cancelTask(t)}>Neħħi mill-queue</Button>
        {:else if ['failed', 'cancelled', 'interrupted'].includes(t.state)}<Button variant="link" size="sm" onclick={() => retryTask(t)}>Erġa’ pprova dawk li fadal</Button>{/if}
      </Alert.Description>
    </Alert.Root>
  {/each}
  {#if mine && job.log.length}
    <div class="bg-card min-h-32 flex-1 overflow-auto rounded-lg border p-3 font-mono text-xs leading-relaxed select-text" bind:this={logEl} aria-label="Log" role="log">
      {#each job.log as l}<div class={l.tag === 'error' ? 'text-destructive' : l.tag === 'warn' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}>{l.msg}</div>{/each}
    </div>
  {/if}
</section>
