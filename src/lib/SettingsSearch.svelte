<script lang="ts">
  import { tick, type Snippet } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'
  import { escape_layer } from './attachments/shared'
  import Icon from './Icon.svelte'
  import { Search } from './icons'
  import {
    merge_defaults,
    SETTINGS_SEARCH_LABELS,
    type SettingsSearchLabels,
  } from './labels'
  import { create_term_matcher } from './match'
  import { observe_subtree } from './utils'

  let {
    query = $bindable(``),
    labels,
    // `inline` keeps the field permanently in flow. `icon` parks a magnifier in the top-right
    // corner and expands it in flow once opened, for panes with no room for a standing field.
    trigger = `inline`,
    children,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    query?: string
    labels?: Partial<SettingsSearchLabels>
    trigger?: `inline` | `icon`
    children: Snippet
  } = $props()

  const msg = $derived(merge_defaults(SETTINGS_SEARCH_LABELS, labels))

  const search_id = $props.id()
  const input_id = `settings-search-input-${search_id}`
  const status_id = `settings-search-status-${search_id}`
  let match_count = $state(0)
  const no_matches = $derived(query.trim().length > 0 && match_count === 0)
  let search_input = $state<HTMLInputElement>()
  let search_trigger = $state<HTMLButtonElement>()
  const collapsible = $derived(trigger === `icon`)
  // Tracked separately from `query`, or backspacing the last character would recompute the
  // field shut while the user is still typing in it.
  let opened = $state(false)
  const field_open = $derived(!collapsible || opened || Boolean(query))

  // Rows opt into per-row reset with `data-key`, but a setting must not be unreachable by search
  // just because nothing resets it individually, so plain section rows count too.
  const ROW_SELECTOR = `section.settings-section [data-key], section.settings-section > :is(label, .setting)`
  // SettingsGroup renders a <details>, or a <fieldset> with collapsible={false}
  const CONTAINER_SELECTOR = `section.settings-section, .settings-group`
  // A component-specific marker preserves rows the caller hides with `hidden`.
  // Clearing the query needs no record of who hid what.
  const HIDDEN_ATTR = `data-search-hidden`

  const filter_settings = (root: HTMLElement): (() => void) => {
    const opened_by_search = new Set<HTMLDetailsElement>()
    // Query each kept group was last revealed for: refreshes for unrelated DOM changes must not
    // re-open a group the user collapsed mid-search, only a new query does
    const revealed_for = new Map<HTMLDetailsElement, string>()
    // lineage: the row and its ancestors up to the search root
    type Row = { node: HTMLElement; text: string; lineage: HTMLElement[] }
    let index:
      | { containers: { node: HTMLElement; text: string }[]; rows: Row[] }
      | undefined

    const restore_visibility = (): void => {
      for (const element of root.querySelectorAll(`[${HIDDEN_ATTR}]`)) {
        element.removeAttribute(HIDDEN_ATTR)
      }
      // Groups the user had open are never recorded, so their state survives untouched
      for (const group of opened_by_search) group.open = false
      opened_by_search.clear()
      revealed_for.clear()
    }

    // Read the heading's title element, not the heading itself, or a section's own Reset
    // button would count as searchable text on every row it holds.
    const title_of = (container: HTMLElement): string =>
      (container.matches(`.settings-group`)
        ? container.querySelector(`:scope > :is(summary, legend) .group-title`)
        : container.previousElementSibling?.querySelector(`.section-title, h4`)
      )?.textContent ?? ``

    const lineage_of = (node: HTMLElement): HTMLElement[] => {
      const lineage = [node]
      for (let cur = node; cur !== root && cur.parentElement; cur = cur.parentElement)
        lineage.push(cur.parentElement)
      return lineage
    }

    const refresh = (): void => {
      const trimmed_query = query.trim()
      if (!trimmed_query) {
        restore_visibility()
        match_count = 0
        return
      }

      // Queries change much more often than the settings DOM. Rebuild only when the
      // observer reports changed text, metadata, visibility, or selector membership.
      index ??= {
        containers: Array.from(
          root.querySelectorAll<HTMLElement>(CONTAINER_SELECTOR),
          (node) => ({ node, text: title_of(node) }),
        ),
        rows: Array.from(root.querySelectorAll<HTMLElement>(ROW_SELECTOR), (node) => ({
          node,
          text: [node.dataset.label, node.textContent, node.dataset.description].join(
            ` `,
          ),
          lineage: lineage_of(node),
        })),
      }
      const { containers, rows } = index
      // One term, so a multi-word query stays a phrase; markup whitespace and diacritics
      // the query lacks are ignored, as in the library's other searches.
      const matches = create_term_matcher(trimmed_query, { split: false })
      // A heading match reveals everything under it, so typing a section or group name works
      // even though no row repeats that name in its own text.
      const titled = new Set<HTMLElement>()
      for (const { node, text } of containers) if (matches(text)) titled.add(node)
      const hits = rows.filter(
        ({ lineage, text }) => lineage.some((node) => titled.has(node)) || matches(text),
      )
      const hit_nodes = new Set(hits.map(({ node }) => node))
      const above_hits = new Set(hits.flatMap(({ lineage }) => lineage))

      // A match keeps its ancestors and descendants visible, so a keyed wrapper matching on
      // its own label does not leave the rows nested inside it filtered out.
      const visible = rows.filter(({ node, lineage }) => {
        const show =
          above_hits.has(node) || lineage.some((ancestor) => hit_nodes.has(ancestor))
        node.toggleAttribute(HIDDEN_ATTR, !show)
        // A row the caller hid stays hidden, so it must not count as a match either
        return show && !node.closest(`[hidden]`)
      })
      const kept = new Set(visible.flatMap(({ lineage }) => lineage))

      for (const { node: container } of containers) {
        const keep = kept.has(container)
        container.toggleAttribute(HIDDEN_ATTR, !keep)
        if (container instanceof HTMLDetailsElement) {
          if (keep && !container.open && revealed_for.get(container) !== trimmed_query) {
            container.open = true
            opened_by_search.add(container)
          }
          if (keep) revealed_for.set(container, trimmed_query)
        } else if (
          container.previousElementSibling?.matches(`.settings-section-heading`)
        ) {
          container.previousElementSibling.toggleAttribute(HIDDEN_ATTR, !keep)
        }
      }

      match_count = visible.length
    }

    // `hidden` is watched so a row the caller hides mid-search drops out of the count, and
    // text is watched because a reactive label rewrites its text node in place.
    const stop_observing = observe_subtree(
      root,
      [`data-description`, `data-label`, `data-key`, `hidden`, `class`],
      () => {
        index = undefined
        refresh()
      },
      true,
    )
    // `refresh` reads `query`, so this re-filters per keystroke; from the attachment body it
    // would re-run teardown, unhiding everything and snapping force-opened groups shut.
    $effect(refresh)

    return () => {
      stop_observing()
      restore_visibility()
      match_count = 0
    }
  }

  const open_search = async (): Promise<void> => {
    opened = true
    await tick()
    search_input?.focus()
  }

  // Escape clears the query, and collapses an icon-trigger field back onto its button. With
  // nothing to do it passes the key on to older layers (a dialog around the settings).
  // Synchronous: the layer reads the return value, and a Promise would always be truthy.
  const clear_on_escape = (event: KeyboardEvent): boolean => {
    if (!query && !collapsible) return false
    event.preventDefault()
    query = ``
    if (collapsible) {
      opened = false
      void tick().then(() => search_trigger?.focus())
    }
    return true
  }
</script>

<div {...rest} class={[`settings-search`, rest.class, trigger]}>
  <div class={[`search-field`, { open: field_open }]}>
    {#if field_open}
      {#if !collapsible}<label for={input_id}>{msg.search}</label>{/if}
      <input
        bind:this={search_input}
        id={input_id}
        type="search"
        bind:value={query}
        placeholder={msg.search_placeholder}
        aria-label={collapsible ? msg.search : undefined}
        {@attach (node) => escape_layer(clear_on_escape, { while_focused: node })}
        onblur={() => {
          if (collapsible && !query) opened = false
        }}
        aria-describedby={no_matches ? status_id : undefined}
      />
      {#if query}
        <button
          type="button"
          class="clear-search"
          aria-label={msg.clear_search}
          title={msg.clear_search}
          onclick={() => {
            // This button unmounts once the query empties, so hand focus back to the field
            // instead of the body — pinned open first, since a caller-supplied query leaves
            // `opened` false.
            opened = true
            query = ``
            search_input?.focus()
          }}
        >
          ×
        </button>
      {/if}
    {:else}
      <button
        bind:this={search_trigger}
        type="button"
        class="open-search"
        aria-label={msg.search}
        title={msg.search}
        onclick={open_search}
      >
        <Icon icon={Search} />
      </button>
    {/if}
  </div>
  <!-- Observe the caller's rows only: observing the whole component fed its controls (clear
  button, status text) back into the filter, an extra pass per keystroke -->
  <div class="settings-rows" {@attach filter_settings}>{@render children()}</div>
  <!-- Stay mounted so screen readers observe text updates; :empty collapses it. -->
  <p id={status_id} class="no-matches" role="status">
    {#if no_matches}{msg.no_matches(query.trim())}{/if}
  </p>
</div>

<style>
  /* Wrapper and row group are layout-invisible so the pane lays the children out directly;
     only the corner trigger needs a positioning context, so only it becomes a box. */
  .settings-search.inline,
  .settings-rows {
    display: contents;
  }
  .settings-search.icon {
    position: relative;
    display: grid;
    gap: var(--pane-gap, 4pt);
  }
  .settings-search :global(:is([hidden], [data-search-hidden])) {
    display: none !important;
  }
  .search-field {
    position: relative;
    display: grid;
    gap: 2pt;
    &.open {
      margin-block-end: 4pt;
    }
    label {
      font-size: 0.78em;
      font-weight: 600;
      color: var(--text-color-muted, #6b7280);
    }
    input {
      width: 100%;
      box-sizing: border-box;
      padding: 2pt 18pt 2pt 5pt;
      border: 1px solid var(--border-color, #d1d5db);
      border-radius: var(--border-radius, 3pt);
      background: var(--input-bg, transparent);
      color: inherit;
      font: inherit;
      /* `font: inherit` drags in the surrounding prose line-height, which on a docs page
         makes the field half again as tall as the controls it sits above. */
      line-height: 1.3;
      &::-webkit-search-cancel-button {
        appearance: none;
      }
    }
  }
  /* Collapsed only: a bare magnifier pinned to the corner and out of the content flow.
     Once open it drops back to the rules above, so the two states need no round trip. */
  .settings-search.icon .search-field:not(.open) {
    position: absolute;
    top: 0;
    right: 0;
    display: flex;
    justify-content: flex-end;
    z-index: 1;
  }
  :is(.open-search, .clear-search) {
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-color-muted, #6b7280);
    font: inherit;
    cursor: pointer;
  }
  .open-search {
    width: 1.8em;
    height: 1.8em;
    padding: 2pt;
    border-radius: var(--border-radius, 3pt);
    &:hover {
      background: color-mix(in srgb, currentColor 8%, transparent);
      color: inherit;
    }
    :global(svg) {
      width: 1em;
      height: 1em;
    }
  }
  .clear-search {
    position: absolute;
    right: 2pt;
    bottom: 3pt;
    width: 15pt;
    height: 15pt;
    line-height: 1;
  }
  .no-matches {
    margin: 6pt 0;
    color: var(--text-color-muted, #6b7280);
    font-size: 0.85em;
    text-align: center;
    /* `display: none` would drop the region from the accessibility tree and silence it.
       Empty plus absolute is zero-sized and no grid item, so it claims no row either. */
    &:empty {
      position: absolute;
    }
  }
</style>
