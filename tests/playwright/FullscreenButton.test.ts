import { expect, test } from '@playwright/test'
import { goto } from './helpers'

// Real fullscreen and ::backdrop styles are beyond happy-dom. Without the backdrop sheet
// sync_fullscreen adopts, the backdrop would be the browser's black on a light page too.
for (const color_scheme of [`light`, `dark`] as const) {
  test(`a fullscreen wrapper sits on a page-colored backdrop (${color_scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: color_scheme })
    await goto(page, `/fullscreen`)
    await expect
      .poll(() =>
        page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
      )
      .toBe(color_scheme)
    const panel = page.locator(`section.panel`).first()
    await panel.getByRole(`button`, { name: /^Enter fullscreen/ }).click()
    await expect
      .poll(() => page.evaluate(() => document.fullscreenElement?.tagName ?? null))
      .toBe(`SECTION`)
    const { backdrop, page_bg } = await panel.evaluate((node) => ({
      backdrop: getComputedStyle(node, `::backdrop`).backgroundColor,
      page_bg: node.style.getPropertyValue(`--fullscreen-bg`),
    }))
    expect(page_bg).not.toBe(``)
    expect(backdrop).toBe(page_bg)
    // the bug this guards: a light page fullscreening onto the browser's black
    if (color_scheme === `light`) expect(backdrop).not.toBe(`rgb(0, 0, 0)`)
  })
}
