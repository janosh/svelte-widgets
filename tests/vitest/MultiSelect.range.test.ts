import { tick } from 'svelte'
import { expect, test, vi } from 'vite-plus/test'
import type { MultiSelectProps } from '#lib/types.ts'
import { click, doc_query, press_key } from './index.ts'
import {
  fresh_mousemove,
  get_input,
  live_region,
  mount_multiselect,
  option_by_label,
  option_rows,
  selected_chips,
  type_search_text,
} from './MultiSelect.test-utils.ts'

const alpha_options = [`Alpha`, `Beta`, `Gamma`, `Delta`]
const dup_options = [
  { label: `Dup`, id: 0 },
  { label: `Sel`, id: 1 },
  { label: `Dup`, id: 2 },
]
const same_options = [
  { label: `Same`, id: 1 },
  { label: `Same`, id: 2 },
  { label: `Target`, id: 3 },
]

const mount_range = (props: MultiSelectProps) => {
  const on_range_select = vi.fn<NonNullable<MultiSelectProps[`on_range_select`]>>()
  mount_multiselect({ range_select: true, ...props, on_range_select })
  return on_range_select
}

// takes a row directly when duplicate labels make a lookup by label ambiguous
const shift_click = async (row: string | HTMLLIElement | undefined): Promise<void> => {
  const target = typeof row === `string` ? option_by_label(row) : row
  if (!target) throw new Error(`Missing row to shift-click`)
  target.dispatchEvent(new MouseEvent(`click`, { bubbles: true, shiftKey: true }))
  await tick()
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  press_key(get_input(), key, init)

const select_range = async (anchor: string, target: string): Promise<void> => {
  await click(option_by_label(anchor))
  await shift_click(target)
}

test(`a neighboring virtual range does not scan every option key`, async () => {
  const options = Array.from({ length: 1000 }, (_, idx) => `item ${idx}`)
  let reads = 0
  let range_reads = 0
  mount_multiselect({
    options,
    open: true,
    range_select: true,
    virtual_list: true,
    keep_selected_in_dropdown: `plain`,
    key: (item) => {
      reads++
      return item
    },
    on_range_select: ({ added }) => {
      range_reads = reads
      expect(added).toEqual([`item 1`])
    },
  })
  await click(option_rows()[0])
  reads = 0
  await shift_click(option_rows()[1])
  expect(range_reads).toBeGreaterThan(0)
  expect(range_reads).toBeLessThan(20)
})

test(`backward range selects upward from the anchor`, async () => {
  const onrange_select = mount_range({ options: alpha_options, open: true })

  await select_range(`Delta`, `Alpha`)

  // from/to report anchor and clicked row, not the added range's ascending bounds
  expect(onrange_select).toHaveBeenCalledExactlyOnceWith({
    added: [`Alpha`, `Beta`, `Gamma`],
    from: `Delta`,
    to: `Alpha`,
    selected: [`Delta`, `Alpha`, `Beta`, `Gamma`],
  })
})

// the row hint indexes the dropdown but the lookup runs against a superset including
// already-selected rows, so a naive first match lands on the wrong duplicate
test.each([
  // Sel leaves the dropdown once selected, so the second Dup moves up to index 1
  [`distinct labels between them`, dup_options, {}, 1],
  [`a collapsing key()`, same_options, { duplicates: true, key: () => `same` }, 2],
])(
  `shift-click resolves to the clicked duplicate row, with %s`,
  async (_label, options, extra_props, shift_idx) => {
    const onrange_select = mount_range({ options, open: true, ...extra_props })

    await click(option_rows()[1])
    await shift_click(option_rows()[shift_idx])

    // toEqual not toBe: $bindable re-proxies options, so nothing is reference-identical
    const { added, to } = onrange_select.mock.calls[0][0]
    expect([added, to]).toEqual([[options[2]], options[2]])
  },
)

test(`Shift+Enter adds one option instead of extending a range`, async () => {
  const on_add = vi.fn()
  const onrange_select = mount_range({
    options: [`Alpha`, `Beta`, `Gamma`],
    open: true,
    on_add,
  })

  await click(option_by_label(`Alpha`))
  option_by_label(`Gamma`).dispatchEvent(fresh_mousemove())
  await tick()
  press(`Enter`, { shiftKey: true })
  await tick()

  expect(onrange_select).not.toHaveBeenCalled()
  // the active option specifically: a count of 2 would also pass if Beta were added
  expect(on_add).toHaveBeenLastCalledWith({
    option: `Gamma`,
    selected: [`Alpha`, `Gamma`],
  })
  expect(selected_chips()).toHaveLength(2)
})

test(`Shift-click adds one visible range without intercepting native undo`, async () => {
  const onrange_select = mount_range({
    options: alpha_options,
    value: [],
    max_options: 3,
  })

  await select_range(`Alpha`, `Delta`)

  expect(onrange_select).toHaveBeenCalledExactlyOnceWith({
    added: alpha_options.slice(1),
    from: `Alpha`,
    to: `Delta`,
    selected: alpha_options,
  })
  expect(press(`z`, { ctrlKey: true }).defaultPrevented).toBe(false)
  await tick()
  expect(selected_chips()).toHaveLength(alpha_options.length)
})

test(`Shift+Arrow selects the active range, plain arrows drop the anchor`, async () => {
  const onrange_select = mount_range({
    options: alpha_options,
    open: true,
    auto_scroll: false,
  })
  const arrow_down = async (shiftKey = false) => {
    press(`ArrowDown`, { shiftKey })
    await tick()
  }

  await arrow_down() // active: Alpha
  await arrow_down(true) // anchor Alpha, range Alpha-Beta
  expect(onrange_select.mock.calls[0][0].added).toEqual([`Alpha`, `Beta`])

  await arrow_down() // plain move to Gamma must not keep Alpha as the anchor
  await arrow_down(true)

  // from=Alpha here would mean the pre-navigation anchor leaked into the new range
  expect(onrange_select).toHaveBeenLastCalledWith({
    added: [`Gamma`, `Delta`],
    from: `Gamma`,
    to: `Delta`,
    selected: alpha_options,
  })
})

test(`back-to-back Shift+Arrows extend the range one option per press`, async () => {
  const onrange_select = mount_range({ options: alpha_options, open: true })
  press(`ArrowDown`) // active: Alpha
  await tick()
  // no tick between presses, so the auto-scroll tick of the first is still pending
  press(`ArrowDown`, { shiftKey: true })
  press(`ArrowDown`, { shiftKey: true })
  await tick()
  expect(onrange_select.mock.calls.map(([{ added }]) => added)).toEqual([
    [`Alpha`, `Beta`],
    [`Gamma`],
  ])
})

test(`Shift-click is an ordinary click while range_select is off`, async () => {
  const onrange_select = mount_range({
    options: alpha_options,
    value: [],
    range_select: false,
  })

  await select_range(`Alpha`, `Delta`)

  expect(onrange_select).not.toHaveBeenCalled()
  expect(selected_chips()).toHaveLength(2)
})

test(`range selection skips disabled rows and obeys max_select`, async () => {
  const on_max_reached = vi.fn<NonNullable<MultiSelectProps[`on_max_reached`]>>()
  const animate = vi.spyOn(HTMLElement.prototype, `animate`)
  const options = [
    { label: `Alpha` },
    { label: `Beta`, disabled: true },
    { label: `Gamma` },
    { label: `Delta` },
  ]
  const onrange_select = mount_range({
    options,
    value: [],
    max_select: 2,
    on_max_reached,
  })

  await select_range(`Alpha`, `Delta`)

  expect(onrange_select.mock.calls[0][0].selected).toEqual([options[0], options[2]])
  expect(on_max_reached).toHaveBeenCalledOnce()
  expect(on_max_reached.mock.calls[0][0].attempted_option).toBe(options[3])
  // the rejected add shakes the max-select message
  expect(animate.mock.contexts).toEqual([doc_query(`span.max-select-msg`)])
})

test(`clearing the filter on a range add preserves the original anchor`, async () => {
  const on_range_select = mount_range({
    options: [`Alpha`, `Beta`, `Better`],
    open: true,
    keep_selected_in_dropdown: `plain`,
  })
  await click(option_by_label(`Beta`))
  await type_search_text(`Bet`)
  await shift_click(`Better`)
  expect(get_input().value).toBe(``)
  expect(on_range_select).toHaveBeenCalledExactlyOnceWith({
    added: [`Better`],
    from: `Beta`,
    to: `Better`,
    selected: [`Beta`, `Better`],
  })
})

test(`an invalidated anchor falls back to one ordinary add`, async () => {
  const on_add = vi.fn()
  const onrange_select = mount_range({ options: [`Anchor`, `Target`], on_add })

  await click(option_by_label(`Anchor`))
  on_add.mockClear()
  await type_search_text(`Target`)
  await shift_click(`Target`)

  expect(onrange_select).not.toHaveBeenCalled()
  expect(on_add).toHaveBeenCalledExactlyOnceWith({
    option: `Target`,
    selected: [`Anchor`, `Target`],
  })
})

// two equal-sized ranges yield identical text; a plain string would leave the live
// region's DOM untouched and screen readers silent on the repeat
test(`an identical repeat announcement still replaces the live region node`, async () => {
  mount_range({ options: [`A`, `B`, `C`, `D`, `E`], open: true })
  const live = live_region()
  const text_node = () =>
    [...live.childNodes].find((node) => node.nodeType === 3 && node.textContent?.trim())

  // two shift-clicks from one anchor each extend by a single option
  await select_range(`A`, `B`)
  expect(live.textContent?.trim()).toBe(`1 option selected`)
  const first = text_node()

  await shift_click(`C`)
  expect(live.textContent?.trim()).toBe(`1 option selected`)

  expect(first).toBeDefined()
  expect(text_node()).not.toBe(first)
})
