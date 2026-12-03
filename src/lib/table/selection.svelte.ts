import { on } from 'svelte/events'
import { composed_parent } from '../attachments/shared'
import { is_editable_event_target } from '../shortcuts'
import { tsv_cell } from './export'
import type { CellPos } from './types'

// Cell-range selection model: a list of rectangles in absolute (row index, column index)
// coordinates. Drag selects one rectangle, Shift/Cmd/Ctrl-drag adds disjoint ones,
// Shift+arrow grows the newest from its anchor (`start`). Headless so the geometry is
// testable without a DOM; `cell_range_select` maps pointer events onto these calls.
export type CellRect = { start: CellPos; end: CellPos }
// Plain text of the cell at absolute (row, col), undefined when out of range
export type CellText = (row: number, col: number) => string | undefined
type RectBounds = { row_lo: number; row_hi: number; col_lo: number; col_hi: number }

// Stored positions are copies, so a caller's (possibly reactive) cursor never aliases them
const copy = ({ row, col }: CellPos): CellPos => ({ row, col })
const rect_bounds = ({ start, end }: CellRect): RectBounds => ({
  row_lo: Math.min(start.row, end.row),
  row_hi: Math.max(start.row, end.row),
  col_lo: Math.min(start.col, end.col),
  col_hi: Math.max(start.col, end.col),
})

// Ancestry across shadow roots and slots, which Node.contains stops at
const in_flat_tree = (ancestor: Element, element: Element): boolean => {
  for (let current: Element | null = element; current; current = composed_parent(current))
    if (current === ancestor) return true
  return false
}

// Shared so a reset or clear of an empty selection hands dependents the same array
const NO_RECTS: CellRect[] = []

// Contract: coordinates index the host's current rows and columns, so the selection must
// clear whenever those change (re-sort, filter, hide or reorder): pass `layout`, a function
// reading them, to reset it on every change, or call clear(). A forgotten clear never throws
// here: `to_tsv` skips cells whose `cell_text` returns undefined (out of range).
export class CellSelection {
  // replaced, never mutated in place, so its rectangles stay plain objects. Writable derived:
  // empties whenever what `layout` reads changes
  rects = $derived.by((): CellRect[] => (this.#layout?.(), NO_RECTS))
  readonly #layout: (() => unknown) | undefined
  constructor(layout?: () => unknown) {
    this.#layout = layout
  }
  dragging = $state(false)
  // true once a drag crossed into another cell, so the click on release can be swallowed
  #drag_moved = false

  // Tested per rendered cell, so it checks the few rectangles rather than materializing
  // every selected cell (a 10k x 30 drag rebuilt 300k keys per pointer move)
  bounds = $derived(this.rects.map(rect_bounds))
  has = (row: number, col: number): boolean =>
    this.bounds.some(
      ({ row_lo, row_hi, col_lo, col_hi }) =>
        row >= row_lo && row <= row_hi && col >= col_lo && col <= col_hi,
    )
  // Cells to_tsv copies: overlapping rectangles count their shared cells once per rectangle,
  // like a spreadsheet's status bar, and a huge select-all is measured, not enumerated
  size = $derived(
    this.bounds.reduce(
      (sum, { row_lo, row_hi, col_lo, col_hi }) =>
        sum + (row_hi - row_lo + 1) * (col_hi - col_lo + 1),
      0,
    ),
  )
  // A no-op when empty, so clearing on every data update re-runs no cell's has()
  clear = (): void => {
    if (this.rects.length > 0) this.rects = NO_RECTS
  }

  // Pointer down on a cell: start a 1x1 rectangle, replacing the selection unless additive
  start_drag(pos: CellPos, additive: boolean): void {
    const rect = { start: copy(pos), end: copy(pos) }
    this.rects = additive ? [...this.rects, rect] : [rect]
    this.dragging = true
    this.#drag_moved = false
  }

  // Pointer moved over another cell while dragging: stretch the newest rectangle to it.
  // Returns true when this move actually changed the selection.
  extend_drag(pos: CellPos): boolean {
    const active = this.rects.at(-1)
    if (!this.dragging || !active) return false
    if (pos.row === active.end.row && pos.col === active.end.col) return false
    this.#drag_moved = true
    this.rects = [...this.rects.slice(0, -1), { start: active.start, end: copy(pos) }]
    return true
  }

  // Pointer up anywhere: returns whether the drag crossed cells (caller suppresses the click)
  end_drag(): boolean {
    if (!this.dragging) return false
    this.dragging = false
    return this.#drag_moved
  }

  // Keyboard step from `from` to `target`: extend grows the newest rectangle from where it
  // started, otherwise the selection becomes the 1x1 cell it lands on.
  step(from: CellPos, target: CellPos, extend: boolean): void {
    const start = extend ? (this.rects.at(-1)?.start ?? copy(from)) : copy(target)
    const kept = extend ? this.rects.slice(0, -1) : []
    this.rects = [...kept, { start, end: copy(target) }]
  }

  // Selected cells as TSV blocks, one per rectangle, newline-joined. Cells whose text is
  // undefined (out of range) are skipped, and so are rows left with none.
  to_tsv = (cell_text: CellText): string =>
    this.bounds
      .flatMap(({ row_lo, row_hi, col_lo, col_hi }) =>
        Array.from({ length: row_hi - row_lo + 1 }, (_row, row_off) =>
          Array.from({ length: col_hi - col_lo + 1 }, (_col, col_off) =>
            cell_text(row_lo + row_off, col_lo + col_off),
          ).filter((text) => text !== undefined),
        ),
      )
      .filter((cells) => cells.length > 0)
      .map((cells) => cells.map(tsv_cell).join(`\t`))
      .join(`\n`)
}

export type CellRangeSelectOptions = {
  // Cell under an event target. Defaults to the closest `[data-row][data-col]` element
  // inside the attached node, read as absolute indices.
  cell_at?: (target: EventTarget | null, node: HTMLElement) => CellPos | null
  // Text of a cell, read when the user copies. Omit to leave copy native.
  cell_text?: CellText
  // Called with the TSV once it is on the clipboard, e.g. to show a toast
  on_copy?: (text: string) => void
}

// Presses on these keep their native behaviour instead of starting a cell selection
export const INTERACTIVE_SELECTOR = `button, a, input, select, textarea`

const data_cell_at = (target: EventTarget | null, node: HTMLElement): CellPos | null => {
  const cell =
    target instanceof Element ? target.closest<HTMLElement>(`[data-row][data-col]`) : null
  if (!cell || !node.contains(cell)) return null
  const [row, col] = [Number(cell.dataset.row), Number(cell.dataset.col)]
  return Number.isInteger(row) && Number.isInteger(col) ? { row, col } : null
}

// Wires drag selection onto a table (or any grid): pointer down on a cell starts a range,
// Shift/Cmd/Ctrl adds another, dragging stretches it, and the click ending a drag is
// swallowed so row click handlers and links don't fire. Touch presses never select, so a
// scroll starting on a cell keeps the selection. Escape or a press outside the node clears;
// copying (Cmd/Ctrl+C or the Copy menu) puts the cells on the clipboard as TSV when
// `cell_text` is given and no form field or native text selection claims the copy. Window
// listeners capture, so controls that stop propagation can't hide a press or release from
// them. Attach to the whole table container, not just its body, when controls inside it
// (menus, toolbars) must keep the selection.
export const cell_range_select =
  (selection: CellSelection, options: CellRangeSelectOptions = {}) =>
  (node: HTMLElement): (() => void) => {
    const { cell_at = data_cell_at, cell_text, on_copy } = options
    let suppress_click = false
    const capture = { capture: true }
    const cleanups = [
      on(node, `pointerdown`, (event) => {
        const pos = cell_at(event.target, node)
        const on_control =
          event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)
        if (pos && event.button === 0 && event.pointerType !== `touch` && !on_control)
          selection.start_drag(pos, event.shiftKey || event.metaKey || event.ctrlKey)
      }),
      on(node, `pointermove`, (event) => {
        if (!selection.dragging) return
        // a release the window never saw (e.g. outside the browser) ends the drag, else
        // hovers would keep extending the selection
        if (!(event.buttons & 1)) {
          selection.end_drag()
          return
        }
        const pos = cell_at(event.target, node)
        // a native text selection may have started before user-select kicked in
        if (pos && selection.extend_drag(pos)) getSelection()?.removeAllRanges()
      }),
      on(
        node,
        `click`,
        (event) => {
          if (!suppress_click) return
          suppress_click = false
          event.stopPropagation()
          event.preventDefault()
        },
        capture,
      ),
      // every press resets the guard first, so a release can just overwrite it
      on(window, `pointerup`, () => (suppress_click = selection.end_drag()), capture),
      // the browser took the pointer (touch scroll, pen leaving range): no click follows
      on(window, `pointercancel`, () => void selection.end_drag(), capture),
      on(
        window,
        `pointerdown`,
        (event) => {
          // a drag released outside never got its click, so no later press may inherit it
          suppress_click = false
          if (!(event.target instanceof Node && node.contains(event.target)))
            selection.clear()
        },
        capture,
      ),
      on(window, `keydown`, (event) => {
        if (event.key === `Escape`) selection.clear()
      }),
      // The copy event's clipboardData works on insecure origins too, unlike
      // navigator.clipboard, and needs no permission
      on(document, `copy`, (event) => {
        if (!cell_text || selection.size === 0 || !event.clipboardData) return
        // document listeners see a shadow host as target: the path keeps the real one
        const [target = event.target] = event.composedPath()
        if (is_editable_event_target(target) || getSelection()?.toString()) return
        // Every grid hears every copy, and one keeps its selection while focus moves to
        // another (Tab). The event targets the text selection's start, else the body, so
        // focus picks the grid then; an unfocused page (cells clicked, none focusable) or a
        // focused ancestor (a tabindex=-1 dialog body the click landed on) copies.
        const page_level =
          !(target instanceof Element) ||
          target === document.body ||
          target === document.documentElement
        let source = page_level ? document.activeElement : target
        // activeElement stops at the outermost shadow host
        while (source?.shadowRoot?.activeElement) source = source.shadowRoot.activeElement
        if (source && !in_flat_tree(node, source) && !in_flat_tree(source, node)) return
        const text = selection.to_tsv(cell_text)
        event.clipboardData.setData(`text/plain`, text)
        event.preventDefault()
        on_copy?.(text)
      }),
    ]
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }
