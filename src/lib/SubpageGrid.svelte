<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements'
  import Icon from './Icon.svelte'
  import Heading from './Heading.svelte'
  import { ChevronRight, type IconData } from './icons.ts'
  import type { Subpage } from './types.ts'

  const title_id = $props.id()

  const {
    title,
    title_icon,
    subtitle,
    subpages,
    fallback_icon = ChevronRight,
    ...rest
  }: {
    title: string
    title_icon?: IconData
    subtitle: string
    subpages: readonly Subpage[]
    fallback_icon?: IconData
  } & HTMLAttributes<HTMLDivElement> = $props()
</script>

<div {...rest} class={[`subpage-grid`, rest.class]}>
  <Heading level={1} id={title_id} icon={title_icon}>{title}</Heading>
  <p class="subtitle">{subtitle}</p>

  <nav class="grid">
    <!-- index-prefixed: an href is a destination, so two cards may point at one page -->
    {#each
      subpages as {
        label,
        href,
        description,
        icon,
        target,
        rel,
        title: link_title,
      }, idx (`${idx}-${href}`)
    }
      <a {href} {target} {rel} title={link_title} class="card">
        <Icon icon={icon ?? fallback_icon} class="icon" />
        <h2>{label}</h2>
        <p>{description}</p>
      </a>
    {/each}
  </nav>
</div>

<style>
  :global(.subpage-grid > h1) {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5em;
    text-align: center;
    margin-bottom: 0.3em;
  }
  .subtitle {
    text-align: center;
    color: var(--text-color-muted, light-dark(#666, #999));
    margin: 0 auto 1.8em;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 1em;
    max-width: var(--main-max-width);
    margin: 0 auto;
    padding: 0;
  }
  .card {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.3em 0.6em;
    align-items: center;
    align-content: start;
    padding: 0.85em 1em;
    border-radius: 5pt;
    border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
    text-decoration: none;
    color: inherit;
    transition:
      border-color 0.15s,
      box-shadow 0.15s;
  }
  .card:hover {
    border-color: color-mix(in srgb, currentColor 28%, transparent);
    box-shadow: 0 2px 8px color-mix(in srgb, currentColor 8%, transparent);
  }
  .card h2 {
    margin: 0;
    font-size: 1.02em;
  }
  .card p {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--text-color-muted, light-dark(#666, #999));
    font-size: 0.88em;
    line-height: 1.45;
  }
  .card :global(svg.icon) {
    width: 1.2em;
    height: auto; /* keeps non-square glyphs in proportion, as Icon.svelte does */
    max-height: 1.2em;
    opacity: 0.65;
  }
</style>
