// Shared Playwright helpers (no `.test.` suffix, so the runner never collects this file)
import { expect, type Locator, type Page } from '@playwright/test'
import { readdirSync } from 'node:fs'
import process from 'node:process'

export type Point = { x: number; y: number }

// Wait for the marker the root layout sets on mount before interacting with a docs page:
// networkidle idles half a second per page, and on a loaded runner still precedes hydration
export const hydrated = (page: Page) =>
  page.locator(`html[data-hydrated]`).waitFor({ state: `attached` })

export const goto = async (page: Page, url: string) => {
  const response = await page.goto(url)
  await hydrated(page)
  return response
}

export const reload = async (page: Page) => {
  await page.reload()
  await hydrated(page)
}

export const box_of = async (locator: Locator) => {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`Missing layout box for ${locator}`)
  return box
}

// all matches measured in one frame, so scrolling cannot skew their relative positions
export const boxes_of = (locator: Locator) =>
  locator.evaluateAll((elements) =>
    elements.map(
      (element) => element.getBoundingClientRect().toJSON() as Omit<DOMRect, `toJSON`>,
    ),
  )

export const center_of = async (locator: Locator): Promise<Point> => {
  const { x, y, width, height } = await box_of(locator)
  return { x: x + width / 2, y: y + height / 2 }
}

// Safari on macOS skips links on Tab, and includes them with Option held
export const tab_to_link = async (page: Page, link: Locator) => {
  const webkit = page.context().browser()?.browserType().name() === `webkit`
  await page.keyboard.press(webkit && process.platform === `darwin` ? `Alt+Tab` : `Tab`)
  await expect(link).toBeFocused()
}

export const mouse_drag = async (
  page: Page,
  from: Point,
  [dx, dy]: readonly number[],
  steps = 1,
) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps })
  await page.mouse.up()
}

// Playwright's touchscreen only taps, so a touch drag goes through CDP (Chromium only)
export const touch_drag = async (
  page: Page,
  from: Point,
  [dx, dy]: readonly number[],
) => {
  const cdp = await page.context().newCDPSession(page)
  for (const [type, point] of [
    [`touchStart`, from],
    [`touchMove`, { x: from.x + dx, y: from.y + dy }],
    [`touchEnd`, null],
  ] as const) {
    await cdp.send(`Input.dispatchTouchEvent`, {
      type,
      touchPoints: point ? [point] : [],
    })
  }
}

// every docs and demo page; route groups like `(demos)` drop out of the URL
export const demo_routes = () =>
  readdirSync(`src/routes`, { recursive: true, encoding: `utf8` })
    .filter((path) => /\+page\.(?:md|svelte)$/u.test(path))
    .map((path) => {
      const folders = path.split(/[\\/]/u).slice(0, -1)
      return `/${folders.filter((part) => !part.startsWith(`(`)).join(`/`)}`
    })

// A src/lib module as a script setting `globalThis[name]`, rather than imported from a route,
// so dev and preview runs match. Vite's build sets NODE_ENV=production for the whole worker,
// which would make a later dev server here (Markdown.test.ts) compile without HMR: restore it.
export const bundle_module = async (path: string, name: string): Promise<string> => {
  const { build } = await import(`vite`) // only three test files pay for loading Vite
  const node_env = process.env.NODE_ENV
  const result = await build({
    configFile: false,
    logLevel: `silent`,
    build: {
      write: false,
      minify: false,
      lib: { entry: `${process.cwd()}/src/lib/${path}`, formats: [`iife`], name },
    },
  }).finally(() => {
    if (node_env === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = node_env
  })
  const [bundle] = Array.isArray(result) ? result : [result]
  if (!bundle || !(`output` in bundle)) throw new Error(`expected one bundle`)
  return bundle.output[0].code
}
