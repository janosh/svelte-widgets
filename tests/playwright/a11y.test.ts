import { expect, test, type Page } from '@playwright/test'
import { audit_a11y } from '../../src/lib/a11y'
import { demo_routes, goto } from './helpers'

// independent page loads, so spread them over all workers instead of one per file
test.describe.configure({ mode: `parallel` })

// oxlint-disable-next-line vitest/prefer-each -- Playwright test has no each API
for (const route of demo_routes()) {
  test(`${route} passes the accessibility audit`, async ({ page }) => {
    await goto(page, route, { waitUntil: `networkidle` })
    expect(await page.evaluate(audit_a11y)).toEqual([])
  })
}

// Overlays render most of their markup only once open, so audit each in its open state too:
// one action apiece keeps this cheap
const open_states: [string, string, (page: Page) => Promise<unknown>][] = [
  [`/ui`, `listbox`, (page) => page.locator(`#foods input[autocomplete]`).click()],
  [
    `/dialogs`,
    `confirm dialog`,
    (page) => page.getByRole(`button`, { name: `Ask both at once` }).click(),
  ],
  [
    `/popover`,
    `popover`,
    (page) =>
      page
        .locator(`#popover-basic`)
        .getByRole(`button`, { name: `Open popover` })
        .click(),
  ],
  [
    `/popover`,
    `action menu`,
    (page) =>
      page
        .locator(`#action-menu-basic`)
        .getByRole(`button`, { name: `Edit actions` })
        .click(),
  ],
  [`/command-menu`, `command menu`, (page) => page.keyboard.press(`Control+n`)],
  [
    `/draggable-pane`,
    `pane`,
    (page) => page.locator(`button.pane-toggle`).first().click(),
  ],
  [
    `/attachments/tooltip`,
    `tooltip`,
    (page) => page.getByRole(`button`, { name: `Hover me` }).hover(),
  ],
]
const OPEN_SURFACE = `dialog[open], [role="dialog"], [role="listbox"], [role="menu"], [role="tooltip"]`

// oxlint-disable-next-line vitest/prefer-each -- Playwright test has no each API
for (const [route, label, open] of open_states) {
  test(`${route} passes the accessibility audit with its ${label} open`, async ({
    page,
  }) => {
    await goto(page, route, { waitUntil: `networkidle` })
    await open(page)
    await page.locator(OPEN_SURFACE).filter({ visible: true }).first().waitFor()
    expect(await page.evaluate(audit_a11y)).toEqual([])
  })
}
