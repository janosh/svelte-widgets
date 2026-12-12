import type { JsonTreeLabels } from '../labels'
import { build_path, parse_path } from './path'
import type { DiffEntry, JsonTreeContext, JsonValueType } from './types'

type JsonChild = { key: string | number; value: unknown }
type NodeKey = JsonChild[`key`] | null
// the words in collapsed previews, from JsonTree's merged labels
type PreviewLabels = Pick<JsonTreeLabels, `n_keys` | `anonymous_function`>

// Circular-safe JSON.stringify that keeps Maps, Sets, Errors and RegExps readable instead of
// emitting `{}` for them at any depth
function safe_stringify(val: unknown): string | undefined {
  // Objects JSON.stringify is currently inside, each paired with the value it replaced
  const ancestors: { holder: object; source: object }[] = []
  return JSON.stringify(
    val,
    function (this: object, _key: string, inner: unknown) {
      if (typeof inner === `bigint`) return `${inner}n`
      if (typeof inner === `symbol`) return inner.toString()
      if (typeof inner === `function`) return `[Function: ${inner.name || `anonymous`}]`
      if (typeof inner !== `object` || inner === null) return inner
      while (ancestors.length && ancestors.at(-1)?.holder !== this) ancestors.pop()
      if (ancestors.some(({ source }) => source === inner)) return `[Circular]`
      const type = get_value_type(inner)
      const replaced =
        type === `map` || type === `set`
          ? Array.from(inner as Iterable<unknown>)
          : (format_special_value(inner, type) ?? inner)
      if (typeof replaced === `object`)
        ancestors.push({ holder: replaced, source: inner })
      return replaced
    },
    2,
  )
}

export function get_value_type(value: unknown): JsonValueType {
  if (value === null) return `null`
  const type = typeof value
  // string/number/boolean/symbol/bigint/function map directly to JsonValueType
  if (type !== `object`) return type

  if (Array.isArray(value)) return `array`
  if (value instanceof Date) return `date`
  if (value instanceof RegExp) return `regexp`
  if (value instanceof Map) return `map`
  if (value instanceof Set) return `set`
  if (value instanceof Error) return `error`
  return `object`
}

// Container types whose children render as nodes
const EXPANDABLE_TYPES = new Set<JsonValueType>([`object`, `array`, `map`, `set`])
export const is_expandable_type = (value_type: JsonValueType): boolean =>
  EXPANDABLE_TYPES.has(value_type)

export const is_expandable = (value: unknown): boolean =>
  is_expandable_type(get_value_type(value))

export function get_child_count(value: unknown): number {
  if (Array.isArray(value)) return value.length
  if (value instanceof Map || value instanceof Set) return value.size
  return child_keys(value, false)?.length ?? 0
}

export function child_keys(value: unknown, sort: boolean): string[] | undefined {
  if (get_value_type(value) !== `object`) return undefined
  const keys = Object.keys(value as object)
  if (sort) keys.sort()
  return keys
}

// Walkers consume children directly. A page materializes only its visible rows.
function for_each_child(
  value: unknown,
  keys: string[] | undefined,
  visit: (key: string | number, item: unknown) => void,
  limit = Infinity,
): void {
  if (keys) {
    const record = value as Record<string, unknown>
    for (let idx = 0; idx < keys.length && idx < limit; idx++)
      visit(keys[idx], record[keys[idx]])
  } else if (Array.isArray(value) || value instanceof Set || value instanceof Map) {
    // Sparse holes render as undefined. Map keys stay expandable through { key, value }.
    let idx = 0
    const map = value instanceof Map
    for (const item of value) {
      visit(idx++, map ? { key: item[0], value: item[1] } : item)
      if (idx >= limit) break
    }
  }
}

function indexed_values(value: unknown, limit = Infinity): unknown[] {
  if (Array.isArray(value)) return value
  const items: unknown[] = []
  for_each_child(value, undefined, (_, item) => items.push(item), limit)
  return items
}

export function get_children(
  value: unknown,
  sort_keys = false,
  limit = Infinity,
): JsonChild[] {
  const children: JsonChild[] = []
  const add = (key: string | number, item: unknown) => children.push({ key, value: item })
  if (limit >= 1)
    for_each_child(value, child_keys(value, sort_keys), add, Math.floor(limit))
  return children
}

const valid_index = (key: string | number, length: number): key is number =>
  typeof key === `number` && Number.isInteger(key) && key >= 0 && key < length

// Strip the verbatim root label before parsing: labels such as `data.json` can contain dots.
// Require a segment boundary so `data.json` does not strip a prefix from `data.jsonl`.
export function relative_path_segments(
  path: string,
  root_label?: string,
): (string | number)[] {
  if (!root_label || !path.startsWith(root_label)) return parse_path(path)
  const rest = path.slice(root_label.length)
  if (rest !== `` && !rest.startsWith(`.`) && !rest.startsWith(`[`))
    return parse_path(path)
  return parse_path(rest)
}

// Resolve a dot/bracket path (optionally prefixed by root_label) against root, boxed so a
// path holding undefined (a property set to it, a sparse-array hole) differs from a missing
// one (null)
function resolve_path(
  root: unknown,
  path: string,
  root_label?: string,
): { value: unknown } | null {
  let current = root
  for (const segment of relative_path_segments(path, root_label)) {
    const type = get_value_type(current)
    if (type === `object`) {
      if (!Object.hasOwn(current as object, segment)) return null
      current = (current as Record<string, unknown>)[segment]
      continue
    }
    if (type !== `array` && type !== `map` && type !== `set`) return null
    // by rendered child index: a sparse array's holes are children too
    if (!valid_index(segment, get_child_count(current))) return null
    current = indexed_values(current, segment + 1)[segment]
  }
  return { value: current }
}

export const get_value_at_path = (
  root: unknown,
  path: string,
  root_label?: string,
): unknown => resolve_path(root, path, root_label)?.value

export const has_path = (root: unknown, path: string, root_label?: string): boolean =>
  resolve_path(root, path, root_label) !== null

// Whether an expandable node renders collapsed: an explicit collapse, then an explicit
// expand, wins over the depth fold level, then the array/object size thresholds
export function is_folded(
  value: unknown,
  depth: number,
  { collapsed, expanded }: { collapsed: boolean; expanded: boolean },
  settings: Pick<
    JsonTreeContext[`settings`],
    `default_fold_level` | `auto_fold_arrays` | `auto_fold_objects`
  >,
): boolean {
  if (collapsed || expanded) return collapsed
  if (depth >= settings.default_fold_level) return true
  const type = get_value_type(value)
  if (type === `array`) return get_child_count(value) > settings.auto_fold_arrays
  if (type === `object`) return get_child_count(value) > settings.auto_fold_objects
  return false
}

// String form of a non-container value, or null for strings/functions/containers
function format_special_value(value: unknown, type: JsonValueType): string | null {
  if (type === `undefined`) return `undefined`
  if (type === `null`) return `null`
  if (type === `number` || type === `boolean`) return String(value)
  if (type === `bigint`) return `${value}n`
  if (type === `symbol`) return (value as symbol).toString()
  if (type === `date`) {
    const date = value as Date
    return Number.isNaN(date.getTime()) ? `Invalid Date` : date.toISOString()
  }
  if (type === `regexp`) return (value as RegExp).toString()
  if (type === `error`) return `${(value as Error).name}: ${(value as Error).message}`
  return null // not a special type
}

// Clipboard text for a value: strings verbatim, other leaves as displayed, containers as
// indented JSON
export function serialize_for_copy(value: unknown): string {
  const type = get_value_type(value)
  if (type === `string`) return value as string
  if (type === `function`) return (value as (...args: unknown[]) => unknown).toString()
  return format_special_value(value, type) ?? to_json(value)
}

// Valid JSON text for any value (a file export): cycles become "[Circular]", non-JSON leaves
// their display strings, and a bare undefined `null`
export const to_json = (value: unknown): string => safe_stringify(value) ?? `null`

// Inline preview of a collapsed node or leaf
export function format_preview(
  value: unknown,
  labels: PreviewLabels,
  max_length = 50,
): string {
  const type = get_value_type(value)
  if (type === `array`) return `Array(${(value as unknown[]).length})`
  if (type === `object`) return `{${labels.n_keys(Object.keys(value as object).length)}}`
  if (type === `map`) return `Map(${(value as Map<unknown, unknown>).size})`
  if (type === `set`) return `Set(${(value as Set<unknown>).size})`
  if (type === `string`) {
    const str = value as string
    return str.length > max_length ? `"${str.slice(0, max_length)}..."` : `"${str}"`
  }
  if (type === `function`)
    return `ƒ ${(value as (...args: unknown[]) => unknown).name || labels.anonymous_function}()`
  return format_special_value(value, type) ?? String(value)
}

// Case-insensitive match of query against a node's key or its displayed leaf text. Paths
// are not matched: every descendant of a matching key (and of the root label) would match.
export function node_matches_search(
  key: NodeKey,
  value: unknown,
  query: string,
  labels: PreviewLabels,
): boolean {
  if (!query) return false
  const lower_query = query.toLowerCase()
  if (key !== null && String(key).toLowerCase().includes(lower_query)) return true
  const type = get_value_type(value)
  if (is_expandable_type(type)) return false
  const text = type === `string` ? (value as string) : format_preview(value, labels)
  return text.toLowerCase().includes(lower_query)
}

// Depth-first pre-order walk in render order. Skip ancestors to terminate cycles while
// visiting shared objects at every path. visit returns false to stop descending.
function walk_tree(
  value: unknown,
  current_path: string,
  sort_keys: boolean,
  visit: (value: unknown, path: string, key: NodeKey, depth: number) => boolean,
): void {
  const seen = new Set<object>()
  const recurse = (val: unknown, path: string, key: NodeKey, depth: number) => {
    if (
      !visit(val, path, key, depth) ||
      val === null ||
      typeof val !== `object` ||
      seen.has(val)
    )
      return
    seen.add(val)
    for_each_child(val, child_keys(val, sort_keys), (child_key, child) =>
      recurse(child, build_path(path, child_key), child_key, depth + 1),
    )
    seen.delete(val)
  }
  recurse(value, current_path, null, 0)
}

// Collect all expandable paths (render order), starting at current_path when non-empty
export function collect_all_paths(
  value: unknown,
  current_path = ``,
  max_depth = Infinity,
): string[] {
  const paths: string[] = []
  walk_tree(value, current_path, false, (val, path, _key, depth) => {
    if (depth >= max_depth || !is_expandable(val)) return false
    if (path) paths.push(path)
    return true
  })
  return paths
}

// Paths whose key or leaf text contains query, in render order
export function find_matching_paths(
  value: unknown,
  query: string,
  labels: PreviewLabels,
  current_path = ``,
  sort_keys = false,
): string[] {
  const matches: string[] = []
  if (!query) return matches
  walk_tree(value, current_path, sort_keys, (val, path, key) => {
    if (node_matches_search(key, val, query, labels)) matches.push(path)
    return true
  })
  return matches
}

// Ancestor paths, outermost first: "users[0].name" -> ["users", "users[0]"]
export function get_ancestor_paths(path: string, root_label = ``): string[] {
  const segments = relative_path_segments(path, root_label)
  const ancestors: string[] = root_label && segments.length ? [root_label] : []
  let current = root_label
  for (const segment of segments.slice(0, -1)) {
    current = build_path(current, segment)
    ancestors.push(current)
  }
  return ancestors
}

// Leaf equality for change detection, edits and diffs: NaN equals NaN, Dates compare by
// timestamp (their strings omit milliseconds), other leaves (RegExps, Errors, symbols,
// functions) by string form. Distinct containers are unequal (compute_diff walks their children).
export function values_equal(val_a: unknown, val_b: unknown): boolean {
  if (val_a === val_b || (Number.isNaN(val_a) && Number.isNaN(val_b))) return true
  const type = get_value_type(val_a)
  if (type !== get_value_type(val_b) || is_expandable_type(type)) return false
  if (type === `date`)
    return Object.is((val_a as Date).getTime(), (val_b as Date).getTime())
  return String(val_a) === String(val_b)
}

// JSON number grammar: Number() also accepts `0x1F`, `+5` and `007`, silently turning hex
// codes and leading-zero IDs (zip codes) into different numbers
const JSON_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

// Typed value of an edited string: JSON numbers, booleans and null are detected, the rest
// stays text
export function parse_edited_value(text: string): unknown {
  const trimmed = text.trim()
  if (trimmed === `null`) return null
  if (trimmed === `true`) return true
  if (trimmed === `false`) return false
  const num = Number(trimmed)
  if (JSON_NUMBER_RE.test(trimmed) && Number.isFinite(num)) return num
  return text
}

// Replace an existing dot/bracket path, copying its ancestors and sharing untouched branches.
export function set_at_path(
  root: unknown,
  path_str: string,
  new_value: unknown,
  root_label?: string,
): unknown {
  const segments = relative_path_segments(path_str, root_label)
  const replace = (current: unknown, depth: number): unknown => {
    if (depth === segments.length) return new_value
    const container =
      current instanceof Map || current instanceof Set ? indexed_values(current) : current
    const key = segments[depth]
    const exists = Array.isArray(container)
      ? valid_index(key, container.length)
      : get_value_type(container) === `object` && Object.hasOwn(container as object, key)
    if (!exists)
      throw new Error(`Cannot edit missing path ${path_str} at segment ${String(key)}`)
    const record = container as Record<string | number, unknown>
    const copy = Array.isArray(container) ? container.slice() : { ...record }
    // Define an own property so literal __proto__ keys remain data.
    Object.defineProperty(copy, key, {
      value: replace(record[key], depth + 1),
      enumerable: true,
      configurable: true,
      writable: true,
    })
    if (current instanceof Map)
      return new Map(
        (copy as unknown[]).map((entry) => {
          if (
            !entry ||
            typeof entry !== `object` ||
            !(`key` in entry && `value` in entry)
          )
            throw new Error(`Map entry at ${path_str} must contain key and value`)
          return [entry.key, entry.value]
        }),
      )
    if (current instanceof Set) return new Set(copy as unknown[])
    return copy
  }
  return replace(root, 0)
}

const URL_RE = /^https?:\/\/\S+$/

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const FUNC_COLOR_RE = /^(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^)]*\)$/i

export const is_url = (str: string): boolean => URL_RE.test(str.trim())

// Swatch-worthy CSS color; semicolons are rejected so the value can't inject declarations
export function is_css_color(str: string): boolean {
  const trimmed = str.trim()
  if (trimmed.includes(`;`)) return false
  return HEX_COLOR_RE.test(trimmed) || FUNC_COLOR_RE.test(trimmed)
}

// Rough serialized byte size; subtrees past max_depth count a flat 10 so large trees stay cheap
export function estimate_byte_size(
  value: unknown,
  max_depth = 4,
  current_depth = 0,
): number {
  if (current_depth >= max_depth) return 10
  const type = get_value_type(value)
  if (type === `null`) return 4
  if (type === `undefined`) return 9
  if (type === `boolean`) return value ? 4 : 5
  if (type === `number` || type === `bigint`) return String(value).length
  if (type === `string`) return (value as string).length + 2
  if (type === `function`) return 20
  if (type === `date`) return 24
  if (type === `symbol` || type === `regexp` || type === `error`)
    return String(format_special_value(value, type)).length
  // Collections: 2 bracket bytes plus each child with a per-entry overhead (object keys
  // `"key": `, Map keys a flat 10, array/Set separators 1)
  const child_size = (val: unknown) =>
    estimate_byte_size(val, max_depth, current_depth + 1)
  let size = 2
  if (type === `object`) {
    const record = value as Record<string, unknown>
    for (const key of Object.keys(record))
      size += key.length + 4 + child_size(record[key])
  } else if (type === `map`) {
    for (const val of (value as Map<unknown, unknown>).values())
      size += child_size(val) + 10
  } else for (const val of value as Iterable<unknown>) size += child_size(val) + 1
  return size
}

// A child removed between compare_value and value, rendered struck through under its parent
export interface GhostEntry {
  key: string | number
  value: unknown
  path: string
}

// parent path -> removed children, so an expanded node reads its ghosts in O(1)
export function build_ghost_map(
  diff_map: Map<string, DiffEntry>,
  root_label = ``,
): Map<string, GhostEntry[]> {
  const ghost_map = new Map<string, GhostEntry[]>()
  for (const [diff_path, entry] of diff_map) {
    if (entry.status !== `removed`) continue
    const segments = relative_path_segments(diff_path, root_label)
    if (segments.length === 0) continue
    const parent_path = segments.slice(0, -1).reduce<string>(build_path, root_label)
    const key = segments[segments.length - 1]
    const ghosts = ghost_map.get(parent_path) ?? []
    ghosts.push({ key, value: entry.old_value, path: diff_path })
    ghost_map.set(parent_path, ghosts)
  }
  return ghost_map
}

// A sparse array slot holds undefined. A key absent on one side of the diff is distinct.
const absent = Symbol(`absent`)

// path -> DiffEntry for every path that differs between old_val and new_val
export function compute_diff(
  old_val: unknown,
  new_val: unknown,
  current_path = ``,
  result = new Map<string, DiffEntry>(),
  seen = new WeakMap<object, WeakSet<object>>(),
): Map<string, DiffEntry> {
  if (Object.is(old_val, new_val)) return result
  const old_type = get_value_type(old_val)
  const new_type = get_value_type(new_val)
  if (old_type !== new_type || !is_expandable_type(old_type)) {
    if (!values_equal(old_val, new_val))
      result.set(current_path, {
        status: `changed`,
        path: current_path,
        old_value: old_val,
        new_value: new_val,
      })
    return result
  }

  const compared = seen.get(old_val as object) ?? new WeakSet<object>()
  if (compared.has(new_val as object)) return result // cyclic pair
  compared.add(new_val as object)
  seen.set(old_val as object, compared)

  const compare = (key: string | number, before: unknown, after: unknown) => {
    if (Object.is(before, after)) return
    const path = build_path(current_path, key)
    if (before === absent) result.set(path, { status: `added`, path, new_value: after })
    else if (after === absent)
      result.set(path, { status: `removed`, path, old_value: before })
    else compute_diff(before, after, path, result, seen)
  }
  if (old_type === `object`) {
    const before = old_val as Record<string, unknown>
    const after = new_val as Record<string, unknown>
    const new_keys = new Set(Object.keys(after))
    for (const key of Object.keys(before))
      compare(key, before[key], new_keys.delete(key) ? after[key] : absent)
    for (const key of new_keys) compare(key, absent, after[key])
  } else {
    const before = indexed_values(old_val)
    const after = indexed_values(new_val)
    const length = Math.max(before.length, after.length)
    for (let idx = 0; idx < length; idx++)
      compare(
        idx,
        idx < before.length ? before[idx] : absent,
        idx < after.length ? after[idx] : absent,
      )
  }
  compared.delete(new_val as object)
  return result
}
