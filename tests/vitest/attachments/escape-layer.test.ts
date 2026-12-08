import {
  deep_active_element,
  escape_layer,
  event_origin,
  focus_within,
} from '#lib/attachments/index.ts'
import {
  composed_closest,
  composed_contains,
  focused_index,
} from '#lib/attachments/shared.ts'
import { expect, it, onTestFinished, vi } from 'vite-plus/test'
import {
  create_element,
  escape_key,
  press_escape,
  press_key as dispatch_key,
} from '../index'

it(`escape_layer skips handled Escape and captures through stopped propagation`, () => {
  const layer = vi.fn()
  const unregister = escape_layer(layer)
  onTestFinished(unregister)
  const handled = escape_key()
  handled.preventDefault()
  document.dispatchEvent(handled)
  expect(layer).not.toHaveBeenCalled()

  const blocker = create_element()
  const child = document.createElement(`button`)
  blocker.append(child)
  blocker.addEventListener(`keydown`, (event) => event.stopPropagation())
  const event = dispatch_key(child, `Escape`)

  unregister()
  press_escape()
  expect(layer).toHaveBeenCalledExactlyOnceWith(event)
})

// Without `consume` the return decides whether older layers run; `consume` takes the key
// whatever the handler returns, so `() => (open = false)` can't leak it to an outer layer
it.each([
  [false, false, true, false],
  [false, undefined, true, false],
  [false, true, false, false],
  [true, false, false, true],
  [true, undefined, false, true],
] as const)(
  `consume=%s layer returning %s: older layer runs=%s, prevented=%s`,
  (consume, returned, older_runs, prevented) => {
    const older = vi.fn(() => true)
    const newer = vi.fn(() => returned)
    onTestFinished(escape_layer(older))
    onTestFinished(escape_layer(newer, { consume }))
    const event = press_escape()
    expect(newer).toHaveBeenCalledOnce()
    expect(older).toHaveBeenCalledTimes(older_runs ? 1 : 0)
    expect(event.defaultPrevented).toBe(prevented)
  },
)

it(`a while_focused layer stays below a layer a descendant claims on its own focusin`, () => {
  const container = create_element()
  const child = document.createElement(`button`)
  container.append(child)
  const close_container = vi.fn()
  const close_child = vi.fn()
  let release_child: (() => void) | undefined
  child.addEventListener(`focusin`, () => {
    release_child?.()
    release_child = escape_layer(close_child, { consume: true })
  })
  const detach = escape_layer(close_container, {
    consume: true,
    while_focused: container,
  })
  onTestFinished(() => {
    detach()
    release_child?.()
  })
  child.focus()
  dispatch_key(child, `Escape`)
  expect(close_child).toHaveBeenCalledOnce()
  expect(close_container).not.toHaveBeenCalled()
  release_child?.()
  release_child = undefined
  dispatch_key(child, `Escape`)
  expect(close_container).toHaveBeenCalledOnce()
})

it.each([true, false])(
  `a while_focused layer (consume=%s) lets Escape through once focus left without a focusout`,
  (consume) => {
    const outer = vi.fn(() => true)
    const unregister_outer = escape_layer(outer)
    const container = create_element()
    const child = document.createElement(`button`)
    container.append(child)
    const inner = vi.fn(() => true)
    const detach = escape_layer(inner, { consume, while_focused: container })
    onTestFinished(() => {
      detach()
      unregister_outer()
    })
    child.focus()
    // detached first, so no focusout can reach the container (like a display: none hide)
    child.remove()
    expect(press_escape().defaultPrevented).toBe(false)
    expect(inner).not.toHaveBeenCalled()
    expect(outer).toHaveBeenCalledOnce()
  },
)

// Every way focus can sit inside a node across a shadow boundary: node inside a widget's
// shadow root, a light-DOM node around a web component whose shadow tree holds focus (where
// node.contains of the deepest focused element is false), and a light-DOM control slotted
// into node (its tree's activeElement is null, while node matches :focus-within)
it.each([`open`, `closed`] as const)(
  `focus_within sees focus across %s shadow boundaries and slots`,
  (mode) => {
    const outer = create_element(`section`)
    const host = document.createElement(`div`)
    outer.append(host)
    const other = create_element(`button`)
    const root = host.attachShadow({ mode })
    const panel = document.createElement(`div`)
    const inner = document.createElement(`button`)
    const slot = document.createElement(`slot`)
    panel.append(inner, slot)
    root.append(panel)
    inner.focus()
    expect([focus_within(panel), focus_within(outer), focus_within(other)]).toEqual([
      true,
      true,
      false,
    ])
    // what focus_within fixes; a closed root hides its focus, leaving the host
    expect(outer.contains(deep_active_element())).toBe(mode === `closed`)
    expect([focus_within(null), focus_within(undefined)]).toEqual([false, false])
    other.focus()
    expect([focus_within(panel), focus_within(outer)]).toEqual([false, false])

    const slotted = document.createElement(`button`)
    host.append(slotted)
    // happy-dom assigns no slots
    Object.defineProperty(slotted, `assignedSlot`, { value: slot })
    slotted.focus()
    expect(root.activeElement).toBeNull()
    expect([focus_within(panel), focus_within(outer)]).toEqual([true, true])
  },
)

// Two nested shadow hosts: each tree reports focus retargeted into itself and a closed root
// only through itself, so what a helper sees depends on the tree it starts from. A detached
// node sees no focus.
it.each([`open`, `closed`] as const)(
  `focus and ancestry helpers across nested %s shadow roots`,
  (mode) => {
    const open = mode === `open`
    const outer = create_element(`section`)
    outer.className = `zone`
    const inner_host = document.createElement(`div`)
    outer.attachShadow({ mode }).append(inner_host)
    const button = document.createElement(`button`)
    inner_host.attachShadow({ mode }).append(button)
    button.focus()
    const detached = document.createElement(`div`)
    expect(deep_active_element()).toBe(open ? button : outer)
    expect(deep_active_element(inner_host)).toBe(open ? button : inner_host)
    expect(deep_active_element(button)).toBe(button)
    expect(deep_active_element(detached)).toBeNull()
    expect([outer, inner_host, button, detached].map(focus_within)).toEqual([
      true,
      true,
      true,
      false,
    ])
    expect(composed_contains(outer, button)).toBe(true)
    expect(composed_contains(button, outer)).toBe(false)
    expect(composed_closest(button, `.zone`)).toBe(outer)
    expect(composed_closest(button, `.missing`)).toBeNull()
    // the innermost item holding focus, whichever tree is asked
    expect(focused_index([outer, inner_host, button], button)).toBe(2)
    expect(focused_index([outer, inner_host], button)).toBe(1)
    expect(focused_index([outer], detached)).toBe(-1)
    // a document listener sees where the event started (through an open root; happy-dom's
    // composedPath leaks closed-tree nodes, where browsers would report the host)
    let origin: EventTarget | null = null
    const listen = (event: Event) => (origin = event_origin(event))
    document.addEventListener(`keydown`, listen)
    onTestFinished(() => document.removeEventListener(`keydown`, listen))
    dispatch_key(button, `a`, { composed: true })
    if (open) expect(origin).toBe(button)
  },
)

// a closed root's focus never shows through document.activeElement, so a layer registered
// while focus is already inside must ask the node's own tree
it(`a while_focused layer in a closed shadow root claims focus held at registration`, () => {
  const container = document.createElement(`div`)
  const child = document.createElement(`button`)
  container.append(child)
  create_element().attachShadow({ mode: `closed` }).append(container)
  child.focus()
  const layer = vi.fn(() => true)
  onTestFinished(escape_layer(layer, { while_focused: container }))
  expect(press_escape().defaultPrevented).toBe(false) // without consume, only stops older ones
  expect(layer).toHaveBeenCalledOnce()
})
