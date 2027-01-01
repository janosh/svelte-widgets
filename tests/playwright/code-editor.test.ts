import { expect, test, type Locator, type Page } from '@playwright/test'
import { box_of, goto } from './helpers.ts'

// Opens the basic demo once its backend has opened the document for editing.
const open_editor = async (page: Page) => {
  await goto(page, `/code-editor`)
  const demo = page.locator(`#code-editor-basic`)
  const code_editor = demo.locator(`.code-editor`)
  const area = code_editor.locator(`textarea`)
  await expect(code_editor).toHaveAttribute(`aria-busy`, `false`)
  await expect(area).toBeEditable()
  return { demo, code_editor, area }
}
const caret = (area: Locator): Promise<number> =>
  area.evaluate((node: HTMLTextAreaElement) => node.selectionStart)
const place_caret = (area: Locator, idx: number): Promise<void> =>
  area.evaluate((node: HTMLTextAreaElement, offset) => {
    node.setSelectionRange(offset, offset)
    node.dispatchEvent(new Event(`select`)) // how the editor learns of it
  }, idx)
const selection_end = (area: Locator): Promise<number> =>
  area.evaluate((node: HTMLTextAreaElement) => node.selectionEnd)
// Replaces the whole document through the focused editor input
const replace_text = async (area: Locator, text: string): Promise<void> => {
  await area.focus()
  await area.page().keyboard.press(`ControlOrMeta+a`)
  await area.page().keyboard.insertText(text)
}
// The native input holds only the viewport's lines, not the whole document
const input_line_count = async (area: Locator): Promise<number> =>
  (await area.inputValue()).split(`\n`).length

test(`CodeEditor tools reveal on hover and focus without taking space from code`, async ({
  page,
}) => {
  const { demo, code_editor } = await open_editor(page)
  const find_button = code_editor.getByRole(`button`, { name: `Find`, exact: true })
  const panel = code_editor.getByRole(`search`)
  const body = code_editor.locator(`.editor-body`)
  const check_rows = async () => {
    const centers = await panel.evaluate((element) =>
      [
        `input[type="search"], [role="status"], button[aria-label="Previous match"], button[aria-label="Next match"], button[aria-label="Close search"]`,
        `label, button[aria-pressed], button[aria-label="Go to line"]`,
      ].map((selector) =>
        [...element.querySelectorAll(selector)].map((control) => {
          const { top, height } = control.getBoundingClientRect()
          return top + height / 2
        }),
      ),
    )
    expect(centers.map((row) => row.length)).toEqual([5, 4])
    for (const row of centers) expect(Math.max(...row) - Math.min(...row)).toBeLessThan(1)
    expect(Math.min(...centers[1])).toBeGreaterThan(Math.max(...centers[0]))
  }
  await page.mouse.move(0, 0)
  await expect(find_button).toHaveCSS(`opacity`, `0`)
  await expect(code_editor.getByRole(`button`)).toHaveCount(1)
  await expect(find_button.locator(`svg[aria-hidden="true"]`)).toHaveCount(1)
  await expect(find_button).toHaveText(``)
  await expect(body).toHaveJSProperty(`offsetTop`, 0)
  await code_editor.hover()
  await expect(find_button).toHaveCSS(`opacity`, `1`)
  await find_button.click()
  const query = code_editor.getByRole(`searchbox`, { name: `Find` })
  await expect(query).toBeFocused()
  expect((await box_of(query)).width).toBeLessThan(200)
  await check_rows()
  await expect(body).toHaveJSProperty(`offsetTop`, 0)
  await query.press(`Escape`)
  await demo.locator(`[data-load-large]`).focus()
  await page.mouse.move(0, 0)
  await expect(find_button).toHaveCSS(`opacity`, `0`)
  await find_button.focus()
  await expect(find_button).toHaveCSS(`opacity`, `1`)
  await find_button.press(`Enter`)
  await expect(query).toBeFocused()

  await page.setViewportSize({ width: 390, height: 800 })
  await check_rows()
  const [editor_bounds, panel_bounds] = [await box_of(code_editor), await box_of(panel)]
  expect(panel_bounds.x).toBeGreaterThanOrEqual(editor_bounds.x)
  expect(panel_bounds.x + panel_bounds.width).toBeLessThanOrEqual(
    editor_bounds.x + editor_bounds.width,
  )
  await expect(body).toHaveJSProperty(`offsetTop`, 0)
  await panel.getByRole(`button`, { name: `Go to line` }).click()
  const line_input = code_editor.getByRole(`spinbutton`, { name: `Line number` })
  await expect(line_input).toBeFocused()
  await line_input.fill(`2`)
  await line_input.press(`Enter`)
  await expect(code_editor.locator(`.gutter-line.active`)).toHaveText(`2`)
  await expect(panel).toHaveCount(0)
})

test(`CodeEditor search replaces undoably and navigates offscreen document lines`, async ({
  page,
}) => {
  const { demo, code_editor, area: editor } = await open_editor(page)
  const original = await editor.inputValue()
  await editor.focus()
  await page.keyboard.press(`ControlOrMeta+f`)
  const query = code_editor.getByRole(`searchbox`, { name: `Find` })
  await expect(query).toBeFocused()
  await query.fill(`greeting`)
  await expect(code_editor.getByRole(`status`)).toHaveText(`1 of 2`)
  await query.press(`Enter`)
  await expect(code_editor.getByRole(`status`)).toHaveText(`2 of 2`)
  await expect(code_editor.locator(`.editor-search-match.current`)).toHaveText(`greeting`)
  await code_editor.getByRole(`button`, { name: `Replace`, exact: true }).click()
  await code_editor.getByRole(`textbox`, { name: `Replacement` }).fill(`welcome`)
  await code_editor.getByRole(`button`, { name: `Replace all`, exact: true }).click()
  await expect(editor).toHaveValue(original.replaceAll(`greeting`, `welcome`))
  await editor.focus()
  await page.keyboard.press(`ControlOrMeta+z`)
  await expect(editor).toHaveValue(original)

  await demo.locator(`[data-load-large]`).click()
  await query.fill(`line`)
  await expect(code_editor.getByRole(`status`)).toHaveText(
    `1 of 5000+ (first 5000 shown)`,
  )
  await query.fill(`line 99999`)
  await expect(code_editor.getByRole(`status`)).toHaveText(`1 of 1`)
  await expect(code_editor.locator(`.gutter-line.active`)).toHaveText(`99999`)
  expect(await input_line_count(editor)).toBeLessThan(50)
  await query.press(`Escape`)
  await expect(code_editor.getByRole(`search`)).toHaveCount(0)
  await expect(editor).toBeFocused()
  await page.keyboard.press(`ControlOrMeta+g`)
  const line_input = code_editor.getByRole(`spinbutton`, { name: `Line number` })
  await expect(line_input).toBeFocused()
  await line_input.fill(`17`)
  await line_input.press(`Enter`)
  await expect(code_editor.locator(`.gutter-line.active`)).toHaveText(`17`)
  await expect(editor).toBeFocused()
})

test(`CodeEditor focus, alignment, virtualization, and 100k-line editing`, async ({
  page,
}) => {
  const { demo, code_editor, area: editor } = await open_editor(page)
  await editor.focus()

  await page.keyboard.press(`Tab`)
  await expect(editor).toBeFocused()

  await page.keyboard.press(`Escape`)
  await page.keyboard.press(`Tab`)
  await expect(editor).not.toBeFocused()

  const token_layer = code_editor.locator(`.token-layer`)
  const layer_width = () =>
    token_layer.evaluate((node) => Number(node.style.minWidth.replace(`px`, ``)))
  const wide_width = await layer_width()
  expect(wide_width).toBeGreaterThan(0)
  await code_editor.evaluate((node) => (node.style.width = `300px`))
  await expect.poll(layer_width).toBeLessThan(wide_width)

  const scrollport = code_editor.locator(`.content`)
  const scroll_left = () => scrollport.evaluate((node) => node.scrollLeft)
  await replace_text(editor, `a`.repeat(300))
  await page.keyboard.press(`Home`)
  await expect.poll(scroll_left).toBe(0)
  await page.keyboard.press(`End`)
  await expect.poll(scroll_left).toBeGreaterThan(1800)
  await expect
    .poll(() =>
      scrollport.evaluate(
        (node) => node.scrollWidth - node.scrollLeft - node.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(8)
  await page.keyboard.press(`Home`)
  await expect.poll(scroll_left).toBe(0)
  await page.keyboard.insertText(`b`.repeat(100))
  await expect.poll(scroll_left).toBeGreaterThan(400)
  await page.keyboard.press(`Home`)
  await expect.poll(scroll_left).toBe(0)

  await demo.locator(`[data-load-large]`).click()
  await expect(demo.locator(`[data-load-large]`)).toBeEnabled()
  await expect
    .poll(() =>
      editor.evaluate((area: HTMLTextAreaElement) => area.value.endsWith(`line 100000`)),
    )
    .toBe(true)
  expect(await input_line_count(editor)).toBeLessThan(50)
  const visible_row_count = await code_editor.locator(`.token-layer .line`).count()
  expect(visible_row_count).toBeGreaterThan(0)
  expect(visible_row_count).toBeLessThan(50)
  await editor.focus()
  await page.keyboard.press(`Control+End`)
  await expect(code_editor.locator(`.gutter-line`).last()).toHaveText(`100000`)
  const gutter_side_gap_difference = await code_editor
    .locator(`.gutter`)
    .evaluate((gutter) => {
      const widest_number = gutter.querySelector(`.gutter-line:last-child`)
      if (!(widest_number instanceof HTMLElement))
        throw new TypeError(`Expected widest gutter number`)
      const gutter_box = gutter.getBoundingClientRect()
      const number_box = widest_number.getBoundingClientRect()
      const border_right = gutter_box.width - gutter.clientWidth
      const left_gap = number_box.left - gutter_box.left
      const right_gap = gutter_box.right - border_right - number_box.right
      return left_gap - right_gap
    })
  expect(Math.abs(gutter_side_gap_difference)).toBeLessThan(0.5)

  await page.keyboard.type(`!`)
  const ends_with_bang = () =>
    editor.evaluate((area: HTMLTextAreaElement) => area.value.endsWith(`!`))
  await expect.poll(ends_with_bang).toBe(true)
  await page.keyboard.press(`ControlOrMeta+z`)
  await expect.poll(ends_with_bang).toBe(false)
  // Cross multiple input-window boundaries while retaining the caret column.
  for (let count = 0; count < 40; count++) await page.keyboard.press(`ArrowUp`)
  await expect(code_editor.locator(`.gutter-line.active`)).toHaveText(`99960`)
  await page.keyboard.press(`Home`)
  await page.keyboard.type(`viewport!`)
  await expect.poll(() => editor.inputValue()).toContain(`viewport!line 99960`)
  expect(await input_line_count(editor)).toBeLessThan(50)
  await page.keyboard.press(`ControlOrMeta+z`)
  await expect.poll(() => editor.inputValue()).not.toContain(`viewport!`)
})

// Text metrics of the editor's textarea, to lay out a plain one alike for comparison
const text_styles = (area: Locator) =>
  area.evaluate((node: HTMLTextAreaElement) => {
    const style = getComputedStyle(node)
    const names = `font-family font-size line-height tab-size padding direction`.split(
      ` `,
    )
    const copied = names.map((name) => `${name}:${style.getPropertyValue(name)}`)
    return `${copied.join(`;`)};width:${node.clientWidth}px;height:200px;border:0;box-sizing:border-box`
  })

test(`CodeEditor vertical navigation matches native grapheme layout`, async ({
  page,
}) => {
  const texts = [
    `a\u0301a\u0301a\u0301\n123456`,
    `👩‍💻👩‍💻\n123456`,
    `123\na\u0301a\u0301a\u0301`,
    `12\n👩‍💻x`,
    `a\u0301\t\n123456`,
  ]
  const { area } = await open_editor(page)
  // where ArrowDown leads from the end of the first line
  const carets_below = async (textarea: Locator) => {
    const carets: [string, number][] = []
    for (const text of texts) {
      await replace_text(textarea, text)
      await place_caret(textarea, text.indexOf(`\n`))
      await page.keyboard.press(`ArrowDown`)
      carets.push([text, await caret(textarea)])
    }
    return carets
  }
  const actual = await carets_below(area)
  const style = await text_styles(area)
  await page.setContent(`<textarea></textarea>`)
  const native = page.locator(`textarea`)
  await native.evaluate((node, css) => (node.style.cssText = css), style)
  expect(actual).toEqual(await carets_below(native))
})

test(`CodeEditor mouse selection keeps its anchor while scrolling beyond the input window`, async ({
  page,
}) => {
  const { demo, code_editor, area } = await open_editor(page)
  await demo.locator(`[data-load-large]`).click()
  await expect.poll(() => area.inputValue()).toContain(`line 100000`)
  await area.focus()
  await page.keyboard.press(`Control+Home`)
  const port = code_editor.locator(`.content`)
  await port.scrollIntoViewIfNeeded()
  const box = await box_of(port)
  await page.mouse.move(box.x + 12, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + 50, box.y + box.height - 10, { steps: 10 })
  const anchor = await caret(area)
  const selected_end = await selection_end(area)
  expect(selected_end).toBeGreaterThan(anchor)
  await page.mouse.move(box.x + 50, box.y + box.height + 50, { steps: 10 })
  await expect.poll(() => port.evaluate((node) => node.scrollTop)).toBeGreaterThan(500)
  await page.mouse.up()
  expect(
    await area.evaluate(
      (node: HTMLTextAreaElement) => Number(node.dataset.inputFrom) + node.selectionStart,
    ),
  ).toBe(anchor)
  expect(await selection_end(area)).toBeGreaterThan(selected_end)
  await page.keyboard.press(`Control+Home`)
  await area.dblclick({ position: { x: 20, y: 10 } })
  expect(
    await area.evaluate((node: HTMLTextAreaElement) =>
      node.value.slice(node.selectionStart, node.selectionEnd),
    ),
  ).toBe(`line`)
})

test(`CodeEditor uses native bidi caret geometry`, async ({ page, browserName }) => {
  const { code_editor, area } = await open_editor(page)
  const cases = [
    [`ab אבג cd`, `ltr`],
    [`ab العربية cd`, `ltr`],
    [`ab אב العربية cd`, `ltr`],
    [`אבג ab דהו`, `rtl`],
  ]
  // carets at clicks along the first line, then below an interior caret, which needs the
  // whole source line's bidi/shaping context
  const carets_in = async (textarea: Locator, text: string, direction: string) => {
    await replace_text(textarea, `${text}\n12345678901234567890`)
    await page.keyboard.press(`Control+Home`)
    const width = await textarea.evaluate((node) => node.clientWidth)
    const carets: number[] = []
    for (const offset of [12, 20, 28, 36, 44, 52, 60, 68, 76]) {
      const x = direction === `rtl` ? width - offset : offset
      await textarea.click({ position: { x, y: 10 } })
      carets.push(await caret(textarea))
    }
    // at 4 WebKit and at 5 Chromium on Linux land one or two digits off their own textarea
    await place_caret(textarea, browserName === `webkit` ? 5 : 4)
    await page.keyboard.press(`ArrowDown`)
    return { text, carets, below: await caret(textarea) }
  }
  const actual = []
  const native_styles: string[] = []
  for (const [text, direction] of cases) {
    await code_editor.evaluate((node, dir) => node.setAttribute(`dir`, dir), direction)
    actual.push(await carets_in(area, text, direction))
    native_styles.push(await text_styles(area))
  }
  await page.setContent(`<textarea spellcheck="false" wrap="off"></textarea>`)
  const native = page.locator(`textarea`)
  for (const [idx, [text, direction]] of cases.entries()) {
    await native.evaluate(
      (node, style) => (node.style.cssText = style),
      native_styles[idx],
    )
    expect(actual[idx]).toEqual(await carets_in(native, text, direction))
  }
})

// The font chain resolves on the editor, not on :root, so a token set on any wrapper (a themed
// panel, not just the page root) reaches it, and --editor-font still overrides both
test(`CodeEditor takes --code-font/--font-mono from its wrapper and --editor-font over them`, async ({
  page,
}) => {
  const { demo, area } = await open_editor(page)
  const font_with = (vars: Record<string, string>) =>
    demo
      .evaluate((el: HTMLElement, entries) => {
        for (const name of [`--font-mono`, `--code-font`, `--editor-font`])
          el.style.removeProperty(name)
        for (const [name, value] of entries) el.style.setProperty(name, value)
      }, Object.entries(vars))
      .then(() => area.evaluate((node) => getComputedStyle(node).fontFamily))
  expect(await font_with({ '--font-mono': `Courier` })).toBe(`Courier`)
  expect(await font_with({ '--font-mono': `Courier`, '--code-font': `Monaco` })).toBe(
    `Monaco`,
  )
  expect(await font_with({ '--code-font': `Monaco`, '--editor-font': `Menlo` })).toBe(
    `Menlo`,
  )
})
