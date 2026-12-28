// Headless per-column filtering: compiling a filter into a cell test, picking the control a
// column's filter panel shows, and the edits that panel makes. Hosts with their own cell
// semantics (markup, units, uncertainties, placeholders) pass `to_text` / `to_number` readers.
import { DECIMAL_SRC } from '../utils.ts'
import { is_absent, MISSING_PLACEHOLDERS, parse_infinity } from './cells.ts'
import type { ColumnFilterValue, FilterKind, FilterPanel } from './types.ts'

// Typed by the host's cell value, so readers written for that type plug in directly
export type CellReaders<Val = unknown> = {
  // plain text for category and substring filters: `` for a missing cell, so all missing
  // cells share the `` checklist choice
  to_text?: (val: Val) => string
  // number (±Infinity included) for range filters, else null
  to_number?: (val: Val) => number | null
}

const DECIMAL_RE = new RegExp(`^${DECIMAL_SRC}$`)

// Number other than NaN, decimal literal ("−3" with a Unicode minus too) or ±Infinity text
// (`inf`, `∞`), else null. Same syntax (DECIMAL_SRC) as data.ts's cell reading, so a bound
// parses like the cells it filters.
const default_to_number = (val: unknown): number | null => {
  if (typeof val === `number`) return Number.isNaN(val) ? null : val
  if (typeof val !== `string`) return null
  const text = val.trim()
  if (!DECIMAL_RE.test(text)) return parse_infinity(text)
  const num = Number(text.replaceAll(`−`, `-`))
  return Number.isFinite(num) ? num : null // `1e400` overflows to Infinity: not a reading
}

// `` for missing cells: null, undefined, NaN, invalid dates, blank text and placeholders
const default_to_text = (val: unknown): string => {
  if (typeof val === `string`) {
    const text = val.trim()
    return MISSING_PLACEHOLDERS.has(text) ? `` : text
  }
  if (is_absent(val)) return ``
  if (typeof val === `number` || typeof val === `boolean` || typeof val === `bigint`)
    return String(val)
  if (val instanceof Date) return val.toISOString()
  if (typeof val === `object`) return JSON.stringify(val)
  return `` // symbols and functions have no cell text
}

// One cell test per filter, built once so per-row checks do no setup: a Set for category
// allow-lists, a pre-lowercased needle for substrings
export const compile_filter = <Val>(
  filter: ColumnFilterValue,
  { to_text = default_to_text, to_number = default_to_number }: CellReaders<Val> = {},
): ((val: Val) => boolean) => {
  if (filter.kind === `numeric`) {
    const { min, max } = filter
    return (val) => {
      const num = to_number(val)
      return num !== null && (min == null || num >= min) && (max == null || num <= max)
    }
  }
  if (filter.kind === `category`) {
    const allowed = new Set(filter.values)
    return (val) => allowed.has(to_text(val))
  }
  const needle = filter.text.trim().toLowerCase()
  if (!needle) return () => true
  return (val) => to_text(val).toLowerCase().includes(needle)
}

// Above this many distinct values an auto-detected column gets a substring box instead of a
// checklist
export const CATEGORY_LIMIT = 40
const natural_order = new Intl.Collator(undefined, { numeric: true })
// Checklist order: numbers by value (the collator reads `-` as punctuation and orders 0.25
// after 0.5), ahead of other text in natural order, which keeps the order total, and the
// missing-cell choice `` last
const sort_choices = (texts: Iterable<string>): string[] =>
  [...texts]
    .map((text) => ({ text, num: default_to_number(text) }))
    .toSorted((opt_a, opt_b) => {
      if (!opt_a.text || !opt_b.text) return opt_a.text ? -1 : 1
      // equal infinities (`inf`, `Infinity`) subtract to NaN, so their text decides
      if (opt_a.num !== null && opt_b.num !== null)
        return opt_a.num - opt_b.num || natural_order.compare(opt_a.text, opt_b.text)
      if (opt_a.num !== null || opt_b.num !== null) return opt_a.num === null ? 1 : -1
      return natural_order.compare(opt_a.text, opt_b.text)
    })
    .map(({ text }) => text)

export type FilterPanelOptions<Val = unknown> = CellReaders<Val> & {
  // `auto` picks numeric, then category, then text from the values
  kind?: FilterKind | `auto`
  // whether the column holds numbers; detected from the values when omitted
  numeric?: boolean
  // distinct-value cap for auto-detected checklists; explicit `category` columns are uncapped
  category_limit?: number
}

// Control kind, checklist choices and numeric extent for one column's filter panel. Pass
// unfiltered values so a filter never hides the choices or range needed to widen it.
export function filter_panel<Val>(
  values: Iterable<Val>,
  {
    kind = `auto`,
    numeric,
    to_text = default_to_text,
    to_number = default_to_number,
    category_limit = CATEGORY_LIMIT,
  }: FilterPanelOptions<Val> = {},
): FilterPanel {
  const seen = new Set<string>()
  let [min, max, all_numeric, overflow] = [Infinity, -Infinity, true, false]
  for (const val of values) {
    const num = to_number(val)
    // ±Infinity are numbers but would stretch the range inputs' placeholders to ∞
    if (num !== null && Number.isFinite(num))
      [min, max] = [Math.min(min, num), Math.max(max, num)]
    // past the cap only a text cell can still settle numeric detection
    if (overflow && (num !== null || !all_numeric)) continue
    const text = to_text(val)
    // missing cells are gaps in a numeric column, not text (they list as the `` choice)
    if (num === null && text !== ``) all_numeric = false
    // past the cap the panel is a text box, so choices stop being collected
    if (overflow) continue
    seen.add(text)
    // the missing-cell choice doesn't count toward the cap
    overflow = kind !== `category` && seen.size - Number(seen.has(``)) > category_limit
  }
  const choices = overflow ? [] : sort_choices(seen)
  const extent = min <= max ? { min, max } : undefined
  const is_numeric = numeric ?? (extent !== undefined && all_numeric)
  // a column of only missing cells has nothing to pick from
  const detected = is_numeric ? `numeric` : choices.some(Boolean) ? `category` : `text`
  return { kind: kind === `auto` ? detected : kind, choices, extent }
}

// A numeric filter with neither bound, or a category filter allowing everything, is the same
// as no filter: both collapse to undefined so an active-filter indicator stays honest.
export function with_numeric_bound(
  current: ColumnFilterValue | undefined,
  bound: `min` | `max`,
  raw: string,
): ColumnFilterValue | undefined {
  const base = current?.kind === `numeric` ? current : { kind: `numeric` as const }
  const next = { ...base, [bound]: default_to_number(raw) ?? undefined }
  return next.min == null && next.max == null ? undefined : next
}

export function with_category_toggled(
  current: ColumnFilterValue | undefined,
  value: string,
  choices: readonly string[],
): ColumnFilterValue | undefined {
  const allowed = new Set(current?.kind === `category` ? current.values : choices)
  if (!allowed.delete(value)) allowed.add(value)
  // Values no row holds any more drop out, else they'd keep an allow-everything filter active
  const next = choices.filter((choice) => allowed.has(choice))
  return next.length === choices.length ? undefined : { kind: `category`, values: next }
}

// Rows passing every filter, with filters keyed by the row property they test
export const filter_rows = <Val, Row extends Record<string, Val>>(
  rows: readonly Row[],
  filters: Readonly<Record<string, ColumnFilterValue | undefined>>,
  { to_text = default_to_text, to_number = default_to_number }: CellReaders<Val> = {},
): Row[] => {
  // a row may lack the key, which readers written for Val needn't expect
  const readers: CellReaders<Val | undefined> = {
    to_text: (val) => (val === undefined ? `` : to_text(val)),
    to_number: (val) => (val === undefined ? null : to_number(val)),
  }
  const tests = Object.entries(filters).flatMap(([key, filter]) =>
    filter ? [{ key, test: compile_filter(filter, readers) }] : [],
  )
  return rows.filter((row) => tests.every(({ key, test }) => test(row[key])))
}
