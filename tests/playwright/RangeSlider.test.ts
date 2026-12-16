import { expect, test, type Locator, type Page } from '@playwright/test'
import { box_of, boxes_of, center_of, mouse_drag, touch_drag, goto } from './helpers'

const tick_layout = (group: Locator) => boxes_of(group.locator(`.rail, .limit`))
const slider_group = (page: Page, name: string) => {
  const group = page.getByRole(`group`, { name, exact: true })
  const sliders = group.getByRole(`slider`)
  return {
    group,
    rail: group.locator(`.rail`),
    lower: sliders.nth(0),
    upper: sliders.nth(1),
  }
}
const has_no_horizontal_overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
const drag_to = async (page: Page, thumb: Locator, destination: number) => {
  await thumb.scrollIntoViewIfNeeded()
  const center = await center_of(thumb)
  await mouse_drag(page, center, [destination - center.x, 0], 8)
}

test.beforeEach(({ page }) => goto(page, `/range-slider`))

test(`mouse dragging captures outside the rail, commits once, and keeps handles ordered`, async ({
  page,
}) => {
  const { group, lower, upper, ...track } = slider_group(page, `Nightly budget`)
  const rail = await box_of(track.rail)
  const commits = page.locator(`.commit-count`)
  await expect(commits).toHaveText(`0 commits`)
  const handle = await center_of(lower)
  await page.mouse.move(handle.x, handle.y)
  await page.mouse.down()
  await page.mouse.move(rail.x + rail.width * 0.4, handle.y)
  await expect(lower).toHaveAttribute(`aria-valuenow`, `200`)
  await expect(commits).toHaveText(`0 commits`)
  await page.mouse.move(rail.x + rail.width + 150, handle.y + 80)
  await expect(lower).toHaveAttribute(`aria-valuenow`, `360`)
  await page.mouse.up()
  await expect(commits).toHaveText(`1 commits`)
  await expect(upper).toHaveAttribute(`aria-valuemin`, `360`)
  await expect(group.getByRole(`spinbutton`).nth(0)).toHaveValue(`360`)
})

test(`logarithmic tick labels never overlap`, async ({ page }) => {
  const { group } = slider_group(page, `Pressure window`)
  const labels = group.locator(`.limit, .ticks span`)
  await expect(labels).toHaveText([`10⁻¹⁰ bar`, `10⁻⁶ bar`, `10⁻² bar`, `10² bar`])
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    const boxes = await labels.evaluateAll((elements) =>
      elements.map((element) => {
        // Interior label spans have zero width; measure their rendered text.
        const range = document.createRange()
        range.selectNodeContents(element)
        const { left, right } = range.getBoundingClientRect()
        return { left, right }
      }),
    )
    for (const [idx, box] of boxes.slice(1).entries()) {
      expect(box.left).toBeGreaterThan(boxes[idx].right)
    }
  }
})

// Playwright has no test.each API.
// eslint-disable-next-line vitest/prefer-each
for (const viewport_width of [390, 1280]) {
  test(`tick layouts reserve label space and preserve pointer mapping at ${viewport_width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport_width, height: 900 })
    const { group, lower, ...track } = slider_group(page, `Nightly budget`)
    const check_ticks = async (direction: string) => {
      for (const count of [3, 5]) {
        await page.getByLabel(`Tick count`, { exact: true }).selectOption(String(count))
        const interior = group.locator(`.ticks span`)
        await expect(interior).toHaveText(
          count === 3 ? [`$250`] : [`$125`, `$250`, `$375`],
        )
        const [rail, ...ticks] = await boxes_of(group.locator(`.rail, .ticks span`))
        for (const [idx, tick] of ticks.entries()) {
          const fraction = (idx + 1) / (count - 1)
          const position = direction === `rtl` ? 1 - fraction : fraction
          // One CSS pixel accommodates fractional layout positions.
          expect(Math.abs(tick.x - (rail.x + rail.width * position))).toBeLessThan(1)
          expect(tick.y - rail.y).toBe(30)
        }
      }
      await page.getByLabel(`Tick count`, { exact: true }).selectOption(`2`)
      await expect(group.locator(`.ticks`)).toHaveCount(0)
    }
    const [below_tick, below_rail] = await tick_layout(group)
    // Glyphs retain their font inset, so the line box can start just above the knob's bottom.
    expect(below_tick.y - (below_rail.y + 32)).toBe(-2)
    await check_ticks(`ltr`)
    await page.getByLabel(`Place ticks at the sides`).check()
    for (const direction of [`ltr`, `rtl`]) {
      await group.evaluate((element, dir) => element.setAttribute(`dir`, dir), direction)
      await lower.press(`Home`)
      const [min_tick, rail, max_tick] = await tick_layout(group)
      const [left_tick, right_tick] =
        direction === `ltr` ? [min_tick, max_tick] : [max_tick, min_tick]
      expect(rail.width).toBeLessThan(below_rail.width)
      // Leave 2px between each label and a 20px knob at the endpoint.
      expect(rail.x - (left_tick.x + left_tick.width)).toBe(12)
      expect(right_tick.x - (rail.x + rail.width)).toBe(12)
      // Allow one CSS pixel for fractional line-box layout.
      expect(Math.abs(min_tick.y + min_tick.height / 2 - (rail.y + 22))).toBeLessThan(1)
      await track.rail.click({
        position: { x: rail.width * (direction === `ltr` ? 0.2 : 0.8), y: 22 },
      })
      await expect(lower).toHaveAttribute(`aria-valuenow`, `100`)
      await check_ticks(direction)
    }
    expect(await has_no_horizontal_overflow(page)).toBe(true)
    await page.getByLabel(`Place ticks at the sides`).uncheck()
    expect((await box_of(track.rail)).width).toBe(below_rail.width)
  })
}

test(`coincident handles separate both ways and remain separately keyboard reachable`, async ({
  page,
}) => {
  const { lower, upper, ...track } = slider_group(page, `Shared endpoint`)
  const rail = await box_of(track.rail)
  const expect_values = async (values: string[]) => {
    await expect(lower).toHaveAttribute(`aria-valuenow`, values[0])
    await expect(upper).toHaveAttribute(`aria-valuenow`, values[1])
  }
  await drag_to(page, lower, rail.x + rail.width * 0.25)
  await expect_values([`25`, `50`])
  await page.getByRole(`button`, { name: `Overlap handles` }).click()
  await drag_to(page, lower, rail.x + rail.width * 0.75)
  await expect_values([`50`, `75`])
  await lower.focus()
  await page.keyboard.press(`Tab`)
  await expect(upper).toBeFocused()
})

// Playwright has no test.each API.
// eslint-disable-next-line vitest/prefer-each
for (const direction of [`attribute`, `css`] as const) {
  test(`RTL ${direction} aligns handles with the track and mirrors keys and dragging`, async ({
    page,
  }) => {
    const { group, lower, ...track } = slider_group(page, `Nightly budget`)
    await group.evaluate((element, mode) => {
      if (mode === `attribute`) element.setAttribute(`dir`, `rtl`)
      else element.style.direction = `rtl`
    }, direction)
    const rail = await box_of(track.rail)
    const handle_x = (await center_of(lower)).x
    expect(Math.abs(handle_x - (rail.x + rail.width * 0.76))).toBeLessThan(1)
    await lower.press(`ArrowLeft`)
    await expect(lower).toHaveAttribute(`aria-valuenow`, `130`)
    await lower.press(`ArrowUp`)
    await expect(lower).toHaveAttribute(`aria-valuenow`, `140`)
    await drag_to(page, lower, rail.x + rail.width * 0.6)
    await expect(lower).toHaveAttribute(`aria-valuenow`, `200`)
  })
}

test(`disabled controls ignore track clicks and Tab, also by a fieldset outside its legend`, async ({
  page,
}) => {
  const { group, lower, ...track } = slider_group(page, `Nightly budget`)
  const lock = page.getByLabel(`Lock this range`)
  const click_track = async (fraction: number) => {
    const rail = await box_of(track.rail)
    await page.mouse.click(rail.x + rail.width * fraction, rail.y + rail.height / 2)
  }
  await lock.check()
  for (const control of await group.locator(`button, input`).all())
    await expect(control).toBeDisabled()
  await page.getByRole(`button`, { name: `Reset`, exact: true }).focus()
  await page.keyboard.press(`Tab`)
  await expect(lock).toBeFocused()
  await click_track(0.4)
  await expect(lower).toHaveAttribute(`aria-valuenow`, `120`)
  await lock.uncheck()
  await click_track(0.4)
  await expect(lower).toHaveAttribute(`aria-valuenow`, `200`)
  await expect(lower).toBeFocused()

  await group.evaluate((element) => {
    const fieldset = document.createElement(`fieldset`)
    fieldset.disabled = true
    element.before(fieldset)
    fieldset.append(element)
  })
  await expect(lower).toBeDisabled()
  await click_track(0.3)
  await expect(lower).toHaveAttribute(`aria-valuenow`, `200`)
  // controls in a disabled fieldset's first legend stay enabled
  await group.evaluate((element) => {
    const legend = document.createElement(`legend`)
    element.before(legend)
    legend.append(element)
  })
  await expect(lower).toBeEnabled()
  await lower.press(`ArrowRight`)
  await expect(lower).toHaveAttribute(`aria-valuenow`, `210`)
})

test.describe(`mobile`, () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  test.skip(({ browserName }) => browserName !== `chromium`, `Touch dragging uses CDP`)

  test(`touch dragging works with 44px targets and no horizontal overflow`, async ({
    page,
  }) => {
    const { group, lower, ...track } = slider_group(page, `Nightly budget`)
    await group.scrollIntoViewIfNeeded()
    const rail = await box_of(track.rail)
    const handle = await box_of(lower)
    expect(handle.width).toBeGreaterThanOrEqual(44)
    expect(handle.height).toBeGreaterThanOrEqual(44)
    const start = await center_of(lower)
    await touch_drag(page, start, [rail.x + rail.width * 0.4 - start.x, 0])
    await expect(lower).toHaveAttribute(`aria-valuenow`, `200`)
    expect(await has_no_horizontal_overflow(page)).toBe(true)
  })
})

test(`focus, reduced motion and forced colors retain visible handles`, async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: `reduce`, forcedColors: `active` })
  const lower = page.getByRole(`slider`, { name: `Nightly budget From` })
  await page.getByRole(`button`, { name: `Reset`, exact: true }).focus()
  const lower_input = page.getByRole(`spinbutton`, { name: `Nightly budget From` })
  await page.keyboard.press(`Tab`)
  await expect(lower_input).toBeFocused()
  await expect(lower_input).toHaveCSS(`opacity`, `1`)
  await expect(lower_input.locator(`..`).locator(`.formatted`)).toBeHidden()
  await lower_input.fill(`135`)
  await page.keyboard.press(`Tab`)
  await expect(lower_input).toHaveValue(`140`)
  await expect(lower_input).toHaveCSS(`opacity`, `0`)
  await expect(lower_input.locator(`..`).locator(`.formatted`)).toHaveText(`$140`)
  await expect(page.getByRole(`spinbutton`, { name: `Nightly budget To` })).toBeFocused()
  await page.keyboard.press(`Tab`)
  await expect(lower).toBeFocused()
  const styles = await lower.locator(`.knob`).evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      outline: style.outlineStyle,
      outline_width: style.outlineWidth,
      transition: style.transitionDuration,
      border: style.borderTopWidth,
    }
  })
  expect(styles).toEqual({
    outline: `solid`,
    outline_width: `2px`,
    transition: `0s`,
    border: `3px`,
  })
})

test(`native forms accept off-grid endpoints and reset the complete interval`, async ({
  page,
}) => {
  const { group, upper } = slider_group(page, `Batch size`)
  const form = page.locator(`.showcase > form`)
  const input = group.getByRole(`spinbutton`).nth(1)
  const reset = () => form.evaluate((element) => (element as HTMLFormElement).reset())
  expect(
    await form.evaluate((element) => (element as HTMLFormElement).checkValidity()),
  ).toBe(true)
  await upper.press(`ArrowLeft`)
  await expect(upper).toHaveAttribute(`aria-valuenow`, `9`)
  await input.fill(`4`)
  await reset()
  await expect(input).toHaveValue(`10`)
  await expect(upper).toHaveAttribute(`aria-valuenow`, `10`)
  await form.evaluate((element) =>
    element.addEventListener(`reset`, (event) => event.preventDefault(), {
      once: true,
      capture: true,
    }),
  )
  await input.fill(`4`)
  await reset()
  await expect(input).toHaveValue(`4`)
})
