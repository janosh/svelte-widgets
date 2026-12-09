// Real-browser coverage for figure export: computed stylesheet values and laid-out overlays
import { expect, test, type Page } from '@playwright/test'
import process from 'node:process'
import { build } from 'vite'
import type * as FigureExport from '../../src/lib/figure-export'

// The module bundled for the page (see attachments.test.ts for why NODE_ENV is restored)
let bundle: string | undefined
const load_figure_export = async (page: Page, html: string): Promise<void> => {
  if (!bundle) {
    const node_env = process.env.NODE_ENV
    const result = await build({
      configFile: false,
      logLevel: `silent`,
      build: {
        write: false,
        minify: false,
        lib: {
          entry: `${process.cwd()}/src/lib/figure-export.ts`,
          formats: [`iife`],
          name: `figure_export`,
        },
      },
    }).finally(() => {
      if (node_env === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = node_env
    })
    const [output] = Array.isArray(result) ? result : [result]
    if (!output || !(`output` in output)) throw new Error(`expected one bundle`)
    bundle = output.output[0].code
  }
  // a real http document, so computed url() values resolve as they would on a site
  await page.route(`https://figure.test/`, (route) =>
    route.fulfill({ contentType: `text/html`, body: `<!doctype html>${html}` }),
  )
  await page.goto(`https://figure.test/`)
  await page.addScriptTag({ content: bundle })
}

type Module = { figure_export: typeof FigureExport }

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
  const clips = await page.evaluate(async () => {
    const { export_figure } = (globalThis as unknown as Module).figure_export
    const svg = document.querySelector(`svg`)
    if (!svg) throw new Error(`missing svg`)
    const exported = new DOMParser().parseFromString(
      await (await export_figure(svg, { format: `svg` })).text(),
      `image/svg+xml`,
    ).documentElement
    // each group's clip-path must name a clipPath in the file, with the expected rect
    return [...exported.querySelectorAll(`g`)].map((group) => {
      const ref = /url\(["']?#(?<id>[^"')]+)["']?\)/.exec(
        group.getAttribute(`clip-path`) ?? ``,
      )?.groups?.id
      return (
        ref && exported.querySelector(`clipPath[id="${ref}"] rect`)?.getAttribute(`width`)
      )
    })
  })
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
    const boxes = await page.evaluate(async (style) => {
      const { export_figure } = (globalThis as unknown as Module).figure_export
      const svg = document.querySelector(`svg`)
      if (!svg) throw new Error(`missing svg`)
      const live = [...document.querySelectorAll(`[data-export-overlay], span`)]
      const exported = new DOMParser().parseFromString(
        await (await export_figure(svg, { format: `svg` })).text(),
        `image/svg+xml`,
      ).documentElement
      exported.setAttribute(`style`, `display: block; ${style}`)
      const host = document.createElement(`div`)
      host.style.cssText = `position: absolute; left: 0; top: 0`
      host.append(exported)
      document.body.append(host)
      const relative = (rect: DOMRect, origin: DOMRect) =>
        [rect.x - origin.x, rect.y - origin.y, rect.width, rect.height].map(Math.round)
      return {
        transform: exported.querySelector(`g`)?.getAttribute(`transform`) ?? null,
        live: live.map((el) =>
          relative(el.getBoundingClientRect(), svg.getBoundingClientRect()),
        ),
        exported: [...exported.querySelectorAll(`rect`)].map((rect) =>
          relative(rect.getBoundingClientRect(), exported.getBoundingClientRect()),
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
  test(`a figure of canvases under HTML exports as one ${format}`, async ({ page }) => {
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

// HTML redraws from its layout: a wrapped label gets a line of text per laid-out line, and
// borders their strokes (one box where uniform, else a line per side)
test(`HTML figures keep wrapped text on its lines and draw borders`, async ({ page }) => {
  await load_figure_export(
    page,
    `<body style="margin: 0"><div class="figure" style="width: 120px; font: 16px/20px monospace">
      <p style="margin: 0; width: 60px; border: 2px solid rgb(255, 0, 0); border-radius: 6px; box-sizing: border-box">one two three</p>
      <p style="margin: 0; height: 20px; border-bottom: 4px solid rgb(0, 0, 255)">flat</p>
    </div></body>`,
  )
  const drawn = await page.evaluate(async () => {
    const { export_figure } = (globalThis as unknown as Module).figure_export
    const figure = document.querySelector<HTMLElement>(`.figure`)
    if (!figure) throw new Error(`missing figure`)
    const exported = new DOMParser().parseFromString(
      await (await export_figure(figure, { format: `svg` })).text(),
      `image/svg+xml`,
    ).documentElement
    const attrs = (element: Element, names: string[]) =>
      names.map((name) => element.getAttribute(name)).join(` `)
    return {
      text: [...exported.querySelectorAll(`text`)].map(
        (text) => `${text.textContent} @ ${text.getAttribute(`x`)}`,
      ),
      text_y: [...exported.querySelectorAll(`text`)].map((text) =>
        Number(text.getAttribute(`y`)),
      ),
      box: [...exported.querySelectorAll(`rect`)].map((rect) =>
        attrs(rect, [`x`, `y`, `width`, `height`, `rx`, `stroke`, `stroke-width`]),
      ),
      line: [...exported.querySelectorAll(`line`)].map((line) =>
        attrs(line, [`x1`, `y1`, `x2`, `y2`, `stroke`, `stroke-width`]),
      ),
    }
  })
  const { text_y, ...marks } = drawn
  expect(marks).toEqual({
    // 60px holds one 5-6 character word per 20px line, inside the 2px border
    text: [`one @ 2`, `two @ 2`, `three @ 2`, `flat @ 0`],
    box: [`1 1 58 62 5 rgb(255, 0, 0) 2`],
    line: [`0 86 120 86 rgb(0, 0, 255) 4`],
  })
  // each line's text sits mid-line (10px into its 20px line). A font whose glyph box is an
  // odd number of pixels tall (Linux's monospace on CI) centers half a pixel off.
  for (const [idx, middle] of [12, 32, 52, 74].entries())
    expect(Math.abs(text_y[idx] - middle), `line ${idx + 1}`).toBeLessThanOrEqual(0.5)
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
  const drawn = await page.evaluate(async () => {
    const { export_figure } = (globalThis as unknown as Module).figure_export
    const figure = document.querySelector<HTMLElement>(`.figure`)
    const scroller = document.querySelector(`.scroller`)
    if (!figure || !scroller) throw new Error(`missing figure`)
    scroller.scrollLeft = 50
    const exported = new DOMParser().parseFromString(
      await (await export_figure(figure, { format: `svg` })).text(),
      `image/svg+xml`,
    ).documentElement
    const attrs = (element: Element | null | undefined, names: string[]) =>
      names.map((name) => element?.getAttribute(name)).join(` `)
    const clips = [...exported.querySelectorAll(`clipPath`)]
    return {
      view_box: exported.getAttribute(`viewBox`),
      clips: clips.map((clip) =>
        attrs(clip.querySelector(`rect`), [`x`, `y`, `width`, `height`, `rx`]),
      ),
      clipped: clips.map((clip) =>
        [...(exported.querySelector(`g[clip-path="url(#${clip.id})"]`)?.children ?? [])]
          .map((child) => attrs(child, [`x`, `y`, `width`, `height`, `fill`]))
          .join(`, `),
      ),
      // the color-mix computes to color(srgb …), which only browsers read
      fills: [...exported.querySelectorAll(`rect`)]
        .filter((rect) => !rect.closest(`clipPath`))
        .map((rect) => rect.getAttribute(`fill`)),
      text: exported.querySelectorAll(`text`).length,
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
  const drawn = await page.evaluate(async () => {
    const { export_figure } = (globalThis as unknown as Module).figure_export
    const figure = document.querySelector<HTMLElement>(`.figure`)
    if (!figure) throw new Error(`missing figure`)
    figure.scrollTop = 30
    const exported = new DOMParser().parseFromString(
      await (await export_figure(figure, { format: `svg` })).text(),
      `image/svg+xml`,
    ).documentElement
    return [...exported.querySelectorAll(`rect:not(clipPath rect), text`)].map(
      (node) =>
        node.textContent || `${node.getAttribute(`fill`)} @ ${node.getAttribute(`y`)}`,
    )
  })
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
// z-index box, which paints under it. (A real engine: happy-dom computes no default position
// or z-index, so it sees every element as positioned.)
const [RED, GREEN, BLUE] = [`rgb(255, 0, 0)`, `rgb(0, 255, 0)`, `rgb(0, 0, 255)`]
for (const [box_style, fills] of [
  [`opacity: 0.5`, [GREEN, RED, BLUE]],
  [`transform: scale(1)`, [GREEN, RED, BLUE]],
  [`filter: blur(0)`, [GREEN, RED, BLUE]],
  [`isolation: isolate`, [GREEN, RED, BLUE]],
  [`position: relative; opacity: 0.5`, [GREEN, RED, BLUE]],
  [`position: absolute; z-index: -1`, [RED, GREEN, BLUE]],
  [`color: black`, [GREEN, BLUE, RED]],
] as const) {
  test(`HTML figures stack a z-index child of a box with ${box_style} against the box's siblings`, async ({
    page,
  }) => {
    const square = `width: 20px; height: 20px; top: 0; left: 0`
    await load_figure_export(
      page,
      `<body style="margin: 0"><div class="figure" style="position: relative; width: 40px; height: 40px">
        <div style="${box_style}"><b style="position: absolute; z-index: 100; ${square}; background: ${RED}"></b></div>
        <i style="position: absolute; z-index: 1; ${square}; background: ${BLUE}"></i>
        <p style="margin: 0; height: 20px; background: ${GREEN}"></p>
      </div></body>`,
    )
    const painted = await page.evaluate(async () => {
      const { export_figure } = (globalThis as unknown as Module).figure_export
      const figure = document.querySelector<HTMLElement>(`.figure`)
      if (!figure) throw new Error(`missing figure`)
      const markup = await (await export_figure(figure, { format: `svg` })).text()
      const exported = new DOMParser().parseFromString(markup, `image/svg+xml`)
      return [...exported.querySelectorAll(`rect`)].map((rect) =>
        rect.getAttribute(`fill`),
      )
    })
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
    const exported = await page.evaluate(async () => {
      const { export_figure } = (globalThis as unknown as Module).figure_export
      const svg = document.querySelector(`svg`)
      if (!svg) throw new Error(`missing svg`)
      const file = await (await export_figure(svg, { format: `svg` })).text()
      return new DOMParser()
        .parseFromString(file, `image/svg+xml`)
        .documentElement.getAttribute(`viewBox`)
    })
    expect(exported).toBe(viewbox)
  })
}

test(`an exported SVG keeps its natural size in an <img> and fills the window on its own`, async ({
  page,
}) => {
  await load_figure_export(
    page,
    `<svg viewBox="0 0 400 100"><rect width="400" height="100" fill="teal"/></svg>`,
  )
  const markup = await page.evaluate(async () => {
    const { figure_export } = globalThis as unknown as Module
    const svg = document.querySelector(`svg`)
    if (!svg) throw new Error(`no svg`)
    return (await figure_export.export_figure(svg, { format: `svg` })).text()
  })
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
