import { expect, test } from '@playwright/test'
import { audit_a11y } from '../../src/lib/a11y'
import { demo_routes, goto } from './helpers'

// oxlint-disable-next-line vitest/prefer-each -- Playwright test has no each API
for (const route of demo_routes()) {
  test(`${route} passes the accessibility audit`, async ({ page }) => {
    await goto(page, route, { waitUntil: `networkidle` })
    expect(await page.evaluate(audit_a11y)).toEqual([])
  })
}
