// WCAG 2.5.8 asks for 24x24px pointer targets. Small glyphs get there with invisible hit
// areas, which bounding boxes don't include, so probe which element a click would reach.
import { expect, test, type Locator } from '@playwright/test'
import { goto } from './helpers.ts'

// elements that lose a click near the edge of the `size` circle around their center
const undersized = (targets: Locator, size = 24) =>
  targets.evaluateAll(
    (elements, reach) => {
      const missed = elements.filter((element) => {
        element.scrollIntoView({ block: `center`, behavior: `instant` })
        const { x, y, width, height } = element.getBoundingClientRect()
        return Array.from({ length: 8 }, (_, idx) => (idx * Math.PI) / 4).some(
          (angle) =>
            !element.contains(
              document.elementFromPoint(
                x + width / 2 + reach * Math.cos(angle),
                y + height / 2 + reach * Math.sin(angle),
              ),
            ),
        )
      })
      return {
        count: elements.length,
        missed: missed.map((element) => element.outerHTML),
      }
    },
    size / 2 - 1, // hit tests round to whole pixels
  )

for (const size of [24, 44]) {
  // https://github.com/janosh/svelte-widgets/issues/493
  test(`MultiSelect remove buttons in wrapped rows have separate ${size}px targets`, async ({
    page,
  }) => {
    await goto(page, `/persistent`)
    const field = page.locator(`#languages div.multiselect`)
    const buttons = field.locator(`button.remove`)
    await expect(buttons).toHaveCount(5) // 4 chips and remove-all
    // growing buttons lag behind their hit areas, which overlap the input until they catch up
    await page.addStyleTag({
      content: `div.multiselect * { transition: none !important }`,
    })
    await field.evaluate((node, px) => {
      node.style.width = `330px`
      if (px !== 24) node.style.setProperty(`--sms-remove-btn-size`, `${px}px`)
    }, size)
    // glyphs of any size keep their target, clear of the search input
    const input = field.locator(`ul.selected > input`)
    for (const glyph_px of [null, 4]) {
      if (glyph_px)
        await page.addStyleTag({
          content: `button.remove svg { width: ${glyph_px}px; height: ${glyph_px}px }`,
        })
      await expect
        .poll(() => undersized(buttons, size)) // chips animate to their new rows
        .toEqual({ count: 5, missed: [] })
      const ends_hit = await input.evaluate((node) => {
        const { left, right, top, height } = node.getBoundingClientRect()
        // 2px in: the remove-all target starts where the input ends, give or take rounding
        return [left + 2, right - 2].map((x) =>
          node.contains(document.elementFromPoint(x, top + height / 2)),
        )
      })
      expect(ends_hit).toEqual([true, true])
    }
  })
}

const expect_targets = async (targets: Locator) => {
  await expect(targets.first()).toBeVisible()
  expect((await undersized(targets)).missed).toEqual([])
}

for (const [route, selector] of [
  [`/`, `nav button.dropdown-toggle`],
  [`/code-editor`, `.layout-toggle button`],
]) {
  test(`${selector} has a 24px target`, async ({ page }) => {
    await goto(page, route)
    await expect_targets(page.locator(selector))
  })
}

test.describe(`touch`, () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1000, height: 800 } })

  for (const [route, selector, opener] of [
    [`/split-pane`, `.pane-divider`],
    // a leaf's whole row takes taps, its text only the line's height
    [`/json-tree`, `:is(.expandable > .node-content, .json-node:not(.expandable))`],
    [`/draggable-pane`, `.pane-open .control-tab button`, `.pane-toggle`],
  ]) {
    test(`${selector} has a 24px target`, async ({ page }) => {
      await goto(page, route)
      if (opener) await page.locator(opener).first().tap()
      await expect_targets(page.locator(selector))
    })
  }

  // iOS Safari zooms the page when a focused field's font is below 16px
  for (const [route, selector, opener] of [
    [`/color-input`, `input:is([type='text'], [type='number'])`],
    [`/code-editor`, `.code-editor textarea`],
    [`/persistent`, `ul.selected > input`],
    [`/table`, `:is(.search-input, .page-input, .page-size-select)`],
    [`/draggable-pane`, `.pane-open input:not([type])`, `.pane-toggle`],
  ]) {
    test(`${selector} on ${route} doesn't zoom the page`, async ({ page }) => {
      await goto(page, route)
      // the page's own 16px font would hide a missing rule
      await page.addStyleTag({ content: `div.multiselect { --sms-font-size: 12px }` })
      if (opener) await page.locator(opener).first().tap()
      const fields = page.locator(`main ${selector}`)
      await expect(fields.first()).toBeAttached()
      const sizes = await fields.evaluateAll((nodes) =>
        nodes.map((node) => Number(getComputedStyle(node).fontSize.slice(0, -2))),
      )
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(16)
    })
  }

  test(`a long JSON value wraps back under its key`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    await goto(page, `/json-tree`)
    const node = page
      .locator(`.json-node:not(.expandable):has(.json-value.string)`)
      .first()
    await node
      .locator(`.json-value`)
      .evaluate((value) => (value.textContent = `lorem ipsum `.repeat(30)))
    const [[key], value, [comma], highlight] = await Promise.all(
      [`.node-key`, `.json-value`, `.comma`, `.node-content`].map((part) =>
        node
          .locator(part)
          .evaluate((element) =>
            [...element.getClientRects()].map(({ left, top, bottom }) => ({
              left,
              top,
              bottom,
            })),
          ),
      ),
    )
    const last_line = value[value.length - 1]
    expect(value.length).toBeGreaterThan(2)
    expect(last_line.left).toBeCloseTo(key.left, 0)
    expect(Math.abs(comma.top - last_line.top)).toBeLessThan(5) // on the text's last line
    // translucent highlights would stripe where lines overlap
    const overlaps = highlight.slice(1).map(({ top }, idx) => highlight[idx].bottom - top)
    expect(Math.max(...overlaps)).toBeLessThan(0.5)
  })

  test(`editing a JSON value keeps a font above 16px`, async ({ page }) => {
    await goto(page, `/json-tree`)
    await page.addStyleTag({ content: `:root { --jt-font-size: 20px }` })
    const demo = page.locator(`#json-tree-edit`)
    await demo.locator(`.json-value.string`).first().dblclick()
    await expect(demo.locator(`.edit-input`)).toHaveCSS(`font-size`, `20px`)
  })

  test(`code scrolls clear of its copy button`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 })
    await goto(page, `/toast`)
    await expect(page.locator(`pre > [data-sms-copy]`).first()).toBeAttached()
    // a labelled button, wider than the icon alone
    await page.addStyleTag({ content: `pre > [data-sms-copy] { min-width: 120px }` })
    await expect
      .poll(() =>
        page
          .locator(`pre:has(> [data-sms-copy]) > code`)
          .first()
          .evaluate((code) => getComputedStyle(code).paddingInlineEnd),
      )
      .toBe(`128px`)
    const overlaps = await page
      .locator(`pre:has(> [data-sms-copy]) > code`)
      .evaluateAll((codes) =>
        codes.map((code) => {
          code.scrollLeft = 1e5
          const button = code.parentElement?.querySelector(`[data-sms-copy]`)
          const text = document.createRange()
          text.selectNodeContents(code)
          const text_right = Math.max(
            ...Array.from(text.getClientRects(), ({ right }) => right),
          )
          return text_right - (button?.getBoundingClientRect().left ?? 0)
        }),
      )
    expect(Math.max(...overlaps)).toBeLessThanOrEqual(0)
    // padding that grows later, e.g. in a media query, widens the reserved corner too
    const button = page.locator(`pre > [data-sms-copy]`).first()
    for (const padding of [`0`, `30px`]) {
      const reserved = () =>
        button.evaluate((node: HTMLElement, padding_inline) => {
          Object.assign(node.style, {
            boxSizing: `content-box`,
            paddingInline: padding_inline,
          })
          const width = node.parentElement?.style.getPropertyValue(`--copy-btn-width`)
          return width === `${node.offsetWidth}px`
        }, padding)
      await expect.poll(reserved, padding).toBe(true)
    }
    // code taller than its pre scrolls inside it, so its horizontal scrollbar stays in view
    await page.locator(`nav:has(+ .code-example) > button`).first().tap()
    const [cut_off, scrolls] = await page
      .locator(`.code-example pre.open > code`)
      .first()
      .evaluate((code) => {
        const pre = code.parentElement as HTMLElement
        pre.style.cssText += `max-height: 80px; transition: none`
        const below =
          code.getBoundingClientRect().bottom - pre.getBoundingClientRect().bottom
        return [below, code.scrollHeight > code.clientHeight]
      })
    expect(cut_off).toBeLessThanOrEqual(0)
    expect(scrolls).toBe(true)
  })
})

test.describe(`without JavaScript`, () => {
  test.use({ javaScriptEnabled: false })

  // the server can't measure a background, so CSS picks black or white text
  test(`active tags have readable text on any background`, async ({ page }) => {
    await page.goto(`/extras`)
    const tag = page.locator(`.tag.active`).first()
    const text_on = (css: string) =>
      tag.evaluate((node, style) => {
        node.setAttribute(`style`, style)
        const context = new OffscreenCanvas(1, 1).getContext(`2d`)
        if (!context) throw new Error(`no 2d context`)
        context.fillStyle = getComputedStyle(node).color
        context.fillRect(0, 0, 1, 1)
        return [...context.getImageData(0, 0, 1, 1).data]
      }, css)
    const [white, black] = [255, 0].map((value) => [value, value, value, 255])
    // without the page's accent color, the tag's own light-dark() default shows
    for (const [colorScheme, text] of [
      [`light`, white],
      [`dark`, black],
    ] as const) {
      await page.emulateMedia({ colorScheme })
      expect(await text_on(`--accent-color: initial`), colorScheme).toEqual(text)
    }
    expect(await text_on(`--tag-color: red`)).toEqual(black) // 5.3:1, white would be 4:1
    expect(await text_on(`--tag-active-bg: gold`)).toEqual(black)
    expect(await text_on(`--tag-active-bg: rgb(0 0 0 / 0.9)`)).toEqual(white)
    // no gray in between, however close to the switch from white to black
    const near_switch = (lum: number) =>
      text_on(`--tag-active-bg: color(xyz-d65 0.17 ${lum} 0.19)`)
    expect(await near_switch(0.17899)).toEqual(white)
    expect(await near_switch(0.179)).toEqual(black)
    // translucent fills keep the inherited color where the backdrop could need it
    for (const [ink, fill, text] of [
      [white, `rgb(255 255 255 / 0.1)`, white],
      [white, `rgb(118 118 118 / 0.6)`, white],
      [white, `rgb(255 255 255 / 0.6)`, black],
      [black, `rgb(0 0 0 / 0.51)`, black],
      [black, `rgb(110 110 110 / 0.6)`, black],
      [black, `rgb(0 0 0 / 0.6)`, white],
      [black, `color(xyz-d65 0 -0.1 0)`, white], // out of gamut, painted black
    ] as const) {
      await tag.evaluate(
        (node, color) => {
          if (node.parentElement) node.parentElement.style.color = color
        },
        `rgb(${ink.slice(0, 3).join(` `)})`,
      )
      expect(await text_on(`--tag-active-bg: ${fill}`), fill).toEqual(text)
    }
  })
})
