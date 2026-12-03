import { tick } from 'svelte'
import { describe, expect, test } from 'vite-plus/test'
import type { MultiSelectProps } from '#lib/types.ts'
import { click, doc_query } from './index'
import {
  focus_input,
  fresh_key,
  get_input,
  live_region,
  mount_multiselect,
  option_rows,
  press_sequence,
  type_search_text,
} from './MultiSelect.test-utils'

describe(`VoiceOver/screen reader accessibility (issue #118)`, () => {
  const mount_a11y = (props: MultiSelectProps = {}) =>
    mount_multiselect({ options: [`foo`, `bar`, `baz`], ...props })

  test(`implements ARIA combobox pattern with proper attributes and listbox association`, async () => {
    mount_a11y()

    const input = get_input()
    expect(input.getAttribute(`role`)).toBe(`combobox`)
    expect(input.getAttribute(`aria-haspopup`)).toBe(`listbox`)
    expect(input.getAttribute(`aria-expanded`)).toBe(`false`)

    await focus_input()
    expect(input.getAttribute(`aria-expanded`)).toBe(`true`)

    const listbox_id = input.getAttribute(`aria-controls`)
    expect(listbox_id).toBeTypeOf(`string`)
    const listbox = doc_query(`ul.options`)
    expect(listbox.id).toBe(listbox_id)
    expect(listbox.getAttribute(`role`)).toBe(`listbox`)

    // Escape is consumed while the dropdown is open, then left to an enclosing dialog
    const reaches_window = () => {
      let reached = false
      const spy = () => (reached = true)
      globalThis.addEventListener(`keydown`, spy)
      input.dispatchEvent(fresh_key(`Escape`))
      globalThis.removeEventListener(`keydown`, spy)
      return reached
    }
    expect(reaches_window()).toBe(false)
    await tick()
    expect(input.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(reaches_window()).toBe(true)
  })

  test(`aria-activedescendant tracks keyboard navigation with unique option IDs`, async () => {
    mount_a11y()

    const input = await focus_input()

    const options = option_rows()
    const ids = options.map((opt) => opt.id)
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(3) // one id per option, none shared
    options.forEach((option, idx) => {
      expect(option.getAttribute(`aria-posinset`)).toBe(`${idx + 1}`)
      expect(option.getAttribute(`aria-setsize`)).toBe(`3`)
    })

    expect(input.getAttribute(`aria-activedescendant`)).toBeNull() // nothing active yet

    await press_sequence(input, `ArrowDown`)

    const active_id = input.getAttribute(`aria-activedescendant`)
    expect(active_id).toBeTypeOf(`string`)
    const active_option = document.querySelector(`#${active_id}`)
    expect(active_option?.getAttribute(`role`)).toBe(`option`)
    expect(active_option?.classList.contains(`active`)).toBe(true)
  })

  test.each([
    [``, `3 options available`],
    [`ba`, `2 options available`],
    [`foo`, `1 option available`],
    [`xyz`, `0 options available`],
  ])(`aria-live region announces "%s" filter as "%s"`, async (filter, expected) => {
    mount_a11y()

    const input = await focus_input()
    if (filter) await type_search_text(filter, input)

    expect(live_region().getAttribute(`aria-atomic`)).toBe(`true`)
    expect(live_region().textContent).toContain(expected)
  })

  test.each([
    [undefined, /^sms-.+-listbox$/u],
    [`my-select`, /^my-select-listbox$/u],
  ])(`id=%s keeps stable ARIA associations across ticks`, async (id, expected_id) => {
    mount_multiselect({ options: [`foo`, `bar`], id, open: true })
    const input = await focus_input()
    const listbox_id = doc_query(`ul.options`).id
    expect(listbox_id).toMatch(expected_id)

    await press_sequence(input, `ArrowDown`)
    expect(doc_query(`ul.options`).id).toBe(listbox_id)
    expect(input.getAttribute(`aria-controls`)).toBe(listbox_id)
    expect(input.getAttribute(`aria-activedescendant`)).toContain(
      listbox_id.replace(/-listbox$/u, `-opt-`),
    )
  })

  // the listbox shares the combobox's ARIA name, else gets the generic `options` label
  test.each([
    [{}, null, { label: `options`, labelledby: null }],
    [{ 'aria-label': `Fruits` }, `Fruits`, { label: `Fruits`, labelledby: null }],
    [
      { input_props: { 'aria-labelledby': `heading` } },
      null,
      { label: null, labelledby: `heading` },
    ],
    [{ labels: { options: `Optionen` } }, null, { label: `Optionen`, labelledby: null }],
  ])(`names the input and listbox from %o`, async (props, input_label, listbox) => {
    mount_multiselect({ options: [`foo`, `bar`], ...props })
    expect(get_input().getAttribute(`aria-label`)).toBe(input_label)
    await focus_input()
    const list = doc_query(`ul.options`)
    expect({
      label: list.getAttribute(`aria-label`),
      labelledby: list.getAttribute(`aria-labelledby`),
    }).toEqual(listbox)
  })

  // the placeholder attribute goes once options are selected, so it can't be the only name
  test.each([
    [`unlabelled`, false, `Pick fruits`],
    [`<label>-named`, true, null],
  ])(
    `a %s input keeps its placeholder as aria-label: %s`,
    async (_case, labelled, expected) => {
      const label = document.createElement(`label`)
      label.htmlFor = `fruits`
      label.textContent = `Fruits`
      if (labelled) document.body.append(label)
      mount_multiselect({
        id: `fruits`,
        options: [`foo`, `bar`],
        value: [`foo`],
        placeholder: `Pick fruits`,
      })
      await tick() // attachments run after the first render
      expect(get_input().getAttribute(`placeholder`)).toBeNull()
      expect(get_input().getAttribute(`aria-label`)).toBe(expected)
      label.remove()
    },
  )

  test(`aria-busy reflects loading state`, async () => {
    const props = $state({ options: [`foo`, `bar`], loading: false })
    mount_multiselect(props)

    expect(get_input().getAttribute(`aria-busy`)).toBeNull()
    for (const loading of [true, false]) {
      props.loading = loading
      await tick()
      expect(get_input().getAttribute(`aria-busy`)).toBe(loading ? `true` : null)
    }
  })

  test(`aria-live announces selection changes`, async () => {
    mount_a11y()

    await focus_input()

    await click(`ul.options > li[role="option"]`)

    expect(live_region().textContent).toContain(`selected`)

    const selected_chip = doc_query(`ul.selected > li`)
    expect(selected_chip.getAttribute(`role`)).toBeNull()
    expect(selected_chip.getAttribute(`aria-selected`)).toBeNull()

    await click(`ul.selected button.remove`)
    expect(live_region().textContent).toContain(`removed`)
  })
})

test(`user message exposes active descendant and toggles active class`, async () => {
  const props = $state({
    options: [`Red`],
    active_index: null as number | null,
    allow_user_options: true,
    auto_active_first_option: true,
    open: true,
  })
  mount_multiselect(props)
  const input = await type_search_text(`Purple`)
  const user_msg = doc_query(`ul.options li.user-msg`)

  for (const [event_name, expected_active] of [
    [`mousemove`, true],
    [`mouseout`, false],
    [`mousemove`, true],
    [`blur`, false], // a11y pairing for mouseout, though the row never takes focus
  ] as const) {
    user_msg.dispatchEvent(new Event(event_name, { bubbles: true }))
    await tick()
    expect(user_msg.classList.contains(`active`)).toBe(expected_active)
  }

  await press_sequence(input, `ArrowDown`)

  expect(input.getAttribute(`aria-activedescendant`)).toBe(user_msg.id)
  expect(user_msg.classList.contains(`active`)).toBe(true)

  props.options = [`Purple Rain`, `Purple Haze`, `Red`]
  await tick()
  expect(props.active_index).toBe(2)
  expect(user_msg.classList.contains(`active`)).toBe(true)

  await type_search_text(`red`, input)
  expect(doc_query(`li[role=option].active`).textContent).toContain(`Red`)
  expect(doc_query(`li.user-msg`).classList.contains(`active`)).toBe(false)
})

test(`clearing search_text while create-option message is active drops aria-activedescendant`, async () => {
  mount_multiselect({ options: [`foo`], allow_user_options: true })
  const input = await type_search_text(`xyz`)

  // no options match 'xyz' -> ArrowDown activates the create-option message
  await press_sequence(input, `ArrowDown`)
  expect(doc_query(`ul.options > li.user-msg`).classList.contains(`active`)).toBe(true)
  expect(input.getAttribute(`aria-activedescendant`)).toContain(`user-msg`)

  // clearing the search removes the message li; aria-activedescendant used to keep
  // pointing at it (dangling ARIA reference)
  await type_search_text(``, input)
  expect(document.querySelector(`ul.options > li.user-msg`)).toBeNull()
  expect(input.getAttribute(`aria-activedescendant`)).toBeNull()
})

describe(`ARIA correctness`, () => {
  // at max capacity the row is disabled but must NOT announce as selected: aria-selected
  // tracks whether all selectable options are selected (option 3 is not), not max_select.
  // The false -> true transition on click is covered by the select_all_option tests.
  test(`select-all aria-selected tracks all-selectable-selected, not max capacity`, () => {
    mount_multiselect({
      options: [1, 2, 3],
      value: [1, 2],
      max_select: 2,
      select_all_option: true,
      open: true,
      keep_selected_in_dropdown: `plain`,
    })

    const capped_select_all = doc_query(`ul.options li.select-all`)
    expect(capped_select_all.classList.contains(`disabled`)).toBe(true)
    expect(capped_select_all.getAttribute(`aria-selected`)).toBe(`false`)
  })

  test(`aria-controls is absent while the listbox is not rendered`, async () => {
    // no options and no message row to show: nothing to render
    const props = $state<MultiSelectProps>({
      options: [],
      labels: { no_matches: `` },
    })
    mount_multiselect(props)

    const input = get_input()
    expect(document.querySelector(`ul.options`)).toBeNull()
    expect(input.getAttribute(`aria-controls`)).toBeNull()

    props.options = [1, 2]
    await tick()
    const listbox = doc_query(`ul.options`)
    expect(input.getAttribute(`aria-controls`)).toBe(listbox.id)
  })
})
