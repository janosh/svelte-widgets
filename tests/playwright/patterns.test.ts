import { expect, test } from '@playwright/test'
import { box_of, goto } from './helpers.ts'

test.beforeEach(({ page }) => goto(page, `/patterns`))

test(`FindBar registers the matching range`, async ({ page }) => {
  const demo = page.locator(`#patterns-find-bar`)
  await demo.getByRole(`searchbox`).fill(`browser's own`)

  await expect
    .poll(() =>
      // highlights hold StaticRanges, which have no text: read it through a live Range
      page.evaluate(() =>
        Array.from(CSS.highlights.get(`find-match`) ?? [], (static_range) => {
          const range = document.createRange()
          range.setStart(static_range.startContainer, static_range.startOffset)
          range.setEnd(static_range.endContainer, static_range.endOffset)
          return range.toString()
        }),
      ),
    )
    .toEqual([`browser's own`])
})

// Dialog's class-scoped rule outranked a bare `dialog.sheet` selector, so its margin: auto and
// 2rem max-height inset the sheet from the top and bottom of its edge
test(`a side Sheet spans its whole edge, and its backdrop closes it and restores focus`, async ({
  page,
}) => {
  const opener = page
    .locator(`#patterns-sheet`)
    .getByRole(`button`, { name: `Open settings` })
  await opener.press(`Enter`) // a click doesn't focus a button in Safari

  const sheet = page.getByRole(`dialog`, { name: `Settings` })
  await expect(sheet.getByRole(`button`, { name: `Close` })).toBeFocused()
  await expect(sheet).toHaveCSS(`right`, `0px`)
  const { y, height } = await box_of(sheet)
  expect([y, height]).toEqual([0, page.viewportSize()?.height])

  await page.mouse.click(1, 1)
  await expect(sheet).toBeHidden()
  await expect(opener).toBeFocused()
})

test(`nested Dialogs give Escape and focus to the innermost modal`, async ({ page }) => {
  const demo = page.locator(`#patterns-dialog`)
  const opener = demo.getByRole(`button`, { name: `Edit profile` })
  await opener.press(`Enter`)

  const outer = page.getByRole(`dialog`, { name: `Edit profile` })
  const nested_opener = outer.getByRole(`button`, { name: `Advanced` })
  await nested_opener.press(`Enter`)

  const inner = page.getByRole(`dialog`, { name: `Advanced profile settings` })
  await expect(inner).toBeVisible()
  await page.keyboard.press(`Escape`)
  await expect(inner).toBeHidden()
  await expect(outer).toBeVisible()
  await expect(nested_opener).toBeFocused()

  await page.keyboard.press(`Escape`)
  await expect(outer).toBeHidden()
  await expect(opener).toBeFocused()
})

test(`Dialog backdrop dims without blurring by default`, async ({ page }) => {
  const demo = page.locator(`#patterns-dialog`)
  await demo.getByRole(`button`, { name: `Edit profile` }).click()
  const dialog = page.getByRole(`dialog`, { name: `Edit profile` })

  const backdrop_style = () =>
    dialog.evaluate((element) => {
      const style = getComputedStyle(element, `::backdrop`)
      return [style.backgroundColor, style.backdropFilter]
    })
  await expect.poll(backdrop_style).toEqual([`rgba(0, 0, 0, 0.42)`, `none`])

  await dialog.evaluate((element) => {
    element.removeAttribute(`data-backdrop-dim`)
    element.setAttribute(`data-backdrop-blur`, `true`)
  })
  await expect.poll(backdrop_style).toEqual([`rgba(0, 0, 0, 0)`, `blur(2px)`])
})

test(`Dialog supports every backdrop and Escape dismissal policy`, async ({ page }) => {
  for (const closedby of [`any`, `closerequest`, `none`] as const) {
    const demo = page.locator(`#patterns-dialog`)
    await demo.getByLabel(`Dismissal policy`).selectOption(closedby)
    const opener = demo.getByRole(`button`, { name: `Edit profile` })
    const dialog = page.getByRole(`dialog`, { name: `Edit profile` })

    await opener.click()
    await page.keyboard.press(`Escape`)
    if (closedby !== `none`) {
      await expect(dialog).toBeHidden()
      await expect(demo.getByText(`Last close: escape`)).toBeVisible()
      await opener.click()
    } else await expect(dialog).toBeVisible()

    await page.mouse.click(1, 1)
    if (closedby === `any`) {
      await expect(dialog).toBeHidden()
      await expect(demo.getByText(`Last close: pointer`)).toBeVisible()
    } else {
      await expect(dialog).toBeVisible()
      await dialog.getByRole(`button`, { name: `Close` }).click()
    }
  }
})

// Headless Tabs' and Accordion's one default style: their buttons take the surrounding font,
// not the browser's 13.33px button font, at zero specificity so any consumer rule still wins
test(`Tabs and Accordion buttons inherit the surrounding font`, async ({ page }) => {
  for (const [role, name, selector] of [
    [`tab`, `Overview`, `.tabs-tab`],
    [`button`, `Installation`, `.accordion-trigger`],
  ] as const) {
    const fonts = await page.getByRole(role, { name }).evaluate((el, rule_selector) => {
      const font = (node: Element) => {
        const { fontSize, fontFamily, fontWeight } = getComputedStyle(node)
        return { fontSize, fontFamily, fontWeight }
      }
      if (!el.parentElement) throw new Error(`button has no parent`)
      const inherited = font(el)
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(`${rule_selector} { font-size: 7px }`)
      document.adoptedStyleSheets.push(sheet)
      return {
        inherited,
        parent: font(el.parentElement),
        overridden: getComputedStyle(el).fontSize,
      }
    }, selector)
    expect(fonts.inherited, selector).toEqual(fonts.parent)
    expect(fonts.overridden, selector).toBe(`7px`)
  }
})
