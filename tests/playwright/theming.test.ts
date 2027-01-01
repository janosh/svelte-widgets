import { expect, test } from '@playwright/test'
import { goto } from './helpers.ts'

test(`theming page lists variables and filters them by name`, async ({ page }) => {
  await goto(page, `/theming`)
  // popovers and tooltips share their look
  for (const name of [`Popover`, `tooltip`]) {
    const table = page.getByRole(`table`, { name, exact: true })
    await expect(
      table.getByRole(`cell`, { name: `--tooltip-bg`, exact: true }),
    ).toBeVisible()
  }

  await page.getByRole(`searchbox`, { name: `Filter variables` }).fill(`nav-burger`)
  const sections = page.locator(`section:has(table)`)
  await expect(sections).toHaveCount(1)
  await expect(page.getByRole(`table`, { name: `Nav` })).toBeVisible()
  await expect(page.getByRole(`table`, { name: `Shared tokens` })).toHaveCount(0)
})

test(`--border-color and --text-color-muted theme components without a variable each`, async ({
  page,
}) => {
  const [border, muted] = [`rgb(1, 2, 3)`, `rgb(4, 5, 6)`]
  for (const [path, selector, property, color] of [
    [`/dialogs`, `dialog.confirm-dialog`, `border-top-color`, border],
    [`/ui`, `div.multiselect:not(.invalid)`, `border-top-color`, border],
    [`/json-tree`, `.json-tree .size-hint`, `color`, muted],
  ] as const) {
    await goto(page, path)
    await page.addStyleTag({
      content: `:root { --border-color: ${border}; --text-color-muted: ${muted} }`,
    })
    await expect(page.locator(selector).first()).toHaveCSS(property, color)
  }

  // the tooltip surface sits under <body>, out of reach of a color set around its trigger
  await goto(page, `/attachments/tooltip`)
  const demo = page.locator(`#attachments-tooltip-placement`)
  await demo.evaluate(
    (node, value) => node.style.setProperty(`--border-color`, value),
    border,
  )
  await demo.getByRole(`button`, { name: `Hover the target` }).hover()
  await expect(page.locator(`.custom-tooltip`)).toHaveCSS(`border-top-color`, border)
})
