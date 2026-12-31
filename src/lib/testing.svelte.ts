// Vitest helpers for Svelte sites: fill gaps in happy-dom, mock SvelteKit's `$app` modules and
// query the DOM. For test files only, usually called from a Vitest setup file:
//
//   import NodeUtility from 'happy-dom/lib/nodes/node/NodeUtility.js'
//   import { mock_observers, patch_happy_dom } from 'svelte-widgets/testing'
//
//   const kit = await vi.hoisted(async () =>
//     (await import(`svelte-widgets/testing`)).mock_kit(vi.fn),
//   )
//   vi.mock(`$app/state`, () => kit.state)
//   vi.mock(`$app/navigation`, () => kit.navigation)
//   patch_happy_dom(NodeUtility)
//   mock_observers()
//   beforeEach(kit.reset)
//   afterEach(kit.unmount_all)
import { mount as svelte_mount, onMount, tick, unmount } from 'svelte'

// === happy-dom ===

// Fills what happy-dom 21 leaves out. Pass its NodeUtility, the default export of
// happy-dom/lib/nodes/node/NodeUtility.js.
export function patch_happy_dom<
  Item extends { compareDocumentPosition: (other: Item) => number },
>(node_utility: { isFollowing: (node_a: Item, node_b: Item) => boolean }): void {
  // Range boundary comparisons walk the document from node_b until they meet node_a, about
  // 8 ms each on a large page. Tables that split their cells with Ranges make thousands.
  const { DOCUMENT_POSITION_FOLLOWING, DOCUMENT_POSITION_DISCONNECTED } = Node
  const mask = DOCUMENT_POSITION_FOLLOWING | DOCUMENT_POSITION_DISCONNECTED
  node_utility.isFollowing = (node_a, node_b) =>
    (node_b.compareDocumentPosition(node_a) & mask) === DOCUMENT_POSITION_FOLLOWING

  // No Popover API: tests see the open state through `matches(':popover-open')` and `toggle`
  // events. Light dismissal and the top layer need a real browser.
  if (!(`showPopover` in HTMLElement.prototype)) {
    const open_popovers = new WeakSet<Element>()
    const set_open = (element: HTMLElement, open: boolean): void => {
      if (open_popovers.has(element) === open) return
      if (open) open_popovers.add(element)
      else open_popovers.delete(element)
      const newState = open ? `open` : `closed`
      element.dispatchEvent(Object.assign(new Event(`toggle`), { newState }))
    }
    Object.assign(HTMLElement.prototype, {
      showPopover(this: HTMLElement) {
        set_open(this, true)
      },
      hidePopover(this: HTMLElement) {
        set_open(this, false)
      },
      matches(this: HTMLElement, selectors: string) {
        return selectors === `:popover-open`
          ? open_popovers.has(this)
          : Element.prototype.matches.call(this, selectors)
      },
    })
  }

  // `:checked` never matches an <option>, which Svelte's <select bind:value> queries on change.
  // Not selectedOptions: happy-dom caches it, so a select's second change reads its first.
  const checked_options = (select: HTMLSelectElement) =>
    [...select.options].filter((option) => option.selected)
  Object.assign(HTMLSelectElement.prototype, {
    querySelector(this: HTMLSelectElement, selectors: string) {
      return selectors === `:checked`
        ? (checked_options(this)[0] ?? null)
        : // oxlint-disable-next-line typescript/no-deprecated -- flags the deprecated-tag overloads
          Element.prototype.querySelector.call(this, selectors)
    },
    querySelectorAll(this: HTMLSelectElement, selectors: string) {
      return selectors === `:checked`
        ? checked_options(this)
        : // oxlint-disable-next-line typescript/no-deprecated -- flags the deprecated-tag overloads
          Element.prototype.querySelectorAll.call(this, selectors)
    },
  })

  // The base nodeName getter returns ``. DOMPurify reads names through it, so that a child
  // named nodeName can't shadow them, and would strip every element as unknown.
  Object.defineProperty(Node.prototype, `nodeName`, {
    configurable: true,
    get(this: Node): string {
      let proto: object | null = Object.getPrototypeOf(this)
      while (proto && !Object.hasOwn(proto, `nodeName`))
        proto = Object.getPrototypeOf(proto)
      return proto && proto !== Node.prototype
        ? (Reflect.get(proto, `nodeName`, this) as string)
        : ``
    },
  })

  // Canceling a real happy-dom animation, as Svelte transitions do on unmount, rejects its
  // `finished` promise, which Vitest reports as an unhandled error
  const animation = {
    pause: () => {},
    play: () => {},
    cancel: () => {},
    effect: { getComputedTiming: () => ({}), getKeyframes: () => [] },
    currentTime: 0,
  } as unknown as Animation
  Element.prototype.animate = () => animation
  Element.prototype.getAnimations = () => [animation]
}

// happy-dom's observers never report. These report each target once: as on screen, and at its
// clientWidth/clientHeight, which are 0 until a test mocks them.
export function mock_observers(): void {
  // observe() is a prototype method, as in browsers, so tests can spy on it
  globalThis.IntersectionObserver = class {
    readonly callback: IntersectionObserverCallback
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback
    }
    observe(this: IntersectionObserver & this, target: Element): void {
      this.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this)
    }
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof IntersectionObserver
  globalThis.ResizeObserver = class {
    readonly callback: ResizeObserverCallback
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
    }
    observe(target: Element): void {
      const { clientWidth: width, clientHeight: height } = target
      const contentRect = new DOMRectReadOnly(0, 0, width, height)
      // browsers never call back from within observe(), and Svelte relies on that
      queueMicrotask(() =>
        this.callback([{ target, contentRect } as ResizeObserverEntry], this),
      )
    }
    unobserve(): void {}
    disconnect(): void {}
  }
}

// === SvelteKit ===

type SpyFactory = <Args extends unknown[], Result>(
  implementation: (...args: Args) => Result,
) => (...args: Args) => Result

// Kit replaces these on every navigation, which re-runs effects that read them
class MockPage {
  url = $state.raw(new URL(location.href))
  data = $state.raw<Record<string, unknown>>({})
  state = $state.raw<Record<string, unknown>>({})
}

// Stand-ins for `$app/state` and `$app/navigation` plus a mount() that behaves like a page
// load. Takes `vi.fn`, so tests can assert on goto() and override the hooks.
export function mock_kit(spy: SpyFactory) {
  const callbacks = new Set<(navigation: unknown) => void>()
  const instances: ReturnType<typeof svelte_mount>[] = []
  const entered = new Set<(navigation: unknown) => void>()
  const page = new MockPage()

  // moves both the router's and the browser's URL without telling components
  const set_url = (url: string | URL): void => {
    const next_url = new URL(url, location.origin)
    history.replaceState(null, ``, next_url.href.slice(next_url.origin.length))
    page.url = next_url
    page.state = {}
  }
  const notify = (listeners: Iterable<(navigation: unknown) => void>, type: string) => {
    for (const callback of listeners)
      callback({ type, from: null, to: { url: page.url } })
  }
  const mount = ((...args: Parameters<typeof svelte_mount>) => {
    const mounted_before = new Set(callbacks)
    const instance = svelte_mount(...args)
    instances.push(instance)
    queueMicrotask(() => {
      // two mounts in one tick both see each other's callbacks as new
      const fresh = callbacks.difference(mounted_before).difference(entered)
      for (const callback of fresh) entered.add(callback)
      notify(fresh, `enter`)
    })
    return instance
  }) as typeof svelte_mount

  return {
    state: { page },
    navigation: {
      // a shallow goto() only rewrites the browser's URL
      goto: spy((url: string | URL, options?: { shallow?: boolean; state?: unknown }) => {
        if (options?.shallow) history.replaceState(options.state, ``, url)
        return Promise.resolve()
      }),
      // like Kit's: children register before their parent, and unmounting unregisters
      afterNavigate: spy((callback: (navigation: unknown) => void) => {
        onMount(() => {
          callbacks.add(callback)
          return () => callbacks.delete(callback)
        })
      }),
    },
    // Svelte's mount(), then an `enter` navigation for the new components
    mount,
    set_url,
    // navigates the mounted components to url
    navigate: async (url: string | URL, type = `link`): Promise<void> => {
      set_url(url)
      notify(callbacks, type)
      await tick()
    },
    // For beforeEach: a test's own effects may still write the URL while afterEach hooks run
    reset: (): void => {
      document.body.innerHTML = ``
      page.data = {}
      set_url(`/`)
    },
    // For afterEach: ends what emptying document.body would leave running, i.e. effects,
    // subscriptions and listeners
    unmount_all: async (): Promise<void> => {
      await Promise.all(instances.splice(0).map((instance) => unmount(instance)))
    },
  }
}

// === DOM queries ===

// first match of selector in parent
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters
export function doc_query<Match extends Element = HTMLElement>(
  selector: string,
  parent: ParentNode = document,
): Match {
  const node = parent.querySelector<Match>(selector)
  if (!node) throw new Error(`No element found for selector: ${selector}`)
  return node
}

// first element matching selector whose trimmed text is exactly text
export function button_for(text: string, selector = `button`): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>(selector)].find(
    (candidate) => candidate.textContent.trim() === text,
  )
  if (!button) throw new Error(`No ${selector} found with text ${text}`)
  return button
}

// checkbox wrapped by the first <label> containing label_text
export function checkbox_for(label_text: string): HTMLInputElement {
  const label = [...document.querySelectorAll(`label`)].find((candidate) =>
    candidate.textContent.includes(label_text),
  )
  const input = label?.querySelector<HTMLInputElement>(`input[type="checkbox"]`)
  if (!input) throw new Error(`No checkbox found for label ${label_text}`)
  return input
}
