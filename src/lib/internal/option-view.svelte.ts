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

type DefaultedProp =
  | `collapsed_groups`
  | `collapsible_groups`
  | `group_sort_order`
  | `key`
  | `options`
  | `ungrouped_position`
type ViewInputs<T extends Option> = {
  config: () => OptionListProps<T> &
    Required<Pick<OptionListProps<T>, DefaultedProp>> & {
      matching: T[] // options that passed the search
      base_id: string
    }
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
  readonly #config = $derived.by(() => this.#inputs.config())
  groups = $derived.by(() => group_options(this.#config.matching, this.#config))
  // options in keyboard order
  navigable = $derived.by(() => navigable_options(this.groups, this.#config))
  rows = $derived.by(() => {
    const { key, collapsible_groups, max_options } = this.#config
    return this.#build_rows(this.groups, key, collapsible_groups, max_options)
  })
  window = $derived.by(() => {
    const { scroll_top, client_height, rows } = this
    return option_window(
      this.#config.virtual_list,
      scroll_top,
      client_height,
      rows.length,
    )
  })
  // `options` as the list would show them, with no render limit
  keyboard_order = (options: T[]) =>
    navigable_options(group_options(options, this.#config), {
      collapsible_groups: this.#config.collapsible_groups,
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
      ? `${this.#config.base_id}-opt-${this.#inputs.active_index()}`
      : undefined
  })

  constructor(component: string, inputs: ViewInputs<T>) {
    this.#inputs = inputs
    this.is_active = create_key_selector(inputs.active_index)
    // validate before rendering or any effect runs, then on prop changes and loaded groups
    const validate = (has_grouped_options: boolean) =>
      validate_option_list_config({ ...this.#config, has_grouped_options }, component)
    untrack(() => validate(this.#config.options.some(has_group)))
    $effect(() => validate(this.groups.some(({ group }) => group !== null)))
  }

  // reports once per group, unlike the bulk collapse_all and expand_all
  set_collapsed = (names: string[], collapsed: boolean) => {
    if (!names.length) return
    const { collapsed_groups, on_group_toggle } = this.#config
    const updated = new Set(collapsed_groups)
    for (const name of names) {
      if (collapsed) updated.add(name)
      else updated.delete(name)
    }
    this.#inputs.write_collapsed(updated)
    for (const group of names) on_group_toggle?.({ group, collapsed })
  }
  toggle_group = (name: string) =>
    this.set_collapsed([name], !this.#config.collapsed_groups.has(name))
  // `groups` hold matches only, so a search opens just the groups it hits
  expand_matching = () => this.set_collapsed(group_names(this.groups, true), false)
  collapse_all = () => {
    const groups = group_names(this.groups)
    if (!groups.length) return
    this.#inputs.write_collapsed(new Set(groups))
    this.#config.on_collapse_all?.({ groups })
  }
  expand_all = () => {
    const groups = [...this.#config.collapsed_groups]
    if (!groups.length) return
    this.#inputs.write_collapsed(new Set())
    this.#config.on_expand_all?.({ groups })
  }

  // Mounts the active row of a virtual list, or resets to the top when a search clears it
  reveal_active = () => {
    const row_idx = this.#active_row_idx
    if (!this.#config.virtual_list || this.#inputs.user_message_active?.()) return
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
