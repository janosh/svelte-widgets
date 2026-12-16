import type { FocusTrapOptions } from '#lib/attachments/index.ts'
import { focus_trap } from '#lib/attachments/index.ts'
import { describe, expect, it, onTestFinished, vi } from 'vite-plus/test'
import {
  active_in,
  create_element,
  nested_shadow_input,
  press_key as dispatch_key,
  press_escape,
  tree_target,
} from '../index'

describe(`focus_trap`, () => {
  const make_surface = (count = 3) => {
    const surface = create_element()
    const buttons = Array.from({ length: count }, () => document.createElement(`button`))
    surface.append(...buttons)
    return { surface, buttons }
  }

  // returned so callers can assert whether the key was swallowed
  const press_tab = (shiftKey = false) => dispatch_key(document, `Tab`, { shiftKey })

  // focus lands outside, then the microtask a recapture would schedule gets to run
  const focus_out_to = async (target: HTMLElement) => {
    target.focus()
    await Promise.resolve()
    return document.activeElement
  }

  // the trap layer stack is module-global, so a leaked trap steers a later test's Tab
  const attach_trap = (surface: HTMLElement, options: FocusTrapOptions = {}) => {
    const cleanup = focus_trap(options)(surface)
    if (cleanup) onTestFinished(cleanup)
    return cleanup
  }

  it(`focuses the first tabbable, then cycles Tab both ways past the ends`, () => {
    const { surface, buttons } = make_surface()
    attach_trap(surface)
    expect(document.activeElement).toBe(buttons[0])

    press_tab()
    expect(document.activeElement).toBe(buttons[1])
    press_tab()
    press_tab()
    expect(document.activeElement).toBe(buttons[0]) // wrapped past the last
    press_tab(true)
    expect(document.activeElement).toBe(buttons[2]) // and back past the first
  })

  // a notebook widget's shadow root: Tab must find the focused item, and a focus move out
  // reaches the document only on the host, so the trap listens in its own tree
  it(`a trap in a shadow root cycles Tab, recaptures focus and restores its opener`, async () => {
    const [opener, surface] = [`button`, `div`].map((tag) => document.createElement(tag))
    const buttons = Array.from({ length: 3 }, () => document.createElement(`button`))
    surface.append(...buttons)
    tree_target(`open`).append(opener, surface)
    opener.focus()
    const release = attach_trap(surface, { recapture: true })
    expect(active_in(surface)).toBe(buttons[0])
    press_tab()
    expect(active_in(surface)).toBe(buttons[1])
    const outside = create_element(`button`)
    await focus_out_to(outside)
    expect(active_in(surface)).toBe(buttons[1])
    // focus in a component's own shadow root inside the trap arrives on its host
    const nested = nested_shadow_input(surface)
    nested.focus()
    await focus_out_to(outside)
    expect(active_in(nested)).toBe(nested)
    release?.()
    expect(active_in(opener)).toBe(opener)
  })

  // the document reports a tabbable host as focused while its shadow root reports the inner
  // control: Tab must step from the inner one, not restart at the host's next candidate
  it.each([false, true])(
    `Tab steps from a control inside a tabbable shadow host (shift: %s)`,
    (shiftKey) => {
      const { surface, buttons } = make_surface(1)
      const host = document.createElement(`span`)
      host.tabIndex = 0
      const inner = [`button`, `button`].map((tag) => document.createElement(tag))
      host.attachShadow({ mode: `open` }).append(...inner)
      surface.append(host)
      attach_trap(surface)
      inner[shiftKey ? 1 : 0].focus()
      expect(document.activeElement).toBe(host)
      press_tab(shiftKey)
      expect(host.shadowRoot?.activeElement).toBe(inner[shiftKey ? 0 : 1])
      press_tab(shiftKey)
      expect(document.activeElement).toBe(shiftKey ? host : buttons[0])
    },
  )

  it(`orders and filters structural Tab candidates`, () => {
    const surface = create_element()
    surface.innerHTML = `
      <button id="three" tabindex="3"></button><button id="one" tabindex="1"></button>
      <button id="plain"></button><div tabindex="none"></div><button disabled></button><button tabindex="-1"></button>
      <input type="hidden" style="display: block"><button style="visibility: collapse"></button>
      <input type="radio" name="choice"><input id="checked" type="radio" name="choice" checked>
      <form><input type="radio" name="choice"><input id="form-checked" type="radio" name="choice" checked></form>
      <form><input type="radio" name="choice"><input type="radio" name="choice" checked disabled></form>
      <form id="owner"><input type="radio" name="choice"></form><input id="attr-owned" type="radio" name="choice" form="owner" checked>
      <details id="details" tabindex="0"><summary id="summary"></summary><button></button></details>
      <fieldset disabled><legend><button id="legend"></button></legend><button></button></fieldset>
      <div hidden><button></button></div>
      <div style="display: none"><button style="display: block"></button></div>
      <div style="visibility: hidden"><button id="visible" style="visibility: visible"></button></div>
    `
    attach_trap(surface)

    const expected_order = `three plain checked form-checked attr-owned details summary legend visible one`
    for (const id of expected_order.split(` `)) {
      press_tab()
      expect(document.activeElement).toBe(surface.querySelector(`#${id}`))
    }
  })

  it.each([
    [false, `plain`],
    [true, `plain`],
    [true, `fieldset`],
    [true, `summary`],
  ] as const)(
    `walks into an open shadow root (trap is host: %s, ancestor: %s)`,
    (is_host, ancestor) => {
      const { surface, buttons } = make_surface(1)
      if (ancestor === `fieldset`) {
        const fieldset = create_element(`fieldset`)
        fieldset.setAttribute(`disabled`, ``)
        fieldset.append(surface)
      } else if (ancestor === `summary`) {
        const details = create_element(`details`)
        const summary = document.createElement(`summary`)
        details.append(summary)
        summary.append(surface)
      }
      const host = is_host ? surface : document.createElement(`div`)
      const shadow = host.attachShadow({ mode: `open` })
      shadow.append(document.createElement(`button`))
      if (is_host) shadow.append(buttons[0])
      else buttons[0].before(host)

      attach_trap(surface)
      expect(shadow.activeElement).toBe(shadow.querySelector(`button`))
      press_tab()
      expect(is_host ? shadow.activeElement : document.activeElement).toBe(buttons[0])
    },
  )

  // an <a href> in an <svg> is tabbable, but an HTMLElement-typed indexOf misses the
  // SVGElement, so Tab jumped back to the edge instead of stepping to the neighbor
  it(`steps past an SVG focusable instead of jumping to the edge`, () => {
    const { surface, buttons } = make_surface()
    const svg = document.createElementNS(`http://www.w3.org/2000/svg`, `svg`)
    const svg_link = document.createElementNS(`http://www.w3.org/2000/svg`, `a`)
    svg_link.setAttribute(`href`, `#target`)
    svg.append(svg_link)
    buttons[0].after(svg)

    attach_trap(surface)
    svg_link.focus()
    expect(document.activeElement).toBe(svg_link)

    press_tab()
    expect(document.activeElement).toBe(buttons[1])
  })

  it(`resolves the initial focus selector inside the surface`, () => {
    const { surface, buttons } = make_surface()
    buttons[2].className = `wanted`
    create_element(`button`).focus()
    attach_trap(surface, { initial: `.wanted` })
    expect(document.activeElement).toBe(buttons[2])
  })

  it(`restores to the trigger, to a named element, or wherever the user moved it`, () => {
    const trigger = create_element(`button`)
    trigger.focus()
    const { surface } = make_surface()
    focus_trap()(surface)?.()
    expect(document.activeElement).toBe(trigger)

    const elsewhere = create_element(`button`)
    focus_trap({ restore: elsewhere })(surface)?.()
    expect(document.activeElement).toBe(elsewhere)

    // a deliberate move out during the trap's life outranks the recorded trigger
    trigger.focus()
    const cleanup = focus_trap()(surface)
    elsewhere.focus()
    cleanup?.()
    expect(document.activeElement).toBe(elsewhere)
  })

  it(`gives Tab to the innermost focused trap`, () => {
    const [outer, inner] = [make_surface(), make_surface()]
    attach_trap(outer.surface)
    const cleanup_inner = attach_trap(inner.surface, { initial: false })

    press_tab()
    expect(document.activeElement).toBe(outer.buttons[1])

    inner.buttons[0].focus()
    press_tab()
    expect(document.activeElement).toBe(inner.buttons[1])

    cleanup_inner?.()
    outer.buttons[0].focus()
    press_tab()
    expect(document.activeElement).toBe(outer.buttons[1])
  })

  // the trap listens on the document, so a surface never given focus must not confiscate
  // Tab: Nav pins a submenu while focus stays on the toggle outside it
  it(`leaves Tab alone while focus sits outside the trap`, () => {
    const { surface, buttons } = make_surface()
    const outside = create_element(`button`)
    outside.focus()

    attach_trap(surface, { initial: false })
    expect(document.activeElement).toBe(outside) // initial: false kept focus put

    const event = press_tab()
    expect(document.activeElement).toBe(outside) // not dragged into the surface
    expect(event.defaultPrevented).toBe(false) // the browser still gets its Tab

    // once focus is inside, the trap takes over again
    buttons[0].focus()
    press_tab()
    expect(document.activeElement).toBe(buttons[1])
  })

  it(`covers portalled parts of the same surface via include`, () => {
    const { surface, buttons } = make_surface(1)
    const portalled = create_element() // moved to body, no longer a descendant
    const portalled_button = document.createElement(`button`)
    portalled.append(portalled_button)
    attach_trap(surface, { include: [null, portalled] })
    expect(document.activeElement).toBe(buttons[0])
    press_tab()
    expect(document.activeElement).toBe(portalled_button)
  })

  it(`does nothing when disabled`, () => {
    const outside = create_element(`button`)
    outside.focus()
    expect(focus_trap({ disabled: true })(make_surface().surface)).toBeUndefined()
    expect(document.activeElement).toBe(outside)
    press_tab()
    expect(document.activeElement).toBe(outside)
  })

  // Layered modal: backdrop button beside a dialog; only the dialog is in the Tab cycle.
  const make_layer = () => {
    const layer = create_element()
    layer.innerHTML = `<button></button><section class="dialog"><button></button><button></button></section>`
    const [backdrop, first, last] = layer.querySelectorAll(`button`)
    const dialog = layer.querySelector(`section`)
    if (!dialog) throw new Error(`make_layer: missing dialog`)
    return { layer, backdrop, dialog, first, last }
  }

  it.each([`selector`, `element`, `function`] as const)(
    `root as %s keeps the sibling backdrop out of the Tab cycle`,
    (kind) => {
      const { layer, backdrop, dialog, first, last } = make_layer()
      const root =
        kind === `selector` ? `.dialog` : kind === `element` ? dialog : () => dialog
      attach_trap(layer, { root })

      expect(document.activeElement).toBe(first) // the backdrop is no longer reachable
      press_tab()
      expect(document.activeElement).toBe(last)
      press_tab()
      expect(document.activeElement).toBe(first) // wrapped, never onto the backdrop
      press_tab(true)
      expect(document.activeElement).toBe(last)

      // `root` narrows what Tab cycles, not what counts as inside: a focused backdrop
      // reading as outside would disarm Tab entirely
      backdrop.focus()
      expect(press_tab().defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(first)
    },
  )

  it(`resolves initial within root, and falls back to the node when root finds nothing`, () => {
    const { layer, dialog, last } = make_layer()
    const decoy = document.createElement(`button`)
    decoy.className = `wanted` // outside the root, so the selector must not reach it
    layer.prepend(decoy)
    last.className = `wanted`
    attach_trap(layer, { root: dialog, initial: `.wanted` })
    expect(document.activeElement).toBe(last)

    // with root resolving nothing, the whole node is the trap, backdrop included
    const unresolvable = make_layer()
    attach_trap(unresolvable.layer, { root: () => null })
    expect(document.activeElement).toBe(unresolvable.backdrop)
    press_tab()
    expect(document.activeElement).toBe(unresolvable.first)
  })

  it(`handles Escape only when configured and only in the innermost trap`, () => {
    const plain = make_surface()
    const cleanup_plain = attach_trap(plain.surface)
    expect(press_escape().defaultPrevented).toBe(false)
    cleanup_plain?.()

    const [outer, inner] = [make_surface(), make_surface()]
    const [on_outer, on_inner] = [vi.fn(), vi.fn()]
    attach_trap(outer.surface, { on_escape: on_outer })
    const cleanup_inner = attach_trap(inner.surface, { on_escape: on_inner })

    const event = press_escape()
    expect(on_inner).toHaveBeenCalledTimes(1)
    expect(on_outer).not.toHaveBeenCalled()
    // canceled on purpose so a native <dialog> around the surface needs a second Escape
    expect(event.defaultPrevented).toBe(true)

    cleanup_inner?.()
    press_escape()
    expect(on_outer).toHaveBeenCalledTimes(1)
    expect(on_inner).toHaveBeenCalledTimes(1)
  })

  it.each([`disabled`, `hidden`, `removed`])(
    `recapture skips remembered and initial targets made %s before it runs`,
    async (kind) => {
      const { surface, buttons } = make_surface()
      attach_trap(surface, { recapture: true, initial: buttons[2] })
      expect(document.activeElement).toBe(buttons[2])

      buttons[1].focus()
      const outside = create_element(`button`)
      expect(await focus_out_to(outside)).toBe(buttons[1])
      outside.focus()
      for (const button of buttons.slice(1)) {
        if (kind === `removed`) button.remove()
        else button.setAttribute(kind, ``)
      }
      await Promise.resolve()
      expect(document.activeElement).toBe(buttons[0])
    },
  )

  // a recapture re-resolves `root`, so one trap can inject its fallback tabindex into
  // several elements over its life and owes each a cleanup
  it(`takes the injected tabindex off every root it fell back to`, async () => {
    const surface = create_element()
    // no tabbables in either panel, so the root itself is the fallback focus target
    const panels = [document.createElement(`div`), document.createElement(`div`)]
    surface.append(...panels)
    let current = panels[0]

    const cleanup = attach_trap(surface, {
      root: () => current,
      recapture: true,
      restore: false,
    })
    expect(panels[0].getAttribute(`tabindex`)).toBe(`-1`)

    // the first panel goes away as focus leaves, so the recapture resolves the other
    current = panels[1]
    create_element(`button`).focus()
    panels[0].remove()
    await Promise.resolve()
    expect(panels[1].getAttribute(`tabindex`)).toBe(`-1`)

    cleanup?.()
    expect(panels.map((panel) => panel.hasAttribute(`tabindex`))).toEqual([false, false])
  })

  // Browsers run microtasks between a user move's focusout and focusin, with focus on body.
  // A destination in another shadow root reaches the focusout as that root's host.
  it.each([`a control in the trap`, `an included control in another shadow root`])(
    `recapture lets a user-initiated focus move land on %s`,
    async (destination) => {
      const { surface, buttons } = make_surface()
      const host = create_element()
      const included = document.createElement(`button`)
      host.attachShadow({ mode: `open` }).append(included)
      attach_trap(surface, { recapture: true, include: [included] })
      expect(document.activeElement).toBe(buttons[0])
      const [target, related] =
        destination === `a control in the trap`
          ? [buttons[1], buttons[1]]
          : [included, host]
      const refocus = vi.spyOn(buttons[0], `focus`)
      const active = vi
        .spyOn(document, `activeElement`, `get`)
        .mockReturnValue(document.body)
      buttons[0].dispatchEvent(
        new FocusEvent(`focusout`, { bubbles: true, relatedTarget: related }),
      )
      await Promise.resolve()
      active.mockRestore()
      target.focus()
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })
      expect(refocus).not.toHaveBeenCalled()
      expect(active_in(target)).toBe(target)
    },
  )

  // counterpart of the Tab holds_focus guard: a trap never given focus must not summon it
  it(`recapture stays out of focus moves that never touched the trap`, async () => {
    const { surface } = make_surface()
    const elsewhere = create_element(`button`)
    attach_trap(surface, { recapture: true, initial: false })

    create_element(`button`).focus() // a focus move that never touches the trap
    expect(await focus_out_to(elsewhere)).toBe(elsewhere)
  })

  it(`leaves escaped focus alone without recapture, and after teardown with it`, async () => {
    const { surface, buttons } = make_surface()
    const outside = create_element(`button`)

    const cleanup_plain = attach_trap(surface, { restore: false })
    buttons[1].focus()
    expect(await focus_out_to(outside)).toBe(outside) // no recapture by default
    cleanup_plain?.()

    const cleanup = focus_trap({ recapture: true, restore: false })(surface)
    buttons[1].focus()
    cleanup?.()
    expect(await focus_out_to(outside)).toBe(outside) // a torn-down trap stops recapturing
  })
})
