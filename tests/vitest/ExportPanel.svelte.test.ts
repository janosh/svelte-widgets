import {
  FileExportState,
  set_download_handler,
  type ExportTarget,
} from '#lib/browser/index.ts'
import {
  export_sections,
  figure_sources,
  type ExportItem,
  type ExportProps,
} from '#lib/export.ts'
import ExportPanel from '#lib/ExportPanel.svelte'
import { EXPORT_PANEL_LABELS, type ExportPanelLabels } from '#lib/labels.ts'
import { type ComponentProps, mount, tick } from 'svelte'
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vite-plus/test'
import { click, doc_query, stub_prop } from './index'

const write_clipboard = vi.fn().mockResolvedValue(undefined)
afterAll(stub_prop(navigator, `clipboard`, { writeText: write_clipboard }))
// a download handler observes downloads-destination saves without a module mock
const download = vi.fn()
beforeEach(() => set_download_handler(download))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

type PanelProps = Partial<ComponentProps<typeof ExportPanel>> & ExportProps
const json = () => JSON.stringify({ components: [`Al`, `Cu`] }, null, 2)
// `wrapper` stands in for a figure's root: its SVG is what the image sources serialize,
// beside the figure's data as JSON
const mount_panel = ({
  wrapper,
  export_formats,
  on_export,
  ...rest
}: PanelProps & { wrapper?: HTMLDivElement } = {}) => {
  const sources = { ...figure_sources(() => wrapper?.querySelector(`svg`)), json }
  const sections = export_sections(sources, { export_formats })
  const props = { filename: `figure`, sections, on_export, ...rest }
  return mount(ExportPanel, { target: document.body, props })
}
const texts = (selector: string) =>
  Array.from(document.querySelectorAll(selector), (node) => node.textContent?.trim())
const download_button = (label: string) => doc_query(`[aria-label="Download ${label}"]`)

describe(`ExportPanel`, () => {
  let wrapper_div: HTMLDivElement

  beforeEach(() => {
    wrapper_div = document.createElement(`div`)
    const svg = document.createElementNS(`http://www.w3.org/2000/svg`, `svg`)
    svg.setAttribute(`viewBox`, `0 0 800 600`)
    wrapper_div.append(svg)
    document.body.append(wrapper_div)
  })

  // the image options sit with the images they apply to: the background with any image,
  // the DPI with a raster only
  test.each<[ExportProps[`export_formats`], string[], string[]]>([
    [undefined, [`Image`, `Data`], [`DPI`, `Background`]],
    [[`svg`, `json`], [`Image`, `Data`], [`Background`]],
    [[`json`], [`Data`], []],
  ])(
    `export_formats=%j shows sections %j with image options %j`,
    (export_formats, sections, options) => {
      mount_panel({ wrapper: wrapper_div, export_formats })
      expect(texts(`h4`)).toEqual(sections)
      expect(texts(`.export-grid label`)).toEqual(options)
    },
  )

  test(`a raster item takes the DPI, clamped to 50-600, and names it in its title`, async () => {
    const on_download = vi.fn()
    const sections = [
      { items: [{ label: `PNG`, image: `raster` as const, on_download }] },
    ]
    mount(ExportPanel, { target: document.body, props: { sections, png_dpi: 150 } })
    const dpi_input = doc_query<HTMLInputElement>(`label[title*="dots per inch"] input`)
    expect([dpi_input.value, dpi_input.min, dpi_input.max]).toEqual([`150`, `50`, `600`])
    // the DPI box takes the pane field size, as the file name box does (ExportDestination
    // test), not the UA's or the grid's former 0.95em
    document.body.style.setProperty(`--pane-field-size`, `21px`)
    expect(getComputedStyle(dpi_input).fontSize).toBe(`21px`)
    document.body.style.removeProperty(`--pane-field-size`)
    for (const [typed, clamped] of [
      [`9000`, `600`],
      [`1`, `50`],
      [``, `144`], // not a number: back to the default
    ]) {
      dpi_input.value = typed
      dpi_input.dispatchEvent(new Event(`input`, { bubbles: true }))
      dpi_input.dispatchEvent(new Event(`change`, { bubbles: true }))
      await tick()
      expect(dpi_input.value).toBe(clamped)
    }
    expect(download_button(`PNG`).title).toBe(`Download PNG (144 DPI)`)
    await click(download_button(`PNG`))
    await vi.waitFor(() => expect(on_download).toHaveBeenCalledOnce())
    expect(on_download.mock.calls[0][0]).toMatchObject({
      filename: `export`,
      png_dpi: 144,
      opaque: false,
    })
  })

  test(`SVG export hands on_export the serialized figure under the given name`, async () => {
    const on_export = vi.fn()
    mount_panel({ wrapper: wrapper_div, on_export })
    await click(download_button(`SVG`))
    await vi.waitFor(() => expect(on_export).toHaveBeenCalledOnce())
    const [format, context] = on_export.mock.calls[0]
    expect([format, context.filename]).toEqual([`svg`, `figure.svg`])
    expect(context.data).toContain(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600"`,
    )
    expect(download).not.toHaveBeenCalled()
  })

  // a component's own item: each file it writes goes to on_export under the item's format,
  // and one without a format is saved as before
  test.each([
    [`obj`, [`part.obj`, `part.mtl`], 0],
    [undefined, [], 2],
  ])(
    `an item of format %s hands on_export %j and saves %s files`,
    async (format, names, saved) => {
      const on_export = vi.fn()
      const on_download: ExportItem[`on_download`] = async ({ filename, open }) => {
        for (const ext of [`obj`, `mtl`])
          await (
            await open(`${filename}.${ext}`, `text/plain`)
          )(ext)
      }
      const sections = [{ items: [{ label: `OBJ`, format, on_download }] }]
      mount(ExportPanel, {
        target: document.body,
        props: { sections, filename: `part`, on_export },
      })
      await click(download_button(`OBJ`))
      await vi.waitFor(() =>
        expect(on_export.mock.calls.length + download.mock.calls.length).toBe(2),
      )
      expect(
        on_export.mock.calls.map(([id, file]) => [id, file.filename, file.data]),
      ).toEqual(names.map((name) => [`obj`, name, name.split(`.`)[1]]))
      expect(download).toHaveBeenCalledTimes(saved)
    },
  )

  test.each([
    [`SVG`, expect.stringContaining(`<svg`)],
    [`JSON`, json()],
  ])(`Copy %s button copies content`, async (label, expected_clipboard) => {
    mount_panel({ wrapper: wrapper_div })
    await click(doc_query(`[aria-label="Copy ${label} to clipboard"]`))
    await vi.waitFor(() =>
      expect(write_clipboard).toHaveBeenCalledWith(expected_clipboard),
    )
    // confirmed beside the button and announced to screen readers
    await vi.waitFor(() =>
      expect(texts(`.copy-toast, .copy-toast-live`)).toEqual([`Copied!`, `Copied!`]),
    )
  })

  // one export at a time: a GPU figure's renderer serves a single capture
  test.each([`copy`, `download`] as const)(
    `a running %s disables every button until it ends`,
    async (kind) => {
      const { promise, resolve } = Promise.withResolvers<string>()
      const slow = { label: `Slow`, on_download: () => promise, copy_text: () => promise }
      const sections = [{ items: [slow, { label: `JSON`, copy_text: json }] }]
      mount(ExportPanel, { target: document.body, props: { sections } })
      const buttons = [
        ...document.querySelectorAll<HTMLButtonElement>(`.export-item button`),
      ]
      const off = () => buttons.map((button) => button.disabled)
      await click(
        doc_query(
          `[aria-label="${kind === `copy` ? `Copy Slow to clipboard` : `Download Slow`}"]`,
        ),
      )
      expect(off()).toEqual([true, true, true])
      resolve(`done`)
      await vi.waitFor(() => expect(off()).toEqual([false, false, false]))
    },
  )

  test.each([
    [{ busy: true }, [true, true]],
    [{ filename: ` ` }, [true, false]], // a copy needs no file name
  ])(`props %j disable download and copy as %j`, (props, disabled) => {
    const sections = [
      { items: [{ label: `JSON`, on_download: vi.fn(), copy_text: json }] },
    ]
    mount(ExportPanel, { target: document.body, props: { sections, ...props } })
    const buttons = document.querySelectorAll<HTMLButtonElement>(`.export-item button`)
    expect(Array.from(buttons, (button) => button.disabled)).toEqual(disabled)
  })

  test(`a figure that is missing reports the error instead of exporting`, async () => {
    const on_export = vi.fn()
    vi.spyOn(console, `error`).mockImplementation(() => {})
    mount_panel({ wrapper: document.createElement(`div`), on_export })
    await click(download_button(`SVG`))
    await vi.waitFor(() =>
      expect(doc_query(`[role="alert"]`).textContent).toContain(`No figure`),
    )
    expect(on_export).not.toHaveBeenCalled()
  })

  test(`JSON download saves to the browser's downloads`, async () => {
    mount_panel({ wrapper: wrapper_div })
    await click(download_button(`JSON`))
    await vi.waitFor(() =>
      expect(download).toHaveBeenCalledExactlyOnceWith(
        json(),
        `figure.json`,
        `application/json`,
      ),
    )
  })

  // a reason alone disables an item; a Save As reason disables only its download, and only
  // while files go to a Save As dialog
  test.each<[Partial<ExportItem>, ExportTarget, boolean, boolean, string | undefined]>([
    [{ disabled_reason: `Not rendered` }, `downloads`, true, true, `Not rendered`],
    [{ disabled: true }, `downloads`, true, true, undefined],
    [{ save_as_reason: `Two files` }, `save-as`, true, false, `Two files`],
    [{ save_as_reason: `Two files` }, `downloads`, false, false, undefined],
  ])(
    `item %j saving to %s disables download=%s copy=%s and explains %s`,
    (item, destination, download_off, copy_off, why) => {
      const state = new FileExportState(() => `model`)
      state.destination = destination
      const full = { label: `OBJ`, on_download: vi.fn(), copy_text: () => `obj`, ...item }
      mount(ExportPanel, {
        target: document.body,
        props: { sections: [{ items: [full] }], state },
      })
      const buttons = [
        download_button(`OBJ`),
        doc_query(`[aria-label="Copy OBJ to clipboard"]`),
      ] as HTMLButtonElement[]
      expect(buttons.map((button) => button.disabled)).toEqual([download_off, copy_off])
      const reason = document.querySelector(`.disabled-reason`)
      expect(reason?.textContent).toBe(why)
      expect(doc_query(`.export-item`).title).toBe(why ?? ``)
      // the reason is the item's tooltip, describes both buttons and ends their tooltips
      for (const button of buttons) {
        expect(button.getAttribute(`aria-describedby`)).toBe(reason?.id ?? null)
        expect(button.title.endsWith(` — ${why}`)).toBe(why !== undefined)
      }
    },
  )

  // a failed copy shows where a failed download does; a cancelled one stays silent
  test.each([
    [new Error(`bad metadata`), `bad metadata`],
    [new DOMException(`stopped`, `AbortError`), undefined],
  ])(`a copy that throws %s shows %s`, async (error, message) => {
    vi.spyOn(console, `error`).mockImplementation(() => {})
    const copy_text = vi.fn().mockRejectedValue(error)
    const sections = [{ items: [{ label: `JSON`, copy_text }] }]
    mount(ExportPanel, { target: document.body, props: { sections } })
    await click(doc_query(`[aria-label="Copy JSON to clipboard"]`))
    await vi.waitFor(() => expect(copy_text).toHaveBeenCalledOnce())
    await tick()
    expect(document.querySelector(`[role="alert"]`)?.textContent).toBe(message)
    expect(write_clipboard).not.toHaveBeenCalled()
  })

  // every built-in string has an override; export_sections takes the same ones, which names
  // the standard sections and formats
  const new_label = `Übersetzt`
  test.each(Object.keys(EXPORT_PANEL_LABELS) as (keyof ExportPanelLabels)[])(
    `labels.%s replaces its built-in text`,
    async (key) => {
      vi.stubGlobal(`showDirectoryPicker`, vi.fn())
      vi.stubGlobal(`showSaveFilePicker`, vi.fn())
      const labels = {
        [key]:
          typeof EXPORT_PANEL_LABELS[key] === `function`
            ? (value: unknown) => `${new_label} ${value}`
            : new_label,
      }
      const sources = { ...figure_sources(() => wrapper_div), json }
      const [image, ...rest] = export_sections(sources, { labels })
      // a section tooltip and a format hint, for the popovers that name them
      const [png, ...formats] = image.items
      const sections = [
        { ...image, tooltip: `tip`, items: [{ ...png, hint: `hint` }, ...formats] },
        ...rest,
      ]
      const names = { filename_empty: ` `, filename_separator: `a/b` }
      const state = new FileExportState(() => Reflect.get(names, key) ?? `figure`)
      mount(ExportPanel, { target: document.body, props: { sections, labels, state } })
      for (const trigger of document.querySelectorAll(`[aria-haspopup]`))
        trigger.dispatchEvent(new MouseEvent(`mouseenter`))
      // the copy toast's two outcomes
      if (key === `copy_failed`)
        write_clipboard.mockRejectedValueOnce(new Error(`denied`))
      if (key === `copied` || key === `copy_failed`)
        await click(doc_query(`[aria-label="Copy JSON to clipboard"]`))
      await vi.waitFor(() => expect(document.body.innerHTML).toContain(new_label))
    },
  )

  // hints are HTML: escaped unless the host passes a sanitizer
  test.each<[PanelProps[`render_html`], string]>([
    [undefined, `&lt;b&gt;bold&lt;/b&gt;`],
    [(html: string) => html, `<b>bold</b>`],
  ])(`render_html=%s renders a hint as %s`, async (render_html, markup) => {
    const item = { label: `XYZ`, hint: `<b>bold</b>`, disabled_reason: `No atoms` }
    mount(ExportPanel, {
      target: document.body,
      props: { sections: [{ items: [item] }], render_html },
    })
    const trigger = doc_query(`.export-item span[aria-haspopup]`)
    trigger.dispatchEvent(new MouseEvent(`mouseenter`))
    await vi.waitFor(() =>
      expect(document.querySelector(`.popover`)?.innerHTML).toContain(markup),
    )
    // a disabled item's hint also says why, in place of the item's title, which neither the
    // trigger nor the hint inherits (a native tooltip would show over the hint)
    const hint = doc_query(`.popover`)
    expect(hint.querySelector(`em`)?.textContent).toBe(`No atoms`)
    expect(doc_query(`.export-item`).title).toBe(`No atoms`)
    expect([trigger.getAttribute(`title`), hint.getAttribute(`title`)]).toEqual([``, ``])
  })
})
