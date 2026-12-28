import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vite-plus/test'
import { mermaid_diagrams, render_mermaid } from '#lib/markdown/mermaid.ts'
import { create_element, next_task } from './index.ts'

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn<(config: Record<string, unknown>) => void>(),
  render:
    vi.fn<
      (id: string, source: string) => Promise<{ svg: string; bindFunctions?: () => void }>
    >(),
}))
vi.mock(`mermaid`, () => ({ default: mermaid }))

let theme = `default`
const diagram = (source: string, parent: HTMLElement = document.body) => {
  const block = document.createElement(`pre`)
  block.className = `mermaid`
  block.textContent = source
  parent.append(block)
  return block
}
// an element in parent with the attachment on; tests read its rendered diagram's svg
const attach_diagrams = (
  parent: HTMLElement,
  source?: string,
  config?: Parameters<typeof mermaid_diagrams>[0],
) => {
  const container = document.createElement(`div`)
  if (source) diagram(source, container)
  parent.append(container)
  const detach = mermaid_diagrams(config)(container)
  assert(typeof detach === `function`)
  onTestFinished(detach)
  return { container, detach, svg_data: () => container.querySelector(`svg`)?.dataset }
}
// Let observer callbacks queue their renders, then wait for the queue: rendering an empty
// element resolves after all earlier renders without rendering anything itself
const settle = async () => {
  await next_task()
  await render_mermaid(document.createElement(`div`))
}

beforeEach(() => {
  mermaid.initialize.mockImplementation((config) => {
    theme = String(config.theme)
  })
  mermaid.render.mockImplementation(async (_id, source) => ({
    svg: `<svg data-source="${source}" data-theme="${theme}"></svg>`,
  }))
})
afterEach(() => {
  document.body.replaceChildren()
  delete document.documentElement.dataset.theme
  document.documentElement.style.colorScheme = ``
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe(`render_mermaid`, () => {
  // the resolved color-scheme decides, so a custom `black` theme still gets dark diagrams;
  // a scheme allowing both (or none) follows the OS
  test.each([
    [`light`, `light`, false, `default`],
    [`dark`, `dark`, false, `dark`],
    [`black`, `dark`, false, `dark`],
    [undefined, `light`, true, `default`], // an explicit light scheme beats a dark OS
    [undefined, `light dark`, true, `dark`],
    [undefined, ``, false, `default`],
  ])(
    `data-theme=%s, color-scheme=%s, OS dark=%s renders with the %s Mermaid theme`,
    async (data_theme, scheme, os_dark, expected) => {
      if (data_theme) document.documentElement.dataset.theme = data_theme
      document.documentElement.style.colorScheme = scheme
      vi.stubGlobal(`matchMedia`, () => ({ matches: os_dark }))
      const block = diagram(`graph TD\n  A --> B`)
      await render_mermaid(block)
      expect(mermaid.initialize).toHaveBeenCalledWith(
        expect.objectContaining({ theme: expected, startOnLoad: false }),
      )
      expect(mermaid.render).toHaveBeenCalledWith(
        expect.stringMatching(/^widgets-mermaid-\d+$/u),
        `graph TD\n  A --> B`,
      )
      expect(block.querySelector(`svg`)?.dataset).toMatchObject({
        source: `graph TD\n  A --> B`,
        theme: expected,
      })
      expect(block.dataset.mermaidTheme).toBe(expected)
    },
  )

  test(`an explicit config theme overrides the page scheme and config stays per call`, async () => {
    document.documentElement.dataset.theme = `dark`
    document.documentElement.style.colorScheme = `dark`
    const [themed, plain] = [diagram(`graph LR`), diagram(`graph TD`)]
    await render_mermaid(themed, { theme: `forest`, flowchart: { curve: `basis` } })
    expect(mermaid.initialize).toHaveBeenLastCalledWith({
      theme: `forest`,
      flowchart: { curve: `basis` },
      startOnLoad: false,
    })
    await render_mermaid(plain)
    expect(mermaid.initialize).toHaveBeenLastCalledWith({
      theme: `dark`,
      startOnLoad: false,
    })
  })

  // Mermaid names its image only from an accTitle, which a label must not override
  test.each([
    [`role="img" aria-roledescription="flowchart"`, `flowchart diagram`],
    [`role="img" aria-roledescription="flowchart" aria-labelledby="t"`, null],
    [`role="img" aria-label="Pipeline"`, `Pipeline`],
  ])(`<svg %s> gets aria-label %s`, async (attrs, label) => {
    mermaid.render.mockResolvedValueOnce({ svg: `<svg ${attrs}></svg>` })
    const block = diagram(`graph LR`)
    await render_mermaid(block)
    expect(block.querySelector(`svg`)?.getAttribute(`aria-label`)).toBe(label)
  })

  test(`skips blocks already rendered with the current theme and detached blocks`, async () => {
    diagram(`graph TD`)
    await render_mermaid(document.body)
    await render_mermaid(document.body)
    await render_mermaid(diagram(`graph LR`, document.createElement(`div`)))
    expect(mermaid.render).toHaveBeenCalledTimes(1)
  })

  test(`a failing diagram keeps its source, records the error and logs it`, async () => {
    const error = vi.spyOn(console, `error`).mockImplementation(() => undefined)
    onTestFinished(() => error.mockRestore())
    mermaid.render.mockRejectedValueOnce(new Error(`Parse error on line 1`))
    const [broken, valid] = [diagram(`graph <<`), diagram(`graph TD`)]
    await render_mermaid(document.body)
    expect(broken.textContent).toBe(`graph <<`)
    expect(broken.dataset.mermaidError).toBe(`Parse error on line 1`)
    expect(error).toHaveBeenCalledWith(
      `Mermaid diagram failed to render: Parse error on line 1`,
      expect.objectContaining({ source: `graph <<` }),
    )
    // one broken diagram does not stop the rest
    expect(valid.querySelector(`svg`)).not.toBeNull()
  })

  test(`a failed run rejects for its caller without wedging later renders`, async () => {
    mermaid.initialize.mockImplementationOnce(() => {
      throw new Error(`chunk failed to load`)
    })
    const first = diagram(`graph LR`)
    await expect(render_mermaid(first)).rejects.toThrow(`chunk failed to load`)
    expect(first.querySelector(`svg`)).toBeNull()
    const second = diagram(`graph TD`)
    await render_mermaid(document.body)
    expect(first.querySelector(`svg`)).not.toBeNull()
    expect(second.querySelector(`svg`)).not.toBeNull()
  })
})

describe(`mermaid_diagrams attachment`, () => {
  test(`re-renders from the authored source when the page scheme changes`, async () => {
    const flowchart = { curve: `basis` }
    const source = `graph TD\n  A --> B`
    const { detach, svg_data } = attach_diagrams(document.body, source, { flowchart })
    await settle()
    expect(svg_data()?.theme).toBe(`default`)
    document.documentElement.style.colorScheme = `dark` // as apply_theme_mode sets it
    await settle()
    expect(svg_data()).toMatchObject({ theme: `dark`, source })
    expect(mermaid.render).toHaveBeenCalledTimes(2)
    expect(mermaid.initialize).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: `dark`, flowchart }),
    )
    detach()
    document.documentElement.style.colorScheme = `light`
    await next_task()
    expect(mermaid.render).toHaveBeenCalledTimes(2) // detached, so no re-render
  })

  // a panel declaring its own scheme beats the page root's, and flipping it re-renders
  test(`follows the color-scheme of a panel around the container`, async () => {
    document.documentElement.style.colorScheme = `light`
    const panel = create_element(`section`, { colorScheme: `dark` })
    const { svg_data } = attach_diagrams(panel, `graph LR`)
    await settle()
    expect(svg_data()?.theme).toBe(`dark`)
    panel.style.colorScheme = `light`
    await settle()
    expect(svg_data()?.theme).toBe(`default`)
  })

  test(`renders diagrams added to the container later`, async () => {
    const { container } = attach_diagrams(document.body)
    await settle()
    expect(mermaid.render).not.toHaveBeenCalled()
    container.innerHTML = `<p>Intro</p><pre class="mermaid">graph LR</pre>`
    await settle()
    expect(container.querySelector(`pre.mermaid svg`)).not.toBeNull()
    expect(mermaid.render).toHaveBeenCalledTimes(1)
  })
})
