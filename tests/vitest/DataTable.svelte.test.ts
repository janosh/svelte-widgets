import type {
  IndexedRows,
  CellColor,
  CellSnippetArgs,
  ColorStats,
  ColumnPrefs,
  Column,
  DataTableLabels,
  DateTimeFormatMode,
  RowData,
  RowId,
  SummaryStat,
  TableSort,
} from '#lib/table/index.ts'
import DateTimeFormatMenu from '#lib/table/DateTimeFormatMenu.svelte'
import DataTable from '#lib/table/DataTable.svelte'
import * as table_data from '#lib/table/data.ts'
import data_table_source from '#lib/table/DataTable.svelte?raw'
import * as data_table_module from '#lib/table/data-table.ts'
import * as table_index from '#lib/table/index.ts'
import {
  CellSelection,
  DATA_TABLE_LABELS,
  VIRTUAL_ROW_THRESHOLD,
} from '#lib/table/index.ts'
import { audit_a11y } from '#lib/a11y.ts'
import { html_to_text, is_plain_object } from '#lib/utils.ts'
import type { Component, ComponentProps } from 'svelte'
import { createRawSnippet, flushSync, tick } from 'svelte'
import * as animations from 'svelte/animate'
import { prefersReducedMotion } from 'svelte/motion'
import {
  afterAll,
  assert,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  onTestFinished,
  vi,
} from 'vite-plus/test'
import {
  click,
  create_element,
  doc_query,
  drag_event,
  fire_input,
  hover,
  pointer_event,
  press_key,
  raw_snippet,
  render,
  resize_observers,
  stub_prop,
  stub_resize_observer,
} from './index.ts'

// === Environment (ported from MatterViz's HeatmapTable tests) ===

// happy-dom has no layout engine and reports 0 for both by default
Object.defineProperties(HTMLElement.prototype, {
  clientWidth: { get: () => 800, configurable: true },
  clientHeight: { get: () => 600, configurable: true },
})

// report a size on observe; tests call resize_observers.resize() for later measurements
beforeEach(() => {
  stub_resize_observer((target, observer) =>
    queueMicrotask(() => {
      if (observer.targets.has(target)) observer.fire(target)
    }),
  )
})

const write_clipboard = vi
  .fn<(text: string) => Promise<void>>()
  .mockResolvedValue(undefined)
afterAll(stub_prop(navigator, `clipboard`, { writeText: write_clipboard }))

// === Helpers ===

// Throws on a missing target so a stale selector cannot pass as a no-op
const fire = async (
  target: EventTarget | null | undefined,
  event: Event,
): Promise<void> => {
  if (!target) throw new Error(`event target for ${event.type} not found`)
  target.dispatchEvent(event)
  await tick()
}
// Assigns reactive props, then flushes the update
const update = async <State extends object>(state: State, changes: Partial<State>) => {
  Object.assign(state, changes)
  await tick()
}
// press_key, then flush the update; returns the (cancelable) event
const press = async (
  target: EventTarget,
  key: string,
  init?: KeyboardEventInit,
): Promise<KeyboardEvent> => {
  const event = press_key(target, key, init)
  await tick()
  return event
}

// Counts how often Svelte re-reads each element's attribute cache, i.e. re-applies its
// attributes, from now on
const count_attribute_updates = (elements: Element[]): number[] => {
  const counts = elements.map(() => 0)
  for (const [idx, element] of elements.entries()) {
    // happy-dom keeps its own Symbol(attributes) too: Svelte's is a plain record
    const key = Object.getOwnPropertySymbols(element).find(
      (sym) =>
        sym.description === `attributes` && is_plain_object(Reflect.get(element, sym)),
    )
    if (!key) throw new Error(`${element.tagName} has no Svelte attribute cache`)
    let cache: unknown = Reflect.get(element, key)
    Object.defineProperty(element, key, {
      get: () => {
        counts[idx]++
        return cache
      },
      set: (value: unknown) => {
        cache = value
      },
      configurable: true,
    })
  }
  return counts
}

// vp lint sees .svelte imports as nongeneric; specialize only row-dependent props for mount.
type TableProps<Row extends object = RowData> = Omit<
  ComponentProps<typeof DataTable>,
  `data` | `columns` | `cell` | `row_key` | `on_row_click` | `on_row_double_click`
> & {
  data: Row[] | IndexedRows<Row>
  columns?: Column<Row>[]
  cell?: Column<Row>[`cell`]
  row_key?: Extract<keyof Row, string> | ((row: Row) => RowId)
  on_row_click?: (event: MouseEvent | KeyboardEvent, row: Row) => void
  on_row_double_click?: (event: MouseEvent, row: Row) => void
}
// Test markup is trusted, so it renders as written (hosts pass a sanitizer instead)
const trusted_html = (html: string): string => html
// Mounts with plain `props` plus live accessors for `state`'s keys, so the table's bindable
// props write back into a test-owned $state object. Unmounts when the test ends (clearing the
// body alone leaves open menus' document-level Escape layers registered, swallowing later
// tests' keys); returns an early unmount.
const mount_table = (
  props: Partial<TableProps>,
  state: Partial<TableProps> = {},
): (() => Promise<void>) => {
  const live_props = Object.keys(state).map((key): [string, PropertyDescriptor] => [
    key,
    {
      get: (): unknown => Reflect.get(state, key),
      set: (value: unknown) => Reflect.set(state, key, value),
      enumerable: true,
    },
  ])
  return render(
    DataTable as Component<Partial<TableProps>>,
    Object.defineProperties(
      Object.assign(props, { render_html: props.render_html ?? trusted_html }),
      Object.fromEntries(live_props),
    ),
  )
}

// A cell held outside the row's enumerable fields, invisible to Object.keys/values.
class GetterRow {
  [key: string]: RowData[string]
  readonly #value: number
  constructor(value: number) {
    this.#value = value
  }
  get B() {
    return this.#value
  }
}

const plain_columns = (...labels: string[]): Column[] =>
  labels.map((label) => ({ id: label, label }))
// A grouped column whose ID qualifies its label, reading `key` from rows when given
const grouped = (label: string, group: string, key?: string): Column => ({
  id: `${label} (${group})`,
  label,
  group,
  ...(key && { key }),
})
const value_rows = (values: readonly RowData[string][]): RowData[] =>
  values.map((value, idx) => ({ Name: String.fromCodePoint(65 + idx), Value: value }))

// Whitespace-collapsed text of every element matching the selector
const texts = (selector: string): (string | undefined)[] =>
  [...document.querySelectorAll(selector)].map((elem) =>
    elem.textContent?.replaceAll(/\s+/g, ` `).trim(),
  )
const col_values = (col_name: string) => texts(`td[data-col="${col_name}"]`)
// the column's cell in the first row
const col_cell = (col_name: string) => doc_query(`td[data-col="${col_name}"]`)
const cell_at = (row_idx: number, col_idx: number) =>
  doc_query<HTMLTableCellElement>(
    `td[data-row-idx="${row_idx}"][data-col-idx="${col_idx}"]`,
  )
const n_selected = () => document.querySelectorAll(`td.cell-selected`).length
const row_at = (row_idx: number) => doc_query(`tbody tr[data-row-idx="${row_idx}"]`)
const header_of = (col_id: string) => doc_query(`th[data-col-id="${col_id}"]`)
const summary_cells = () => texts(`tfoot .summary-row td`)
const select_boxes = () =>
  document.querySelectorAll<HTMLInputElement>(`td.select-col input`)
// Right-click a header or cell, then pick the context-menu item whose text matches
const open_context_menu = (target: Element | null) =>
  fire(target, pointer_event(`contextmenu`, 0, 0, { button: 2 }))
const menu_item = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>(`.action-menu button`)].find((btn) =>
    btn.textContent?.includes(label),
  )

// A non-empty search_query is debounced 150 ms before it reaches the filter (clearing is
// not). Call vi.useFakeTimers() before mounting, so the wait costs no wall clock.
const settle_search = async (state: { search_query: string }, query: string) => {
  state.search_query = query
  flushSync() // let the debounce effect schedule its timer before advancing
  await vi.advanceTimersByTimeAsync(150)
  await tick()
}

describe(`DataTable`, () => {
  it(`accepts named row interfaces with typed keys and cell callbacks`, () => {
    interface Measurement {
      id: number
      score: number
    }
    const cell = createRawSnippet((args: () => CellSnippetArgs<Measurement>) => ({
      render: () => {
        expectTypeOf(args().row).toEqualTypeOf<Measurement>()
        return `<span>${args().row.score}</span>`
      },
    }))
    expectTypeOf<Column<Measurement>[`key`]>().toEqualTypeOf<`id` | `score` | undefined>()
    expectTypeOf<{ id: `missing_score`; label: `Score` }>().not.toExtend<
      Column<Measurement>
    >()
    expectTypeOf<{ id: `display`; key: `score`; label: `Score` }>().toExtend<
      Column<Measurement>
    >()
    render(DataTable as Component<TableProps<Measurement>>, {
      data: [{ id: 1, score: 42 }],
      columns: [{ id: `value`, key: `score`, label: `Score`, cell }],
      row_key: `id`,
    })
    expect(col_values(`Score`)).toEqual([`42`])
  })

  const sample_data = [
    { Model: `Model A`, Score: 0.95, Value: 100 },
    { Model: `Model B`, Score: 0.85, Value: 200 },
    { Model: `Model C`, Score: 0.75, Value: 300 },
  ]

  const sample_columns: Column[] = [
    { id: `Model`, label: `Model`, pin: `left` },
    { id: `Score`, label: `Score`, better: `higher`, format: `.2f` },
    { id: `Value`, label: `Value`, better: `lower` },
  ]

  const mount_sample = (
    props: Partial<TableProps> = {},
    state: Partial<TableProps> = {},
  ) => mount_table({ data: sample_data, columns: sample_columns, ...props }, state)

  // an unformatted number goes through format_locale with sci_range [1e-3, 1e15), pinned in
  // format.test.ts: 1e-300 printed as 302 characters
  it(`default format_number applies d3 specs, else locale or scientific digits`, () => {
    mount_table({
      data: value_rows([0.95, 0.85, 1e-300, -12345.678]),
      columns: [
        ...plain_columns(`Value`),
        { id: `Percent`, key: `Value`, label: `Percent`, format: `.1%` },
      ],
    })
    expect(col_values(`Value`)).toEqual([`0.95`, `0.85`, `1e-300`, `−12,346`])
    expect(col_values(`Percent`).slice(0, 2)).toEqual([`95.0%`, `85.0%`])
  })

  // the delegated tooltip's data-title gives a number cell's full value where the format
  // rounded it, in body and summary rows; missing values keep their n/a note
  it(`titles rounded number cells with their full value`, () => {
    mount_table({
      data: [
        { Plain: 0.12345, Fixed: 0.956 },
        { Plain: 12345, Fixed: 3 },
        { Plain: Infinity, Fixed: 0.95 },
        { Plain: NaN, Fixed: null },
      ],
      columns: [
        ...plain_columns(`Plain`),
        { id: `Fixed`, label: `Fixed`, format: `.2f` },
      ],
      summary: true,
    })
    const cells = (selector: string) =>
      Array.from(document.querySelectorAll(selector), (td) => [
        td.textContent?.trim(),
        td.querySelector(`[data-title]`)?.getAttribute(`data-title`),
      ])
    expect(cells(`td[data-col="Plain"]`)).toEqual([
      [`0.123`, `0.12345`],
      [`12,345`, undefined],
      [`∞`, undefined],
      [`n/a`, `Not available`],
    ])
    expect(cells(`td[data-col="Fixed"]`)).toEqual([
      [`0.96`, `0.956`],
      [`3.00`, undefined],
      [`0.95`, undefined],
      [`n/a`, `Not available`],
    ])
    expect(cells(`tfoot td`)).toEqual([
      [`mean`, undefined],
      [`1.64`, `1.63533333333333`], // the mean (0.956 + 3 + 0.95) / 3 to 15 digits
    ])
  })

  // A stand-in host coloring: each value gets its own fill, so tests can tell cells apart
  const value_color = (): ((num: number | null) => CellColor) => (num) => ({
    bg: num === null ? null : `rgb(${num} 0 0)`,
    text: num === null ? null : `white`,
  })

  // Scores are deterministic but shuffled (37 is coprime to 50)
  const large_data = Array.from({ length: 50 }, (_, idx) => ({
    Model: `Model ${idx + 1}`,
    Score: ((idx * 37) % 50) / 50,
    Value: idx * 10,
  }))

  const toggle_export_pane = () => click(`button[aria-label="Export"]`)

  it.each([false, true])(
    `renders table structure, hidden columns and row numbers=%s`,
    (show_row_numbers) => {
      const columns = [
        ...sample_columns,
        { id: `Hidden`, label: `Hidden`, visible: false },
      ]
      const warn = vi.spyOn(console, `warn`).mockImplementation(() => {})
      mount_sample({ columns, show_row_numbers })
      // only the column whose key is in no row warns (it would render all n/a)
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        `DataTable column Hidden: key Hidden is in no row`,
      )
      const model_cols = [`Model`, `Score`, `Value`]
      expect(texts(`th`)).toEqual(show_row_numbers ? [`#`, ...model_cols] : model_cols)
      expect(document.querySelectorAll(`tbody tr`)).toHaveLength(3)
      expect(texts(`td.row-num-col`)).toEqual(show_row_numbers ? [`1`, `2`, `3`] : [])
      for (const absent of [
        `tbody tr[tabindex]`, // no on_row_click
        `td[data-col="Hidden"]`,
        `tfoot`,
        `.empty-row`,
        `.sort-hint`,
        `.pane-toggle:not([aria-label="Export"])`, // export is the one pane shown unasked
      ])
        expect(document.querySelector(absent), absent).toBeNull()
      expect(document.querySelector(`button[aria-label="Export"]`)).not.toBeNull()
    },
  )

  it(`preserves both ends, markup and links of long cells for middle ellipsis`, async () => {
    const identifier = `prefix-middle-suffix`
    // The flag must land wholly in the 8-grapheme suffix. Code-point slicing would retain
    // only its second regional indicator and this exact assertion would fail.
    const unicode_id = `long-prefix-value🇩🇪1234567`
    const symbols = `research & development < threshold`
    const row = $state({
      ID: identifier,
      Unicode: unicode_id,
      Symbols: symbols,
      Short: `🇩🇪`,
      Rich: `<strong data-sort-value="7">rich-markup</strong>`,
      Linked: `<span title="Full details" data-sort-value="42"><a href="/dataset">prefix &amp; ${unicode_id}</a></span>`,
    })
    mount_table({
      data: [row],
      columns: plain_columns(`ID`, `Unicode`, `Symbols`, `Short`, `Rich`, `Linked`),
    })

    const id_cell = col_cell(`ID`)
    const visual = doc_query(`td[data-col="ID"] .middle-ellipsis-visual`)
    expect(id_cell.textContent?.trim()).toBe(identifier)
    expect([visual.dataset.start, visual.dataset.end]).toEqual([
      `prefix-middl`,
      `e-suffix`,
    ])
    expect(visual.getAttribute(`aria-hidden`)).toBe(`true`)
    const unicode_visual = doc_query(`td[data-col="Unicode"] .middle-ellipsis-visual`)
    expect([unicode_visual.dataset.start, unicode_visual.dataset.end]).toEqual([
      `long-prefix-value`,
      `🇩🇪1234567`,
    ])
    const symbols_cell = col_cell(`Symbols`)
    expect(symbols_cell.textContent?.trim()).toBe(symbols)
    expect(symbols_cell.querySelector(`.middle-ellipsis`)).not.toBeNull()
    // Short strings stay as one text node, avoiding needless wrappers and grapheme splitting.
    expect(col_cell(`Short`).querySelector(`.middle-ellipsis`)).toBeNull()
    // Rich cells retain their sanitized markup instead of being flattened for truncation.
    const rich = doc_query(`td[data-col="Rich"] strong`)
    expect([rich.textContent, rich.dataset.sortValue]).toEqual([`rich-markup`, `7`])
    const linked_cell = col_cell(`Linked`)
    // cells carry no data-sort-value of their own: sorting reads the row values, and only
    // markup the host wrote (the Rich and Linked wrappers) keeps one
    for (const cell of [id_cell, rich.closest(`td`), linked_cell])
      expect(cell?.hasAttribute(`data-sort-value`)).toBe(false)
    // the link crossing the split clips inside itself: still one link (one hover state, name
    // and tab stop), its wrappers marked to shrink with it
    const clipped = doc_query(`td[data-col="Linked"] .middle-ellipsis-html`)
    expect(clipped.tagName).toBe(`A`)
    expect(linked_cell.querySelectorAll(`a`)).toHaveLength(1)
    expect(clipped.getAttribute(`href`)).toBe(`/dataset`)
    expect(clipped.textContent).toBe(`prefix & ${unicode_id}`)
    expect(clipped.lastElementChild?.textContent).toBe(`🇩🇪1234567`)
    const wrapper = doc_query(`td[data-col="Linked"] [title]`)
    expect(wrapper.classList.contains(`middle-ellipsis-host`)).toBe(true)
    expect(wrapper.getAttribute(`data-sort-value`)).toBe(`42`)
    expect(wrapper.parentElement?.dataset.title).toBe(`prefix & ${unicode_id}`)
    clipped.dispatchEvent(new FocusEvent(`focusin`, { bubbles: true }))
    expect(doc_query(`.custom-tooltip .tooltip-content`).textContent).toBe(`Full details`)
    // Auto-fit must measure the hidden prefix too, not just the clipped cell width.
    Object.defineProperty(clipped.children[0], `scrollWidth`, { value: 250 })
    Object.defineProperty(clipped.children[1], `scrollWidth`, { value: 50 })
    Object.defineProperty(linked_cell, `offsetWidth`, { value: linked_cell.clientWidth })
    await fire(
      header_of(`Linked`).querySelector(`.resize-handle`),
      pointer_event(`dblclick`, 0, 0),
    )
    expect(header_of(`Linked`).style.width).toBe(`308px`)
    row.Linked = `<strong>short update</strong>`
    await tick()
    expect(linked_cell.querySelector(`.middle-ellipsis-html`)).toBeNull()
    expect(linked_cell.textContent?.trim()).toBe(`short update`)
    expect(linked_cell.querySelector(`strong`)?.textContent).toBe(`short update`)
  })

  // Rows were skipped unless some column's key held a value, so cell-snippet columns (whose
  // id is no row field) showed "No data", and sparse rows vanished from counts and export
  it.each([
    [`only cell-snippet columns`, [], [{ a: 1 }, { a: 2 }]],
    [
      `a row with no value in any plain column`,
      [`Model`],
      [{ Model: `A` }, { other: 1 }],
    ],
  ])(`keeps every row with %s`, (_desc, plain, data) => {
    const cell = createRawSnippet((args: () => CellSnippetArgs) => ({
      render: () => `<span class="snippet">${JSON.stringify(args().row)}</span>`,
    }))
    const columns = [
      ...plain_columns(...plain),
      { id: `summary`, label: `Summary`, cell },
    ]
    mount_table({ data, columns, pagination: true })
    expect(document.querySelector(`.empty-row`)).toBeNull()
    expect(document.querySelectorAll(`tbody tr[data-row-idx]`)).toHaveLength(data.length)
    expect(texts(`.snippet`)).toEqual(data.map((row) => JSON.stringify(row)))
  })

  // The component never writes data or show_row_numbers, so neither is bindable
  it(`declares exactly the props it writes as bindable`, () => {
    const bindable = data_table_source.matchAll(/(?<prop>\w+)(?:: \w+)? = \$bindable\(/g)
    expect(new Set([...bindable].map(({ groups }) => groups?.prop))).toEqual(
      new Set([
        `column_order`,
        `column_prefs`,
        `container_el`,
        `hidden_columns`,
        `search_query`,
        `selected_ids`,
        `sort`,
        `visible_rows`,
      ]),
    )
  })

  it(`keeps DataTable's internal helpers out of the public table module`, () => {
    for (const name of [`escape_markup`, `full_value_title`])
      expect([name in table_data, name in table_index], name).toEqual([true, false])
  })

  it(`does not loop when data rows carry no discoverable column keys`, () => {
    mount_table({ data: [{ style: `color: red` }, {}], columns: [] })
    expect(document.querySelectorAll(`thead th`)).toHaveLength(0)
  })

  it(`delegates plain-text tooltips across cell re-renders`, async () => {
    const cell = (text: string, tip: string) => `<span title="${tip}">${text}</span>`
    const unsafe_title = `&lt;img src=x onerror=alert(1)&gt;unsafe`
    const rows: RowData[] = $state([
      { Model: cell(`alpha`, `tip alpha v1`), Score: 1 },
      {
        Model: cell(`beta`, `tip beta v1`),
        Score: `<span title="${unsafe_title}">2</span>`,
      },
    ])
    mount_table({ data: rows, columns: plain_columns(`Model`, `Score`) })

    const unsafe_cell = doc_query(`td[data-col="Score"] span[title]`)
    unsafe_cell.dispatchEvent(new FocusEvent(`focusin`, { bubbles: true }))
    const tooltip_content = doc_query(`.custom-tooltip .tooltip-content`)
    expect(tooltip_content.querySelector(`img`)).toBeNull()
    expect(tooltip_content.textContent).toBe(`<img src=x onerror=alert(1)>unsafe`)

    const activate_tooltip = (expected_title: string) => {
      const alpha = doc_query(`td[data-col="Model"] span[title]`)
      expect(alpha.getAttribute(`title`)).toBe(expected_title)
      alpha.dispatchEvent(new FocusEvent(`focusin`, { bubbles: true }))
      expect(alpha.getAttribute(`title`)).toBeNull()
    }

    activate_tooltip(`tip alpha v1`)

    rows[0].Model = cell(`alpha`, `tip alpha v2`)
    await tick()
    activate_tooltip(`tip alpha v2`)
  })

  describe(`Sorting and Data Updates`, () => {
    it.each([
      { row_animation_ms: 300, reduced: false, virtual: false, duration: 300 },
      { row_animation_ms: 0, reduced: false, virtual: false, duration: 0 },
      { row_animation_ms: 300, reduced: true, virtual: false, duration: 0 },
      { row_animation_ms: 300, reduced: false, virtual: true, duration: 0 },
    ])(
      `sorts missing values with row animation $duration ms ($reduced/$virtual)`,
      async ({ row_animation_ms, reduced, virtual, duration }) => {
        const flip = vi.spyOn(animations, `flip`).mockReturnValue({ duration: 0 })
        vi.spyOn(prefersReducedMotion, `current`, `get`).mockReturnValue(reduced)
        const bounds = vi
          .spyOn(HTMLTableRowElement.prototype, `getBoundingClientRect`)
          .mockImplementation(function (this: HTMLTableRowElement) {
            return new DOMRect(0, this.rowIndex * 20, 200, 20)
          })
        const data = [
          { Model: `A`, Score: undefined, Value: 100 },
          { Model: `B`, Score: 0.85, Value: undefined },
          { Model: `C`, Score: 0.75, Value: 300 },
        ]

        mount_table({ data, columns: sample_columns, row_animation_ms, virtual })

        const value_header = document.querySelectorAll(`th`)[2]
        // Missing values stay last in both sort directions.
        for (const expected of [
          [`100`, `300`, `n/a`],
          [`300`, `100`, `n/a`],
        ]) {
          await click(value_header)
          expect(col_values(`Value`)).toEqual(expected)
        }
        if (duration) {
          await vi.waitFor(() => expect(flip).toHaveBeenCalled())
          expect(
            flip.mock.calls.every(([, , params]) => params?.duration === duration),
          ).toBe(true)
        } else {
          expect(flip).not.toHaveBeenCalled()
          expect(bounds).not.toHaveBeenCalled()
        }
      },
    )

    it(`maintains sort state on data updates`, async () => {
      const state = $state({ data: sample_data })
      mount_sample({}, state)
      await click(document.querySelectorAll<HTMLElement>(`th`)[1]) // sort by Score
      await update(state, {
        data: [{ Model: `D`, Score: 0.65, Value: 400 }, ...sample_data],
      })
      expect(col_values(`Score`)).toEqual([`0.95`, `0.85`, `0.75`, `0.65`])
      state.data[0].Score = 0.99
      await tick()
      expect(col_values(`Score`)).toEqual([`0.99`, `0.95`, `0.85`, `0.75`])
    })

    // Svelte already skips DOM writes of unchanged values, so beyond node identity and DOM
    // mutations this counts each column's td attribute-effect runs through a `label` getter
    // (every td reads it for data-col): stable column views keep other columns' cells idle.
    it(`updates one cell in place, repainting its column only when the color range moves`, () => {
      const label_reads: Record<string, number> = {}
      const columns = [`name`, `count`, `energy`, `phase`].map((id): Column => ({
        id,
        get label() {
          label_reads[id] = (label_reads[id] ?? 0) + 1
          return id
        },
        ...(id === `energy` && { better: `higher`, highlight_best: true }),
      }))
      // A plain host hook, returning a new function per call: the table calls it again only
      // when the column's color stats change. Count stays unpainted.
      const color_calls: string[] = []
      const plain_color = (col: { id: string }, { domain: [lo, hi] }: ColorStats) => {
        color_calls.push(col.id)
        if (col.id === `count`) return undefined
        return (num: number | null): CellColor => ({
          bg: `rgb(${num} ${lo} ${hi})`,
          text: null,
        })
      }
      let data = $state.raw(
        Array.from({ length: 20 }, (_, idx) => ({
          name: `row ${idx}`,
          count: idx * 3,
          energy: idx / 4,
          phase: [`solid`, `liquid`, `gas`][idx % 3],
        })),
      )
      mount_table({
        get data() {
          return data
        },
        columns,
        row_key: `name`,
        column_color: plain_color,
      })
      expect(color_calls.toSorted()).toEqual([`count`, `energy`])
      color_calls.length = 0
      const tbody = doc_query(`tbody`)
      const nodes = () => [...tbody.querySelectorAll(`tr, td`)]
      const initial_nodes = nodes()
      expect(initial_nodes).toHaveLength(20 * 5)
      const energy_styles = () =>
        Array.from({ length: 20 }, (_, idx) => cell_at(idx, 2).style.cssText)
      const initial_styles = energy_styles()
      const best_row = () => doc_query(`td.best-cell`).dataset.rowIdx
      expect(best_row()).toBe(`19`)
      const observer = new MutationObserver(() => {})
      observer.observe(tbody, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      })
      onTestFinished(() => observer.disconnect())
      // Replaces one row object, returning the cells whose DOM changed
      const update_energy = (row_idx: number, energy: number): HTMLElement[] => {
        for (const id of Object.keys(label_reads)) label_reads[id] = 0
        data = data.with(row_idx, { ...data[row_idx], energy })
        flushSync()
        // a mutated row or tbody maps to itself, failing the column checks below
        const targets = observer.takeRecords().map(({ target }) => {
          const element = target instanceof HTMLElement ? target : target.parentElement
          return element?.closest(`td`) ?? element
        })
        return [...new Set(targets)].filter((node) => node != null)
      }

      // A new maximum moves the color range: the whole Energy column repaints, nothing else
      const repainted = update_energy(7, 99)
      expect(label_reads).toEqual({ name: 0, count: 0, energy: 20, phase: 0 })
      expect(cell_at(7, 2).textContent?.trim()).toBe(`99`)
      expect(repainted.every((cell) => cell.dataset.col === `energy`)).toBe(true)
      expect(repainted).toContain(cell_at(7, 2))
      expect(repainted).toContain(cell_at(19, 2))
      expect(best_row()).toBe(`7`)
      expect(color_calls.splice(0)).toEqual([`energy`])

      // An edit inside the range keeps the column's color function: one cell re-runs
      const edited = update_energy(3, 0.8)
      expect(label_reads).toEqual({ name: 0, count: 0, energy: 1, phase: 0 })
      expect(edited).toHaveLength(1)
      expect(edited[0]).toBe(cell_at(3, 2))
      expect(cell_at(3, 2).textContent?.trim()).toBe(`0.8`)
      expect(color_calls).toEqual([])

      // Restoring the old maximum restores every other cell's color
      update_energy(7, 7 / 4)
      update_energy(3, 3 / 4)
      expect(energy_styles()).toEqual(initial_styles)
      expect(best_row()).toBe(`19`)
      const current = nodes()
      expect(current).toHaveLength(initial_nodes.length)
      expect(current.every((node, idx) => node === initial_nodes[idx])).toBe(true)
    })

    it(`keeps discovered columns across data updates, re-running only the edited row`, () => {
      let runs = 0
      const seen_cols = new Set<unknown>()
      const cell = createRawSnippet((args: () => CellSnippetArgs) => ({
        render: () => `<span></span>`,
        setup: (span) => {
          $effect(() => {
            const { col, val } = args()
            runs++
            seen_cols.add(col)
            span.textContent = `${Number(val)}`
          })
        },
      }))
      let data = $state.raw(value_rows([1, 2, 3, 4]))
      mount_table({
        get data() {
          return data
        },
        cell,
        row_key: `Name`,
      })
      expect(runs).toBe(8)
      flushSync(() => {
        data = data.with(2, { ...data[2], Value: 30 })
      })
      // both cells of the replaced row get the new row object, no other cell re-runs
      expect(runs).toBe(10)
      expect(seen_cols.size).toBe(2)
      expect(cell_at(2, 1).querySelector(`span`)?.textContent).toBe(`30`)
    })

    it(`selects valid date/time column display modes`, async () => {
      const created = new Date(2024, 0, 2, 3, 4)
      const now = new Date(2024, 0, 3, 5, 34).getTime()
      vi.spyOn(Date, `now`).mockReturnValue(now)
      const data = [
        {
          Observed: `2024-01-02`,
          'Start Time': created,
          Created: created,
          Ancient: new Date(2017, 6, 23, 9, 57),
          Unix: new Date(2024, 0, 2, 12, 0).getTime(),
        },
      ]
      const columns: Column[] = [
        ...plain_columns(`Observed`),
        { id: `Start Time`, label: `Start &amp; <i>Time</i>`, datetime_format: `time` },
        ...plain_columns(`Created`, `Ancient`, `Unix`).map((col) => ({
          ...col,
          datetime_format: `datetime` as const,
        })),
      ]
      // a stale pref the column's kind doesn't offer falls back to its first mode
      mount_table({
        data,
        columns,
        column_prefs: { Observed: { datetime_format: `iso` } },
      })
      const cells = () => texts(`tbody td`)
      const triggers = document.querySelectorAll<HTMLButtonElement>(
        `.datetime-format-trigger`,
      )
      expect(triggers[1].textContent?.trim()).toBe(`Date/time format for Start & Time`)
      const options = (select: HTMLSelectElement) =>
        [...select.options].map((option) => option.value)
      const open_select = async (idx: number): Promise<HTMLSelectElement> => {
        if (triggers[idx].getAttribute(`aria-expanded`) !== `true`)
          await click(triggers[idx])
        return doc_query<HTMLSelectElement>(`.datetime-format-select`)
      }
      const select_mode = async (idx: number, value: string) => {
        const select = await open_select(idx)
        select.value = value
        await fire(select, new Event(`input`, { bubbles: true }))
        await click(select) // a pointer pick ends in a click, which closes
      }
      expect(cells()).toEqual([
        `2024-01-02`,
        `03:04`,
        `2024-01-02 03:04`,
        `2017-07-23 09:57`,
        `2024-01-02 12:00`,
      ])
      expect(document.querySelector(`.datetime-format-select`)).toBeNull()
      const modes = [...triggers].map((trigger) => trigger.dataset.mode)
      expect(modes).toEqual([`date`, `time`, `datetime`, `datetime`, `datetime`])
      expect(options(await open_select(0))).toEqual([`date`, `relative`])
      expect(options(await open_select(1))).toEqual([`time`])
      const all_modes = [`date`, `time`, `datetime`, `iso`, `relative`]
      const datetime_select = await open_select(2)
      expect(options(datetime_select)).toEqual(all_modes)
      await click(datetime_select)
      expect(document.querySelector(`.datetime-format-select`)).toBeNull()
      await select_mode(2, `relative`)
      expect(document.querySelector(`.datetime-format-select`)).toBeNull()
      expect(triggers[2].dataset.mode).toBe(`relative`)
      expect(cells()[2]).toBe(`1d 2h 30m ago`)
      await select_mode(3, `relative`)
      expect(cells()[3]).toBe(`6y 5mo 2w ago`)
      await select_mode(2, `time`)
      expect(cells().slice(1, 3)).toEqual([`03:04`, `03:04`])
    })

    // The menu sits in a sortable, draggable header, which must not react to any of its events
    it(`DateTimeFormatMenu keeps its events from the header`, () => {
      const [on_toggle, on_change, header] = [vi.fn(), vi.fn(), vi.fn()]
      const options: DateTimeFormatMode[] = [`date`, `relative`]
      // its own target: Svelte delegates events to the mount root, here a stand-in header
      const props = { col_label: `Created`, mode: options[0], options, open: true }
      render(
        DateTimeFormatMenu,
        { ...props, on_toggle, on_change, labels: DATA_TABLE_LABELS },
        create_element(),
      )
      const types = [`click`, `input`, `keydown`, `mousedown`, `pointerdown`]
      for (const type of types) document.body.addEventListener(type, header)
      onTestFinished(() => {
        for (const type of types) document.body.removeEventListener(type, header)
      })
      const trigger = doc_query(`button.datetime-format-trigger`)
      trigger.dispatchEvent(pointer_event(`mousedown`, 0, 0))
      trigger.dispatchEvent(pointer_event(`pointerdown`, 0, 0))
      press_key(trigger, `a`)
      trigger.click()
      expect(on_toggle).toHaveBeenCalledOnce()
      const select = doc_query<HTMLSelectElement>(`select.datetime-format-select`)
      select.value = `relative`
      select.dispatchEvent(new Event(`input`, { bubbles: true }))
      expect(on_change).toHaveBeenCalledExactlyOnceWith(`relative`)
      // Chromium fires input on arrow keys too, so the list stays open until a click or Enter
      expect(on_toggle).toHaveBeenCalledOnce()
      select.click()
      press_key(select, `Enter`)
      press_key(select, ` `)
      press_key(select, `a`) // other keys keep the list open
      expect(on_toggle).toHaveBeenCalledTimes(4)
      // a pick outside the column's modes (here none) is not applied
      select.value = `iso`
      select.dispatchEvent(new Event(`input`, { bubbles: true }))
      expect(on_change).toHaveBeenCalledOnce()
      expect(header).not.toHaveBeenCalled()
    })

    // Cell parsing itself is covered by the sort_table_rows/parse_numeric_val unit tests; these
    // check a column is wired through them (an initial ascending sort) and that header clicks
    // then clear it (asc isn't the first direction) and sort descending.
    it.each<[string, string[], string[], boolean]>([
      [
        `data-sort-value over the visible text`,
        [
          `<b data-sort-value="1000">1,000</b>`,
          `50`,
          `<b data-sort-value="10000">10,000</b>`,
        ],
        [`50`, `1,000`, `10,000`],
        true,
      ],
      [
        `markup-wrapped numbers numerically`,
        [`<b>10</b>`, `<b>9</b>`, `<b>100</b>`],
        [`9`, `10`, `100`],
        true,
      ],
      [
        // the title attribute orders the raw markup opposite to the sort keys, so neither the
        // visible text nor the unparsed string could produce this order
        `by a non-numeric data-sort-value`,
        [
          `<b title="1" data-sort-value="c">Alpha</b>`,
          `<b title="2" data-sort-value="b">Mike</b>`,
          `<b title="3" data-sort-value="a">Zulu</b>`,
        ],
        [`Zulu`, `Mike`, `Alpha`],
        false,
      ],
    ])(`sorts %s`, async (_desc, values, expected, numeric) => {
      mount_table({
        data: values.map((Col) => ({ Col })),
        columns: plain_columns(`Col`),
        sort: [{ column: `Col`, dir: `asc` }],
      })
      expect(col_values(`Col`)).toEqual(expected)
      expect(col_cell(`Col`).classList.contains(`numeric-col`)).toBe(numeric)
      await click(`th`) // clears to the data's order
      expect(col_values(`Col`)).toEqual(values.map((val) => html_to_text(val)))
      await click(`th`) // descending
      expect(col_values(`Col`)).toEqual(expected.toReversed())
    })

    it(`respects unsortable columns`, async () => {
      mount_sample({
        columns: [
          ...plain_columns(`Value`),
          { id: `Model`, label: `Model`, sortable: false },
        ],
      })
      await click(header_of(`Model`))
      expect(col_values(`Value`)).toEqual([`100`, `200`, `300`])
      await click(header_of(`Value`)) // sortable: first click sorts descending
      expect(col_values(`Value`)).toEqual([`300`, `200`, `100`])
    })

    // value_color's fill holds the number each cell was read as. Strings never get one,
    // negatives must not be filtered as invalid, ±Infinity are numbers without a color, and
    // uncertainty notation counts by its primary value.
    it(`colors only cells holding a finite number, unless the host declines`, () => {
      // column -> cell values, then the numbers they are colored by
      // oxfmt-ignore
      const cases: Record<string, [RowData[string][], (number | null)[]]> = {
        text: [[`hello`, `world`], [null, null]],
        mixed: [[10, `not a number`, 100], [10, null, 100]],
        negative: [[-100, 0, 100], [-100, 0, 100]],
        infinite: [[1, Infinity, 3], [1, null, 3]],
        uncertain: [[`1.5 ± 0.2`, `2.3(5)`, `-1.0 +- 0.1`], [1.5, 2.3, -1]],
        declined: [[0, 50, 100], [null, null, null]],
      }
      const entries = Object.entries(cases)
      mount_table({
        data: [0, 1, 2].map((idx) =>
          Object.fromEntries(entries.map(([id, [values]]) => [id, values[idx] ?? null])),
        ),
        columns: plain_columns(...Object.keys(cases)),
        column_color: (col) => (col.id === `declined` ? undefined : value_color()),
      })
      for (const [idx, [id, [, nums]]] of entries.entries()) {
        const fills = nums.map((_num, row) =>
          cell_at(row, idx).style.getPropertyValue(`--cell-bg`),
        )
        expect(fills, id).toEqual(
          nums.map((num) => (num === null ? `` : `rgb(${num} 0 0)`)),
        )
      }
    })
  })

  // format strings mean whatever the host's format_number makes of them
  it(`hands column format strings to format_number`, () => {
    mount_sample({
      default_num_format: `.3f`,
      format_number: (num: number, format?: string) => `${num}|${format}`,
    })
    expect(col_values(`Score`)).toEqual([`0.95|.2f`, `0.85|.2f`, `0.75|.2f`])
    expect(col_values(`Value`)).toEqual([`100|.3f`, `200|.3f`, `300|.3f`])
  })

  // a tap focuses after touch input, which the table's shared tooltip ignores
  it.each([`keyboard`, `touch`])(
    `explains described columns on %s focus`,
    async (pointerType) => {
      const description = `<b>Description</b> text`
      mount_sample({
        columns: [{ id: `Model`, label: `Model`, description, pin: `left` }],
      })
      const header = doc_query(`th`)
      const button = doc_query(`th button`)
      // a tap is a touch press then a click, with no focus from the browser (Safari gives none)
      if (pointerType === `touch`) {
        button.dispatchEvent(
          new PointerEvent(`pointerdown`, { bubbles: true, pointerType }),
        )
        button.click()
      } else button.dispatchEvent(new FocusEvent(`focusin`, { bubbles: true }))
      await vi.waitFor(() =>
        expect(texts(`.tooltip-content`)).toEqual([`Description text`]),
      )
      expect(header.classList.contains(`pinned`)).toBe(true)
      expect(header.querySelector(`.popover`)).toBeNull()
    },
  )

  // never as literal 'NaN' or 'undefined'. A row whose values are all undefined still shows:
  // silently dropping it hid it from row counts, export and selection.
  it(`displays undefined and NaN values as 'n/a'`, () => {
    mount_sample({
      data: [
        { Model: undefined, Score: undefined },
        { Model: `Empty Model`, Score: undefined, Value: undefined },
        { Model: `Model A`, Score: 1.5, Value: NaN },
        { Model: `Model B`, Score: NaN, Value: 2.7 },
      ],
    })
    expect(col_values(`Model`)).toEqual([`n/a`, `Empty Model`, `Model A`, `Model B`])
    expect(col_values(`Score`)).toEqual([`n/a`, `n/a`, `1.50`, `n/a`])
    expect(col_values(`Value`)).toEqual([`n/a`, `n/a`, `n/a`, `2.7`])
  })

  describe(`Column grouping`, () => {
    it(`keeps state and cell renderers when headers and groups change`, async () => {
      const cell = createRawSnippet((args: () => CellSnippetArgs) => ({
        render: () => `<span class="score-cell">score=${Number(args().val)}</span>`,
      }))
      const state = $state({
        columns: [
          ...plain_columns(`name`),
          { id: `score`, label: `Old score`, group: `Old group`, cell },
          ...plain_columns(`other`),
        ] as Column[],
        column_order: [`score`, `name`, `other`],
        column_prefs: {
          score: { width: 180, filter: { kind: `numeric` as const, min: 2 } },
        },
        hidden_columns: [`other`],
        sort: [{ column: `score`, dir: `desc` as const }],
      })
      const data = [`low`, `middle`, `high`].map((name, idx) => ({
        name,
        score: idx + 1,
      }))
      mount_table({ data }, state)
      state.columns = state.columns.map((col) =>
        col.id === `score` ? { ...col, label: `Renamed score`, group: `New group` } : col,
      )
      await tick()
      expect(col_values(`name`)).toEqual([`high`, `middle`])
      expect(col_values(`Renamed score`)).toEqual([`score=3`, `score=2`])
      expect(document.body.textContent).toContain(`New group`)
      expect(document.body.textContent).not.toContain(`Old group`)
      expect(state.column_order).toEqual([`score`, `name`, `other`])
      expect(state.hidden_columns).toEqual([`other`])
      expect(header_of(`score`).style.width).toBe(`180px`)
      expect(state.sort).toEqual([{ column: `score`, dir: `desc` }])
    })

    // Header cells read as `label/colspan`. A split group used to swallow the intervening
    // column under its label, leaving its tail unlabelled.
    it.each<[string, Column[], string[], string[]]>([
      [
        `grouped, repeated and interleaved ungrouped`,
        [
          { id: `Name`, label: `Name`, pin: `left` },
          ...plain_columns(`Regular`),
          { ...grouped(`Value 1`, `Values`), description: `V1 only` },
          grouped(`Value 2`, `Values`),
          grouped(`Metric 1`, `Metrics`, `Metric 1`),
          grouped(`Metric 2`, `Metrics`, `Metric 2`),
          ...plain_columns(`Another`),
          grouped(`Value 1`, `Second Values`),
          grouped(`Value 2`, `Second Values`),
        ],
        [`/1`, `/1`, `Values/2`, `Metrics/2`, `/1`, `SecondValues/2`],
        `Name Regular Value1 Value2 Metric1 Metric2 Another Value1 Value2`.split(` `),
      ],
      [
        `non-contiguously listed group`,
        [grouped(`A`, `g1`, `A`), ...plain_columns(`B`), grouped(`C`, `g1`, `C`)],
        [`g1/2`, `/1`],
        [`A`, `C`, `B`],
      ],
    ])(`renders %s columns`, (_desc, columns, group_spans, header_labels) => {
      const data = [
        Object.fromEntries(columns.map((col, idx) => [col.key ?? col.id, idx])),
      ]
      mount_table({ data, columns })
      const spans = (row: Element) =>
        [...row.querySelectorAll(`th`)].map(
          (cell) => `${cell.textContent?.replaceAll(/[↑↓\s]/g, ``)}/${cell.colSpan}`,
        )
      const [group_row, header_row, ...rest] = document.querySelectorAll(`thead tr`)
      expect(rest).toHaveLength(0)
      expect(spans(group_row)).toEqual(group_spans)
      expect(spans(header_row)).toEqual(header_labels.map((label) => `${label}/1`))
      // a member column's description belongs to that column, not its group header
      expect(group_row.querySelector(`button`)).toBeNull()
    })
  })

  it(`applies root, density, column, and row styles`, () => {
    mount_table({
      data: [
        // `selected` names a row the host selected, with no row checkboxes
        {
          Col1: `a`,
          Col2: `b`,
          style: `background-color: yellow;`,
          class: `custom-row selected`,
        },
        { Col1: `c`, Col2: `d` },
      ],
      columns: [
        { id: `Col1`, label: `Col1`, style: `color: red; font-weight: lighter;` },
        ...plain_columns(`Col2`),
      ],
      density: `compact`,
      style: `color: red; flex: 1`,
      scroll_props: { style: `max-height: 50px`, class: `my-scroll`, 'data-x': `1` },
    })
    const container = doc_query(`.table-container`)
    const root_style = container.getAttribute(`style`) ?? ``
    expect(root_style).toContain(`color: red`)
    // happy-dom normalizes `flex: 1` to longhand properties
    expect(root_style).toMatch(/flex-grow:\s*1|flex:\s*1/)
    // scroll_props land on the scroller; a style makes it the scroll container
    const scroller = doc_query(`.table-scroll`)
    expect([
      scroller.style.maxHeight,
      [...scroller.classList].filter(
        (cls) => cls !== `no-y-overflow` && !cls.startsWith(`svelte-`),
      ),
      scroller.dataset.x,
    ]).toEqual([`50px`, [`table-scroll`, `my-scroll`, `has-scroll`], `1`])
    expect(getComputedStyle(container).getPropertyValue(`--table-density-padding`)).toBe(
      `0 4pt`,
    )

    const { color, fontWeight } = header_of(`Col1`).style
    expect([color, fontWeight]).toEqual([`red`, `lighter`])
    expect(col_cell(`Col1`).style.fontWeight).toBe(`lighter`)
    expect(row_at(0).style.backgroundColor).toBe(`yellow`)
    const rows = document.querySelectorAll(`tbody tr`)
    expect(
      [`custom-row`, `selected`].map((cls) => rows[0].classList.contains(cls)),
    ).toEqual([true, true])
    for (const row of rows) expect(row.getAttribute(`class`)).not.toContain(`undefined`)
  })

  describe(`Search and Filter`, () => {
    // Filtering is tested through the bindable search_query prop (simulating typing
    // via bind:value needs native input events that happy-dom doesn't support).
    const search_rows = [
      { Model: `Model A`, Note: `great`, style: `background: gold` },
      { Model: `Model B`, Note: `model a lookalike` },
      { Model: `<b>bold</b> Model C &amp; co`, Note: `n/a` },
    ]
    const shown_models = { A: `Model A`, B: `Model B`, C: `bold Model C & co` }
    it.each<[string, TableProps[`search`], string, (keyof typeof shown_models)[]]>([
      [`substring match`, true, `model b`, [`B`]],
      [`html is stripped before matching`, true, `bold`, [`C`]],
      [`no match`, true, `no-such-model`, []],
      [`empty query returns all rows`, true, `  `, [`A`, `B`, `C`]],
      [`non-column keys like row style are not searched`, true, `gold`, []],
      [`entities decode before matching`, true, `c & co`, [`C`]],
      [`placeholder cells search as shown`, true, `n/a`, [`C`]],
      [`keys restricts matching`, { keys: [`Model`] }, `model a`, [`A`]],
      [`no keys searches every column`, {}, `model a`, [`A`, `B`]],
      [`fuzzy matches a subsequence`, { keys: [`Model`], fuzzy: true }, `mdla`, [`A`]],
      [`fuzzy=false requires a substring`, { keys: [`Model`], fuzzy: false }, `mdla`, []],
    ])(`filters rows by search_query: %s`, async (_desc, search, query, expected) => {
      vi.useFakeTimers()
      const state = $state({ search_query: `` })
      const columns = plain_columns(`Model`, `Note`)
      mount_table({ data: search_rows, columns, search }, state)
      await update(state, { search_query: query })
      if (query.trim()) expect(col_values(`Model`)).toHaveLength(3) // debounced, not yet applied
      await settle_search(state, query)
      expect(col_values(`Model`)).toEqual(expected.map((letter) => shown_models[letter]))
    })

    it(`refreshes indexed searches after row, key, filter, object and Date changes`, async () => {
      vi.useFakeTimers()
      const when = new Date(2024, 0, 2)
      const column_prefs: Record<string, ColumnPrefs> = {}
      const state = $state({
        search_query: ``,
        search: { keys: [`Model`, `Note`, `When`] },
        column_prefs,
        data: [
          { Model: `Alpha`, Note: { value: `old` }, When: when },
          { Model: `Beta`, Note: { value: `new` }, When: null },
        ],
      })
      mount_table({ columns: plain_columns(`Model`, `When`) }, state)
      await settle_search(state, `alpha`)
      expect(col_values(`Model`)).toEqual([`Alpha`])
      state.data[1].Model = `<b>Alpha</b>`
      await tick()
      expect(col_values(`Model`)).toEqual([`Alpha`, `Alpha`])
      await settle_search(state, `new`)
      expect(col_values(`Model`)).toHaveLength(1)
      state.data[0].Note.value = `new`
      await tick()
      expect(col_values(`Model`)).toHaveLength(2)
      state.column_prefs.Model = { filter: { kind: `category`, values: [`Beta`] } }
      await tick()
      expect(col_values(`Model`)).toHaveLength(0)
      state.column_prefs = {}
      state.search.keys = [`When`]
      when.setFullYear(2025)
      await settle_search(state, `2025`)
      expect(col_values(`Model`)).toHaveLength(1)
      state.column_prefs.When = {
        filter: { kind: `category`, values: [when.toISOString()] },
      }
      await tick()
      expect(col_values(`Model`)).toHaveLength(1)
      when.setFullYear(2026)
      await settle_search(state, `2026`)
      expect(col_values(`Model`)).toHaveLength(0)
      await update(state, { column_prefs: {} })
      expect(col_values(`Model`)).toHaveLength(1)
      state.search.keys[0] = `Model`
      await tick()
      expect(col_values(`Model`)).toHaveLength(0)
      state.search.keys.push(`When`)
      await tick()
      expect(col_values(`Model`)).toHaveLength(1)
    })

    // A live refresh with a query active re-read every cell's text (50k x 30: 90 ms); kept
    // rows keep theirs, and a column filter still applies on top of the query.
    it(`re-reads only replaced rows' search text and keeps filtering`, async () => {
      vi.useFakeTimers()
      const text_spy = vi.spyOn(table_data, `cell_text`)
      // before mount: a compiled filter captures its reader
      const to_number_spy = vi.spyOn(table_data.cell_readers, `to_number`)
      const rows = [`A`, `B`, `C`].map((letter, idx) => ({ Model: letter, Score: idx }))
      const column_prefs: Record<string, ColumnPrefs> = {}
      const state = $state({ search_query: ``, column_prefs })
      // raw, as the data prop asks: a deep proxy re-wraps every row object on reassignment
      let data = $state.raw<RowData[]>(rows)
      const props = {
        get data() {
          return data
        },
        columns: plain_columns(`Model`, `Score`),
        search: true,
      }
      mount_table(props, state)
      await settle_search(state, `z`)
      expect(text_spy).toHaveBeenCalledTimes(6) // every searched cell once
      text_spy.mockClear()
      data = [rows[0], { Model: `Z`, Score: 1 }, rows[2]]
      await tick()
      expect(text_spy.mock.calls.map(([val]) => val)).toEqual([`Z`]) // matched, Score unread
      expect(col_values(`Model`)).toEqual([`Z`])
      await update(state, {
        column_prefs: { Score: { filter: { kind: `numeric`, min: 2 } } },
      })
      expect(col_values(`Model`)).toEqual([]) // Z scores 1
      // a numeric filter reads the parsed column, so a keystroke re-parses no cell
      to_number_spy.mockClear()
      await settle_search(state, `c`)
      expect(col_values(`Model`)).toEqual([`C`])
      expect(to_number_spy).not.toHaveBeenCalled()
    })

    it(`clears search_query by button and folds an empty search box on blur`, async () => {
      const state = $state({ search_query: `model b` })
      mount_sample({ search: { placeholder: `Search materials...` } }, state)
      expect(col_values(`Model`)).toEqual([`Model B`])

      // input is rendered (non-empty query implies expanded); clear button follows it
      await click(`.control-buttons .icon-btn`)

      expect(state.search_query).toBe(``)
      expect(col_values(`Model`)).toHaveLength(3)

      // an opened search box folds back on blur only while it is empty
      const search_shown = () => document.querySelector(`.search-input`) !== null
      for (const query of [``, `model`]) {
        await click(`.control-buttons .icon-btn`)
        const input = doc_query<HTMLInputElement>(`.search-input`)
        expect(input.placeholder).toBe(`Search materials...`)
        await update(state, { search_query: query })
        await fire(input, new FocusEvent(`blur`))
        await update(state, { search_query: `` })
        expect(search_shown()).toBe(query !== ``)
      }
    })
  })

  describe(`Column Visibility Toggle`, () => {
    const menu_boxes = () =>
      document.querySelectorAll<HTMLInputElement>(`.column-menu input[type="checkbox"]`)
    // The menu is ColumnPicker, whose dropdown portals to <body>, so query from document.
    // `visible: false` columns start hidden (while hidden_columns is undefined) without
    // counting as a change, the picker can show them, and Reset hides them again
    it(`visible: false is the default-hidden reset baseline`, async () => {
      const state = $state<{ hidden_columns?: string[] }>({ hidden_columns: undefined })
      const columns = sample_columns.map((col) =>
        col.id === `Value` ? { ...col, visible: false } : col,
      )
      mount_sample({ columns, show_column_toggle: true }, state)
      expect(texts(`th`)).toEqual([`Model`, `Score`])
      expect(state.hidden_columns).toBeUndefined()
      expect(document.querySelector(`.column-picker > .reset-btn`)).toBeNull()
      await click(`.column-picker > button`)
      expect(texts(`.column-menu label`)[2]).toContain(`Value`)
      await click(menu_boxes()[2])
      expect(state.hidden_columns).toEqual([])
      expect(texts(`th`)).toEqual([`Model`, `Score`, `Value`])
      await click(`.column-picker > .reset-btn`)
      expect(state.hidden_columns).toEqual([`Value`])
    })

    it(`toggles columns and resets, leaving disabled columns alone`, async () => {
      const state = $state({
        hidden_columns: [`Value`, `Static`],
        columns: [
          ...sample_columns,
          { id: `Static`, label: `Static`, visible: false, disabled: true },
        ],
        show_column_toggle: true,
      })
      mount_sample({}, state)
      expect(document.querySelectorAll(`th`)).toHaveLength(2)

      await click(`.column-picker > button`)
      const boxes = menu_boxes()
      expect(boxes).toHaveLength(4)
      expect(boxes[3].disabled).toBe(true)

      // The menu sits in the top layer, outside the table's box; moving into it must not
      // dismiss it.
      doc_query(`.table-container`).dispatchEvent(
        new MouseEvent(`mouseleave`, { relatedTarget: boxes[0] }),
      )
      await tick()
      expect(menu_boxes()).toHaveLength(4)

      await click(boxes[0])
      expect(state.hidden_columns).toEqual([`Value`, `Static`, `Model`])
      expect(document.querySelectorAll(`th`)).toHaveLength(1)

      await click(`.column-picker > .reset-btn`)
      expect(state.hidden_columns).toEqual([`Static`])
      expect(document.querySelectorAll(`th`)).toHaveLength(3)
    })

    it(`keeps distinct IDs independent of repeated data keys`, async () => {
      const state = $state({ hidden_columns: [] as string[] })
      const columns = [
        { id: `grouped`, key: `Value (Group A)`, label: `Value`, group: `Group A` },
        { id: `ungrouped`, key: `Value (Group A)`, label: `Qualified value` },
      ]
      const data = [{ 'Value (Group A)': 1 }]
      mount_table({ data, columns, show_column_toggle: true }, state)

      await click(`.column-picker > button`)
      expect(document.querySelector(`.column-menu.grouped`)).not.toBeNull()
      for (const box of menu_boxes()) await click(box)
      expect(state.hidden_columns).toEqual([`grouped`, `ungrouped`])

      await click(`.column-picker > .reset-btn`)
      expect(state.hidden_columns).toEqual([])
    })

    // The two menus overlap, so only one may be open. ColumnPicker owns its own open state,
    // so each side closes the other when it opens.
    it(`opening the columns or export menu closes the other`, async () => {
      mount_sample({ show_column_toggle: true })
      const open_menus = () =>
        [`.column-menu`, `.export-pane.pane-open`].map(
          (selector) => document.querySelector(selector) !== null,
        )
      for (const [button, expected] of [
        [`.column-picker > button`, [true, false]],
        [`button[aria-label="Export"]`, [false, true]],
        [`.column-picker > button`, [true, false]],
      ] as const) {
        await click(button)
        expect(open_menus()).toEqual(expected)
      }
    })
  })

  it(`checkbox clicks and keys preserve numeric IDs and skip on_row_click`, async () => {
    const state = $state({ selected_ids: [] as RowId[] })
    const on_row_click = vi.fn()
    mount_sample({ show_row_select: true, row_key: `Value`, on_row_click }, state)
    const checkbox = select_boxes()[1]
    await click(checkbox)
    await press(checkbox, ` `)
    expect(state.selected_ids).toEqual([200])
    expect(on_row_click).not.toHaveBeenCalled()
  })

  it(`preserves selection across row replacement and tracks select-all and clear`, async () => {
    const state = $state({ data: sample_data, selected_ids: [] as string[] })
    mount_sample({ show_row_select: true, row_key: `Model` }, state)
    const checkboxes = [...select_boxes()]
    // every checkbox is named: a bare one reads as "checkbox" to a screen reader
    const label = (box: HTMLInputElement) => box.getAttribute(`aria-label`)
    expect(checkboxes.map(label)).toEqual([1, 2, 3].map((num) => `Select row ${num}`))
    expect(checkboxes.every((checkbox) => !checkbox.checked)).toBe(true)

    await click(checkboxes[0])
    const select_all = doc_query<HTMLInputElement>(`th.select-col input[type="checkbox"]`)
    expect([select_all.checked, label(select_all)]).toEqual([
      false,
      `Select all on this page`,
    ])
    await update(state, {
      data: sample_data.map((row) => ({ ...row, Score: row.Score + 1 })),
    })
    expect(checkboxes[0].checked).toBe(true)
    expect(document.querySelectorAll(`tr.selected`)).toHaveLength(1)
    expect(col_values(`Score`)[0]).toBe(`1.95`)
    expect(texts(`.selection-badge .badge`)).toEqual([`1`])

    for (const checkbox of checkboxes.slice(1)) await click(checkbox)

    expect(checkboxes.every((checkbox) => checkbox.checked)).toBe(true)
    expect([select_all.checked, label(select_all)]).toEqual([true, `Deselect all`])
    expect(state.selected_ids).toEqual([`Model A`, `Model B`, `Model C`])
    expect(texts(`.selection-badge .badge`)).toEqual([`3`])
    // named by its action, not the bare count it shows
    expect(doc_query(`.selection-badge`).getAttribute(`aria-label`)).toBe(
      `Clear 3 selected rows`,
    )

    // the header checkbox deselects every row, then selects them all again
    await click(select_all)
    expect([state.selected_ids, select_all.checked]).toEqual([[], false])
    await click(checkboxes[1])
    await click(select_all)
    expect(state.selected_ids).toEqual([`Model B`, `Model A`, `Model C`])
    await click(checkboxes[0]) // unchecking one row keeps the others
    expect([state.selected_ids, select_all.checked]).toEqual([
      [`Model B`, `Model C`],
      false,
    ])

    await click(`.selection-badge`)
    expect(state.selected_ids).toEqual([])
    expect(document.querySelectorAll(`tr.selected`)).toHaveLength(0)
  })

  it(`Shift+click adds and removes sort keys and a plain click replaces them`, async () => {
    const state = $state({ sort: [] as TableSort[] })
    const data = sample_data.with(2, { ...sample_data[2], Score: 0.85 }) // ties with Model B
    mount_sample({ data }, state)
    const headers = document.querySelectorAll(`th`)
    const shift_click = (idx: number) =>
      fire(headers[idx], pointer_event(`click`, 0, 0, { shiftKey: true }))
    // per header: its multi-sort rank, whether it shows a sort arrow, and its aria-sort
    const marks = () =>
      [...headers].map((header) => {
        const arrow = /[↑↓]/.test(header.textContent ?? ``) ? `↕` : ``
        const rank = header.querySelector(`sup`)?.textContent ?? ``
        return `${rank}${arrow} ${header.getAttribute(`aria-sort`)}`
      })

    await shift_click(0)
    await shift_click(1)
    expect(state.sort).toEqual([
      { column: `Model`, dir: `desc` },
      { column: `Score`, dir: `desc` },
    ])
    expect(col_values(`Model`)).toEqual([`Model C`, `Model B`, `Model A`])
    expect(marks()).toEqual([`1↕ descending`, `2↕ none`, ` none`])

    await shift_click(0)
    expect(state.sort).toEqual([{ column: `Score`, dir: `desc` }])
    expect(marks()).toEqual([` none`, `↕ descending`, ` none`])

    // a plain click replaces the multi-sort with this column's first direction
    await click(headers[2])
    expect(state.sort).toEqual([{ column: `Value`, dir: `asc` }])
    expect(marks()).toEqual([` none`, ` none`, `↕ ascending`])
    // from the keyboard, only Enter and Space sort
    await press(headers[2], `a`)
    expect(state.sort).toEqual([{ column: `Value`, dir: `asc` }])
    await press(headers[2], ` `)
    expect(state.sort).toEqual([{ column: `Value`, dir: `desc` }])

    // Restored keys apply in priority order: the second resolves tied scores
    await update(state, {
      sort: [
        { column: `Score`, dir: `asc` },
        { column: `Value`, dir: `desc` },
      ],
    })
    expect(col_values(`Model`)).toEqual([`Model C`, `Model B`, `Model A`])
    expect(marks()).toEqual([` none`, `1↕ ascending`, `2↕ none`])
    await update(state, { sort: [{ column: `Score`, dir: `asc` }] })
    expect(marks()).toEqual([` none`, `↕ ascending`, ` none`])
    await update(state, { sort: [] })
    expect(col_values(`Model`)).toEqual([`Model A`, `Model B`, `Model C`])
    expect(marks()).toEqual([` none`, ` none`, ` none`])
  })

  describe(`Pagination`, () => {
    it(`renders controls, caps rows at page_size, and disables prev/first on page 1`, async () => {
      const state = $state({ selected_ids: [] as RowId[] })
      const pagination = { page_size: 10 }
      mount_sample(
        { data: large_data, pagination, row_key: `Model`, show_row_select: true },
        state,
      )
      const page_input = doc_query<HTMLInputElement>(`.page-input`)
      expect(page_input.value).toBe(`1`)
      expect(document.querySelector(`.page-info`)?.textContent).toContain(`of 5`)
      expect(document.querySelector(`.row-count`)?.textContent).toContain(`50 rows`)
      expect(document.querySelectorAll(`tbody tr`)).toHaveLength(10)
      expect(document.querySelector(`.page-size-select`)).toBeNull()

      // First and Previous are disabled on page 1, Next and Last are not
      const buttons = [...document.querySelectorAll<HTMLButtonElement>(`.page-btn`)]
      expect(buttons.map((btn) => btn.disabled)).toEqual([true, true, false, false])

      // typed page numbers clamp to the page range, and non-numbers go to page 1
      for (const [typed, page] of [
        [`4`, `4`],
        [`99`, `5`],
        [`abc`, `1`],
        [`0`, `1`],
      ]) {
        page_input.value = typed
        await fire(page_input, new Event(`change`, { bubbles: true }))
        expect([page_input.value, col_values(`Model`)[0]]).toEqual([
          page,
          `Model ${(Number(page) - 1) * 10 + 1}`,
        ])
      }
      // select-all covers the current page only
      page_input.value = `2`
      await fire(page_input, new Event(`change`, { bubbles: true }))
      await click(`th.select-col input`)
      expect(state.selected_ids).toEqual(
        large_data.slice(10, 20).map(({ Model }) => Model),
      )
    })

    it(`keeps the current page across same-length data refreshes, resets on row count change`, async () => {
      const state = $state({ data: large_data.map((row) => ({ ...row })) })
      mount_table({ columns: sample_columns, pagination: { page_size: 10 } }, state)
      const page_input = doc_query<HTMLInputElement>(`.page-input`)
      const next_btn = document.querySelectorAll<HTMLButtonElement>(`.page-btn`)[2]
      await click(next_btn)
      expect(page_input.value).toBe(`2`)

      state.data[0].Value = 999 // live cell update
      await tick()
      expect(page_input.value).toBe(`2`)
      await update(state, { data: state.data.map((row) => ({ ...row })) }) // same length
      expect(page_input.value).toBe(`2`)

      const footer = () => doc_query(`.pagination`).textContent?.replaceAll(/\s+/g, ` `)
      expect(footer()).toContain(`of 5 (${large_data.length} rows)`)
      await update(state, { data: state.data.slice(0, 30) }) // row count changed
      expect(page_input.value).toBe(`1`)
      expect(footer()).toContain(`of 3 (30 rows)`)
      await update(state, { data: state.data.slice(0, 3) }) // fits on one page: no pagination bar
      expect(document.querySelector(`.pagination`)).toBeNull()
    })

    // a default page size missing from page_sizes showed as the first option instead
    it(`names its controls and applies page sizes picked or set by the parent`, async () => {
      const on_page_size_change = vi.fn()
      const page_sizes = [10, 50]
      const state = $state<Partial<TableProps>>({
        data: large_data,
        pagination: { page_sizes, on_page_size_change },
      })
      mount_sample({}, state)
      const select = doc_query<HTMLSelectElement>(`.page-size-select`)
      expect(texts(`.page-size-select option`)).toEqual([
        `10 / page`,
        `25 / page`,
        `50 / page`,
      ])
      const names = [`.page-input`, `.page-size-select`].map((selector) =>
        doc_query(selector).getAttribute(`aria-label`),
      )
      expect(names).toEqual([`Page`, `Rows per page`])
      expect(audit_a11y(doc_query(`.pagination`), { rules: [`name`] })).toEqual([])

      const shown_size = () => [
        select.value,
        document.querySelectorAll(`tbody tr`).length,
        document.querySelector(`.page-btn`) !== null,
      ]
      expect(shown_size()).toEqual([`25`, 25, true])
      await update(state, {
        pagination: { page_sizes, on_page_size_change, page_size: 10 },
      })
      expect(shown_size()).toEqual([`10`, 10, true])
      expect(on_page_size_change).not.toHaveBeenCalled()
      // a page size that fits all rows hides the page buttons but keeps the picker
      for (const [size, has_page_btns] of [
        [50, false],
        [10, true],
      ] as const) {
        select.value = `${size}`
        await fire(select, new Event(`change`, { bubbles: true }))
        expect(on_page_size_change).toHaveBeenLastCalledWith(size)
        expect(shown_size()).toEqual([`${size}`, size, has_page_btns])
      }
      // the parent still wins after a pick, also with a size that page_sizes lacks
      for (const page_size of [50, 20]) {
        await update(state, {
          pagination: { page_sizes, on_page_size_change, page_size },
        })
        expect(shown_size()).toEqual([`${page_size}`, page_size, page_size < 50])
      }
      // fewer rows than the smallest size: no pick would change paging, so no picker or bar
      await update(state, { data: large_data.slice(0, 5) })
      expect(document.querySelector(`.pagination`)).toBeNull()
    })
  })

  it(`renders resize handles with ARIA roles and drags them into clamped column widths`, async () => {
    const column_prefs: Record<string, ColumnPrefs> = {}
    const state = $state({ column_prefs })
    // Value carries its own min_width and max_width, overriding the default [50, 500] clamp
    const columns = sample_columns.with(2, {
      ...sample_columns[2],
      min_width: 80,
      max_width: 160,
    })
    mount_sample({ columns }, state)

    const resize_handles = document.querySelectorAll<HTMLElement>(`.resize-handle`)
    expect(resize_handles).toHaveLength(3) // One per column
    expect(resize_handles[0].getAttribute(`role`)).toBe(`separator`)
    expect(resize_handles[0].getAttribute(`aria-orientation`)).toBe(`vertical`)
    // the announced range is the column's own clamp, and no width is claimed before a resize
    const aria_range = (handle: HTMLElement) =>
      [`min`, `max`, `now`].map((key) => handle.getAttribute(`aria-value${key}`))
    expect(aria_range(resize_handles[1])).toEqual([`50`, `500`, null])
    expect(aria_range(resize_handles[2])).toEqual([`80`, `160`, null])

    // headers have no layout width in happy-dom, so widths start from 0 and clamp to [50, 500].
    // The handle captures the pointer, so every event of the drag targets it.
    const handle = resize_handles[1]
    const pointer = (type: string, clientX: number, target = handle) =>
      target.dispatchEvent(pointer_event(type, clientX, 0, { pointerId: 1 }))
    pointer(`pointerdown`, 100)
    pointer(`pointermove`, 220)
    await tick()
    expect(state.column_prefs.Score?.width).toBe(120)
    expect(header_of(`Score`).style.width).toBe(`120px`)
    expect(resize_handles[1].getAttribute(`aria-valuenow`)).toBe(`120`)
    pointer(`pointermove`, 900)
    expect(state.column_prefs.Score?.width).toBe(500)
    pointer(`pointerup`, 900)
    pointer(`pointermove`, 300) // released: further movement must not resize
    expect(state.column_prefs.Score?.width).toBe(500)
    expect(state.column_prefs.Model).toBeUndefined()
    // the click that follows the release lands on the handle inside the sortable header
    await click(handle)
    expect(header_of(`Score`).getAttribute(`aria-sort`)).toBe(`none`)
    // keyboard: a named tab stop whose arrows step the width and whose Enter doesn't sort
    expect(handle.getAttribute(`aria-label`)).toBe(`Resize Score column`)
    expect(handle.tabIndex).toBe(0)
    for (const key of [`ArrowRight`, `ArrowLeft`, `Enter`]) press_key(handle, key)
    expect(state.column_prefs.Score?.width).toBe(490) // 500 is the cap: ArrowRight stays there
    expect(header_of(`Score`).getAttribute(`aria-sort`)).toBe(`none`)
    for (const [client_x, width] of [
      [100, undefined],
      [400, 160],
      [0, 80],
    ] as const) {
      pointer(
        client_x === 100 ? `pointerdown` : `pointermove`,
        client_x,
        resize_handles[2],
      )
      expect(state.column_prefs.Value?.width).toBe(width)
    }
    pointer(`pointerup`, 0, resize_handles[2])
    // without a layout (a hidden table) auto-fit measures nothing and keeps the width unset;
    // the first arrow step starts from the rendered width
    await fire(resize_handles[0], pointer_event(`dblclick`, 0, 0))
    expect(state.column_prefs.Model).toBeUndefined()
    const model_header = header_of(`Model`)
    Object.defineProperty(model_header, `offsetWidth`, { value: 120 })
    press_key(resize_handles[0], `ArrowRight`)
    expect(state.column_prefs.Model?.width).toBe(130)
  })

  it(`appends menu_sections to a column's context menu, without pins when allow_pinning=false`, async () => {
    const action = vi.fn()
    mount_sample({
      allow_pinning: false,
      menu_sections: (col: { id: string }) => [
        { title: `Host`, actions: [{ id: `x`, label: `Inspect ${col.id}`, action }] },
      ],
    })
    await open_context_menu(header_of(`Score`))
    expect(menu_item(`Pin left`)).toBeUndefined()
    await click(menu_item(`Inspect Score`))
    expect(action).toHaveBeenCalledOnce()
  })

  // without a sanitizer, markup renders as its escaped text rather than as raw HTML
  it(`renders HTML, boolean and object cells and labels as escaped text by default`, () => {
    mount_table({
      data: [
        {
          Rich: `<b>bold</b> <img src=x onerror=alert(1)>`,
          Flag: true,
          Obj: { el: `Fe` },
        },
      ],
      columns: [{ id: `Rich`, label: `<i>Rich</i>` }, ...plain_columns(`Flag`, `Obj`)],
      render_html: table_data.escape_markup,
    })
    const cell = cell_at(0, 0)
    expect(cell.querySelector(`b, img`)).toBeNull()
    expect(texts(`tbody td`)).toEqual([`bold`, `true`, `{"el":"Fe"}`])
    expect(header_of(`Rich`).querySelector(`i`)).toBeNull()
  })

  describe(`Regression tests for bug fixes`, () => {
    it(`scrolls vertically only on real overflow, not on sub-pixel rounding`, async () => {
      mount_sample()
      const scroller = doc_query<HTMLDivElement>(`.table-scroll`)
      for (const [scroll_height, scrolls] of [
        [601, false], // clientHeight is mocked to 600
        [900, true],
        [600, false],
      ] as const) {
        const scrollHeight = { value: scroll_height, configurable: true }
        Object.defineProperty(scroller, `scrollHeight`, scrollHeight)
        resize_observers.resize(scroller)
        await tick()
        expect(scroller.classList.contains(`no-y-overflow`)).toBe(!scrolls)
      }
    })

    it(`renders sort_hint text below the table, or styled and permanent above it`, async () => {
      const hint_place = () => {
        const hint = doc_query(`.sort-hint`)
        const place = hint.compareDocumentPosition(doc_query(`.table-scroll`))
        return [hint.textContent, hint.classList.contains(`permanent`), place]
      }
      const unmount = mount_sample({ sort_hint: `Click to sort` })
      expect(hint_place()).toEqual([
        `Click to sort`,
        false,
        Node.DOCUMENT_POSITION_PRECEDING,
      ])
      await unmount()
      mount_sample({
        sort_hint: {
          text: `Full config hint`,
          position: `top`,
          permanent: true,
          style: `font-weight: bold; color: red;`,
          class: `custom-hint-class another-class`,
        },
      })
      expect(hint_place()).toEqual([
        `Full config hint`,
        true,
        Node.DOCUMENT_POSITION_FOLLOWING,
      ])
      const { classList, style } = doc_query(`.sort-hint`)
      expect([...classList]).toEqual(
        expect.arrayContaining([`custom-hint-class`, `another-class`]),
      )
      expect([style.fontWeight, style.color]).toEqual([`bold`, `red`])
    })

    // one object listed twice was a duplicate each-block key, which crashed the table
    it(`renders and sorts a row object listed more than once`, async () => {
      const shared = { Name: `B`, Value: 2 }
      mount_table({ data: [shared, { Name: `A`, Value: 1 }, shared] })
      await click(document.querySelectorAll<HTMLElement>(`th`)[1])
      expect(col_values(`Name`)).toEqual([`B`, `B`, `A`])
    })

    // Two columns share the label `Value`: the header click must sort by its own group.
    // Descending by Group B gives 1, 3, 2 (Group A would give 2, 1, 3). Keyed columns read
    // their plain data key, not their ID.
    it.each<[string, Column[]]>([
      [`ID`, [grouped(`Value`, `Group A`), grouped(`Value`, `Group B`)]],
      [
        `key`,
        [
          grouped(`A`, `Physical`, `Value (Group A)`),
          grouped(`B`, `Physical`, `Value (Group B)`),
        ],
      ],
    ])(`renders and sorts grouped columns by %s`, async (_desc, group_cols) => {
      const data = [
        { Name: `Item 1`, 'Value (Group A)': 10, 'Value (Group B)': 100 },
        { Name: `Item 2`, 'Value (Group A)': 20, 'Value (Group B)': 50.25 },
        { Name: `Item 3`, 'Value (Group A)': 5, 'Value (Group B)': 75 },
      ]
      mount_table({ data, columns: [...plain_columns(`Name`), ...group_cols] })
      expect(texts(`td[data-col-idx="2"]`)).toEqual([`100`, `50.3`, `75`])
      await click(document.querySelectorAll(`thead tr:last-child th`)[2])
      expect(col_values(`Name`)).toEqual([`Item 1`, `Item 3`, `Item 2`])
    })

    it(`reads an explicit key present only after the first 50 rows`, () => {
      const data = Array.from({ length: 51 }, (_, idx) =>
        idx === 50 ? { Name: `late`, 'Mass (Physical)': 55.85 } : { Name: `row-${idx}` },
      )
      mount_table({
        data,
        columns: [...plain_columns(`Name`), grouped(`Mass`, `Physical`)],
      })
      expect(col_values(`Mass`).at(-1)).toBe(`55.9`)
    })

    // Right-aligned digits are what make a column scannable; text and dates stay left. Missing
    // cells (placeholders, blank or placeholder data-sort-values, bare icons) are gaps in a
    // numeric column, ±Infinity are numbers, other text makes the column text.
    it(`right-aligns only all-numeric columns`, () => {
      const numeric_cols: Record<string, RowData[string][]> = {
        number: [55.85, 16],
        markup: [`<b>1.5</b>`, `<b data-sort-value="2.5">2.5 eV</b>`],
        placeholder: [1, `n/a`, 2],
        blank_key: [1, 2, `<span data-sort-value="">42</span>`],
        icon: [1, `<svg></svg>`],
        placeholder_key: [1, `<span data-sort-value="NaN">—</span>`, ` – `],
        infinite: [1, `<span data-sort-value="-Infinity">x</span>`],
      }
      const text_cols: Record<string, RowData[string][]> = {
        text: [`A`, `B`],
        mixed: [1, `n/a-ish text`],
        date: [`2026-06-21`, `2026-06-22`],
        // every row is scanned: sampling the leading 50 right-aligned this one
        late_text: [...Array.from({ length: 59 }, (_, idx) => idx), `unknown`],
      }
      const entries = Object.entries({ ...numeric_cols, ...text_cols })
      const data = text_cols.late_text.map((_val, row_idx) =>
        Object.fromEntries(entries.map(([id, values]) => [id, values[row_idx]])),
      )
      mount_table({ data, columns: plain_columns(...entries.map(([id]) => id)) })
      for (const selector of [`tbody tr:first-child td`, `thead th`]) {
        const cells = [...document.querySelectorAll(selector)]
        const right_aligned = entries
          .filter((_entry, idx) => cells[idx].classList.contains(`numeric-col`))
          .map(([id]) => id)
        expect(right_aligned, selector).toEqual(Object.keys(numeric_cols))
      }
    })

    // The dragging class follows the drag state reactively rather than being poked onto the
    // DOM by the drag handlers, so it can't fall out of sync with what the component thinks.
    // No deprecated aria-grabbed/aria-dropeffect: keyboard users reorder with Alt+Arrow.
    // Dropping a header on another of its group moves it there; other groups refuse the drop,
    // so group headers stay contiguous.
    it(`drags headers to reorder within a group, marking the grab and landing side`, async () => {
      const state = $state({ column_order: [] as string[], sort: [] as TableSort[] })
      const ids = [`A`, `B`, `C`, `D`]
      const columns = ids.map((id) => ({ id, label: id, group: id === `A` ? `` : `G` }))
      mount_table({ data: [{ A: 1, B: 2, C: 3, D: 4 }], columns }, state)
      const transfer = { effectAllowed: ``, dropEffect: ``, setData: vi.fn() }
      const drag = async (type: string, id: string) => {
        const event = drag_event(type, transfer as unknown as DataTransfer)
        await fire(header_of(id), event)
        return event
      }
      const sides = () => ids.map((id) => header_of(id).dataset.dragSide)
      const no_sides = Array(4).fill(undefined)

      // a file drag isn't a header drag: left to any file_drop zone around the table
      for (const type of [`dragover`, `drop`])
        expect((await drag(type, `B`)).defaultPrevented, type).toBe(false)
      expect(sides()).toEqual(no_sides)
      const dragging = () => ids.filter((id) => header_of(id).matches(`.dragging`))
      expect(dragging()).toEqual([])
      await drag(`dragstart`, `B`)
      expect(dragging()).toEqual([`B`])
      for (const attr of [`aria-grabbed`, `aria-dropeffect`])
        expect(header_of(`B`).hasAttribute(attr), attr).toBe(false)
      expect([transfer.effectAllowed, transfer.setData.mock.calls]).toEqual([
        `move`,
        [[`text/html`, ``]],
      ])
      await click(header_of(`B`)) // a click mid-drag must not sort
      expect(state.sort).toEqual([])

      expect((await drag(`dragover`, `A`)).defaultPrevented).toBe(true)
      expect([transfer.dropEffect, sides()]).toEqual([`none`, no_sides])
      await drag(`dragover`, `D`)
      expect([transfer.dropEffect, sides()]).toEqual([
        `move`,
        [undefined, undefined, undefined, `right`],
      ])
      await drag(`dragleave`, `D`)
      expect(sides()).toEqual(no_sides)
      await drag(`drop`, `A`) // another group: refused, and the drag is over
      expect(state.column_order).toEqual(ids)
      expect(dragging()).toEqual([])

      await drag(`dragstart`, `D`)
      await drag(`dragover`, `B`)
      expect(sides()).toEqual([undefined, `left`, undefined, undefined])
      await drag(`drop`, `B`)
      expect(state.column_order).toEqual([`A`, `D`, `B`, `C`])
      expect(sides()).toEqual(no_sides)

      await drag(`dragstart`, `C`)
      await drag(`drop`, `C`) // onto itself: nothing moves
      await drag(`dragend`, `C`)
      expect(state.column_order).toEqual([`A`, `D`, `B`, `C`])
      expect(dragging()).toEqual([])
    })

    // An angled label starts at its column's center: the header row grows to the tallest
    // label's rise (width sin + height cos) and the table reserves its end side for labels
    // that reach past the last column (center + width cos - table width)
    it(`tilts label_angle headers and sizes the header row and overhang to fit them`, async () => {
      const sizes: Record<string, { left: number; width: number }> = {
        Name: { left: 0, width: 40 },
        A: { left: 40, width: 40 },
        B: { left: 80, width: 40 },
      }
      const size_of = (el: HTMLElement) =>
        el.classList.contains(`angled-label`)
          ? { left: 0, width: 100, height: 20 }
          : el.tagName === `TABLE`
            ? { left: 0, width: 120, height: 0 }
            : { height: 0, ...(sizes[el.dataset.colId ?? ``] ?? { left: 0, width: 0 }) }
      for (const [prop, field] of [
        [`offsetWidth`, `width`],
        [`offsetHeight`, `height`],
        [`offsetLeft`, `left`],
      ] as const) {
        vi.spyOn(HTMLElement.prototype, prop, `get`).mockImplementation(function (
          this: HTMLElement,
        ) {
          return size_of(this)[field]
        })
      }
      const state = $state<{ hidden_columns: string[]; column_order: string[] }>({
        hidden_columns: [],
        column_order: [],
      })
      const data = [{ Name: `x`, A: 1, B: 2 }]
      mount_table(
        {
          data,
          columns: [
            ...plain_columns(`Name`),
            { id: `A`, label: `Model A`, label_angle: 45 },
            { id: `B`, label: `Model B`, label_angle: 30 },
          ],
        },
        state,
      )
      expect(header_of(`Name`).querySelector(`.angled-label`)).toBeNull()
      expect(header_of(`A`).classList.contains(`angled`)).toBe(true)
      expect(doc_query(`th[data-col-id="A"] .angled-label`).style.rotate).toBe(`-45deg`)
      // the row takes the taller rise: A at 45° (120 cos 45°) over B at 30° (100/2 + 20 cos 30°)
      const rise_of = (col_id: string) =>
        Number(
          /calc\((?<rise>[\d.]+)px/.exec(header_of(col_id).style.height)?.groups?.rise,
        )
      expect(rise_of(`B`)).toBeCloseTo(120 * Math.SQRT1_2, 6)
      expect(header_of(`Name`).style.height).toBe(``)
      // B's label reaches from its center (80 + 20) by 100 cos 30° past the table's 120 px
      const { style } = doc_query(`table`)
      const overhang = () => Number(style.marginRight.replace(`px`, ``))
      expect(overhang()).toBeCloseTo(100 + 100 * Math.cos(Math.PI / 6) - 120, 6)
      // swapping the equal-width A and B moves both labels but resizes nothing: A now ends the
      // row and reaches 80 + 20 + 100 cos 45° past 120 px
      ;[sizes.A.left, sizes.B.left] = [80, 40]
      await update(state, { column_order: [`Name`, `B`, `A`] })
      expect(overhang()).toBeCloseTo(100 + 100 * Math.SQRT1_2 - 120, 6)
      // no label swings back past the table's left edge yet
      expect(style.marginLeft).toBe(``)
      // A first and 20 px wide: its 20 px tall label leans back 20 sin 45° from its center at
      // 10, past the left edge, which the table reserves
      sizes.A = { left: 0, width: 20 }
      await update(state, { column_order: [`A`, `Name`, `B`] })
      const underhang = Number(style.marginLeft.replace(`px`, ``))
      expect(underhang).toBeCloseTo(20 * Math.SQRT1_2 - 10, 6)
      sizes.A = { left: 40, width: 40 }
      sizes.B.left = 80
      await update(state, { column_order: [`Name`, `A`, `B`] })
      expect(style.marginLeft).toBe(``)
      // hiding B drops its measurement: A alone reaches 40 + 20 + 100 cos 45° past 120 px
      await update(state, { hidden_columns: [`B`] })
      expect(overhang()).toBeCloseTo(60 + 100 * Math.SQRT1_2 - 120, 6)
      expect(rise_of(`A`)).toBeCloseTo(120 * Math.SQRT1_2, 6)
      await update(state, { hidden_columns: [`A`, `B`] })
      expect(style.marginRight).toBe(``)
    })

    it.each<[string, Partial<TableProps>, string]>([
      ...[0, -45, 120, Number.NaN].map(
        (label_angle): [string, Partial<TableProps>, string] => [
          `label_angle ${label_angle}`,
          { columns: [{ id: `A`, label: `A`, label_angle }] },
          `Column A: label_angle must be in (0, 90], got ${label_angle}`,
        ],
      ),
      [`empty column id`, { columns: plain_columns(``) }, `nonempty and unique: `],
      [`repeated column id`, { columns: plain_columns(`A`, `A`) }, `unique: A`],
      [
        `row selection without row_key`,
        { show_row_select: true },
        `row_key is required with show_row_select or highlighted_row_id`,
      ],
      [
        `repeated row id`,
        { data: [{ A: 1 }, { A: 1 }], row_key: `A` },
        `Duplicate row id: 1`,
      ],
      [
        `row_key read as no id`,
        { data: [{ A: null }], row_key: `A` },
        `row_key must return a string or finite number; received null`,
      ],
    ])(`rejects %s`, (_desc, props, message) => {
      expect(() => mount_table({ data: [{ A: 1 }], ...props })).toThrow(message)
    })

    // Pinned columns stick to one edge, so any after the first clears the ones before it (by
    // their measured offsetWidth, re-read when a header resizes). Right pins stack from the
    // right edge in reverse order, and the header context menu re-pins or unpins (a null pref
    // overrides the column's own `pin`).
    it(`pins and stacks columns on either edge from config and the context menu`, async () => {
      let name_width = 80
      vi.spyOn(HTMLElement.prototype, `offsetWidth`, `get`).mockImplementation(function (
        this: HTMLElement,
      ) {
        return this.dataset.colId === `Name` ? name_width : 80
      })
      const state = $state<{ column_prefs: Record<string, ColumnPrefs> }>({
        column_prefs: {},
      })
      const columns: Column[] = [
        { id: `Name`, label: `Name`, pin: `left` },
        ...plain_columns(`Tag`),
        { id: `Value`, label: `Value`, pin: `right`, group: `Numbers` },
        { id: `Note`, label: `Note`, pin: `right` },
      ]
      const data = [{ Name: `A`, Tag: `x`, Value: 1, Note: `n` }]
      mount_table({ data, columns, summary: true }, state)
      // group-header spacers and summary cells pin with their column too
      const [name_spacer] = document.querySelectorAll<HTMLElement>(`tr.group-header th`)
      expect([name_spacer.className.includes(`pinned`), name_spacer.style.left]).toEqual([
        true,
        `0px`,
      ])
      const [, , value_mean, note_mean] =
        document.querySelectorAll<HTMLElement>(`tfoot td`)
      expect([value_mean.style.right, note_mean.style.right]).toEqual([`80px`, `0px`])
      expect(note_mean.classList.contains(`pinned-right`)).toBe(true)
      const edges = (col_id: string) => {
        const { classList, style } = header_of(col_id)
        const pinned_right = classList.contains(`pinned-right`)
        return { left: style.left, right: style.right, pinned_right }
      }
      expect(edges(`Name`)).toEqual({ left: `0px`, right: ``, pinned_right: false })
      expect(edges(`Note`)).toEqual({ left: ``, right: `0px`, pinned_right: true })
      expect(edges(`Value`)).toEqual({ left: ``, right: `80px`, pinned_right: true })
      expect(col_cell(`Value`).style.right).toBe(`80px`)
      expect(col_cell(`Tag`).style.left).toBe(``)

      const pick = async (col_id: string, label: string) => {
        await open_context_menu(header_of(col_id))
        await click(menu_item(label))
      }
      await pick(`Tag`, `Pin left`)
      expect(state.column_prefs.Tag?.pinned).toBe(`left`)
      expect([edges(`Tag`).left, col_cell(`Tag`).style.left]).toEqual([`80px`, `80px`]) // after Name
      // the first header grows (a manual resize, longer label): every pin after it shifts
      name_width = 120
      resize_observers.resize(header_of(`Name`))
      await tick()
      expect([edges(`Tag`).left, col_cell(`Tag`).style.left]).toEqual([`120px`, `120px`])
      await pick(`Name`, `Pin left`) // re-picking the current side unpins, over its config
      expect(state.column_prefs.Name?.pinned).toBeNull()
      expect(header_of(`Name`).classList.contains(`pinned`)).toBe(false)
      expect(edges(`Tag`).left).toBe(`0px`)
      await pick(`Note`, `Pin left`)
      expect(edges(`Value`).right).toBe(`0px`) // Note left the right edge
    })

    it(`clears the grouped-header offset when the final group is hidden`, async () => {
      vi.spyOn(HTMLElement.prototype, `clientHeight`, `get`).mockReturnValue(24)
      const state = $state({ hidden_columns: [] as string[] })
      const columns = [...plain_columns(`Name`), grouped(`Mass`, `Physical`, `Mass`)]
      mount_table({ data: [{ Name: `Fe`, Mass: 55.85 }], columns }, state)
      const table = doc_query(`table`)
      expect(table.getAttribute(`style`)).toContain(`--group-header-height: 24px`)
      await update(state, { hidden_columns: [`Mass (Physical)`] })
      expect(table.getAttribute(`style`)).toContain(`--group-header-height: 0px`)
    })
  })

  // class rows keep their values in prototype getters, not own keys: they still count, even
  // with no own key at all
  it(`renders rows whose column values come from getters`, () => {
    mount_table({
      data: [new GetterRow(2), new GetterRow(1)],
      columns: plain_columns(`B`),
    })
    expect(col_values(`B`)).toEqual([`2`, `1`])
  })

  it(`shows an empty row with colspan over every column, select and row-number`, () => {
    const leading = { show_row_select: true, row_key: `Model`, show_row_numbers: true }
    mount_sample({ data: [], ...leading })
    const cell = doc_query(`.empty-row td`)
    expect(cell.textContent?.trim()).toBe(`No data`)
    expect(cell.getAttribute(`colspan`)).toBe(`5`) // 3 data + select + row number
  })

  // Leading select/row-number cells pad the group header, and the summary row names its stat
  // in the last of them, so the first data column keeps its value
  it.each([
    [{ show_row_select: true }, [`select-col`]],
    [{ show_row_numbers: true }, [`row-num-col`]],
    [{ show_row_select: true, show_row_numbers: true }, [`select-col`, `row-num-col`]],
  ])(`pads group header and summary rows for %j`, (flags, leading) => {
    mount_table({
      data: [
        { A: 1, B: 2 },
        { A: 3, B: 4 },
      ],
      columns: [...plain_columns(`A`), { id: `B`, label: `B`, group: `G` }],
      summary: true,
      row_key: `A`,
      ...flags,
    })
    const group_cells = [...document.querySelectorAll(`tr.group-header th`)].map(
      (cell) => [
        cell.className.replaceAll(/\s*svelte-\S+/g, ``),
        cell.textContent?.trim(),
      ],
    )
    expect(group_cells).toEqual([
      ...leading.map((name) => [name, ``]),
      [``, ``],
      [``, `G`],
    ])
    const summary_pad = leading.slice(1).map(() => ``)
    expect(summary_cells()).toEqual([...summary_pad, `mean`, `2`, `3`])
  })

  describe(`Keyboard Navigation`, () => {
    it(`focusable rows trigger on_row_click on Enter and Space`, async () => {
      const on_row_click = vi.fn<NonNullable<TableProps[`on_row_click`]>>()
      mount_sample({ on_row_click })

      const rows = document.querySelectorAll<HTMLElement>(`tbody tr`)
      // one tab stop for the table (roving), not one per row
      const tab_stops = [...rows].map((row) => row.getAttribute(`tabindex`))
      expect(tab_stops).toEqual([`0`, `-1`, `-1`])
      await press(rows[0], `Enter`)
      await press(rows[1], ` `)
      expect(on_row_click.mock.calls.map((call) => call[1])).toEqual(
        sample_data.slice(0, 2),
      )
      // a focused row takes the tab stop, re-applying only the two changed rows' attributes
      const attribute_updates = count_attribute_updates([...rows])
      rows[1].focus()
      await tick()
      expect([...rows].map((row) => row.tabIndex)).toEqual([-1, 0, -1])
      expect(attribute_updates.map(Boolean)).toEqual([true, true, false])
    })

    // Row actions are delegated to <tbody> and resolve their row from the DOM. A DataTable
    // nested in a cell (a per-row mini table) carries its own data-row-idx / data-col-idx, so
    // lookups must stop at their own <tbody>, and a row whose data columns are all hidden must
    // still map back to its row object.
    it(`resolves rows and cells through nested tables and rows without data cells`, async () => {
      const [on_row_click, on_row_double_click] = [vi.fn(), vi.fn()]
      const data = [{ A: 1 }, { A: 2 }, { A: 3 }]
      const cell = raw_snippet(
        `<table><tbody><tr data-row-idx="0"><td data-row-idx="0" data-col-idx="0" class="inner">x</td></tr></tbody></table>`,
      )
      const state = $state({ hidden_columns: [] as string[], keyboard_cells: false })
      const props = { data, columns: plain_columns(`A`), cell, show_row_select: true }
      mount_table({ ...props, on_row_click, on_row_double_click, row_key: `A` }, state)
      const inner = document.querySelectorAll<HTMLElement>(`td.inner`)[2]
      inner.click()
      inner.dispatchEvent(pointer_event(`dblclick`, 0, 0))
      press_key(inner, `Enter`)
      const rows_of = ({ mock }: { mock: { calls: unknown[][] } }) =>
        mock.calls.map((call) => call[1])
      expect(rows_of(on_row_click)).toEqual([data[2], data[2]])
      expect(rows_of(on_row_double_click)).toEqual([data[2]])

      // a drag started in the inner cell selects the outer cell it sits in, not (0, 0)
      await update(state, { keyboard_cells: true })
      inner.dispatchEvent(pointer_event(`pointerdown`, 0, 0, { button: 0 }))
      await fire(globalThis, pointer_event(`pointerup`, 0, 0))
      const outer_cell = inner.closest(`table`)?.closest(`td`)
      expect([...document.querySelectorAll(`td.cell-selected`)]).toEqual([outer_cell])
      outer_cell?.focus()
      await press(cell_at(2, 0), `ArrowUp`)
      expect(document.activeElement).toBe(
        row_at(1).querySelector(`:scope > [data-col-idx]`),
      )

      on_row_click.mockClear()
      await update(state, { hidden_columns: [`A`] })
      expect(row_at(1).querySelector(`td[data-row-idx]`)).toBeNull()
      row_at(1).click()
      expect(rows_of(on_row_click)).toEqual([data[1]])
    })

    // A live refresh (a trajectory frame) hands over fresh rows: those equal to the shown ones
    // keep their objects, so only changed rows re-render
    it(`keeps the objects of unchanged rows across a data refresh`, async () => {
      const on_row_click = vi.fn()
      const state = $state<{ data: { A: number; B?: number | undefined }[] }>({
        data: [
          { A: 1, B: 1 },
          { A: 2, B: -0 },
        ],
      })
      const [first] = state.data
      mount_table({ columns: plain_columns(`A`, `B`), row_key: `A`, on_row_click }, state)
      await update(state, {
        data: [
          { A: 1, B: 1 },
          { A: 2, B: 0 }, // signed zero is visible to custom formatters
        ],
      })
      for (const idx of [0, 1]) row_at(idx).click()
      const [[, kept], [, changed]] = on_row_click.mock.calls
      expect(kept).toBe(first)
      expect(changed).toBe(state.data[1])
      // A reordered refresh must read the updated entry from the reused map.
      await update(state, {
        data: [
          { A: 2, B: 0 },
          { A: 1, B: 1 },
        ],
      })
      row_at(0).click()
      expect(on_row_click.mock.lastCall?.[1]).toBe(changed)
      // a class row's getter is no own value, so equal own fields don't vouch for its cell
      const scored = (score: number) => Object.assign(new GetterRow(score), { A: 1 })
      await update(state, { data: [scored(1)] })
      await update(state, { data: [scored(5)] })
      expect(cell_at(0, 1).textContent?.trim()).toBe(`5`)
      // A plain replacement has the same own keys but no inherited B.
      await update(state, { data: [{ A: 1 }] })
      expect(cell_at(0, 1).textContent?.trim()).toBe(`n/a`)
      // a refresh repeating an id names it (not the keyed each's generic error), rows kept
      expect(() => {
        state.data = [
          { A: 1, B: 1 },
          { A: 1, B: 2 },
        ]
        flushSync()
      }).toThrow(`Duplicate row id: 1`)
      expect(texts(`tbody td`)).toEqual([`1`, `n/a`])
    })

    // Focus, keys and right-clicks on a link in a cell stay the link's: no tab stop move,
    // cell step, row action or column menu. Keys a row doesn't use pass through it too.
    it(`leaves focus, keys and right-clicks on a link in a cell to the link`, async () => {
      const on_row_click = vi.fn()
      const cell = raw_snippet(`<a href="#row">link</a>`)
      const props = { data: [{ A: 1 }, { A: 2 }], columns: plain_columns(`A`), cell }
      mount_table({ ...props, on_row_click, keyboard_cells: true })
      const link = doc_query<HTMLAnchorElement>(`tbody tr[data-row-idx="1"] a`)
      link.focus()
      await tick()
      expect(cell_at(0, 0).getAttribute(`tabindex`)).toBe(`0`)
      const key = (target: Element, name: string) =>
        press_key(target, name).defaultPrevented
      const right_click = pointer_event(`contextmenu`, 0, 0, { button: 2 })
      await fire(link, right_click)
      expect([
        key(link, `ArrowDown`),
        key(link, `Enter`),
        right_click.defaultPrevented,
      ]).toEqual([false, false, false])
      expect([document.activeElement, n_selected()]).toEqual([link, 0])
      expect(document.querySelector(`.action-menu`)).toBeNull()
      expect(key(row_at(0), `x`)).toBe(false)
      expect(on_row_click).not.toHaveBeenCalled()
    })
  })

  // on_row_hover links a row to something outside the table (a 3D atom highlight), so the
  // row under a still pointer is re-reported when the data under it changes, and an unmount
  // mid-hover clears it
  it(`on_row_hover follows data changes under the pointer and clears on unmount`, async () => {
    const on_row_hover = vi.fn()
    const state = $state({ data: [{ A: 1 }, { A: 2 }] })
    const unmount = mount_table({ columns: plain_columns(`A`), on_row_hover }, state)
    const over = (row_idx: number) => hover(cell_at(row_idx, 0))
    over(1)
    over(1) // still the same row: not re-reported
    // nor while new data keeps the same row under the pointer
    await update(state, { data: [...state.data] })
    expect(on_row_hover.mock.calls).toEqual([[{ A: 2 }]])
    await update(state, { data: [{ A: 3 }, { A: 4 }] })
    expect(on_row_hover.mock.lastCall).toEqual([{ A: 4 }])
    // the row is gone: nothing is under the pointer any more
    await update(state, { data: [{ A: 5 }] })
    expect(on_row_hover.mock.lastCall).toEqual([null])
    over(0)
    // leaving the body clears the hover once
    const leave = () => fire(doc_query(`tbody`), pointer_event(`pointerleave`, 0, 0))
    let n_calls = on_row_hover.mock.calls.length
    await leave()
    await leave()
    expect(on_row_hover.mock.calls.slice(n_calls)).toEqual([[null]])
    over(0)
    n_calls = on_row_hover.mock.calls.length
    await unmount()
    expect(on_row_hover.mock.calls.slice(n_calls)).toEqual([[null]])
  })

  // A linked view names a row (an atom hovered in 3D): it is shaded like the hovered row,
  // without re-running the duplicate-id pass over every row on each hover
  it(`highlighted_row_id shades the named row`, async () => {
    const state = $state<{ highlighted_row_id: number | null }>({ highlighted_row_id: 2 })
    let offscreen_reads = 0
    const offscreen_row = {
      get id() {
        offscreen_reads++
        return 4
      },
    }
    const data = [{ id: 1 }, { id: 2 }, { id: 3 }, offscreen_row]
    const props = { data, columns: plain_columns(`id`), pagination: { page_size: 3 } }
    mount_table({ ...props, row_key: `id` }, state)
    const shaded = () =>
      [...document.querySelectorAll(`tbody tr[data-row-idx]`)].map((row) =>
        row.classList.contains(`hovered`),
      )
    expect(shaded()).toEqual([false, true, false])
    offscreen_reads = 0
    // only rows whose highlight changes re-apply their attributes (on then off, off, never)
    const attribute_updates = count_attribute_updates([
      ...document.querySelectorAll(`tbody tr[data-row-idx]`),
    ])
    for (const [row_id, expected] of [
      [1, [true, false, false]],
      [null, [false, false, false]],
    ] as const) {
      await update(state, { highlighted_row_id: row_id })
      expect(shaded()).toEqual(expected)
    }
    expect(offscreen_reads).toBe(0)
    expect(attribute_updates).toEqual([2, 1, 0])
  })

  // A rendered row named from outside scrolls just into the 200px view, clear of the 30px
  // sticky header; a row under the pointer named itself and stays put
  it(`highlighted_row_id scrolls a rendered row just into view`, async () => {
    const state = $state<{ highlighted_row_id: number | null }>({
      highlighted_row_id: null,
    })
    const data = [{ id: 0 }, { id: 1 }, { id: 2 }, { id: 3 }]
    // row id N spans [100N - 20, 100N + 30]
    vi.spyOn(Element.prototype, `getBoundingClientRect`).mockImplementation(function (
      this: Element,
    ) {
      const rect = (top: number, height: number) =>
        ({ top, bottom: top + height, height }) as DOMRect
      if (this.matches(`.table-scroll`)) return rect(0, 200)
      if (this.matches(`thead`)) return rect(0, 30)
      return rect(100 * Number(this.getAttribute(`data-row-idx`)) - 20, 50)
    })
    const props = { data, columns: plain_columns(`id`), on_row_hover: () => {} }
    mount_table({ ...props, row_key: `id` }, state)
    const scroller = doc_query<HTMLDivElement>(`.table-scroll`)
    for (const [row_id, scroll_top] of [
      [3, 130], // bottom 330 sinks 130px below the view
      [1, 130], // inside the view
      [0, 80], // top -20 hides 50px under the header
    ]) {
      await update(state, { highlighted_row_id: row_id })
      expect(scroller.scrollTop).toBe(scroll_top)
    }
    hover(cell_at(2, 0))
    await update(state, { highlighted_row_id: 2 })
    expect(scroller.scrollTop).toBe(80)
  })

  describe(`Filtering, summaries and per-column state`, () => {
    const metrics = plain_columns(`Model`, `Score`, `Tier`)
    const metric_rows = [
      { Model: `A`, Score: 10, Tier: `alpha` },
      { Model: `B`, Score: 20, Tier: `beta` },
      { Model: `C`, Score: 30, Tier: `alpha` },
    ]
    const rendered_models = () => col_values(`Model`)

    it(`reads just the window until an operation needs every indexed row`, async () => {
      const ids = Array.from({ length: 10_000 }, (_, idx) => idx + 1)
      const read_row = vi.fn((idx: number) => ({ Model: ids[idx], Score: idx * 2 }))
      const state = $state({ sort: [] as TableSort[], selected_ids: [] as RowId[] })
      mount_table(
        {
          data: { ids, row_at: read_row },
          row_key: `Model`,
          columns: plain_columns(`Model`, `Score`).map((col) => ({
            ...col,
            highlight_best: true,
          })),
          virtual: true,
          show_filters: true,
          show_row_select: true,
        },
        state,
      )
      expect(rendered_models()[0]).toBe(`1`)
      expect(read_row).toHaveBeenCalledTimes(60) // the viewport includes the 50-row sample
      await update(state, { sort: [{ column: `Score`, dir: `desc` }] })
      expect(rendered_models()[0]?.replaceAll(`,`, ``)).toBe(`10000`)
      expect(read_row.mock.calls.length).toBeGreaterThanOrEqual(ids.length)
    })

    it.each([NaN, Infinity, 1])(`rejects invalid or repeated offscreen id %s`, (id) => {
      const ids = Array.from({ length: 1000 }, (_, idx) => idx)
      ids[999] = id
      expect(() =>
        mount_table({
          data: { ids, row_at: (idx) => ({ id: ids[idx] }) },
          row_key: `id`,
          virtual: true,
        }),
      ).toThrow(/Duplicate row id|finite number/)
    })

    it.each([true, false])(
      `keeps numeric bounds editable for infinities (indexed=%s)`,
      async (indexed) => {
        const rows = value_rows([Infinity, -Infinity, null])
        mount_table({
          data: indexed ? { ids: [`A`, `B`, `C`], row_at: (idx) => rows[idx] } : rows,
          row_key: `Name`,
          columns: plain_columns(`Value`),
          column_prefs: { Value: { filter: { kind: `numeric`, min: 0 } } },
          show_filters: true,
        })
        expect(col_values(`Value`)).toHaveLength(1)
        await click(doc_query(`.column-filter-trigger`))
        const inputs = document.querySelectorAll<HTMLInputElement>(
          `.column-filter-panel input[type=number]`,
        )
        expect(Array.from(inputs, (input) => input.value)).toEqual([`0`, ``])
      },
    )

    it(`uses the full indexed column for summaries and filters`, async () => {
      const ids = Array.from({ length: 60 }, (_, idx) => idx)
      const row_at_index = vi.fn((idx: number) => ({
        id: idx,
        late: idx < 50 ? null : idx,
        mixed: idx < 50 ? 1 : `timeout`,
      }))
      mount_table({
        data: { ids, row_at: row_at_index },
        row_key: `id`,
        columns: plain_columns(`late`, `mixed`),
        show_filters: true,
        show_row_numbers: true,
        summary: [`mean`],
      })
      expect(summary_cells()).toEqual([`mean`, `54.5`, ``])
      expect(row_at_index).toHaveBeenCalledTimes(ids.length)
      const buttons = document.querySelectorAll<HTMLElement>(`.column-filter-trigger`)
      await click(buttons[0])
      expect(doc_query(`.column-filter-panel input`).getAttribute(`placeholder`)).toBe(
        `50`,
      )
      await click(buttons[1])
      expect(doc_query(`.column-filter-panel`).textContent).toContain(`timeout`)
    })

    it.each([false, true])(
      `binds visible_rows to the filtered rows in sort order across all pages (indexed=%s)`,
      (indexed) => {
        const state = $state({ visible_rows: [] as RowData[] })
        const filter = { kind: `category` as const, values: [`alpha`] }
        const props = {
          data: indexed
            ? {
                ids: metric_rows.map((row) => row.Model),
                row_at: (idx: number) => metric_rows[idx],
              }
            : metric_rows,
          row_key: `Model`,
          columns: metrics,
          column_prefs: { Tier: { filter } },
        }
        const sort = [{ column: `Score`, dir: `desc` as const }]
        mount_table({ ...props, sort, pagination: { page_size: 1 } }, state)
        expect(state.visible_rows.map((row) => row.Model)).toEqual([`C`, `A`])
        expect(rendered_models()).toEqual([`C`]) // one page rendered, all rows reported
      },
    )

    // Summary rows read the same stats the color scales use, so they must shrink with the
    // filter rather than describing the untouched data.
    it(`summarizes only the rows left after filtering`, async () => {
      const props = $state({
        data: [...metric_rows, { Model: `D`, Score: null, Tier: `gamma` }],
        columns: metrics,
        summary: [`mean`, `median`, `count`] as SummaryStat[],
        column_prefs: {} satisfies Record<string, ColumnPrefs>,
      })
      mount_table({}, props)
      const all_rows = [`mean`, `20`, ``, `median`, `20`, ``, `count`, `3`, ``]
      expect(summary_cells()).toEqual(all_rows)
      // a range filter, even an open one, drops cells without a number
      expect(rendered_models()).toEqual([`A`, `B`, `C`, `D`])
      await update(props, { column_prefs: { Score: { filter: { kind: `numeric` } } } })
      expect(rendered_models()).toEqual([`A`, `B`, `C`])
      await update(props, {
        column_prefs: { Score: { filter: { kind: `numeric`, min: 20 } } },
      })
      const filtered = [`mean`, `25`, ``, `median`, `25`, ``, `count`, `2`, ``]
      expect(summary_cells()).toEqual(filtered)
      // JSON writes -Infinity and Infinity alike (null), which kept the old filter cached
      for (const [max, shown] of [
        [-Infinity, []],
        [Infinity, [`A`, `B`, `C`]],
      ] as const) {
        await update(props, {
          column_prefs: { Score: { filter: { kind: `numeric`, max } } },
        })
        expect(rendered_models()).toEqual(shown)
      }
    })

    // parsed text is reused per row index across data updates, so a cell that changed, moved or
    // dropped out must not keep the number of the text it replaced
    it(`re-reads text cells whose row changed, moved or left`, async () => {
      const score_rows = (...scores: string[]) =>
        scores.map((Score, idx) => ({ Name: `row ${idx}`, Score }))
      const column_prefs: Record<string, ColumnPrefs> = {
        Score: { filter: { kind: `numeric`, min: 2 } },
      }
      const props = $state({
        data: score_rows(`1 ± 0.1`, `2 ± 0.1`, `30 ± 0.1`),
        columns: plain_columns(`Name`, `Score`),
        summary: [`mean`, `count`] as SummaryStat[],
        column_prefs,
      })
      mount_table({}, props)
      for (const [scores, shown, mean] of [
        [[`1 ± 0.1`, `2 ± 0.1`, `30 ± 0.1`], [`2 ± 0.1`, `30 ± 0.1`], `16`],
        [[`1 ± 0.1`, `8 ± 0.1`, `30 ± 0.1`], [`8 ± 0.1`, `30 ± 0.1`], `19`], // same index, new text
        [[`30 ± 0.1`, `1 ± 0.1`, `8 ± 0.1`], [`30 ± 0.1`, `8 ± 0.1`], `19`], // reordered
        [[`n/a`, `1 ± 0.1`, `8 ± 0.1`, `4 ± 0.1`], [`8 ± 0.1`, `4 ± 0.1`], `6`], // number to missing, longer
        [[`6 ± 0.1`], [`6 ± 0.1`], `6`], // missing to number, shorter
        [[`6 ± 0.1`, `1 ± 0.1`, `10 ± 0.1`], [`6 ± 0.1`, `10 ± 0.1`], `8`], // a dropped row's index returns
      ] as const) {
        await update(props, { data: score_rows(...scores) })
        expect(col_values(`Score`), scores.join(`, `)).toEqual(shown)
        expect(summary_cells(), scores.join(`, `)).toEqual([
          `mean`,
          mean,
          `count`,
          String(shown.length),
        ])
      }
      // one word makes the column text: no statistics, left-aligned
      await update(props, { column_prefs: {}, data: score_rows(`6 ± 0.1`, `word`) })
      expect(summary_cells()).toEqual([`mean`, ``, `count`, ``])
      expect(cell_at(0, 1).classList.contains(`numeric-col`)).toBe(false)
    })

    it(`normalizes columns independently and enables median summaries on demand`, async () => {
      const values = [...Array.from({ length: 20 }, (_, idx) => idx * 5), 10_000]
      const props = $state({
        data: values.map((value, idx) => ({
          Name: `row_${idx}`,
          Quantile: value,
          Linear: value,
        })),
        columns: [
          ...plain_columns(`Name`),
          { id: `Quantile`, label: `Quantile`, normalize: `quantile`, render_as: `bar` },
          { id: `Linear`, label: `Linear`, render_as: `bar` },
        ] as Column[],
        summary: [] as SummaryStat[],
      })
      mount_table({}, props)
      // the data bar's length is the value's place in the column's domain
      const fill = (row_idx: number, col_idx: number) =>
        cell_at(row_idx, col_idx).querySelector<HTMLElement>(`.data-bar`)?.style.width
      expect(fill(19, 1)).toBe(fill(20, 1)) // 95 and the outlier saturate above q95
      expect(fill(19, 2)).not.toBe(fill(20, 2)) // minmax keeps the full domain
      props.columns[1].normalize = `minmax`
      await update(props, { summary: [`median`] })
      expect(fill(19, 1)).toBe(fill(19, 2))
      expect(summary_cells()).toEqual([`median`, `50`, `50`])
      // A later column widens the shared domain of columns already processed.
      props.columns[1].domain_group = `values`
      props.columns[2].domain_group = `values`
      props.data[19].Linear = 10_000
      props.data[20].Linear = 20_000
      await tick()
      expect(fill(20, 1)).toBe(fill(19, 2))
      expect(fill(20, 1)).not.toBe(fill(20, 2))
    })

    // a cell without a number gets no bar; `both` paints its bar in the text color, since
    // the cell itself already carries the fill
    it.each([
      [`higher`, [10, 20, 30], [`0%`, `50%`, `100%`], `30`, `bar`],
      [`lower`, [10, 20, 30], [`100%`, `50%`, `0%`], `10`, `bar`],
      [undefined, [10, 20, 30], [`0%`, `50%`, `100%`], undefined, `both`],
      [`higher`, [10, null, 30], [`0%`, `100%`], `30`, `bar`],
      [`higher`, [10, Infinity, 30], [`0%`, `100%`], `30`, `bar`], // no end of the domain
      // equal values span no range: every bar is full, even where lower is better
      [`lower`, [5, 5, 5], [`100%`, `100%`, `100%`], `5`, `bar`],
    ] as const)(
      `sizes data bars and highlights best for better=%s, scores %j`,
      (better, scores, widths, best, render_as) => {
        mount_table({
          data: metric_rows.map((row, idx) => ({ ...row, Score: scores[idx] })),
          columns: [
            ...plain_columns(`Model`),
            { id: `Score`, label: `Score`, better, render_as, highlight_best: true },
          ],
        })
        const bars = [
          ...document.querySelectorAll<HTMLElement>(`td[data-col="Score"] .data-bar`),
        ]
        expect(bars.map((bar) => bar.style.width)).toEqual(widths)
        expect(new Set(bars.map((bar) => bar.style.background))).toEqual(
          new Set([
            render_as === `both`
              ? `currentcolor`
              : `var(--accent-color, light-dark(#3f6db3, cornflowerblue))`,
          ]),
        )
        expect(
          document.querySelector(`td.best-cell[data-col="Score"]`)?.textContent?.trim(),
        ).toBe(best)
      },
    )

    it.each<[string, Partial<TableProps>, string[]]>([
      [`clears the sort on the third click`, {}, [`ABC`, `CAB ↑`, `BAC ↓`, `ABC`]],
      [
        // the gradient-direction pref (context menu) overrides the column config for sorting
        // too, not just for the colors
        `starts ascending when column_prefs mark lower as better`,
        { column_prefs: { Score: { better: `lower` } } },
        [`ABC`, `BAC ↓`, `CAB ↑`, `ABC`],
      ],
      [
        `cycles an initial sort like a clicked one, through to the data's order`,
        { sort: [{ column: `Score`, dir: `desc` }] },
        [`CAB ↑`, `BAC ↓`, `ABC`, `CAB ↑`],
      ],
    ])(`%s`, async (_desc, props, states) => {
      const data = [20, 10, 30].map((Score, idx) => ({ Model: `ABC`[idx], Score }))
      mount_table({ data, columns: plain_columns(`Model`, `Score`), ...props })
      const header = header_of(`Score`)
      const shown: string[] = []
      for (const idx of states.keys()) {
        if (idx > 0) await click(header)
        const arrow = /[↑↓]/.exec(header.textContent ?? ``)?.[0] ?? ``
        shown.push(`${rendered_models().join(``)} ${arrow}`.trim())
      }
      expect(shown).toEqual(states)
    })

    // column_prefs holds widths and colors as well as filters, so a resize must not look
    // like a filter change — that re-filtered every row and wiped the cell selection.
    it(`updates preferences without rescanning offscreen rows or clearing selection`, async () => {
      let offscreen_reads = 0
      let search_reads = 0
      const props = $state({
        search: { keys: [`Hidden`] },
        data: [
          ...metric_rows,
          {
            Model: `D`,
            get Hidden() {
              search_reads++
              return `search only`
            },
            get Score() {
              offscreen_reads++
              return 40
            },
          },
        ],
        columns: metrics.map((col) => ({ ...col, highlight_best: true })),
        pagination: { page_size: 3 },
        summary: true,
        column_prefs: {} satisfies Record<string, ColumnPrefs>,
      })
      mount_table({}, props)
      const cell = cell_at(1, 1)
      await fire(cell, pointer_event(`pointerdown`, 0, 0, { button: 0 }))
      expect(n_selected()).toBe(1)

      offscreen_reads = 0
      await update(props, { column_prefs: { Score: { width: 180 } } }) // a resize, not a filter
      expect(n_selected()).toBe(1)
      expect(cell.style.width).toBe(`180px`)
      await update(props, {
        column_prefs: {
          Score: { width: 180, better: `lower`, color_scale: `interpolatePlasma` },
        },
      })
      expect(offscreen_reads).toBe(0)
      expect(search_reads).toBe(0) // an empty query never reads search-only keys
      expect(n_selected()).toBe(1)
      expect(doc_query(`td.best-cell[data-col="Score"]`).textContent?.trim()).toBe(`10`)
      expect(summary_cells()[1]).toBe(`25`)
      props.data[3] = { Model: `D`, Score: 80, Hidden: `updated` }
      await tick()
      expect(summary_cells()[1]).toBe(`35`)
    })

    // ColumnFilter's scoped rules outrank the .header-popover ones, so the panel follows the
    // header background only through the widget's own variable
    it(`themes the filter panel with the header background`, () => {
      expect(data_table_source).toMatch(
        /--column-filter-panel-bg: var\(--table-header-bg, var\(--page-bg, Canvas\)\)/,
      )
    })

    // Past the auto-detect cap a checklist would be unusable, but a column explicitly
    // configured as `category` must still get its full option list rather than an empty panel.
    it(`lists every option for an explicitly categorical column past the cap`, async () => {
      mount_table({
        data: Array.from({ length: 60 }, (_, idx) => ({ Tag: `t${idx}`, Score: idx })),
        columns: [
          { id: `Tag`, label: `<i>Tag</i> &amp; ID`, filter: `category` },
          ...plain_columns(`Score`),
        ],
        show_filters: true,
      })
      const trigger = doc_query<HTMLButtonElement>(`.column-filter-trigger`)
      expect(trigger.getAttribute(`aria-label`)).toBe(`Filter Tag & ID`) // as rendered
      await click(trigger)
      const options = document.querySelectorAll(`.column-filter-choices label`)
      expect(options).toHaveLength(60)
      // keys typed in the panel must not reach the sortable header underneath
      const panel = doc_query(`.column-filter-panel`)
      const event = new KeyboardEvent(`keydown`, { key: `Enter`, bubbles: true })
      vi.spyOn(event, `stopPropagation`)
      panel.dispatchEvent(event)
      expect(event.stopPropagation).toHaveBeenCalledOnce()
      expect(panel.getAttribute(`popover`)).toBe(`auto`)
      // close it the way light dismiss does
      panel.dispatchEvent(
        Object.assign(new Event(`beforetoggle`), { newState: `closed` }),
      )
      await tick()
      expect(document.querySelector(`.column-filter-panel`)).toBeNull()
    })

    // The funnel lives inside the sortable header, so every interaction with it must stop
    // before the header sorts or starts a drag
    it(`drives numeric, category and text filters from the header panel without sorting`, async () => {
      const column_prefs: Record<string, ColumnPrefs> = {}
      const state = $state({ column_prefs })
      const columns: Column[] = [
        { id: `Model`, label: `Model`, filter: `text` },
        ...metrics.slice(1),
      ]
      mount_table({ data: metric_rows, columns, show_filters: true }, state)
      const headers = document.querySelectorAll<HTMLElement>(`th`)
      const open_panel = async (header_cell: HTMLElement) => {
        await click(header_cell.querySelector<HTMLElement>(`.column-filter-trigger`))
        expect(document.querySelectorAll(`.column-filter-panel`)).toHaveLength(1) // one at a time
        return document.querySelectorAll<HTMLInputElement>(`.column-filter-panel input`)
      }
      const set_input = (input: HTMLInputElement, value: string) =>
        fire_input(input, value, `input`)
      const filter_of = (col_id: string) => state.column_prefs[col_id]?.filter

      const [min_input, max_input] = await open_panel(headers[1])
      expect(min_input.getAttribute(`placeholder`)).toBe(`10`)
      await set_input(min_input, `15`)
      expect(rendered_models()).toEqual([`B`, `C`])
      await set_input(max_input, `25`)
      expect(filter_of(`Score`)).toEqual({ kind: `numeric`, min: 15, max: 25 })
      await set_input(min_input, ``)
      await set_input(max_input, `abc`) // neither bound left: the filter is dropped entirely
      expect(filter_of(`Score`)).toBeUndefined()
      expect(rendered_models()).toEqual([`A`, `B`, `C`])

      const [alpha_box] = await open_panel(headers[2])
      await click(alpha_box)
      expect(filter_of(`Tier`)).toEqual({ kind: `category`, values: [`beta`] })
      expect(rendered_models()).toEqual([`B`])
      await click(`.column-filter-clear`)
      expect(filter_of(`Tier`)).toBeUndefined()

      const [text_input] = await open_panel(headers[0])
      await set_input(text_input, `c`)
      expect(filter_of(`Model`)).toEqual({ kind: `text`, text: `c` })
      expect(rendered_models()).toEqual([`C`])

      // none of this reached the header: nothing got sorted
      expect(
        [...headers].map((header_cell) => header_cell.getAttribute(`aria-sort`)),
      ).toEqual(Array(3).fill(`none`))
    })

    it(`omits summary statistics for columns that aren't fully numeric`, () => {
      const stats_spy = vi.spyOn(data_table_module, `compute_column_stats`)
      mount_table({
        data: [
          { Model: `A`, Score: 10, Mixed: `ok` },
          { Model: `B`, Score: 20, Mixed: 2 },
        ],
        columns: plain_columns(`Model`, `Score`, `Mixed`),
        summary: [`mean`],
      })
      // one pass per column holding numbers (not the text-only Model): writing back the
      // resolved column_order re-scans none
      expect(stats_spy).toHaveBeenCalledTimes(2)
      expect(summary_cells()).toEqual([`mean`, `15`, ``]) // Mixed has a text value -> no mean
    })

    // Keyboard parity: arrows walk the active cell, Shift extends the rectangle,
    // Alt moves the column. All three were mouse-only before.
    it(`navigates, extends selection and moves columns from the keyboard`, async () => {
      const props = $state({
        data: metric_rows,
        columns: metrics,
        keyboard_cells: true,
        column_order: [] as string[],
      })
      mount_table({}, props)

      // exactly one cell owns the tab stop, and it moves with the arrows
      expect(cell_at(0, 0).getAttribute(`tabindex`)).toBe(`0`)
      expect([...document.querySelectorAll(`td[tabindex="0"]`)]).toHaveLength(1)

      await press(cell_at(0, 0), `ArrowDown`)
      expect(n_selected()).toBe(1)
      expect(cell_at(1, 0).classList.contains(`cell-selected`)).toBe(true)
      expect(cell_at(1, 0).getAttribute(`tabindex`)).toBe(`0`)
      expect(document.activeElement).toBe(cell_at(1, 0))

      await press(cell_at(1, 0), `ArrowRight`, { shiftKey: true })
      expect(n_selected()).toBe(2)
      // Alt+Up/Down means nothing to the table: the browser keeps the key
      const alt_up = await press(cell_at(1, 0), `ArrowUp`, { altKey: true })
      expect([alt_up.defaultPrevented, n_selected()]).toEqual([false, 2])

      await press(cell_at(1, 1), `ArrowLeft`, { altKey: true })
      expect(props.column_order).toEqual([`Score`, `Model`, `Tier`])
      await press(cell_at(1, 0), `ArrowLeft`, { altKey: true }) // already first
      expect(props.column_order).toEqual([`Score`, `Model`, `Tier`])
    })

    // A persisted column_order may be stale (renamed/removed columns), partial (new columns)
    // or even contain repeats; the table renders the resolved order and writes it back.
    it(`reconciles a bound column_order with the current columns`, async () => {
      const state = $state({
        data: metric_rows,
        columns: metrics,
        column_order: [`Tier`, `Tier`, `Ghost`],
      })
      mount_table({}, state)
      expect(state.column_order).toEqual([`Tier`, `Model`, `Score`])
      expect(texts(`th`)).toEqual(state.column_order)

      await update(state, { columns: metrics.filter((col) => col.label !== `Model`) })
      expect(state.column_order).toEqual([`Tier`, `Score`])
      expect(texts(`th`)).toEqual([`Tier`, `Score`])

      // while data reloads there are no columns: the persisted order survives
      await update(state, { data: [], columns: [] })
      expect(state.column_order).toEqual([`Tier`, `Score`])
    })
  })

  describe(`Export`, () => {
    it.each<[TableProps[`export_formats`], string[]]>([
      [
        undefined,
        [`PNG`, `WebP`, `JPEG`, `SVG`, `CSV`, `TSV`, `JSON`, `Markdown`, `LaTeX`],
      ],
      [
        [`csv`, `tsv`],
        [`CSV`, `TSV`],
      ],
    ])(`export_formats=%j offers %j`, async (export_formats, labels) => {
      mount_sample({ export_formats })
      await toggle_export_pane()
      expect(texts(`.export-item`)).toEqual(labels)
      // an open pane keeps the hover toolbar visible
      expect(doc_query(`.control-buttons`).classList.contains(`force-visible`)).toBe(true)
    })

    it(`offers no export button without export formats`, () => {
      mount_sample({ export_formats: [] })
      expect(document.querySelector(`button[aria-label="Export"]`)).toBeNull()
    })

    // the pane's content unmounts on close; what the user set in it must not
    it(`keeps the typed file name and image options across close and reopen`, async () => {
      mount_sample()
      await toggle_export_pane()
      const fields = () => ({
        name: doc_query<HTMLInputElement>(`.export-destination input[type="text"]`),
        dpi: doc_query<HTMLInputElement>(`.export-grid input[type="number"]`),
        opaque: doc_query<HTMLInputElement>(`.export-grid input[type="checkbox"]`),
      })
      const { name, dpi, opaque } = fields()
      await fire_input(name, `my-table`, `input`)
      await fire_input(dpi, `300`, `input`, `change`)
      await click(opaque)
      await toggle_export_pane() // the toggle closes the open pane
      expect(document.querySelector(`.export-destination`)).toBeNull()
      await toggle_export_pane()
      const reopened = fields()
      expect([reopened.name.value, reopened.dpi.value, reopened.opaque.checked]).toEqual([
        `my-table`,
        `300`,
        true,
      ])
    })

    // Mounts the sample table, downloads it in `format` and returns the exported text
    const export_table_text = async (format: string, props: Partial<TableProps>) => {
      const on_export = vi.fn<NonNullable<TableProps[`on_export`]>>()
      mount_sample({ show_column_toggle: true, on_export, ...props })
      await toggle_export_pane()
      await click(`[aria-label="Download ${format}"]`)
      await vi.waitFor(() => expect(on_export).toHaveBeenCalledOnce())
      const [id, context] = on_export.mock.calls[0]
      const ext = { CSV: `csv`, Markdown: `md`, LaTeX: `tex`, JSON: `json` }[format]
      expect([id, context.filename]).toEqual([ext, `table-export.${ext}`])
      assert(typeof context.data === `string`)
      return context.data
    }

    // Escaping itself is covered by the exporter unit tests; this checks the download wiring,
    // header markup stripping and numeric-column alignment for every format
    // oxfmt-ignore
    it.each<[string, RowData, string[]]>([
      [`CSV`, { Model: `say "hi", ok`, 'E<sub>f</sub> &amp; &Delta;H': 1 },
        [`Model,Ef & ΔH`, `"say ""hi"", ok",1`]],
      [`Markdown`, { Model: `a\nb|c`, 'E<sub>f</sub>': 1 },
        [`| Model | Ef |`, `| :--- | ---: |`, `| a<br>b\\|c | 1 |`]],
      [`LaTeX`, { Model: `Fe_2 & x^2 100%`, 'E<sub>f</sub>': 1 }, [
        `\\begin{tabular}{lr}`,
        `  \\toprule`,
        `  Model & Ef \\\\`,
        `  \\midrule`,
        `  Fe\\_2 \\& x\\textasciicircum{}2 100\\% & 1 \\\\`,
        `  \\bottomrule`,
        `\\end{tabular}`,
      ]],
      // JSON keys by column ID and keeps numbers, but string cells lose their markup
      [`JSON`, { Model: `<b>Fe</b>&amp;O`, 'E<sub>f</sub>': 1 },
        [`[`, `  {`, `    "Model": "Fe&O",`, `    "E<sub>f</sub>": 1`, `  }`, `]`]],
    ])(
      `downloads %s with stripped headers and aligned numeric columns`,
      async (format, row, expected) => {
        const columns = plain_columns(...Object.keys(row))
        const text = await export_table_text(format, { data: [row], columns })
        expect(text.split(`\n`)).toEqual(expected)
      },
    )

    // data formats write missing cells empty (CSV) or null (JSON), presentation formats as
    // shown; text-less cells export their data-sort-value
    const missing_rows = [
      {
        Name: `A`,
        Score: 1,
        Note: `<span data-sort-value="">n/a <small>x</small></span>`,
      },
      { Name: `B`, Score: `n/a`, Note: `<span data-sort-value="ok"><svg></svg></span>` },
      { Name: `C`, Score: 2, Note: `<span data-sort-value="">42</span>` },
    ]
    it.each<[string, string[]]>([
      [`CSV`, [`Name,Score,Note`, `A,1,`, `B,,ok`, `C,2,`]],
      [
        `Markdown`,
        [
          `| Name | Score | Note |`,
          `| :--- | ---: | :--- |`,
          `| A | 1 | n/a x |`,
          `| B | n/a | ok |`,
          `| C | 2 | 42 |`,
        ],
      ],
    ])(`exports missing cells to %s`, async (format, expected) => {
      const columns = plain_columns(`Name`, `Score`, `Note`)
      const text = await export_table_text(format, { data: missing_rows, columns })
      expect(text.split(`\n`)).toEqual(expected)
    })

    it(`renders, summarizes and exports a numeric column with n/a cells`, async () => {
      const columns = plain_columns(`Name`, `Score`, `Note`)
      const props = { data: missing_rows, columns, summary: true }
      const json = await export_table_text(`JSON`, props)
      expect(JSON.parse(json)).toEqual([
        { Name: `A`, Score: 1, Note: null },
        { Name: `B`, Score: null, Note: `ok` },
        { Name: `C`, Score: 2, Note: null },
      ])
      const score = doc_query(`td[data-col="Score"][data-row-idx="1"]`)
      // the host's own n/a text, not the table's missing note
      expect([score.textContent?.trim(), score.querySelector(`[data-title]`)]).toEqual([
        `n/a`,
        null,
      ])
      expect(score.classList.contains(`numeric-col`)).toBe(true)
      expect(summary_cells()).toContain(`1.5`)
    })

    it(`text formats copy to the clipboard, TSV for pasting into spreadsheet columns`, async () => {
      mount_sample({ data: [{ Model: `Model\tA\nB`, Score: 1, Value: 2 }] })
      await toggle_export_pane()
      await click(doc_query(`[aria-label="Copy TSV to clipboard"]`))
      await vi.waitFor(() =>
        expect(write_clipboard).toHaveBeenLastCalledWith(
          `Model\tScore\tValue\nModel A B\t1\t2`,
        ),
      )
    })

    // sorted, rows C, B (data order would export B, C); unsorted, data order, not click order
    it.each<[TableSort[], string[], string[]]>([
      [
        [{ column: `Value`, dir: `desc` }],
        [`Model B`, `Model C`],
        [`Model C`, `Model B`],
      ],
      [[], [`Model C`, `Model A`], [`Model A`, `Model C`]],
    ])(
      `exports only the selected rows, in the current sort order %j`,
      async (sort, selected_ids, expected) => {
        const props = { show_row_select: true, row_key: `Model`, sort, selected_ids }
        const text = await export_table_text(`CSV`, props)
        const models = text.trim().split(`\n`).slice(1)
        expect(models.map((line) => line.split(`,`)[0])).toEqual(expected)
      },
    )
  })

  describe(`Controls`, () => {
    it(`passes resolved columns and unfiltered numeric detection to host controls`, () => {
      const controls = createRawSnippet<
        [Column<object>[], (col: Column<object>) => boolean]
      >((columns, has_numeric) => ({
        render: () =>
          `<span id="host-cols">${columns()
            .map((col) => `${col.id}=${has_numeric()(col)}`)
            .join(`,`)}</span>`,
      }))
      mount_table({
        data: value_rows([1, null]),
        columns: [...plain_columns(`Name`), grouped(`Score`, `Metrics`, `Value`)],
        search_query: `B`,
        show_controls: `always`,
        controls,
      })
      expect(doc_query(`#host-cols`).textContent).toBe(`Name=false,Score (Metrics)=true`)
    })

    it(`show_controls picks the toolbar mode, controls and controls_props reach the toolbar`, async () => {
      const state = $state<{ show_controls: `hover` | `always` | `never` }>({
        show_controls: `always`,
      })
      const controls_props = { class: `host-bar`, style: `opacity: 0.5`, id: `bar` }
      const controls = raw_snippet(`<span class="host-controls"></span>`)
      mount_sample({ search: true, controls_props, controls }, state)
      const row = doc_query(`.control-buttons`)
      expect([...row.classList]).toEqual(
        expect.arrayContaining([`always-visible`, `host-bar`]),
      )
      expect([row.style.opacity, row.id]).toEqual([`0.5`, `bar`])
      expect(row.querySelector(`.host-controls`)).not.toBeNull()
      await update(state, { show_controls: `hover` })
      expect(row.classList.contains(`hover-visible`)).toBe(true)
      await update(state, { show_controls: `never` })
      expect(document.querySelector(`.control-buttons`)).toBeNull()
      expect(document.querySelectorAll(`tbody tr`)).toHaveLength(sample_data.length)
    })

    // Every built-in string goes through `labels`: with each replaced by its ⟦key⟧, all must
    // show up in the rendered text or an attribute (aria-label, title, placeholder,
    // data-title) once the part using them is on screen
    type LabelKey = keyof DataTableLabels
    const marked_labels: Partial<DataTableLabels> = {
      ...Object.fromEntries(
        Object.entries(DATA_TABLE_LABELS).map(([key, label]) => [
          key,
          typeof label === `function` ? () => `⟦${key}⟧` : `⟦${key}⟧`,
        ]),
      ),
      column_picker: { trigger: `⟦column_picker⟧` },
      column_filter: { trigger: () => `⟦column_filter⟧` },
      export_panel: { data: `⟦export_panel⟧` },
    }
    const open_score_menu = () => open_context_menu(header_of(`Score`))
    // copies a column, then waits for the toast: it mounts before the write settles
    const copy_toast = async (label: string) => {
      await open_score_menu()
      await click(`[role="menuitem"]`)
      await vi.waitFor(() => expect(texts(`.copy-toast`)).toEqual([label]))
    }
    const dated = (datetime_format: DateTimeFormatMode): Partial<TableProps> => ({
      data: [{ Model: `A`, Score: new Date(2024, 0, 2) }],
      columns: [
        ...plain_columns(`Model`),
        { id: `Score`, label: `Score`, datetime_format },
      ],
    })
    const selectable = { show_row_select: true, show_row_numbers: true }
    // props to mount with, the labels they show, and how to reveal the labelled part
    // oxfmt-ignore
    const label_cases: [string, Partial<TableProps>, LabelKey[], (() => Promise<void>)?][] = [
      [`table and toolbar`, { search: true, summary: true, show_column_toggle: true, show_filters: true },
        [`search`, `export`, `column_picker`, `column_filter`, `resize_column`, `missing`,
          `missing_title`, `summary_stat`]],
      [`open search box`, { search: { expanded: true } }, [`clear_search`, `search_placeholder`]],
      [`partial row selection`, { ...selectable, selected_ids: [`A`] },
        [`clear_selected`, `select_page`, `select_row`, `row_number`]],
      [`full row selection`, { ...selectable, selected_ids: [`A`, `B`, `C`] }, [`deselect_all`]],
      [`empty table`, { data: [] }, [`no_data`]],
      [`virtualized rows`, { virtual: true, data: Array.from({ length: 100 }, (_, Model) => ({ Model })) },
        [`rendered_rows`]],
      [`pagination`, { pagination: { page_size: 1, page_sizes: [1, 2] } },
        [`first_page`, `previous_page`, `next_page`, `last_page`, `page`, `of_pages`, `total_rows`,
          `rows_per_page`, `page_size`]],
      [`header context menu`, { allow_better_toggle: true },
        [`context_menu`, `copy`, `copy_column`, `better_direction`, `higher_is_better`,
          `lower_is_better`, `pin_column`, `pin_left`, `pin_right`], open_score_menu],
      [`cell context menu`, { keyboard_cells: true }, [`copy_selection`], async () => {
        await press(cell_at(0, 1), `ArrowDown`) // selects one cell
        await open_context_menu(cell_at(1, 1))
      }],
      [`export pane`, {}, [`export_pane`, `export_panel`], () => click(`.pane-toggle`)],
      [`copy toast`, {}, [`copied`], () => copy_toast(`⟦copied⟧`)],
      [`failed copy toast`, {}, [`copy_failed`], () => {
        write_clipboard.mockRejectedValueOnce(new Error(`denied`))
        return copy_toast(`⟦copy_failed⟧`)
      }],
      [`date format menu`, dated(`date`), [`datetime_format_for`, `datetime_mode`],
        () => click(`.datetime-format-trigger`)],
      [`date format tooltip`, dated(`date`), [`datetime_format`], () =>
        fire(doc_query(`.datetime-format-trigger`), new FocusEvent(`focusin`, { bubbles: true }))],
      [`relative dates`, dated(`relative`), [`relative_time`]],
    ]
    it.each(label_cases)(
      `labels replace the built-in text: %s`,
      async (_desc, props, keys, open) => {
        mount_table({
          data: [
            { Model: `A`, Score: 1 },
            { Model: `B`, Score: null },
            { Model: `C`, Score: 3 },
          ],
          columns: plain_columns(`Model`, `Score`),
          row_key: `Model`,
          ...props,
          labels: Object.fromEntries(keys.map((key) => [key, marked_labels[key]])),
        })
        await open?.()
        const html = document.body.innerHTML
        expect(keys.filter((key) => !html.includes(`⟦${key}⟧`))).toEqual([])
      },
    )
    it(`checks every label`, () => {
      const checked = label_cases.flatMap(([, , keys]) => keys)
      expect(checked.toSorted()).toEqual(Object.keys(DATA_TABLE_LABELS).toSorted())
    })

    // English defaults pluralize by count
    it.each([
      [DATA_TABLE_LABELS.total_rows, `(1 row)`, `(2 rows)`],
      [DATA_TABLE_LABELS.copy_column, `Copy column (1 value)`, `Copy column (2 values)`],
      [
        DATA_TABLE_LABELS.copy_selection,
        `Copy selection (1 cell)`,
        `Copy selection (2 cells)`,
      ],
    ])(`default %# pluralizes: %s`, (label, one, two) => {
      expect([label(1), label(2)]).toEqual([one, two])
    })
  })

  describe(`cell range selection and column copy`, () => {
    const pointer = (type: string, init: MouseEventInit = {}) =>
      pointer_event(type, 0, 0, { button: 0, ...init })
    const drag_cells = (
      from: [number, number],
      target: [number, number],
      init: MouseEventInit = {},
    ) => {
      cell_at(...from).dispatchEvent(pointer(`pointerdown`, init))
      cell_at(...target).dispatchEvent(pointer(`pointermove`, { buttons: 1 }))
      globalThis.window.dispatchEvent(pointer(`pointerup`))
    }
    // the copy event Cmd/Ctrl+C or Edit > Copy fires on the focused element; returns what
    // the table put on the clipboard
    const copy_cells = (target: EventTarget = document) => {
      const event = new ClipboardEvent(`copy`, { bubbles: true, cancelable: true })
      Object.assign(event, { clipboardData: new DataTransfer() })
      target.dispatchEvent(event)
      return event.clipboardData?.getData(`text/plain`)
    }
    it(`reads each offscreen row once per copy, across selected columns`, async () => {
      const ids = Array.from({ length: 200 }, (_, idx) => idx)
      const read_row = vi.fn((idx: number) => ({ id: idx, score: idx * 2 }))
      mount_table({
        data: { ids, row_at: read_row },
        row_key: `id`,
        virtual: true,
        columns: plain_columns(`id`, `score`),
      })
      drag_cells([0, 0], [59, 1])
      const scroller = doc_query<HTMLDivElement>(`.table-scroll`)
      scroller.scrollTop = 3300
      await fire(scroller, new Event(`scroll`))
      read_row.mockClear()
      expect(copy_cells()).toBe(
        ids
          .slice(0, 60)
          .map((idx) => `${idx}\t${idx * 2}`)
          .join(`\n`),
      )
      expect(read_row.mock.calls.flat()).toEqual(ids.slice(50, 60))
    })
    const written_text = () => write_clipboard.mock.lastCall?.[0]
    it(`selects, extends, replaces, and copies cell ranges`, async () => {
      mount_sample()

      drag_cells([0, 0], [1, 1])
      await tick()

      expect(n_selected()).toBe(4)
      // a focused resize handle lets the copy through
      expect(copy_cells(doc_query(`.resize-handle`))).toBe(`Model A\t0.95\nModel B\t0.85`)
      // the keyboard copy confirms like the menu's Copy, without a second clipboard write
      await tick()
      expect(document.querySelector(`.copy-toast`)?.textContent).toBe(`Copied!`)
      expect(write_clipboard).not.toHaveBeenCalled()

      drag_cells([0, 0], [0, 0])
      drag_cells([2, 2], [2, 2], { shiftKey: true })
      await tick()

      expect(n_selected()).toBe(2)
      expect(copy_cells()).toBe(`Model A\n300`)

      drag_cells([2, 1], [2, 1])
      await tick()

      expect(n_selected()).toBe(1)
      expect(cell_at(2, 1).classList.contains(`cell-selected`)).toBe(true)
    })

    it.each<[string, (state: Partial<TableProps>) => void]>([
      [`hide`, (state) => (state.hidden_columns = [`Value`])],
      [`reorder`, (state) => (state.column_order = [`Score`, `Model`, `Value`])],
      [`sort`, () => header_of(`Model`).click()],
      [
        `filter`, // drops only the unselected last row, so the selected cells all still exist
        (state) =>
          (state.column_prefs = { Value: { filter: { kind: `numeric`, max: 250 } } }),
      ],
      // from a focused resize handle, which must let it bubble to the window
      [`Escape`, () => press_key(doc_query(`.resize-handle`), `Escape`)],
      [`outside press`, () => document.body.dispatchEvent(pointer(`pointerdown`))],
    ])(`clears a cell selection on %s`, async (_desc, act) => {
      const state = $state({ hidden_columns: [], column_order: [], column_prefs: {} })
      mount_sample({}, state)
      drag_cells([0, 0], [1, 1])
      cell_at(1, 1).dispatchEvent(pointer(`click`)) // consume the post-drag click guard
      await tick()
      expect(n_selected()).toBe(4)
      act(state)
      await tick()
      expect(n_selected()).toBe(0)
    })

    // DataTable hands its row ids and visible columns in as the layout
    it(`CellSelection empties when its layout changes, keeping one empty array`, () => {
      const layout = $state({ rows: 3 })
      const selection = new CellSelection(() => layout.rows)
      const empty = selection.rects
      selection.start_drag({ row: 1, col: 1 }, false)
      expect(selection.has(1, 1)).toBe(true)
      layout.rows = 2
      expect(selection.rects).toBe(empty)
      expect(selection.has(1, 1)).toBe(false)
      layout.rows = 1 // a reset of an empty selection hands dependents no new array
      expect(selection.rects).toBe(empty)
      selection.step({ row: 0, col: 0 }, { row: 0, col: 1 }, false)
      selection.clear()
      expect(selection.rects).toBe(empty)
    })

    // A live refresh (fresh row objects, e.g. trajectory frames) cleared the selection even
    // with every row id in place; only a change of ids or order must clear it
    it(`keeps a cell selection across a refresh that keeps row ids and order`, async () => {
      let data = $state.raw<RowData[]>(sample_data)
      mount_sample(
        { row_key: `Model` },
        {
          get data() {
            return data
          },
        },
      )
      drag_cells([0, 0], [1, 1])
      cell_at(1, 1).dispatchEvent(pointer(`click`)) // consume the post-drag click guard
      await tick()
      expect(n_selected()).toBe(4)
      data = sample_data.map((row) => ({ ...row, Score: row.Score + 0.01 }))
      await tick()
      expect(n_selected()).toBe(4)
      expect(cell_at(0, 1).textContent?.trim()).toBe(`0.96`)
      flushSync(() => {
        data = data.toReversed()
      })
      expect(n_selected()).toBe(0)
    })

    it(`suppresses the row click that follows a cell drag`, () => {
      const on_row_click = vi.fn()
      mount_sample({ on_row_click })

      // drag across cells -> the click on release must not fire the row action
      drag_cells([0, 0], [1, 1])
      cell_at(1, 1).dispatchEvent(pointer(`click`))
      expect(on_row_click).not.toHaveBeenCalled()

      // plain click (pointer never moved) still fires the row action
      drag_cells([0, 0], [0, 0])
      cell_at(0, 0).dispatchEvent(pointer(`click`))
      expect(on_row_click).toHaveBeenCalledTimes(1)
    })

    // A cell's own tab and newline would split it into extra TSV cells and rows
    it(`right-click copy column copies all filtered rows across pages`, async () => {
      const data = sample_data.with(2, { ...sample_data[2], Model: `Model\tC\nx` })
      mount_sample({ data, pagination: { page_size: 2 } })

      await open_context_menu(cell_at(0, 0))
      const copy_option = menu_item(`Copy column`)
      expect(copy_option?.textContent).toContain(`3 values`)
      await click(copy_option)

      // all rows, not just the 2 on the current page
      expect(written_text()).toBe(`Model A\nModel B\nModel C x`)
      expect(document.querySelector(`.action-menu`)).toBeNull()
      // glyph buttons (› ») get their tooltip from the title
      expect(doc_query(`button[aria-label="Next page"]`).title).toBe(`Next page`)
      await click(doc_query(`button[aria-label="Next page"]`))
      drag_cells([2, 0], [2, 1])
      expect(copy_cells()).toBe(`Model C x\t0.75`)
    })

    // right-clicking another column while the menu is open must retarget it, not leave it
    // dismissed: the pointerdown of that right-click is an outside press
    it(`header context menu retargets, offering a better direction on numeric columns only`, async () => {
      mount_sample({
        columns: plain_columns(`Model`, `Value`),
        allow_better_toggle: true,
      })
      for (const [col_id, has_better] of [
        [`Model`, false],
        [`Value`, true],
      ] as const) {
        header_of(col_id).dispatchEvent(pointer(`pointerdown`, { button: 2 }))
        await open_context_menu(header_of(col_id))
        expect(menu_item(`Copy column`), col_id).toBeDefined()
        expect(menu_item(`is better`) !== undefined, col_id).toBe(has_better)
      }
    })
  })

  describe(`Infinite scroll (virtualized rows)`, () => {
    const row_height_px = 33
    const overscan = 10
    const min_window = 60
    // happy-dom has no layout: rows have no offsetHeight, so the window follows the
    // row-height estimate and min_window (above the 29 rows the mocked 600px viewport plus
    // overscan would need at the top)
    const rows_of = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({ Model: `Model ${idx}`, Score: idx }))
    const many_rows = rows_of(200)
    const big_rows = rows_of(VIRTUAL_ROW_THRESHOLD + 1) // where unset `virtual` turns on
    const two_cols = plain_columns(`Model`, `Score`)
    const rendered_rows = () =>
      document.querySelectorAll(`tbody tr:not(.virtual-spacer):not(.empty-row)`)
    const spacers = () => [
      ...document.querySelectorAll<HTMLTableRowElement>(`tr.virtual-spacer`),
    ]
    const scroll_to = async (scroll_top: number): Promise<HTMLDivElement> => {
      const scroller = doc_query<HTMLDivElement>(`.table-scroll`)
      scroller.scrollTop = scroll_top
      await fire(scroller, new Event(`scroll`))
      return scroller
    }

    const mount_virtual = (
      props: Partial<TableProps> = {},
      state: Partial<TableProps> = {},
    ) =>
      mount_table({ data: many_rows, columns: two_cols, virtual: true, ...props }, state)

    it.each<[string, Partial<TableProps>, number, boolean]>([
      [`virtual={true} caps rendered rows`, {}, min_window, true],
      [`custom min_window bounds the window`, { virtual: { min_window: 40 } }, 40, true],
      [
        `pagination disables virtualization`,
        { pagination: { page_size: 10 } },
        10,
        false,
      ],
    ])(`%s`, (_desc, props, n_rendered, virtualized) => {
      mount_virtual(props)
      expect(rendered_rows()).toHaveLength(n_rendered)
      expect(document.querySelector(`tr.stripe`)).toBeNull() // striped is opt-in
      // the window starts at the top: one bottom spacer and a shown-of-total count
      expect(spacers().map((spacer) => spacer.style.height)).toEqual(
        virtualized ? [`${(many_rows.length - n_rendered) * row_height_px}px`] : [],
      )
      expect(document.querySelector(`.row-count-info`)?.textContent?.trim()).toBe(
        virtualized ? `${n_rendered} of ${many_rows.length} rows` : undefined,
      )
      expect(document.querySelector(`.pagination`) !== null).toBe(`pagination` in props)
    })

    // Unset, it follows the data across the threshold (live appends, a smaller replacement),
    // but not a search: typing would flip the rendering mode back and forth
    it(`unset virtual turns on past the row threshold, whatever the search leaves`, async () => {
      vi.useFakeTimers()
      const state = $state<{
        data: typeof many_rows
        search_query: string
        virtual?: boolean | undefined
      }>({ data: rows_of(VIRTUAL_ROW_THRESHOLD), search_query: ``, virtual: undefined })
      mount_table({ columns: two_cols, search: true }, state)
      const shape = () => [rendered_rows().length, spacers().length]
      expect(shape()).toEqual([VIRTUAL_ROW_THRESHOLD, 0])
      await update(state, { data: big_rows })
      expect(shape()).toEqual([min_window, 1])
      await update(state, { virtual: false })
      expect(shape()).toEqual([big_rows.length, 0])
      await update(state, { virtual: undefined })
      expect(shape()).toEqual([min_window, 1])
      await settle_search(state, `Model 1`)
      expect(shape()).toEqual([min_window, 1])
      await update(state, { data: rows_of(VIRTUAL_ROW_THRESHOLD) })
      const n_matches = state.data.filter(({ Model }) => Model.includes(`Model 1`)).length
      expect(shape()).toEqual([n_matches, 0])
    })

    // Virtualizing bounds the table's own scroller (class `virtual`: a default max-height), so
    // its scroll alone decides which rows render: a page scroll leaves the window be. Scrolled
    // 101 rows in, the window starts at row 91 behind a spacer <tr>, which flips :nth-child
    // parity, so `striped` must go by row index: even indices get the stripe
    it(`windows rows by its own bounded scroller, striped by row index`, async () => {
      mount_virtual({ striped: true })
      const scroller = await scroll_to(101 * row_height_px)
      expect(scroller.classList).toContain(`virtual`)
      expect(spacers()[0].style.height).toBe(`${(101 - overscan) * row_height_px}px`)
      const rows = [...rendered_rows()]
      expect(rows[0].getAttribute(`data-row-idx`)).toBe(`91`)
      const off_parity = rows.filter(
        (row) =>
          row.classList.contains(`stripe`) !==
          (Number(row.getAttribute(`data-row-idx`)) % 2 === 0),
      )
      expect(off_parity).toEqual([])
      await fire(document, new Event(`scroll`))
      expect(spacers()[0].style.height).toBe(`${(101 - overscan) * row_height_px}px`)
    })

    // a row a linked view names (an atom hovered in 3D) outside the window is scrolled to, and
    // followed when new data (the next frame) moves it while it stays named
    it(`highlighted_row_id scrolls an unrendered row into the window`, async () => {
      const state = $state({ data: many_rows })
      mount_virtual({ row_key: `Score`, highlighted_row_id: 150 }, state)
      await tick()
      const scroller = doc_query<HTMLDivElement>(`.table-scroll`)
      // centred in the viewport by the row-height estimate
      expect(scroller.scrollTop).toBe(150 * row_height_px - scroller.clientHeight / 2)
      expect(doc_query(`tbody tr.hovered`).textContent).toContain(`Model 150`)
      await update(state, { data: many_rows.toReversed() })
      expect(scroller.scrollTop).toBe(49 * row_height_px - scroller.clientHeight / 2)
    })

    it(`moves the window without forcing layout and preserves absolute row numbers`, async () => {
      const rect_spy = vi.spyOn(Element.prototype, `getBoundingClientRect`)
      const row_key = vi.fn((row: RowData) => Number(row.Score))
      mount_virtual({ show_row_numbers: true, keyboard_cells: true, row_key })
      rect_spy.mockClear()
      const scroller = await scroll_to(30 * row_height_px)
      expect(rect_spy).not.toHaveBeenCalled()
      // a scroll within one row keeps the window, so no rendered row is re-keyed
      row_key.mockClear()
      await scroll_to(30 * row_height_px + 5)
      expect(row_key).not.toHaveBeenCalled()
      await scroll_to(30 * row_height_px)

      const start = 30 - overscan
      const end = start + min_window
      expect(rendered_rows()).toHaveLength(min_window)
      expect(spacers()).toHaveLength(2)
      expect(spacers()[0].style.height).toBe(`${start * row_height_px}px`)
      expect(spacers()[1].style.height).toBe(
        `${(many_rows.length - end) * row_height_px}px`,
      )
      expect(rendered_rows()[0].querySelector(`.row-num-col`)?.textContent?.trim()).toBe(
        `21`,
      )
      expect(col_values(`Model`)[0]).toBe(`Model 20`)

      // the tab stop moves one row down: only those two cells re-apply their attributes
      const cells = [...document.querySelectorAll(`tbody td[data-col-idx]`)]
      const updates = count_attribute_updates(cells)
      await press(cell_at(start, 0), `ArrowDown`)
      expect(document.activeElement).toBe(cell_at(start + 1, 0))
      expect(updates.filter(Boolean)).toHaveLength(2)

      await press(cell_at(start, 0), `ArrowRight`)
      expect(scroller.scrollTop).toBe(30 * row_height_px)

      await press(cell_at(end - 1, 0), `ArrowDown`)
      expect(scroller.scrollTop).toBe(end * row_height_px)
      expect(document.activeElement).toBe(cell_at(end, 0))
    })

    it(`measures hidden rows on resize without scroll feedback`, async () => {
      let measurement_reads = 0
      let rows_have_layout = false
      vi.spyOn(HTMLElement.prototype, `offsetHeight`, `get`).mockImplementation(function (
        this: HTMLElement,
      ) {
        if (!(this instanceof HTMLTableRowElement)) return 0
        if (++measurement_reads > min_window * 5)
          throw new Error(`row-height measurement loop`)
        if (!rows_have_layout) return 0
        const row_idx = Number(
          this.querySelector<HTMLElement>(`[data-row-idx]`)?.dataset.rowIdx,
        )
        return row_idx < 90 ? 20 : 60
      })
      const state = $state({ data: [] as RowData[] })
      mount_virtual({}, state)
      expect(measurement_reads).toBe(0)

      await update(state, { data: many_rows })

      for (const scroll_top of [3000, 0, 3000, 0]) {
        await scroll_to(scroll_top)
        expect(rendered_rows().length).toBeGreaterThan(0)
      }
      expect(measurement_reads).toBe(min_window)

      const scroller = doc_query<HTMLDivElement>(`.table-scroll`)
      rows_have_layout = true
      Object.defineProperty(scroller, `clientWidth`, { value: 700, configurable: true })
      resize_observers.resize(scroller)
      await tick()
      expect(measurement_reads).toBe(min_window * 2)

      await update(state, { data: [...many_rows, { Model: `Model 201`, Score: 0.5 }] })
      expect(measurement_reads).toBe(min_window * 2)
      expect(spacers()[0].style.height).toBe(`${(state.data.length - min_window) * 20}px`)

      Object.defineProperty(scroller, `clientWidth`, { value: 600, configurable: true })
      resize_observers.resize(scroller)
      await tick()
      expect(measurement_reads).toBe(min_window * 3)
    })

    // Clickable rows step by absolute index, not DOM sibling: the element after the last
    // rendered row is a spacer (or, paged, nothing), so keyboard users were stranded at the
    // window or page edge.
    it.each([`virtual`, `paged`])(
      `arrow keys walk clickable rows across the %s window boundary`,
      async (mode) => {
        mount_virtual({
          on_row_click: () => {},
          ...(mode === `paged` && { pagination: { page_size: min_window } }),
        })
        const scroller = doc_query<HTMLDivElement>(`.table-scroll`)
        // the single tabbable row (roving tab stop), as its absolute index
        const tab_stop_rows = () =>
          [...document.querySelectorAll<HTMLElement>(`tbody tr[tabindex="0"]`)].map(
            (row) => Number(row.dataset.rowIdx),
          )
        expect(tab_stop_rows()).toEqual([0])

        // the first row has nothing above it: the key is spent without moving anything
        row_at(0).focus()
        await press(row_at(0), `ArrowUp`)
        expect([document.activeElement, scroller.scrollTop]).toEqual([row_at(0), 0])
        if (mode === `paged`)
          expect(doc_query<HTMLInputElement>(`.page-input`).value).toBe(`1`)

        row_at(min_window - 1).focus() // focusing a row (click or script) moves the tab stop
        await tick()
        expect(tab_stop_rows()).toEqual([min_window - 1])
        await press(row_at(min_window - 1), `ArrowDown`)

        if (mode === `virtual`) expect(scroller.scrollTop).toBeGreaterThan(0)
        else expect(doc_query<HTMLInputElement>(`.page-input`).value).toBe(`2`)
        expect(document.activeElement).toBe(row_at(min_window))
        expect(tab_stop_rows()).toEqual([min_window])

        await press(row_at(min_window), `ArrowUp`)
        expect(document.activeElement).toBe(row_at(min_window - 1))
        expect(tab_stop_rows()).toEqual([min_window - 1])

        // moving the rendered range past the tab stop clamps it into the rendered rows, so
        // the table never drops out of the tab order
        if (mode === `virtual`) await scroll_to(150 * row_height_px)
        else await click(doc_query(`[aria-label="Last page"]`))
        const first_rendered = Number(rendered_rows()[0].getAttribute(`data-row-idx`))
        expect(first_rendered).toBeGreaterThan(min_window - 1)
        expect(tab_stop_rows()).toEqual([first_rendered])
      },
    )

    it(`clamps the rendered window when data shrinks below the scroll position`, async () => {
      const state = $state({ data: many_rows })
      mount_virtual({}, state)
      await scroll_to(150 * row_height_px) // deep into the 200 rows
      expect(rendered_rows().length).toBeGreaterThan(0)

      // happy-dom never clamps scrollTop, so the stale offset (150 rows) now
      // points far past the 20-row content. The window must clamp to the data:
      // all 20 rows fit the 600px viewport, so everything renders, no spacers.
      // (Unclamped, the window would start at row 140 and render zero rows.)
      await update(state, { data: many_rows.slice(0, 20) })
      expect(rendered_rows()).toHaveLength(20)
      expect(spacers()).toHaveLength(0)
    })

    // A narrowed result set starts at its top: keeping the old offset drops the user past
    // the end of the matches (row 140 of 111), so they land on the tail, not the first hit.
    it(`returns to the top of the results when the search query changes`, async () => {
      vi.useFakeTimers()
      const state = $state({ search_query: `` })
      mount_virtual({}, state)
      const scroller = await scroll_to(150 * row_height_px)
      expect(spacers()[0].style.height).toBe(`${(150 - overscan) * row_height_px}px`)

      await settle_search(state, `Model 1`) // matches 111 of the 200 rows
      expect(scroller.scrollTop).toBe(0)
      expect(spacers()).toHaveLength(1) // bottom only, so the window starts at row 0
    })
  })
})
