<!-- Collapsed <details> listing keyboard shortcuts as key/description rows, keys rendered with
  format_shortcut. The caller decides which shortcuts apply (e.g. per viewer or platform). -->
<script lang="ts">
  import type { HTMLDetailsAttributes } from 'svelte/elements'
  import { format_shortcut } from './shortcuts.ts'
  import type { ShortcutEntry } from './types.ts'

  let {
    shortcuts,
    summary = `Keyboard shortcuts`,
    open = $bindable(false),
    ...rest
  }: {
    shortcuts: readonly ShortcutEntry[] // rows in display order
    summary?: string // text of the always-visible <summary>
    open?: boolean // whether the list is expanded
  } & Omit<HTMLDetailsAttributes, `open` | `children`> = $props()

  const chords = (keys: ShortcutEntry[`keys`]): string[] =>
    [keys].flat().map((chord) => format_shortcut(chord).join(`+`))
</script>

<details {...rest} bind:open class={[`shortcuts-list`, rest.class]}>
  <summary style="cursor: pointer; opacity: 0.8">{summary}</summary>
  <dl>
    {#each shortcuts as { keys, label, keys_label }, idx (idx)}
      <dt>
        {#if keys_label}
          <kbd class="keys-label">{keys_label}</kbd>
        {:else}
          {#each chords(keys) as chord, chord_idx (chord_idx)}
            {#if chord_idx > 0}{` / `}{/if}
            <kbd>{chord}</kbd>
          {/each}
        {/if}
      </dt>
      <dd style="margin: 0">{label}</dd>
    {/each}
  </dl>
</details>

<style>
  .shortcuts-list {
    font-size: var(--shortcuts-list-font-size, 0.85em);
    margin: var(--shortcuts-list-margin, 6pt 0 0);
    text-align: start;
    dl {
      display: grid;
      /* long keys ("Arrows / Home / End / Enter") wrap rather than squeeze the descriptions
         to a word per line */
      grid-template-columns: fit-content(40%) 1fr;
      gap: var(--shortcuts-list-gap, 3pt 1em);
      margin: 4pt 0 0;
    }
    kbd {
      font-family: var(
        --shortcuts-list-kbd-font,
        var(--font-mono, ui-monospace, Menlo, Consolas, monospace)
      );
      padding: 0 3pt;
      border: 1px solid currentColor;
      border-radius: 3pt;
      opacity: 0.85;
      white-space: nowrap; /* a chord wraps only between alternatives */
      &.keys-label {
        display: inline-block; /* its border wraps as one box, not per line */
        white-space: normal;
      }
    }
  }
</style>
