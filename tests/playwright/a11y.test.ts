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
const click = (selector: string) => (page: Page) => page.locator(selector).first().click()
const open_states: [string, string, (page: Page) => Promise<unknown>][] = [
  [`/ui`, `listbox`, click(`#foods input[autocomplete]`)],
  [`/dialogs`, `confirm dialog`, click(`button:has-text("Ask both at once")`)],
  [`/popover`, `popover`, click(`#popover-basic button:has-text("Open popover")`)],
  [`/popover`, `action menu`, click(`#action-menu-basic button:has-text("Edit")`)],
  [`/command-menu`, `command menu`, (page) => page.keyboard.press(`Control+n`)],
  [`/draggable-pane`, `pane`, click(`button.pane-toggle`)],
  [
    `/attachments/tooltip`,
    `tooltip`,
    (page) => page.hover(`button:has-text("Hover me")`),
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
