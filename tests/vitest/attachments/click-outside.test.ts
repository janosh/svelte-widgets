import { click_outside } from '#lib/attachments/index.ts'
import { describe, expect, it, onTestFinished, vi } from 'vite-plus/test'
import { create_element, mock_rect, press_escape, stub_props } from '../index'

describe(`click_outside`, () => {
  const dispatch_press = (
    target: Element,
    path: EventTarget[] = [],
    kind = `pointerdown`,
    init: PointerEventInit = {},
  ) => {
    // PointerEvent so the MouseEvent-only scrollbar guard runs; isPrimary because the
    // constructor defaults to a second finger. detail: 1 marks a click as pointer-driven,
    // which is how dismissal tells it from a keyboard or programmatic one.
    const event = kind.startsWith(`pointer`)
      ? new PointerEvent(kind, { bubbles: true, isPrimary: true, ...init })
      : new MouseEvent(kind, { bubbles: true, detail: 1, ...init })
    Object.defineProperty(event, `target`, { value: target })
    Object.defineProperty(event, `composedPath`, {
      value: () =>
        path.length > 0
          ? path
          : [target, document.body, document.documentElement, document, globalThis],
    })
    document.dispatchEvent(event)
    return event
  }

  const attach_outside = (
    config: Parameters<typeof click_outside>[0] = {},
    element = create_element(),
  ) => {
    const callback = vi.fn()
    const cleanup = click_outside({ callback, ...config })(element)
    if (cleanup) onTestFinished(cleanup)
    return { element, callback, cleanup }
  }

  it(`disabled suppresses outside presses`, () => {
    const { callback } = attach_outside({ disabled: true })
    dispatch_press(create_element())
    expect(callback).not.toHaveBeenCalled()
  })

  it(`inside selectors keep matching regions from dismissing (single, multiple, nested)`, () => {
    const [modal, popover] = [create_element(), create_element()]
    modal.className = `modal`
    popover.className = `popover`
    const nested = document.createElement(`span`)
    modal.append(nested)

    const { callback } = attach_outside({ inside: [`.modal`, `.popover`] })

    dispatch_press(modal)
    dispatch_press(popover)
    dispatch_press(nested)
    expect(callback).not.toHaveBeenCalled()

    // control: proves the silence above is the inside list, not a dead listener
    dispatch_press(create_element())
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it(`dispatches a custom event without a callback`, () => {
    const { element } = attach_outside({ callback: undefined })
    const listener = vi.fn()
    element.addEventListener(`dismiss`, listener)
    dispatch_press(create_element())
    expect(listener).toHaveBeenCalled()
  })

  it(`skips the layout-forcing scrollbar test for presses inside`, () => {
    const { element, callback } = attach_outside()
    const child = document.createElement(`span`)
    element.append(child)
    const measure = vi.spyOn(child, `getBoundingClientRect`)
    dispatch_press(child)
    expect(measure).not.toHaveBeenCalled()
    expect(callback).not.toHaveBeenCalled()
  })

  it(`dismisses only on outside presses, SVG included, and stops after cleanup`, () => {
    const { element, callback, cleanup } = attach_outside()
    dispatch_press(element)
    expect(callback).not.toHaveBeenCalled()

    const outside = create_element()
    const event = dispatch_press(outside)
    expect(callback).toHaveBeenCalledTimes(1)
    // the press comes along so consumers can forward it to their own onclose
    expect(callback.mock.calls[0][2]).toEqual({
      focus_inside: false,
      via: `pointer`,
      event,
    })

    // right-clicks and OS-captured drags never send this click, hence pointerdown
    outside.dispatchEvent(new MouseEvent(`click`, { bubbles: true }))
    expect(callback).toHaveBeenCalledTimes(1)

    const svg = document.createElementNS(`http://www.w3.org/2000/svg`, `svg`)
    document.body.append(svg)
    dispatch_press(svg)
    expect(callback).toHaveBeenCalledTimes(2)

    cleanup?.()
    dispatch_press(outside)
    expect(callback).toHaveBeenCalledTimes(2)
  })

  // same selector, another instance's trigger: it must not shield this surface. The
  // function form resolves per press, for a `bind:this` still null at setup.
  it.each([`element`, `function`] as const)(
    `scope as %s confines inside selectors to one subtree`,
    (kind) => {
      const [own_scope, own_trigger, other_trigger] = [
        create_element(),
        create_element(),
        create_element(),
      ]
      for (const trigger of [own_trigger, other_trigger]) trigger.className = `trigger`
      own_scope.append(own_trigger)

      let scope_el: Element | null = kind === `element` ? own_scope : null
      const { callback } = attach_outside({
        inside: [`.trigger`],
        scope: kind === `element` ? own_scope : () => scope_el,
      })

      if (kind === `function`) {
        // unconstrained while null, so the selector still shields every match
        dispatch_press(other_trigger)
        expect(callback).not.toHaveBeenCalled()
        scope_el = own_scope
      }

      dispatch_press(own_trigger)
      expect(callback).not.toHaveBeenCalled()
      dispatch_press(other_trigger)
      expect(callback).toHaveBeenCalledTimes(1)
    },
  )

  // a document listener sees a press inside a widget's shadow root on its host: only the
  // composed path shows it started on a trigger, and inside the scope host
  it(`inside selectors and scope match a press inside a shadow root`, () => {
    const scope = create_element()
    const trigger = document.createElement(`button`)
    trigger.className = `trigger`
    scope.attachShadow({ mode: `open` }).append(trigger)
    const { callback } = attach_outside({ inside: [`.trigger`], scope })
    const page = [document.body, document.documentElement, document, globalThis]
    dispatch_press(scope, [trigger, scope, ...page])
    expect(callback).not.toHaveBeenCalled()
    dispatch_press(scope) // the host itself is no trigger
    expect(callback).toHaveBeenCalledOnce()
  })

  it(`an element in inside counts as part of the surface`, () => {
    const portalled = create_element() // sibling in body, no longer a descendant
    const nested = document.createElement(`button`)
    portalled.append(nested)

    // null entries are the norm: the portal target binds after the first render
    const { callback } = attach_outside({ inside: [null, portalled] })

    dispatch_press(portalled)
    dispatch_press(nested)
    expect(callback).not.toHaveBeenCalled()

    dispatch_press(create_element())
    expect(callback).toHaveBeenCalledTimes(1)
  })

  it(`Escape is opt-in, dismisses only the top layer, skips IME, stops page handlers`, () => {
    const without_escape = attach_outside()
    const page_handler = vi.fn()
    document.addEventListener(`keydown`, page_handler)
    onTestFinished(() => document.removeEventListener(`keydown`, page_handler))

    expect(press_escape().defaultPrevented).toBe(false)
    expect(without_escape.callback).not.toHaveBeenCalled()
    expect(page_handler).toHaveBeenCalledOnce()
    page_handler.mockClear()

    const outer = attach_outside({ escape: true })
    const inner = attach_outside({ escape: true })

    press_escape({ isComposing: true }) // only ending an IME composition
    expect(inner.callback).not.toHaveBeenCalled()
    expect(page_handler).toHaveBeenCalledOnce()
    page_handler.mockClear()

    const event = press_escape()
    expect(inner.callback).toHaveBeenCalledTimes(1)
    expect(outer.callback).not.toHaveBeenCalled()
    expect(page_handler).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(true)

    // with the inner surface gone, the next Escape reaches the one behind it
    inner.cleanup?.()
    press_escape()
    expect(inner.callback).toHaveBeenCalledTimes(1)
    expect(outer.callback).toHaveBeenCalledTimes(1)
    outer.cleanup?.()
    press_escape()
    expect(page_handler).toHaveBeenCalledTimes(1)
  })

  it(`ignores a press on the page scrollbar`, () => {
    const { callback } = attach_outside()

    // no layout in the test DOM, so give the root a client box the gutter sits outside
    const root = document.documentElement
    stub_props(root, { clientWidth: 800, clientHeight: 600 })
    const press = (clientX: number, clientY: number) =>
      document.body.dispatchEvent(
        new PointerEvent(`pointerdown`, { bubbles: true, clientX, clientY }),
      )

    press(820, 300) // vertical scrollbar gutter
    press(400, 620) // horizontal scrollbar gutter
    expect(callback).not.toHaveBeenCalled()

    press(400, 300) // control: same target inside the client box does dismiss
    expect(callback).toHaveBeenCalledTimes(1)
  })

  // the rect is the border box but clientWidth/Height the padding box, so the gutter starts
  // a border in; getting it wrong swallows presses on the last border-width of content
  // in a shadow root, the document listener's target is the host: the gutter is the scroller's
  it.each([false, true])(
    `locates a scroller's gutter past its border, not at its rect edge (in a shadow root: %s)`,
    (in_shadow) => {
      const { callback } = attach_outside()
      const host = create_element()
      const scroller = in_shadow ? document.createElement(`div`) : host
      if (in_shadow) host.attachShadow({ mode: `open` }).append(scroller)
      // border box wide enough for border + scrollport + a 15px gutter on each axis, so
      // every press below lands inside it as a real hit test would deliver it
      mock_rect(scroller, { left: 100, top: 50, width: 225, height: 125 })
      stub_props(scroller, {
        clientLeft: 10, // a 10px border, then...
        clientTop: 10,
        clientWidth: 200, // ...200px of scrollport, so the vertical
        clientHeight: 100, // gutter opens at x 310 and the horizontal at y 160
        scrollWidth: 400, // overflowing on both axes puts both there
        scrollHeight: 400,
      })
      const path = in_shadow ? [scroller, host, document.body, document, globalThis] : []
      const press = (clientX: number, clientY: number) =>
        dispatch_press(host, path, `pointerdown`, { clientX, clientY })

      press(315, 100) // vertical gutter
      press(150, 165) // horizontal gutter
      expect(callback).not.toHaveBeenCalled()

      // inside both gutters but outside the border-box-only reading of them
      press(305, 155)
      expect(callback).toHaveBeenCalledTimes(1)
    },
  )

  it(`tolerates an empty inside selector instead of throwing on every press`, () => {
    // a trailing empty entry makes the joined selector invalid, which would throw out of
    // the capture listener on every press anywhere on the page
    const { callback } = attach_outside({ inside: [`.modal`, ``] })
    expect(() => dispatch_press(create_element())).not.toThrow()
    expect(callback).toHaveBeenCalledTimes(1)
  })

  // focus lands in a button inside the surface when focus_inside, else outside it
  it.each<[string, boolean, () => HTMLElement]>([
    [`inside`, true, create_element],
    [`outside`, false, create_element],
    // document.activeElement reports the shadow host, which the surface does not contain,
    // so only descending the chain finds the focus
    [
      `in the surface's shadow tree`,
      true,
      () => {
        const surface = document.createElement(`div`)
        create_element().attachShadow({ mode: `open` }).append(surface)
        return surface
      },
    ],
  ])(
    `escape with focus %s reports focus_inside=%s`,
    (_desc, focus_inside, make_surface) => {
      const surface = make_surface()
      const focusable = document.createElement(`button`)
      ;(focus_inside ? surface : create_element()).append(focusable)
      focusable.focus()

      const { callback } = attach_outside({ escape: true }, surface)
      const event = press_escape()
      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback.mock.calls[0][2]).toEqual({ focus_inside, via: `escape`, event })
    },
  )

  // a drag or resize can release past the surface's edge, where the browser reports the
  // click on a common ancestor. Only a gesture starting and ending outside is a dismissal,
  // else a resize would close what it was resizing.
  it(`dismiss_on: 'release' waits for clicks and ignores gestures started inside`, () => {
    const { element, callback } = attach_outside({ dismiss_on: `release` })
    const outside = create_element()

    dispatch_press(outside)
    expect(callback).not.toHaveBeenCalled()
    dispatch_press(outside, [], `click`)
    expect(callback).toHaveBeenCalledTimes(1)
    callback.mockClear()

    dispatch_press(element)
    dispatch_press(create_element(), [], `click`)
    expect(callback).not.toHaveBeenCalled()

    // the verdict is spent on that click, so the next outside click dismisses as usual
    dispatch_press(create_element(), [], `click`)
    expect(callback).toHaveBeenCalledTimes(1)

    // an OS-claimed gesture ends without a click, so that verdict must not linger either
    dispatch_press(element)
    dispatch_press(element, [], `pointercancel`)
    dispatch_press(create_element(), [], `click`)
    expect(callback).toHaveBeenCalledTimes(2)

    // nor may a right-click inside, which fires no click of its own at all
    dispatch_press(element, [], `pointerdown`, { button: 2 })
    dispatch_press(create_element(), [], `click`)
    expect(callback).toHaveBeenCalledTimes(3)

    // a press inside can end with no click at all (released off-screen, OS-owned drag),
    // so its verdict must not hit a pointerless click: Enter and .click() report detail 0
    dispatch_press(element)
    outside.dispatchEvent(new MouseEvent(`click`, { bubbles: true, detail: 0 }))
    expect(callback).toHaveBeenCalledTimes(4)
  })

  // capture makes dismissal unsuppressable at the price of running before the pressed
  // control's handler, so a control toggling the surface from its click handler belongs in
  // `inside`; `release` only fixes controls bound to the state (see DraggablePane tests)
  it(`dismisses from the capture phase, ahead of the pressed control's handler`, () => {
    const order: string[] = []
    const { callback } = attach_outside({ dismiss_on: `release` })
    callback.mockImplementation(() => order.push(`dismiss`))
    const control = create_element(`button`)
    control.addEventListener(`click`, (event) => {
      event.stopPropagation() // cannot suppress a dismissal that already ran
      order.push(`control`)
    })

    control.dispatchEvent(new PointerEvent(`click`, { bubbles: true }))
    expect(order).toEqual([`dismiss`, `control`])
  })
})
