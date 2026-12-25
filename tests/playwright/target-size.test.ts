// WCAG 2.5.8 asks for 24x24px pointer targets. Small glyphs get there with invisible hit
// areas, which bounding boxes don't include, so probe which element a click would reach.
import { expect, test, type Locator } from '@playwright/test'
import { goto } from './helpers'

// elements that lose a click near the edge of the `size` circle around their center
const undersized = (targets: Locator, size = 24) =>
  targets.evaluateAll(
    (elements, reach) => {
      const missed = elements.filter((element) => {
        element.scrollIntoView({ block: `center`, behavior: `instant` })
        const { x, y, width, height } = element.getBoundingClientRect()
        return Array.from({ length: 8 }, (_, idx) => (idx * Math.PI) / 4).some(
          (angle) =>
            !element.contains(
              document.elementFromPoint(
                x + width / 2 + reach * Math.cos(angle),
                y + height / 2 + reach * Math.sin(angle),
              ),
            ),
        )
      })
      return {
        count: elements.length,
        missed: missed.map((element) => element.outerHTML),
      }
    },
    size / 2 - 1, // hit tests round to whole pixels
  )

for (const size of [24, 44]) {
  // https://github.com/janosh/svelte-widgets/issues/493
  test(`MultiSelect remove buttons in wrapped rows have separate ${size}px targets`, async ({
    page,
  }) => {
    await goto(page, `/persistent`)
    const field = page.locator(`#languages div.multiselect`)
    const buttons = field.locator(`button.remove`)
    await expect(buttons).toHaveCount(5) // 4 chips and remove-all
    await field.evaluate((node, px) => {
      node.style.width = `330px`
      if (px !== 24) node.style.setProperty(`--sms-remove-btn-size`, `${px}px`)
    }, size)
    await expect
      .poll(() => undersized(buttons, size)) // chips animate to their new rows
      .toEqual({ count: 5, missed: [] })
  })
}

const expect_targets = async (targets: Locator) => {
  await expect(targets.first()).toBeVisible()
  expect((await undersized(targets)).missed).toEqual([])
}

for (const [route, selector] of [
  [`/`, `nav button.dropdown-toggle`],
  [`/code-editor`, `.layout-toggle button`],
]) {
  test(`${selector} has a 24px target`, async ({ page }) => {
    await goto(page, route)
    await expect_targets(page.locator(selector))
  })
}

test.describe(`touch`, () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1000, height: 800 } })

  for (const [route, selector, opener] of [
    [`/split-pane`, `.pane-divider`],
    [`/json-tree`, `.node-content`],
    [`/draggable-pane`, `.pane-open .control-tab button`, `.pane-toggle`],
  ]) {
    test(`${selector} has a 24px target`, async ({ page }) => {
      await goto(page, route)
      if (opener) await page.locator(opener).first().tap()
      await expect_targets(page.locator(selector))
    })
  }

  // iOS Safari zooms the page when a focused field's font is below 16px
  for (const [route, selector, opener] of [
    [`/color-input`, `input:is([type='text'], [type='number'])`],
    [`/persistent`, `ul.selected > input`],
    [`/table`, `:is(.search-input, .page-input, .page-size-select)`],
    [`/draggable-pane`, `.pane-open input:not([type])`, `.pane-toggle`],
  ]) {
    test(`${selector} on ${route} doesn't zoom the page`, async ({ page }) => {
      await goto(page, route)
      if (opener) await page.locator(opener).first().tap()
      const fields = page.locator(`main ${selector}`)
      await expect(fields.first()).toBeAttached()
      const sizes = await fields.evaluateAll((nodes) =>
        nodes.map((node) => Number(getComputedStyle(node).fontSize.slice(0, -2))),
      )
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16)
    })
  }

  test(`code scrolls clear of its copy button`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    await goto(page, `/toast`)
    await expect(page.locator(`pre > [data-sms-copy]`).first()).toBeAttached()
    const overlaps = await page
      .locator(`pre:has(> [data-sms-copy]) > code`)
      .evaluateAll((codes) =>
        codes.map((code) => {
          code.scrollLeft = 1e5
          const button = code.parentElement?.querySelector(`[data-sms-copy]`)
          const text = document.createRange()
          text.selectNodeContents(code)
          const text_right = Math.max(
            ...Array.from(text.getClientRects(), ({ right }) => right),
          )
          return text_right - (button?.getBoundingClientRect().left ?? 0)
        }),
      )
    expect(Math.max(...overlaps)).toBeLessThanOrEqual(0)
  })
})
