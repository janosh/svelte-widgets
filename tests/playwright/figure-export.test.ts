// Real-browser coverage for figure export: computed stylesheet values and laid-out overlays
import { expect, test, type Page } from '@playwright/test'
import type * as FigureExport from '../../src/lib/figure-export/index.ts'
import { bundle_module, goto } from './helpers.ts'

type Module = { figure_export: typeof FigureExport }

let bundle: Promise<string> | undefined
const load_figure_export = async (page: Page, html: string): Promise<void> => {
  bundle ??= bundle_module(`figure-export/index.ts`, `figure_export`)
  // a real http document, so computed url() values resolve as they would on a site
  await page.route(`https://figure.test/`, (route) =>
    route.fulfill({ contentType: `text/html`, body: `<!doctype html>${html}` }),
  )
  await page.goto(`https://figure.test/`)
  await page.addScriptTag({ content: await bundle })
}
// exports the matching figure and returns a handle to the file's parsed <svg>
const export_svg = (page: Page, selector: string) =>
  page.evaluateHandle(async (figure_selector) => {
    const { export_figure } = (globalThis as unknown as Module).figure_export
    const figure = document.querySelector<HTMLElement | SVGSVGElement>(figure_selector)
    if (!figure) throw new Error(`missing ${figure_selector}`)
    const markup = await (await export_figure(figure, { format: `svg` })).text()
    return new DOMParser().parseFromString(markup, `image/svg+xml`).documentElement
  }, selector)

test(`exports a stylesheet clip-path with its reference renamed alongside the clipPath`, async ({
  page,
}) => {
  await load_figure_export(
    page,
    `<style>.plot { clip-path: url(#plot-clip) }</style>
    <svg viewBox="0 0 100 100" width="100" height="100">
      <defs><clipPath id="plot-clip"><rect width="50" height="50"/></clipPath>
      <clipPath id="authored-clip"><rect width="20" height="20"/></clipPath></defs>
      <g class="plot"><rect width="100" height="100" fill="red"/></g>
      <g clip-path="url(#authored-clip)"><rect width="100" height="100" fill="blue"/></g>
    </svg>`,
  )
  const exported = await export_svg(page, `svg`)
  const clips = await exported.evaluate((svg_root) =>
    // each group's clip-path must name a clipPath in the file, with the expected rect
    [...svg_root.querySelectorAll(`g`)].map((group) => {
      const ref = /url\(["']?#(?<id>[^"')]+)["']?\)/.exec(
        group.getAttribute(`clip-path`) ?? ``,
      )?.groups?.id
      return (
        ref && svg_root.querySelector(`clipPath[id="${ref}"] rect`)?.getAttribute(`width`)
      )
    }),
  )
  expect(clips).toEqual([`50`, `20`])
})

// overlay boxes are measured in CSS px, so a viewBox scaling or offsetting user units must
// map them back: the file re-rendered at the original size must reproduce their screen boxes
for (const [viewbox, size] of [
  [`0 0 1000 500`, `width: 500px; height: 250px`],
  [`-100 -50 1000 500`, `width: 500px; height: 500px`], // meet letterboxes vertically
  [`0 0 2 1`, `width: 1200px; height: 600px`], // a 1/600 scale rounding would skew
  [`0 0 400 300`, `width: 400px; height: 300px`], // user units = px
]) {
  test(`overlays keep their screen boxes in viewBox=${viewbox} at ${size}`, async ({
    page,
  }) => {
    await load_figure_export(
      page,
      `<body style="margin: 0"><div style="position: relative; ${size}">
        <svg viewBox="${viewbox}" style="display: block; ${size}"></svg>
        <div data-export-overlay style="position: absolute; left: 100px; top: 50px; width: 50px; height: 20px; background: red; font-size: 10px">
          <span style="background: blue">label</span>
        </div>
      </div></body>`,
    )
    const exported = await export_svg(page, `svg`)
    const boxes = await exported.evaluate((svg_root, style) => {
      const [svg, ...live] = document.querySelectorAll(`svg, [data-export-overlay], span`)
      svg_root.setAttribute(`style`, `display: block; ${style}`)
      const host = document.createElement(`div`)
      host.style.cssText = `position: absolute; left: 0; top: 0`
      host.append(svg_root)
      document.body.append(host)
      const relative = (rect: DOMRect, origin: DOMRect) =>
        [rect.x - origin.x, rect.y - origin.y, rect.width, rect.height].map(Math.round)
      return {
        transform: svg_root.querySelector(`g`)?.getAttribute(`transform`) ?? null,
        live: live.map((el) =>
          relative(el.getBoundingClientRect(), svg.getBoundingClientRect()),
        ),
        exported: [...svg_root.querySelectorAll(`rect`)].map((rect) =>
          relative(rect.getBoundingClientRect(), svg_root.getBoundingClientRect()),
        ),
      }
    }, size)
    expect(boxes.exported).toEqual(boxes.live)
    // user units already in px leave the overlay untransformed
    if (viewbox === `0 0 400 300`) expect(boxes.transform).toBeNull()
  })
}

// A figure of canvases under HTML rasterizes as one image: each canvas at its box (repainted
// or re-rendered at the export resolution where it says how), HTML redrawn over them
for (const format of [`png`, `webp`, `jpeg`] as const) {
  test(`a figure of canvases under HTML exports as one ${format}`, async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === `webkit` && format === `webp`, `Safari can't encode WebP`)
    await load_figure_export(
      page,
      `<body style="margin: 0"><div class="figure" style="position: relative; width: 40px; height: 20px">
        <canvas class="frame" width="40" height="20" style="position: absolute; width: 40px; height: 20px"></canvas>
        <canvas class="layer" width="10" height="10" style="position: absolute; left: 30px; top: 10px; width: 10px; height: 10px"></canvas>
        <div style="position: absolute; left: 0; top: 0; width: 10px; height: 10px; background: rgb(0, 0, 255)"></div>
        <button style="position: absolute; left: 20px; top: 0">x</button>
      </div></body>`,
    )
    const exported = await page.evaluate(async (raster_format) => {
      const { export_figure, set_export_renderer } = (globalThis as unknown as Module)
        .figure_export
      const [frame, layer] = document.querySelectorAll(`canvas`)
      const fill = (canvas: HTMLCanvasElement, color: string, width: number) => {
        const ctx = canvas.getContext(`2d`)
        if (!ctx) throw new Error(`no 2d context`)
        ctx.fillStyle = color
        ctx.fillRect(0, 0, width, canvas.height)
      }
      fill(frame, `rgb(255, 0, 0)`, frame.width / 2) // left half only
      // the layer's screen pixels are stale: its renderer draws the export frame in green
      fill(layer, `rgb(0, 0, 0)`, layer.width)
      const dpis: number[] = []
      set_export_renderer(layer, (dpi) => {
        dpis.push(dpi)
        const scale = dpi / 72
        const target = new OffscreenCanvas(layer.width * scale, layer.height * scale)
        const ctx = target.getContext(`2d`)
        if (!ctx) throw new Error(`no 2d context`)
        ctx.fillStyle = `rgb(0, 255, 0)`
        ctx.fillRect(0, 0, target.width, target.height)
        return target.convertToBlob()
      })
      const figure = document.querySelector<HTMLElement>(`.figure`)
      if (!figure) throw new Error(`missing figure`)
      const blob = await export_figure(figure, {
        format: raster_format,
        dpi: 144,
        quality: 1,
        background: `rgb(255, 255, 255)`,
      })
      const bitmap = await createImageBitmap(blob)
      const decoded = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(`2d`)
      if (!decoded) throw new Error(`no 2d context`)
      decoded.drawImage(bitmap, 0, 0)
      // export px (2x CSS) at: the HTML overlay, the bare frame, the backdrop, the layer
      const points = [
        [5, 5],
        [30, 30],
        [50, 10],
        [65, 30],
      ]
      return {
        type: blob.type,
        size: [bitmap.width, bitmap.height],
        pixels: points.map(([x, y]) => [...decoded.getImageData(x, y, 1, 1).data]),
        dpis,
      }
    }, format)
    expect(exported.type).toBe(`image/${format}`)
    expect(exported.size).toEqual([80, 40])
    expect(exported.dpis).toEqual([144])
    const expected = [
      [0, 0, 255],
      [255, 0, 0],
      [255, 255, 255],
      [0, 255, 0],
    ]
    // lossy encoders may move a flat color by a few levels
    const tolerance = format === `png` ? 0 : 6
    exported.pixels.forEach(([red, green, blue, alpha], idx) => {
      expect(alpha, `alpha of point ${idx}`).toBe(255)
      ;[red, green, blue].forEach((channel, channel_idx) =>
        expect(
          Math.abs(channel - expected[idx][channel_idx]),
          `point ${idx} is ${[red, green, blue]}`,
        ).toBeLessThanOrEqual(tolerance),
      )
    })
  })
}

// a canvas embedded at the export resolution keeps its pixels: nothing resamples it
test(`a canvas re-rendered for export lands pixel for pixel in the PNG`, async ({
  page,
}) => {
  await load_figure_export(
    page,
    `<body style="margin: 0"><div class="figure" style="position: relative; width: 64px; height: 48px">
      <canvas width="64" height="48" style="display: block; width: 64px; height: 48px"></canvas>
    </div></body>`,
  )
  const max_diff = await page.evaluate(async () => {
    const { export_figure, set_export_renderer } = (globalThis as unknown as Module)
      .figure_export
    const canvas = document.querySelector(`canvas`)
    const figure = document.querySelector<HTMLElement>(`.figure`)
    if (!canvas || !figure) throw new Error(`missing figure`)
    // a checkerboard of 1px noise cells: any resampling blurs neighbors into each other
    const render = (dpi: number) => {
      const [width, height] = [64, 48].map((len) => Math.round((len * dpi) / 72))
      const target = new OffscreenCanvas(width, height)
      const ctx = target.getContext(`2d`)
      if (!ctx) throw new Error(`no 2d context`)
      const image = ctx.createImageData(width, height)
      for (let idx = 0; idx < image.data.length; idx += 4) {
        const cell = idx / 4
        image.data.set(
          [(cell * 37) % 256, (cell * 91) % 256, (cell * 13) % 256, 255],
          idx,
        )
      }
      ctx.putImageData(image, 0, 0)
      return target
    }
    set_export_renderer(canvas, (dpi) => render(dpi).convertToBlob())
    const read = async (source: ImageBitmap | OffscreenCanvas) => {
      const target = new OffscreenCanvas(source.width, source.height)
      const ctx = target.getContext(`2d`)
      if (!ctx) throw new Error(`no 2d context`)
      ctx.drawImage(source, 0, 0)
      return ctx.getImageData(0, 0, source.width, source.height).data
    }
    const diffs: Record<number, number> = {}
    for (const dpi of [72, 144, 300]) {
      const exported = await read(
        await createImageBitmap(await export_figure(figure, { format: `png`, dpi })),
      )
      const direct = await read(render(dpi))
      if (exported.length !== direct.length)
        throw new Error(`size mismatch at ${dpi} DPI`)
      let worst = 0
      for (let idx = 0; idx < direct.length; idx++)
        worst = Math.max(worst, Math.abs(exported[idx] - direct[idx]))
      diffs[dpi] = worst
    }
    return diffs
  })
  expect(max_diff).toEqual({ 72: 0, 144: 0, 300: 0 })
})

// HTML redraws from its layout: a wrapped label gets a line of text per laid-out line, an
// outlined one its stroke, and borders theirs (one box where uniform, else a line per side)
test(`HTML figures keep wrapped text on its lines, its outline and borders`, async ({
  page,
}) => {
  await load_figure_export(
    page,
    `<body style="margin: 0"><div class="figure" style="width: 120px; font: 16px/20px monospace">
      <p style="margin: 0; width: 60px; border: 2px solid rgb(255, 0, 0); border-radius: 6px; box-sizing: border-box; -webkit-text-stroke: 3px transparent">one two-three</p>
      <p style="margin: 0; height: 20px; border-bottom: 4px solid rgb(0, 0, 255); -webkit-text-stroke: 0.25em rgb(0, 255, 0); paint-order: stroke">flat</p>
      <p style="margin: 0; width: 50px">soft&shy;ware</p>
    </div></body>`,
  )
  const exported = await export_svg(page, `.figure`)
  const drawn = await exported.evaluate((svg_root) => {
    const attrs = (element: Element, names: string[]) =>
      names.map((name) => element.getAttribute(name)).join(` `)
    return {
      text: [...svg_root.querySelectorAll(`text`)].map(
        (text) => `${text.textContent} @ ${text.getAttribute(`x`)}`,
      ),
      outlined: [...svg_root.querySelectorAll(`text[stroke]`)].map(
        (text) =>
          `${text.textContent} ${attrs(text, [`stroke`, `stroke-width`, `paint-order`])}`,
      ),
      text_y: [...svg_root.querySelectorAll(`text`)].map((text) =>
        Number(text.getAttribute(`y`)),
      ),
      box: [...svg_root.querySelectorAll(`rect`)].map((rect) =>
        attrs(rect, [`x`, `y`, `width`, `height`, `rx`, `stroke`, `stroke-width`]),
      ),
      line: [...svg_root.querySelectorAll(`line`)].map((line) =>
        attrs(line, [`x1`, `y1`, `x2`, `y2`, `stroke`, `stroke-width`]),
      ),
    }
  })
  const { text_y, ...marks } = drawn
  expect(marks).toEqual({
    // 60px holds one 5-6 character word (or half of one broken at its hyphen) per 20px line,
    // inside the 2px border
    text: [`one @ 2`, `two- @ 2`, `three @ 2`, `flat @ 0`, `soft\u{AD} @ 0`, `ware @ 0`],
    outlined: [`flat rgb(0, 255, 0) 4 stroke`],
    box: [`1 1 58 62 5 rgb(255, 0, 0) 2`],
    line: [`0 86 120 86 rgb(0, 0, 255) 4`],
  })
  // each line's text sits mid-line (10px into its 20px line). A font whose glyph box is an
  // odd number of pixels tall (Linux's monospace on CI) centers half a pixel off.
  for (const [idx, middle] of [12, 32, 52, 74, 98, 118].entries())
    expect(Math.abs(text_y[idx] - middle), `line ${idx + 1}`).toBeLessThanOrEqual(0.5)
})

// Turned or indented text, polygon clips and round corners have to cover the pixels they cover
// on the page, so the page and its export are compared as images.
test(`HTML figures look like the page`, async ({ page }) => {
  const cells = [
    `<p style="writing-mode: vertical-rl; letter-spacing: 3px">down</p>`,
    `<p style="writing-mode: vertical-rl; transform: rotate(180deg)">up</p>`,
    `<p style="writing-mode: vertical-lr; height: 50px">two lines</p>`,
    `<p style="writing-mode: sideways-lr">side</p>`,
    `<p style="rotate: -90deg">left</p>`,
    `<p style="transform: translateX(5px) rotate(30deg)">tilt</p>`,
    `<div style="transform: rotate(90deg)"><div style="position: relative"><p style="rotate: 90deg">twice</p></div></div>`,
    `<p><span style="transform: rotate(90deg)">inline</span></p>`,
    `<div style="height: 60px; background: rgb(255, 0, 0); clip-path: polygon(0 0, 100% 0, 0 100%)"></div>`,
    `<div style="height: 60px; background: rgb(0, 0, 255); clip-path: polygon(evenodd, 50% 0, 80% 100%, 0 20px, calc(100% - 20px) 35%, 20% 100%)">cut</div>
      <span>after</span>`,
    `<p>a<b>b</b> c</p>`,
    `<div style="width: 40px; height: 40px; border-radius: min(50%, 8px) / 50%; overflow: hidden; background: rgb(0, 0, 0)"><div style="height: 40px; background: rgb(0, 0, 0)"></div></div>
      <div style="width: 78px; height: 46px; border-radius: calc(infinity * 1px); background: rgb(0, 0, 0)"></div>`,
  ]
  await load_figure_export(
    page,
    `<style>body { margin: 0; background: white }
      .figure { display: grid; grid-template-columns: repeat(6, 80px); font: 16px/20px monospace }
      .cell { height: 90px } p { margin: 10px; width: fit-content }</style>
    <div class="figure">${cells.map((cell) => `<div class="cell">${cell}</div>`).join(``)}</div>`,
  )
  const clip = { x: 0, y: 0, width: 480, height: 180 }
  const on_page = (await page.screenshot({ clip })).toString(`base64`)
  const exported = await export_svg(page, `.figure`)
  await exported.evaluate((svg_root) => document.body.replaceChildren(svg_root))
  const redrawn = (await page.screenshot({ clip })).toString(`base64`)
  // share of each cell's inked pixels (either image) that differ between the two by half a
  // channel or more once both are blurred past antialiasing
  const mismatch = await page.evaluate(
    async ([one, other]) => {
      const pixels = await Promise.all(
        [one, other].map(async (image) => {
          const blob = await (await fetch(`data:image/png;base64,${image}`)).blob()
          const ctx = new OffscreenCanvas(480, 180).getContext(`2d`)
          if (!ctx) throw new Error(`no 2d context`)
          ctx.drawImage(await createImageBitmap(blob), 0, 0)
          const { data } = ctx.getImageData(0, 0, 480, 180)
          let green = Float32Array.from(
            { length: 480 * 180 },
            (_, idx) => data[4 * idx + 1],
          )
          // two 5px means along x, then along y (Safari's canvas has no blur filter)
          for (const stride of [1, 1, 480, 480])
            green = green.map((_, idx, prev) => {
              let sum = 0
              for (let off = -2; off <= 2; off++) sum += prev[idx + off * stride] ?? 255
              return sum / 5
            })
          return green
        }),
      )
      const counts = Array.from({ length: 12 }, () => ({ ink: 0, off: 0 }))
      for (let idx = 0; idx < 480 * 180; idx++) {
        const cell = counts[Math.floor(idx / 480 / 90) * 6 + Math.floor((idx % 480) / 80)]
        const [page_green, file_green] = pixels.map((green) => green[idx])
        if (Math.min(page_green, file_green) < 200) cell.ink++
        if (Math.abs(page_green - file_green) > 40) cell.off++
      }
      return counts.map(({ ink, off }) => (ink ? off / ink : Infinity))
    },
    [on_page, redrawn],
  )
  for (const [idx, share] of mismatch.entries())
    expect.soft(share, cells[idx]).toBeLessThan(0.03)
})

// A figure on a scaled or zoomed page (a slide, a preview) exports as if it weren't
for (const style of [`transform: scale(0.5)`, `transform: scale(2)`, `zoom: 2`]) {
  test(`figures export at their own size under ${style}`, async ({ page }) => {
    await load_figure_export(
      page,
      `<body style="margin: 0"><div class="stage" style="width: 200px; transform-origin: 0 0">
        <div class="figure" style="position: relative; width: 200px; height: 100px; font: 16px/20px monospace">
          <svg viewBox="0 0 200 100" width="200" height="100" style="display: block"></svg>
          <div data-export-overlay style="position: absolute; left: 20px; top: 10px; width: 80px; border: 2px solid red; border-radius: 6px">
            two words here
          </div>
        </div>
      </div></body>`,
    )
    const describe = async (selector: string) =>
      (await export_svg(page, selector)).evaluate((svg_root) =>
        [svg_root, ...svg_root.querySelectorAll(`rect, text`)].map((element) => {
          const own = (name: string) =>
            (element.getAttribute(name) ?? ``).replaceAll(/[\d.]+/g, (num) =>
              String(Math.round(Number(num))),
            )
          const names = [`viewBox`, `x`, `y`, `width`, `height`, `rx`, `font-size`]
          return [element.localName, ...names.map(own)].join(` `)
        }),
      )
    for (const selector of [`.figure`, `svg`]) {
      const stage = page.locator(`.stage`)
      await stage.evaluate((element) => (element.style.cssText = `transform-origin: 0 0`))
      const plain = await describe(selector)
      expect(plain.filter((mark) => mark.startsWith(`text`))).toHaveLength(3)
      await stage.evaluate(
        (element, css) => (element.style.cssText = `transform-origin: 0 0; ${css}`),
        style,
      )
      expect(await describe(selector), selector).toEqual(plain)
    }
  })
}

// A tilt widens an element's box on screen without scaling what's in it, and its offset sizes
// are whole px
test(`overlays keep their text size when tilted or thin, and draw nothing when scaled to 0`, async ({
  page,
}) => {
  const styles = {
    'rotate: 10deg': 16,
    'transform: rotate(-45deg)': 16,
    'width: 1.5px': 16,
    'transform: scale(0.5) rotate(30deg)': 8,
    'scale: 2 0.5': 16, // by area
  }
  const overlay = (style: string, html: string) =>
    `<div data-export-overlay style="position: absolute; font: 16px monospace; ${style}">${html}</div>`
  await load_figure_export(
    page,
    `<div class="figure" style="position: relative">
      <svg viewBox="0 0 200 100" width="200" height="100"></svg>
      ${Object.keys(styles)
        .map((style) => overlay(style, `text`))
        .join(``)}
      ${overlay(`transform: scale(0)`, `<svg width="10" height="10"><path d="M0 0H9"/></svg>`)}
    </div>`,
  )
  const exported = await export_svg(page, `.figure > svg`)
  const { sizes, markup } = await exported.evaluate((svg_root) => ({
    sizes: [...svg_root.querySelectorAll(`text`)].map((text) => {
      const { a, b, c, d } = new DOMMatrix(
        text.closest(`g[transform]`)?.getAttribute(`transform`) ?? ``,
      )
      return Number(text.getAttribute(`font-size`)) * Math.sqrt(a * d - b * c)
    }),
    markup: svg_root.outerHTML,
  }))
  const expected = Object.values(styles)
  expect(sizes).toHaveLength(expected.length)
  for (const [idx, size] of sizes.entries()) expect(size).toBeCloseTo(expected[idx], 3)
  expect(markup).not.toMatch(/NaN|Infinity/)
})

// A non-scaling stroke keeps its width in px of the file, so a raster has to scale it along
test(`non-scaling strokes keep their width and dashes at every DPI`, async ({ page }) => {
  await load_figure_export(
    page,
    `<svg viewBox="0 0 100 100" width="100" height="100">
      <g stroke="black" stroke-width="4" vector-effect="non-scaling-stroke">
        <path d="M0 20H100" vector-effect="non-scaling-stroke"/>
        <path d="M0 60H100" vector-effect="non-scaling-stroke" stroke-dasharray="20 40" stroke-dashoffset="10"/>
        <path d="M0 90H100"/>
      </g>
    </svg>`,
  )
  const inked = await page.evaluate(async () => {
    const { export_figure } = (globalThis as unknown as Module).figure_export
    const svg = document.querySelector(`svg`)
    if (!svg) throw new Error(`missing svg`)
    const export_px = async (dpi: number) => {
      const bitmap = await createImageBitmap(
        await export_figure(svg, { format: `png`, dpi, background: `white` }),
      )
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(`2d`)
      if (!ctx) throw new Error(`no 2d context`)
      ctx.drawImage(bitmap, 0, 0)
      const ink = (...area: [number, number, number, number]) => {
        const { data } = ctx.getImageData(...area)
        let sum = 0
        for (let idx = 0; idx < data.length; idx += 4) sum += 1 - data[idx] / 255
        return sum
      }
      const half = Math.round(bitmap.height * 0.4)
      // the first line's width, then the length of the dashes (30) and of the line that only
      // inherits its width, in px at 72 DPI
      const scale = dpi / 72
      return [
        ink(Math.round(bitmap.width / 2), 0, 1, half) / scale,
        ink(0, half, bitmap.width, bitmap.height - half) / (4 * scale ** 2),
      ]
    }
    return [await export_px(72), await export_px(300)]
  })
  for (const [stroke_width, length] of inked) {
    expect(stroke_width).toBeCloseTo(4, 0)
    expect(Math.abs(length - 130)).toBeLessThan(2) // rasters are whole px wide
  }
})

// a description makes a column's name a button, which exports leave out elsewhere
test(`table exports name their described columns`, async ({ page }) => {
  await goto(page, `/table`)
  await page.addScriptTag({
    content: await bundle_module(`figure-export/index.ts`, `figure_export`),
  })
  const described = page.locator(`table:has(th [data-export-only])`).first()
  await described.evaluate((table) => (table.id = `described`))
  const exported = await export_svg(page, `#described`)
  const drawn = await exported.evaluate((svg_root) =>
    [...svg_root.querySelectorAll(`text`)].map((text) => text.textContent),
  )
  const names = await described.locator(`th [data-export-only]`).allInnerTexts()
  expect(names.length).toBeGreaterThan(0)
  expect(drawn).toEqual(expect.arrayContaining(names))
})

// A box that cuts off its overflow (a scrolled table, a rounded card) shows only what fits its
// padding box, content none of which shows is left out, and a backdrop figure spans only what
// shows. A box nothing overflows needs no clip. The figure sits off the page origin.
test(`HTML figures clip what a box scrolls or hides out of view`, async ({ page }) => {
  await load_figure_export(
    page,
    `<body style="margin: 20px 10px"><div class="figure" data-export-backdrop style="width: 200px; padding-top: 30px">
      <div class="scroller" style="width: 100px; height: 40px; overflow: hidden; border: 2px solid rgb(0, 0, 0); border-radius: 8px">
        <div style="width: 300px; height: 200px; background: rgb(255, 0, 0)"></div>
        <div style="width: 50px; height: 20px; background: rgb(0, 255, 0)">never on screen</div>
      </div>
      <div style="width: 50px; height: 10px; overflow: hidden; background: rgb(0, 0, 255)">
        <div style="height: 10px; background: color-mix(in srgb, rgb(255, 0, 0) 50%, transparent)"></div>
      </div>
      <div style="width: 50px; height: 20px; overflow: hidden; border-radius: 10px">
        <div style="height: 20px; background: rgb(0, 0, 0)"></div>
      </div>
    </div></body>`,
  )
  await page.locator(`.scroller`).evaluate((scroller) => (scroller.scrollLeft = 50))
  const exported = await export_svg(page, `.figure`)
  const drawn = await exported.evaluate((svg_root) => {
    const attrs = (element: Element | null | undefined, names: string[]) =>
      names.map((name) => element?.getAttribute(name)).join(` `)
    const clips = [...svg_root.querySelectorAll(`clipPath`)]
    return {
      view_box: svg_root.getAttribute(`viewBox`),
      clips: clips.map((clip) =>
        attrs(clip.querySelector(`rect`), [`x`, `y`, `width`, `height`, `rx`]),
      ),
      clipped: clips.map((clip) =>
        [...(svg_root.querySelector(`g[clip-path="url(#${clip.id})"]`)?.children ?? [])]
          .map((child) => attrs(child, [`x`, `y`, `width`, `height`, `fill`]))
          .join(`, `),
      ),
      // the color-mix computes to color(srgb …), which only browsers read
      fills: [...svg_root.querySelectorAll(`rect`)]
        .filter((rect) => !rect.closest(`clipPath`))
        .map((rect) => rect.getAttribute(`fill`)),
      text: svg_root.querySelectorAll(`text`).length,
    }
  })
  expect(drawn).toEqual({
    view_box: `0 30 104 74`,
    clips: [`2 32 100 40 6`, `0 84 50 20 10`],
    clipped: [`-48 32 300 200 rgb(255, 0, 0)`, `0 84 50 20 rgb(0, 0, 0)`],
    fills: [
      `none`,
      `rgb(255, 0, 0)`,
      `rgb(0, 0, 255)`,
      `rgba(255, 0, 0, 0.5)`,
      `rgb(0, 0, 0)`,
    ],
    text: 0,
  })
})

// Positioned elements paint after the in-flow content of their whole stacking context, not
// just of their siblings: a sticky header stays over the rows scrolled under it. A stand-in
// (data-export-only) is drawn though the screen hides it.
test(`HTML figures paint positioned elements in stacking order`, async ({ page }) => {
  const rows = Array.from(
    { length: 6 },
    (_, idx) =>
      `<tr><td style="height: 20px; padding: 0; background: rgb(255, 0, 0)">row ${idx + 1}</td></tr>`,
  ).join(``)
  await load_figure_export(
    page,
    `<body style="margin: 0"><div class="figure" style="width: 100px; height: 60px; overflow: hidden; font: 12px monospace">
      <table style="border-collapse: collapse; width: 100px">
        <thead><tr><th style="position: sticky; top: 0; z-index: 2; height: 20px; padding: 0; background: rgb(0, 0, 255)">
          <span style="opacity: 0" data-export-only>head</span><span style="opacity: 0">ghost</span>
        </th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div></body>`,
  )
  await page.locator(`.figure`).evaluate((figure) => (figure.scrollTop = 30))
  const exported = await export_svg(page, `.figure`)
  const drawn = await exported.evaluate((svg_root) =>
    [...svg_root.querySelectorAll(`rect:not(clipPath rect), text`)].map(
      (node) =>
        node.textContent || `${node.getAttribute(`fill`)} @ ${node.getAttribute(`y`)}`,
    ),
  )
  // rows 1 to 4 show (the first under the header, the last cut off), rows 5 and 6 don't
  expect(drawn).toEqual([
    ...[1, 2, 3, 4].flatMap((row) => [`rgb(255, 0, 0) @ ${20 * row - 30}`, `row ${row}`]),
    `rgb(0, 0, 255) @ 0`,
    `head`,
  ])
})

// Opacity, a transform and the like make a box a stacking context without any z-index: its
// z-index 100 child then stays under the z-index 1 sibling after the box, which the child of
// a plain box paints over. All paint over the in-flow paragraph after them, except a negative
// z-index box, which paints under it. An unpositioned child takes its z-index only from a flex
// or grid box. (A real engine: happy-dom computes no default position or z-index, so it sees
// every element as positioned.)
const [RED, GREEN, BLUE] = [`rgb(255, 0, 0)`, `rgb(0, 255, 0)`, `rgb(0, 0, 255)`]
for (const [box_style, fills, position = `absolute`] of [
  [`opacity: 0.5`, [GREEN, RED, BLUE]],
  [`transform: scale(1)`, [GREEN, RED, BLUE]],
  [`translate: 1px`, [GREEN, RED, BLUE]],
  [`rotate: 1deg`, [GREEN, RED, BLUE]],
  [`scale: 1.01`, [GREEN, RED, BLUE]],
  [`filter: blur(0)`, [GREEN, RED, BLUE]],
  [`isolation: isolate`, [GREEN, RED, BLUE]],
  [`position: relative; opacity: 0.5`, [GREEN, RED, BLUE]],
  [`position: absolute; z-index: -1`, [RED, GREEN, BLUE]],
  [`color: black`, [GREEN, BLUE, RED]],
  [`display: flex`, [GREEN, BLUE, RED], `static`],
  [`display: inline-grid`, [GREEN, BLUE, RED], `static`],
  [`display: block`, [RED, GREEN, BLUE], `static`],
] as const) {
  test(`HTML figures stack a z-index child of a box with ${box_style} against the box's siblings`, async ({
    page,
  }) => {
    const square = `width: 20px; height: 20px; top: 0; left: 0`
    await load_figure_export(
      page,
      `<body style="margin: 0"><div class="figure" style="position: relative; width: 40px; height: 40px">
        <div style="${box_style}"><b style="display: block; position: ${position}; z-index: 100; ${square}; background: ${RED}"></b></div>
        <i style="position: absolute; z-index: 1; ${square}; background: ${BLUE}"></i>
        <p style="margin: 0; height: 20px; background: ${GREEN}"></p>
      </div></body>`,
    )
    const exported = await export_svg(page, `.figure`)
    const painted = await exported.evaluate((svg_root) =>
      [...svg_root.querySelectorAll(`rect`)].map((rect) => rect.getAttribute(`fill`)),
    )
    expect(painted).toEqual(fills)
  })
}

// the viewBox pads only by how far strokes actually reach past it: a wide stroke inside the
// figure (a Sankey link) pads nothing, one on the edge pads by what would be clipped
for (const [name, shape, viewbox] of [
  [`a wide stroke inside`, `<path d="M40 50H160" stroke-width="60"/>`, `0 0 200 100`],
  [`a stroke along the edge`, `<path d="M0 0H200" stroke-width="4"/>`, `-2 -2 204 104`],
  [`a stroke 1px inside`, `<path d="M1 1H199" stroke-width="4"/>`, `-1 -1 202 102`],
  [
    `a transformed stroke`,
    `<g transform="translate(0 99) scale(2)"><path d="M10 0H90" stroke-width="3"/></g>`,
    `-2 -2 204 104`,
  ],
  // squeezed tenfold along x only: the stroke still reaches its full 2 units past the top
  [
    `an unevenly scaled stroke`,
    `<path d="M0 0H2000" stroke-width="4" transform="scale(0.1 1)"/>`,
    `-2 -2 204 104`,
  ],
  // which keeps its 3px screen width under the scale: half of it past the 1px to the edge
  [
    `a transformed non-scaling stroke`,
    `<g transform="translate(0 99) scale(2)"><path d="M10 0H90" stroke-width="3" vector-effect="non-scaling-stroke"/></g>`,
    `-0.5 -0.5 201 101`,
  ],
] as const) {
  test(`the exported viewBox pads for ${name} by its reach past the figure`, async ({
    page,
  }) => {
    await load_figure_export(
      page,
      `<body style="margin: 0"><svg viewBox="0 0 200 100" width="200" height="100" fill="none" stroke="black">
        ${shape}
      </svg></body>`,
    )
    const exported = await export_svg(page, `svg`)
    expect(await exported.evaluate((svg) => svg.getAttribute(`viewBox`))).toBe(viewbox)
  })
}

test(`an exported SVG keeps its natural size in an <img> and fills the window on its own`, async ({
  page,
}) => {
  await load_figure_export(
    page,
    `<svg viewBox="0 0 400 100"><rect width="400" height="100" fill="teal"/></svg>`,
  )
  const exported = await export_svg(page, `svg`)
  const markup = await exported.evaluate((svg) => svg.outerHTML)
  // an <img> in a shrink-to-fit box sizes to the width/height attributes (a 100% width
  // alone collapsed it to 0)
  const img_widths = await page.evaluate(async (text) => {
    const src = URL.createObjectURL(new Blob([text], { type: `image/svg+xml` }))
    document.body.innerHTML = `<span style="display: inline-block"><img src="${src}"></span>`
    const img = document.querySelector(`img`)
    await img?.decode()
    return [img?.naturalWidth, img?.getBoundingClientRect().width]
  }, markup)
  expect(img_widths).toEqual([400, 400])
  // inlined, it scales to its container
  const inline_size = await page.evaluate((text) => {
    document.body.innerHTML = `<div style="width: 200px">${text}</div>`
    const rect = document.querySelector(`svg`)?.getBoundingClientRect()
    return [rect?.width, rect?.height]
  }, markup)
  expect(inline_size).toEqual([200, 50])
  await page.route(`https://figure.test/figure.svg`, (route) =>
    route.fulfill({ contentType: `image/svg+xml`, body: markup }),
  )
  for (const width of [300, 1200]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`https://figure.test/figure.svg`)
    const size = await page.evaluate(() => {
      const rect = document.documentElement.getBoundingClientRect()
      return [rect.width, rect.height]
    })
    expect(size).toEqual([width, width / 4])
  }
})
