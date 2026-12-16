import { escape_layer } from '#lib/attachments/index.ts'
import CodeEditor from '#lib/code-editor/CodeEditor.svelte'
import { create_editor_model } from '#lib/code-editor/model.ts'
import type {
  ApplyEditsArgs,
  CodeEditorOptions,
  EditorBackend,
  EditorModel,
  HighlightLinesArgs,
  OpenDocArgs,
} from '#lib/code-editor/types.ts'
import { mount, tick, type ComponentProps, unmount } from 'svelte'
import { expect, onTestFinished, test, vi } from 'vite-plus/test'
import {
  doc_query,
  next_task,
  pointer_event,
  press_key,
  stub_prop,
  token_renders,
  tree_query,
  tree_target,
} from './index'

const DEMO_TEXT = `const first = 1\nconst second = 2\nconst third = 3`
const OPEN_RESULT = { language: `TypeScript`, highlightable: true, editable: true }
const apply_text = (text: string, edits: ApplyEditsArgs[`edits`]): string => {
  for (const { from, to, insert } of edits)
    text = text.slice(0, from) + insert + text.slice(to)
  return text
}
// Every highlighted line gets `line_spans()`; the spy lets tests queue other answers.
const create_backend = (line_spans: () => number[] = () => []) => {
  const edits: ApplyEditsArgs[] = []
  const opens: OpenDocArgs[] = []
  const closed: string[] = []
  let text = ``
  const highlight_lines = vi.fn(({ start_line, end_line }: HighlightLinesArgs) =>
    Promise.resolve(Array.from({ length: end_line - start_line }, line_spans)),
  )
  const backend: EditorBackend = {
    open_doc: (args) => {
      opens.push(args)
      text = args.text
      return Promise.resolve(OPEN_RESULT)
    },
    apply_edits: (args) => {
      edits.push(args)
      text = apply_text(text, args.edits)
      return Promise.resolve(args.revision)
    },
    set_text: (args) => {
      text = args.text
      return Promise.resolve(args.revision)
    },
    highlight_lines,
    cancel_highlight: () => undefined,
    close_doc: ({ doc_id }) => Promise.resolve(void closed.push(doc_id)),
  }
  return { backend, edits, opens, closed, highlight_lines, get_text: () => text }
}
const numbered_lines = (count: number): string =>
  Array.from({ length: count }, (_unused, line_idx) => `line ${line_idx}`).join(`\n`)
const graphemes = new Intl.Segmenter(undefined, { granularity: `grapheme` })
const status_text = () => doc_query(`[role="status"]`).textContent
const scroll_viewport = (top: number): HTMLDivElement => {
  const scrollport = doc_query<HTMLDivElement>(`.content`)
  scrollport.scrollTop = top
  scrollport.dispatchEvent(new Event(`scroll`))
  return scrollport
}
const flush_async = async (): Promise<void> => {
  await tick()
  await Promise.resolve()
  await tick()
}
const before_input = (area: HTMLTextAreaElement, input_type: string): InputEvent => {
  const event = new InputEvent(`beforeinput`, {
    inputType: input_type,
    bubbles: true,
    cancelable: true,
  })
  area.dispatchEvent(event)
  return event
}
const emit_input = (
  area: HTMLTextAreaElement,
  input_type: string,
  selection_start: number,
  selection_end: number,
  insert: string,
  replace_from = selection_start,
  replace_to = selection_end,
): void => {
  area.setSelectionRange(selection_start, selection_end)
  if (before_input(area, input_type).defaultPrevented) return
  area.value = area.value.slice(0, replace_from) + insert + area.value.slice(replace_to)
  const caret = replace_from + insert.length
  area.setSelectionRange(caret, caret)
  area.dispatchEvent(new InputEvent(`input`, { inputType: input_type, bubbles: true }))
}
type EditorProps = ComponentProps<typeof CodeEditor>
// Plain text mounts a fresh `demo.ts` model, which enables `//` line comments.
const mount_editor = async (
  source: string | EditorModel = DEMO_TEXT,
  overrides: Partial<EditorProps> = {},
  target: HTMLElement = document.body,
) => {
  const model =
    typeof source === `string`
      ? create_editor_model({ uri: `demo.ts`, text: source })
      : source
  // happy-dom has no text layout. Browser tests compare actual native bidi/font
  // geometry; unit tests emulate fixed-width grapheme cells and two-column tabs.
  const cells = (text: string): number => {
    let width = 0
    for (const { segment } of graphemes.segment(text))
      width +=
        segment === `\t`
          ? 2 - (width % 2)
          : /\p{Extended_Pictographic}/u.test(segment)
            ? 2
            : 1
    return width
  }
  vi.spyOn(HTMLDivElement.prototype, `getBoundingClientRect`).mockImplementation(
    function (this: HTMLDivElement) {
      return this.hasAttribute(`data-editor-measure`)
        ? new DOMRect(0, 0, 800, 20)
        : new DOMRect()
    },
  )
  vi.spyOn(Range.prototype, `getClientRects`).mockImplementation(function (this: Range) {
    const rect = new DOMRect(
      cells((this.startContainer.textContent ?? ``).slice(0, this.startOffset)),
      0,
      0,
      20,
    )
    return Object.assign([rect], { item: (index: number) => (index === 0 ? rect : null) })
  })
  onTestFinished(
    stub_prop(document, `caretPositionFromPoint`, (column: number) => {
      const node = document.querySelector(`[data-editor-measure]`)?.firstChild
      if (!node) return null
      let offset = 0
      let width = 0
      for (const { segment } of graphemes.segment(node.textContent ?? ``)) {
        const next_width = cells(
          (node.textContent ?? ``).slice(0, offset + segment.length),
        )
        if ((width + next_width) / 2 >= column) break
        width = next_width
        offset += segment.length
      }
      return { offsetNode: node, offset }
    }),
  )
  const recorder = create_backend()
  const props = $state<EditorProps>({ model, backend: recorder.backend, ...overrides })
  const instance = mount(CodeEditor, { target, props })
  onTestFinished(() => unmount(instance))
  await flush_async()
  const textarea = tree_query<HTMLTextAreaElement>(target, `textarea`)
  return { instance, model, props, recorder, textarea }
}
// A 100x60 px viewport over text inset 8px, with pointer capture stubbed
const mock_pointer_port = (textarea: HTMLTextAreaElement): HTMLDivElement => {
  const port = doc_query<HTMLDivElement>(`.content`)
  vi.spyOn(port, `getBoundingClientRect`).mockReturnValue(new DOMRect(0, 0, 100, 60))
  Object.defineProperty(port, `clientHeight`, { value: 60 })
  textarea.style.paddingLeft = `8px`
  textarea.setPointerCapture = vi.fn()
  return port
}
const fill_search = async (value: string, label = `Find`): Promise<HTMLInputElement> => {
  const input = doc_query<HTMLInputElement>(`input[aria-label="${label}"]`)
  input.value = value
  input.dispatchEvent(new InputEvent(`input`, { bubbles: true }))
  await flush_async()
  return input
}
// both matches stay on screen, so the reused rows must still follow the current match
test(`moving between visible matches moves the highlight, re-tokenizing only changed lines`, async () => {
  const { textarea, model } = await mount_editor(`foo one\nfoo two\nthree`)
  textarea.focus()
  press_key(textarea, `f`, { ctrlKey: true })
  await flush_async()
  const input = await fill_search(`foo`)
  const current_line = () =>
    [...document.querySelectorAll(`.line`)].findIndex((line) =>
      line.querySelector(`.editor-search-match.current`),
    )
  expect(current_line()).toBe(0)
  token_renders.count = 0
  press_key(input, `Enter`)
  await flush_async()
  expect(document.querySelectorAll(`.editor-search-match.current`)).toHaveLength(1)
  expect(current_line()).toBe(1)
  expect(token_renders.count).toBe(2) // the lines losing and gaining the current match
  // an edit while searching re-tokenizes its own line: the others keep their own matches
  token_renders.count = 0
  model.transact([{ from: model.line(2).from, to: model.line(2).from, insert: `x` }])
  await flush_async()
  expect(model.line(2).text).toBe(`xthree`)
  expect(token_renders.count).toBe(1)
})

test(`search navigates offscreen matches, refreshes after edits, and preserves focus on Escape`, async () => {
  const lines = Array.from({ length: 2000 }, (_unused, line_idx) =>
    [0, 999, 1999].includes(line_idx) ? `😀foo ${line_idx}` : `line ${line_idx}`,
  )
  const { model, textarea, props } = await mount_editor(lines.join(`\n`))
  const parent_escape = vi.fn(() => true)
  onTestFinished(escape_layer(parent_escape))
  textarea.focus()
  expect(press_key(textarea, `f`, { ctrlKey: true }).defaultPrevented).toBe(true)
  await flush_async()
  const input = await fill_search(`foo`)
  expect(document.activeElement).toBe(input)
  expect(status_text()).toBe(`1 of 3`)
  expect(model.selection).toEqual({ anchor: 2, head: 5 })
  expect(doc_query(`.editor-search-match`).textContent).toBe(`foo`)
  expect(press_key(input, `Enter`, { isComposing: true }).defaultPrevented).toBe(false)
  expect(model.selection).toEqual({ anchor: 2, head: 5 })
  press_key(input, `Enter`)
  await flush_async()
  const middle = model.line(999).from + 2
  expect(model.selection).toEqual({ anchor: middle, head: middle + 3 })
  expect(doc_query(`.content`).scrollTop).toBeGreaterThan(0)
  expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe(`foo`)
  expect(textarea.value.split(`\n`).length).toBeLessThan(50)
  expect(doc_query(`.editor-search-match.current`).textContent).toBe(`foo`)
  press_key(input, `Enter`, { shiftKey: true })
  press_key(input, `Enter`, { shiftKey: true })
  await flush_async()
  expect(model.line_at(model.selection.head).line_idx).toBe(1999)
  press_key(input, `F3`)
  await flush_async()
  expect(model.selection).toEqual({ anchor: 2, head: 5 })
  for (const [label, from] of [
    [`Next match`, middle],
    [`Previous match`, 2],
  ] as const) {
    doc_query<HTMLButtonElement>(`button[aria-label="${label}"]`).click()
    await flush_async()
    expect(model.selection).toEqual({ anchor: from, head: from + 3 })
  }
  model.transact([{ from: 2, to: 5, insert: `bar` }])
  await flush_async()
  expect(status_text()).toBe(`0 of 2`)
  model.undo()
  await flush_async()
  expect(status_text()).toBe(`1 of 3`)
  props.model = create_editor_model({ uri: `other.ts`, text: `foo` })
  await flush_async()
  expect(status_text()).toBe(`0 of 1`)
  press_key(input, `Enter`)
  await flush_async()
  expect(props.model.selection).toEqual({ anchor: 0, head: 3 })
  expect(press_key(input, `Escape`).defaultPrevented).toBe(true)
  await flush_async()
  expect(document.querySelector(`[role="search"]`)).toBeNull()
  expect(document.activeElement).toBe(textarea)
  expect(parent_escape).not.toHaveBeenCalled()
})
test(`replace controls honor case, words, history, backend updates, and read-only changes`, async () => {
  const original = `foo foo_bar FOO`
  const { instance, model, textarea, recorder, props } = await mount_editor(original)
  textarea.focus()
  press_key(textarea, `h`, { ctrlKey: true })
  await flush_async()
  await fill_search(`foo`)
  expect(status_text()).toBe(`1 of 3`)
  const checkboxes = document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"]`)
  checkboxes[0].click()
  await flush_async()
  expect(status_text()).toBe(`1 of 2`)
  checkboxes[1].click()
  await flush_async()
  expect(status_text()).toBe(`1 of 1`)
  const replacement = await fill_search(`bar$&`, `Replacement`)
  expect(press_key(replacement, `Enter`, { isComposing: true }).defaultPrevented).toBe(
    false,
  )
  expect(model.text()).toBe(original)
  press_key(replacement, `Enter`)
  await flush_async()
  expect(model.text()).toBe(`bar$& foo_bar FOO`)
  expect(status_text()).toBe(`No matches`)
  expect(model.undo()).toBe(true)
  checkboxes[0].click()
  await flush_async()
  expect(instance.replace_all()).toBe(2)
  await flush_async()
  expect([model.text(), recorder.get_text()]).toEqual([
    `bar$& foo_bar bar$&`,
    `bar$& foo_bar bar$&`,
  ])
  expect(model.undo()).toBe(true)
  await flush_async()
  expect(model.text()).toBe(original)
  expect(status_text()).toBe(`1 of 2`)
  // with no match selected, replace only steps to the next one
  model.set_selection({ anchor: 13, head: 13 })
  expect(instance.replace_current()).toBe(false)
  expect([model.selection, model.text()]).toEqual([{ anchor: 0, head: 3 }, original])
  props.read_only = true
  await flush_async()
  expect(document.querySelector(`input[aria-label="Replacement"]`)).toBeNull()
  expect([instance.replace_current(), instance.replace_all()]).toEqual([false, 0])
  expect(instance.find_next()).toBe(true)
  expect(model.selection).toEqual({ anchor: 12, head: 15 })
  expect(model.text()).toBe(original)
})
test.each([5000, 5001])(
  `live search caps navigation and reports truncation without limiting replace all (%s matches)`,
  async (count) => {
    const original = `foo\n`.repeat(count)
    const { instance, model, recorder } = await mount_editor(original)
    await instance.open_search(true)
    await fill_search(`foo`)
    const status = doc_query(`[role="status"]`)
    const total = count === 5000 ? `5000` : `5000+ (first 5000 shown)`
    expect(status.textContent).toBe(`1 of ${total}`)
    expect(instance.find_next(-1)).toBe(true)
    await flush_async()
    expect(model.selection).toEqual({ anchor: 19_996, head: 19_999 })
    expect(status.textContent).toBe(`5000 of ${total}`)
    if (count === 5001) {
      // Next keeps going past the capped list instead of wrapping early
      expect(instance.find_next()).toBe(true)
      await flush_async()
      expect(model.selection).toEqual({ anchor: 20_000, head: 20_003 })
      expect(status.textContent).toBe(`Match past 5000 of 5000+ (first 5000 shown)`)
      // Previous from a caret inside the 5001st match skips it for the 5000th
      model.set_selection({ anchor: 20_001, head: 20_001 })
      expect(instance.find_next(-1)).toBe(true)
      await flush_async()
      expect(model.selection).toEqual({ anchor: 19_996, head: 19_999 })
      expect(instance.find_next()).toBe(true) // back to the 5001st
      // Previous from past the capped list scans back onto the 5001st
      model.set_selection({ anchor: model.length, head: model.length })
      expect(instance.find_next(-1)).toBe(true)
      expect(model.selection).toEqual({ anchor: 20_000, head: 20_003 })
    }
    expect(instance.find_next()).toBe(true)
    await flush_async()
    expect(model.selection).toEqual({ anchor: 0, head: 3 })
    expect(status.textContent).toBe(`1 of ${total}`)
    await fill_search(`x`, `Replacement`)
    expect(instance.replace_all()).toBe(count)
    await flush_async()
    expect([model.text(), recorder.get_text()]).toEqual([
      `x\n`.repeat(count),
      `x\n`.repeat(count),
    ])
    expect(status.textContent).toBe(`No matches`)
    expect(model.undo()).toBe(true)
    await flush_async()
    expect(model.text()).toBe(original)
    expect(model.dirty).toBe(false)
    expect(status.textContent).toBe(`1 of ${total}`)
    expect(model.undo()).toBe(false)
  },
)
test(`go-to-line uses validated gutter numbers and reveals a bounded input window`, async () => {
  const { model, instance, textarea } = await mount_editor(`line\n`.repeat(2000))
  for (const invalid of [0, -1, 1.5, Infinity, NaN, 2002])
    expect(instance.go_to_line(invalid)).toBe(false)
  expect(model.selection).toEqual({ anchor: 0, head: 0 })
  textarea.focus()
  expect(press_key(textarea, `g`, { metaKey: true }).defaultPrevented).toBe(true)
  await flush_async()
  const input = await fill_search(`1999`, `Line number`)
  expect(document.activeElement).toBe(input)
  expect(press_key(input, `Enter`, { isComposing: true }).defaultPrevented).toBe(false)
  expect(model.selection).toEqual({ anchor: 0, head: 0 })
  press_key(input, `Enter`)
  await flush_async()
  expect(model.selection).toEqual({ anchor: 9990, head: 9990 })
  expect(document.activeElement).toBe(textarea)
  expect(Number(textarea.dataset.inputFrom)).toBeGreaterThan(0)
  expect(textarea.value.split(`\n`).length).toBeLessThan(50)
  expect(instance.go_to_line(2001)).toBe(true)
  expect(model.selection.head).toBe(model.length)
  expect(model.revision).toBe(0)
  await instance.open_search()
  doc_query<HTMLButtonElement>(`.editor-search button[aria-label="Go to line"]`).click()
  await flush_async()
  const reopened_input = doc_query<HTMLInputElement>(`input[aria-label="Line number"]`)
  expect(reopened_input.value).toBe(`2001`)
  expect(document.activeElement).toBe(reopened_input)
})
test(`native input, selection, history, commands, and backend deltas share the model`, async () => {
  const on_update = vi.fn()
  const { instance, model, recorder, textarea } = await mount_editor(undefined, {
    on_update,
  })
  expect(textarea.getAttribute(`autocorrect`)).toBe(`off`)
  expect(doc_query(`.gutter`).style.width).toBe(`2ch`)
  const text_spy = vi.spyOn(model, `text`)
  emit_input(textarea, `insertText`, 6, 6, `xy`)
  textarea.dispatchEvent(new CompositionEvent(`compositionstart`, { bubbles: true }))
  emit_input(textarea, `insertText`, 8, 8, `λ`)
  emit_input(textarea, `insertCompositionText`, 9, 9, `lambda`, 8, 9)
  textarea.dispatchEvent(new CompositionEvent(`compositionend`, { bubbles: true }))
  emit_input(textarea, `insertFromComposition`, 14, 14, `lambda`, 8, 14)
  emit_input(textarea, `insertFromPaste`, 14, 14, `!`)
  await flush_async()
  expect(model.text()).toBe(`const xylambda!first = 1\nconst second = 2\nconst third = 3`)
  expect(text_spy).toHaveBeenCalledTimes(1)
  expect(
    recorder.edits.map(({ base_revision, revision, edits }) => [
      base_revision,
      revision,
      edits,
    ]),
  ).toEqual([
    [0, 1, [{ from: 6, to: 6, insert: `xy` }]],
    [1, 2, [{ from: 8, to: 8, insert: `λ` }]],
    [2, 3, [{ from: 8, to: 9, insert: `lambda` }]],
    [3, 4, [{ from: 14, to: 14, insert: `!` }]],
  ])
  expect(recorder.get_text()).toBe(model.text())
  textarea.setSelectionRange(0, 5)
  textarea.dispatchEvent(new Event(`select`))
  expect(model.selection).toEqual({ anchor: 0, head: 5 })
  before_input(textarea, `historyUndo`)
  expect(model.text()).toContain(`xylambdafirst`)
  // instance undo/redo delegate to the model's history
  expect(instance.undo()).toBe(true)
  expect(model.text()).toContain(`xyfirst`)
  expect(
    on_update.mock.calls.filter(([update]) => update.transaction?.source === `undo`),
  ).toHaveLength(2)
  expect(instance.redo()).toBe(true)
  expect(model.redo()).toBe(true)
  textarea.setSelectionRange(0, 0)
  press_key(textarea, `Tab`)
  press_key(textarea, `/`, { metaKey: true })
  press_key(textarea, `Enter`)
  await flush_async()
  expect(textarea.value.startsWith(`  // \n  const`)).toBe(true)
  expect(model.dirty).toBe(true)
  expect(on_update).toHaveBeenCalled()
  textarea.setSelectionRange(textarea.value.length, textarea.value.length)
  const no_op_dedent = press_key(textarea, `Tab`, { shiftKey: true })
  expect([no_op_dedent.defaultPrevented, model.revision]).toEqual([true, 11])
  const parent_escape = vi.fn(() => true)
  const unregister = escape_layer(parent_escape)
  onTestFinished(unregister)
  textarea.focus()
  expect(press_key(textarea, `Escape`).defaultPrevented).toBe(true)
  expect(press_key(textarea, `Tab`).defaultPrevented).toBe(false)
  expect(parent_escape).not.toHaveBeenCalled()
})

test(`save preserves disk format, external transactions sync, and model replacement reopens`, async () => {
  const first = create_editor_model({
    uri: `file:///first.ts`,
    text: `\uFEFFone\r\ntwo\r\n`,
  })
  const on_save = vi
    .fn()
    .mockRejectedValueOnce(new Error(`disk full`))
    .mockResolvedValue(undefined)
  const { instance, props, recorder, textarea } = await mount_editor(first, { on_save })
  expect([textarea.value, recorder.opens[0].text]).toEqual([`one\ntwo\n`, `one\ntwo\n`])
  emit_input(textarea, `insertText`, 0, 0, `!`)
  await expect(instance.save()).resolves.toBe(false)
  expect(doc_query(`[role="alert"]`).textContent).toBe(`disk full`)
  await expect(instance.save()).resolves.toBe(true)
  expect(on_save.mock.calls.map(([text]) => text)).toEqual([
    `\uFEFF!one\r\ntwo\r\n`,
    `\uFEFF!one\r\ntwo\r\n`,
  ])
  expect(first.dirty).toBe(false)
  first.set_selection({ anchor: 5, head: 1 })
  await flush_async()
  expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([1, 5])
  expect(textarea.selectionDirection).toBe(`backward`)
  first.set_selection({ anchor: 6, head: 6 })
  await flush_async()
  expect(doc_query(`.gutter-line.active`).textContent).toBe(`2`)
  first.transact([{ from: 1, to: 4, insert: `ONE` }], { source: `external` })
  await flush_async()
  expect(textarea.value).toBe(`!ONE\ntwo\n`)
  const second = create_editor_model({ uri: `file:///second.ts`, text: `replacement` })
  props.model = second
  await flush_async()
  expect([textarea.value, recorder.opens.at(-1)?.uri, recorder.closed.length]).toEqual([
    `replacement`,
    `file:///second.ts`,
    1,
  ])
  const deferred = Promise.withResolvers<undefined>()
  on_save.mockImplementationOnce(() => deferred.promise)
  second.transact([{ from: 11, to: 11, insert: `!` }])
  const save = instance.save()
  second.transact([{ from: 12, to: 12, insert: `?` }])
  const third = create_editor_model({ uri: `memory:third`, text: `x` })
  third.transact([{ from: 1, to: 1, insert: `y` }])
  props.model = third
  await flush_async()
  emit_input(textarea, `formatBold`, 0, 0, ``)
  await flush_async()
  expect(doc_query(`[role="alert"]`).textContent).toBe(
    `Unsupported editor input type formatBold`,
  )
  deferred.resolve(undefined)
  await expect(save).resolves.toBe(true)
  expect([second.dirty, third.dirty]).toEqual([true, true])
  expect(doc_query(`[role="alert"]`).textContent).toBe(
    `Unsupported editor input type formatBold`,
  )
  // same revision and slice range as `third`, so only its text tells the two apart
  const fourth = create_editor_model({ uri: `memory:fourth`, text: `x` })
  fourth.transact([{ from: 1, to: 1, insert: `z` }])
  props.model = fourth
  await flush_async()
  expect(textarea.value).toBe(`xz`)
})

// open_doc runs synchronously inside the model effect; host state it reads and writes
// there must not become a dependency that reopens the document in a loop
test(`a backend open_doc touching host state opens the document once`, async () => {
  const host = $state({ opens: 0 })
  const { backend, opens } = create_backend()
  const open_doc: EditorBackend[`open_doc`] = (args) => {
    host.opens = Math.min(host.opens + 1, 5) // capped so the pre-fix loop settles
    return backend.open_doc(args)
  }
  await mount_editor(DEMO_TEXT, { backend: { ...backend, open_doc } })
  expect([host.opens, opens.length]).toEqual([1, 1])
})

test(`undoing mid-save edits back to the written text reads clean`, async () => {
  const pending = Promise.withResolvers<undefined>()
  const on_save = vi.fn(() => pending.promise)
  const { instance, model, textarea } = await mount_editor(undefined, { on_save })
  emit_input(textarea, `insertText`, 0, 0, `!`)
  const save = instance.save()
  // typed, so it would merge into the `!` undo group without the save's checkpoint
  emit_input(textarea, `insertText`, 1, 1, `?`)
  pending.resolve(undefined)
  await expect(save).resolves.toBe(true)
  expect(on_save).toHaveBeenCalledWith(`!${DEMO_TEXT}`, expect.anything())
  expect(model.dirty).toBe(true)
  expect([model.undo(), model.text(), model.dirty]).toEqual([
    true,
    `!${DEMO_TEXT}`,
    false,
  ])
  expect([model.undo(), model.dirty]).toEqual([true, true])
})

// Shift+Tab strips one tab or up to tab_size spaces, whichever unit the line uses
test.each([
  [{}, `    a\n\tb`, `  a\nb`, `  `],
  [{ tab_size: 4 }, `      a\n\tb`, `  a\nb`, `    `],
  [{ insert_spaces: false, tab_size: 4 }, `      a\n\tb`, `  a\nb`, `\t`],
])(
  `options %o: Shift+Tab dedents one level, Tab inserts the indent`,
  async (options, text, dedented, indent) => {
    const { model, textarea } = await mount_editor(text, { options })
    model.set_selection({ anchor: 0, head: model.length })
    press_key(textarea, `Tab`, { shiftKey: true })
    expect(model.text()).toBe(dedented)
    model.set_selection({ anchor: 0, head: 0 })
    press_key(textarea, `Tab`)
    expect(model.text()).toBe(indent + dedented)
  },
)
test.each([
  [`single-line`, 11, ``, `first`, `1 of 1`],
  [`multi-line`, 24, ``, ``, `No matches`],
  // an earlier query's nearest match would otherwise replace the selection
  [`multi-line after an earlier query`, 24, `first`, ``, `No matches`],
])(
  `open_search seeds the query from a %s selection only`,
  async (_kind, head, earlier, query, status) => {
    const { model, instance } = await mount_editor()
    if (earlier) {
      await instance.open_search()
      await fill_search(earlier)
    }
    model.set_selection({ anchor: 6, head })
    await instance.open_search()
    expect(doc_query<HTMLInputElement>(`input[aria-label="Find"]`).value).toBe(query)
    expect(status_text()).toBe(status)
    expect(model.selection).toEqual({ anchor: 6, head })
  },
)
// in a widget's shadow root document.activeElement is the host, yet the focused textarea's
// native selection is the one to seed from, even one no select event reported (a keyboard
// caret move fires only the document's selectionchange)
test(`open_search in a shadow root seeds the query from the focused textarea`, async () => {
  const target = tree_target(`open`)
  const { model, instance, textarea } = await mount_editor(DEMO_TEXT, {}, target)
  textarea.focus()
  const silence = (event: Event) => event.stopImmediatePropagation()
  textarea.addEventListener(`select`, silence, { capture: true })
  textarea.setSelectionRange(6, 11)
  textarea.removeEventListener(`select`, silence, { capture: true })
  await instance.open_search()
  expect(tree_query<HTMLInputElement>(target, `input[aria-label="Find"]`).value).toBe(
    `first`,
  )
  expect(model.selection).toEqual({ anchor: 6, head: 11 })
})
test(`typing with the find panel open patches matches near the edit`, async () => {
  const model = create_editor_model({
    uri: `memory:find-typing`,
    text: numbered_lines(100_000),
  })
  // Spied before mounting: the component reads the model through its props proxy.
  const slice_spy = vi.spyOn(model, `slice`)
  const { instance } = await mount_editor(model)
  await instance.open_search()
  await fill_search(`line 9`)
  expect(status_text()).toBe(`1 of 5000+ (first 5000 shown)`)
  await fill_search(`line 99999`)
  slice_spy.mockClear()
  const caret = model.line(50_000).from
  model.transact([{ from: caret, to: caret, insert: `line 99999 ` }])
  await flush_async()
  const sliced = slice_spy.mock.calls.reduce(
    (total, [start = 0, end = model.length]) => total + end - start,
    0,
  )
  // A rescan would read all ~1 MB; the patch reads the edit's neighborhood plus rows.
  expect(sliced).toBeLessThan(20_000)
  // The selected match shifted past the new one, and navigation wraps onto it.
  expect(status_text()).toBe(`2 of 2`)
  expect(instance.find_next()).toBe(true)
  expect(model.selection).toEqual({ anchor: caret, head: caret + 10 })
})

test.each([`canceled by another listener`, `not followed by input`] as const)(
  `a beforeinput %s does not block selection sync or input refreshes`,
  async (mode) => {
    const { model, textarea } = await mount_editor()
    if (mode === `canceled by another listener`) {
      const cancel = (event: Event): void => event.preventDefault()
      document.addEventListener(`beforeinput`, cancel)
      onTestFinished(() => document.removeEventListener(`beforeinput`, cancel))
      expect(before_input(textarea, `insertText`).defaultPrevented).toBe(true)
    } else {
      // a no-op Backspace at offset 0: the browser fires beforeinput but no input
      textarea.setSelectionRange(0, 0)
      expect(before_input(textarea, `deleteContentBackward`).defaultPrevented).toBe(false)
    }
    // an external edit while the snapshot is pending still reaches the textarea
    model.transact([{ from: 0, to: 0, insert: `// ` }])
    await next_task()
    expect(textarea.value.startsWith(`// ${DEMO_TEXT.slice(0, 5)}`)).toBe(true)
    textarea.setSelectionRange(2, 4)
    textarea.dispatchEvent(new Event(`select`))
    expect(model.selection).toEqual({ anchor: 2, head: 4 })
  },
)

test.each<
  [string, (textarea: HTMLTextAreaElement, model: EditorModel) => void, number, string[]]
>([
  [`read-only`, (textarea) => emit_input(textarea, `insertText`, 0, 0, `!`), 0, []],
  [
    `unsupported input`,
    (textarea) => emit_input(textarea, `formatBold`, 0, 0, `!`),
    1,
    [`Unsupported editor input type formatBold`],
  ],
  [
    `input without beforeinput`,
    (textarea, model) => {
      model.set_selection({ anchor: 6, head: 11 })
      textarea.value = `!${textarea.value}`
      textarea.dispatchEvent(new InputEvent(`input`, { bubbles: true }))
      // resetting the textarea's value moved its caret to the end, and the model's with it
      expect(model.selection).toEqual({ anchor: 6, head: 11 })
    },
    1,
    [`Input arrived without a beforeinput snapshot`],
  ],
  [
    `textarea edited behind the editor's back`,
    (textarea) => {
      textarea.value += `?`
      emit_input(textarea, `insertText`, 0, 0, `!`)
    },
    1,
    [`Editor input length mismatch: textarea=49, window=48`],
  ],
  [
    `deletion that grew the text`,
    (textarea) => emit_input(textarea, `deleteContentBackward`, 1, 1, `X`, 1, 1),
    1,
    [`Deletion deleteContentBackward grew text by 1`],
  ],
  [
    `deletion before the document start`,
    (textarea) => emit_input(textarea, `deleteContentBackward`, 0, 0, ``, 0, 1),
    1,
    [`Invalid deleteContentBackward edit from=-1, to=0, insert_length=0`],
  ],
  [
    `rejected command`,
    (textarea, model) => {
      vi.spyOn(model, `transact`).mockImplementationOnce(() => {
        throw new Error(`rejected command`)
      })
      press_key(textarea, `Tab`)
    },
    0,
    [`rejected command`],
  ],
])(`%s restores the model value`, async (mode, act, n_input_events, errors) => {
  const on_error = vi.fn()
  const read_only = mode === `read-only`
  const { model, textarea, recorder } = await mount_editor(undefined, {
    read_only,
    on_error,
  })
  const input_events = vi.fn()
  textarea.addEventListener(`input`, input_events)
  act(textarea, model)
  await flush_async()
  expect([textarea.value, model.text(), recorder.edits]).toEqual([
    DEMO_TEXT,
    DEMO_TEXT,
    [],
  ])
  expect(input_events).toHaveBeenCalledTimes(n_input_events)
  // Native input can arrive without a cancelable beforeinput event.
  if (read_only) {
    textarea.value = `unexpected native update`
    textarea.dispatchEvent(new InputEvent(`input`, { bubbles: true }))
    expect([textarea.value, model.text()]).toEqual([DEMO_TEXT, DEMO_TEXT])
  }
  expect(on_error.mock.calls).toEqual(errors.map((message) => [message]))
})

test.each([
  [`historyUndo`, false, DEMO_TEXT],
  [`historyRedo`, false, `!${DEMO_TEXT}`],
  [`historyUndo`, true, `!${DEMO_TEXT}`],
  [`historyRedo`, true, DEMO_TEXT],
] as const)(
  `native %s with read_only=%s leaves %j`,
  async (input_type, read_only, text) => {
    const { model, props, textarea } = await mount_editor()
    emit_input(textarea, `insertText`, 0, 0, `!`)
    if (input_type === `historyRedo`) model.undo()
    props.read_only = read_only
    await tick()
    const event = before_input(textarea, input_type)
    expect([event.defaultPrevented, model.text(), textarea.value]).toEqual([
      true,
      text,
      text,
    ])
  },
)

test.each([
  [`deleteContentBackward`, 2, 2, ``, 1, 2, `ac`],
  [`deleteWordBackward`, 2, 2, ``, 0, 2, `c`],
  [`deleteHardLineBackward`, 2, 2, ``, 0, 2, `c`],
  [`deleteContentForward`, 1, 1, ``, 1, 2, `ac`],
  [`deleteWordForward`, 1, 1, ``, 1, 3, `a`],
  [`deleteHardLineForward`, 1, 1, ``, 1, 3, `a`],
  [`deleteEntireSoftLine`, 1, 1, ``, 0, 3, ``],
  [`deleteByCut`, 1, 2, ``, 1, 2, `ac`],
  [`insertReplacementText`, 1, 2, `X`, 1, 2, `aXc`],
  [`insertReplacementText`, 3, 3, `acb`, 0, 3, `acb`],
  [`insertLineBreak`, 1, 1, `\n`, 1, 1, `a\nbc`],
  // drops and transposes edit away from the snapshot selection
  [`insertFromDrop`, 0, 0, `X`, 3, 3, `abcX`],
  [`deleteByDrag`, 0, 0, ``, 1, 2, `ac`],
  [`insertTranspose`, 2, 2, `cb`, 1, 3, `acb`],
] as const)(
  `%s derives one bounded transaction`,
  async (input_type, selection_start, selection_end, insert, from, to, expected) => {
    const { model, textarea } = await mount_editor(`abc`)
    emit_input(textarea, input_type, selection_start, selection_end, insert, from, to)
    expect(model.text()).toBe(expected)
  },
)

test.each([
  [`start`, 1],
  [`end`, 1],
  [`start`, 64],
  [`end`, 64],
] as const)(
  `replacement at input %s with %i characters respects context bounds`,
  async (edge, length) => {
    const text = `${`a`.repeat(80)}\n`.repeat(400)
    const on_error = vi.fn()
    const { model, textarea, recorder } = await mount_editor(text, { on_error })
    const selection = model.line(100).from + 40
    model.set_selection({ anchor: selection, head: selection })
    await tick()
    const input_from = Number(textarea.dataset.inputFrom)
    const value = textarea.value
    expect(input_from).toBeGreaterThan(0)
    expect(input_from + value.length).toBeLessThan(model.length)
    const caret = edge === `start` ? length : value.length - length
    const from = edge === `start` ? 0 : caret
    const to = edge === `start` ? caret : value.length
    emit_input(textarea, `insertReplacementText`, caret, caret, `X`, from, to)
    await flush_async()
    if (length === 64) {
      expect(on_error).toHaveBeenCalledWith(`Replacement exceeds 32-character context`)
      expect(model.text()).toBe(text)
      expect(textarea.value).toBe(value)
      expect(recorder.edits).toEqual([])
    } else {
      expect(on_error).not.toHaveBeenCalled()
      const expected = `${text.slice(0, input_from + from)}X${text.slice(input_from + to)}`
      expect(model.text()).toBe(expected)
      expect(recorder.get_text()).toBe(expected)
    }
  },
)

test.each([
  [{ keyboard_help: `Escape, dann Tab` }, `Escape, dann Tab`],
  [{}, `Press Escape, then Tab to move focus away`],
])(`labels %o override the keyboard hint`, async (labels, expected) => {
  const { textarea } = await mount_editor(undefined, { labels })
  const help = doc_query(`span[hidden][id]`)
  expect(help.textContent).toBe(expected)
  expect(textarea.getAttribute(`aria-describedby`)).toBe(help.id)
})

test(`an edit keeps downstream tokens painted as stale until re-highlighted`, async () => {
  let packed_class = 6 // keyword
  const recorder = create_backend(() => [0, packed_class])
  const { highlight_lines } = recorder
  const { model } = await mount_editor(`alpha\nbeta\ngamma`, {
    backend: recorder.backend,
  })
  await vi.waitFor(() => expect(highlight_lines).toHaveBeenCalled())
  await flush_async()
  const line_classes = () =>
    Array.from(
      document.querySelectorAll(`.token-layer .line`),
      (line) => line.querySelector(`span`)?.classList.item(0) ?? ``,
    )
  expect(line_classes()).toEqual(Array(3).fill(`tok-keyword`))

  // Opening a block comment changes later lines without changing the line count. Rows
  // keep their stale spans instead of flashing unstyled, then take the fresh ones.
  packed_class = 1 // comment
  const line_start = model.line(1).from
  model.transact([{ from: line_start, to: line_start, insert: `/*` }])
  await tick()
  expect(line_classes()).toEqual(Array(3).fill(`tok-keyword`))
  await vi.waitFor(() => expect(highlight_lines).toHaveBeenCalledTimes(2))
  await flush_async()
  expect(line_classes()).toEqual(Array(3).fill(`tok-comment`))

  // A line split shifts downstream spans; the new line has none until re-highlight.
  packed_class = 6
  const split_at = model.line(1).from
  model.transact([{ from: split_at, to: split_at, insert: `\n` }])
  await tick()
  expect(line_classes()).toEqual([`tok-comment`, ``, `tok-plain`, `tok-comment`])
  await vi.waitFor(() => expect(highlight_lines).toHaveBeenCalledTimes(3))
  await flush_async()
  expect(line_classes()).toEqual([`tok-keyword`, ``, `tok-keyword`, `tok-keyword`])

  // Joining lines drops the swallowed line's spans without overwriting the edited line.
  packed_class = 1
  model.transact([{ from: model.line(1).to, to: model.line(3).from, insert: `` }])
  await tick()
  expect(line_classes()).toEqual(Array(2).fill(`tok-keyword`))
})

// Same revision and line count, so only the closed client's own check drops the answer
test(`a replaced model's in-flight highlight never paints its successor`, async () => {
  const recorder = create_backend(() => [0, 1]) // comment
  const stale = Promise.withResolvers<number[][]>()
  recorder.highlight_lines.mockReturnValueOnce(stale.promise)
  const { props } = await mount_editor(`alpha`, { backend: recorder.backend })
  const highlighted = (count: number) =>
    vi.waitFor(() => expect(recorder.highlight_lines).toHaveBeenCalledTimes(count), {
      interval: 5,
    })
  await highlighted(1)
  props.model = create_editor_model({ uri: `other.ts`, text: `omega` })
  await highlighted(2)
  await flush_async()
  stale.resolve([[0, 6]]) // keyword
  await flush_async()
  expect(doc_query(`.token-layer .line span`).className).toMatch(/^tok-comment\b/)
})

test(`a search match spanning highlight tokens marks its part of each`, async () => {
  const recorder = create_backend(() => [0, 6, 3, 0]) // `foo` keyword, `bar` plain
  const { instance } = await mount_editor(`foobar`, { backend: recorder.backend })
  await vi.waitFor(() => expect(recorder.highlight_lines).toHaveBeenCalled())
  await instance.open_search()
  await fill_search(`oba`)
  const tokens = [...document.querySelectorAll(`.token-layer .line span`)]
  const classes = (token: Element) =>
    [...token.classList].filter((name) => !name.startsWith(`svelte-`)).join(` `)
  expect(tokens.map((token) => [token.textContent, classes(token)])).toEqual([
    [`fo`, `tok-keyword`],
    [`o`, `tok-keyword editor-search-match current`],
    [`ba`, `tok-plain editor-search-match current`],
    [`r`, `tok-plain`],
  ])
})

test(`a keystroke re-tokenizes only its own line, not every visible line`, async () => {
  const { model, textarea } = await mount_editor(numbered_lines(40))
  await flush_async()
  token_renders.count = 0
  press_key(textarea, `x`)
  emit_input(textarea, `insertText`, 0, 0, `x`)
  await flush_async()
  expect(model.line(0).text).toBe(`xline 0`)
  expect(token_renders.count).toBe(1) // rebuilding every row tokenized all 9 visible lines
})

// Measuring the overlay forces a layout, as do redundant input refreshes
test(`scrolls and typing measure the overlay only when the input slice changes`, async () => {
  const model = create_editor_model({ uri: `demo.ts`, text: numbered_lines(40) })
  // spied before mounting: the props $state proxy caches the methods it has read
  const line_spy = vi.spyOn(model, `line`)
  const slice_spy = vi.spyOn(model, `slice`)
  const { textarea } = await mount_editor(model)
  let width_reads = 0
  function scroll_width(this: Element) {
    return this === textarea ? ++width_reads && 640 : 0
  }
  vi.spyOn(Element.prototype, `scrollWidth`, `get`).mockImplementation(scroll_width)
  scroll_viewport(40) // two more rows enter the slice: re-slice and measure once
  await flush_async()
  expect(doc_query<HTMLDivElement>(`.scroll-space`).style.width).toBe(`640px`)
  expect(width_reads).toBe(1)
  line_spy.mockClear()
  slice_spy.mockClear()
  // same rows: only the slice's two edge-line lookups, no re-slice, re-measure or row rebuild
  scroll_viewport(50)
  await flush_async()
  expect([width_reads, slice_spy.mock.calls.length, line_spy.mock.calls.length]).toEqual([
    1, 0, 2,
  ])
  // a typed character is refreshed (and measured) once, by on_input
  press_key(textarea, `x`)
  emit_input(textarea, `insertText`, 0, 0, `x`)
  textarea.dispatchEvent(new KeyboardEvent(`keyup`, { key: `x`, bubbles: true }))
  await flush_async()
  expect(model.line(0).text).toBe(`xline 0`)
  expect(width_reads).toBe(2)
  // a native caret move still refreshes (and reveals) on keyup
  textarea.setSelectionRange(3, 3)
  textarea.dispatchEvent(new KeyboardEvent(`keyup`, { key: `ArrowRight`, bubbles: true }))
  expect([model.selection.head, width_reads]).toEqual([3, 3])
  // keydown recentres on the caret for other keys, and for typing only once it left the slice
  const port = scroll_viewport(40)
  await flush_async()
  const scroll_after = (key: string): number => {
    press_key(textarea, key)
    return port.scrollTop
  }
  expect(scroll_after(`y`)).toBe(40)
  expect(scroll_after(`Backspace`)).toBe(0)
  scroll_viewport(600)
  await flush_async()
  expect(scroll_after(`y`)).toBe(0)

  // IME text widens its line before compositionend: measured while composing too
  vi.spyOn(Element.prototype, `scrollWidth`, `get`).mockImplementation(function (
    this: Element,
  ) {
    return this === textarea ? 900 : 0
  })
  textarea.dispatchEvent(new CompositionEvent(`compositionstart`, { bubbles: true }))
  emit_input(textarea, `insertCompositionText`, 1, 1, `λ`, 0, 1)
  await flush_async()
  expect(doc_query<HTMLDivElement>(`.scroll-space`).style.width).toBe(`900px`)
  textarea.dispatchEvent(new CompositionEvent(`compositionend`, { bubbles: true }))
})

test(`token cache keeps viewport-touched lines when evicting beyond 2048`, async () => {
  const recorder = create_backend(() => [0, 6])
  const { highlight_lines } = recorder
  highlight_lines.mockResolvedValueOnce(Array.from({ length: 2048 }, () => [0, 6]))
  const { model } = await mount_editor(numbered_lines(2050), {
    backend: recorder.backend,
  })
  await vi.waitFor(() => expect(highlight_lines).toHaveBeenCalledOnce())
  await flush_async()
  model.set_selection({ anchor: 1, head: 1 })
  await flush_async()
  scroll_viewport(2049 * 20)
  await vi.waitFor(() => expect(highlight_lines).toHaveBeenCalledTimes(2))
  scroll_viewport(0)
  await tick()
  expect(highlight_lines).toHaveBeenCalledTimes(2)
  expect(doc_query(`.token-layer .line span`).classList.contains(`tok-keyword`)).toBe(
    true,
  )
})

test(`viewport input maps edits, IME, external updates, and history to document offsets`, async () => {
  const { model, textarea } = await mount_editor(numbered_lines(100_000))
  const text_spy = vi.spyOn(model, `text`)
  const slice_spy = vi.spyOn(model, `slice`)
  const offset = () => Number(textarea.dataset.inputFrom)
  scroll_viewport(50_000 * 20)
  await tick()
  expect(offset()).toBeGreaterThan(0)
  expect(textarea.value.split(`\n`).length).toBeLessThan(30)
  expect(model.selection).toEqual({ anchor: 0, head: 0 })

  const caret = model.line(50_000).from + 5
  model.set_selection({ anchor: caret, head: caret })
  await tick()
  emit_input(textarea, `insertText`, caret - offset(), caret - offset(), `!`)
  expect(model.slice(caret, caret + 1)).toBe(`!`)
  expect(model.selection).toEqual({ anchor: caret + 1, head: caret + 1 })
  await tick()
  textarea.dispatchEvent(new CompositionEvent(`compositionstart`, { bubbles: true }))
  const composition_offset = offset()
  emit_input(
    textarea,
    `insertCompositionText`,
    caret + 1 - offset(),
    caret + 1 - offset(),
    `λ`,
  )
  scroll_viewport(60_000 * 20)
  await tick()
  expect(offset()).toBe(composition_offset)
  emit_input(
    textarea,
    `insertCompositionText`,
    caret + 2 - offset(),
    caret + 2 - offset(),
    `lambda`,
    caret + 1 - offset(),
    caret + 2 - offset(),
  )
  textarea.dispatchEvent(new CompositionEvent(`compositionend`, { bubbles: true }))
  await flush_async()
  expect(model.slice(caret, caret + 7)).toBe(`!lambda`)
  expect(model.undo()).toBe(true)
  expect(model.slice(caret, caret + 2)).toBe(`!5`)
  expect(model.redo()).toBe(true)
  model.transact([{ from: caret, to: caret + 1, insert: `?` }])
  await tick()
  expect(textarea.value).toContain(`line ?lambda50000`)
  expect(text_spy).not.toHaveBeenCalled()
  expect(
    Math.max(...slice_spy.mock.calls.map(([from = 0, to = model.length]) => to - from)),
  ).toBeLessThan(1000)
})

test(`document navigation and backward selections expand and release the input window`, async () => {
  const { model, textarea, props } = await mount_editor(`abcdefghij\n`.repeat(200))
  press_key(textarea, `End`, { ctrlKey: true })
  await tick()
  expect(model.selection).toEqual({ anchor: model.length, head: model.length })
  expect(Number(textarea.dataset.inputFrom)).toBeGreaterThan(0)
  press_key(textarea, `Home`, { ctrlKey: true, shiftKey: true })
  expect(model.selection).toEqual({ anchor: model.length, head: 0 })
  expect(textarea.value).toBe(model.text())
  expect(textarea.selectionDirection).toBe(`backward`)
  press_key(textarea, `Home`, { ctrlKey: true })
  expect(textarea.value.length).toBeLessThan(200)
  press_key(textarea, `PageDown`)
  expect(model.selection.head).toBe(11)
  press_key(textarea, `End`)
  expect(model.selection.head).toBe(21)
  press_key(textarea, `Home`, { shiftKey: true })
  expect(model.selection).toEqual({ anchor: 21, head: 11 })
  press_key(textarea, `PageUp`, { shiftKey: true })
  expect(model.selection).toEqual({ anchor: 21, head: 0 })
  press_key(textarea, `PageUp`)
  expect(model.selection).toEqual({ anchor: 0, head: 0 })
  props.read_only = true
  await tick()
  press_key(textarea, `a`, { metaKey: true })
  expect(model.selection).toEqual({ anchor: 0, head: model.length })
  expect(textarea.value).toBe(model.text())
})

test.each([
  [`ArrowUp`, 2, 0],
  [`ArrowDown`, 7, 9],
  [`PageUp`, 2, 0],
  [`PageDown`, 7, 9],
] as const)(
  `%s reaches the document boundary from offset %s`,
  async (key, start, head) => {
    const { model, textarea } = await mount_editor(`abcd\nefgh`)
    for (const shift_key of [false, true]) {
      model.set_selection({ anchor: start, head: start })
      press_key(textarea, key, { shiftKey: shift_key })
      expect(model.selection).toEqual({ anchor: shift_key ? start : head, head })
    }
  },
)

test(`vertical navigation keeps a preferred column and respects external selections`, async () => {
  const { model, textarea } = await mount_editor(`abcdefghij\nx\nabcdefghij\nA🧪B`)
  model.set_selection({ anchor: 8, head: 8 })
  press_key(textarea, `ArrowDown`)
  expect(model.selection.head).toBe(12)
  press_key(textarea, `ArrowDown`, { shiftKey: true })
  expect(model.selection).toEqual({ anchor: 12, head: 21 })
  model.set_selection({ anchor: 15, head: 15 })
  press_key(textarea, `ArrowDown`)
  expect(model.selection.head).toBe(25)
  press_key(textarea, `ArrowUp`)
  expect(model.selection.head).toBe(15)
  model.set_selection({ anchor: 8, head: 8 })
  press_key(textarea, `ArrowDown`)
  expect(model.selection.head).toBe(12)
  press_key(textarea, `PageDown`)
  expect(model.selection.head).toBe(14) // page keys use the actual, clamped column
  press_key(textarea, `ArrowUp`)
  expect(model.selection.head).toBe(12)
})

test.each([
  [`ab\n\tx`, 2, 4],
  [`\tx\nab`, 1, 5],
  [`a\u0301a\u0301a\u0301\n123456`, 6, 10],
  [`👩‍💻\n123456`, 5, 8],
  [`12\na\u0301a\u0301a\u0301`, 2, 7],
  [`12\n👩‍💻x`, 2, 8],
  [`a\u0301\t\n123456`, 3, 6],
  [`\nabc`, 0, 1],
  [`abc\n\nx`, 2, 4],
])(
  `vertical movement follows tab stops and grapheme widths in %j`,
  async (text, start, expected) => {
    const { model, textarea } = await mount_editor(text)
    model.set_selection({ anchor: start, head: start })
    press_key(textarea, `ArrowDown`)
    expect(model.selection.head).toBe(expected)
  },
)

test(`mouse selection retains its anchor and supports word and line selection`, async () => {
  const { model, textarea } = await mount_editor(`alpha\nbeta\ngamma`)
  mock_pointer_port(textarea)
  scroll_viewport(0)
  const pointer = { pointerId: 1, pointerType: `mouse` }
  textarea.dispatchEvent(pointer_event(`pointerdown`, 9, 5, pointer))
  textarea.dispatchEvent(pointer_event(`pointermove`, 10, 25, pointer))
  textarea.dispatchEvent(pointer_event(`pointerup`, 0, 0, pointer))
  expect(model.selection).toEqual({ anchor: 1, head: 8 })
  // double click selects the word, triple click the line
  for (const [detail, head] of [
    [2, 5],
    [3, 6],
  ]) {
    textarea.dispatchEvent(pointer_event(`click`, 10, 5, { detail }))
    expect(model.selection).toEqual({ anchor: 0, head })
  }
  // past the line end the click lands on its length, which still picks the last word
  model.set_selection({ anchor: 0, head: 0 })
  textarea.dispatchEvent(pointer_event(`click`, 95, 5, { detail: 2 }))
  expect(model.selection).toEqual({ anchor: 0, head: 5 })
})

test(`host selection changes reveal both horizontal edges`, async () => {
  const { model, textarea } = await mount_editor(`a`.repeat(1000))
  const port = doc_query<HTMLDivElement>(`.content`)
  Object.defineProperties(port, {
    clientWidth: { value: 300 },
    clientHeight: { value: 60 },
  })
  Object.defineProperties(textarea, {
    clientWidth: { value: 1200 },
    scrollWidth: { value: 1200 },
  })
  textarea.style.padding = `0 8px`
  vi.spyOn(port, `getBoundingClientRect`).mockReturnValue(new DOMRect(0, 0, 300, 60))
  vi.spyOn(textarea, `getBoundingClientRect`).mockImplementation(
    () => new DOMRect(-port.scrollLeft, 0, 1200, 40),
  )
  model.set_selection({ anchor: 900, head: 900 })
  expect(port.scrollLeft).toBeGreaterThan(600)
  model.set_selection({ anchor: 0, head: 0 })
  expect(port.scrollLeft).toBe(0)
})

// two undo steps with one undone, so both undo and redo have an effect
test.each([
  [`z`, { ctrlKey: true }, false, DEMO_TEXT],
  [`z`, { metaKey: true }, false, DEMO_TEXT],
  [`Z`, { ctrlKey: true, shiftKey: true }, false, `!?${DEMO_TEXT}`],
  [`Z`, { metaKey: true, shiftKey: true }, false, `!?${DEMO_TEXT}`],
  [`y`, { ctrlKey: true }, false, `!?${DEMO_TEXT}`],
  // Cmd+Y and Alt combinations are not history keys; read-only blocks them all
  [`y`, { metaKey: true }, false, null],
  [`z`, { ctrlKey: true, altKey: true }, false, null],
  [`z`, { ctrlKey: true }, true, null],
])(`%s with %o (read_only=%s) leaves %j`, async (key, init, read_only, expected) => {
  const { model, textarea } = await mount_editor(DEMO_TEXT, { read_only })
  model.transact([{ from: 0, to: 0, insert: `!` }])
  model.transact([{ from: 1, to: 1, insert: `?` }])
  model.undo()
  const event = press_key(textarea, key, init)
  expect([event.defaultPrevented, model.text()]).toEqual([
    expected !== null,
    expected ?? `!${DEMO_TEXT}`,
  ])
})

// `line_comment` overrides the token the uri implies, and null disables toggling
test.each<[CodeEditorOptions, string | null]>([
  [{}, `// a\nb`],
  [{ line_comment: `#` }, `# a\nb`],
  [{ line_comment: null, line_numbers: false }, null],
])(`options %o: Cmd+/ on the first line gives %j`, async (options, expected) => {
  const { model, textarea } = await mount_editor(`a\nb`, { options })
  const event = press_key(textarea, `/`, { metaKey: true })
  expect([event.defaultPrevented, model.text()]).toEqual([
    expected !== null,
    expected ?? `a\nb`,
  ])
  expect(document.querySelector(`.gutter`) === null).toBe(options.line_numbers === false)
})

test(`typed closers skip an auto-inserted one, while IME and Alt keys pass through`, async () => {
  const { model, textarea } = await mount_editor(`f`)
  model.set_selection({ anchor: 1, head: 1 })
  for (const init of [{ isComposing: true }, { altKey: true }]) {
    expect(press_key(textarea, `(`, init).defaultPrevented).toBe(false)
    expect(press_key(textarea, `Enter`, init).defaultPrevented).toBe(false)
  }
  expect(model.text()).toBe(`f`)
  press_key(textarea, `(`)
  expect([model.text(), model.selection]).toEqual([`f()`, { anchor: 2, head: 2 }])
  const revision = model.revision
  expect(press_key(textarea, `)`).defaultPrevented).toBe(true)
  expect([model.text(), model.selection, model.revision]).toEqual([
    `f()`,
    { anchor: 3, head: 3 },
    revision,
  ])
})

test(`Cmd+Alt+F opens replace, Shift+F3 steps back, and Escape in the editor closes search`, async () => {
  const { model, textarea } = await mount_editor(`foo bar foo`)
  textarea.focus()
  expect(press_key(textarea, `f`, { metaKey: true, altKey: true }).defaultPrevented).toBe(
    true,
  )
  await flush_async()
  doc_query(`input[aria-label="Replacement"]`)
  await fill_search(`foo`)
  expect(model.selection).toEqual({ anchor: 0, head: 3 })
  expect(press_key(textarea, `F3`, { shiftKey: true }).defaultPrevented).toBe(true)
  expect(model.selection).toEqual({ anchor: 8, head: 11 })
  textarea.focus()
  expect(press_key(textarea, `Escape`).defaultPrevented).toBe(true)
  await flush_async()
  expect(document.querySelector(`[role="search"]`)).toBeNull()
  // that Escape closed search instead of arming Tab to leave the editor
  expect(press_key(textarea, `Tab`).defaultPrevented).toBe(true)
})

test(`save runs once per request, only when a handler, an open document and editing allow`, async () => {
  const on_error = vi.fn()
  const { instance, props, textarea } = await mount_editor(DEMO_TEXT, { on_error })
  // without a handler Cmd+S stays with the browser
  expect(press_key(textarea, `s`, { metaKey: true }).defaultPrevented).toBe(false)
  await expect(instance.save()).resolves.toBe(false)
  const pending = Promise.withResolvers<undefined>()
  const on_save = vi.fn(() => pending.promise)
  props.on_save = on_save
  await tick()
  expect(press_key(textarea, `s`, { ctrlKey: true }).defaultPrevented).toBe(true)
  await expect(instance.save()).resolves.toBe(false) // already saving
  pending.resolve(undefined)
  await flush_async()
  props.read_only = true
  await tick()
  await expect(instance.save()).resolves.toBe(false)
  expect(on_save).toHaveBeenCalledOnce()
  // a save failing after a model switch reports through on_error, not the new model's alert
  props.read_only = false
  const failing = Promise.withResolvers<undefined>()
  on_save.mockImplementationOnce(() => failing.promise)
  const save = instance.save()
  props.model = create_editor_model({ uri: `other.ts`, text: `` })
  await flush_async()
  failing.reject(new Error(`disk full`))
  await expect(save).resolves.toBe(false)
  expect(on_error.mock.calls).toEqual([[`disk full`]])
  expect(document.querySelector(`[role="alert"]`)).toBeNull()
})

test(`only the current model's open result and updates reach the host`, async () => {
  const on_ready = vi.fn()
  const on_error = vi.fn()
  const on_update = vi.fn()
  const on_save = vi.fn()
  const { backend } = create_backend()
  const opens: PromiseWithResolvers<typeof OPEN_RESULT>[] = []
  const open_doc = () => {
    const deferred = Promise.withResolvers<typeof OPEN_RESULT>()
    opens.push(deferred)
    return deferred.promise
  }
  const { instance, model, props } = await mount_editor(DEMO_TEXT, {
    backend: { ...backend, open_doc },
    on_ready,
    on_error,
    on_update,
    on_save,
  })
  await expect(instance.save()).resolves.toBe(false) // nothing opened to save yet
  expect(on_save).not.toHaveBeenCalled()
  const switch_model = async (uri: string) => {
    props.model = create_editor_model({ uri, text: uri })
    // the old model's updates stop reaching the host as soon as it is replaced
    model.transact([{ from: 0, to: 0, insert: `x` }])
    await flush_async()
  }
  await switch_model(`second.ts`)
  expect(on_update).not.toHaveBeenCalled()
  opens[0].resolve(OPEN_RESULT) // stale
  opens[1].reject(new Error(`open failed`))
  await flush_async()
  expect(on_ready).not.toHaveBeenCalled()
  expect(on_error.mock.calls).toEqual([[`open failed`]])
  expect(doc_query(`[role="alert"]`).textContent).toBe(`open failed`)
  await switch_model(`third.ts`)
  await switch_model(`fourth.ts`)
  opens[2].reject(new Error(`stale failure`))
  opens[3].resolve(OPEN_RESULT)
  await flush_async()
  expect(on_error).toHaveBeenCalledOnce()
  expect(on_ready.mock.calls.map(([info]) => info.uri)).toEqual([`fourth.ts`])
  expect(document.querySelector(`[role="alert"]`)).toBeNull()
})

test(`pointer drags autoscroll past the viewport, shift extends, and other pointers pass`, async () => {
  const { model, textarea } = await mount_editor(`alpha\n\n${numbered_lines(40)}`)
  const port = mock_pointer_port(textarea)
  const mouse = { pointerId: 1, pointerType: `mouse`, cancelable: true }
  const ignored = [
    { ...mouse, pointerType: `touch` },
    { ...mouse, button: 2 },
  ]
  for (const init of ignored)
    expect(textarea.dispatchEvent(pointer_event(`pointerdown`, 10, 45, init))).toBe(true)
  textarea.dispatchEvent(new CompositionEvent(`compositionstart`, { bubbles: true }))
  expect(textarea.dispatchEvent(pointer_event(`pointerdown`, 10, 45, mouse))).toBe(true)
  textarea.dispatchEvent(new CompositionEvent(`compositionend`, { bubbles: true }))
  textarea.dispatchEvent(pointer_event(`pointermove`, 10, 100, mouse))
  await flush_async()
  expect(model.selection).toEqual({ anchor: 0, head: 0 })
  scroll_viewport(0) // mounting revealed the caret in a 0px-high viewport
  // line 2 (`line 0`) at column 2, then 40px below the viewport: scroll 40px, line 7
  expect(textarea.dispatchEvent(pointer_event(`pointerdown`, 10, 45, mouse))).toBe(false)
  textarea.dispatchEvent(pointer_event(`pointermove`, 10, 100, mouse))
  expect([model.selection, port.scrollTop]).toEqual([{ anchor: 9, head: 44 }, 40])
  // above and right of the viewport: back up 30px onto line 0, 30px right past its end
  textarea.dispatchEvent(pointer_event(`pointermove`, 130, -30, mouse))
  expect([model.selection, port.scrollTop, port.scrollLeft]).toEqual([
    { anchor: 9, head: 5 },
    10,
    30,
  ])
  textarea.dispatchEvent(pointer_event(`pointerup`, 130, -30, mouse))
  textarea.dispatchEvent(pointer_event(`pointermove`, 10, 5, mouse))
  await new Promise(requestAnimationFrame)
  expect([model.selection, port.scrollTop, port.scrollLeft]).toEqual([
    { anchor: 9, head: 5 },
    10,
    30,
  ])
  // shift keeps the anchor; single clicks and double clicks on an empty line select nothing
  model.set_selection({ anchor: 2, head: 2 })
  port.scrollTop = 0
  port.scrollLeft = 0
  port.dispatchEvent(new Event(`scroll`))
  textarea.dispatchEvent(
    pointer_event(`pointerdown`, 10, 45, { ...mouse, shiftKey: true }),
  )
  textarea.dispatchEvent(pointer_event(`pointerup`, 10, 45, mouse))
  expect(model.selection).toEqual({ anchor: 2, head: 9 })
  for (const [detail, client_y] of [
    [1, 45],
    [2, 25],
  ]) {
    textarea.dispatchEvent(pointer_event(`click`, 10, client_y, { detail }))
    expect(model.selection).toEqual({ anchor: 2, head: 9 })
  }
})
