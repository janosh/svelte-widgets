<script lang="ts" generics="Row extends object, Prefs extends ColumnPrefs = ColumnPrefs">
  // Data table with header sort (Shift for multi-sort), per-column filters, a column picker,
  // search, pagination or row virtualization, drag/keyboard cell selection with copy, column
  // reordering, resizing and pinning, summary rows and export. Hosts own number formatting, HTML
  // rendering and cell colors through props (see MatterViz's HeatmapTable).
  import { prefersReducedMotion } from 'svelte/motion'
  import { SvelteMap } from 'svelte/reactivity'
  import ActionMenu from '../ActionMenu.svelte'
  import DraggablePane from '../DraggablePane.svelte'
  import ExportPanel from '../ExportPanel.svelte'
  import Icon from '../Icon.svelte'
  import { tooltip } from '../attachments/index.ts'
  import { observe_resize } from '../attachments/shared.ts'
  import { copy_text, FileExportState } from '../browser/index.ts'
  import { export_sections, figure_sources, type ExportSources } from '../export.ts'
  import { DEFAULT_PNG_DPI } from '../figure-export/raster.ts'
  import { merge_defaults } from '../labels.ts'
  import { format_locale, format_num } from '../format.ts'
  import { Columns, Close, ExportVariant, Search as SearchIcon } from '../icons.ts'
  import type { IconData } from '../icons.ts'
  import type { CmdAction, CmdSection } from '../types.ts'
  import {
    clamp,
    html_to_text,
    is_plain_object,
    make_change_detector,
    same_while_equal,
    with_defaults,
  } from '../utils.ts'
  import { create_key_selector } from '../internal/key-selector.svelte.ts'
  import { toggle_value } from '../internal/selection.ts'
  import { virtual_window } from '../virtual.ts'
  import ColumnFilter from './ColumnFilter.svelte'
  import ColumnPicker from './ColumnPicker.svelte'
  import DateTimeFormatMenu from './DateTimeFormatMenu.svelte'
  import type {
    CellColor,
    CellVal,
    ColorStats,
    Column,
    ColumnPrefs,
    ColumnStats,
    DateTimeFormatMode,
    PinSide,
    RowData,
    RowId,
    SummaryStat,
    DataTableProps,
  } from './data-table.ts'
  import {
    compute_column_stats,
    NULL_CELL_COLOR,
    resolve_domain,
    VIRTUAL_ROW_THRESHOLD,
  } from './data-table.ts'
  import {
    cell_readers,
    cell_text,
    DATETIME_MODES_BY_KIND,
    discover_columns,
    escape_markup,
    format_datetime,
    full_value_title,
    infer_datetime_kind,
    is_html_str,
    is_missing,
    MIDDLE_ELLIPSIS_MIN_LENGTH,
    middle_ellipsis_parts,
    parse_datetime_val,
    parse_numeric_val,
    sort_table_rows,
    text_matches_query,
    value_text,
  } from './data.ts'
  import { is_absent } from './cells.ts'
  import { table_to_json, table_to_text, tsv_cell } from './export.ts'
  import { compile_filter } from './filter.ts'
  import { COLUMN_PICKER_LABELS, DATA_TABLE_LABELS } from './labels.ts'
  import {
    cell_range_select,
    CellSelection,
    INTERACTIVE_SELECTOR,
  } from './selection.svelte.ts'
  import type { CellPos, ColumnFilterValue, TableMatrix } from './types.ts'
  import { tick, untrack } from 'svelte'
  import { flip } from 'svelte/animate'

  let {
    data: input_data = [],
    columns: given_columns = [],
    sort_hint,
    cell,
    controls,
    sort = $bindable([]),
    default_num_format,
    // e-notation bounds: 1e-300 printed as 302 characters
    format_number = (num, format) =>
      format ? format_num(num, format) : format_locale(num, { sci_range: [1e-3, 1e15] }),
    render_html = escape_markup,
    column_color,
    menu_sections,
    on_row_click,
    on_row_double_click,
    on_row_hover,
    highlighted_row_id = null,
    column_order = $bindable([]),
    column_prefs = $bindable({}),
    export_formats,
    export_filename = `table-export`,
    on_export,
    show_column_toggle = false,
    show_filters = false,
    summary = false,
    density = `cosy`,
    keyboard_cells = false,
    search = false,
    search_query = $bindable(``),
    show_row_select = false,
    pagination = false,
    virtual,
    row_key,
    row_animation_ms = 0,
    striped = false,
    selected_ids = $bindable([]),
    visible_rows = $bindable(),
    hidden_columns = $bindable(),
    scroll_props = {},
    show_row_numbers = false,
    allow_better_toggle = false,
    allow_pinning = true,
    show_controls = `hover`,
    controls_props,
    controls_active = false,
    container_el = $bindable(),
    labels,
    ...rest
  }: DataTableProps<Row, Prefs> = $props()
  const msg = $derived(merge_defaults(DATA_TABLE_LABELS, labels))

  // Split rendered markup at a grapheme boundary, retaining inline formatting on both sides.
  // A link crossing the split is split inside itself, so it stays one link (one hover state,
  // accessible name and tab stop) and nodes beside it (e.g. a marker) stay unclipped.
  function ellipsize_html(element: HTMLSpanElement) {
    const text = element.textContent
    if (text.length <= MIDDLE_ELLIPSIS_MIN_LENGTH) return
    let offset = middle_ellipsis_parts(text)[0].length
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let node = walker.nextNode()
    while (node && offset > (node.textContent?.length ?? 0)) {
      offset -= node.textContent?.length ?? 0
      node = walker.nextNode()
    }
    if (!node) return
    const box = node.parentElement?.closest(`a`) ?? element
    const range = document.createRange()
    range.selectNodeContents(box)
    range.setStart(node, offset)
    const end = document.createElement(`span`)
    end.append(range.extractContents())
    const start = document.createElement(`span`)
    start.append(...box.childNodes)
    box.append(start, end)
    box.classList.add(`middle-ellipsis-html`)
    // wrappers around the link shrink with it so its head can clip
    for (let host = box; host !== element && host.parentElement;) {
      host = host.parentElement
      host.classList.add(`middle-ellipsis-host`)
    }
    element.dataset.title = text
  }

  // With row_key, a row equal to its id's previous one keeps that object, so a live refresh
  // re-renders only the rows whose values changed. Plain objects only: own keys and values are
  // all a cell can read of them (a class row's getters aren't).
  const same_row = (old: RowData, row: RowData) => {
    if (old === row) return true
    if (!is_plain_object(old) || !is_plain_object(row)) return false
    const keys = Object.keys(row)
    return (
      same_parts(keys, Object.keys(old)) &&
      keys.every((key) => Object.is(old[key], row[key]))
    )
  }
  // ids usually survive many data updates. Validate once per new id list.
  const indexed = $derived(Array.isArray(input_data) ? undefined : input_data)
  const ids = $derived(indexed?.ids)
  $effect.pre(() => {
    if (!ids) return
    if (row_key === undefined) throw new Error(`Indexed rows require row_key`)
    const seen = new Set<RowId>()
    for (const id of ids) {
      validate_id(id)
      if (seen.has(id)) throw new Error(`Duplicate row id: ${id}`)
      seen.add(id)
    }
  })
  const read_indexed_row = (idx: number): Row & RowData => {
    const source = indexed
    if (!source) throw new Error(`No indexed source`)
    const row = source.row_at(idx) as Row & RowData
    if (get_row_id(row) !== source.ids[idx])
      throw new Error(`Indexed row key mismatch at index ${idx}`)
    return row
  }
  // Column discovery, the first viewport and a later full pass share the sampled rows.
  const sample = $derived(ids?.slice(0, 50).map((_, idx) => read_indexed_row(idx)))
  const indexed_row = (idx: number) => sample?.[idx] ?? read_indexed_row(idx)
  let prev_rows = new Map<RowId, Row & RowData>()
  const data = $derived.by(() => {
    const prev = prev_rows
    prev_rows = new Map()
    if (ids) return ids.map((_, idx) => indexed_row(idx))
    const rows = input_data as (Row & RowData)[]
    if (row_key === undefined) return rows
    // Live updates usually keep every id in order. Those keys are already unique,
    // so only changed rows need a map write.
    const row_ids = rows.map(get_row_id)
    const previous_ids = prev.keys()
    const reuse =
      prev.size === row_ids.length &&
      row_ids.every((id) => id === previous_ids.next().value)
    if (reuse) prev_rows = prev
    return rows.map((row) => {
      const id = get_row_id(row)
      if (!reuse && prev_rows.has(id)) throw new Error(`Duplicate row id: ${id}`)
      const old = prev.get(id)
      const kept = old && same_row(old, row) ? old : row
      if (!reuse || kept !== old) prev_rows.set(id, kept)
      return kept
    })
  })

  const preview = $derived(sample ?? data.slice(0, 50))

  const join_styles = (...parts: (string | null | undefined)[]): string | undefined =>
    parts.filter(Boolean).join(`; `) || undefined
  const same_parts = (parts: readonly unknown[], prev: readonly unknown[]): boolean =>
    parts.length === prev.length && parts.every((part, idx) => part === prev[idx])
  // Hands back the previous list while the next one holds the same items in the same order, so
  // a derived list notifies its readers only on a real change
  const keep_list = <Item>() => {
    let last: readonly Item[] = []
    return (next: readonly Item[]): readonly Item[] =>
      same_parts(next, last) ? last : (last = next)
  }

  // Discovered columns keep their identity while the same keys are found, so a data update
  // doesn't rebuild every column view (and with it every cell)
  const keep_discovered = same_while_equal<Column<Row>[]>()
  let columns = $derived.by(() => {
    const resolved = given_columns.length
      ? given_columns
      : keep_discovered(discover_columns<Row>(preview))
    const column_ids = new Set<string>()
    for (const col of resolved) {
      if (!col.id || column_ids.has(col.id))
        throw new Error(`Column id must be nonempty and unique: ${col.id}`)
      column_ids.add(col.id)
      const { label_angle } = col
      if (label_angle !== undefined && !(label_angle > 0 && label_angle <= 90)) {
        throw new RangeError(
          `Column ${col.id}: label_angle must be in (0, 90], got ${label_angle}`,
        )
      }
    }
    return resolved
  })
  // A column keyed to no row field (id `Energy` for rows with `energy`) renders all n/a
  $effect(() => {
    if (indexed || cell || !data.length) return
    for (const col of given_columns) {
      if (!col.cell && !data.some((row) => cell_key(col) in row))
        console.warn(`DataTable column ${col.id}: key ${cell_key(col)} is in no row`)
    }
  })

  // === Config normalisation ===
  let pagination_config = $derived(with_defaults(pagination, { page_size: 25 }))
  // Writable: the page-size selector overrides it until the parent changes pagination
  let page_size = $derived(pagination_config?.page_size ?? 25)
  let search_config = $derived(
    with_defaults(search, { placeholder: msg.search_placeholder, expanded: false }),
  )
  let search_expanded = $derived(search_config?.expanded ?? false)
  // Its own derived, so data updates on one side of the threshold keep virtual_config
  let virtual_on = $derived(
    virtual ?? (ids?.length ?? data.length) > VIRTUAL_ROW_THRESHOLD,
  )
  let virtual_config = $derived(
    pagination_config
      ? null
      : with_defaults(virtual_on, { overscan: 10, min_window: 60 }),
  )
  let hint_config = $derived(
    sort_hint
      ? {
          position: `bottom` as const,
          permanent: false,
          ...(typeof sort_hint === `string` ? { text: sort_hint } : sort_hint),
        }
      : null,
  )
  let summary_stats = $derived<SummaryStat[]>(
    summary === true ? [`mean`] : summary === false ? [] : summary,
  )

  let export_pane_open = $state(false)
  // these outlive the pane's content, which unmounts on close
  const export_state = new FileExportState(() => export_filename)
  let export_dpi = $state(DEFAULT_PNG_DPI)
  let export_opaque = $state(false)
  let columns_open = $state(false)
  // At most one header popover open: one column's filter panel or date/time format list
  type PopoverKind = `filter` | `datetime`
  let header_popover = $state<{ kind: PopoverKind; col_id: string } | null>(null)
  const popover_open = (kind: PopoverKind, col_id: string): boolean =>
    header_popover?.kind === kind && header_popover.col_id === col_id
  // A close clears the entry only while this popover still owns it, never a newer one
  const set_popover = (kind: PopoverKind, col_id: string, open: boolean) => {
    if (open) header_popover = { kind, col_id }
    else if (popover_open(kind, col_id)) header_popover = null
  }

  // === Per-column preferences ===
  const prefs_of = (col_id: string): ColumnPrefs => column_prefs[col_id] ?? {}
  function set_pref<Key extends keyof ColumnPrefs>(
    col_id: string,
    key: Key,
    value: ColumnPrefs[Key],
  ) {
    // rebuilt without a cleared key: hosts that serialize column_prefs see no undefined entry
    const { [key]: _dropped, ...kept } = prefs_of(col_id)
    // Prefs extends ColumnPrefs, so a copy with one ColumnPrefs field changed still is one
    const next = (value === undefined ? kept : { ...kept, [key]: value }) as Prefs
    column_prefs = { ...column_prefs, [col_id]: next }
  }
  const better_of = (col: Column<Row>): `higher` | `lower` | undefined =>
    prefs_of(col.id).better ?? col.better

  // === Column identity and order ===
  let columns_by_id = $derived(new Map(columns.map((col) => [col.id, col])))
  const cell_key = (col: Column<Row>): string => col.key ?? col.id

  // column_order first (stale IDs skipped), then any column it doesn't mention. Groups are made
  // contiguous, as the header emits one colspan per group.
  let ordered_columns = $derived.by(() => {
    const ordered = [...new Set([...column_order, ...columns_by_id.keys()])]
      .map((id) => columns_by_id.get(id))
      .filter((col) => col !== undefined)
    // A column without a group is its own group.
    const groups = Map.groupBy(ordered, (col) => col.group || col)
    return [...groups.values()].flat()
  })
  // Write the resolved order back so hosts persist a complete, valid list. Only on a real change:
  // a fresh array would re-trigger this effect forever. Left alone while columns are empty, so a
  // persisted order survives until the data arrives.
  $effect(() => {
    if (columns.length === 0) return
    const new_order = ordered_columns.map((col) => col.id)
    if (!same_parts(new_order, column_order)) column_order = new_order
  })
  // hidden_columns, else the columns hidden by default
  let hidden_ids = $derived(
    new Set(
      hidden_columns ??
        columns.filter((col) => col.visible === false).map((col) => col.id),
    ),
  )
  // Kept, so the mount-time column_order write-back (a fresh but equal ordered_columns)
  // re-scans no column statistics
  const keep_visible = keep_list<Column<Row>>()
  let visible_columns = $derived(
    keep_visible(ordered_columns.filter((col) => !hidden_ids.has(col.id))),
  )
  let has_group_header = $derived(visible_columns.some((col) => col.group))
  // Cells rendered before the data columns: the select checkbox and the row number
  let leading_cols = $derived((show_row_select ? 1 : 0) + (show_row_numbers ? 1 : 0))
  let body_colspan = $derived(visible_columns.length + leading_cols)
  // Keeps the resize handle's click from sorting its parent header
  const stop_event = (event: Event) => event.stopPropagation()

  // === Date/time columns ===
  // Ticks once a minute while any column shows relative times
  let relative_now_ms = $state(Date.now())
  // A boolean, so the timer restarts only when relative mode toggles, not per view rebuild
  let shows_relative = $derived.by(() => cols.some((view) => view.dt_mode === `relative`))
  $effect(() => {
    if (!shows_relative) return
    relative_now_ms = Date.now() // refresh immediately when relative mode turns on
    const interval = setInterval(() => (relative_now_ms = Date.now()), 60_000)
    return () => clearInterval(interval)
  })
  function format_datetime_cell(
    val: CellVal,
    col: Column<Row>,
    mode: DateTimeFormatMode,
  ) {
    const timestamp = parse_datetime_val(val, col)
    return timestamp === null
      ? null
      : format_datetime(timestamp, mode, relative_now_ms, msg.relative_time)
  }

  // Every column's cells read as numbers once per data change (NaN where a cell has none),
  // shared by alignment, column colors, statistics and numeric filters. `all_numeric`: every
  // cell is numeric or missing (is_missing), so a `timeout` cell makes the column text.
  // Row-major: a pass per column walks every row object again, and those scattered loads cost
  // ~8x the parsing. Text equal to the same row's on the previous pass keeps its number, so a
  // live refresh parses only what it changed (50k x 30, one row replaced: 173 -> 38 ms).
  type ParsedColumn = {
    cells: CellVal[]
    nums: Float64Array
    any_numeric: boolean
    all_numeric: boolean
  }
  let prev_parsed = new Map<string, ParsedColumn>()
  let parsed_columns = $derived.by(() => {
    const cols = [...new Set(columns.map(cell_key))].map((key) => {
      const parsed: ParsedColumn = {
        cells: [],
        nums: new Float64Array(data.length),
        any_numeric: false,
        all_numeric: true,
      }
      return { key, parsed, prev: prev_parsed.get(key) }
    })
    for (const [row_idx, row] of data.entries()) {
      for (const { key, parsed, prev } of cols) {
        const val = row[key]
        const num =
          (typeof val === `string` && val === prev?.cells[row_idx]
            ? prev.nums[row_idx]
            : parse_numeric_val(val)) ?? NaN
        parsed.cells.push(val)
        parsed.nums[row_idx] = num
        if (!Number.isNaN(num)) parsed.any_numeric = true
        else if (parsed.all_numeric && !is_missing(val)) parsed.all_numeric = false
      }
    }
    return (prev_parsed = new Map(cols.map(({ key, parsed }) => [key, parsed])))
  })

  const has_numeric = (col: Column<Row>) =>
    parsed_columns.get(cell_key(col))?.any_numeric ?? false

  // === Filtering ===
  // Over all columns (hiding one mustn't change which rows show). Cached by content, as
  // column_prefs also holds widths: else each resize pointermove would re-filter every row and
  // wipe the cell selection.
  const keep_filters = same_while_equal<{ key: string; filter: ColumnFilterValue }[]>()
  let active_filters = $derived(
    keep_filters(
      columns.flatMap((col) => {
        // a plain copy: column_prefs is a deep proxy, read per row and filter otherwise
        const filter = $state.snapshot(prefs_of(col.id).filter)
        return filter ? [{ key: cell_key(col), filter }] : []
      }),
    ),
  )
  // A keystroke re-filters every row and recolors every column. Clearing applies at once, since
  // waiting reads as a hang.
  let debounced_query = $state(untrack(() => search_query))
  $effect(() => {
    const query = search_query
    if (!query.trim()) return void (debounced_query = query)
    const timer = setTimeout(() => (debounced_query = query), 150)
    return () => clearTimeout(timer)
  })

  // Searched values and their lowercased text (filled once a query reaches a cell) per row
  // object, kept across data updates while those values are unchanged (50k x 30, one row
  // replaced under a query: 537 -> 132 ms). Objects and Dates can change inside, so their text
  // is never cached.
  type SearchEntry = { values: CellVal[]; text: string[] }
  const search_cache = new WeakMap<object, SearchEntry>()
  let search_index = $derived.by(() => {
    const keys = search_config?.keys ?? columns.map(cell_key)
    return data.map((row) => {
      const cached = search_cache.get(row)
      if (
        cached?.values.length === keys.length &&
        keys.every((key, idx) => Object.is(cached.values[idx], row[key]))
      )
        return cached
      const entry = { values: keys.map((key) => row[key]), text: [] }
      search_cache.set(row, entry)
      return entry
    })
  })

  // Numeric filters read the column's parsed numbers by row index, so a search keystroke
  // re-parses no cell
  const nan_to_null = (num: number): number | null => (Number.isNaN(num) ? null : num)
  let filter_tests = $derived(
    active_filters.map(
      ({ key, filter }): ((row: Row & RowData, row_idx: number) => boolean) => {
        if (filter.kind !== `numeric`) {
          const test = compile_filter(filter, cell_readers)
          return (row) => test(row[key])
        }
        const parsed = parsed_columns.get(key)
        if (!parsed) throw new Error(`Numeric filter on ${key}, which no column reads`)
        const test = compile_filter(filter, { to_number: nan_to_null })
        return (_row, row_idx) => test(parsed.nums[row_idx] ?? NaN)
      },
    ),
  )

  // `idxs` (the rows' places in `data`, for column statistics) is unset when nothing filters
  let { rows: filtered_data, idxs: filtered_row_idxs } = $derived.by(() => {
    const query = debounced_query.toLowerCase().trim()
    const tests = filter_tests
    if (!query && !tests.length) return { rows: data.slice() }
    const index = query ? search_index : null
    const fuzzy = search_config?.fuzzy
    const idxs = new Int32Array(data.length)
    let count = 0
    const rows = data.filter((row, row_idx) => {
      if (tests.length && !tests.every((test) => test(row, row_idx))) return false
      if (index) {
        const entry = index[row_idx]
        const matched = entry?.values.some((val, val_idx) =>
          text_matches_query(
            val !== null && typeof val === `object`
              ? cell_text(val).toLowerCase()
              : (entry.text[val_idx] ??= cell_text(val).toLowerCase()),
            query,
            fuzzy,
          ),
        )
        if (!matched) return false
      }
      idxs[count++] = row_idx
      return true
    })
    return { rows, idxs: idxs.subarray(0, count) }
  })

  // === Sorting ===
  // `sort` holds column IDs (those of removed columns are skipped); the row sort reads data keys
  let sort_criteria = $derived(
    sort.flatMap(({ column, dir }) => {
      const col = columns_by_id.get(column)
      return col ? [{ column: cell_key(col), dir }] : []
    }),
  )
  let sorted_data = $derived(
    sort_criteria.length === 0
      ? filtered_data
      : sort_table_rows(filtered_data, sort_criteria),
  )
  // Whole-table operations use the existing materialized path. Otherwise slice only
  // ids and read the viewport. Keep sorted_data lazy even when a host forwards a binding.
  const direct = $derived(
    ids && !sort_criteria.length && !active_filters.length && !debounced_query.trim()
      ? ids
      : undefined,
  )
  const report_rows = $derived(visible_rows !== undefined)
  $effect(() => {
    if (report_rows) visible_rows = sorted_data
  })

  function sort_rows(col: Column<Row>, event: MouseEvent | KeyboardEvent) {
    if (col.sortable === false) return
    const { id: column } = col
    // The first direction puts the better end on top; the user's pref wins over the config
    const first_dir = better_of(col) === `lower` ? `asc` : `desc`
    // Shift-click adds this column as the last sort key, or removes it
    if (event.shiftKey) {
      sort = sort.some((entry) => entry.column === column)
        ? sort.filter((entry) => entry.column !== column)
        : [...sort, { column, dir: first_dir }]
      return
    }
    // A plain click cycles a column's sole sort: first direction, flipped, then cleared back
    // to the data's order (whatever the initial sort was). Any other sort gives way to it.
    const [only] = sort.length === 1 ? sort : []
    if (only?.column !== column) sort = [{ column, dir: first_dir }]
    else if (only.dir === first_dir)
      sort = [{ column, dir: first_dir === `asc` ? `desc` : `asc` }]
    else sort = []
  }

  // Not while a column is dragged, whose release would otherwise register as a click
  function activate_header(event: MouseEvent | KeyboardEvent, col: Column<Row>) {
    if (drag_col_id) return
    if (event instanceof KeyboardEvent) {
      if (event.key !== `Enter` && event.key !== ` `) return
      event.preventDefault()
    }
    sort_rows(col, event)
  }

  // === Pagination and row virtualisation ===
  // Writable; resets to 1 when row count, query or sort change (clamped below). Not keyed on
  // sorted_data: a same-length live-data refresh must not bounce the user to page 1.
  let row_count = $derived(direct?.length ?? sorted_data.length)
  let current_page = $derived.by(() => {
    void [row_count, debounced_query, sort]
    return 1
  })
  let total_pages = $derived(Math.max(1, Math.ceil(row_count / page_size)))
  let page = $derived(Math.min(current_page, total_pages))
  // Shown while some size (or the current one) splits the rows, so picking a size that fits them
  // all can be undone. The current size is always an option: else the select shows another.
  let page_sizes = $derived.by(() => {
    const sizes = pagination_config?.page_sizes
    if (!sizes || row_count <= Math.min(page_size, ...sizes)) return null
    return sizes.includes(page_size)
      ? sizes
      : [...sizes, page_size].toSorted((size_a, size_b) => size_a - size_b)
  })

  let scroll_el = $state<HTMLDivElement>()
  let scroll_top = $state(0)
  let viewport_height = $state(0)
  let avg_row_height = $state(33) // refined from rendered rows after mount
  let row_height_measured = $state(false)
  // Page and virtual windows share the same absolute indices. A sub-row scroll leaves
  // both primitives unchanged, so the rendered rows stay put.
  const { start: first_row, end: row_end } = $derived.by(() => {
    if (pagination_config) {
      const start = (page - 1) * page_size
      return { start, end: Math.min(row_count, start + page_size) }
    }
    if (!virtual_config) return { start: 0, end: row_count }
    return virtual_window({
      scroll: scroll_top,
      viewport: viewport_height,
      item_size: avg_row_height,
      count: row_count,
      ...virtual_config,
    })
  })

  // Scroll events only read offsets, as clientHeight can force layout
  const sync_viewport = (measure_size = false) => {
    if (!scroll_el || !virtual_config) return
    scroll_top = scroll_el.scrollTop
    if (measure_size) viewport_height = scroll_el.clientHeight
  }

  // Measured once, then only on width or density change: re-measuring on every append forces
  // layout and makes heterogeneous rows jump under a fixed scrollTop.
  const measure_row_height = (): boolean => {
    if (!scroll_el) return false
    const rows = scroll_el.querySelectorAll<HTMLTableRowElement>(
      `tbody tr:not(.virtual-spacer):not(.empty-row)`,
    )
    let height_sum = 0
    for (const row of rows) height_sum += row.offsetHeight
    const measured = rows.length ? height_sum / rows.length : 0
    if (measured <= 0) return false
    if (Math.abs(measured - untrack(() => avg_row_height)) > 0.5)
      avg_row_height = clamp(measured, 8, 400)
    return true
  }
  // Measures once rows exist, and again under a new density preset
  let measured_density: string | null = null
  $effect(() => {
    if (!virtual_config || !scroll_el || row_count === 0) return
    if (row_height_measured && density === measured_density) return
    measured_density = density
    row_height_measured = measure_row_height()
    sync_viewport(true)
  })
  // Scroll vertically only on real overflow. A fractional table height rounds scrollHeight one
  // pixel past clientHeight, which drew a scrollbar with nothing to scroll. CSS can't tell that
  // apart from a height limit (scroll_props.style, or a max-height inherited from the parent).
  let y_overflow = $state(true)
  $effect(() => {
    const el = scroll_el
    const table = el?.querySelector(`:scope > table`)
    if (!el || !table) return
    return observe_resize([el, table], () => {
      y_overflow = el.scrollHeight - el.clientHeight > 1
    })
  })
  // Track scroll-container resizes (e.g. dashboard card resizing)
  $effect(() => {
    if (!virtual_config || !scroll_el) return
    let observed_width: number | undefined
    return observe_resize([scroll_el], ([entry]) => {
      const next_width = entry?.contentRect.width
      const width_changed = observed_width !== undefined && next_width !== observed_width
      observed_width = next_width
      sync_viewport(true)
      // Retry directly when the previous attempt had no layout box: writing false over false
      // would not re-trigger the measuring effect when a hidden table becomes visible
      if (width_changed || !row_height_measured)
        row_height_measured = measure_row_height()
    })
  })
  // A new query or filter scrolls to the top, else an old scroll_top lands past the matches
  const narrowing = $derived([debounced_query, active_filters])
  const narrowing_changed = make_change_detector()
  $effect(() => {
    if (!narrowing_changed(narrowing) || !virtual_config || !scroll_el) return
    scroll_el.scrollTop = 0
    sync_viewport()
  })

  const window_only = $derived(
    direct &&
      (virtual_config || pagination_config) &&
      !summary_stats.length &&
      !column_color &&
      !report_rows &&
      !visible_columns.some((col) => col.highlight_best && better_of(col)),
  )
  const display_rows = $derived(
    window_only
      ? Array.from({ length: row_end - first_row }, (_, offset) =>
          indexed_row(first_row + offset),
        )
      : sorted_data.slice(first_row, row_end),
  )
  const row_at = (idx: number) =>
    window_only ? (display_rows[idx - first_row] ?? indexed_row(idx)) : sorted_data[idx]
  const spacer_top = $derived(virtual_config ? first_row * avg_row_height : 0)
  const spacer_bottom = $derived(
    virtual_config ? (row_count - row_end) * avg_row_height : 0,
  )

  // === Column statistics and colors ===
  // One numeric pass per visible column, shared by colors, summary rows, best-cell rings and
  // data bars. Quantiles only on request.
  let needs_median = $derived(summary_stats.includes(`median`))
  let column_stats = $derived.by(() => {
    const stats = new Map<string, ColumnStats & { domain: [number, number] }>()
    const groups = new Map<string, [number, number]>()
    for (const col of visible_columns) {
      const parsed = parsed_columns.get(cell_key(col))
      if (!parsed?.any_numeric) continue
      const col_stats = compute_column_stats(
        parsed.nums,
        needs_median || col.normalize === `quantile`,
        filtered_row_idxs,
      )
      if (!col_stats) continue
      let domain = resolve_domain(col_stats, col.normalize)
      const group = col.domain_group
      if (group) {
        // one tuple for the whole group, so widening it here updates the earlier columns too
        const shared = groups.get(group) ?? domain
        shared[0] = Math.min(shared[0], domain[0])
        shared[1] = Math.max(shared[1], domain[1])
        groups.set(group, (domain = shared))
      }
      stats.set(col.id, { ...col_stats, domain })
    }
    return stats
  })

  // === Pinned columns ===
  // A user pin (column_prefs) wins over the column config
  const pin_of = (col: Column<Row>): PinSide | null => {
    const pref = prefs_of(col.id).pinned
    return pref === undefined ? (col.pin ?? null) : pref
  }
  let group_header_height = $state(0)
  // Pinned columns stack from their edge, each clearing the measured widths of those before it
  let pinned_widths = $state<Record<string, number>>({})
  const track_pinned_width = (header_cell: HTMLElement) => {
    const col_id = header_cell.dataset.colId ?? ``
    const measure = () => (pinned_widths[col_id] = header_cell.offsetWidth)
    measure()
    return observe_resize([header_cell], measure)
  }
  // How far angled header labels rise (the header row grows to the tallest), reach right past
  // the last column, and swing back left of a narrow first one (the table reserves that room)
  type AngledLabel = { rise: number; reach: number; back: number }
  const angled_labels = new SvelteMap<string, AngledLabel>()
  const track_angled_label =
    (col_id: string, degrees: number) => (label: HTMLElement) => {
      // re-measure on reorder: swapping equal-width columns moves labels but resizes nothing
      void visible_columns
      const header_cell = label.parentElement
      const table = label.closest(`table`)
      if (!header_cell || !table) return
      const radians = (degrees * Math.PI) / 180
      // compared here, not read back from the state the attachment writes (an effect loop)
      let prev: AngledLabel | undefined
      const measure = () => {
        const { offsetWidth: width, offsetHeight: height } = label
        const rise = width * Math.sin(radians) + height * Math.cos(radians)
        // offsetLeft is from the sticky thead, which starts at the table's left edge
        const center = header_cell.offsetLeft + header_cell.offsetWidth / 2
        const reach = center + width * Math.cos(radians)
        const back = center - height * Math.sin(radians)
        if (prev?.rise === rise && prev.reach === reach && prev.back === back) return
        prev = { rise, reach, back }
        angled_labels.set(col_id, prev)
      }
      measure()
      // the table too: another column resizing moves this one without resizing it
      const unobserve = observe_resize([label, header_cell, table], measure)
      return () => {
        unobserve()
        angled_labels.delete(col_id)
      }
    }
  const angled_max = (pick: (label: AngledLabel) => number): number =>
    Math.max(0, ...[...angled_labels.values()].map(pick))
  let angled_rise = $derived(angled_max(({ rise }) => rise))
  let table_width = $state(0)
  let angled_overhang = $derived(angled_max(({ reach }) => reach - table_width))
  let angled_underhang = $derived(angled_max(({ back }) => -back))
  let pin_offsets = $derived.by(() => {
    const offsets: Record<string, { side: PinSide; offset: number }> = {}
    for (const side of [`left`, `right`] as const) {
      const pinned = visible_columns.filter((col) => pin_of(col) === side)
      let offset = 0
      for (const col of side === `left` ? pinned : pinned.toReversed()) {
        offsets[col.id] = { side, offset }
        offset += pinned_widths[col.id] ?? 0
      }
    }
    return offsets
  })

  // === Column view model ===
  // Per-column cell inputs, resolved once per column rather than per cell. Views are cached by
  // column id and survive data updates; each field is its own signal, so a cell re-runs only
  // when a field it reads changes value. ($derived.by closures, as they read `col`, which the
  // constructor assigns.)
  type ColorFn = (num: number | null) => CellColor
  class ColumnView {
    col: Column<Row>
    id: string
    constructor(col: Column<Row>) {
      this.col = col
      this.id = col.id
    }
    get key() {
      return cell_key(this.col)
    }
    get bar() {
      return this.col.render_as === `bar` || this.col.render_as === `both`
    }
    // Summaries and exports require a decision over the entire column.
    numeric = $derived.by(() => {
      if (this.dt_kind || this.col.cell) return false
      const parsed = parsed_columns.get(this.key)
      return Boolean(parsed?.any_numeric && parsed.all_numeric)
    })
    // Only visual alignment can use the preview while the full column is lazy.
    right_aligned = $derived.by(() => {
      if (!indexed || summary_stats.length || column_color) return this.numeric
      if (this.dt_kind || this.col.cell) return false
      const values = preview.map((row) => row[this.key]).filter((val) => !is_missing(val))
      return values.length > 0 && values.every((val) => parse_numeric_val(val) !== null)
    })
    width = $derived.by(() => prefs_of(this.id).width)
    pin = $derived.by(() => pin_offsets[this.id])
    pin_class = $derived.by(() => this.pin && [`pinned`, `pinned-${this.pin.side}`])
    pin_style = $derived.by(() => this.pin && `${this.pin.side}: ${this.pin.offset}px`)
    #size = (edge: `min-width` | `max-width`) =>
      this.width ? `width: ${this.width}px; ${edge}: ${this.width}px` : undefined
    head_style = $derived.by(() =>
      join_styles(
        this.col.style,
        this.#size(`min-width`),
        this.pin_style,
        // the label's rise plus the bottom gap it sits on
        this.col.label_angle !== undefined
          ? `height: calc(${angled_rise}px + 0.5em)`
          : undefined,
      ),
    )
    cell_style = $derived.by(() =>
      join_styles(
        this.col.cell_style ?? this.col.style,
        this.#size(`max-width`),
        this.pin_style,
      ),
    )
    dt_kind = $derived.by(() =>
      infer_datetime_kind(
        this.col,
        preview.slice(0, 25).map((row) => row[this.key]),
      ),
    )
    dt_options = $derived.by(() =>
      this.dt_kind ? DATETIME_MODES_BY_KIND[this.dt_kind] : [],
    )
    dt_mode = $derived.by((): DateTimeFormatMode | undefined => {
      const selected =
        prefs_of(this.id).datetime_format ?? this.col.datetime_format ?? this.dt_kind
      return this.dt_options.find((mode) => mode === selected) ?? this.dt_options[0]
    })
    better = $derived.by(() => better_of(this.col))
    // A new object on every data update: cells read the narrower fields below instead
    stats = $derived.by(() => column_stats.get(this.id))
    best = $derived.by(() =>
      this.col.highlight_best && this.better && this.stats
        ? this.stats[this.better === `lower` ? `min` : `max`]
        : null,
    )
    // Kept while its numbers are equal, so an edit that moves no range repaints one cell, with
    // no caching needed in the host's column_color
    #keep_color_stats = same_while_equal<ColorStats | undefined>()
    color_stats = $derived.by(() => {
      const { stats } = this
      if (!stats) return this.#keep_color_stats(undefined)
      const { min, max, min_positive, domain } = stats
      // a copy of the domain: a domain_group shares (and widens) one tuple
      return this.#keep_color_stats({ min, max, min_positive, domain: [...domain] })
    })
    // Undefined when the host paints nothing here (or the column holds no number)
    color = $derived.by((): ColorFn | undefined =>
      column_color && this.color_stats
        ? column_color(this.col, this.color_stats)
        : undefined,
    )
  }
  // One view per visible column, reused while its definition object is unchanged
  let view_cache = new Map<string, ColumnView>()
  let cols = $derived.by(() => {
    const views = visible_columns.map((col) => {
      const cached = view_cache.get(col.id)
      return cached?.col === col ? cached : new ColumnView(col)
    })
    view_cache = new Map(views.map((view) => [view.id, view]))
    return views
  })

  // ±Infinity sort and filter as numbers but have no color or bar length
  const finite_num = (val: CellVal): number | null => {
    const num = parse_numeric_val(val)
    return num !== null && Number.isFinite(num) ? num : null
  }
  // Fraction of the column's domain a value fills, for in-cell data bars. Clamped so a
  // quantile-clipped domain saturates instead of overflowing the cell.
  const bar_fraction = (num: number | null, view: ColumnView): number | null => {
    if (num === null || !view.color_stats) return null
    const [lower, upper] = view.color_stats.domain
    // A zero-width domain (all values equal) has no worse end, whichever end is better
    if (upper === lower) return 1
    const frac = (num - lower) / (upper - lower)
    // `lower is better` puts the best value at the full end, matching the color scale
    const oriented = view.better === `lower` ? 1 - frac : frac
    return clamp(oriented, 0, 1)
  }

  // === Column drag reorder (within a group, so group headers stay contiguous) ===
  let drag_col_id = $state<string | null>(null)
  let drag_over_col_id = $state<string | null>(null)
  const drag_col_group = () =>
    ordered_columns.find((col) => col.id === drag_col_id)?.group
  // Which side of the hovered header the dragged column would land on
  const drag_side = (target_col_id: string): `left` | `right` | null => {
    if (drag_over_col_id !== target_col_id || !drag_col_id) return null
    const drag_idx = column_order.indexOf(drag_col_id)
    const target_idx = column_order.indexOf(target_col_id)
    if (drag_idx === -1 || target_idx === -1) return null
    return drag_idx < target_idx ? `right` : `left`
  }
  const reset_drag_state = () => {
    drag_col_id = null
    drag_over_col_id = null
  }
  function handle_drag_start(event: DragEvent, col_id: string) {
    if (!event.dataTransfer) return
    drag_col_id = col_id
    event.dataTransfer.effectAllowed = `move`
    event.dataTransfer.setData(`text/html`, ``)
  }
  // Header drags only: a file dragged over a header goes on to any drop zone around the table
  function handle_drag_over(event: DragEvent, col: Column<Row>) {
    if (!drag_col_id || !event.dataTransfer) return
    event.preventDefault()
    const same_group = drag_col_group() === col.group
    event.dataTransfer.dropEffect = same_group ? `move` : `none`
    drag_over_col_id = same_group ? col.id : null
  }
  function handle_drop(event: DragEvent, target_col: Column<Row>) {
    if (!drag_col_id) return
    event.preventDefault()
    if (drag_col_group() === target_col.group) move_column_to(drag_col_id, target_col.id)
    reset_drag_state()
  }
  function move_column_to(col_id: string, target_id: string) {
    const from = column_order.indexOf(col_id)
    const target = column_order.indexOf(target_id)
    if (from === -1 || target === -1 || from === target) return
    const next = [...column_order]
    next.splice(from, 1)
    next.splice(target, 0, col_id)
    column_order = next
  }
  // Shift a column one step left/right within its group (keyboard counterpart of dragging)
  function move_column(col: Column<Row> | undefined, step: number) {
    if (!col) return
    const neighbour = visible_columns[visible_columns.indexOf(col) + step]
    if (neighbour && neighbour.group === col.group) move_column_to(col.id, neighbour.id)
  }

  // === Cell range selection, keyboard navigation and copy ===
  const selection = new CellSelection(() => [row_identities, visible_columns])
  // Roving tabindex anchor: exactly one cell is tabbable, and arrow keys move it
  let active_cell = $state({ row: 0, col: 0 })
  // Stale (row, col) coordinates must not survive a change of the row set or column layout.
  // Not the page or virtual window: coordinates are absolute, so scrolling/paging keeps them.
  // Rows are compared by id under row_key, else by object, so a live refresh that keeps
  // every row in place (fresh values, same ids and order) keeps the selection.
  const keep_identities = keep_list<unknown>()
  let row_identities = $derived(
    keep_identities(
      direct ?? (row_key === undefined ? sorted_data : sorted_data.map(get_row_id)),
    ),
  )

  // active_cell clamped to rendered cells, else an off-page anchor would leave every cell at
  // tabindex=-1 and drop the table out of the tab order. Its row is also the clickable rows'
  // tab stop, so the table is one Tab stop, not one per row.
  const tab_row = $derived(clamp(active_cell.row, first_row, row_end - 1))
  const tab_col = $derived(Math.min(active_cell.col, visible_columns.length - 1))
  // Key selectors, so a drag, arrow key or linked hover re-runs only the rows it enters or
  // leaves: comparing in every row checked each cell of an unvirtualized table per move
  const is_tab_row = create_key_selector(() => tab_row)
  const is_highlighted = create_key_selector(() => highlighted_row_id)
  const cell_selected_rows = $derived.by(() => {
    const rows = new Set<number>()
    for (const { row_lo, row_hi } of selection.bounds) {
      const last = Math.min(row_hi, row_end - 1)
      for (let row = Math.max(row_lo, first_row); row <= last; row++) rows.add(row)
    }
    return rows
  })
  const has_selected_cell = create_key_selector(() => cell_selected_rows)

  const is_interactive_cell_target = (target: EventTarget | null): boolean =>
    target instanceof Element && Boolean(target.closest(INTERACTIVE_SELECTOR))

  // Body events are delegated to <tbody>; cells and rows carry their absolute index. Only
  // this table's own rows/cells count (a nested DataTable has the same attributes). tbody
  // comes from currentTarget since bind:this resolves late, after a keydown right at mount.
  type BodyEvent = Event & { currentTarget: HTMLTableSectionElement }
  const own_closest = (target: EventTarget | null, selector: string, tbody: Element) => {
    let element = target instanceof Element ? target.closest<HTMLElement>(selector) : null
    while (element && element.closest(`tbody`) !== tbody)
      element = element.parentElement?.closest<HTMLElement>(selector) ?? null
    return element
  }
  const cell_in = (target: EventTarget | null, tbody: Element): CellPos | null => {
    const dataset = own_closest(target, `td[data-row-idx]`, tbody)?.dataset
    return dataset ? { row: Number(dataset.rowIdx), col: Number(dataset.colIdx) } : null
  }
  const cell_under = (event: BodyEvent) => cell_in(event.target, event.currentTarget)
  const row_under = ({ target, currentTarget: tbody }: BodyEvent): number | null => {
    const row_el = own_closest(target, `tr[data-row-idx]`, tbody)
    return row_el && Number(row_el.dataset.rowIdx)
  }
  // Direct children only, for the same reason. These run after a tick, once bind:this is set.
  let tbody_el = $state<HTMLTableSectionElement>()
  const own_row_el = (row: number) =>
    tbody_el?.querySelector<HTMLElement>(`:scope > tr[data-row-idx="${row}"]`)
  const own_cell_el = (row: number, col: number) =>
    own_row_el(row)?.querySelector<HTMLElement>(`:scope > td[data-col-idx="${col}"]`)
  // Spacer and empty rows carry no index, so row actions skip them. So do clicks on a
  // control in a cell: a row-select checkbox toggles its row itself, and a toggling row
  // action would undo it.
  const row_handler =
    (action: (event: MouseEvent, row: Row) => void) =>
    (event: MouseEvent & BodyEvent) => {
      const row_idx = row_under(event)
      if (row_idx === null || is_interactive_cell_target(event.target)) return
      const row = row_at(row_idx)
      if (row) action(event, row)
    }

  // The row under the pointer, re-reported when the rows under a still pointer change (an
  // index into sorted_data) and cleared on unmount, so a linked highlight never goes stale
  let hovered_row: number | null = null
  let hovered_row_data: Row | null = null
  const report_hover = (row: number | null) => {
    if (row !== null && (row < first_row || row >= row_end)) row = null
    hovered_row = row
    const row_data = row === null ? null : (display_rows[row - first_row] ?? null)
    if (row_data === hovered_row_data) return
    hovered_row_data = row_data
    on_row_hover?.(row_data)
  }
  $effect(() => {
    void display_rows
    untrack(() => report_hover(hovered_row))
  })
  $effect(() => () => {
    if (hovered_row_data !== null) on_row_hover?.(null)
  })
  // Tracked so a re-sort or new data that moves the named row scrolls to its new place
  const highlighted_row_idx = $derived(
    highlighted_row_id === null ? -1 : row_identities.indexOf(highlighted_row_id),
  )
  // Scrolls only the table's own scroller (never the page) to a row named from outside; a row
  // under the pointer named itself and stays put
  $effect(() => {
    const [target, row_idx, scroller] = [
      highlighted_row_id,
      highlighted_row_idx,
      scroll_el,
    ]
    if (row_idx === -1 || !scroller) return
    untrack(() => {
      if (hovered_row_data && get_row_id(hovered_row_data) === target) return
      const row_el = own_row_el(row_idx)
      if (!row_el) {
        if (virtual_config)
          scroller.scrollTop = row_idx * avg_row_height - scroller.clientHeight / 2
        return
      }
      const view = scroller.getBoundingClientRect()
      const head = scroller.querySelector(`thead`)?.getBoundingClientRect().height ?? 0
      const { top, bottom } = row_el.getBoundingClientRect()
      if (top < view.top + head) scroller.scrollTop -= view.top + head - top
      else if (bottom > view.bottom) scroller.scrollTop += bottom - view.bottom
    })
  })

  function handle_body_focusin(event: FocusEvent & BodyEvent) {
    // One of this table's own rows or cells, not a link or nested table inside it: that
    // focus leaves the tab stop where it was
    const target = event.target
    if (!(target instanceof Element)) return
    if (on_row_click && target.parentElement === event.currentTarget) {
      const row = row_under(event)
      if (row !== null) active_cell = { row, col: active_cell.col }
      return
    }
    if (!keyboard_cells || target.parentElement?.parentElement !== event.currentTarget)
      return
    const pos = cell_under(event)
    if (pos) active_cell = pos
  }
  function handle_body_contextmenu(event: MouseEvent & BodyEvent) {
    const pos = cell_under(event)
    const col = pos && cols[pos.col]
    // keep the native context menu for links/buttons/inputs inside cells
    if (col && !is_interactive_cell_target(event.target))
      open_column_context_menu(event, col.id)
  }
  // Attached to the whole container, so presses on the controls and context menu keep the
  // selection. Cells out of range read as undefined, which to_tsv skips.
  // A copy can extend beyond the rendered window. Read each offscreen row once.
  const selected_cell_text = () => {
    let last: number
    let values: RowData | undefined
    return (row: number, col: number) => {
      if (row < 0 || row >= row_count || !cols[col]) return undefined
      if (last !== row) {
        values = row_at(row)
        last = row
      }
      return values && cell_text(values[cols[col].key])
    }
  }
  const cell_selection = cell_range_select(selection, {
    cell_at: (target) => (tbody_el ? cell_in(target, tbody_el) : null),
    get cell_text() {
      return selected_cell_text()
    },
    // the copy event already filled the clipboard, so only confirm it
    on_copy: (text) =>
      void copy_text(text, { write: async () => {}, labels: copy_labels }),
  })
  const copy_labels = $derived({ success: msg.copied, error: msg.copy_failed })
  const copy_selected_cells = () =>
    void copy_text(selection.to_tsv(selected_cell_text()), { labels: copy_labels })
  const copy_column_values = (col: Column<Row>) =>
    void copy_text(
      sorted_data.map((row) => tsv_cell(cell_text(row[cell_key(col)]))).join(`\n`),
      { labels: copy_labels },
    )

  // Arrows walk the active cell, Shift+arrow grows the selection from it, Alt+Left/Right moves
  // the whole column. Returns whether the key was consumed.
  const ARROW_DELTAS: Record<string, [row: number, col: number]> = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  }
  function handle_cell_keydown(event: KeyboardEvent, { row, col }: CellPos): boolean {
    const delta = ARROW_DELTAS[event.key]
    if (!delta || is_interactive_cell_target(event.target)) return false
    const [row_step, col_step] = delta
    // Alt+Up/Down means nothing here, so the browser keeps it
    if (event.altKey && col_step === 0) return false
    event.preventDefault()
    if (event.altKey) {
      move_column(visible_columns[col], col_step)
      return true
    }
    const target = {
      row: clamp(row + row_step, 0, row_count - 1),
      col: clamp(col + col_step, 0, visible_columns.length - 1),
    }
    selection.step({ row, col }, target, event.shiftKey)
    focus_cell(target.row, target.col)
    return true
  }

  // Page or scroll to a row outside the rendered window, so it exists to receive focus.
  // `align_bottom` puts it at the bottom edge, for travelling downwards.
  function reveal_row(row: number, align_bottom = false) {
    if (pagination_config) current_page = Math.floor(row / page_size) + 1
    if (!virtual_config || !scroll_el) return
    if (row >= first_row && row < row_end) return
    const leading_edge = align_bottom ? Math.max(0, viewport_height - avg_row_height) : 0
    scroll_el.scrollTop = Math.max(0, row * avg_row_height - leading_edge)
    sync_viewport()
  }

  function focus_cell(row: number, col: number) {
    reveal_row(row)
    active_cell = { row, col }
    void tick().then(() => own_cell_el(row, col)?.focus())
  }

  // Cell navigation first, then row keys: Enter/Space activate, Up/Down step by absolute
  // index (not DOM sibling: under virtualization the next sibling may be a spacer).
  async function handle_body_keydown(event: KeyboardEvent & BodyEvent) {
    const pos = cell_under(event)
    if (keyboard_cells && pos && handle_cell_keydown(event, pos)) return
    const abs_idx =
      on_row_click && !is_interactive_cell_target(event.target) ? row_under(event) : null
    if (abs_idx === null) return
    if (!event.defaultPrevented && (event.key === `Enter` || event.key === ` `)) {
      event.preventDefault()
      const row = row_at(abs_idx)
      if (row) on_row_click?.(event, row)
      return
    }
    const step = ARROW_DELTAS[event.key]?.[0]
    if (!step) return
    event.preventDefault()
    const target_idx = abs_idx + step
    if (target_idx < 0 || target_idx >= row_count) return
    reveal_row(target_idx, step > 0)
    await tick()
    own_row_el(target_idx)?.focus()
  }

  // === Context menu (right-click on a header or cell) ===
  let context_menu_col = $state<string | null>(null)
  let context_menu_at = $state<{ x: number; y: number } | null>(null)
  function open_column_context_menu(event: MouseEvent, col_id: string) {
    event.preventDefault()
    event.stopPropagation()
    context_menu_col = col_id
    context_menu_at = { x: event.clientX, y: event.clientY }
  }
  let context_menu_column = $derived(columns_by_id.get(context_menu_col ?? ``))
  let context_menu_actions = $derived([
    {
      title: msg.copy,
      actions: [
        {
          id: `copy_column`,
          label: msg.copy_column(row_count),
          action: () => context_menu_column && copy_column_values(context_menu_column),
        },
        ...(selection.size > 0
          ? [
              {
                id: `copy_selection`,
                label: msg.copy_selection(selection.size),
                action: copy_selected_cells,
              },
            ]
          : []),
      ],
    },
    ...(context_menu_column ? column_menu_sections(context_menu_column) : []),
  ])
  function column_menu_sections(col: Column<Row>): CmdSection[] {
    // A radio section over one pref; re-picking the current option sets `cleared` (undefined
    // drops the pref, so all radios read unchecked; a null pin overrides a config pin)
    const pref_section = <Key extends `better` | `pinned`>(
      title: string,
      key: Key,
      current: ColumnPrefs[Key],
      cleared: ColumnPrefs[Key],
      options: [NonNullable<ColumnPrefs[Key]>, string][],
    ): CmdSection<CmdAction> => ({
      title,
      selected: current ?? ``,
      actions: options.map(([id, label]) => ({
        id,
        label,
        action: () => set_pref(col.id, key, current === id ? cleared : id),
      })),
    })
    const sections: CmdSection[] = []
    // Better direction only means something for columns holding numbers. Checked over
    // unfiltered data so the toggle doesn't vanish mid-search, and mixed-in "N/A" counts.
    if (allow_better_toggle && has_numeric(col)) {
      const { better } = prefs_of(col.id)
      sections.push(
        pref_section(msg.better_direction, `better`, better, undefined, [
          [`higher`, msg.higher_is_better],
          [`lower`, msg.lower_is_better],
        ]),
      )
    }
    if (allow_pinning) {
      sections.push(
        pref_section(msg.pin_column, `pinned`, pin_of(col), null, [
          [`left`, msg.pin_left],
          [`right`, msg.pin_right],
        ]),
      )
    }
    return [...sections, ...(menu_sections?.(col) ?? [])]
  }

  // === Row selection ===
  function get_row_id(row: Row): RowId {
    const key = row_key
    if (typeof key === `function`) return validate_id(key(row))
    return validate_id(key === undefined ? undefined : row[key])
  }
  function validate_id(identifier: unknown): RowId {
    if (typeof identifier === `string`) return identifier
    if (typeof identifier === `number` && Number.isFinite(identifier)) return identifier
    throw new TypeError(
      `row_key must return a string or finite number; received ${String(identifier)}`,
    )
  }
  // Row ids are checked as `data` reads them. A pre effect, so this error beats a row
  // checkbox's own ("row_key ... received undefined") in naming the misconfiguration.
  $effect.pre(() => {
    if (row_key === undefined && (show_row_select || highlighted_row_id !== null))
      throw new Error(`row_key is required with show_row_select or highlighted_row_id`)
  })
  // Rows render keyed by id, else by object identity, else (one object listed twice, a
  // duplicate key that crashed the each block) by position
  let has_repeated_rows = $derived(
    row_key === undefined && new Set(data).size < data.length,
  )
  const row_each_key = (row: Row, abs_idx: number): unknown =>
    row_key !== undefined ? get_row_id(row) : has_repeated_rows ? abs_idx : row
  let selected_id_set = $derived(new Set<unknown>(selected_ids))
  const is_row_selected = (row: Row): boolean => selected_id_set.has(get_row_id(row))
  // Shared by the animated and static row loops, which set `hovered` apart from these: a linked
  // hover moving between rows re-applies no row's attributes
  const row_attrs = (row: Row & RowData, abs_idx: number) => ({
    style: row.style,
    // the row's own class goes last: a `false` entry clears an earlier class of its name
    class: [
      {
        selected: show_row_select && is_row_selected(row),
        stripe: striped && abs_idx % 2 === 0,
      },
      row.class,
    ],
    'data-row-idx': abs_idx,
    tabindex: on_row_click ? (is_tab_row(abs_idx) ? 0 : -1) : undefined,
  })
  function toggle_row_select(row: Row) {
    const row_id = get_row_id(row)
    selected_ids = toggle_value(selected_ids, row_id)
  }
  // Ids the header checkbox covers: the current page, else every sorted+filtered row
  let select_all_ids = $derived(
    pagination_config ? row_identities.slice(first_row, row_end) : row_identities,
  )
  let all_page_selected = $derived(
    show_row_select &&
      select_all_ids.length > 0 &&
      select_all_ids.every((identifier) => selected_id_set.has(identifier)),
  )
  function toggle_select_all() {
    if (all_page_selected) {
      const scope_ids = new Set(select_all_ids)
      selected_ids = selected_ids.filter((identifier) => !scope_ids.has(identifier))
    } else
      selected_ids = [
        ...new Set([...selected_ids, ...(select_all_ids as readonly RowId[])]),
      ]
  }

  // === Export ===
  // Selected rows when any are selected (including ones the search or filters hide), else
  // all sorted+filtered rows. Either way in the table's current sort order.
  let export_rows = $derived.by(() => {
    if (!show_row_select || selected_ids.length === 0) return sorted_data
    const selected = data.filter(is_row_selected)
    return sort_criteria.length > 0 ? sort_table_rows(selected, sort_criteria) : selected
  })
  const table_matrix = (read: (val: CellVal) => string): TableMatrix => ({
    headers: cols.map((view) => html_to_text(view.col.label)),
    rows: export_rows.map((row) => cols.map((view) => read(row[view.key]))),
    numeric: cols.map((view) => view.numeric),
  })
  // Presentation formats keep the visible text (`n/a`, `—`), falling back on the value of
  // cells that show none (an icon with a data-sort-value)
  const shown_text = (val: CellVal) => cell_text(val) || value_text(val)
  // The table as an image, and its rows as text: CSV/TSV (data) write missing cells empty,
  // Markdown/LaTeX (presentation) as shown. JSON keeps raw values under stable column ids.
  const export_sources: ExportSources = {
    ...figure_sources(() => container_el),
    csv: () => table_to_text(table_matrix(value_text), `csv`),
    tsv: () => table_to_text(table_matrix(value_text), `tsv`),
    json: () =>
      table_to_json(
        export_rows,
        cols.map((view) => ({ id: view.col.id, key: view.key })),
        // numbers, dates and nested values are kept, string cells as their value text and
        // missing cells as null (as JSON.stringify writes ±Infinity numbers)
        (val) =>
          typeof val === `string` ? value_text(val) || null : is_absent(val) ? null : val,
      ),
    md: () => table_to_text(table_matrix(shown_text), `md`),
    tex: () => table_to_text(table_matrix(shown_text), `tex`),
  }
  const export_panel_sections = $derived(
    export_sections(export_sources, { export_formats, labels: msg.export_panel }),
  )

  // === Column picker ===
  // `visible: false` columns are the picker's Reset baseline
  let toggle_columns = $derived(
    ordered_columns.map((col) => ({
      ...col,
      default_visible: col.visible !== false,
      visible: !hidden_ids.has(col.id),
    })),
  )

  // === Column resize ===
  // The handle captures the pointer, so moves and the release reach it even once the cursor
  // has left the header, and there are no document listeners to unregister.
  let resize = $state<{ col_id: string; start_x: number; start_width: number } | null>(
    null,
  )
  const width_bounds = (col?: Column<Row>): [number, number] => [
    col?.min_width ?? 50,
    col?.max_width ?? 500,
  ]
  const clamp_width = (col_id: string, width: number): number =>
    clamp(width, ...width_bounds(columns_by_id.get(col_id)))
  function start_resize(
    event: PointerEvent & { currentTarget: HTMLElement },
    col_id: string,
  ) {
    event.preventDefault()
    event.stopPropagation()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const start_width = handle.parentElement?.offsetWidth ?? 100
    resize = { col_id, start_x: event.clientX, start_width }
  }
  function resize_to(event: PointerEvent) {
    if (!resize) return
    const width = resize.start_width + event.clientX - resize.start_x
    set_pref(resize.col_id, `width`, clamp_width(resize.col_id, width))
  }
  const end_resize = () => (resize = null)
  // Keyboard counterpart of the drag: arrows step the width 10 px. Enter/Space stop here too,
  // or the header would sort (and Space scroll); Escape and Cmd+C still reach the window.
  function key_resize(
    event: KeyboardEvent & { currentTarget: HTMLElement },
    col_id: string,
  ) {
    if (![`ArrowLeft`, `ArrowRight`, `Enter`, ` `].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.key === `ArrowRight` ? 10 : event.key === `ArrowLeft` ? -10 : 0
    if (!step) return
    const width = prefs_of(col_id).width ?? event.currentTarget.parentElement?.offsetWidth
    set_pref(col_id, `width`, clamp_width(col_id, (width ?? 100) + step))
  }
  // Fits the header and rendered cells, including clipped text. Measuring the other rows would
  // lay out the whole dataset off-screen.
  function autofit_column(event: MouseEvent, col_id: string) {
    event.preventDefault()
    event.stopPropagation()
    const col_idx = cols.findIndex((view) => view.id === col_id)
    const cells =
      scroll_el?.querySelectorAll<HTMLElement>(
        `:scope > table > thead th[data-col-id="${CSS.escape(col_id)}"],
        :scope > table > tbody > tr > td[data-col-idx="${col_idx}"]`,
      ) ?? []
    const widest = Math.max(
      0,
      ...Array.from(cells, (element) => {
        let width = element.scrollWidth + element.offsetWidth - element.clientWidth
        const rich = element.querySelector(`.middle-ellipsis-html`)
        if (rich) {
          const text_width = [...rich.children].reduce(
            (sum, part) => sum + part.scrollWidth,
            0,
          )
          width = Math.max(width, text_width + element.offsetWidth - rich.clientWidth)
        }
        return width
      }),
    )
    if (widest > 0) set_pref(col_id, `width`, clamp_width(col_id, widest + 8))
  }

  // Delegation keeps tooltips across re-rendered cells. Skipped: data-no-tooltip controls (a
  // resize handle's would pop up mid-drag)
  const table_tooltips = tooltip({
    delegate: `[title], [aria-label]:not([data-no-tooltip]), [data-title]`,
  })
</script>

<!-- a described header explains itself in a tooltip on hover, keyboard focus or a tap: its own
registration accepts touch focus, which the shared one ignores, and a click focuses the button
itself since Safari does not focus a tapped button -->
{#snippet column_label(label: string, description?: string)}
  {#if description}
    <button
      type="button"
      data-export-only
      style="all: unset; cursor: pointer"
      title={html_to_text(description)}
      onclick={(event) => event.currentTarget.focus()}
      {@attach tooltip({ touch_focus: true })}>
      {@html render_html(label)}
    </button>
  {:else}
    {@html render_html(label)}
  {/if}
{/snippet}

{#snippet icon_btn(icon: IconData, tip: string, on_click: () => void)}
  <button
    class="icon-btn"
    aria-label={tip}
    onclick={on_click}
    {@attach tooltip({ content: tip, placement: `top` })}>
    <Icon {icon} />
  </button>
{/snippet}

{#snippet plain_text(text: string)}
  {#if text.length > MIDDLE_ELLIPSIS_MIN_LENGTH}
    {const [start, end] = $derived(middle_ellipsis_parts(text))}
    <span class="middle-ellipsis">
      <!-- exports redraw laid-out text, which the pseudo-elements showing the two ends are not -->
      <span class="middle-ellipsis-raw" data-export-only>{text}</span>
      <span
        class="middle-ellipsis-visual"
        data-start={start}
        data-end={end}
        aria-hidden="true"
        data-export-exclude></span>
    </span>
  {:else}
    {text}
  {/if}
{/snippet}

<!-- A number in its column format; when the format dropped digits, a span hands the full value
to the delegated tooltip (otherwise plain text, no extra node) -->
{#snippet num_text(val: number, format: string | undefined)}
  {const text = $derived(format_number(val, format))}
  {const title = $derived(full_value_title(val, text, format))}
  {#if title}<span data-title={title}>{text}</span>{:else}{text}{/if}
{/snippet}

{#snippet sort_hint_element(pos: `top` | `bottom`)}
  {#if hint_config?.position === pos}
    <div
      class={[`sort-hint`, hint_config.class, { permanent: hint_config.permanent }]}
      style={hint_config.style}
      data-export-exclude>
      {hint_config.text}
    </div>
  {/if}
{/snippet}

{#snippet virtual_spacer(height: number)}
  <!-- preserves scroll geometry for the unrendered rows above/below the window -->
  {#if height > 0}
    <tr class="virtual-spacer" aria-hidden="true" style:height="{height}px">
      <td colspan={body_colspan}></td>
    </tr>
  {/if}
{/snippet}

<div
  {@attach table_tooltips}
  {@attach cell_selection}
  {...rest}
  bind:this={container_el}
  class={[`table-container`, rest.class, { 'cell-dragging': selection.dragging }]}
  data-density={density}
  data-export-backdrop>
  {#if show_controls !== `never`}
    <section
      {...controls_props}
      class={[
        [`control-buttons`, `${show_controls}-visible`, controls_props?.class],
        { 'force-visible': controls_active || columns_open || export_pane_open },
      ]}
      data-export-exclude>
      {#if search_config}
        {#if search_expanded || search_query}
          <input
            type="search"
            class="search-input"
            placeholder={search_config.placeholder}
            bind:value={search_query}
            onblur={() => {
              if (!search_query) search_expanded = false
            }} />
          {@render icon_btn(Close, msg.clear_search, () => {
            search_query = ``
            search_expanded = false
          })}
        {:else}
          {@render icon_btn(SearchIcon, msg.search, () => (search_expanded = true))}
        {/if}
      {/if}

      {#if show_column_toggle}
        <!-- the column list and the export pane overlap, so opening one closes the other -->
        <ColumnPicker
          columns={toggle_columns}
          bind:open={
            () => columns_open,
            (open) => {
              columns_open = open
              if (open) export_pane_open = false
            }
          }
          search_text={(col) =>
            [col.id, col.key, html_to_text(col.label), col.description, col.group]
              .filter(Boolean)
              .join(` `)
          }
          on_toggle={({ id: col_id }, visible) => {
            const others = [...hidden_ids].filter((identifier) => identifier !== col_id)
            hidden_columns = visible ? others : [...others, col_id]
          }}
          labels={msg.column_picker}>
          {#snippet trigger({ open })}
            <span
              class={['icon-btn', { active: open }]}
              {@attach tooltip({
                content: msg.column_picker.trigger ?? COLUMN_PICKER_LABELS.trigger,
                placement: `top`,
              })}>
              <Icon icon={Columns} />
            </span>
          {/snippet}
          {#snippet toggle_label({ column })}{@html render_html(column.label)}{/snippet}
          {#snippet description({ column })}
            {@html render_html(column.description ?? ``)}
          {/snippet}
        </ColumnPicker>
      {/if}

      {#if export_panel_sections.length}
        <DraggablePane
          bind:open={
            () => export_pane_open,
            (open) => {
              export_pane_open = open
              if (open) columns_open = false
            }
          }
          closed_icon={ExportVariant}
          position="fixed"
          toggle_props={{
            class: `icon-btn export-toggle`,
            'aria-label': msg.export,
            title: msg.export,
            style: `position: static`,
          }}
          pane_props={{ class: `export-pane`, 'aria-label': msg.export_pane }}>
          {#if export_pane_open}
            <ExportPanel
              sections={export_panel_sections}
              state={export_state}
              bind:png_dpi={export_dpi}
              bind:opaque={export_opaque}
              {on_export}
              labels={{
                copied: msg.copied,
                copy_failed: msg.copy_failed,
                ...msg.export_panel,
              }} />
          {/if}
        </DraggablePane>
      {/if}

      {#if show_row_select && selected_ids.length > 0}
        <button
          class="icon-btn selection-badge"
          onclick={() => (selected_ids = [])}
          aria-label={msg.clear_selected(selected_ids.length)}
          title={msg.clear_selected(selected_ids.length)}>
          <span class="badge">{selected_ids.length}</span>
          <Icon icon={Close} />
        </button>
      {/if}

      {@render controls?.(columns, has_numeric)}
    </section>
  {/if}

  {@render sort_hint_element(`top`)}

  <div
    {...scroll_props}
    class={[
      'table-scroll',
      scroll_props.class,
      {
        'has-scroll': scroll_props.style,
        'no-y-overflow': !y_overflow,
        virtual: virtual_config,
      },
    ]}
    bind:this={scroll_el}
    onscroll={virtual_config ? () => sync_viewport() : undefined}>
    <table
      class="data-table"
      style:--group-header-height="{has_group_header ? group_header_height : 0}px"
      style:margin-right={angled_overhang ? `${angled_overhang}px` : undefined}
      style:margin-left={angled_underhang ? `${angled_underhang}px` : undefined}
      bind:offsetWidth={table_width}>
      <thead>
        {#if has_group_header}
          <tr class="group-header" bind:clientHeight={group_header_height}>
            {#if show_row_select}<th class="select-col"></th>{/if}
            {#if show_row_numbers}<th class="row-num-col"></th>{/if}
            {#each
              cols as { col, id: identifier, pin_class, pin_style }, col_idx (identifier)
            }
              {#if !col.group}
                <th class={pin_class} style={pin_style}></th>
                <!-- once per group, on its first column (ordered_columns keeps groups together) -->
              {:else if visible_columns[col_idx - 1]?.group !== col.group}
                <th
                  colspan={
                    visible_columns.filter((one) => one.group === col.group).length
                  }>
                  {@render column_label(col.group)}
                </th>
              {/if}
            {/each}
          </tr>
        {/if}
        <tr>
          {#if show_row_select}
            <th class="select-col">
              <input
                type="checkbox"
                aria-label={all_page_selected ? msg.deselect_all : msg.select_page}
                data-no-tooltip
                checked={all_page_selected}
                onchange={toggle_select_all} />
            </th>
          {/if}
          {#if show_row_numbers}<th class="row-num-col">{msg.row_number}</th>{/if}
          {#each cols as view (view.id)}
            {const { col, id: col_id, dt_mode } = $derived(view)}
            {const sort_idx = $derived(
              sort.findIndex((entry) => entry.column === col_id),
            )}
            {const sortable = $derived(col.sortable !== false)}
            <th
              data-col-id={col_id}
              tabindex={sortable ? 0 : undefined}
              role="columnheader"
              oncontextmenu={(event) => open_column_context_menu(event, col_id)}
              onclick={(event) => activate_header(event, col)}
              onkeydown={(event) => activate_header(event, col)}
              style={view.head_style}
              class={[
                view.pin_class,
                {
                  angled: col.label_angle !== undefined,
                  'numeric-col': view.right_aligned,
                  'not-sortable': !sortable,
                  resizing: resize?.col_id === col_id,
                  dragging: drag_col_id === col_id,
                  'popover-open': header_popover?.col_id === col_id,
                },
              ]}
              data-drag-side={drag_side(col_id)}
              draggable="true"
              aria-sort={sort[0]?.column === col_id ? `${sort[0].dir}ending` : `none`}
              ondragstart={(event) => handle_drag_start(event, col_id)}
              ondragover={(event) => handle_drag_over(event, col)}
              ondragleave={() => (drag_over_col_id = null)}
              ondrop={(event) => handle_drop(event, col)}
              ondragend={reset_drag_state}
              {@attach view.pin ? track_pinned_width : undefined}>
              {#if col.label_angle !== undefined}
                <span
                  class="angled-label"
                  style:rotate="-{col.label_angle}deg"
                  {@attach track_angled_label(col_id, col.label_angle)}>
                  {@render column_label(col.label, col.description)}
                </span>
              {:else}
                {@render column_label(col.label, col.description)}
              {/if}
              {#if sort_idx !== -1}
                <span style="font-size: 0.8em">
                  {sort[sort_idx]?.dir === `asc` ? `↓` : `↑`}{#if sort.length > 1}
                    <sup>
                      {sort_idx + 1}
                    </sup>
                  {/if}
                </span>
              {/if}
              {#if show_filters && col.filter !== false}
                <ColumnFilter
                  class="header-popover"
                  column={html_to_text(col.label)}
                  labels={msg.column_filter}
                  values={() => data.map((row) => row[view.key])}
                  options={{
                    kind: col.filter || `auto`,
                    get numeric() {
                      return view.numeric
                    },
                    ...cell_readers,
                  }}
                  bind:filter={
                    () => prefs_of(col_id).filter,
                    (filter) => set_pref(col_id, `filter`, filter)
                  }
                  bind:open={
                    () => popover_open(`filter`, col_id),
                    (open) => set_popover(`filter`, col_id, open)
                  } />
              {/if}
              {#if dt_mode}
                <DateTimeFormatMenu
                  col_label={col.label}
                  mode={dt_mode}
                  options={view.dt_options}
                  open={popover_open(`datetime`, col_id)}
                  on_toggle={() =>
                    set_popover(`datetime`, col_id, !popover_open(`datetime`, col_id))
                  }
                  on_change={(mode) => set_pref(col_id, `datetime_format`, mode)}
                  labels={msg} />
              {/if}
              <!-- focusable column resize handle (drag or arrow keys); its click must not sort -->
              <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
              <span
                class="resize-handle"
                onpointerdown={(event) => start_resize(event, col_id)}
                onpointermove={resize_to}
                onpointerup={end_resize}
                onlostpointercapture={end_resize}
                onclick={stop_event}
                onkeydown={(event) => key_resize(event, col_id)}
                ondblclick={(event) => autofit_column(event, col_id)}
                role="separator"
                tabindex="0"
                aria-label={msg.resize_column(html_to_text(col.label))}
                data-no-tooltip
                aria-orientation="vertical"
                aria-valuenow={view.width}
                aria-valuemin={width_bounds(col)[0]}
                aria-valuemax={width_bounds(col)[1]}></span>
            </th>
          {/each}
        </tr>
      </thead>
      <!-- One listener set for every row and cell: pointer/keyboard/focus events identify their
           row and cell from the data-row-idx/data-col-idx they carry instead of a closure per cell -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions (delegated cell navigation and row actions) -->
      <tbody
        bind:this={tbody_el}
        onpointerover={
          on_row_hover ? (event) => report_hover(row_under(event)) : undefined
        }
        onpointerleave={on_row_hover ? () => report_hover(null) : undefined}
        onfocusin={handle_body_focusin}
        oncontextmenu={handle_body_contextmenu}
        onkeydown={
          keyboard_cells || on_row_click
            ? (event) => void handle_body_keydown(event)
            : undefined
        }
        onclick={on_row_click ? row_handler(on_row_click) : undefined}
        ondblclick={on_row_double_click ? row_handler(on_row_double_click) : undefined}>
        {@render virtual_spacer(spacer_top)}
        {#snippet row_cells(row: Row & RowData, abs_idx: number)}
          {const is_tab_stop = $derived(is_tab_row(abs_idx))}
          {const in_selection = $derived(has_selected_cell(abs_idx))}
          {#if show_row_select}
            <td class="select-col">
              <input
                type="checkbox"
                aria-label={msg.select_row(abs_idx + 1)}
                data-no-tooltip
                checked={is_row_selected(row)}
                onchange={() => toggle_row_select(row)} />
            </td>
          {/if}
          {#if show_row_numbers}<td class="row-num-col">{abs_idx + 1}</td>{/if}
          {#each cols as view, col_idx (view.id)}
            {const val = $derived(row[view.key])}
            {const tab_stop_cell = $derived(is_tab_stop && tab_col === col_idx)}
            {const color = $derived(
              view.color ? view.color(finite_num(val)) : NULL_CELL_COLOR,
            )}
            {const date_text = $derived(
              view.dt_mode ? format_datetime_cell(val, view.col, view.dt_mode) : null,
            )}
            <td
              data-col={view.col.label}
              data-row-idx={abs_idx}
              data-col-idx={col_idx}
              class={[
                view.pin_class,
                {
                  'numeric-col': view.right_aligned,
                  'cell-selected': in_selection && selection.has(abs_idx, col_idx),
                  'best-cell': view.best !== null && parse_numeric_val(val) === view.best,
                },
              ]}
              tabindex={keyboard_cells ? (tab_stop_cell ? 0 : -1) : undefined}
              style:--cell-bg={view.col.render_as === `bar` ? null : color.bg}
              style:color={view.col.render_as === `bar` ? null : color.text}
              style={view.cell_style}>
              {#if view.bar}
                {const fraction = $derived(bar_fraction(finite_num(val), view))}
                {#if fraction !== null}
                  <!-- behind the cell text. With `both` the cell is already color.bg, so the
                     bar uses the text color to stay visible. -->
                  <span
                    class="data-bar"
                    aria-hidden="true"
                    style:width="{fraction * 100}%"
                    style:background={
                      view.col.render_as === `both`
                        ? `currentColor`
                        : (color.bg ??
                          `var(--accent-color, light-dark(#3f6db3, cornflowerblue))`)
                    }></span>
                {/if}
              {/if}
              {#if view.col.cell}
                {@render view.col.cell({ row, col: view.col, val })}
              {:else if cell}
                {@render cell({ row, col: view.col, val })}
              {:else if is_absent(val)}
                <!-- data-title feeds the delegated tooltip, so no per-cell attachment -->
                <span data-title={msg.missing_title}>{msg.missing}</span>
              {:else if date_text !== null}
                {@render plain_text(date_text)}
              {:else if typeof val === `number`}
                {@render num_text(val, view.col.format ?? default_num_format)}
              {:else if typeof val === `string` && !is_html_str(val)}
                {@render plain_text(val)}
              {:else}
                <!-- booleans and objects render their text, as cell_text gives it -->
                {const html = $derived(
                  render_html(typeof val === `string` ? val : cell_text(val)),
                )}
                {#key html}
                  <span {@attach ellipsize_html}>{@html html}</span>
                {/key}
              {/if}
            </td>
          {/each}
        {/snippet}
        {#if display_rows.length === 0}
          <tr class="empty-row">
            <td colspan={body_colspan}>{msg.no_data}</td>
          </tr>
        {:else if
          !prefersReducedMotion.current && row_animation_ms > 0 && !virtual_config
        }
          {#each display_rows as row, row_idx (row_each_key(row, first_row + row_idx))}
            {const abs_idx = $derived(first_row + row_idx)}
            <!-- svelte-ignore class_directive_deprecated - a directive updates alone, while a class in the spread would re-run every row's attributes on each highlight change -->
            <tr
              animate:flip={{ duration: row_animation_ms }}
              {...row_attrs(row, abs_idx)}
              class:hovered={
                highlighted_row_id !== null && is_highlighted(get_row_id(row))
              }>
              {@render row_cells(row, abs_idx)}
            </tr>
          {/each}
        {:else}
          {#each display_rows as row, row_idx (row_each_key(row, first_row + row_idx))}
            {const abs_idx = $derived(first_row + row_idx)}
            <!-- svelte-ignore class_directive_deprecated - a directive updates alone, while a class in the spread would re-run every row's attributes on each highlight change -->
            <tr
              {...row_attrs(row, abs_idx)}
              class:hovered={
                highlighted_row_id !== null && is_highlighted(get_row_id(row))
              }>
              {@render row_cells(row, abs_idx)}
            </tr>
          {/each}
        {/if}
        {@render virtual_spacer(spacer_bottom)}
      </tbody>
      {#if summary_stats.length > 0}
        <tfoot>
          <!-- One row per stat over searched/filtered rows. The stat name goes in a leading
               cell when there is one, so a numeric first column keeps its value. -->
          {#each summary_stats as stat (stat)}
            {const stat_name = $derived(msg.summary_stat(stat))}
            <tr class="summary-row">
              {#if show_row_select}
                <td class="select-col">{show_row_numbers ? `` : stat_name}</td>
              {/if}
              {#if show_row_numbers}<td class="row-num-col">{stat_name}</td>{/if}
              {#each
                cols as {
                  col,
                  id: identifier,
                  numeric,
                  stats,
                  pin_class,
                  pin_style,
                }, col_idx (identifier)
              }
                <td class={[pin_class, { 'numeric-col': numeric }]} style={pin_style}>
                  {#if col_idx === 0 && leading_cols === 0}
                    <span class="summary-label">{stat_name}</span>
                  {:else if stats && numeric && stats[stat] != null}
                    <!-- only columns that are numeric throughout get a statistic; a mixed
                         text column would otherwise report a mean of the few parseable cells -->
                    {@render num_text(stats[stat], col.format ?? default_num_format)}
                  {/if}
                </td>
              {/each}
            </tr>
          {/each}
        </tfoot>
      {/if}
    </table>
  </div>

  {@render sort_hint_element(`bottom`)}

  {#if virtual_config && row_count > display_rows.length}
    <div class="row-count-info" data-export-exclude>
      {msg.rendered_rows(display_rows.length, row_count)}
    </div>
  {/if}

  <!-- named by aria-label, as the arrow glyph alone would be its name; the title is its
       tooltip (the aria-label delegate skips buttons with text, glyphs included) -->
  {#snippet page_btn(label: string, name: string, to_page: number, disabled: boolean)}
    <button
      class="page-btn"
      {disabled}
      onclick={() => (current_page = to_page)}
      aria-label={name}
      title={name}>
      {label}
    </button>
  {/snippet}

  {#if pagination_config && (total_pages > 1 || page_sizes)}
    <div class="pagination" data-export-exclude>
      {#if total_pages > 1}
        {@render page_btn(`«`, msg.first_page, 1, page === 1)}
        {@render page_btn(`‹`, msg.previous_page, page - 1, page === 1)}
        <span class="page-info">
          {msg.page}
          <input
            type="number"
            class="page-input"
            aria-label={msg.page}
            min="1"
            max={total_pages}
            value={page}
            onchange={(event) => {
              const val = parseInt(event.currentTarget.value, 10)
              current_page = clamp(Number.isNaN(val) ? 1 : val, 1, total_pages)
              event.currentTarget.value = String(current_page)
            }} />
          {msg.of_pages(total_pages)}
          <span class="row-count">{msg.total_rows(row_count)}</span>
        </span>
        {@render page_btn(`›`, msg.next_page, page + 1, page === total_pages)}
        {@render page_btn(`»`, msg.last_page, total_pages, page === total_pages)}
      {/if}
      {#if page_sizes}
        <select
          class="page-size-select"
          aria-label={msg.rows_per_page}
          value={page_size}
          onchange={(event) => {
            page_size = parseInt(event.currentTarget.value, 10)
            current_page = 1
            pagination_config.on_page_size_change?.(page_size)
          }}>
          {#each page_sizes as size (size)}
            <option value={size}>{msg.page_size(size)}</option>
          {/each}
        </select>
      {/if}
    </div>
  {/if}

  <!-- trigger="none": the right-click targets are the column headers and cells, which
  record which column was hit, so the menu must not also trigger off <body> -->
  <ActionMenu
    trigger="none"
    bind:at={context_menu_at}
    actions={context_menu_actions}
    aria-label={msg.context_menu}
    on_execute={() => (context_menu_col = null)}
    style={[
      `--action-menu-bg: light-dark(#fff, #1e1e1e)`,
      `--action-menu-border: 1px solid light-dark(rgba(0,0,0,0.15), rgba(255,255,255,0.15))`,
      `--action-menu-section-border: 1px solid light-dark(rgba(0,0,0,0.15), rgba(255,255,255,0.15))`,
      `color: light-dark(#333, #eee)`,
      `--action-menu-item-hover-bg: light-dark(rgba(0,0,0,0.06), rgba(255,255,255,0.1))`,
      `--action-menu-item-checked-bg: light-dark(rgba(0,0,0,0.1), rgba(255,255,255,0.15))`,
      `--action-menu-z-index: 200`,
    ].join(`; `)} />
</div>

<style>
  /* Chrome of the header popovers: the inline wrapper and touch halo (ColumnFilter,
     DateTimeFormatMenu), and DateTimeFormatMenu's 14 px trigger and floating select.
     ColumnFilter's scoped trigger and panel rules win, so it's themed via --column-filter-*. */
  :global(.header-popover) {
    display: inline-flex;
    align-items: center;
    margin-left: 3px;
    position: relative;
    vertical-align: middle;
  }
  :global(.header-popover > button) {
    display: inline-grid;
    place-items: center;
    width: 14px;
    height: 14px;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: transparent;
    color: inherit;
    cursor: pointer;
    line-height: 1;
  }
  /* touch: the 14px glyph stays put inside a 24px button (adjacent triggers sit 3px apart, so
     a wider halo would overlap the neighbour); a vertical halo completes the ~32px target */
  @media (pointer: coarse) {
    :global(.header-popover > button) {
      position: relative;
      width: 24px;
      height: 24px;
    }
    :global(.header-popover > button::before) {
      content: '';
      position: absolute;
      inset: -4px 0;
    }
  }
  :global(.header-popover > button:is(:hover, [aria-expanded='true'])) {
    background: light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.16));
  }
  :global(.header-popover > select) {
    border: 1px solid light-dark(rgba(0, 0, 0, 0.12), rgba(255, 255, 255, 0.18));
    border-radius: 4px;
    background: var(--table-header-bg, var(--page-bg, Canvas));
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
    color: inherit;
  }
  /* Density presets feed the same --table-cell-padding consumers can already set,
     so an explicit override still wins over the preset. */
  .table-container[data-density='compact'] {
    --table-density-padding: 0 4pt;
  }
  .table-container[data-density='cosy'] {
    --table-density-padding: 1pt 5pt;
  }
  .table-container[data-density='comfortable'] {
    --table-density-padding: 5pt 8pt;
  }
  .table-container {
    --table-accent: var(--accent-color, light-dark(#3f6db3, cornflowerblue));
    --column-filter-active-color: var(--table-accent);
    --column-filter-panel-bg: var(--table-header-bg, var(--page-bg, Canvas));
    font-size: var(--table-font-size, 0.9em);
    width: fit-content;
    max-width: 100%;
    max-height: inherit;
    margin: 0 auto;
    position: relative;
    display: flex;
    flex-direction: column;
  }
  .table-scroll {
    position: relative;
    overflow: auto;
  }
  /* virtualization windows rows by this box, so it always gets a height limit */
  .table-scroll.virtual {
    max-height: var(--table-virtual-max-height, 70vh);
  }
  .table-scroll.no-y-overflow {
    overflow-y: hidden;
  }
  .table-scroll.has-scroll {
    border: 1px solid light-dark(rgba(0, 0, 0, 0.12), rgba(255, 255, 255, 0.12));
    border-radius: var(--border-radius, 3pt);
  }
  table {
    border-collapse: separate;
    border-spacing: 0;
    display: table; /* Override global display: block to enable sticky headers */
  }
  /* during a cell-range drag, native text selection would fight the rectangle highlight */
  .table-container.cell-dragging {
    cursor: cell;
    user-select: none;
  }
  /* Keep background-image free for the row-hover wash. */
  td.cell-selected {
    box-shadow:
      inset 0 0 0 1px color-mix(in srgb, var(--table-accent) 55%, transparent),
      inset 0 0 0 100vmax color-mix(in srgb, var(--table-accent) 30%, transparent);
  }
  th,
  td {
    padding: var(--table-cell-padding, var(--table-density-padding, 1pt 5pt));
    text-align: var(--table-text-align, left);
    border: var(--table-cell-border, none);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    /* --cell-bg is set inline per cell from column_color; hosts fade fills by setting
       --table-fill-opacity on the container */
    background-color: color-mix(
      in srgb,
      var(--cell-bg, transparent) var(--table-fill-opacity, 100%),
      transparent
    );
  }
  /* Cap data columns without constraining group headers or colspan spacer/empty cells.
     An explicit user-resized min-width still wins over this default maximum. */
  th[data-col-id],
  td[data-col] {
    max-width: var(--table-column-max-width, 20em);
  }
  .middle-ellipsis {
    position: relative;
    display: inline-block;
    max-width: 100%;
    vertical-align: bottom;
  }
  /* The real text stays as one selectable/accessibility string and establishes intrinsic
     width. A pseudo-element overlay handles visual truncation without duplicating DOM text. */
  .middle-ellipsis-raw {
    opacity: 0;
  }
  .middle-ellipsis-visual {
    position: absolute;
    inset: 0;
    display: flex;
    pointer-events: none;
    user-select: none;
    &::before {
      content: attr(data-start);
      flex: 0 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    &::after {
      content: attr(data-end);
      flex: none;
    }
  }
  .table-container :global(:is(.middle-ellipsis-host, .middle-ellipsis-html)) {
    display: inline-flex;
    max-width: 100%;
    min-width: 0;
    vertical-align: bottom;
  }
  .table-container :global(.middle-ellipsis-html) {
    > :global(span:first-child) {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    > :global(span:last-child) {
      flex: none;
    }
  }
  th {
    background: var(--table-header-bg, var(--page-bg, Canvas));
    position: sticky;
    top: 0;
    z-index: 2;
    cursor: pointer;
    user-select: none;
    &:hover {
      background: var(--table-header-hover-bg, var(--surface-bg-hover));
    }
    &.popover-open {
      overflow: visible;
      z-index: 30;
    }
    /* An angled label leans over the next columns' headers, which paint and hit-test later:
       those stay transparent (the sticky thead paints the header background) and pass pointer
       events through their empty space, so a label is clickable along its length. Angled
       headers trade the hover highlight for this. */
    &.angled {
      overflow: visible;
      /* above later, ordinary headers, whose opaque backgrounds would cover the label */
      z-index: 3;
      background: transparent;
      pointer-events: none;
      > :global(*) {
        pointer-events: auto;
      }
    }
    .angled-label {
      position: absolute;
      left: 50%;
      bottom: 0.25em;
      transform-origin: 0 100%;
      white-space: nowrap;
    }
    &.dragging {
      opacity: 0.4;
      cursor: grabbing;
    }
    &[data-drag-side='left'] {
      border-left: 4px solid var(--table-accent);
    }
    &[data-drag-side='right'] {
      border-right: 4px solid var(--table-accent);
    }
    &[draggable='true'] {
      cursor: grab;
    }
    &.not-sortable {
      cursor: default;
    }
  }
  /* with angled labels the whole thead sticks and paints the header background, so body rows
     don't show through the transparent angled cells; every header sits on the bottom line */
  table:has(th.angled) thead {
    position: sticky;
    top: 0;
    z-index: 3;
    background: var(--table-header-bg, var(--page-bg, Canvas));
  }
  thead tr:has(> th.angled) > th {
    vertical-align: bottom;
  }
  /* clears the group-header row above it, which sticks at top: 0 (var unset without one) */
  thead tr:not(.group-header) th {
    top: var(--group-header-height, 0);
  }
  /* Data bars: a proportional fill behind the cell text. Magnitude by length reads more
     precisely than by color and survives color-vision deficiency. */
  td:has(.data-bar) {
    position: relative;
  }
  .data-bar {
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    height: var(--table-data-bar-height, 70%);
    border-radius: 2px;
    opacity: var(--table-data-bar-opacity, 0.35);
    pointer-events: none;
  }
  /* Leaderboard marker for the column's winning value. Outline, not box-shadow: the
     selection ring is a box-shadow at equal specificity, and whichever rule came last
     would erase the other. */
  td.best-cell {
    outline: 2px solid var(--table-best-cell-color, var(--table-accent));
    outline-offset: -2px;
    font-weight: 600;
  }
  th.numeric-col,
  td.numeric-col {
    text-align: var(--table-numeric-text-align, right);
    font-variant-numeric: tabular-nums; /* equal digit widths, so decimals line up */
  }
  /* `left`/`right` is set inline from the measured widths of the pinned columns before it */
  th.pinned,
  td.pinned {
    border-right: 1px solid var(--border-color, #ddd);
  }
  th.pinned-right,
  td.pinned-right {
    border-right: none;
    border-left: 1px solid var(--border-color, #ddd);
  }
  th.pinned {
    z-index: 4; /* Higher than regular th (2) to stay above when both scroll */
  }
  /* Chromium antialiases sticky cell edges at fractional device-pixel row offsets, letting
     columns scrolling beneath bleed through as hairlines. Each cell's background (and
     selection shadow) extends 1px under the next row, which paints over it except in that
     seam; overflow: clip with a 1px clip margin lets the overhang render. */
  td.pinned {
    position: sticky;
    background-color: var(--table-sticky-cell-bg, var(--page-bg, Canvas));
    z-index: 1;
    overflow: clip;
    overflow-clip-margin: 1px;
  }
  td.pinned::before {
    content: '';
    position: absolute;
    inset: 0 0 -1px;
    z-index: -1;
    background: inherit;
    box-shadow: inherit;
  }
  /* the next row would cover the inherited selection outline's bottom edge */
  td.pinned.cell-selected::before {
    bottom: 0;
  }
  /* Stripes follow row_attrs' row index, not :nth-child, which the top virtual spacer row
     would flip. The row paints them under cells' own (column color) backgrounds; a pinned
     cell's stays opaque to occlude columns scrolling beneath it, so it layers the stripe over
     that as an image, under the hover wash. */
  tbody tr {
    --table-cell-stripe: initial; /* nested tables don't inherit an outer cell's stripe */
    &.stripe {
      --table-stripe: var(
        --table-stripe-bg,
        color-mix(in srgb, CanvasText 6%, transparent)
      );
      background-color: var(--table-stripe);
      td.pinned {
        --table-cell-stripe: linear-gradient(var(--table-stripe), var(--table-stripe));
      }
    }
    td.pinned {
      background-image: var(--table-cell-stripe, none);
    }
    &:is(:hover, .hovered) {
      filter: var(--table-row-hover-filter, none);
    }
    &:is(:hover, .hovered) td {
      background-image:
        linear-gradient(
          var(--table-row-hover-bg, rgba(128, 128, 128, 0.16)),
          var(--table-row-hover-bg, rgba(128, 128, 128, 0.16))
        ),
        var(--table-cell-stripe, none);
    }
    &[tabindex] {
      cursor: pointer;
    }
    &:focus-visible {
      outline: 2px solid var(--table-accent);
      outline-offset: -2px;
    }
    /* hosts mark rows of interest with class="highlight" */
    &.highlight {
      background-color: var(--surface-bg-hover) !important;
      &,
      :global(a) {
        color: var(--table-accent) !important;
      }
    }
    /* Inset shadows, not borders or a row background: borders grow the row, and pinned
       cells' opaque backgrounds would hide both. A pinned cell's ::before (which inherits
       this) overhangs 1px under the next row, so its bottom edge sits 1px higher. A cell
       range keeps its own highlight. */
    &.selected td:not(.cell-selected) {
      box-shadow:
        inset 0 1px var(--table-accent),
        inset 0 var(--selected-row-bottom, -1px) var(--table-accent),
        inset 0 0 0 100vmax var(--highlight-bg, rgba(74, 158, 255, 0.15));
    }
    &.selected td.pinned {
      --selected-row-bottom: -2px;
    }
  }
  .group-header th {
    text-align: center;
    border-bottom: 1px solid var(--border-color);
    /* Sticky cells in group header row need higher z-index to clip scrolling group headers */
    &.pinned {
      z-index: 5;
    }
  }
  /* Floating control buttons above the table */
  .control-buttons {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 2px;
    margin-bottom: 1px;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.15s;
  }
  /* keep visible while a dropdown/pane is open */
  .table-container:hover .control-buttons,
  .control-buttons:focus-within,
  .control-buttons.force-visible,
  .control-buttons.always-visible {
    opacity: 1;
    pointer-events: auto;
  }
  @media (hover: none) {
    .control-buttons {
      opacity: 1;
      pointer-events: auto;
    }
  }
  /* .pane-toggle = the settings-pane gear, which sits in the control row and
     must match the other .icon-btn buttons: uniform square ghost buttons */
  .icon-btn,
  .control-buttons > :global(button.pane-toggle) {
    box-sizing: border-box;
    inline-size: 22px;
    block-size: 22px;
    padding: 0;
    border: none;
    border-radius: 3px;
    background: transparent;
    /* dim resting color so the hover jump to full contrast reads clearly */
    color: light-dark(#6b7280, #98a0ae);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: 0.8em;
    transition: color 0.02s linear;
    :global(svg) {
      width: 14px;
      height: 14px;
    }
    /* toolbar buttons give color-only hover feedback — no background shading */
    &:hover {
      background: transparent;
      color: light-dark(#000, #fff);
    }
  }
  .icon-btn.active {
    color: var(--table-accent);
  }
  .selection-badge {
    position: relative;
    /* row-count badge next to the clear icon makes this one wider */
    inline-size: auto;
    padding: 0 4px;
    .badge {
      background: var(--table-accent);
      color: var(--table-badge-color, white);
      font-size: 0.7em;
      padding: 1px 4px;
      border-radius: 8px;
      min-width: 14px;
      text-align: center;
    }
  }
  .search-input {
    padding: 2px 4px;
    border: 1px solid light-dark(rgba(0, 0, 0, 0.15), rgba(255, 255, 255, 0.2));
    border-radius: 3px;
    background: light-dark(rgba(255, 255, 255, 0.9), rgba(0, 0, 0, 0.3));
    color: light-dark(#333, #eee);
    font-size: 0.8em;
    width: 110px;
    box-sizing: border-box;
    &::placeholder {
      color: light-dark(#999, #666);
    }
  }
  .search-input:focus,
  .page-input:focus {
    outline: 1px solid var(--table-accent);
  }
  .sort-hint {
    text-align: center;
    font-size: 0.75em;
    color: var(--text-color-muted);
    padding: 4px 0;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .table-container:hover .sort-hint,
  .sort-hint.permanent {
    opacity: 1;
  }
  .select-col {
    width: 30px;
    text-align: center;
    vertical-align: middle;
    padding: 2px !important;
  }
  /* Spacers stand in for the rows outside the window and carry their whole size as
     height, so any padding or border would overshoot it */
  .virtual-spacer td {
    padding: 0;
    border: none;
  }
  .row-count-info {
    padding: 4px 8px;
    font-size: 0.8em;
    text-align: right;
    color: var(--text-color-muted, #6b7280);
  }
  .pagination {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--border-color);
  }
  .page-btn {
    padding: 4px 10px;
    border: 1px solid var(--border-color, #444);
    border-radius: 4px;
    background: var(--page-bg, Canvas);
    color: inherit;
    cursor: pointer;
    font-size: 1em;
    &:hover:not(:disabled) {
      background: var(--surface-bg-hover, #333);
    }
    &:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
  }
  .page-info {
    font-size: 0.9em;
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .page-input,
  .page-size-select {
    padding: 2px 4px;
    border: 1px solid light-dark(rgba(0, 0, 0, 0.2), rgba(255, 255, 255, 0.2));
    border-radius: 3px;
    background: light-dark(#fff, #333);
    color: inherit;
  }
  .page-input {
    min-width: 1em !important; /* Override global min-width: 40px from app.css */
    font-size: inherit;
    text-align: center;
    appearance: textfield;
    &::-webkit-outer-spin-button,
    &::-webkit-inner-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }
  }
  .page-size-select {
    font-size: 0.9em;
  }
  /* iOS Safari zooms the page when a focused field's font is below 16px */
  @media (pointer: coarse) {
    .search-input,
    .page-input,
    .page-size-select {
      font-size: max(16px, 1em);
    }
  }
  .row-count {
    color: var(--text-color-muted);
    font-size: 0.85em;
  }
  .resize-handle {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: 4px;
    cursor: col-resize;
  }
  .resize-handle:is(:hover, :focus-visible),
  th.resizing .resize-handle {
    background: var(--table-accent);
  }
  .empty-row td {
    text-align: center;
    padding: 2em !important;
    color: var(--text-color-muted, #888);
    font-style: italic;
  }
  .row-num-col {
    text-align: var(--table-row-num-align, right);
    color: var(--text-color-muted, #888);
    font-size: 0.85em;
    width: 2em;
    /* left default matches the th,td --table-cell-padding fallback */
    padding-left: var(--table-row-num-padding-left, 5pt);
    padding-right: var(--table-row-num-padding-right, 8px) !important;
  }
</style>
