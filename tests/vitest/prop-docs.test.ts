// Prop docs extraction from component scripts and the virtual:prop-docs plugin serving them
import { component_css_vars, root_css_vars } from '#lib/prop-docs/css-vars.ts'
import type { ComponentDoc } from '#lib/prop-docs/types.ts'
import {
  attributes_element,
  extract_prop_docs,
  prop_docs_plugin,
  sentence_case,
} from '#lib/prop-docs/vite-plugin.ts'
import {
  globSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  afterAll,
  assert,
  beforeAll,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vite-plus/test'

// A throwaway project: its tsconfig `paths` map `#fx/*` extensionless, as components
// commonly import their own modules, and node_modules links this repo's for svelte's types
const fixtures: Record<string, string> = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: { paths: { '#fx/*': [`./src/lib/*`] } },
  }),
  'src/lib/types.ts': `import type { Snippet } from 'svelte'
export type BaseProps = {
  // State
  hovered?: boolean // set while the pointer is over the plot
  // Rendered over the chart, receives its measured size
  children?: Snippet<[{ height: number; width: number }]>
  // called when a marker is clicked
  on_point_click?: (
    data: { idx: number } & { event: MouseEvent | KeyboardEvent },
  ) => void
}`,
  'src/lib/constants.ts': `export const DEFAULT_FPS = 24
export const DEFAULTS = { player: { fps: { value: 10, description: \`Frames per second\` } } }
export const GRID = { grid_step: 0.1 }`,
  'src/lib/Plot.svelte': `<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements'
  import type { BaseProps } from '#fx/types'
  import { DEFAULT_FPS, DEFAULTS, GRID } from '#fx/constants'

  let {
    labels: corner_labels = [\`A\`, \`B\`, \`C\`],
    grid_step = $bindable(GRID.grid_step),
    hovered = $bindable(false),
    children,
    on_point_click,
    label,
    patterns,
    orientation = \`vertical\` as const,
    fps = DEFAULT_FPS,
    speed = DEFAULTS.player.fps,
    width = \`auto\`,
    ...rest
  }: BaseProps &
    HTMLAttributes<HTMLDivElement> & {
      // Component names at the corners
      labels?: readonly [string, string, string]
      grid_step?: number // fraction between grid lines; 0 disables both
      label: string // label text (supports HTML)
      patterns:
        | number
        | Record<string, number>
      // Component-specific props
      // \`vertical\` draws bars upward, \`horizontal\` rightward
      orientation?: \`vertical\` | \`horizontal\`
      // a note set apart by a blank line, describing no prop

      fps?: number
      speed?: number
      width?: \`\${number}px\` | \`auto\` // CSS width
    } = $props()
</script>`,
  'src/lib/Child.svelte': `<script lang="ts" generics="T extends string">
  import type { ComponentProps } from 'svelte'
  import Plot from './Plot.svelte'

  let {
    plot_props = {},
    grid_step,
    value,
  }: {
    plot_props?: Pick<
      ComponentProps<typeof Plot>,
      | \`label\`
      | \`fps\`
    >
    value?: T // the selected value
  } & Pick<ComponentProps<typeof Plot>, \`grid_step\`> = $props()
</script>`,
  'src/lib/NoProps.svelte': `<p>static</p>`,
  // theme tokens on :root, also inside an at-rule; `.card`'s isn't one
  'src/app.css': `:root { --accent: red; }
@media (prefers-color-scheme: dark) { :root { --surface: black; } }
.card { --card-pad: 1em; }`,
}

let root = ``
let docs: Record<string, ComponentDoc> = {}
beforeAll(async () => {
  root = await mkdtemp(`${tmpdir()}/prop-docs-`)
  for (const [path, text] of Object.entries(fixtures)) {
    mkdirSync(`${root}/${path.slice(0, path.lastIndexOf(`/`) + 1)}`, { recursive: true })
    writeFileSync(`${root}/${path}`, text)
  }
  symlinkSync(`${process.cwd()}/node_modules`, `${root}/node_modules`)
  docs = extract_prop_docs(
    [`Plot`, `Child`].map((name) => `${root}/src/lib/${name}.svelte`),
  )
})
afterAll(() => rm(root, { recursive: true, force: true }))

// adds a one-off component to the fixture project for the current test
const write_component = (name: string, source: string) => {
  const file = `${root}/src/lib/${name}`
  writeFileSync(file, source)
  onTestFinished(() => rmSync(file))
  return file
}

describe(`extract_prop_docs`, () => {
  // in destructuring order, without the ...rest binding
  test(`documents each prop's type, default and description`, () => {
    expect(docs.Plot.props).toEqual([
      // leading `//` line, renamed binding, backtick string literals read as '...'
      {
        name: `labels`,
        type: `readonly [string, string, string]`,
        default: `['A', 'B', 'C']`,
        description: `Component names at the corners`,
      },
      // trailing comment (capitalized), $bindable(...) unwrapped, a constant's value resolved
      // through an extensionless tsconfig `paths` specifier
      {
        name: `grid_step`,
        type: `number`,
        default: `GRID.grid_step`,
        default_value: `0.1`,
        description: `Fraction between grid lines; 0 disables both`,
        bindable: true,
      },
      // inherited under a `// State` section header, which is no description: only its
      // trailing comment is
      {
        name: `hovered`,
        type: `boolean`,
        default: `false`,
        description: `Set while the pointer is over the plot`,
        bindable: true,
      },
      // the project's BaseProps.children wins over HTMLAttributes.children in the intersection
      {
        name: `children`,
        type: `Snippet<[{ height: number; width: number }]>`,
        description: `Rendered over the chart, receives its measured size`,
      },
      // multi-line type on one line
      {
        name: `on_point_click`,
        type: `(data: { idx: number } & { event: MouseEvent | KeyboardEvent }) => void`,
        description: `Called when a marker is clicked`,
      },
      {
        name: `label`,
        type: `string`,
        description: `Label text (supports HTML)`,
        required: true,
      },
      // leading `|` of a multi-line union dropped
      { name: `patterns`, type: `number | Record<string, number>`, required: true },
      // a `// Component-specific props` group heading above the prop's own comment is dropped,
      // the `as const` cast too
      {
        name: `orientation`,
        type: `'vertical' | 'horizontal'`,
        default: `'vertical'`,
        description: `\`vertical\` draws bars upward, \`horizontal\` rightward`,
      },
      // a constant or setting default also gives the literal it stands for; a comment block
      // above a blank line describes nothing
      { name: `fps`, type: `number`, default: `DEFAULT_FPS`, default_value: `24` },
      {
        name: `speed`,
        type: `number`,
        default: `DEFAULTS.player.fps`,
        default_value: `10`,
      },
      // a template literal type keeps its backticks, plain ones beside it read as '...'
      {
        name: `width`,
        type: `\`\${number}px\` | 'auto'`,
        default: `'auto'`,
        description: `CSS width`,
      },
    ])
    expect(docs.Child.props).toEqual([
      // a multi-line Pick<...> on one line: no padding inside <>, no union operator leading
      // the second type argument, literals in single quotes
      {
        name: `plot_props`,
        type: `Pick<ComponentProps<typeof Plot>, 'label' | 'fps'>`,
        default: `{}`,
      },
      // typed through Pick<ComponentProps<typeof Plot>, ...>, i.e. another component's props,
      // whose declaration carries the description
      {
        name: `grid_step`,
        type: `number`,
        description: `Fraction between grid lines; 0 disables both`,
      },
      // a generic parameter, aliased to its constraint
      { name: `value`, type: `T`, description: `The selected value` },
    ])
    // the element a ...rest binding passes attributes to
    expect([docs.Plot.rest_attributes, docs.Child.rest_attributes]).toEqual([
      `<div>`,
      undefined,
    ])
  })

  test(`throws when two components share a file name`, () => {
    const files = [`${root}/src/lib/a/X.svelte`, `${root}/src/lib/b/X.svelte`]
    expect(() => extract_prop_docs(files)).toThrow(
      `Components share a name: ${files.join(`,`)}`,
    )
  })

  // framework and plugin modules are typed by ambient declarations the extraction doesn't load
  // `mode` is in only one member of the union props type, so the union itself lacks it
  test(`extracts a component importing $app, $env and virtual modules`, () => {
    const file = write_component(
      `Framework.svelte`,
      `<script lang="ts">
  import { page } from '$app/state'
  import { PUBLIC_URL } from '$env/static/public'
  import docs from 'virtual:prop-docs'
  type Props = { size?: number; mode?: 'a' | 'b' } | { size?: number; flag?: boolean }
  let { size = 1, mode }: Props = $props()
</script>`,
    )
    const { Framework } = extract_prop_docs([file])
    expect(Framework.props.map(({ name, type }) => [name, type])).toEqual([
      [`size`, `number`],
      [`mode`, `'a' | 'b'`],
    ])
  })

  // an unresolved import would silently type its names `any`, wiping even the component's own
  // prop types (a side-effect import binds none); a real X.svelte.ts would stand in for X's
  test.each([
    [
      `an import TypeScript can't resolve`,
      `import type { Base } from '$lib/missing'\n  import './styles.css'`,
      false,
      (file: string) => `prop-docs: unresolved component imports:\n${file}: $lib/missing`,
    ],
    [
      `an X.svelte.ts beside X.svelte`,
      `type Base = {}`,
      true,
      (file: string) => `prop-docs: ${file}.ts shadows its component's types`,
    ],
  ])(`throws on %s`, (_case, imports, shadowed, message) => {
    const file = write_component(
      `Broken.svelte`,
      `<script lang="ts">\n  ${imports}\n  let { size = 1 }: Base & { size?: number } = $props()\n</script>`,
    )
    if (shadowed) write_component(`Broken.svelte.ts`, `export {}`)
    expect(() => extract_prop_docs([file])).toThrow(message(file))
  })
})

describe(`css_vars`, () => {
  // extracts a one-off component against the fixture app.css
  const extract_styled = (markup: string) => {
    const file = write_component(
      `Styled.svelte`,
      `<script lang="ts">
  let { size = 1 }: { size?: number } = $props()
  const fg = \`var(--styled-script, red)\`
  $effect(() => node.style.setProperty(\`--styled-measured\`, \`\${size}px\`))
</script>
${markup}`,
    )
    return extract_prop_docs([file], { shared_css: `${root}/src/app.css` }).Styled
  }

  test(`lists public variables with every distinct default, nested fallbacks too`, () => {
    const { css_vars } = extract_styled(`<div
  style:--styled-gap="{size}px"
  style="color: var(--styled-fg, var(--accent, blue)); --styled-inline: 2px"
>
  <span style:border-color="var(--styled-border, light-dark(#fff, rgb(0 0 0 / 0.5)))"></span>
  <Child --child-width="var(--styled-width, 10em)" />
  <p style="width: var(--{size}-col, auto)"></p>
</div>

<style>
  div {
    --styled-radius: 3pt;
    gap: var(--styled-gap, 1em);
    background: var(--styled-bg, var(--surface, white));
    padding: var(--styled-inline) var(--styled-measured);
    margin: var(--styled-fg, 0);
    border-width: var(--card-pad);
    border-radius: var(--styled-radius, 2pt);
    outline-color: var(--styled-bg, var(--surface, white));
    /* var(--styled-commented, 1px) */
  }
  @media (forced-colors: active) {
    div { --styled-fg: CanvasText; }
  }
</style>`)
    // left out: shared tokens (--accent, --surface), variables set at runtime (style:,
    // inline, setProperty, a child's --child-width) and script strings (--styled-script).
    // A root rule's declaration is a default, a media query's (--styled-fg) isn't. A name
    // built at runtime lists as its pattern.
    expect(css_vars).toEqual([
      { name: `--{size}-col`, defaults: [`auto`] },
      { name: `--card-pad`, defaults: [] },
      { name: `--styled-bg`, defaults: [`var(--surface, white)`] },
      { name: `--styled-border`, defaults: [`light-dark(#fff, rgb(0 0 0 / 0.5))`] },
      { name: `--styled-fg`, defaults: [`0`, `var(--accent, blue)`] },
      { name: `--styled-radius`, defaults: [`3pt`, `2pt`] },
      { name: `--styled-width`, defaults: [`10em`] },
    ])
  })

  test(`omits css_vars when the component reads only shared and own variables`, () => {
    const styled = extract_styled(
      `<p style:--own="1px" style="margin: var(--own); color: var(--accent, red)"></p>`,
    )
    expect(styled).toEqual({ props: [{ name: `size`, type: `number`, default: `1` }] })
  })

  // only :root/:host compounds (qualified or in an at-rule) declare shared tokens
  test(`root_css_vars`, () => {
    const css = `:root, .x { --a: 1; }
:host(.dark) { --b: 1; }
@media print { :root[data-theme='dark'] { --c: 1; } }
:root .x, :not(:root) .y, :host-context(.x), [data-x=":root"] { --d: 1; }
:root { .child { --e: 1; } }`
    expect([...root_css_vars(css)]).toEqual([`--a`, `--b`, `--c`])
  })

  // the library documents every variable by name: a runtime-built one would list as a
  // pattern no one can set without reading the source
  test(`no library component reads a CSS variable with a runtime-built name`, () => {
    const patterns = globSync(`src/lib/**/*.svelte`).flatMap((file) =>
      component_css_vars(readFileSync(file, `utf8`), file, new Set())
        .filter(({ name }) => name.includes(`{`))
        .map(({ name }) => `${file}: ${name}`),
    )
    expect(patterns).toEqual([])
  })
})

// tsconfig shapes the `paths` lookup must handle: a Svelte-only `include` (TS reports no inputs,
// since it doesn't enumerate .svelte files) and `paths` relative to the extended config
// declaring them, as in SvelteKit's generated tsconfig
test.each([
  [
    `a Svelte-only include`,
    {
      'tsconfig.json': {
        include: [`src/**/*.svelte`],
        compilerOptions: { paths: { '#fx/*': [`./src/lib/*`] } },
      },
    },
  ],
  [
    `paths of an extended config`,
    {
      'tsconfig.json': { extends: `./config/base.json` },
      'config/base.json': { compilerOptions: { paths: { '#fx/*': [`../src/lib/*`] } } },
    },
  ],
])(`resolves component imports through %s`, (_case, configs) => {
  const dir = `${root}/variants/${_case.replaceAll(` `, `-`)}`
  mkdirSync(`${dir}/src/lib`, { recursive: true })
  mkdirSync(`${dir}/config`)
  for (const [path, config] of Object.entries(configs))
    writeFileSync(`${dir}/${path}`, JSON.stringify(config))
  writeFileSync(`${dir}/src/lib/types.ts`, `export type Base = { size?: number }`)
  writeFileSync(
    `${dir}/src/lib/Sized.svelte`,
    `<script lang="ts">
  import type { Base } from '#fx/types'
  let { size = 1 }: Base = $props()
</script>`,
  )
  symlinkSync(`${process.cwd()}/node_modules`, `${dir}/node_modules`)
  const { Sized } = extract_prop_docs([`${dir}/src/lib/Sized.svelte`])
  expect(Sized.props.map(({ name, type }) => [name, type])).toEqual([[`size`, `number`]])
})

// a syntax error in the project's own tsconfig fails, rather than dropping its `paths`
test(`an unparsable tsconfig throws`, () => {
  const dir = `${root}/variants/unparsable`
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${dir}/tsconfig.json`, `{ "compilerOptions": { "strict": true, }`)
  writeFileSync(
    `${dir}/Plain.svelte`,
    `<script lang="ts">let { size = 1 } = $props()</script>`,
  )
  expect(() => extract_prop_docs([`${dir}/Plain.svelte`])).toThrow(
    `prop-docs: invalid ${dir}/tsconfig.json`,
  )
})

const plugin_hooks = () => {
  const { configResolved, resolveId, load, hotUpdate } = prop_docs_plugin({
    shared_css: `src/app.css`,
  })
  assert(
    typeof configResolved === `function` &&
      typeof resolveId === `function` &&
      typeof load === `function` &&
      typeof hotUpdate === `function`,
  )
  void configResolved.call({} as never, { root } as never)
  const load_module = (id: string) => load.call({} as never, id, {} as never)
  return {
    resolve_id: (id: string) => resolveId.call({} as never, id, undefined, {} as never),
    load: load_module,
    load_plot: (): ComponentDoc => {
      const code = load_module(`\0virtual:prop-docs/Plot`)
      assert(typeof code === `string`, `Plot docs are not a module source`)
      return JSON.parse(code.replace(/^export default /, ``)) as ComponentDoc
    },
    hot_update: (graph: object, options: object) =>
      hotUpdate.call({ environment: { moduleGraph: graph } } as never, options as never),
  }
}

// A page fetches only its own components' docs: the index holds one lazy loader per component
// (no extraction needed), each per-component module that component's docs alone
test(`virtual:prop-docs splits into a loader index and per-component modules`, () => {
  const { resolve_id, load, load_plot } = plugin_hooks()
  expect(
    [`virtual:prop-docs`, `virtual:prop-docs/Plot`, `virtual:other`].map(resolve_id),
  ).toEqual([`\0virtual:prop-docs`, `\0virtual:prop-docs/Plot`, null])
  // components without $props() get no loader
  expect(load(`\0virtual:prop-docs`)).toBe(
    `export default {"Child": () => import("virtual:prop-docs/Child"),"Plot": () => import("virtual:prop-docs/Plot")}`,
  )
  expect(load_plot()).toEqual(docs.Plot)
  expect(() => load(`\0virtual:prop-docs/NoProps`)).toThrow(
    `No component named NoProps in src/lib has $props()`,
  )
  expect(load(`/src/other.ts`)).toBeNull()
})

// Dev server: an edit drops the extraction and invalidates the loaded docs modules, without an
// HMR update that would bubble through the index and remount whatever imports it. Only a
// created or deleted component updates the index.
test.each([
  [`src/lib/Plot.svelte`, `update`, true, false],
  [`src/lib/types.ts`, `update`, true, false],
  [`src/lib/New.svelte`, `create`, true, true],
  [`src/lib/app.css`, `update`, false, false],
  [`src/app.css`, `update`, true, false], // the shared_css stylesheet
  [`src/routes/+page.svelte`, `update`, false, false],
])(
  `hotUpdate for %s (%s) invalidates: %s, updates the index: %s`,
  (path, type, invalidates, updates_index) => {
    const { hot_update } = plugin_hooks()
    // the loader index and one component's docs are loaded, beside an unrelated module
    const index_module = { id: `\0virtual:prop-docs` }
    const docs_module = { id: `\0virtual:prop-docs/Plot` }
    const edited_module = { id: `${root}/${path}` }
    const id_to_module = new Map(
      [index_module, docs_module, { id: `${root}/src/routes/+page.svelte` }].map(
        (module) => [module.id, module],
      ),
    )
    const invalidateModule = vi.fn()
    const result = hot_update(
      { idToModuleMap: id_to_module, invalidateModule },
      { type, file: edited_module.id, modules: [edited_module] },
    )
    expect(result).toEqual(updates_index ? [edited_module, index_module] : undefined)
    expect(invalidateModule.mock.calls).toEqual(
      invalidates ? [[index_module], [docs_module]] : [],
    )
  },
)

test(`an edit re-extracts the docs on the next load`, () => {
  const { load_plot, hot_update } = plugin_hooks()
  const description = () =>
    load_plot().props.find(({ name }) => name === `label`)?.description
  expect(description()).toBe(`Label text (supports HTML)`)
  const file = `${root}/src/lib/Plot.svelte`
  const source = fixtures[`src/lib/Plot.svelte`]
  onTestFinished(() => writeFileSync(file, source))
  writeFileSync(file, source.replace(`label text (supports HTML)`, `new label`))
  void hot_update(
    { idToModuleMap: new Map(), invalidateModule: vi.fn() },
    { type: `update`, file, modules: [] },
  )
  expect(description()).toBe(`New label`)
})

test.each([
  [`label text`, `Label text`],
  [`x_axis config`, `x_axis config`], // an identifier keeps its case
  [`on_click(event) fires`, `on_click(event) fires`],
  [`null uses element colors`, `null uses element colors`], // a JS literal too
  [`e.g. a list`, `e.g. a list`],
  [`Already capitalized`, `Already capitalized`],
  [`λ_qν values`, `λ_qν values`],
])(`sentence_case(%j) is %j`, (text, expected) => {
  expect(sentence_case(text)).toBe(expected)
})

// real tag names, never the interface stem lowercased (`<ulist>`, `<anchor>`)
test.each([
  [`HTMLAttributes<HTMLDivElement>`, `<div>`],
  [`BaseProps & HTMLAttributes<HTMLUListElement>`, `<ul>`],
  [`HTMLAttributes<HTMLAnchorElement>`, `<a>`],
  [`HTMLAttributes<HTMLOListElement>`, `<ol>`],
  [`HTMLAttributes<HTMLDListElement>`, `<dl>`],
  [`HTMLAttributes<HTMLParagraphElement>`, `<p>`],
  [`HTMLAttributes<HTMLImageElement>`, `<img>`],
  [`HTMLAttributes<HTMLTextAreaElement>`, `<textarea>`],
  [`HTMLAttributes<HTMLFieldSetElement>`, `<fieldset>`],
  [`HTMLAttributes<HTMLHeadingElement>`, `<h1> to <h6>`],
  [`HTMLAttributes<HTMLTableCellElement>`, `<td> or <th>`],
  [`HTMLAttributes<HTMLElement>`, `HTML`], // no single tag
  [`SVGAttributes<SVGSVGElement>`, `<svg>`],
  [`SVGAttributes<SVGLinearGradientElement>`, `<linearGradient>`],
  [`SVGAttributes<SVGFEGaussianBlurElement>`, `<feGaussianBlur>`],
  [`SVGAttributes<SVGTSpanElement>`, `<tspan>`],
  [`SVGAttributes<SVGElement>`, `SVG`],
  // abstract interfaces several tags share
  ...[
    `Animation`,
    `ComponentTransferFunction`,
    `Geometry`,
    `Gradient`,
    `Graphics`,
    `TextContent`,
    `TextPositioning`,
  ].map((stem): [string, string] => [`SVGAttributes<SVG${stem}Element>`, `SVG`]),
  [`SVGAttributes<SVGTextPathElement>`, `<textPath>`], // concrete despite the Text prefix
  [`HTMLAttributes<E>`, undefined], // a type parameter names no element
])(`attributes_element(%j) is %j`, (type_text, expected) => {
  expect(attributes_element(type_text)).toBe(expected)
})
