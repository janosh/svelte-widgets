import {
  export_sections,
  export_sink,
  figure_sources,
  filename_slug,
  json_source,
  type ExportSources,
  type ImageOptions,
} from '#lib/export.ts'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe(`export_sections`, () => {
  const raster_source = vi.fn(
    async ({ png_dpi, opaque }: ImageOptions) => new Blob([`${png_dpi} ${opaque}`]),
  )
  const sources: ExportSources = {
    png: raster_source,
    webp: raster_source,
    jpeg: raster_source,
    svg: () => `<svg/>`,
    csv: () => `a,b`,
    tsv: () => `a\tb`,
    json: json_source(() => ({ a: 1 })),
  }
  const context = (open = vi.fn()) => ({
    filename: `chart`,
    destination: `downloads` as const,
    open,
    png_dpi: 300,
    opaque: true,
  })
  const labels = (sections: ReturnType<typeof export_sections>) =>
    sections.map(({ title, items }) => [title, items.map((item) => item.label)])

  test.each([
    [
      undefined,
      [
        [`Image`, [`PNG`, `WebP`, `JPEG`, `SVG`]],
        [`Data`, [`CSV`, `TSV`, `JSON`]],
      ],
    ],
    [
      [`json`, `png`] as const,
      [
        [`Image`, [`PNG`]],
        [`Data`, [`JSON`]],
      ],
    ],
    [[`csv`, `md`] as const, [[`Data`, [`CSV`]]]], // formats without a source are skipped
    [[] as const, []], // [] hides everything
  ])(`export_formats=%j offers %j`, (export_formats, expected) => {
    expect(labels(export_sections(sources, { export_formats }))).toEqual(expected)
  })

  // a component's own sections follow the standard ones under the same export_formats; an
  // item without a format is always offered
  test.each([
    [undefined, [`Image`, `Data`, `Model`, `Extras`], [`GLB`, `OBJ`]],
    [[`png`, `glb`], [`Image`, `Model`, `Extras`], [`GLB`]],
    [[`json`], [`Data`, `Extras`], undefined],
  ])(
    `export_formats=%j keeps sections %j with model items %j`,
    (formats, titles, model) => {
      const sections = [
        {
          title: `Model`,
          items: [`glb`, `obj`].map((id) => ({ label: id.toUpperCase(), format: id })),
        },
        { title: `Extras`, items: [{ label: `Notes` }] },
      ]
      const offered = export_sections(sources, { export_formats: formats, sections })
      expect(offered.map(({ title }) => title)).toEqual(titles)
      expect(
        offered.find(({ title }) => title === `Model`)?.items.map(({ label }) => label),
      ).toEqual(model)
    },
  )

  test.each([
    [`PNG`, `chart.png`, `image/png`, true],
    [`WebP`, `chart.webp`, `image/webp`, true],
    [`JPEG`, `chart.jpeg`, `image/jpeg`, true],
    [`SVG`, `chart.svg`, `image/svg+xml;charset=utf-8`, false],
    [`CSV`, `chart.csv`, `text/csv;charset=utf-8`, false],
    [`TSV`, `chart.tsv`, `text/tab-separated-values;charset=utf-8`, false],
    [`JSON`, `chart.json`, `application/json`, false],
  ] as const)(`%s saves %s as %s`, async (label, filename, mime, raster) => {
    const items = export_sections(sources).flatMap((section) => section.items)
    const item = items.find((entry) => entry.label === label)
    const write = vi.fn()
    const open = vi.fn(async () => write)
    await item?.on_download?.(context(open))
    expect(open).toHaveBeenCalledExactlyOnceWith(filename, mime)
    expect(write).toHaveBeenCalledExactlyOnceWith(expect.anything())
    if (raster) {
      // the pane's DPI and background choice reach the source
      expect(raster_source).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ png_dpi: 300, opaque: true }),
      )
      // the file opens (a Save As dialog answered) before anything is encoded
      expect(open.mock.invocationCallOrder[0]).toBeLessThan(
        raster_source.mock.invocationCallOrder[0],
      )
    }
    // rasters take the DPI input and are not copied as text
    expect(item?.image).toBe(raster ? `raster` : label === `SVG` ? `vector` : undefined)
    expect(Boolean(item?.copy_text)).toBe(!raster)
  })

  // the sink a pane hands FileExportState.run: each file goes to on_export under its format,
  // with the pane's context and image options; without on_export or a format files are saved
  test(`export_sink hands on_export each file under its format`, async () => {
    const on_export = vi.fn()
    const image = { png_dpi: 300, opaque: true }
    expect(export_sink(`cif`, undefined, image)).toBeUndefined()
    expect(export_sink(undefined, on_export, image)).toBeUndefined()
    const file = { filename: `Fe.cif`, mime: `chemical/x-cif`, data: `data_Fe` }
    const pane = context()
    await export_sink(`cif`, on_export, image)?.(file, pane)
    expect(on_export).toHaveBeenCalledExactlyOnceWith(`cif`, { ...pane, ...file })
  })
})

// which background each format is drawn on has its test beside the drawing (figure-export.test.ts)
test(`figure_sources refuses a figure that has not rendered`, async () => {
  await expect(figure_sources(() => null).png?.({ png_dpi: 144 })).rejects.toThrow(
    `No figure to export yet`,
  )
})

test.each([
  [[`Energy vs Volume`], `energy-vs-volume`],
  [[`E (eV)`, `V`], `E-eV-V`], // symbols and units keep their case, words do not
  [
    [`Model Error`, `Li-Fe-O E<sub>hull</sub>`, `CO &Delta;H (GPa)`],
    `model-error-Li-Fe-O-Ehull-CO-ΔH-GPa`,
  ],
  [[`DFT Formation Energy of LiFePO4`], `DFT-formation-energy-of-LiFePO4`],
  // orthorhombic space groups are symbols too; words of nearly their shape are not
  [
    [`LiFePO4 Pnma`, `Cmcm Band Gap`, `Fddd Pbnm Ibam Cmce`],
    `LiFePO4-Pnma-Cmcm-band-gap-Fddd-Pbnm-Ibam-Cmce`,
  ],
  [[`Beam Idea Face Mean Free Path`], `beam-idea-face-mean-free-path`],
  [[undefined, `  `, `x`], `x`],
  [[], ``], // nothing usable: the caller names its default
  [[`///`], ``],
  [[`Énergie`, `ΔE<sub>F</sub> (eV)`, `Fe₂O₃`], `énergie-ΔEF-eV-Fe₂O₃`],
  [[`E\u0301nergie Plot`], `énergie-plot`], // a decomposed É slugs like the composed one
  [[`${`a`.repeat(99)} b`], `a`.repeat(99)], // the cut must not strand a dash
  [[`-${`a`.repeat(98)}--b`], `${`a`.repeat(98)}-b`], // leading dashes cost no length
  [[`形`.repeat(150)], `形`.repeat(33)], // 100 bytes: 3 per CJK, 4 per astral code point
  [[`𝐸`.repeat(150)], `𝐸`.repeat(25)],
])(`filename_slug(%j) is %j`, (parts, expected) => {
  expect(filename_slug(...parts)).toBe(expected)
})
