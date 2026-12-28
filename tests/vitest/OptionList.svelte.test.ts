import { tick } from 'svelte'
import { beforeEach, expect, test, vi } from 'vite-plus/test'
import { option_matches } from '#lib/internal/option-list.ts'
import OptionList from '#lib/internal/OptionList.svelte'
import { doc_query, mount_test, press_key, stub_resize_observer } from './index.ts'
import { scroll_options, type_search_text } from './MultiSelect.test-utils.ts'

beforeEach(() => void stub_resize_observer())

const options = Array.from({ length: 1000 }, (_, idx) => `option ${idx}`)
const get_input = () => doc_query<HTMLInputElement>(`input[role=combobox]`)

// a row scrolled out of the virtual window unmounts, so aria-activedescendant must not name
// it, while active_index survives and scrolling back names the row again
test(`scrolling the active row out of the virtual window drops the active descendant`, async () => {
  mount_test(OptionList, {
    options,
    virtual_list: { item_height: 30, overscan: 5 },
    on_execute: () => {},
  })
  await tick()
  const input = get_input()
  const active_id = input.getAttribute(`aria-activedescendant`)
  expect(active_id && document.querySelector(`#${active_id}`)).toBeInstanceOf(
    HTMLLIElement,
  )

  for (const [top, expected] of [
    [3000, null],
    [0, active_id],
  ] as const) {
    await scroll_options(top)
    expect(input.getAttribute(`aria-activedescendant`)).toBe(expected)
  }
})

// Svelte's each_key_duplicate used to throw on mount; MultiSelect already rendered both rows
test(`options sharing a key keep the active row through prop changes and reordering`, async () => {
  const same_key = [`first`, `second`].map((label) => ({ label, value: `same` }))
  const key = vi.fn(() => `same`)
  const props = $state({ id: `before`, options: same_key, key, on_execute: vi.fn() })
  mount_test(OptionList, props)
  const rows = [...document.querySelectorAll(`li[role=option]`)]
  expect(rows.map((row) => row.textContent)).toEqual([`first`, `second`])
  const input = get_input()
  press_key(input, `ArrowDown`)
  await tick()
  key.mockClear()
  props.id = `after`
  await tick()
  expect(key).not.toHaveBeenCalled()
  expect(doc_query(`li.active`)).toBe(rows[1])
  expect(input.getAttribute(`aria-activedescendant`)).toBe(`after-opt-1`)
  props.options.push({ label: `third`, value: `same` })
  await tick()
  expect(doc_query(`li.active`).textContent).toBe(`second`)
  props.options.unshift({ label: `zero`, value: `same` })
  await tick()
  expect(doc_query(`li.active`).textContent).toBe(`second`)
  props.options = props.options.map((item) => ({ ...item }))
  await tick()
  press_key(input, `Enter`)
  expect(props.on_execute).toHaveBeenCalledExactlyOnceWith({
    label: `second`,
    value: `same`,
  })
})

// a new query empties the loaded batch first, which briefly leaves active_index past the rows
test(`a new search scrolls a virtual list with remote options back to its first match`, async () => {
  vi.useFakeTimers()
  const remote = Array.from({ length: 100 }, (_, idx) => `remote option ${idx}`)
  const filter_func = vi.fn(option_matches)
  mount_test(OptionList, {
    options: options.slice(0, 100),
    filter_func,
    virtual_list: { item_height: 30, overscan: 5 },
    load_options: ({ offset, limit }) =>
      Promise.resolve({
        options: remote.slice(offset, offset + limit),
        has_more: offset + limit < remote.length,
      }),
    on_execute: () => {},
  })
  await vi.advanceTimersByTimeAsync(400)
  const input = get_input()
  for (let press = 0; press < 130; press++) press_key(input, `ArrowDown`)
  await vi.advanceTimersByTimeAsync(400)
  const list = doc_query(`ul.options`)
  expect(list.scrollTop).toBeGreaterThan(1000)
  expect(filter_func).toHaveBeenCalledTimes(100) // remote pages reuse local matches

  await type_search_text(`o`, input)
  await vi.advanceTimersByTimeAsync(1000)
  expect(list.scrollTop).toBe(0)
  expect(filter_func).toHaveBeenCalledTimes(200)
  expect(doc_query(`li.active`).textContent.trim()).toBe(`option 0`)
})
