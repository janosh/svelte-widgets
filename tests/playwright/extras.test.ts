import { expect, test } from '@playwright/test'
import { box_of, goto } from './helpers.ts'

test.beforeEach(({ page }) => goto(page, `/extras`))

// CopyButton is white-space: nowrap and ActionButton is width: fit-content, so a card
// holding a long CamelCase icon name used to outgrow its track and paint over its neighbor.
test(`icon catalog cards fit their grid track, and copy feedback covers the icon name`, async ({
  page,
}) => {
  const demo = page.locator(`#icon-demo`)
  const search = demo.getByRole(`searchbox`)
  const card = demo.getByRole(`button`).first()
  // the search filters asynchronously, so measure only once the card shows a searched icon
  await search.fill(`chart`) // ChartBellCurveCumulative et al
  await expect(card.locator(`code`)).toContainText(/chart/iu)

  const layout = await demo.locator(`div:has(> button)`).evaluate((grid) => {
    const grid_right = grid.getBoundingClientRect().right
    const cards = Array.from(grid.children, (element) => {
      const box = element.getBoundingClientRect()
      const label = element.querySelector(`code`)
      const label_right = label?.getBoundingClientRect().right ?? 0
      return { name: label?.textContent ?? ``, box, label_right }
    })
    const names = (spills: (entry: (typeof cards)[number]) => boolean) =>
      cards.filter(spills).map(({ name }) => name)
    return {
      spilling_grid: names(({ box }) => box.right > grid_right + 0.5),
      spilling_card: names(({ box, label_right }) => label_right > box.right + 0.5),
      // fit-content would size each card to its name
      distinct_widths: new Set(cards.map(({ box }) => Math.round(box.width))).size,
    }
  })
  expect(layout).toEqual({ spilling_grid: [], spilling_card: [], distinct_widths: 1 })

  await search.fill(`ChartBellCurveCumulative`)
  await expect(card.locator(`code`)).toContainText(`ChartBellCurveCumulative`)
  // the width sizer only overlays the label while the button keeps ActionButton's grid
  await expect(card).toHaveCSS(`display`, `grid`)
  const label_width = async () => (await box_of(card.locator(`code`))).width
  const before = await label_width()
  expect(before).toBeGreaterThan(0)
  await card.click()
  await expect(card.locator(`small`)).toBeVisible()
  expect(await label_width()).toBe(before)
})

// The checked knob must travel exactly to the track's inner edge whatever the size vars,
// which the old height-based offset only did for the default proportions.
test(`a checked Toggle's knob travels to the track's inner edge`, async ({ page }) => {
  const label = page.locator(`label:has(> input[type="checkbox"] + span)`).first()
  for (const size_var of [
    ``, // the default proportions
    `--toggle-knob-padding: 0.2em`,
    `--toggle-knob-height: 2em`,
    `--toggle-knob-after-width: 1em`,
  ]) {
    const { travel, expected } = await label.evaluate((node: HTMLElement, css_var) => {
      const input = node.querySelector(`input`)
      const span = node.querySelector(`span`)
      if (!input || !span) throw new Error(`Toggle markup not found`)
      node.style.cssText = `--toggle-knob-transition: none; --toggle-knob-after-transition: none; ${css_var}`
      input.checked = true
      const track = getComputedStyle(span)
      const knob = getComputedStyle(span, `::after`)
      const px = (value: string) => Number(value.replace(/px$/u, ``))
      const padding = px(track.paddingLeft) + px(track.paddingRight)
      return {
        travel: new DOMMatrix(knob.transform).m41,
        expected: span.clientWidth - padding - px(knob.width),
      }
    }, size_var)
    expect(travel, size_var || `defaults`).toBeCloseTo(expected, 1)
  }
})

// light-dark() tokens and system colors resolve against the panel's own scheme,
// not the page root's, and re-resolve when the panel's inline color-scheme flips
test(`theme-core demo resolves light-dark() and system colors against the element's scheme`, async ({
  page,
}) => {
  const panel = page.getByTestId(`theme-core-panel`)
  await expect(panel).toHaveText(
    /dark: true, --swatch resolves to rgb\(51, 221, 51\), Canvas to rgb\((?<gray>\d\d), \k<gray>, \k<gray>\)/,
  )
  await page
    .locator(`#theme-core-demo`)
    .getByRole(`button`, { name: `Flip panel to light` })
    .click()
  await expect(panel).toHaveText(
    /dark: false, --swatch resolves to rgb\(221, 51, 51\), Canvas to rgb\(255, 255, 255\)/,
  )
})

test(`LazyMount demos mount once scrolled near, PropsTable lists extracted props`, async ({
  page,
}) => {
  const lazy = page.locator(`#lazy-mount-demo`)
  await lazy.scrollIntoViewIfNeeded()
  // exact: the demo's shown source holds the same words, in tags or backticks
  for (const text of [`Mounted once scrolled near`, `Imported once scrolled near`])
    await expect(lazy.getByText(text, { exact: true })).toBeVisible()
  // the held min-height is dropped once the content has laid out
  for (const region of await lazy.locator(`.lazy-mount`).all())
    await expect(region).not.toHaveAttribute(`style`, /min-height/)

  const table = page.locator(`#props-table-demo details.props-table`)
  await table.locator(`summary`).click()
  const row = (prop: string) => table.locator(`tbody tr`).filter({ hasText: prop })
  await expect(row(`tick_count`)).toContainText(`Must be an integer >= 2`)
  await expect(row(`tick_position`)).toContainText(`'below'`)
  await expect(table).toContainText(`Also takes any <div> attribute`)
  // columns hug their longest entry, leaving the rest of the width to the descriptions
  const slack = await table.locator(`tbody`).evaluate((tbody) =>
    [2, 3, 4].map((column) => {
      const [cell] = tbody.querySelectorAll<HTMLElement>(`td:nth-child(${column})`)
      const { paddingLeft, paddingRight, borderLeftWidth } = getComputedStyle(cell)
      const spacing = [paddingLeft, paddingRight, borderLeftWidth].map(parseFloat)
      const entries = tbody.querySelectorAll(`td:nth-child(${column}) > *`)
      const widest = Math.max(
        ...[...entries].map((el) => el.getBoundingClientRect().width),
      )
      return cell.offsetWidth - widest - spacing.reduce((sum, width) => sum + width, 0)
    }),
  )
  for (const gap of slack) expect(Math.abs(gap)).toBeLessThan(20) // a header may be wider
})
