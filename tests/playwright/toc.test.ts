import { expect, test } from '@playwright/test'
import { goto } from './helpers.ts'

test.use({ viewport: { width: 390, height: 780 } })
test.beforeEach(({ page }) => goto(page, `/extras`))

// The title's rule cancels the panel's inline padding, a custom property that substitutes as
// text: in `em` it resolved against the h2's larger font-size and overhung the panel.
test(`mobile ToC title rule spans the panel without overflowing it`, async ({ page }) => {
  const toggle = page.locator(`aside.toc.mobile > button`).first()
  const burger = page.locator(`nav.mobile > button.burger`).first()
  const button_geometry = (button: HTMLElement) => {
    const { width, height } = button.getBoundingClientRect()
    const style = getComputedStyle(button)
    return { width, height, radius: style.borderRadius, padding: style.padding }
  }
  const toc_box = await toggle.evaluate(button_geometry)
  const nav_box = await burger.evaluate(button_geometry)
  expect(toc_box.width).toBeCloseTo(nav_box.width, 1)
  expect(toc_box.height).toBeCloseTo(nav_box.height, 1)
  expect(toc_box.radius).toBe(nav_box.radius)
  expect(toc_box.padding).toBe(nav_box.padding)
  expect(toc_box.height / toc_box.width).toBeGreaterThan(0.85)
  expect(toc_box.height / toc_box.width).toBeLessThan(0.9)
  const bar_gap = await burger
    .locator(`span`)
    .evaluateAll(
      (bars) =>
        bars[1].getBoundingClientRect().top - bars[0].getBoundingClientRect().bottom,
    )
  expect(bar_gap).toBeLessThan(4)
  await toggle.click()
  expect(await toggle.evaluate(button_geometry)).toEqual(toc_box)
  const panel = page.locator(`aside.toc.mobile > nav`).first()
  await expect(panel.locator(`.toc-title`)).toBeVisible()

  const geometry = await panel.evaluate((nav) => {
    const heading = nav.querySelector(`.toc-title`)
    const item = nav.querySelector(`ol > li`)
    if (!heading || !item) throw new Error(`ToC panel is missing its title or entries`)
    const [outer, title] = [nav, heading].map((el) => el.getBoundingClientRect())
    const border = Number(getComputedStyle(nav).borderLeftWidth.replace(`px`, ``))
    return {
      overflow: nav.scrollWidth - nav.clientWidth,
      border,
      title_insets: [title.left - outer.left, outer.right - title.right],
      gap: item.getBoundingClientRect().top - title.bottom,
    }
  })

  expect(geometry.overflow, `title rule scrolls the panel sideways`).toBe(0)
  // flush to the panel's padding box: inside its border, but past its inline padding
  for (const inset of geometry.title_insets) expect(inset).toBeCloseTo(geometry.border, 1)
  // the title is a header here, not a paragraph with a desktop-sized gap under it
  expect(geometry.gap).toBeLessThanOrEqual(10)
})

// The base rule floors the aside at --toc-min-width (15em by default). A closed toggle then
// towed a transparent 15em box around the corner of the screen, and a fixed box with no
// background still swallows the taps aimed at the page under it. The docs site zeroes the
// token, so set it back to the library default here or the test proves nothing.
test(`closed mobile toggle hugs its own box`, async ({ page }) => {
  await page.evaluate(() =>
    document
      .querySelector<HTMLElement>(`.docs-body`)
      ?.style.setProperty(`--toc-min-width`, `15em`),
  )
  const aside = page.locator(`aside.toc.mobile`).first()
  // Mobile hydration removes the server-rendered desktop panel with an outro.
  await expect(aside).toBeVisible()
  await expect(aside.locator(`:scope > nav`)).toHaveCount(0)

  const corner = await aside.evaluate((node) => {
    const box = node.getBoundingClientRect()
    const button = node.querySelector(`button`)?.getBoundingClientRect()
    if (!button) throw new Error(`mobile ToC has no toggle`)
    // just inside the aside's left edge, level with the middle of the toggle
    const hit = document.elementFromPoint(box.left + 2, button.top + button.height / 2)
    return { slack: box.width - button.width, hit_is_toc: node.contains(hit) }
  })

  expect(corner.slack, `dead strip beside the toggle`).toBeLessThanOrEqual(1)
  expect(corner.hit_is_toc).toBe(true) // the only pixels the aside claims are the toggle's own
})

// li:hover sits after li.active so the active row still lights up, but an unset
// --toc-li-hover-color makes `color` invalid at computed-value time, which resolves to the
// inherited text colour instead of dropping out and wipes the accent off that row.
test(`active ToC row keeps its accent under the pointer`, async ({ page }) => {
  await page.locator(`aside.toc.mobile > button`).first().click()
  // park the pointer off the rows so the idle reading isn't a hovered one
  await page.mouse.move(0, 0)
  // scroll rather than click an entry: clicking closes the panel
  await page.evaluate(() => globalThis.scrollTo({ top: 2500, behavior: `instant` }))
  const nav = page.locator(`aside.toc.mobile > nav`).first()
  const active = nav.locator(`:scope > ol > li.active`).first()
  await expect(active).toBeVisible()

  // resolve the accent once from a probe in the same panel, rather than snapshotting the row
  const [accent, list_color] = await nav.evaluate((panel) => {
    const probe = document.createElement(`span`)
    panel.append(probe)
    probe.style.color = `var(--toc-active-color)`
    const resolved = getComputedStyle(probe).color
    probe.remove()
    const list = panel.querySelector(`:scope > ol`)
    return [resolved, list ? getComputedStyle(list).color : ``]
  })
  expect(accent, `active row carries no accent to lose`).not.toBe(list_color)
  await expect(active).toHaveCSS(`color`, accent)

  // hover inside the poll: active_heading can still move to another row just after the scroll,
  // which leaves the pointer over the previous one and the locator pointing at a third
  await expect(async () => {
    await active.hover()
    expect(await active.evaluate((li) => li.matches(`:hover`))).toBe(true)
    await expect(active).toHaveCSS(`color`, accent, { timeout: 1000 })
  }).toPass()
})

// on_keydown listens on the window and preventDefaults to drive the ToC's own list, which
// cancelled the activation of whatever else had focus. The toggle is the visible case; every
// button on the page went dead the same way while the panel was open.
test(`the open ToC panel leaves keys to whatever else has focus`, async ({ page }) => {
  const toggle = page.locator(`aside.toc.mobile > button`).first()
  const panel = page.locator(`aside.toc.mobile > nav`)
  await toggle.click()
  await expect(panel).toBeVisible()

  // Enter on the focused toggle closes the panel, and reopens it rather than only closing
  await toggle.focus()
  await page.keyboard.press(`Enter`)
  await expect(panel).toHaveCount(0)
  expect(await page.evaluate(() => globalThis.scrollY)).toBe(0) // no heading was activated
  await page.keyboard.press(`Enter`)
  await expect(panel).toBeVisible()

  // a copy button on the page behind the open panel still activates on Enter
  const card = page.locator(`#icon-demo button`).first()
  await card.focus()
  await page.keyboard.press(`Enter`)
  await expect(card.locator(`small`)).toBeVisible() // its copied/failed overlay

  // and arrow keys still move the caret in a text field rather than the ToC's selection
  const search = page.locator(`#icon-demo input[type=search]`)
  await search.fill(`chart`)
  await page.keyboard.press(`ArrowUp`)
  const caret = await search.evaluate((node: HTMLInputElement) => node.selectionStart)
  expect(caret).toBe(0) // ArrowUp in a single-line input jumps to the start

  await toggle.focus()
  await expect(panel).toBeVisible()
  await page.keyboard.press(`Escape`) // Escape still reaches the window handler
  await expect(panel).toHaveCount(0)
})

test(`heading links retain history, smooth scrolling and root styles`, async ({
  page,
}) => {
  const toggle = page.locator(`aside.toc.mobile > button`).first()
  const panel = page.locator(`aside.toc.mobile > nav`).first()
  await page.evaluate(() =>
    document.documentElement.style.setProperty(`scroll-behavior`, `auto`, `important`),
  )
  const original_state = await page.evaluate((): unknown => history.state)
  const hashes: string[] = []
  for (const idx of [1, 2]) {
    await toggle.click()
    const link = panel.locator(`ol > li > a`).nth(idx)
    const href = await link.getAttribute(`href`)
    if (!href) throw new Error(`Missing heading href`)
    hashes.push(href)
    const heading = page.locator(`[id="${decodeURIComponent(href.slice(1))}"]`)
    // A starved renderer can finish a smooth scroll in a frame or two and outlast the timed
    // toc-clicked flash, so record both as they happen: the root scroll-behavior the ToC
    // holds while the page scrolls (capture phase reads it before the ToC's own listener can
    // restore it; element scrolls like the panel's own are skipped, as are those before the
    // click, left over from the last link) and whether the heading flashed.
    const recorder = await heading.evaluateHandle((node) => {
      const seen: { scroll?: string; flash?: boolean } = {}
      let clicked = false
      const record_click = () => (clicked = true)
      const record_scroll = (event: Event) => {
        if (event.target !== document || !clicked) return
        seen.scroll ??= getComputedStyle(document.documentElement).scrollBehavior
      }
      window.addEventListener(`click`, record_click, true)
      window.addEventListener(`scroll`, record_scroll, true)
      const observer = new MutationObserver(() => {
        if (node.classList.contains(`toc-clicked`)) seen.flash = true
      })
      observer.observe(node, { attributeFilter: [`class`] })
      return {
        seen,
        stop: () => {
          window.removeEventListener(`click`, record_click, true)
          window.removeEventListener(`scroll`, record_scroll, true)
          observer.disconnect()
        },
      }
    })
    if (idx === 1) await link.click()
    else await link.press(`Enter`)
    await expect(heading).toBeInViewport()
    await expect(page).toHaveURL(new RegExp(`${href}$`))
    await expect(panel).toHaveCount(0)
    await expect
      .poll(() => recorder.evaluate(({ seen }) => ({ ...seen })))
      .toEqual({ scroll: `smooth`, flash: true })
    await recorder.evaluate(({ stop }) => stop())
    await recorder.dispose()
  }
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${hashes[0]}$`))
  await page.goBack()
  await expect(page).toHaveURL(/\/extras$/)
  expect(await page.evaluate((): unknown => history.state)).toEqual(original_state)
  await expect
    .poll(() =>
      page.evaluate(() => [
        document.documentElement.style.scrollBehavior,
        document.documentElement.style.getPropertyPriority(`scroll-behavior`),
      ]),
    )
    .toEqual([`auto`, `important`])
  await page.goForward()
  await expect(page).toHaveURL(new RegExp(`${hashes[0]}$`))
})

// a separate test: under CI load the history walk above already spends most of the timeout
test(`replacestate ToC links keep history length for every activation`, async ({
  page,
}) => {
  const toggle = page.locator(`aside.toc.mobile > button`).first()
  const panel = page.locator(`aside.toc.mobile > nav`).first()
  for (const [idx, activation] of [`click`, `Enter`, `Space`, `row`].entries()) {
    await toggle.click()
    const link = panel.locator(`ol > li > a`).nth(idx + 2)
    await link.evaluate((anchor) =>
      anchor.closest(`li`)?.setAttribute(`data-sveltekit-replacestate`, ``),
    )
    const href = await link.getAttribute(`href`)
    const history_length = await page.evaluate(() => history.length)
    if (activation === `click`) await link.click()
    else if (activation === `row`)
      await link.evaluate((anchor) => anchor.parentElement?.click())
    else await link.press(activation)
    await expect(page).toHaveURL(new RegExp(`${href}$`))
    await expect(panel).toHaveCount(0)
    expect(await page.evaluate(() => history.length)).toBe(history_length)
  }
})
