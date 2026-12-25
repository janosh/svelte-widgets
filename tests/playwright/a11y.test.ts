import { expect, test, type Page } from '@playwright/test'
import { audit_a11y } from '../../src/lib/a11y'
import { default_highlighter } from '../../src/lib/highlight/default-highlighter'
import { demo_routes, goto } from './helpers'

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
