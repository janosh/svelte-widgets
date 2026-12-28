<script lang="ts">
  import type { SelectionProps, TreeNode } from './types.ts'
  import { create_key_selector, keep_unchanged } from './internal/key-selector.svelte.ts'
  import { selection_values } from './internal/selection.ts'
  import { tick, type Snippet } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import type { HTMLAttributes } from 'svelte/elements'
  import { is_modifier_chord, is_typing_event } from './shortcuts.ts'
  import { merge_defaults, TREE_VIEW_LABELS, type TreeViewLabels } from './labels.ts'

  let {
    nodes,
    expanded = $bindable(new Set<string>()),
    value = $bindable(),
    mode = `single`,
    on_select,
    on_change,
    children,
    label = `Tree`,
    labels,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    nodes: readonly TreeNode[]
    expanded?: Set<string>
    on_select?: (node: TreeNode) => void
    children?: Snippet<[TreeNode]>
    label?: string
    labels?: Partial<TreeViewLabels>
  } & SelectionProps<string> = $props()
  const msg = $derived(merge_defaults(TREE_VIEW_LABELS, labels))
  const multiple = $derived(mode === `multiple`)
  const selected_ids = $derived(new Set(selection_values(mode, value)))
  let focused = $state<string>()
  let selection_anchor: string | undefined
  let tree_element: HTMLElement | undefined
  const range_keys = new Set([`ArrowDown`, `ArrowUp`, `Home`, `End`])
  // keys that still act while Ctrl/Cmd is held
  const chord_keys = new Set([...range_keys, ` `, `Enter`])
  const branches = new SvelteMap<TreeNode, AbortController | readonly TreeNode[]>()
  let error = $state(``)
  $effect(() => {
    // A replacement tree owns fresh requests, even when it reuses node IDs.
    void nodes
    error = ``
    selection_anchor = undefined
    return () => {
      for (const branch of branches.values())
        if (branch instanceof AbortController) branch.abort()
      branches.clear()
    }
  })
  type Row = {
    node: TreeNode
    depth: number
    parent?: string
    pos: number
    size: number
    expandable: boolean
    // per-row copies of `expanded` and the branch loads, so expanding a branch or starting a
    // load re-renders only that row instead of every row reading the set or map
    open: boolean
    busy: boolean
  }
  // Rows unchanged since the last pass are reused, so expanding or collapsing one branch
  // re-renders only rows whose own fields changed, not every visible row
  let previous_rows = new Map<string, Row>()
  const tree = $derived.by(() => {
    const result: Row[] = []
    const pending: TreeNode[] = []
    const indices = new Map<string, number>()
    const reused = new Map<string, Row>()
    const visit = (siblings: readonly TreeNode[], depth: number, parent?: string) => {
      siblings.forEach((node, idx) => {
        if (indices.has(node.id))
          throw new Error(`TreeView requires unique node ids, duplicate ${node.id}`)
        indices.set(node.id, result.length)
        const branch = branches.get(node)
        const busy = branch instanceof AbortController
        const descendants = node.children ?? (busy ? undefined : branch)
        const open = expanded.has(node.id)
        const row = keep_unchanged(previous_rows.get(node.id), {
          node,
          depth,
          parent,
          pos: idx + 1,
          size: siblings.length,
          expandable: Boolean(descendants?.length || (node.load && !descendants)),
          open,
          busy,
        })
        reused.set(node.id, row)
        result.push(row)
        if (open && descendants) visit(descendants, depth + 1, node.id)
        else if (open && !busy && node.load && !node.disabled) pending.push(node)
      })
    }
    visit(nodes, 1)
    previous_rows = reused
    return { rows: result, indices, pending }
  })
  const rows = $derived(tree.rows)
  // Bindable initial expansion can request children before the first interaction.
  $effect(() => {
    for (const node of tree.pending) void load_branch(node)
  })
  const active_id = $derived(
    focused !== undefined && tree.indices.has(focused)
      ? focused
      : (rows.find(({ node }) => !node.disabled && selected_ids.has(node.id))?.node.id ??
          rows[0]?.node.id),
  )
  // per-key, so moving focus or toggling a selection re-runs only the rows it changes
  const is_active = create_key_selector(() => active_id)
  const has_selected = create_key_selector(() => selected_ids)
  async function load_branch(node: TreeNode): Promise<void> {
    if (!node.load) return
    const controller = new AbortController()
    branches.set(node, controller)
    error = ``
    try {
      const descendants = await node.load(controller.signal)
      if (!controller.signal.aborted) branches.set(node, descendants)
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = `Could not load ${node.label}: ${String(cause)}`
        collapse(node.id)
        branches.delete(node)
      }
    }
  }
  const collapse = (id: string) => {
    const next = new Set(expanded)
    next.delete(id)
    expanded = next
  }
  const toggle_expanded = (node: TreeNode): void => {
    if (node.disabled) return
    if (expanded.has(node.id)) collapse(node.id)
    else expanded = new Set(expanded).add(node.id)
  }
  async function focus_node(id: string | undefined): Promise<void> {
    if (id === undefined) return
    focused = id
    await tick()
    tree_element
      ?.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(id)}"]`)
      ?.focus()
  }
  const update_selection = (next_value: string | string[]) => {
    value = next_value
    ;(on_change as ((value: string | string[] | null) => void) | undefined)?.(next_value)
  }
  const select = (node: TreeNode, range = false, toggle = false) => {
    // A range may end on a disabled row; only its enabled members are selected.
    if (node.disabled && (!multiple || !range)) return
    if (!multiple) {
      update_selection(node.id)
      on_select?.(node)
      return
    }
    const ids = toggle ? new Set(selected_ids) : new Set<string>()
    if (range) {
      const end = tree.indices.get(node.id)
      const start = tree.indices.get(selection_anchor ?? active_id ?? node.id) ?? end
      if (start === undefined || end === undefined) return
      const anchor_row = rows[start]
      if (!anchor_row) return
      selection_anchor = anchor_row.node.id
      const [from, to] = start < end ? [start, end] : [end, start]
      for (const { node: entry } of rows.slice(from, to + 1))
        if (!entry.disabled) ids.add(entry.id)
    } else {
      selection_anchor = node.id
      if (toggle && ids.has(node.id)) ids.delete(node.id)
      else ids.add(node.id)
    }
    update_selection([...ids])
    if (ids.has(node.id)) on_select?.(node)
  }
  function keydown(event: KeyboardEvent): void {
    if (is_typing_event(event) || event.altKey) return
    if (!multiple && is_modifier_chord(event)) return
    const toggle = event.ctrlKey || event.metaKey
    if (multiple && toggle && event.key.toLowerCase() === `a`) {
      const ids = new Set(selected_ids)
      for (const { node } of rows) if (!node.disabled) ids.add(node.id)
      update_selection([...ids])
      event.preventDefault()
      return
    }
    if (toggle && !chord_keys.has(event.key)) return
    const idx = active_id === undefined ? -1 : (tree.indices.get(active_id) ?? -1)
    const row = rows[idx]
    if (!row) return
    const { node, expandable, parent } = row
    let next: TreeNode | undefined
    if (event.key === `ArrowDown`) next = (rows[idx + 1] ?? row).node
    else if (event.key === `ArrowUp`) next = (rows[idx - 1] ?? row).node
    else if (event.key === `Home`) next = rows[0]?.node
    else if (event.key === `End`) next = rows.at(-1)?.node
    else if (event.key === `ArrowRight` && expandable) {
      if (!row.open) toggle_expanded(node)
      else if (rows[idx + 1]?.parent === node.id) next = rows[idx + 1]?.node
    } else if (event.key === `ArrowLeft`) {
      if (expanded.has(node.id)) collapse(node.id)
      else if (parent !== undefined) next = rows[tree.indices.get(parent) ?? -1]?.node
    } else if (event.key === `Enter` && expandable && !event.shiftKey && !toggle) {
      toggle_expanded(node)
    } else if (event.key === `Enter` || event.key === ` `) {
      select(node, event.shiftKey, toggle || (event.key === ` ` && !event.shiftKey))
    } else if (event.key.length === 1) {
      const prefix = event.key.toLocaleLowerCase()
      // Search on from the active row and wrap around, ending at the active row itself
      for (let offset = 1; offset <= rows.length && !next; offset++) {
        const entry = rows[(idx + offset) % rows.length]?.node
        if (entry?.label.toLocaleLowerCase().startsWith(prefix)) next = entry
      }
    } else return
    event.preventDefault()
    if (multiple && event.shiftKey && range_keys.has(event.key) && next)
      select(next, true, toggle)
    void focus_node(next?.id)
  }
</script>

<div {...rest} class={[`tree-view`, rest.class]}>
  <div
    bind:this={tree_element}
    role="tree"
    tabindex="-1"
    aria-label={label}
    aria-multiselectable={multiple || undefined}
    onkeydown={keydown}>
    {#each rows as { node, depth, pos, size, expandable, open, busy } (node.id)}
      <div
        role="treeitem"
        aria-label={node.label}
        data-tree-id={node.id}
        aria-level={depth}
        aria-posinset={pos}
        aria-setsize={size}
        aria-expanded={expandable ? open : undefined}
        aria-selected={node.disabled ? undefined : has_selected(node.id)}
        aria-disabled={node.disabled}
        aria-busy={busy}
        tabindex={is_active(node.id) ? 0 : -1}
        style:padding-inline-start={`${(depth - 1) * 1.25}em`}
        onfocus={() => (focused = node.id)}
        onpointerdown={(event) => {
          // Pointer default focus runs before click; retain the prior row for a first range.
          if (multiple && event.shiftKey && selection_anchor === undefined)
            selection_anchor = active_id
        }}
        onclick={(event) => {
          select(node, event.shiftKey, event.ctrlKey || event.metaKey)
          void focus_node(node.id)
        }}
        onkeydown={() => {}}>
        {#if expandable}
          {const toggle_name = $derived((open ? msg.collapse : msg.expand)(node.label))}
          <button
            type="button"
            tabindex="-1"
            disabled={node.disabled}
            aria-label={toggle_name}
            title={toggle_name}
            onclick={(event) => {
              event.stopPropagation()
              void focus_node(node.id)
              toggle_expanded(node)
            }}>
            {open ? `▾` : `▸`}
          </button>
        {:else}
          <span aria-hidden="true" style="width: 1.5em"></span>
        {/if}
        {#if children}{@render children(node)}{:else}{node.label}{/if}
      </div>
    {/each}
  </div>
  <div role="status">{error}</div>
</div>

<style>
  [role='treeitem'] {
    display: flex;
    align-items: center;
    cursor: pointer;
    &[aria-selected='true'] {
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
    &[aria-disabled='true'] {
      opacity: 0.5;
    }
    button {
      width: 1.5em;
      font: inherit;
      color: inherit;
      background: none;
      border: none;
      padding: 0;
    }
  }
</style>
