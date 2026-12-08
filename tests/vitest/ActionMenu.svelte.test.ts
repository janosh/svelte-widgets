import { ActionMenu } from '#lib'
import type { CmdAction, CmdSection } from '#lib/types.ts'
import type { ComponentProps } from 'svelte'
import { createRawSnippet, flushSync, tick } from 'svelte'
import { describe, expect, test, vi } from 'vite-plus/test'
import {
  active_in,
  click,
  create_element,
  doc_query,
  escape_key,
  mock_rect,
  next_task,
  pointer_event,
  press_key,
  render,
  stub_props,
  raw_snippet,
  tree_query,
  tree_target,
} from './index'
import TestActionMenu from './TestActionMenu.svelte'

describe(`ActionMenu`, () => {
  type ActionMenuProps = ComponentProps<typeof ActionMenu>
  type ContextProps = Extract<ActionMenuProps, { trigger?: string }>
  type MenuProps = Partial<Omit<ContextProps, `actions`>>
  type MenuEntries = ActionMenuProps[`actions`][number][]
  const make_actions = (): CmdAction[] => [
    { id: `Copy`, label: `Copy`, action: vi.fn(), shortcut: `mod+c` },
    { id: `Delete`, label: `Delete`, action: vi.fn(), disabled: true },
  ]
  // Returns the reactive props so a test can drive `at` the way a consumer would.
  // render unmounts at test end: svelte:body listeners outlive innerHTML = '', so old menus
  // would keep answering
  const mount_menu = (actions: MenuEntries, extra: MenuProps = {}) => {
    const props: MenuProps & { actions: MenuEntries } = $state({ actions, ...extra })
    render(ActionMenu, props)
    return props
  }
  const right_click = (target: EventTarget, clientX = 120, clientY = 240) => {
    const event = pointer_event(`contextmenu`, clientX, clientY, { cancelable: true })
    target.dispatchEvent(event)
    return event
  }
  const flush_context_open = async () => {
    await next_task()
    await tick()
  }
  // opens a menu by right-clicking the page, returning the contextmenu event
  const open_menu = async (
    actions: MenuEntries = make_actions(),
    extra: MenuProps = {},
  ) => {
    mount_menu(actions, extra)
    const event = right_click(document.body)
    await flush_context_open()
    return event
  }
  const region = raw_snippet(`<div data-testid="region">region</div>`)
  const menu = () => document.querySelector(`menu[role="menu"]`)
  // `role^=` catches both the plain menuitem and the menuitemradio a section renders
  const items = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>(`[role^=menuitem]`))
  const press = (key: string) => press_key(document.activeElement ?? document.body, key)

  test(`a right-click opens the menu at the pointer, replacing the native one`, async () => {
    const ontoggle = vi.fn()
    mount_menu(make_actions(), {
      class: `consumer-class`,
      id: `consumer-menu`,
      tabindex: 0,
      ontoggle,
    })
    expect(menu()).toBeNull()

    const event = right_click(document.body)
    await flush_context_open()

    expect(event.defaultPrevented).toBe(true)
    expect(items().map((item) => item.textContent?.trim())).toEqual([
      expect.stringMatching(/^Copy/u),
      `Delete`,
    ])
    // float anchored the menu on the pointer rather than on any element
    const surface = doc_query(`menu[role="menu"]`)
    expect(surface.getAttribute(`popover`)).toBe(`auto`)
    const { position, left, top } = surface.style
    expect([position, left, top]).toEqual([`fixed`, `120px`, `240px`])
    expect([surface.id, surface.getAttribute(`aria-label`), surface.tabIndex]).toEqual([
      `consumer-menu`,
      `Actions`,
      0, // a consumer tabindex wins over the default -1
    ])
    // .action-menu comes after {...rest}, so a consumer class adds instead of replacing
    expect(surface.classList.contains(`action-menu`)).toBe(true)
    expect(surface.classList.contains(`consumer-class`)).toBe(true)
    expect(ontoggle).toHaveBeenCalledWith(expect.objectContaining({ newState: `open` }))
    surface.hidePopover()
    await tick()
    expect(menu()).toBeNull()
    expect(ontoggle).toHaveBeenCalledWith(expect.objectContaining({ newState: `closed` }))
  })

  // labels.menu names the menu unless the consumer names it with aria-label(ledby)
  test.each([
    [{ labels: { menu: `Aktionen` } }, `Aktionen`],
    [{ labels: { menu: `Aktionen` }, 'aria-label': `Row actions` }, `Row actions`],
    [{ labels: { menu: `Aktionen` }, 'aria-labelledby': `heading` }, null],
  ])(`%j names the menu %j`, async (extra, expected) => {
    await open_menu(make_actions(), extra)
    expect(doc_query(`menu[role="menu"]`).getAttribute(`aria-label`)).toBe(expected)
  })

  // with a region, svelte:body's handler is dropped: the page keeps its native menu
  test(`a children region scopes the right-click to itself`, async () => {
    mount_menu(make_actions(), { children: region })

    const outside = right_click(document.body)
    await tick()
    expect(menu()).toBeNull()
    expect(outside.defaultPrevented).toBe(false)

    right_click(doc_query(`[data-testid="region"]`))
    await flush_context_open()
    expect(menu()).not.toBeNull()
  })

  // for consumers that must record which target was right-clicked and drive `at` themselves
  test.each([
    [`no region`, {}, () => document.body],
    [`a region`, { children: region }, () => doc_query(`[data-testid="region"]`)],
  ] as const)(`trigger="none" installs no handler (%s)`, async (_desc, extra, target) => {
    const props = mount_menu(make_actions(), { ...extra, trigger: `none` })

    const event = right_click(target())
    await tick()
    expect(menu()).toBeNull()
    expect(event.defaultPrevented).toBe(false) // the browser's own menu survives

    props.at = { x: 30, y: 60 } // `at` alone still opens it
    await tick()
    const { left, top } = doc_query(`menu[role="menu"]`).style
    expect([left, top]).toEqual([`30px`, `60px`])
  })

  test.each([
    [`Macintosh; Intel Mac OS X 10_15`, [`⌘`, `C`]],
    [`X11; Linux x86_64`, [`Ctrl`, `C`]],
  ])(`renders mod as the platform's key (%s)`, async (user_agent, expected) => {
    stub_props(globalThis.navigator, { userAgent: user_agent })
    await open_menu()

    expect([...items()[0].querySelectorAll(`kbd`)].map((key) => key.textContent)).toEqual(
      expected,
    )
  })

  // in a widget's shadow root document.activeElement is the host: the menu must remember
  // and hand back the field that had focus inside it
  test.each([`open`, `closed`] as const)(
    `a context menu in a %s shadow root restores focus inside it`,
    async (mode) => {
      const target = tree_target(mode)
      const field = document.createElement(`input`)
      target.append(field)
      render(ActionMenu, { actions: make_actions(), children: region }, target)
      field.focus()
      right_click(tree_query(target, `[data-testid="region"]`))
      await flush_context_open()
      const item = tree_query<HTMLButtonElement>(target, `[role^=menuitem]`)
      expect(active_in(target)).toBe(item)
      await click(item)
      expect(active_in(target)).toBe(field)
      // Tab leaves while focus is still on an item, not yet dropped by the unmount
      right_click(tree_query(target, `[data-testid="region"]`))
      await flush_context_open()
      press_key(tree_query(target, `[role^=menuitem]`), `Tab`)
      await tick()
      expect(active_in(target)).toBe(field)
    },
  )

  test(`a trigger snippet toggles an anchored dropdown and restores focus`, async () => {
    const props = $state({ actions: make_actions(), open: false, match_width: true })
    render(TestActionMenu, props)
    const anchor = doc_query(`[data-testid="action-menu-anchor"]`)
    const trigger = doc_query<HTMLButtonElement>(`[data-testid="action-menu-trigger"]`)
    mock_rect(anchor, { left: 40, top: 60, width: 80, height: 20 })

    expect(trigger.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(trigger.getAttribute(`aria-controls`)).toBeNull()
    trigger.dispatchEvent(outside_press())
    await click(trigger)

    const surface = doc_query<HTMLMenuElement>(`menu[role="menu"]`)
    expect(props.open).toBe(true)
    expect(trigger.getAttribute(`aria-expanded`)).toBe(`true`)
    expect(trigger.getAttribute(`aria-controls`)).toBe(surface.id)
    expect([
      surface.style.left,
      surface.style.top,
      surface.style.width,
      surface.style.minWidth,
      surface.style.boxSizing,
    ]).toEqual([`40px`, `84px`, `80px`, `80px`, `border-box`])
    expect(document.activeElement).toBe(items()[0])

    await click(items()[0])
    expect(props.open).toBe(false)
    expect(menu()).toBeNull()
    expect(trigger.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(document.activeElement).toBe(trigger)
  })

  // clicking menu chrome takes focus out of the list, where every key used to enter at
  // the first item regardless of which end it pointed at
  test.each([
    [`End`, 2],
    [`ArrowUp`, 2],
    [`Home`, 0],
    [`ArrowDown`, 0],
  ] as const)(
    `%s enters the list at the right end when focus sits outside it`,
    async (key, expected_idx) => {
      await open_menu(
        [`One`, `Two`, `Three`].map((label) => ({ id: label, label, action: vi.fn() })),
      )
      const menu_el = doc_query(`menu[role="menu"]`)
      ;(document.activeElement as HTMLElement | null)?.blur()

      press_key(menu_el, key)
      await tick()

      expect(document.activeElement).toBe(items()[expected_idx])
    },
  )

  test(`choosing an action runs it and closes, disabled ones do neither`, async () => {
    const actions = make_actions()
    const on_execute = vi.fn()
    await open_menu(actions, { on_execute })

    await click(items()[1]) // disabled
    expect(actions[1].action).not.toHaveBeenCalled()
    expect(on_execute).not.toHaveBeenCalled()
    expect(menu()).not.toBeNull()

    await click(items()[0])
    expect(actions[0].action).toHaveBeenCalledWith(`Copy`)
    expect(on_execute).toHaveBeenCalledWith({ action: actions[0], section: undefined })
    expect(menu()).toBeNull()
  })

  // custom dismissal can opt into press timing or leave Escape to the page; native
  // light-dismiss is covered in Playwright rather than emulated in happy-dom
  const outside_press = () => new PointerEvent(`pointerdown`, { bubbles: true })
  const secondary_press = () =>
    new PointerEvent(`pointerdown`, { bubbles: true, button: 2 })
  const outside_click = () => new MouseEvent(`click`, { bubbles: true })
  const release: MenuProps = { dismiss: { dismiss_on: `release`, escape: false } }
  test.each([
    [`escape: false leaves Escape to the page`, release, escape_key, false],
    [`dismiss_on: release ignores the press`, release, outside_press, false],
    [`dismiss_on: release waits for the click`, release, outside_click, true],
    // Chromium 156+ no longer light-dismisses auto popovers on non-primary buttons
    [`native dismiss closes on a secondary press outside`, {}, secondary_press, true],
    [`native dismiss leaves primary presses to the browser`, {}, outside_press, false],
  ] as const)(`%s`, async (_desc, extra, make_event, closes) => {
    await open_menu(make_actions(), extra)
    expect(menu()).not.toBeNull()
    doc_query(`menu`).dispatchEvent(secondary_press()) // presses inside never dismiss
    await tick()
    expect(menu()).not.toBeNull()

    document.body.dispatchEvent(make_event())
    await tick()
    expect(menu() === null).toBe(closes)
  })

  test(`dismiss preserves consumer-provided inside regions`, async () => {
    const inside = create_element(`button`)
    await open_menu(make_actions(), { dismiss: { inside: [inside] } })
    expect(doc_query(`menu`).getAttribute(`popover`)).toBe(`manual`)

    inside.dispatchEvent(outside_press())
    await tick()
    expect(menu()).not.toBeNull()
  })

  test(`stays shut when disabled or when there is nothing to show`, async () => {
    const event = await open_menu(make_actions(), { disabled: true })
    expect(menu()).toBeNull()
    expect(event.defaultPrevented).toBe(false) // the browser menu still opens

    await open_menu([])
    expect(menu()).toBeNull()

    await open_menu([{ title: `Empty`, actions: [] }]) // a section with nothing in it
    expect(menu()).toBeNull()
  })

  // each opener returns the reactive props; context mode has no `open` (it anchors at `at`)
  test.each([
    [
      `context`,
      async () => {
        const props = mount_menu(make_actions())
        right_click(document.body)
        await flush_context_open()
        return props
      },
    ],
    [
      `dropdown`,
      async () => {
        const props = $state({ actions: make_actions(), open: false, disabled: false })
        render(TestActionMenu, props)
        await click(doc_query(`[data-testid="action-menu-trigger"]`))
        return props
      },
    ],
  ] as const)(`disabling an open %s menu closes it`, async (_mode, open) => {
    const props = await open()
    expect(menu()).not.toBeNull()

    props.disabled = true
    await tick()
    expect(menu()).toBeNull()
    if (`open` in props) expect(props.open).toBe(false) // bind:open hears the close
  })

  // records open/close reports in order, so a test sees each change exactly once
  const track_reports = () => {
    const reports: [`open` | `close`, string][] = []
    return {
      reports,
      on_open: ({ via }: { via: string }) => reports.push([`open`, via]),
      on_close: ({ via }: { via: string }) => reports.push([`close`, via]),
    }
  }
  const custom_dismiss: MenuProps = { dismiss: { dismiss_on: `press` } }
  const on_body = (make_event: () => Event) => () =>
    document.body.dispatchEvent(make_event())
  const hide_popover = () => doc_query(`menu`).hidePopover()
  // native light-dismiss is emulated by the input that precedes it, then hidePopover()
  const native_dismiss = (make_event: () => Event) => () => {
    on_body(make_event)()
    hide_popover()
  }
  test.each([
    [`select`, {}, () => click(items()[0])],
    [`tab`, {}, () => press_key(doc_query(`menu`), `Tab`)],
    [`escape`, custom_dismiss, on_body(escape_key)],
    [`pointer`, custom_dismiss, on_body(outside_press)],
    [`pointer`, {}, on_body(secondary_press)],
    [`escape`, {}, native_dismiss(escape_key)],
    [`pointer`, {}, native_dismiss(() => pointer_event(`pointerdown`, 0, 0))],
    [`programmatic`, {}, hide_popover],
    // inputs that dismiss nothing leave no stale cause for a later hidePopover(): a second
    // finger (light dismiss takes primary pointers only), a press inside, a non-Escape key
    [`programmatic`, {}, native_dismiss(outside_press)],
    [
      `programmatic`,
      {},
      () => {
        doc_query(`menu`).dispatchEvent(outside_press())
        hide_popover()
      },
    ],
    [
      `programmatic`,
      {},
      native_dismiss(() => new KeyboardEvent(`keydown`, { key: `a`, bubbles: true })),
    ],
    [
      `programmatic`,
      { disabled: false },
      (props: MenuProps) => Object.assign(props, { disabled: true }),
    ],
    [`programmatic`, {}, (props: MenuProps) => Object.assign(props, { at: null })],
  ] as const)(
    `a context menu reports via=%s once (props %j)`,
    async (via, extra, act) => {
      const { reports, on_open, on_close } = track_reports()
      const props = mount_menu(make_actions(), { ...extra, on_open, on_close })
      right_click(document.body)
      await flush_context_open()
      right_click(document.body, 10, 20) // moving an open menu is no new open
      await flush_context_open()
      expect([doc_query(`menu`).style.left, reports]).toEqual([
        `10px`,
        [[`open`, `contextmenu`]],
      ])

      await act(props)
      await tick()
      expect(menu()).toBeNull()
      expect(reports).toEqual([
        [`open`, `contextmenu`],
        [`close`, via],
      ])
    },
  )

  test.each([false, true])(
    `mounting reports nothing, a bound change reports programmatic (initially open: %s)`,
    async (initially_open) => {
      const { reports, on_open, on_close } = track_reports()
      const context = mount_menu(make_actions(), {
        at: initially_open ? { x: 1, y: 2 } : null,
        on_open,
        on_close,
      })
      const dropdown = $state({
        actions: make_actions(),
        open: initially_open,
        on_open,
        on_close,
      })
      render(TestActionMenu, dropdown)
      await tick()
      expect(reports).toEqual([])

      context.at = initially_open ? null : { x: 3, y: 4 }
      dropdown.open = !initially_open
      await tick()
      const kind = initially_open ? `close` : `open`
      expect(reports).toEqual([
        [kind, `programmatic`],
        [kind, `programmatic`],
      ])
    },
  )

  test(`the trigger reports both ways, and a callback flipping the state back reports too`, async () => {
    const { reports, on_open, on_close } = track_reports()
    let bounce = true
    const props = $state({
      actions: make_actions(),
      open: false,
      on_open: (detail: { via: string }) => {
        on_open(detail)
        if (bounce) props.open = false
      },
      on_close: (detail: { via: string }) => {
        on_close(detail)
        if (detail.via === `select`) props.open = true
      },
    })
    render(TestActionMenu, props)
    const trigger = doc_query<HTMLButtonElement>(`[data-testid="action-menu-trigger"]`)

    await click(trigger) // on_open closes it again
    await tick()
    expect(props.open).toBe(false)
    bounce = false
    await click(trigger)
    await click(trigger)
    await click(trigger)
    await click(items()[0]) // on_close reopens it
    await tick()

    expect(props.open).toBe(true)
    expect(reports).toEqual([
      [`open`, `trigger`],
      [`close`, `programmatic`],
      [`open`, `trigger`],
      [`close`, `trigger`],
      [`open`, `trigger`],
      [`close`, `select`],
      [`open`, `programmatic`],
    ])
  })

  describe(`sections`, () => {
    const make_sections = (): CmdSection[] => [
      {
        title: `Bond order`,
        selected: `single`,
        actions: [
          { id: `single`, label: `Single`, action: vi.fn() },
          { id: `double`, label: `Double`, action: vi.fn() },
        ],
      },
      // no `selected`: a plain heading, whose items stay ordinary menu items
      { title: `Other`, actions: [{ id: `Reset`, label: `Reset`, action: vi.fn() }] },
    ]

    test.each(
      [undefined, ``, ` \t`, 1, NaN, `Copy`].flatMap((id) =>
        [false, true].map((grouped) => ({ id, grouped })),
      ),
    )(`rejects invalid ID $id with grouped=$grouped`, ({ id, grouped }) => {
      // Cast only to exercise invalid input from JavaScript callers.
      const invalid = { id: id as string, label: `Invalid`, action: vi.fn() }
      expect(() =>
        mount_menu([
          ...make_actions(),
          ...(grouped ? [{ title: `Tools`, actions: [invalid] }] : [invalid]),
        ]),
      ).toThrow(/[Cc]ommand action/u)
    })

    test(`rejects duplicate IDs added across sections while closed`, () => {
      const props = mount_menu(make_sections())
      flushSync()
      expect(() =>
        flushSync(() => {
          props.actions.push({
            title: `More tools`,
            actions: [{ id: `single`, label: `Duplicate`, action: vi.fn() }],
          })
        }),
      ).toThrow(`Duplicate command action id: single`)
    })

    // a section title is a heading, not an identity: keyed on title alone duplicate titles
    // collided and each_key_duplicate took down the whole menu
    test.each<[string, MenuEntries]>([
      [
        `unique-id actions`,
        [
          { id: `a`, label: `First`, action: vi.fn() },
          { id: `b`, label: `Second`, action: vi.fn() },
        ],
      ],
      [
        `sections with duplicate titles and action labels`,
        [
          { title: `Tools`, actions: [{ id: `First`, label: `Run`, action: vi.fn() }] },
          { title: `Tools`, actions: [{ id: `Second`, label: `Run`, action: vi.fn() }] },
        ],
      ],
    ])(`reordering %s keeps the same button nodes`, async (_desc, actions) => {
      const props = mount_menu(actions)
      right_click(document.body)
      await flush_context_open()
      const [first, second] = items()
      props.actions = [props.actions[1], props.actions[0]]
      await tick()
      expect(items()).toEqual([second, first])
    })

    test(`render as labeled groups of radios, flat actions keep menuitem`, async () => {
      // `Other` is both a flat action and a section title; the empty section drops out
      await open_menu([
        { id: `Other`, label: `Other`, action: vi.fn() },
        ...make_sections(),
        { title: `Empty`, actions: [] },
      ])

      const groups = Array.from(document.querySelectorAll(`li[role="group"]`))
      expect(groups.map((group) => group.getAttribute(`aria-label`))).toEqual([
        `Bond order`,
        `Other`,
      ])
      // the visible title duplicates aria-label, so AT must not read it twice
      expect(
        groups.map((group) => group.querySelector(`.section-title`)?.textContent),
      ).toEqual([`Bond order`, `Other`])
      expect(
        groups.map((group) =>
          group.querySelector(`.section-title`)?.getAttribute(`aria-hidden`),
        ),
      ).toEqual([`true`, `true`])

      expect(
        items().map((btn) => [
          btn.textContent?.trim(),
          btn.getAttribute(`role`),
          btn.getAttribute(`aria-checked`),
        ]),
      ).toEqual([
        [`Other`, `menuitem`, null],
        [`Single`, `menuitemradio`, `true`],
        [`Double`, `menuitemradio`, `false`],
        [`Reset`, `menuitem`, null], // a section without `selected` is not a radio group
      ])
      // members stay direct children of the menu; the empty section adds no <li>
      expect(document.querySelectorAll(`menu[role="menu"] > li`)).toHaveLength(3)
    })

    // open_at refuses a menu with nothing to show; only a consumer's `at` reveals it
    test(`a menu of nothing but empty sections keeps them`, async () => {
      const props = mount_menu([{ title: `Empty`, actions: [] }], { trigger: `none` })
      props.at = { x: 10, y: 20 }
      await tick()
      expect(doc_query(`li[role="group"]`).getAttribute(`aria-label`)).toBe(`Empty`)
      expect(items()).toHaveLength(0)
    })

    test(`arrow keys cross section boundaries, skipping disabled items`, async () => {
      const [bond_order, other] = make_sections()
      bond_order.actions[1].disabled = true
      await open_menu([{ id: `Copy`, label: `Copy`, action: vi.fn() }, bond_order, other])
      const [copy, single, , reset] = items()
      expect(document.activeElement).toBe(copy)

      press(`ArrowDown`)
      expect(document.activeElement).toBe(single) // flat item into a section
      press(`ArrowDown`)
      expect(document.activeElement).toBe(reset) // disabled `Double` skipped, next section
      press(`ArrowDown`)
      expect(document.activeElement).toBe(copy) // wraps out of the last section
      press(`ArrowUp`)
      expect(document.activeElement).toBe(reset)
      press(`Home`)
      expect(document.activeElement).toBe(copy)
      press(`End`)
      expect(document.activeElement).toBe(reset)
    })

    test(`choosing a section item reports the section it came from`, async () => {
      const sections = make_sections()
      const on_execute = vi.fn()
      await open_menu(sections, { on_execute })

      await click(items()[1])
      expect(sections[0].actions[1].action).toHaveBeenCalledWith(`Double`)
      expect(on_execute).toHaveBeenCalledWith({
        action: sections[0].actions[1],
        section: sections[0],
      })
      expect(menu()).toBeNull()
    })

    // the snippet owns the whole button body, flat entries and section members alike
    test(`the item snippet replaces the default markup, section and checked included`, async () => {
      const item = createRawSnippet<
        [{ action: CmdAction; section?: CmdSection; checked?: boolean }]
      >((get_params) => ({
        render: () => {
          const { action, section, checked } = get_params()
          return `<span>${section?.title ?? `flat`}/${action.label}/${checked}</span>`
        },
      }))
      await open_menu([...make_actions(), ...make_sections()], { item })

      expect(items().map((btn) => btn.textContent?.trim())).toEqual([
        `flat/Copy/undefined`,
        `flat/Delete/undefined`,
        `Bond order/Single/true`,
        `Bond order/Double/false`,
        `Other/Reset/undefined`,
      ])
      expect(document.querySelector(`kbd`)).toBeNull() // default shortcut markup is gone
    })

    // CmdAction allows extra keys, so `actions`/`title` must not make one read as a section
    test(`a flat action with section-shaped extras stays flat`, async () => {
      await open_menu([
        {
          id: `Copy`,
          label: `Copy`,
          action: vi.fn(),
          actions: [`audit`],
          title: `tooltip`,
        },
      ])
      const [copy] = items()
      expect(copy.getAttribute(`role`)).toBe(`menuitem`)
      expect(copy.getAttribute(`title`)).toBeNull() // `title` is not `description`
      expect(document.querySelector(`li[role="group"]`)).toBeNull()
    })
  })
})
