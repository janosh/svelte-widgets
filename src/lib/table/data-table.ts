// Types and column statistics for DataTable. Everything here is DOM-free.
import type { Snippet } from 'svelte'
import type { ClassValue, HTMLAttributes } from 'svelte/elements'
import type { ExportProps } from '../export.ts'
import type { CmdSection, ElementProps } from '../types.ts'
import type { DataTableLabels } from './labels.ts'
import type { ColumnFilterValue } from './types.ts'

// Cell value types for table data
export type CellVal =
  | ClassValue
  | string
  | number
  | boolean
  | Date
  | undefined
  | null
  | Record<string, unknown>
  | Record<string, string | number | null | undefined | boolean>[]

// Row data for table entries
export type RowData = { style?: string; class?: ClassValue; [key: string]: CellVal }

export type DateTimeFormatMode = `date` | `time` | `datetime` | `iso` | `relative`
// units of `relative` date/time text, coarsest first: years, 30-day months, weeks, days, hours, minutes
export type TimeUnit = `y` | `mo` | `w` | `d` | `h` | `m`

// How a column's value domain (for data bars, and for hosts coloring cells) is derived:
// - minmax (default): the full data range, so the extremes anchor it
// - diverging: symmetric about zero, so equal magnitudes of either sign read alike
// - quantile: clipped to the 5th–95th percentile, so a lone outlier can't flatten the rest
export type DomainMode = `minmax` | `diverging` | `quantile`

// Which edge a column sticks to while the table scrolls sideways
export type PinSide = `left` | `right`

export type Column<Row extends object = RowData> = {
  // Stable identity for sorting, visibility, preferences and reordering.
  id: string
  // Header text; markup renders through the table's render_html.
  label: string
  // Row property to read; defaults to id. Header and group never determine data access.
  key?: Extract<keyof Row, string>
  cell?: CellSnippet<Row>
  // Columns sharing a group render under one spanning header row and can only be
  // drag-reordered within that group. The column picker also sections its list by it.
  group?: string
  description?: string
  // Tilt the header label this many degrees, in (0, 90], up from horizontal: it starts at the
  // column's center and rises to the right, so a long name no longer sets the width. The
  // header cell drops its background so neighboring labels show through it.
  label_angle?: number
  // Passed to the table's format_number for numeric cells
  format?: string
  // Render cells as dates/times in this mode; also makes bare numbers read as epoch timestamps
  datetime_format?: DateTimeFormatMode
  // Which end of the column wins: sets the first sort direction and the best cell
  better?: `higher` | `lower`
  normalize?: DomainMode
  // Columns sharing a tag get one merged domain, so their bars and colors compare directly
  domain_group?: string
  // `bar` draws an in-cell proportional bar; `both` keeps the host's cell color as well
  render_as?: `fill` | `bar` | `both`
  // Ring the column's best cell (needs `better` to know which end wins)
  highlight_best?: boolean
  // Per-column filter control shown in the header. `auto` picks numeric/category/text
  // from the data; false suppresses it for that column.
  filter?: `auto` | `numeric` | `text` | `category` | false
  // Stick to an edge while scrolling sideways. Users can re-pin from the header context menu
  // (stored as column_prefs[id].pinned).
  pin?: PinSide
  // false hides the column by default: the column picker can show it, and its Reset hides it
  // again. Without a bound hidden_columns, these columns are the hidden ones.
  visible?: boolean
  sortable?: boolean
  // Fixed bounds for drag and keyboard resizing (default 50 and 500 px)
  min_width?: number
  max_width?: number
  // When true, the column picker's checkbox is greyed out, so users can't toggle the column
  disabled?: boolean
  style?: string
  cell_style?: string
} & (
  | { id: Extract<keyof Row, string> }
  | { key: Extract<keyof Row, string> }
  | { cell: CellSnippet<Row> }
)

// Arguments passed to cell snippet renderers
export type CellSnippetArgs<Row extends object = RowData> = {
  row: Row
  col: Column<Row>
  val: CellVal
}
export type CellSnippet<Row extends object = RowData> = Snippet<[CellSnippetArgs<Row>]>

export type RowId = string | number

// For virtual tables refreshed frequently. Keep ids stable while the order holds and
// replace the source on each refresh. row_at(idx) must have row_key equal to ids[idx].
export interface IndexedRows<Row extends object> {
  ids: readonly RowId[]
  row_at: (idx: number) => Row
}

// Statistics a summary row can show. Each names a field of ColumnStats.
export type SummaryStat = `mean` | `median` | `min` | `max` | `count`

// Per-column user tuning, keyed by column ID, bound as one `column_prefs` prop so hosts can
// persist all of it (widths, pins, filters) as a single blob. Hosts may store their own
// fields beside these: the table copies unknown ones through untouched.
export type ColumnPrefs = {
  width?: number
  // null unpins a column its config pins
  pinned?: PinSide | null
  better?: `higher` | `lower`
  datetime_format?: DateTimeFormatMode
  filter?: ColumnFilterValue
}

// One sort key: a column id for DataTable's `sort`, a row property for sort_table_rows
export type SortDir = `asc` | `desc`
export type TableSort = { column: string; dir: SortDir }

// Sort hint configuration (string for simple text, object for full control)
export type SortHint =
  | string
  | {
      text: string
      position?: `top` | `bottom`
      permanent?: boolean
      style?: string
      class?: ClassValue
    }

// Pagination configuration (boolean to enable, object for full control)
export type Pagination =
  | boolean
  | {
      page_size?: number
      page_sizes?: number[]
      on_page_size_change?: (page_size: number) => void
    }

// Row virtualization. overscan: extra rows rendered past each viewport edge. min_window:
// minimum rows kept in the DOM, also the render count when the container size is unknown (SSR).
export type VirtualScroll = boolean | { overscan?: number; min_window?: number }

// Unset `virtual` turns on past this many data rows: there a 30-column table takes ~0.35 s to
// mount in Chromium with every cell rendered, ~60 ms virtualized at any row count. Counted in
// rows, not cells, since virtualization windows rows only (every column of a rendered row
// renders), so showing or hiding columns mustn't flip the rendering mode.
export const VIRTUAL_ROW_THRESHOLD = 500

// Search configuration (boolean to enable, object for full control).
// keys: row property names to match against; defaults to every column's data key (hidden
// columns included, row style/class and other fields not). fuzzy: also match query terms as
// in-order character subsequences (e.g. "mdla" matches "Model A").
export type Search =
  | boolean
  | { placeholder?: string; expanded?: boolean; keys?: string[]; fuzzy?: boolean }

// A cell's fill and the text color that reads on it; null leaves the table's own
export type CellColor = { bg: string | null; text: string | null }
export const NULL_CELL_COLOR: CellColor = { bg: null, text: null }

// Numeric summary of one column over the rows left after search and filters, shared by
// summary rows, best-cell rings, data bars and host coloring (DataTable's column_color).
export type ColumnStats = {
  min: number
  max: number
  // Smallest value above zero (a log scale's lower end), null when there is none
  min_positive: number | null
  q_lo: number // 5th percentile
  q_hi: number // 95th percentile
  mean: number
  median: number | null
  count: number
}

// What DataTable's column_color receives: the column's extrema and resolved domain
export type ColorStats = Pick<ColumnStats, `min` | `max` | `min_positive`> & {
  domain: [number, number]
}

// Value at sorted position `kth` by partial sorting (Hoare quickselect), in place
const quickselect = (values: Float64Array, kth: number): number => {
  let left = 0
  let right = values.length - 1
  while (left < right) {
    const pivot = values[(left + right) >>> 1] ?? NaN
    let scan_lo = left
    let scan_hi = right
    while (scan_lo <= scan_hi) {
      while ((values[scan_lo] ?? NaN) < pivot) scan_lo++
      while ((values[scan_hi] ?? NaN) > pivot) scan_hi--
      if (scan_lo <= scan_hi) {
        const low = values[scan_lo] ?? NaN
        values[scan_lo++] = values[scan_hi] ?? NaN
        values[scan_hi--] = low
      }
    }
    if (kth <= scan_hi) right = scan_hi
    else if (kth >= scan_lo) left = scan_lo
    else break
  }
  const selected = values[kth]
  if (selected === undefined)
    throw new RangeError(`No sorted position ${kth} in ${values.length} values`)
  return selected
}

// Linearly interpolated quantile of unsorted values. Partially sorts `values` in place.
function quantile_unordered(values: Float64Array, point_value: number): number {
  const idx = (values.length - 1) * point_value
  const lower = Math.floor(idx)
  const upper = Math.ceil(idx)
  const lo_val = quickselect(values, lower)
  if (upper === lower) return lo_val
  const hi_val = quickselect(values, upper)
  if (hi_val === lo_val) return lo_val // weighting equal values can round off them
  const frac = idx - lower
  // Weighting both ends avoids overflowing hi - lo. For midpoints, add before halving
  // to preserve subnormals when the sum is finite; otherwise keep the weighted form.
  const sum = lo_val + hi_val
  return frac === 0.5 && Number.isFinite(sum)
    ? sum / 2
    : lo_val * (1 - frac) + hi_val * frac
}

export function compute_column_stats(
  values: ArrayLike<number | null | undefined>,
  // Quantiles (up to six quickselect passes) only serve quantile domains and medians
  with_quantiles = true,
  // Positions in `values` to summarize (e.g. the rows left after filtering), read in place
  // instead of copying each column's subset out first. All of `values` when omitted.
  row_idxs?: ArrayLike<number>,
): ColumnStats | null {
  const n_vals = row_idxs ? row_idxs.length : values.length
  // Only quantiles need the values gathered, since quickselect reorders them in place
  const gathered = with_quantiles ? new Float64Array(n_vals) : null
  let count = 0
  let sum = 0
  let lowest = Infinity
  let highest = -Infinity
  let lowest_positive = Infinity
  // Inlined reads: a per-value helper closure made this loop ~2.5x slower
  for (let pos = 0; pos < n_vals; pos++) {
    const val = values[(row_idxs ? row_idxs[pos] : pos) ?? -1]
    if (typeof val !== `number` || !Number.isFinite(val)) continue
    if (gathered) gathered[count] = val
    count++
    sum += val
    if (val < lowest) lowest = val
    if (val > highest) highest = val
    if (val > 0 && val < lowest_positive) lowest_positive = val
  }
  if (count === 0) return null
  let mean = sum / count
  if (!Number.isFinite(mean)) {
    // Scale by a power of two to leave room for every term. Neumaier compensation
    // recovers small values between huge terms that later cancel.
    const scale = 2 ** Math.ceil(Math.log2(count))
    let correction = 0
    sum = 0
    for (let pos = 0; pos < n_vals; pos++) {
      const val = values[(row_idxs ? row_idxs[pos] : pos) ?? -1]
      if (typeof val !== `number` || !Number.isFinite(val)) continue
      const part = val / scale
      const next = sum + part
      correction +=
        Math.abs(sum) >= Math.abs(part) ? sum - next + part : part - next + sum
      sum = next
    }
    mean = Math.min(highest, Math.max(lowest, (sum + correction) / (count / scale)))
  }
  const nums = gathered?.subarray(0, count)
  return {
    min: lowest,
    max: highest,
    min_positive: lowest_positive === Infinity ? null : lowest_positive,
    q_lo: nums ? quantile_unordered(nums, 0.05) : lowest,
    q_hi: nums ? quantile_unordered(nums, 0.95) : highest,
    mean,
    median: nums ? quantile_unordered(nums, 0.5) : null,
    count,
  }
}

export function resolve_domain(
  stats: ColumnStats,
  mode: DomainMode = `minmax`,
): [number, number] {
  if (mode === `diverging`) {
    const reach = Math.max(Math.abs(stats.min), Math.abs(stats.max)) || 1
    return [-reach, reach]
  }
  if (mode === `quantile` && stats.q_lo < stats.q_hi) return [stats.q_lo, stats.q_hi]
  return [stats.min, stats.max]
}

// Props of <DataTable>. Exported so wrapping components (e.g. a heatmap table) can extend them.
export type DataTableProps<
  Row extends object = RowData,
  Prefs extends ColumnPrefs = ColumnPrefs,
> = HTMLAttributes<HTMLDivElement> &
  // The table as an image and its rows as CSV, TSV, JSON, Markdown and LaTeX: all offered
  // unless `export_formats` picks some, [] hides the export pane
  ExportProps & {
    // Hold large datasets in $state.raw: a deep $state proxy routes every cell read through a
    // signal. Replace, don't mutate.
    // Indexed inputs need row_key. Sorting, searching, exporting, coloring and binding
    // visible_rows read the full dataset. Inference for alignment samples the first 50.
    data: Row[] | IndexedRows<Row>
    // Discovered from the first 50 rows' keys when omitted
    columns?: Column<Row>[]
    sort_hint?: SortHint
    cell?: CellSnippet<Row>
    // Reuse the resolved columns and unfiltered numeric analysis in toolbar controls.
    controls?: Snippet<
      [columns: Column<Row>[], has_numeric: (col: Column<Row>) => boolean]
    >
    // Sort keys by column ID in priority order: empty keeps the data's order, several sort by
    // each in turn (Shift+click adds or removes one). Its initial value is the starting sort;
    // bind it to control or persist the sort.
    sort?: TableSort[]
    // Format passed to format_number for columns without their own `format`
    default_num_format?: string
    // Numeric cells and summary values. Defaults to format_num with a column's `format` spec,
    // else format_locale: 3 significant digits, integers and large non-integers in full
    // (12345.678 as 12,346), grouped from 5 digits on, e-notation below 1e-3 and from 1e15.
    format_number?: (num: number, format?: string) => string
    // Turns HTML-looking cells, labels and descriptions into markup for {@html}. Defaults to
    // escaped plain text: pass a sanitizer to render formatting (never the raw string).
    render_html?: (html: string) => string
    // Per-column cell colors: a value-to-color function, or undefined to leave the column
    // unpainted. Called again only when the column, its color stats or reactive state the hook
    // reads change, so a data update that moves no extremum repaints only the edited cells.
    column_color?: (
      col: Column<Row>,
      stats: ColorStats,
    ) => ((num: number | null) => CellColor) | undefined
    // Extra sections appended to a column's context menu (right-click a header or cell)
    menu_sections?: (col: Column<Row>) => CmdSection[]
    on_row_click?: (event: MouseEvent | KeyboardEvent, row: Row) => void
    on_row_double_click?: (event: MouseEvent, row: Row) => void
    // The row under the pointer, or null once it leaves the body; fires on row changes only
    on_row_hover?: (row: Row | null) => void
    // A row a linked view points at, shaded like the hovered row and scrolled into view.
    // Needs row_key.
    highlighted_row_id?: RowId | null
    // Column IDs in display order. Bindable so drag reorders persist.
    column_order?: string[]
    // Per-column user tuning (width, pin, better direction, date format, filter), keyed
    // by column ID. Bindable so hosts can persist and restore it.
    column_prefs?: Record<string, Prefs>
    show_column_toggle?: boolean
    // Show a per-column filter funnel in each header (range, checklist or substring,
    // picked from the column's data). Individual columns opt out with `filter: false`.
    show_filters?: boolean
    // Append summary rows for every numeric column, computed over the rows left after
    // search and filters. `true` shows mean; pass an array to pick and order the stats.
    summary?: boolean | SummaryStat[]
    // Row height preset, driving --table-cell-padding
    density?: `compact` | `cosy` | `comfortable`
    // Make cells keyboard-navigable: arrows move the active cell, Shift+arrow extends the
    // selection, Alt+Left/Right moves a column. Off by default so tables that only display
    // data don't add a tab stop; rows with on_row_click keep their own row-level keys.
    keyboard_cells?: boolean
    search?: Search
    // Current search query. Bindable so parents can control or persist it.
    search_query?: string
    show_row_select?: boolean
    pagination?: Pagination
    // Row virtualization: only rows in view render, with spacer rows preserving scroll
    // geometry, so DOM size stays bounded for any data length. The table then scrolls in its
    // own box, capped at --table-virtual-max-height (70vh) unless scroll_props.style sets a
    // max-height. Unset, it turns on past VIRTUAL_ROW_THRESHOLD data rows; false renders every
    // row (page flow). Inactive when pagination is enabled.
    virtual?: VirtualScroll
    // Required for selection; identifies rows across sorting and data replacement. Without
    // it rows are keyed by object identity, so a new object for a row remounts that row:
    // pass it for live data that replaces row objects, to update their cells in place.
    row_key?: Extract<keyof Row, string> | ((row: Row) => RowId)
    // Zebra-stripe every other row (the 1st, 3rd, ...) in --table-stripe-bg, pinned cells
    // included. Goes by row index, so virtualization's spacer rows can't flip the stripes the
    // way a consumer's tr:nth-child(odd) rule would.
    striped?: boolean
    // Row reorder duration in ms; disabled for reduced motion and virtualized tables.
    row_animation_ms?: number
    selected_ids?: RowId[]
    // Read-only output: every row left after search and filters, in the current sort order
    // and across all pages (bind an array initialized to [] to request this output)
    visible_rows?: Row[]
    // Hidden column IDs. While undefined, the columns with `visible: false` are hidden (and
    // follow column changes); the first toggle writes the full list. Bindable for persistence:
    // bind an undefined state to start from the defaults.
    hidden_columns?: string[]
    // Attributes for the scroll container around the table; a `style` (e.g. a max-height)
    // makes it the scroller, under a sticky header
    scroll_props?: ElementProps<HTMLDivElement>
    // Show a row number column as the first column
    show_row_numbers?: boolean
    // Offer a higher/lower-is-better toggle in the context menu of numeric columns
    allow_better_toggle?: boolean
    // Offer pin left / pin right / unpin in every column's context menu
    allow_pinning?: boolean
    // Toolbar visibility: on hover/focus (default), always, or never
    show_controls?: `hover` | `always` | `never`
    // Attributes spread onto the toolbar <section>; class merges with the built-in ones
    controls_props?: HTMLAttributes<HTMLElement>
    // Keep the toolbar shown, e.g. while a host's own pane in it is open
    controls_active?: boolean
    // The root .table-container element. Bindable for hosts resolving styles against it.
    container_el?: HTMLDivElement
    // Overrides for the built-in text (DATA_TABLE_LABELS), e.g. to translate it
    labels?: Partial<DataTableLabels>
  }
