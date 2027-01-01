// Real-browser coverage for tooltip layout, top-layer rendering and live updates.
import { expect, test, type Locator, type Page } from '@playwright/test'
import type * as ContrastModule from '../../src/lib/attachments/contrast-color.ts'
import { box_of, bundle_module, center_of, goto } from './helpers.ts'

// the tooltip uses border-box sizing
const measure_tooltip = (tooltip_el: Locator) =>
  tooltip_el.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    // computed lengths are `<number>px` strings — strip the unit for Number()
    const css_px = (css_length: string) => Number(css_length.replace(/px$/, ``))
    const box_adjust =
      css_px(style.paddingLeft) +
      css_px(style.paddingRight) +
      css_px(style.borderLeftWidth) +
      css_px(style.borderRightWidth)
    const content_el = el.querySelector(`.tooltip-content`)
    if (!content_el) throw new Error(`Tooltip has no content element`)
    const content_range = document.createRange()
    content_range.selectNodeContents(content_el)
    return {
      border_box_width: rect.width,
      content_width: rect.width - box_adjust,
      text_width: content_el.getBoundingClientRect().width,
      max_width: css_px(style.maxWidth),
      line_count: content_range.getClientRects().length,
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      viewport_width: globalThis.innerWidth,
      viewport_height: globalThis.innerHeight,
      surface_overflow: style.overflow,
      content_overflow_y: getComputedStyle(content_el).overflowY,
      content_scrolls: content_el.scrollHeight > content_el.clientHeight,
    }
  })

// move off first, so that a tooltip already showing there closes and reopens
const hover_anew = async (page: Page, target: Locator) => {
  await page.mouse.move(0, 0)
  await target.hover()
}

const hover_tooltip = async (
  page: Page,
  button_name: string,
  content_snippet: string,
): Promise<Locator> => {
  const tooltip_el = page.locator(`.custom-tooltip`)
  await hover_anew(page, page.getByRole(`button`, { name: button_name, exact: true }))
  await expect(tooltip_el).toContainText(content_snippet)
  await expect(tooltip_el).toHaveCSS(`opacity`, `1`)
  return tooltip_el
}

// snug: as wide as the rendered text, not the max-width cap
const expect_snug_in_viewport = (
  metrics: Awaited<ReturnType<typeof measure_tooltip>>,
) => {
  expect(Math.abs(metrics.content_width - metrics.text_width)).toBeLessThanOrEqual(3)
  expect(metrics.left).toBeGreaterThanOrEqual(0)
  expect(metrics.top).toBeGreaterThanOrEqual(0)
  expect(metrics.right).toBeLessThanOrEqual(metrics.viewport_width)
  expect(metrics.bottom).toBeLessThanOrEqual(metrics.viewport_height)
}

test.describe(`tooltip layout and lifecycle`, () => {
  test.beforeEach(({ page }) => goto(page, `/attachments/tooltip`))

  test(`tooltips wrap within their max-width, snug to the text`, async ({ page }) => {
    for (const [button_name, snippet, max_width, min_lines, max_lines] of [
      [`Single long word`, `antidisestablishmentarianism`, 280, 1, 1],
      [`Long German word`, `Donaudampfschifffahrtsgesellschaftskapitän`, 280, 2],
      [`Balanced wrapping`, `balanced text wrapping`, 200, 2],
      [`Long text viewport-safe`, `Lorem ipsum`, 220, 5],
    ] as const) {
      await test.step(button_name, async () => {
        const tooltip_el = await hover_tooltip(page, button_name, snippet)
        const metrics = await measure_tooltip(tooltip_el)
        expect(metrics.max_width).toBe(max_width)
        expect(metrics.line_count).toBeGreaterThanOrEqual(min_lines)
        expect(metrics.line_count).toBeLessThanOrEqual(max_lines ?? Infinity)
        expect(metrics.border_box_width).toBeLessThanOrEqual(max_width + 3)
        expect_snug_in_viewport(metrics)
      })
    }

    // content that changes while shown re-wraps in place
    const tooltip_el = await hover_tooltip(page, `Hover me`, `Edit me!`)
    await page
      .getByRole(`button`, { name: `Hover me`, exact: true })
      .locator(`xpath=preceding-sibling::input[1]`)
      .fill(`A much longer reactive tooltip value that must reposition and wrap safely`)
    await expect(tooltip_el).toContainText(`A much longer reactive tooltip value`)
    expect_snug_in_viewport(await measure_tooltip(tooltip_el))
  })

  test(`scroll-boundary demo flips between vertical edges`, async ({ page }) => {
    const button = page.getByRole(`button`, {
      name: `Click, then scroll me past the edges`,
    })
    const boundary = button.locator(
      `xpath=ancestor::div[contains(@style, "overflow: auto")][1]`,
    )
    const tooltip_el = page.locator(`.custom-tooltip`)

    await button.focus()
    await expect(tooltip_el).toHaveAttribute(`data-placement`, `top`)

    await boundary.evaluate((element) => (element.scrollTop = element.scrollHeight))
    await expect(tooltip_el).toHaveAttribute(`data-placement`, `bottom`)
  })

  test(`narrow viewports keep the top-layer tooltip and shifted arrow on screen`, async ({
    page,
  }) => {
    const button_name = `Long text viewport-safe`
    await page.setViewportSize({ width: 360, height: 560 })
    const button = page.getByRole(`button`, { name: button_name, exact: true })
    await button.evaluate((element) =>
      element.style.setProperty(`--tooltip-max-height`, `80px`),
    )
    const tooltip_el = await hover_tooltip(page, button_name, `Lorem ipsum`)
    const metrics = await measure_tooltip(tooltip_el)
    // the 8px viewport padding, less a pixel for sub-pixel rounding
    expect(metrics.left).toBeGreaterThanOrEqual(7)
    expect(metrics.right).toBeLessThanOrEqual(metrics.viewport_width - 7)
    expect(await tooltip_el.evaluate((element) => element.matches(`:popover-open`))).toBe(
      true,
    )

    const arrow = tooltip_el.locator(`.custom-tooltip-arrow`)
    const [button_center, arrow_center, placement] = await Promise.all([
      center_of(button),
      center_of(arrow),
      tooltip_el.getAttribute(`data-placement`),
    ])
    await expect(tooltip_el.locator(`[class^="custom-tooltip-arrow"]`)).toHaveCount(1)
    expect(metrics).toMatchObject({
      surface_overflow: `visible`,
      content_overflow_y: `auto`,
      content_scrolls: true,
    })
    const cross_axis = placement === `top` || placement === `bottom` ? `x` : `y`
    expect(
      Math.abs(arrow_center[cross_axis] - button_center[cross_axis]),
    ).toBeLessThanOrEqual(3)
  })

  const placement_demo = (page: Page) => {
    const demo = page.locator(`#attachments-tooltip-placement`)
    const tooltip_el = page.locator(`.custom-tooltip`)
    return {
      demo,
      button: demo.getByRole(`button`, { name: `Hover the target` }),
      tooltip_el,
      arrow: tooltip_el.locator(`.custom-tooltip-arrow`),
    }
  }

  // The arrow's insets resolve against the padding box while its geometry is measured in
  // border-box space, so both axes must add the border back — transparent ones included.
  test(`arrow tip clears and centers on the trigger on every side, bordered or not`, async ({
    page,
  }) => {
    const { demo, button, tooltip_el, arrow } = placement_demo(page)
    for (const border of [`unset`, `4px solid transparent`]) {
      await button.evaluate(
        (element, value) => element.style.setProperty(`--tooltip-border`, value),
        border,
      )
      for (const placement of [`top`, `right`, `bottom`, `left`] as const) {
        await demo.getByLabel(`placement`).selectOption(placement)
        await hover_anew(page, button)
        await expect(tooltip_el).toHaveAttribute(`data-placement`, placement)
        await expect(tooltip_el).toHaveCSS(`opacity`, `1`)

        const [button_center, arrow_center, arrow_box, surface_box] = await Promise.all([
          center_of(button),
          center_of(arrow),
          box_of(arrow),
          box_of(tooltip_el),
        ])
        const side = `${placement} arrow with border ${border}`
        // a square rotated 45° has a bounding box centred on its tip, so the box's cross axis
        // gives the tip's position and its leading edge the tip itself
        const cross_axis = placement === `top` || placement === `bottom` ? `x` : `y`
        expect(
          Math.abs(arrow_center[cross_axis] - button_center[cross_axis]),
          `${side} off the trigger's center`,
        ).toBeLessThanOrEqual(0.75) // Safari moves a turned box by up to 0.6px
        // the tip stands the default 6px --tooltip-arrow-size clear of the surface
        const protrusion = {
          top: arrow_box.y + arrow_box.height - surface_box.y - surface_box.height,
          bottom: surface_box.y - arrow_box.y,
          left: arrow_box.x + arrow_box.width - surface_box.x - surface_box.width,
          right: surface_box.x - arrow_box.x,
        }[placement]
        expect(protrusion, `${side} protrusion`).toBeCloseTo(6, 0)
      }
    }
  })

  // The arrow copies the border and clears the corners of the side it hangs off. Every
  // --tooltip-* shorthand sets all four alike, so only a consumer stylesheet can tell them apart.
  test(`the arrow follows the side it hangs off, not the top`, async ({ page }) => {
    const radius = 80
    await page.addStyleTag({
      // a rule, not an inline style: the surface rewrites its own cssText on every open.
      // min-width leaves the clamp somewhere to put the tip short of the centre fallback.
      content: `.custom-tooltip { border-bottom: 6px solid rgb(255, 0, 0) !important;
        border-radius: 0 0 ${radius}px ${radius}px !important; min-width: 400px !important }`,
    })
    const { demo, button, tooltip_el, arrow } = placement_demo(page)
    await demo.getByLabel(`placement`).selectOption(`top`)
    await demo.getByLabel(`align`).selectOption(`start`) // pull the tip toward the curve
    await hover_anew(page, button)
    await expect(tooltip_el).toHaveAttribute(`data-placement`, `top`)

    // the legs (the rotated square's top and right) draw it; the base side stays transparent
    await expect(arrow).toHaveCSS(`border-top-color`, `rgb(255, 0, 0)`)
    await expect(arrow).toHaveCSS(`border-right-color`, `rgb(255, 0, 0)`)
    await expect(arrow).toHaveCSS(`border-bottom-color`, `rgba(0, 0, 0, 0)`)
    await expect(arrow).toHaveCSS(`border-top-width`, `6px`)
    const [arrow_box, box] = await Promise.all([box_of(arrow), box_of(tooltip_el)])
    expect(
      arrow_box.x + arrow_box.width / 2 - box.x,
      `tip inside the corner`,
    ).toBeGreaterThanOrEqual(radius)
    // still 6px proud: unlike the colour this survives reading the wrong border, so it is the
    // one guard that the arrow's size and inset come off the SAME side
    expect(arrow_box.y + arrow_box.height - box.y - box.height).toBeCloseTo(6, 0)
  })

  // The arrow's base sits on the surface's inner border edge, its fill hiding the surface
  // border there. Device-pixel snapping at some sub-pixel offsets (on 2x displays) let a
  // translucent border show through as a line across the base.
  test.describe(() => {
    test.use({ deviceScaleFactor: 2 })
    test(`no surface border shows across the arrow's base at any sub-pixel offset`, async ({
      page,
    }) => {
      await page.addStyleTag({
        content: `.custom-tooltip { border: 1px solid rgba(255, 255, 255, 0.3) !important;
          background: rgb(42, 42, 46) !important; transition: none !important }`,
      })
      const { demo, button, tooltip_el, arrow } = placement_demo(page)
      await demo.getByLabel(`placement`).selectOption(`top`)
      await hover_anew(page, button)
      await expect(tooltip_el).toHaveAttribute(`data-placement`, `top`)
      await expect(tooltip_el).toHaveCSS(`opacity`, `1`)
      // brightest red of the first 2px (fill) and last 4px (around the base) of an 8px tall
      // screenshot strip, decoded in the page (no image library)
      const brightest = async (x: number, y: number, width: number) =>
        page.evaluate(
          async (data) => {
            const img = new Image()
            img.src = `data:image/png;base64,${data}`
            await img.decode()
            const ctx = new OffscreenCanvas(img.width, img.height).getContext(`2d`)
            if (!ctx) throw new Error(`No 2d context`)
            ctx.drawImage(img, 0, 0)
            const max_red = (top: number, height: number) => {
              const { data: pixels } = ctx.getImageData(0, top, img.width, height)
              return Math.max(...pixels.filter((_value, idx) => idx % 4 === 0))
            }
            return { fill: max_red(0, 4), base: max_red(8, 8) } // 2 device px per CSS px
          },
          (await page.screenshot({ clip: { x, y, width, height: 8 } })).toString(
            `base64`,
          ),
        )
      const seams: string[] = []
      const padding = await tooltip_el.evaluate(
        (el) => getComputedStyle(el).paddingBottom,
      )
      const fractions = [0, 0.2, 0.4, 0.5, 0.6, 0.8]
      for (const [offset, extra_height] of fractions.flatMap((dy) =>
        fractions.map((dh) => [dy, dh]),
      )) {
        // both the surface's position and its height (where the arrow's base sits) go fractional
        await tooltip_el.evaluate(
          (el, [dy, dh, pad]) => {
            el.style.marginTop = `${dy}px`
            el.style.paddingBottom = `calc(${pad} + ${dh}px)`
          },
          [offset, extra_height, padding] as const,
        )
        const [arrow_box, box] = await Promise.all([box_of(arrow), box_of(tooltip_el)])
        // the middle half of the base, clear of the legs, across the surface's bottom border
        const x = Math.round(arrow_box.x + arrow_box.width * 0.375)
        const width = Math.round(arrow_box.width / 4)
        const bottom = Math.floor(box.y + box.height)
        const { fill, base } = await brightest(x, bottom - 6, width)
        // a clean base is fill throughout; a seam is the lighter border mixed in
        if (base - fill > 10) {
          seams.push(
            `+${offset}px, +${extra_height}px tall: base ${base} vs fill ${fill}`,
          )
        }
      }
      expect(seams).toEqual([])
    })
  })
})

const bundle_contrast_module = () =>
  bundle_module(`attachments/contrast-color.ts`, `contrast_module`)

// happy-dom leaves assignedSlot unset, so slotted composition needs a real browser
test(`contrast_color walks slotted content through the slot's painted wrapper`, async ({
  page,
}) => {
  const code = await bundle_contrast_module()
  await page.setContent(`<div id="host" style="background: rgb(250, 250, 250)"></div>`)
  await page.addScriptTag({ content: code })
  const walked = await page.evaluate(() => {
    const host = document.querySelector(`#host`)
    if (!host) throw new Error(`missing #host`)
    const wrapper = document.createElement(`div`)
    wrapper.style.background = `rgb(10, 10, 10)`
    wrapper.append(document.createElement(`slot`))
    host.attachShadow({ mode: `open` }).append(wrapper)
    const node = document.createElement(`span`)
    host.append(node)
    const { contrast_color, get_bg_color } = (
      globalThis as unknown as { contrast_module: typeof ContrastModule }
    ).contrast_module
    contrast_color()(node)
    return {
      slotted: node.assignedSlot?.parentElement === wrapper,
      bg_color: get_bg_color(node),
      color: node.style.color,
    }
  })
  expect(walked).toEqual({ slotted: true, bg_color: `rgb(10, 10, 10)`, color: `white` })
})

// computed style resolves what the syntax parser can't, against the root's color-scheme, the
// canvas paints it to 8-bit sRGB, and an unpainted page shows the browser's own (dark) canvas
test(`parse_color and get_bg_color resolve browser-only colors and the dark page canvas`, async ({
  page,
}) => {
  const code = await bundle_contrast_module()
  // neither forced colors nor page CSS may reach the probe reading a color
  await page.emulateMedia({ colorScheme: `dark`, forcedColors: `active` })
  await page.setContent(
    `<html style="color-scheme: light dark"><style>* { color: green !important }</style><body><span></span><p style="background: oklch(0.3 0.1 200)"><i></i></p></body></html>`,
  )
  await page.addScriptTag({ content: code })
  // mid-gamut colors, where a wrong conversion matrix (skipping the D50 adaptation above
  // all) would land far off; a translucent one reads back un-premultiplied
  const colors = [
    `color-mix(in srgb, red 50%, blue)`,
    `light-dark(red, blue)`,
    `oklch(0.7 0.15 30)`,
    `lab(50 40 -30)`,
    `hwb(45 60% 10%)`,
    `color(display-p3 0.8 0.2 0.4)`,
    `color(a98-rgb 0.6 0.3 0.8)`,
    `color(xyz-d50 0.3 0.4 0.2)`,
    `color(srgb 1 0 0 / 0.5)`,
    `navy`,
    `light-dark(blue, rgb(200 100 50 / 0.3))`,
    `currentcolor`,
  ]
  const resolved = await page.evaluate((inputs) => {
    const { contrast_color, get_bg_color, parse_color } = (
      globalThis as unknown as { contrast_module: typeof ContrastModule }
    ).contrast_module
    const [node, painted] = [`span`, `i`].map((tag) =>
      document.querySelector<HTMLElement>(tag),
    )
    if (!node || !painted) throw new Error(`missing span or i`)
    contrast_color()(node)
    contrast_color()(painted) // over the oklch() paragraph
    return {
      parsed: inputs.map(parse_color),
      page: get_bg_color(node),
      text: node.style.color,
      painted_text: painted.style.color,
    }
  }, colors)
  expect(resolved.parsed).toEqual([
    [128, 0, 128, 1],
    [0, 0, 255, 1], // the dark branch, from the root's color-scheme
    [237, 118, 101, 1],
    [165, 91, 171, 1],
    [230, 210, 153, 1],
    [222, 24, 101, 1],
    [175, 75, 209, 1],
    [122, 184, 127, 1],
    [255, 0, 0, 128 / 255],
    [0, 0, 128, 1],
    [200, 100, 50, 0.3], // computed to rgb(), read as text: the canvas reads 199, 99, 50, 77 / 255
    null, // the canvas would paint it black, so it never gets there
  ])
  expect(resolved.painted_text).toBe(`white`)
  expect(resolved.page).not.toBe(`rgb(255 255 255)`)
  expect(resolved.text).toBe(`white`)
})
