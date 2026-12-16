import { tick } from 'svelte'
import { beforeEach, expect, onTestFinished, test, vi } from 'vite-plus/test'
import OptionList from '#lib/internal/OptionList.svelte'
import { doc_query, mount_test, press_key, stub_resize_observer } from './index'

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

  const list = doc_query(`ul.options`)
  for (const [top, expected] of [
    [3000, null],
    [0, active_id],
  ] as const) {
    list.scrollTop = top
    list.dispatchEvent(new Event(`scroll`))
    await tick()
    expect(input.getAttribute(`aria-activedescendant`)).toBe(expected)
  }
})

// Svelte's each_key_duplicate used to throw on mount; MultiSelect already rendered both rows
test(`options sharing a key each get a row`, () => {
  const same_key = [`first`, `second`].map((label) => ({ label, value: `same` }))
  mount_test(OptionList, { options: same_key, on_execute: () => {} })
  const rows = [...document.querySelectorAll(`li[role=option]`)]
  expect(rows.map((row) => row.textContent)).toEqual([`first`, `second`])
})

// a new query empties the loaded batch first, which briefly leaves active_index past the rows
test(`a new search scrolls a virtual list with remote options back to its first match`, async () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const remote = Array.from({ length: 100 }, (_, idx) => `remote option ${idx}`)
  mount_test(OptionList, {
    options: options.slice(0, 100),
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

  input.value = `o`
  input.dispatchEvent(new InputEvent(`input`, { bubbles: true }))
  await vi.advanceTimersByTimeAsync(1000)
  expect(list.scrollTop).toBe(0)
  expect(doc_query(`li.active`).textContent.trim()).toBe(`option 0`)
})
