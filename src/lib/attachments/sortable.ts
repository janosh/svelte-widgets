import { compare_sort_vals, key_text_sort_val, present_key } from '../table/cells'
import type { SortDir } from '../table/data-table'

// A cell's sort key, read as DataTable reads one: its trimmed data-sort-value (its own, else the
// first descendant's), else its trimmed text. null marks a missing cell: a blank or placeholder
// key (`n/a`, `—`, `NaN`), with no fallback from such a data-sort-value to the text.
export const get_html_sort_value = (element: HTMLElement): string | null =>
  present_key(
    (
      element.getAttribute(`data-sort-value`) ??
      element.querySelector(`[data-sort-value]`)?.getAttribute(`data-sort-value`) ??
      element.textContent ??
      ``
    ).trim(),
  )

// Visual column of a cell: colspans before it and rowspans from earlier rows of its
// section (multi-row thead) shift every later column, which cellIndex ignores
const column_start = (cell: HTMLTableCellElement): number => {
  let covered: number[] = [] // rows each column stays spanned from above
  for (const row of cell.parentElement?.parentElement?.children ?? []) {
    // by tag, not instanceof: a table from another realm (same-origin iframe) has rows
    // that aren't this window's HTMLTableRowElement
    if (row.localName !== `tr`) continue
    let col = 0
    for (const other of (row as HTMLTableRowElement).cells) {
      while (covered[col] > 0) col++
      if (other === cell) return col
      // rowspan="0" spans every remaining row of the section. Browsers report it as rowSpan
      // 0; happy-dom reports 1, so the attribute is checked as well.
      const zero_span =
        other.rowSpan === 0 || other.getAttribute(`rowspan`)?.trim() === `0`
      const rows = zero_span ? Infinity : other.rowSpan
      for (let span = 0; span < other.colSpan; span++) covered[col++] = rows
    }
    covered = covered.map((left) => left - 1)
  }
  return 0
}

// Cell starting at visual `column`, in one pass over the row; undefined when the column
// falls inside an earlier cell's colspan or past the row's end
const cell_at = (
  row: HTMLTableRowElement,
  column: number,
): HTMLTableCellElement | undefined => {
  let start = 0
  for (const cell of row.cells) {
    if (start === column) return cell
    start += cell.colSpan
    if (start > column) return undefined
  }
  return undefined
}

const header_controls = `a, button, input, select, textarea, label, [contenteditable]`

export interface SortableOptions {
  header_selector?: string
  disabled?: boolean
  // direction glyphs appended to the sorted header
  arrows?: Record<SortDir, string>
}

// Sorts a table by clicking column headers; clicking again flips direction. The sorted header
// gets aria-sort (style its direction with th[aria-sort='ascending'|'descending']) and a
// background from --sortable-sorted-bg.
export const sortable =
  (options: SortableOptions = {}) =>
  (node: HTMLElement) => {
    const {
      header_selector = `thead th`,
      disabled = false,
      arrows = { asc: `↑`, desc: `↓` },
    } = options

    if (disabled) return undefined

    const headers = node.querySelectorAll<HTMLTableCellElement>(header_selector)
    let sort_col_idx = -1
    let sort_dir: SortDir = `asc`

    const listeners = new AbortController()
    type HeaderState = {
      header: HTMLTableCellElement
      original_style: string
      original_tabindex: string | null
      original_aria_sort: string | null
      arrow?: HTMLSpanElement
    }
    const header_states: HeaderState[] = []
    const reset_header = (state: HeaderState) => {
      const { header, original_style } = state
      state.arrow?.remove()
      state.arrow = undefined
      if (original_style) header.setAttribute(`style`, original_style)
      else header.removeAttribute(`style`)
      header.removeAttribute(`aria-sort`)
    }
    const restore_header = (state: HeaderState) => {
      reset_header(state)
      const { header, original_tabindex, original_aria_sort } = state
      if (original_tabindex === null) header.removeAttribute(`tabindex`)
      else header.setAttribute(`tabindex`, original_tabindex)
      if (original_aria_sort !== null)
        header.setAttribute(`aria-sort`, original_aria_sort)
    }

    headers.forEach((header) => {
      const column = column_start(header)
      const state: HeaderState = {
        header,
        original_style: header.getAttribute(`style`) ?? ``,
        original_tabindex: header.getAttribute(`tabindex`),
        original_aria_sort: header.getAttribute(`aria-sort`),
      }
      header_states.push(state)
      header.style.cursor = `pointer`
      header.tabIndex = 0
      header.removeAttribute(`aria-sort`)

      const sort_column = () => {
        // reset all headers to unsorted state
        for (const stored of header_states) {
          reset_header(stored)
          stored.header.style.cursor = `pointer`
        }
        sort_dir = column === sort_col_idx && sort_dir === `asc` ? `desc` : `asc`
        sort_col_idx = column
        header.setAttribute(`aria-sort`, sort_dir === `asc` ? `ascending` : `descending`)
        header.style.backgroundColor = `var(--sortable-sorted-bg, rgba(255, 255, 255, 0.1))`
        state.arrow = header.ownerDocument.createElement(`span`)
        state.arrow.className = `sort-arrow`
        state.arrow.textContent = ` ${arrows[sort_dir]}`
        header.append(state.arrow)

        const table_body = node.querySelector(`tbody`)
        if (!table_body) return

        // re-sort table (:scope > tr so rows of nested tables aren't re-parented)
        const rows = Array.from(
          table_body.querySelectorAll<HTMLTableRowElement>(`:scope > tr`),
          (row) => {
            // Keyed and compared as DataTable sorts: missing cells, and cells spanning in from
            // an earlier column (placeholder rows), last and numbers before text in either
            // direction. Read each cell once per click.
            const cell = cell_at(row, column)
            const text = cell ? get_html_sort_value(cell) : null
            return [row, text === null ? null : key_text_sort_val(text)] as const
          },
        )
        rows.sort(([, val_1], [, val_2]) => compare_sort_vals(val_1, val_2, sort_dir))

        for (const [row] of rows) table_body.append(row)
      }

      // only keys aimed at the header itself: a control inside it keeps its own Enter/Space
      const on_keydown = (event: KeyboardEvent) => {
        if (event.target !== header || (event.key !== `Enter` && event.key !== ` `))
          return
        event.preventDefault()
        sort_column()
      }
      // a click on (or a key-fired click from) a control inside the header is the control's
      // duck-typed, not `instanceof Element`: an iframe table's nodes come from its own realm
      const on_click = ({ target }: MouseEvent) => {
        const control = (target as Partial<Element> | null)?.closest?.(header_controls)
        if (!(control && header.contains(control))) sort_column()
      }
      header.addEventListener(`click`, on_click, { signal: listeners.signal })
      header.addEventListener(`keydown`, on_keydown, { signal: listeners.signal })
    })

    return () => {
      listeners.abort()
      for (const state of header_states) restore_header(state)
    }
  }
