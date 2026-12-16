## DataTable

`DataTable` from `svelte-widgets/table` is a ready-made table assembled from the pieces below. Click a header to sort (Shift-click adds sort keys), open a funnel to filter a column, search, show or hide columns, drag a header edge (or focus it and press the arrow keys) to resize, double-click the edge to fit the content, drag a header to reorder it within its group, and right-click a header or cell to pin the column to either edge or copy it. Drag across cells and press Cmd/Ctrl+C to copy them, or export the table as an image (PNG, WebP, JPEG, SVG) or its visible rows as CSV, TSV, JSON, Markdown or LaTeX. `export_formats` picks the formats (`[]` hides the export pane) and `on_export(format, context)` takes over saving.

Bind `sort` (a list of `{ column, dir }` keys in priority order, empty for the data's order) and `hidden_columns` to persist them. A column with `visible: false` starts hidden but stays in the column picker, whose Reset hides it again; `disabled` locks a column's toggle, and `pin` sticks it to the `left` or `right` edge. Attributes for the toolbar go in `controls_props`. To translate the built-in text (toolbar, pagination, context menu, empty state and the nested column picker and filters), pass `labels`, a partial override of `DATA_TABLE_LABELS`.

Number formatting, HTML rendering and cell colors are hooks: `format_number`, `render_html` (cells and labels render as escaped text unless you pass a sanitizer, such as `sanitize_html` from `svelte-widgets/sanitize`, which needs the optional peer dependency `dompurify`) and `column_color` (here shading the mass column), which reruns only when the column's extrema or color domain change, so it needs no caching. MatterViz's `HeatmapTable` wraps `DataTable` with d3 color scales in the same way.

```svelte example id="data-table"
<script lang="ts">
  import { type ColorStats, type Column, DataTable } from 'svelte-widgets/table'

  const rows = [
    { name: `Hydrogen`, symbol: `H`, number: 1, mass: 1.008, state: `gas`, year: 1766 },
    { name: `Helium`, symbol: `He`, number: 2, mass: 4.0026, state: `gas`, year: 1868 },
    { name: `Carbon`, symbol: `C`, number: 6, mass: 12.011, state: `solid`, year: null },
    { name: `Nitrogen`, symbol: `N`, number: 7, mass: 14.007, state: `gas`, year: 1772 },
    { name: `Oxygen`, symbol: `O`, number: 8, mass: 15.999, state: `gas`, year: 1774 },
    { name: `Sodium`, symbol: `Na`, number: 11, mass: 22.99, state: `solid`, year: 1807 },
    { name: `Iron`, symbol: `Fe`, number: 26, mass: 55.845, state: `solid`, year: null },
    {
      name: `Bromine`,
      symbol: `Br`,
      number: 35,
      mass: 79.904,
      state: `liquid`,
      year: 1826,
    },
    {
      name: `Silver`,
      symbol: `Ag`,
      number: 47,
      mass: 107.87,
      state: `solid`,
      year: null,
    },
    {
      name: `Mercury`,
      symbol: `Hg`,
      number: 80,
      mass: 200.59,
      state: `liquid`,
      year: null,
    },
  ]
  const columns: Column<(typeof rows)[number]>[] = [
    { id: `name`, label: `Name`, group: `Identity`, pin: `left`, disabled: true },
    { id: `symbol`, label: `Symbol`, group: `Identity`, visible: false },
    { id: `number`, label: `Z`, group: `Identity`, description: `Atomic number` },
    {
      id: `mass`,
      label: `Mass`,
      group: `Physical`,
      description: `Standard atomic weight in u`,
      better: `lower`,
      highlight_best: true,
    },
    { id: `state`, label: `State`, group: `Physical`, filter: `category` },
    { id: `year`, label: `Discovered`, group: `History`, render_as: `bar` },
  ]
  // at most 45% blue, so the page's text color stays legible on the fill in either theme;
  // a one-row domain (lo === hi) shades fully
  const column_color = (
    col: Column<(typeof rows)[number]>,
    { domain: [lo, hi] }: ColorStats,
  ) =>
    col.id === `mass`
      ? (num: number | null) => ({
          bg:
            num === null
              ? null
              : `color-mix(in srgb, cornflowerblue ${hi === lo ? 45 : (45 * (num - lo)) / (hi - lo)}%, transparent)`,
          text: null,
        })
      : undefined
</script>

<DataTable
  data={rows}
  {columns}
  {column_color}
  striped
  sort={[{ column: `number`, dir: `asc` }]}
  row_key="name"
  show_row_select
  search
  show_filters
  show_column_toggle
  show_controls="always"
  keyboard_cells
  summary={[`mean`, `max`]}
  export_filename="elements"
/>
```

### Angled header labels

Set `label_angle` (degrees, up to 90) on a column to tilt its header label up from the column's center, so a long name no longer sets a narrow column's width. The header row grows to fit the tallest label, and labels lean over the headers to their right.

```svelte example id="data-table-angled"
<script lang="ts">
  import { type Column, DataTable } from 'svelte-widgets/table'

  const rows = [
    { model: `alpha`, accuracy: 0.91, f1: 0.88, latency: 12 },
    { model: `beta`, accuracy: 0.87, f1: 0.9, latency: 8 },
    { model: `gamma`, accuracy: 0.93, f1: 0.85, latency: 21 },
  ]
  const columns: Column<(typeof rows)[number]>[] = [
    { id: `model`, label: `Model` },
    { id: `accuracy`, label: `Balanced accuracy`, label_angle: 45 },
    { id: `f1`, label: `Macro-averaged F1 score`, label_angle: 45 },
    { id: `latency`, label: `Latency (ms)` },
  ]
</script>

<DataTable data={rows} {columns} striped />
```

### Large tables

Past `VIRTUAL_ROW_THRESHOLD` (500, exported from `svelte-widgets/table`) data rows, `DataTable` renders only the rows in view (default `overscan` 10, `min_window` 60), with spacer rows standing in for the rest, so mount time stays flat. The threshold counts rows, not cells, since only rows are windowed (each rendered row renders all its columns), so showing or hiding columns never flips the mode. A virtualized table scrolls inside its own box under a sticky header, capped at `--table-virtual-max-height` (default `70vh`) unless `scroll_props.style` sets a `max-height`. Rows outside the window aren't in the DOM, so find-in-page, printing, DOM queries and server-rendered HTML see only those, column widths can shift as wider or narrower rows scroll in, and `row_animation_ms` is off. Sorting, search, filters, select-all, copy and export still cover every row. Pass `virtual` (`true` or `{ overscan, min_window }`) to virtualize any table, or `virtual={false}` to always render every row. Pagination turns it off. `striped` zebra-stripes rows by index (color: `--table-stripe-bg`), so spacer rows can't flip the stripes the way a `tr:nth-child(odd)` rule does, and pinned columns get the stripe too.

```svelte example id="data-table-large"
<script lang="ts">
  import { DataTable } from 'svelte-widgets/table'

  const data = Array.from({ length: 10_000 }, (_, idx) => ({
    row: idx + 1,
    sine: Math.sin(idx / 50),
    cosine: Math.cos(idx / 50),
  }))
</script>

<DataTable {data} striped />
```

### Pagination

Pass `pagination` (`true` or `{ page_size, page_sizes, on_page_size_change }`, default page size 25) to show one page of rows at a time, with first/previous/next/last buttons, a page number input and, given `page_sizes`, a rows-per-page picker. Sorting, search and filters apply before paging, and select-all covers the current page.

```svelte example id="data-table-paginated"
<script lang="ts">
  import { DataTable } from 'svelte-widgets/table'

  const data = Array.from({ length: 120 }, (_, idx) => ({
    id: idx + 1,
    square: (idx + 1) ** 2,
    parity: idx % 2 ? `odd` : `even`,
  }))
</script>

<DataTable {data} pagination={{ page_size: 10, page_sizes: [10, 25, 50] }} />
```

## Table building blocks

The same parts, for tables that keep their own markup and row model: `ColumnPicker` (show/hide columns), `ColumnFilter` (a per-column range, checklist or substring filter), `CellSelection` with the `cell_range_select` attachment (drag-select cells and copy them as TSV), and serializers to CSV, TSV, JSON, Markdown and LaTeX.

### Composed table

The same interactions as above with your own markup: Shift/Cmd/Ctrl-drag adds cell ranges, and the buttons download the visible rows.

```svelte example id="table-composed"
<script lang="ts">
  import { download } from 'svelte-widgets/browser'
  import {
    CellSelection,
    ColumnFilter,
    ColumnPicker,
    cell_range_select,
    filter_rows,
    table_to_json,
    table_to_text,
    type ColumnFilterValue,
    type TableColumn,
  } from 'svelte-widgets/table'

  type Row = {
    name: string
    symbol: string
    number: number
    mass: number
    state: string
    year: number | null
  }
  const rows: Row[] = [
    { name: `Hydrogen`, symbol: `H`, number: 1, mass: 1.008, state: `gas`, year: 1766 },
    { name: `Helium`, symbol: `He`, number: 2, mass: 4.0026, state: `gas`, year: 1868 },
    { name: `Carbon`, symbol: `C`, number: 6, mass: 12.011, state: `solid`, year: null },
    { name: `Nitrogen`, symbol: `N`, number: 7, mass: 14.007, state: `gas`, year: 1772 },
    { name: `Oxygen`, symbol: `O`, number: 8, mass: 15.999, state: `gas`, year: 1774 },
    { name: `Sodium`, symbol: `Na`, number: 11, mass: 22.99, state: `solid`, year: 1807 },
    { name: `Iron`, symbol: `Fe`, number: 26, mass: 55.845, state: `solid`, year: null },
    {
      name: `Bromine`,
      symbol: `Br`,
      number: 35,
      mass: 79.904,
      state: `liquid`,
      year: 1826,
    },
    {
      name: `Silver`,
      symbol: `Ag`,
      number: 47,
      mass: 107.87,
      state: `solid`,
      year: null,
    },
    {
      name: `Mercury`,
      symbol: `Hg`,
      number: 80,
      mass: 200.59,
      state: `liquid`,
      year: null,
    },
  ]

  type Column = TableColumn & { id: keyof Row; numeric: boolean }
  let columns = $state<Column[]>([
    { id: `name`, label: `Name`, group: `Identity`, numeric: false, disabled: true },
    { id: `symbol`, label: `Symbol`, group: `Identity`, numeric: false },
    {
      id: `number`,
      label: `Z`,
      group: `Identity`,
      numeric: true,
      description: `Atomic number`,
    },
    {
      id: `mass`,
      label: `Mass`,
      group: `Physical`,
      numeric: true,
      description: `Standard atomic weight in u`,
    },
    {
      id: `state`,
      label: `State`,
      group: `Physical`,
      numeric: false,
      description: `Phase at room temperature`,
    },
    { id: `year`, label: `Discovered`, group: `History`, numeric: true, visible: false },
  ])
  let filters = $state<Partial<Record<keyof Row, ColumnFilterValue>>>({})
  let open_filter = $state<keyof Row | null>(null)
  let sort = $state<{ key: keyof Row; dir: 1 | -1 }>({ key: `number`, dir: 1 })

  const visible = $derived(columns.filter((col) => col.visible !== false))
  const collator = new Intl.Collator(undefined, { numeric: true })
  // missing values sink to the bottom in either direction
  const compare = (row_a: Row, row_b: Row): number => {
    const [val_a, val_b] = [row_a[sort.key], row_b[sort.key]]
    if (val_a === null || val_b === null)
      return Number(val_a === null) - Number(val_b === null)
    return sort.dir * collator.compare(String(val_a), String(val_b))
  }
  const shown = $derived(filter_rows(rows, filters).toSorted(compare))
  const cell_text = (row: Row, col: Column): string => String(row[col.id] ?? ``)

  // selection coordinates index `shown` and `visible`, so a re-sort, re-filter or column
  // toggle clears them
  const selection = new CellSelection(() => [shown, visible])

  const toggle_sort = (key: keyof Row) =>
    (sort = { key, dir: sort.key === key && sort.dir === 1 ? -1 : 1 })
  // file extension, button label and MIME type per download format
  const formats = [
    [`csv`, `CSV`, `text/csv`],
    [`tsv`, `TSV`, `text/tab-separated-values`],
    [`json`, `JSON`, `application/json`],
    [`md`, `Markdown`, `text/markdown`],
    [`tex`, `LaTeX`, `application/x-tex`],
  ] as const
  function export_as(format: (typeof formats)[number][0], mime: string) {
    const text =
      format === `json`
        ? table_to_json(shown, visible)
        : table_to_text(
            {
              headers: visible.map((col) => col.label),
              rows: shown.map((row) => visible.map((col) => cell_text(row, col))),
              numeric: visible.map((col) => col.numeric),
            },
            format,
          )
    download(text, `elements.${format}`, mime)
  }
</script>

<div class="toolbar">
  <ColumnPicker bind:columns collapsed_groups={[`History`]} />
  {#each formats as [format, label, mime] (format)}
    <button type="button" onclick={() => export_as(format, mime)}>{label}</button>
  {/each}
  <span>{shown.length} of {rows.length} rows · {selection.size} cells selected</span>
</div>

<div style="overflow-x: auto">
  <table class="demo-table">
    <thead>
      <tr>
        {#each visible as col (col.id)}
          <th
            aria-sort={sort.key === col.id
              ? sort.dir === 1
                ? `ascending`
                : `descending`
              : `none`}
          >
            <button type="button" class="sort" onclick={() => toggle_sort(col.id)}>
              {col.label}{sort.key === col.id ? (sort.dir === 1 ? ` ↑` : ` ↓`) : ``}
            </button>
            <ColumnFilter
              column={col.label}
              values={() => rows.map((row) => row[col.id])}
              options={{ numeric: col.numeric }}
              bind:filter={filters[col.id]}
              bind:open={
                () => open_filter === col.id,
                (open) => (open_filter = open ? col.id : null)
              }
            />
          </th>
        {/each}
      </tr>
    </thead>
    <tbody
      {@attach cell_range_select(selection, {
        cell_text: (row, col) =>
          shown[row] && visible[col] ? cell_text(shown[row], visible[col]) : undefined,
      })}
    >
      {#each shown as row, row_idx (row.symbol)}
        <tr>
          {#each visible as col, col_idx (col.id)}
            <td
              data-row={row_idx}
              data-col={col_idx}
              class={{ numeric: col.numeric, selected: selection.has(row_idx, col_idx) }}
            >
              {row[col.id] ?? `–`}
            </td>
          {/each}
        </tr>
      {:else}
        <tr><td colspan={visible.length}>No rows match the filters</td></tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
    span {
      margin-left: auto;
      opacity: 0.7;
    }
  }
  .demo-table {
    width: 100%;
    border-collapse: collapse;
    user-select: none;
    th,
    td {
      padding: 0.3em 0.6em;
      border-bottom: 1px solid light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.12));
      text-align: left;
      white-space: nowrap;
    }
    .numeric {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .sort {
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      font-weight: 600;
      cursor: pointer;
    }
    td.selected {
      background: color-mix(
        in srgb,
        var(--accent-color, light-dark(#4a7abf, cornflowerblue)) 25%,
        transparent
      );
    }
  }
</style>
```

### Headless pieces

Every part works without the others. Filters are plain data, so `filter_rows(rows, filters)` (or `compile_filter(filter)` for a reusable per-cell test) applies them anywhere, including on a server. Missing cells all share one checklist entry, `''` (labelled `(no value)`, set via `labels.column_filter.no_value`), listed last. `filter_panel(values)` decides which control a column gets: `numeric` when every non-missing value parses as a number, `category` for up to `CATEGORY_LIMIT` (40) distinct values, else `text`, and reads the numeric extent the range inputs show as placeholders. Pass `to_text` and `to_number` when cells hold markup, units or uncertainties (`cell_readers` reads them as `DataTable` does). A `to_text` returns `''` for a missing cell, so hosts with their own placeholders map them to `''`.

**Missing values.** One rule decides what is missing, and `is_missing(val)` exposes it: `null`, `undefined`, `NaN`, invalid dates, blank text, the exact placeholders in `MISSING_PLACEHOLDERS` (by default `n/a`, `N/A`, `NaN`, `nan`, `NAN`, `–` and `—`; an ASCII `-` is a value), and markup whose `data-sort-value` is blank or one of those placeholders, or which has neither a `data-sort-value` nor text (a bare icon). Missing cells sort last in both directions, leave a column numeric, list under `(no value)` and stay out of summaries. Numbers sort before text in both directions, so `timeout` cells stay below a numeric column's values. A usable `data-sort-value` makes any cell a value: `<span data-sort-value="dash">—</span>` reads `—`, and an icon with `data-sort-value="ok"` filters and exports as `ok`. `data-sort-value=""` marks a cell as missing but annotated, e.g. `<span data-sort-value="">n/a <small>no run</small></span>`. `data-sort-value` reads as the browser parses it: quoted or not, with entities decoded (`&minus;3` is −3, `&mdash;` missing). DataTable scans the raw cell string, so attribute-like text inside a cell (`<code>data-sort-value="9"</code>`) also counts as one. Rendering, search and copy use the visible text, so searching `n/a` still finds those rows. Filters, CSV/TSV (`''`) and JSON (`null`) use the value, and Markdown/LaTeX keep the visible text (`n/a`, `—`), except that `null`, `undefined`, `NaN` and invalid-date cells, which render the `missing` label, export empty. `Infinity`, `inf`, `Inf` and `∞`, optionally signed (Python's and Julia's `inf`), read as ±Infinity, while `INF` stays text: they sort at the ends and pass range filters, but get no color or bar and stay out of summaries. Text exports write them as `Infinity`, and JSON writes `null`, since JSON has no infinity.

Hosts with their own placeholders register them once, before any table renders (tables don't re-read cells when the set changes). `relative` date/time cells read like `2h 5m ago`; pass `labels.relative_time` to word them for another language.

```ts
import { MISSING_PLACEHOLDERS } from 'svelte-widgets/table'

MISSING_PLACEHOLDERS.add(`--`).add(`k. A.`)
MISSING_PLACEHOLDERS.delete(`NaN`) // keep NaN text as a value
```

```ts
import { CellSelection, compile_filter, table_to_text } from 'svelte-widgets/table'

compile_filter({ kind: `numeric`, min: 1, max: 2 })(`1.5`) // true
compile_filter({ kind: `text`, text: `e2o` })(`Fe2O3`) // true

const selection = new CellSelection()
selection.start_drag({ row: 0, col: 0 }, false)
selection.extend_drag({ row: 1, col: 1 })
selection.end_drag()
selection.size // 4
selection.to_tsv((row, col) => `r${row}c${col}`) // `r0c0\tr0c1\nr1c0\tr1c1`
// out-of-range cells (text undefined) are skipped
selection.to_tsv((row, col) => (row < 1 ? `r${row}c${col}` : undefined)) // `r0c0\tr0c1`

table_to_text(
  { headers: [`Name`, `Z`], rows: [[`Iron`, `26`]], numeric: [false, true] },
  `md`,
)
// | Name | Z |
// | :--- | ---: |
// | Iron | 26 |
```

Selection coordinates index your current rows and columns, so the selection must clear whenever those change (sort, filter, hiding or reordering columns). Pass `new CellSelection(() => [rows, columns])` to clear it whenever they are reassigned (spread arrays you mutate in place: `() => [...rows, ...columns]`), or call `selection.clear()` yourself. A forgotten clear doesn't throw, as long as `cell_text` returns `undefined` for cells out of range.

### Main API

| Export                                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ColumnPicker`                            | `bind:columns` of `TableColumn` (`id`, `label`, `group`, `description`, `visible`, `default_visible`, `disabled`). Sections by `group` (`bind:collapsed_groups`), searches past `search_threshold` columns, resets per section or globally to each column's default. Snippets: `trigger`, `header`, `toggle_label`, `description`. `on_toggle(column, visible)` reports every change, resets included. `on_open`/`on_close` report `{ via }` (`trigger`, `dismiss` or `programmatic`), never on mount. |
| `ColumnFilter`                            | `bind:filter` (a `ColumnFilterValue`) and `bind:open` for the `column` it names. `values()` is read lazily while open; `options` (what `filter_panel` takes: `kind`, `numeric`, `category_limit` and the cell readers) and `format_bound` tune the panel. Snippets: `trigger`, `option`. `on_open`/`on_close` as for `ColumnPicker`.                                                                                                                                                                   |
| `CellSelection`                           | Reactive rectangles with `has(row, col)`, `size`, `start_drag` / `extend_drag` / `end_drag`, `step` for Shift+arrow growth, `clear` and `to_tsv`. The optional constructor argument reads the rows and columns, clearing the selection when they change.                                                                                                                                                                                                                                               |
| `cell_range_select(selection, options)`   | Attachment wiring pointer drags, Escape, outside presses and copy events (Cmd/Ctrl+C, Edit > Copy, given `cell_text`) onto cells marked `data-row` / `data-col` (or your own `cell_at`). Touch presses scroll instead of selecting.                                                                                                                                                                                                                                                                    |
| `table_to_text(matrix, format)`           | CSV (RFC 4180 via `svelte-widgets/format`), TSV, Markdown or LaTeX from a `TableMatrix` of plain-text headers and rows.                                                                                                                                                                                                                                                                                                                                                                                |
| `table_to_json(rows, columns, to_value?)` | Rows as objects keyed by stable column IDs, so renamed or repeated headers never collide.                                                                                                                                                                                                                                                                                                                                                                                                              |

Both components take `labels` for translation, `class`, `style` and other attributes on their root, and CSS custom properties prefixed `--column-picker-` and `--column-filter-` (see [theming](theming)).
