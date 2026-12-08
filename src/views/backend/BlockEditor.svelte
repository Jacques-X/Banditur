<script>
  // Edits a page's / activity's `blocks` (heading, paragraph, list, image, gallery, link; legacy_html is kept as is).
  import Icon from '../../components/Icon.svelte';
  let { blocks = $bindable([]) } = $props();

  const LABEL = { heading: 'Intestatura', paragraph: 'Paragrafu', list: 'Lista', image: 'Stampa', gallery: 'Gallerija', link: 'Link', legacy_html: 'HTML qadim' };
  const NEW = {
    heading: () => ({ type: 'heading', level: 2, text: '' }), paragraph: () => ({ type: 'paragraph', text: '' }),
    list: () => ({ type: 'list', ordered: false, items: [] }), image: () => ({ type: 'image', src: '', alt: '' }),
    gallery: () => ({ type: 'gallery', images: [] }), link: () => ({ type: 'link', href: '', text: '' }),
  };
  let adding = $state('paragraph');

  const move = (i, d) => { const j = i + d; if (j < 0 || j >= blocks.length) return; [blocks[i], blocks[j]] = [blocks[j], blocks[i]]; };
  const lines = (b) => b.items.join('\n');
  const setLines = (b, v) => { b.items = v.split('\n').filter((x) => x.trim()); };
  const galleryText = (b) => b.images.map((i) => i.src).join('\n');
  const setGallery = (b, v) => { b.images = v.split('\n').map((x) => x.trim()).filter(Boolean).map((src) => b.images.find((i) => i.src === src) ?? { src, alt: '' }); };
</script>

<div class="blocks">
  {#each blocks as b, i}
    <div class="blk card">
      <div class="top">
        <span class="chip">{LABEL[b.type] ?? b.type}</span>
        <span class="sp"></span>
        <button class="btn sm ghost" type="button" disabled={i === 0} onclick={() => move(i, -1)} aria-label="Għolli">↑</button>
        <button class="btn sm ghost" type="button" disabled={i === blocks.length - 1} onclick={() => move(i, 1)} aria-label="Niżżel">↓</button>
        <button class="btn sm danger" type="button" onclick={() => blocks.splice(i, 1)} aria-label="Neħħi l-blokk"><Icon name="trash" size={14} /></button>
      </div>
      {#if b.type === 'heading'}
        <div class="field-row">
          <select class="select lvl" aria-label="Livell" bind:value={b.level}>{#each [1, 2, 3, 4] as l}<option value={l}>H{l}</option>{/each}</select>
          <input class="input grow" aria-label="Test" bind:value={b.text} />
        </div>
      {:else if b.type === 'paragraph'}
        <textarea class="textarea" aria-label="Test" rows="3" bind:value={b.text}></textarea>
      {:else if b.type === 'list'}
        <label class="check"><input type="checkbox" bind:checked={b.ordered} /> Numerata</label>
        <textarea class="textarea" aria-label="Oġġetti" rows="3" placeholder="Oġġett f’kull linja" value={lines(b)} oninput={(e) => setLines(b, e.currentTarget.value)}></textarea>
      {:else if b.type === 'image'}
        <input class="input" aria-label="Indirizz tal-istampa" placeholder="/v1/media/…" bind:value={b.src} />
        <input class="input" aria-label="Test alternattiv" placeholder="Test alternattiv" bind:value={b.alt} />
        <input class="input" aria-label="Didaskalja" placeholder="Didaskalja (mhux obbligatorju)" bind:value={b.caption} />
      {:else if b.type === 'gallery'}
        <textarea class="textarea" aria-label="Stampi" rows="3" placeholder="Indirizz ta’ stampa f’kull linja" value={galleryText(b)} oninput={(e) => setGallery(b, e.currentTarget.value)}></textarea>
      {:else if b.type === 'link'}
        <div class="field-row"><input class="input grow" aria-label="Test" placeholder="Test" bind:value={b.text} /><input class="input grow" aria-label="Indirizz" placeholder="https://…" bind:value={b.href} /></div>
      {:else}
        <p class="help">Kontenut qadim (HTML). Jinżamm kif inhu; jista’ jitneħħa biss.</p>
      {/if}
    </div>
  {/each}
  <div class="field-row">
    <select class="select" aria-label="Tip ta’ blokk" bind:value={adding}>{#each Object.keys(NEW) as t}<option value={t}>{LABEL[t]}</option>{/each}</select>
    <button class="btn sm" type="button" onclick={() => blocks.push(NEW[adding]())}><Icon name="plus" size={14} />Żid blokk</button>
  </div>
</div>

<style>
  .blocks { display: flex; flex-direction: column; gap: 8px; }
  .blk { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
  .top { display: flex; align-items: center; gap: 4px; }
  .sp { flex: 1; }
  .grow { flex: 1; min-width: 0; }
  .lvl { width: 76px; flex: none; }
</style>
