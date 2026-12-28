<script lang="ts">
  import { build_path } from './path.ts'
  import { format_bytes } from '../format.ts'
  // oxlint-disable-next-line import/no-self-import, import/no-cycle -- recursive Svelte component
  import JsonNode from './JsonNode.svelte'
  import JsonValue from './JsonValue.svelte'
  import { get_json_tree_context } from './types.ts'
  import {
    child_keys,
    estimate_byte_size,
    format_preview,
    get_child_count,
    get_children,
    relative_path_segments,
    get_value_type,
    is_expandable_type,
    is_folded,
  } from './utils.ts'

  // Children mount in pages: a 50k-entry container would otherwise render 50k rows (and
  // their DOM) the moment it is expanded. The bound is per node and grows on demand.
  const CHILD_PAGE_SIZE = 100

  let {
    node_key = null,
    value,
    path,
    depth,
    is_last = true,
    ancestors = [],
  }: {
    node_key?: string | number | null
    value: unknown
    path: string
    depth: number
    is_last?: boolean
    // containers on the path from the root, so a cycle renders as a leaf instead of
    // recursing forever (e.g. obj.self = obj with default_fold_level: Infinity)
    ancestors?: readonly unknown[]
  } = $props()

  const ctx = get_json_tree_context()

  const value_type = $derived(get_value_type(value))
  const is_circular = $derived(ancestors.includes(value))
  const expandable = $derived(!is_circular && is_expandable_type(value_type))
  const child_ancestors = $derived([...ancestors, value]) // lazy: read only by children

  // Leaves skip the per-path selectors entirely
  const is_collapsed = $derived(
    expandable &&
      is_folded(
        value,
        depth,
        { collapsed: ctx.has_collapsed(path), expanded: ctx.has_force_expanded(path) },
        ctx.settings,
      ),
  )

  // Search highlighting is handled by the CSS Highlight API in JsonTree.svelte
  const is_focused = $derived(ctx.is_focused(path))
  const is_current_match = $derived(ctx.is_current_match(path))
  const is_selected = $derived(ctx.has_selected(path))
  const diff_status = $derived(ctx.diff_map?.get(path)?.status ?? null)

  // Row handlers stop propagation so ancestor rows don't re-focus, select or toggle themselves
  const stopped = (action: (event: MouseEvent) => void) => (event: MouseEvent) => {
    event.stopPropagation()
    action(event)
  }

  function toggle_collapse(event?: MouseEvent) {
    event?.stopPropagation()
    if (expandable) ctx.toggle_collapse(path, is_collapsed)
  }

  // ctx.settings is a fresh object per change: only a sort_keys change re-lists the children
  const sort_keys = $derived(ctx.settings.sort_keys)
  const keys = $derived(child_keys(value, sort_keys))
  const child_count = $derived(keys?.length ?? get_child_count(value))
  // A distant search hit opens just its page. Clearing the search restores the prefix
  // the user had expanded manually. Only paged containers track the current match.
  const shown_count = $derived(ctx.shown_counts.get(path) ?? CHILD_PAGE_SIZE)
  const match_page = $derived.by(() => {
    if (child_count <= shown_count) return 0
    const match = ctx.current_match_path
    if (
      !match ||
      (path && !match.startsWith(`${path}.`) && !match.startsWith(`${path}[`))
    )
      return 0
    const [key] = relative_path_segments(match, path)
    if (key === undefined) return 0
    const idx = typeof key === `number` ? key : (keys?.indexOf(key) ?? -1)
    return idx < shown_count ? 0 : idx - (idx % CHILD_PAGE_SIZE)
  })
  let start = $derived(match_page)
  let end = $derived(match_page ? match_page + CHILD_PAGE_SIZE : shown_count)
  const visible_children = $derived.by(() => {
    if (!keys) return get_children(value, false, end - start, start)
    // Paging and stepping through matches reuse the object's sorted keys.
    const record = value as Record<string, unknown>
    return keys.slice(start, end).map((key) => ({ key, value: record[key] }))
  })

  // Only entries absent from the current value are marked removed.
  const ghost_children = $derived(ctx.ghost_map.get(path) ?? [])
  const total_count = $derived(child_count + ghost_children.length)
  const remaining = $derived(total_count - end)
  const visible_ghosts = $derived(ghost_children.slice(0, Math.max(0, end - child_count)))

  // Expanded shallow nodes keep their header visible while scrolling through children
  const is_sticky = $derived(expandable && !is_collapsed && depth <= 2)
  const brackets = $derived(value_type === `array` ? `[]` : `{}`)

  // this node's own line, not its whole (possibly expanded) subtree: copy feedback shows beside it
  let row: HTMLElement | undefined

  // Middle-click copies the path (stopped so ancestor rows don't overwrite the clipboard)
  function copy_path_on_middle_click(event: MouseEvent) {
    if (event.button !== 1) return
    event.preventDefault()
    event.stopPropagation()
    const key = event.target instanceof Element && event.target.closest(`.node-key`)
    ctx.copy_path(path, key || row)
  }

  function handle_keydown(event: KeyboardEvent) {
    if (!is_focused) return
    if (event.key === `Enter` || event.key === ` `) {
      // Enter/Space on the value, its link or a button inside the row is theirs (arrows still
      // bubble up to navigate)
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      if (expandable) toggle_collapse()
      else ctx.copy_value(path, value, row)
    } else if (event.key === `ArrowRight` || event.key === `ArrowLeft`) {
      event.preventDefault()
      // Right unfolds a collapsed node, Left folds an expanded one
      if (expandable && is_collapsed === (event.key === `ArrowRight`)) toggle_collapse()
    } else if (event.key.toLowerCase() === `c` && (event.ctrlKey || event.metaKey)) {
      // When nodes are selected, let the tree-level handler do bulk copy
      if (ctx.selected_paths.size) return
      event.preventDefault()
      event.stopPropagation()
      ctx.copy_value(path, value, row)
    }
  }
</script>

<div
  class={[
    [`json-node`, diff_status && `diff-${diff_status}`],
    {
      collapsed: is_collapsed,
      expandable,
      focused: is_focused,
      selected: is_selected,
      'current-match': is_current_match,
      'sticky-header': is_sticky,
    },
  ]}
  style:--jt-sticky-depth={is_sticky ? depth : undefined}
  data-path={path}
  role="treeitem"
  aria-expanded={expandable ? !is_collapsed : undefined}
  aria-selected={is_selected}
  tabindex={is_focused || (depth === 0 && ctx.focused_path === null) ? 0 : -1}
  onclick={stopped((event) => {
    if (event.ctrlKey || event.metaKey) ctx.toggle_select(path, event.shiftKey)
    else ctx.set_focused(path)
  })}
  onfocus={() => {
    // tabbing in lands on the root before any node is focused: adopt it so its keys work
    if (ctx.focused_path === null) ctx.set_focused(path)
  }}
  onauxclick={copy_path_on_middle_click}
  oncontextmenu={(event) =>
    ctx.show_context_menu(event, path, value, expandable, is_collapsed)
  }
  ondblclick={stopped(() => {
    // Double-click toggles the whole subtree (collapsed expands all, and vice versa)
    if (expandable) ctx.toggle_collapse_recursive(path, !is_collapsed)
  })}
  onkeydown={handle_keydown}>
  <span class="node-content" bind:this={row}>
    {#if expandable}
      <button
        type="button"
        class="collapse-toggle"
        tabindex="-1"
        onclick={toggle_collapse}
        aria-label={is_collapsed ? ctx.msg.expand_node : ctx.msg.collapse_node}
        title={is_collapsed ? ctx.msg.expand_node : ctx.msg.collapse_node}>
        <span class={[`arrow`, { collapsed: is_collapsed }]}>▼</span>
      </button>
    {/if}

    {#if node_key !== null}
      <button
        type="button"
        class={[
          `node-key`,
          {
            'with-actions': ctx.settings.ui.node_actions !== false,
            'array-index': typeof node_key === `number`,
            collapsed: is_collapsed,
          },
        ]}
        tabindex="-1"
        onclick={stopped((event) => {
          if (event.ctrlKey || event.metaKey) ctx.toggle_select(path, event.shiftKey)
          else if (event.shiftKey) ctx.copy_path(path, event.currentTarget)
          else if (is_collapsed) ctx.toggle_collapse(path, true)
          else ctx.copy_value(path, value, event.currentTarget)
        })}>
        {#if typeof node_key === `number` && ctx.settings.show_array_indices}
          <span class="index">{node_key}</span>
        {:else if typeof node_key === `string`}
          "{node_key}"
        {/if}
      </button>
      <span class="colon">:</span>
    {/if}

    {#if expandable}
      {#if !is_collapsed && value_type === `array` && ArrayBuffer.isView(value)}
        <span class="bracket">{format_preview(value, ctx.msg)}</span>
      {/if}
      <span class="bracket open">{brackets[0]}</span>
      {#if is_collapsed}
        <button type="button" class="preview" tabindex="-1" onclick={toggle_collapse}>
          {format_preview(value, ctx.msg)}
        </button>
        {#if ctx.settings.ui.size_hints !== false}
          <span class="size-hint">{format_bytes(estimate_byte_size(value))}</span>
        {/if}
        <span class="bracket close">{brackets[1]}</span>
      {:else if ctx.settings.ui.node_actions !== false}
        <button
          type="button"
          class="collapse-level-btn"
          title={ctx.msg.collapse_to_this_level}
          tabindex="-1"
          onclick={stopped(() => ctx.collapse_children_only(path))}>
          ⊟
        </button>
      {/if}
    {:else if is_circular}
      <span style="color: var(--jt-preview, light-dark(#666, #999)); font-style: italic">
        {ctx.msg.circular}
      </span>
    {:else}
      <JsonValue {value} {value_type} {path} />
    {/if}
  </span>

  {#if expandable && !is_collapsed}
    <div class="children" role="group">
      {#if start > 0}
        <div class="more-children">
          <button type="button" onclick={stopped(() => (start -= CHILD_PAGE_SIZE))}>
            {ctx.msg.show_previous(CHILD_PAGE_SIZE)}
          </button>
        </div>
      {/if}
      {#each visible_children as child, idx (child.key)}
        <JsonNode
          node_key={child.key}
          value={child.value}
          path={build_path(path, child.key)}
          depth={depth + 1}
          ancestors={child_ancestors}
          is_last={start + idx === total_count - 1} />
      {/each}
      {#each visible_ghosts as ghost (ghost.key)}
        <div
          class="json-node ghost"
          data-path={ghost.path}
          role="treeitem"
          aria-selected="false"
          aria-disabled="true">
          <span class="node-content">
            <span style="color: var(--jt-key, light-dark(#001080, #9cdcfe))">
              {#if typeof ghost.key === `number`}
                <span class="index">{ghost.key}</span>
              {:else}
                "{ghost.key}"
              {/if}
            </span>
            <span class="colon">:</span>
            <span
              style="color: var(--jt-preview, light-dark(#666, #999)); font-style: italic">
              {format_preview(ghost.value, ctx.msg)}
            </span>
          </span>
        </div>
      {/each}
      {#if remaining > 0 || start > 0}
        <div class="more-children">
          {#if remaining > 0}
            <button
              type="button"
              onclick={stopped(() => {
                if (match_page) end += CHILD_PAGE_SIZE
                else ctx.shown_counts.set(path, shown_count + CHILD_PAGE_SIZE)
              })}>
              {ctx.msg.show_more(Math.min(CHILD_PAGE_SIZE, remaining))}
            </button>
          {/if}
          {#if start > 0 || remaining > CHILD_PAGE_SIZE}
            <button
              type="button"
              onclick={stopped(() => {
                start = 0
                ctx.shown_counts.set(path, total_count)
              })}>
              {ctx.msg.show_all(total_count)}
            </button>
          {/if}
        </div>
      {/if}
    </div>
    <span class="bracket close">{brackets[1]}</span>
  {/if}
  {#if !is_last}
    <span class="comma">,</span>
  {/if}
</div>

<style>
  .json-node {
    outline: none;
    &.focused > .node-content {
      background: var(--jt-focus-bg, light-dark(#e3f2fd, #0d3a58));
      border-radius: 2px;
    }
    &.current-match > .node-content {
      background: var(--jt-current-match-bg, light-dark(#ffcc80, #8a5600));
      border-radius: 2px;
    }
    &.selected > .node-content {
      background: var(--jt-select-bg, light-dark(#bbdefb, #0a3050));
    }
    &.diff-added > .node-content {
      background: var(
        --jt-diff-added,
        light-dark(rgba(76, 175, 80, 0.15), rgba(76, 175, 80, 0.2))
      );
    }
    &:is(.diff-removed, .ghost) > .node-content {
      background: var(
        --jt-diff-removed,
        light-dark(rgba(244, 67, 54, 0.12), rgba(244, 67, 54, 0.18))
      );
      text-decoration: line-through;
    }
    &.diff-changed > .node-content {
      background: var(
        --jt-diff-changed,
        light-dark(rgba(255, 193, 7, 0.15), rgba(255, 193, 7, 0.2))
      );
    }
    &.sticky-header > .node-content {
      position: sticky;
      top: calc(var(--jt-sticky-depth) * var(--row-height, 20px));
      z-index: calc(100 - var(--jt-sticky-depth));
      background: var(--jt-sticky-bg, var(--jt-bg, transparent));
      display: flex;
    }
    &:hover > .node-content > .collapse-level-btn {
      opacity: 0.5;
    }
  }
  .node-content {
    display: inline-flex;
    align-items: baseline;
    gap: 2px;
    padding: 1px 2px;
    border-radius: 2px;
  }
  /* a row without a toggle flows as text: a long value wraps back under its key and the comma
     follows it. Word spacing narrows the spaces between its parts to other rows' 2px gap */
  .json-node:not(.expandable) {
    padding: 1px 0 1px calc(1em + 4px);
    > .node-content {
      display: inline;
      padding: 0.173em 0; /* highlights of wrapped lines meet without overlapping */
      word-spacing: calc(2px - 1ch);
      > :global(*) {
        word-spacing: normal;
      }
    }
  }
  .collapse-toggle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1em;
    height: 1em;
    margin: 0;
    color: var(--jt-arrow, light-dark(#6e6e6e, #858585));
    flex-shrink: 0;
    position: relative;
    &:hover {
      color: light-dark(#000, #fff);
    }
    /* the arrow is ~13px; an invisible halo gives fingers a ~23px target while the
       indent stays one em (larger would steal taps from the rows above and below) */
    &::before {
      content: '';
      position: absolute;
      inset: -5px;
    }
  }
  .arrow {
    display: inline-block;
    font-size: 0.7em;
    transition: transform 0.15s ease;
    &.collapsed {
      transform: rotate(-90deg);
    }
  }
  .node-key {
    flex-shrink: 0; /* else a long preview squeezes it and prints over it */
    color: var(--jt-key, light-dark(#001080, #9cdcfe));
    /* hover hint: ▸ expands a collapsed node, ⧉ copies an expanded/leaf value */
    &.with-actions::after {
      content: '⧉';
      opacity: 0;
      font-size: 0.8em;
      margin-left: 2px;
      transition: opacity 0.15s;
      color: var(--jt-arrow, light-dark(#6e6e6e, #858585));
    }
    &.with-actions.collapsed::after {
      content: '▸';
    }
    &:hover {
      text-decoration: underline;
      &::after {
        opacity: 0.6;
      }
    }
    &.array-index .index {
      color: var(--jt-number, light-dark(#086b46, #b5cea8));
    }
  }
  .colon,
  .comma,
  .bracket {
    color: var(--jt-punctuation, light-dark(#000, #d4d4d4));
  }
  .colon {
    margin-right: 4px;
  }
  .preview {
    color: var(--jt-preview, light-dark(#666, #999));
    font-style: italic;
    margin: 0 4px;
    &:hover {
      text-decoration: underline;
    }
  }
  .children {
    padding-left: var(--jt-indent, 1.2em);
    border-left: 1px solid
      var(--jt-indent-guide, light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.1)));
    margin-left: 0.5em;
  }
  .size-hint {
    font-size: 0.8em;
    color: var(--jt-preview, light-dark(#666, #999));
    margin-left: 4px;
  }
  .more-children {
    display: flex;
    gap: 8px;
    padding-left: 1em;
    color: var(--jt-preview, light-dark(#666, #999));
    font-style: italic;
    button:hover {
      text-decoration: underline;
    }
  }
  .collapse-level-btn {
    opacity: 0;
    padding: 0 2px;
    font-size: 0.85em;
    color: var(--jt-arrow, light-dark(#6e6e6e, #858585));
    transition: opacity 0.15s;
    margin-left: 4px;
    &:hover {
      opacity: 1;
      color: light-dark(#000, #fff);
    }
  }
  /* touch: 24px rows and arrows, which stay clear of the rows above and below */
  @media (pointer: coarse) {
    .json-node {
      --row-height: 24px;
    }
    .node-content {
      box-sizing: border-box;
      min-height: var(--row-height);
      padding-block: 2.25px; /* around the 19.5px line of the default font */
    }
    .json-node:not(.expandable) {
      padding-block: 2.25px;
    }
    .collapse-toggle::before {
      inset: -6px;
    }
  }
</style>
