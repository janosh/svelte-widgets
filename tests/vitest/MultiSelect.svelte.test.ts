import { flushSync, tick, type ComponentProps } from 'svelte'
import { beforeEach, describe, expect, test, vi } from 'vite-plus/test'
import type { Option, OptionStyle } from '#lib'
import { MULTI_SELECT_LABELS } from '#lib/labels.ts'
import type { MultiSelectProps } from '#lib/types.ts'
import { get_label } from '#lib/utils.ts'
import {
  click,
  create_element,
  doc_query,
  drag_event,
  mount_test,
  press_key,
  render,
  stub_css_highlights,
  stub_props,
  type Test2WayBindProps,
} from './index'
import Test2WayBind from './Test2WayBind.svelte'
import TestMultiSelectBindActive from './TestMultiSelectBindActive.svelte'
import TestMultiSelectSnippets from './TestMultiSelectSnippets.svelte'
import {
  active_text,
  focus_input,
  fresh_key,
  fresh_mousemove,
  get_input,
  live_region,
  make_form,
  mount_multiselect,
  mouseup,
  normalized_text,
  option_by_label,
  option_description,
  option_rows,
  option_texts,
  press_sequence,
  selected_chips,
  selected_text,
  type_search_text,
  user_msg_text,
} from './MultiSelect.test-utils'

const mount_snippets = (props: ComponentProps<typeof TestMultiSelectSnippets>) =>
  render(TestMultiSelectSnippets, props)
// Test2WayBind's exports (value, search_text) are read back, so it needs the instance
const mount_2way = (props: Test2WayBindProps) => mount_test(Test2WayBind, props).instance
const click_expand_icon = () => mouseup(`.expand-icon`)

test(`2-way binding preserves a valid initial auto-active index`, async () => {
  const props = $state<MultiSelectProps>({
    options: [`Alpha`, `Beta`, `Gamma`],
    active_index: 1,
    active_option: null,
    auto_active_first_option: true,
    search_text: `a`,
  })

  mount_multiselect(props)
  await tick()
  expect(props.active_index).toBe(1)

  // internal changes bind outward
  for (const idx of [1, 2]) {
    const li = doc_query(`ul.options li:nth-child(${idx})`)
    li.dispatchEvent(fresh_mousemove())
    await tick()

    expect(props.active_index).toEqual(idx - 1)
    expect(props.active_option).toBe(props.options?.[idx - 1])
  }

  // external changes bind inward
  props.active_index = 2
  await tick()

  expect(active_text()).toBe(`Gamma`)
})

test.each([
  [`relocates active state to the unique key match`, undefined, 0],
  [`clears active state when the key is ambiguous`, () => `same`, null],
] as const)(`replacing options with fresh objects %s`, async (_, key, expected_idx) => {
  const props = $state<MultiSelectProps>({
    options: [{ label: `Alpha` }, { label: `Beta` }],
    active_index: 1,
    active_option: null,
    key,
  })
  mount_multiselect(props)
  await tick()

  props.options = [{ label: `Beta` }, { label: `Alpha` }]
  await tick()

  expect(props.active_index).toBe(expected_idx)
  expect(props.active_option).toEqual(expected_idx === null ? null : { label: `Beta` })
})

test(`disabled options get the default disabled title unless they set their own`, () => {
  const default_disabled_title = MULTI_SELECT_LABELS.option_disabled
  const special_disabled_title = `Special disabled title`
  const options = [1, 2, 3].map((el) => ({
    label: el,
    disabled: true,
    disabled_title: el > 1 ? undefined : special_disabled_title,
  }))

  mount_multiselect({ options })

  const lis = document.querySelectorAll<HTMLLIElement>(`ul.options > li`)
  expect([...lis].map((li) => li.title)).toEqual([
    special_disabled_title,
    default_disabled_title,
    default_disabled_title,
  ])
})

test(`applies DOM attributes to input node`, () => {
  // key order matches the DOM readback below
  const attrs = {
    search_text: `1`,
    id: `fancy-id`,
    autocomplete: `on`,
    placeholder: `fancy placeholder`,
    name: `fancy-name`,
    inputmode: `tel`,
    pattern: `(reg)[ex]`,
  } as const
  mount_multiselect({ options: [1, 2, 3], ...attrs })

  expect(document.querySelectorAll(`ul.options > li`)).toHaveLength(1)
  const { value, id, autocomplete, placeholder, inputMode, pattern } = get_input()
  const { name } = doc_query<HTMLInputElement>(`input.form-control`)
  expect([value, id, autocomplete, placeholder, name, inputMode, pattern]).toEqual(
    Object.values(attrs),
  )
})

// https://github.com/janosh/svelte-widgets/issues/354
test.each([
  [`Pick a number`, ``],
  [{ text: `Pick a number`, persistent: true }, `Pick a number`],
  [{ text: `Pick a number` }, ``],
] as const)(
  `placeholder=%j shows %j after selection`,
  async (placeholder, expected_after) => {
    mount_multiselect({ options: [1, 2, 3], placeholder })

    const input = get_input()
    expect(input.placeholder).toBe(`Pick a number`)

    await click(`ul.options li`)

    expect(input.placeholder).toBe(expected_after)
  },
)

test.each([
  // click, keyup and mouse events are covered by the handler-forwarding table below
  [`blur`, FocusEvent],
  [`focus`, FocusEvent],
  [`keydown`, KeyboardEvent],
])(`bubbles <input> node "%s" event`, async (name, event_class) => {
  const spy = vi.fn()
  mount_multiselect({ options: [1, 2, 3], [`on${name}`]: spy })

  const input = get_input()
  input.focus() // blur needs focus before it can lose it
  if (name === `blur`) input.blur()
  else if (name === `keydown`) input.dispatchEvent(fresh_key(`Enter`))
  await tick()
  expect(spy, `event type '${name}'`).toHaveBeenCalledExactlyOnceWith(
    expect.any(event_class),
  )
})

test.each([`single`, `multiple`] as const)(
  `value is the sole controlled state in %s mode`,
  async (mode) => {
    const props =
      mode === `single`
        ? { options: [0, 1, 2], mode, value: 0 }
        : { options: [0, 1, 2], mode, value: [0, 1] }
    const select = mount_2way(props)
    expect(select.value).toEqual(props.value)
    select.value = mode === `single` ? 2 : [2]
    await tick()
    expect(selected_text()).toBe(`2`)
    select.value = mode === `single` ? null : []
    await tick()
    expect(selected_chips()).toHaveLength(0)
  },
)

test.each([
  { mode: `single`, trigger: `click` },
  { mode: `single`, trigger: `Enter` },
  { mode: `multiple`, trigger: `click` },
  { mode: `multiple`, trigger: `Enter` },
] as const)(
  `$mode mode with one selected item handles $trigger according to its mode`,
  async ({ mode, trigger }) => {
    const [on_max_reached, on_add] = [vi.fn(), vi.fn()]
    const props = $state<MultiSelectProps>({
      options: [`Alpha`, `Beta`],
      active_index: 0,
      open: true, // a closed list's active row never takes Enter
      on_max_reached,
      on_add,
      ...(mode === `single`
        ? { mode, value: `Alpha` }
        : { mode, value: [`Alpha`], max_select: 1 }),
    })
    mount_multiselect(props)
    await tick()
    expect(doc_query(`ul.options`).getAttribute(`aria-multiselectable`)).toBe(
      String(mode === `multiple`),
    )
    expect(doc_query(`div.multiselect`).classList.contains(`single`)).toBe(
      mode === `single`,
    )
    if (trigger === `click`) doc_query(`ul.options > li`).click()
    else get_input().dispatchEvent(fresh_key(`Enter`))
    await tick()
    expect(props.value).toEqual(mode === `single` ? `Beta` : [`Alpha`])
    // single mode replaces, so on_add reports only the new option as selected
    expect(on_add.mock.calls).toEqual(
      mode === `single` ? [[{ option: `Beta`, selected: [`Beta`] }]] : [],
    )
    expect(on_max_reached.mock.calls).toEqual(
      mode === `single`
        ? []
        : [[{ selected: [`Alpha`], max_select: 1, attempted_option: `Beta` }]],
    )
  },
)

test.each([0, ``])(`single mode preserves falsy value %j`, (value) => {
  const select = mount_2way({ options: [value, `other`], mode: `single`, value })
  expect(select.value).toBe(value)
})

// untyped runtime data can bypass the prop types, so every contradiction must fail on mount
test.each<[string, Record<string, unknown>, string]>([
  [
    `array value in single mode`,
    { mode: `single`, value: [`Red`] },
    `value must be an option or null`,
  ],
  [
    `scalar value in multiple mode`,
    { mode: `multiple`, value: `Red` },
    `value must be an array`,
  ],
  [
    `max_select in single mode`,
    { mode: `single`, max_select: 2 },
    `max_select is only available in multiple mode`,
  ],
  [`removed selected prop`, { selected: [`Red`] }, `use value instead of selected`],
  [`unknown mode`, { mode: `tags` }, `unknown mode tags`],
  [`max_select=0`, { max_select: 0 }, `max_select must be null or a positive integer`],
  [
    `required above max_select`,
    { required: 2, value: `Red`, mode: `single` },
    `max_select=1 < required=2`,
  ],
  [
    `input display in multiple mode`,
    { selected_display: `input` },
    `selected_display="input" requires mode="single"`,
  ],
  [
    `summary display in single mode`,
    { selected_display: `summary`, mode: `single` },
    `selected_display="summary" requires mode="multiple"`,
  ],
  [
    `summary display with load_options`,
    {
      selected_display: `summary`,
      load_options: async () => ({ options: [], has_more: false }),
    },
    `selected_display="summary" can't be combined with load_options`,
  ],
  [
    `summary display with max_visible_chips`,
    { selected_display: `summary`, max_visible_chips: 1 },
    `selected_display="summary" renders no chips`,
  ],
  [
    `sorted draggable selections`,
    { sort_selected: true, selected_options_draggable: true },
    `sort_selected cannot be combined with selected_options_draggable`,
  ],
  [
    `user options without a creation message`,
    { create_option_msg: ``, allow_user_options: true },
    `requires a non-empty create_option_msg or explicit null`,
  ],
  [
    `object option without a label`,
    { options: [{ foo: 42 }] },
    `MultiSelect: option object must have a label key`,
  ],
  [
    `unknown option style key`,
    { options: [{ label: `foo`, style: { invalid: `color: green;` } }] },
    `MultiSelect: option style may only contain "option" and "selected" keys`,
  ],
  [
    `negative max_visible_chips`,
    { max_visible_chips: -2 },
    `max_visible_chips must be null or a non-negative integer`,
  ],
])(`rejects %s`, (_desc, props, message) => {
  expect(() => mount_multiselect({ options: [`Red`], ...props })).toThrow(message)
})

describe(`selected_display=input`, () => {
  const color_options = [`Red`, `Green`, `Blue`]
  const input_display_props = {
    mode: `single` as const,
    selected_display: `input`,
  } satisfies Pick<MultiSelectProps, `mode` | `selected_display`>

  const mount_input_display = (
    props: Partial<Extract<Test2WayBindProps, { mode: `single` }>> = {},
    target: HTMLElement = document.body,
  ) => mount_test(Test2WayBind, { ...input_display_props, ...props }, target).instance

  test.each([
    { options: [`Red`, `Green`], expected: `Red`, expected_value: `Red` },
    { options: [1, 2], expected: `1`, expected_value: 1 },
    {
      options: [
        { label: `Red`, value: `#f00` },
        { label: `Green`, value: `#0f0` },
      ],
      expected: `Red`,
      expected_value: { label: `Red`, value: `#f00` },
    },
  ])(
    `commits $expected to the editable input without rendering chips`,
    async ({ options, expected, expected_value }) => {
      const select = mount_input_display({ options, close_dropdown_on_select: false })

      await click(`ul.options > li`)

      const input = get_input()
      expect(input.value).toBe(expected)
      expect(select.search_text).toBe(expected)
      expect(select.value).toEqual(expected_value)
      expect(selected_chips()).toHaveLength(0)
      expect(user_msg_text()).toBeUndefined()
    },
  )

  test(`typing exact option label does not auto-select without explicit commit`, async () => {
    const select = mount_input_display({ options: [`Red`, `Green`] })

    await type_search_text(`Red`)

    expect(select.search_text).toBe(`Red`)
    expect(select.value).toBeNull()
  })

  test(`programmatic value update and clear syncs visible input text`, async () => {
    const options = [
      { label: `Red`, value: `#f00` },
      { label: `Green`, value: `#0f0` },
    ]
    const select = mount_input_display({ options })

    select.value = options[1]
    await tick()

    const input = get_input()
    expect(input.value).toBe(`Green`)
    expect(select.search_text).toBe(`Green`)
    expect(select.value).toEqual(options[1])

    select.value = null
    await tick()

    expect(input.value).toBe(``)
    expect(select.search_text).toBe(``)
    expect(select.value).toBeNull()
  })

  test.each<[string, (input: HTMLInputElement) => Promise<unknown>]>([
    [`caret click`, click_expand_icon],
    [`input focus`, focus_input],
    [
      `ArrowDown`,
      async (input) => {
        input.focus()
        await press_sequence(input, `ArrowDown`)
      },
    ],
  ])(
    `reopening after commit via %s shows all options with selected option marked`,
    async (_, reopen) => {
      mount_input_display({ options: color_options })

      await click(option_by_label(`Red`))

      const input = get_input()
      expect(input.value).toBe(`Red`)

      await reopen(input)

      expect(input.getAttribute(`aria-expanded`)).toBe(`true`)
      expect(option_texts()).toEqual(color_options)

      const selected_option = option_by_label(`Red`)
      expect(selected_option.classList.contains(`selected`)).toBe(true)
      expect(selected_option.getAttribute(`aria-selected`)).toBe(`true`)
    },
  )

  test(`selecting from reopened committed list replaces value and remains form-valid`, async () => {
    const form = make_form()
    const select = mount_input_display(
      { options: color_options, value: `Red`, name: `color`, required: true, open: true },
      form,
    )
    await tick()

    await click(option_by_label(`Green`))

    expect(get_input().value).toBe(`Green`)
    expect(select.value).toBe(`Green`)
    expect(form.checkValidity()).toBe(true)
    expect(new FormData(form).get(`color`)).toBe(`Green`)
  })

  test.each([false, true])(
    `typing after committed input text filters results with beforeinput=%s`,
    async (beforeinput) => {
      const onbeforeinput = vi.fn()
      const select = mount_input_display({
        options: color_options,
        value: `Red`,
        open: true,
        onbeforeinput,
      })
      await tick()

      expect(option_texts()).toEqual(color_options)

      const input = get_input()
      expect(input.value).toBe(`Red`)
      onbeforeinput.mockImplementation(() => select.value)
      if (beforeinput) {
        const event = new InputEvent(`beforeinput`, {
          bubbles: true,
          inputType: `insertText`,
        })
        input.dispatchEvent(event)
        expect(onbeforeinput).toHaveBeenCalledExactlyOnceWith(event)
        expect(onbeforeinput).toHaveReturnedWith(null)
      }
      await type_search_text(`Bl`, input)

      // editing the committed text drops the selection but keeps the draft
      expect(option_texts()).toEqual([`Blue`])
      expect(document.querySelector(`ul.options > li.selected`)).toBeNull()
      expect(input.value).toBe(`Bl`)
      expect(select.search_text).toBe(`Bl`)
      expect(select.value).toBeNull()

      await click_expand_icon()

      expect(input.getAttribute(`aria-expanded`)).toBe(`false`)

      await click_expand_icon()

      expect(option_texts()).toEqual(color_options)
    },
  )

  test(`caret click after custom draft shows all options and toggles closed`, async () => {
    const select = mount_input_display({ options: color_options })

    const input = await focus_input()
    await type_search_text(`Purple`, input)

    expect(option_texts()).toEqual([])
    expect(user_msg_text()).toContain(`No matching options`)

    await click_expand_icon()

    expect(input.getAttribute(`aria-expanded`)).toBe(`false`)

    await click_expand_icon()

    expect(input.value).toBe(`Purple`)
    expect(option_texts()).toEqual(color_options)
    expect(user_msg_text()).toBeUndefined()
    expect(select.value).toBeNull()

    // closing ends show-all: reopening without the caret filters by the draft again
    press_key(input, `Escape`)
    await tick()
    press_key(input, `ArrowDown`)
    await tick()
    expect(option_texts()).toEqual([])
    await click_expand_icon() // closes
    await click_expand_icon() // reopens showing all

    await click(option_by_label(`Green`))

    expect(input.value).toBe(`Green`)
    expect(select.search_text).toBe(`Green`)
    expect(select.value).toBe(`Green`)
  })

  test(`keyboard selection keeps aria-activedescendant valid and Escape preserves text`, async () => {
    const select = mount_input_display({ options: [`Red`, `Green`], open: true })
    const input = get_input()

    press_key(input, `ArrowDown`)
    await tick()
    const active_id = input.getAttribute(`aria-activedescendant`)
    expect(active_id).toBeTypeOf(`string`)
    expect(document.querySelector(`#${active_id}`)).toBeInstanceOf(HTMLLIElement)

    press_key(input, `Enter`)
    await tick()
    expect(input.value).toBe(`Red`)
    expect(select.value).toBe(`Red`)
    expect(selected_chips()).toHaveLength(0)

    press_key(input, `Escape`)
    await tick()
    expect(input.value).toBe(`Red`)
    expect(input.getAttribute(`aria-expanded`)).toBe(`false`)
  })

  test(`Backspace edits text normally instead of removing hidden chips`, async () => {
    const select = mount_input_display({ options: [`Red`, `Green`], value: `Red` })
    await tick()
    const input = get_input()

    expect(press_key(input, `Backspace`).defaultPrevented).toBe(false)

    await type_search_text(`Re`, input)

    expect(input.value).toBe(`Re`)
    expect(select.search_text).toBe(`Re`)
    expect(select.value).toBeNull()
    expect(document.querySelectorAll(`ul.selected > li.highlighted`)).toHaveLength(0)
    // the draft activates its first match
    expect(input.getAttribute(`aria-activedescendant`)).toBe(option_rows()[0].id)
  })

  test(`form submits visible text for draft and object-option values`, async () => {
    const form = make_form()
    const options = [
      { label: `Red`, value: `#f00` },
      { label: `Green`, value: `#0f0` },
    ]
    mount_multiselect(
      { ...input_display_props, options, name: `color`, required: true },
      form,
    )

    const input = get_input()
    expect(form.checkValidity()).toBe(false)

    await type_search_text(`custom color`, input)
    expect(form.checkValidity()).toBe(true)
    expect(new FormData(form).get(`color`)).toBe(`custom color`)

    await type_search_text(``, input)
    await click(`ul.options > li`)
    expect(new FormData(form).get(`color`)).toBe(`Red`)
  })

  test(`input_props forwards text-input attributes without overriding managed ARIA`, () => {
    mount_multiselect({
      ...input_display_props,
      options: [`Red`],
      input_props: {
        maxlength: 5,
        readonly: true,
        [`aria-label`]: `Color input`,
        [`aria-expanded`]: `true`,
        role: `textbox`,
      },
    })

    const input = get_input()
    expect(input.maxLength).toBe(5)
    expect(input.readOnly).toBe(true)
    expect(input.getAttribute(`aria-label`)).toBe(`Color input`)
    expect(input.getAttribute(`role`)).toBe(`combobox`)
    expect(input.getAttribute(`aria-expanded`)).toBe(`false`)
  })

  test(`quiet datalist mode commits custom text without create or no-match messages`, async () => {
    const select = mount_input_display({
      options: [],
      allow_user_options: true,
      create_option_msg: null,
      labels: { no_matches: `` },
    })
    const input = await type_search_text(`Durian`)
    expect(user_msg_text()).toBeUndefined()

    press_key(input, `Enter`)
    await tick()

    expect(input.value).toBe(`Durian`)
    expect(select.value).toBe(`Durian`)
    expect(selected_chips()).toHaveLength(0)
  })

  test(`keep_selected_in_dropdown does not toggle away committed input selection`, async () => {
    const select = mount_input_display({
      options: [`Red`, `Green`],
      keep_selected_in_dropdown: `plain`,
      value: `Red`,
      open: true,
    })
    await tick()

    await click(`ul.options > li.selected`)

    expect(select.value).toBe(`Red`)
    expect(get_input().value).toBe(`Red`)
  })

  test(`load_options searches empty for committed text and the draft once edited`, async () => {
    vi.useFakeTimers()
    const fetch_fn = vi.fn(() =>
      Promise.resolve({ options: [`Alpha`, `Beta`], has_more: false }),
    )
    mount_multiselect({
      ...input_display_props,
      value: `Alpha`,
      load_options: { fetch: fetch_fn, debounce_ms: 0 },
    })
    const input = get_input()

    input.focus()
    await vi.runAllTimersAsync()
    expect(fetch_fn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ search: ``, offset: 0, limit: 50 }),
    )

    await type_search_text(`Al`, input)
    await vi.runAllTimersAsync()
    expect(fetch_fn).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: `Al`, offset: 0, limit: 50 }),
    )
  })
})

test.each<[string, boolean | number, number[], number | null, boolean]>([
  [`optional empty selection`, false, [], null, true],
  [`required empty selection`, true, [], null, false],
  [`one required at max boundary`, 1, [1], 1, true],
  [`two required with one selected`, 2, [1], null, false],
  [`two required and selected`, 2, [1, 2], 2, true],
])(`form validation: %s`, async (_, required, selected, max_select, form_valid) => {
  const form = make_form()
  mount_multiselect({ options: [1, 2, 3], required, value: selected, max_select }, form)
  await tick()
  expect(form.checkValidity()).toBe(form_valid)
})

test.each([
  [[1, 2, 3]],
  [[`a`, `b`, `c`]],
  [[{ label: `a` }, { label: `b` }, { label: `c` }]],
])(`submits selected options=%j as JSON`, async (options) => {
  const form = make_form()
  mount_multiselect({ options, name: `choices`, required: true }, form)
  expect(form.checkValidity()).toBe(false)

  for (const _ of options) await click(`ul.options li`)
  expect(form.checkValidity()).toBe(true)
  // parse rather than compare the JSON text, which is brittle to key order and spacing
  const submitted = new FormData(form).get(`choices`)
  if (typeof submitted !== `string`) throw new TypeError(`expected a string form value`)
  expect(JSON.parse(submitted)).toEqual(options)
})

test(`form_serialize customizes chip-mode form values`, async () => {
  const form = make_form()
  const options = [`Red`, `Green`]
  const form_serialize = (selected: Option[]) => selected.map(String).join(`|`)
  mount_multiselect({ options, name: `choices`, form_serialize }, form)
  for (const _ of options) await click(`ul.options li`)
  expect(new FormData(form).get(`choices`)).toBe(`Red|Green`)
})

// validity follows the value, so a parent change after a failed submit revalidates
// https://github.com/janosh/svelte-widgets/issues/285
test.each([
  {
    desc: `dropping required`,
    props: {},
    change: (props: MultiSelectProps) => (props.required = false),
    valid: true,
  },
  {
    desc: `a parent value`,
    props: {},
    change: (props: MultiSelectProps) => {
      props.value = [1]
    },
    valid: true,
  },
  {
    desc: `a parent value with an empty custom message`,
    props: { labels: { select_an_option: `` } },
    change: (props: MultiSelectProps) => {
      props.value = [1]
    },
    valid: true,
  },
  {
    // an add clears the error styling while an unmet `required` stays invalid
    desc: `adding one option short of required=3`,
    props: { required: 3, value: [1] },
    change: () => doc_query(`ul.options > li`).click(),
    valid: false,
  },
])(
  `after a failed submit, $desc revalidates`,
  async ({ props: extra, change, valid }) => {
    const form = make_form()
    const props = $state<MultiSelectProps>({
      options: [1, 2, 3],
      required: true,
      ...extra,
    })
    mount_multiselect(props, form)
    await tick()
    expect(form.checkValidity()).toBe(false)
    flushSync()
    expect(doc_query(`div.multiselect`).classList.contains(`invalid`)).toBe(true)

    change(props)
    flushSync()
    expect(form.checkValidity()).toBe(valid)
    expect(doc_query(`div.multiselect`).classList.contains(`invalid`)).toBe(false)
  },
)

// adding or removing (including every chip at once) clears the invalid state
test.each([`ul.options > li`, `button.remove-all`])(
  `invalid=true sets class 'invalid' and aria-invalid until %s is clicked`,
  async (selector) => {
    mount_multiselect({ options: [1, 2, 3], value: [1, 2], invalid: true })

    const input = get_input()
    expect(input.getAttribute(`aria-invalid`)).toBe(`true`)
    const multiselect = doc_query(`div.multiselect`)
    expect(multiselect.classList.contains(`invalid`)).toBe(true)

    await click(selector)

    expect(input.getAttribute(`aria-invalid`)).toBeNull()
    expect(multiselect.classList.contains(`invalid`)).toBe(false)
  },
)

// a pointer press on remove-all runs mouseup before click: like chips and the "+N more"
// toggle, it must not bubble up and open the dropdown
test(`pressing remove-all removes without opening the dropdown`, async () => {
  const on_open = vi.fn()
  mount_multiselect({ options: [1, 2, 3], value: [1, 2], on_open })
  await mouseup(`button.remove-all`)
  await click(`button.remove-all`)
  expect(on_open).not.toHaveBeenCalled()
  expect(doc_query(`div.multiselect`).classList.contains(`open`)).toBe(false)
  expect(selected_chips()).toHaveLength(0)
})

test(`option labels render markup as text`, () => {
  const label = `<a href="https://example.com">example.com</a>`
  mount_multiselect({ options: [label], allow_user_options: true })
  expect(doc_query(`ul.options`).textContent).toContain(label)
  expect(document.querySelector(`a[href='https://example.com']`)).toBeNull()
})

test(`children snippet receives type='selected' for pills and type='option' for dropdown items`, () => {
  mount_snippets({
    snippet_variant: `children`,
    options: [`Red`, `Green`, `Blue`],
    value: [`Red`],
    open: true,
  })

  const selected_span = doc_query(`ul.selected [data-testid="multiselect-child"]`)
  expect(selected_span.dataset.type).toBe(`selected`)
  expect(selected_span.textContent).toBe(`Red`)

  const option_spans = document.querySelectorAll<HTMLElement>(
    `ul.options [data-testid="multiselect-child"]`,
  )
  // selected items stay out of the dropdown unless keep_selected_in_dropdown is set
  expect([...option_spans].map((span) => [span.dataset.type, span.textContent])).toEqual([
    [`option`, `Green`],
    [`option`, `Blue`],
  ])
})

test(`option snippet receives selected, active, and disabled booleans`, async () => {
  mount_snippets({
    snippet_variant: `option`,
    options: [
      { label: `Enabled`, value: 1 },
      { label: `Disabled`, value: 2, disabled: true },
    ],
    value: [{ label: `Enabled`, value: 1 }],
    keep_selected_in_dropdown: `plain`,
    open: true,
  })

  // [selected, disabled, active] per rendered option snippet
  const option_states = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        `ul.options [data-testid="multiselect-option"]`,
      ),
    ].map(({ dataset }) => [dataset.selected, dataset.disabled, dataset.active])
  // keep_selected_in_dropdown is why an already-selected option still shows in the list
  expect(option_states()).toEqual([
    [`true`, `false`, `false`],
    [`false`, `true`, `false`],
  ])

  doc_query(`ul.options > li`).dispatchEvent(fresh_mousemove())
  await tick()
  expect(option_states()).toEqual([
    [`true`, `false`, `true`],
    [`false`, `true`, `false`],
  ])
})

test(`expand_icon snippet receives open and disabled, open toggles when dropdown opens`, async () => {
  const unmount_disabled = mount_snippets({ options: [1, 2, 3], disabled: true })
  const disabled_expand = doc_query(`.expand-snippet`)
  expect(disabled_expand.dataset.disabled).toBe(`true`)
  expect(disabled_expand.dataset.open).toBe(`false`)

  await unmount_disabled()
  mount_snippets({ options: [1, 2, 3] })
  const expand = doc_query(`.expand-snippet`)
  expect(expand.dataset.open).toBe(`false`)

  await focus_input()
  expect(expand.dataset.open).toBe(`true`)
})

test.each([undefined, `left`, `right`] as const)(
  `expand_icon_position=%s places expand icon around selected list`,
  (position) => {
    mount_multiselect({ options: [1, 2, 3], expand_icon_position: position })
    const [expand_icon, selected_list] = [
      doc_query(`.expand-icon`),
      doc_query(`ul.selected`),
    ]
    if (position === `right`) expect(selected_list.nextElementSibling).toBe(expand_icon)
    else expect(expand_icon.nextElementSibling).toBe(selected_list)
  },
)

test(`expand_icon_position=none suppresses default and custom expand icons`, () => {
  mount_multiselect({ options: [1, 2, 3], expand_icon_position: `none` })
  mount_snippets({ options: [1, 2, 3], expand_icon_position: `none` })
  expect(document.querySelector(`.expand-icon`)).toBeNull()
  expect(document.querySelector(`.expand-snippet`)).toBeNull()
})

test(`expand icon click toggles dropdown in chips mode`, async () => {
  mount_multiselect({ options: [1, 2, 3] })

  const input = get_input()

  for (const expanded of [`true`, `false`, `true`]) {
    await click_expand_icon()
    expect(input.getAttribute(`aria-expanded`)).toBe(expanded)
  }

  await mouseup(`div.multiselect`)
  expect(input.getAttribute(`aria-expanded`)).toBe(`true`)
})

test(`remove_icon snippet receives option for per-item and is_remove_all flag`, () => {
  mount_snippets({ options: [1, 2, 3], value: [1, 2] })

  const remove_spans = [...document.querySelectorAll<HTMLElement>(`.remove-snippet`)]
  // per-option removes first, then the remove-all button
  expect(
    remove_spans.map(({ dataset }) => [dataset.isRemoveAll, dataset.option]),
  ).toEqual([
    [`false`, `1`],
    [`false`, `2`],
    [`true`, undefined],
  ])
  expect(document.querySelectorAll(`button.remove.default-icon`)).toHaveLength(0)
})

test(`before_input and after_input snippets receive search_text and flank the input`, async () => {
  mount_snippets({ options: [1, 2, 3] })

  const search_texts = () =>
    [`.before-input-snippet`, `.after-input-snippet`].map(
      (selector) => doc_query(selector).dataset.searchText,
    )
  expect(search_texts()).toEqual([``, ``])

  const input = get_input()
  expect(doc_query(`.before-input-snippet`).nextElementSibling).toBe(input)
  expect(input.nextElementSibling).toBe(doc_query(`.after-input-snippet`))

  await type_search_text(`test`, input)
  expect(search_texts()).toEqual([`test`, `test`])
})

test(`selected_item snippet receives selected option and index`, () => {
  mount_snippets({ options: [`red`, `blue`], value: [`red`, `blue`] })

  const selected_items = [
    ...document.querySelectorAll<HTMLElement>(`.selected-item-snippet`),
  ]
  expect(selected_items.map((item) => item.textContent)).toEqual([`red`, `blue`])
  expect(selected_items.map((item) => item.dataset.idx)).toEqual([`0`, `1`])
})

test(`user_msg snippet receives search text, message type, and message`, async () => {
  mount_snippets({ options: [`red`], allow_user_options: true, open: true })

  await type_search_text(`purple`)

  const user_msg = doc_query(`.user-msg-snippet`)
  expect(user_msg.dataset.searchText).toBe(`purple`)
  expect(user_msg.dataset.msgType).toBe(`create`)
  expect(user_msg.textContent).toBe(`Create this option...`)
})

test.each([
  [`spinner`, { loading: true }, `.spinner-snippet`, `loading`],
  [`disabled_icon`, { disabled: true }, `.disabled-icon-snippet`, `disabled`],
])(`%s snippet replaces default icon`, (_label, props, selector, text) => {
  mount_snippets({ options: [1, 2, 3], ...props })

  expect(doc_query(selector).textContent).toBe(text)
})

test(`filter_func controls rendered options and matching_options`, async () => {
  const options = [`Alpha`, `Beta`, `Algae`]
  const filter_func = vi.fn((opt: Option, search_text: string) =>
    `${get_label(opt)}`.toLowerCase().startsWith(search_text.toLowerCase()),
  )
  const props = $state<MultiSelectProps>({
    filter_func,
    value: [],
    matching_options: [],
    open: true,
    options,
  })
  mount_multiselect(props)

  await type_search_text(`al`)

  expect(props.matching_options).toEqual([options[0], options[2]])
  expect(normalized_text(doc_query(`ul.options`))).toBe(`Alpha Algae`)
  filter_func.mockClear()
  props.value = [options[0]]
  await tick()
  expect(props.matching_options).toEqual([options[2]])
  expect(normalized_text(doc_query(`ul.options`))).toBe(`Algae`)
  expect(filter_func).not.toHaveBeenCalled()
})

test(`auto_scroll=false skips scrolling active options into view`, async () => {
  mount_multiselect({ auto_scroll: false, open: true, options: [`first`, `second`] })

  const options = [...document.querySelectorAll<HTMLElement>(`ul.options > li`)]
  for (const option of options) option.scrollIntoView = vi.fn()
  get_input().dispatchEvent(fresh_key(`ArrowDown`))
  await tick()

  expect(active_text()).toBe(`first`)
  for (const option of options) expect(option.scrollIntoView).not.toHaveBeenCalled()
})

test.each([
  [
    `highlight_matches=false suppresses highlighting`,
    { highlight_matches: false },
    false,
  ],
  [`typed search text is highlighted`, {}, true],
  // after committing, search_text is "Alpha" but no longer an active filter: highlighting
  // follows the effective filter text, not the raw search_text
  [
    `committed selected_display=input text is not highlighted`,
    {
      mode: `single` as const,
      selected_display: `input`,
      close_dropdown_on_select: false,
    },
    false,
  ],
] as const)(`%s`, async (_desc, extra_props, expect_highlight) => {
  const { set_spy, delete_spy } = stub_css_highlights()
  mount_multiselect({ open: true, options: [`Alpha`, `Beta`], ...extra_props })

  if (`selected_display` in extra_props) {
    await click(`ul.options > li`)
    expect(get_input().value).toBe(`Alpha`)
  } else await type_search_text(`Al`)

  if (expect_highlight) expect(set_spy).toHaveBeenCalled()
  else {
    expect(set_spy).not.toHaveBeenCalled()
    expect(delete_spy).not.toHaveBeenCalled()
  }
})

// an empty list shows the message on open without a query (#468), freeform inputs stay
// quiet, and matches hidden in collapsed groups don't count as "no match"
test.each<[string, MultiSelectProps, string, string | null]>([
  [`unmatched search`, { options: [1, 2, 3] }, `4`, `No matching options`],
  [`no options`, { options: [] }, ``, `No matching options`],
  [`external loading`, { options: [], loading: true }, ``, null],
  [`all options selected`, { options: [1, 2], value: [1, 2] }, ``, `No matching options`],
  [`freeform input`, { options: [], allow_user_options: true }, ``, null],
  [
    `matches in collapsed group`,
    {
      options: [{ label: `foo`, group: `A` }],
      collapsible_groups: true,
      collapsed_groups: new Set([`A`]),
      search_expands_collapsed_groups: false,
    },
    `foo`,
    null,
  ],
])(`no-match row with %s`, async (_name, props, search, expected) => {
  const on_change = vi.fn()
  mount_multiselect({ ...props, open: true, on_change })
  const input = await type_search_text(search)
  const listbox = document.querySelector(`ul.options`)
  // aria-controls names the listbox exactly when it renders
  expect(input.getAttribute(`aria-controls`)).toBe(listbox?.id ?? null)
  const user_msg = listbox?.querySelector(`li.user-msg`)
  expect(user_msg?.textContent?.trim() ?? null).toBe(expected)
  if (!user_msg) return
  expect(listbox?.textContent?.trim()).toBe(expected) // the message is the only row
  await click(user_msg) // the message row is not an option, so it must not select
  expect(on_change).not.toHaveBeenCalled()
})

test.each([
  [[`foo`, `bar`, `baz`]],
  [[1, 2, 3]],
  [[`foo`, 2, `baz`]],
  [[{ label: `foo` }, { label: `bar` }, { label: `baz` }]],
  [[{ label: `foo`, value: 1, key: `whatever` }]],
])(`single remove button removes 1 selected option`, async (options_set) => {
  mount_multiselect({ options: options_set, value: [...options_set] })

  await click(`ul.selected button[title='Remove ${get_label(options_set[0])}']`)

  const remaining_labels = options_set.slice(1).map(get_label).join(` `)
  expect(selected_text()).toBe(remaining_labels)
  expect(selected_chips()).toHaveLength(options_set.length - 1)
})

// remove-all only shows with 2+ selected options; the last button (remove-all, or the lone
// chip's remove) clears the selection
test.each([
  [
    [1, 2, 3],
    [`Remove 1`, `Remove 2`, `Remove 3`, `Remove all`],
  ],
  [[1], [`Remove 1`]],
])(`value=%j renders remove buttons %j`, async (value, expected) => {
  mount_multiselect({ options: [1, 2, 3], value })
  const buttons = [...document.querySelectorAll<HTMLElement>(`button.remove`)]
  expect(buttons.map(({ title }) => title)).toEqual(expected)
  // without a remove_icon snippet, every remove button gets the default icon
  expect(document.querySelectorAll(`button.remove.default-icon`)).toHaveLength(
    expected.length,
  )

  await click(buttons.at(-1))
  expect(selected_text()).toBe(``)
})

test(`can't select disabled options`, async () => {
  mount_multiselect({
    options: [1, 2, 3].map((label) => ({ label, disabled: label === 1 })),
  })
  for (const li of document.querySelectorAll(`ul.options > li`)) await click(li)
  expect(selected_text()).toBe(`2 3`)
})

test(`auto_scroll scopes active option lookup to current instance`, async () => {
  const [first_target, second_target] = [create_element(), create_element()]
  mount_multiselect({ options: [`first`], open: true, active_index: 0 }, first_target)
  mount_multiselect({ options: [`second`], open: true }, second_target)
  const [first_active, second_option] = [
    first_target.querySelector<HTMLElement>(`ul.options > li`),
    second_target.querySelector<HTMLElement>(`ul.options > li`),
  ]
  if (!first_active || !second_option) throw new Error(`Expected both option lists`)
  first_active.scrollIntoView = vi.fn()
  second_option.scrollIntoView = vi.fn()

  second_target
    .querySelector<HTMLInputElement>(`input[autocomplete]`)
    ?.dispatchEvent(fresh_key(`ArrowDown`))
  await tick()
  await tick()

  expect(first_active.scrollIntoView).not.toHaveBeenCalled()
  expect(second_option.scrollIntoView).toHaveBeenCalledOnce()
})

test(`can't select more than max_select options`, async () => {
  mount_multiselect({ options: [...Array.from({ length: 10 }).keys()], max_select: 2 })

  // click the first rendered option 10 times: selects 0 and 1, then no-ops
  for (const _ of Array.from({ length: 10 })) {
    document.querySelector<HTMLLIElement>(`ul.options > li`)?.click()
    await tick()
  }

  expect(selected_text()).toBe(`0 1`)
})

// https://github.com/janosh/svelte-widgets/issues/353
test.each<[string, MultiSelectProps, boolean]>([
  [`stays closed when can_remove is true`, { value: [1, 2] }, false],
  [
    `opens when min_select prevents removal`,
    { value: 1, min_select: 1, mode: `single` },
    true,
  ],
])(`clicking selected item %s`, async (_case, props, expect_open) => {
  mount_multiselect({ options: [1, 2, 3], ...props })
  const is_open = () => doc_query(`div.multiselect`).classList.contains(`open`)
  expect(is_open()).toBe(false)

  await mouseup(`ul.selected > li`)
  expect(is_open()).toBe(expect_open)
})

// duplicates=false shows the duplicate warning, duplicates=true the option plus create msg
test.each(
  [
    [`1`, `2`, `3`],
    [1, 2, 3],
  ].flatMap((options) => [false, true].map((duplicates) => ({ options, duplicates }))),
)(
  `typing a selected option with duplicates=$duplicates for options=$options`,
  async ({ options, duplicates }) => {
    mount_multiselect({
      options,
      allow_user_options: true,
      duplicates,
      labels: { duplicate_option: `This is already selected` },
      value: [options[0]],
    })

    await type_search_text(`${options[0]}`)
    expect(normalized_text(doc_query(`ul.options`))).toBe(
      duplicates ? `1 Create this option...` : `This is already selected`,
    )
  },
)

test.each([
  [true, ``, `click`],
  [false, `1`, `click`],
  [true, ``, `enter`],
  [false, `1`, `enter`],
] as const)(
  `reset_filter_on_add=%j clears input (expected=%j) on %s`,
  async (reset_filter_on_add, expected, method) => {
    mount_multiselect({
      options: [1, 2, 3],
      reset_filter_on_add,
      close_dropdown_on_select: false,
    })

    const input = await type_search_text(`1`)

    if (method === `click`) await click(`ul.options li`)
    else await press_sequence(input, `ArrowDown`, `Enter`)

    expect(input.value).toBe(expected)
  },
)

test.each<[string, MultiSelectProps, string, number]>([
  [`max_select constraint prevents add`, { value: [1, 2], max_select: 2 }, `3`, 2],
  [
    `min_select constraint prevents remove`,
    { value: [1], min_select: 1, keep_selected_in_dropdown: `plain` },
    `1`,
    1,
  ],
])(
  `reset_filter_on_add=true preserves search_text when %s`,
  async (_case, props, search_text, expected_selected_count) => {
    mount_multiselect({
      options: [1, 2, 3],
      reset_filter_on_add: true,
      close_dropdown_on_select: false,
      ...props,
    })

    const input = await type_search_text(search_text)

    await press_sequence(input, `ArrowDown`, `Enter`)

    expect(input.value).toBe(search_text)
    expect(selected_chips()).toHaveLength(expected_selected_count)
  },
)

test(`disabled multiselect disables input, removal controls, and shows disabled icon`, () => {
  mount_multiselect({ options: [1, 2, 3], value: [1, 2], disabled: true })

  const wrapper = doc_query(`div.multiselect`)
  expect(wrapper.classList).toContain(`disabled`)
  expect(wrapper.getAttribute(`title`)).toBe(MULTI_SELECT_LABELS.input_disabled)
  expect(get_input().disabled).toBe(true)
  expect(document.querySelector(`button.remove`)).toBeNull()

  const disabled_icon = doc_query(`svg[data-name='disabled-icon']`)
  expect(disabled_icon.getAttribute(`aria-disabled`)).toBe(`true`)
})

test(`can remove user-created selected option which is not in dropdown list`, async () => {
  // allow_user_options=true (not 'append'): user options are selected without joining the
  // dropdown list, and remove() must still delete them
  mount_multiselect({ options: [`1`, `2`, `3`], allow_user_options: true })

  await create_user_option(`foo`)
  expect(selected_text()).toBe(`foo`)

  await click(`ul.selected li button[title*='Remove']`)

  expect(selected_text()).toBe(``)
})

// https://github.com/janosh/svelte-widgets/issues/409
// whitespace-only input must never be added (was coerced via Number("  ") / key 0 duplicates)
test.each([
  {
    label: `string options`,
    props: { options: [`a`, `b`], allow_user_options: true } satisfies MultiSelectProps,
  },
  {
    label: `numeric options`,
    props: { options: [1, 2, 3], allow_user_options: true } satisfies MultiSelectProps,
  },
  {
    label: `empty options hides dropdown`,
    props: { options: [], allow_user_options: true } satisfies MultiSelectProps,
    search: ` `,
    hide_dropdown: true,
  },
  {
    label: `load_options empty (double Enter)`,
    props: {
      load_options: {
        fetch: vi.fn().mockResolvedValue({ options: [], has_more: false }),
        debounce_ms: 0,
      },
      allow_user_options: true,
    } satisfies MultiSelectProps,
    double_enter: true,
  },
])(
  `whitespace-only input rejected: $label`,
  async ({ props, search = `    `, double_enter = false, hide_dropdown = false }) => {
    const uses_timers = `load_options` in props
    if (uses_timers) vi.useFakeTimers()
    const on_add = vi.fn()
    mount_multiselect({ ...props, on_add, open: true })
    if (uses_timers) await vi.runAllTimersAsync()

    const input = get_input()
    input.focus()
    await type_search_text(search, input)
    if (uses_timers) await vi.runAllTimersAsync()

    if (hide_dropdown) expect(document.querySelector(`ul.options`)).toBeNull()

    input.dispatchEvent(fresh_key(`Enter`))
    if (uses_timers) await vi.runAllTimersAsync()
    else await tick()
    if (double_enter) {
      input.dispatchEvent(fresh_key(`Enter`))
      await vi.runAllTimersAsync()
    }

    expect(on_add).not.toHaveBeenCalled()
    expect(selected_chips()).toHaveLength(0)
  },
)

// typed text becomes a number only beside number options and only when canonical; a
// loader's empty batch falls back to the selection to tell the option type
const empty_loader = {
  fetch: async () => ({ options: [], has_more: false }),
  debounce_ms: 0,
}
type CoercionRow = [MultiSelectProps & { mode?: `multiple` }, string, string | number]
test.each<CoercionRow>([
  ...[`007`, `0x10`, `1e3`].map((text): CoercionRow => [{ options: [] }, text, text]),
  [{ options: [1, 2] }, `42`, 42],
  [{ options: [1, 2] }, ` 42 `, 42],
  ...[`007`, `1e3`, `1.50`, `NaN`, `Infinity`, `-Infinity`].map((text): CoercionRow => [
    { options: [1, 2] },
    text,
    text,
  ]),
  [{ load_options: empty_loader, value: [1] }, `42`, 42],
])(`typed text over %j creates %j as %j`, async (extra, text, expected) => {
  vi.useFakeTimers()
  const props = $state<MultiSelectProps>({
    value: [],
    ...extra,
    allow_user_options: true,
  })
  mount_multiselect(props)
  const input = await focus_input()
  await type_search_text(text, input)
  await vi.runAllTimersAsync()
  input.dispatchEvent(fresh_key(`Enter`))
  await vi.runAllTimersAsync()
  expect(props.value).toEqual([
    ...(Array.isArray(extra.value) ? extra.value : []),
    expected,
  ])
})

test.each([[[1]], [[1, 2]], [[1, 2, 3]]])(
  `does not render remove buttons if selected.length <= min_select`,
  (selected) => {
    const min_select = 2
    mount_multiselect({ options: [1, 2, 3, 4], min_select, value: selected })

    const can_remove = selected.length > min_select
    expect(document.querySelectorAll(`ul.selected button[title*='Remove']`)).toHaveLength(
      can_remove ? selected.length : 0,
    )
    // [1, 2] hides remove-all because of min_select, not the single-selection rule
    expect(document.querySelectorAll(`button.remove-all`)).toHaveLength(
      Number(can_remove),
    )
  },
)

test(`remove all button does not remove items when min_select constraint would be violated`, async () => {
  const options = [`Red`, `Green`, `Yellow`]
  mount_multiselect({ options, value: [`Red`], min_select: 1, max_select: 2 })
  expect(document.querySelector(`button.remove-all`)).toBeNull()

  const input = get_input()
  input.focus()
  // Red is already selected so it is filtered out of the dropdown: this Enter adds
  // Green, pushing selected past min_select and bringing the remove-all button back
  await press_sequence(input, `ArrowDown`, `Enter`)

  expect(selected_text()).toBe(`Red Green`)

  // doc_query throws if the button is still hidden, so this is the visibility assertion
  await click(`button.remove-all`)

  // min_select=1 keeps the first item
  expect(selected_text()).toBe(`Red`)
})

// simulate a real chip drag: dragstart on the source li, then drop on the target
async function drag_chip(source_idx: number, target_idx: number) {
  const transfer = new DataTransfer()
  doc_query(`ul.selected li:nth-child(${source_idx + 1})`).dispatchEvent(
    drag_event(`dragstart`, transfer),
  )
  doc_query(`ul.selected li:nth-child(${target_idx + 1})`).dispatchEvent(
    drag_event(`drop`, transfer),
  )
  await tick()
}

test(`reordering chips keeps invalid set`, async () => {
  mount_multiselect({ options: [1, 2, 3], value: [1, 2], invalid: true })
  await drag_chip(0, 1)
  expect(get_input().getAttribute(`aria-invalid`)).toBe(`true`)
})

// https://github.com/janosh/svelte-widgets/issues/176 (reorder)
// https://github.com/janosh/svelte-widgets/issues/371 (on_reorder/on_change events)
test(`dragging selected options across each other reorders them and fires on_reorder + on_change`, async () => {
  const options = [1, 2, 3]
  const [on_reorder, on_change] = [vi.fn(), vi.fn()]
  mount_multiselect({ options, value: options, on_reorder, on_change })
  expect(selected_text()).toBe(`1 2 3`)

  await drag_chip(1, 0)
  expect(selected_text()).toBe(`2 1 3`)
  expect(on_reorder).toHaveBeenCalledExactlyOnceWith({
    options: [2, 1, 3],
    previous: [1, 2, 3],
  })
  expect(on_change).toHaveBeenCalledExactlyOnceWith({
    options: [2, 1, 3],
    type: `reorder`,
  })

  await drag_chip(0, 1)
  expect(selected_text()).toBe(`1 2 3`)
  expect(on_reorder).toHaveBeenLastCalledWith({
    options: [1, 2, 3],
    previous: [2, 1, 3],
  })
})

test(`canceled drag clears the active drop-target highlight`, async () => {
  const options = [1, 2, 3]
  mount_multiselect({ options, value: options })

  const li = doc_query(`ul.selected li`)
  const transfer = new DataTransfer()
  li.dispatchEvent(drag_event(`dragstart`, transfer))
  li.dispatchEvent(drag_event(`dragenter`, transfer))
  await tick()
  expect(li.classList.contains(`active`)).toBe(true)

  // user cancels the drag (Escape / drop outside list) -> dragend fires without drop
  li.dispatchEvent(drag_event(`dragend`, new DataTransfer()))
  await tick()
  expect(li.classList.contains(`active`)).toBe(false)
})

// drag-drop must reject foreign/invalid drag data (previously corrupted selected)
test.each([
  [`non-numeric text`, `hello`],
  [`empty string`, ``],
  [`out-of-range numeric prefix`, `42 items`],
  [`negative index`, `-1`],
  // passes parseInt but no dragstart fired on this instance, so it is a foreign source
  [`valid-looking numeric text without dragstart`, `0`],
])(`drop with foreign/invalid drag data (%s) is a no-op`, async (_desc, drag_data) => {
  const on_reorder = vi.fn()
  mount_multiselect({ options: [1, 2, 3], value: [1, 2, 3], on_reorder })

  const transfer = new DataTransfer()
  transfer.setData(`text/plain`, drag_data)
  const chip = doc_query(`ul.selected li:nth-child(2)`)
  chip.dispatchEvent(drag_event(`dragenter`, transfer))
  const dragover = drag_event(`dragover`, transfer)
  chip.dispatchEvent(dragover)
  chip.dispatchEvent(drag_event(`drop`, transfer))
  await tick()

  // chips don't advertise themselves as drop targets for foreign data
  expect(dragover.defaultPrevented).toBe(false)
  expect(selected_text()).toBe(`1 2 3`)
  expect(on_reorder).not.toHaveBeenCalled()
  // no dragend reaches this instance for a foreign drag, so it must not mark a drop target
  expect(document.querySelector(`ul.selected li.active`)).toBeNull()
})

test(`throws synchronously when adding an empty option`, () => {
  mount_multiselect({ options: [``] })
  const empty_option = doc_query<HTMLLIElement>(`ul.options > li`)
  // invoke Svelte's delegated handler directly so a rejected promise can't look synchronous
  const event_symbol = Object.getOwnPropertySymbols(empty_option).find(
    (symbol) => symbol.description === `events`,
  )
  if (!event_symbol) throw new Error(`Svelte event handlers not found`)
  const event_handlers = (
    empty_option as HTMLLIElement & Record<symbol, { click?: unknown }>
  )[event_symbol]
  const click_handler = event_handlers.click
  if (typeof click_handler !== `function`)
    throw new TypeError(`Svelte click handler not found`)

  expect(() => click_handler.call(empty_option, new MouseEvent(`click`))).toThrow(
    `MultiSelect: cannot add an empty option, got ""`,
  )
})

// options: [1,2,3], selected: [1,2] → clicking ul.options li adds 3,
// clicking ul.selected button.remove removes 1, clicking button.remove-all removes all
test.each([
  [`add`, `ul.options li`, { option: 3 }],
  [`change`, `ul.selected button.remove`, { option: 1, type: `remove` }],
  [`remove_all`, `button.remove-all`, { options: [1, 2] }], // removed options
  [`change`, `button.remove-all`, { options: [], type: `remove_all` }], // remaining selected
])(
  `fires %s event with expected payload when clicking %s`,
  (event_name, selector, expected) => {
    const spy = vi.fn()
    mount_multiselect({ options: [1, 2, 3], value: [1, 2], [`on_${event_name}`]: spy })

    doc_query(selector).click()

    expect(spy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(expected))
  },
)

async function create_user_option(search_text: string): Promise<void> {
  await type_search_text(search_text)
  await click(`ul.options li.user-msg`)
}

test.each([
  [[`foo`, `bar`, `baz`], `new-string-option`, `new-string-option`],
  [[1, 2, 3], `42`, 42],
  [
    [{ label: `foo` }, { label: `bar` }, { label: `baz` }],
    `new-object-option`,
    { label: `new-object-option` },
  ],
])(
  `fires on_create event with correct payload when user creates new option for different option types`,
  async (options, search_text, expected_created_option) => {
    const [on_create, on_add] = [vi.fn(), vi.fn()]
    mount_multiselect({ options, allow_user_options: true, on_create, on_add })

    await create_user_option(search_text)

    expect(on_create).toHaveBeenCalledExactlyOnceWith({
      option: expected_created_option,
    })
    // a user-created option fires on_add as well, not just on_create
    expect(on_add).toHaveBeenCalledExactlyOnceWith({
      option: expected_created_option,
      selected: [expected_created_option],
    })
  },
)

test.each<[string, boolean | `append`]>([
  [`allow_user_options=true`, true],
  [`allow_user_options=append`, `append`],
])(`on_create returning false rejects option (%s)`, async (_label, mode) => {
  const on_add = vi.fn()
  const initial_options = [`a`, `b`]
  const props = $state<MultiSelectProps>({
    options: [...initial_options],
    value: [],
    allow_user_options: mode,
    on_create: () => false,
    on_add,
  })
  mount_multiselect(props)

  await create_user_option(`rejected`)

  expect(on_add).not.toHaveBeenCalled()
  expect(props.value).toEqual([])
  if (mode === `append`) expect(props.options).toEqual(initial_options)
})

test(`allow_user_options=append keeps created options selectable after removal`, async () => {
  const props = $state<MultiSelectProps>({
    options: [`a`, `b`],
    value: [],
    allow_user_options: `append`,
  })
  mount_multiselect(props)

  await create_user_option(`foobar`)

  expect(props.options).toEqual([`a`, `b`, `foobar`])
  expect(props.value).toEqual([`foobar`])

  await click(`ul.selected button.remove`)
  expect(props.value).toEqual([])

  await type_search_text(`foobar`)

  await click(option_by_label(`foobar`))
  expect(props.value).toEqual([`foobar`])
})

const numeric_label_objects = [1, 2, 3].map((label) => ({ label }))
const string_label_objects = [`a`, `b`].map((label) => ({ label }))
test.each<{
  case: string
  options: Option[]
  value?: Option[]
  duplicates?: MultiSelectProps[`duplicates`]
  text: string
  added: Option[]
  via_create_row?: boolean
}>([
  {
    case: `numeric label objects`,
    options: numeric_label_objects,
    text: `2`,
    added: [numeric_label_objects[1]],
  },
  {
    case: `numeric labels, one selected`,
    options: numeric_label_objects,
    value: [numeric_label_objects[0]],
    text: `2`,
    added: [numeric_label_objects[1]],
  },
  {
    case: `string label objects`,
    options: string_label_objects,
    text: `b`,
    added: [string_label_objects[1]],
  },
  {
    case: `the create row`,
    options: string_label_objects,
    text: `b`,
    added: [string_label_objects[1]],
    via_create_row: true,
  },
  { case: `plain numbers`, options: [1, 2, 3], text: `2`, added: [2] },
  {
    case: `case-insensitive labels`,
    options: [`Apple`, `Banana`],
    duplicates: `case-insensitive`,
    text: `apple`,
    added: [`Apple`],
  },
  {
    case: `a disabled option (adds nothing)`,
    options: [{ label: `X`, disabled: true }, { label: `Y` }],
    text: `X`,
    added: [],
  },
])(
  `typed text naming an option selects it: $case`,
  async ({ options, value = [], duplicates, text, added, via_create_row = false }) => {
    const on_create = vi.fn()
    const props = $state<MultiSelectProps>({
      options,
      value,
      duplicates,
      allow_user_options: `append`,
      on_create,
    })
    mount_multiselect(props)

    const input = await type_search_text(text, await focus_input())
    if (via_create_row) await click(`ul.options li.user-msg`)
    else input.dispatchEvent(fresh_key(`Enter`))
    await tick()

    expect(props.value).toEqual([...value, ...added])
    expect(props.options).toEqual(options)
    expect(on_create).not.toHaveBeenCalled()
  },
)

test(`typed text matching only an option's value becomes a user option`, async () => {
  const on_create = vi.fn()
  const props = $state<MultiSelectProps>({
    options: [{ label: `Bar`, value: `foo` }],
    value: [],
    allow_user_options: true,
    on_create,
  })
  mount_multiselect(props)
  const input = await type_search_text(`foo`, await focus_input())
  input.dispatchEvent(fresh_key(`Enter`))
  await tick()
  expect(props.value).toEqual([{ label: `foo` }])
  expect(on_create).toHaveBeenCalledExactlyOnceWith({ option: { label: `foo` } })
})

test(`on_add selected accumulates and on_remove selected reflects removal`, async () => {
  const [on_add, on_remove] = [vi.fn(), vi.fn()]
  mount_multiselect({ options: [1, 2, 3], on_add, on_remove })

  await focus_input()
  await click(`ul.options li`)
  expect(on_add).toHaveBeenLastCalledWith({ option: 1, selected: [1] })

  await focus_input()
  await click(`ul.options li`)
  expect(on_add).toHaveBeenLastCalledWith({ option: 2, selected: [1, 2] })

  doc_query(`ul.selected button.remove`).click()
  expect(on_remove).toHaveBeenCalledExactlyOnceWith({ option: 1, selected: [2] })
})

test(`on_open and on_close fire once per transition`, async () => {
  const [on_open, on_close] = [vi.fn(), vi.fn()]
  mount_multiselect({ options: [1, 2, 3], on_open, on_close })

  // still closed, so an outside click must not fire
  await click(document.body)
  expect(on_close).not.toHaveBeenCalled()

  const input = await focus_input()
  expect(on_open).toHaveBeenCalledExactlyOnceWith({ via: `focus` })

  // already open, so a second click must not re-fire
  await mouseup(input)
  expect(on_open).toHaveBeenCalledOnce()
  await press_sequence(input, `Escape`)
  expect(on_close).toHaveBeenCalledExactlyOnceWith({ via: `escape` })

  // closed again, so no extra fire
  await click(document.body)
  expect(on_close).toHaveBeenCalledOnce()
})

// each case opens a closed dropdown whose input was blurred by an Escape close
test.each([
  [`pointer`, {}, (input: HTMLInputElement) => mouseup(input)],
  [`trigger`, {}, click_expand_icon],
  [`keyboard`, {}, (input: HTMLInputElement) => press_sequence(input, `ArrowDown`)],
  [`input`, {}, () => type_search_text(`2`)],
  [
    `shortcut`,
    { shortcuts: { open: `ctrl+o` } },
    async (input: HTMLInputElement) => {
      press_key(input, `o`, { ctrlKey: true })
      await tick()
    },
  ],
] as const)(`on_open reports via=%s`, async (via, props, open_it) => {
  const on_open = vi.fn()
  mount_multiselect({ options: [1, 2, 3], on_open, ...props })
  const input = await focus_input()
  await press_sequence(input, `Escape`)
  on_open.mockClear()
  await open_it(input)
  expect(on_open).toHaveBeenCalledExactlyOnceWith({ via })
})

test.each([
  [`tab`, {}, (input: HTMLInputElement) => press_sequence(input, `Tab`)],
  [
    `shortcut`,
    { shortcuts: { close: `ctrl+e` } },
    async (input: HTMLInputElement) => {
      press_key(input, `e`, { ctrlKey: true })
      await tick()
    },
  ],
  [`select`, { close_dropdown_on_select: true }, () => click(option_by_label(`2`))],
  [
    `blur`,
    {},
    async (input: HTMLInputElement) => {
      const external = create_element(`button`)
      input.dispatchEvent(
        new FocusEvent(`blur`, { bubbles: true, relatedTarget: external }),
      )
      await tick()
    },
  ],
  [
    `pointer`,
    {},
    async () => {
      create_element().dispatchEvent(new PointerEvent(`pointerdown`, { bubbles: true }))
      await tick()
    },
  ],
  [`trigger`, {}, click_expand_icon],
] as const)(`on_close reports via=%s`, async (via, props, close) => {
  const on_close = vi.fn()
  mount_multiselect({ options: [1, 2, 3], on_close, ...props })
  await close(await focus_input())
  expect(on_close).toHaveBeenCalledExactlyOnceWith({ via })
})

describe(`keep_selected_in_dropdown feature`, () => {
  const options = [`Apple`, `Banana`, `Cherry`]
  const keep_selected_modes = [`plain`, `checkboxes`] as const
  type KeepSelectedMode = (typeof keep_selected_modes)[number]

  const click_keep_selected_option = (option: HTMLElement, mode: KeepSelectedMode) =>
    click(mode === `checkboxes` ? option.querySelector(`.option-checkbox`) : option)

  test.each(
    keep_selected_modes.flatMap((mode) =>
      [false, true].map((colliding_keys) => ({ mode, colliding_keys })),
    ),
  )(
    `keeps selection accurate with $mode and colliding keys=$colliding_keys`,
    async ({ mode, colliding_keys }) => {
      const props = $state<MultiSelectProps>({
        options,
        value: [`Apple`],
        matching_options: [],
        keep_selected_in_dropdown: mode,
        duplicates: colliding_keys,
        key: colliding_keys ? () => `shared` : undefined,
      })
      mount_multiselect(props)

      await focus_input()

      // [selected class, checkbox state] per row; plain mode renders no checkbox
      const box = (checked: boolean) => (mode === `checkboxes` ? checked : undefined)
      expect(
        option_rows().map((li) => [
          li.classList.contains(`selected`),
          li.querySelector<HTMLInputElement>(`.option-checkbox`)?.checked,
        ]),
      ).toEqual([
        [true, box(true)],
        [false, box(false)],
        [false, box(false)],
      ])
      const [apple_option, banana_option] = [`Apple`, `Banana`].map(option_by_label)
      const { matching_options } = props
      for (const selected_after_click of [true, false]) {
        await click_keep_selected_option(banana_option, mode)
        expect(apple_option.classList.contains(`selected`)).toBe(true)
        expect(banana_option.classList.contains(`selected`)).toBe(selected_after_click)
      }
      // toggling must not re-filter, which would regroup and rebuild every row
      expect(props.matching_options).toBe(matching_options)
    },
  )

  // the box is one-way bound with no change handler, so a native click flipped it before the
  // <li> toggle ran; on a refusal Svelte saw no new value to write and the box stayed wrong
  test.each([
    // max_select 1 replaces rather than refuses, so a real refusal needs a full multi-select
    [
      `max_select reached`,
      { max_select: 2, value: [`Apple`, `Banana`] },
      `Cherry`,
      false,
    ],
    [`min_select reached`, { min_select: 1, value: [`Apple`] }, `Apple`, true],
    [
      `disabled option`,
      { options: [`Apple`, { label: `Banana`, disabled: true }] },
      `Banana`,
      false,
    ],
  ])(
    `checkbox stays in sync when a toggle is refused (%s)`,
    async (_case, props, label, expected_checked) => {
      mount_multiselect({ options, keep_selected_in_dropdown: `checkboxes`, ...props })
      await focus_input()

      const option = option_by_label(label)
      const checkbox = option.querySelector<HTMLInputElement>(`.option-checkbox`)
      expect(checkbox?.checked).toBe(expected_checked)

      await click_keep_selected_option(option, `checkboxes`)

      // the refusal held, so the box must still show the unchanged selection
      expect(checkbox?.checked).toBe(expected_checked)
      expect(option.classList.contains(`selected`)).toBe(expected_checked)
    },
  )

  test.each(
    keep_selected_modes.flatMap((mode) =>
      [`pointer`, `keyboard`].map((interaction) => ({ mode, interaction })),
    ),
  )(
    `toggles option selection with $interaction in $mode mode`,
    async ({ mode, interaction }) => {
      const on_change = vi.fn()
      let style_reads = 0 // each row reads it when (re)building its view
      mount_multiselect({
        options,
        value: [`Apple`],
        keep_selected_in_dropdown: mode,
        on_change,
        li_option_props: {
          get style() {
            style_reads++
            return undefined
          },
        },
      })
      const input = await focus_input()
      for (const [label, type] of [
        [`Apple`, `remove`],
        [`Banana`, `add`],
      ]) {
        const option = option_by_label(label)
        // counted for the toggle alone: moving the active row re-renders its two rows first
        if (interaction === `keyboard`) await press_sequence(input, `ArrowDown`)
        style_reads = 0
        if (interaction === `keyboard`) await press_sequence(input, `Enter`)
        else await click_keep_selected_option(option, mode)
        expect(on_change).toHaveBeenLastCalledWith({ option: label, type })
        expect(option.classList.contains(`selected`)).toBe(type === `add`)
        // a toggle re-renders only the rows whose state flips (the toggled one, plus the newly
        // active one for a click), which re-read their props through the attribute spread
        expect(style_reads).toBeLessThanOrEqual(2)
      }
    },
  )

  // every row checks its selection through `key`: counting calls shows how many rows re-ran
  test.each(keep_selected_modes)(
    `a toggle re-checks only the toggled row in %s mode`,
    async (mode) => {
      let key_calls = 0
      mount_multiselect({
        options: Array.from({ length: 30 }, (_, idx) => `opt ${idx}`),
        value: [`opt 0`],
        keep_selected_in_dropdown: mode,
        key: (opt) => {
          key_calls++
          return get_label(opt)
        },
      })
      await focus_input()
      key_calls = 0
      await click_keep_selected_option(option_by_label(`opt 5`), mode)
      expect(option_by_label(`opt 5`).classList.contains(`selected`)).toBe(true)
      // rebuilding the selected-key set and the option lists; re-checking all 30 rows'
      // selection adds one call per row (43 before the per-key check)
      expect(key_calls).toBe(14)
    },
  )

  test.each(keep_selected_modes)(
    `search filters selected and unselected options alike in %s mode`,
    async (mode) => {
      mount_multiselect({
        options: [`Apple`, `Banana`, `Cherry`, `Date`],
        value: [`Apple`, `Cherry`],
        keep_selected_in_dropdown: mode,
      })
      await type_search_text(`a`)
      expect(option_texts()).toEqual([`Apple`, `Banana`, `Date`])
    },
  )
})

// combos of allow_user_options x labels.no_matches x create_option_msg:
// .user-msg only renders when the applicable message is truthy (user options require
// a create_option_msg)
test.each(
  [true, false].flatMap((allow_user_options) =>
    [``, `no matches`].flatMap((no_matches) =>
      [`make option`, ``]
        .filter((create_option_msg) => !allow_user_options || create_option_msg)
        .map(
          (create_option_msg) =>
            [allow_user_options, no_matches, create_option_msg] as const,
        ),
    ),
  ),
)(
  `user-msg rendering with allow_user_options=%s, labels.no_matches=%s, create_option_msg=%s`,
  async (allow_user_options, no_matches, create_option_msg) => {
    mount_multiselect({
      options: [`foo`],
      value: [`foo`],
      labels: { no_matches },
      create_option_msg,
      allow_user_options,
    })

    // no option matches this search text
    await type_search_text(`bar`)

    const expected_msg = allow_user_options ? create_option_msg : no_matches
    expect(user_msg_text()).toBe(expected_msg || undefined)
  },
)

// Issue #364: empty messages should not render an <li> element
test.each([`duplicate_option`, `no_matches`] as const)(
  `no .user-msg node is rendered for an empty labels.%s`,
  async (label_key) => {
    const is_dupe_test = label_key === `duplicate_option`
    mount_multiselect({
      options: [`foo`, `bar`],
      value: is_dupe_test ? [`foo`] : [],
      labels: { [label_key]: `` },
    })

    await type_search_text(is_dupe_test ? `foo` : `nonexistent`)

    expect(user_msg_text()).toBeUndefined()
  },
)

test(`empty labels.duplicate_option leaves no phantom navigable row`, async () => {
  // a blank message renders nothing, so it must not stay navigable either
  mount_multiselect({
    options: [`ab`, `abc`],
    value: [`ab`],
    labels: { duplicate_option: `` },
  })
  const input = await type_search_text(`ab`)
  input.dispatchEvent(fresh_key(`ArrowDown`))
  await press_sequence(input, `ArrowDown`)
  // 'abc' at index 0 is the only match, so the second ArrowDown has nowhere to go;
  // without the fix it lands on the blank row and points at an unrendered element
  const active_id = input.getAttribute(`aria-activedescendant`) ?? ``
  expect(active_id).toMatch(/-opt-0$/u)
  expect(document.querySelector(`#${CSS.escape(active_id)}`)).not.toBeNull()
})

test.each([[0], [1], [5], [undefined]])(
  `renders at most max_options options, or all when max_options is undefined`,
  (max_options) => {
    const options = [`foo`, `bar`, `baz`]
    mount_multiselect({ options, max_options })
    expect(document.querySelectorAll(`ul.options li`)).toHaveLength(
      Math.min(options.length, max_options ?? Infinity),
    )
  },
)

test.each([[true], [-1], [3.5], [`foo`], [{}]])(
  `rejects invalid max_options=%s`,
  (max_options) => {
    expect(() =>
      mount_multiselect({ options: [1, 2, 3], max_options: max_options as number }),
    ).toThrow(
      `MultiSelect: max_options must be null, undefined, or a non-negative integer`,
    )
  },
)

test.each<[OptionStyle, `selected` | `option`, string]>([
  // String style cases
  [`color: red;`, `selected`, `color: red;`],
  [`color: red;`, `option`, `color: red;`],
  // Object style cases
  [{ selected: `color: red;`, option: `color: blue;` }, `selected`, `color: red;`],
  [{ selected: `color: red;`, option: `color: blue;` }, `option`, `color: blue;`],
  [{ selected: `color: red;` }, `selected`, `color: red;`],
  [{ selected: `color: red;` }, `option`, ``],
  [{ option: `color: blue;` }, `option`, `color: blue;`],
  [{ option: `color: blue;` }, `selected`, ``],
  [{}, `selected`, ``],
])(`option style %j applies %j to the %s <li>`, (style, key, expected_css) => {
  const options: Option[] = [{ label: `foo`, style }]
  mount_multiselect({ options, value: key === `selected` ? options : [] })

  const li = doc_query(key === `selected` ? `ul.selected > li` : `ul.options > li`)
  expect(li.style.cssText).toBe(expected_css)
})

test(`style applies to the outer div`, () => {
  const css_str = `font-weight: bold; color: red;`
  mount_multiselect({ options: [1, 2, 3], style: css_str })
  expect(doc_query(`div.multiselect`).style.cssText).toContain(css_str)
})

// each *_props object lands on its element, merging class with the internal classes
test.each([
  [`ul_selected_props`, `ul.selected`, `selected`, {}],
  [`ul_options_props`, `ul.options`, `options`, {}],
  [`li_selected_props`, `ul.selected > li`, null, {}],
  [`li_option_props`, `ul.options > li[role="option"]`, null, {}],
  [`input_props`, `input[autocomplete]`, null, {}],
  [`li_select_all_props`, `li.select-all`, `select-all`, { select_all_option: true }],
  [`max_select_msg_props`, `span.max-select-msg`, `max-select-msg`, { max_select: 2 }],
  [`li_user_msg_props`, `li.user-msg`, `user-msg`, { search_text: `zzz` }],
] as const)(
  `%s applies class, style and attributes to %s`,
  async (prop, css_selector, internal_class, extra_props) => {
    const css_str = `font-weight: bold; color: red;`
    const props = { class: `custom`, style: css_str, 'data-custom': `yes` }
    mount_multiselect({ options: [1, 2, 3], value: [1], ...extra_props, [prop]: props })
    await tick()

    const node = doc_query(css_selector)
    expect(node.style.cssText, prop).toContain(css_str)
    expect(node.classList.contains(`custom`), prop).toBe(true)
    if (internal_class) expect(node.classList.contains(internal_class), prop).toBe(true)
    expect(node.dataset.custom, prop).toBe(`yes`)
  },
)

// *_props can't express a state, so the keyboard-active rows keep dedicated class props
test(`li_active_option_class and li_active_user_msg_class follow the active row`, async () => {
  mount_multiselect({
    options: [1, 2, 3],
    allow_user_options: true,
    li_active_option_class: `active-opt`,
    li_active_user_msg_class: `active-msg`,
  })
  const input = await focus_input()
  await press_sequence(input, `ArrowDown`)
  const active = () =>
    [...document.querySelectorAll(`.active-opt`)].map((li) => li.textContent?.trim())
  expect(active()).toEqual([`1`])
  await press_sequence(input, `ArrowDown`)
  expect(active()).toEqual([`2`])
  await type_search_text(`zzz`)
  await press_sequence(input, `ArrowDown`)
  expect(document.querySelectorAll(`li.user-msg.active-msg`)).toHaveLength(1)
})

test(`li_selected_props and li_option_props add no style attribute when omitted`, () => {
  mount_multiselect({ options: [1, 2, 3], value: [1] })
  for (const selector of [`ul.selected > li`, `ul.options > li`])
    expect(doc_query(selector).hasAttribute(`style`), selector).toBe(false)
})

// the default breakpoint is 800px, so 600 is mobile and 800 already counts as desktop
test.each([
  [true, 600, true],
  [false, 600, false],
  [`if-mobile`, 600, true],
  [`if-mobile`, 800, false],
  [`if-mobile`, 1024, false],
  [`retain-focus`, 600, true],
] as const)(
  `close_dropdown_on_select=%s at %ipx wide closes the dropdown: %s`,
  async (close_dropdown_on_select, innerWidth, should_be_closed) => {
    stub_props(globalThis, { innerWidth })
    mount_multiselect({ options: [1, 2, 3], close_dropdown_on_select, open: true })
    const input = get_input()
    if (close_dropdown_on_select === `retain-focus`) input.focus()

    doc_query(`ul.options > li`).click()
    await tick() // let happy-dom settle document.activeElement after add()'s input.focus()

    expect(selected_chips()).toHaveLength(1)
    expect(doc_query(`ul.options`).classList.contains(`hidden`)).toBe(should_be_closed)
    // focus tracking is reliable only for the close path in happy-dom
    if (close_dropdown_on_select === `retain-focus`)
      expect(document.activeElement).toBe(input)
    else if (should_be_closed) expect(document.activeElement).not.toBe(input)
    else expect([input, document.body]).toContain(document.activeElement)
  },
)

const mount_retain_focus = (props: MultiSelectProps = {}) => {
  mount_multiselect({ close_dropdown_on_select: `retain-focus`, open: true, ...props })
  return { input_el: get_input(), dropdown: doc_query(`ul.options`) }
}

test.each([
  {
    reopen_method: `typing`,
    reopen_action: async (input_el: HTMLInputElement) => {
      await type_search_text(`r`, input_el)
      return doc_query(`ul.options > li`).textContent?.trim()
    },
    expected_option: `React`,
  },
  {
    reopen_method: `ArrowDown`,
    reopen_action: async (input_el: HTMLInputElement) => {
      await press_sequence(input_el, `ArrowDown`)
      return active_text()
    },
    expected_option: `Solid`,
  },
] as const)(
  `close_dropdown_on_select='retain-focus' reopens on $reopen_method after keyboard selection`,
  async ({ reopen_action, expected_option }) => {
    const { input_el, dropdown } = mount_retain_focus({
      options: [`Svelte`, `Solid`, `React`],
    })
    input_el.focus()
    await press_sequence(input_el, `ArrowDown`, `Enter`)

    expect(document.activeElement).toBe(input_el)
    expect(dropdown.classList).toContain(`hidden`)

    const reopened_option = await reopen_action(input_el)

    expect(dropdown.classList).not.toContain(`hidden`)
    expect(reopened_option).toBe(expected_option)
  },
)

test(`close_dropdown_on_select='retain-focus' clears active create message after creating an option`, async () => {
  const { input_el, dropdown } = mount_retain_focus({
    options: [`apple`, `banana`, `cherry`],
    allow_user_options: true,
  })
  input_el.focus()
  await type_search_text(`app`, input_el) // activates apple
  await press_sequence(input_el, `ArrowDown`)

  expect(doc_query(`ul.options li.user-msg`).classList).toContain(`active`)

  await press_sequence(input_el, `Enter`)

  expect(dropdown.classList).toContain(`hidden`)
  expect(document.activeElement).toBe(input_el)

  await type_search_text(`b`, input_el)

  expect(dropdown.classList).not.toContain(`hidden`)
  expect(option_texts()[0]).toBe(`banana`)
  expect(doc_query(`ul.options li.user-msg`).classList).not.toContain(`active`)
  expect(input_el.getAttribute(`aria-activedescendant`) ?? ``).not.toMatch(/user-msg/u)
})

test(`close_dropdown_on_select='retain-focus' restores input focus after keyboard select all`, async () => {
  const { input_el, dropdown } = mount_retain_focus({
    options: [`Apple`, `Banana`],
    select_all_option: true,
  })
  const select_all_el = doc_query(`ul.options > li.select-all`)
  select_all_el.focus()
  await press_sequence(select_all_el, `Enter`)

  expect(dropdown.classList).toContain(`hidden`)
  expect(document.activeElement).toBe(input_el)

  await type_search_text(`z`, input_el)

  expect(dropdown.classList).not.toContain(`hidden`)
  expect(user_msg_text()).toBe(`No matching options`)
})

test.each([
  {
    focus_target: `external`,
    attach_button: (button: HTMLButtonElement) => document.body.append(button),
  },
  {
    focus_target: `internal`,
    attach_button: (button: HTMLButtonElement) =>
      doc_query(`div.multiselect`).append(button),
  },
])(
  `close_dropdown_on_select='retain-focus' does not override $focus_target on_close focus`,
  async ({ attach_button }) => {
    const focus_button = document.createElement(`button`)
    focus_button.tabIndex = 0
    mount_retain_focus({
      options: [`Apple`, `Banana`],
      select_all_option: true,
      on_close: () => focus_button.focus(),
    })
    attach_button(focus_button)

    doc_query(`ul.options > li.select-all`).dispatchEvent(fresh_key(`Enter`))
    await tick()

    expect(document.activeElement).toBe(focus_button)
  },
)

test(`close_dropdown_on_select='retain-focus' works correctly with max_select`, async () => {
  const { input_el } = mount_retain_focus({ options: [1, 2, 3], max_select: 2 })
  input_el.focus()

  doc_query(`ul.options > li`).click()
  expect(document.activeElement).toBe(input_el)

  // the second selection reaches max_select, which must not steal focus either
  await mouseup(input_el)
  await click(`ul.options > li`)

  expect(document.activeElement).toBe(input_el)
  expect(selected_chips()).toHaveLength(2)
})

test(`Escape still blurs the input with close_dropdown_on_select='retain-focus'`, async () => {
  mount_retain_focus({ options: [1, 2, 3] })

  const input_el = await focus_input()

  // retain-focus applies to selection, not keyboard closing, so Escape blurs
  input_el.dispatchEvent(fresh_key(`Escape`))

  expect(document.activeElement).not.toBe(input_el)
})

describe(`create_option_msg as function`, () => {
  test.each([
    {
      desc: `no matches passes empty matching_options`,
      options: [`apple`, `banana`, `cherry`],
      value: [`apple`],
      search: `grape`,
      expected_matching: [],
    },
    {
      desc: `partial match passes filtered matching_options`,
      options: [`apple`, `apricot`, `banana`],
      value: [],
      search: `ap`,
      expected_matching: [`apple`, `apricot`],
    },
  ])(`$desc`, async ({ options, value: selected, search, expected_matching }) => {
    let captured_state: Record<string, unknown> = {}
    mount_multiselect({
      options,
      value: selected,
      allow_user_options: true,
      create_option_msg: (state: Record<string, unknown>) => {
        captured_state = state
        return `Create '${String(state.search_text)}'`
      },
    })

    await type_search_text(search)

    expect(user_msg_text()).toBe(`Create '${search}'`)
    expect(captured_state.search_text).toBe(search)
    expect(captured_state.selected).toEqual(selected)
    expect(captured_state.options).toEqual(options)
    expect(captured_state.matching_options).toEqual(expected_matching)
  })

  // null and a function returning empty string
  test.each([
    [null, `No matches`],
    [() => ``, `No matches`], // function returning '' should not show phantom create slot
  ])(
    `create_option_msg=%s shows correct user message`,
    async (create_option_msg, expected_text) => {
      mount_multiselect({
        options: [`foo`],
        allow_user_options: true,
        create_option_msg,
        labels: { no_matches: `No matches` },
      })

      await type_search_text(`bar`)

      expect(user_msg_text()).toBe(expected_text)
    },
  )
})

describe(`select_all_option feature`, () => {
  const options = [`Apple`, `Banana`, `Cherry`, `Date`]

  // null: no select-all row at all
  test.each<[MultiSelectProps, string | null]>([
    [{ select_all_option: true }, `Select all`],
    [{ select_all_option: `Custom label` }, `Custom label`],
    [
      { select_all_option: true, labels: { select_all: `Alle auswählen` } },
      `Alle auswählen`,
    ],
    [{ select_all_option: false }, null],
    [{ select_all_option: true, mode: `single` }, null],
  ])(`props=%j render select-all label %j`, async (props, expected_label) => {
    mount_multiselect({ options, ...props })
    await click(get_input())
    const label = document.querySelector(`ul.options > li.select-all`)?.textContent
    expect(label?.trim() ?? null).toBe(expected_label)
  })

  test.each([
    [`visible`, undefined],
    [`matching`, 1],
  ] as const)(`selects all %s options and fires events`, async (scope, max_options) => {
    const [on_select_all, on_change] = [vi.fn(), vi.fn()]
    mount_multiselect({
      options,
      max_options,
      select_all_option: true,
      select_all_scope: scope,
      on_select_all,
      on_change,
    })
    await click(get_input())
    const select_all = doc_query(`ul.options > li.select-all`)
    expect(select_all.getAttribute(`aria-selected`)).toBe(`false`)
    await click(select_all)
    expect(select_all.getAttribute(`aria-selected`)).toBe(`true`)
    expect(selected_text()).toBe(`Apple Banana Cherry Date`)
    expect(on_select_all).toHaveBeenCalledWith({ options, scope })
    expect(on_change).toHaveBeenCalledWith({ options, type: `select_all` })
  })

  test(`respects max_select, skips disabled options and reports the first dropped one`, async () => {
    const options_mixed = [
      { label: `A` },
      { label: `B`, disabled: true },
      { label: `C` },
      { label: `D` },
    ]
    const on_max_reached = vi.fn()
    mount_multiselect({
      options: options_mixed,
      select_all_option: true,
      max_select: 2,
      on_max_reached,
    })
    await click(`ul.options > li.select-all`)
    expect(selected_text()).toBe(`A C`)
    expect(on_max_reached).toHaveBeenCalledExactlyOnceWith({
      selected: [options_mixed[0], options_mixed[2]],
      max_select: 2,
      attempted_option: options_mixed[3],
    })
  })

  // a one-item limit in multiple mode still offers select-all (it is not single mode)
  test.each([
    [`fills a one-item limit`, [`Alpha`, `Beta`], [], 1, [`Alpha`], `Beta`],
    [`at max_select changes nothing`, [`a`, `b`, `c`], [`a`, `b`], 2, [`a`, `b`], `c`],
  ])(
    `select_all shortcut %s and reports the dropped option`,
    async (
      _desc,
      shortcut_options,
      value,
      max_select,
      expected_value,
      attempted_option,
    ) => {
      const on_max_reached = vi.fn()
      const props = $state<MultiSelectProps>({
        options: shortcut_options,
        value,
        max_select,
        select_all_option: true,
        shortcuts: { select_all: `ctrl+a` },
        on_max_reached,
      })
      mount_multiselect(props)
      expect(document.querySelector(`li.select-all`)).not.toBeNull()
      press_key(await focus_input(), `a`, { ctrlKey: true })
      await tick()

      expect(props.value).toEqual(expected_value)
      expect(on_max_reached).toHaveBeenCalledExactlyOnceWith({
        selected: expected_value,
        max_select,
        attempted_option,
      })
    },
  )

  test.each([
    [`custom string`, `Tout est selectionne`, `Tout est selectionne`],
    [
      `function`,
      (state: { selected_count: number }) => `${state.selected_count} ausgewahlt`,
      `4 ausgewahlt`,
    ],
    [`null suppresses`, null, ``],
  ])(`select_all_disabled_title %s`, async (_label, title_prop, expected_title) => {
    mount_multiselect({
      options,
      value: [...options],
      select_all_option: true,
      select_all_disabled_title: title_prop,
    })
    await click(get_input())
    expect(doc_query(`ul.options > li.select-all`).title).toBe(expected_title)
  })

  test.each([
    [true, ``],
    [false, `a`],
  ])(
    `reset_filter_on_add=%j controls search_text after select all`,
    async (reset_filter_on_add, expected) => {
      mount_multiselect({ options, select_all_option: true, reset_filter_on_add })
      const input = get_input()
      input.click()
      await type_search_text(`a`, input)
      await click(`ul.options > li.select-all`)
      expect(input.value).toBe(expected)
    },
  )

  const remote_matching = {
    open: true,
    select_all_scope: `matching`,
    load_options: async () => ({ options: [`a`], has_more: false }),
  } satisfies MultiSelectProps
  test.each<[string, MultiSelectProps, boolean, string]>([
    // selected options leave the dropdown by default, so there is nothing to deselect
    [
      `all selected`,
      { options: [`a`, `b`, `c`, `d`], value: [`a`, `b`, `c`, `d`] },
      true,
      `All options already selected`,
    ],
    [
      `all selected and listed, but at the min_select floor`,
      {
        options: [`a`, `b`],
        value: [`a`, `b`],
        keep_selected_in_dropdown: `checkboxes`,
        min_select: 2,
      },
      true,
      `All options already selected`,
    ],
    [`some unselected`, { options: [`a`, `b`, `c`, `d`], value: [`a`] }, false, ``],
    [
      `all non-disabled selected`,
      {
        options: [{ label: `A` }, { label: `B`, disabled: true }, { label: `C` }],
        value: [{ label: `A` }, { label: `C` }],
      },
      true,
      `All options already selected`,
    ],
    [
      `max_select reached`,
      { options: [`a`, `b`, `c`, `d`], value: [`a`, `b`], max_select: 2 },
      true,
      `Maximum of 2 options selected`,
    ],
    [
      `max_select reached AND all selectable selected`,
      { options: [`a`, `b`], value: [`a`, `b`], max_select: 2 },
      true,
      `All options already selected`,
    ],
    // both default titles are `labels` keys, so a locale reaches them without having to
    // reimplement the three-way choice through `select_all_disabled_title`
    [
      `max_select reached, count reworded through labels`,
      {
        options: [`a`, `b`, `c`, `d`],
        value: [`a`, `b`],
        max_select: 2,
        labels: { max_select_reached: (max) => `hochstens ${max}` },
      },
      true,
      `hochstens 2`,
    ],
    [
      `all selected, reworded through labels`,
      {
        options: [`a`, `b`],
        value: [`a`, `b`],
        labels: { all_options_selected: `Alle bereits gewahlt` },
      },
      true,
      `Alle bereits gewahlt`,
    ],
    [
      `case-insensitive duplicates selected`,
      {
        options: [`Apple`, `apple`],
        value: [`Apple`],
        // the case-insensitive twin counts as selected, so only min_select stops a deselect
        min_select: 1,
        duplicates: `case-insensitive`,
      },
      true,
      `All options already selected`,
    ],
    // selected only by its case-insensitive label: no selected key to remove
    [
      `case-insensitive label twin selected`,
      { options: [`Apple`], value: [`apple`], duplicates: `case-insensitive` },
      true,
      `All options already selected`,
    ],
    [
      `matching scope with load_options`,
      remote_matching,
      true,
      `Matching select-all is only available with local options`,
    ],
    // `select_all_disabled_title` used to be unreachable here: the scope message returned
    // first, so neither `null` nor a replacement string could take effect.
    [
      `matching scope, title suppressed with null`,
      { ...remote_matching, select_all_disabled_title: null },
      true,
      ``,
    ],
    [
      `matching scope, title replaced by the caller`,
      {
        ...remote_matching,
        select_all_disabled_title: `Not available while loading remotely`,
      },
      true,
      `Not available while loading remotely`,
    ],
    // the callback used to receive only max_reached/max_select/selected_count, which could not
    // distinguish this state from `all options selected` nor rebuild the string it replaces
    [
      `matching scope, callback wraps the default it replaces`,
      {
        ...remote_matching,
        select_all_disabled_title: ({ matching_scope_unavailable, default_title }) =>
          `${matching_scope_unavailable}: ${default_title}`,
      },
      true,
      `true: Matching select-all is only available with local options`,
    ],
    [
      `loaded visible options selected`,
      {
        open: true,
        value: [`a`],
        load_options: async () => ({ options: [`a`], has_more: false }),
      },
      true,
      `All options already selected`,
    ],
  ])(
    `Select All disabled state: %s`,
    async (_label, extra_props, expected_disabled, expected_title) => {
      const on_select_all = vi.fn()
      mount_multiselect({ select_all_option: true, on_select_all, ...extra_props })
      get_input().click()
      const select_all_li = await vi.waitFor(() =>
        doc_query<HTMLLIElement>(`ul.options > li.select-all`),
      )
      expect(select_all_li.classList.contains(`disabled`)).toBe(expected_disabled)
      expect(select_all_li.getAttribute(`aria-disabled`)).toBe(
        expected_disabled ? `true` : null,
      )
      expect(select_all_li.tabIndex).toBe(expected_disabled ? -1 : 0)
      expect(select_all_li.title).toBe(expected_title)

      // a disabled row must ignore clicks and leave the chips alone
      const chips_before = selected_text()
      await click(select_all_li)
      expect(on_select_all).toHaveBeenCalledTimes(expected_disabled ? 0 : 1)
      expect(selected_text() === chips_before).toBe(expected_disabled)
    },
  )

  test.each([
    [`Enter`, { key: `Enter` }],
    [`Space`, { code: `Space` }],
  ])(`keyboard %s activates`, async (_name, key_props) => {
    const on_select_all = vi.fn()
    mount_multiselect({ options, select_all_option: true, on_select_all })
    get_input().click()
    doc_query(`ul.options > li.select-all`).dispatchEvent(
      new KeyboardEvent(`keydown`, { ...key_props, bubbles: true }),
    )
    await tick()
    expect(on_select_all).toHaveBeenCalledTimes(1)
  })

  test.each<
    [
      string,
      {
        min_select?: number
        select_all_option?: string
        labels?: { deselect_all: string }
      },
      string,
      string[],
    ]
  >([
    [`removes every option`, {}, `Deselect all`, []],
    [`keeps the min_select floor`, { min_select: 1 }, `Deselect all`, [`a`]],
    [
      `custom labels`,
      { select_all_option: `Alles`, labels: { deselect_all: `Nichts` } },
      `Nichts`,
      [],
    ],
  ])(
    `all selected turns the row into Deselect all: %s`,
    async (_label, props, text, kept) => {
      const [on_remove_all, on_change, on_select_all] = [vi.fn(), vi.fn(), vi.fn()]
      const letters = [`a`, `b`, `c`]
      mount_multiselect({
        options: letters,
        value: [...letters],
        keep_selected_in_dropdown: `checkboxes`,
        select_all_option: true,
        on_remove_all,
        on_change,
        on_select_all,
        ...props,
      })
      get_input().click()
      await tick()
      const row = doc_query<HTMLLIElement>(`ul.options > li.select-all`)
      expect([row.textContent?.trim(), row.getAttribute(`aria-disabled`)]).toEqual([
        text,
        null,
      ])
      await click(row)
      const removed = letters.filter((letter) => !kept.includes(letter))
      expect(on_remove_all).toHaveBeenCalledExactlyOnceWith({ options: removed })
      expect(on_change).toHaveBeenCalledExactlyOnceWith({
        options: kept,
        type: `remove_all`,
      })
      expect(on_select_all).not.toHaveBeenCalled()
      // with options free again the row selects them all
      const select_label =
        typeof props.select_all_option === `string` ? `Alles` : `Select all`
      expect(row.textContent?.trim()).toBe(select_label)
      await click(row)
      expect(on_select_all).toHaveBeenCalledTimes(1)
    },
  )
})

// https://github.com/janosh/svelte-widgets/issues/369
describe(`binding update event count`, () => {
  test.each([
    `beforeinput`,
    `click`,
    `drop`,
    `keyup`,
    `mousedown`,
    `mouseenter`,
    `mouseleave`,
    `mouseup`,
    `paste`,
    `touchcancel`,
    `touchend`,
    `touchmove`,
    `touchstart`,
  ] as const)(
    `forwards %s handlers to the input and follows replacements`,
    async (type) => {
      const first_handler = vi.fn((event: Event) => event.currentTarget)
      const next_handler = vi.fn((event: Event) => event.currentTarget)
      const event_prop = `on${type}` as const
      const props = $state<MultiSelectProps>({
        options: [`a`],
        open: false,
        [event_prop]: first_handler,
      })
      mount_multiselect(props)
      const input = get_input()

      for (const handler of [first_handler, next_handler]) {
        props[event_prop] = handler
        await tick()
        const event = new Event(type, { bubbles: true, cancelable: true })
        input.dispatchEvent(event)
        doc_query(`div.multiselect`).dispatchEvent(new Event(type, { bubbles: true }))
        expect(handler).toHaveBeenCalledExactlyOnceWith(event)
        expect(handler).toHaveReturnedWith(input)
        if (type === `drop`) expect(event.defaultPrevented).toBe(true)
        if (type === `mouseup`) expect(props.open).toBe(true)
      }
      expect(first_handler).toHaveBeenCalledOnce()
    },
  )

  test(`on_change fires 0 times on init and exactly once per selection`, async () => {
    const [on_change, onchange] = [vi.fn(), vi.fn()]
    mount_multiselect({ options: [1, 2, 3], on_change, onchange })
    await tick()
    expect(on_change).toHaveBeenCalledTimes(0)

    await click(`ul.options li`)
    expect(on_change).toHaveBeenCalledExactlyOnceWith({ option: 1, type: `add` })
    expect(onchange).not.toHaveBeenCalled()

    const event = new Event(`change`, { bubbles: true })
    get_input().dispatchEvent(event)
    expect(onchange).toHaveBeenCalledExactlyOnceWith(event)
    expect(on_change).toHaveBeenCalledTimes(1)
  })

  test.each([`single`, `multiple`] as const)(
    `%s value binding updates once on mount and once per selection`,
    async (mode) => {
      const spy = vi.fn()
      mount_2way({ options: [1, 2, 3], mode, onValueChanged: spy })
      await tick()
      expect(spy).toHaveBeenCalledExactlyOnceWith(mode === `single` ? null : [])
      spy.mockClear()
      await click(`ul.options li`)
      expect(spy).toHaveBeenCalledExactlyOnceWith(mode === `single` ? 1 : [1])
    },
  )
})

describe(`on_search event`, () => {
  beforeEach(() => vi.useFakeTimers())

  test(`fires debounced when search text changes (including clearing), not on mount`, async () => {
    const on_search = vi.fn()
    mount_multiselect({ options: [1, 2, 3, 10, 20, 30], on_search })

    const input = await focus_input()
    await vi.advanceTimersByTimeAsync(200)
    expect(on_search).not.toHaveBeenCalled()

    await type_search_text(`1`, input)
    expect(on_search).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(200) // past the 150ms debounce
    expect(on_search).toHaveBeenCalledExactlyOnceWith({
      search_text: `1`,
      matching_options: [1, 10],
    })

    // clearing the search fires too
    await type_search_text(``, input)
    await vi.advanceTimersByTimeAsync(200)

    expect(on_search).toHaveBeenCalledTimes(2)
    expect(on_search).toHaveBeenNthCalledWith(2, {
      search_text: ``,
      matching_options: [1, 2, 3, 10, 20, 30],
    })
  })

  test(`swapping the callback does not re-fire for unchanged search text`, async () => {
    const [first, second] = [vi.fn(), vi.fn()]
    const props = $state<MultiSelectProps>({ options: [1, 2], on_search: first })
    mount_multiselect(props)
    await type_search_text(`1`, await focus_input())
    await vi.advanceTimersByTimeAsync(200)
    props.on_search = second
    await vi.advanceTimersByTimeAsync(200)

    expect(first).toHaveBeenCalledOnce()
    expect(second).not.toHaveBeenCalled()
  })

  test(`debounce resets when typing continues`, async () => {
    const on_search = vi.fn()
    mount_multiselect({ options: [`apple`, `apricot`, `banana`], on_search })

    const input = await focus_input()
    await type_search_text(`a`, input)
    // only part of the 150ms debounce, so nothing has fired yet
    await vi.advanceTimersByTimeAsync(100)
    // another character before the debounce completes
    await type_search_text(`ap`, input)
    await vi.advanceTimersByTimeAsync(200)

    expect(on_search).toHaveBeenCalledExactlyOnceWith({
      search_text: `ap`,
      matching_options: [`apple`, `apricot`],
    })
  })
})

describe(`on_max_reached event`, () => {
  const object_opts = [
    { label: `Apple`, value: 1 },
    { label: `Banana`, value: 2 },
    { label: `Cherry`, value: 3 },
  ]
  test.each<[`click` | `keyboard`, Option[], Option[], Option]>([
    [`click`, [1, 2, 3, 4], [1, 2], 3],
    [`keyboard`, [1, 2, 3, 4], [1, 2], 3],
    [`click`, object_opts, object_opts.slice(0, 2), object_opts[2]],
  ])(
    `fires when adding beyond max_select via %s with options=%j`,
    async (trigger, options, selected, attempted) => {
      const on_max_reached = vi.fn()
      mount_multiselect({ options, max_select: 2, value: selected, on_max_reached })
      const input = await focus_input()

      // add a 3rd option past max_select=2; fresh events avoid retained defaultPrevented flags
      if (trigger === `keyboard`) {
        input.dispatchEvent(fresh_key(`ArrowDown`))
        input.dispatchEvent(fresh_key(`Enter`))
      } else doc_query(`ul.options li:nth-child(1)`).click()
      await tick()

      expect(on_max_reached).toHaveBeenCalledExactlyOnceWith({
        selected,
        max_select: 2,
        attempted_option: attempted,
      })
    },
  )

  test.each([
    { max_select: 3, value: [1], desc: `under limit` },
    { max_select: null, value: [1, 2, 3, 4], desc: `max_select=null (unlimited)` },
  ])(`does not fire when $desc`, async ({ desc: _description, ...props }) => {
    const on_max_reached = vi.fn()
    mount_multiselect({ options: [1, 2, 3, 4, 5], ...props, on_max_reached })
    await focus_input()
    await click(`ul.options li:nth-child(1)`)
    expect(on_max_reached).not.toHaveBeenCalled()
  })
})

describe(`on_duplicate event`, () => {
  test.each([
    { duplicates: true, desc: `duplicates=true allows adding same option` },
    { duplicates: false, desc: `adding different option (not a duplicate)` },
  ])(`does not fire when $desc`, async ({ duplicates }) => {
    const on_duplicate = vi.fn()
    mount_multiselect({ options: [1, 2, 3], duplicates, value: [1], on_duplicate })
    await focus_input()
    await click(`ul.options li:nth-child(1)`)
    expect(on_duplicate).not.toHaveBeenCalled()
  })

  // typed text naming an option resolves to it (by label, so "Apple" finds a selected
  // {label: "Apple", value: 1} although the keys differ), and that option is the payload
  const apple = { label: `Apple`, value: 1 }
  test.each<[string, Option[], Option[], string, Option]>([
    [`numeric options`, [1, 2, 3], [1], `1`, 1],
    [`string options`, [`apple`, `banana`, `cherry`], [`apple`], `apple`, `apple`],
    [
      `object options (label match)`,
      [apple, { label: `Banana`, value: 2 }],
      [apple],
      `Apple`,
      apple,
    ],
  ])(
    `fires with %s via allow_user_options`,
    async (_desc, options, selected, typed_value, expected) => {
      const on_duplicate = vi.fn()
      mount_multiselect({
        options,
        duplicates: false,
        value: selected,
        on_duplicate,
        allow_user_options: true,
      })

      const input = await type_search_text(typed_value, await focus_input())
      // fresh Enter per case: defaultPrevented persists across re-dispatch
      await press_sequence(input, `Enter`)

      expect(on_duplicate).toHaveBeenCalledExactlyOnceWith({ option: expected })
    },
  )

  test(`fires when both max_select reached AND duplicate attempted`, async () => {
    const [on_duplicate, on_max_reached] = [vi.fn(), vi.fn()]
    mount_multiselect({
      options: [1, 2, 3],
      duplicates: false,
      max_select: 2,
      value: [1, 2],
      on_duplicate,
      on_max_reached,
      allow_user_options: true,
    })

    // "1" is a duplicate and max_select is already reached
    const input = await type_search_text(`1`, await focus_input())
    await press_sequence(input, `Enter`)

    expect(on_max_reached).toHaveBeenCalledTimes(1)
    expect(on_duplicate).toHaveBeenCalledTimes(1)
  })
})

describe(`on_activate event`, () => {
  // mounts open with an on_activate spy, then focuses the search input
  const mount_activate = async (props: MultiSelectProps = { options: [1, 2, 3] }) => {
    const on_activate = vi.fn()
    mount_multiselect({ ...props, on_activate, open: true })
    return { on_activate, input: await focus_input() }
  }

  test.each([
    { key: `ArrowDown`, options: [1, 2, 3], expected: { option: 1, index: 0 } },
    { key: `ArrowUp`, options: [1, 2, 3], expected: { option: 3, index: 2 } },
    {
      key: `ArrowDown`,
      options: [{ label: `A`, value: 1 }],
      expected: { option: { label: `A`, value: 1 }, index: 0 },
    },
  ])(`fires on $key with $options.length options`, async ({ key, options, expected }) => {
    const { on_activate, input } = await mount_activate({ options })
    await press_sequence(input, key)
    expect(on_activate).toHaveBeenCalledExactlyOnceWith(expected)
  })

  test(`pointer activation does not fire on_activate`, async () => {
    const { on_activate, input } = await mount_activate()
    await press_sequence(input, `ArrowDown`)
    on_activate.mockClear()

    const option3 = doc_query(`ul.options li:nth-child(3)`)
    // Scrolling can emit mouseover; only actual movement should override the keyboard.
    option3.dispatchEvent(new MouseEvent(`mouseover`, { bubbles: true }))
    await tick()
    expect(active_text()).toBe(`1`)
    option3.dispatchEvent(fresh_mousemove())
    await tick()
    expect(active_text()).toBe(`3`)
    expect(on_activate).not.toHaveBeenCalled()
  })

  test(`wrap-around at end navigates to start`, async () => {
    const { on_activate, input } = await mount_activate()
    await press_sequence(input, ...Array.from({ length: 4 }, () => `ArrowDown`))

    expect(on_activate).toHaveBeenCalledTimes(4)
    expect(on_activate).toHaveBeenNthCalledWith(3, { option: 3, index: 2 })
    expect(on_activate).toHaveBeenNthCalledWith(4, { option: 1, index: 0 })
  })

  test(`back-to-back keys each report their own option despite the auto-scroll tick`, async () => {
    const { on_activate, input } = await mount_activate()
    // no tick between presses, as with key repeat outpacing Svelte's flush
    input.dispatchEvent(fresh_key(`ArrowDown`))
    input.dispatchEvent(fresh_key(`ArrowDown`))
    await tick()
    expect(on_activate.mock.calls).toEqual([
      [{ option: 1, index: 0 }],
      [{ option: 2, index: 1 }],
    ])
  })

  // with only the create message shown, arrow navigation toggles its active state but
  // returns before the on_activate call; with no row at all a stale active option must not fire
  test.each<[string, MultiSelectProps]>([
    [`toggling the create message`, { options: [], allow_user_options: true }],
    [`no row matches`, { options: [1, 2, 3], labels: { no_matches: `` } }],
  ])(`does not fire when %s after the search matches nothing`, async (_desc, props) => {
    const { on_activate, input } = await mount_activate(props)
    await press_sequence(input, `ArrowDown`) // activates option 1 where there is one
    on_activate.mockClear()

    await type_search_text(`xyz`, input)
    await press_sequence(input, `ArrowDown`)

    expect(on_activate).not.toHaveBeenCalled()
  })
})

// duplicate keys in the keyed {#each} used to crash: https://github.com/janosh/svelte-widgets/issues/391
test(`renders and selects every case-variant option`, async () => {
  const options = [`pd`, `PD`, `Pd`].map((label, idx) => ({
    label,
    value: `uuid-${idx}`,
  }))
  const props = $state<MultiSelectProps>({ options, value: [] })
  mount_multiselect(props)

  expect(document.querySelectorAll(`ul.options > li`)).toHaveLength(3)
  for (const li of document.querySelectorAll(`ul.options > li`)) await click(li)

  expect(props.value).toEqual(options)
})

describe(`duplicates prop variants`, () => {
  test.each([
    {
      duplicates: false,
      typed: `apple`,
      expect_blocked: false,
      desc: `false (default): case variants allowed`,
    },
    {
      duplicates: `case-insensitive`,
      typed: `APPLE`, // uppercase to test .toLowerCase()
      expect_blocked: true,
      desc: `'case-insensitive': case variants blocked`,
    },
  ] as const)(`duplicates=$desc`, async ({ duplicates, typed, expect_blocked }) => {
    const on_duplicate = vi.fn()
    const props = $state<MultiSelectProps>({
      options: [`Apple`, `apple`, `APPLE`],
      value: [`Apple`],
      allow_user_options: true,
      duplicates,
      on_duplicate,
    })
    mount_multiselect(props)

    const input = await type_search_text(typed, await focus_input())
    await press_sequence(input, `Enter`)

    expect(on_duplicate).toHaveBeenCalledTimes(expect_blocked ? 1 : 0)
    expect(props.value).toEqual(expect_blocked ? [`Apple`] : [`Apple`, typed])
  })

  test(`duplicates='case-insensitive': shows duplicate message`, async () => {
    mount_multiselect({
      options: [`Apple`, `Banana`],
      value: [`Apple`],
      duplicates: `case-insensitive`,
      labels: { duplicate_option: `Already selected` },
    })

    await type_search_text(`apple`, await focus_input())

    expect(user_msg_text()).toContain(`Already selected`)
  })

  test(`same-label dropdown options respect duplicate rules`, async () => {
    // the label check blocked dropdown options with differing values; is_from_options skips
    const options = [1, 2, 3].map((value) => ({
      label: `apple`,
      selected_title: `Already selected`,
      value,
    }))

    const [on_add, on_duplicate] = [vi.fn(), vi.fn()]
    // preselect first option
    mount_multiselect({ options, value: [options[0]], on_add, on_duplicate })
    await focus_input()

    // the two unselected options remain, sharing the selected one's label
    const visible_options = document.querySelectorAll(`ul.options > li`)
    expect(visible_options).toHaveLength(2)
    expect(document.querySelectorAll(`ul.options > li.selected`)).toHaveLength(0)
    // a different value, so this must add rather than register a duplicate
    await click(visible_options[0])

    expect(on_duplicate).not.toHaveBeenCalled()
    expect(on_add).toHaveBeenCalledTimes(1)

    document.body.innerHTML = ``
    mount_multiselect({ options, value: [options[0]], duplicates: `case-insensitive` })
    await focus_input()
    expect(
      document.querySelectorAll(`ul.options > li.selected[title="Already selected"]`),
    ).toHaveLength(3)
  })
})

test(`dropdown has no li children when all user-created options are selected`, async () => {
  mount_multiselect({
    allow_user_options: `append`,
    labels: { no_matches: `` },
    create_option_msg: null,
  })

  const input = await type_search_text(`tag1`)
  await press_sequence(input, `Enter`)

  await type_search_text(`tag2`, input)
  await press_sequence(input, `Enter`)

  await focus_input()
  expect(document.querySelectorAll(`ul.options > li`)).toHaveLength(0)
})

describe(`duplicate entries in options array`, () => {
  test(`indexes colliding selection keys without pairwise row scans`, async () => {
    const options = Array.from({ length: 100 }, (_, idx) => ({ label: `Option ${idx}` }))
    const key = vi.fn(() => `shared`)
    mount_multiselect({
      options,
      value: options.slice(50),
      duplicates: true,
      keep_selected_in_dropdown: `plain`,
      max_visible_chips: 0,
      key,
    })
    await tick()
    expect(document.querySelectorAll(`ul.options > li.selected`)).toHaveLength(50)
    expect(key.mock.calls.length).toBeLessThan(options.length * 25)
  })

  // keyed {#each} blocks threw Svelte's each_key_duplicate on mount: the dropdown only
  // disambiguated keys when `duplicates` was truthy, the chips loop not at all
  const [options_li, chips_li] = [`ul.options > li`, `ul.selected > li`]
  test.each<[string, MultiSelectProps, string, number]>([
    [`duplicate strings`, { options: [`a`, `a`, `b`] }, options_li, 3],
    [
      `object options sharing a value`,
      {
        options: [
          { label: `first`, value: `same` },
          { label: `second`, value: `same` },
        ],
      },
      options_li,
      2,
    ],
    // a real option key that collides with a would-be generated duplicate suffix
    [
      `option key colliding with dup-suffix`,
      { options: [`a`, `a`, `a-dup-0-1`] },
      options_li,
      3,
    ],
    [
      `duplicate preselected options`,
      { options: [{ label: `x` }], value: [{ label: `x` }, { label: `x` }] },
      chips_li,
      2,
    ],
    [`a selected array with repeats`, { options: [`a`], value: [`a`, `a`] }, chips_li, 2],
  ])(`%s render without keyed-each crash`, (_desc, props, selector, count) => {
    mount_multiselect(props)
    expect(document.querySelectorAll(selector)).toHaveLength(count)
  })

  test(`duplicate options get unique DOM ids, aria-posinset, and hover indices`, async () => {
    mount_multiselect({ options: [`a`, `a`, `b`] })
    const option_lis = [...document.querySelectorAll(`ul.options > li`)]

    // previously navigable_index_map collapsed duplicate values to the last index,
    // giving both 'a' rows the same id and posinset
    expect(option_lis.map((li) => li.id.split(`-opt-`)[1])).toEqual([`0`, `1`, `2`])
    expect(option_lis.map((li) => li.getAttribute(`aria-posinset`))).toEqual([
      `1`,
      `2`,
      `3`,
    ])

    // hovering either duplicate activates only that row
    for (const idx of [0, 1]) {
      option_lis[idx].dispatchEvent(fresh_mousemove())
      await tick()
      const active = [...document.querySelectorAll(`ul.options > li.active`)]
      expect(active.map((li) => li.id.split(`-opt-`)[1])).toEqual([`${idx}`])
    }
  })
})

describe(`max_visible_chips`, () => {
  const options = [`a`, `b`, `c`, `d`, `e`]
  const chips = () => [
    ...document.querySelectorAll<HTMLLIElement>(`ul.selected > li:not(.more-chip)`),
  ]

  test.each([
    [2, `+3 more`], // partial overflow
    [0, `+5 more`], // limit 0 hides ALL chips behind the toggle
  ])(
    `max_visible_chips=%i collapses overflow into a %s toggle that expands and collapses`,
    async (max_visible_chips, toggle_label) => {
      mount_multiselect({ options, value: [...options], max_visible_chips })

      expect(chips()).toHaveLength(max_visible_chips)
      const toggle = doc_query<HTMLButtonElement>(`li.more-chip button.more-chips`)
      expect(toggle.textContent?.trim()).toBe(toggle_label)
      expect(toggle.getAttribute(`aria-expanded`)).toBe(`false`)

      await click(toggle)
      expect(chips()).toHaveLength(5)
      expect(toggle.textContent?.trim()).toBe(`show less`)
      expect(toggle.getAttribute(`aria-expanded`)).toBe(`true`)

      await click(toggle)
      expect(chips()).toHaveLength(max_visible_chips)
    },
  )

  test.each([
    [`fits within limit`, 5],
    [`unlimited (null)`, null],
  ])(`renders no toggle when selection %s`, (_desc, max_visible_chips) => {
    mount_multiselect({ options, value: [...options].slice(0, 3), max_visible_chips })
    expect(document.querySelector(`li.more-chip`)).toBeNull()
    expect(chips()).toHaveLength(3)
  })

  test(`keyboard chip navigation auto-expands hidden chips`, async () => {
    mount_multiselect({ options, value: [...options], max_visible_chips: 2 })
    expect(chips()).toHaveLength(2)

    // ArrowLeft highlights the LAST selected chip (idx 4), which is hidden
    await press_sequence(get_input(), `ArrowLeft`)

    expect(chips()).toHaveLength(5)
    expect(chips().at(-1)?.classList.contains(`highlighted`)).toBe(true)

    // "show less" must stick: collapsing clears the beyond-limit highlight, else
    // the auto-expand effect would instantly re-expand
    await click(`li.more-chip button.more-chips`)
    expect(chips()).toHaveLength(2)
  })
})

describe(`selected_display=summary`, () => {
  const options = [`a`, `b`, `c`, `d`, `e`]
  const summary = () => document.querySelector(`ul.selected > li.summary`)

  // both counts are distinct keys; selections outside `options` join the total
  test.each([
    [`default label`, {}, `3 of 5 selected`],
    [
      `custom label`,
      { labels: { selected_summary: (n: number, m: number) => `${n}/${m}` } },
      `3/5`,
    ],
    [`user options`, { options: [`a`, `b`], value: [`a`, `x`, `y`] }, `3 of 4 selected`],
    [`duplicates`, { duplicates: true, value: [`a`, `a`] }, `1 of 5 selected`],
  ])(`replaces chips with one plain line (%s)`, async (_desc, props, text) => {
    mount_multiselect({
      options,
      value: options.slice(0, 3),
      selected_display: `summary`,
      ...props,
    })
    expect(summary()?.textContent).toBe(text)
    // nothing focusable or removable per option, no "+N more" toggle
    expect(document.querySelectorAll(`ul.selected > li`)).toHaveLength(1)
    expect(summary()?.querySelector(`button`)).toBeNull()
    // Backspace and arrows don't act on invisible chips
    await press_sequence(get_input(), `ArrowLeft`, `Backspace`)
    expect(summary()?.textContent).toBe(text)
  })

  test(`renders nothing for an empty selection so the placeholder shows`, () => {
    mount_multiselect({ options, selected_display: `summary`, placeholder: `Pick` })
    expect(summary()).toBeNull()
    expect(get_input().placeholder).toBe(`Pick`)
  })
})

// every string MultiSelect renders itself must be overridable for i18n (issue #451)
describe(`labels`, () => {
  const options = [`a`, `b`, `c`]

  test(`chip overflow toggle is configurable, omitted keys keep English`, async () => {
    mount_multiselect({
      options,
      value: [...options],
      max_visible_chips: 1,
      labels: { more_chips: (hidden) => `noch ${hidden}` },
    })

    const toggle = doc_query<HTMLButtonElement>(`li.more-chip button.more-chips`)
    expect(toggle.textContent?.trim()).toBe(`noch 2`)

    await click(toggle)
    expect(toggle.textContent?.trim()).toBe(`show less`)
  })

  test.each([
    [
      `chip list aria-label`,
      { selected_options: `ausgewählte Optionen` },
      { options },
      () => doc_query(`ul.selected`).getAttribute(`aria-label`),
      `ausgewählte Optionen`,
    ],
    [
      `per-chip remove-button title`,
      { remove_option: (label: string) => `${label} entfernen` },
      { options, value: [`a`] },
      () => doc_query(`ul.selected button.remove`).getAttribute(`title`),
      `a entfernen`,
    ],
    [
      `remove-all button title`,
      { remove_all: `Alle entfernen` },
      { options, value: [`a`, `b`] },
      () => doc_query(`button.remove-all`).getAttribute(`title`),
      `Alle entfernen`,
    ],
    [
      `disabled-option title`,
      { option_disabled: `Nicht wählbar` },
      { options: [{ label: `a`, disabled: true }], open: true },
      () => doc_query(`ul.options > li`).getAttribute(`title`),
      `Nicht wählbar`,
    ],
    [
      `disabled-input title`,
      { input_disabled: `Gesperrt` },
      { options, disabled: true },
      () => doc_query(`div.multiselect`).getAttribute(`title`),
      `Gesperrt`,
    ],
    [
      // the group name is the option's description now, not a label on a presentational <li>
      `group name described to each option`,
      { group: (name: string) => `Gruppe: ${name}` },
      { options: [{ label: `a`, group: `G` }], open: true },
      () => option_description(option_rows()[0]),
      `Gruppe: G`,
    ],
    [
      `group option count`,
      { group_count: (sel: number, total: number) => `${sel} von ${total}` },
      {
        options: [
          { label: `a`, group: `G` },
          { label: `b`, group: `G` },
        ],
        open: true,
      },
      () => doc_query(`li.group-header .group-count`).textContent?.trim(),
      `0 von 2`,
    ],
    [
      `group collapse toggle title`,
      { collapse_group: `Gruppe einklappen` },
      { options: [{ label: `a`, group: `G` }], open: true, collapsible_groups: true },
      () => doc_query<HTMLButtonElement>(`button.group-collapse-toggle`).title,
      `Gruppe einklappen`,
    ],
    [
      `collapsed group toggle title`,
      { expand_group: `Gruppe ausklappen` },
      {
        options: [{ label: `a`, group: `G` }],
        open: true,
        collapsible_groups: true,
        collapsed_groups: new Set([`G`]),
      },
      () => doc_query<HTMLButtonElement>(`button.group-collapse-toggle`).title,
      `Gruppe ausklappen`,
    ],
    [
      `group select-all button`,
      { group_select_all: `Alle` },
      { options: [{ label: `a`, group: `G` }], open: true, group_select_all: true },
      () => doc_query(`button.group-select-all`).textContent?.trim(),
      `Alle`,
    ],
    [
      `checkbox aria-label`,
      { toggle_option: (label: string) => `${label} umschalten` },
      { options, open: true, keep_selected_in_dropdown: `checkboxes` as const },
      () => doc_query(`ul.options input[type="checkbox"]`).getAttribute(`aria-label`),
      `a umschalten`,
    ],
    [
      `idle live-region option count`,
      { options_available: (count: number) => `${count} Optionen` },
      { options, open: true },
      () => live_region().textContent?.trim(),
      `3 Optionen`,
    ],
  ])(`%s`, (_desc, labels, props, read_dom, expected) => {
    mount_multiselect({ ...props, labels })
    expect(read_dom()).toBe(expected)
  })

  test(`live-region announcements are configurable`, async () => {
    // option_removed is not overridden, so the single removal must stay English
    mount_multiselect({
      options,
      value: [`b`, `c`],
      labels: {
        option_selected: (label) => `${label} gewählt`,
        options_removed: (count) => `${count} entfernt`,
      },
    })
    await focus_input()

    for (const [selector, announcement] of [
      [`ul.options > li[role="option"]`, `a gewählt`],
      [`ul.selected button.remove`, `b removed`],
      [`button.remove-all`, `2 entfernt`],
    ]) {
      await click(selector)
      expect(live_region().textContent?.trim()).toBe(announcement)
    }
  })

  test.each([
    [1, null, `Bitte etwas wählen`],
    [2, null, `Bitte mindestens 2 wählen`],
    [2, 3, `Bitte 2 bis 3 wählen`],
  ])(
    `form validity message for required=%s max_select=%s`,
    async (required, max_select, expected) => {
      // happy-dom's validationMessage getter ignores setCustomValidity, so spy on the call
      const set_validity = vi.spyOn(HTMLInputElement.prototype, `setCustomValidity`)
      mount_multiselect({
        options,
        required,
        max_select,
        labels: {
          select_an_option: `Bitte etwas wählen`,
          select_at_least: (min) => `Bitte mindestens ${min} wählen`,
          select_between: (min, max) => `Bitte ${min} bis ${max} wählen`,
        },
      })
      await tick() // bind:this on the hidden form control lands in a post-mount effect
      expect(set_validity).toHaveBeenLastCalledWith(expected)
      set_validity.mockRestore()
    },
  )
})

test(`whitespace-only search shows all options instead of a blank dropdown`, async () => {
  mount_multiselect({ options: [1, 2, 3], open: true })
  await type_search_text(`  `)

  expect(document.querySelectorAll(`ul.options li[role='option']`)).toHaveLength(3)
  expect(user_msg_text()).toBeUndefined()
})

test(`sort_selected orders chips before clearing the accepted search`, async () => {
  let search_seen_by_comparator: string | undefined
  const props = $state<Test2WayBindProps>({
    options: [`a`, `b`, `c`],
    search_text: ``,
    selected_options_draggable: false,
  })
  props.sort_selected = (opt_1: Option, opt_2: Option) => {
    search_seen_by_comparator = props.search_text
    return `${get_label(opt_2)}`.localeCompare(`${get_label(opt_1)}`)
  }
  mount_2way(props)

  for (const label of [`a`, `c`]) await click(option_by_label(label))
  props.search_text = `b`
  await tick()
  await click(`ul.options li[role='option']`)

  expect(search_seen_by_comparator).toBe(`b`)
  expect(props.search_text).toBe(``)
  expect(normalized_text(doc_query(`ul.selected`))).toBe(`c b a`)
})

// a closed list can't take focus, so Tab out of an open list never lands on its fading rows
test.each([true, false])(`ul.options is inert iff closed (open=%s)`, (open) => {
  mount_multiselect({ options: [`a`, `b`], open, select_all_option: true })
  expect(doc_query(`ul.options`).hasAttribute(`inert`)).toBe(!open)
})

// a parent's bound $state proxies each written option anew, which must not re-trigger the
// active-row bookkeeping forever
test(`a bound active_option with object options settles and follows the arrow keys`, async () => {
  const console_error = vi.spyOn(console, `error`).mockImplementation(() => {})
  const errors: unknown[] = []
  const on_error = (event: ErrorEvent) => errors.push(event.error)
  globalThis.addEventListener(`error`, on_error)
  try {
    mount_test(TestMultiSelectBindActive, {
      options: [{ label: `a` }, { label: `b` }],
      open: true,
      auto_active_first_option: true,
    })
    await tick()
    expect(active_text()).toBe(`a`)
    await press_sequence(get_input(), `ArrowDown`)
    expect(active_text()).toBe(`b`)
  } finally {
    globalThis.removeEventListener(`error`, on_error)
    console_error.mockRestore()
  }
  const reported = [...errors, ...console_error.mock.calls.flat()].map(String).join(`\n`)
  expect(reported).not.toContain(`effect_update_depth_exceeded`)
})
