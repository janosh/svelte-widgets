// Standalone figure export: a live SVG chart, or any HTML element laid out as a figure (a CSS
// grid, a viewer holding canvases under HTML labels, a panel of several charts), as
// self-contained SVG markup or a PNG, WebP or JPEG, all through export_figure. The DOM
// conventions it honors:
// - `data-export-exclude`: element (and subtree) left out of exports, as controls (inputs,
//   buttons) and visually hidden text (`.sr-only`) always are in HTML
// - `data-export-only`: static stand-in, hidden on screen, shown in exports: by display: none
//   in an SVG, by opacity: 0 or visibility: hidden in HTML, which is redrawn from its layout.
//   A button marked so is kept as well, for one whose text the figure needs (a column's name)
// - `data-export-backdrop`: HTML element whose own background and border are the page's
//   backdrop for what it holds (a viewer's panel color), left out so the `background` option
//   decides it. Exported itself, such a figure spans what it holds, not rows left out of it.
// - `data-export-overlay`: HTML root laid over a chart's SVG (legend, color bar), a sibling
//   or descendant of the SVG's parent, redrawn as SVG at its on-screen position
// - set_export_painter, set_export_renderer: canvases redraw at export resolution instead of
//   being upscaled
import { with_timeout } from '../utils.ts'
import { canvas_png, embed_canvases } from './canvas.ts'
import { export_overlays, html_figure } from './html.ts'
import {
  DEFAULT_PNG_DPI,
  dpi_to_scale,
  export_timeout_ms,
  paint_raster,
  type RasterFormat,
} from './raster.ts'
import {
  prepare_clone,
  serialize_svg,
  svg_viewbox,
  walk_state,
  type Figure,
} from './svg.ts'

export {
  set_export_painter,
  set_export_renderer,
  type ExportPainter,
  type ExportRenderer,
} from './canvas.ts'
export {
  can_encode,
  DEFAULT_PNG_DPI,
  dpi_to_scale,
  encode_canvas,
  export_timeout_ms,
  set_png_dpi,
  type RasterFormat,
} from './raster.ts'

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
