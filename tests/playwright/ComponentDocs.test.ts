import { expect, test, type Locator } from '@playwright/test'
import { goto } from './helpers'

const width_of = (locator: Locator) =>
  locator.evaluate((element) => element.getBoundingClientRect().width)

test(`ColorInput examples preserve hex drafts and restore transparent colors`, async ({
  page,
}) => {
  await goto(page, `/color-input`, { waitUntil: `networkidle` })
  const heading = page.getByRole(`heading`, { name: `ColorInput`, exact: true })
  await expect(heading).toHaveAttribute(`id`, `colorinput`)
  await expect(heading.locator(`svg.heading-icon`)).toHaveAttribute(`aria-hidden`, `true`)
  const basic = page.locator(`#color-input-basic`)
  const hex = basic.getByRole(`textbox`, { name: `Hex color` })
  await hex.fill(``)
  const empty_width = await width_of(hex)
  await hex.pressSequentially(`#abcdef`)
  await expect(hex).toHaveValue(`#abcdef`)
  expect(await width_of(hex)).toBeGreaterThan(empty_width)
  await expect(basic.locator(`> p`)).toHaveText(`Selected color: #abcdef`)
  await hex.fill(`#wrong`)
  await expect(hex).toHaveAttribute(`aria-invalid`, `true`)
  await hex.press(`Escape`)
  await expect(hex).toHaveValue(`#abcdef`)

  const transparent = page.locator(`#color-input-alpha`)
  const alpha_hex = transparent.getByRole(`textbox`, { name: `Hex color` })
  const opacity = transparent.getByRole(`spinbutton`, { name: `Opacity`, exact: true })
  await expect(opacity).toHaveValue(`50`)
  const opacity_width = await width_of(opacity)
  const opacity_font_size = await opacity.evaluate((input) =>
    Number(getComputedStyle(input).fontSize.replace(`px`, ``)),
  )
  expect(opacity_width, `Two digits and padding should fit within 2em`).toBeLessThan(
    2 * opacity_font_size,
  )
  await opacity.fill(`0`)
  expect(await width_of(opacity)).toBeLessThan(opacity_width)
  await expect(alpha_hex).toHaveValue(`#e76f5100`)
  await opacity.fill(`100`)
  expect(await width_of(opacity)).toBeGreaterThan(opacity_width)
  await expect(alpha_hex).toHaveValue(`#e76f51ff`)
  await opacity.press(`ArrowDown`)
  await expect(opacity).toHaveValue(`99`)
  await expect(alpha_hex).toHaveValue(`#e76f51fc`)
  await opacity.fill(`101`)
  await expect(opacity).toHaveAttribute(`aria-invalid`, `true`)
  await expect(opacity).toHaveAccessibleDescription(
    `Enter a whole percentage from 0 to 100`,
  )
  await opacity.press(`Tab`)
  await expect(opacity).toHaveValue(`99`)
  await expect(opacity).not.toHaveAttribute(`aria-invalid`)
  await expect(opacity).toHaveAccessibleDescription(``)
  await opacity.fill(``)
  await opacity.press(`Escape`)
  await expect(opacity).toHaveValue(`99`)

  const deferred = page.locator(`#color-input-commit`)
  await deferred.getByRole(`textbox`, { name: `Hex color` }).fill(`#123456`)
  await expect(deferred.locator(`> p`)).toContainText(`updates: 0`)
  await deferred.getByRole(`textbox`, { name: `Hex color` }).press(`Enter`)
  await expect(deferred.locator(`> p`)).toHaveText(`Committed: #123456 · updates: 1`)
})

test(`TreeView examples select nodes and ranges, and retry failed lazy branches`, async ({
  page,
}) => {
  await goto(page, `/tree-view`, { waitUntil: `networkidle` })
  const heading = page.getByRole(`heading`, { name: `TreeView`, exact: true })
  await expect(heading).toHaveAttribute(`id`, `treeview`)
  await expect(heading.locator(`svg.heading-icon`)).toHaveAttribute(`aria-hidden`, `true`)
  const tree_item = (scope: Locator, name: string) =>
    scope.getByRole(`treeitem`, { name, exact: true })
  const basic = page.locator(`#tree-view-basic`)
  await tree_item(basic, `README.md`).focus()
  await page.keyboard.press(`Enter`)
  await expect(basic.locator(`> p`)).toHaveText(`Selected: readme`)

  const multiple = page.locator(`#tree-view-multiple`)
  const selection = multiple.locator(`> p`)
  const clear = multiple.getByRole(`button`, { name: `Clear selection` })
  const app = tree_item(multiple, `App.svelte`)
  const theme = tree_item(multiple, `theme.css`)
  await app.focus()
  await theme.click({ modifiers: [`Shift`] })
  await expect(selection).toHaveText(`Selected: app, theme`)
  const source = tree_item(multiple, `src`)
  await source.focus()
  for (const expanded of [false, true]) {
    await source.press(`Enter`)
    await expect(source).toHaveAttribute(`aria-expanded`, String(expanded))
    await expect(source).toBeFocused()
    await expect(multiple.getByRole(`treeitem`)).toHaveCount(expanded ? 5 : 2)
    await expect(selection).toHaveText(`Selected: app, theme`)
  }
  await clear.click()
  await app.click()
  await theme.click({ modifiers: [`ControlOrMeta`] })
  await expect(selection).toHaveText(`Selected: app, theme`)
  await app.click({ modifiers: [`ControlOrMeta`] })
  await tree_item(multiple, `README.md`).click({ modifiers: [`Shift`] })
  await expect(selection).toHaveText(`Selected: app, theme, readme`)
  await expect(tree_item(multiple, `config.ts`)).toHaveAttribute(`aria-disabled`, `true`)
  await clear.click()
  await expect(selection).toHaveText(`Selected: None`)
  await app.focus()
  await page.keyboard.press(`Shift+ArrowDown`)
  await page.keyboard.press(`Shift+ArrowDown`)
  await expect(selection).toHaveText(`Selected: app, theme`)

  const lazy = page.locator(`#tree-view-loading`)
  await lazy.getByRole(`button`, { name: `Expand Remote files` }).click()
  await expect(lazy.getByRole(`status`)).toContainText(`Example source is unavailable`)
  await expect(lazy.getByRole(`treeitem`)).toHaveAttribute(`aria-busy`, `false`)
  await lazy.getByRole(`checkbox`).uncheck()
  await lazy.getByRole(`button`, { name: `Expand Remote files` }).click()
  await expect(tree_item(lazy, `report.json`)).toBeVisible()
  await expect(lazy.getByRole(`status`)).toBeEmpty()
})

test(`JsonTree example applies leaf edits and restores the comparison snapshot`, async ({
  page,
}) => {
  await goto(page, `/json-tree`, { waitUntil: `networkidle` })
  const demo = page.locator(`#json-tree-edit`)
  await demo.locator(`.json-value.string`).dblclick()
  await demo.locator(`.edit-input`).fill(`Updated experiment`)
  await demo.locator(`.edit-input`).press(`Enter`)
  await expect(demo.locator(`.json-value.string`)).toHaveText(`"Updated experiment"`)
  await demo.getByRole(`button`, { name: `Reset edits` }).click()
  await expect(demo.locator(`.json-value.string`)).toHaveText(`"Experiment"`)
})

test(`FileInput example reports parse errors then displays and removes valid JSON`, async ({
  page,
}) => {
  await goto(page, `/file-input`, { waitUntil: `networkidle` })
  const demo = page.locator(`#file-input-json`)
  const input = demo.getByLabel(`Choose a JSON file`)
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await width_of(input)).toBeLessThanOrEqual(await width_of(input.locator(`..`)))
  }
  await input.setInputFiles({
    name: `invalid.json`,
    mimeType: `application/json`,
    buffer: Buffer.from(`{`),
  })
  await expect(demo.getByRole(`button`, { name: `Retry` })).toBeVisible()
  await expect(demo.locator(`.json-tree`)).toHaveCount(0)
  await input.setInputFiles({
    name: `valid.json`,
    mimeType: `application/json`,
    buffer: Buffer.from(`{"answer":42}`),
  })
  await expect(demo.locator(`.json-value.number`)).toHaveText(`42`)
  await expect(demo.getByRole(`button`, { name: `Retry` })).toHaveCount(0)
  await demo.getByRole(`button`, { name: `Remove valid.json` }).click()
  await expect(demo.locator(`.json-tree`)).toHaveCount(0)
  await expect(demo.locator(`> p`)).toHaveText(`No JSON preview available.`)
})

test(`ExportDestination example downloads by default and asks per file with Save As`, async ({
  page,
}) => {
  // a stand-in for the native dialog, recording its options and the bytes written
  await page.addInitScript(() => {
    const record = { options: [] as unknown[], written: `` }
    Object.assign(globalThis, {
      save_picker_record: record,
      showSaveFilePicker: async (options: unknown) => {
        record.options.push(options)
        return {
          createWritable: async () =>
            new WritableStream<Uint8Array>({
              write(chunk) {
                record.written += new TextDecoder().decode(chunk)
              },
            }),
        }
      },
    })
  })
  await goto(page, `/file-input`, { waitUntil: `networkidle` })
  const demo = page.locator(`#export-destination`)
  const destination = (name: string) => demo.getByRole(`radio`, { name, exact: true })
  await expect(destination(`Downloads`)).toBeChecked()
  const save = demo.getByRole(`button`, { name: `Save as .txt` })
  const [download] = await Promise.all([page.waitForEvent(`download`), save.click()])
  expect(download.suggestedFilename()).toBe(`notes.txt`)
  await destination(`Ask each time`).check()
  await save.click()
  await expect
    .poll(() => page.evaluate(() => Reflect.get(globalThis, `save_picker_record`)))
    .toEqual({
      options: [
        {
          id: `file-export`,
          suggestedName: `notes.txt`,
          types: [{ accept: { 'text/plain': [`.txt`] } }],
        },
      ],
      written: `Hello`,
    })
  await expect(destination(`Ask each time`)).toBeChecked()
  await destination(`Downloads`).check()
  await expect(destination(`Downloads`)).toBeChecked()
  // the radios sit in a group named by its legend
  await expect(demo.getByRole(`group`, { name: `Save to` })).toBeVisible()
})

test(`ExportPanel examples narrow formats, hand files to on_export and save custom formats`, async ({
  page,
}) => {
  await goto(page, `/export-panel`, { waitUntil: `networkidle` })
  const intercept = page.locator(`#export-panel-intercept`)
  const download_btn = (name: string) =>
    intercept.getByRole(`button`, { name: `Download ${name}`, exact: true })
  for (const name of [`SVG`, `PNG`, `CSV`]) await expect(download_btn(name)).toBeVisible()
  for (const name of [`WebP`, `JPEG`]) await expect(download_btn(name)).toHaveCount(0)
  let n_downloads = 0
  page.on(`download`, () => n_downloads++)
  await download_btn(`SVG`).click()
  await expect(intercept.locator(`ol > li`)).toHaveText([
    /^svg: build-128-main\.svg, \d{3,} bytes$/u,
  ])
  await download_btn(`CSV`).click()
  await expect(intercept.locator(`ol > li`).first()).toHaveText(
    `csv: build-128-main.csv, 20 bytes`,
  )
  expect(n_downloads).toBe(0) // on_export took both files

  const custom = page.locator(`#export-panel-custom`)
  // an unavailable item explains itself in its tooltip, taking no room in the panel
  const unavailable = custom.locator(`.export-item[title="needs a due date"]`)
  await expect(unavailable).toBeVisible()
  const reason = unavailable.getByText(`needs a due date`, { exact: true })
  expect((await reason.boundingBox())?.width).toBe(1)
  // a hint is a compact tooltip that wraps its text instead of scrolling sideways
  await custom.getByText(`Markdown`, { exact: true }).hover()
  const hint = custom.locator(`.popover.hint`)
  await expect(hint).toHaveCSS(`white-space`, `normal`)
  expect(await hint.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  const hint_box = await hint.boundingBox()
  expect(hint_box?.width).toBeLessThan(370) // 22rem, plus padding and border
  // and is no wider than its longest line: no blank strip after the wrapped text
  const text_width = await hint.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return range.getBoundingClientRect().width
  })
  await expect(hint).toHaveCSS(`width`, `${Math.ceil(text_width)}px`)
  expect(hint_box?.height).toBeGreaterThan(30) // two lines of text
  expect(hint_box?.height).toBeLessThan(50) // with little padding around them
  const [download] = await Promise.all([
    page.waitForEvent(`download`),
    custom.getByRole(`button`, { name: `Download Markdown`, exact: true }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`tasks.md`)

  // short sections share a row, their rules joined, until the panel is too narrow for both
  const sections = custom.locator(`.export-sections`)
  const section_boxes = () =>
    sections.locator(`> section`).evaluateAll((nodes) =>
      nodes.map((node) => {
        const { top, left, right } = node.getBoundingClientRect()
        return { top, left, right }
      }),
    )
  const [data, checklist] = await section_boxes()
  expect([checklist.top, checklist.left]).toEqual([data.top, data.right])
  await sections.evaluate((node: HTMLElement) => (node.style.width = `120px`))
  const [narrow_data, narrow_checklist] = await section_boxes()
  expect(narrow_checklist.top).toBeGreaterThan(narrow_data.top + 20)
})

test(`SplitPane example sizes panes and restores keyboard collapse`, async ({ page }) => {
  await goto(page, `/split-pane`, { waitUntil: `networkidle` })
  const demo = page.locator(`#split-pane-basic`)
  const divider = demo.getByRole(`separator`)
  const first_pane = demo.locator(`section`).first()
  await divider.focus()
  await page.keyboard.press(`ArrowRight`)
  await expect(demo.locator(`> p`)).toHaveText(`Sidebar: 45%`)
  const expanded_width = await width_of(first_pane)
  expect(expanded_width).toBeGreaterThan(0)
  await page.keyboard.press(`Enter`)
  await expect(first_pane).toHaveCSS(`width`, `0px`)
  await page.keyboard.press(`Enter`)
  expect(await width_of(first_pane)).toBe(expanded_width)
})

test(`VirtualList example jumps without mounting every row and resets filtered scrolling`, async ({
  page,
}) => {
  await goto(page, `/virtual-list`, { waitUntil: `networkidle` })
  const demo = page.locator(`#virtual-list-filter`)
  const list = demo.locator(`.virtual-list`)
  const rows = list.locator(`[data-index]`)
  await expect(rows.first()).toHaveText(`Record 1`)
  expect(await rows.count()).toBeLessThan(30)
  await demo.getByRole(`button`, { name: `Jump to last result` }).click()
  await expect(rows.last()).toHaveText(`Record 10000`)
  await demo.getByRole(`textbox`).fill(`9999`)
  await expect(rows).toHaveCount(1)
  await expect(rows).toHaveText(`Record 9999`)
  await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(0)
  await demo.getByRole(`textbox`).fill(`missing`)
  await expect(demo.getByRole(`status`)).toHaveText(`No records match your filter.`)
  await expect(demo.getByRole(`button`, { name: `Jump to last result` })).toBeDisabled()
})
