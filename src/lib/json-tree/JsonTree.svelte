<script lang="ts">
  import ActionMenu from '../ActionMenu.svelte'
  import Icon from '../Icon.svelte'
  import type { IconData } from '../icons.ts'
  import {
    ArrowDown,
    ArrowUp,
    ChevronCollapse,
    ChevronExpand,
    Copy,
    Close,
    Download,
    Search,
  } from '../icons.ts'
  import { copy_text, download } from '../browser/index.ts'
  import { create_key_selector } from '../internal/key-selector.svelte.ts'
  import { JSON_TREE_LABELS, merge_defaults } from '../labels.ts'
  import { is_modifier_chord, is_typing_event } from '../shortcuts.ts'
  import { clamp } from '../utils.ts'
  import { tick, untrack } from 'svelte'
  import { highlight_matches, tooltip } from '../attachments/index.ts'
  import { escape_layer, focus_within } from '../attachments/shared.ts'
  import type { HTMLAttributes } from 'svelte/elements'
  import type { CmdAction } from '../types.ts'
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'
  import JsonNode from './JsonNode.svelte'
  import type { JsonTreeContext, JsonTreeProps } from './types.ts'
  import { set_json_tree_context } from './types.ts'
  import {
    collect_all_paths,
    index_diff,
    find_matching_paths,
    format_preview,
    get_ancestor_paths,
    get_value_at_path,
    has_path,
    is_folded,
    relative_path_segments,
    serialize_for_copy,
    to_json,
  } from './utils.ts'

  // Focus offset per key (clamped to the rendered nodes); Left/Right only matter while no node
  // is focused, as the focused node folds/unfolds on them itself
  const KEY_STEPS = new Map([
    [`ArrowDown`, 1],
    [`ArrowUp`, -1],
    [`ArrowLeft`, 0],
    [`ArrowRight`, 0],
    [`Home`, -Infinity],
    [`End`, Infinity],
  ])
  const MATCH_NAV = [
    [-1, `previous_match`, ArrowUp],
    [1, `next_match`, ArrowDown],
  ] as const

  let {
    value,
    root_label,
    default_fold_level = 2,
    auto_fold_arrays = 10,
    auto_fold_objects = 20,
    collapsed_paths = $bindable(new SvelteSet<string>()),
    ui = {},
    show_data_types = $bindable(false),
    show_array_indices = $bindable(true),
    sort_keys = false,
    max_string_length = 200,
    highlight_changes = true,
    on_select,
    on_copy,
    download_filename,
    compare_value,
    editable = false,
    on_change,
    node_extra,
    labels,
    // both name the tree element rather than the root, which also holds the header
    'aria-label': tree_label,
    'aria-labelledby': tree_labelledby,
    ...rest
  }: JsonTreeProps & HTMLAttributes<HTMLDivElement> = $props()

  const msg = $derived(merge_defaults(JSON_TREE_LABELS, labels))

  let search_query = $state(``)
  let search_input_value = $state(``)
  let search_debounce_timeout: ReturnType<typeof setTimeout> | undefined
  let focused_path = $state<string | null>(null)
  $effect(() => () => clearTimeout(search_debounce_timeout))
  // Paths expanded explicitly (overrides auto-fold thresholds)
  let force_expanded = $state(new SvelteSet<string>())
  // Index into matches (-1 means no selection)
  let current_match_index = $state(-1)
  let content_element = $state<HTMLDivElement>()
  // the right-clicked node and where its menu sits, null while the menu is closed
  let context_menu = $state<{
    at: { x: number; y: number }
    path: string
    value: unknown
    expandable: boolean
    is_collapsed: boolean
    row: Element | null // the right-clicked node's line, where copy feedback shows
  } | null>(null)
  const pinned_paths = new SvelteSet<string>()
  const selected_paths = new SvelteSet<string>()
  // Paths survive page switches that unmount a manually expanded subtree.
  const shown_counts = new SvelteMap<string, number>()
  let last_selected_path: string | null = null
  // Previous leaf values for change-flash detection (written by JsonValue)
  const prev_values = new Map<string, unknown>()

  const root_path = $derived(root_label ?? ``)
  $effect.pre(() => {
    if (ui.node_actions === false) context_menu = null
  })
  const value_at = (path: string): unknown => get_value_at_path(value, path, root_label)

  // When a different value is passed (not on mount), e.g. an edit's new set_at_path root,
  // keep per-path UI state whose paths still resolve and drop the rest
  let previous_value = untrack(() => value)
  $effect.pre(() => {
    if (value === previous_value) return
    previous_value = value
    context_menu = null
    untrack(() => {
      // by existence, not value: a path may hold undefined (a sparse-array hole)
      const gone = (path: string | null): boolean =>
        path !== null && !has_path(value, path, root_label)
      if (gone(focused_path)) focused_path = null
      if (gone(last_selected_path)) last_selected_path = null
      for (const paths of [force_expanded, pinned_paths, selected_paths])
        for (const path of paths) if (gone(path)) paths.delete(path)
      for (const path of shown_counts.keys()) if (gone(path)) shown_counts.delete(path)
      if ([...collapsed_paths].some(gone))
        collapsed_paths = new SvelteSet(
          [...collapsed_paths].filter((path) => !gone(path)),
        )
      // the new value can fold an ancestor of the focused node past an auto-fold threshold
      hoist_hidden_focus()
    })
    prev_values.clear()
    if (search_query) queueMicrotask(() => expand_to_matches())
  })

  function handle_search_input(event: Event & { currentTarget: HTMLInputElement }) {
    search_input_value = event.currentTarget.value
    clearTimeout(search_debounce_timeout)
    search_debounce_timeout = setTimeout(() => {
      // typing and deleting within the debounce leaves the query (and the match) as it was
      if (search_input_value === search_query) return
      search_query = search_input_value
      current_match_index = -1 // a new query restarts at its first match
      // queueMicrotask lets the derived matches update before expand_to_matches runs
      queueMicrotask(() => expand_to_matches())
    }, 150)
  }

  // Matching paths in render order
  const matches = $derived(
    find_matching_paths(value, search_query, msg, root_path, sort_keys),
  )
  const current_match_path = $derived(matches[current_match_index] ?? null)

  // The containers `path` sits in, outermost first
  const get_containers = (path: string): string[] => [
    ...(!root_label && path !== root_path ? [root_path] : []),
    ...get_ancestor_paths(path, root_path),
  ]

  // Expand ancestors so the current match is rendered, then scroll it into view
  async function reveal_current_match(): Promise<void> {
    const match_path = current_match_path
    if (!match_path || !content_element) return
    set_collapsed(get_containers(match_path), () => false)
    await tick()
    mounted_node(match_path)?.scrollIntoView({ behavior: `smooth`, block: `center` })
  }

  // Expand ancestors of every match when the query changes and select the first one
  async function expand_to_matches(): Promise<void> {
    if (matches.length === 0) {
      current_match_index = -1
      return
    }
    set_collapsed(new Set(matches.flatMap(get_containers)), () => false)
    if (current_match_index < 0 || current_match_index >= matches.length)
      current_match_index = 0
    await reveal_current_match()
  }

  function step_match(delta: number): void {
    const count = matches.length
    if (count === 0) return
    current_match_index = (current_match_index + delta + count) % count
    void reveal_current_match()
  }

  // Move each path into collapsed or force_expanded (which overrides auto-fold thresholds)
  function set_collapsed(
    paths: Iterable<string>,
    collapse: (path: string) => boolean,
  ): void {
    // A plain Set bound by the parent only notifies on reassignment, so upgrade it to a
    // SvelteSet on first write; afterwards in-place mutation re-renders only touched nodes.
    if (!(collapsed_paths instanceof SvelteSet))
      collapsed_paths = new SvelteSet(collapsed_paths)
    const collapsed = collapsed_paths
    for (const path of paths) {
      if (collapse(path)) {
        force_expanded.delete(path)
        collapsed.add(path)
      } else {
        collapsed.delete(path)
        force_expanded.add(path)
      }
    }
    hoist_hidden_focus()
  }

  // Expandable paths in the subtree rooted at target_path, target_path first
  function get_descendants(target_path: string): string[] {
    const descendants = collect_all_paths(value_at(target_path), target_path)
    return descendants[0] === target_path ? descendants : [target_path, ...descendants]
  }

  const toggle_collapse_recursive = (path: string, collapse: boolean) =>
    set_collapsed(get_descendants(path), () => collapse)
  const collapse_children_only = (path: string) =>
    set_collapsed(get_descendants(path), (descendant) => descendant !== path)

  // Collapse every expandable path at depth >= level and force-expand the rest. Collapsing all
  // restores automatic folding for an unlabeled root (whose path isn't listed).
  function collapse_to_level(level: number): void {
    const expanded = collect_all_paths(value, root_path, level)
    if (!root_label && level > 0) expanded.push(root_path)
    force_expanded = new SvelteSet(expanded)
    collapsed_paths = new SvelteSet(
      level === Infinity
        ? []
        : collect_all_paths(value, root_path).filter((path) => !force_expanded.has(path)),
    )
    hoist_hidden_focus()
  }
  const expand_all = () => collapse_to_level(Infinity)
  const collapse_all = () => collapse_to_level(0)

  function set_focused(path: string | null): void {
    // a mouse press focuses a node (onfocus) right before its click does: notify once
    if (path === focused_path) return
    focused_path = path
    if (path !== null) on_select?.(path, value_at(path))
  }

  // Set when focused_path moves without the user's focus being in the tree content
  let skip_dom_focus = false

  // Collapsing an ancestor (explicitly or by auto-fold) unmounts the focused node, leaving the
  // tree without a tab stop: hand focus to the outermost collapsed ancestor, and only pull DOM
  // focus along if it was on a node (not e.g. on the "Collapse all" button)
  function hoist_hidden_focus(): void {
    if (focused_path === null || focused_path === root_path) return
    const hidden_by = get_containers(focused_path).find((path) =>
      is_folded(
        value_at(path),
        relative_path_segments(path, root_label).length,
        { collapsed: collapsed_paths.has(path), expanded: force_expanded.has(path) },
        settings,
      ),
    )
    if (hidden_by === undefined) return
    skip_dom_focus = !focus_within(content_element)
    set_focused(hidden_by)
  }

  const mounted_node = (path: string) =>
    content_element?.querySelector<HTMLElement>(
      `.json-node[data-path="${CSS.escape(path)}"]`,
    )

  // Switching pages can unmount the tree's only tab stop. Keep the nearest visible
  // ancestor tabbable without stealing focus from the search input.
  $effect.pre(() => {
    void current_match_path
    void sort_keys
    void value
    const path = untrack(() => focused_path)
    if (path === null || path === root_path) return
    const in_tree = focus_within(content_element)
    tick().then(() => {
      if (!content_element || focused_path !== path || mounted_node(path)) return
      skip_dom_focus = !in_tree
      set_focused(get_containers(path).findLast(mounted_node) ?? root_path)
    })
  })

  // Move DOM focus to the focused node (one effect for the tree instead of one per node)
  $effect(() => {
    if (focused_path === null || !content_element) return
    if (skip_dom_focus) {
      skip_dom_focus = false
      return
    }
    mounted_node(focused_path)?.focus()
  })

  // Rendered node paths in document order, for keyboard navigation and range selection
  const rendered_paths = (): string[] =>
    Array.from(
      content_element?.querySelectorAll(`.json-node:not(.ghost)`) ?? [],
      (node) => node.getAttribute(`data-path`) ?? ``,
    )

  // anchor: the copied element, beside which the feedback shows
  async function copy_to_clipboard(
    path: string,
    text: string,
    anchor: EventTarget | null | undefined,
  ): Promise<void> {
    const copied = await copy_text(text, {
      anchor: anchor instanceof Element ? anchor : undefined,
      labels: { success: msg.copied, error: msg.copy_failed },
    })
    if (copied) on_copy?.(path, text)
  }
  const copy_value: JsonTreeContext[`copy_value`] = (path, val, anchor) =>
    copy_to_clipboard(path, serialize_for_copy(val), anchor)
  const copy_path: JsonTreeContext[`copy_path`] = (path, anchor) =>
    copy_to_clipboard(path, path, anchor)

  const diff = $derived(
    compare_value === undefined
      ? { diff_map: null, ghost_map: new Map() }
      : index_diff(compare_value, value, root_path),
  )

  function toggle_pin(path: string): void {
    if (!pinned_paths.delete(path)) pinned_paths.add(path)
  }

  // Context menu actions for the right-clicked node
  const context_menu_actions = $derived.by((): CmdAction[] => {
    if (!context_menu) return []
    const { path, value: node_value, expandable, is_collapsed, row } = context_menu
    const fold_action = {
      id: `fold_children`,
      label: is_collapsed ? msg.expand_children : msg.collapse_children,
      action: () =>
        is_collapsed
          ? toggle_collapse_recursive(path, false)
          : collapse_children_only(path),
    }
    return [
      {
        id: `copy_value`,
        label: msg.copy_value,
        action: () => copy_value(path, node_value, row),
      },
      { id: `copy_path`, label: msg.copy_path, action: () => copy_path(path, row) },
      ...(expandable ? [fold_action] : []),
      {
        id: `toggle_pin`,
        label: pinned_paths.has(path) ? msg.unpin_this_path : msg.pin_this_path,
        action: () => toggle_pin(path),
      },
    ]
  })

  // Toggle selection of a path (shift extends from the last selected node in DOM order)
  function toggle_select(path: string, shift: boolean): void {
    const paths = rendered_paths()
    const start_idx = last_selected_path === null ? -1 : paths.indexOf(last_selected_path)
    const end_idx = paths.indexOf(path)
    if (shift && start_idx !== -1 && end_idx !== -1) {
      const [from, to] = start_idx < end_idx ? [start_idx, end_idx] : [end_idx, start_idx]
      for (const in_range of paths.slice(from, to + 1)) selected_paths.add(in_range)
    } else if (!selected_paths.delete(path)) selected_paths.add(path)
    last_selected_path = path
  }

  const settings = $derived({
    default_fold_level,
    auto_fold_arrays,
    auto_fold_objects,
    show_data_types,
    show_array_indices,
    sort_keys,
    max_string_length,
    highlight_changes,
    editable,
    ui,
  })

  // A fold setting (level or size threshold) can fold the focused node's ancestor too
  $effect.pre(() => {
    void settings
    untrack(hoist_hidden_focus)
  })

  set_json_tree_context({
    get settings() {
      return settings
    },
    get msg() {
      return msg
    },
    get node_extra() {
      return node_extra
    },
    get current_match_path() {
      return current_match_path
    },
    get focused_path() {
      return focused_path
    },
    selected_paths,
    shown_counts,
    has_collapsed: create_key_selector(() => collapsed_paths),
    has_force_expanded: create_key_selector(() => force_expanded),
    is_current_match: create_key_selector(() => current_match_path),
    is_focused: create_key_selector(() => focused_path),
    has_selected: create_key_selector(() => selected_paths),
    get diff_map() {
      return diff.diff_map
    },
    get ghost_map() {
      return diff.ghost_map
    },
    prev_values,
    toggle_collapse: (path, is_currently_collapsed) =>
      set_collapsed([path], () => !is_currently_collapsed),
    toggle_collapse_recursive,
    collapse_children_only,
    set_focused,
    toggle_select,
    copy_value,
    copy_path,
    show_context_menu: (event, path, ctx_value, expandable, is_collapsed) => {
      if (ui.node_actions === false) return
      event.preventDefault()
      event.stopPropagation() // ancestors would otherwise re-target the menu to themselves
      // the clicked node's own line (blank space on the row targets the node itself)
      const node =
        event.target instanceof Element ? event.target.closest(`.json-node`) : null
      context_menu = {
        at: { x: event.clientX, y: event.clientY },
        path,
        value: ctx_value,
        expandable,
        is_collapsed,
        row: node?.querySelector(`:scope > .node-content`) ?? null,
      }
    },
    get on_change() {
      return on_change
    },
  })

  function handle_tree_keydown(event: KeyboardEvent) {
    // the context menu (rendered in the tree) owns its keys, e.g. Escape keeps the selection
    if (event.target instanceof Element && event.target.closest(`[role=menu]`)) return
    // F3 navigates search matches (search input handles its own F3/Enter)
    if (event.key === `F3`) {
      event.preventDefault()
      step_match(event.shiftKey ? -1 : 1)
      return
    }
    // Everything below moves tree focus or hijacks Ctrl/Cmd+C; F3 above stays global
    if (is_typing_event(event)) return
    if (event.key === `Escape`) {
      selected_paths.clear()
      return
    }
    // Ctrl/Cmd+C with selection copies all selected
    if (event.key.toLowerCase() === `c` && (event.ctrlKey || event.metaKey)) {
      if (selected_paths.size === 0) return
      event.preventDefault()
      const values = [...selected_paths].map((path) => serialize_for_copy(value_at(path)))
      const first_row = content_element?.querySelector(
        `.json-node[aria-selected="true"] > .node-content`,
      )
      void copy_to_clipboard(`[selection]`, values.join(`\n`), first_row)
      return
    }
    // Any arrow key focuses the first node (index -1 clamps to 0); afterwards Up/Down/Home/End
    // move focus and Left/Right are left to the focused node's own fold/unfold handler
    const step = KEY_STEPS.get(event.key)
    if (step === undefined || is_modifier_chord(event)) return
    const paths = rendered_paths()
    const current_index = focused_path === null ? -1 : paths.indexOf(focused_path)
    const next_path = paths[clamp(current_index + step, 0, paths.length - 1)]
    if (next_path === undefined || (current_index !== -1 && step === 0)) return
    event.preventDefault()
    set_focused(next_path)
  }

  function clear_search() {
    clearTimeout(search_debounce_timeout)
    search_input_value = ``
    search_query = ``
    current_match_index = -1
  }

  const download_json = () =>
    download(
      to_json(value),
      download_filename ?? `data-${new Date().toISOString().slice(0, 10)}.json`,
      `application/json`,
    )

  function handle_search_keydown(
    event: KeyboardEvent & { currentTarget: HTMLInputElement },
  ) {
    if (event.key === `Escape`) {
      event.preventDefault()
      clear_search()
      event.currentTarget.blur()
    } else if (event.key === `Enter` || event.key === `F3`) {
      event.stopPropagation() // Prevent bubbling to tree-level F3 handler
      event.preventDefault()
      step_match(event.shiftKey ? -1 : 1)
    }
  }
</script>

{#snippet icon_btn(
  title: string,
  onclick: (event: MouseEvent) => void,
  content: IconData | string,
  class_name?: string,
  size = 14,
)}
  <button type="button" {title} {onclick} class={class_name} {@attach tooltip()}>
    {#if typeof content === `string`}
      {content}
    {:else}
      <Icon icon={content} style="width: {size}px; height: {size}px" />
    {/if}
  </button>
{/snippet}

<div
  {...rest}
  class={[`json-tree`, rest.class]}
  onkeydown={handle_tree_keydown}
  {@attach (node) =>
    escape_layer((event) => !is_typing_event(event) && selected_paths.size > 0, {
      while_focused: node,
    })
  }>
  {#if ui.header !== false}
    <header class="json-tree-header">
      <div class="search-wrapper">
        <Icon icon={Search} style="width: 14px; height: 14px; opacity: 0.6" />
        <input
          type="search"
          aria-label={msg.search}
          placeholder={msg.search_placeholder}
          value={search_input_value}
          oninput={handle_search_input}
          onkeydown={handle_search_keydown}
          {@attach (node) =>
            escape_layer(() => search_input_value !== ``, { while_focused: node })
          }
          class="search-input" />
        {#if search_input_value}
          {@render icon_btn(msg.clear_search, clear_search, Close, `clear-search`, 12)}
        {/if}
      </div>
      {#if search_query && matches.length > 0}
        <div class="match-nav">
          {#each MATCH_NAV as [delta, label_key, icon] (delta)}
            {@render icon_btn(
              msg[label_key],
              () => step_match(delta),
              icon,
              `nav-btn`,
              12,
            )}
          {/each}
          <span class="match-count">
            {msg.match_position(current_match_index + 1, matches.length)}
          </span>
        </div>
      {/if}
      <div class="controls">
        {@render icon_btn(
          show_data_types ? msg.hide_data_types : msg.show_data_types,
          () => (show_data_types = !show_data_types),
          `T`,
          show_data_types ? `active` : undefined,
        )}
        {@render icon_btn(
          show_array_indices ? msg.hide_array_indices : msg.show_array_indices,
          () => (show_array_indices = !show_array_indices),
          `#`,
          show_array_indices ? `active` : undefined,
        )}
      </div>
      <div class="divider"></div>
      <div class="controls">
        {@render icon_btn(msg.expand_all, expand_all, ChevronExpand)}
        {@render icon_btn(msg.collapse_all, collapse_all, ChevronCollapse)}
        {#each [1, 2, 3] as level (level)}
          {@render icon_btn(
            msg.collapse_to_level(level),
            () => collapse_to_level(level),
            String(level),
          )}
        {/each}
      </div>
      <div class="divider"></div>
      <div class="controls">
        {@render icon_btn(
          msg.copy_json,
          (event) => copy_to_clipboard(`[root]`, to_json(value), event.currentTarget),
          Copy,
        )}
        {@render icon_btn(msg.download_json, download_json, Download)}
      </div>
    </header>
  {/if}

  {#if ui.path !== false && focused_path}
    <div class="path-breadcrumb">
      <button
        type="button"
        class="copy-path-btn"
        onclick={(event) => focused_path && copy_path(focused_path, event.currentTarget)}
        title={msg.copy_focused_path}
        {@attach tooltip()}>
        {focused_path}
      </button>
    </div>
  {/if}

  {#if ui.node_actions !== false && pinned_paths.size > 0}
    <div class="pinned-panel">
      <div class="pinned-header">
        <span>{msg.pinned(pinned_paths.size)}</span>
        <button
          type="button"
          class="pinned-clear-btn"
          onclick={() => pinned_paths.clear()}>
          {msg.clear_pinned}
        </button>
      </div>
      {#each [...pinned_paths] as pinned_path (pinned_path)}
        <div class="pinned-item">
          <button
            type="button"
            class="pinned-path"
            onclick={(event) =>
              copy_value(pinned_path, value_at(pinned_path), event.currentTarget)
            }
            title={msg.copy_pinned_value}
            {@attach tooltip()}>
            {pinned_path}
          </button>
          <span class="pinned-value">{format_preview(value_at(pinned_path), msg)}</span>
          <button
            type="button"
            class="unpin-btn"
            onclick={() => toggle_pin(pinned_path)}
            title={msg.unpin}
            aria-label={msg.unpin_path(pinned_path)}>
            <Icon icon={Close} />
          </button>
        </div>
      {/each}
    </div>
  {/if}

  <div
    bind:this={content_element}
    role="tree"
    aria-label={tree_labelledby ? undefined : (tree_label ?? msg.tree)}
    aria-labelledby={tree_labelledby}
    aria-multiselectable="true"
    class="json-tree-content"
    {@attach highlight_matches({
      query: search_query,
      css_class: `json-tree-search-match`,
      scroll_to_match: false, // reveal_current_match scrolls to the selected match instead
    })}>
    <JsonNode node_key={root_label ?? null} {value} path={root_path} depth={0} />
  </div>

  <!-- inside the tree so its CSS vars reach the (top-layer) menu; nodes open it via
  show_context_menu, and closing drops the target so no stale row or value outlives it -->
  <ActionMenu
    trigger="none"
    bind:at={
      () => context_menu?.at ?? null,
      (at) => (context_menu = at && context_menu && { ...context_menu, at })
    }
    actions={context_menu_actions}
    aria-label={msg.node_actions} />
</div>

<style>
  ::highlight(json-tree-search-match) {
    background: var(--jt-search-match-bg, light-dark(#fff59d, #614d00));
    color: inherit;
  }
  .json-tree {
    font-family: var(
      --jt-font-family,
      var(--font-mono, ui-monospace, Menlo, Consolas, monospace)
    );
    font-size: var(--jt-font-size, 13px);
    line-height: var(--jt-line-height, 1.5);
    position: relative;
    background: var(--jt-bg, transparent);
    border-radius: var(--jt-radius, 4px);
    overflow: hidden;
  }
  /* Shared reset for every button in the tree, incl. those rendered by JsonNode/JsonValue.
     Specificity (0,1,1): outranks DraggablePane's :where(button) when nested in a pane, yet
     loses to the (0,2,0) per-class rules below and in JsonNode/JsonValue. */
  :global(.json-tree button) {
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .json-tree-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    flex-wrap: wrap;
  }
  .search-wrapper {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 150px;
    max-width: 300px;
    background: var(--jt-search-bg, light-dark(white, rgba(0, 0, 0, 0.2)));
    border: 1px solid
      var(--jt-search-border, light-dark(rgba(0, 0, 0, 0.15), rgba(255, 255, 255, 0.15)));
    border-radius: 4px;
    padding: 2px 6px;
  }
  .search-input {
    flex: 1;
    border: none;
    background: transparent;
    font-size: 12px;
    padding: 2px;
    outline: none;
    color: inherit;
    &::placeholder {
      color: var(--jt-placeholder, light-dark(#999, #666));
    }
  }
  .clear-search,
  .nav-btn,
  .controls button {
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 3px;
    opacity: 0.8;
    transition:
      opacity 0.15s,
      background 0.15s;
    &:hover,
    &.active {
      opacity: 1;
    }
  }
  :is(.clear-search, .nav-btn, .controls button, .copy-path-btn, .pinned-item):hover {
    background: var(
      --jt-hover-bg,
      light-dark(rgba(0, 0, 0, 0.05), rgba(255, 255, 255, 0.08))
    );
  }
  .clear-search {
    padding: 2px;
  }
  .nav-btn {
    width: 20px;
    height: 20px;
  }
  .controls {
    display: flex;
    gap: 2px;
    button {
      min-width: 24px;
      height: 24px;
      padding: 2px 6px;
      font-size: 11px;
      font-weight: 500;
    }
  }
  .divider {
    width: 1px;
    height: 16px;
    background: var(
      --jt-header-border,
      light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.1))
    );
    margin: 0 4px;
    align-self: center;
  }
  /* touch: 20-24px header buttons are under the finger-target floor, and iOS Safari zooms
     the page when a focused input's font is below 16px */
  @media (pointer: coarse) {
    .nav-btn,
    .clear-search,
    .controls button {
      min-width: 2rem;
      min-height: 2rem;
    }
    .search-input {
      font-size: 16px;
    }
  }
  .match-nav {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .match-count {
    font-size: 11px;
    color: var(--jt-match-count-color, light-dark(#666, #aaa));
    white-space: nowrap;
    margin-left: 4px;
  }
  .path-breadcrumb,
  .pinned-panel {
    padding: 4px 8px;
    background: var(
      --jt-header-bg,
      light-dark(rgba(0, 0, 0, 0.03), rgba(255, 255, 255, 0.05))
    );
    border-bottom: 1px solid
      var(--jt-header-border, light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.1)));
    font-size: 11px;
    overflow: hidden;
  }
  .copy-path-btn,
  .pinned-path {
    color: var(--jt-key, light-dark(#001080, #9cdcfe));
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    &:hover {
      text-decoration: underline;
    }
  }
  .copy-path-btn {
    display: block;
    padding: 2px 4px;
    border-radius: 2px;
  }
  .json-tree-content {
    padding: var(--jt-content-padding, 8px);
    overflow: auto;
    max-height: var(--jt-max-height, none);
  }
  .pinned-panel {
    max-height: 120px;
    overflow-y: auto;
  }
  .pinned-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 2px 0;
    font-weight: 500;
    opacity: 0.7;
  }
  .pinned-clear-btn {
    font-size: 10px;
    padding: 1px 4px;
    &:hover {
      text-decoration: underline;
    }
  }
  .pinned-item {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 4px;
    border-radius: 2px;
  }
  .pinned-path {
    max-width: 200px;
  }
  .pinned-value {
    color: var(--jt-preview, var(--text-color-muted, light-dark(#666, #999)));
    font-style: italic;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 1;
  }
  .unpin-btn {
    display: inline-flex;
    padding: 0 2px;
    opacity: 0.5;
    font-size: 10px;
    &:hover {
      opacity: 1;
    }
  }
</style>
