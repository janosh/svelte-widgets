import { expect, test } from '@playwright/test'
import { goto } from './helpers.ts'

// Real fullscreen and ::backdrop styles are beyond happy-dom. Without the backdrop sheet
// sync_fullscreen adopts, the backdrop would be the browser's black on a light page too.
for (const color_scheme of [`light`, `dark`] as const) {
  test(`a fullscreen wrapper sits on a page-colored backdrop (${color_scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: color_scheme })
    await goto(page, `/fullscreen`)
    await expect(page.locator(`html`)).toHaveCSS(`color-scheme`, color_scheme)
    const panel = page.locator(`section.panel`).first()
    await panel.getByRole(`button`, { name: /^Enter fullscreen/ }).click()
    await expect(panel.and(page.locator(`:fullscreen`))).toBeVisible()
    const { backdrop, page_bg } = await panel.evaluate((node) => ({
      backdrop: getComputedStyle(node, `::backdrop`).backgroundColor,
      page_bg: node.style.getPropertyValue(`--fullscreen-bg`),
    }))
    expect(page_bg).not.toBe(``)
    expect(backdrop).toBe(page_bg)
    // the bug this guards: a light page fullscreening onto the browser's black
    if (color_scheme === `light`) expect(backdrop).not.toBe(`rgb(0, 0, 0)`)

    // a page that fades between themes still computes to the old color when the theme changes.
    // The fade far outlasts the assertions, so waiting for its end can't pass.
    const next_scheme = color_scheme === `light` ? `dark` : `light`
    await page.addStyleTag({
      content: `body {
        background: light-dark(rgb(250, 251, 252), rgb(7, 8, 9)) !important;
        transition: background-color 60s !important;
      }`,
    })
    await page.evaluate((scheme) => {
      document.documentElement.style.colorScheme = scheme
    }, next_scheme)
    const next_bg = next_scheme === `dark` ? `rgb(7, 8, 9)` : `rgb(250, 251, 252)`
    await expect(panel).toHaveCSS(`--fullscreen-bg`, next_bg)
    await expect(panel).toHaveCSS(`color-scheme`, next_scheme)
    await expect(page.locator(`body`)).not.toHaveCSS(`background-color`, next_bg)
  })
}
