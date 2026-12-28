import { expect, test, type Page } from '@playwright/test'
import { audit_a11y, type A11yRule } from '../../src/lib/a11y.ts'
import { default_highlighter } from '../../src/lib/highlight/default-highlighter.ts'
import { demo_routes, goto } from './helpers.ts'

// independent page loads, so spread them over all workers instead of one per file
test.describe.configure({ mode: `parallel` })

const missing_syntax_colors = async (page: Page): Promise<string[]> => {
  const uncolored = await page.locator(`pre > code`).evaluateAll((blocks) =>
    blocks.flatMap((code) => {
      const source = code.textContent ?? ``
      if (!source.trim()) return []
      const color = getComputedStyle(code).color
      const colored = [...code.querySelectorAll(`[class^="pl-"]`)].some(
        (token) => getComputedStyle(token).color !== color,
      )
      const language = code.parentElement?.className.match(
        /(?:^|\s)(?:highlight|language)-(?<language>\S+)/u,
      )?.groups?.language
      return colored ? [] : [{ source, language }]
    }),
  )
  const grammar = await default_highlighter.ready()
  const failures: string[] = []
  for (const { source, language } of uncolored) {
    // Any grammar can leave code unclassified. Missing language metadata or an unknown
    // grammar must still fail, as must tokens whose CSS failed to load.
    if (
      !language ||
      !grammar.flagToScope(language) ||
      (await default_highlighter.highlight(source, language)).includes(`<span class="pl-`)
    ) {
      failures.push(source.slice(0, 100))
    }
  }
  return failures
}

test(`distinguishes unclassified code from missing syntax markup and colors`, async ({
  page,
}) => {
  const source = `const value = 1`
  const styles = `code { color: black } [class^="pl-"] { color: red }`
  const blocks = await Promise.all([
    default_highlighter.highlight_block(`git push origin main`, `sh`),
    default_highlighter.highlight_block(`git push origin main`, `bash`),
    default_highlighter.highlight_block(`hello`, `html`),
    default_highlighter.highlight_block(source, `ts`),
  ])
  // FileDetails uses language-*; Markdown's generated blocks use highlight-*.
  blocks[1] = blocks[1].replace(`highlight-bash`, `language-bash`)
  await page.setContent(`<style>${styles}</style>${blocks.join(``)}`)
  expect(await missing_syntax_colors(page)).toEqual([])

  await page.addStyleTag({ content: `code, code [class] { color: black }` })
  expect(await missing_syntax_colors(page)).toEqual([source])
  for (const class_name of [`highlight-ts`, `highlight-unknown`, ``]) {
    await page.setContent(
      `<style>${styles}</style><pre class="${class_name}"><code>${source}</code></pre>`,
    )
    expect(await missing_syntax_colors(page), `Missing markup: ${class_name}`).toEqual([
      source,
    ])
  }
})

// What every page owes, in one load each; soft checks report all that a page breaks
for (const route of demo_routes()) {
  test(`${route} is accessible, has one main landmark and colors its code`, async ({
    page,
  }) => {
    let [loading, quiet] = [0, 0]
    page.on(`request`, () => {
      loading++
      quiet = -1 // so the interval it starts in doesn't count
    })
    for (const done of [`requestfinished`, `requestfailed`] as const)
      page.on(done as `requestfinished`, () => loading--)
    const response = await goto(page, route)
    expect(response?.ok(), `${route} responds`).toBe(true)
    // audit lazily loaded content too, without networkidle's half second on pages with none
    while (quiet < 3) {
      await page.waitForTimeout(30)
      quiet = loading > 0 ? 0 : quiet + 1
    }
    expect.soft(await page.evaluate(audit_a11y)).toEqual([])
    // the docs styles and heading selectors scope to it, so a second or missing one breaks both
    await expect.soft(page.locator(`main`)).toHaveCount(1)
    await expect
      .poll(() => missing_syntax_colors(page), {
        message: `Unhighlighted code on ${route}`,
        timeout: 15_000,
      })
      .toEqual([])
  })
}

test.describe(`touch`, () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 800 } })

  const visual_rules = (page: Page, ignore: string, ...rules: A11yRule[]) =>
    page.evaluate(audit_a11y, { ignore, rules })
  // inside a finger-sized target that does the same: a JSON row for its key and value,
  // MultiSelect's box for its input, squeezed to a sliver after full rows of chips
  const NESTED_TARGETS = `.json-node, ul.selected > input`

  test(`visual rules measure hit areas, field fonts and painted contrast`, async ({
    page,
  }) => {
    await page.setContent(`
      <style>
        body { background: white; padding: 40px }
        button, input { all: unset; display: block; margin: 40px }
        .tiny { width: 10px; height: 10px }
        .grown { position: relative }
        .grown::before { content: ''; position: absolute; inset: -7px }
      </style>
      <button class="tiny" aria-label="alone"></button>
      <button id="small" class="tiny" aria-label="small"></button>
      <button style="height: 30px; margin-top: -36px">close by</button>
      <button class="tiny grown" aria-label="grown"></button>
      <button style="height: 30px; margin-top: -36px">close by</button>
      <button class="tiny" disabled aria-label="off"></button>
      <label style="display: block; padding: 20px">Pick <input type="checkbox" class="tiny"></label>
      <label><button class="tiny" aria-label="labelled"></button><output>result</output></label>
      <p>An <a href="#x" style="font-size: 10px">inline link</a></p>
      <input id="zooms" style="font-size: 15px; height: 30px" aria-label="zooms">
      <input style="font-size: 16px; height: 30px" aria-label="fits">
      <p id="gray" style="color: #888">gray</p>
      <p style="color: #888; font-size: 24px">large gray</p>
      <p id="faded" style="opacity: 0.5"><span id="child">faded parent</span></p>
      <p style="background: black"><span style="color: #888">on black</span></p>
      <p style="background: linear-gradient(red, blue)"><span style="color: #888">image</span></p>
      <p style="color: #888; text-shadow: 0 0 2px black">outlined</p>
      <div style="filter: contrast(2)"><p style="color: #888; background: #fff">filtered</p></div>
      <div style="opacity: 0"><p style="color: #888">invisible</p><button class="tiny" aria-label="x"></button></div>
      <div style="background: oklch(0 0 0)"><p id="wash" style="background: rgb(255 255 255 / 0.5); color: #888">wash</p></div>`)
    const issues = await visual_rules(
      page,
      `.none`,
      `target-size`,
      `field-font`,
      `contrast`,
    )
    expect(issues.map(({ rule, selector }) => [rule, selector])).toEqual([
      [`target-size`, `#small`],
      [`field-font`, `#zooms`],
      [`contrast`, `#gray`],
      [`contrast`, `#child`],
      [`contrast`, `#wash`],
    ])
    expect(issues[2].message).toBe(`text contrast is 3.54:1, below 4.5:1`)
    // they need layout and paint, so only a caller naming them gets them
    const default_rules = (await page.evaluate(audit_a11y)).map(({ rule }) => rule)
    expect(default_rules).toEqual([`document`, `document`])
  })

  for (const route of demo_routes()) {
    test(`${route} suits fingers and has readable text in both color schemes`, async ({
      page,
    }) => {
      test.slow() // /icons has hundreds of controls to scroll to and measure
      await page.emulateMedia({ colorScheme: `light`, reducedMotion: `reduce` })
      await goto(page, route)
      // no fades between colors, during which neither scheme shows
      await page.addStyleTag({
        content: `*, ::before, ::after { transition: none !important }`,
      })
      // polled: text fades in and scripts pick some colors
      const contrast = () => visual_rules(page, `.disabled`, `contrast`)
      await expect.soft.poll(contrast, `light`).toEqual([])
      expect
        .soft(await visual_rules(page, NESTED_TARGETS, `target-size`, `field-font`))
        .toEqual([])
      // other systems' fonts are wider, which shrinks and wraps controls
      const wide = await page.addStyleTag({
        content: `* { letter-spacing: 0.06em !important }`,
      })
      expect
        .soft(await visual_rules(page, NESTED_TARGETS, `target-size`), `wide font`)
        .toEqual([])
      await wide.evaluate((style: HTMLStyleElement) => style.remove())
      await page.emulateMedia({ colorScheme: `dark` })
      // else the first look still sees the light theme, and passes
      await page.waitForFunction(
        () => getComputedStyle(document.documentElement).colorScheme === `dark`,
      )
      await expect.soft.poll(contrast, `dark`).toEqual([])
    })
  }
})

// Overlays render most of their markup only once open, so audit each in its open state too:
// one action apiece keeps this cheap
const click = (selector: string) => (page: Page) => page.locator(selector).first().click()
const open_states: [string, string, (page: Page) => Promise<unknown>][] = [
  [`/ui`, `listbox`, click(`#foods input[autocomplete]`)],
  [`/dialogs`, `confirm dialog`, click(`button:has-text("Ask both at once")`)],
  [`/popover`, `popover`, click(`#popover-basic button:has-text("Open popover")`)],
  [`/popover`, `action menu`, click(`#action-menu-basic button:has-text("Edit")`)],
  [`/command-menu`, `command menu`, (page) => page.keyboard.press(`Control+n`)],
  [`/draggable-pane`, `pane`, click(`button.pane-toggle`)],
  [
    `/attachments/tooltip`,
    `tooltip`,
    (page) => page.hover(`button:has-text("Hover me")`),
  ],
]
const OPEN_SURFACE = `dialog[open], [role="dialog"], [role="listbox"], [role="menu"], [role="tooltip"]`

for (const [route, label, open] of open_states) {
  test(`${route} passes the accessibility audit with its ${label} open`, async ({
    page,
  }) => {
    await goto(page, route)
    await open(page)
    await page.locator(OPEN_SURFACE).filter({ visible: true }).first().waitFor()
    expect(await page.evaluate(audit_a11y)).toEqual([])
  })
}
