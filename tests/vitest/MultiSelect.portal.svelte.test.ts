import { tick } from 'svelte'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'
import { css_px } from '#lib/attachments/shared.ts'
import type { MultiSelectProps, PortalParams } from '#lib/types.ts'
import { active_in, create_element, doc_query, tree_query, tree_target } from './index.ts'
import { focus_input, mount_multiselect } from './MultiSelect.test-utils.ts'

const is_open = () => doc_query(`div.multiselect`).classList.contains(`open`)

// fires a window event the portal listens to, then waits for the rAF-scheduled reposition
const reposition = async (type: `resize` | `scroll` = `resize`) => {
  globalThis.dispatchEvent(new Event(type))
  await new Promise(requestAnimationFrame)
}

describe(`portal placement`, () => {
  afterEach(() => vi.unstubAllGlobals()) // don't leak innerHeight overrides to other tests

  // happy-dom has no layout engine: stub trigger rect (30px tall), dropdown height, viewport
  function stub_layout(
    trigger_top: number,
    dropdown_height: number,
    viewport_height: number,
  ): HTMLUListElement {
    vi.spyOn(doc_query(`div.multiselect`), `getBoundingClientRect`).mockReturnValue(
      new DOMRect(10, trigger_top, 200, 30),
    )
    const dropdown = doc_query<HTMLUListElement>(`body > ul.options`)
    vi.spyOn(dropdown, `getBoundingClientRect`).mockReturnValue(
      new DOMRect(0, 0, 200, dropdown_height),
    )
    vi.stubGlobal(`innerHeight`, viewport_height)
    return dropdown
  }

  // columns after placement: trigger top, dropdown height, viewport height
  type Placement = PortalParams[`placement`]
  test.each<[Placement, number, number, number, Placement, string]>([
    [`auto`, 100, 200, 800, `bottom`, `plenty of space below`],
    [`auto`, 600, 200, 700, `top`, `insufficient space below and more above`],
    // same layout, so a flip proves that auto is the default
    [undefined, 600, 200, 700, `top`, `insufficient space below and more above`],
    [`top`, 300, 200, 800, `top`, `ample space below`],
    [`bottom`, 600, 200, 700, `bottom`, `tight space below`],
    [`auto`, 600, 0, 700, `bottom`, `an unmeasured dropdown`],
    // the next two would place the dropdown above the viewport top, so it clamps to 0
    [`top`, 50, 300, 800, `top`, `a trigger near the viewport top`],
    [`auto`, 750, 900, 800, `top`, `a dropdown taller than the space above`],
  ])(
    `placement=%s with trigger at %i, dropdown height %i, viewport height %i resolves to %s (%s)`,
    async (placement, trigger_top, dropdown_height, viewport_height, expected) => {
      mount_multiselect({
        options: [1, 2, 3],
        open: true,
        portal: { active: true, placement },
      })
      await tick()
      const dropdown = stub_layout(trigger_top, dropdown_height, viewport_height)
      await reposition() // force a float update with stubs

      // `top` positions the margin edge and float places the whole margin box, so above the
      // input it subtracts both vertical margins (the default margin-bottom is 0)
      const { marginTop, marginBottom } = getComputedStyle(dropdown)
      const margin_y = css_px(marginTop) + css_px(marginBottom)
      const above = Math.max(0, trigger_top - dropdown_height - margin_y)
      const expected_top = expected === `bottom` ? trigger_top + 30 : above
      expect(dropdown.dataset.placement).toBe(expected)
      expect(dropdown.style.top).toBe(`${expected_top}px`)
    },
  )

  test(`placement recomputes on scroll and reacts to updated portal params`, async () => {
    const props = $state<MultiSelectProps>({
      options: [1, 2, 3],
      open: true,
      portal: { active: true, placement: `auto` },
    })
    mount_multiselect(props)
    await tick()

    const dropdown = stub_layout(100, 200, 800)
    await reposition(`scroll`) // scroll listener also repositions
    expect(dropdown.dataset.placement).toBe(`bottom`)
    expect(dropdown.style.top).toBe(`130px`)

    // trigger near viewport bottom → auto flips above on next scroll
    stub_layout(600, 200, 700)
    await reposition(`scroll`)
    expect(dropdown.dataset.placement).toBe(`top`)

    // changing placement via props re-runs the float attachment
    props.portal = { active: true, placement: `bottom` }
    await tick()
    await reposition()
    expect(dropdown.dataset.placement).toBe(`bottom`)
    expect(dropdown.style.top).toBe(`630px`)
  })
})

test(`toggling portal.active at runtime portals and un-portals the dropdown`, async () => {
  const props = $state<MultiSelectProps>({
    options: [1, 2, 3],
    open: true,
    portal: {}, // omitted `active` must stay in place, not position it as if portalled
    ul_options_props: { style: `width: 20em` },
  })
  mount_multiselect(props)
  await tick()

  expect(document.querySelector(`body > ul.options`)).toBeNull()
  const in_place = doc_query<HTMLUListElement>(`div.multiselect ul.options`)
  expect([in_place.style.position, in_place.dataset.placement]).toEqual([``, undefined])

  props.portal = { active: true }
  await tick()
  const portalled = doc_query<HTMLUListElement>(`body > ul.options`)
  expect([portalled.style.position, portalled.style.width]).toEqual([`fixed`, `0px`])
  expect(portalled.hidden).toBe(false)

  // closed while portalled, it has no position to paint at, so it hides at once
  props.open = false
  await tick()
  expect(portalled.hidden).toBe(true)
  props.open = true
  await tick()
  expect(portalled.hidden).toBe(false)

  props.portal = { active: false }
  await tick()
  expect(document.querySelector(`body > ul.options`)).toBeNull()
  const back_inside = doc_query<HTMLUListElement>(`div.multiselect ul.options`)
  // portal-only inline styles must be cleared so component CSS applies again, while the
  // host's own ul_options_props.style width the portal overrode comes back
  expect(back_inside.style.position).toBe(``)
  expect(back_inside.style.width).toBe(`20em`)
  expect(back_inside.dataset.placement).toBeUndefined()

  // once home, visibility is the component CSS again: closing must not latch `hidden`
  props.open = false
  await tick()
  expect(back_inside.hidden).toBe(false)
})

// click_outside gets `inside: [options_list_el]`, undefined until bind:this lands — the
// attachment must re-run on that reactive read or pressing the list would close it
test(`press on the portalled dropdown does not close it`, async () => {
  mount_multiselect({ options: [1, 2, 3], open: true, portal: { active: true } })
  await tick()
  const press_is_open = async (target: Element) => {
    target.dispatchEvent(new PointerEvent(`pointerdown`, { bubbles: true }))
    await tick()
    return is_open()
  }

  expect(await press_is_open(doc_query(`body > ul.options`))).toBe(true)
  // control: a press with no relation to the component does close it
  expect(await press_is_open(create_element())).toBe(false)
})

// Portalled blur must not close (issue #335); in-place skips blur (it closes on its own).
test.each([
  [`portalled`, { portal: { active: true } }],
  [`in-place`, {}],
] as const)(
  `dismiss_on='release' keeps a %s dropdown open until click`,
  async (_label, extra) => {
    mount_multiselect({ options: [1, 2, 3], dismiss_on: `release`, open: true, ...extra })
    await tick()
    expect(is_open()).toBe(true)

    const outside = create_element(`button`)
    outside.dispatchEvent(new PointerEvent(`pointerdown`, { bubbles: true }))
    if (`portal` in extra) {
      doc_query(`input[autocomplete]`).dispatchEvent(
        new FocusEvent(`blur`, { relatedTarget: outside }),
      )
    }
    await tick()
    expect(is_open()).toBe(true)

    outside.dispatchEvent(new PointerEvent(`click`, { bubbles: true, detail: 1 }))
    await tick()
    expect(is_open()).toBe(false)
  },
)

// a notebook widget's shadow root, where document.activeElement is only the host
test(`disabling an open list in a shadow root moves focus off its rows`, async () => {
  const props = $state<MultiSelectProps>({
    options: [`Apple`, `Orange`],
    select_all_option: true,
  })
  const target = tree_target(`open`)
  mount_multiselect(props, target)
  tree_query(target, `input[autocomplete]`).focus()
  await tick()
  const select_all = tree_query(target, `ul.options > li.select-all`)
  select_all.focus()
  expect(active_in(target)).toBe(select_all)
  props.disabled = true
  await tick()
  expect(active_in(target)).not.toBe(select_all)
})

test.each([true, false])(
  `disabling an open list closes it and keeps it closed (portal.active=%s)`,
  async (active) => {
    const on_close = vi.fn()
    const props = $state<MultiSelectProps>({
      options: [`Apple`, `Orange`],
      portal: { active },
      select_all_option: true,
      on_close,
    })
    mount_multiselect(props)
    await focus_input()
    expect(is_open()).toBe(true)
    const select_all = doc_query(`ul.options > li.select-all`)
    select_all.focus() // focus inside the list would keep taking Enter/Space
    expect(document.activeElement).toBe(select_all)

    props.disabled = true
    await tick()
    expect(is_open()).toBe(false)
    expect(document.activeElement).toBe(document.body)
    expect(doc_query(`ul.options`).classList).toContain(`hidden`)
    expect(on_close).toHaveBeenCalledExactlyOnceWith({ via: `disabled` })

    props.open = true // a parent binding can't reopen a disabled control
    await tick()
    expect(is_open()).toBe(false)
    expect(on_close).toHaveBeenCalledOnce() // nor hear another close for it

    // a parent re-opening from on_close itself mustn't ping-pong with the disabled close
    props.disabled = false
    await tick()
    await focus_input()
    on_close.mockImplementation(() => (props.open = true))
    props.disabled = true
    await tick()
    expect(is_open()).toBe(false)
    expect(on_close).toHaveBeenCalledTimes(2)
    on_close.mockReset()

    props.disabled = false
    await tick()
    expect(is_open()).toBe(false) // re-enabling doesn't reopen on its own
    await focus_input()
    expect(is_open()).toBe(true)
  },
)
