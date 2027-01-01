import { expect, test } from '@playwright/test'
import { box_of, goto } from './helpers.ts'

test.beforeEach(({ page }) => goto(page, `/popover`))

test(`native dismissal closes only the innermost Popover and reports its reason`, async ({
  page,
}) => {
  const demo = page.locator(`#popover-basic`)
  const trigger = demo.getByRole(`button`, { name: `Open popover` })
  const outer = demo.getByRole(`dialog`).first()
  const inner = demo.getByRole(`dialog`, { name: `Nested popover` })

  await trigger.click()
  await outer.getByPlaceholder(`type something`).click()
  await expect(outer).toBeVisible()
  await outer.getByRole(`button`, { name: `Open nested popover` }).click()
  await expect(inner).toBeVisible()

  await page.keyboard.press(`Escape`)
  await expect(inner).toBeHidden()
  await expect(outer).toBeVisible()
  await expect(demo.getByText(/nested closed via escape/u)).toBeVisible()

  await page.mouse.click(1, 1)
  await expect(outer).toBeHidden()
  await expect(demo.getByText(/last closed via pointer/u)).toBeVisible()

  await trigger.click()
  await page.keyboard.press(`Escape`)
  await expect(outer).toBeHidden()
  await expect(demo.getByText(/last closed via escape/u)).toBeVisible()
})

test(`ActionMenu closes on Tab, continuing page order, and on an outside right press`, async ({
  page,
}) => {
  const demo = page.locator(`#action-menu-basic`)
  const menu = demo.getByRole(`menu`)
  await demo.getByRole(`button`, { name: `Edit actions` }).click()
  await expect(demo.getByRole(`menuitem`, { name: `Cut` })).toBeFocused()
  await page.keyboard.press(`Tab`)
  await expect(menu).toBeHidden()
  await expect(demo.getByRole(`button`, { name: `After menu` })).toBeFocused()

  await demo.getByText(`Right-click me`, { exact: true }).click({ button: `right` })
  await expect(menu).toBeVisible()
  await page.mouse.click(1, 1, { button: `right` })
  await expect(menu).toBeHidden()
})

test(`a Popover looks like a tooltip and points its arrow at the trigger`, async ({
  page,
}) => {
  // pages theme both with the same variables
  await page.addStyleTag({ content: `:root { --tooltip-padding: 3px 7px }` })
  const trigger = page.getByRole(`button`, { name: `Hover or focus` })
  await trigger.hover()
  const surface = page.locator(`.popover`)
  await expect(surface).toHaveCSS(`padding`, `3px 7px`)
  await expect(surface).toHaveCSS(`overflow`, `visible`) // else it clips the arrow
  const [trigger_box, box, arrow_box] = await Promise.all(
    [trigger, surface, surface.locator(`.popover-arrow`)].map((node) => box_of(node)),
  )
  const center = (rect: { x: number; width: number }) => rect.x + rect.width / 2
  expect(Math.abs(center(arrow_box) - center(trigger_box))).toBeLessThanOrEqual(0.75)
  expect(box.y - arrow_box.y).toBeCloseTo(6, 0) // the tip's height
  expect(arrow_box.y).toBeGreaterThan(trigger_box.y + trigger_box.height)
})
