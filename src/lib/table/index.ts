// DataTable, a ready-made sortable/filterable/resizable table, and the building blocks it is
// made of: a column show/hide menu, per-column filters, drag-to-select cell ranges, row
// sorting/search helpers, `?sort=` URL param sync and serializers to CSV, TSV, JSON, Markdown
// and LaTeX. Tables with their own markup and row model can plug the pieces in directly.

export { default as ColumnFilter } from './ColumnFilter.svelte'
export { default as ColumnPicker } from './ColumnPicker.svelte'
export { default as DataTable } from './DataTable.svelte'
// data.ts minus DataTable's internal helpers
export {
  cell_readers,
  cell_text,
  DATETIME_MODES_BY_KIND,
  discover_columns,
  format_datetime,
  infer_datetime_kind,
  is_html_str,
  is_missing,
  middle_ellipsis_parts,
  MIDDLE_ELLIPSIS_MIN_LENGTH,
  parse_datetime_val,
  parse_numeric_val,
  sort_table_rows,
  text_matches_query,
} from './data.ts'
// the placeholder texts every table reads as missing: hosts .add() or .delete() their own
export { MISSING_PLACEHOLDERS } from './cells.ts'
export * from './data-table.ts'
export * from './export.ts'
export * from './filter.ts'
export * from './labels.ts'
export * from './selection.svelte.ts'
export * from './sort-params.ts'
export type * from './types.ts'
