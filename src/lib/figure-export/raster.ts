// Encodes canvases as PNG, WebP or JPEG files that declare their resolution
import { clamp, with_timeout } from '../utils.ts'

// Default PNG resolution: exactly 2x CSS pixels
export const DEFAULT_PNG_DPI = 144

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
export async function paint_raster(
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
