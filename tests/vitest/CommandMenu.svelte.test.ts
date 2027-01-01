import { CommandMenu, PageSearch } from '#lib'
import type {
  CmdAction,
  CmdEntry,
  CmdPage,
  CommandMenuCloseVia,
  CommandMenuOpenVia,
  LoadOptionsParams,
} from '#lib/types.ts'
import { COMMAND_MENU_LABELS, MULTI_SELECT_LABELS } from '#lib/labels.ts'
import { type ComponentProps, createRawSnippet, tick } from 'svelte'
import {
  assert,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  test,
  vi,
} from 'vite-plus/test'
import {
  click,
  create_element,
  doc_query,
  key_reads,
  pointer_event,
  press_key,
  render,
  track_reports,
} from './index.ts'
import {
  fresh_mousemove,
  option_description,
  scroll_options,
  type_search_text,
} from './MultiSelect.test-utils.ts'
import { stub_modal_dialog } from './shortcuts.test-utils.ts'

const leaf = (id: string, extra: Partial<CmdAction> = {}) => ({
  id,
  label: id,
  action: vi.fn(),
  ...extra,
})
const make_actions = (...ids: string[]) => ids.map((id) => leaf(id))
const nested_actions = (): CmdEntry[] => [
  leaf(`top`),
  {
    id: `theme`,
    label: `Theme`,
    shortcut: `ctrl+shift+t`,
    children: [
      leaf(`light`),
      leaf(`dark`, { shortcut: `ctrl+shift+d` }),
      { id: `accent`, label: `Accent`, children: [leaf(`blue`), leaf(`red`)] },
    ],
  },
]
const mock_actions = make_actions(`action 1`, `action 2`, `action 3`)

const menu_input = () => doc_query<HTMLInputElement>(`dialog input[autocomplete]`)

type Props = ComponentProps<typeof CommandMenu>
type OnExecute = NonNullable<Props[`on_execute`]>
// An open menu, returning its reactive props. Fades are off unless a test is about them, so
// the dialog opens and closes synchronously. render unmounts at test end, else stale menus
// keep answering global shortcuts
const mount_menu = (options: Partial<Props> = {}) => {
  const props = $state<Props>({
    open: true,
    actions: mock_actions,
    fade_duration_ms: 0,
    ...options,
  })
  render(CommandMenu, props)
  return props
}

const type_search = (text: string) => type_search_text(text, menu_input())

// dropdown option labels in display order
const option_labels = () =>
  Array.from(document.querySelectorAll(`li[role='option']`), (li) =>
    li.textContent?.trim(),
  )

const option_row = (label: string) => {
  const row = [...document.querySelectorAll(`li[role='option']`)].find((li) =>
    li.textContent?.trim().startsWith(label),
  )
  assert(row instanceof HTMLElement, `no option row ${label}`)
  return row
}

const shortcut_kbd_parts = () =>
  Array.from(
    document.querySelectorAll(`li[role='option'] .cmd-shortcut kbd`),
    (kbd) => kbd.textContent,
  )

const stored_recents = (key: string): unknown =>
  JSON.parse(localStorage.getItem(key) ?? `[]`)

const dialog_el = () => doc_query<HTMLDialogElement>(`dialog`)

// a pointerdown at press_xy outside a stubbed dialog box at (100..300, 100..200)
const press_backdrop = (press_xy = 10) => {
  const dialog = dialog_el()
  dialog.getBoundingClientRect = () =>
    ({ left: 100, top: 100, right: 300, bottom: 200 }) as DOMRect
  dialog.dispatchEvent(pointer_event(`pointerdown`, press_xy, press_xy))
  return dialog
}

const backdrop_click = () => pointer_event(`click`, 10, 10)

const press_ctrl_shift = (key: string) =>
  press_key(globalThis, key, { ctrlKey: true, shiftKey: true })

// for PageSearch, which debounces and loads with timers the tests fake
const flush_timers = async () => {
  await vi.runAllTimersAsync()
  await tick()
}

const search_pagefind = async (query: string) => {
  await type_search(query)
  await flush_timers()
}

test.each([
  [[`k`], `k`, `meta`, true],
  [[`k`, `o`], `o`, `meta`, true], // any trigger in the list works, not just the first
  [[`k`], `k`, null, false], // trigger key without modifier does nothing
  [[`j`, `l`], `k`, `meta`, false], // non-trigger key does nothing even with modifier
  [[`k`], `k`, `ctrl`, true], // Ctrl works as alternative to Meta
] as const)(
  `triggers=%j with key %s + %s opens: %s`,
  async (triggers, key, modifier, should_open) => {
    const props = mount_menu({ open: false, triggers: [...triggers] })

    const modifiers = { metaKey: modifier === `meta`, ctrlKey: modifier === `ctrl` }
    const event = press_key(globalThis, key, modifiers)
    await tick()

    expect(props.open).toBe(should_open)
    expect(event.defaultPrevented).toBe(should_open)
    const input = document.querySelector(`dialog input[autocomplete]`)
    expect(input !== null).toBe(should_open)
    expect(document.activeElement === input).toBe(should_open)

    press_key(globalThis, key, modifiers) // pressed again, a trigger leaves the menu open
    await tick()
    expect(props.open).toBe(should_open)
  },
)

test.each([
  [[`Escape`], `Escape`, undefined, true],
  [[`Escape`, `x`], `x`, undefined, true], // any key in the list closes, not just the first
  [[`q`], `Escape`, undefined, false], // unconfigured keys (even Escape) do nothing
  // explicit native policy remains authoritative over the close-key shortcut
  [[`Escape`], `Escape`, { closedby: `none` as const }, false],
])(
  `close_keys=%j with key %s (dialog_props=%j) closes: %s`,
  async (close_keys, key, dialog_props, should_close) => {
    const props = mount_menu({ close_keys, dialog_props })

    const event = press_key(globalThis, key)
    await tick()

    expect(props.open).toBe(!should_close)
    expect(event.defaultPrevented).toBe(should_close)
    expect(document.querySelector(`dialog`) === null).toBe(should_close)
  },
)

test.each([`Escape`, `x`])(
  `focused input close key %s does not also trigger its global action shortcut`,
  async (close_key) => {
    const [action, onkeydown] = [vi.fn(), vi.fn()]
    const props = mount_menu({
      close_keys: [close_key],
      actions: [leaf(`Close action`, { shortcut: close_key, action })],
      onkeydown,
    })

    const event = press_key(menu_input(), close_key)
    await tick()

    expect(props.open).toBe(false)
    expect(action).not.toHaveBeenCalled()
    expect(onkeydown).toHaveBeenCalledExactlyOnceWith(event)
  },
)

test.each([
  [[`Escape`], undefined, false, `any`],
  [[`q`], undefined, true, `none`],
  [[`Escape`], `none` as const, true, `none`],
  [[`q`], `closerequest` as const, false, `closerequest`],
])(
  `dialog cancel with close_keys=%j closedby=%s prevents default: %s, effective closedby %s`,
  async (close_keys, closedby, default_prevented, effective_closedby) => {
    const oncancel = vi.fn()
    mount_menu({ close_keys, dialog_props: { oncancel, closedby } })

    const cancel_event = new Event(`cancel`, { cancelable: true })
    const dialog = dialog_el()
    dialog.dispatchEvent(cancel_event)

    expect(cancel_event.defaultPrevented).toBe(default_prevented)
    expect(dialog.getAttribute(`closedby`)).toBe(effective_closedby)
    expect(oncancel).toHaveBeenCalledOnce()
  },
)

// happy-dom has no native `closedby` light dismiss, so this exercises the fallback
test.each([
  [[`Escape`], undefined, 10, true],
  [[], undefined, 10, true], // backdrop still closes when Escape doesn't
  [[`Escape`], `closerequest` as const, 10, false],
  [[`Escape`], `none` as const, 10, false],
  [[`Escape`], undefined, 150, false], // press started inside the box
])(
  `backdrop click with close_keys=%j closedby=%s pressed at %i closes: %s`,
  async (close_keys, closedby, press_xy, should_close) => {
    const props = mount_menu({ close_keys, dialog_props: { closedby } })

    press_backdrop(press_xy).dispatchEvent(backdrop_click())
    await tick()

    expect(props.open).toBe(!should_close)
    expect(document.querySelector(`dialog`) === null).toBe(should_close)
  },
)

test(`opens a labeled native light-dismiss modal and forwards styling props`, async () => {
  const show_modal = vi.spyOn(HTMLDialogElement.prototype, `showModal`)
  // each option row render reads li_option_props 3 times (spread, class, title fallback)
  let style_reads = 0
  // rendered directly: mount_menu's spread would read the getter once
  render(CommandMenu, {
    open: true,
    // more rows than the two an arrow key moves between, so re-running all would show
    actions: make_actions(`a1`, `a2`, `a3`, `a4`, `a5`, `a6`),
    backdrop_dim: false,
    backdrop_blur: true,
    class: `my-custom-class`,
    labels: {
      menu: `Run command`,
      search: `Find a command`,
      search_placeholder: `Custom placeholder`,
    },
    dialog_props: { style: `padding: 20px;` },
    get li_option_props() {
      style_reads++
      return { style: `font-weight: bold;` }
    },
  })

  const dialog = dialog_el()
  expect(dialog.getAttribute(`aria-label`)).toBe(`Run command`)
  expect(dialog.getAttribute(`closedby`)).toBe(`any`)
  expect(dialog.open).toBe(true)
  expect(dialog.hasAttribute(`data-backdrop-dim`)).toBe(false)
  expect(dialog.hasAttribute(`data-backdrop-blur`)).toBe(true)
  expect(show_modal).toHaveBeenCalledOnce()
  expect(dialog.style.padding).toBe(`20px`)
  // visible overflow lets the dropdown extend past the dialog box
  const { position, left, right, overflow } = getComputedStyle(dialog)
  expect([position, left, right, overflow]).toEqual([`fixed`, `0px`, `0px`, `visible`])
  expect(doc_query(`dialog div.option-list`).classList).toContain(`my-custom-class`)
  expect(menu_input().placeholder).toBe(`Custom placeholder`)
  expect(menu_input().getAttribute(`aria-label`)).toBe(`Find a command`)
  expect(doc_query(`dialog ul.options li`).style.fontWeight).toBe(`bold`)
  // an arrow key re-renders only the two rows whose active state flips, not every row
  style_reads = 0
  key_reads.count = 0
  press_key(menu_input(), `ArrowDown`)
  await tick()
  expect([style_reads, key_reads.count]).toEqual([6, 2])
})

test(`handles action selection and execution`, async () => {
  const pending = Promise.withResolvers<undefined>()
  const action = vi.fn(() => pending.promise)
  const [other, chosen] = [leaf(`action 1`), { ...leaf(`action 2`), action }]
  const on_execute = vi.fn()
  const props = mount_menu({
    actions: [other, chosen, leaf(`action 3`)],
    active_index: null,
    search_text: `action`,
    on_execute,
  })

  for (const key of [`ArrowDown`, `Enter`]) press_key(menu_input(), key)

  expect(action).toHaveBeenCalledExactlyOnceWith(`action 2`)
  expect(other.action).not.toHaveBeenCalled()
  expect(on_execute).toHaveBeenCalledExactlyOnceWith({ action: chosen })
  expect(action).toHaveBeenCalledBefore(on_execute)
  expect(props.open).toBe(false)
  expect(props.active_index).toBeNull()
  expect(props.search_text).toBe(``)
  pending.resolve(undefined)
})

test(`keeps command groups but excludes selection state, chips and bulk controls`, async () => {
  // active_option, matching_options and the option snippet see pages too, not only leaves
  expectTypeOf<Props[`active_option`]>().extract<CmdPage>().not.toBeNever()
  expectTypeOf<keyof Props>()
    .extract<
      | `allow_user_options`
      | `group_select_all`
      | `select_all_option`
      | `range_select`
      | `parse_paste`
      | `selected`
      | `value`
      | `max_select`
      | `min_select`
      | `selected_display`
      | `selected_item`
      | `keep_selected_in_dropdown`
      | `max_visible_chips`
      | `selected_options_draggable`
      | `on_add`
      | `on_change`
      | `on_remove`
      | `form_input`
      | `form_serialize`
      | `required`
      | `disabled`
      | `portal`
      | `before_input`
      | `expand_icon`
    >()
    .toEqualTypeOf<never>()
  const action = vi.fn()
  const selection_callback = vi.fn()
  const on_execute = vi.fn()
  const actions = [
    leaf(`Existing`, { group: `Commands`, preselected: true, action }),
    leaf(`Other`, { group: `Commands`, action }),
  ]
  // Untyped callers cannot re-enable these controls through the rest props either.
  const selection_props = {
    selected: actions,
    value: actions,
    max_select: 0,
    min_select: 2,
    selected_display: `input`,
    keep_selected_in_dropdown: `checkboxes`,
    selected_options_draggable: true,
    max_visible_chips: -1,
    allow_user_options: true,
    group_select_all: true,
    select_all_option: true,
    on_add: selection_callback,
    on_change: selection_callback,
    on_remove: selection_callback,
  }
  const props = mount_menu({
    ...selection_props,
    actions,
    on_execute,
    collapsible_groups: true,
    labels: { group: (name: string) => `Gruppe: ${name}` },
    title: `Command list`,
  })
  expect(doc_query(`dialog li.group-header`).textContent).toContain(`Commands`)
  expect(option_description(doc_query(`dialog [role="option"]`))).toBe(`Gruppe: Commands`)
  const group_toggle = () => doc_query<HTMLButtonElement>(`dialog li.group-header button`)
  expect([group_toggle().getAttribute(`aria-label`), group_toggle().title]).toEqual([
    `Gruppe: Commands`,
    `Collapse group`,
  ])
  expect(doc_query(`dialog .option-list`).getAttribute(`title`)).toBe(`Command list`)
  expect(document.querySelector(`.group-select-all, .select-all`)).toBeNull()
  expect(document.querySelector(`ul.selected > li, input[type='checkbox']`)).toBeNull()
  expect(option_labels()).toEqual([`Existing`, `Other`])
  // a collapsed group still holds matches, so it must not show the no-match row
  for (const expanded of [false, true]) {
    group_toggle().click()
    await tick()
    expect(option_labels()).toEqual(expanded ? [`Existing`, `Other`] : [])
    expect(group_toggle().title).toBe(expanded ? `Collapse group` : `Expand group`)
    expect(document.querySelector(`dialog li.user-msg`)).toBeNull()
  }
  await type_search(`custom command`)
  expect(document.querySelector(`dialog li.user-msg`)?.textContent).toContain(
    `No matching commands`,
  )
  press_key(menu_input(), `Enter`)
  expect(action).not.toHaveBeenCalled()
  expect(props.open).toBe(true)
  for (const execution_count of [1, 2]) {
    await type_search(`existing`)
    press_key(menu_input(), `Enter`)
    await tick()
    expect(action).toHaveBeenCalledTimes(execution_count)
    expect(props.open).toBe(false)
    expect(on_execute).toHaveBeenLastCalledWith({ action: actions[0] })
    props.open = true
    await tick()
    expect(option_labels()).toEqual([`Existing`, `Other`])
    expect(document.querySelector(`ul.selected > li`)).toBeNull()
  }
  expect(selection_callback).not.toHaveBeenCalled()
  expect(Reflect.get(props, `selected`)).toEqual(actions)
})

// open=false must call dialog.close() before `{#if open}` unmounts, outro included
test.each([0, 50])(
  `controlled close fires native onclose once (fade_duration_ms=%i)`,
  async (fade_duration_ms) => {
    vi.useFakeTimers()
    const onclose = vi.fn()
    const dialog_close = vi.spyOn(HTMLDialogElement.prototype, `close`)
    const props = mount_menu({ fade_duration_ms, dialog_props: { onclose } })

    const dialog = dialog_el()
    props.open = false
    await tick()

    expect(dialog.open).toBe(false)
    expect(dialog_close).toHaveBeenCalled()
    expect(onclose).toHaveBeenCalledOnce()
    if (fade_duration_ms === 0) expect(document.querySelector(`dialog`)).toBeNull()
    await flush_timers()
    expect(onclose).toHaveBeenCalledOnce()
  },
)

test(`an onclose callback can reopen without another close event`, async () => {
  const onclose = vi.fn(() => void (props.open = true))
  const props = mount_menu({ fade_duration_ms: 50, dialog_props: { onclose } })

  props.open = false
  await tick()
  await tick()

  expect(props.open).toBe(true)
  expect(onclose).toHaveBeenCalledOnce()
  expect(dialog_el().open).toBe(true)
})

// The close event dialog.close() queues lands after a quick reopen: on a remounted dialog, or,
// reopened mid-fade (e.g. Ctrl+K right after running an action), on the same element
test.each([
  [`remounted`, 0],
  [`reopened mid-fade`, 200],
])(`a stale native close cannot close a %s menu`, async (_label, fade_duration_ms) => {
  const props = mount_menu({ fade_duration_ms })
  const old_dialog = dialog_el()

  props.open = false
  await tick()
  props.open = true
  await tick()
  const current_dialog = dialog_el()
  expect(current_dialog === old_dialog).toBe(fade_duration_ms > 0)

  old_dialog.dispatchEvent(new Event(`close`))
  await tick()

  expect(props.open).toBe(true)
  expect(current_dialog.open).toBe(true)
})

test(`native dialog close resets state and forwards dialog_props.onclose`, async () => {
  const on_close = vi.fn()
  const props = mount_menu({
    active_index: 1,
    active_option: mock_actions[1],
    search_text: `action`,
    dialog_props: { class: `custom-dialog`, onclose: on_close },
  })

  const dialog = dialog_el()
  expect(dialog.classList.contains(`custom-dialog`)).toBe(true)
  expect(dialog.getAttribute(`aria-label`)).toBe(`Command menu`)

  dialog.close()
  await tick()

  expect(on_close).toHaveBeenCalledOnce()
  expect(props).toMatchObject({
    open: false,
    active_index: null,
    active_option: null,
    search_text: ``,
  })
})

// native dialog paths (Escape cancel, closedby light dismiss) are emulated by the input that
// precedes them, then a bare dialog.close() as the browser would issue
test.each<[string, boolean, Partial<Props>, () => unknown]>([
  [`shortcut`, false, {}, () => press_key(globalThis, `k`, { metaKey: true })],
  [`escape`, true, {}, () => press_key(menu_input(), `Escape`)],
  [`shortcut`, true, { close_keys: [`x`] }, () => press_key(menu_input(), `x`)],
  [`pointer`, true, {}, () => press_backdrop().dispatchEvent(backdrop_click())],
  [`select`, true, {}, () => press_key(menu_input(), `Enter`)],
  [
    `escape`,
    true,
    { close_keys: [`q`], dialog_props: { closedby: `any` } },
    () => {
      press_key(globalThis, `Escape`)
      dialog_el().close()
    },
  ],
  [`pointer`, true, {}, () => press_backdrop().close()],
  [`programmatic`, true, {}, () => dialog_el().close()],
])(
  `reports via=%s once (initially open: %s, props %j)`,
  async (via, open, extra, act) => {
    const { reports, on_open, on_close } = track_reports()
    mount_menu({ open, on_open, on_close, ...extra })
    await tick()
    expect(reports).toEqual([]) // mounting reports nothing, open or not

    act()
    await tick()
    await tick()
    expect(reports).toEqual([[open ? `close` : `open`, via]])
  },
)

test(`a bound open change reports programmatic, and a callback flipping it back reports too`, async () => {
  const { reports, on_open, on_close } = track_reports()
  const props = mount_menu({
    open: false,
    on_open: (detail: { via: CommandMenuOpenVia }) => {
      on_open(detail)
      if (detail.via === `shortcut`) props.open = false
    },
    on_close: (detail: { via: CommandMenuCloseVia }) => {
      on_close(detail)
      if (detail.via === `select`) props.open = true
    },
  })

  for (const value of [true, false]) {
    props.open = value
    await tick()
  }
  press_key(globalThis, `k`, { ctrlKey: true }) // on_open closes it again
  await tick()
  await tick()
  props.open = true
  await tick()
  press_key(menu_input(), `Enter`) // on_close reopens it
  await tick()
  await tick()

  expect(props.open).toBe(true)
  expect(reports).toEqual([
    [`open`, `programmatic`],
    [`close`, `programmatic`],
    [`open`, `shortcut`],
    [`close`, `programmatic`],
    [`open`, `programmatic`],
    [`close`, `select`],
    [`open`, `programmatic`],
  ])
})

test(`renders an empty list and later plain actions as default option rows`, async () => {
  const props = mount_menu({ actions: [] })
  expect(document.querySelectorAll(`[role="option"]:not(.user-msg)`)).toHaveLength(0)
  expect(document.body.textContent).toContain(`No matching commands`)
  props.actions = mock_actions
  await tick()
  expect(document.querySelectorAll(`[role="option"]`)).toHaveLength(mock_actions.length)
  // without shortcut/description/badge/metadata the rich action snippet stays unused and a
  // row holds the bare label, as OptionList renders it by default
  expect(document.querySelector(`.cmd-action`)).toBeNull()
  const row = doc_query(`li[role="option"]`)
  expect([row.childElementCount, row.textContent]).toEqual([0, mock_actions[0].label])
  // a page row alone adds its chevron, not the rich layout for the whole level
  props.actions = [...mock_actions, { id: `more`, label: `More`, children: [leaf(`x`)] }]
  await tick()
  expect(document.querySelector(`.cmd-action`)).toBeNull()
  expect(document.querySelector(`.cmd-page`)).not.toBeNull()
  // any one of these fields alone needs the rich row
  for (const extra of [{ description: `x` }, { badge: `x` }, { metadata: [`x`] }]) {
    props.actions = [leaf(`rich`, extra)]
    await tick()
    expect(document.querySelector(`.cmd-action`), Object.keys(extra)[0]).not.toBeNull()
  }
})

test.each([
  [{ item_height: 24 }, `24px`],
  [false, ``],
])(`virtual_list=%j pins option row height to %j`, async (virtual_list, height) => {
  mount_menu({ virtual_list })
  const rows = [...document.querySelectorAll<HTMLElement>(`li[role="option"]`)]
  expect(rows.map((row) => row.style.height)).toEqual(mock_actions.map(() => height))
})

test(`virtual search keeps the active command mounted after scrolling`, async () => {
  const actions = make_actions(...Array.from({ length: 500 }, (_, idx) => `item ${idx}`))
  mount_menu({ actions, virtual_list: true })
  const list = await scroll_options(1200)
  await type_search(`item 1`)
  expect(doc_query(`li.active`).textContent?.trim()).toBe(`item 1`)
  expect(list.scrollTop).toBe(0)
})

// an empty-list row would contradict a pending load or render as a blank option
test.each([{ loading: true }, { labels: { no_matches: `` } }])(
  `omits the empty-list row for %j`,
  async (props) => {
    mount_menu({ actions: [], ...props })
    await tick()
    expect(document.querySelector(`dialog .user-msg`)).toBeNull()
  },
)

// a debounced remote search must not flash the empty-list row before its fetch starts
test(`a pending remote search hides the empty-list row and marks the input busy`, async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(async ({ search }: LoadOptionsParams) => ({
    options: search ? make_actions(`Remote ${search}`) : [],
    has_more: false,
  }))
  mount_menu({ actions: [], load_options: { fetch, debounce_ms: 100 } })
  await flush_timers()
  expect(document.querySelector(`dialog .user-msg`)).not.toBeNull()
  await type_search(`x`)
  expect(document.querySelector(`dialog .user-msg`)).toBeNull()
  expect(menu_input().getAttribute(`aria-busy`)).toBe(`true`)
  await flush_timers()
  expect(option_labels()).toEqual([`Remote x`])
  expect(menu_input().getAttribute(`aria-busy`)).toBe(`false`)
})

// arrow keys await auto-scroll, which must not delay the consumer's own handler, and
// expanding a collapsed group shifts indices, which must settle before that handler runs
test.each([
  [`plain list`, [], `a1`, `b1`],
  [`collapsed group to expand`, [`A`], `b1`, `b2`],
])(
  `ArrowDown in a %s forwards to onkeydown synchronously with the new active option`,
  async (_, collapsed, initial, expected) => {
    const actions = [`A`, `B`, `B`].map((group, idx) =>
      leaf([`a1`, `b1`, `b2`][idx], { group }),
    )
    const seen: (string | undefined)[] = []
    const onkeydown = vi.fn(() => void seen.push(props.active_option?.label))
    const props = mount_menu({
      actions,
      collapsed_groups: new Set(collapsed),
      collapsible_groups: true,
      keyboard_expands_collapsed_groups: true,
      active_option: null,
      onkeydown,
    })
    expect(props.active_option?.label).toBe(initial)
    const event = press_key(menu_input(), `ArrowDown`)
    expect(onkeydown).toHaveBeenCalledExactlyOnceWith(event)
    expect(seen).toEqual([expected])
    await tick()
    expect(props.active_option?.label).toBe(expected)
    expect(props.collapsed_groups?.size).toBe(0)
  },
)

test(`filters by subsequence or, with fuzzy=false, by substring`, async () => {
  vi.useFakeTimers()
  const actions = make_actions(`create user`, `delete file`, `update config`)
  const on_search = vi.fn()
  const props = mount_menu({ actions, fuzzy: true, on_search })
  await flush_timers()
  expect(on_search).not.toHaveBeenCalled()

  for (const [fuzzy, search, expected] of [
    [true, `cu`, `create user`],
    [true, `qwerty`, `No matching commands`],
    [true, `delete`, `delete file`],
    [false, `cr`, `create user`],
    [false, `cu`, `No matching commands`], // not a substring
  ] as const) {
    props.fuzzy = fuzzy
    await type_search(search)
    expect(option_labels(), `${search} with fuzzy=${fuzzy}`).toEqual([expected])
    await flush_timers()
    expect(on_search).toHaveBeenLastCalledWith({
      search_text: search,
      matching_options: props.actions.filter(({ label }) => label === expected),
    })
  }
})

test(`handles bindable props correctly`, async () => {
  const props = mount_menu({ open: false, dialog: null, input: null, outer_div: null })

  expect(props.dialog).toBeNull()
  expect(props.input).toBeNull()

  props.open = true
  await tick()

  expect(props.dialog).toBeInstanceOf(HTMLDialogElement)
  expect(props.input).toBeInstanceOf(HTMLInputElement)
  expect(props.outer_div).toBe(doc_query(`dialog .option-list`))
  expect(menu_input().getAttribute(`aria-label`)).toBe(`Search commands`)
  // the listbox shares the combobox's name
  expect(doc_query(`dialog [role="listbox"]`).getAttribute(`aria-label`)).toBe(
    `Search commands`,
  )
  expect(document.activeElement).toBe(props.input)
})

test(`selects the first enabled action and preserves pointer selection across grouped refreshes`, async () => {
  const actions = [
    leaf(`Alpha`, { group: `A` }),
    leaf(`Disabled`, { group: `B`, disabled: true }),
    leaf(`Beta`, { group: `A` }),
    leaf(`Extra`, { group: `B` }),
  ]
  const props = mount_menu({
    actions,
    active_index: null,
    collapsible_groups: true,
    max_options: undefined,
    labels: { option_disabled: `Gesperrt` },
  })

  expect(doc_query(`li.active`).textContent).toContain(`Alpha`)
  // OptionList titles disabled rows from the shared MultiSelect labels
  expect(doc_query(`li[role=option].disabled`).title).toBe(`Gesperrt`)

  option_row(`Beta`).dispatchEvent(fresh_mousemove(0)) // scrolled under a still pointer
  await tick()
  expect(doc_query(`li.active`).textContent).toContain(`Alpha`)
  option_row(`Beta`).dispatchEvent(fresh_mousemove())
  await tick()
  expect(doc_query(`li.active`).textContent).toContain(`Beta`)

  const renamed_beta = { ...actions[2], label: `Renamed Beta` }
  props.actions = [actions[1], renamed_beta, actions[3], actions[0]]
  await tick()
  expect(props.active_index).toBe(2)
  expect(doc_query(`li.active`).textContent).toContain(`Renamed Beta`)

  props.active_index = 3
  await tick()
  props.actions = [renamed_beta, actions[0], actions[1], actions[3]]
  await tick()
  expect(props.active_index).toBe(1)
  expect(doc_query(`li.active`).textContent).toContain(`Alpha`)

  const group_headers = [...document.querySelectorAll(`li.group-header`)]
  props.max_options = 1
  await tick()
  expect(option_labels()).toEqual([`Renamed Beta`])
  // group B has no room left under max_options, so its header would label nothing
  expect([...document.querySelectorAll(`li.group-header`)]).toEqual(
    group_headers.slice(0, 1),
  )
  await click(`li.group-header button`)
  expect(option_labels()).toEqual([`Disabled`])
  expect(props.active_index).toBeNull()
  expect(document.querySelector(`li.group-header`)).toBe(group_headers[0])
  doc_query<HTMLButtonElement>(`li.group-header button`).click()
  props.max_options = undefined
  await tick()

  await type_search(`alpha`)
  expect(doc_query(`li.active`).textContent).toContain(`Alpha`)
})

test.each([`search`, `keyboard`])(
  `%s expands only matching command groups and preserves manual collapse`,
  async (trigger) => {
    const on_group_toggle = vi.fn()
    const on_expand_all = vi.fn()
    const props = mount_menu({
      actions: [leaf(`Apple`, { group: `` }), leaf(`Bear`, { group: `Animals` })],
      collapsed_groups: new Set([``, `Animals`]),
      collapsible_groups: false,
      search_expands_collapsed_groups: trigger === `search`,
      keyboard_expands_collapsed_groups: trigger === `keyboard`,
      on_group_toggle,
      on_expand_all,
      collapse_all_groups: undefined,
      expand_all_groups: undefined,
    })
    const search_and_navigate = async (search: string) => {
      await type_search(search)
      press_key(menu_input(), `ArrowDown`)
      await tick()
    }
    await search_and_navigate(`app`)
    expect([...(props.collapsed_groups ?? [])]).toEqual([``, `Animals`])
    expect(on_group_toggle).not.toHaveBeenCalled()

    await type_search(``)
    props.collapsible_groups = true
    await search_and_navigate(`app`)
    expect([...(props.collapsed_groups ?? [])]).toEqual([`Animals`])
    expect(on_group_toggle).toHaveBeenCalledExactlyOnceWith({
      group: ``,
      collapsed: false,
    })
    expect(on_expand_all).not.toHaveBeenCalled()
    await click(`li.group-header button`)
    expect(props.collapsed_groups?.has(``)).toBe(true)
    await search_and_navigate(`apple`)
    expect([...(props.collapsed_groups ?? [])]).toEqual([`Animals`])
    expect(option_labels()).toEqual([`Apple`])
    expect(props.collapse_all_groups).toBeTypeOf(`function`)
    expect(props.expand_all_groups).toBeTypeOf(`function`)
    props.collapse_all_groups?.()
    await tick()
    expect(props.collapsed_groups?.has(``)).toBe(true)
    props.expand_all_groups?.()
    await tick()
    expect(props.collapsed_groups?.size).toBe(0)
    expect(on_expand_all).toHaveBeenCalledExactlyOnceWith({ groups: [``] })
    props.expand_all_groups?.()
    expect(on_expand_all).toHaveBeenCalledOnce()
  },
)

test(`active_option binding selects initial and externally changed commands`, async () => {
  const props = mount_menu({ active_option: mock_actions[1], active_index: null })
  expect(props.active_index).toBe(1)
  expect(doc_query(`li.active`).textContent).toContain(`action 2`)
  props.active_option = { ...mock_actions[2] }
  await tick()
  expect(props.active_index).toBe(2)
  expect(doc_query(`li.active`).textContent).toContain(`action 3`)
  press_key(menu_input(), `Enter`)
  expect(mock_actions[2].action).toHaveBeenCalledExactlyOnceWith(`action 3`)
})

// validate_option_list_config's branches are covered through MultiSelect; these rows pin
// that CommandMenu's OptionList runs it for each config source
test.each([
  [{ virtual_list: { item_height: Infinity } }, `item_height`],
  [{ virtual_list: { overscan: 0.5 } }, `overscan`],
  [{ max_options: -1 }, `max_options`],
  [{ virtual_list: true, sticky_group_headers: true }, `sticky_group_headers`],
] as const)(`rejects invalid command-list config %j`, (config, message) => {
  expect(() =>
    mount_menu({
      actions: mock_actions.map((action) => ({ ...action, group: `Commands` })),
      ...config,
    }),
  ).toThrow(message)
})

test(`removing a loader discards remote commands and re-enabling fetches fresh results`, async () => {
  vi.useFakeTimers()
  const remote = make_actions(`Remote`)
  const fetch = vi.fn(async () => ({ options: remote, has_more: false }))
  const props = mount_menu({ load_options: fetch })
  await flush_timers()
  const static_labels = mock_actions.map(({ label }) => label)
  expect(option_labels()).toEqual([...static_labels, `Remote`])
  props.load_options = undefined
  await tick()
  expect(option_labels()).toEqual(static_labels)
  props.load_options = fetch
  await flush_timers()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(option_labels()).toEqual([...static_labels, `Remote`])
})

test.each([null, undefined])(
  `auto-active respects max_options=%s and finite limits`,
  async (max_options) => {
    const props = mount_menu({
      actions: [leaf(`Disabled`, { disabled: true }), leaf(`Enabled`)],
      active_index: 0,
      // Runtime validation also accepts null from untyped callers.
      max_options: max_options as number | undefined,
    })

    expect(props.active_index).toBe(1)
    expect(option_labels()).toEqual([`Disabled`, `Enabled`])

    props.max_options = 1
    await tick()
    expect(props.active_index).toBeNull()
    expect(document.querySelector(`li.active`)).toBeNull()

    props.max_options = 2
    await tick()
    expect(props.active_index).toBe(1)
    expect(doc_query(`li.active`).textContent).toContain(`Enabled`)

    props.actions = [
      { ...props.actions[0], disabled: false },
      { ...props.actions[1], disabled: true },
    ]
    await tick()
    expect(props.active_index).toBe(0)
  },
)

test(`preserves duplicate labels across reorders, renames and rebuilt callbacks`, async () => {
  const duplicate = { label: `Duplicate`, description: `Same action` }
  const first_action = leaf(`first`, duplicate)
  const second_action = leaf(`second`, duplicate)
  const third_action = leaf(`third`)
  const props = mount_menu({
    actions: [first_action, second_action, third_action],
    active_index: 1,
  })

  expect(props.active_index).toBe(1)
  const active_option = doc_query<HTMLLIElement>(`li.active`)

  props.actions = [first_action, third_action, second_action]
  await tick()

  expect(props.active_index).toBe(2)
  expect(doc_query(`li.active`)).toBe(active_option)

  const renamed_action = { ...second_action, label: `Renamed duplicate` }
  props.actions = [first_action, third_action, renamed_action]
  await tick()
  expect(doc_query(`li.active`)).toBe(active_option)

  const rebuilt_action = vi.fn()
  props.actions = [
    first_action,
    third_action,
    { ...renamed_action, action: rebuilt_action },
  ]
  await tick()
  expect(props.active_index).toBe(2)

  press_key(menu_input(), `Enter`)
  expect(rebuilt_action).toHaveBeenCalledExactlyOnceWith(`Renamed duplicate`)
  expect(first_action.action).not.toHaveBeenCalled()
})

test.each<[string, unknown[], string]>([
  ...[undefined, ``, ` \t`, 1, NaN].map((id): [string, unknown[], string] => [
    `ID ${JSON.stringify(id)}`,
    [leaf(`first`), { ...leaf(`Invalid`), id }],
    `Command action "Invalid" requires a non-empty string id`,
  ]),
  [`a duplicate ID`, make_actions(`x`, `x`), `Duplicate command action id: x`],
  [
    `a duplicate ID across levels`,
    [leaf(`dark`), ...nested_actions()],
    `Duplicate command action id: dark`,
  ],
  [
    `an entry with neither action nor children`,
    [{ id: `bare`, label: `Bare` }],
    `Command entry 'bare' needs an \`action\` function or a \`children\` array`,
  ],
])(`rejects %s`, (_desc, actions, message) => {
  // cast: JavaScript callers can pass anything
  expect(() => mount_menu({ open: false, actions: actions as CmdEntry[] })).toThrow(
    message,
  )
})

test.each(
  [1, `1`, `2`, ` \t`].flatMap((id) =>
    [false, true].map((paginated) => ({ id, paginated })),
  ),
)(
  `retries invalid remote ID $id with paginated=$paginated`,
  async ({ id, paginated }) => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, `error`).mockImplementation(() => {})
    const labels = paginated
      ? {
          loading_more: `Wird geladen`,
          loading_failed: `Laden fehlgeschlagen`,
          retry: `Erneut versuchen`,
        }
      : undefined
    const fetch = vi.fn(async ({ offset }: LoadOptionsParams) => ({
      options: [
        // A failed batch must not reserve this ID and prevent the retry below.
        ...(paginated && offset === 0 ? [] : [leaf(`2`, { label: `Partial batch` })]),
        // the cast lets a numeric ID through
        { ...leaf(`Remote`), id: (paginated && offset === 0 ? `1` : id) as string },
      ],
      has_more: paginated,
    }))
    const load_options = $state({ fetch, batch_size: 1, debounce_ms: 0 })
    const props = mount_menu({
      actions: paginated ? [] : [leaf(`1`, { label: `Static` })],
      search_text: `remote`,
      load_options,
      labels,
      loading: true,
      load_error: null,
    })
    expect(doc_query(`[role='status']`).textContent).toBe(
      labels?.loading_more ?? MULTI_SELECT_LABELS.loading_more,
    )
    props.loading = false
    if (paginated) {
      await flush_timers()
      expect(option_labels()).toEqual([`Remote`])
      load_options.batch_size = 2
      load_options.debounce_ms = 10
      await tick()
      expect(fetch).toHaveBeenCalledOnce()
      doc_query(`ul.options`).dispatchEvent(new Event(`scroll`))
    }
    await flush_timers()
    const message =
      id === `1` || id === `2`
        ? /Duplicate command action id: [12]/u
        : /requires a non-empty string id/u
    expect(error).toHaveBeenCalledWith(
      `OptionList: load_options error:`,
      expect.objectContaining({ message: expect.stringMatching(message) }),
    )
    expect(doc_query(`[role='alert']`).textContent).toBe(
      labels?.loading_failed ?? MULTI_SELECT_LABELS.loading_failed,
    )
    expect(props.load_error).toBeInstanceOf(Error)
    expect(option_labels()).toEqual(paginated ? [`Remote`] : [])
    fetch.mockResolvedValueOnce({
      options: [leaf(`2`, { label: `Retry result` })],
      has_more: false,
    })
    const retry_button = doc_query<HTMLButtonElement>(`[role='alert'] + button`)
    expect(retry_button.textContent).toBe(labels?.retry ?? MULTI_SELECT_LABELS.retry)
    retry_button.focus()
    await click(retry_button)
    expect(document.activeElement).toBe(menu_input())
    await flush_timers()
    expect(option_labels()).toContain(`Retry result`)
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: paginated ? 1 : 0 }),
    )
    expect(document.querySelector(`[role='alert']`)).toBeNull()
    expect(props.load_error).toBeNull()
  },
)

test(`renders and searches action descriptions, metadata, badges, and keywords`, async () => {
  const actions = [
    leaf(`save file`, {
      shortcut: `ctrl+shift+s`,
      description: `Write buffer to disk`,
      metadata: [`Workspace`, `Modified`],
      badge: `File`,
      keywords: [`persist`],
    }),
    leaf(`quit`),
  ]
  mount_menu({ actions })

  expect(doc_query(`.cmd-description`).textContent).toBe(`Write buffer to disk`)
  expect(doc_query(`.cmd-metadata`).textContent).toBe(`Workspace · Modified`)
  expect(doc_query(`.cmd-badge`).textContent).toBe(`File`)
  // only save's shortcut renders kbd, the action without one renders none
  expect(shortcut_kbd_parts()).toEqual([`Ctrl`, `⇧`, `S`])

  await type_search(`workspace persist`)
  expect(option_labels()).toEqual([expect.stringContaining(`save file`)])
})

describe(`PageSearch`, () => {
  type SearchProps = ComponentProps<typeof PageSearch>
  const mount_page_search = (options: SearchProps) => {
    const props = $state<SearchProps>({
      open: true,
      fade_duration_ms: 0,
      debounce_ms: 0,
      ...options,
    })
    render(PageSearch, props)
    return props
  }
  const make_pagefind_response = (title: string) => {
    const data = async () => ({
      url: `/${title.toLowerCase()}.html`,
      plain_excerpt: `${title} content`,
      meta: { title },
      sub_results: [],
    })
    return { results: [{ id: title, data }] }
  }

  beforeEach(() => vi.useFakeTimers())

  test(`keeps partial results visible while retrying a failed download`, async () => {
    const results = [`First`, `Second`, `Third`].flatMap(
      (title) => make_pagefind_response(title).results,
    )
    results[1].data = vi
      .fn(results[1].data)
      .mockRejectedValueOnce(new Error(`Unavailable`))
    mount_page_search({
      batch_size: 3,
      load_pagefind: async () => ({ search: async () => ({ results }) }),
    })
    const titles = () => option_labels().map((label) => label?.split(` `)[0])
    await search_pagefind(`content`)
    expect(titles()).toEqual([`First`, `Third`])
    expect(doc_query(`[role="alert"]`).textContent).toContain(`Could not load options`)
    doc_query<HTMLButtonElement>(`dialog [role="alert"] + button`).click()
    await flush_timers()
    expect(titles()).toEqual([`First`, `Second`, `Third`])
    expect(document.querySelector(`[role="alert"]`)).toBeNull()
  })

  test(`paginates section results and navigates with current URL settings`, async () => {
    const navigate = vi.fn()
    const search = vi.fn(async () => ({
      results: [
        {
          id: `phase-diagram`,
          data: async () => ({
            url: `/phase-diagram.html`,
            plain_excerpt: `Binary phase diagram`,
            meta: { title: `Phase diagrams` },
            sub_results: [
              {
                title: `Overview`,
                url: `/phase-diagram.html#overview`,
                plain_excerpt: `General phase diagram`,
              },
              {
                title: `Temperature composition`,
                url: `/phase-diagram.html#temperature-composition`,
                plain_excerpt: `Interactive &lt;temperature&gt; composition diagram`,
              },
            ],
          }),
        },
      ],
    }))
    const props = mount_page_search({
      batch_size: 0.5,
      navigate,
      strip_html_suffix: true,
      transform_url: (url) => `/docs${url}`,
      load_pagefind: async () => ({ search }),
      search_text: ``,
      matching_options: [],
      active_index: null,
      active_option: null,
      outer_div: null,
    })

    await search_pagefind(`binary`)

    expect(search).toHaveBeenCalledExactlyOnceWith(`binary`)
    expect(props.search_text).toBe(`binary`)
    expect(props.matching_options).toHaveLength(1)
    expect(props.active_option).toBe(props.matching_options?.[0])
    expect(props.active_index).toBe(0)
    expect(props.outer_div).toBe(doc_query(`dialog .option-list`))
    expect(document.querySelectorAll(`li[role='option']`)).toHaveLength(1)
    doc_query<HTMLUListElement>(`ul.options`).dispatchEvent(new Event(`scroll`))
    await flush_timers()
    expect(search).toHaveBeenCalledOnce()
    const options = document.querySelectorAll<HTMLLIElement>(`li[role='option']`)
    expect(Array.from(options, (option) => option.textContent?.trim())).toEqual([
      `Phase diagrams › Overview General phase diagram`,
      `Phase diagrams › Temperature composition Interactive <temperature> composition diagram`,
    ])

    await click(options[1])

    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      `/docs/phase-diagram#temperature-composition`,
      {
        query: `binary`,
        label: `Phase diagrams › Temperature composition`,
        description: `Interactive <temperature> composition diagram`,
      },
    )
    expect(props.open).toBe(false)
  })

  test(`isolates concurrent queries that normalize to the same text`, async () => {
    type Response = ReturnType<typeof make_pagefind_response>
    const [stale, fresh] = [
      Promise.withResolvers<Response>(),
      Promise.withResolvers<Response>(),
    ]
    const search = vi
      .fn()
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(fresh.promise)
    mount_page_search({ load_pagefind: async () => ({ search }) })

    await search_pagefind(`alpha`)
    await search_pagefind(` alpha `)
    expect(search).toHaveBeenCalledTimes(2)

    fresh.resolve(make_pagefind_response(`Fresh`))
    await flush_timers()
    expect(doc_query(`.cmd-label`).childNodes[0]?.textContent?.trim()).toBe(`Fresh`)

    stale.resolve(make_pagefind_response(`Stale`))
    await tick()

    expect(doc_query(`.cmd-label`).childNodes[0]?.textContent?.trim()).toBe(`Fresh`)
  })

  test.each([`load`, `search`, `result`] as const)(
    `keeps local matches while Pagefind %s is pending, fails, and retries`,
    async (failure) => {
      const request = Promise.withResolvers<never>()
      const response = make_pagefind_response(`Fresh`)
      const result_data = vi.fn(response.results[0].data)
      response.results[0].data = result_data
      const search = vi.fn(async () => response)
      const load_pagefind = vi.fn().mockResolvedValue({ search })
      const failing_call = { load: load_pagefind, search, result: result_data }[failure]
      failing_call.mockReturnValueOnce(request.promise)
      mount_page_search({
        fallback_actions: make_actions(`Fallback`, `Other`),
        load_pagefind,
      })

      await search_pagefind(`fallback`)
      expect(option_labels()).toEqual([`Fallback`])
      expect(load_pagefind).toHaveBeenCalledOnce()
      expect(document.querySelector(`[role="alert"]`)).toBeNull()
      request.reject(new Error(`Unavailable`))
      await flush_timers()
      expect(option_labels()).toEqual([`Fallback`])
      expect(doc_query(`[role="alert"]`).textContent).toContain(`Could not load options`)
      doc_query<HTMLButtonElement>(`dialog [role="alert"] + button`).click()
      await flush_timers()
      expect(menu_input().value).toBe(`fallback`)
      expect(document.querySelector(`[role="alert"]`)).toBeNull()
      expect(load_pagefind).toHaveBeenCalledTimes(failure === `result` ? 1 : 2)
      expect(option_labels().join(` `)).toContain(`Fresh`)
    },
  )

  test.each([
    [undefined, undefined, `/fresh.html`],
    [true, undefined, `/fresh`],
    [false, (url: string) => `/docs${url}`, `/docs/fresh.html`],
  ])(
    `strip_html_suffix=%s with transform_url=%s navigates to %s`,
    async (strip_html_suffix, transform_url, expected_url) => {
      const navigate = vi.fn()
      const search = vi.fn(async () => make_pagefind_response(`Fresh`))
      mount_page_search({
        navigate,
        strip_html_suffix,
        transform_url,
        load_pagefind: async () => ({ search }),
      })
      await search_pagefind(`fresh`)
      await click(doc_query<HTMLLIElement>(`li[role='option']`))
      expect(navigate).toHaveBeenCalledExactlyOnceWith(
        expected_url,
        expect.objectContaining({ query: `fresh`, label: `Fresh` }),
      )
    },
  )

  // site-search defaults sit over CommandMenu's, and an override replaces only its own key
  test.each([
    [
      undefined,
      [`Site search`, `Site search`, `Search every page...`, `No matching pages`],
    ],
    [
      { menu: `Suche`, no_matches: `Keine Seiten` },
      [`Suche`, `Site search`, `Search every page...`, `Keine Seiten`],
    ],
  ])(`labels=%j names the dialog and input`, async (labels, expected) => {
    const search = async () => ({ results: [] })
    mount_page_search({ labels, load_pagefind: async () => ({ search }) })
    await search_pagefind(`zzz`)
    const input = menu_input()
    expect([
      doc_query(`dialog`).getAttribute(`aria-label`),
      input.getAttribute(`aria-label`),
      input.placeholder,
      doc_query(`dialog li.user-msg`).textContent?.trim(),
    ]).toEqual(expected)
  })

  // PageSearch forwards the callbacks to its CommandMenu, which alone tracks open
  test(`forwards on_open and on_close, each change reported once`, async () => {
    const { reports, on_open, on_close } = track_reports()
    mount_page_search({
      load_pagefind: async () => ({ search: vi.fn() }),
      on_open,
      on_close,
    })
    await tick()
    expect(reports).toEqual([])

    press_key(menu_input(), `Escape`)
    await tick()
    press_key(globalThis, `k`, { metaKey: true })
    await tick()
    expect(reports).toEqual([
      [`close`, `escape`],
      [`open`, `shortcut`],
    ])
  })

  test(`without load_pagefind imports the default index path and keeps fallbacks`, async ({
    onTestFinished,
  }) => {
    const search = vi.fn(async () => make_pagefind_response(`Fresh`))
    vi.doMock(`/pagefind/pagefind.js`, () => ({ search }))
    onTestFinished(() => vi.doUnmock(`/pagefind/pagefind.js`))
    mount_page_search({ fallback_actions: [leaf(`Docs home`)] })
    await search_pagefind(`docs`)
    await vi.waitFor(async () => {
      await flush_timers()
      expect(option_labels()).toEqual([`Docs home`, `Fresh Fresh content`])
    })
    expect(search).toHaveBeenCalledExactlyOnceWith(`docs`)
    expect(document.querySelector(`[role="alert"]`)).toBeNull()
  })

  test(`keeps the loader stable while using current callback props`, async () => {
    const [first_navigate, second_navigate] = [vi.fn(), vi.fn()]
    const on_execute = vi.fn<OnExecute>()
    const search = vi.fn(async () => make_pagefind_response(`Fresh`))
    const props = mount_page_search({
      load_pagefind: async () => ({ search }),
      navigate: first_navigate,
      on_execute,
      strip_html_suffix: false,
      transform_url: (url: string) => `/old${url}`,
    })

    await search_pagefind(`fresh`)
    props.navigate = second_navigate
    props.strip_html_suffix = true
    props.transform_url = (url: string) => `/new${url}`
    await tick()

    expect(search).toHaveBeenCalledOnce()
    doc_query<HTMLLIElement>(`li[role='option']`).click()
    expect(on_execute.mock.calls[0][0].action.id).toBe(`pagefind:Fresh:0:/fresh.html`)
    expect(first_navigate).not.toHaveBeenCalled()
    expect(second_navigate).toHaveBeenCalledExactlyOnceWith(`/new/fresh`, {
      query: `fresh`,
      label: `Fresh`,
      description: `Fresh content`,
    })
  })

  test(`switching indexes retires an in-flight result and reloads the current query`, async () => {
    const stale_response =
      Promise.withResolvers<ReturnType<typeof make_pagefind_response>>()
    const fresh_search = vi.fn(async () => make_pagefind_response(`Fresh`))
    const props = mount_page_search({
      pagefind_key: `stale`,
      load_pagefind: async () => ({ search: () => stale_response.promise }),
    })

    await search_pagefind(`same query`)
    props.pagefind_key = `fresh`
    props.load_pagefind = async () => ({ search: fresh_search })
    await tick()
    await flush_timers()

    expect(fresh_search).toHaveBeenCalledExactlyOnceWith(`same query`)
    expect(doc_query(`.cmd-label`).textContent).toContain(`Fresh`)

    stale_response.resolve(make_pagefind_response(`Stale`))
    await tick()
    expect(doc_query(`.cmd-label`).textContent).toContain(`Fresh`)
  })

  test.each([
    [`pagefind_key is unchanged`, `alpha`, `Alpha`, 0],
    [`pagefind_key changes`, `beta`, `Beta`, 1],
  ])(
    `swapping load_pagefind reuses the cached index unless %s`,
    async (_scenario, next_key, expected_label, expected_beta_loads) => {
      const load_alpha = vi.fn(async () => ({
        search: async () => make_pagefind_response(`Alpha`),
      }))
      const load_beta = vi.fn(async () => ({
        search: async () => make_pagefind_response(`Beta`),
      }))
      const props = mount_page_search({
        pagefind_key: `alpha`,
        load_pagefind: load_alpha,
      })

      await search_pagefind(`first`)
      expect(doc_query(`.cmd-label`).textContent).toContain(`Alpha`)

      props.load_pagefind = load_beta
      props.pagefind_key = next_key
      await search_pagefind(`second`)

      expect(doc_query(`.cmd-label`).textContent).toContain(expected_label)
      expect(load_alpha).toHaveBeenCalledOnce()
      expect(load_beta).toHaveBeenCalledTimes(expected_beta_loads)
    },
  )

  test(`keeps matching fallback actions locally when the index has no matches`, async () => {
    const fallback_actions = [
      [`API reference`, `All exported props`, `Docs`, `Library`, `schema`],
      [`Styling guide`, `CSS custom properties`, `Guide`, `Visual`, `theme`],
    ].map(([label, description, badge, metadata, keyword]) =>
      leaf(label, { description, badge, metadata, keywords: [keyword] }),
    )
    const load_pagefind = vi.fn(async () => ({ search: async () => ({ results: [] }) }))
    mount_page_search({ fallback_actions, load_pagefind })

    await vi.runAllTimersAsync()
    expect(document.querySelectorAll(`li[role='option']`)).toHaveLength(2)
    expect(load_pagefind).not.toHaveBeenCalled()

    await search_pagefind(`css theme visual guide`)

    expect(option_labels()).toEqual([expect.stringContaining(`Styling guide`)])
    expect(load_pagefind).toHaveBeenCalledTimes(1)

    await search_pagefind(`api schema library docs`)

    expect(load_pagefind).toHaveBeenCalledTimes(1)
    doc_query<HTMLLIElement>(`li[role='option']`).click()
    expect(fallback_actions[0].action).toHaveBeenCalledExactlyOnceWith(`API reference`)
    expect(fallback_actions[1].action).not.toHaveBeenCalled()
  })
})

test.each([
  [`ctrl+shift+s`, [`Ctrl`, `⇧`, `S`]],
  [`meta+enter`, [`⌘`, `↵`]],
  [`ctrl++`, [`Ctrl`, `+`]], // '+' is both the separator and the key
  [`ctrl+tab`, [`Ctrl`, `Tab`]], // segment without a symbol is title-cased
])(`renders shortcut %s as %j`, async (shortcut, expected_parts) => {
  mount_menu({ actions: [leaf(`zoom in`, { shortcut })] })

  expect(shortcut_kbd_parts()).toEqual(expected_parts)
})

test.each([
  [`fires when closed`, {}, true],
  [`disabled via prop`, { global_shortcuts: false }, false],
  [`inactive while open`, { open: true }, false],
  [`ignores wrong modifiers`, { shift: false }, false],
] as const)(`global action shortcuts: %s`, async (_desc, overrides, fires) => {
  const { open, global_shortcuts, shift } = {
    open: false,
    global_shortcuts: true,
    shift: true,
    ...overrides,
  }
  const shortcut = `ctrl+shift+s`
  // a disabled action bound to the same keys never shadows the enabled one
  const disabled_save = leaf(`disabled save`, { shortcut, disabled: true })
  const calls: unknown[] = []
  const save = leaf(`save`, { shortcut, action: (label) => calls.push(label) })
  const on_execute = (detail: unknown) => calls.push(detail)
  mount_menu({ actions: [disabled_save, save], open, global_shortcuts, on_execute })

  press_key(globalThis, `s`, { ctrlKey: true, shiftKey: shift })
  await tick()

  expect(calls).toEqual(fires ? [`save`, { action: save }] : [])
  expect(disabled_save.action).not.toHaveBeenCalled()
})

test(`global shortcuts ignore events consumed by editable controls`, () => {
  const save = leaf(`save`, { shortcut: `ctrl+shift+s` })
  mount_menu({ open: false, actions: [save] })
  const textarea = create_element(`textarea`)
  textarea.addEventListener(`keydown`, (event) => event.preventDefault())

  press_key(textarea, `s`, { ctrlKey: true, shiftKey: true })

  expect(save.action).not.toHaveBeenCalled()
})

// Shift counts as typing, not a chord, so neither may run or steal a keystroke inside an
// editable target. The plain div keeps the guard honest: suppressing them everywhere
// would otherwise pass too.
test.each([`n`, `shift+n`])(
  `global shortcut %s fires only outside editable targets`,
  (shortcut) => {
    const action = vi.fn()
    mount_menu({ open: false, actions: [leaf(`new note`, { action, shortcut })] })
    const press = (tag: string) =>
      press_key(create_element(tag), `n`, { shiftKey: shortcut.startsWith(`shift`) })
        .defaultPrevented

    expect(press(`textarea`)).toBe(false)
    expect(action).not.toHaveBeenCalled()

    expect(press(`div`)).toBe(true)
    expect(action).toHaveBeenCalledExactlyOnceWith(`new note`)
  },
)

test(`recent_actions_key ranks, persists, and reloads recently triggered actions`, async () => {
  const [storage_key, next_storage_key] = [`test-cmd-recents`, `test-cmd-recents-next`]
  localStorage.setItem(next_storage_key, JSON.stringify([`b`]))
  // ids, not labels, are what gets stored
  const actions = [`alpha`, `beta`, `gamma`].map((label) => leaf(label[0], { label }))
  const props = mount_menu({ actions, recent_actions_key: storage_key })

  // no recents yet: original order
  expect(option_labels()).toEqual([`alpha`, `beta`, `gamma`])

  press_key(option_row(`gamma`), `Enter`)
  await tick()

  expect(actions[2].action).toHaveBeenCalledExactlyOnceWith(`gamma`)
  expect(props.open).toBe(false)
  expect(stored_recents(storage_key)).toEqual([`g`])

  // reopen: gamma now ranks first, rest keep original order
  props.open = true
  await tick()
  expect(option_labels()).toEqual([`gamma`, `alpha`, `beta`])

  props.recent_actions_key = next_storage_key
  await tick()
  expect(option_labels()).toEqual([`beta`, `alpha`, `gamma`])
})

// pre-existing recents-storage contents -> dropdown order on initial open
test.each([
  [`valid recents rank first`, `["beta","gamma"]`, [`beta`, `gamma`, `alpha`], undefined],
  [`max_recent limits stored recents`, `["beta","gamma"]`, [`beta`, `alpha`, `gamma`], 1],
  // stale persisted ids must not occupy low ranks, else a real recent (rank 4 here)
  // sorts after non-recents (default rank 3)
  [
    `stale ids are ignored so real recents still rank first`,
    JSON.stringify([`removed-1`, `removed-2`, `removed-3`, `removed-4`, `gamma`]),
    [`gamma`, `alpha`, `beta`],
    undefined,
  ],
  [`invalid JSON is ignored`, `not json{{{`, [`alpha`, `beta`, `gamma`], undefined],
  [`non-string entries are ignored`, `[1,2,3]`, [`alpha`, `beta`, `gamma`], undefined],
])(
  `recents storage on initial open: %s`,
  async (_desc, stored, expected_order, max_recent) => {
    const storage_key = `test-cmd-stored-recents`
    localStorage.setItem(storage_key, stored)
    mount_menu({
      actions: make_actions(`alpha`, `beta`, `gamma`),
      recent_actions_key: storage_key,
      max_recent,
    })

    expect(option_labels()).toEqual(expected_order)
  },
)

// a global shortcut press while closed must persist the action to recents (that it fires
// is covered by `global action shortcuts: fires when closed`)
test.each([
  [undefined, [`second`, `first`]],
  [1, [`second`]],
])(
  `global shortcuts persist recents, latest first, with max_recent=%s`,
  async (max_recent, expected) => {
    const actions = [
      leaf(`first`, { shortcut: `ctrl+shift+1` }),
      leaf(`second`, { shortcut: `ctrl+shift+2` }),
    ]
    mount_menu({
      open: false,
      actions,
      recent_actions_key: `test-cmd-recents`,
      max_recent,
    })

    for (const key of [`1`, `2`]) press_ctrl_shift(key)
    await tick()

    expect(stored_recents(`test-cmd-recents`)).toEqual(expected)
  },
)

// Another modal owns the keyboard: the trigger and bare action shortcuts stay inert and leave
// the key unprevented for it
test.each([
  [`the trigger chord`, `k`, { ctrlKey: true }],
  [`a bare action shortcut`, `n`, {}],
])(`%s does nothing behind a foreign modal dialog`, async (_desc, key, init) => {
  const action = vi.fn()
  const props = mount_menu({
    open: false,
    actions: [leaf(`new`, { action, shortcut: `n` })],
  })
  stub_modal_dialog()

  const event = press_key(document.body, key, init)
  await tick()

  expect(event.defaultPrevented).toBe(false)
  expect(props.open).toBe(false)
  expect(action).not.toHaveBeenCalled()
})

test(`the open menu's own modal dialog does not block its close keys`, async () => {
  const props = mount_menu({ close_keys: [`Escape`, `ctrl+j`] })
  stub_modal_dialog(dialog_el())

  const event = press_key(globalThis, `j`, { ctrlKey: true })
  await tick()

  expect([event.defaultPrevented, props.open]).toEqual([true, false])
})

// === Nested pages ===
// option labels without shortcut keys and the page screen-reader cue
const entry_labels = () =>
  Array.from(document.querySelectorAll(`li[role='option']`), (li) => {
    const row = li.cloneNode(true) as HTMLElement
    for (const extra of row.querySelectorAll(`.cmd-meta, .sr-only`)) extra.remove()
    return row.textContent?.trim()
  })
const open_entry = (label: string) => click(option_row(label))
const crumbs = (nav_label = `Command pages`) =>
  Array.from(
    document.querySelectorAll(`nav[aria-label='${nav_label}'] li > *`),
    (crumb) => `${crumb.tagName.toLowerCase()}:${crumb.textContent?.trim()}`,
  )

// the page cue and breadcrumb text come from labels; the chevrons are CSS (--cmd-page-arrow,
// --cmd-crumb-separator), so no row or crumb holds a hard-coded glyph
test.each([
  [`default rows`, undefined, {}],
  [
    `a custom option snippet and labels`,
    createRawSnippet<[{ option: CmdEntry }]>((args) => ({
      render: () => `<b>${args().option.label}</b>`,
    })),
    { pages: `Trail`, root: `Home`, opens_page: `submenu` },
  ],
])(
  `a page opens its children with breadcrumb and page cue (%s)`,
  async (_desc, option, labels) => {
    const { pages, root, opens_page } = { ...COMMAND_MENU_LABELS, ...labels }
    const on_execute = vi.fn<OnExecute>()
    const props = mount_menu({ actions: nested_actions(), option, labels, on_execute })
    const page_row = option_row(`Theme`)
    expect(page_row.querySelector(`.cmd-page .sr-only`)?.textContent).toBe(opens_page)
    expect(page_row.textContent).not.toContain(`›`)
    expect(option_row(`top`).querySelector(`.cmd-page, .sr-only`)).toBeNull()
    if (option) expect(page_row.querySelector(`b`)?.textContent).toBe(`Theme`)

    await open_entry(`Theme`)
    expect(entry_labels()).toEqual([`light`, `dark`, `Accent`])
    expect(crumbs(pages)).toEqual([`button:${root}`, `span:Theme`])
    expect(doc_query(`[aria-current='page']`).textContent).toBe(`Theme`)
    expect(document.activeElement).toBe(menu_input())
    expect(on_execute).not.toHaveBeenCalled() // opening a page is navigation

    await open_entry(`light`)
    const light = (props.actions[1] as { children: CmdAction[] }).children[0]
    expect(on_execute).toHaveBeenCalledOnce()
    expect(on_execute.mock.lastCall?.[0].action).toBe(light)
  },
)

// Backspace goes back only from an empty query and not on autorepeat
test.each([
  [`an empty query goes back`, ``, false, [`top`, `Theme`]],
  [`a query only loses a character`, `lig`, false, [`light`]],
  [`autorepeat stays on the page`, ``, true, [`light`, `dark`, `Accent`]],
])(`Backspace on a page: %s`, async (_desc, query, repeat, expected) => {
  mount_menu({ actions: nested_actions() })
  await open_entry(`Theme`)
  if (query) await type_search(query)

  const event = press_key(menu_input(), `Backspace`, { repeat })
  await tick()

  expect(event.defaultPrevented).toBe(!query)
  expect(entry_labels()).toEqual(expected)
})

test(`breadcrumbs jump between levels, and closing resets to the top`, async () => {
  const props = mount_menu({ actions: nested_actions() })
  await open_entry(`Theme`)
  await open_entry(`Accent`)
  expect(crumbs()).toEqual([`button:All commands`, `button:Theme`, `span:Accent`])
  expect(entry_labels()).toEqual([`blue`, `red`])

  // a focused crumb unmounts once activated, so focus has to go back to the input
  const crumb_button = (selector: string) => {
    const button = doc_query<HTMLButtonElement>(
      `nav[aria-label='Command pages'] ${selector}`,
    )
    button.focus()
    return button
  }
  await click(crumb_button(`li:nth-child(2) button`))
  expect(entry_labels()).toEqual([`light`, `dark`, `Accent`])
  expect(document.activeElement).toBe(menu_input())
  await click(crumb_button(`button`))
  expect(document.activeElement).toBe(menu_input())
  expect(entry_labels()).toEqual([`top`, `Theme`])
  expect(document.querySelector(`nav[aria-label='Command pages']`)).toBeNull()

  await open_entry(`Theme`)
  press_key(menu_input(), `Escape`)
  await tick()
  expect(props.open).toBe(false)
  props.open = true
  await tick()
  expect(entry_labels()).toEqual([`top`, `Theme`])
})

// Pages resolve by id against the live actions: a replaced prop updates the open page and
// its breadcrumb, and a removed page (or one turned into a leaf) falls back to its ancestor
// for good: restoring the original actions then leaves the menu where it is
test.each([
  [
    `replaced children and label`,
    { id: `files`, label: `Renamed`, children: [leaf(`a`), leaf(`b`)] },
    [`a`, `b`],
    [`button:All commands`, `span:Renamed`],
    [`a`],
  ],
  [`a removed page`, null, [`top`, `a`], [], [`top`, `Files`]],
  [`a page turned into a leaf`, leaf(`files`), [`top`, `files`], [], [`top`, `Files`]],
])(
  `an open page follows its actions: %s`,
  async (_desc, next_page, rows, trail, restored_rows) => {
    const original = [leaf(`top`), { id: `files`, label: `Files`, children: [leaf(`a`)] }]
    const props = mount_menu({ actions: original })
    await open_entry(`Files`)
    expect(crumbs()).toEqual([`button:All commands`, `span:Files`])

    props.actions = [leaf(`top`), next_page ?? leaf(`a`)]
    await tick()

    expect(entry_labels()).toEqual(rows)
    expect(crumbs()).toEqual(trail)

    props.actions = original
    await tick()
    expect(entry_labels()).toEqual(restored_rows)
  },
)

// global shortcuts reach nested leaves; a page's shortcut opens the menu on that page, and
// nothing under a disabled page fires
test.each([
  [`a nested leaf runs while closed`, false, `d`, `dark`, null],
  [
    `a page shortcut opens the menu on that page`,
    false,
    `t`,
    null,
    [`light`, `dark`, `Accent`],
  ],
  [`a disabled page silences its subtree`, true, `d`, null, null],
])(`global shortcuts: %s`, async (_desc, disabled, key, ran, page) => {
  const actions = nested_actions()
  Object.assign(actions[1], { disabled })
  const on_execute = vi.fn<OnExecute>()
  const props = mount_menu({ open: false, actions, on_execute })

  press_ctrl_shift(key)
  await tick()

  const dark = (props.actions[1] as { children: CmdAction[] }).children[1]
  expect(dark.action).toHaveBeenCalledTimes(ran ? 1 : 0)
  if (ran) expect(on_execute.mock.calls[0][0].action).toBe(dark)
  expect(props.open).toBe(page !== null)
  if (page) expect(entry_labels()).toEqual(page)
})

test(`a leaf's own children field is data, not a page`, async () => {
  const with_children = leaf(`with children`, { children: [`not`, `a page`] })
  mount_menu({ actions: [with_children] })
  await open_entry(`with children`)
  expect(with_children.action).toHaveBeenCalledExactlyOnceWith(`with children`)
})

// Remote root results share the static IDs' namespace, nested pages included
test.each([
  [`colliding with a static ID`, [leaf(`top`)], `Duplicate command action id: top`],
  [
    `duplicated inside a nested array`,
    [{ id: `inner`, label: `Inner`, children: [leaf(`twice`), leaf(`twice`)] }],
    `Duplicate command action id: twice`,
  ],
])(`a remote page with a child %s fails the load`, async (_desc, children, message) => {
  vi.useFakeTimers()
  const error = vi.spyOn(console, `error`).mockImplementation(() => {})
  const page = { id: `page`, label: `Page`, children }
  const props = mount_menu({
    load_error: null,
    actions: [leaf(`top`)],
    load_options: {
      fetch: async () => ({ options: [page], has_more: false }),
      debounce_ms: 0,
    },
  })
  await flush_timers()
  expect(error).toHaveBeenCalledWith(
    `OptionList: load_options error:`,
    expect.objectContaining({ message }),
  )
  expect(props.load_error?.message).toBe(message)
})

// a page from remote results resolves against the latest batch, which no refetch replaces
// while the page is open
test(`a remote page opens and runs its leaves`, async () => {
  vi.useFakeTimers()
  const remote_leaf = leaf(`remote leaf`)
  const fetch = vi.fn(async () => ({
    options: [{ id: `remote`, label: `Remote`, children: [remote_leaf] }],
    has_more: false,
  }))
  mount_menu({ actions: [leaf(`top`)], load_options: { fetch, debounce_ms: 0 } })
  await flush_timers()
  expect(entry_labels()).toEqual([`top`, `Remote`])
  await open_entry(`Remote`)
  await flush_timers()
  expect(entry_labels()).toEqual([`remote leaf`])
  expect(crumbs()).toEqual([`button:All commands`, `span:Remote`])
  await open_entry(`remote leaf`)
  expect(remote_leaf.action).toHaveBeenCalledOnce()
})
