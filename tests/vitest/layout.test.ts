import { bugs, repository } from '#root/package.json'
import ErrorPage from '#root/src/routes/+error.svelte'
import Layout from '#root/src/routes/+layout.svelte'
import DemosLayout from '#root/src/routes/(demos)/+layout.svelte'
import { demo_pages } from '#root/src/routes/(demos)/index.ts'
import { page_components } from '#site/component-props.ts'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { tick } from 'svelte'
import loaders from 'virtual:prop-docs'
import { expect, test } from 'vite-plus/test'
import { app, doc_query, fire_input, press_key, render } from './index.ts'

const render_layout = (route_id: string | null, pathname: string) => {
  app.page.route.id = route_id
  app.page.url = new URL(`https://x.co${pathname}`)
  render(Layout, {})
}

test.each([
  [`/`, `/`, `src/routes/+page.svelte`],
  // Changelog content comes from the repo root, not its wrapper component.
  [`/changelog`, `/changelog`, `changelog.md`],
  [
    `/(demos)/(inputs)/(multiselect)/multiselect`,
    `/multiselect`,
    `src/routes/(demos)/(inputs)/(multiselect)/multiselect/+page.md`,
  ],
  // A 404 has no route id, so it must not fall into the landing-page entry.
  [null, `/no-such-page`, `src/routes`],
])(`footer edit link for route %s points at %s`, (route_id, pathname, source) => {
  render_layout(route_id, pathname)
  expect(doc_query(`footer a[href*="/blob/-/"]`).getAttribute(`href`)).toBe(
    `${repository}/blob/-/${source}`,
  )
})

test(`command search includes custom demo labels`, async () => {
  render_layout(`/`, `/`)
  press_key(window, `k`, { metaKey: true })
  await tick()
  const input = doc_query<HTMLInputElement>(`input[aria-label="Site search"]`)
  await fire_input(input, `diffview`, `input`)

  const labels = Array.from(document.querySelectorAll(`li[role="option"]`), (option) =>
    option.textContent?.trim(),
  )
  expect(labels).toContain(`CodeEditor / DiffView`)
})

test(`error page links issues to the bug tracker and home to the site root`, () => {
  Object.assign(app.page, {
    route: { id: null },
    url: new URL(`https://x.co/deeply/nested/missing`),
    status: 500,
    error: new Error(`boom`),
  })
  render(ErrorPage, {})
  expect(doc_query(`h1`).textContent).toContain(`boom`)
  expect(doc_query(`a[target="_blank"]`).getAttribute(`href`)).toBe(bugs)
  // a relative "." would resolve to /deeply/nested/ instead of the landing page
  expect(doc_query(`a:has(img)`).getAttribute(`href`)).toBe(`/`)
})

// components without props (ThemeScript) have no prop docs, so no table
test(`every exported component with props has a props table on a demo page`, () => {
  const lib = resolve(import.meta.dirname, `../../src/lib`)
  const exported = readdirSync(lib, { recursive: true, encoding: `utf8` })
    .filter((file) => /(?:^|\/)index\.ts$/u.test(file))
    .flatMap((file) =>
      Array.from(
        readFileSync(resolve(lib, file), `utf8`).matchAll(
          /(?<=default as )\w+(?= \} from '\.\/[\w/-]+\.svelte')/gu,
        ),
        ([name]) => name,
      ),
    )
    .filter((name) => name in loaders)
  expect(exported.length).toBeGreaterThan(70)
  const documented = new Set(Object.values(page_components).flat())
  expect(exported.filter((name) => !documented.has(name))).toEqual([])
  expect(
    Object.keys(page_components).filter((route) => !demo_pages.includes(route)),
  ).toEqual([])
})

test.each([
  [`/extras`, [`Toggle`, `ThemeToggle`, `LazyMount`, `PropsTable`]],
  [`/workbench`, [`Progress`, `GlassChip`]],
  [`/multiselect`, [`MultiSelect`]],
])(`demo layout on %s lists props tables of %j`, (pathname, names) => {
  app.page.url = new URL(`https://x.co${pathname}`)
  render(DemosLayout, {})
  const summaries = Array.from(
    document.querySelectorAll(`section[aria-labelledby="component-props"] summary`),
    (summary) => summary.textContent,
  )
  expect(summaries).toEqual(page_components[pathname].map((name) => `Props of ${name}`))
  for (const name of names) expect(summaries).toContain(`Props of ${name}`)
})

test(`demo layout lists no props tables on a page naming no component`, () => {
  app.page.url = new URL(`https://x.co/attachments/hotkey`)
  render(DemosLayout, {})
  expect(document.querySelector(`#component-props`)).toBeNull()
})
