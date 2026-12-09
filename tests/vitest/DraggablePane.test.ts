import DraggablePane from '#lib/DraggablePane.svelte'
import pane_source from '#lib/DraggablePane.svelte?raw'
import demo_page from '#root/src/routes/(demos)/(display)/draggable-pane/+page.md?raw'
import { createRawSnippet, tick, type ComponentProps } from 'svelte'
import { fromStore, writable } from 'svelte/store'
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test'
import {
  active_in,
  click,
  create_element,
  doc_query,
  emulate_fullscreen,
  fire_input,
  hover,
  mock_rect,
  pointer_event,
  press_escape,
  press_key,
  render,
  resize_observers,
  stub_props,
  stub_resize_observer,
  tree_query,
  tree_target,
  type TreeMode,
} from './index'
import TestPaneEscape from './TestPaneEscape.svelte'
import TestPaneExternalToggles from './TestPaneExternalToggles.svelte'

// Every drag/resize test works against the same 450x300 pane; only the origin varies.
const mock_pane_rect = (pane: HTMLElement, left = 0, top = 0) =>
  mock_rect(pane, { left, top, width: 450, height: 300 })

// The untouched default cap: 450px, but never wider than the viewport less its margins.
// happy-dom keeps the declaration verbatim, so these assert the string the component writes.
const default_max_width = `min(450px, calc(100vw - 16px))`

describe(`DraggablePane`, () => {
  // raw snippets render once, so this captures the payload; the reactive half is
  // asserted through the DOM below
  let last_pane_state: Record<string, unknown> = {}
  const children = createRawSnippet<[Record<string, unknown>]>((state) => ({
    render: () => {
      last_pane_state = state()
      return `<div data-testid="content">pane content</div>`
    },
  }))

  type PaneProps = Record<string, unknown>
  const setup = async (props: PaneProps = {}, mode: TreeMode = `light`) => {
    const target = tree_target(mode)
    render(DraggablePane, { children, ...props }, target)
    await tick()
    const pane = tree_query<HTMLDivElement>(target, `.draggable-pane`)
    // happy-dom skips the component stylesheet; mirror border-box so resizable's
    // box-model conversion matches the browser
    pane.style.boxSizing = `border-box`
    return {
      toggle: tree_query<HTMLButtonElement>(target, `button.pane-toggle`),
      // by class, not [role="dialog"]: the role is itself under test
      pane,
    }
  }

  // the tooltip attachment opens on a 100ms pointer delay, so poll rather than read once
  const tooltip_text = async (target: Element): Promise<string | null> => {
    hover(target)
    return (await vi.waitFor(() => doc_query(`.tooltip-content`))).textContent
  }

  const mock_viewport = (inner_width = 1000, inner_height = 500) =>
    stub_props(globalThis, { innerWidth: inner_width, innerHeight: inner_height })

  // for the tests that need no geometry mocked before the pane opens
  const open_pane = async (props: PaneProps = {}, mode: TreeMode = `light`) => {
    const refs = await setup(props, mode)
    await click(refs.toggle)
    return refs
  }

  // pointer_event sets isPrimary; a bare PointerEvent reads as a second finger
  const press = (target: EventTarget) =>
    target.dispatchEvent(pointer_event(`pointerdown`, 0, 0))
  // detail: 1 is a real pointer click; 0 skips the press-started-inside exemption
  const pointer_click = (target: EventTarget) =>
    target.dispatchEvent(new MouseEvent(`click`, { bubbles: true, detail: 1 }))
  // dismissal happens on release, so a dismissing gesture needs both halves; kept apart
  // from `press` because several tests assert on a lone pointerdown
  const press_release = (target: EventTarget) => {
    press(target)
    pointer_click(target)
  }
  const release_pointer = () => globalThis.dispatchEvent(pointer_event(`pointerup`, 0, 0))
  const is_open = (pane: HTMLElement) => pane.style.display === `grid`

  // the press-move-release both attachments listen for: the pane (resize) or handle (drag)
  const drag = (
    target: EventTarget,
    [start_x, start_y]: readonly number[],
    [end_x, end_y]: readonly number[],
  ) => {
    target.dispatchEvent(pointer_event(`pointerdown`, start_x, start_y))
    globalThis.dispatchEvent(pointer_event(`pointermove`, end_x, end_y))
    release_pointer()
  }
  const drag_by = (dx: number, dy: number) =>
    drag(doc_query(`.drag-handle`), [0, 0], [dx, dy])
  // resizable hit-tests nothing: pressing an edge strip is the only way in. happy-dom
  // paints nothing, so the corner's precedence is covered in playwright.
  const handle_of = (pane: HTMLElement, attribute: string, value: string) => {
    const handle = pane.querySelector<HTMLElement>(`[${attribute}="${value}"]`)
    if (!handle) throw new Error(`pane has no ${value} ${attribute}`)
    return handle
  }
  const strip_of = (pane: HTMLElement, edge: `right` | `bottom`) =>
    handle_of(pane, `data-resize-edge`, edge)
  const corner_of = (pane: HTMLElement) =>
    handle_of(pane, `data-resize-corner`, `bottom-right`)

  test(`toggle opens the pane, flips aria-expanded and swaps the icon`, async () => {
    const { toggle, pane } = await setup()
    expect(is_open(pane)).toBe(false)
    expect(toggle.getAttribute(`aria-expanded`)).toBe(`false`)
    // the always-mounted pane gets a generated id for the toggle to point at
    expect(pane.id).not.toBe(``)
    expect(toggle.getAttribute(`aria-controls`)).toBe(pane.id)
    expect(pane.getAttribute(`aria-label`)).toBe(`Draggable pane`)

    await click(toggle)
    expect(is_open(pane)).toBe(true)
    expect(toggle.getAttribute(`aria-expanded`)).toBe(`true`)
    // closed_icon is Expand, open_icon is Close — different paths, so the swap shows
    const open_path = doc_query(`button.pane-toggle path`).getAttribute(`d`)

    await click(toggle)
    expect(is_open(pane)).toBe(false)
    expect(doc_query(`button.pane-toggle path`).getAttribute(`d`)).not.toBe(open_path)
  })

  // the close button only exists once the pane has been moved
  test.each([
    [`trigger`, (toggle: HTMLElement) => toggle.click(), false],
    [`close`, () => doc_query<HTMLButtonElement>(`.close-button`).click(), true],
    [`pointer`, () => press_release(document.body), false],
    [`escape`, () => press_escape(), false],
  ] as const)(`opens, then closes via %s`, async (via, dismiss, has_been_dragged) => {
    const [on_open, on_close] = [vi.fn(), vi.fn()]
    const { toggle, pane } = await open_pane({ on_open, on_close, has_been_dragged })
    expect(on_open.mock.calls).toEqual([[{ via: `trigger` }]])

    dismiss(toggle)
    await tick()

    expect(is_open(pane)).toBe(false)
    expect([on_open.mock.calls.length, on_close.mock.calls]).toEqual([1, [[{ via }]]])
  })

  // dismiss_on undefined leaves the pane's own default in force, which is what pins it
  const mount_toggles = async (
    props: ComponentProps<typeof TestPaneExternalToggles> = {},
  ) => {
    render(TestPaneExternalToggles, props)
    await tick()
    return {
      pane: doc_query<HTMLDivElement>(`.draggable-pane`),
      checkbox: doc_query<HTMLInputElement>(`input[type="checkbox"]`),
      trigger: doc_query<HTMLButtonElement>(`[data-testid="pointerdown-trigger"]`),
    }
  }

  // a change event alone: no pointer gesture for click_outside to read as a dismissal
  const set_checked = (checkbox: HTMLInputElement, checked: boolean) =>
    fire_input(Object.assign(checkbox, { checked }), undefined, `change`)

  test.each([false, true])(
    `mounting with open=%s reports nothing; the bound prop reports programmatic`,
    async (initially_open) => {
      const [on_open, on_close] = [vi.fn(), vi.fn()]
      const { pane, checkbox } = await mount_toggles({
        open: initially_open,
        on_open,
        on_close,
      })
      expect([on_open.mock.calls, on_close.mock.calls]).toEqual([[], []])

      await set_checked(checkbox, !initially_open)
      await set_checked(checkbox, initially_open)
      expect(is_open(pane)).toBe(initially_open)
      expect(on_open.mock.calls).toEqual([[{ via: `programmatic` }]])
      expect(on_close.mock.calls).toEqual([[{ via: `programmatic` }]])
    },
  )

  // the first callback flips the state back once; the flip is a new change, reported in turn
  test.each([
    [`on_open closing`, true],
    [`on_close reopening`, false],
  ] as const)(`%s the pane reports the flip back`, async (_label, flip_on_open) => {
    const [on_open, on_close] = [vi.fn(), vi.fn()]
    const [first, second] = flip_on_open ? [on_open, on_close] : [on_close, on_open]
    const { pane, checkbox } = await mount_toggles({
      open: !flip_on_open,
      on_open,
      on_close,
    })
    first.mockImplementationOnce(() => void set_checked(checkbox, !flip_on_open))

    await click(doc_query<HTMLButtonElement>(`button.pane-toggle`))
    await tick()
    expect(is_open(pane)).toBe(!flip_on_open)
    expect([first.mock.calls, second.mock.calls]).toEqual([
      [[{ via: `trigger` }]],
      [[{ via: `programmatic` }]],
    ])
  })

  // why `release` is the default: dismissing on the press writes checked=false before the
  // click, whose activation flips it back and reopens the pane, uncloseable from that checkbox
  test.each([
    [`press`, true, `press`],
    [`release`, false, `release`],
    [`the default`, false, undefined],
  ] as const)(
    `dismiss_on=%s, an outside checkbox bound to open reopens the pane: %s`,
    async (_label, reopens, dismiss_on) => {
      const { pane, checkbox } = await mount_toggles({ dismiss_on, open: true })
      expect(is_open(pane)).toBe(true)

      press(checkbox)
      await tick() // the flush a browser gets between pointerdown and click
      await click(checkbox) // UA activation: flips checked, then fires click and change

      expect(is_open(pane)).toBe(reopens)
      expect(checkbox.checked).toBe(reopens)
    },
  )

  // `release` keeps a pane open during a bare press behind it, but closes an outside trigger
  // that opened on the same gesture. `press` has the inverse behavior.
  test.each([
    [`press`, true, false],
    [`release`, false, true],
  ] as const)(
    `dismiss_on=%s times outside pointer gestures`,
    async (dismiss_on, stays_open_after_click, stays_open_after_press) => {
      const { pane, trigger } = await mount_toggles({ dismiss_on })

      press(trigger)
      await tick()
      expect(is_open(pane)).toBe(true)
      pointer_click(trigger)
      await tick()
      expect(is_open(pane)).toBe(stays_open_after_click)

      // A second press opens in both modes; no click follows, as when panning behind the pane.
      press(trigger)
      await tick()
      expect(is_open(pane)).toBe(true)
      press(document.body)
      await tick()
      expect(is_open(pane)).toBe(stays_open_after_press)
    },
  )

  // `inside` spares a consumer-held trigger from both its press and its click
  test.each([`press`, `release`] as const)(
    `inside spares an outside control's press and click, dismiss_on=%s`,
    async (dismiss_on) => {
      const control = create_element(`button`)
      const { pane } = await open_pane({ inside: [control], dismiss_on })

      press_release(control)
      await tick()
      expect(is_open(pane)).toBe(true)

      press_release(document.body) // control: an unregistered element still dismisses
      await tick()
      expect(is_open(pane)).toBe(false)
    },
  )

  test(`persistent ignores an outside press but honors Escape`, async () => {
    const on_close = vi.fn()
    const { pane } = await open_pane({ persistent: true, on_close })

    press_release(document.body)
    await tick()
    expect(is_open(pane)).toBe(true)
    expect(on_close).not.toHaveBeenCalled()

    press_escape()
    await tick()
    expect(is_open(pane)).toBe(false)
    expect(on_close).toHaveBeenCalledWith({ via: `escape` })
  })

  test(`the pin button toggles persistence: pinned panes survive outside presses`, async () => {
    const { pane } = await open_pane()
    const pin = doc_query<HTMLButtonElement>(`.pin-button`)
    expect([pin.getAttribute(`aria-pressed`), pin.title]).toEqual([
      `false`,
      `Keep pane open on outside clicks`,
    ])
    await click(pin)
    expect(pin.getAttribute(`aria-pressed`)).toBe(`true`)
    press_release(document.body)
    await tick()
    expect(is_open(pane)).toBe(true)
    await click(pin)
    press_release(document.body)
    await tick()
    expect(is_open(pane)).toBe(false)
  })

  test(`the pin and a parent's bind:persistent stay in sync both ways`, async () => {
    render(TestPaneExternalToggles, { open: true })
    await tick()
    const pin = doc_query<HTMLButtonElement>(`.pin-button`)
    const parent_box = doc_query<HTMLInputElement>(`[data-testid="persistent"]`)
    await click(pin)
    const pinned = () => [pin.getAttribute(`aria-pressed`), parent_box.checked]
    expect(pinned()).toEqual([`true`, true])
    await click(parent_box)
    expect(pinned()).toEqual([`false`, false])
  })

  test.each([`light`, `open`] as const)(
    `closing hands focus inside the pane back to the toggle (%s DOM)`,
    async (mode) => {
      const { pane, toggle } = await open_pane({}, mode)
      const field = document.createElement(`input`)
      pane.querySelector(`.pane-content`)?.append(field)
      field.focus()
      expect(active_in(pane)).toBe(field)

      press_escape()
      await tick()
      expect(active_in(pane)).toBe(toggle)
    },
  )

  // The pane's Escape layer listens in capture phase, so without their own layer these
  // widgets never saw the key: it closed the whole pane instead of the dropdown or draft.
  const input = (selector: string) => doc_query<HTMLInputElement>(selector)
  const type_into = (selector: string, text: string) => async () => {
    input(selector).focus()
    await fire_input(input(selector), text, `input`)
  }
  type EscapeCase = {
    name: string
    widget: ComponentProps<typeof TestPaneEscape>[`widget`]
    arm: () => Promise<void>
    dismissed: () => boolean
    // the browser's own Escape close (an auto popover's close watcher), which a
    // prevented keydown never reaches
    native_close?: () => void
  }
  // a typed draft that Escape reverts to the committed value
  const draft = (
    widget: EscapeCase[`widget`],
    selector: string,
    text: string,
    committed: string,
  ): EscapeCase => ({
    name: widget,
    widget,
    arm: type_into(selector, text),
    dismissed: () => input(selector).value === committed,
  })
  test.each<EscapeCase>([
    {
      name: `multiselect`,
      widget: `multiselect`,
      arm: type_into(`.multiselect input[autocomplete]`, `a`),
      dismissed: () => !doc_query(`.multiselect`).classList.contains(`open`),
    },
    draft(`color`, `fieldset input[type="text"]`, `#00`, `#ff0000`),
    draft(`number`, `input[type="number"]`, `15`, `5`), // past max: stays a draft
    draft(`range`, `.range-slider input[type="number"]`, `4`, `2`),
    draft(`search`, `.settings-search input`, `row`, ``),
    {
      name: `json edit`,
      widget: `json`,
      arm: async () => {
        doc_query(`.json-value.editable`).dispatchEvent(
          new MouseEvent(`dblclick`, { bubbles: true }),
        )
        await tick()
        input(`.edit-input`).focus()
      },
      dismissed: () => !document.querySelector(`.edit-input`),
    },
    {
      name: `json selection`,
      widget: `json`,
      arm: async () => {
        const node = doc_query(`.json-node[data-path="n"]`)
        node.dispatchEvent(new MouseEvent(`click`, { bubbles: true, ctrlKey: true }))
        node.focus()
        await tick()
      },
      dismissed: () => !document.querySelector(`.json-node.selected`),
    },
    {
      name: `CommandMenu`,
      widget: `command`,
      arm: async () => {
        press_key(globalThis, `k`, { metaKey: true })
        await tick()
      },
      dismissed: () => !document.querySelector(`dialog`)?.open,
    },
    {
      name: `ActionMenu`,
      widget: `action`,
      arm: () => click(`[data-testid="menu-trigger"]`),
      dismissed: () => !document.querySelector(`menu`),
      native_close: () => doc_query(`menu`).hidePopover(),
    },
    {
      name: `Popover`,
      widget: `popover`,
      arm: () => click(`[data-testid="menu-trigger"]`),
      dismissed: () => !document.querySelector(`.popover`),
      native_close: () => doc_query(`.popover`).hidePopover(),
    },
  ])(
    `Escape in a $name dismisses it first, the pane second`,
    async ({ widget, arm, dismissed, native_close }) => {
      render(TestPaneEscape, { widget })
      await tick()
      const pane = doc_query<HTMLDivElement>(`.draggable-pane`)
      await arm()
      expect(dismissed()).toBe(false)

      const event = press_key(document.activeElement ?? document.body, `Escape`)
      if (!event.defaultPrevented) native_close?.()
      await tick()
      expect(dismissed()).toBe(true)
      expect(is_open(pane)).toBe(true)

      press_key(document.activeElement ?? document.body, `Escape`)
      await tick()
      expect(is_open(pane)).toBe(false)
    },
  )

  test(`Escape while closed leaves the pane alone and the key to the page`, async () => {
    const on_close = vi.fn()
    await setup({ on_close })

    expect(press_escape().defaultPrevented).toBe(false) // the key reaches the page
    await tick()
    expect(on_close).not.toHaveBeenCalled()
  })

  // The whole point of position="fixed": a toggle low on screen or hard against the
  // right edge must not park the pane off-viewport.
  test.each([
    // [description, toggle rect, expected left, top, --pane-viewport-clamp]
    // the top clamps to 500 - 180 - 8, leaving exactly that 180 below it
    [`bottom edge`, { left: 300, top: 400 }, `8px`, `312px`, `180px`],
    [`right edge`, { left: 970, top: 20 }, `542px`, `45px`, `447px`], // left = 1000 - 450 - 8
    [`no clamping needed`, { left: 600, top: 20 }, `175px`, `45px`, `447px`], // 620 - 450 + 5
  ])(`fixed positioning clamps against the %s`, async (_desc, rect, left, top, clamp) => {
    mock_viewport()
    const { toggle, pane } = await setup({ position: `fixed` })
    mock_rect(toggle, { ...rect, width: 20, height: 20 })
    mock_pane_rect(pane)

    await click(toggle)

    expect(pane.style.left).toBe(left)
    expect(pane.style.top).toBe(top)
    // the room left below the pane's top edge, which CSS min()s into its max-height
    expect(pane.style.getPropertyValue(`--pane-viewport-clamp`)).toBe(clamp)
  })

  // Out of the page's flow, a fixed pane must track its toggle through a scroll in any
  // scroller (a notebook's cell list), and leave with it rather than pin to the viewport edge.
  test(`a fixed pane follows its toggle through scrolls until dragged`, async () => {
    mock_viewport()
    const { toggle, pane } = await setup({ position: `fixed` })
    let toggle_top = 100
    toggle.getBoundingClientRect = () => new DOMRect(600, toggle_top, 20, 20)
    mock_pane_rect(pane)
    await click(toggle)
    expect(pane.style.top).toBe(`125px`)

    const scroll_to = async (top: number) => {
      toggle_top = top
      document.dispatchEvent(new Event(`scroll`))
      await new Promise(requestAnimationFrame)
    }
    await scroll_to(40)
    expect(pane.style.top).toBe(`65px`)
    await scroll_to(-60) // toggle above the viewport: the pane goes with it, unclamped
    expect(pane.style.top).toBe(`-35px`)
    // a nested scroller's scroll doesn't bubble: only a capturing listener hears it, and
    // one around the toggle moves it. Others (the pane's own content, a streaming log) move
    // nothing, so they re-measure nothing.
    toggle_top = 50
    toggle.parentElement?.dispatchEvent(new Event(`scroll`))
    await new Promise(requestAnimationFrame)
    expect(pane.style.top).toBe(`75px`)
    const reanchors = vi.spyOn(toggle, `getBoundingClientRect`)
    for (const scroller of [
      pane.querySelector(`[data-testid="content"]`),
      create_element(),
    ])
      scroller?.dispatchEvent(new Event(`scroll`))
    await new Promise(requestAnimationFrame)
    expect(reanchors).not.toHaveBeenCalled()

    await scroll_to(100)
    drag_by(30, 30)
    await tick()
    const dragged_top = pane.style.top
    await scroll_to(300)
    expect(pane.style.top).toBe(dragged_top) // a dragged pane stays where the user put it
  })

  // marimo renders widgets in a shadow root, whose scrollers' events stop at that root
  // scroll doesn't compose, so the pane must listen in every tree between it and the page
  test.each([`its own`, `an enclosing`] as const)(
    `a fixed pane in nested shadow roots follows scrolls in %s root`,
    async (which) => {
      mock_viewport()
      const outer = create_element().attachShadow({ mode: `open` })
      const host = document.createElement(`div`)
      outer.append(host)
      const inner = host.attachShadow({ mode: `open` })
      const container = document.createElement(`div`)
      inner.append(container)
      const scroller = which === `its own` ? container : host
      render(DraggablePane, { children, position: `fixed` }, container)
      await tick()
      const toggle = container.querySelector<HTMLButtonElement>(`button.pane-toggle`)
      const pane = container.querySelector<HTMLDivElement>(`.draggable-pane`)
      if (!toggle || !pane) throw new Error(`pane not rendered`)
      let toggle_top = 100
      toggle.getBoundingClientRect = () => new DOMRect(600, toggle_top, 20, 20)
      mock_pane_rect(pane)
      await click(toggle)
      toggle_top = 40
      scroller.dispatchEvent(new Event(`scroll`))
      await new Promise(requestAnimationFrame)
      expect(pane.style.top).toBe(`65px`)
    },
  )

  // stubbed on the pane, not the toggle: left/top resolve against the pane's own
  // containing block, and the two only coincide while nothing repositions the toggle
  test.each([
    [`start`, 605],
    [`end`, 175],
  ] as const)(
    `absolute positioning aligns %s against the pane's offsetParent`,
    async (align, left) => {
      const ancestor = create_element()
      mock_rect(ancestor, { left: 100, top: 50, width: 800, height: 600 })
      const { toggle, pane } = await setup({ align })
      stub_props(pane, { offsetParent: ancestor })
      mock_rect(toggle, { left: 700, top: 300, width: 20, height: 20 })
      mock_pane_rect(pane)

      await click(toggle)

      expect(pane.style.left).toBe(`${left}px`)
      expect(pane.style.top).toBe(`275px`) // 320 - 50 + 5
      // absolute panes scroll with the page, so no viewport cap is written
      expect(pane.style.getPropertyValue(`--pane-viewport-clamp`)).toBe(``)
    },
  )

  test(`falls back to document coordinates without a positioned ancestor`, async () => {
    stub_props(globalThis, { scrollX: 30, scrollY: 60 })
    const { toggle, pane } = await setup()
    stub_props(toggle, { offsetParent: null })
    mock_rect(toggle, { left: 700, top: 300, width: 20, height: 20 })
    mock_pane_rect(pane)

    await click(toggle)

    expect(pane.style.left).toBe(`305px`) // 720 - 450 + 5 + 30
    expect(pane.style.top).toBe(`385px`) // 320 + 5 + 60
  })

  test(`reset returns a dragged pane to its anchor and hides the controls`, async () => {
    const { toggle, pane } = await setup()
    mock_rect(toggle, { left: 500, top: 100, width: 20, height: 20 })
    mock_pane_rect(pane, 75, 125)

    await click(toggle)
    const place = () => [pane.style.left, pane.style.top]
    expect(place()).toEqual([`75px`, `125px`])
    expect(document.querySelector(`.reset-button`)).toBeNull()

    drag_by(60, 40)
    await tick()
    expect(place()).toEqual([`135px`, `165px`])

    await click(`.reset-button`)

    expect(place()).toEqual([`75px`, `125px`])
    // the controls hide again, which is the pane reporting has_been_dragged = false
    expect(document.querySelector(`.reset-button`)).toBeNull()
  })

  // resize_handle matters because the pane builds its own `resizable` attachment: without
  // the pass-through a fully translated pane still announced English separators
  test(`labels rename control buttons and resize handles, omitted keys fall back`, async () => {
    const { pane } = await open_pane({
      has_been_dragged: true,
      resize: `both`,
      labels: {
        close_pane: `Bereich schließen`,
        pane: `Einstellungen`,
        resize_handle: (edge: string) => `Kante ${edge}`,
      },
    })
    expect(pane.getAttribute(`aria-label`)).toBe(`Einstellungen`)

    const attrs = (selector: string) => {
      const btn = doc_query(selector)
      return [btn.getAttribute(`title`), btn.getAttribute(`aria-label`)]
    }
    expect(attrs(`.close-button`)).toEqual([`Bereich schließen`, `Bereich schließen`])
    expect(attrs(`.reset-button`)).toEqual([`Reset pane position`, `Reset pane position`])
    const strips = [...pane.querySelectorAll(`[data-resize-edge]`)]
    expect(strips.map((strip) => strip.getAttribute(`aria-label`))).toEqual([
      `Kante bottom`,
      `Kante right`,
    ])

    // the toggle's name and tooltip resolve from the same keys: close_pane while open,
    // open_pane while shut
    const toggle = doc_query(`button.pane-toggle`)
    expect(toggle.getAttribute(`aria-label`)).toBe(`Bereich schließen`)
    expect(await tooltip_text(toggle)).toBe(`Bereich schließen`)
  })

  test.each([
    [{ open_pane: `Bereich öffnen` }, `Bereich öffnen`],
    [{}, `Open pane`], // omitted key keeps the English default
  ])(`the shut toggle tooltip uses open_pane (%o)`, async (labels, expected) => {
    const { toggle } = await setup({ labels })
    expect(toggle.getAttribute(`aria-label`)).toBe(expected)
    expect(await tooltip_text(toggle)).toBe(expected)
  })

  // above the toggle: below it the tooltip would cover the pane it opens (and intercept clicks
  // there), beside it the neighboring toolbar buttons. Below only without room above, never beside.
  test.each([
    [`room above`, 40, `top`],
    [`at the viewport's top edge`, 0, `bottom`],
  ])(
    `the toggle tooltip opens above the toggle (%s: %s)`,
    async (_label, y, placement) => {
      mock_viewport()
      const { toggle } = await setup({ open: true })
      toggle.getBoundingClientRect = () =>
        DOMRect.fromRect({ x: 900, y, width: 24, height: 24 })
      await tooltip_text(toggle)
      expect(doc_query(`.custom-tooltip`).getAttribute(`data-placement`)).toBe(placement)
    },
  )

  test(`a drag reports through on_drag_start and data-dragging`, async () => {
    const on_drag_start = vi.fn()
    const { pane } = await open_pane({ on_drag_start })
    expect(pane.dataset.dragging).toBe(`false`)

    press(doc_query(`.drag-handle`))
    await tick()
    expect(on_drag_start).toHaveBeenCalledTimes(1)
    expect(pane.dataset.dragging).toBe(`true`)

    release_pointer()
    await tick()
    expect(pane.dataset.dragging).toBe(`false`)
  })

  // The toggle snippet exists because matterviz passes icons this library doesn't
  // bundle (Info, Filter, Export, Orbit), which Icon.svelte swaps for its Alert fallback
  test(`both snippets get the pane state, and toggle replaces the button content`, async () => {
    let toggle_state: Record<string, unknown> = {}
    const toggle = createRawSnippet<[Record<string, unknown>]>((state) => ({
      render: () => {
        toggle_state = state()
        return `<span data-testid="custom-toggle">custom</span>`
      },
    }))
    const { toggle: toggle_btn } = await setup({ open: true, toggle })

    const pane_state = { open: true, has_been_dragged: false, dragging: false }
    expect(last_pane_state).toEqual(pane_state)
    expect(toggle_state).toEqual(pane_state)
    expect(toggle_btn.querySelector(`[data-testid="custom-toggle"]`)).not.toBeNull()
    // The snippet replaces the bundled icon; the component still owns the button and ARIA state.
    expect(toggle_btn.querySelector(`svg`)).toBeNull()
    expect(toggle_btn.getAttribute(`aria-expanded`)).toBe(`true`)
    // its text names the toggle, so the default name stays off
    expect(toggle_btn.hasAttribute(`aria-label`)).toBe(false)
  })

  test.each([
    [`both`, [`bottom`, `right`], `8px`, `8px`, true],
    [`width`, [`right`], `8px`, ``, false],
    [`height`, [`bottom`], ``, `8px`, false],
    [`none`, [], ``, ``, false],
  ] as const)(
    `resize=%s configures edge strips, gutters and grip`,
    async (resize, expected_edges, padding_right, padding_bottom, has_grip) => {
      const { pane } = await setup({ resize })
      const strips = [...pane.querySelectorAll(`[data-resize-edge]`)]
      expect(strips.map((strip) => strip.getAttribute(`data-resize-edge`))).toEqual(
        expected_edges,
      )
      expect([pane.style.paddingRight, pane.style.paddingBottom]).toEqual([
        padding_right,
        padding_bottom,
      ])
      expect(Boolean(pane.querySelector(`.resize-grip`))).toBe(has_grip)
    },
  )

  // An edge strip writes only its own axis; the other stays with the stylesheet, so a
  // height drag cannot freeze the pane's responsive width (and vice versa). The height is
  // never written: the pane stays as tall as its content, and a drag only caps one whose
  // content scrolls (here 900px of it in a 0px box, or none) and only below the 300px the
  // pane is without a cap.
  test.each([
    [`both`, `right`, 900, [545, 150], { width: `550px`, cap: `` }],
    [`both`, `bottom`, 900, [200, 195], { width: ``, cap: `200px` }],
    [`both`, `bottom`, 900, [200, 395], { width: ``, cap: `` }],
    [`both`, `bottom`, 0, [200, 195], { width: ``, cap: `` }],
    [`width`, `right`, 900, [545, 150], { width: `550px`, cap: `` }],
    [`height`, `bottom`, 900, [200, 195], { width: ``, cap: `200px` }],
  ] as const)(
    `resize=%s dragging the %s strip over %ipx of content sets the pane size`,
    async (resize, edge, scrollHeight, [end_x, end_y], expected) => {
      const { pane } = await open_pane({ resize })
      mock_pane_rect(pane)
      stub_props(doc_query(`.pane-content`), { scrollHeight })

      drag(strip_of(pane, edge), [445, 295], [end_x, end_y])
      await tick()

      expect({
        width: pane.style.width,
        height: pane.style.height,
        cap: pane.style.getPropertyValue(`--pane-resized-height`),
      }).toEqual({ ...expected, height: `` })
      expect(pane.style.maxWidth).toBe(
        edge === `right` ? `calc(100vw - 16px)` : default_max_width,
      )
    },
  )

  test(`a narrow viewport preserves width until a horizontal resize changes it`, async () => {
    mock_viewport(400, 500)
    const { pane } = await open_pane({ resize: `both` })
    mock_pane_rect(pane)

    strip_of(pane, `right`).dispatchEvent(pointer_event(`pointerdown`, 445, 150))
    await tick()
    expect(pane.style.maxWidth).toBe(default_max_width)

    globalThis.dispatchEvent(pointer_event(`pointermove`, 600, 150))
    await tick()
    expect(pane.style.width).toBe(`450px`)

    globalThis.dispatchEvent(pointer_event(`pointermove`, 425, 150))
    await tick()
    expect(pane.style.width).toBe(`430px`)
    expect(pane.style.maxWidth).toBe(`max(calc(100vw - 16px), 430px)`)
    release_pointer()
  })

  // A caller's cap may follow state a resize changes: that must not rebuild the handles under
  // the pressed pointer
  test(`a max_width change mid-resize keeps the gesture going`, async () => {
    mock_viewport(1000, 500)
    const cap = writable<string | undefined>(`min(450px, 100cqw)`)
    const cap_state = fromStore(cap)
    // a getter, not setup()'s spread, so the pane reads the cap's changes
    render(DraggablePane, {
      children,
      resize: `width`,
      get max_width() {
        return cap_state.current
      },
    })
    await click(doc_query(`button.pane-toggle`))
    const pane = doc_query(`.draggable-pane`)
    pane.style.boxSizing = `border-box`
    mock_pane_rect(pane)
    const strip = strip_of(pane, `right`)

    strip.dispatchEvent(pointer_event(`pointerdown`, 445, 150))
    cap.set(undefined)
    await tick()
    expect(strip_of(pane, `right`)).toBe(strip)
    globalThis.dispatchEvent(pointer_event(`pointermove`, 545, 150))
    expect(pane.style.width).toBe(`550px`)
    release_pointer()
  })

  // also pins that a resize reveals the reset control, as a drag does
  test(`the default max width caps natural size but not a manual viewport-safe resize`, async () => {
    mock_viewport(700, 500)
    const { pane } = await open_pane({ resize: `both` })
    mock_pane_rect(pane, 100, 50)
    stub_props(doc_query(`.pane-content`), { scrollHeight: 900 })
    const height_cap = () => pane.style.getPropertyValue(`--pane-resized-height`)
    expect(pane.style.maxWidth).toBe(default_max_width)
    expect(document.querySelector(`.reset-button`)).toBeNull()

    drag(corner_of(pane), [550, 350], [900, 900])
    await tick()

    // width caps at 700 - left 100 - margin 8 = 592 so the far edge stays visible; a drag past
    // the pane's own height leaves no cap, CSS `max-height` bounds it
    expect(pane.style.width).toBe(`592px`)
    expect([pane.style.height, height_cap()]).toEqual([``, ``])
    expect(pane.style.maxWidth).toBe(`calc(100vw - 16px)`)

    await click(`.reset-button`)
    expect(pane.style.width).toBe(``)
    expect(height_cap()).toBe(``)
    expect(pane.style.maxWidth).toBe(default_max_width)
  })

  // any CSS px number caps the drag, not just the plain `\d+px` spelling
  test.each([`600px`, `6e2px`, ` 600.0px `])(
    `an explicit max_width=%p remains authoritative after resizing`,
    async (max_width) => {
      const { pane } = await open_pane({ resize: `width`, max_width })
      mock_pane_rect(pane)
      const right_strip = strip_of(pane, `right`)

      drag(right_strip, [450, 150], [700, 150])
      await tick()

      expect(pane.style.width).toBe(`600px`)
      expect(pane.style.maxWidth).toBe(max_width.trim())
      expect(right_strip.getAttribute(`aria-valuenow`)).toBe(`600`)
    },
  )

  // The visible grip is pointer-transparent decoration over the attachment's corner handle.
  test(`double-clicking the corner resets a manual resize`, async () => {
    const { pane } = await open_pane({ resize: `both` })
    mock_pane_rect(pane)

    drag(strip_of(pane, `right`), [445, 295], [545, 150])
    await tick()
    expect(pane.style.width).toBe(`550px`)

    corner_of(pane).dispatchEvent(pointer_event(`dblclick`, 445, 295))
    await tick()

    expect(pane.style.width).toBe(``)
    expect(pane.style.height).toBe(``)
    expect(pane.style.maxWidth).toBe(default_max_width)
  })

  // browsers synthesize a click even after a resize ending outside the pane; click_outside
  // exempts it because the pointerdown was inside, so no post-resize guard is needed
  test(`a resize released outside the pane does not dismiss it`, async () => {
    const on_close = vi.fn()
    const { pane } = await open_pane({ resize: `both`, on_close })
    mock_pane_rect(pane)

    // press the grab strip, drag past the pane, release over the page
    drag(strip_of(pane, `right`), [445, 150], [900, 150])
    pointer_click(document.body)
    await tick()

    expect(pane.style.width).toBe(`905px`) // the resize really happened
    expect(is_open(pane)).toBe(true)
    expect(on_close).not.toHaveBeenCalled()
  })

  test.each([
    [`absolute`, `175px`],
    [`fixed`, `142px`],
  ] as const)(
    `%s panes follow viewport, content and toggle size changes until dragged`,
    async (position, viewport_left) => {
      vi.useFakeTimers()
      const { created } = stub_resize_observer()
      mock_viewport()
      const window_listeners = vi.spyOn(globalThis, `addEventListener`)
      const { toggle, pane } = await setup({ position })
      // a closed pane has nothing to reanchor, so it must not listen for viewport resizes
      expect(window_listeners.mock.calls.map(([type]) => type)).not.toContain(`resize`)
      mock_rect(toggle, { left: 600, top: 20, width: 20, height: 20 })
      mock_pane_rect(pane)
      // a size the host restored onto the bound pane survives every re-anchor below
      Object.assign(pane.style, { width: `420px`, height: `300px` })
      await click(toggle)
      expect(pane.style.left).toBe(`175px`)
      const [{ observe, disconnect }] = created
      expect(observe.mock.calls).toEqual([
        [pane, { box: `border-box` }],
        [toggle, { box: `border-box` }],
      ])

      stub_props(globalThis, { innerWidth: 600 })
      globalThis.dispatchEvent(new Event(`resize`))
      vi.advanceTimersByTime(60)
      await tick()
      expect(pane.style.left).toBe(viewport_left) // Only fixed panes clamp to 600 - 450 - 8.
      stub_props(globalThis, { innerWidth: 1000 })

      // A delayed stylesheet or async content can change width without a window event.
      mock_rect(pane, { left: 0, top: 0, width: 300, height: 300 })
      created[0].fire()
      expect(pane.style.left).toBe(`325px`)

      mock_rect(toggle, { left: 600, top: 20, width: 40, height: 40 })
      created[0].fire()
      expect([pane.style.left, pane.style.top]).toEqual([`345px`, `65px`])
      expect([pane.style.width, pane.style.height]).toEqual([`420px`, `300px`])

      drag_by(20, 0)
      await tick()
      expect(disconnect).toHaveBeenCalledOnce()
      created[0].fire() // A queued notification must not undo a user's drag.
      stub_props(globalThis, { innerWidth: 900 })
      globalThis.dispatchEvent(new Event(`resize`))
      vi.advanceTimersByTime(60)
      await tick()
      expect(pane.style.left).toBe(`20px`)
    },
  )

  // === Absolute panes: staying within reach ===
  const mock_fullscreen = () => {
    const set_element = emulate_fullscreen()
    return (element: Element | null) => {
      set_element(element)
      document.dispatchEvent(new Event(`fullscreenchange`))
    }
  }
  // like a browser, deliver each new observation once (a microtask later)
  const stub_initial_resize_delivery = () =>
    stub_resize_observer((target, observer) =>
      queueMicrotask(() => {
        if (observer.targets.has(target)) observer.fire(target)
      }),
    )
  const px = (value: string) => Number(value.slice(0, -2))

  // `open`: in a widget's shadow root, which document.fullscreenElement shows only as the host
  test.each([
    [-600, -300, 4, 4, `light`],
    [700, 600, 676, 496, `light`],
    [4, 8, 580, 143, `light`],
    [4, 8, 580, 143, `open`],
  ] as const)(
    `an absolute pane stays in its container, keeps a manual place and stays on screen in fullscreen (drag by %s,%s)`,
    async (delta_x, delta_y, fullscreen_left, fullscreen_top, mode) => {
      const set_fullscreen = mock_fullscreen()
      stub_initial_resize_delivery()
      mock_viewport(1000, 700)
      const container = document.createElement(`div`)
      Object.assign(container.style, {
        position: `relative`,
        containerType: `inline-size`,
      })
      tree_target(mode).append(container)
      onTestFinished(() => container.remove())
      let container_width = 800
      container.getBoundingClientRect = () => new DOMRect(100, 100, container_width, 500)
      Object.defineProperties(container, {
        clientWidth: { get: () => container_width },
        offsetWidth: { value: 800 },
        offsetHeight: { value: 500 },
      })
      render(DraggablePane, { children }, container)
      await tick()
      const pane = tree_query<HTMLDivElement>(container, `.draggable-pane`)
      const toggle = tree_query<HTMLButtonElement>(container, `button.pane-toggle`)
      const control_tab = tree_query(container, `.draggable-pane > .control-tab`)
      Object.defineProperties(pane, {
        offsetParent: { get: () => container },
        offsetLeft: { get: () => Math.round(px(pane.style.left)) },
        offsetTop: { get: () => Math.round(px(pane.style.top)) },
      })
      let [scale, origin] = [1, 100]
      pane.getBoundingClientRect = () =>
        new DOMRect(
          origin + px(pane.style.left) * scale,
          origin + px(pane.style.top) * scale,
          300 * scale,
          200 * scale,
        )
      control_tab.getBoundingClientRect = () => {
        const { right, top } = pane.getBoundingClientRect()
        return new DOMRect(right, top, 20 * scale, 60 * scale)
      }
      toggle.getBoundingClientRect = () => new DOMRect(870, 100, 30, 30)
      await click(toggle)
      resize_observers.resize(container)
      const anchored_left = pane.offsetLeft
      // anchored, the tab would end at 925: the pane is shifted in to the container's 4px gap
      expect(control_tab.getBoundingClientRect().right).toBe(896)
      // the debounced viewport reanchor lands inside the container too, with no size change
      pane.style.left = `800px`
      globalThis.dispatchEvent(new Event(`resize`))
      await vi.waitFor(() => expect(control_tab.getBoundingClientRect().right).toBe(896))

      drag(
        tree_query(container, `.drag-handle`),
        [890, 150],
        [890 + delta_x, 150 + delta_y],
      )
      await tick()
      const manual_left = `${anchored_left + delta_x}px`
      expect(pane.style.left).toBe(manual_left)

      resize_observers.resize(container)
      await tick()
      expect(pane.style.left).toBe(manual_left)
      await click(toggle)
      await click(toggle)
      expect(pane.style.left).toBe(manual_left)
      // a container narrowing under it (a sidebar docking), even while closed, pulls it inside
      await click(toggle)
      container_width = 600
      await click(toggle)
      await tick()
      expect(control_tab.getBoundingClientRect().right).toBeLessThanOrEqual(696)
      expect(pane.getBoundingClientRect().left).toBeGreaterThanOrEqual(104)
      ;[container_width, pane.style.left] = [800, manual_left]

      // Another element entering fullscreen must not reposition this pane.
      const other_host = create_element()
      set_fullscreen(other_host)
      await tick()
      expect(pane.style.left).toBe(manual_left)
      other_host.remove()

      // Fullscreen may belong to an outer host of the container.
      const root = container.getRootNode()
      set_fullscreen(root instanceof ShadowRoot ? root.host : document.body)
      resize_observers.resize(container)
      await vi.waitFor(() => {
        const { left, top, bottom } = pane.getBoundingClientRect()
        expect([left, top]).toEqual([fullscreen_left, fullscreen_top])
        expect(control_tab.getBoundingClientRect().right).toBeLessThanOrEqual(996)
        expect(bottom).toBeLessThanOrEqual(696)
      })
      // Responsive pane_props can rewrite inline styles after the initial fullscreen layout.
      Object.assign(pane.style, { left: `1100px`, top: `800px` })
      await vi.waitFor(() => {
        const { left, top } = pane.getBoundingClientRect()
        expect([left, top]).toEqual([676, 496])
      })
      // Fractional insets under a scaled ancestor must converge, not bounce between rounded
      // offsetLeft/Top values on every MutationObserver delivery.
      ;[scale, origin] = [3, 100.75]
      container.getBoundingClientRect = () =>
        new DOMRect(origin, origin, 800 * scale, 500 * scale)
      Object.assign(pane.style, { left: `-1000.75px`, top: `-1000.75px` })
      await vi.waitFor(() => {
        const { left, top } = pane.getBoundingClientRect()
        expect([left, top]).toEqual([4, 4])
      })
      ;[scale, origin] = [1, 100]
      container.getBoundingClientRect = () => new DOMRect(100, 100, container_width, 500)
      const corrected = [pane.style.left, pane.style.top]
      container_width = 600 // leaving fullscreen narrows the container without pulling the pane in
      set_fullscreen(null)
      resize_observers.resize(container)
      await tick()
      expect([pane.style.left, pane.style.top]).toEqual(corrected)
      container_width = 800
      // a manual place is the user's: nothing else moves it outside fullscreen
      pane.style.left = `2000px`
      resize_observers.resize(container)
      await tick()
      expect(pane.style.left).toBe(`2000px`)

      await click(tree_query(container, `.reset-button`))
      resize_observers.resize(container)
      expect(pane.style.left).toBe(`${anchored_left}px`)
      expect(container.querySelector(`.reset-button`)).toBeNull()
    },
  )

  // Clipping hosts would cut the pane's bottom off out of reach, so it ends above the tightest
  // one that contains it: not one an absolute container escapes, nor any above a fixed
  // container or a scroller (the user can reach the rest). The body clips like an app shell,
  // at the viewport. A clipping edge stays a hard limit however little room it leaves.
  // Fullscreen on the outer host drops its cap and all above it. Fixed panes escape clipping
  // and keep their own viewport cap.
  // The last row repeats the third in a widget's shadow root, where document.fullscreenElement
  // is the host, so only the outer host's own tree can tell it went fullscreen.
  test.each([
    [`visible`, `hidden`, `relative`, `426px`, `376px`, `26px`, `426px`, `light`],
    [`visible`, `clip`, `relative`, `426px`, `376px`, `26px`, `426px`, `light`],
    [`hidden`, `hidden`, `relative`, `326px`, `276px`, `0px`, `426px`, `light`],
    [`hidden`, `auto`, `relative`, ``, ``, ``, ``, `light`],
    [`visible`, `visible`, `relative`, `526px`, `526px`, `526px`, ``, `light`],
    [`visible`, `hidden`, `absolute`, `526px`, `526px`, `526px`, ``, `light`],
    [`hidden`, `hidden`, `fixed`, ``, ``, ``, ``, `light`],
    [`hidden`, `hidden`, `relative`, `326px`, `276px`, `0px`, `426px`, `open`],
  ] as const)(
    `absolute pane cap with outer overflow-y: %s, card overflow-y: %s, container %s`,
    async (
      outer_y,
      card_y,
      container_position,
      clamp,
      shrunk_clamp,
      tight_clamp,
      fullscreen_clamp,
      mode,
    ) => {
      const set_fullscreen = mock_fullscreen()
      stub_initial_resize_delivery()
      mock_viewport(1000, 700)
      let shrink = 0
      const [outer, card] = [500, 600].map((bottom, idx) => {
        const host = document.createElement(`div`)
        host.style.overflowY = [outer_y, card_y][idx]
        host.getBoundingClientRect = () => new DOMRect(0, 0, 800, bottom - shrink)
        return host
      })
      const container = document.createElement(`div`)
      tree_target(mode).append(outer)
      outer.append(card)
      card.append(container)
      document.body.style.overflowY = `hidden`
      onTestFinished(() => {
        outer.remove()
        document.body.style.overflowY = ``
      })
      container.style.cssText = `position: ${container_position}; container-type: inline-size`
      // an absolute container's containing block is the outer host, past the card
      Object.defineProperty(container, `offsetParent`, { get: () => outer })
      container.getBoundingClientRect = () => new DOMRect(0, 50, 800, 400)
      render(DraggablePane, { children }, container)
      await tick()
      const pane = tree_query<HTMLDivElement>(container, `.draggable-pane`)
      const pane_clamp = () => pane.style.getPropertyValue(`--pane-viewport-clamp`)
      Object.defineProperty(pane, `offsetParent`, { get: () => container })
      pane.getBoundingClientRect = () => new DOMRect(400, 170, 300, 900)
      await click(tree_query(container, `button.pane-toggle`))
      expect(pane_clamp()).toBe(clamp)

      // the card is observed whenever it clips, so shrinking it re-caps the pane; one that
      // doesn't clip is not watched, and the re-check through the container changes nothing
      const card_clips =
        [`hidden`, `clip`].includes(card_y) && container_position === `relative`
      expect(resize_observers.observed().has(card)).toBe(card_clips)
      const resize_card = () => resize_observers.resize(card_clips ? card : container)
      shrink = 50
      resize_card()
      expect(pane_clamp()).toBe(shrunk_clamp)
      // a clipping edge just below the pane top is a hard limit: no 150px floor past it
      shrink = 400
      resize_card()
      expect(pane_clamp()).toBe(tight_clamp)

      shrink = 0
      set_fullscreen(outer)
      resize_observers.resize(container)
      expect(pane_clamp()).toBe(fullscreen_clamp)
    },
  )

  test(`a fixed pane ignores its container and fullscreen, keeping its own viewport clamp`, async () => {
    const set_fullscreen = mock_fullscreen()
    const { created } = stub_initial_resize_delivery()
    mock_viewport()
    const container = create_element(`div`, {
      containerType: `inline-size`,
      overflowY: `hidden`,
    })
    onTestFinished(() => container.remove())
    container.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100)
    render(DraggablePane, { children, position: `fixed` }, container)
    await tick()
    const pane = doc_query<HTMLDivElement>(`.draggable-pane`)
    const toggle = doc_query<HTMLButtonElement>(`button.pane-toggle`)
    mock_rect(toggle, { left: 600, top: 20, width: 20, height: 20 })
    mock_pane_rect(pane)
    await click(toggle)
    const place = () => [
      pane.style.left,
      pane.style.top,
      pane.style.getPropertyValue(`--pane-viewport-clamp`),
    ]
    expect(place()).toEqual([`175px`, `45px`, `447px`])
    // only the reanchor observer exists: nothing watches the container or its clippers
    expect(created.flatMap(({ targets }) => [...targets])).toEqual([pane, toggle])
    // hanging off the right edge in fullscreen, where an absolute pane is pulled back in
    mock_pane_rect(pane, 900)
    set_fullscreen(document.body)
    // past the frame an absolute pane's correction waits for
    await new Promise<void>((resolve) => void setTimeout(resolve, 50))
    expect(place()).toEqual([`175px`, `45px`, `447px`])
  })

  test(`spreads consumer props (icon_props included) without losing its own class, role or click`, async () => {
    const onclick = vi.fn()
    const pane_props = {
      class: `consumer-pane`,
      id: `my-pane`,
      'data-resize': `both`,
      'aria-label': `Structure controls`,
    }
    const toggle_props = { class: `consumer-toggle`, title: `Options`, onclick }
    // Omit'd from the prop types; set reflectively to cover untyped JS consumers
    Reflect.set(pane_props, `role`, `region`)
    Reflect.set(pane_props, `aria-modal`, `true`)
    Reflect.set(toggle_props, `type`, `submit`)
    const icon_props = { width: 20, height: 20, class: `consumer-icon` }
    const { toggle, pane } = await setup({ pane_props, toggle_props, icon_props })

    expect(pane.id).toBe(`my-pane`)
    // a caller's id stays the toggle's aria-controls target
    expect(toggle.getAttribute(`aria-controls`)).toBe(`my-pane`)
    expect(
      toggle.querySelector(`svg.consumer-icon[width="20"][height="20"]`),
    ).not.toBeNull()
    // role, aria-modal, data-resize and type sit after the spread so a consumer cannot
    // clobber them into broken semantics (lost dialog role, trapped SRs, form-posting toggle)
    expect([pane.getAttribute(`role`), pane.dataset.resize]).toEqual([`dialog`, `none`])
    expect(pane.getAttribute(`aria-modal`)).toBe(`false`)
    expect(toggle.getAttribute(`type`)).toBe(`button`)
    // aria-label sits before the spread, so a page with several panes can rename them apart
    expect(pane.getAttribute(`aria-label`)).toBe(`Structure controls`)
    // toc-exclude: Toc skips excluded subtrees, so pane chrome stays out of a page's contents
    for (const cls of [`draggable-pane`, `consumer-pane`, `toc-exclude`]) {
      expect(pane.classList).toContain(cls)
    }
    expect([...toggle.classList]).toEqual(
      expect.arrayContaining([`pane-toggle`, `consumer-toggle`]),
    )

    // The spread precedes the component's onclick, so chaining must preserve the caller's handler.
    await click(toggle)
    expect(onclick).toHaveBeenCalledOnce()
    expect(pane.style.display).toBe(`grid`) // The component's handler still opened it.
  })

  // fields default to the pane font at one size, grow along a row label without a zero flex
  // basis (which squashed them in column labels) and take their spacing from the label gap,
  // not a margin on top of it. happy-dom ignores nested CSS, so this reads the rules.
  test(`default field styles: pane font, label gap, no margin or squashing flex basis`, () => {
    // the body of the rule whose selector starts with `selector`
    const rule_body = (selector: string) => {
      const start = pane_source.indexOf(`{`, pane_source.indexOf(selector))
      return pane_source.slice(start + 1, pane_source.indexOf(`}`, start))
    }
    expect(pane_source).toContain(
      `--pane-field-size: var(--pane-input-font-size, 0.85em);`,
    )
    const font_rule = rule_body(`--pane-field-size: var(`)
    expect(font_rule).toMatch(/font: inherit;\s*font-size: var\(--pane-field-size\);/)
    expect(pane_source).toMatch(/:not\(\s*\.multiselect \*\s*\)/) // MultiSelect sizes its own input
    const row_rule = rule_body(`:where(label > input[type='text'], label > select`)
    expect(row_rule).toContain(`flex-grow: 1;`)
    for (const selector of [
      `:where(label > input[type='text'], .setting`,
      `:where(select) {`,
    ]) {
      expect(rule_body(selector)).not.toMatch(/flex: 1|margin|font-size/)
    }
    expect(rule_body(`:where(:is(label, .setting):has(`)).toContain(`column-gap: 5pt;`)
  })

  // the demo page's Styling section is the only list of these, so an unmentioned var is
  // a knob nobody can find
  test(`every --pane-* custom property the styles read is documented`, () => {
    const declared = new Set(
      [...pane_source.matchAll(/var\(\s*(?<prop>--pane-[\w-]+)/gu)].map(
        (match) => match.groups?.prop ?? ``,
      ),
    )
    expect(declared.size).toBeGreaterThan(10)

    // --pane-toggle-* vars are covered by the wildcard the page names them under
    const undocumented = [...declared].filter(
      (prop) => !prop.startsWith(`--pane-toggle-`) && !demo_page.includes(prop),
    )
    expect(undocumented).toEqual([])
  })
})
