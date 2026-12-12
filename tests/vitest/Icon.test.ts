import { Icon } from '#lib'
import * as icons from '#lib/icons.ts'
import type { IconData } from '#lib/icons.ts'
import { escape_template_literal } from '#root/scripts/generate-icons.ts'
import { icon_aliases, iconify_icons } from '#root/scripts/icons-manifest.ts'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mount, unmount } from 'svelte'
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test'
import { create_element, doc_query, render } from './index'

test.each([
  [`plain`, `plain`],
  [String.raw`back\slash`, String.raw`back\\slash`],
  [`tick\``, `tick\\\``],
  [`\${value}`, `\\\${value}`],
])(`escapes template-literal input %j as %j`, (input, expected) => {
  expect(escape_template_literal(input)).toBe(expected)
})

// The generator validates duplicate IDs; these checks cover manifest naming and order.
describe(`icons-manifest`, () => {
  const source = readFileSync(
    `${import.meta.dirname}/../../scripts/icons-manifest.ts`,
    `utf8`,
  )
  // Bare lowercase tags start sections; longer comments must not reset ordering.
  const sections: string[][] = []
  for (const line of source.split(`\n`)) {
    if (/^ {2}\/\/ [a-z][a-z\d &:]*$/u.test(line)) sections.push([])
    const name = /^ {2}(?<name>\w+): `/u.exec(line)?.groups?.name
    if (!name) continue
    const section = sections.at(-1)
    if (!section) throw new Error(`icon \`${name}\` precedes the first section header`)
    section.push(name)
  }
  const names = sections.flat()

  test(`parses nonempty manifest sections in alphabetical order`, () => {
    expect(names.length).toBeGreaterThan(0)
    expect(names.filter((name) => !Object.hasOwn(icons, name))).toEqual([])
    expect(sections.every((section) => section.length > 0)).toBe(true)
    const out_of_order = sections.flatMap((section) =>
      section.filter(
        (name, idx) => idx > 0 && section[idx - 1].toLowerCase() > name.toLowerCase(),
      ),
    )
    expect(out_of_order).toEqual([])
  })

  test(`spells acronyms consistently`, () => {
    // `API`/`DOI`/`SQLite`/`GraphQL` set the convention: acronyms stay upper-case
    const lower_cased =
      /(?<![A-Z])(?:Api|Css|Html|Json|Pdf|Csv|Xml|Sql|Cpu|Gpu|Ssh|Usb|Vpn|Dna|Qr)(?![a-z])/u
    expect(names.filter((name) => lower_cased.test(name))).toEqual([])
  })

  // pane toolbar glyphs side by side need one line weight: 2/24 units (mdi, lucide)
  test.each([
    `Close`,
    `DragIndicator`,
    `Expand`,
    `ExportVariant`,
    `Fullscreen`,
    `FullscreenExit`,
    `InformationOutline`,
    `Pin`,
    `Reset`,
    `Settings`,
  ] as const)(`toolbar glyph %s comes from an equal-weight set`, (name) => {
    expect(iconify_icons[name]).toMatch(/^(?:mdi|lucide|material-symbols):/)
  })

  test(`emits each glyph's aliases into its generated comment`, () => {
    const generated = readFileSync(
      `${import.meta.dirname}/../../src/lib/icons/generated.ts`,
      `utf8`,
    )
    const comments = new Map(
      [
        ...generated.matchAll(/^export const (?<name>\w+) = .* \/\/ (?<comment>.+)$/gmu),
      ].map(({ groups }) => [groups?.name, groups?.comment]),
    )
    expect(Object.keys(icon_aliases).filter((name) => !comments.has(name))).toEqual([])
    const ids: Record<string, string> = iconify_icons
    for (const [name, aliases] of Object.entries(icon_aliases)) {
      expect(comments.get(name)).toBe(`${ids[name]} aka ${aliases.join(`, `)}`)
    }
    expect(comments.get(`Octahedron`)).toContain(`Brillouin zone`)
  })
})

describe(`Icon`, () => {
  // Check every glyph and report all malformed entries in one failure.
  test(`every icon renders its viewBox, fill, stroke and shape`, async () => {
    const offenders: string[] = []
    for (const [name, entry] of Object.entries<IconData>(icons)) {
      const icon = mount(Icon, { target: document.body, props: { icon: entry } })
      const svg = doc_query<SVGSVGElement>(`svg`)
      const { viewBox, stroke, fill = stroke ? `none` : `currentColor` } = entry

      if (svg.getAttribute(`viewBox`) !== viewBox) offenders.push(`${name}: viewBox`)
      if (svg.getAttribute(`fill`) !== fill) offenders.push(`${name}: fill`)
      if ((svg.getAttribute(`stroke`) ?? undefined) !== stroke)
        offenders.push(`${name}: stroke`)
      if (`markup` in entry) {
        if (svg.childElementCount === 0) offenders.push(`${name}: markup`)
        if (svg.innerHTML.includes(`d="<`)) offenders.push(`${name}: markup in d`)
      } else if (svg.querySelector(`path`)?.getAttribute(`d`) !== entry.d) {
        offenders.push(`${name}: d`)
      }
      await unmount(icon)
    }
    expect(offenders).toEqual([])
  })

  // Pin the complete hand-drawn set; generated icons never emit `stroke`.
  test(`strokes exactly the hand-drawn glyphs, always with currentColor`, () => {
    const stroked = Object.entries<IconData>(icons).filter(([, icon]) => icon.stroke)
    expect(stroked.map(([name]) => name).join(` `)).toBe(
      `BandStructure BrillouinZone DensityOfStates FermiSurface Histogram NeuralNetwork RepoFork`,
    )
    expect([...new Set(stroked.map(([, icon]) => icon.stroke))]).toEqual([`currentColor`])
  })

  test(`Histogram contains one baseline subpath`, () => {
    expect(icons.Histogram.d.match(/M4 42h40/g)).toHaveLength(1)
  })

  test(`multi-shape glyphs have distinct markup`, () => {
    const shapes = Object.values<IconData>(icons).flatMap(({ markup }) =>
      markup === undefined ? [] : [markup],
    )
    expect(new Set(shapes).size).toBe(shapes.length)
  })

  // decorative by default: an unnamed role="img" is an image screen readers announce blank
  test.each([
    [{}, null, `true`],
    [{ 'aria-label': `Close` }, `img`, null],
    [{ 'aria-labelledby': `close-label` }, `img`, null],
    [{ title: `Close` }, `img`, null],
  ])(`naming props %j render role=%s aria-hidden=%s`, (naming, role, aria_hidden) => {
    render(Icon, { icon: icons.Check, ...naming })
    const svg = doc_query<SVGSVGElement>(`svg`)
    expect([svg.getAttribute(`role`), svg.getAttribute(`aria-hidden`)]).toEqual([
      role,
      aria_hidden,
    ])
  })

  test(`applies attributes via rest props`, () => {
    const rest_props = {
      style: `width: 2em;`,
      'aria-label': `Checkmark icon`,
      role: `presentation`, // beats the component's own role="img"
      'data-name': `disabled-icon`,
    } as const
    render(Icon, { icon: icons.Check, class: `custom-class`, ...rest_props })

    const svg = doc_query<SVGSVGElement>(`svg`)
    for (const [attr, value] of Object.entries(rest_props)) {
      expect(svg.getAttribute(attr)).toBe(value)
    }
    // class merges with Svelte's scoped class, so it has no verbatim value to compare
    expect(svg.classList.contains(`custom-class`)).toBe(true)
  })

  // `auto` preserves non-square viewBoxes; --icon-size opts into a square.
  test(`sizes off --icon-size, defaulting height to auto`, () => {
    render(Icon, { icon: icons.Check })
    const unsized = getComputedStyle(doc_query<SVGSVGElement>(`svg`))
    expect([unsized.width, unsized.height]).toEqual([`16px`, `auto`])

    const host = create_element()
    host.style.setProperty(`--icon-size`, `32px`)
    render(Icon, { icon: icons.Check }, host)
    const sized = getComputedStyle(doc_query<SVGSVGElement>(`div > svg`))
    expect([sized.width, sized.height]).toEqual([`32px`, `32px`])
  })

  // For an app's own chrome glyphs, which do not belong in the shared set
  test(`renders a caller-supplied path, and never injects markup through it`, () => {
    render(Icon, { path: `M5 5`, viewBox: `0 0 10 10` })
    const plain = doc_query<SVGSVGElement>(`svg`)
    expect(plain.querySelector(`path`)?.getAttribute(`d`)).toBe(`M5 5`)
    expect(plain.getAttribute(`viewBox`)).toBe(`0 0 10 10`)

    // {@html} is reserved for icons, so a caller's path lands escaped in `d`
    document.body.innerHTML = ``
    const injection = `<circle cx="12" r="10" />`
    render(Icon, { path: injection, stroke: `red` })
    const svg = doc_query<SVGSVGElement>(`svg`)
    expect(svg.querySelector(`circle`)).toBeNull()
    expect(svg.querySelector(`path`)?.getAttribute(`d`)).toBe(injection)
    expect(svg.getAttribute(`stroke`)).toBe(`red`)
    expect(svg.getAttribute(`fill`)).toBe(`none`)
  })
})

// Import the catalog page at collection time: its first import compiles the route, which
// under full-suite load can eat a test's whole timeout. The copy retry flow needs neither
// all 2000+ tiles nor the usage snippet's highlighting, whose grammar load blocks the
// event loop, so narrow the catalog and leave the snippet pending (plain code).
vi.doMock(`svelte-widgets/icons`, () => ({
  Check: icons.Check,
  Download: icons.Download,
}))
vi.doMock(`svelte-widgets/highlight`, () => ({
  default_highlighter: { highlight: () => new Promise<string>(() => {}) },
}))
const { default: IconsPage } = await import(
  `#root/src/routes/(demos)/(display)/icons/+page.svelte`
)
vi.doUnmock(`svelte-widgets/icons`)
vi.doUnmock(`svelte-widgets/highlight`)

describe(`icon catalog page`, () => {
  test(`clears a stale copy error before retrying`, async () => {
    const write_text = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error(`denied`))
      .mockResolvedValue(undefined)
    vi.stubGlobal(`navigator`, { clipboard: { writeText: write_text } })
    onTestFinished(() => void vi.unstubAllGlobals())

    render(IconsPage, {})
    const copy_button = doc_query<HTMLButtonElement>(`ul.grid button`)

    copy_button.click()
    await vi.waitFor(() =>
      expect(doc_query(`[role="alert"]`).textContent).toContain(`denied`),
    )
    copy_button.click()
    // the alert clears before the write, so only the count proves the retry ran
    await vi.waitFor(() => expect(document.querySelector(`[role="alert"]`)).toBeNull())
    expect(write_text).toHaveBeenCalledTimes(2)
  })
})

// custom.ts builds glyphs through builders.ts calls, which bundlers keep unless marked pure: a page
// importing one icon then shipped every hand-made glyph
test(`a bundle importing one icon drops every other glyph`, async () => {
  const { build } = await import(`vite`)
  const dir = mkdtempSync(`${tmpdir()}/icon-shake-`)
  onTestFinished(() => rmSync(dir, { recursive: true }))
  const entry = `${dir}/entry.ts`
  const barrel = `${import.meta.dirname}/../../src/lib/icons.ts`
  writeFileSync(entry, `import { AreaPlot } from '${barrel}'\nconsole.log(AreaPlot)\n`)
  const result = await build({
    configFile: false,
    logLevel: `silent`,
    build: { write: false, minify: false, lib: { entry, formats: [`es`] } },
  })
  const [output] = Array.isArray(result) ? result : [result]
  if (!(`output` in output)) throw new Error(`expected a build output`)
  const code = output.output.map((chunk) => (`code` in chunk ? chunk.code : ``)).join(``)
  // helper calls, not the helpers' own declarations: AreaPlot's call only
  expect(code.match(/(?<!function )\b(?:markup_icon|path_icon)\(/g)).toHaveLength(1)
})
