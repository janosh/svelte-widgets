import {
  Accordion,
  ButtonGroup,
  SplitPane,
  TreeView,
  VirtualList,
  type TreeNode,
  type SelectionProps,
} from '#lib'
import OptionRows from '#lib/internal/OptionRows.svelte'
import { create_key_selector } from '#lib/internal/key-selector.svelte.ts'
import { create_option_rows } from '#lib/internal/option-list.ts'
import { virtual_window } from '#lib/virtual.ts'
import { createRawSnippet, flushSync, mount, tick } from 'svelte'
import { SvelteSet } from 'svelte/reactivity'
import { describe, expect, test, vi, onTestFinished } from 'vite-plus/test'
import {
  click,
  create_element,
  doc_query,
  key_reads,
  mount_test,
  press_key,
  render,
} from './index'
import TestDialog from './TestDialog.svelte'
import TestPaneExternalToggles from './TestPaneExternalToggles.svelte'
import TestPopover from './TestPopover.svelte'

// VirtualList row snippet rendering each item as text
const children = createRawSnippet<[unknown, number]>((item) => ({
  render: () => `<span>${item()}</span>`,
}))

// One contract from internal/open-state.svelte.ts: each change of `open` reports once, with
// its cause
describe(`bindable open state`, () => {
  type OpenProps = {
    open: boolean
    on_open: (detail: { via: string }) => void
    on_close: (detail: { via: string }) => void
  }
  const pane_toggle = `button.pane-toggle`
  const popover_trigger = `[data-testid="popover-trigger"]`
  const dialog = {
    mount_overlay: (props: OpenProps) => render(TestDialog, props),
    is_open: () =>
      Boolean(document.querySelector<HTMLDialogElement>(`dialog.dialog`)?.open),
    opener: `[data-testid="dialog-trigger"]`,
    closer: `[data-testid="dialog-action"]`,
    closes_via: `close`,
  }
  const overlays = [
    {
      name: `DraggablePane`,
      mount_overlay: (props: OpenProps) => render(TestPaneExternalToggles, props),
      is_open: () => doc_query(`.draggable-pane`).style.display === `grid`,
      opener: pane_toggle,
      closer: pane_toggle,
      closes_via: `trigger`,
    },
    {
      name: `Popover`,
      mount_overlay: (props: OpenProps) => render(TestPopover, props),
      is_open: () => document.querySelector(`.popover`) !== null,
      opener: popover_trigger,
      closer: popover_trigger,
      closes_via: `trigger`,
    },
    { name: `Dialog`, ...dialog },
    // forwards both callbacks to its Dialog, so each change must still report once
    {
      ...dialog,
      name: `Sheet`,
      mount_overlay: (props: OpenProps) =>
        render(TestDialog, Object.assign(props, { sheet: true })),
    },
  ]

  describe.each(overlays)(
    `$name`,
    ({ mount_overlay, is_open, opener, closer, closes_via }) => {
      test.each([false, true])(
        `mounting with open=%s reports nothing, bound changes report programmatic`,
        async (initially_open) => {
          const [on_open, on_close] = [vi.fn(), vi.fn()]
          const props = $state({ open: initially_open, on_open, on_close })
          mount_overlay(props)
          await tick()
          expect([on_open.mock.calls, on_close.mock.calls]).toEqual([[], []])

          for (const open of [!initially_open, initially_open]) {
            props.open = open
            await tick()
            expect(is_open()).toBe(open)
          }
          expect(on_open.mock.calls).toEqual([[{ via: `programmatic` }]])
          expect(on_close.mock.calls).toEqual([[{ via: `programmatic` }]])
        },
      )

      // the first callback flips the state back once; the flip is a new change, reported in turn
      test.each([
        [`on_open closing it`, false],
        [`on_close reopening it`, true],
      ])(`%s reports the flip back`, async (_label, initially_open) => {
        const [on_open, on_close] = [vi.fn(), vi.fn()]
        const [first, second] = initially_open ? [on_close, on_open] : [on_open, on_close]
        const props = $state({ open: initially_open, on_open, on_close })
        first.mockImplementationOnce(() => (props.open = initially_open))
        mount_overlay(props)

        await click(initially_open ? closer : opener)
        await tick()
        expect([props.open, is_open()]).toEqual([initially_open, initially_open])
        expect([first.mock.calls, second.mock.calls]).toEqual([
          [[{ via: initially_open ? closes_via : `trigger` }]],
          [[{ via: `programmatic` }]],
        ])
      })
    },
  )
})

test.each([
  [
    `Accordion`,
    (props: SelectionProps) =>
      render(Accordion, { items: [{ value: `alpha` }], ...props }),
  ],
  [
    `ButtonGroup`,
    (props: SelectionProps) => render(ButtonGroup, { options: [`alpha`], ...props }),
  ],
  [
    `TreeView`,
    (props: SelectionProps) =>
      render(TreeView, { nodes: [{ id: `alpha`, label: `Alpha` }], ...props }),
  ],
] as const)(`%s rejects a selection with the wrong mode`, (_name, mount_selection) => {
  for (const props of [
    { mode: `single`, value: [`alpha`] },
    { mode: `multiple`, value: `alpha` },
    { mode: `multiple`, value: null },
  ]) {
    expect(() => mount_selection(props as SelectionProps)).toThrow(`incompatible value`)
  }
})

test(`split collapse restores size and Home/End respect bounds`, async () => {
  const on_resize = vi.fn()
  const target = create_element()
  render(SplitPane, { collapsible: true, ratio: 0.4, on_resize }, target)
  const separator = doc_query(`[role="separator"]`)
  for (const [key, size] of [
    [`Enter`, `0px`],
    [`Enter`, `40%`],
    [`End`, `85%`],
    [`Home`, `15%`],
  ]) {
    press_key(separator, key)
    await tick()
    expect(target.style.getPropertyValue(`--split-pane-size`)).toBe(size)
  }
  expect(on_resize).toHaveBeenCalledTimes(4)
})

test.each([0, 5])(
  `virtual list scrolls to an unmounted row with overscan=%s`,
  async (overscan) => {
    const key = vi.fn(Number)
    const props = $state({
      items: Array.from({ length: 10000 }, (_value, idx) => idx),
      item_size: 20,
      initial_count: 10,
      key,
      overscan,
      children,
    })
    const target = create_element()
    const { instance } = mount_test(VirtualList, props, target)
    flushSync()
    expect(target.querySelectorAll(`[data-index]`)).toHaveLength(10)
    expect(key.mock.calls.length).toBeLessThan(100)
    instance.scroll_to_index(9000)
    await tick()
    expect(target.querySelector(`[data-index="9000"]`)?.textContent).toBe(`9000`)
    expect(target.querySelectorAll(`[data-index]`).length).toBeLessThan(25)
    expect(() => instance.scroll_to_index(1.5)).toThrow(`integer index`)
    props.items = []
    await tick()
    expect(target.querySelector(`.virtual-list`)?.scrollTop).toBe(0)
    expect(target.querySelectorAll(`[data-index]`)).toHaveLength(0)
    // Invalid indices throw even when there is nothing to reveal
    expect(() => instance.scroll_to_index(1.5)).toThrow(`integer index`)
  },
)

test(`virtual list sizes its window from the measured viewport, not initial_count`, async () => {
  vi.spyOn(HTMLElement.prototype, `clientHeight`, `get`).mockReturnValue(100)
  const target = create_element()
  const key = vi.fn(Number)
  const items = Array.from({ length: 1000 }, (_value, idx) => idx)
  const props = { items, item_size: 20, overscan: 2, initial_count: 50, key, children }
  const { instance } = mount_test(VirtualList, props, target)
  flushSync()
  const indices = () =>
    Array.from(target.querySelectorAll<HTMLElement>(`[data-index]`), (row) =>
      Number(row.dataset.index),
    )
  // 100px viewport / 20px rows = 5 visible rows + 2 overscan below
  expect(indices()).toEqual([0, 1, 2, 3, 4, 5, 6])
  // Revealing row 10 scrolls just far enough to show its bottom edge.
  instance.scroll_to_index(10)
  await tick()
  expect(target.querySelector(`.virtual-list`)?.scrollTop).toBe(120)
  expect(indices()).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12])
  // a scroll within the same rows (window [4, 14) at both offsets) re-slices nothing
  const scroll_to = (top: number) => {
    const list = doc_query(`.virtual-list`)
    list.scrollTop = top
    list.dispatchEvent(new Event(`scroll`))
    flushSync()
  }
  scroll_to(125)
  key.mockClear()
  scroll_to(135)
  expect(key).not.toHaveBeenCalled()
  expect(indices()).toHaveLength(10)
})

// One reader per key, as rows are: a change re-runs only readers whose answer flips
test(`key selector re-runs only the readers whose key enters or leaves the current value`, () => {
  let current = $state<string | Set<string>>(`a`)
  let bump = $state(0) // re-runs every reader, as a rebuilt row would
  const runs: Record<string, number> = {}
  const answers: Record<string, boolean> = {}
  const readers: Record<string, () => boolean> = {}
  const cleanup = $effect.root(() => {
    const is = create_key_selector(() => current)
    for (const key of [`a`, `b`, `c`]) {
      const answer = $derived.by(() => {
        void bump
        runs[key] = (runs[key] ?? 0) + 1
        return is(key)
      })
      readers[key] = () => answer
      $effect(() => void (answers[key] = answer))
    }
  })
  onTestFinished(cleanup)
  flushSync()
  const step = (change: () => void) => {
    for (const key of Object.keys(runs)) runs[key] = 0
    change()
    flushSync()
    return [{ ...runs }, { ...answers }]
  }
  const no = { a: false, b: false, c: false }
  expect(step(() => (current = `b`))).toEqual([
    { a: 1, b: 1, c: 0 },
    { ...no, b: true },
  ])
  // a set mutated in place diffs against what readers last saw
  const keys = new SvelteSet([`b`])
  expect(step(() => (current = keys))).toEqual([
    { a: 0, b: 0, c: 0 },
    { ...no, b: true },
  ])
  expect(step(() => keys.add(`c`))).toEqual([
    { a: 0, b: 0, c: 1 },
    { ...no, b: true, c: true },
  ])
  // a reader answering before the effect ran, for a change since reverted, isn't left stale
  expect(
    step(() => {
      current = `a`
      bump++
      readers.b()
      current = keys
    }),
  ).toEqual([
    { a: 1, b: 2, c: 1 },
    { ...no, b: true, c: true },
  ])
})

// MultiSelect and OptionList get a fresh window object from option_window on every scroll
test(`option rows re-slice only when the window's rows change, reusing unchanged rows`, () => {
  let render_key_reads = 0
  const rows = Array.from({ length: 100 }, (_value, idx) => ({
    get render_key() {
      render_key_reads++
      return idx
    },
  }))
  const target = create_element()
  const props = $state({
    rows,
    base_id: `test`,
    describe: (group: string) => group,
    window: { start: 10, end: 20, item_height: 30 },
    children: createRawSnippet<[{ render_key: unknown }]>((row) => ({
      render: () => `<li>row ${String(row().render_key)}</li>`,
    })),
  })
  render(OptionRows, props, target)
  const labels = () =>
    Array.from(target.querySelectorAll(`li:not([aria-hidden])`), (li) => li.textContent)
  expect(labels()).toHaveLength(10)
  render_key_reads = 0
  props.window = { start: 10, end: 20, item_height: 30 }
  flushSync()
  expect(render_key_reads).toBe(0)
  props.window = { start: 11, end: 21, item_height: 30 }
  flushSync()
  expect([labels()[0], labels().length]).toEqual([`row 11`, 10])
  // rebuilt rows keep their objects where option and position are unchanged, so appending
  // an option renders its row alone rather than re-rendering every row
  const build = create_option_rows<string>()
  const build_from = (options: string[]) =>
    build(
      [{ group: null, options, collapsed: false }],
      (option) => option,
      false,
      undefined,
    )
  const [first, second] = build_from([`a`, `b`])
  const appended = build_from([`a`, `b`, `c`])
  expect(appended[0]).toBe(first)
  expect(appended[1]).toBe(second)
  expect(build_from([`b`])[0]).not.toBe(second) // a shifted option is a new row
})

test.each([
  { item_size: 0 },
  { item_size: Number.NaN },
  { item_size: Infinity },
  { overscan: 1.5 },
  { overscan: -1 },
  { initial_count: 2.5 },
  { initial_count: -1 },
])(`virtual list rejects invalid sizing prop %o`, (invalid) => {
  const props = { items: [1, 2], children, ...invalid }
  expect(() => mount(VirtualList, { target: create_element(), props })).toThrow(
    `VirtualList requires positive item_size`,
  )
})

test.each([
  [
    { scroll: 900, viewport: 100, item_size: 10, count: 5, overscan: 1 },
    { start: 0, end: 5 },
  ],
  [
    { scroll: -100, viewport: 50, item_size: 10, count: 5 },
    { start: 0, end: 0 },
  ],
  [
    { scroll: 0, viewport: 0, item_size: 10, count: 100, min_window: 10 },
    { start: 0, end: 10 },
  ],
])(`window clamps stale or leading offsets`, (input, expected) => {
  expect(virtual_window(input)).toEqual(expected)
})

const tree_row = (id: string) => doc_query(`[data-tree-id="${id}"]`)
const focused_id = () => document.activeElement?.getAttribute(`data-tree-id`)
const press_focused = async (key: string, init?: KeyboardEventInit) => {
  press_key(doc_query(`[role="treeitem"]:focus`), key, init)
  await tick()
}

test.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  `tree lazy expansion, navigation, selection and disabled branches (initial=%s, multiple=%s)`,
  async (initial, multiple) => {
    const load = vi.fn(async () => [{ id: `child`, label: `Child` }])
    const nodes: TreeNode[] = [
      { id: `root`, label: `Root`, load },
      { id: `last`, label: `Last` },
    ]
    const on_select = vi.fn()
    const on_change = vi.fn()
    const props = $state({
      nodes,
      mode: multiple ? (`multiple` as const) : (`single` as const),
      on_select,
      on_change,
      expanded: new Set(initial ? [`root`] : []),
    })
    const target = create_element()
    render(TreeView, props, target)
    const root = tree_row(`root`)
    expect(root.getAttribute(`aria-label`)).toBe(`Root`)
    root.focus()
    if (!initial) press_key(root, `Enter`)
    await tick()
    await tick()
    expect(load).toHaveBeenCalledOnce()
    expect(target.querySelectorAll(`[role="treeitem"]`)).toHaveLength(3)
    await press_focused(`ArrowRight`)
    expect(focused_id()).toBe(`child`)
    press_key(tree_row(`child`), `Enter`)
    expect(on_select).toHaveBeenCalledWith({ id: `child`, label: `Child` }) // before any flush
    await press_focused(`ArrowLeft`)
    await press_focused(`ArrowLeft`)
    expect(target.querySelectorAll(`[role="treeitem"]`)).toHaveLength(2)
    for (const [key, expanded] of [
      [`ArrowRight`, true],
      [`Enter`, false],
      [`Enter`, true],
      [`Enter`, false],
    ] as const) {
      await press_focused(key)
      expect(root.getAttribute(`aria-expanded`)).toBe(String(expanded))
      expect(document.activeElement).toBe(root)
      if (expanded) expect(tree_row(`child`).getAttribute(`aria-selected`)).toBe(`true`)
    }
    expect(load).toHaveBeenCalledOnce()
    expect(on_select).toHaveBeenCalledTimes(1)
    expect(on_change).toHaveBeenCalledTimes(1)
    for (const [key, id] of [
      [`l`, `last`],
      [`r`, `root`],
      [`End`, `last`],
      [`Home`, `root`],
    ]) {
      await press_focused(key)
      expect(focused_id()).toBe(id)
    }
    await press_focused(` `)
    expect(root.getAttribute(`aria-selected`)).toBe(`true`)
    expect(root.getAttribute(`aria-expanded`)).toBe(`false`)

    props.nodes[0].disabled = true
    for (const expanded of [false, true]) {
      props.expanded = new Set(expanded ? [`root`] : [])
      await tick()
      await press_focused(`Enter`)
      expect(root.getAttribute(`aria-expanded`)).toBe(String(expanded))
      expect(document.activeElement).toBe(root)
    }
    expect(on_select).toHaveBeenCalledTimes(2)
    expect(on_change).toHaveBeenCalledTimes(2)
  },
)

test.each([false, true])(
  `tree replacement ignores stale loads (reject=%s)`,
  async (reject_old) => {
    const target = create_element()
    const requests: (PromiseWithResolvers<TreeNode[]> & { signal: AbortSignal })[] = []
    const load = (signal: AbortSignal) => {
      const request = Promise.withResolvers<TreeNode[]>()
      requests.push({ ...request, signal })
      return request.promise
    }
    const props = $state({
      nodes: [{ id: `root`, label: `Old`, load }],
      expanded: new Set([`root`]),
    })
    const unmount_tree = render(TreeView, props, target)
    const root = tree_row(`root`)
    props.nodes = [{ id: `root`, label: `New`, load }]
    await tick()
    expect(requests).toHaveLength(2)
    expect(requests[0].signal.aborted).toBe(true)
    if (reject_old) requests[0].reject(new Error(`Old failed`))
    else requests[0].resolve([{ id: `stale`, label: `Stale` }])
    await tick()
    expect(root.getAttribute(`aria-busy`)).toBe(`true`)
    expect(target.textContent).not.toMatch(/Old failed|Stale/)
    requests[1].resolve([{ id: `child`, label: `Child` }])
    await tick()
    expect(target.querySelector(`[data-tree-id="child"]`)).not.toBeNull()
    expect(root.getAttribute(`aria-busy`)).toBe(`false`)
    props.nodes = [{ id: `root`, label: `Broken`, load }]
    await tick()
    requests[2].reject(new Error(`Offline`))
    await tick()
    const status = doc_query(`[role="status"]`)
    expect(status.textContent).toBe(`Could not load Broken: Error: Offline`)
    props.nodes = [{ id: `root`, label: `Unmounting`, load }]
    await tick()
    expect(status.textContent).toBe(``)
    press_key(root, `ArrowRight`)
    await tick()
    await unmount_tree()
    expect(requests[3].signal.aborted).toBe(true)
  },
)

test.each([`ctrlKey`, `metaKey`] as const)(
  `tree multiple selection supports %s toggles and visible ranges`,
  async (modifier) => {
    const on_change = vi.fn()
    let delta_label_reads = 0 // each render of its row reads it
    const props = $state({
      mode: `multiple` as const,
      nodes: [
        {
          id: `folder`,
          label: `Folder`,
          children: [
            { id: `alpha`, label: `Alpha` },
            { id: `disabled`, label: `Disabled`, disabled: true },
            { id: `gamma`, label: `Gamma` },
          ],
        },
        {
          id: `delta`,
          get label() {
            delta_label_reads++
            return `Delta`
          },
        },
      ],
      expanded: new Set([`folder`]),
      value: [`alpha`],
      on_change,
    })
    const target = create_element()
    render(TreeView, props, target)
    expect(tree_row(`alpha`).tabIndex).toBe(0)
    const selected = () =>
      [...target.querySelectorAll(`[aria-selected="true"]`)].map((element) =>
        element.getAttribute(`data-tree-id`),
      )
    expect(doc_query(`[role="tree"]`).getAttribute(`aria-multiselectable`)).toBe(`true`)
    tree_row(`alpha`).focus()
    tree_row(`gamma`).dispatchEvent(
      new PointerEvent(`pointerdown`, { shiftKey: true, bubbles: true }),
    )
    tree_row(`gamma`).focus() // native pointer focus precedes click
    tree_row(`gamma`).dispatchEvent(
      new MouseEvent(`click`, { shiftKey: true, bubbles: true }),
    )
    await tick()
    expect(selected()).toEqual([`alpha`, `gamma`])
    for (const [id, options, expected] of [
      [`alpha`, {}, [`alpha`]],
      [`gamma`, { [modifier]: true }, [`alpha`, `gamma`]],
      [`alpha`, { [modifier]: true }, [`gamma`]],
      [`delta`, { shiftKey: true }, [`alpha`, `gamma`, `delta`]],
      [`gamma`, { shiftKey: true }, [`alpha`, `gamma`]],
    ] as const) {
      tree_row(id).dispatchEvent(new MouseEvent(`click`, { bubbles: true, ...options }))
      await tick()
      expect(selected()).toEqual(expected)
      expect(on_change).toHaveBeenLastCalledWith(expected)
    }
    const calls = on_change.mock.calls.length
    await click(tree_row(`disabled`))
    expect(on_change).toHaveBeenCalledTimes(calls)
    expect(tree_row(`disabled`).hasAttribute(`aria-selected`)).toBe(false)

    // Collapsing keeps hidden selections; ranges only include rows still visible.
    delta_label_reads = 0
    // the glyph-only toggle's title (hover tooltip) mirrors its state-aware name
    await click(`button[aria-label="Collapse Folder"][title="Collapse Folder"]`)
    expect(doc_query<HTMLButtonElement>(`button[aria-label="Expand Folder"]`).title).toBe(
      `Expand Folder`,
    )
    expect(selected()).toEqual([])
    // the sibling row's own fields are unchanged, so collapsing doesn't re-render it
    expect(delta_label_reads).toBe(0)
    tree_row(`delta`).dispatchEvent(
      new MouseEvent(`click`, { bubbles: true, shiftKey: true }),
    )
    await tick()
    expect(selected()).toEqual([`delta`])
    // Caller-owned selection remains writable after interactions.
    props.value = [`alpha`]
    await tick()
    press_key(tree_row(`delta`), `a`, { [modifier]: true })
    await tick()
    expect(selected()).toEqual([`folder`, `delta`])
    expect(on_change).toHaveBeenLastCalledWith([`alpha`, `folder`, `delta`])
  },
)

// a branch toggle's name and tooltip come from labels in both states
test(`tree toggle names follow labels`, async () => {
  const labels = {
    collapse: (label: string) => `Zuklappen: ${label}`,
    expand: (label: string) => `Aufklappen: ${label}`,
  }
  const nodes = [
    { id: `folder`, label: `Folder`, children: [{ id: `leaf`, label: `Leaf` }] },
  ]
  render(TreeView, { nodes, expanded: new Set([`folder`]), labels })
  await click(`button[aria-label="Zuklappen: Folder"][title="Zuklappen: Folder"]`)
  const toggle = doc_query<HTMLButtonElement>(`button[aria-label="Aufklappen: Folder"]`)
  expect(toggle.title).toBe(`Aufklappen: Folder`)
})

// each row reads its node's label when it re-renders: the reads count the rows a change hit
test(`expanding or lazily loading one branch re-renders no sibling row`, async () => {
  let label_reads = 0
  const branch = (idx: number): TreeNode => ({
    id: `branch ${idx}`,
    get label() {
      label_reads++
      return `Branch ${idx}`
    },
    children: [{ id: `child ${idx}`, label: `Child ${idx}` }],
  })
  const loaded = Promise.withResolvers<TreeNode[]>()
  const lazy: TreeNode = { id: `lazy`, label: `Lazy`, load: () => loaded.promise }
  const target = create_element()
  render(
    TreeView,
    { nodes: [...Array.from({ length: 8 }, (_, idx) => branch(idx)), lazy] },
    target,
  )
  const toggle = (id: string) => click(tree_row(id).querySelector(`button`))
  label_reads = 0
  await toggle(`branch 0`)
  expect(target.querySelector(`[data-tree-id="child 0"]`)).not.toBeNull()
  // branch 0's own row only: re-rendering its 7 expandable siblings too read 10
  expect(label_reads).toBe(3)
  label_reads = 0
  await toggle(`lazy`)
  expect(tree_row(`lazy`).getAttribute(`aria-busy`)).toBe(`true`)
  loaded.resolve([{ id: `loaded`, label: `Loaded` }])
  await tick()
  await tick()
  expect(target.querySelector(`[data-tree-id="loaded"]`)).not.toBeNull()
  expect(label_reads).toBe(1) // no branch row re-rendered for the lazy row's load
})

test(`tree keyboard ranges shrink, Space toggles, and focus alone preserves selection`, async () => {
  const on_change = vi.fn()
  let label_reads = 0 // each row render reads its label
  render(TreeView, {
    mode: `multiple` as const,
    nodes: [`Alpha`, `Disabled`, `Beta`, `Gamma`].map((label) => ({
      id: label,
      get label() {
        label_reads++
        return label
      },
      disabled: label === `Disabled`,
    })),
    on_change,
  })
  tree_row(`Alpha`).focus()
  for (const [key, options, focused, selected] of [
    [`ArrowDown`, { shiftKey: true }, `Disabled`, [`Alpha`]],
    [`ArrowDown`, { shiftKey: true }, `Beta`, [`Alpha`, `Beta`]],
    [`ArrowDown`, { shiftKey: true }, `Gamma`, [`Alpha`, `Beta`, `Gamma`]],
    [`ArrowUp`, { shiftKey: true }, `Beta`, [`Alpha`, `Beta`]],
    [`End`, {}, `Gamma`, [`Alpha`, `Beta`]],
    [` `, {}, `Gamma`, [`Alpha`, `Beta`, `Gamma`]],
    [` `, {}, `Gamma`, [`Alpha`, `Beta`]],
    [`Home`, { shiftKey: true }, `Alpha`, [`Alpha`, `Beta`, `Gamma`]],
    [`Enter`, {}, `Alpha`, [`Alpha`]],
  ] as const) {
    await press_focused(key, options)
    expect(focused_id()).toBe(focused)
    expect(on_change).toHaveBeenLastCalledWith(selected)
  }
  // moving focus re-renders only the rows it leaves and enters, not every row
  label_reads = 0
  key_reads.count = 0
  await press_focused(`End`)
  expect([label_reads, key_reads.count]).toEqual([2, 2])
  const input = document.createElement(`input`)
  tree_row(`Alpha`).append(input)
  const calls = on_change.mock.calls.length
  expect(press_key(input, `a`, { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(on_change).toHaveBeenCalledTimes(calls)
})
