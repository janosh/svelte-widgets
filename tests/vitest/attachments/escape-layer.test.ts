import {
  deep_active_element,
  escape_layer,
  event_origin,
  focus_within,
} from '#lib/attachments/index.ts'
import { composed_contains } from '#lib/attachments/shared.ts'
import { expect, it, onTestFinished, vi } from 'vite-plus/test'
import {
  create_element,
  escape_key,
  press_escape,
  press_key as dispatch_key,
} from '../index.ts'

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

it(`a layer that releases another and passes Escape on is followed by the layers left`, () => {
  const calls: string[] = []
  onTestFinished(escape_layer(() => void calls.push(`oldest`)))
  const release = escape_layer(() => void calls.push(`released`))
  onTestFinished(
    escape_layer(() => {
      calls.push(`newest`)
      release()
    }),
  )
  press_escape()
  expect(calls).toEqual([`newest`, `oldest`])
})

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
  onTestFinished(
    escape_layer(close_container, { consume: true, while_focused: container }),
  )
  onTestFinished(() => release_child?.())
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
    onTestFinished(escape_layer(outer))
    const container = create_element()
    const child = document.createElement(`button`)
    container.append(child)
    const inner = vi.fn(() => true)
    onTestFinished(escape_layer(inner, { consume, while_focused: container }))
    child.focus()
    // detached first, so no focusout can reach the container (like a display: none hide)
    child.remove()
    expect(press_escape().defaultPrevented).toBe(false)
    expect(inner).not.toHaveBeenCalled()
    expect(outer).toHaveBeenCalledOnce()
  },
)

// Focus inside a node across shadow boundaries: the node inside a widget's shadow root, or a
// light-DOM node around a web component whose shadow tree holds focus, where node.contains of
// document.activeElement (only the outermost host) says nothing about the inner trees
it(`focus and origin helpers see through nested open shadow roots`, () => {
  const outer = create_element(`section`)
  const inner_host = document.createElement(`div`)
  outer.attachShadow({ mode: `open` }).append(inner_host)
  const button = document.createElement(`button`)
  inner_host.attachShadow({ mode: `open` }).append(button)
  const other = create_element(`button`)
  button.focus()
  expect(deep_active_element()).toBe(button)
  expect([outer, inner_host, button, other, null, undefined].map(focus_within)).toEqual([
    true,
    true,
    true,
    false,
    false,
    false,
  ])
  expect([composed_contains(outer, button), composed_contains(button, outer)]).toEqual([
    true,
    false,
  ])
  // a document listener sees where the event started, not the retargeted host
  let origin: EventTarget | null = null
  const listen = (event: Event) => (origin = event_origin(event))
  document.addEventListener(`keydown`, listen)
  onTestFinished(() => document.removeEventListener(`keydown`, listen))
  dispatch_key(button, `a`, { composed: true })
  expect(origin).toBe(button)
  other.focus()
  expect([focus_within(outer), focus_within(button)]).toEqual([false, false])
})

// document.activeElement shows only a widget's shadow host, so a layer registered while focus
// is already inside must look through it
it(`a while_focused layer in a shadow root claims focus held at registration`, () => {
  const container = document.createElement(`div`)
  const child = document.createElement(`button`)
  container.append(child)
  create_element().attachShadow({ mode: `open` }).append(container)
  child.focus()
  const layer = vi.fn(() => true)
  onTestFinished(escape_layer(layer, { while_focused: container }))
  expect(press_escape().defaultPrevented).toBe(false) // without consume, only stops older ones
  expect(layer).toHaveBeenCalledOnce()
})
