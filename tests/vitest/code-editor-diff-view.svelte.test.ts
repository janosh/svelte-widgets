import {
  DiffView,
  editor_line_height,
  EMPHASIS_BIT,
  set_diff_backend,
  TOKEN_CLASS_NAMES,
} from '#lib/code-editor/index.ts'
import type {
  DiffBackend,
  DiffLine,
  DiffResult,
  DiffRow,
  DiffViewOptions,
  RowKind,
  SpanList,
  TokenClassName,
} from '#lib/code-editor/index.ts'
import type { DiffViewLabels } from '#lib/labels.ts'
import { type ComponentProps, flushSync } from 'svelte'
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test'
import { doc_query as query_element, render } from './index'

const DEFAULT_OPTIONS: DiffViewOptions = {
  font_size: 13,
  context_lines: 3,
  layout: `side-by-side`,
}
const UNIFIED: DiffViewOptions = { ...DEFAULT_OPTIONS, layout: `unified` }
const ROW_HEIGHT = editor_line_height(DEFAULT_OPTIONS.font_size)

const packed = (class_name: TokenClassName, emphasized = false): number =>
  TOKEN_CLASS_NAMES.indexOf(class_name) | (emphasized ? EMPHASIS_BIT : 0)

const diff_line = (line_no: number, text: string, spans: SpanList = []): DiffLine => ({
  line_no,
  text,
  spans,
})

const diff_row = (
  kind: RowKind,
  old: DiffLine | null,
  new_line: DiffLine | null,
): DiffRow => ({ kind, old, new: new_line })
const insert = (line_no: number, text: string) =>
  diff_row(`insert`, null, diff_line(line_no, text))
const replace = (line_no: number, old_text: string, new_text: string) =>
  diff_row(`replace`, diff_line(line_no, old_text), diff_line(line_no, new_text))

// A backend can expose its rows through prototype accessors.
class Replacement implements DiffRow {
  get kind(): RowKind {
    return `replace`
  }
  get old() {
    return diff_line(2, `was here`)
  }
  get new() {
    return diff_line(2, `is here`)
  }
}

const diff_result = (overrides: Partial<DiffResult> = {}): DiffResult => ({
  hunks: [],
  added: 0,
  removed: 0,
  language: `Rust`,
  old_line_count: 0,
  new_line_count: 0,
  skipped_after: 0,
  old_ends_with_newline: true,
  new_ends_with_newline: true,
  truncated: false,
  ...overrides,
})

// one hunk between two elided runs, with the line numbers and counts its rows imply
const rows_result = (
  rows: DiffRow[],
  {
    skipped_before = 0,
    skipped_after = 0,
    ...overrides
  }: Partial<DiffResult> & { skipped_before?: number } = {},
): DiffResult => {
  const line_nos = (side: `old` | `new`) =>
    rows.flatMap((row) => row[side]?.line_no ?? [])
  const [old_nos, new_nos] = [line_nos(`old`), line_nos(`new`)]
  return diff_result({
    hunks: [
      { old_start: old_nos[0] ?? 1, new_start: new_nos[0] ?? 1, skipped_before, rows },
    ],
    old_line_count: (old_nos.at(-1) ?? 0) + skipped_after,
    new_line_count: (new_nos.at(-1) ?? 0) + skipped_after,
    skipped_after,
    ...overrides,
  })
}

const BUSY = `.diff-view[aria-busy='true']`

const flush_async = async (
  ready_selector = `.diff-view[aria-busy='false']`,
): Promise<void> => {
  flushSync()
  await Promise.resolve()
  await vi.waitFor(() => {
    expect(document.querySelector(ready_selector)).not.toBeNull()
  })
  flushSync()
}

// `diff_text` replaces the backend that resolves `result`; `ready` is the selector awaited
// after mounting, e.g. a busy view while a diff is pending
const mount_diff = async (
  result: DiffResult,
  {
    diff_text = vi.fn(async () => result),
    ready,
    ...rest
  }: Partial<ComponentProps<typeof DiffView>> & {
    diff_text?: DiffBackend[`diff_text`]
    ready?: string
  } = {},
) => {
  const props = $state({
    old_text: ``,
    new_text: ``,
    filename: `main.rs`,
    options: DEFAULT_OPTIONS,
    backend: { diff_text },
    ...rest,
  })
  const unmount_diff = render(DiffView, props)
  await flush_async(ready)
  return { props, unmount_diff }
}

const text_of = (element: Element | null): string => element?.textContent ?? ``

const side_text = (root: ParentNode, side: string): string =>
  text_of(root.querySelector(`.code[data-side='${side}']`))

const texts_of = (selector: string, root: ParentNode = document): string[] =>
  [...root.querySelectorAll(selector)].map(text_of)
const code_texts = (): string[] => texts_of(`.code[data-side]`)

const click = async (element: Element): Promise<void> => {
  ;(element as HTMLElement).click()
  await flush_async()
}

const scroll_to_row = async (row_idx: number): Promise<void> => {
  const scroller = query_element<HTMLDivElement>(`.diff-scroll`)
  scroller.scrollTop = row_idx * ROW_HEIGHT
  scroller.dispatchEvent(new Event(`scroll`))
  await flush_async()
}

describe(`rows and layouts`, () => {
  test(`renders aligned split rows with syntax and intra-line emphasis`, async () => {
    const spans = [0, packed(`plain`), 2, packed(`variable`, true), 7, packed(`plain`)]
    const rows = [
      diff_row(`equal`, diff_line(3, `context`), diff_line(1, `context`)),
      diff_row(
        `replace`,
        diff_line(4, `  alpha beta`, spans),
        diff_line(2, `  gamma beta`, spans),
      ),
      diff_row(`delete`, diff_line(5, `removed`), null),
      insert(3, `added`),
    ]
    await mount_diff(
      rows_result(rows, { added: 2, removed: 2, language: `Python`, truncated: true }),
    )

    const summary = query_element(`.panel-summary`)
    expect(summary.textContent).toContain(`Python`)
    expect(text_of(summary.querySelector(`.added`))).toBe(`+2`)
    expect(text_of(summary.querySelector(`.removed`))).toBe(`-2`)
    expect(query_element(`[data-note='truncated']`).textContent).toContain(`still exact`)
    const visual_rows = [...document.querySelectorAll(`.diff-row.pair`)]
    expect(visual_rows).toHaveLength(4)
    expect(texts_of(`.gutter`, visual_rows[1])).toEqual([`4`, `2`])
    expect(side_text(visual_rows[1], `old`)).toBe(`  alpha beta`)
    expect(side_text(visual_rows[1], `new`)).toBe(`  gamma beta`)
    expect(text_of(query_element(`.diff-row-delete .tok-emph`))).toBe(`alpha`)
    expect(text_of(query_element(`.diff-row-insert .tok-emph`))).toBe(`gamma`)
    query_element(`[data-spacer='new']`) // doc_query throws when a spacer is missing
    query_element(`[data-spacer='old']`)
  })

  test(`toggles between unified and split without duplicating context`, async () => {
    const rows = [
      diff_row(`equal`, diff_line(1, `keep me`), diff_line(1, `keep me`)),
      new Replacement(),
      diff_row(`delete`, diff_line(3, `dropped`), null),
      insert(3, `arrived`),
    ]
    const expected = new Set([`keep me`, `was here`, `is here`, `dropped`, `arrived`])
    await mount_diff(rows_result(rows), {
      options: UNIFIED,
    })

    expect(document.querySelectorAll(`.diff-row.unified`)).toHaveLength(5)
    expect(new Set(code_texts())).toEqual(expected)
    expect(text_of(query_element(`.diff-row-delete`))).toBe(`was here`)
    expect(text_of(query_element(`.diff-row-insert`))).toBe(`is here`)

    await click(query_element(`.layout-toggle button[aria-pressed='false']`))
    expect(document.querySelectorAll(`.diff-row.pair`)).toHaveLength(4)
    expect(new Set(code_texts())).toEqual(expected)
    await click(query_element(`.layout-toggle button[aria-pressed='false']`))
    expect(document.querySelectorAll(`.diff-row.unified`)).toHaveLength(5)
  })

  test(`renders created files as one untoned column`, async () => {
    await mount_diff(
      rows_result([insert(1, `first line`), insert(2, `second line`)], {
        old_ends_with_newline: false,
        new_ends_with_newline: false,
      }),
      { single_col: true, labels: { no_newline: `\\ Keine neue Zeile am Dateiende` } },
    )
    expect(code_texts()).toEqual([`first line`, `second line`])
    expect(document.querySelectorAll(`.diff-row.solo`)).toHaveLength(3)
    expect(document.querySelector(`.diff-row-delete, .diff-row-insert`)).toBeNull()
    expect(document.querySelector(`.panel-header`)).toBeNull()
    expect(document.querySelector(`[data-no-newline='old']`)).toBeNull()
    expect(text_of(query_element(`[data-no-newline='new']`))).toBe(
      String.raw`\ Keine neue Zeile am Dateiende`,
    )
  })

  test(`renders an empty created file without a header or comparison detail`, async () => {
    await mount_diff(diff_result(), { single_col: true })
    const empty = query_element(`[data-empty]`)
    expect([text_of(empty.querySelector(`strong`)), empty.querySelector(`span`)]).toEqual(
      [`Empty file`, null],
    )
    expect(document.querySelector(`.panel-header`)).toBeNull()
  })
})

test.each([4, 150_000])(
  `%i elided lines expand and keep gaps independent`,
  async (count) => {
    const context = `one\ntwo\nthree\nfour\n`.repeat(count / 4)
    await mount_diff(
      rows_result([replace(count + 1, `old five`, `new five`)], {
        skipped_before: count,
        skipped_after: 1,
      }),
      {
        old_text: `${context}old five\ntail`,
        new_text: `${context}new five\ntail`,
      },
    )

    const gaps = [...document.querySelectorAll(`.diff-gap`)]
    expect(gaps.map((gap) => text_of(gap).trim())).toEqual([
      expect.stringContaining(`${count} unchanged lines`),
      expect.stringMatching(/1 unchanged line$/u),
    ])
    expect(gaps[0].getAttribute(`aria-expanded`)).toBe(`false`)
    await click(gaps[0])
    const expanded = query_element(`.diff-row.pair:nth-child(3)`)
    expect(side_text(expanded, `old`)).toBe(`three`)
    expect(texts_of(`.gutter`, expanded)).toEqual([`3`, `3`])
    await scroll_to_row(count)
    expect(document.querySelectorAll(`.diff-gap`)).toHaveLength(1)
  },
)

const uneven = diff_row(`replace`, diff_line(2, `old two`), diff_line(5, `new five`))
test.each<[string, DiffResult, string, string, string[][]]>([
  [
    // unified equal rows prefer `row.old`, so `d`, paired with `only one`, is omitted
    `unequal sides shows lines missing one as context, not edits`,
    rows_result([uneven], { skipped_before: 4 }),
    `only one\nold two`,
    `a\nb\nc\nd\nnew five`,
    [
      [``, `1`, ` `, `a`],
      [``, `2`, ` `, `b`],
      [``, `3`, ` `, `c`],
      [`1`, `4`, ` `, `only one`],
      [`2`, ``, `-`, `old two`],
      [``, `5`, `+`, `new five`],
    ],
  ],
  [
    `backend counts past the texts drops lines neither side has`,
    rows_result([replace(1, `a`, `A`)], { skipped_after: 3 }),
    `a\nb\nc`,
    `A\nb`,
    [
      [`1`, ``, `-`, `a`],
      [``, `1`, `+`, `A`],
      [`2`, `2`, ` `, `b`],
      [`3`, ``, ` `, `c`],
    ],
  ],
])(`expanding a gap with %s`, async (_case, result, old_text, new_text, expected) => {
  await mount_diff(result, { old_text, new_text, options: UNIFIED })
  await click(query_element(`.diff-gap`))
  const rows = [...document.querySelectorAll(`.diff-row.unified`)]
  expect(rows.map((row) => texts_of(`.gutter, .sign, .code`, row))).toEqual(expected)
})

test.each([
  [`side-by-side`, false, true, [[`old`]]],
  [`side-by-side`, true, false, [[`new`]]],
  [`side-by-side`, false, false, [[`old`, `new`]]],
  [`unified`, false, true, [[`old`]]],
  [`unified`, false, false, [[`old`], [`new`]]],
] as const)(
  `%s layout with old/new final newlines %s/%s marks rows %j`,
  async (layout, old_ends, new_ends, marked_rows) => {
    await mount_diff(
      rows_result([replace(1, `a`, `a-changed`)], {
        old_ends_with_newline: old_ends,
        new_ends_with_newline: new_ends,
      }),
      { options: { ...DEFAULT_OPTIONS, layout } },
    )
    const notes = [...document.querySelectorAll<HTMLElement>(`[data-no-newline]`)]
    expect(new Set(notes.map((note) => note.closest(`.diff-row`))).size).toBe(
      marked_rows.length,
    )
    expect(notes.map((note) => [note.dataset.noNewline, text_of(note)])).toEqual(
      marked_rows.flat().map((side) => [side, String.raw`\ No newline at end of file`]),
    )
  },
)

describe(`states and backend wiring`, () => {
  test.each<[string, Partial<DiffViewLabels> | undefined, string, string]>([
    [
      `defaults`,
      undefined,
      `No changes`,
      `Original and Modified are identical (9 lines).`,
    ],
    [
      `a labels override`,
      {
        no_changes: `Keine Änderungen`,
        identical: (old_label, new_label, count) =>
          `${old_label}/${new_label}: ${count} Zeilen`,
      },
      `Keine Änderungen`,
      `Original/Modified: 9 Zeilen`,
    ],
  ])(
    `renders an identical-input empty state with %s`,
    async (_case, labels, heading, detail) => {
      await mount_diff(diff_result({ old_line_count: 9, new_line_count: 9 }), { labels })
      const empty = query_element(`[data-empty]`)
      expect(text_of(empty.querySelector(`strong`))).toBe(heading)
      expect(text_of(empty.querySelector(`span`))).toBe(detail)
      // Partial labels preserve defaults for the remaining controls.
      const actions = [
        ...document.querySelectorAll<HTMLButtonElement>(`.panel-actions button.icon-btn`),
      ]
      expect(actions.map((btn) => btn.getAttribute(`aria-label`))).toEqual([
        `Previous change`,
        `Next change`,
        `Side by side`,
        `Unified`,
      ])
      expect(actions.slice(0, 2).map((btn) => btn.disabled)).toEqual([true, true])
    },
  )

  test.each<[string, Parameters<typeof mount_diff>[1], string]>([
    [
      `an Error`,
      { diff_text: vi.fn().mockRejectedValue(new Error(`backend exploded`)) },
      `backend exploded`,
    ],
    [
      `a non-Error rejection`,
      { diff_text: vi.fn().mockRejectedValue(`string failure`) },
      `string failure`,
    ],
    [`no backend at all`, { backend: undefined }, `No DiffBackend available`],
  ])(`reports %s inline and through on_error`, async (_case, failure, message) => {
    // A handler that reads and writes host state must not re-trigger the diff effect
    const errors = $state<string[]>([])
    const on_error = (error: string) => void errors.push(error)
    await mount_diff(diff_result(), { ...failure, on_error })

    expect(query_element(`[role='alert']`).textContent).toContain(message)
    expect(errors).toEqual([expect.stringContaining(message)])
    expect(document.querySelector(`[data-empty]`)).toBeNull()
  })

  test(`a slow first diff cannot overwrite the result of a later one`, async () => {
    const resolvers: ((result: DiffResult) => void)[] = []
    const diff_text = vi.fn(
      () => new Promise<DiffResult>((resolve) => void resolvers.push(resolve)),
    )
    const { props } = await mount_diff(diff_result(), {
      old_text: `a`,
      new_text: `stale`,
      diff_text,
      ready: BUSY,
    })

    props.new_text = `fresh`
    flushSync()
    await vi.waitFor(() => expect(resolvers).toHaveLength(2))

    resolvers[1](rows_result([insert(1, `fresh`)])) // newer request answers first
    await flush_async()
    resolvers[0](rows_result([insert(1, `stale`)]))
    await flush_async()

    expect(code_texts()).toEqual([`fresh`])
  })

  test(`expanded gaps keep the diffed text while newer props are re-diffed`, async () => {
    const pending = Promise.withResolvers<DiffResult>()
    const first = rows_result([replace(2, `old`, `new`)], { skipped_before: 1 })
    const diff_text = vi
      .fn<DiffBackend[`diff_text`]>()
      .mockResolvedValueOnce(first)
      .mockReturnValue(pending.promise)
    const { props } = await mount_diff(first, {
      old_text: `kept\nold`,
      new_text: `kept\nnew`,
      diff_text,
    })
    await click(query_element(`.diff-gap`))
    expect(code_texts()).toEqual([`kept`, `kept`, `old`, `new`])

    props.old_text = `edited\nold`
    props.new_text = `edited\nnew`
    await flush_async(BUSY)
    expect(diff_text).toHaveBeenCalledTimes(2)
    expect(code_texts()).toEqual([`kept`, `kept`, `old`, `new`])
  })

  test(`a pending diff cannot report an error after unmount`, async () => {
    const request = Promise.withResolvers<DiffResult>()
    const on_error = vi.fn()
    const { unmount_diff } = await mount_diff(diff_result(), {
      old_text: `a`,
      new_text: `b`,
      diff_text: () => request.promise,
      on_error,
      ready: BUSY,
    })

    await unmount_diff()
    request.reject(new Error(`late failure`))
    await Promise.resolve()

    expect(on_error).not.toHaveBeenCalled()
  })

  test(`uses the registered backend and forwards diff arguments once`, async () => {
    const diff_text = vi.fn(async () => diff_result())
    set_diff_backend({ diff_text })
    onTestFinished(() => set_diff_backend(null))
    await mount_diff(diff_result(), {
      old_text: `left`,
      new_text: `right`,
      options: { ...DEFAULT_OPTIONS, context_lines: 5 },
      backend: undefined,
    })
    // The load effect must not refire on its own writes and double-diff large docs.
    expect(diff_text).toHaveBeenCalledExactlyOnceWith({
      old_text: `left`,
      new_text: `right`,
      filename: `main.rs`,
      context_lines: 5,
    })
  })

  // Invalid sizes fall back to 13px like CodeEditor, keeping font and row height in sync
  test.each([
    [16, `16px`, `24px`],
    [0, `13px`, `20px`],
    [Number.NaN, `13px`, `20px`],
  ])(`font_size %s sets font %s and row height %s`, async (font_size, font, row) => {
    await mount_diff(diff_result(), { options: { ...DEFAULT_OPTIONS, font_size } })
    const { style } = query_element(`.diff-view`)
    expect([
      style.getPropertyValue(`--editor-font-size`),
      style.getPropertyValue(`--editor-line-height`),
    ]).toEqual([font, row])
  })
})

describe(`virtualization`, () => {
  const large_result = (row_count: number): DiffResult => {
    const rows = Array.from({ length: row_count }, (_unused, idx) => {
      const line = diff_line(idx + 1, `line ${idx}`)
      return idx % 100 === 0
        ? replace(idx + 1, `old ${idx}`, `new ${idx}`)
        : diff_row(`equal`, line, line)
    })
    return rows_result(rows)
  }

  test.each([DEFAULT_OPTIONS, UNIFIED])(`virtualizes $layout`, async (options) => {
    const stride = options.layout === `unified` ? 101 : 100
    await mount_diff(large_result(2000), { options })
    const previous_change = query_element<HTMLButtonElement>(
      `[aria-label='Previous change']`,
    )
    const next_change = query_element<HTMLButtonElement>(`[aria-label='Next change']`)
    expect([previous_change.disabled, next_change.disabled]).toEqual([true, false])
    expect(document.querySelectorAll(`.diff-row`).length).toBeLessThan(100)
    expect(code_texts()).not.toContain(`old 1000`)
    expect(code_texts()).not.toContain(`new 1000`)

    const scroller = query_element<HTMLDivElement>(`.diff-scroll`)
    await scroll_to_row(stride * 10)
    expect([previous_change.disabled, next_change.disabled]).toEqual([false, false])
    expect(code_texts()).toContain(`old 1000`)
    expect(code_texts()).not.toContain(`line 1`)

    await scroll_to_row(stride * 19)
    expect([previous_change.disabled, next_change.disabled]).toEqual([false, true])

    await scroll_to_row(0)
    await click(next_change)
    expect(scroller.scrollTop).toBe(ROW_HEIGHT * stride)
    expect(code_texts()).toContain(`old 100`)

    const assigned: number[] = []
    let scroll_top = 0
    Object.defineProperty(scroller, `scrollTop`, {
      configurable: true,
      get: () => scroll_top,
      set: (value: number) => {
        assigned.push(value)
        scroll_top = Math.min(value, ROW_HEIGHT * 10)
      },
    })
    scroller.dispatchEvent(new Event(`scroll`))
    await click(next_change)
    await click(next_change)

    expect(assigned).toEqual([ROW_HEIGHT * stride, ROW_HEIGHT * stride * 2])
    expect(scroller.scrollTop).toBe(ROW_HEIGHT * 10)
    // navigation follows the requested row, not the clamped offset
    await click(previous_change)
    expect(assigned.at(-1)).toBe(ROW_HEIGHT * stride)
  })

  test(`keeps rows rendered when switching to a shorter layout while scrolled`, async () => {
    const rows = Array.from({ length: 100 }, (_unused, idx) =>
      replace(idx + 1, `old ${idx}`, `new ${idx}`),
    )
    await mount_diff(rows_result(rows), {
      options: UNIFIED,
    })
    await scroll_to_row(150)
    expect(code_texts()).toContain(`new 75`)

    await click(query_element(`.layout-toggle button[aria-pressed='false']`))
    expect(code_texts()).toContain(`new 99`)
    expect(document.querySelectorAll(`.diff-row.pair`).length).toBeGreaterThan(0)
  })
})
