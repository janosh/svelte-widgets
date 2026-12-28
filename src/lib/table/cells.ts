// Cell semantics shared by DataTable (data.ts), the sortable attachment and filters (filter.ts):
// what is missing, how text reads as a number or date, and how sort keys compare
import { DECIMAL_SRC } from '../utils.ts'
import type { SortDir } from './data-table.ts'

// Display placeholders for a missing value, matched exactly on trimmed text: `Na`, `NA` and an
// ASCII `-` stay values. Hosts with their own add or delete entries before rendering
// (`MISSING_PLACEHOLDERS.add('--')`); tables don't re-read cells when the set changes.
export const MISSING_PLACEHOLDERS = new Set([`n/a`, `N/A`, `NaN`, `nan`, `NAN`, `–`, `—`])

// A trimmed sort key (a data-sort-value or visible text), or null when it marks a missing cell:
// blank or a placeholder
export const present_key = (text: string): string | null =>
  text && !MISSING_PLACEHOLDERS.has(text) ? text : null

// null, undefined, NaN and invalid dates
export const is_absent = (val: unknown): boolean =>
  val == null ||
  (typeof val === `number` && Number.isNaN(val)) ||
  (val instanceof Date && Number.isNaN(val.getTime()))

// ±Infinity from trimmed text: `Infinity`, `inf`/`Inf` (Python, Julia) or `∞`, optionally signed,
// else null. `INF` stays text: it is as likely a code or label as a number.
const INFINITY_RE = /^[-+−]?(?:Infinity|inf|Inf|∞)$/
export const parse_infinity = (text: string): number | null => {
  if (!INFINITY_RE.test(text)) return null
  return text.startsWith(`-`) || text.startsWith(`−`) ? -Infinity : Infinity
}

// A decimal number, optionally followed by an uncertainty ("1.23 ± 0.05", "2.890(8)")
const NUMERIC_WITH_ERROR_RE = new RegExp(
  String.raw`^\s*(?<numeric>${DECIMAL_SRC})\s*(?:(?:±|\+[-−]|\().*)?$`,
  `s`,
)
// A number with a unit or other suffix ("1.5 eV", "-3 GPa"), not a version, IP, thousands
// separator (suffix starting `.`/`,`) or radix prefix (0x1f), which keep the text order
const LEADING_NUMBER_RE = new RegExp(
  String.raw`^\s*(?![-+−]?0[xXbBoO])(?<numeric>${DECIMAL_SRC})\s*[^\d\s.,]`,
)

// Finite reading of a regex's `numeric` group in plain text, else null
const match_number = (regex: RegExp, text: string): number | null => {
  const numeric_str = regex.exec(text)?.groups?.numeric
  const num = numeric_str === undefined ? NaN : Number(numeric_str.replaceAll(`−`, `-`))
  return Number.isFinite(num) ? num : null
}

// A decimal (minus uncertainty) or ±Infinity (`inf`, `∞`) in key text, else null
export const read_number = (text: string): number | null =>
  match_number(NUMERIC_WITH_ERROR_RE, text) ?? parse_infinity(text)

export const DATE_ONLY_RE = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/
const DATE_TIME_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

// Epoch ms of decoded, trimmed ISO date/time text, else null
export const parse_datetime_text = (clean: string): number | null => {
  if (!DATE_TIME_RE.test(clean)) return null
  const year = Number(clean.slice(0, 4))
  const month = Number(clean.slice(5, 7))
  const day = Number(clean.slice(8, 10))
  // Date constructors normalize impossible dates (February 30 becomes March 1) and the
  // multi-argument form maps years 00–99 to 1900–1999. Validate the calendar date explicitly.
  const calendar = new Date(0)
  calendar.setFullYear(year, month - 1, day)
  calendar.setHours(0, 0, 0, 0)
  if (
    calendar.getFullYear() !== year ||
    calendar.getMonth() !== month - 1 ||
    calendar.getDate() !== day
  )
    return null
  // Bare dates denote local midnight; Date.parse would interpret them as UTC.
  if (DATE_ONLY_RE.test(clean)) return calendar.getTime()
  const parsed = Date.parse(
    clean.replace(` `, `T`).replace(/\.(?<millis>\d{3})\d+/, `.$<millis>`),
  )
  return Number.isNaN(parsed) ? null : parsed
}

// null marks a missing cell. [number, text] keys are unit-suffixed numbers: they sort by the
// number (colors and filters still read these cells as text), since the collator compared
// digit runs as integers, so 1.5 eV sorted after 1.25 eV, -1 GPa before -3 GPa.
export type SortVal = string | number | [number, string] | null

// Sort key of present (non-null) key text: a number (minus uncertainty, ±Infinity), an ISO
// date/time's instant, a unit-suffixed number with its text, else the text
export const key_text_sort_val = (text: string): SortVal => {
  const num = read_number(text) ?? parse_datetime_text(text)
  if (num !== null) return num
  const leading = match_number(LEADING_NUMBER_RE, text)
  return leading === null ? text : [leading, text]
}

const sort_collator = new Intl.Collator(undefined, { numeric: true, sensitivity: `base` })

// Comparator over one criterion's sort keys: missing sort keys sink to the bottom and numbers
// sort before strings regardless of direction (`timeout` cells in a numeric column stay below
// its numbers), strings compare natural-order and case-insensitively. Unit-suffixed cells rank
// by their number, then their text, so ascending puts a bare number first among equal numbers
// (descending is the exact reversal). 0 lets the next criterion decide.
export function compare_sort_vals(
  sort_val1: SortVal,
  sort_val2: SortVal,
  dir: SortDir,
): number {
  // Equal cells (including two missing ones) let the next criterion break the tie.
  if (sort_val1 === sort_val2) return 0
  if (sort_val1 === null || sort_val2 === null) return sort_val1 === null ? 1 : -1
  const modifier = dir === `asc` ? 1 : -1
  const key1 = typeof sort_val1 === `object` ? sort_val1[0] : sort_val1
  const key2 = typeof sort_val2 === `object` ? sort_val2[0] : sort_val2
  if (typeof key1 === `string` && typeof key2 === `string`) {
    return sort_collator.compare(key1, key2) * modifier
  }
  // number<string is false both ways, breaking the comparator: numbers sort first
  if (typeof key1 !== typeof key2) return typeof key1 === `number` ? -1 : 1
  if (key1 !== key2) return key1 < key2 ? -modifier : modifier
  const text1 = typeof sort_val1 === `object` ? sort_val1[1] : ``
  const text2 = typeof sort_val2 === `object` ? sort_val2[1] : ``
  return sort_collator.compare(text1, text2) * modifier
}
