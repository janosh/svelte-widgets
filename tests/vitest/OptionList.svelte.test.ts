import { tick } from 'svelte'
import { beforeEach, expect, test } from 'vite-plus/test'
import OptionList from '#lib/internal/OptionList.svelte'
import { doc_query, mount_test, stub_resize_observer } from './index'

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
