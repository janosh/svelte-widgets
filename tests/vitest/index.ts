import type { MultiSelectProps } from '#lib'
import type { create_key_selector as KeySelector } from '#lib/internal/key-selector.svelte.ts'
import { createRawSnippet, flushSync, mount, tick, unmount, type Component } from 'svelte'
import { assert, onTestFinished, vi } from 'vite-plus/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'

export const create_element = (
  tag = `div`,
  styles: Partial<CSSStyleDeclaration> = {},
): HTMLElement => {
  const element = document.createElement(tag)
  Object.assign(element.style, styles)
  document.body.append(element)
  return element
}

// Generic return type keeps call sites concise for DOM-specific assertions.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export function doc_query<T extends Element = HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector)
  assert(node !== null, `No element found for selector: ${selector}`)
  return node
}

// Clicks an element (or the first match of a selector), then flushes the resulting update
export async function click(target: Element | string | null | undefined): Promise<void> {
  const element = typeof target === `string` ? doc_query(target) : target
  assert(
    element instanceof HTMLElement,
    `click target is not an HTMLElement: ${element?.nodeName}`,
  )
  element.click()
  await tick()
}

// Shadows a prototype getter with an own value property; returns the undo callers must
// register for teardown so a failed assertion cannot leak the stub. Restores the original
// descriptor rather than deleting, since `globalThis.innerWidth` and friends are own
// properties that later tests would otherwise read as `undefined`.
export const stub_prop = (target: object, prop: string, value: unknown) => {
  const original = Object.getOwnPropertyDescriptor(target, prop)
  Object.defineProperty(target, prop, { value, configurable: true })
  return () => {
    if (original) Object.defineProperty(target, prop, original)
    else Reflect.deleteProperty(target, prop)
  }
}

// happy-dom skips layout, so mock getBoundingClientRect plus the read-only offset*
// properties (hence defineProperty).
export const mock_rect = (
  element: HTMLElement,
  rect: { left: number; top: number; width?: number; height?: number },
) => {
  const { left, top, width = 100, height = 50 } = rect
  element.getBoundingClientRect = vi.fn(() => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }))
  const offsets = {
    offsetLeft: left,
    offsetTop: top,
    offsetWidth: width,
    offsetHeight: height,
  }
  for (const [prop, value] of Object.entries(offsets)) {
    Object.defineProperty(element, prop, { value, configurable: true })
  }
}

// PointerEvent for pointer*; MouseEvent otherwise. Default isPrimary: true (ctor leaves false).
export const pointer_event = (
  type: string,
  clientX: number,
  clientY: number,
  init: PointerEventInit = {},
) => {
  const shared = { clientX, clientY, bubbles: true, ...init }
  // lostpointercapture is a PointerEvent too — it just doesn't start with `pointer`
  return type.startsWith(`pointer`) || type === `lostpointercapture`
    ? new PointerEvent(type, { isPrimary: true, ...shared })
    : new MouseEvent(type, shared)
}

export const hover = (element: Element, pointer_type = `mouse`) =>
  element.dispatchEvent(pointer_event(`pointerover`, 0, 0, { pointerType: pointer_type }))

export const data_transfer = (
  files: File[],
  items: DataTransferItem[] = [],
): DataTransfer => ({ files, items, types: [`Files`] }) as unknown as DataTransfer

export const drag_event = (type: string, transfer: DataTransfer): DragEvent => {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent
  Object.defineProperty(event, `dataTransfer`, { value: transfer })
  return event
}

const key_event = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent(`keydown`, { bubbles: true, cancelable: true, ...init, key })

// cancelable so callers can assert whether a handler swallowed the key
export const escape_key = (init: KeyboardEventInit = {}) => key_event(`Escape`, init)
export const press_key = (
  target: EventTarget,
  key: string,
  init: KeyboardEventInit = {},
) => {
  const event = key_event(key, init)
  target.dispatchEvent(event)
  return event
}

// happy-dom implements neither CSS.highlights nor Highlight.
// text of static range bounds, read through a live Range
export const range_text = (bounds: StaticRangeInit): string => {
  const range = document.createRange()
  range.setStart(bounds.startContainer, bounds.startOffset)
  range.setEnd(bounds.endContainer, bounds.endOffset)
  return range.toString()
}

export const stub_css_highlights = () => {
  const registry = new Map<string, unknown>()
  const clear_spy = vi.fn(() => registry.clear())
  const set_spy = vi.fn((key: string, value: unknown) => registry.set(key, value))
  const delete_spy = vi.fn((key: string) => registry.delete(key))
  vi.stubGlobal(`CSS`, {
    highlights: {
      clear: clear_spy,
      get: (key: string) => registry.get(key),
      set: set_spy,
      delete: delete_spy,
    },
  })
  vi.stubGlobal(
    `Highlight`,
    class extends Set<AbstractRange> {
      get ranges() {
        return [...this]
      }
    },
  )
  // happy-dom lacks StaticRange: owned highlights snapshot their bounds into one
  vi.stubGlobal(`StaticRange`, function (this: object, init: StaticRangeInit) {
    Object.assign(this, init)
  })
  onTestFinished(() => void vi.unstubAllGlobals())
  return { registry, clear_spy, set_spy, delete_spy }
}

// happy-dom's ResizeObserver never fires, so tests fire this fake by hand. The registry
// outlives each stub because Svelte's size bindings share one long-lived observer.
type OnObserve = (target: Element, observer: FakeResizeObserver) => void
let on_observe: OnObserve | undefined
const all_observers = new Set<FakeResizeObserver>()
export const resize_observers = {
  created: [] as FakeResizeObserver[], // since the last stub, oldest first
  observed: () => new Set([...all_observers].flatMap(({ targets }) => [...targets])),
  // fires every observer watching target; throws if none does
  resize: (target: Element) => {
    const watching = [...all_observers].filter(({ targets }) => targets.has(target))
    assert(watching.length > 0, `No ResizeObserver observes ${target.nodeName}`)
    for (const observer of watching) observer.fire(target)
  },
}
class FakeResizeObserver implements ResizeObserver {
  readonly targets = new Set<Element>()
  readonly callback: ResizeObserverCallback
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback
    all_observers.add(this)
    resize_observers.created.push(this)
  }
  readonly observe = vi.fn((target: Element, _options?: ResizeObserverOptions) => {
    this.targets.add(target)
    on_observe?.(target, this)
  })
  readonly unobserve = vi.fn((target: Element) => void this.targets.delete(target))
  readonly disconnect = vi.fn(() => this.targets.clear())
  // fires its own targets by default, and still calls back once disconnected, like a
  // notification queued before disconnect()
  fire(...targets: Element[]): void {
    const entries = (targets.length ? targets : [...this.targets]).map((target) => {
      const { clientWidth: width, clientHeight: height } = target
      return { target, contentRect: new DOMRect(0, 0, width, height) }
    })
    this.callback(entries as ResizeObserverEntry[], this)
  }
}
// setup.ts installs the fake for the whole run: test files share one Svelte runtime, whose
// shared size-binding observer must be a fake whichever file mounts a binding first
export const install_fake_resize_observer = () => {
  globalThis.ResizeObserver = FakeResizeObserver
}
// call per test (or in beforeEach): forgets earlier targets and observers
export const stub_resize_observer = (observe_hook?: OnObserve) => {
  for (const observer of all_observers) observer.targets.clear()
  resize_observers.created.length = 0
  on_observe = observe_hook
  onTestFinished(() => void (on_observe = undefined))
  return resize_observers
}

// tracking settlement rather than awaiting is the only way to assert a promise is pending
export const track = <T>(promise: Promise<T>) => {
  const state: { settled: boolean; value?: T; reason?: unknown } = { settled: false }
  // rejections settle too; without this arm a broken promise reads as forever pending
  void promise.then(
    (value) => Object.assign(state, { settled: true, value }),
    (reason: unknown) => Object.assign(state, { settled: true, reason }),
  )
  return state
}

export type Test2WayBindProps = MultiSelectProps & {
  onValueChanged?: (data: MultiSelectProps[`value`]) => unknown
}

// parameterless snippet rendering fixed HTML, for children/slot-like props
export const raw_snippet = (html: string) =>
  createRawSnippet(() => ({ render: () => html }))

// Tests reading exports or pre-effect markup need the instance before a flush.
export const mount_test = <Props extends object, Exports extends object>(
  component: Component<Props, Exports>,
  props: NoInfer<Props>,
  target: Element | ShadowRoot = document.body,
) => {
  const instance = mount(component, { target, props })
  let unmounted: Promise<void> | undefined
  // Per-test cleanup also works when multiple files share the same module graph.
  const cleanup = () => (unmounted ??= unmount(instance))
  onTestFinished(cleanup)
  return { instance, cleanup }
}

export const render = <Props extends object>(
  component: Component<Props>,
  props: Props,
  target: Element = document.body,
): (() => Promise<void>) => {
  const { cleanup } = mount_test(component, props, target)
  flushSync()
  return cleanup
}

// resolves after one macrotask, for work a component defers with setTimeout(..., 0)
export const next_task = () => new Promise<void>((resolve) => void setTimeout(resolve, 0))

// Rewrites the node's text on every animation frame, like a running counter, and returns with
// the last write's observers just notified
export const animate_text = async (node: Node, n_frames = 6): Promise<void> => {
  for (let frame = 0; frame < n_frames; frame++) {
    await new Promise(requestAnimationFrame)
    node.textContent = `${frame}`
  }
}

// Escape on the document, where the shared escape layer stack listens
export const press_escape = (init: KeyboardEventInit = {}) =>
  press_key(document, `Escape`, init)

// records open/close reports in order, so a test sees each change exactly once
export const track_reports = () => {
  const reports: [`open` | `close`, string][] = []
  return {
    reports,
    on_open: ({ via }: { via: string }) => reports.push([`open`, via]),
    on_close: ({ via }: { via: string }) => reports.push([`close`, via]),
  }
}

// fresh directory under the OS temp dir, removed when the test finishes
export const temp_dir = async (prefix: string): Promise<string> => {
  const directory = await mkdtemp(`${tmpdir()}/${prefix}`)
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  return directory
}

// optionally sets an input's text, dispatches each bubbling event type in order, then flushes
export const fire_input = async (
  input: HTMLInputElement,
  text: string | undefined,
  ...events: string[]
): Promise<void> => {
  if (text !== undefined) input.value = text
  for (const type of events) input.dispatchEvent(new Event(type, { bubbles: true }))
  await tick()
}

// stub_prop for several props at once, each undone (newest first) when the test finishes
export const stub_props = (target: object, props: Record<string, unknown>) => {
  for (const [prop, value] of Object.entries(props))
    onTestFinished(stub_prop(target, prop, value))
}

// evaluates generated ES module source (e.g. a plugin's output) via a data: URL import
export const import_code = (code: string): Promise<Record<string, unknown>> =>
  import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)

// The module mocks below are registered once in setup.ts: test files share one module
// graph, so a `vi.mock` inside one file would miss every module an earlier file already
// imported, and stay registered for the files after it. Tests steer them through these.

// `$app/state` page and `$app/paths` resolver; setup.ts resets both before each test
type AppPage = {
  route: { id: string | null }
  url: URL
  status: number
  error: Error | null
}
const default_app = (): { page: AppPage; base: string; relative: boolean } => ({
  page: { route: { id: `/` }, url: new URL(`https://x.co/`), status: 200, error: null },
  base: ``, // stands in for a configured base path, which is what resolve() prefixes
  relative: false, // Kit can resolve links relatively during SSR
})
export const app = default_app()
export const reset_app = () => {
  const { page, ...rest } = default_app()
  Object.assign(app.page, page) // `$app/state` consumers hold on to the page object
  Object.assign(app, rest)
}
export const app_paths = {
  asset: (path: string) => `/${path}`,
  resolve: (path: string) => (app.relative ? `./${path}` : `${app.base}/${path}`),
}

// Counts line tokenizations: the visible rows a change rebuilt
export const token_renders = { count: 0 }

// Counts key selector reads: its readers are per-row deriveds, so the reads after a change
// show whether it re-ran O(1) rows or all N. Use as the factory of a `vi.mock` of the module.
export const key_reads = { count: 0 }
export const count_key_reads = <
  Module extends { create_key_selector: typeof KeySelector },
>(
  actual: Module,
) => ({
  ...actual,
  create_key_selector: <Key>(get_current: () => Key | ReadonlySet<Key>) => {
    const is = actual.create_key_selector(get_current)
    return (key: Key): boolean => {
      key_reads.count++
      return is(key)
    }
  },
})

// happy-dom leaves event.target unretargeted: like browsers, report a target inside a
// shadow tree as the outermost host the listener's tree can see. composedPath() reads
// happy-dom's internal target, so it stays the unretargeted inner path.
export const emulate_retargeting = () => {
  const descriptor = Object.getOwnPropertyDescriptor(Event.prototype, `target`)
  const original_get = descriptor?.get
  if (!original_get) throw new Error(`Event.prototype.target has no getter`)
  const sees = (listener_root: Node, root: Node) => {
    let tree: Node | null = listener_root
    while (tree && tree !== root)
      tree = tree instanceof ShadowRoot ? tree.host.getRootNode() : null
    return tree === root
  }
  Object.defineProperty(Event.prototype, `target`, {
    configurable: true,
    get(this: Event) {
      const target = original_get.call(this) as EventTarget | null
      const current = this.currentTarget
      if (!(target instanceof Node) || !current) return target
      const listener_root = current instanceof Node ? current.getRootNode() : document
      let root = target.getRootNode()
      let retargeted: Node = target
      while (root instanceof ShadowRoot && !sees(listener_root, root)) {
        retargeted = root.host
        root = retargeted.getRootNode()
      }
      return retargeted
    },
  })
  onTestFinished(() => {
    Object.defineProperty(Event.prototype, `target`, descriptor)
  })
}

// Mount in a fresh shadow root with retargeting emulated, or the body for `light`.
export type TreeMode = `light` | ShadowRootMode
export const tree_target = (mode: TreeMode): HTMLElement => {
  if (mode === `light`) return document.body
  emulate_retargeting()
  const container = document.createElement(`div`)
  create_element().attachShadow({ mode }).append(container)
  return container
}

// The focused element as node's own tree reports it: document.activeElement stops at the
// outermost shadow host
export const active_in = (node: Node): Element | null => {
  const root = node.getRootNode()
  return (root instanceof ShadowRoot ? root : document).activeElement
}

// querySelector in node's own tree (document or shadow root), asserting a match
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
export const tree_query = <T extends Element = HTMLElement>(
  node: Node,
  selector: string,
): T => {
  const root = node.getRootNode()
  const match = (root instanceof ShadowRoot ? root : document).querySelector<T>(selector)
  assert(match !== null, `No element found for selector: ${selector}`)
  return match
}

// happy-dom has no Fullscreen API. Like browsers, each tree reports the fullscreen element
// retargeted to the host in that tree, or null when it sits outside. Returns the setter;
// callers fire fullscreenchange themselves.
export const emulate_fullscreen = () => {
  let fullscreen_element: Element | null = null
  const fullscreen_in = (root: Node) => {
    let element = fullscreen_element
    while (element && element.getRootNode() !== root) {
      const element_root = element.getRootNode()
      element = element_root instanceof ShadowRoot ? element_root.host : null
    }
    return element
  }
  Object.defineProperty(document, `fullscreenElement`, {
    configurable: true,
    get: () => fullscreen_in(document),
  })
  Object.defineProperty(ShadowRoot.prototype, `fullscreenElement`, {
    configurable: true,
    get(this: ShadowRoot) {
      return fullscreen_in(this)
    },
  })
  onTestFinished(() => {
    Reflect.deleteProperty(document, `fullscreenElement`)
    Reflect.deleteProperty(ShadowRoot.prototype, `fullscreenElement`)
  })
  return (element: Element | null) => void (fullscreen_element = element)
}

// An input inside a shadow root nested in parent, retargeting emulated: listeners outside
// that root see its keystrokes on the host, so only the composed path shows they're typing
export const nested_shadow_input = (parent: Element): HTMLInputElement => {
  emulate_retargeting()
  const host = document.createElement(`span`)
  parent.append(host)
  const input = document.createElement(`input`)
  host.attachShadow({ mode: `open` }).append(input)
  return input
}
