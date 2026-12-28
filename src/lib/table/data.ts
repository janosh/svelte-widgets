// Headless (DOM-free, unit-testable) row logic for DataTable: numeric cell reading,
// sorting, search/filter predicates and date-time parsing/formatting.
import {
  escape_html,
  HTML_ATTR_SRC,
  HTML_ENTITY_SRC,
  html_to_text,
  HTML_TAG_SRC,
} from '../utils.ts'
import { fuzzy_match } from '../match.ts'
import {
  compare_sort_vals,
  DATE_ONLY_RE,
  is_absent,
  key_text_sort_val,
  parse_datetime_text,
  present_key,
  read_number,
  type SortVal,
} from './cells.ts'
import type { CellReaders } from './filter.ts'
import type {
  CellVal,
  Column,
  DateTimeFormatMode,
  RowData,
  SortDir,
  TableSort,
  TimeUnit,
} from './data-table.ts'
import { DATA_TABLE_LABELS, type DataTableLabels } from './labels.ts'

const grapheme_segmenter = new Intl.Segmenter(`en`, { granularity: `grapheme` })

// Columns discovered from the first rows when the caller passes none
export const discover_columns = <Row extends object>(rows: Row[]): Column<Row>[] => {
  const seen = new Set<string>()
  for (const row of rows.slice(0, 50))
    for (const key of Object.keys(row))
      if (key !== `style` && key !== `class`) seen.add(key)
  return [...seen].map((key) => ({ id: key as Extract<keyof Row, string>, label: key }))
}

// Head and tail of a long cell string for a middle ellipsis, split on graphemes so combining
// marks and emoji aren't torn apart. Strings at or below MIDDLE_ELLIPSIS_MIN_LENGTH render whole.
export const MIDDLE_ELLIPSIS_MIN_LENGTH = 16
// A space at the split becomes a no-break space: the halves render as flex-item pseudo-elements,
// which trim edge spaces ("diatomic nonmetal" showed as "diatomicnonmetal"). Same lengths, so
// offsets into the text still line up.
export const middle_ellipsis_parts = (text: string): [string, string] => {
  // Printable ASCII already has one code unit per grapheme. Keep CRLF on the Unicode path.
  const offsets = /[^ -~]/u.test(text)
    ? Array.from(grapheme_segmenter.segment(text), ({ index }) => index)
    : undefined
  const length = offsets?.length ?? text.length
  const split = length - Math.min(8, Math.floor(length / 2))
  const offset = offsets ? (offsets[split] ?? text.length) : split
  const [start, end] = [text.slice(0, offset), text.slice(offset)]
  return [start.replace(/ $/, `\u00A0`), end.replace(/^ /, `\u00A0`)]
}

// A number's significant digits as text shows them: the mantissa's digits less leading and
// trailing zeros, so padding, grouping, sign, unit, percent and SI scaling all drop out
const sig_digits = (text: string) =>
  text
    .replace(/e.*/is, ``)
    .replaceAll(/\D/g, ``)
    .replaceAll(/^0+|0+$/g, ``)
// A number's full value for a tooltip when its formatted text dropped significant digits (0.956
// as `0.96`). Taken to 15 digits, so float noise (0.1 + 0.2) reads 0.3 and isn't news. None when
// the text keeps as many digits (3 as `3.00`, 12345 as `12,345`, 0.95 as `95%`, 1500 as `1.5k`) or
// isn't decimal digits to compare: hex/binary/octal types and non-Latin numerals (`٣`).
export const full_value_title = (val: number, text: string, format = ``) => {
  const full = String(Number(val.toPrecision(15)))
  if (/[boxX]$/.test(format) || /(?![0-9])\p{Decimal_Number}/u.test(text))
    return undefined
  return sig_digits(text).length < sig_digits(full).length ? full : undefined
}

const HTML_MARKUP_RE = new RegExp(`${HTML_TAG_SRC}|${HTML_ENTITY_SRC}`, `i`)
// Distinguish actual tags/entities from ordinary comparison and ampersand text so plain
// strings still receive middle ellipsis.
export const is_html_str = (val: unknown): val is string =>
  typeof val === `string` && HTML_MARKUP_RE.test(val)

// Start tags and their attribute text (end tags carry none). Comments match first, without
// a group, so commented-out markup is skipped as in HTML_TAG_SRC; outside quotes a tag stops
// at `<`, as there. Numbered: a named group costs an object per match.
const START_TAG_RE =
  // oxlint-disable-next-line prefer-named-capture-group
  /<!--(?:-?>|[^]*?(?:--!?>|$))|<[a-z][^\s/<>]*((?:[^<>"']|"[^"]*"|'[^']*')*)>/gi
const ATTR_RE = /* @__PURE__ */ new RegExp(HTML_ATTR_SRC, `g`)
const SORT_VALUE_HINT_RE = /sort-value/i

const visible_text = (html: string): string => html_to_text(html).trim()

// Visible text of a cell, as it renders, searches and copies: markup stripped and decoded,
// dates as ISO, objects as JSON, null/undefined/NaN/invalid dates ``. Placeholders such as
// `n/a` keep their text here; value_text reads them as missing.
export const cell_text = (val: CellVal): string => {
  if (is_absent(val)) return ``
  // a number's text has no markup or padding, so skip the decode (2x for numeric searches)
  if (typeof val === `number`) return String(val)
  if (val instanceof Date) return val.toISOString()
  if (typeof val === `object`) return JSON.stringify(val)
  return visible_text(String(val))
}

// A cell's trimmed data-sort-value: undefined without one, null for a blank or placeholder one
// (Number('') is 0, which would sort and color the cell as zero). Read as the sortable
// attachment reads it from the DOM: from the first element, in document order, whose start tag
// has it, by name in any case, never from text or another attribute's value; a bare one is blank.
const get_data_sort_value = (val: string): string | null | undefined => {
  // a substring scan skips the tokenizer for the many cells without one (filter panels 1.25x),
  // and for tags without one. exec loops: matchAll clones the regex per call (1.6x).
  if (!val.includes(`<`) || !SORT_VALUE_HINT_RE.test(val)) return undefined
  START_TAG_RE.lastIndex = 0
  let tag
  while ((tag = START_TAG_RE.exec(val))) {
    const attrs = tag[1]
    if (attrs === undefined || !SORT_VALUE_HINT_RE.test(attrs)) continue
    ATTR_RE.lastIndex = 0
    let attr
    while ((attr = ATTR_RE.exec(attrs))) {
      const [, name, double, single, unquoted = ``] = attr
      if (name?.toLowerCase() !== `data-sort-value`) continue
      const value = double ?? single ?? unquoted
      // entities decode as getAttribute decodes them: `&minus;3` is a number, `&mdash;` missing
      return present_key((value.includes(`&`) ? html_to_text(value) : value).trim())
    }
  }
  return undefined
}

// A string cell's key text: its data-sort-value when it has one, else its visible text decoded
// once. null marks a missing cell: a blank or placeholder data-sort-value (no fallback to the
// text), or no attribute and blank or placeholder text (`n/a`, `—`, a bare icon).
const sort_text = (val: string): string | null => {
  const sort_attr = get_data_sort_value(val)
  return sort_attr === undefined ? present_key(visible_text(val)) : sort_attr
}

// Whether a cell is missing, the one test sort, numeric detection, filters, summaries and data
// exports share: null, undefined, NaN, invalid dates, and strings whose key text is missing
// (blank, a placeholder such as `n/a` or `—`, or markup with a blank/placeholder or no
// data-sort-value and no text). A usable data-sort-value makes any cell a value.
export const is_missing = (val: CellVal): boolean =>
  typeof val === `string` ? sort_text(val) === null : is_absent(val)

// A cell's value as text, for filters and data exports: `` exactly when is_missing, else its
// visible text, falling back on its data-sort-value when it shows none (an icon). Follows
// sort_text's branches but decodes once: keep in sync (pinned by an it.each).
export const value_text = (val: CellVal): string => {
  if (typeof val !== `string`) return cell_text(val)
  const sort_attr = get_data_sort_value(val)
  if (sort_attr === null) return ``
  const text = visible_text(val)
  return sort_attr === undefined ? (present_key(text) ?? ``) : text || sort_attr
}

// The one numeric reading of a cell, shared by sorting, coloring, filters and summaries: an
// explicit data-sort-value wins, then the visible text minus uncertainty ("1.23 ± 0.05").
// ±Infinity count as numbers; colors, bars and summaries skip them.
export function parse_numeric_val(val: CellVal): number | null {
  if (typeof val === `number`) return Number.isNaN(val) ? null : val
  if (typeof val !== `string`) return null
  const text = sort_text(val)
  return text === null ? null : read_number(text)
}

// Sorts on the key text filters and data exports read: raw values sorted `<b>Mango</b>` under
// `<`, and booleans/objects broke the total order. A data-sort-value that isn't a number still
// overrides the visible text. ISO date/time text sorts by its instant: as text, `T09:00` and
// ` 10:00` or two UTC offsets ordered wrongly. null marks a missing cell (is_missing): as ``
// or `n/a` it rose above every number in a descending numeric column.
const get_sort_val = (val: CellVal): SortVal => {
  if (is_absent(val)) return null
  if (val instanceof Date) return val.getTime()
  // ±Infinity sort as numbers at the ends: as text "-Infinity" landed after every number
  if (typeof val === `number`) return val
  // booleans and objects: parse_numeric_val reads only numbers and strings
  if (typeof val !== `string`) return cell_text(val)
  const text = sort_text(val)
  return text === null ? null : key_text_sort_val(text)
}

// Each row's rank among a criterion's distinct sort keys, equal keys sharing one, so
// comparisons subtract ints (50k rows of 50 distinct strings: 37 -> 8 ms). Null when keys
// barely repeat or are numbers, which compare about as fast as ranks.
const rank_sort_vals = (vals: SortVal[], dir: SortDir): Int32Array | null => {
  if (vals.some((val) => typeof val === `number`)) return null
  const distinct = [...new Set(vals)]
  if (distinct.length * 2 > vals.length) return null
  distinct.sort((val_a, val_b) => compare_sort_vals(val_a, val_b, dir))
  const rank_of = new Map<SortVal, number>()
  let rank = 0
  let prev: SortVal = null
  for (const [idx, val] of distinct.entries()) {
    if (idx > 0 && compare_sort_vals(prev, val, dir) !== 0) rank = idx
    rank_of.set(val, rank)
    prev = val
  }
  const ranks = new Int32Array(vals.length)
  for (const [idx, val] of vals.entries()) ranks[idx] = rank_of.get(val) ?? 0
  return ranks
}

// Read later columns only on a tie, caching distinct cells for this sort alone so
// comparisons only index arrays and the next sort sees edits to objects and Dates.
export function sort_table_rows<Row extends RowData>(
  rows: Row[],
  sort: TableSort[],
): Row[] {
  const values = new Map<CellVal, SortVal>()
  const sort_value = (val: CellVal): SortVal => {
    if (typeof val === `number`) return get_sort_val(val)
    let parsed = values.get(val)
    if (parsed === undefined) values.set(val, (parsed = get_sort_val(val)))
    return parsed
  }
  const criteria = sort.map(({ column, dir }) => {
    let vals: SortVal[] | undefined
    let ranks: Int32Array | null
    return (left: number, right: number) => {
      if (!vals) {
        vals = rows.map((row) => sort_value(row[column]))
        ranks = rank_sort_vals(vals, dir)
      }
      return ranks
        ? (ranks[left] ?? NaN) - (ranks[right] ?? NaN)
        : compare_sort_vals(vals[left] ?? null, vals[right] ?? null, dir)
    }
  })
  const compare_all = (left: number, right: number) => {
    for (const compare of criteria) {
      const cmp = compare(left, right)
      if (cmp !== 0) return cmp
    }
    return 0
  }
  const order = rows.map((_, idx) => idx)
  order.sort(criteria.length === 1 ? criteria[0] : compare_all)
  return order.map((idx) => {
    const row = rows[idx]
    if (!row) throw new Error(`No row at index ${idx}`)
    return row
  })
}

// === Search and per-column filters ===

// Substring match of a lower-cased query, or with fuzzy also subsequence ("mdla" in "model a")
export const text_matches_query = (text: string, query: string, fuzzy = false): boolean =>
  text.includes(query) || (fuzzy && fuzzy_match(query, text))

// How filters (compile_filter and the column filter panel) read a cell: its value text, so every
// missing cell shares the `` checklist choice, and numbers through the same parse that sorting
// and coloring use, so "1.23 ± 0.05" filters as 1.23
export const cell_readers: CellReaders<CellVal> = {
  to_text: value_text,
  to_number: parse_numeric_val,
}

// === Date/time columns ===

type DateTimeColumnKind = `date` | `time` | `datetime`
export const DATETIME_MODES_BY_KIND: Record<DateTimeColumnKind, DateTimeFormatMode[]> = {
  date: [`date`, `relative`],
  time: [`time`],
  datetime: [`date`, `time`, `datetime`, `iso`, `relative`],
}

// Epoch seconds (2001–2286) or milliseconds; anything else is not a timestamp
const normalize_timestamp = (val: number): number | null => {
  if (!Number.isFinite(val)) return null
  const abs = Math.abs(val)
  if (abs >= 1e12 && abs < 1e14) return val
  if (abs >= 1e9 && abs < 1e12) return val * 1000
  return null
}

// Epoch milliseconds for a cell, or null when it isn't a date. Numbers and numeric strings
// only count as timestamps in columns that declare a datetime format.
export const parse_datetime_val = (
  val: CellVal,
  col: Omit<Column, `cell`>,
): number | null => {
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.getTime()
  if (typeof val === `number`)
    return col.datetime_format ? normalize_timestamp(val) : null
  if (typeof val !== `string`) return null
  if (get_data_sort_value(val) === null) return null // marked missing, whatever its text
  const parsed_text = parse_datetime_text(visible_text(val))
  if (parsed_text !== null || !col.datetime_format) return parsed_text
  // a missing visible text (no data-sort-value) reads Number(null), 0: no timestamp
  return normalize_timestamp(Number(sort_text(val)))
}

// A column's date/time kind from its config, else a sample: any value with a time of day
// makes it `datetime`, bare dates only `date`.
export function infer_datetime_kind(
  col: Omit<Column, `cell`>,
  sample: CellVal[],
): DateTimeColumnKind | null {
  const mode = col.datetime_format
  if (mode) return mode === `date` || mode === `time` ? mode : `datetime`
  let has_date_value = false
  for (const val of sample) {
    if (parse_datetime_val(val, col) === null) continue
    if (typeof val === `string` && DATE_ONLY_RE.test(visible_text(val)))
      has_date_value = true
    else return `datetime`
  }
  return has_date_value ? `date` : null
}

const pad2 = (val: number) => String(val).padStart(2, `0`)

// Up to three leading non-zero units, minute granularity, as `relative_time` text
// ("2h 5m ago"). Months cap at 11: twelve 30-day months are 360 days, so 360-364 days read
// 12mo short of a year.
const TIME_UNITS = [
  [`y`, 365 * 24 * 60],
  [`mo`, 30 * 24 * 60],
  [`w`, 7 * 24 * 60],
  [`d`, 24 * 60],
  [`h`, 60],
  [`m`, 1],
] as const
function format_since(
  timestamp: number,
  now_ms: number,
  relative_time: DataTableLabels[`relative_time`],
): string {
  const diff = now_ms - timestamp
  let remaining_minutes = Math.floor(Math.abs(diff) / 60_000)
  const parts: [number, TimeUnit][] = []
  for (const [unit, minutes_per_unit] of TIME_UNITS) {
    const value = Math.min(
      Math.floor(remaining_minutes / minutes_per_unit),
      unit === `mo` ? 11 : Infinity,
    )
    // the minutes term only fills in when no coarser unit rendered, so no trailing 0m
    if (value > 0 || (unit === `m` && parts.length === 0)) parts.push([value, unit])
    remaining_minutes -= value * minutes_per_unit
    if (parts.length >= 3) break
  }
  return relative_time(parts, diff < 0)
}

// Local-time rendering of an epoch timestamp in the given mode. Not toISOString() for the
// date/time modes, which would shift to UTC.
export function format_datetime(
  timestamp: number,
  mode: DateTimeFormatMode,
  now_ms = Date.now(),
  relative_time = DATA_TABLE_LABELS.relative_time,
): string {
  if (mode === `relative`) return format_since(timestamp, now_ms, relative_time)
  const stamp = new Date(timestamp)
  if (mode === `iso`) return stamp.toISOString()
  const date = `${stamp.getFullYear()}-${pad2(stamp.getMonth() + 1)}-${pad2(stamp.getDate())}`
  const time = `${pad2(stamp.getHours())}:${pad2(stamp.getMinutes())}`
  return mode === `date` ? date : mode === `time` ? time : `${date} ${time}`
}

// DataTable's default render_html: the markup's visible text, escaped. Safe for {@html}
// without a sanitizer, at the cost of dropping formatting.
export const escape_markup = (html: string): string => escape_html(html_to_text(html))
