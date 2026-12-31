import { parse_color_literal } from '#lib/attachments/contrast-color.ts'
import { load_tooltips } from '#lib/attachments/tooltip.ts'
import type * as Tokens from '#lib/code-editor/tokens.ts'
import Heading from '#lib/Heading.svelte'
import { patch_happy_dom } from '#lib/testing.svelte.ts'
import NodeUtility from 'happy-dom/lib/nodes/node/NodeUtility.js'
import { mount, unmount } from 'svelte'
import { afterAll, beforeAll, beforeEach, vi } from 'vite-plus/test'
import { install_fake_resize_observer, reset_app } from './index.ts'

// Every module mock lives here (see ./index for why and for the state that steers them)
vi.mock(`$app/navigation`, () => ({ afterNavigate: () => {}, goto: async () => {} }))
vi.mock(`$app/paths`, async () => (await import(`./index`)).app_paths)
vi.mock(`$app/state`, async () => ({ page: (await import(`./index`)).app.page }))
vi.mock(`#lib/internal/key-selector.svelte.ts`, async (import_original) =>
  (await import(`./index`)).count_key_reads(await import_original()),
)
vi.mock(`#lib/code-editor/tokens.ts`, async (import_original) => {
  const actual = await import_original<typeof Tokens>()
  const { token_renders } = await import(`./index`)
  return {
    ...actual,
    render_tokens: (...args: Parameters<typeof actual.render_tokens>) => {
      token_renders.count++
      return actual.render_tokens(...args)
    },
  }
})

patch_happy_dom(NodeUtility)

// happy-dom's ResizeObserver never fires; tests fire the fake by hand
install_fake_resize_observer()

// happy-dom paints nothing, so the color probe's canvas (paint_color) gets a fake that reads
// hex/rgb()/hsl() like the module and these colors as Chrome and WebKit paint them. Like a real
// canvas it ignores colors it doesn't know. Assigned, not spied: beforeEach restores spies.
const PAINTED = new Map<string, number[]>([
  [`navy`, [0, 0, 128, 255]],
  [`gold`, [255, 215, 0, 255]],
  [`red`, [255, 0, 0, 255]],
  [`blue`, [0, 0, 255, 255]],
  [`oklch(0 0 0)`, [0, 0, 0, 255]],
  [`oklch(1 0 0)`, [255, 255, 255, 255]],
  [`color(srgb 1 0 0 / 0.5)`, [255, 0, 0, 128]],
])
const paint = (color: string): number[] | undefined => {
  const rgba = parse_color_literal(color)
  return rgba
    ? rgba.map((part, idx) => Math.round(idx < 3 ? part : part * 255))
    : PAINTED.get(color)
}
OffscreenCanvas.prototype.getContext = function get_fake_context() {
  let [fill_style, pixel] = [`#000`, [0, 0, 0, 0]]
  return {
    get fillStyle() {
      return fill_style
    },
    set fillStyle(color: string) {
      if (paint(color)) fill_style = color
    },
    clearRect: () => (pixel = [0, 0, 0, 0]),
    fillRect: () => (pixel = paint(fill_style) ?? pixel),
    getImageData: () => ({ data: pixel }),
  }
} as unknown as OffscreenCanvas[`getContext`]

// so tests can hover and see a tooltip synchronously; tooltip.test.ts covers the first load
beforeAll(load_tooltips)

// Node's localStorage shadows happy-dom's implementation and warns when read.
Object.defineProperty(globalThis, `localStorage`, {
  configurable: true,
  writable: true,
  value: window.localStorage,
})

beforeEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers() // tests opting into fake timers need no restore of their own
  document.body.innerHTML = ``
  localStorage.clear()
  reset_app()
})

// Test files share one window, so a file's global stubs and whatever it patches onto the
// element prototypes (layout getters happy-dom lacks, say) are undone when it finishes
const prototypes = [Element.prototype, HTMLElement.prototype]
const natives = prototypes.map((proto) => Object.getOwnPropertyDescriptors(proto))
afterAll(() => {
  vi.restoreAllMocks() // else the next file's restore would reinstate a patched prototype
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  // A <svelte:element> child that throws while rendering (what "rejects invalid props"
  // tests provoke) leaves Svelte's `animate:` effect override set, crashing the next
  // `animate:` in the shared runtime. Rendering any <svelte:element> cleanly clears it.
  void unmount(
    mount(Heading, { target: document.createElement(`div`), props: { id: `x` } }),
  )
  for (const [idx, proto] of prototypes.entries()) {
    for (const key of Reflect.ownKeys(proto))
      if (!Object.hasOwn(natives[idx], key)) Reflect.deleteProperty(proto, key)
    Object.defineProperties(proto, natives[idx])
  }
})
