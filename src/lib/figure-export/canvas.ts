// Canvases in exports: how charts register redraws, and their content as a PNG or data URL
import { blob_to_data_url } from '../browser/download.ts'
import { dpi_to_scale, encode_canvas, paint_raster } from './raster.ts'
import type { WalkState } from './svg.ts'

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
export async function canvas_png(canvas: ExportableCanvas, dpi: number): Promise<Blob> {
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

// A <canvas> is a live bitmap, not markup: the serializer would emit an empty element. Each
// one's stand-in <image> gets its content as a data URL: rendered at `dpi` when it has an
// export renderer, repainted at that scale when it has a painter, else its screen pixels.
// Start every capture alongside the HTML snapshot, before playback can advance. Even on
// failure, wait for the other renderers to restore their live buffers before returning.
export async function embed_canvases(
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
