// Standalone figure export: a live SVG chart, or any HTML element laid out as a figure (a CSS
// grid, a viewer holding canvases under HTML labels, a panel of several charts), as
// self-contained SVG markup or a PNG, WebP or JPEG, all through export_figure. The DOM
// conventions it honors:
// - `data-export-exclude`: element (and subtree) left out of exports, as controls (inputs,
//   buttons) and visually hidden text (`.sr-only`) always are in HTML
// - `data-export-only`: static stand-in, hidden on screen, shown in exports: by display: none
//   in an SVG, by opacity: 0 or visibility: hidden in HTML, which is redrawn from its layout
// - `data-export-backdrop`: HTML element whose own background and border are the page's
//   backdrop for what it holds (a viewer's panel color), left out so the `background` option
//   decides it. Exported itself, such a figure spans what it holds, not rows left out of it.
// - `data-export-overlay`: HTML root laid over a chart's SVG (legend, color bar), a sibling
//   or descendant of the SVG's parent, redrawn as SVG at its on-screen position
// - set_export_painter, set_export_renderer: canvases redraw at export resolution instead of
//   being upscaled
import { paint_color } from './attachments/contrast-color.ts'
import { blob_to_data_url } from './browser/download.ts'
import { clamp, hash_string, with_timeout } from './utils.ts'

// Default PNG resolution: exactly 2x CSS pixels
export const DEFAULT_PNG_DPI = 144

// Repaints a canvas's content onto `target`, sizing it, at `pixel_ratio` device pixels per
// CSS pixel. Charts register one per canvas so exports draw the marks at export resolution,
// not as an upscaled screen bitmap.
export type ExportPainter = (target: HTMLCanvasElement, pixel_ratio: number) => void

// Renders a canvas's content as a PNG at `dpi`, for canvases that cannot repaint onto another:
// a GPU scene re-renders its own drawing buffer at the export size and encodes that.
// `background` is the color the export paints behind the figure (none on a transparent one),
// for effects that blend into the page, like a depth fade.
// All panels start capture in one turn. Snapshot live state before awaiting encoding.
// Renderers sharing a GPU buffer must coordinate access to it.
export type ExportRenderer = (dpi: number, background?: string) => Promise<Blob>

// Stored on the canvas under registered symbols, so duplicate copies of this package (an
// app and a library each bundling one) still find each other's painters and renderers
const EXPORT_PAINTER: unique symbol = Symbol.for(`svelte-widgets.export-painter`)
const EXPORT_RENDERER: unique symbol = Symbol.for(`svelte-widgets.export-renderer`)
type ExportableCanvas = HTMLCanvasElement & {
  [EXPORT_PAINTER]?: ExportPainter
  [EXPORT_RENDERER]?: ExportRenderer
}

// Stores a canvas's painter or renderer. Returns a cleanup that removes it (unless another
// replaced it since), suited to returning from an $effect.
const registrar =
  <Key extends typeof EXPORT_PAINTER | typeof EXPORT_RENDERER>(key: Key) =>
  (canvas: ExportableCanvas, value: ExportableCanvas[Key]) => {
    canvas[key] = value
    return () => {
      if (canvas[key] === value) canvas[key] = undefined
    }
  }
// Register `painter` as the way exports redraw `canvas`
export const set_export_painter: (
  canvas: HTMLCanvasElement,
  painter: ExportPainter,
) => () => void = registrar(EXPORT_PAINTER)
// Register `renderer` as the way exports render `canvas`, ahead of any painter
export const set_export_renderer: (
  canvas: HTMLCanvasElement,
  renderer: ExportRenderer,
) => () => void = registrar(EXPORT_RENDERER)

// PNG DPI -> render scale relative to the 72 DPI baseline, capped at 10x. DPI floors
// at 1 (non-finite -> 72) so bad inputs can't yield 0x0 canvases or NaN pixel ratios.
export const dpi_to_scale = (png_dpi: number): number =>
  clamp(Number.isFinite(png_dpi) ? png_dpi : 72, 1, 720) / 72

// Encoding cost grows with image pixels or recording size, but stalled exports stay bounded.
export const export_timeout_ms = (estimated_megabytes: number): number =>
  Math.min(300_000, 30_000 + estimated_megabytes * 1000)

// CRC-32 of PNG chunk types and data (ISO 3309, as zlib computes it)
const crc32 = (bytes: Uint8Array): number => {
  // Only 13 bytes per image. A lookup table costs more to initialize than this loop.
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

// The PNG declaring `png_dpi` as its physical resolution (a pHYs chunk right after IHDR,
// replacing one the encoder wrote): without it documents assume 72 or 96 DPI and place a
// 300 DPI export at 3-4x its on-screen size
export async function set_png_dpi(png: Blob, png_dpi: number): Promise<Blob> {
  // Read chunk headers in small blocks. The pixel data can stay in the original Blob.
  const read = async (pos: number) =>
    new DataView(await png.slice(pos, pos + 4096).arrayBuffer())
  let view = await read(0)
  if (
    view.byteLength < 16 ||
    view.getUint32(0) !== 0x89504e47 ||
    view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(12) !== 0x49484452
  )
    // PNG signature + IHDR
    throw new Error(`Canvas encoder returned no PNG (${png.size} bytes)`)
  const phys = new Uint8Array(21)
  const phys_view = new DataView(phys.buffer)
  phys_view.setUint32(0, 9)
  phys.set([0x70, 0x48, 0x59, 0x73], 4) // pHYs
  const pixels_per_meter = Math.round(png_dpi / 0.0254)
  phys_view.setUint32(8, pixels_per_meter)
  phys_view.setUint32(12, pixels_per_meter)
  phys[16] = 1 // unit: meter
  phys_view.setUint32(17, crc32(phys.subarray(4, 17)))
  const ihdr_end = 8 + 12 + view.getUint32(8)
  const parts: BlobPart[] = [png.slice(0, ihdr_end), phys]
  // pHYs must precede IDAT, and other metadata can be larger than one header block.
  let base = 0
  for (let pos = ihdr_end; pos < png.size;) {
    if (pos + 8 > base + view.byteLength) {
      base = pos
      view = await read(pos)
    }
    const kind = view.getUint32(pos - base + 4)
    if (kind === 0x49444154) {
      // IDAT
      parts.push(png.slice(pos))
      break
    }
    const end = pos + 12 + view.getUint32(pos - base)
    if (kind !== 0x70485973) parts.push(png.slice(pos, end)) // pHYs
    pos = end
  }
  return new Blob(parts, { type: `image/png` })
}

// The JPEG declaring `dpi` as its resolution: a JFIF header (right after the start-of-image
// marker, replacing the encoder's) with its density in dots per inch
async function set_jpeg_dpi(jpeg: Blob, dpi: number): Promise<Blob> {
  const bytes = new Uint8Array(await jpeg.slice(0, 11).arrayBuffer())
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8)
    throw new Error(`Canvas encoder returned no JPEG (${jpeg.size} bytes)`)
  const has_jfif =
    bytes[2] === 0xff &&
    bytes[3] === 0xe0 &&
    String.fromCodePoint(...bytes.subarray(6, 11)) === `JFIF\0`
  const density = clamp(Math.round(dpi), 1, 0xffff)
  const [high, low] = [density >> 8, density & 0xff]
  // marker, segment length 16, "JFIF\0", version 1.1, unit 1 (inch), x and y density, no thumbnail
  // oxfmt-ignore
  const header = Uint8Array.of(0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, high, low, high, low, 0, 0)
  const rest = jpeg.slice(has_jfif ? 4 + new DataView(bytes.buffer).getUint16(4) : 2)
  return new Blob([bytes.subarray(0, 2), header, rest], { type: `image/jpeg` })
}

export type RasterFormat = `png` | `webp` | `jpeg`
const RASTER_MIME: Record<RasterFormat, string> = {
  png: `image/png`,
  webp: `image/webp`,
  jpeg: `image/jpeg`,
}
// Quality of WebP and JPEG encodes that set none (0 to 1). WebP at 0.9 came out at about half
// the PNG's size on charts and a quarter on shaded 3D scenes.
const DEFAULT_RASTER_QUALITY = 0.9

// Whether this browser's canvas encodes `format`. One that cannot writes PNG without a word
// (Safari for WebP, every browser for AVIF), so callers offer only the formats this confirms.
const encodable = new Map<RasterFormat, boolean>()
export function can_encode(format: RasterFormat): boolean {
  let known = encodable.get(format)
  if (known === undefined) {
    const mime = RASTER_MIME[format]
    known =
      format === `png` ||
      document.createElement(`canvas`).toDataURL(mime).startsWith(`data:${mime}`)
    encodable.set(format, known)
  }
  return known
}

// A canvas's pixels as a `format` file, its encode bounded by export_timeout_ms. PNG and JPEG
// declare `dpi` as their physical resolution; WebP has no field for one. `quality` applies to
// WebP and JPEG. Public for renderers that encode their own canvas (see set_export_renderer).
export async function encode_canvas(
  canvas: HTMLCanvasElement,
  dpi: number,
  format: RasterFormat = `png`,
  quality = DEFAULT_RASTER_QUALITY,
): Promise<Blob> {
  const [mime, name] = [RASTER_MIME[format], format.toUpperCase()]
  const blob = await with_timeout(
    () =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (encoded) =>
            encoded ? resolve(encoded) : reject(new Error(`Failed to generate ${name}`)),
          mime,
          quality,
        )
      }),
    export_timeout_ms((canvas.width * canvas.height * 4) / 1e6),
    `${name} toBlob`,
  )
  if (blob.type !== mime) throw new Error(`This browser cannot encode ${name} images`)
  if (format === `png`) return set_png_dpi(blob, dpi)
  return format === `jpeg` ? set_jpeg_dpi(blob, dpi) : blob
}

// `source` drawn to fill a fresh canvas of `width` x `height` pixels, encoded as a `format`
// file declaring `dpi`
async function paint_raster(
  source: CanvasImageSource,
  [width, height]: [number, number],
  dpi: number,
  format?: RasterFormat,
  quality?: number,
): Promise<Blob> {
  const canvas = Object.assign(document.createElement(`canvas`), { width, height })
  const ctx = canvas.getContext(`2d`)
  if (!ctx) throw new Error(`Canvas 2D context not available`)
  // JPEG has no alpha: start from white, or a translucent background would encode over black
  if (format === `jpeg`) {
    ctx.fillStyle = `#fff`
    ctx.fillRect(0, 0, width, height)
  }
  ctx.drawImage(source, 0, 0, width, height)
  return encode_canvas(canvas, dpi, format, quality)
}

// === SVG serialization ===

const SVG_NS = `http://www.w3.org/2000/svg`

// Paint properties a standalone SVG must carry itself (it loses the page stylesheets), with
// their initial values. Inherited ones are written only where they change from the parent,
// the others only where they leave their initial value, so the file stays small. The fonts
// have no fixed initial value, so the root always pins the page's.
const INHERITED_STYLES = {
  fill: `rgb(0, 0, 0)`,
  'fill-opacity': `1`,
  stroke: `none`,
  'stroke-width': `1`,
  'stroke-opacity': `1`,
  'stroke-dasharray': `none`,
  'stroke-linecap': `butt`,
  'stroke-linejoin': `miter`,
  'font-family': ``,
  'font-size': ``,
  'font-weight': `400`,
  'font-style': `normal`,
  'text-anchor': `start`,
  'dominant-baseline': `auto`,
  'paint-order': `normal`,
  visibility: `visible`,
}
const OWN_STYLES = {
  opacity: `1`,
  'stop-color': `rgb(0, 0, 0)`,
  'stop-opacity': `1`,
  // a figure stretching a large viewBox into a few px would otherwise lose its strokes
  'vector-effect': `none`,
  // page CSS may clip a plot area, and a lost clip shows marks panned beyond it
  'clip-path': `none`,
}
const PAINT_STYLES = [
  ...Object.entries(INHERITED_STYLES).map((entry) => [...entry, true] as const),
  ...Object.entries(OWN_STYLES).map((entry) => [...entry, false] as const),
]
// Containers whose content only renders where referenced, so nothing in them is stripped
const DEFINITION_TAGS = new Set([
  `defs`,
  `clipPath`,
  `mask`,
  `pattern`,
  `marker`,
  `symbol`,
  `linearGradient`,
  `radialGradient`,
  `filter`,
])
// oxfmt-ignore
const SHAPE_TAGS = new Set([`rect`, `circle`, `ellipse`, `path`, `line`, `polyline`, `polygon`])
const is_no_paint = (paint: string): boolean =>
  paint === `none` || paint === `transparent` || /^rgba\(.*,\s*0\)$/.test(paint)
// A computed color as paint every SVG reader takes: color-mix() and the wide-gamut functions
// compute to `color(srgb …)`, `oklch(…)` and the like, which only browsers parse
const svg_color = (color: string): string => {
  const rgba = /^(?:color|(?:ok)?l(?:ab|ch))\(/.test(color) && paint_color(color)
  if (!rgba) return color
  const [red, green, blue, opacity] = rgba
  // the canvas reads alpha in 8 bits: two decimals unless the byte needs a third, as CSSOM
  const short = Math.round(opacity * 100) / 100
  const alpha =
    Math.round(short * 255) === Math.round(opacity * 255)
      ? short
      : Math.round(opacity * 1000) / 1000
  return alpha < 1
    ? `rgba(${red}, ${green}, ${blue}, ${alpha})`
    : `rgb(${red}, ${green}, ${blue})`
}
const COLOR_STYLES = new Set([`fill`, `stroke`, `stop-color`])

type ResolvedStyles = Record<string, string> &
  typeof INHERITED_STYLES &
  typeof OWN_STYLES & { display: string }

// Write each paint property onto `clone` where it differs from what the clone would inherit,
// and drop authored ones that are redundant, except in definitions: content a <use> clones
// inherits from the use site, so its authored values are never redundant. Reads the browser's
// computed style, then the authored style and attribute for engines that don't compute SVG
// presentation attributes.
function inline_styles(
  live: Element,
  clone: Element,
  parent: ResolvedStyles | null,
  in_defs: boolean,
): ResolvedStyles {
  const computed = getComputedStyle(live)
  // the loop below overwrites every initial value
  const resolved: ResolvedStyles = {
    ...INHERITED_STYLES,
    ...OWN_STYLES,
    // Read for stripping, never written: an element is either exported visible or dropped
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- an empty value is unset too
    display: computed.display || live.getAttribute(`display`) || `inline`,
  }
  // reading .style off an element without one builds it an empty declaration
  const clone_style = clone.hasAttribute(`style`) && (clone as SVGElement).style
  for (const [prop, initial, inherited] of PAINT_STYLES) {
    const expected = (inherited ? parent?.[prop] : undefined) ?? initial
    // empty strings mean "not set" at every level, hence || rather than ??
    let value =
      computed.getPropertyValue(prop) ||
      (live as SVGElement).style?.getPropertyValue(prop) ||
      // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- an empty attribute is unset too
      live.getAttribute(prop) ||
      expected
    if (value.includes(`px`)) value = value.replaceAll(/(?<num>\d)px\b/g, `$<num>`)
    if (prop === `font-weight` && value === `normal`) value = `400`
    if (COLOR_STYLES.has(prop)) value = svg_color(value)
    resolved[prop] = value
    if (clone_style) clone_style.removeProperty(prop)
    if (value !== expected) clone.setAttribute(prop, value)
    else if (!in_defs) clone.removeAttribute(prop)
  }
  return resolved
}

// Hidden elements, transparent hit targets and interaction-only markup render nothing
function renders_nothing(live: Element, styles: ResolvedStyles): boolean {
  if (live.hasAttribute(`data-export-exclude`)) return true
  if (live.hasAttribute(`data-export-only`)) return false
  if (styles.display === `none` || styles.opacity === `0`) return true
  if (styles.visibility === `hidden` && live.childElementCount === 0) return true
  return (
    SHAPE_TAGS.has(live.localName) &&
    (live.localName === `line` || is_no_paint(styles.fill)) && // lines have no fill
    (is_no_paint(styles.stroke) || styles[`stroke-width`] === `0`)
  )
}

// `canvas` repainted at `scale` by its registered painter (see set_export_painter), else the
// live canvas with its screen pixels
function painted(canvas: ExportableCanvas, scale: number): HTMLCanvasElement {
  const painter = canvas[EXPORT_PAINTER]
  if (!painter) return canvas
  const target = document.createElement(`canvas`)
  painter(target, scale)
  return target
}

// A canvas's content as a PNG at `dpi`: from its export renderer, else repainted by its
// export painter, else its current pixels scaled to the export size
async function canvas_png(canvas: ExportableCanvas, dpi: number): Promise<Blob> {
  const renderer = canvas[EXPORT_RENDERER]
  if (renderer) return renderer(dpi)
  const scale = dpi_to_scale(dpi)
  const export_dpi = scale * 72 // the DPI the scale realizes, after dpi_to_scale's clamping
  const repainted = painted(canvas, scale)
  if (repainted !== canvas) return encode_canvas(repainted, export_dpi)
  const width = Math.max(1, Math.round((canvas.clientWidth || canvas.width) * scale))
  const height = Math.max(1, Math.round((canvas.clientHeight || canvas.height) * scale))
  if (width === canvas.width && height === canvas.height)
    return encode_canvas(canvas, export_dpi)
  return paint_raster(canvas, [width, height], export_dpi)
}

type SvgViewbox = [x: number, y: number, width: number, height: number]

type WalkState = {
  // how far strokes reach past the figure's viewBox, in its user units (its edge padding)
  pad: number
  // The figure's viewBox and the matrix from screen px into its user units, for measuring
  // that reach. Null where there is nothing to measure against (nested and unrendered SVGs).
  frame: { viewbox: SvgViewbox; to_user: DOMMatrix } | null
  // Canvases met on the way, each with the <image> standing in for it (see embed_canvases)
  canvases: [canvas: HTMLCanvasElement, image: SVGElement][]
  // [left, top, right, bottom] around the HTML redrawn so far, in its figure's CSS px
  extent: Bounds
}
const walk_state = (frame: WalkState[`frame`] = null): WalkState => ({
  pad: 0,
  frame,
  canvases: [],
  extent: [Infinity, Infinity, -Infinity, -Infinity], // nothing drawn yet
})

// A <canvas> is a live bitmap, not markup: the serializer would emit an empty element. Each
// one's stand-in <image> gets its content as a data URL: rendered at `dpi` when it has an
// export renderer, repainted at that scale when it has a painter, else its screen pixels.
// Start every capture alongside the HTML snapshot, before playback can advance. Even on
// failure, wait for the other renderers to restore their live buffers before returning.
async function embed_canvases(
  canvases: WalkState[`canvases`],
  dpi: number,
  background?: string,
) {
  const results = await Promise.allSettled(
    canvases.map(async ([canvas, image]) => {
      const renderer = (canvas as ExportableCanvas)[EXPORT_RENDERER]
      const href = renderer
        ? await blob_to_data_url(await renderer(dpi, background))
        : painted(canvas, dpi_to_scale(dpi)).toDataURL(`image/png`)
      image.setAttribute(`href`, href)
    }),
  )
  const failure = results.find((result) => result.status === `rejected`)
  if (!failure) return
  const error: unknown = failure.reason
  if (!(error instanceof DOMException && error.name === `SecurityError`)) throw error
  throw new Error(
    `Cannot export a canvas holding cross-origin content: load its images with CORS (crossorigin="anonymous")`,
    { cause: error },
  )
}

// A nested <svg> draws inside its own viewport, so its strokes never pad the figure around it
const NESTED = { pad: Infinity, frame: null }

// How far a stroke of half-width `half` on `live` reaches past the figure's viewBox, in its
// user units and at most the half-width: only that much is clipped without padding. Wide
// strokes well inside the figure (Sankey links) reach nowhere near an edge. A non-scaling
// stroke keeps its screen width whatever transforms its element. Under an uneven scale the
// stroke reaches a different distance along each axis.
function stroke_reach(
  live: Element,
  half: number,
  frame: WalkState[`frame`],
  non_scaling: boolean,
): number {
  if (!frame || !(live instanceof SVGGraphicsElement)) return half
  const ctm = live.getScreenCTM()
  if (!ctm) return half // not rendered, so nothing says it stays inside
  const to_figure = frame.to_user.multiply(ctm)
  const { x, y, width, height } = live.getBBox()
  const corners = [x, x + width].flatMap((corner_x) =>
    [y, y + height].map((corner_y) =>
      new DOMPoint(corner_x, corner_y).matrixTransform(to_figure),
    ),
  )
  const [xs, ys] = [corners.map((point) => point.x), corners.map((point) => point.y)]
  const [left, top, box_width, box_height] = frame.viewbox
  // the stroke's round pen maps to an ellipse: its half-extents along the figure's axes
  const { a, b, c, d } = non_scaling ? frame.to_user : to_figure
  const [reach_x, reach_y] = [half * Math.hypot(a, c), half * Math.hypot(b, d)]
  const past = (along: number[], start: number, size: number, reach: number) => {
    const overflow = Math.max(
      start - Math.min(...along),
      Math.max(...along) - start - size,
    )
    return clamp(overflow + reach, 0, reach)
  }
  return Math.max(past(xs, left, box_width, reach_x), past(ys, top, box_height, reach_y))
}

// Walk the live tree and its clone in lockstep: inline styles, strip what renders nothing,
// swap foreign canvases for images and track how far strokes reach past the viewBox
function prepare_clone(
  live: Element,
  clone: Element,
  parent: ResolvedStyles | null,
  in_defs: boolean,
  state: WalkState,
): void {
  const styles = inline_styles(live, clone, parent, in_defs)
  // Static stand-ins for interactive markup, hidden on screen
  if (live.hasAttribute(`data-export-only`)) clone.removeAttribute(`display`)
  if (!in_defs && renders_nothing(live, styles)) return clone.remove()
  if (live.localName === `foreignObject`) {
    const canvas = live.querySelector(`canvas`)
    if (!canvas) return
    if (!canvas.width || !canvas.height) return clone.remove()
    const image = svg_el(`image`, {})
    for (const attr of [`x`, `y`, `width`, `height`]) {
      const value = live.getAttribute(attr)
      if (value != null) image.setAttribute(attr, value)
    }
    clone.replaceWith(image)
    state.canvases.push([canvas, image])
    return
  }
  if (!in_defs && !is_no_paint(styles.stroke)) {
    // stroke widths may carry units (`1.5px`), which Number() rejects
    const half = Number.parseFloat(styles[`stroke-width`]) / 2 // oxlint-disable-line unicorn/prefer-number-coercion
    // a thinner stroke cannot reach further than one already found, so it is not measured
    const non_scaling = styles[`vector-effect`] === `non-scaling-stroke`
    if (half > state.pad)
      state.pad = Math.max(state.pad, stroke_reach(live, half, state.frame, non_scaling))
  }
  const children_in_defs = in_defs || DEFINITION_TAGS.has(live.localName)
  const clone_children = [...clone.children]
  ;[...live.children].forEach((child, idx) => {
    if (clone_children[idx])
      prepare_clone(
        child,
        clone_children[idx],
        styles,
        children_in_defs,
        child.localName === `svg` ? { ...state, ...NESTED } : state,
      )
  })
}

// Rounds decimals with more than `digits` fraction digits (or a negative exponent) to `digits`
// places, long floats dominating chart file sizes. url(#…) references match first and stay
// verbatim: ids are UUIDs, whose `3e-1234` reads as a number. Whole number tokens match, never
// a tail like `99.9999` in compact path data `0.99.9999`, and a rounded number that lost the
// dot or sign separating it from a neighbor (`0.99.9999`, `1-0.001`) gets a space.
const NUMBER_TOKEN = /url\([^)]*\)|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi
const decimal_rounder = (digits: number): ((text: string) => string) => {
  const long_decimal = new RegExp(`\\.\\d{${digits + 1}}|e-`, `i`)
  const factor = 10 ** digits
  return (text) =>
    !long_decimal.test(text)
      ? text
      : text.replaceAll(NUMBER_TOKEN, (match, offset: number) => {
          // a leading zero before a digit marks compact arc flags (`a5 5 0 011.5 2`)
          if (/^url\(|^-?0\d/.test(match) || !long_decimal.test(match)) return match
          const rounded = String(Math.round(Number(match) * factor) / factor || 0)
          const merges_before =
            /[\d.]/.test(text[offset - 1] ?? ``) && /^\d/.test(rounded)
          const merges_after =
            text[offset + match.length] === `.` && !rounded.includes(`.`)
          return `${merges_before ? ` ` : ``}${rounded}${merges_after ? ` ` : ``}`
        })
}
// Fraction digits resolving 1/10000 of the viewBox's shorter side, at least 2 (0.01 units, far
// below a pixel when user units are px): fixed 2 would zero marks drawn in tiny user units
function fraction_digits(viewbox: SvgViewbox | null): number {
  if (!viewbox) return 2
  const shorter_side = Math.min(viewbox[2], viewbox[3])
  return Math.max(2, Math.ceil(4 - Math.log10(shorter_side)))
}
// Markup the standalone file has no use for: interaction and test hooks and event routing.
// Classes stay as layer names for editing the figure in vector tools, minus Svelte's
// scoping hashes, which only meant something to the page stylesheet.
const DROP_ATTR = /^(?:data-|aria-|role$|tabindex$|pointer-events$|cursor$)/
// transforms carry dimensionless factors (`scale(0.004)`), not coordinates
// oxfmt-ignore
const NOT_ROUNDED = new Set([`href`, `xlink:href`, `id`, `class`, `font-family`, `transform`, `gradientTransform`, `patternTransform`])
const INTERACTION_STYLES = [`cursor`, `pointer-events`, `user-select`, `touch-action`]

function minify_clone(root: Element, digits: number): [Attr, string][] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT)
  const comments: Node[] = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  // a TreeWalker yields plain Nodes, which lack ChildNode.remove()
  // oxlint-disable-next-line prefer-dom-node-remove
  for (const comment of comments) comment.parentNode?.removeChild(comment)
  const elements = [root, ...root.querySelectorAll(`*`)]
  // Custom properties mean something only to styles reading them. Paint styles are inlined
  // resolved, so unless a style left in the figure still reads one, they are dead weight.
  const reads_vars = elements.some((element) =>
    element.getAttribute(`style`)?.includes(`var(`),
  )
  // Groups emptied by the stripping above render nothing (definition containers may be
  // referenced by id, so they stay)
  for (const group of [...root.querySelectorAll(`g`)].toReversed())
    if (!group.firstElementChild && !group.closest(`defs`)) group.remove()
  const refs: [Attr, string][] = []
  const round_decimals = decimal_rounder(digits)
  for (const element of elements) {
    if (element !== root && !element.parentNode) continue
    // a foreign-namespace element (Inkscape metadata) has the attribute but no `.style`
    const style = element.hasAttribute(`style`) && (element as SVGElement).style
    if (style) {
      for (const prop of INTERACTION_STYLES) style.removeProperty(prop)
      if (!reads_vars)
        for (const prop of Array.from(style))
          if (prop.startsWith(`--`)) style.removeProperty(prop)
      if (!style.length) element.removeAttribute(`style`)
    }
    const class_attr = element.getAttribute(`class`)
    if (class_attr !== null) {
      const classes = class_attr
        .split(/\s+/)
        .filter((name) => name && !/^svelte-[a-z0-9]+$/.test(name))
      if (classes.length) element.setAttribute(`class`, classes.join(` `))
      else element.removeAttribute(`class`)
    }
    // Retain references in document order. Removing a live attribute slides the next one in.
    const attrs = element.attributes
    let idx = 0
    for (let attr = attrs[0]; attr; attr = attrs[idx]) {
      const { name, value } = attr
      if (DROP_ATTR.test(name)) {
        element.removeAttributeNode(attr)
        continue
      }
      if (!NOT_ROUNDED.has(name)) {
        const rounded = round_decimals(value)
        if (rounded !== value) attr.value = rounded
      }
      if (
        name === `id` ||
        (value.includes(`#`) && (name.endsWith(`href`) || value.includes(`url(`)))
      )
        refs.push([attr, attr.value])
      idx++
    }
  }
  return refs
}

// Ids from overlay-def counters and mount-order $props.id() made every export of an unchanged
// figure differ, so all ids are renumbered in document order, with every same-document
// reference (href="#id", url(#id) in attributes and inline styles) following. A reference to
// an id outside the figure gets a fresh number too: still dangling, but stable and unable to
// hit a renumbered id. The ids are prefixed by a hash of the figure, so two exports inlined in
// one page don't resolve each other's clip paths. Returns the prefix, itself an id no
// renumbered one takes.
const URL_REF = /url\(\s*(?<quote>['"]?)#(?<ref>[^'")\s]+)\k<quote>\s*\)/g
function renumber_ids(root: Element, ref_attrs: [Attr, string][]): string {
  const numbers = new Map<string, number>()
  const number_of = (id: string): number => {
    const number = numbers.get(id) ?? numbers.size
    numbers.set(id, number)
    return number
  }
  for (const [attr, value] of ref_attrs) if (attr.name === `id`) number_of(value)
  const rename_ids = (prefix: string) => {
    const new_id = (id: string) => `${prefix}${number_of(id)}`
    for (const [attr, value] of ref_attrs) {
      if (attr.name === `id`) attr.value = new_id(value)
      else if (/^(?:xlink:)?href$/.test(attr.name))
        attr.value = value.replace(/^#(?<ref>.+)$/, (_, ref: string) => `#${new_id(ref)}`)
      else
        attr.value = value.replaceAll(
          URL_REF,
          (_, quote: string, ref: string) => `url(${quote}#${new_id(ref)}${quote})`,
        )
    }
  }
  rename_ids(`id`)
  const prefix = `f${hash_string(root.outerHTML).toString(36)}`
  rename_ids(`${prefix}-`)
  return prefix
}

function svg_viewbox(svg: SVGElement): SvgViewbox | null {
  const viewbox = svg.getAttribute(`viewBox`)?.trim()
  // Without a viewBox, SVG coordinates use the viewport's resolved length units.
  const { width: css_width, height: css_height } = viewbox ? {} : getComputedStyle(svg)
  const parts = viewbox
    ? viewbox.split(/[\s,]+/).map(Number)
    : // oxlint-disable-next-line unicorn/prefer-number-coercion -- computed CSS dimensions include px
      [0, 0, Number.parseFloat(css_width ?? ``), Number.parseFloat(css_height ?? ``)]
  const [x = NaN, y = NaN, width = NaN, height = NaN] = parts
  return parts.length === 4 && parts.every(Number.isFinite) && width > 0 && height > 0
    ? [x, y, width, height]
    : null
}

// A figure as an SVG tree of its own, ready to serialize: its viewBox (null if it has no
// valid one) and how far strokes reach past that
type Figure = { svg: SVGElement; box: SvgViewbox | null; pad: number }

// The clone of a live SVG chart, never mutating it: computed paint styles inlined minimally,
// hidden and interaction-only elements dropped, HTML overlays (legends, color bars) redrawn
// as SVG and canvases embedded at `dpi`
async function chart_figure(
  live: SVGElement,
  dpi: number,
  background?: string,
): Promise<Figure> {
  const svg = live.cloneNode(true) as SVGElement
  const box = svg_viewbox(live)
  // null for an SVG that is not rendered
  const ctm = live instanceof SVGGraphicsElement ? live.getScreenCTM() : null
  const state = walk_state(
    box && ctm && { viewbox: box, to_user: DOMMatrix.fromMatrix(ctm).inverse() },
  )
  prepare_clone(live, svg, null, false, state)
  svg.append(...export_overlays(live, state))
  await embed_canvases(state.canvases, dpi, background)
  svg.style.removeProperty(`width`)
  svg.style.removeProperty(`height`)
  return { svg, box, pad: state.pad }
}

// Standalone markup of a figure, whose tree it finishes in place: coordinates rounded (see
// fraction_digits), ids renumbered, the viewBox padded by as much as strokes reach past it so
// edge strokes aren't clipped. A `scale` (raster exports) sizes the root to its viewBox times
// that in pixels. Without one (SVG files) the root keeps its viewBox size as width/height, the
// natural size <img> and vector tools read, plus a rule sizing it width: 100%; height: auto,
// which only applies opened on its own or inlined: there it scales to the window or container
// width. The rule sits in @media: CairoSVG skips that, but reads an inline height: auto as 0 and
// renders a blank figure.
// A `background` paints the whole viewBox behind the figure.
function serialize_svg(
  { svg, box, pad }: Figure,
  scale: number | null,
  background: string | undefined,
): { markup: string; size: [width: number, height: number] | null } {
  const digits = fraction_digits(box)
  // the figure's accessible name, as a <title> since minify_clone drops aria attributes
  const name = svg.getAttribute(`aria-label`)
  const id_prefix = renumber_ids(svg, minify_clone(svg, digits))
  const viewbox: SvgViewbox | null = box && [
    box[0] - pad,
    box[1] - pad,
    box[2] + 2 * pad,
    box[3] + 2 * pad,
  ]
  const round_decimals = decimal_rounder(digits)
  if (background !== undefined) {
    const [left, top] = viewbox ?? [0, 0]
    const [x, y] = [round_decimals(`${left}`), round_decimals(`${top}`)]
    const size = { width: `100%`, height: `100%` }
    svg.prepend(svg_el(`rect`, { x, y, ...size, fill: svg_color(background) }))
  }
  if (name) svg.prepend(svg_el(`title`, {}, name))
  // Floor at 1px: small viewBoxes at low DPI round to 0 and make toBlob fail confusingly
  const to_size = (len: number) =>
    scale === null
      ? Math.round(len * 10 ** digits) / 10 ** digits
      : Math.max(1, Math.round(len * scale))
  const size: [number, number] | null = viewbox && [
    to_size(viewbox[2]),
    to_size(viewbox[3]),
  ]
  if (viewbox) svg.setAttribute(`viewBox`, round_decimals(viewbox.join(` `)))
  if (size) set_attrs(svg, { width: size[0], height: size[1] })
  if (size && scale === null) {
    svg.id ||= id_prefix
    svg.append(svg_el(`style`, {}, `@media all{#${svg.id}{width:100%;height:auto}}`))
  }
  // Whole pixels rarely keep the viewBox's aspect ratio exactly. Fitting it would letterbox
  // the figure by a fraction of a pixel, resampling every canvas frame in it and leaving a
  // see-through seam beside the background, so the raster stretches that fraction instead.
  if (scale !== null) svg.setAttribute(`preserveAspectRatio`, `none`)
  svg.setAttribute(`xmlns`, SVG_NS)
  return { markup: new XMLSerializer().serializeToString(svg), size }
}

// === HTML overlays ===
// Legends and color bars are HTML laid over a chart's SVG. Components mark such roots with
// `data-export-overlay`; on export each is redrawn as static SVG at its on-screen position.

type Attrs = Record<string, string | number>
const set_attrs = <El extends Element>(element: El, attrs: Attrs): El => {
  for (const [name, value] of Object.entries(attrs))
    element.setAttribute(name, String(value))
  return element
}
const svg_el = (tag: string, attrs: Attrs, text = ``): SVGElement => {
  const element = set_attrs(document.createElementNS(SVG_NS, tag), attrs)
  if (text) element.textContent = text
  return element
}

const SIDE_DEGREES: Record<string, number> = { top: 0, right: 90, bottom: 180, left: 270 }

// A computed `linear-gradient([to <side> | <angle>deg,] <color> <offset>, ...)` as an SVG
// gradient vector (in bounding-box units, exact for axis-aligned angles) plus [color, offset]
// stops, or null for any other background. Browsers compute `to bottom` as no direction.
function parse_linear_gradient(background_image: string) {
  const { side, deg, args } =
    /^linear-gradient\((?:to (?<side>\w+), |(?<deg>-?[\d.]+)deg, )?(?<args>.*)\)$/s.exec(
      background_image.trim(),
    )?.groups ?? {}
  // a corner (`to top right`) or another angle unit is left unparsed in args
  if (args === undefined || /^(?:to |-?[\d.]+[a-z]+,)/.test(args)) return null
  const angle = deg === undefined ? SIDE_DEGREES[side ?? `bottom`] : Number(deg)
  if (angle === undefined) return null
  const radians = (angle * Math.PI) / 180
  // rounded so axis-aligned angles give exact 0/0.5/1 instead of 6e-17 residues
  const half = (component: number) => Math.round(component * 1e6) / 2e6 || 0
  const [dx, dy] = [half(Math.sin(radians)), half(-Math.cos(radians))]
  const vector = [0.5 - dx, 0.5 - dy, 0.5 + dx, 0.5 + dy] as const
  // split on commas outside parentheses (color functions like rgb(1, 2, 3) nest their own),
  // then each stop at the space before its percent offset. Browsers drop the offsets of
  // evenly spaced stops from computed values, so a stop without one gets its even spacing
  // (color bars set all offsets or none, so mixed lists needn't interpolate per CSS).
  const parts = args.split(/,(?![^(]*\))/).map((stop) => stop.trim())
  const stops = parts.map((stop, idx) => {
    const { color = stop, offset = `${(100 * idx) / Math.max(1, parts.length - 1)}%` } =
      /^(?<color>.+?)\s+(?<offset>-?[\d.]+%)$/.exec(stop)?.groups ?? {}
    return [color, offset] as const
  })
  // anything else between the commas (a second layer, a px offset, a color hint) is no stop
  if (!stops.every(([color]) => paint_color(color))) return null
  return { vector, stops }
}

// numbers the clip paths and gradients overlay redraws define (renamed per export, see rename_ids)
let overlay_def_count = 0

// computed CSS lengths carry px, which Number() rejects
const px = (length: string): number => Number.parseFloat(length) || 0 // oxlint-disable-line unicorn/prefer-number-coercion
const BORDER_SIDES = [`Top`, `Right`, `Bottom`, `Left`] as const

type Box = { x: number; y: number; width: number; height: number }
type Bounds = [left: number, top: number, right: number, bottom: number]
// What a box that cuts off its overflow shows (its padding box, within what its ancestors
// show), and the call that clips its content once any of it is cut
type Clip = { shown: Bounds; cut: () => void }
// A positioned element its stacking context paints after the in-flow content
type Layered = { node: Element; layer: number; paint: () => void }

// The CSS properties that make any element a stacking context, with the value that doesn't
const STACKING_PROPS = [
  [`opacity`, `1`],
  [`transform`, `none`],
  [`filter`, `none`],
  [`perspective`, `none`],
  [`clipPath`, `none`],
  [`isolation`, `auto`],
  [`mixBlendMode`, `normal`],
] as const
// (an engine that leaves a property out of computed styles reports it empty)
const makes_stacking_context = (style: CSSStyleDeclaration): boolean =>
  STACKING_PROPS.some(([prop, plain]) => style[prop] !== `` && style[prop] !== plain)

// Redraw an HTML element as SVG in the coordinate frame of `origin` (the figure's box): solid
// and gradient backgrounds become rects, borders strokes, nested SVGs (legend markers, whole
// charts) are cloned in place, canvases become images (see embed_canvases), text runs become
// <text> at their laid-out position with the computed font. What a scroller or a rounded box
// cuts off is clipped (and left out where none of it shows), and positioned elements paint
// in stacking order.
function overlay_to_svg(
  root: HTMLElement,
  origin: DOMRect,
  state: WalkState,
): SVGElement {
  // clipPath and linearGradient never render themselves, so they can live in the group. The
  // reset paints stop it inheriting the chart root's (e.g. a centered text-anchor)
  const group = svg_el(`g`, { 'text-anchor': `start`, stroke: `none` })
  const box = (rect: DOMRect): Box => ({
    x: rect.left - origin.left,
    y: rect.top - origin.top,
    width: rect.width,
    height: rect.height,
  })
  // where redraws go, and the clips around them from the outermost in
  let target = group
  let clips: Clip[] = []
  // the content group of every box that cuts off its overflow, outermost first
  const contents: SVGElement[] = []
  // Whether any of a box about to be drawn shows. What shows grows the figure's extent, and
  // a box reaching (by half a px or more) past a clip has that clip cut it.
  const drawn = ({ x, y, width, height }: Box): boolean => {
    let [left, top, right, bottom] = [x, y, x + width, y + height]
    for (const { shown, cut } of clips) {
      const [inner_left, inner_top, inner_right, inner_bottom] = shown
      if (
        left < inner_left - 0.5 ||
        top < inner_top - 0.5 ||
        right > inner_right + 0.5 ||
        bottom > inner_bottom + 0.5
      )
        cut()
      left = Math.max(left, inner_left)
      top = Math.max(top, inner_top)
      right = Math.min(right, inner_right)
      bottom = Math.min(bottom, inner_bottom)
    }
    if (left > right || top > bottom) return false
    const extent = state.extent
    state.extent = [
      Math.min(extent[0], left),
      Math.min(extent[1], top),
      Math.max(extent[2], right),
      Math.max(extent[3], bottom),
    ]
    return true
  }
  const faded = (opacity: number) => opacity < 1 && { opacity }

  // An element's own box: its background, then its border over that
  const add_box = (rect: Box, style: CSSStyleDeclaration, opacity: number) => {
    if (!(rect.width > 0 && rect.height > 0)) return
    const radius = px(style.borderTopLeftRadius)
    // the color, then a gradient over it
    const fills = [svg_color(style.backgroundColor)]
    const gradient = parse_linear_gradient(style.backgroundImage)
    if (gradient) {
      const id = `export-overlay-gradient-${++overlay_def_count}`
      const [x1, y1, x2, y2] = gradient.vector
      const element_gradient = svg_el(`linearGradient`, { id, x1, y1, x2, y2 })
      for (const [color, offset] of gradient.stops)
        element_gradient.append(
          svg_el(`stop`, { offset, 'stop-color': svg_color(color) }),
        )
      target.append(element_gradient)
      fills.push(`url(#${id})`)
    }
    for (const fill of fills)
      if (fill && !is_no_paint(fill) && drawn(rect))
        target.append(
          svg_el(`rect`, {
            ...rect,
            ...(radius && { rx: radius }),
            fill,
            ...faded(opacity),
          }),
        )
    // Borders run along the middle of their width (a computed width is 0 for style none)
    const { x, y, width, height } = rect
    const [right, bottom] = [x + width, y + height]
    const ends: Record<(typeof BORDER_SIDES)[number], (half: number) => Bounds> = {
      Top: (half) => [x, y + half, right, y + half],
      Right: (half) => [right - half, y, right - half, bottom],
      Bottom: (half) => [x, bottom - half, right, bottom - half],
      Left: (half) => [x + half, y, x + half, bottom],
    }
    const sides = BORDER_SIDES.flatMap((side) => {
      const thick = px(style[`border${side}Width`])
      const stroke = thick > 0 ? svg_color(style[`border${side}Color`]) : `none`
      return is_no_paint(stroke) ? [] : [{ ends: ends[side], stroke, thick }]
    })
    const [first] = sides
    if (!first || !drawn(rect)) return
    const { stroke, thick } = first
    // one stroked box keeps the corner radius, which separate sides could not
    if (
      sides.length === 4 &&
      sides.every((side) => side.thick === thick && side.stroke === stroke)
    ) {
      const corner = Math.max(0, radius - thick / 2)
      const inset = {
        x: x + thick / 2,
        y: y + thick / 2,
        width: Math.max(0, width - thick),
        height: Math.max(0, height - thick),
      }
      const paint = { fill: `none`, stroke, 'stroke-width': thick, ...faded(opacity) }
      target.append(svg_el(`rect`, { ...inset, ...(corner && { rx: corner }), ...paint }))
      return
    }
    for (const side of sides) {
      const [x1, y1, x2, y2] = side.ends(side.thick / 2)
      const paint = { stroke: side.stroke, 'stroke-width': side.thick, ...faded(opacity) }
      target.append(svg_el(`line`, { x1, y1, x2, y2, ...paint }))
    }
  }

  // One <text> per laid-out line. A text node its container wrapped spans several: its words
  // are measured one by one, each starting a new line where its box sits below the last.
  const add_text = (node: Text, style: CSSStyleDeclaration, opacity: number) => {
    const thick = px(style.getPropertyValue(`-webkit-text-stroke-width`))
    const stroke =
      thick > 0 ? svg_color(style.getPropertyValue(`-webkit-text-stroke-color`)) : `none`
    const range = document.createRange()
    range.selectNodeContents(node)
    const lines: { start: number; end: number; top: number }[] = []
    if (range.getClientRects().length < 2)
      lines.push({ start: 0, end: node.data.length, top: 0 })
    else
      for (const word of node.data.matchAll(/\S+/g)) {
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        const { top, height } = range.getBoundingClientRect()
        const line = lines.at(-1)
        if (line && top - line.top < height / 2) line.end = word.index + word[0].length
        else lines.push({ start: word.index, end: word.index + word[0].length, top })
      }
    for (const { start, end } of lines) {
      const raw = node.data.slice(start, end).replaceAll(/\s+/g, ` `).trim()
      if (!raw) continue
      range.setStart(node, start)
      range.setEnd(node, end)
      const rect = box(range.getBoundingClientRect())
      if (!(rect.width > 0 || rect.height > 0) || !drawn(rect)) continue
      const text_el = svg_el(`text`, {
        x: rect.x,
        y: rect.y + rect.height / 2,
        'dominant-baseline': `central`,
        fill: svg_color(style.color),
        'font-size': px(style.fontSize),
        'font-family': style.fontFamily,
        ...(![`400`, `normal`].includes(style.fontWeight) && {
          'font-weight': style.fontWeight,
        }),
        ...(style.fontStyle !== `normal` && { 'font-style': style.fontStyle }),
        ...(!is_no_paint(stroke) && {
          stroke,
          'stroke-width': thick,
          'paint-order': style.getPropertyValue(`paint-order`),
        }),
        ...faded(opacity),
      })
      // the DOM keeps the authored case: CSS changes it only on screen
      text_el.textContent =
        style.textTransform === `uppercase`
          ? raw.toUpperCase()
          : style.textTransform === `lowercase`
            ? raw.toLowerCase()
            : raw
      target.append(text_el)
    }
  }

  // Paints what a stacking context deferred: lowest layer first, document order within one.
  // Painting an element may defer its own descendants, which then need sorting in.
  const flush = (context: Layered[]) => {
    const scope = [target, clips] as const
    let sorted = false
    while (context.length) {
      if (!sorted)
        context.sort(
          (one, other) =>
            one.layer - other.layer ||
            (one.node.compareDocumentPosition(other.node) &
            Node.DOCUMENT_POSITION_FOLLOWING
              ? -1
              : 1),
        )
      const n_left = context.length - 1
      context.shift()?.paint()
      sorted = context.length === n_left
    }
    ;[target, clips] = scope
  }

  const walk = (element: Element, parent_opacity: number, context: Layered[]) => {
    // Interactive controls have no static rendering (and raster exports must stay untainted)
    if (element.matches(`input, select, button, textarea, [data-export-exclude]`)) return
    const style = getComputedStyle(element)
    // a stand-in hidden on screen keeps its layout, unless it is not displayed at all
    const stand_in = element.hasAttribute(`data-export-only`)
    if (style.display === `none` || (style.visibility === `hidden` && !stand_in)) return
    // clipped to a pixel: screen-reader text (`.sr-only`), on no screen and in no figure
    const rect = box(element.getBoundingClientRect())
    if (style.overflow !== `visible` && rect.width <= 1 && rect.height <= 1) return
    const own_opacity = stand_in || style.opacity === `` ? 1 : Number(style.opacity)
    const opacity = parent_opacity * own_opacity
    if (!(opacity > 0)) return
    if (element instanceof SVGSVGElement) {
      if (!drawn(rect)) return
      const clone = element.cloneNode(true) as SVGSVGElement
      prepare_clone(element, clone, null, false, { ...state, ...NESTED })
      // a chart drawing past its box (axis labels, edge strokes) does so here too
      const overflow = style.overflow === `visible` && { overflow: `visible` }
      target.append(set_attrs(clone, { ...rect, ...faded(opacity), ...overflow }))
      return
    }
    if (element instanceof HTMLCanvasElement) {
      const laid_out = rect.width > 0 && rect.height > 0
      if (!(laid_out && element.width && element.height && drawn(rect))) return
      // stretched to its box, as CSS stretches a canvas
      const stretch = { preserveAspectRatio: `none` }
      const image = svg_el(`image`, { ...rect, ...faded(opacity), ...stretch })
      target.append(image)
      state.canvases.push([element, image])
      return
    }
    if (!element.hasAttribute(`data-export-backdrop`)) add_box(rect, style, opacity)
    const scope = [target, clips] as const
    // A box that cuts off its overflow (a scrolling table or legend, a rounded card) does so
    // here too: its content goes in a group, clipped to its padding box once any is cut
    if (![``, `visible`].includes(style.overflow) && style.display !== `inline`) {
      const [top, bottom] = [px(style.borderTopWidth), px(style.borderBottomWidth)]
      const [left, right] = [px(style.borderLeftWidth), px(style.borderRightWidth)]
      const inner = {
        x: rect.x + left,
        y: rect.y + top,
        width: rect.width - left - right,
        height: rect.height - top - bottom,
      }
      const corner = Math.max(0, px(style.borderTopLeftRadius) - left)
      const content = svg_el(`g`, {})
      const outer = clips.at(-1)?.shown ?? [-Infinity, -Infinity, Infinity, Infinity]
      const cut = () => {
        if (content.hasAttribute(`clip-path`)) return
        const id = `export-overlay-clip-${++overlay_def_count}`
        const clip = svg_el(`clipPath`, { id })
        clip.append(svg_el(`rect`, { ...inner, ...(corner && { rx: corner }) }))
        content.before(clip)
        content.setAttribute(`clip-path`, `url(#${id})`)
      }
      target.append(content)
      contents.push(content)
      target = content
      clips = [
        ...clips,
        {
          shown: [
            Math.max(outer[0], inner.x),
            Math.max(outer[1], inner.y),
            Math.min(outer[2], inner.x + inner.width),
            Math.min(outer[3], inner.y + inner.height),
          ],
          cut,
        },
      ]
      // round corners cut whatever reaches them
      if (corner) cut()
    }
    // Children paint in CSS stacking order, not DOM order: negative z-index first (lowest
    // first), then in-flow content. Positioned ones (z-index auto or 0, then positive) wait
    // for the stacking context they belong to, which may be far up: a sticky table header
    // paints over the rows of a later <tbody>. A numeric z-index starts a context of its own,
    // 0 and negative ones included; a 0 one paints with the auto ones. So does an element
    // that opacity, a transform or the like makes a context, positioned or not.
    const layer_of = (node: Element): [layer: number, isolated: boolean] => {
      const computed = getComputedStyle(node)
      const isolated = makes_stacking_context(computed)
      if (computed.position === `static`) return isolated ? [0.5, true] : [0, false]
      const z_index = Number(computed.zIndex) // NaN for auto
      return [z_index || 0.5, isolated || !Number.isNaN(z_index)]
    }
    const [into, within] = [target, clips]
    const below: Layered[] = []
    const in_flow: (Element | Text)[] = []
    for (const node of element.childNodes) {
      if (node instanceof Text) in_flow.push(node)
      if (!(node instanceof Element)) continue
      const [layer, isolated] = layer_of(node)
      if (layer === 0) in_flow.push(node)
      else {
        const paint = () => {
          ;[target, clips] = [into, within]
          const own: Layered[] = []
          walk(node, opacity, isolated ? own : context)
          flush(own)
        }
        ;(layer < 0 ? below : context).push({ node, layer, paint })
      }
    }
    flush(below)
    for (const node of in_flow) {
      if (node instanceof Text) add_text(node, style, opacity)
      else walk(node, opacity, context)
    }
    ;[target, clips] = scope
  }
  const root_context: Layered[] = []
  walk(root, 1, root_context)
  flush(root_context)
  // a content group nothing was cut from only held its content
  for (const content of contents.toReversed())
    if (!content.hasAttribute(`clip-path`)) content.replaceWith(...content.childNodes)
  return group
}

// SVG redraws of the HTML overlays a chart lays over `svg` (siblings marked
// data-export-overlay), each mapped from its CSS px into the chart's user units
function export_overlays(svg: SVGElement, state: WalkState): SVGElement[] {
  const overlays = [
    ...(svg.parentElement?.querySelectorAll<HTMLElement>(`[data-export-overlay]`) ?? []),
  ].filter((overlay) => !svg.contains(overlay))
  if (overlays.length === 0) return []
  const origin = svg.getBoundingClientRect()
  // Overlay boxes are CSS px from the SVG's box: a viewBox scaling or offsetting user units
  // (preserveAspectRatio included) needs the inverse screen mapping. Null when not rendered.
  const ctm = svg instanceof SVGGraphicsElement ? svg.getScreenCTM() : null
  const to_user =
    ctm && DOMMatrix.fromMatrix(ctm).inverse().translate(origin.left, origin.top)
  const entries = ([`a`, `b`, `c`, `d`, `e`, `f`] as const).map(
    (entry) => to_user?.[entry],
  )
  return overlays.map((overlay) => {
    const group = overlay_to_svg(overlay, origin, state)
    if (to_user && !to_user.isIdentity)
      group.setAttribute(`transform`, `matrix(${entries})`)
    return group
  })
}

// An HTML element (a CSS-grid heatmap, a viewer's canvas under its labels, a panel of charts)
// as a standalone SVG: the overlay redraw applied to the element itself inside an SVG of its
// size, so HTML figures share the SVG and raster path. Its canvases embed at `dpi`.
async function html_figure(
  element: HTMLElement,
  dpi: number,
  background?: string,
): Promise<Figure> {
  const rect = element.getBoundingClientRect()
  if (!(rect.width > 0 && rect.height > 0))
    throw new Error(`Cannot export an element that has not been laid out (zero size)`)
  const state = walk_state()
  const group = overlay_to_svg(element, rect, state)
  const [left, top, right, bottom] = state.extent
  if (left > right) throw new Error(`Nothing to export: the element draws nothing`)
  // A backdrop gives up its own box, so the figure spans what it holds (in whole px, within
  // the element): a viewer without the toolbar row left out above it
  let box: SvgViewbox = [0, 0, rect.width, rect.height]
  if (element.hasAttribute(`data-export-backdrop`)) {
    const [x, y] = [Math.max(0, Math.floor(left)), Math.max(0, Math.floor(top))]
    const x_end = Math.min(rect.width, Math.ceil(right))
    const y_end = Math.min(rect.height, Math.ceil(bottom))
    box = [x, y, x_end - x, y_end - y]
  }
  const svg = svg_el(`svg`, {})
  svg.append(group)
  await embed_canvases(state.canvases, dpi, background)
  // borders stroke inside their boxes and nested charts inside theirs: nothing to pad for
  return { svg, box, pad: 0 }
}

// === Figure export ===

export interface FigureExportOptions {
  format: `svg` | RasterFormat
  // Raster resolution (72 DPI = one pixel per CSS px or viewBox unit), also the resolution
  // canvases embed at in SVG output
  dpi?: number
  // CSS color painted behind the figure (default: transparent, white for JPEG, which has no
  // alpha and blends a translucent color over white)
  background?: string
  // WebP and JPEG quality from 0 to 1 (default: DEFAULT_RASTER_QUALITY)
  quality?: number
}

const SVG_MIME = `image/svg+xml`
const svg_file = (markup: string): Blob =>
  new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${markup}`], { type: SVG_MIME })

// A live figure as a standalone SVG file or a PNG, WebP or JPEG at `dpi`, never mutating it.
// `root`:
// - an SVG chart: computed paint styles inlined minimally, its HTML overlays (siblings marked
//   data-export-overlay) redrawn as SVG, hidden and interaction-only elements dropped,
//   coordinates rounded and the viewBox padded by as much as strokes reach past it
// - any other element: redrawn as SVG the same way overlays are, with the SVGs in it cloned
//   in place and its canvases embedded as images under the HTML drawn over them (a 3D viewer
//   with its labels, a panel of charts). Controls and `data-export-exclude` subtrees stay out.
// - a canvas: the same, which for a PNG without a background is just its frame
// SVG markup comes from `(await export_figure(root, { format: 'svg' })).text()`.
export async function export_figure(
  root: SVGElement | HTMLElement,
  options: FigureExportOptions,
): Promise<Blob> {
  const { format, dpi = DEFAULT_PNG_DPI, quality, background } = options
  if (!Number.isFinite(dpi) || dpi <= 0) throw new Error(`Invalid DPI for export`)
  if (root instanceof HTMLCanvasElement && format === `png` && background === undefined)
    return canvas_png(root, dpi)
  const figure =
    root instanceof SVGElement
      ? await chart_figure(root, dpi, background)
      : await html_figure(root, dpi, background)
  const scale = dpi_to_scale(dpi)
  const { markup, size } = serialize_svg(
    figure,
    format === `svg` ? null : scale,
    background,
  )
  if (format === `svg`) return svg_file(markup)
  if (!size) throw new Error(`Invalid SVG dimensions for image export`)
  const n_pixels = size[0] * size[1]
  const url = URL.createObjectURL(
    new Blob([markup], { type: `${SVG_MIME};charset=utf-8` }),
  )
  try {
    const img = new Image()
    await with_timeout(
      () =>
        new Promise<unknown>((resolve, reject) => {
          const fail = () => reject(new Error(`Failed to load SVG for image export`))
          img.addEventListener(`load`, resolve)
          img.addEventListener(`error`, fail)
          img.src = url
        }),
      export_timeout_ms((n_pixels * 4) / 1e6),
      `SVG image load`,
    )
    return await paint_raster(img, size, scale * 72, format, quality)
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Watch a wrapper element for <canvas> insertion/removal: calls set with its first canvas (or
// null) immediately and whenever a canvas comes or goes. Returns a cleanup that disconnects
// the observer (or undefined when no wrapper is given). Used by export panes to enable canvas
// exports.
export function observe_canvas_presence(
  wrapper: HTMLElement | undefined,
  set: (canvas: HTMLCanvasElement | null) => void,
  // which canvas, where the wrapper holds others too (a plot painting its markers on one)
  selector = `canvas`,
): (() => void) | undefined {
  if (!wrapper) {
    set(null)
    return undefined
  }
  const check = () => set(wrapper.querySelector<HTMLCanvasElement>(selector))
  check()
  // Only an inserted or removed canvas (or subtree holding one) can change the answer: a
  // viewer's tables and labels re-render on every frame, and querying its whole tree each
  // time cost a frame switch more than rendering it
  const holds_canvas = (node: Node): boolean =>
    node instanceof Element &&
    (node.localName === `canvas` || node.querySelector(`canvas`) !== null)
  const observer = new MutationObserver((records) => {
    if (
      records.some(({ addedNodes, removedNodes }) =>
        [...addedNodes, ...removedNodes].some(holds_canvas),
      )
    )
      check()
  })
  observer.observe(wrapper, { childList: true, subtree: true })
  return () => observer.disconnect()
}
