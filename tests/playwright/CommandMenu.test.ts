import { expect, test } from '@playwright/test'
import { goto } from './helpers'

test(`closing the native dialog restores focus to the opener`, async ({ page }) => {
  await goto(page, `/command-menu`, { waitUntil: `networkidle` })
  const opener = page.getByRole(`button`, { name: `View code` }).first()
  await opener.focus()

  await page.keyboard.press(`Control+n`)
  const dialog = page.getByRole(`dialog`, { name: `Command menu` })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole(`combobox`)).toBeFocused()

  await page.keyboard.press(`Escape`)
  await expect(dialog).toBeHidden()
  await expect(opener).toBeFocused()
})

// A modal stacked over the open menu owns the keyboard: the focused modal decides, so Escape
// closes only the top one, though the menu is itself a modal containing its own listener
test(`a modal stacked over the open menu takes Escape`, async ({ page }) => {
  await goto(page, `/command-menu`, { waitUntil: `networkidle` })
  await page.keyboard.press(`Control+n`)
  const menu = page.getByRole(`dialog`, { name: `Command menu` })
  await expect(menu).toBeVisible()
  await page.evaluate(() => {
    const stacked = document.createElement(`dialog`)
    stacked.id = `stacked`
    stacked.innerHTML = `<button>inside</button>`
    document.body.append(stacked)
    stacked.showModal()
  })
  const stacked = page.locator(`#stacked`)
  await expect(stacked.getByRole(`button`)).toBeFocused()

  await page.keyboard.press(`Escape`)
  await expect(stacked).toBeHidden()
  await expect(menu).toBeVisible()
})

// dialog.close() queues its close event; a reopen during the fade-out must not be undone by it
test(`reopening right after running an action keeps the menu open`, async ({ page }) => {
  await goto(page, `/command-menu`, { waitUntil: `networkidle` })
  const dialog = page.getByRole(`dialog`, { name: `Command menu` })
  await page.keyboard.press(`Control+p`)
  await dialog.getByRole(`combobox`).fill(`open settings`)
  await dialog.getByRole(`option`, { name: /Open settings/ }).click()
  await expect(page.locator(`strong`, { hasText: /^Open settings$/ })).toBeVisible()
  await page.keyboard.press(`Control+p`)
  await page.waitForTimeout(400) // past the 200 ms fade and any queued close event
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole(`combobox`)).toBeFocused()
})

test(`PageSearch navigates through the generated Pagefind index`, async ({ page }) => {
  test.skip(!process.env.CI, `Pagefind index requires the CI build:site server`)

  const base = process.env.BASE_PATH ?? ``
  await goto(page, `${base}/command-menu`, { waitUntil: `networkidle` })
  await page.keyboard.press(`Control+k`)
  const search = page.getByRole(`dialog`, { name: `Site search` })
  await search.getByRole(`combobox`).fill(`whitespace collapsing`)
  await search.getByRole(`option`, { name: /^Patterns › FindBar\b/u }).click()
  await expect(page).toHaveURL(new RegExp(`${base}/patterns#findbar$`, `u`))

  await page.keyboard.press(`Control+k`)
  await search.getByRole(`combobox`).fill(`ordinary hot reload`)
  await search.getByRole(`option`, { name: /^Live Markdown hot reload\b/u }).click()
  await expect(page).toHaveURL(new RegExp(`${base}/authoring/hot-reload(?:#.*)?$`, `u`))
})

test(`backdrop still dismisses when CommandMenu disables Escape`, async ({ page }) => {
  await goto(page, `/shadow-dom`, { waitUntil: `networkidle` })
  const menu = page.locator(`#shadow-host dialog`)
  await expect(menu).toBeVisible()

  await page.keyboard.press(`Escape`)
  await expect(menu).toBeVisible()

  // force: hit-testing reports the host here so Playwright calls the click intercepted, but
  // the browser still targets the input and retargets the event to the host
  await menu.getByRole(`combobox`).click({ force: true })
  await expect(menu).toBeVisible()

  await page.mouse.click(1, 1)
  await expect(menu).toBeHidden()
})
