import { tick } from 'svelte'
import { beforeEach, describe, expect, test, vi } from 'vite-plus/test'
import type { MultiSelectProps } from '#lib/types.ts'
import { click, doc_query, resize_observers, stub_resize_observer } from './index'
import {
  active_text,
  get_input,
  mount_multiselect,
  option_description,
  option_rows,
  press_sequence,
  scroll_options,
  type_search_text,
  user_msg_text,
} from './MultiSelect.test-utils'

// Install before the first mount: Svelte shares its dimension observer across bindings.
beforeEach(() => void stub_resize_observer())

describe(`virtual_list`, () => {
  const item_height = 30
  const overscan = 5
  const viewport_estimate = 400 // component falls back to 400px since happy-dom reports clientHeight 0
  const n_options = 1000
  const virtual_options = Array.from({ length: n_options }, (_, idx) => `option ${idx}`)
  const virtual_props = {
    options: virtual_options,
    open: true,
    virtual_list: { item_height, overscan },
  } satisfies MultiSelectProps

  // window math mirrored from the component (start = 0 before any scrolling)
  const window_end = (scroll_top: number, extra_rows: number) =>
    Math.min(
      n_options,
      Math.ceil((scroll_top + viewport_estimate) / item_height) + extra_rows,
    )
  const initial_end = window_end(0, overscan)

  const get_spacers = () => [
    ...document.querySelectorAll<HTMLLIElement>(`ul.options li[aria-hidden='true']`),
  ]

  test.each([
    [{ item_height, overscan }, initial_end],
    [true, window_end(0, 10)], // boolean form uses defaults item_height=30, overscan=10
    [false, n_options], // non-virtual sanity check: every option gets a DOM node
  ])(
    `virtual_list=%j renders %i of ${n_options} options`,
    (virtual_list, expected_count) => {
      mount_multiselect({ options: virtual_options, open: true, virtual_list })

      expect(option_rows()).toHaveLength(expected_count)
      expect(get_spacers()).toHaveLength(virtual_list ? 2 : 0)
    },
  )

  test(`spacers pad the rendered window to the full list height`, () => {
    mount_multiselect(virtual_props)

    const [top_spacer, bottom_spacer] = get_spacers()
    expect(top_spacer.style.height).toBe(`0px`)
    expect(bottom_spacer.style.height).toBe(
      `${(n_options - initial_end) * item_height}px`,
    )
    // rows are pinned to item_height, else real layout drifts from the spacer math
    for (const row of option_rows()) {
      expect([row.style.height, row.style.boxSizing]).toEqual([
        `${item_height}px`,
        `border-box`,
      ])
    }
  })

  test(`scrolling the dropdown re-windows which options are rendered`, async () => {
    mount_multiselect(virtual_props)

    const scroll_top = 600
    await scroll_options(scroll_top)

    const expected_start = Math.floor(scroll_top / item_height) - overscan // 15
    const rendered = option_rows()
    expect(rendered[0]?.textContent?.trim()).toBe(`option ${expected_start}`)
    expect(rendered).toHaveLength(window_end(scroll_top, overscan) - expected_start)
    expect(get_spacers()[0].style.height).toBe(`${expected_start * item_height}px`)
  })

  test(`resizing an open dropdown fills its viewport without scrolling`, async () => {
    mount_multiselect({
      ...virtual_props,
      virtual_list: { item_height: 30, overscan: 0 },
    })
    await tick()
    const list = doc_query<HTMLUListElement>(`ul.options`)
    const height = vi.spyOn(list, `clientHeight`, `get`)
    for (const viewport_height of [150, 900, 300]) {
      height.mockReturnValue(viewport_height)
      resize_observers.resize(list)
      await tick()
      expect(option_rows()).toHaveLength(viewport_height / item_height)
      expect(list.scrollTop).toBe(0)
    }
  })

  test(`clicking a rendered option selects it`, async () => {
    const props = $state<MultiSelectProps>({ ...virtual_props, value: [] })
    mount_multiselect(props)

    await click(option_rows()[0])

    expect(props.value).toEqual([`option 0`])
    expect(doc_query(`ul.selected > li`).textContent?.trim()).toContain(`option 0`)
  })

  test(`arrow keys keep the active option rendered beyond the initial window`, async () => {
    // select-all is leading content outside the row math, so scrollIntoView must correct it
    mount_multiselect({ ...virtual_props, select_all_option: true })
    const scroll_into_view = vi.spyOn(HTMLElement.prototype, `scrollIntoView`)

    const n_presses = 25 // active_index 24 lies past the initial window end of 19
    await press_sequence(get_input(), ...Array(n_presses).fill(`ArrowDown`))
    await tick() // flush the async scroll adjustment in handle_arrow_navigation

    expect(active_text()).toBe(`option ${n_presses - 1}`)
    expect(option_rows()[0]?.textContent?.trim()).not.toBe(`option 0`)
    expect(option_rows().length).toBeLessThan(50)
    expect(scroll_into_view.mock.contexts.at(-1)).toBe(doc_query(`ul.options li.active`))
  })

  // an option row scrolled out of the window unmounts, so aria-activedescendant must not
  // name it; the create row sits outside the window and stays named
  test.each([
    [`an option row`, {}, `ArrowDown`, false],
    [`the create row`, { allow_user_options: true }, `ArrowUp`, true],
  ])(`scrolling away from %s`, async (_desc, extra, key, stays_named) => {
    mount_multiselect({ ...virtual_props, ...extra })
    const input = get_input()
    await type_search_text(`option`, input) // activates option 0
    await press_sequence(input, key)
    const active_id = input.getAttribute(`aria-activedescendant`)
    expect(active_id && document.querySelector(`#${active_id}`)).toBeInstanceOf(
      HTMLLIElement,
    )

    await scroll_options(100 * item_height)
    expect(input.getAttribute(`aria-activedescendant`)).toBe(
      stays_named ? active_id : null,
    )
    await scroll_options(0)
    expect(input.getAttribute(`aria-activedescendant`)).toBe(active_id)
  })

  test(`fuzzy search filtering still works in virtual mode`, async () => {
    mount_multiselect({ ...virtual_props, auto_active_first_option: true })
    const list = await scroll_options(600)

    const input = await type_search_text(`option 9`)
    expect(active_text()).toBe(`option 9`)
    expect(list.scrollTop).toBe(0)
    await type_search_text(`999`, input)

    const rendered = option_rows()
    expect(rendered).toHaveLength(1)
    expect(rendered[0].textContent?.trim()).toBe(`option 999`)
    for (const spacer of get_spacers()) expect(spacer.style.height).toBe(`0px`)
    await type_search_text(`no such option`, input)
    expect(get_spacers()).toHaveLength(0)
    expect(user_msg_text()).toBe(`No matching options`)
  })

  // options spread over 5 groups (group 0 first with count/5 options, etc.)
  const make_grouped = (count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      label: `option ${idx}`,
      group: `group ${idx % 5}`,
    }))

  test(`grouped virtual list re-windows on scroll and keyboard-navigates across groups`, async () => {
    // 50 options in 5 groups of 10 → 55 rows (5 interleaved headers)
    mount_multiselect({
      options: make_grouped(50),
      open: true,
      virtual_list: { item_height, overscan },
    })
    await tick()
    // scroll to the middle: window = rows [15, 39) of 55 — options flat 13-34 plus
    // the group 2 and group 3 headers (rows 22 and 33)
    const ul_options = await scroll_options(600)

    const headers = [
      ...document.querySelectorAll<HTMLElement>(`ul.options li.group-header`),
    ]
    expect(headers[0].style.height).toBe(`${item_height}px`)
    expect(headers.map((el) => el.querySelector(`.group-label`)?.textContent)).toEqual([
      `group 2`,
      `group 3`,
    ])
    // first rendered option = flat idx 13 = group 1's 4th option = label "option 16"
    expect(option_rows()[0].textContent?.trim()).toBe(`option 16`)
    expect(option_description(option_rows()[0])).toBe(`Group: group 1`)
    const [top_spacer, bottom_spacer] = get_spacers()
    expect(top_spacer.style.height).toBe(`${15 * item_height}px`) // 15 rows above window
    expect(bottom_spacer.style.height).toBe(`${(55 - 39) * item_height}px`) // 16 below

    // first ArrowDown activates flat idx 0, whose ROW is 1 (group 0's header is row 0) —
    // auto-scroll must use the row offset, not the flat index (which would scroll to 0)
    const input = get_input()
    await press_sequence(input, `ArrowDown`)
    expect(ul_options.scrollTop).toBe(item_height) // row 1 (header row 0 above it)

    // 11 more presses reach flat idx 11 ("option 6", row 13), still inside the window
    await press_sequence(input, ...Array(11).fill(`ArrowDown`))
    expect(active_text()).toBe(`option 6`)
  })

  test.each<[MultiSelectProps, string]>([
    [{ virtual_list: { item_height: 0 } }, `virtual_list.item_height must be positive`],
    [{ virtual_list: { overscan: -1 } }, `virtual_list.overscan must be a non-negative`],
    [{ virtual_list: { overscan: 1.5 } }, `virtual_list.overscan must be a non-negative`],
    [
      { options: make_grouped(50), virtual_list: true, sticky_group_headers: true },
      `virtual_list cannot be combined with sticky_group_headers`,
    ],
  ])(`rejects invalid virtual config %j`, (props, message) => {
    expect(() => mount_multiselect({ options: virtual_options, ...props })).toThrow(
      message,
    )
  })
})
