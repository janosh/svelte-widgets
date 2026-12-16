import { tick, untrack } from 'svelte'
import type { Option, OptionListProps } from '../types'
import { has_group } from '../utils'
import { reveal_scroll } from '../virtual'
import { create_key_selector } from './key-selector.svelte.ts'
import {
  create_option_rows,
  group_names,
  group_options,
  navigable_options,
  option_window,
  validate_option_list_config,
} from './option-list'

type ViewInputs<T extends Option> = {
  matching: () => T[]
  grouping: () => Parameters<typeof group_options>[1]
  limits: () => { collapsible_groups: boolean; max_options?: number }
  key: () => NonNullable<OptionListProps<T>[`key`]>
  base_id: () => string
  virtual_list: () => OptionListProps[`virtual_list`]
  config: () => Pick<
    OptionListProps<T>,
    | `load_options`
    | `sticky_group_headers`
    | `on_group_toggle`
    | `on_collapse_all`
    | `on_expand_all`
  > & { options: T[] }
  active_index: () => number | null
  // MultiSelect's user-message row: always mounted, so there is nothing to reveal
  user_message_active?: () => boolean
  write_collapsed: (groups: Set<string>) => void
}

// Groups, rows, virtual window and scrolling of an option list, shared by MultiSelect and
// OptionList. Create during component init: it validates the config and registers effects.
export class OptionView<T extends Option> {
  list = $state<HTMLUListElement>()
  scroll_top = $state(0)
  client_height = $state(0)
  // per-key, so an arrow key re-runs only the two rows it moves between
  is_active: (flat_idx: number) => boolean
  readonly #inputs: ViewInputs<T>
  readonly #build_rows = create_option_rows<T>()
  // IDs, callbacks and virtual scrolling must not invalidate grouping or keyboard order.
  readonly #grouping = $derived.by(() => this.#inputs.grouping())
  readonly #limits = $derived.by(() => this.#inputs.limits())
  groups = $derived.by(() => group_options(this.#inputs.matching(), this.#grouping))
  // options in keyboard order
  navigable = $derived.by(() => navigable_options(this.groups, this.#limits))
  rows = $derived.by(() => {
    const { collapsible_groups, max_options } = this.#limits
    return this.#build_rows(
      this.groups,
      this.#inputs.key(),
      collapsible_groups,
      max_options,
    )
  })
  window = $derived.by(() => {
    const { scroll_top, client_height, rows } = this
    return option_window(
      this.#inputs.virtual_list(),
      scroll_top,
      client_height,
      rows.length,
    )
  })
  // `options` as the list would show them, with no render limit
  keyboard_order = (options: T[]) =>
    navigable_options(group_options(options, this.#grouping), {
      collapsible_groups: this.#limits.collapsible_groups,
    })
  row_height = $derived(this.window?.row_height)
  readonly #active_row_idx = $derived.by(() => {
    const { rows } = this
    const active_index = this.#inputs.active_index() ?? rows.length
    // headers only shift rows forward, so flat lists hit on the first read
    for (let row_idx = active_index; row_idx < rows.length; row_idx++) {
      const row = rows[row_idx]
      if (row.kind === `option` && row.flat_idx === active_index) return row_idx
    }
    return -1
  })
  // A virtual list unmounts rows scrolled out of its window, so the active descendant goes
  // too while active_index survives: Enter still runs it and the next arrow key reveals it.
  active_id = $derived.by(() => {
    const row_idx = this.#active_row_idx
    const { start, end } = this.window ?? { start: 0, end: Infinity }
    return row_idx >= 0 && row_idx >= start && row_idx < end
      ? `${this.#inputs.base_id()}-opt-${this.#inputs.active_index()}`
      : undefined
  })

  constructor(component: string, inputs: ViewInputs<T>) {
    this.#inputs = inputs
    this.is_active = create_key_selector(inputs.active_index)
    // validate before rendering or any effect runs, then on prop changes and loaded groups
    const validate = (has_grouped_options: boolean) =>
      validate_option_list_config(
        {
          ...inputs.config(),
          max_options: this.#limits.max_options,
          virtual_list: inputs.virtual_list(),
          has_grouped_options,
        },
        component,
      )
    untrack(() => validate(inputs.config().options.some(has_group)))
    $effect(() => validate(this.groups.some(({ group }) => group !== null)))
  }

  // reports once per group, unlike the bulk collapse_all and expand_all
  set_collapsed = (names: string[], collapsed: boolean) => {
    if (!names.length) return
    const { on_group_toggle } = this.#inputs.config()
    const updated = new Set(this.#grouping.collapsed_groups)
    for (const name of names) {
      if (collapsed) updated.add(name)
      else updated.delete(name)
    }
    this.#inputs.write_collapsed(updated)
    for (const group of names) on_group_toggle?.({ group, collapsed })
  }
  toggle_group = (name: string) =>
    this.set_collapsed([name], !this.#grouping.collapsed_groups.has(name))
  // `groups` hold matches only, so a search opens just the groups it hits
  expand_matching = () => this.set_collapsed(group_names(this.groups, true), false)
  collapse_all = () => {
    const groups = group_names(this.groups)
    if (!groups.length) return
    this.#inputs.write_collapsed(new Set(groups))
    this.#inputs.config().on_collapse_all?.({ groups })
  }
  expand_all = () => {
    const groups = [...this.#grouping.collapsed_groups]
    if (!groups.length) return
    this.#inputs.write_collapsed(new Set())
    this.#inputs.config().on_expand_all?.({ groups })
  }

  // Mounts the active row of a virtual list, or resets to the top when a search clears it
  reveal_active = () => {
    const row_idx = this.#active_row_idx
    if (!this.#inputs.virtual_list() || this.#inputs.user_message_active?.()) return
    const { window, scroll_top, list } = this
    const { item_height = 0, viewport = 0 } = window ?? {}
    const top =
      row_idx < 0
        ? 0
        : reveal_scroll(row_idx * item_height, item_height, viewport, scroll_top)
    if (top === scroll_top) return
    // assigning scrollTop doesn't fire a synchronous scroll event, so sync the state too
    if (list) list.scrollTop = top
    this.scroll_top = top
  }
  scroll_to_active = async () => {
    this.reveal_active()
    await tick()
    this.list?.querySelector(`li.active`)?.scrollIntoView({ block: `nearest` })
  }
}
