// The export model: every exporting component names its figure (the element it draws in) and
// lists the data serializers it supports as `ExportSources`. `export_sections` turns both into
// the download and copy buttons ExportPanel renders: the figure as PNG, WebP, JPEG and SVG
// (see figure_sources), the data as given, then the component's own sections (structure
// files, 3D models). Callers pick formats with `export_formats` and may take over saving
// with `on_export`.
import { get_bg_color } from './attachments/index.ts'
import type { DownloadData, ExportSink, FileExportContext } from './browser/index.ts'
import { can_encode, DEFAULT_PNG_DPI, export_figure } from './figure-export/index.ts'
import { EXPORT_PANEL_LABELS, merge_defaults, type ExportPanelLabels } from './labels.ts'
import { html_to_text } from './utils.ts'

// An export pane's image settings
export interface ImageOptions {
  // Resolution of raster formats in dots per inch (72 = one pixel per CSS px)
  png_dpi: number
  // Paint the page's background behind the figure instead of leaving it transparent
  opaque?: boolean
}

// What an export pane hands each download: the destination plus its image settings
export interface ExportPaneContext extends FileExportContext, ImageOptions {}

// Single item in an export section, rendered as `label [⬇] [📋]`
export interface ExportItem {
  label: string
  // What `export_formats` offers the item as and `on_export` receives its files under: a
  // standard format (set by export_sections) or the component's own id (`cif`, `glb`)
  format?: string
  // Tooltip for the item label (HTML, rendered through ExportPanel's `render_html`)
  hint?: string
  // Disables the download and copy buttons
  disabled?: boolean
  // Disables them too, with this visible, accessible explanation
  disabled_reason?: string
  // Disables only the download button while the pane's destination is Save As, with this
  // reason (formats writing several files, which one Save As dialog can't name)
  save_as_reason?: string
  // Click handler for the ⬇ download button (omit to hide the button)
  on_download?: (context: ExportPaneContext) => unknown
  // Lazy clipboard content for the 📋 copy button (omit to hide); runs on click only, return
  // (or resolve) null/empty to no-op. A throw shows as the pane's error.
  copy_text?: (image: ImageOptions) => string | null | Promise<string | null>
  // An image of the figure, which takes the pane's image options: the background for both
  // kinds, the DPI for a raster
  image?: `raster` | `vector`
}

export interface ExportSection {
  title?: string
  // Tooltip for the section heading (HTML, rendered through ExportPanel's `render_html`)
  tooltip?: string
  items: ExportItem[]
}

const IMAGE_FORMATS = [`png`, `webp`, `jpeg`, `svg`] as const
type ImageFormat = (typeof IMAGE_FORMATS)[number]
// The formats export_sections builds from sources
export type StandardFormat = ImageFormat | `csv` | `tsv` | `json` | `md` | `tex`
// A standard format or a component's own (`cif`, `glb`, `webm`)
export type ExportFormat = StandardFormat | (string & {})
const EXPORT_MIME: Record<StandardFormat, string> = {
  png: `image/png`,
  webp: `image/webp`,
  jpeg: `image/jpeg`,
  svg: `image/svg+xml;charset=utf-8`,
  csv: `text/csv;charset=utf-8`,
  tsv: `text/tab-separated-values;charset=utf-8`,
  json: `application/json`,
  md: `text/markdown;charset=utf-8`,
  tex: `text/x-tex;charset=utf-8`,
}
const EXPORT_ORDER = Object.keys(EXPORT_MIME) as StandardFormat[]
const is_image = (format: StandardFormat): format is ImageFormat =>
  (IMAGE_FORMATS as readonly StandardFormat[]).includes(format)

// Serializes one format; image sources draw with the pane's image options, the others
// ignore them
export type ExportSource = (image: ImageOptions) => DownloadData | Promise<DownloadData>
export type ExportSources = Partial<Record<StandardFormat, ExportSource>>

// One file handed to `on_export`: its data under its full name (extension included),
// alongside the pane's destination and image options
export interface ExportContext extends ExportPaneContext {
  data: DownloadData
  mime: string
}

// The export props every exporting component accepts. A type, not an interface: component
// props intersecting it must stay assignable to Record<string, unknown> (mount helpers,
// spreads).
export type ExportProps = {
  // Formats offered, the component's own included (default: all it supports); [] hides the
  // export pane
  export_formats?: readonly ExportFormat[]
  // Default base name of exported files; the pane appends each format's extension
  export_filename?: string
  // Receives each file of an export instead of the default save to the pane's destination,
  // once per file for a format writing several. The data is encoded before this runs, so a
  // Save As `open` here may come after the click's user activation has lapsed (about 5 s in
  // Chromium) and be refused
  on_export?: (format: ExportFormat, context: ExportContext) => void | Promise<void>
}

// Serialize one standard format and write it. The file opens first, so the destination is
// checked (or a Save As dialog answered) before encoding.
export async function run_export(
  format: StandardFormat,
  source: ExportSource,
  context: ExportPaneContext,
): Promise<void> {
  const write = await context.open(`${context.filename}.${format}`, EXPORT_MIME[format])
  await write(await source(context))
}

// The sink FileExportState.run hands an export's files to in place of its destination when
// the component was given `on_export`; undefined (files are saved) without one or a format.
// A pane without image settings leaves `image` out.
export const export_sink = (
  format: string | undefined,
  on_export: ExportProps[`on_export`],
  image: ImageOptions = { png_dpi: DEFAULT_PNG_DPI },
): ExportSink | undefined =>
  format === undefined || !on_export
    ? undefined
    : (file, context) => on_export(format, { ...context, ...image, ...file })

// Sections for the offered sources: an Image section (PNG, WebP, JPEG, SVG) and a Data
// section (CSV, TSV, JSON, Markdown, LaTeX), then the component's own `sections`, each
// without the items `export_formats` leaves out. Every text format also gets a
// copy-to-clipboard button. A raster format this browser's canvas cannot encode (WebP in
// Safari) is left out. `labels` names the standard sections and formats (the ones
// ExportPanel takes).
export function export_sections(
  sources: ExportSources,
  {
    export_formats,
    labels,
    sections = [],
  }: Pick<ExportProps, `export_formats`> & {
    labels?: Partial<ExportPanelLabels>
    sections?: ExportSection[]
  } = {},
): ExportSection[] {
  const msg = merge_defaults(EXPORT_PANEL_LABELS, labels)
  const items = (image: boolean): ExportItem[] =>
    EXPORT_ORDER.flatMap((format) => {
      const source = sources[format]
      if (!source || is_image(format) !== image) return []
      const raster = is_image(format) && format !== `svg`
      // nothing is encoded while rendering on the server, where panes are closed anyway
      if (raster && typeof document !== `undefined` && !can_encode(format)) return []
      const copy_text = async (options: ImageOptions) => {
        const data = await source(options)
        return typeof data === `string` ? data : null
      }
      return [
        {
          label: msg.format(format),
          format,
          image: image ? (raster ? `raster` : `vector`) : undefined,
          on_download: (context) => run_export(format, source, context),
          copy_text: raster ? undefined : copy_text,
        },
      ]
    })
  const offered = ({ format }: ExportItem) =>
    !export_formats || format === undefined || export_formats.includes(format)
  return [
    { title: msg.image, items: items(true) },
    { title: msg.data, items: items(false) },
    ...sections,
  ]
    .map((section) => ({ ...section, items: section.items.filter(offered) }))
    .filter((section) => section.items.length > 0)
}

// Image sources for a live figure: an SVG chart, or any element laid out as one (a viewer's
// canvas under its labels, an HTML grid, a panel of charts), drawn by export_figure. The
// figure is looked up per export since it may re-mount. Transparent unless the pane asks for
// the page's background, which JPEG (no alpha) always gets: theme ink needs the theme's page.
export const figure_sources = (
  get_figure: () => SVGElement | HTMLElement | null | undefined,
): ExportSources =>
  Object.fromEntries(
    IMAGE_FORMATS.map((format) => [
      format,
      async ({ png_dpi, opaque }: ImageOptions) => {
        const figure = get_figure()
        if (!figure) throw new Error(`No figure to export yet: the view has not rendered`)
        // the color the figure is seen on, blended from its own background down to the page
        const background = opaque || format === `jpeg` ? get_bg_color(figure) : undefined
        const file = await export_figure(figure, { format, dpi: png_dpi, background })
        return format === `svg` ? file.text() : file
      },
    ]),
  )

export const json_source =
  (get_data: () => unknown): ExportSource =>
  () =>
    JSON.stringify(get_data(), null, 2)

// A Title Case word of 3+ letters, which a slug lowercases. Anything else keeps its case, where
// it carries meaning: element symbols and formulas (Co, CO, Fe2O3), units (eV, GPa), acronyms
// and math symbols (&Delta;E, E<sub>hull</sub>: matched in the label's HTML, so a symbol is
// not joined to its subscript, and never inside a character reference).
const TITLE_CASE_WORD = /(?<![\p{L}\p{N}&])\p{Lu}\p{Ll}{2,}(?![\p{L}\p{N}])/gu
// The one symbol of that shape: an orthorhombic space group (Pnma, Cmcm, Fddd), a lattice
// letter and three mirror or glide planes. Acme, Acne, Imam and Adam pass for one.
const SPACE_GROUP = /^[PABCFI][bcdmn][acdmn][abdemn]$/

// Slug safe for a filename across platforms, from the names and labels of what is exported.
// Labels are HTML (E<sub>F</sub>) and may be non-ASCII (Énergie, ΔE): an ASCII-only \w dropped
// those letters. Capped at 100 UTF-8 bytes (filesystems allow 255, leaving the extension room),
// cut by code point so no pair splits, after dropping leading dashes and before trailing ones.
// Empty when no part holds a usable character, so callers name their own default.
export const filename_slug = (...parts: (string | undefined)[]): string => {
  const slug = parts
    .map((part) =>
      html_to_text(
        // composed first: a decomposed É is a letter and a mark, which no word pattern spans
        (part ?? ``)
          .normalize()
          .replaceAll(TITLE_CASE_WORD, (word) =>
            SPACE_GROUP.test(word) ? word : word.toLowerCase(),
          ),
      ).trim(),
    )
    .filter(Boolean)
    .join(`-`)
    .replaceAll(/[^\p{L}\p{M}\p{N}_.-]+/gu, `-`)
    .replaceAll(/-{2,}/g, `-`) // a label like "E (eV)" leaves a dash on both sides of ")"
  const encoder = new TextEncoder()
  let [cut, n_bytes] = [``, 0]
  for (const char of slug.replace(/^-+/, ``)) {
    n_bytes += encoder.encode(char).length
    if (n_bytes > 100) break
    cut += char
  }
  return cut.replace(/-+$/, ``)
}
