import type {
  GroupedOptions,
  LoadOptionsConfig,
  Option,
  OptionListProps,
} from '../types.ts'
import { create_term_matcher } from '../match.ts'
import { get_label, has_group, is_object } from '../utils.ts'
import { virtual_window } from '../virtual.ts'

export const option_disabled = (option: Option): boolean =>
  Boolean(is_object(option) && option.disabled)

// Match Map and Set membership, including NaN and signed zero.
export const same_value_zero = (left: unknown, right: unknown): boolean =>
  left === right || (Number.isNaN(left) && Number.isNaN(right))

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

// MultiSelect can only restore active state by key if exactly one enabled row matches.
export function unique_enabled_index<T extends Option>(
  items: T[],
  key: (item: T) => unknown,
  active_key: unknown,
) {
  let found = -1
  for (const [idx, item] of items.entries()) {
    if (!same_value_zero(key(item), active_key) || option_disabled(item)) continue
    if (found !== -1) return -1
    found = idx
  }
  return found
}

export function group_options<T extends Option>(
  options: T[],
  {
    collapsed_groups,
    group_sort_order: sort,
    ungrouped_position,
  }: Required<
    Pick<OptionListProps, `collapsed_groups` | `group_sort_order` | `ungrouped_position`>
  >,
): GroupedOptions<T>[] {
  const ungrouped_order = ungrouped_position === `first` ? -1 : 1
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
      collapsed: group !== null && collapsed_groups.has(group),
    }))
}

export const group_id = (base_id: string, group: string | null) =>
  group === null ? undefined : `${base_id}-group-${encodeURIComponent(group)}`

// Named groups in display order, or only the collapsed ones.
export const group_names = (groups: GroupedOptions[], collapsed_only = false): string[] =>
  groups.flatMap(({ group, collapsed }) =>
    group !== null && (collapsed || !collapsed_only) ? [group] : [],
  )

export type OptionLimits = Pick<OptionListProps, `collapsible_groups` | `max_options`>

// Keyboard order, excluding collapsed groups and options beyond the render limit.
export function navigable_options<T extends Option>(
  groups: GroupedOptions<T>[],
  { collapsible_groups, max_options }: OptionLimits,
): T[] {
  const visible: T[] = []
  for (const { options, collapsed } of groups) {
    if (collapsible_groups && collapsed) continue
    if (groups.length === 1 && max_options == null) return options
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

// Keys for a keyed {#each}. Repeats (options=['a', 'a']) would crash Svelte with
// each_key_duplicate, so all but the first render under symbols, which cannot collide with a
// real key and are cached to stay stable across passes. Call once per pass over the items.
export const create_render_keys = () => {
  const repeat_keys = new Map<unknown, symbol[]>()
  return () => {
    const counts = new Map<unknown, number>()
    return (key: unknown): unknown => {
      const n_repeats = counts.get(key) ?? 0
      counts.set(key, n_repeats + 1)
      // Svelte checks key stability with ===, which fails even for the same NaN.
      if (n_repeats === 0 && !Number.isNaN(key)) return key
      const symbols = repeat_keys.get(key) ?? []
      repeat_keys.set(key, symbols)
      return (symbols[n_repeats] ??= Symbol(`repeat-${n_repeats}`))
    }
  }
}

// Each control owns its header keys; symbols cannot collide with option keys. Option rows
// unchanged since the last build are reused, so appending or filtering re-renders only rows
// whose option or position changed.
export function create_option_rows<T extends Option>() {
  const start_pass = create_render_keys()
  const header_keys = new Map<string, symbol>()
  let previous: OptionItemRow<T>[] = []
  return (
    groups: GroupedOptions<T>[],
    key: (option: T) => unknown,
    { collapsible_groups, max_options }: OptionLimits,
  ): OptionRow<T>[] => {
    const limit = max_options ?? Infinity
    const render_key_of = start_pass()
    const rows: OptionRow<T>[] = []
    const built: OptionItemRow<T>[] = []
    for (const { group, options, collapsed } of groups) {
      if (built.length >= limit) break
      const hidden = collapsed && collapsible_groups
      const selectable: T[] = []
      if (group !== null) {
        const render_key = header_keys.get(group) ?? Symbol(`sms-header-${group}`)
        header_keys.set(group, render_key)
        rows.push({ kind: `header`, group, options, collapsed, selectable, render_key })
      }
      for (const option of options) {
        if (built.length >= limit) break
        // Count hidden occurrences too, so collapsing a group cannot rekey later duplicates.
        const render_key = render_key_of(key(option))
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
    const option = options[index] // undefined on the extra row
    if (option === undefined || !option_disabled(option)) return index
  }
  return null
}

export const is_integer_at_least = (
  candidate: unknown,
  minimum: number,
): candidate is number =>
  typeof candidate === `number` && Number.isInteger(candidate) && candidate >= minimum

// Throws the first problem found; a check that passed leaves a non-string or an empty one
export const reject_config = (component: string, problems: readonly unknown[]): void => {
  const problem = problems.find(
    (check): check is string => typeof check === `string` && check !== ``,
  )
  if (problem) throw new TypeError(`${component}: ${problem}`)
}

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
  component: string,
): void {
  const { batch_size, debounce_ms }: Partial<LoadOptionsConfig> =
    load_options && typeof load_options === `object` ? load_options : {}
  const { item_height, overscan } = typeof virtual_list === `object` ? virtual_list : {}
  reject_config(component, [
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
  ])
}

// Safari also sends mousemove when rows scroll under a still pointer, which would pull the
// active option back to that row during keyboard navigation.
export const pointer_moved = ({ movementX, movementY }: MouseEvent): boolean =>
  movementX !== 0 || movementY !== 0
