import { expect, test, type Locator, type Page } from '@playwright/test'
import { box_of, boxes_of, goto } from './helpers.ts'

const width_of = async (locator: Locator) => (await box_of(locator)).width
// each component page's title carries its icon and a stable anchor
const expect_titled = async (page: Page, name: string) => {
  const heading = page.getByRole(`heading`, { name, exact: true })
  await expect(heading).toHaveAttribute(`id`, name.toLowerCase())
  await expect(heading.locator(`svg.heading-icon`)).toHaveAttribute(`aria-hidden`, `true`)
}

// A clicked reset button puts back every field's default only after all reset listeners ran (unlike
// form.reset()), so controls whose values don't follow the form must keep defaults up to date
for (const [url, selector] of [
  [`/persistent`, `input.form-control`], // MultiSelect's submitted value
  [`/color-input`, `input`],
  [`/range-slider`, `input[type='number']`],
  [`/sequence-controls`, `input`],
  [`/settings`, `label:has([type='number'] + [type='range']) input`], // NumberRangeInput
])
  test(`fields of ${url} keep their values when a form around them resets`, async ({
    page,
  }) => {
    await goto(page, url)
    const fields = page.locator(`main ${selector}`)
    const values = () =>
      fields.evaluateAll((inputs: HTMLInputElement[]) => inputs.map(({ value }) => value))
    await page.evaluate(() => {
      const main = document.querySelector(`main`)
      const form = document.createElement(`form`)
      form.innerHTML = `<button type="reset" style="position: fixed; inset: 0 auto auto 0; z-index: 9999">Reset all</button>`
      main?.before(form)
      if (main) form.append(main)
    })
    const before = await values()
    expect(before.join(``)).not.toBe(``)
    await page.getByRole(`button`, { name: `Reset all` }).click()
    expect(await values()).toEqual(before)
  })

test(`ColorInput fields size to their text and write through to the bound color`, async ({
  page,
}) => {
  await goto(page, `/color-input`)
  await expect_titled(page, `ColorInput`)
  const basic = page.locator(`#color-input-basic`)
  const hex = basic.getByRole(`textbox`, { name: `Hex color` })
  await hex.fill(``)
  const empty_width = await width_of(hex)
  await hex.pressSequentially(`#abcdef`)
  await expect(hex).toHaveValue(`#abcdef`)
  expect(await width_of(hex)).toBeGreaterThan(empty_width)
  await expect(basic.locator(`> p`)).toHaveText(`Selected color: #abcdef`)

  const transparent = page.locator(`#color-input-alpha`)
  const alpha_hex = transparent.getByRole(`textbox`, { name: `Hex color` })
  const opacity = transparent.getByRole(`spinbutton`, { name: `Opacity`, exact: true })
  await expect(opacity).toHaveValue(`38`)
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

  const deferred = page.locator(`#color-input-commit`)
  await deferred.getByRole(`textbox`, { name: `Hex color` }).fill(`#123456`)
  await expect(deferred.locator(`> p`)).toContainText(`updates: 0`)
  await deferred.getByRole(`textbox`, { name: `Hex color` }).press(`Enter`)
  await expect(deferred.locator(`> p`)).toHaveText(`Committed: #123456 · updates: 1`)
})

test(`TreeView examples select nodes and ranges, and retry failed lazy branches`, async ({
  page,
}) => {
  await goto(page, `/tree-view`)
  await expect_titled(page, `TreeView`)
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
  await clear.click()
  await expect(selection).toHaveText(`Selected: None`)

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
  await goto(page, `/json-tree`)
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
  await goto(page, `/file-input`)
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

test(`ExportDestination example saves to the browser's downloads by default`, async ({
  page,
}) => {
  await goto(page, `/file-input`)
  const demo = page.locator(`#export-destination`)
  // the radios sit in a group named by its legend. Safari can't save elsewhere, so has none.
  const group = demo.getByRole(`group`, { name: `Save to` })
  if (await page.evaluate(() => `showSaveFilePicker` in window))
    await expect(
      group.getByRole(`radio`, { name: `Downloads`, exact: true }),
    ).toBeChecked()
  else await expect(group).toHaveCount(0)
  const [download] = await Promise.all([
    page.waitForEvent(`download`),
    demo.getByRole(`button`, { name: `Save as .txt` }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`notes.txt`)
})

test(`ExportPanel examples narrow formats, hand files to on_export and save custom formats`, async ({
  page,
}) => {
  await goto(page, `/export-panel`)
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
  expect(await width_of(reason)).toBe(1)
  // a hint is a compact tooltip that wraps its text instead of scrolling sideways
  await custom.getByText(`Markdown`, { exact: true }).hover()
  const hint = custom.locator(`.popover.hint`)
  await expect(hint).toHaveCSS(`white-space`, `normal`)
  expect(await hint.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  const hint_box = await box_of(hint)
  expect(hint_box.width).toBeLessThan(370) // 22rem, plus padding and border
  // and is no wider than its longest line: no blank strip after the wrapped text
  const text_width = await hint.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return range.getBoundingClientRect().width
  })
  await expect(hint).toHaveCSS(`width`, `${Math.ceil(text_width)}px`)
  expect(hint_box.height).toBeGreaterThan(30) // two lines of text
  expect(hint_box.height).toBeLessThan(50) // with little padding around them
  const [download] = await Promise.all([
    page.waitForEvent(`download`),
    custom.getByRole(`button`, { name: `Download Markdown`, exact: true }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`tasks.md`)

  // short sections share a row, their rules joined, until the panel is too narrow for both
  const sections = custom.locator(`.export-sections`)
  const section_boxes = () => boxes_of(sections.locator(`> section`))
  const [data, checklist] = await section_boxes()
  expect([checklist.top, checklist.left]).toEqual([data.top, data.right])
  await sections.evaluate((node: HTMLElement) => (node.style.width = `120px`))
  const [narrow_data, narrow_checklist] = await section_boxes()
  expect(narrow_checklist.top).toBeGreaterThan(narrow_data.top + 20)
})

test(`SplitPane example sizes panes and restores keyboard collapse`, async ({ page }) => {
  await goto(page, `/split-pane`)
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
  await goto(page, `/virtual-list`)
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
