<script
  lang="ts"
  generics="Row extends { render_key: unknown; kind?: string; group?: string | null }">
  import type { Snippet } from 'svelte'
  import { group_id } from './option-list.ts'

  let {
    rows,
    base_id,
    describe,
    window: viewport = null,
    children,
  }: {
    rows: Row[]
    base_id: string
    describe: (group: string) => string
    window?: { start: number; end: number; item_height: number } | null
    children: Snippet<[Row]>
  } = $props()
  // Destructured into per-field deriveds: unlike the fresh window object, the numbers stay
  // equal across sub-row scrolls, so the keyed each re-slices only when a row enters or leaves
  const { start, end } = $derived(viewport ?? { start: 0, end: rows.length })
  // A window starting mid-group omits its header. Keep the options' description mounted.
  const leading_group = $derived(
    rows[start]?.kind === `option` ? rows[start].group : null,
  )
</script>

{#snippet spacer(height: number)}
  <li
    aria-hidden="true"
    style="height: {height}px; padding: 0; margin: 0; visibility: hidden">
  </li>
{/snippet}
{#if viewport}{@render spacer(start * viewport.item_height)}{/if}
{#if leading_group != null}
  <li hidden role="presentation" id={group_id(base_id, leading_group)}>
    {describe(leading_group)}
  </li>
{/if}
{#each rows.slice(start, end) as row (row.render_key)}{@render children(row)}{/each}
{#if viewport}{@render spacer((rows.length - end) * viewport.item_height)}{/if}
