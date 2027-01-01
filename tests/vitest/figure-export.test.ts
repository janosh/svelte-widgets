import {
  dpi_to_scale,
  encode_canvas,
  export_figure,
  observe_canvas_presence,
  set_export_painter,
  set_export_renderer,
  set_png_dpi,
  type FigureExportOptions,
} from '#lib/figure-export/index.ts'
import { figure_sources } from '#lib/export.ts'
import { crc32 } from 'node:zlib'
import { create_element, doc_query, next_task as flush } from './index.ts'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
  type Mock,
} from 'vite-plus/test'

afterEach(() => void vi.unstubAllGlobals())

// A 1x1 PNG without a pHYs chunk
const png_base64 = `iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==`
const png_blob = (): Blob =>
  new Blob([Buffer.from(png_base64, `base64`)], { type: `image/png` })

// `rasterized` parses the SVG handed to the first object URL, which rasters are drawn from
const mock_object_url = () => {
  const create = vi.spyOn(URL, `createObjectURL`).mockReturnValue(`blob:test-url`)
  return {
    create,
    revoke: vi.spyOn(URL, `revokeObjectURL`).mockImplementation(() => {}),
    rasterized: async () => parse_svg(await (create.mock.calls[0][0] as Blob).text()),
  }
}

// The chunk types of a PNG in file order, checking each chunk's CRC, plus the DPI its pHYs
// declares (null without one)
const read_png = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const view = new DataView(bytes.buffer)
  const chunks: string[] = []
  let dpi: number | null = null
  for (let pos = 8; pos < bytes.length;) {
    const length = view.getUint32(pos)
    const type = new TextDecoder().decode(bytes.subarray(pos + 4, pos + 8))
    expect(view.getUint32(pos + 8 + length)).toBe(
      crc32(bytes.subarray(pos + 4, pos + 8 + length)),
    )
    if (type === `pHYs`) {
      expect([view.getUint32(pos + 8), bytes[pos + 16]]).toEqual([
        view.getUint32(pos + 12),
        1,
      ])
      dpi = view.getUint32(pos + 8) * 0.0254
    }
    chunks.push(type)
    pos += 12 + length
  }
  return { chunks, dpi }
}

const svg_node = (tag: string, attrs: Record<string, string> = {}): SVGElement => {
  const node = document.createElementNS(`http://www.w3.org/2000/svg`, tag)
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  return node
}
const make_svg = (viewBox?: string) => svg_node(`svg`, viewBox ? { viewBox } : {})
const attrs_of = (node: Element | null | undefined, ...names: string[]) =>
  names.map((name) => node?.getAttribute(name))
// Lays every element out at the box given for it
const mock_boxes = (box_of: (element: Element) => DOMRect) =>
  vi.spyOn(Element.prototype, `getBoundingClientRect`).mockImplementation(function (
    this: Element,
  ) {
    return box_of(this)
  })

// Offscreen raster canvas returned by document.createElement(`canvas`) for the current
// test; exports draw into it and read its width/height.
type MockContext = { fillStyle?: string; fillRect: ReturnType<typeof vi.fn> }
type MockCanvas = HTMLCanvasElement & { getContext: Mock<() => MockContext> }
const mock_offscreen_canvas = (): MockCanvas => {
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi
      .fn()
      .mockReturnValue({
        clearRect: vi.fn(),
        drawImage: vi.fn(),
        fillRect: vi.fn(),
        scale: vi.fn(),
      }),
    toBlob: vi.fn((callback: BlobCallback) => callback(png_blob())),
  }
  // other elements stay real: get_bg_color probes colors with a <span>
  vi.spyOn(document, `createElement`).mockImplementation((tag: string) =>
    tag === `canvas`
      ? (canvas as unknown as HTMLElement)
      : document.createElementNS(`http://www.w3.org/1999/xhtml`, tag),
  )
  return canvas as unknown as MockCanvas
}

// Keep image events controllable, including slow loads and late events after a timeout.
const mock_image = (
  src_behaviour: `load` | `error` | `throw` | `never`,
  delay_ms = 0,
) => {
  const images: EventTarget[] = []
  vi.stubGlobal(
    `Image`,
    class MockImage extends EventTarget {
      constructor() {
        super()
        images.push(this)
      }
      set src(_url: string) {
        if (src_behaviour === `throw`) throw new Error(`image setup failed`)
        if (src_behaviour === `never`) return
        const dispatch = () => this.dispatchEvent(new Event(src_behaviour))
        if (delay_ms) setTimeout(dispatch, delay_ms)
        else queueMicrotask(dispatch)
      }
    },
  )
  return images
}

// Export panes enable canvas formats once the viewer holds a <canvas>. Only a canvas (or a
// subtree holding one) coming or going can change that, so other DOM churn under the wrapper,
// like a table re-rendering on every frame, must not re-query the whole tree.
test(`observe_canvas_presence hands over canvases coming and going, ignoring other churn`, async () => {
  const wrapper = create_element()
  const set = vi.fn()
  const query_spy = vi.spyOn(wrapper, `querySelector`)
  const stop = observe_canvas_presence(wrapper, set)
  onTestFinished(() => stop?.())
  expect(set.mock.calls).toEqual([[null]])
  const row = document.createElement(`p`)
  wrapper.append(row)
  row.textContent = `frame 2`
  await flush()
  expect(set).toHaveBeenCalledOnce()
  const nested = document.createElement(`div`)
  const canvas = document.createElement(`canvas`)
  nested.append(canvas)
  wrapper.append(nested)
  await flush()
  expect(set.mock.lastCall?.[0]).toBe(canvas)
  nested.remove()
  await flush()
  expect(set).toHaveBeenLastCalledWith(null)
  expect(query_spy).toHaveBeenCalledTimes(3)
  // a selector picks the viewer's canvas over an earlier one (a plot's marker canvas)
  const picked = vi.fn()
  const stop_picked = observe_canvas_presence(wrapper, picked, `.stage canvas`)
  onTestFinished(() => stop_picked?.())
  const stage = Object.assign(document.createElement(`div`), { className: `stage` })
  stage.append(document.createElement(`canvas`))
  wrapper.append(document.createElement(`canvas`), stage)
  await flush()
  expect(picked.mock.calls).toEqual([[null], [stage.firstChild]])
  // without a wrapper there is nothing to observe
  const unwrapped = vi.fn()
  expect(observe_canvas_presence(undefined, unwrapped)).toBeUndefined()
  expect(unwrapped.mock.calls).toEqual([[null]])
})

test.each([
  [72, 1], // baseline
  [144, 2],
  [1440, 10], // capped at 10x
  [0.01, 1 / 72], // tiny positives floored at 1 DPI (no 0x0 canvases)
  [0, 1 / 72],
  [-50, 1 / 72],
  [NaN, 1], // non-finite (incl. Infinity) falls back to the 72 DPI baseline
  [Infinity, 1],
])(`dpi_to_scale(%s) = %s`, (png_dpi, expected) => {
  expect(dpi_to_scale(png_dpi)).toBeCloseTo(expected, 12)
})

describe(`set_png_dpi`, () => {
  test.each([72, 300, 600])(
    `declares %s DPI right after IHDR, replacing any pHYs`,
    async (dpi) => {
      const png = await set_png_dpi(png_blob(), dpi)
      expect(await read_png(png)).toEqual({
        chunks: [`IHDR`, `pHYs`, `IDAT`, `IEND`],
        dpi: expect.closeTo(dpi, 1),
      })
      // setting it again replaces the chunk instead of adding a second one
      expect(await read_png(await set_png_dpi(png, 150))).toEqual({
        chunks: [`IHDR`, `pHYs`, `IDAT`, `IEND`],
        dpi: expect.closeTo(150, 1),
      })
    },
  )

  test(`skips large metadata and replaces a later pHYs without reading all pixels`, async () => {
    const original = await set_png_dpi(png_blob(), 72)
    const metadata = new Uint8Array(8204)
    const view = new DataView(metadata.buffer)
    view.setUint32(0, 8192)
    metadata.set(new TextEncoder().encode(`tEXtComment\0`), 4)
    view.setUint32(8200, crc32(metadata.subarray(4, 8200)))
    const source = new Blob([original.slice(0, 33), metadata, original.slice(33)])
    const read_all = vi.spyOn(source, `arrayBuffer`)
    const result = await set_png_dpi(source, 300)
    expect(read_all).not.toHaveBeenCalled()
    expect(await read_png(result)).toEqual({
      chunks: [`IHDR`, `pHYs`, `tEXt`, `IDAT`, `IEND`],
      dpi: expect.closeTo(300, 1),
    })
  })

  test(`refuses bytes that are no PNG`, async () => {
    await expect(set_png_dpi(new Blob([`test`]), 300)).rejects.toThrow(
      `Canvas encoder returned no PNG (4 bytes)`,
    )
  })
})

const parse_svg = (markup: string): Element =>
  new DOMParser().parseFromString(markup, `image/svg+xml`).documentElement
const mount_html = (markup: string, selector: string) => {
  document.body.innerHTML = markup
  return doc_query(selector)
}
const mount_svg = (markup: string) => {
  document.body.innerHTML = markup
  return doc_query<SVGSVGElement>(`svg`)
}
// for the test's duration
const add_stylesheet = (css: string): void => {
  const style = document.createElement(`style`)
  style.textContent = css
  document.head.append(style)
  onTestFinished(() => style.remove())
}
// SVG file content of a figure
const svg_markup = async (
  root: SVGElement | HTMLElement,
  options: Omit<FigureExportOptions, `format`> = {},
): Promise<string> => (await export_figure(root, { ...options, format: `svg` })).text()
// The same parsed back, for a figure or the markup of one to mount
const export_svg = async (
  figure: SVGElement | HTMLElement | string,
  options?: Parameters<typeof svg_markup>[1],
): Promise<Element> =>
  parse_svg(
    await svg_markup(typeof figure === `string` ? mount_svg(figure) : figure, options),
  )
// The fills of a figure's rects in paint order
const fills_of = (svg: Element) =>
  [...svg.querySelectorAll(`rect`)].map((rect) => rect.getAttribute(`fill`))
const png_of = (svg: SVGElement, dpi?: number): Promise<Blob> =>
  export_figure(svg, { format: `png`, dpi })

describe(`export_figure as SVG`, () => {
  test.each([
    [undefined, false],
    [`0 0 200 150`, false],
    [`0 0 100 100`, true],
  ])(
    `emits standalone SVG with viewBox=%s, xmlns=%s without mutation`,
    async (viewbox, xmlns) => {
      const svg = make_svg(viewbox)
      if (xmlns) svg.setAttribute(`xmlns`, `http://www.w3.org/2000/svg`)
      const original_attrs = svg.attributes.length
      const result = await svg_markup(svg)
      expect(result).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg /)
      expect(result).not.toContain(`<!DOCTYPE`)
      expect(result.match(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g)).toHaveLength(1)
      if (viewbox) {
        expect(result).toContain(`viewBox="${viewbox}"`)
        const [, , width, height] = viewbox.split(` `)
        // natural size for <img> and vector tools, scaled to the window opened on its own
        expect(result).toContain(`width="${width}" height="${height}"`)
        const root = parse_svg(result)
        expect(root.lastElementChild?.textContent).toBe(
          `@media all{#${root.id}{width:100%;height:auto}}`,
        )
      } else {
        expect(result).not.toContain(`viewBox=`)
        expect(result).not.toContain(`<style`) // no size to scale from
      }
      expect(svg.attributes).toHaveLength(original_attrs)
    },
  )

  // Inkscape metadata: a plain Element, which has no `.style` to clean
  test(`exports foreign-namespace elements with a style attribute`, async () => {
    const svg = make_svg(`0 0 10 10`)
    const view = document.createElementNS(`urn:ink`, `ink:view`)
    Object.defineProperty(view, `style`, { value: undefined })
    view.cloneNode = () => {
      const clone = document.createElementNS(`urn:ink`, `ink:view`)
      clone.setAttribute(`style`, `cursor:pointer`)
      return Object.defineProperty(clone, `style`, { value: undefined })
    }
    view.setAttribute(`style`, `cursor:pointer`)
    svg.append(view)
    expect(await svg_markup(svg)).toContain(`ink:view`)
  })

  // CairoSVG renders a root with an inline height: auto blank, so the sizing stays out of it
  test(`scales the root by an @media rule on its own id, never its inline style`, async () => {
    const named = `<svg id="fig" viewBox="0 0 10 10" style="overflow: visible"><rect id="box" width="5" height="5"/></svg>`
    const [first, second] = [await export_svg(named), await export_svg(named)]
    expect(first.outerHTML).toBe(second.outerHTML) // stable across exports
    expect((first as SVGSVGElement).style.cssText).toBe(`overflow: visible;`)
    expect(first.id).toMatch(/^f[\da-z]+-0$/) // the renamed id the rule targets
    expect(first.querySelector(`rect`)?.id).not.toBe(first.id)
    expect(first.lastElementChild?.textContent).toBe(
      `@media all{#${first.id}{width:100%;height:auto}}`,
    )
    const unnamed = await export_svg(`<svg viewBox="0 0 10 10"><rect id="box"/></svg>`)
    expect(unnamed.id).toMatch(/^f[\da-z]+$/)
    expect(unnamed.querySelector(`rect`)?.id).toBe(`${unnamed.id}-0`)
  })

  test.each([
    { attribute_width: `4`, style_width: ``, expected: `-2 -2 104 54` },
    { attribute_width: `2`, style_width: `8px`, expected: `-4 -4 108 58` },
  ])(
    `pads the viewBox by half the widest stroke $style_width`,
    async ({ attribute_width, style_width, expected }) => {
      const svg = make_svg(`0 0 100 50`)
      const rect = svg_node(`rect`, { stroke: `black`, 'stroke-width': attribute_width })
      if (style_width) rect.style.strokeWidth = style_width
      svg.append(rect)
      expect(await svg_markup(svg)).toContain(`viewBox="${expected}"`)
      expect(svg.getAttribute(`viewBox`)).toBe(`0 0 100 50`)
    },
  )

  test(`renames random ids stably per figure, with every same-document reference`, async () => {
    // refs before their defs, spaced and double-quoted url(), xlink:href, a duplicate id,
    // an id on the root and a ref to an id outside the figure
    const figure = (uid: string, width = 9) =>
      `<svg id="root-${uid}" viewBox="0 0 10 10"><g clip-path="url( #clip-${uid} )"><rect fill="url('#grad-${uid}')" style='mask: url("#clip-${uid}")' width="${width}" height="9"/><use href="#grad-${uid}"/><use xlink:href="#grad-${uid}"/><use href="#gone-${uid}"/><a href="https://x.y/#keep"/></g><defs><clipPath id="clip-${uid}"><rect width="5" height="5"/></clipPath><linearGradient id="grad-${uid}"/><linearGradient id="grad-${uid}"/></defs></svg>`
    const exports: string[] = []
    for (const markup of [figure(`1e3126d8`), figure(`9b2c44f0`), figure(`1e3126d8`, 8)])
      exports.push(await svg_markup(mount_svg(markup)))
    const [first, second, other] = exports
    expect(first).toBe(second)
    const exported = parse_svg(first)
    const prefix = exported.id.replace(/-0$/, ``)
    expect(prefix).toMatch(/^f[0-9a-z]+$/)
    // two different figures inlined in one page must not share ids
    expect(parse_svg(other).id).not.toBe(exported.id)
    const ids = [exported, ...exported.querySelectorAll(`[id]`)].map((node) => node.id)
    expect(ids).toEqual([0, 1, 2, 2].map((idx) => `${prefix}-${idx}`))
    expect(exported.querySelector(`g`)?.getAttribute(`clip-path`)).toBe(
      `url(#${prefix}-1)`,
    )
    const rect = exported.querySelector(`g > rect`)
    expect(rect?.getAttribute(`fill`)).toBe(`url('#${prefix}-2')`)
    expect(rect?.getAttribute(`style`)).toMatch(
      new RegExp(`url\\(["']?#${prefix}-1["']?\\)`),
    )
    const hrefs = [...exported.querySelectorAll(`use, a`)].map(
      (node) => node.getAttribute(`href`) ?? node.getAttribute(`xlink:href`),
    )
    expect(hrefs).toEqual([
      `#${prefix}-2`,
      `#${prefix}-2`,
      `#${prefix}-3`,
      `https://x.y/#keep`,
    ])
  })

  test(`inlines stylesheet colors and fonts minimally and drops redundant attributes`, async () => {
    add_stylesheet(
      `.tick-label { fill: rgb(200, 0, 0); font-size: 13px } .themed { stroke: rgb(0, 0, 200); stroke-width: 3px }`,
    )
    const exported = await export_svg(
      `<svg viewBox="0 0 100 100" style="cursor: crosshair" class="svelte-4hqm71"><g fill="blue" style="font-weight: 700"><text class="tick-label svelte-1stqk4m svelte-widgets-legend" style="font-weight: normal">1</text><rect class="themed" width="10" height="10"/><circle fill="blue" r="2"/></g></svg>`,
    )
    const [text, rect, circle] = [`text`, `rect`, `circle`].map((tag) =>
      exported.querySelector(tag),
    )
    // class-based styles survive without the page stylesheet...
    expect(attrs_of(text, `fill`, `font-size`, `font-weight`)).toEqual([
      `rgb(200, 0, 0)`,
      `13`,
      `400`, // `normal`, as its numeric weight
    ])
    expect(attrs_of(rect, `stroke`, `stroke-width`)).toEqual([`rgb(0, 0, 200)`, `3`])
    // ...inherited values are written once on the ancestor, not repeated per child
    expect(exported.querySelector(`g`)?.getAttribute(`fill`)).toBe(`blue`)
    expect(circle?.hasAttribute(`fill`)).toBe(false)
    // classes stay as layer names for vector editors, minus Svelte scoping hashes
    expect(text?.getAttribute(`class`)).toBe(`tick-label svelte-widgets-legend`)
    expect(exported.getAttributeNames()).not.toContain(`class`)
    expect(exported.getAttributeNames()).not.toContain(`style`) // interaction-only cursor
  })

  test(`strips hidden, transparent and interaction-only markup but keeps export-only`, async () => {
    const svg = mount_svg(`<svg viewBox="0 0 100 100" role="application" tabindex="0">
      <!-- svelte anchor -->
      <rect class="visible" width="5" height="5" fill="red" data-series-id="a" aria-label="bar"/>
      <rect width="5" height="5" fill="red" display="none"/>
      <rect width="5" height="5" fill="red" opacity="0"/>
      <circle class="marker-hit-target" r="8" fill="transparent"/>
      <line x1="0" x2="5" stroke="transparent" stroke-width="8"/>
      <g data-export-exclude><text>tooltip</text></g>
      <g><rect width="1" height="1" display="none"/></g>
      <text data-export-only display="none">static label</text>
      <defs><clipPath id="clip"><rect width="5" height="5" fill="none"/></clipPath><path id="glyph" fill="rgb(0, 0, 0)" d="M0 0h1"/></defs>
    </svg>`)
    const result = await svg_markup(svg)
    const exported = parse_svg(result)
    expect(exported.querySelectorAll(`rect`)).toHaveLength(2) // the visible one + clip shape
    expect(exported.querySelector(`circle, line`)).toBeNull()
    expect([...exported.querySelectorAll(`text`)].map((el) => el.textContent)).toEqual([
      `static label`,
    ])
    expect(exported.querySelector(`text`)?.hasAttribute(`display`)).toBe(false)
    // <use> content inherits from the use site, so its authored paint can't be elided
    expect(exported.querySelector(`defs path`)?.getAttribute(`fill`)).toBe(`rgb(0, 0, 0)`)
    expect(exported.querySelectorAll(`g`)).toHaveLength(0) // emptied groups are dropped
    expect(exported.querySelector(`clipPath rect`)).not.toBeNull()
    expect(result).not.toMatch(/<!--|data-|aria-|role=|tabindex=/)
  })

  test(`rounds a 100-unit figure to 2 decimals, leaving text, classes, hrefs and url() refs`, async () => {
    const attrs = `clip-path="url(#plot-clip-1a2b3c4d-4f3e-4234-9e12-3e4f5a6b7c8d)" class="x-3e-4" stroke="black"`
    const path = `<path id="p0.123456" d="M1.23456,2.5L-3.00499,4.1234e-7" transform="scale(0.004)" ${attrs}/>`
    const exported = await export_svg(
      `<svg viewBox="0 0 100.123456 100">${path}<text x="10.98765">0.123456</text></svg>`,
    )
    const attr = (name: string) => exported.querySelector(`path`)?.getAttribute(name)
    // ids are renamed (not rounded), and so is a ref to an id outside the figure
    const prefix = attr(`id`)?.replace(/-0$/, ``)
    expect([attr(`d`), attr(`id`)]).toEqual([`M1.23,2.5L-3,0`, `${prefix}-0`])
    expect([attr(`clip-path`), attr(`class`)]).toEqual([`url(#${prefix}-1)`, `x-3e-4`])
    expect(attr(`transform`)).toBe(`scale(0.004)`) // dimensionless factors keep precision
    expect(exported.querySelector(`text`)?.getAttribute(`x`)).toBe(`10.99`)
    expect(exported.querySelector(`text`)?.textContent).toBe(`0.123456`)
    expect(exported.getAttribute(`viewBox`)).toBe(`-0.5 -0.5 101.12 101`)
  })

  // precision follows the viewBox: 2 decimals would zero a mark drawn in tiny user units
  test.each([
    [`0 0 1 1`, [`0.5123`, `0.004`, `1`]],
    [`0 0 0.02 0.004`, [`0.5123457`, `0.004`, `0.004`]],
    [`0 0 1000 400`, [`0.51`, `0`, `400`]],
  ])(`rounds to the precision viewBox=%s resolves`, async (viewbox, expected) => {
    const exported = await export_svg(
      `<svg viewBox="${viewbox}"><circle cx="0.51234567" r="0.004"/></svg>`,
    )
    const circle = attrs_of(exported.querySelector(`circle`), `cx`, `r`)
    expect([...circle, ...attrs_of(exported, `height`)]).toEqual(expected)
  })

  // compact path data: rounding must not merge numbers split by a second dot or a sign
  test.each([
    [`M0.99.9999`, `M0.99 1`],
    [`M0.9999.5`, `M1 .5`],
    [`M1-0.001`, `M1 0`],
    [`M0.123.456`, `M0.12 0.46`],
    [`M1.23456-2.5`, `M1.23-2.5`],
    // leading zeros are packed arc flags, not numbers to round
    [`a5 5 0 011.123456 2`, `a5 5 0 011.123456 2`],
  ])(`rounding keeps compact path numbers apart: %s -> %s`, async (d_in, d_out) => {
    const exported = await export_svg(
      `<svg viewBox="0 0 100 100"><path d="${d_in}"/></svg>`,
    )
    expect(exported.querySelector(`path`)?.getAttribute(`d`)).toBe(d_out)
  })

  test(`a 200-point chart exports at under a third of its raw markup`, async () => {
    add_stylesheet(
      `.series { fill: rgb(31, 119, 180); stroke: white; stroke-width: 0.5px }`,
    )
    const rng = (idx: number) => Math.abs(Math.sin(idx * 12.9898) * 43758.5453) % 400
    const points = Array.from(
      { length: 200 },
      (_, idx) =>
        `<!----><circle class="pt" cx="${rng(idx)}" cy="${rng(idx + 1)}" r="3" data-point-idx="${idx}" role="button" tabindex="-1" aria-label="point ${idx}"></circle>`,
    ).join(``)
    const svg = mount_svg(
      `<svg viewBox="0 0 400 400"><g class="series">${points}</g></svg>`,
    )
    const result = await svg_markup(svg)
    expect(result.length).toBeLessThan(svg.outerHTML.length / 3)
    const exported = parse_svg(result)
    const circles = exported.querySelectorAll(`circle`)
    expect(circles).toHaveLength(200)
    // colors inherited from the group are written once there, not on every circle
    expect(exported.querySelector(`g`)?.getAttribute(`fill`)).toBe(`rgb(31, 119, 180)`)
    expect(circles[0].getAttributeNames().toSorted()).toEqual([`class`, `cx`, `cy`, `r`])
  })

  test(`embeds foreign canvases via their export painter at the export scale`, async () => {
    const svg = mount_svg(
      `<svg viewBox="0 0 100 50"><foreignObject x="0" y="0" width="100" height="50"><canvas width="100" height="50"></canvas></foreignObject></svg>`,
    )
    const canvas = doc_query<HTMLCanvasElement>(`canvas`)
    Object.assign(canvas, { width: 100, height: 50 })
    canvas.toDataURL = () => `data:image/png;base64,LIVE`
    const painter = (label: string) =>
      vi.fn((target: HTMLCanvasElement) => {
        target.toDataURL = () => `data:image/png;base64,${label}`
      })
    const exported_href = async (dpi?: number) =>
      (await export_svg(svg, { dpi })).querySelector(`image`)
    const first = painter(`FIRST`)
    const remove_first = set_export_painter(canvas, first)
    // stored under a registered symbol, so a duplicate copy of the package finds it too
    expect(Reflect.get(canvas, Symbol.for(`svelte-widgets.export-painter`))).toBe(first)
    const image = await exported_href(216)
    expect(first).toHaveBeenCalledExactlyOnceWith(expect.any(HTMLCanvasElement), 3)
    expect(image?.getAttribute(`href`)).toBe(`data:image/png;base64,FIRST`)
    expect(image?.getAttribute(`width`)).toBe(`100`)
    // a stale cleanup keeps the painter that replaced it; the current one's removes it
    const second = painter(`SECOND`)
    const remove_second = set_export_painter(canvas, second)
    remove_first()
    expect((await exported_href())?.getAttribute(`href`)).toBe(
      `data:image/png;base64,SECOND`,
    )
    expect(second).toHaveBeenCalledWith(expect.any(HTMLCanvasElement), 2)
    remove_second()
    expect((await exported_href())?.getAttribute(`href`)).toBe(
      `data:image/png;base64,LIVE`,
    )
  })
})

test(`HTML figures redraw backgrounds and text in CSS stacking order, skipping excluded nodes`, async () => {
  // like a split periodic-table tile: value label (z 2) before its segment (z 1) in the DOM
  const tile = mount_html(
    `<div class="tile">
    <span style="position: absolute; z-index: 2">18</span>
    <span style="text-transform: uppercase">Fe</span>
    <div style="position: absolute; z-index: 1; background-color: rgb(0, 0, 255)"></div>
    <section data-export-backdrop style="background-color: rgb(9, 9, 9)"><b style="text-transform: lowercase">Iron</b></section>
    <figcaption data-export-exclude>hint</figcaption>
    <svg viewBox="0 0 1000 1000"><path style="vector-effect: non-scaling-stroke" d="M0 0h9"/></svg>
  </div>`,
    `.tile`,
  )
  mock_boxes(() => new DOMRect(0, 0, 40, 20))
  vi.spyOn(Range.prototype, `getClientRects`).mockReturnValue([
    new DOMRect(0, 0, 10, 10),
  ] as unknown as DOMRectList)
  const exported = await export_svg(tile)
  expect(exported.getAttribute(`viewBox`)).toBe(`0 0 40 20`)
  const group = exported.querySelector(`g`)
  const painted = [...(group?.children ?? [])].map((node) =>
    node.localName === `text`
      ? node.textContent
      : (node.getAttribute(`fill`) ?? node.localName),
  )
  // text in the case CSS shows it in; a backdrop's own background stays out, its content in
  expect(painted).toEqual([`FE`, `iron`, `svg`, `rgb(0, 0, 255)`, `18`])
  // stretched tile-plot viewBoxes need their strokes kept at screen width
  expect(group?.querySelector(`path`)?.getAttribute(`vector-effect`)).toBe(
    `non-scaling-stroke`,
  )
  // a chart's overlays must not inherit its root's centered text or stroke
  const chart = `<div><svg viewBox="0 0 40 20" text-anchor="middle" stroke="red"></svg><div data-export-overlay><span>legend</span></div></div>`
  const overlay = (await export_svg(chart)).querySelector(`svg > g`)
  expect(attrs_of(overlay, `text-anchor`, `stroke`)).toEqual([`start`, `none`])
  expect(overlay?.querySelector(`text`)?.textContent).toBe(`legend`)
})

test.each([
  [
    // like any number: its z-index 5 child stays under the z-index 1 sibling that follows it
    `z-index: 0 starts a context`,
    `<div style="position: relative; z-index: 0"><b style="position: absolute; z-index: 5; background-color: red"></b></div>
    <i style="position: absolute; z-index: 1; background-color: blue"></i>`,
    [`red`, `blue`],
  ],
  [
    // each a context of its own, under the in-flow content that follows
    `negative layers paint lowest first whatever their DOM order`,
    `<div style="position: absolute; z-index: -1; background-color: red"><b style="position: absolute; z-index: 9; background-color: yellow"></b></div>
    <i style="position: absolute; z-index: -2; background-color: blue"></i>
    <p style="background-color: lime"></p>`,
    [`blue`, `red`, `yellow`, `lime`],
  ],
])(`HTML figures stack like CSS: %s`, async (_rule, markup, fills) => {
  mock_boxes(() => new DOMRect(0, 0, 40, 20))
  const stack = mount_html(`<div class="stack">${markup}</div>`, `.stack`)
  expect(fills_of(await export_svg(stack))).toEqual(fills)
})

describe(`export_figure as PNG`, () => {
  let mock_canvas_element: HTMLCanvasElement
  let object_url: ReturnType<typeof mock_object_url>

  beforeEach(() => {
    mock_canvas_element = mock_offscreen_canvas()
    object_url = mock_object_url()
    mock_image(`load`)
  })

  // one row per svg_viewbox() rejection branch (length !== 4, non-finite, width/height <= 0)
  // and per invalid DPI
  test.each<[string | undefined, number, string]>([
    [undefined, 72, `Invalid SVG dimensions for image export`],
    [`0 0`, 72, `Invalid SVG dimensions for image export`],
    [`0 0 foo 100`, 72, `Invalid SVG dimensions for image export`],
    [`0 0 0 100`, 72, `Invalid SVG dimensions for image export`],
    [`0 0 100 -50`, 72, `Invalid SVG dimensions for image export`],
    [`0 0 100 100`, 0, `Invalid DPI for export`],
    [`0 0 100 100`, NaN, `Invalid DPI for export`],
  ])(`rejects viewBox %s at %s DPI`, async (viewbox, dpi, message) => {
    await expect(png_of(make_svg(viewbox), dpi)).rejects.toThrow(message)
  })

  // CSS sizes (100x50px) override the width/height attributes (80x40): export follows the
  // rendered viewport when there is no viewBox, and pads by half the widest stroke. 1 DPI
  // rounds 10 viewBox units to 0 without the >=1px clamp; 1440 DPI is capped at 10x.
  test.each<[string | undefined, number, number, [number, number], string]>([
    [`0,0,100,100`, 72, 0, [100, 100], `0 0 100 100`],
    [`0 0 100 100`, 1440, 0, [1000, 1000], `0 0 100 100`],
    [`0 0 10 10`, 1, 0, [1, 1], `0 0 10 10`],
    [undefined, 144, 0, [200, 100], `0 0 100 50`],
    [undefined, 144, 4, [208, 108], `-2 -2 104 54`],
    [`0 0 100 50`, 144, 0, [200, 100], `0 0 100 50`],
    [`0 0 100 50`, 144, 4, [208, 108], `-2 -2 104 54`],
  ])(
    `rasterizes viewBox %s at %s DPI with stroke %s to %j px`,
    async (source_viewbox, dpi, stroke, size, viewbox) => {
      const svg = make_svg(source_viewbox)
      for (const [name, value] of Object.entries({ width: `80`, height: `40` }))
        svg.setAttribute(name, value)
      Object.assign(svg.style, { width: `100px`, height: `50px` })
      if (stroke)
        svg.append(svg_node(`rect`, { stroke: `red`, 'stroke-width': String(stroke) }))
      document.body.append(svg)
      // the declared DPI is the one rendered, past dpi_to_scale's 720 DPI cap
      expect((await read_png(await png_of(svg, dpi))).dpi).toBeCloseTo(
        Math.min(dpi, 720),
        1,
      )
      expect([mock_canvas_element.width, mock_canvas_element.height]).toEqual(size)
      expect((object_url.create.mock.calls[0][0] as Blob).type).toBe(
        `image/svg+xml;charset=utf-8`,
      )
      const exported = await object_url.rasterized()
      expect(attrs_of(exported, `viewBox`, `width`, `height`, `style`)).toEqual([
        viewbox,
        ...size.map(String),
        null, // CSS size became attributes
      ])
      expect(svg.style.width).toBe(`100px`)
      expect(attrs_of(svg, `width`, `viewBox`)).toEqual([`80`, source_viewbox ?? null])
    },
  )

  test(`rejects when canvas 2D context unavailable`, async () => {
    // createElementNS: createElement is mocked
    const canvas = document.createElementNS(`http://www.w3.org/1999/xhtml`, `canvas`)
    if (!(canvas instanceof HTMLCanvasElement)) throw new TypeError(`expected a canvas`)
    Object.assign(canvas, { width: 3, height: 3 })
    vi.spyOn(document, `createElement`).mockReturnValue({
      getContext: vi.fn().mockReturnValue(null),
    } as unknown as HTMLElement)
    await expect(png_of(make_svg(`0 0 100 100`))).rejects.toThrow(
      `Canvas 2D context not available`,
    )
    // a rejection, not a synchronous throw, so promise-chained callers see it too: a canvas
    // root drawn at a size other than its own needs a 2D context as well
    await expect(export_figure(canvas, { format: `png` })).rejects.toThrow(
      `Canvas 2D context not available`,
    )
  })

  test.each([
    [`success`, `load`, null],
    [`empty`, `load`, `Failed to generate PNG`],
    [`throw`, `load`, `encoding failed`],
    [`timeout`, `load`, `toBlob timed out`],
    [`image-throw`, `throw`, `image setup failed`],
    [`image-error`, `error`, `Failed to load SVG for image export`],
    [`image-timeout`, `never`, `SVG image load timed out`],
    [`image-slow`, `load`, null],
  ] as const)(`PNG export cleanup: %s`, async (outcome, image_event, message) => {
    vi.useFakeTimers()
    const images = mock_image(image_event, outcome === `image-slow` ? 40_000 : 0)
    if ([`empty`, `throw`, `timeout`].includes(outcome))
      vi.mocked(mock_canvas_element.toBlob).mockImplementation((callback) => {
        if (outcome === `throw`) throw new Error(`encoding failed`)
        if (outcome === `empty`) callback(null)
      })
    const size = outcome === `image-slow` ? 4000 : 100
    const result = png_of(make_svg(`0 0 ${size} ${size}`), 72).catch(
      (error: unknown) => error,
    )
    await vi.runAllTimersAsync()
    if (message)
      expect(await result).toMatchObject({ message: expect.stringContaining(message) })
    else expect(await result).toBeInstanceOf(Blob)
    expect(object_url.revoke).toHaveBeenCalledExactlyOnceWith(`blob:test-url`)
    expect(vi.getTimerCount()).toBe(0)
    if (image_event !== `load`) {
      images[0].dispatchEvent(new Event(`load`))
      await Promise.resolve()
      expect(mock_canvas_element.getContext(`2d`)?.drawImage).not.toHaveBeenCalled()
      expect(mock_canvas_element.toBlob).not.toHaveBeenCalled()
    }
  })
})

describe(`export_figure of a figure holding canvases`, () => {
  // a viewer laid out at 40x20 CSS px: a frame canvas filling it, a canvas layer over its
  // right half and an HTML legend
  const mount_scene = () => {
    const viewer = mount_html(
      `<div class="viewer" style="background-color: rgb(9, 9, 9)" data-export-backdrop><canvas class="frame"></canvas><canvas class="layer"></canvas><div class="legend" style="background-color: rgb(255, 0, 0)"><span>Fe</span></div><button>Reset</button><span class="sr-only" style="overflow: hidden">3 of 9 selected</span><span style="opacity: 0">ghost</span><span style="opacity: 0" data-export-only>Na</span></div>`,
      `.viewer`,
    )
    const [frame, layer] = document.querySelectorAll(`canvas`)
    for (const canvas of [frame, layer]) Object.assign(canvas, { width: 40, height: 20 })
    frame.toDataURL = () => `data:image/png;base64,FRAME`
    layer.toDataURL = () => `data:image/png;base64,LAYER`
    mock_boxes((element) => {
      if (element.matches(`.sr-only`)) return new DOMRect(10, 10, 1, 1)
      return element === layer ? new DOMRect(30, 15, 20, 10) : new DOMRect(10, 10, 40, 20)
    })
    vi.spyOn(Range.prototype, `getClientRects`).mockReturnValue([
      new DOMRect(12, 12, 10, 10),
    ] as unknown as DOMRectList)
    return { viewer, frame, layer }
  }

  test(`both panels snapshot before playback advances, even if encoding finishes out of order`, async () => {
    const { viewer, frame, layer } = mount_scene()
    const gate = Promise.withResolvers<undefined>()
    let step = 10
    for (const canvas of [frame, layer])
      set_export_renderer(canvas, async () => {
        const snapshot = new Blob([String(step)], { type: `image/png` })
        if (canvas === frame) await gate.promise
        return snapshot
      })
    const pending = export_svg(viewer)
    step++
    gate.resolve(undefined)
    const images = (await pending).querySelectorAll(`image`)
    expect(Array.from(images, (image) => image.getAttribute(`href`))).toEqual(
      Array(2).fill(`data:image/png;base64,${btoa(`10`)}`),
    )
  })

  test(`a failed panel waits for the remaining captures to finish`, async () => {
    const { viewer, frame, layer } = mount_scene()
    const gate = Promise.withResolvers<Blob>()
    set_export_renderer(frame, () => Promise.reject(new Error(`device lost`)))
    set_export_renderer(layer, () => gate.promise)
    const failed = vi.fn()
    const pending = export_svg(viewer).catch(failed)
    await flush()
    expect(failed).not.toHaveBeenCalled()
    gate.resolve(png_blob())
    await pending
    expect(failed).toHaveBeenCalledExactlyOnceWith(new Error(`device lost`))
  })

  test(`SVG embeds each canvas at its box under the HTML drawn over it`, async () => {
    const { viewer, frame, layer } = mount_scene()
    // a renderer (a GPU scene re-rendering itself) wins over the canvas's pixels
    const renderer = vi.fn(async () => png_blob())
    const remove_renderer = set_export_renderer(frame, renderer)
    expect(Reflect.get(frame, Symbol.for(`svelte-widgets.export-renderer`))).toBe(
      renderer,
    )
    const painter = vi.fn((target: HTMLCanvasElement) => {
      target.toDataURL = () => `data:image/png;base64,PAINTED`
    })
    set_export_painter(layer, painter)
    const blob = await export_figure(viewer, {
      format: `svg`,
      dpi: 216,
      background: `white`,
    })
    // with the background it is drawn over, for effects that blend into the page
    expect(renderer).toHaveBeenCalledExactlyOnceWith(216, `white`)
    expect(painter).toHaveBeenCalledExactlyOnceWith(expect.any(HTMLCanvasElement), 3)
    expect(blob.type).toBe(`image/svg+xml`)
    const exported = parse_svg(await blob.text())
    expect(attrs_of(exported, `viewBox`, `width`, `height`)).toEqual([
      `0 0 40 20`,
      `40`,
      `20`,
    ])
    // the backdrop, then the viewer in paint order: its own background, controls and live
    // regions left out
    expect([...exported.children].map((node) => node.localName)).toEqual([
      `rect`,
      `g`,
      `style`,
    ])
    expect(exported.firstElementChild?.getAttribute(`fill`)).toBe(`white`)
    const drawn = [...(exported.querySelector(`g`)?.children ?? [])].map(
      (node) =>
        `${node.localName} ${node.getAttribute(`href`)?.slice(0, 29) ?? (node.textContent || node.getAttribute(`fill`))}`,
    )
    expect(drawn).toEqual([
      `image data:image/png;base64,iVBORw0`,
      `image data:image/png;base64,PAINTED`,
      `rect rgb(255, 0, 0)`,
      `text Fe`,
      // a stand-in the screen hides by opacity, unlike the hidden text before it
      `text Na`,
    ])
    const [frame_image, layer_image] = exported.querySelectorAll(`image`)
    const box = [`x`, `y`, `width`, `height`, `preserveAspectRatio`]
    expect(attrs_of(frame_image, ...box)).toEqual([`0`, `0`, `40`, `20`, `none`])
    expect(attrs_of(layer_image, ...box)).toEqual([`20`, `5`, `20`, `10`, `none`])

    // without renderer or painter a canvas embeds its screen pixels
    remove_renderer()
    const plain = (await export_svg(viewer)).querySelector(`image`)
    expect(plain?.getAttribute(`href`)).toBe(`data:image/png;base64,FRAME`)
  })

  // only the walk's own unclipped content groups are flattened, never a chart's
  test(`a chart inside the figure keeps its groups and their transforms`, async () => {
    const { viewer } = mount_scene()
    viewer.style.overflow = `hidden`
    viewer
      .querySelector(`.legend`)
      ?.insertAdjacentHTML(
        `beforeend`,
        `<svg viewBox="0 0 40 20"><g transform="translate(1, 2)"><circle r="1"/></g></svg>`,
      )
    const exported = await export_svg(viewer)
    expect(exported.querySelector(`svg svg > g[transform] > circle`)).not.toBeNull()
    expect(exported.querySelectorAll(`g`)).toHaveLength(2)
  })

  test(`raster output rasterizes the same SVG at export resolution`, async () => {
    const { viewer, frame } = mount_scene()
    const frame_png = png_blob()
    const renderer = vi.fn(async () => frame_png)
    set_export_renderer(frame, renderer)
    // a bare canvas as PNG without a backdrop is its frame
    expect(await export_figure(frame, { format: `png` })).toBe(frame_png)
    const target = mock_offscreen_canvas()
    const object_url = mock_object_url()
    const images = mock_image(`load`)
    const png = await export_figure(viewer, { format: `png` })
    expect((await read_png(png)).dpi).toBeCloseTo(144, 1)
    expect([target.width, target.height]).toEqual([80, 40])
    const ctx = target.getContext.mock.results[0].value as {
      drawImage: ReturnType<typeof vi.fn>
    }
    expect(ctx.drawImage.mock.calls).toEqual([[images[0], 0, 0, 80, 40]])
    const rasterized = await object_url.rasterized()
    expect(attrs_of(rasterized, `width`, `height`, `viewBox`)).toEqual([
      `80`,
      `40`,
      `0 0 40 20`,
    ])
    expect(rasterized.querySelectorAll(`image`)).toHaveLength(2)
    expect(rasterized.querySelector(`text`)?.textContent).toBe(`Fe`)
  })

  test.each([
    [`data-export-backdrop`, `10 20 51 31`], // whole px around the legend
    [``, `0 0 100 80`],
  ])(`a figure marked "%s" spans viewBox %s`, async (marker, viewbox) => {
    const viewer = mount_html(
      `<div class="viewer" ${marker}><button>Reset</button><p style="background-color: red"></p></div>`,
      `.viewer`,
    )
    mock_boxes((element) =>
      element === viewer ? new DOMRect(5, 5, 100, 80) : new DOMRect(15.4, 25.6, 50, 30),
    )
    expect((await export_svg(viewer)).getAttribute(`viewBox`)).toBe(viewbox)
  })

  test(`a canvas without pixels is left out, one that cannot be read back fails the export`, async () => {
    const { viewer, frame, layer } = mount_scene()
    layer.width = 0
    expect((await export_svg(viewer)).querySelectorAll(`image`)).toHaveLength(1)
    // a figure missing its canvas would pass for the whole one
    frame.toDataURL = () => {
      throw new DOMException(`tainted`, `SecurityError`)
    }
    await expect(svg_markup(viewer)).rejects.toThrow(
      `Cannot export a canvas holding cross-origin content`,
    )
    frame.toDataURL = () => {
      throw new Error(`context lost`)
    }
    await expect(svg_markup(viewer)).rejects.toThrow(`context lost`)
  })

  test(`a bare canvas repaints through its export painter at the export scale`, async () => {
    const { frame } = mount_scene()
    const target = mock_offscreen_canvas()
    const painter = vi.fn()
    set_export_painter(frame, painter)
    const png = await export_figure(frame, { format: `png`, dpi: 216 })
    expect(painter).toHaveBeenCalledExactlyOnceWith(target, 3)
    expect((await read_png(png)).dpi).toBeCloseTo(216, 1)
  })

  test(`rejects a figure that has not been laid out`, async () => {
    const { viewer, frame } = mount_scene()
    const renderer = vi.fn(async () => png_blob())
    set_export_renderer(frame, renderer)
    mock_boxes(() => new DOMRect())
    await expect(svg_markup(viewer)).rejects.toThrow(
      `Cannot export an element that has not been laid out`,
    )
    // checked before the (possibly GPU) frame render
    expect(renderer).not.toHaveBeenCalled()
  })
})

describe(`raster formats`, () => {
  const encoding_canvas = (
    type: string | null,
    bytes = type === `image/jpeg` ? jpeg_bytes : Buffer.from(png_base64, `base64`),
  ) => {
    const canvas = document.createElement(`canvas`)
    canvas.toBlob = vi.fn((callback: BlobCallback) =>
      callback(type === null ? null : new Blob([bytes], { type })),
    )
    return canvas
  }
  // start of image, a JFIF header declaring 72 dots per inch, end of image
  // oxfmt-ignore
  const jpeg_bytes = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0, 72, 0, 72, 0, 0, 0xff, 0xd9)
  // Exports rasterize onto a canvas whose encoder answers in `format`
  const mock_encoder = (format: `png` | `webp` | `jpeg`) => {
    const target = mock_offscreen_canvas()
    target.toBlob = encoding_canvas(`image/${format}`).toBlob
    mock_image(`load`)
    return { target, ...mock_object_url() }
  }
  const jpeg_density = async (blob: Blob) => {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const view = new DataView(bytes.buffer)
    return { unit: bytes[13], x: view.getUint16(14), y: view.getUint16(16), bytes }
  }

  test.each([
    [`png`, `image/png`],
    [`webp`, `image/webp`],
    [`jpeg`, `image/jpeg`],
  ] as const)(`encode_canvas writes %s with the quality given`, async (format, mime) => {
    const canvas = encoding_canvas(mime)
    const blob = await encode_canvas(canvas, 300, format, 0.5)
    expect(blob.type).toBe(mime)
    expect(canvas.toBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Function), mime, 0.5)
    if (format === `png`) expect((await read_png(blob)).dpi).toBeCloseTo(300, 1)
    if (format === `jpeg`)
      expect(await jpeg_density(blob)).toMatchObject({ unit: 1, x: 300, y: 300 })
  })

  // a browser without the encoder answers with a PNG, which would be saved under the wrong name
  test.each([
    [`image/png`, `This browser cannot encode WEBP images`],
    [null, `Failed to generate WEBP`],
  ])(`encode_canvas rejects a %s answer to a WebP request`, async (type, message) => {
    await expect(encode_canvas(encoding_canvas(type), 144, `webp`)).rejects.toThrow(
      message,
    )
  })

  test(`a JPEG's DPI replaces its JFIF header or adds one, and other bytes are refused`, async () => {
    const encode = (bytes: Uint8Array<ArrayBuffer>, dpi: number) =>
      encode_canvas(encoding_canvas(`image/jpeg`, bytes), dpi, `jpeg`)
    const with_header = await jpeg_density(await encode(jpeg_bytes, 600))
    expect(with_header).toMatchObject({ unit: 1, x: 600, y: 600 })
    expect(with_header.bytes).toHaveLength(jpeg_bytes.length)
    // straight from start of image to end of image: the header is inserted between them
    const added = await jpeg_density(
      await encode(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9), 96),
    )
    expect(added).toMatchObject({ unit: 1, x: 96, y: 96 })
    expect([...added.bytes.subarray(-2)]).toEqual([0xff, 0xd9])
    await expect(encode(new TextEncoder().encode(`test`), 96)).rejects.toThrow(
      `Canvas encoder returned no JPEG (4 bytes)`,
    )
  })

  // answers are kept per module instance, which test files share: a fresh one starts unasked
  // and is dropped again, so no later file inherits this canvas's answers
  test(`can_encode asks the canvas once per lossy format and always grants PNG`, async () => {
    vi.resetModules()
    onTestFinished(() => void vi.resetModules())
    const { can_encode } = await import(`#lib/figure-export/index.ts`)
    const to_data_url = vi
      .spyOn(HTMLCanvasElement.prototype, `toDataURL`)
      .mockImplementation((type?: string) =>
        type === `image/webp` ? `data:image/webp;base64,AA` : `data:image/png;base64,AA`,
      )
    expect(
      [`png`, `webp`, `jpeg`, `webp`].map((format) => can_encode(format as `png`)),
    ).toEqual([true, true, false, true])
    expect(to_data_url).toHaveBeenCalledTimes(2)
  })

  // figure_sources draws transparent by default; the pane's Background option and JPEG (no
  // alpha) get the color the figure is seen on
  test.each([
    [`png`, false, null],
    [`png`, true, `rgb(20, 20, 20)`],
    [`webp`, false, null],
    [`jpeg`, false, `rgb(20, 20, 20)`],
    [`svg`, false, null],
    [`svg`, true, `rgb(20, 20, 20)`],
  ] as const)(
    `figure_sources draws %s with opaque=%s on background %s`,
    async (format, opaque, fill) => {
      const figure = mount_svg(
        `<main style="background-color: rgb(20, 20, 20)"><svg viewBox="0 0 10 10"></svg></main>`,
      )
      const encoder = format === `svg` ? null : mock_encoder(format)
      const file = await figure_sources(() => figure)[format]?.({ png_dpi: 144, opaque })
      // SVG is handed on as text (copyable), a raster as the file encoded from that SVG
      expect(typeof file === `string`).toBe(format === `svg`)
      const drawn =
        typeof file === `string` ? parse_svg(file) : await encoder?.rasterized()
      expect(drawn && fills_of(drawn)).toEqual(fill ? [fill] : [])
    },
  )

  // JPEG has no alpha, so its transparent pixels would come out black without a backdrop
  test.each([
    [`jpeg`, undefined, null],
    [`jpeg`, `black`, `black`],
    // a color only CSS knows is written as one SVG renderers read
    [`jpeg`, `oklch(0 0 0)`, `rgb(0, 0, 0)`],
    [`jpeg`, `rgba(0, 0, 0, 0.5)`, `rgba(0, 0, 0, 0.5)`],
    [`webp`, undefined, null],
  ] as const)(
    `%s with background %s paints %s behind the figure`,
    async (format, background, fill) => {
      const mime = `image/${format}`
      const { target, rasterized } = mock_encoder(format)
      const blob = await export_figure(make_svg(`0 0 10 10`), {
        format,
        background,
        quality: 0.8,
      })
      expect(blob.type).toBe(mime)
      expect(target.toBlob).toHaveBeenCalledExactlyOnceWith(
        expect.any(Function),
        mime,
        0.8,
      )
      expect(fills_of(await rasterized())).toEqual(fill ? [fill] : [])
      // and a translucent one would blend over black: the JPEG canvas starts white
      const context = target.getContext.mock.results[0].value as MockContext
      expect(context.fillRect.mock.calls).toEqual(
        format === `jpeg` ? [[0, 0, target.width, target.height]] : [],
      )
      if (format === `jpeg`) expect(context.fillStyle).toBe(`#fff`)
    },
  )
})

test(`a background paints the whole padded viewBox behind an SVG figure`, async () => {
  const svg = mount_svg(
    `<svg viewBox="0 0 100 50" aria-label="Chart"><rect width="10" height="10" stroke="black" stroke-width="4"/></svg>`,
  )
  const exported = await export_svg(svg, { background: `rgb(1, 2, 3)` })
  const [title, backdrop] = exported.children
  expect(title.localName).toBe(`title`)
  expect(attrs_of(backdrop, `x`, `y`, `width`, `height`, `fill`)).toEqual([
    `-2`,
    `-2`,
    `100%`,
    `100%`,
    `rgb(1, 2, 3)`,
  ])
  expect(exported.getAttribute(`viewBox`)).toBe(`-2 -2 104 54`)
})

// Computed color-bar backgrounds, whose colors carry their own commas, become SVG gradients
// over the element's background color. A side or a deg angle sets the direction; any other
// background image (a corner, another angle unit, several layers, px offsets, color hints)
// leaves just the color, never a gradient with stops that are no colors.
// oxfmt-ignore
test.each([
  [`linear-gradient(to right, rgb(0, 0, 255) 0%, rgb(255, 0, 0) 100%)`, { vector: [`0`, `0.5`, `1`, `0.5`], stops: [[`rgb(0, 0, 255)`, `0%`], [`rgb(255, 0, 0)`, `100%`]] }],
  [`linear-gradient(to top, red 0%, rgba(0, 128, 0, 0.5) 50%, blue 100%)`, { vector: [`0.5`, `1`, `0.5`, `0`], stops: [[`red`, `0%`], [`rgba(0, 128, 0, 0.5)`, `50%`], [`blue`, `100%`]] }],
  // Chrome's computed value for evenly spaced stops omits their offsets
  [`linear-gradient(to right, rgb(68, 1, 84), rgb(33, 145, 140), rgb(253, 231, 37))`, { vector: [`0`, `0.5`, `1`, `0.5`], stops: [[`rgb(68, 1, 84)`, `0%`], [`rgb(33, 145, 140)`, `50%`], [`rgb(253, 231, 37)`, `100%`]] }],
  // no direction is `to bottom`; angles map onto the bounding box
  [`linear-gradient(red, blue)`, { vector: [`0.5`, `0`, `0.5`, `1`], stops: [[`red`, `0%`], [`blue`, `100%`]] }],
  [`linear-gradient(270deg, red 0%, blue 100%)`, { vector: [`1`, `0.5`, `0`, `0.5`], stops: [[`red`, `0%`], [`blue`, `100%`]] }],
  // wide-gamut and mixed colors compute to syntax only browsers read
  [`linear-gradient(to right, color(srgb 1 0 0 / 0.5) 0%, oklch(1 0 0) 100%)`, { vector: [`0`, `0.5`, `1`, `0.5`], stops: [[`rgba(255, 0, 0, 0.5)`, `0%`], [`rgb(255, 255, 255)`, `100%`]] }],
  [`linear-gradient(to top right, red, blue)`, null],
  [`linear-gradient(0.5turn, red, blue)`, null],
  [`linear-gradient(rgba(128, 128, 128, 0.2), rgba(128, 128, 128, 0.2)), linear-gradient(red, blue)`, null],
  [`linear-gradient(rgb(255, 0, 0) 10px, rgb(0, 0, 255) 30px)`, null],
  [`linear-gradient(red 0%, 30%, blue 100%)`, null],
  [`none`, null],
])(`HTML figures redraw background %s as an SVG gradient`, async (background, expected) => {
  const bar = document.createElement(`div`)
  bar.style.backgroundImage = background
  bar.style.backgroundColor = `rgb(9, 9, 9)`
  document.body.replaceChildren(bar)
  mock_boxes(() => new DOMRect(0, 0, 40, 20))
  const svg = await export_svg(bar)
  const gradient = svg.querySelector(`linearGradient`)
  const fills = fills_of(svg)
  if (!expected) {
    expect([gradient, fills]).toEqual([null, [`rgb(9, 9, 9)`]])
    return
  }
  expect(attrs_of(gradient, `x1`, `y1`, `x2`, `y2`)).toEqual(expected.vector)
  const stops = [...(gradient?.children ?? [])].map((stop) => attrs_of(stop, `stop-color`, `offset`))
  expect(stops).toEqual(expected.stops)
  expect(fills).toEqual([`rgb(9, 9, 9)`, `url(#${gradient?.id})`])
})
