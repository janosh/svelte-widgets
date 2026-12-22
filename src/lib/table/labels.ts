// Defaults for the table components' `labels` overrides, merged with `merge_defaults`

import { plural } from '../internal/plural.ts'
import type { ExportPanelLabels } from '../labels.ts'
import type { DateTimeFormatMode, SummaryStat, TimeUnit } from './data-table.ts'

export const COLUMN_PICKER_LABELS = {
  // text of the default trigger, and its aria-label when a `trigger` snippet replaces it
  trigger: `Columns`,
  // search box aria-label and placeholder
  search: `Search columns`,
  no_matches: `No matching columns`,
  // aria-label of the hover popover holding a column's description
  details: `Column details`,
  all_columns: `all columns`,
  // reset button aria-label, named for `all_columns` or a group
  reset: (name: string) => `Reset ${name} to defaults`,
}
export type ColumnPickerLabels = typeof COLUMN_PICKER_LABELS

export const COLUMN_FILTER_LABELS = {
  trigger: (column: string) => `Filter ${column}`,
  min: `Min`,
  max: `Max`,
  contains: `Contains…`,
  // checklist entry for missing cells (is_missing): null, NaN, blank text, placeholders like
  // n/a, and markup whose data-sort-value is blank or a placeholder, or absent with no text
  no_value: `(no value)`,
  clear: `Clear filter`,
}
export type ColumnFilterLabels = typeof COLUMN_FILTER_LABELS

export const DATA_TABLE_LABELS = {
  // toolbar icon buttons' aria-labels (also their tooltips)
  search: `Search`,
  clear_search: `Clear`,
  // search input placeholder; a `search.placeholder` prop wins
  search_placeholder: `Filter...`,
  export: `Export`,
  // title of the badge that clears the row selection
  clear_selected: (count: number) => `Clear ${count} selected ${plural(count, `row`)}`,
  // header checkbox, by whether the whole page is selected, and each row's checkbox
  select_page: `Select all on this page`,
  deselect_all: `Deselect all`,
  select_row: (row_number: number) => `Select row ${row_number}`,
  row_number: `#`, // header of the show_row_numbers column
  resize_column: (column: string) => `Resize ${column} column`,
  // text of cells without a value, and its tooltip
  missing: `n/a`,
  missing_title: `Not available`,
  no_data: `No data`,
  // summary row names
  summary_stat: (stat: SummaryStat): string => stat,
  // below a virtualized table showing part of its rows
  rendered_rows: (shown: number, total: number) =>
    `${shown} of ${total} ${plural(total, `row`)}`,
  // pagination
  first_page: `First page`,
  previous_page: `Previous page`,
  next_page: `Next page`,
  last_page: `Last page`,
  page: `Page`, // before the page input, and its aria-label
  of_pages: (total_pages: number) => `of ${total_pages}`, // after it
  total_rows: (count: number) => `(${count} ${plural(count, `row`)})`,
  rows_per_page: `Rows per page`,
  page_size: (size: number) => `${size} / page`,
  // context menu of a header or cell
  copy: `Copy`,
  copy_column: (count: number) => `Copy column (${count} ${plural(count, `value`)})`,
  copy_selection: (count: number) => `Copy selection (${count} ${plural(count, `cell`)})`,
  better_direction: `Better direction`,
  higher_is_better: `▲ Higher is better`,
  lower_is_better: `▼ Lower is better`,
  pin_column: `Pin column`,
  pin_left: `Pin left`,
  pin_right: `Pin right`,
  // aria-labels of the export pane and the right-click menu
  export_pane: `Export options`,
  context_menu: `Column and cell actions`,
  // copy confirmation toast (also announced)
  copied: `Copied!`,
  copy_failed: `Copy failed`,
  // a date/time column header's display-mode picker: trigger tooltip, its accessible name
  // and each mode's option text
  datetime_format: (mode: string) => `Date/time format: ${mode}`,
  datetime_format_for: (column: string) => `Date/time format for ${column}`,
  datetime_mode: (mode: DateTimeFormatMode): string =>
    ({
      date: `Date`,
      time: `Time`,
      datetime: `Date + time`,
      iso: `ISO`,
      relative: `Since now`,
    })[mode],
  // a `relative` cell from its leading non-zero [count, unit] parts, coarsest first:
  // [[2, `h`], [5, `m`]] reads "2h 5m ago", or "2h 5m from now" for a future time
  relative_time: (
    parts: readonly (readonly [number, TimeUnit])[],
    future: boolean,
  ): string =>
    `${parts.map(([count, unit]) => `${count}${unit}`).join(` `)} ${future ? `from now` : `ago`}`,
  // handed to the built-in ColumnPicker (its trigger label also names the toolbar button)
  // and every header's ColumnFilter
  column_picker: {} as Partial<ColumnPickerLabels>,
  column_filter: {} as Partial<ColumnFilterLabels>,
  // and the export pane's ExportPanel, which also names its sections and formats
  export_panel: {} as Partial<ExportPanelLabels>,
}
export type DataTableLabels = typeof DATA_TABLE_LABELS
