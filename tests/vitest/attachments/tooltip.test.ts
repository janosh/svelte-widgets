import type { TooltipOptions } from '#lib/attachments/index.ts'
import { escape_layer, tooltip } from '#lib/attachments/index.ts'
import { flushSync } from 'svelte'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vite-plus/test'
import {
  create_element,
  doc_query,
  escape_key,
  hover as pointer_over,
  mock_rect,
  pointer_event,
  press_escape,
  press_key,
  render,
  stub_props,
  tree_target,
} from '../index.ts'
import TooltipRerunHarness from './TooltipRerunHarness.svelte'

describe(`tooltip manager`, () => {
  beforeEach(() => {
    vi.useFakeTimers()
    stub_props(globalThis, { innerWidth: 1000, innerHeight: 800 })
  })

  const attach_tooltip = (
    element: HTMLElement,
    options: TooltipOptions = {},
  ): (() => void) => {
    if (!Object.hasOwn(element, `getBoundingClientRect`))
      mock_rect(element, { left: 100, top: 100, width: 80, height: 30 })
    // an explicit `strategy: undefined` keeps the top-layer default
    if (!Object.hasOwn(options, `strategy`)) options.strategy = `absolute`
    options.open_delay_ms ??= 0
    options.close_delay_ms ??= 0
    const cleanup = tooltip(options)(element)
    if (!cleanup) throw new Error(`tooltip did not return cleanup`)
    onTestFinished(cleanup)
    return cleanup
  }

  const register_tooltip = (title: string, options: TooltipOptions = {}) => {
    const element = create_element(`button`)
    element.title = title
    return { cleanup: attach_tooltip(element, options), element }
  }

  const from_html = (html: string): HTMLElement => {
    const wrapper = create_element()
    wrapper.innerHTML = html
    return doc_query(`[title], [aria-label]`)
  }

  const append_child = (root: HTMLElement, attribute: string, value: string) => {
    const child = document.createElement(`button`)
    child.setAttribute(attribute, value)
    root.append(child)
    mock_rect(child, { left: 120, top: 120, width: 80, height: 30 })
    return child
  }

  const pointer_out = (
    element: HTMLElement,
    related_target: EventTarget = document.body,
  ) => {
    const init = { pointerType: `mouse`, relatedTarget: related_target }
    element.dispatchEvent(pointer_event(`pointerout`, 110, 110, init))
    vi.advanceTimersByTime(0)
  }
  const focus_in = (element: HTMLElement) =>
    element.dispatchEvent(new FocusEvent(`focusin`, { bubbles: true }))
  const focus_out = (element: HTMLElement) => {
    element.dispatchEvent(
      new FocusEvent(`focusout`, { bubbles: true, relatedTarget: document.body }),
    )
    vi.advanceTimersByTime(0)
  }

  // the manager tracks the last input on the document to tell keyboard from mouse focus
  const press_tab = () => press_key(document.body, `Tab`)

  const visible_text = () =>
    document.querySelector(`.custom-tooltip:not([hidden])`)?.textContent ?? null
  const visible_tooltip = (): HTMLElement => {
    const tooltip_el = doc_query(`.custom-tooltip`)
    expect(tooltip_el.hidden).toBe(false)
    return tooltip_el
  }

  const show_tooltip = (options: TooltipOptions = {}, title = `Tooltip content`) => {
    const { cleanup, element } = register_tooltip(title, options)
    pointer_over(element)
    return { cleanup, element, tooltip_el: visible_tooltip() }
  }

  // the registry outlives a retry of the same test, so defining twice would throw
  const define_once = (tag_name: string, element_class: CustomElementConstructor) => {
    if (!customElements.get(tag_name)) customElements.define(tag_name, element_class)
    return tag_name
  }

  const mock_tooltip_rect = (width: number, height: number) => {
    const original = HTMLElement.prototype.getBoundingClientRect
    return vi
      .spyOn(HTMLElement.prototype, `getBoundingClientRect`)
      .mockImplementation(function (this: HTMLElement) {
        if (!this.classList.contains(`custom-tooltip`)) return original.call(this)
        return new DOMRect(0, 0, width, height)
      })
  }

  it.each([
    [`title`, `From title`],
    [`aria-label`, `From aria`],
    [`data-title`, `From data`],
  ])(
    `resolves %s content; repeated cleanup closes once and restores the trigger`,
    async (attribute, expected) => {
      const element = create_element(`button`)
      element.setAttribute(attribute, expected)
      const initial_html = element.outerHTML
      const [on_open, on_close] = [vi.fn(), vi.fn()]
      const cleanup = attach_tooltip(element, { on_open, on_close })
      pointer_over(element)

      expect(doc_query(`.tooltip-content`).textContent).toBe(expected)
      cleanup()
      cleanup()
      await Promise.resolve() // an open tooltip's close waits a microtask for a re-attach
      expect(element.outerHTML).toBe(initial_html) // a stripped title is back, unnamed again
      expect(on_open).toHaveBeenCalledExactlyOnceWith({
        trigger: element,
        via: `pointer`,
      })
      expect(on_close).toHaveBeenCalledExactlyOnceWith({
        trigger: element,
        via: `visibility`,
      })
    },
  )

  // Svelte re-runs an attachment whose options changed: the old cleanup, then the new
  // attach in the same task. An open tooltip must survive that (WCAG 1.4.13). The first
  // attach is absolute unless a row's last entry overrides it; the top-layer default and an
  // explicit `top-layer` are one strategy.
  it.each<[string, TooltipOptions | null, string | null, TooltipOptions?]>([
    [`new content`, { content: `Two` }, `Two`],
    [
      `the default strategy made explicit`,
      { content: `Two`, strategy: `top-layer` },
      `Two`,
      { strategy: undefined },
    ],
    [
      `an explicit top-layer strategy left to the default`,
      { content: `Two`, strategy: undefined },
      `Two`,
      { strategy: `top-layer` },
    ],
    [`a hidden arrow`, { content: `One`, show_arrow: false }, `One`],
    [`emptied content`, { content: `` }, null],
    [`disabled`, { content: `One`, disabled: true }, null],
    [`another strategy`, { content: `One`, strategy: `fixed` }, null],
    [`a trigger refusing its hover`, { content: `One`, trigger: `focus` }, null],
    [`no re-attach`, null, null],
  ])(
    `re-attaching an open tooltip with %s`,
    async (_desc, next, expected_text, first) => {
      const element = create_element(`button`)
      const [on_open, on_close] = [vi.fn(), vi.fn()]
      const cleanup = attach_tooltip(element, {
        content: `One`,
        ...first,
        on_open,
        on_close,
      })
      pointer_over(element)
      cleanup()
      if (next) attach_tooltip(element, { ...next, on_open, on_close })
      else expect(visible_text()).toBe(`One`) // the close waits a microtask for a re-attach
      await Promise.resolve()
      expect(visible_text()).toBe(expected_text)
      if (expected_text) {
        const arrow = document.querySelector(`.custom-tooltip-arrow`)
        expect(arrow !== null).toBe(!(next && `show_arrow` in next))
      }
      expect(on_open).toHaveBeenCalledOnce()
      expect(on_close.mock.calls).toEqual(
        expected_text === null ? [[{ trigger: element, via: `visibility` }]] : [],
      )
    },
  )

  it(`a delegated root re-attached while open keeps its child's new title stripped`, async () => {
    const root = create_element(`div`)
    const child = append_child(root, `title`, `A`)
    const on_close = vi.fn()
    const cleanup = attach_tooltip(root, { on_close })
    pointer_over(child)
    expect(visible_text()).toBe(`A`)
    child.title = `B`
    cleanup()
    const final_cleanup = attach_tooltip(root, { on_close })
    await Promise.resolve()
    expect([visible_text(), child.getAttribute(`title`)]).toEqual([`B`, null])
    expect(on_close).not.toHaveBeenCalled()
    final_cleanup()
    await Promise.resolve()
    expect(child.title).toBe(`B`)
  })

  it.each([
    [`a selector it no longer matches`, false, `.nope`],
    // an ancestor's delegated tooltip would claim the child, but only the same root adopts
    [`a delegated ancestor`, true, undefined],
  ])(
    `a delegated tooltip re-registered by %s closes`,
    async (_desc, on_parent, delegate) => {
      const parent = create_element()
      const root = document.createElement(`div`)
      parent.append(root)
      const child = append_child(root, `title`, `A`)
      const on_close = vi.fn()
      const cleanup = attach_tooltip(root, { on_close })
      pointer_over(child)
      cleanup()
      attach_tooltip(on_parent ? parent : root, { delegate, on_close })
      await Promise.resolve()
      expect(visible_text()).toBeNull()
      expect([child.title, child.getAttribute(`aria-label`)]).toEqual([`A`, null])
      expect(on_close).toHaveBeenCalledOnce()
    },
  )

  it(`stays open when a Svelte attachment re-runs with new content`, async () => {
    const on_close = vi.fn()
    onTestFinished(render(TooltipRerunHarness, { on_close }))
    const [trigger, change] = document.querySelectorAll(`button`)
    pointer_over(trigger)
    expect(visible_text()).toBe(`One`)
    change.click()
    flushSync()
    await Promise.resolve()
    expect(visible_text()).toBe(`Two`)
    expect(on_close).not.toHaveBeenCalled()
  })

  // aria-label names a control for assistive tech, so it only shows where nothing else does
  it.each([
    [`a title repeating the text`, `<button title="Save"> <b>Save</b> </button>`, false],
    [`a title adding to the text`, `<button title="Save all">Save</button>`, true],
    [`an icon button's aria-label`, `<button aria-label="Remove"></button>`, true],
    [`an aria-label beside text`, `<button aria-label="Remove">x</button>`, false],
    [`a checkbox's aria-label`, `<input type="checkbox" aria-label="Remove">`, false],
  ])(`shows %s in %s: %s`, (_case, html, shows) => {
    const element = from_html(html)
    attach_tooltip(element)
    pointer_over(element)
    expect(visible_text() !== null).toBe(shows)
  })

  it(`shows a title repeating text that is truncated in a child`, () => {
    const element = from_html(`<button title="Save"> <span>Save</span> </button>`)
    stub_props(element.children[0], { scrollWidth: 200 })
    attach_tooltip(element)
    pointer_over(element)
    expect(visible_text()).toBe(`Save`)
  })

  it(`a focus-only tooltip leaves hovers to an enclosing hover tooltip`, () => {
    const outer = create_element()
    const inner = document.createElement(`button`)
    outer.append(inner)
    attach_tooltip(outer, { content: `Outer`, trigger: `hover` })
    attach_tooltip(inner, { content: `Inner`, trigger: `focus` })
    pointer_over(inner)
    expect(doc_query(`.tooltip-content`).textContent).toBe(`Outer`)
    pointer_out(inner)
    focus_in(inner)
    expect(doc_query(`.tooltip-content`).textContent).toBe(`Inner`)
  })

  it.each([`manual`, `bogus`])(
    `rejects unsupported trigger=%s before changing the title`,
    (trigger) => {
      const element = create_element(`button`)
      element.title = `Description`
      expect(() => tooltip({ trigger } as unknown as TooltipOptions)(element)).toThrow(
        `tooltip trigger must be`,
      )
      expect(element.title).toBe(`Description`)
    },
  )

  it(`reads disabled from the options on each event`, () => {
    const options: TooltipOptions = { content: `Late`, disabled: true }
    const element = create_element(`button`)
    attach_tooltip(element, options)
    pointer_over(element)
    expect(visible_text()).toBeNull()
    options.disabled = false
    pointer_over(element)
    expect(visible_text()).toBe(`Late`)
  })

  // a re-inserted element loses its scroll position
  it.each([`title`, `aria-label`])(
    `keeps the content element mounted when an open tooltip's text changes via %s`,
    async (attribute) => {
      const element = create_element(`button`)
      element.setAttribute(attribute, `Before`)
      attach_tooltip(element)
      pointer_over(element)
      const content = doc_query(`.tooltip-content`)
      const removed: Node[] = []
      const observer = new MutationObserver((records) =>
        removed.push(...records.flatMap((record) => [...record.removedNodes])),
      )
      observer.observe(doc_query(`.custom-tooltip`), { childList: true })
      onTestFinished(() => observer.disconnect())
      content.scrollTop = 80
      element.setAttribute(attribute, `After`)
      await Promise.resolve()
      expect(visible_text()).toBe(`After`)
      await vi.advanceTimersByTimeAsync(20)
      expect(content.scrollTop).toBe(80)
      expect(removed).not.toContain(content)
    },
  )

  // Svelte re-attaches when `disabled` flips, so that's what each toggle simulates here
  it(`disabled holds the title, never opens, and closes an open tooltip`, async () => {
    const outer = create_element()
    attach_tooltip(outer, { content: `Outer`, trigger: `hover` })
    const element = document.createElement(`button`)
    element.title = `Native`
    outer.append(element)
    mock_rect(element, { left: 100, top: 100, width: 80, height: 30 })
    const [on_open, on_close] = [vi.fn(), vi.fn()]
    let cleanup = attach_tooltip(element, { on_open, on_close })
    pointer_over(element)
    expect(visible_text()).toBe(`Native`)

    cleanup()
    cleanup = attach_tooltip(element, { on_open, on_close, disabled: true })
    await Promise.resolve() // the old registration's release closes it
    expect(on_close).toHaveBeenLastCalledWith({ trigger: element, via: `visibility` })
    expect(element.hasAttribute(`title`)).toBe(false)
    focus_in(element)
    // unclaimed, so the enclosing tooltip takes the hover
    pointer_over(element)
    expect(visible_text()).toBe(`Outer`)
    expect([on_open.mock.calls.length, on_close.mock.calls.length]).toEqual([1, 1])

    pointer_out(element)
    focus_out(element)
    cleanup()
    expect(element.title).toBe(`Native`)
    attach_tooltip(element, { on_open, on_close })
    pointer_over(element)
    expect(visible_text()).toBe(`Native`)
  })

  it(`gives explicit content precedence and treats an empty result as disabled`, () => {
    pointer_over(register_tooltip(`Native`, { content: `Explicit` }).element)
    expect(doc_query(`.tooltip-content`).textContent).toBe(`Explicit`)

    const empty = create_element(`button`)
    empty.setAttribute(`aria-label`, `Fallback must not win`)
    attach_tooltip(empty, { content: () => `` })
    pointer_over(empty)
    const tooltip_el = doc_query(`.custom-tooltip`)
    expect([tooltip_el.hidden, tooltip_el.style.display]).toEqual([true, `none`])
  })

  it.each([{}, { content: undefined }])(`delegates with absent content %j`, (options) => {
    const root = create_element()
    attach_tooltip(root, options)
    const child = append_child(root, `title`, `Dynamic child`)

    pointer_over(child)
    expect(doc_query(`.tooltip-content`).textContent).toBe(`Dynamic child`)
    expect(child.hasAttribute(`title`)).toBe(false)
    expect(child.getAttribute(`aria-label`)).toBe(`Dynamic child`)
    pointer_out(child)
    expect(child.title).toBe(`Dynamic child`)
    expect(child.hasAttribute(`aria-label`)).toBe(false)
    child.remove()
    root.append(child)
    pointer_over(child)
    expect(visible_tooltip().textContent).toBe(`Dynamic child`)
  })

  const markup = `<script>bad()</script><b>Text</b>\nNext`
  it.each<[string, TooltipOptions, string, string | null]>([
    [`delegate=false`, { content: undefined, delegate: false }, `title`, null],
    [
      `a selector with a per-trigger content factory`,
      {
        delegate: `[data-tip]`,
        content: (trigger) => trigger.getAttribute(`data-tip`) ?? ``,
      },
      `data-tip`,
      markup,
    ],
    // markup in a delegated title renders as plain text
    [`delegate=true`, { delegate: true }, `title`, markup],
  ])(`delegates through %s`, (_desc, options, attribute, expected) => {
    const root = create_element()
    attach_tooltip(root, options)
    pointer_over(append_child(root, attribute, markup))
    const content_el = document.querySelector(`.tooltip-content`)
    expect(content_el?.textContent ?? null).toBe(expected) // null: no tooltip node at all
    expect(visible_text()).toBe(expected)
    expect(content_el?.childElementCount ?? 0).toBe(0)
  })

  // the press's own focus must not keep it up either: a clicked pane toggle's tooltip used
  // to stay over the pane it opened and take its clicks
  it.each<TooltipOptions>([{ trigger: `hover` }, {}])(
    `%j stays dismissed after a press until re-entered`,
    async (options) => {
      const { element } = register_tooltip(`Hover only`, options)
      pointer_over(element)
      const tooltip_el = visible_tooltip()
      element.dispatchEvent(pointer_event(`pointerdown`, 110, 110))
      focus_in(element)
      expect(tooltip_el.hidden).toBe(true)
      // the click flips a toggle's title while the pointer stays: it must stay stripped, or
      // the browser's native tooltip shows under the dismissed one
      element.title = `Flipped`
      await Promise.resolve()
      expect(element.hasAttribute(`title`)).toBe(false)

      pointer_out(element)
      pointer_over(element)
      expect(visible_tooltip()).toBe(tooltip_el)
      expect(tooltip_el.textContent).toContain(`Flipped`)
    },
  )

  // the manager's document listener sees a press in a widget's shadow root on its host
  it(`a press on a trigger inside a shadow root dismisses its tooltip`, () => {
    const element = document.createElement(`button`)
    element.title = `Shadowed`
    tree_target(`open`).append(element)
    attach_tooltip(element)
    pointer_over(element)
    const tooltip_el = visible_tooltip()
    element.dispatchEvent(pointer_event(`pointerdown`, 110, 110, { composed: true }))
    expect(tooltip_el.hidden).toBe(true)
  })

  // keyboard focus keeps the interaction going after a press hides the tooltip: leaving and
  // re-entering the trigger still brings it back, while an Escape holds until focus leaves
  it.each([
    [`a press`, true, () => pointer_event(`pointerdown`, 110, 110)],
    [`Escape`, false, () => escape_key()],
  ] as const)(
    `after %s hides keyboard-focus help, re-entry shows it: %s`,
    (_desc, back, make_event) => {
      const { element } = register_tooltip(`Help`)
      press_tab()
      focus_in(element)
      pointer_over(element)
      expect(visible_text()).toBe(`Help`)
      element.dispatchEvent(make_event())
      expect(visible_text()).toBeNull()

      pointer_out(element)
      pointer_over(element)
      expect(visible_text()).toBe(back ? `Help` : null)
    },
  )

  // the default hover-focus help opens on keyboard focus but not on mouse-press focus;
  // focus-only help opens on any focus, since there focus is the only way in, and hover-only
  // help on none. Focus skips the pointer open delay and focusout closes
  it.each<[TooltipOptions, `pointerdown` | `keydown`, boolean]>([
    [{}, `keydown`, true],
    [{}, `pointerdown`, false],
    [{ trigger: `focus` }, `pointerdown`, true],
    [{ trigger: `hover` }, `keydown`, false],
  ])(`%j opens on focus after a %s: %s`, (options, last_input, opens) => {
    const { element } = register_tooltip(`Help`, { open_delay_ms: 1000, ...options })
    if (last_input === `keydown`) press_tab()
    else document.body.dispatchEvent(pointer_event(`pointerdown`, 0, 0))
    focus_in(element)
    expect(visible_text()).toBe(opens ? `Help` : null)
    focus_out(element)
    expect(visible_text()).toBeNull()
  })

  it(`keeps one tooltip when pointer and focus states overlap`, () => {
    const on_close = vi.fn()
    const { element, tooltip_el } = show_tooltip({ trigger: `hover-focus`, on_close })
    focus_in(element)
    pointer_out(element)
    expect(tooltip_el.hidden).toBe(false)

    focus_out(element)
    expect(tooltip_el.hidden).toBe(true)
    expect(on_close).toHaveBeenCalledExactlyOnceWith({ trigger: element, via: `blur` })
  })

  it(`closes only once every pointer has left both trigger and tooltip`, () => {
    // an outer surface (e.g. a pane) opened before the tooltip, which thus outranks it
    const outer_layer = vi.fn(() => true)
    onTestFinished(escape_layer(outer_layer))
    const { element, tooltip_el } = show_tooltip({ close_delay_ms: 100 })
    const surface_pointer = (type: string, pointer_type = `mouse`) =>
      tooltip_el.dispatchEvent(
        pointer_event(type, 100, 140, {
          pointerType: pointer_type,
          relatedTarget: document.body,
        }),
      )

    // a second pointer touring the surface cannot close what the trigger still holds
    surface_pointer(`pointerenter`, `pen`)
    surface_pointer(`pointerleave`, `pen`)
    vi.advanceTimersByTime(100)
    expect(tooltip_el.hidden).toBe(false)

    pointer_out(element, tooltip_el) // crossing the gap onto the tooltip keeps it up
    vi.advanceTimersByTime(100)
    expect(tooltip_el.hidden).toBe(false)

    surface_pointer(`pointerleave`)
    vi.advanceTimersByTime(50)
    pointer_over(element) // back onto the trigger inside the delay cancels the close
    vi.advanceTimersByTime(100)
    expect(tooltip_el.hidden).toBe(false)

    pointer_out(element)
    vi.advanceTimersByTime(50)
    // Escape hides a closing tooltip at once yet still reaches the outer surface
    press_escape()
    expect(outer_layer).toHaveBeenCalledOnce()
    expect(tooltip_el.hidden).toBe(true)
  })

  it(`Escape dismisses one layer and blocks reopen until interaction exits`, () => {
    const { element, tooltip_el } = show_tooltip()
    const escape = escape_key()
    document.dispatchEvent(escape)
    expect(escape.defaultPrevented).toBe(true)
    expect(tooltip_el.hidden).toBe(true)

    pointer_over(element)
    expect(tooltip_el.hidden).toBe(true)
    pointer_out(element)
    pointer_over(element)
    expect(tooltip_el.hidden).toBe(false)
  })

  it(`keeps text-only tooltips unfocusable and trigger focus intact after Escape`, () => {
    const on_close = vi.fn()
    // Stands in for a surface the tooltip opened over, e.g. a dialog owning Escape.
    const surrounding_layer = vi.fn(() => true)
    onTestFinished(escape_layer(surrounding_layer))
    const element = create_element(`button`)
    attach_tooltip(element, {
      trigger: `focus`,
      on_close,
      content: `<button>Details</button>`,
    })
    element.focus()
    const tooltip_el = visible_tooltip()
    expect(tooltip_el.textContent).toBe(`<button>Details</button>`)
    expect(tooltip_el.querySelector(`button, a, input, [tabindex]`)).toBeNull()
    expect(tooltip_el.hasAttribute(`tabindex`)).toBe(false)

    press_escape()
    expect(tooltip_el.hidden).toBe(true)
    expect(document.activeElement).toBe(element)

    // Leaving the trigger after dismissal must not announce a second close.
    focus_out(element)
    expect(tooltip_el.hidden).toBe(true)
    expect(on_close).toHaveBeenCalledExactlyOnceWith({ trigger: element, via: `escape` })

    // Dismissal releases the tooltip's Escape layer so the surrounding one can respond.
    press_escape()
    expect(surrounding_layer).toHaveBeenCalledOnce()
  })

  it.each<[TooltipOptions, boolean, boolean]>([
    [{}, false, true],
    [{ touch_focus: false }, false, true],
    [{ touch_focus: true }, true, true],
    [{ trigger: `hover`, touch_focus: true }, false, true],
    [{ trigger: `focus` }, true, false],
    [{ trigger: `focus`, touch_focus: false }, true, false],
  ])(
    `%j opens on touch focus: %s, mouse hover: %s`,
    (options, touch_opens, hover_opens) => {
      const { element } = register_tooltip(`Help`, options)
      // Browser ordering puts pointerover before pointerdown on first contact.
      pointer_over(element, `touch`)
      expect(document.querySelector(`.custom-tooltip`)).toBeNull()
      element.dispatchEvent(pointer_event(`pointerdown`, 0, 0, { pointerType: `touch` }))
      focus_in(element)
      expect(element.hasAttribute(`aria-describedby`)).toBe(touch_opens)
      expect(visible_text()).toBe(touch_opens ? `Help` : null)
      focus_out(element)
      expect(visible_text()).toBeNull()
      pointer_over(element, `mouse`)
      expect(visible_text()).toBe(hover_opens ? `Help` : null)
    },
  )

  it(`recycles one node across owners, moving only its own aria-describedby token`, () => {
    const { element: first } = register_tooltip(``, { content: `First` })
    const { element: second } = register_tooltip(`Second`)
    first.setAttribute(`aria-describedby`, `help help error`)

    pointer_over(first)
    const shared = visible_tooltip()
    const content = doc_query(`.tooltip-content`)
    content.scrollTop = 80
    expect(first.getAttribute(`aria-describedby`)).toBe(`help help error ${shared.id}`)
    pointer_over(second)
    expect(visible_tooltip()).toBe(shared)
    expect(doc_query(`.tooltip-content`).scrollTop).toBe(0)
    expect(shared.textContent).toBe(`Second`)
    expect(first.getAttribute(`aria-describedby`)).toBe(`help help error`)
    expect(second.getAttribute(`aria-describedby`)).toBe(shared.id)
    pointer_out(second)
    expect(second.hasAttribute(`aria-describedby`)).toBe(false)
  })

  it(`shares one document listener pair across all registrations`, () => {
    const add_listener = vi.spyOn(document, `addEventListener`)
    const remove_listener = vi.spyOn(document, `removeEventListener`)
    const { cleanup: cleanup_first } = register_tooltip(`First`)
    const { cleanup: cleanup_second } = register_tooltip(`Second`)
    const manager_events = (calls: unknown[][]) =>
      calls
        .map(([name]) => name)
        .filter((name) => name === `pointerdown` || name === `keydown`)

    expect(manager_events(add_listener.mock.calls)).toEqual([`pointerdown`, `keydown`])
    cleanup_first()
    expect(manager_events(remove_listener.mock.calls)).toEqual([])
    cleanup_second()
    expect(manager_events(remove_listener.mock.calls)).toEqual([`pointerdown`, `keydown`])
  })

  it(`uses first-hover delay and skips it for the next tooltip`, () => {
    const options = { open_delay_ms: 100, close_delay_ms: 0, skip_delay_ms: 300 }
    const { element: first } = register_tooltip(`First`, options)
    const { element: second } = register_tooltip(`Second`, options)

    pointer_over(first)
    vi.advanceTimersByTime(99)
    expect(document.querySelector(`.custom-tooltip`)).toBeNull()
    vi.advanceTimersByTime(1)
    expect(visible_tooltip().textContent).toBe(`First`)
    pointer_out(first)
    pointer_over(second)
    expect(visible_tooltip().textContent).toBe(`Second`)
  })

  it.each([
    [`balance`, [`balance`, `break-word`, `normal`]],
    [`normal`, [`wrap`, `break-word`, `normal`]],
    [`nowrap`, [`nowrap`, `normal`, `nowrap`]],
  ] as const)(`applies the %s wrapping policy`, (wrap, expected) => {
    const { tooltip_el } = show_tooltip({ wrap })
    const { textWrap, overflowWrap, whiteSpace } = tooltip_el.style
    expect([textWrap, overflowWrap, whiteSpace]).toEqual(expected)
  })

  it(`copies language, direction, theme variables and honors reduced motion`, () => {
    vi.spyOn(globalThis, `matchMedia`).mockReturnValueOnce({
      matches: true,
    } as MediaQueryList)
    const wrapper = create_element()
    wrapper.lang = `ar`
    wrapper.dir = `rtl`
    const element = document.createElement(`button`)
    element.title = `مرحبا`
    element.style.setProperty(`--tooltip-bg`, `red`)
    element.style.setProperty(`--border-color`, `blue`)
    wrapper.append(element)
    attach_tooltip(element)
    pointer_over(element)
    const tooltip_el = visible_tooltip()

    expect(tooltip_el.lang).toBe(`ar`)
    expect(tooltip_el.dir).toBe(`rtl`)
    expect(tooltip_el.style.getPropertyValue(`--tooltip-bg`)).toBe(`red`)
    expect(tooltip_el.style.getPropertyValue(`--border-color`)).toBe(`blue`)
    expect(tooltip_el.style.transition).toBe(`none`)

    // the trigger's own lang/dir outrank the wrapper's
    element.lang = `he`
    element.dir = `ltr`
    pointer_out(element)
    pointer_over(element)
    expect([visible_tooltip().lang, visible_tooltip().dir]).toEqual([`he`, `ltr`])
  })

  type SchemeCase = { bg?: string; page_scheme?: string; style?: string }
  it.each<[string, SchemeCase, string]>([
    [`follows the OS scheme on a page that declares none`, {}, `light dark`],
    [`defers to a trigger that overrides the background`, { bg: `red` }, ``],
    [`defers to a page that declares its own scheme`, { page_scheme: `dark` }, ``],
    // Pins the ordering: the fallback judges what `style` left, so it cannot precede it
    [`defers to a background the style option sets`, { style: `--tooltip-bg: red;` }, ``],
  ])(`%s`, (_desc, { bg, page_scheme, style }, scheme) => {
    if (page_scheme) document.body.style.colorScheme = page_scheme
    onTestFinished(() => void document.body.style.removeProperty(`color-scheme`))
    const { element } = register_tooltip(`Themed`, { style })
    if (bg) element.style.setProperty(`--tooltip-bg`, bg)
    pointer_over(element)

    const tooltip_el = visible_tooltip()
    expect(tooltip_el.style.getPropertyValue(`color-scheme`)).toBe(scheme)
    // The paired text color only makes sense alongside the scheme it was chosen for
    expect(tooltip_el.style.getPropertyValue(`--text-color`)).toBe(
      scheme ? `light-dark(#222, #eee)` : ``,
    )
  })

  it(`repositions on a batched title update and restores the final title`, async () => {
    const { cleanup, element, tooltip_el } = show_tooltip({}, `Initial`)
    const initial_left = tooltip_el.style.left
    mock_rect(element, { left: 300, top: 100, width: 80, height: 30 })
    element.title = `Intermediate`
    element.title = `Final`
    await Promise.resolve()
    expect(tooltip_el.textContent).toBe(`Final`)
    expect(tooltip_el.style.left).not.toBe(initial_left)
    expect(element.hasAttribute(`title`)).toBe(false)
    expect(element.getAttribute(`aria-label`)).toBe(`Final`)

    cleanup()
    expect(element.title).toBe(`Final`)
    expect(element.hasAttribute(`aria-label`)).toBe(false)
  })

  // the stripped title stays the accessible name only where it was the name
  it.each([
    [`icon-only`, `<button title="Copy"></button>`, `Copy`],
    [`visible text`, `<button title="Copy">Save</button>`, null],
    [`own aria-label`, `<button aria-label="Own" title="Copy"></button>`, `Own`],
    [`aria-labelledby`, `<button aria-labelledby="x" title="Copy"></button>`, null],
    [`<label>-named`, `<label>Email <input title="Copy"></label>`, null],
  ])(`names a %s trigger from its title: %s`, (_case, html, name) => {
    const element = from_html(html)
    const initial_html = element.outerHTML
    const cleanup = attach_tooltip(element)
    expect(element.getAttribute(`aria-label`)).toBe(name)
    cleanup()
    expect(element.outerHTML).toBe(initial_html)
  })

  it(`drops the name taken from a title once the trigger gains text`, async () => {
    const { element } = register_tooltip(`Fetch`)
    expect(element.getAttribute(`aria-label`)).toBe(`Fetch`)
    element.textContent = `Cancel`
    await Promise.resolve() // the name follows content via a MutationObserver
    expect(element.hasAttribute(`aria-label`)).toBe(false)
  })

  it(`keeps synchronous context mutations caused by title stripping`, async () => {
    const tag_name = define_once(
      `tooltip-title-context`,
      class extends HTMLElement {
        static observedAttributes = [`title`]
        attributeChangedCallback(): void {
          if (this.hasAttribute(`title`)) return
          this.style.setProperty(`--tooltip-bg`, `blue`)
          if (this.dataset.normalizeTitle === `true` && !this.dataset.normalized) {
            this.dataset.normalized = `true`
            this.title = `Normalized`
          }
        }
      },
    )
    const element = create_element(tag_name)
    element.title = `Initial`
    const cleanup = attach_tooltip(element)
    element.style.setProperty(`--tooltip-bg`, `red`)
    pointer_over(element)
    const tooltip_el = visible_tooltip()
    expect(tooltip_el.style.getPropertyValue(`--tooltip-bg`)).toBe(`red`)

    element.dataset.normalizeTitle = `true`
    element.title = `Updated`
    await Promise.resolve()
    expect(tooltip_el.style.getPropertyValue(`--tooltip-bg`)).toBe(`blue`)
    expect(tooltip_el.textContent).toBe(`Normalized`)
    expect(element.hasAttribute(`title`)).toBe(false)
    cleanup()
    expect(element.title).toBe(`Normalized`)
  })

  it(`gives up on a title it cannot strip without throwing`, async () => {
    const tag_name = define_once(
      `tooltip-title-restorer`,
      class extends HTMLElement {
        static observedAttributes = [`title`]
        attributeChangedCallback(): void {
          if (!this.hasAttribute(`title`)) this.setAttribute(`title`, `Insistent`)
        }
      },
    )
    const errors = vi.spyOn(console, `error`).mockImplementation(() => {})
    const element = create_element(tag_name)
    attach_tooltip(element, { content: `Custom` })
    pointer_over(element)
    const tooltip_el = visible_tooltip()

    element.setAttribute(`title`, `Insistent`)
    await Promise.resolve()
    expect(errors).toHaveBeenCalledOnce()
    expect(tooltip_el.hidden).toBe(true)
  })

  it(`repositions on scroll, hides when unrendered or detached, and unsubscribes`, async () => {
    const { element, tooltip_el } = show_tooltip()
    const first_top = tooltip_el.style.top
    const scroll = () => {
      window.dispatchEvent(new Event(`scroll`))
      vi.advanceTimersByTime(20)
    }

    mock_rect(element, { left: 100, top: 200, width: 80, height: 30 })
    scroll()
    expect(tooltip_el.style.top).not.toBe(first_top)
    // scrolled out of the viewport: the trigger still renders but anchors nothing on screen
    mock_rect(element, { left: 100, top: 900, width: 80, height: 30 })
    scroll()
    expect(tooltip_el.hidden).toBe(true)
    mock_rect(element, { left: 100, top: 200, width: 80, height: 30 })
    pointer_out(element)
    pointer_over(element)
    expect(tooltip_el.hidden).toBe(false)
    element.style.display = `none`
    scroll()
    expect(tooltip_el.hidden).toBe(true)

    // a surviving subscription still schedules a frame even though its guard no-ops it,
    // so the frame is what proves the release
    const frame = vi.spyOn(window, `requestAnimationFrame`)
    window.dispatchEvent(new Event(`scroll`))
    expect(frame).not.toHaveBeenCalled()
    frame.mockRestore()

    element.style.display = ``
    pointer_out(element)
    pointer_over(element)
    expect(tooltip_el.hidden).toBe(false)
    // no scroll or resize follows a detachment, so only the removal observer sees it
    element.remove()
    await Promise.resolve()
    expect(tooltip_el.hidden).toBe(true)
  })

  const tour_surface = (surface: HTMLElement) => {
    surface.dispatchEvent(new PointerEvent(`pointerenter`))
    surface.dispatchEvent(new PointerEvent(`pointerleave`))
    vi.advanceTimersByTime(0)
  }
  it(`a focus-only tooltip ignores presses on its trigger and hovers of its surface`, () => {
    const { element } = register_tooltip(`Help`, { trigger: `focus` })
    press_tab()
    focus_in(element)
    const tooltip_el = visible_tooltip()
    element.dispatchEvent(pointer_event(`pointerdown`, 110, 110))
    expect(tooltip_el.hidden).toBe(false)
    tour_surface(tooltip_el)
    expect(tooltip_el.hidden).toBe(false)
  })

  it(`moving onto a trigger's child keeps the tooltip; a closed one ignores its surface`, () => {
    const { element, tooltip_el } = show_tooltip()
    const child = document.createElement(`span`)
    element.append(child)
    pointer_out(element, child)
    expect(tooltip_el.hidden).toBe(false)
    pointer_out(element)
    tour_surface(tooltip_el)
    expect(tooltip_el.hidden).toBe(true)
  })

  it(`a title set and removed in one batch hides the tooltip`, async () => {
    const { element, tooltip_el } = show_tooltip()
    element.title = `Replaced`
    element.removeAttribute(`title`)
    await Promise.resolve()
    expect(tooltip_el.hidden).toBe(true)
  })

  // setup.ts preloads the manager, so a fresh module instance is what still has to load it
  it.each<[string, (element: HTMLElement, cleanup: () => void) => void, string | null]>([
    [`opens once loaded`, () => {}, `Help`],
    [
      `opens for focus that outlasts the pointer`,
      (element) => {
        focus_in(element)
        pointer_out(element)
      },
      `Help`,
    ],
    [`stays closed if the pointer left`, (element) => pointer_out(element), null],
    [
      `stays closed if pressed`,
      (element) => element.dispatchEvent(pointer_event(`pointerdown`, 110, 110)),
      null,
    ],
    [
      `stays closed and keeps its title if removed`,
      (_element, cleanup) => cleanup(),
      null,
    ],
  ])(`the first hover loads the tooltip code: %s`, async (_label, meanwhile, shown) => {
    vi.resetModules()
    const fresh = await import('#lib/attachments/tooltip.ts')
    const element = create_element(`button`)
    element.title = `Help`
    mock_rect(element, { left: 100, top: 100, width: 80, height: 30 })
    // a second trigger keeps the document's tooltips alive once the first is removed
    onTestFinished(fresh.tooltip()(create_element()) ?? (() => {}))
    const on_open = vi.fn()
    const cleanup = fresh.tooltip({ open_delay_ms: 0, on_open })(element)
    if (!cleanup) throw new Error(`tooltip did not return cleanup`)
    onTestFinished(cleanup)
    pointer_over(element)
    expect(document.querySelector(`.custom-tooltip`)).toBeNull()
    meanwhile(element, cleanup)
    await fresh.load_tooltips()
    await vi.advanceTimersByTimeAsync(0)
    const open = document.querySelector(`.custom-tooltip:not([hidden])`)
    expect(open?.textContent ?? null).toBe(shown)
    expect(on_open).toHaveBeenCalledTimes(shown ? 1 : 0)
    expect(element.title).toBe(meanwhile.length === 2 ? `Help` : ``)
  })

  it(`a tooltip whose attachment re-runs while its code loads still opens`, async () => {
    vi.resetModules()
    const fresh = await import('#lib/attachments/tooltip.ts')
    const element = create_element(`button`)
    mock_rect(element, { left: 100, top: 100, width: 80, height: 30 })
    const attach = (content: string) =>
      fresh.tooltip({ content, open_delay_ms: 0 })(element) ?? (() => {})
    const cleanup = attach(`Old`)
    pointer_over(element)
    cleanup()
    onTestFinished(attach(`New`))
    await fresh.load_tooltips()
    await vi.advanceTimersByTimeAsync(0)
    expect(doc_query(`.custom-tooltip:not([hidden])`).textContent).toBe(`New`)
  })

  it(`attaches nothing to non-HTML elements`, () => {
    const svg = document.createElementNS(`http://www.w3.org/2000/svg`, `svg`)
    expect(tooltip({ content: `Never` })(svg)).toBeUndefined()
  })

  it(`keeps one bordered arrow visible and aimed after shifting`, () => {
    mock_tooltip_rect(200, 40)
    const { element } = register_tooltip(`Edge`, {
      placement: `bottom`,
      // happy-dom drops a repeated border shorthand after one containing var()
      style: `--tooltip-bg: rgb(1, 2, 3); --tooltip-border: 2px solid rgb(4, 5, 6)`,
    })
    mock_rect(element, { left: 940, top: 100, width: 40, height: 20 })
    pointer_over(element)
    const tooltip_el = visible_tooltip()
    const arrow = doc_query(`.custom-tooltip-arrow`)
    const content_el = doc_query(`.tooltip-content`)

    expect(tooltip_el.style.overflow).toBe(`visible`)
    expect(tooltip_el.style.maxHeight).toBe(``)
    expect(content_el.style.maxHeight).toBe(
      `var(--tooltip-max-height, min(50dvh, 480px))`,
    )
    expect(content_el.style.overflowY).toBe(`auto`)
    expect(tooltip_el.querySelectorAll(`[class^="custom-tooltip-arrow"]`)).toHaveLength(1)
    // only the legs draw the border; the base side stays transparent, and the clip reaches
    // 1px (√2 along a side) past the base so its fill covers the surface border there
    expect(arrow.style.borderWidth).toBe(`2px`)
    expect(
      [`top`, `right`, `bottom`, `left`].map((side) =>
        arrow.style.getPropertyValue(`border-${side}-color`),
      ),
    ).toEqual([`rgb(4, 5, 6)`, `rgb(4, 5, 6)`, `transparent`, `transparent`])
    expect(arrow.style.clipPath).toBe(
      `polygon(0 0, 100% 0, 100% 100%, calc(100% - ${Math.SQRT2}px) 100%, 0 ${Math.SQRT2}px)`,
    )
    expect(Number(tooltip_el.style.left.replace(/px$/u, ``))).toBeLessThan(860)
    expect(Number(arrow.style.left.replace(/px$/u, ``))).toBeGreaterThan(150)
  })

  // the base's overlap into the surface hides under an opaque fill only; over a see-through
  // one the strip would show, so it is dropped there
  it.each([
    [`rgb(1, 2, 3)`, true],
    [`rgba(1, 2, 3, 0.5)`, false],
    [`transparent`, false],
  ])(`a %s tooltip background overlaps the arrow's base: %s`, (background, overlaps) => {
    mock_tooltip_rect(200, 40)
    show_tooltip({ placement: `top`, flip: false, style: `--tooltip-bg: ${background}` })
    expect(doc_query(`.custom-tooltip-arrow`).style.clipPath).toBe(
      overlaps
        ? `polygon(0 0, 100% 0, 100% 100%, calc(100% - ${Math.SQRT2}px) 100%, 0 ${Math.SQRT2}px)`
        : `polygon(0 0, 100% 0, 100% 100%)`,
    )
  })

  it.each([
    [`top`, `bottom`],
    [`bottom`, `top`],
    [`left`, `right`],
    [`right`, `left`],
  ] as const)(`positions the arrow for %s placement`, (placement, inset_side) => {
    mock_tooltip_rect(200, 40)
    show_tooltip({ placement, flip: false })
    const arrow = doc_query(`.custom-tooltip-arrow`)
    expect(arrow.style.getPropertyValue(inset_side)).not.toBe(``)
  })

  it(`clips placement to a boundary element and appends the style option`, () => {
    mock_tooltip_rect(200, 100)
    const boundary = create_element()
    mock_rect(boundary, { left: 0, top: 0, width: 300, height: 200 })
    const options = { placement: `auto`, boundary, style: `font-weight: bold` } as const
    const { element } = register_tooltip(`Bounded`, options)
    // the 1000x800 viewport leaves room to the right; the boundary leaves only above
    mock_rect(element, { left: 100, top: 150, width: 80, height: 30 })
    pointer_over(element)

    const tooltip_el = visible_tooltip()
    expect(tooltip_el.dataset.placement).toBe(`top`)
    expect(tooltip_el.style.fontWeight).toBe(`bold`)
  })

  it(`reuses the Popover top layer after Escape dismissal`, () => {
    const show_popover = vi.spyOn(HTMLElement.prototype, `showPopover`)
    const hide_popover = vi.spyOn(HTMLElement.prototype, `hidePopover`)
    const { element, tooltip_el } = show_tooltip({ strategy: `top-layer` })

    expect(show_popover).toHaveBeenCalledWith({ source: element })
    press_escape()
    expect(hide_popover).toHaveBeenCalledOnce()
    expect([tooltip_el.hidden, tooltip_el.style.display]).toEqual([true, `none`])

    // exiting the dismissed trigger must not rehide a popover Escape already closed
    pointer_out(element)
    expect(hide_popover).toHaveBeenCalledOnce()
    pointer_over(element)
    pointer_out(element)
    expect(show_popover).toHaveBeenCalledTimes(2)
    expect(hide_popover).toHaveBeenCalledTimes(2)
    expect([tooltip_el.hidden, tooltip_el.style.display]).toEqual([true, `none`])
  })

  it(`falls back to absolute positioning without the Popover API`, () => {
    stub_props(HTMLElement.prototype, { showPopover: undefined })
    const { element, tooltip_el } = show_tooltip({ strategy: `top-layer` })
    expect(tooltip_el.hasAttribute(`popover`)).toBe(false)
    expect(tooltip_el.style.position).toBe(`absolute`)
    pointer_out(element)
    expect(tooltip_el.hidden).toBe(true)
  })

  it(`propagates a top-layer Popover API failure`, () => {
    const show_error = new Error(`showPopover failed`)
    stub_props(HTMLElement.prototype, {
      showPopover: () => {
        throw show_error
      },
    })
    const { element } = register_tooltip(`Top layer`, { strategy: `top-layer` })
    expect(() => pointer_over(element)).toThrow(show_error)
  })
})
