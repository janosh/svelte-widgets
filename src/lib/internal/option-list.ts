import type { GroupedOptions, LoadOptionsConfig, Option, OptionListProps } from '../types'
import { create_term_matcher } from '../match'
import { get_label, has_group, is_object } from '../utils'
import { reveal_scroll, virtual_window } from '../virtual'

export const option_disabled = (option: Option): boolean =>
  Boolean(is_object(option) && option.disabled)

// Filters call this per option with the same query, so reuse the last prepared matcher.
let last_matcher = { search: ``, fuzzy: true, matches: (_text: string) => true }
export const option_matches = (option: Option, search: string, fuzzy = true): boolean => {
  if (!search) return true
  if (last_matcher.search !== search || last_matcher.fuzzy !== fuzzy)
    last_matcher = {
      search,
      fuzzy,
      matches: create_term_matcher(search, { fuzzy, split: false }),
    }
  return last_matcher.matches(String(get_label(option)))
}

// An option passes its filter, or with search_matches_groups a non-blank query naming its group.
export const matches_query = <T extends Option>(
  option: T,
  query: string,
  config: {
    filter_func: (option: T, query: string) => boolean
    search_matches_groups: boolean
    fuzzy: boolean
  },
): boolean =>
  config.filter_func(option, query) ||
  (config.search_matches_groups &&
    Boolean(query) &&
    has_group(option) &&
    option_matches(option.group, query, config.fuzzy))

export function group_options<T extends Option>(
  options: T[],
  config: {
    collapsed: ReadonlySet<string>
    sort: `none` | `asc` | `desc` | ((left: string, right: string) => number)
    ungrouped: `first` | `last`
  },
): GroupedOptions<T>[] {
  const { collapsed, sort } = config
  const ungrouped_order = config.ungrouped === `first` ? -1 : 1
  // The sort is stable, so `none` keeps named groups in first-occurrence order.
  return [...Map.groupBy(options, (option) => (has_group(option) ? option.group : null))]
    .toSorted(([left], [right]) => {
      if (left === null) return ungrouped_order
      if (right === null) return -ungrouped_order
      if (sort === `none`) return 0
      if (typeof sort === `function`) return sort(left, right)
      return left.localeCompare(right) * (sort === `desc` ? -1 : 1)
    })
    .map(([group, items]) => ({
      group,
      options: items,
      collapsed: group !== null && collapsed.has(group),
    }))
}

export const group_id = (base_id: string, group: string | null) =>
  group === null ? undefined : `${base_id}-group-${encodeURIComponent(group)}`

// Named groups in display order, or only the collapsed ones.
export const group_names = (groups: GroupedOptions[], collapsed_only = false): string[] =>
  groups.flatMap(({ group, collapsed }) =>
    group !== null && (collapsed || !collapsed_only) ? [group] : [],
  )

// Keyboard order, excluding collapsed groups and options beyond the render limit.
export function navigable_options<T extends Option>(
  groups: GroupedOptions<T>[],
  collapsible: boolean,
  max_options?: number,
): T[] {
  const visible: T[] = []
  for (const { options, collapsed } of groups) {
    if (collapsible && collapsed) continue
    for (const option of options) {
      if (visible.length === max_options) return visible
      visible.push(option)
    }
  }
  return visible
}

export type OptionGroupRow<T extends Option> = GroupedOptions<T> & {
  kind: `header`
  group: string
  render_key: symbol
  selectable: T[]
}
type OptionItemRow<T extends Option> = {
  kind: `option`
  option: T
  flat_idx: number
  render_key: unknown
  group: string | null
}
type OptionRow<T extends Option> = OptionItemRow<T> | OptionGroupRow<T>

// Each control owns its header keys; symbols cannot collide with option keys. Option rows
// unchanged since the last build are reused, so appending or filtering re-renders only rows
// whose option or position changed.
export function create_option_rows<T extends Option>() {
  const header_keys = new Map<string, symbol>()
  let previous: OptionItemRow<T>[] = []
  return (
    groups: GroupedOptions<T>[],
    key: (option: T) => unknown,
    collapsible: boolean,
    max_options: number | undefined,
  ): OptionRow<T>[] => {
    const limit = max_options ?? Infinity
    const rows: OptionRow<T>[] = []
    const built: OptionItemRow<T>[] = []
    for (const { group, options, collapsed } of groups) {
      if (built.length >= limit) break
      const hidden = collapsed && collapsible
      const selectable: T[] = []
      if (group !== null) {
        const render_key = header_keys.get(group) ?? Symbol(`sms-header-${group}`)
        header_keys.set(group, render_key)
        rows.push({ kind: `header`, group, options, collapsed, selectable, render_key })
      }
      for (const option of options) {
        if (built.length >= limit) break
        // Count hidden occurrences too, so collapsing a group cannot rekey later duplicates.
        const render_key = key(option)
        if (group !== null && !option_disabled(option)) selectable.push(option)
        if (hidden) continue
        // A reusable row must have the same flat index, so no key lookup is needed.
        const flat_idx = built.length
        let row = previous[flat_idx]
        if (
          !row ||
          row.option !== option ||
          !Object.is(row.render_key, render_key) ||
          row.group !== group
        )
          row = { kind: `option`, option, flat_idx, render_key, group }
        built.push(row)
        rows.push(row)
      }
    }
    previous = built
    return rows
  }
}

// Both option controls use fixed-height rows, including their group headers. happy-dom
// and SSR report clientHeight 0, so an unmeasured list assumes a 400px viewport.
export function option_window(
  config: OptionListProps[`virtual_list`],
  scroll: number,
  client_height: number,
  count: number,
) {
  if (!config || !count) return null
  const { item_height = 30, overscan = 10 } = typeof config === `object` ? config : {}
  const viewport = client_height || 400
  return {
    ...virtual_window({ scroll, viewport, count, item_size: item_height, overscan }),
    item_height,
    viewport,
    // rendered rows are pinned to this so spacer math matches the real layout
    row_height: `${item_height}px`,
  }
}

// Row index of the option at flat_idx, or -1. Headers only shift rows forward, so flat lists
// hit on the first read.
export function option_row_index(rows: OptionRow<Option>[], flat_idx: number): number {
  for (let row_idx = flat_idx; row_idx < rows.length; row_idx++) {
    const row = rows[row_idx]
    if (row.kind === `option` && row.flat_idx === flat_idx) return row_idx
  }
  return -1
}

// True when the option at flat_idx has a row and, in a virtual list, sits inside the window
export const option_row_mounted = (
  rows: OptionRow<Option>[],
  flat_idx: number | null,
  window: ReturnType<typeof option_window>,
): boolean => {
  const row_idx = flat_idx === null ? -1 : option_row_index(rows, flat_idx)
  return row_idx >= 0 && (!window || (row_idx >= window.start && row_idx < window.end))
}

// Scroll to mount the active row, or reset to the top when a search clears it.
// Sync state directly too: assigning scrollTop doesn't fire a synchronous scroll event.
export function reveal_option_row(
  list: HTMLElement | null | undefined,
  rows: OptionRow<Option>[],
  flat_idx: number | null,
  window: ReturnType<typeof option_window>,
  scroll: number,
): number {
  const row_idx = window && flat_idx !== null ? option_row_index(rows, flat_idx) : -1
  const top =
    window && row_idx >= 0
      ? reveal_scroll(
          row_idx * window.item_height,
          window.item_height,
          window.viewport,
          scroll,
        )
      : 0
  if (list && top !== scroll) list.scrollTop = top
  return top
}

// The optional trailing row is used by controls that can create a new option.
export function next_option_index(
  options: Option[],
  active: number | null,
  direction: 1 | -1,
  extra_row = false,
): number | null {
  const count = options.length + Number(extra_row)
  const start = active ?? (direction === 1 ? -1 : 0)
  for (let offset = 1; offset <= count; offset++) {
    const index = (start + direction * offset + count) % count
    if (index === options.length || !option_disabled(options[index])) return index
  }
  return null
}

export const is_integer_at_least = (
  candidate: unknown,
  minimum: number,
): candidate is number =>
  typeof candidate === `number` && Number.isInteger(candidate) && candidate >= minimum

// Shared controls reject invalid windows and pagination before deriving rows or fetching.
export function validate_option_list_config(
  {
    max_options,
    load_options,
    virtual_list,
    sticky_group_headers,
    has_grouped_options,
  }: Pick<
    OptionListProps,
    `max_options` | `load_options` | `virtual_list` | `sticky_group_headers`
  > & { has_grouped_options: boolean },
  component = `OptionList`,
): void {
  const { batch_size, debounce_ms }: Partial<LoadOptionsConfig> =
    load_options && typeof load_options === `object` ? load_options : {}
  const { item_height, overscan } = typeof virtual_list === `object` ? virtual_list : {}
  const problem = [
    max_options != null &&
      !is_integer_at_least(max_options, 0) &&
      `max_options must be null, undefined, or a non-negative integer, got ${max_options}`,
    batch_size !== undefined &&
      !is_integer_at_least(batch_size, 1) &&
      `load_options.batch_size must be a positive integer, got ${batch_size}`,
    debounce_ms !== undefined &&
      (!Number.isFinite(debounce_ms) || debounce_ms < 0) &&
      `load_options.debounce_ms must be finite and non-negative, got ${debounce_ms}`,
    item_height !== undefined &&
      (!Number.isFinite(item_height) || item_height <= 0) &&
      `virtual_list.item_height must be positive, got ${item_height}`,
    overscan !== undefined &&
      !is_integer_at_least(overscan, 0) &&
      `virtual_list.overscan must be a non-negative integer, got ${overscan}`,
    virtual_list &&
      sticky_group_headers &&
      has_grouped_options &&
      `virtual_list cannot be combined with sticky_group_headers for grouped options`,
  ].find((check) => typeof check === `string`)
  if (problem) throw new TypeError(`${component}: ${problem}`)
}
