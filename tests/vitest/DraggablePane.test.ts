import DraggablePane from '#lib/DraggablePane.svelte'
import pane_source from '#lib/DraggablePane.svelte?raw'
import demo_page from '#root/src/routes/(demos)/(display)/draggable-pane/+page.md?raw'
import { createRawSnippet, tick, type ComponentProps } from 'svelte'
import { describe, expect, test, vi } from 'vite-plus/test'
import {
  click,
  create_element,
  doc_query,
  fire_input,
  hover,
  mock_rect,
  pointer_event,
  press_escape,
  press_key,
  render,
  stub_props,
  stub_resize_observer,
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
  const setup = async (props: PaneProps = {}) => {
    render(DraggablePane, { children, ...props })
    await tick()
    const pane = doc_query<HTMLDivElement>(`.draggable-pane`)
    // happy-dom skips the component stylesheet; mirror border-box so resizable's
    // box-model conversion matches the browser
    pane.style.boxSizing = `border-box`
    return {
      toggle: doc_query<HTMLButtonElement>(`button.pane-toggle`),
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
  const open_pane = async (props: PaneProps = {}) => {
    const refs = await setup(props)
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
    // closed_icon is Expand, open_icon is Cross — different paths, so the swap shows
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

  test(`closing hands focus inside the pane back to the toggle`, async () => {
    const { pane, toggle } = await open_pane()
    const field = document.createElement(`input`)
    pane.querySelector(`.pane-content`)?.append(field)
    field.focus()
    expect(document.activeElement).toBe(field)

    press_escape()
    await tick()
    expect(document.activeElement).toBe(toggle)
  })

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
  // height drag cannot freeze the pane's responsive width (and vice versa).
  test.each([
    [`both`, `right`, [545, 150], { width: `550px`, height: `` }],
    [`both`, `bottom`, [200, 395], { width: ``, height: `400px` }],
    [`width`, `right`, [545, 150], { width: `550px`, height: `` }],
    [`height`, `bottom`, [200, 395], { width: ``, height: `400px` }],
  ] as const)(
    `resize=%s dragging the %s strip sets the pane size`,
    async (resize, edge, [end_x, end_y], expected) => {
      const { pane } = await open_pane({ resize })
      mock_pane_rect(pane)

      drag(strip_of(pane, edge), [445, 295], [end_x, end_y])
      await tick()

      expect({ width: pane.style.width, height: pane.style.height }).toEqual(expected)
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

  // also pins that a resize reveals the reset control, as a drag does
  test(`the default max width caps natural size but not a manual viewport-safe resize`, async () => {
    mock_viewport(700, 500)
    const { pane } = await open_pane({ resize: `both` })
    mock_pane_rect(pane, 100, 50)
    expect(pane.style.maxWidth).toBe(default_max_width)
    expect(document.querySelector(`.reset-button`)).toBeNull()

    drag(corner_of(pane), [550, 350], [900, 900])
    await tick()

    // width caps at 700 - left 100 - margin 8 = 592 so the far edge stays visible; height
    // takes the full drag, since CSS `max-height` bounds it and a JS cap fought the gesture
    expect(pane.style.width).toBe(`592px`)
    expect(pane.style.height).toBe(`850px`)
    expect(pane.style.maxWidth).toBe(`calc(100vw - 16px)`)

    await click(`.reset-button`)
    expect(pane.style.width).toBe(``)
    expect(pane.style.height).toBe(``)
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
