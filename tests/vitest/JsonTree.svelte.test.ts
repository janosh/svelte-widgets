import JsonTreeReplacementHarness from './JsonTreeReplacementHarness.svelte'
// Component tests for JsonTree, JsonNode, and JsonValue
import { JsonTree } from '#lib'
import { set_download_handler } from '#lib/browser/index.ts'
import { set_at_path, to_json } from '#lib/json-tree/utils.ts'
import type { JsonTreeLabels } from '#lib/labels.ts'
import {
  active_in,
  click,
  doc_query,
  fire_input,
  key_reads,
  press_key,
  render,
  tree_query,
  tree_target,
} from './index'
import { type ComponentProps, flushSync, tick } from 'svelte'
import { fromStore, writable } from 'svelte/store'
import { describe, expect, it, onTestFinished, test, vi } from 'vite-plus/test'

const mouse = (type: string, init: MouseEventInit = {}) =>
  new MouseEvent(type, { bubbles: true, ...init })
const mock_clipboard_write = (error?: Error) => {
  const mock = vi.spyOn(navigator.clipboard, `writeText`)
  return error ? mock.mockRejectedValue(error) : mock.mockResolvedValue(undefined)
}

const mount_tree = (props: ComponentProps<typeof JsonTree>) => render(JsonTree, props)
// header-less and expanded 5 levels deep, the setup most node-level tests share
const mount_expanded = (props: ComponentProps<typeof JsonTree>) =>
  mount_tree({ ui: { header: false }, default_fold_level: 5, ...props })

const fire = (target: Element | null | undefined, event: Event): void => {
  if (!target) throw new Error(`no target for ${event.type}`)
  target.dispatchEvent(event)
  flushSync()
}
const press = (
  target: Element | null | undefined,
  key: string,
  init: KeyboardEventInit = {},
): void =>
  fire(
    target,
    new KeyboardEvent(`keydown`, { bubbles: true, cancelable: true, ...init, key }),
  )

const node_at = (path: string) =>
  document.querySelector<HTMLElement>(`.json-node[data-path="${CSS.escape(path)}"]`)
const tree = () => doc_query<HTMLDivElement>(`.json-tree`)
const paths_of = (selector: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(selector), (el) => el.dataset.path)
const texts = (selector: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll(selector), (el) => el.textContent?.trim())
// Header button groups: [T, #], [expand all, collapse all, 1, 2, 3], [copy, download]
const control_group = (idx: number) =>
  document
    .querySelectorAll(`.controls`)
    .item(idx)
    .querySelectorAll<HTMLButtonElement>(`button`)

const open_menu = async (target: Element | null) => {
  fire(target, mouse(`contextmenu`))
  await tick()
  return doc_query(`[role="menu"]`)
}
const menu_items = () =>
  Array.from(document.querySelectorAll<HTMLButtonElement>(`[role="menuitem"]`))
const menu_button = (label: string) =>
  menu_items().find((btn) => btn.textContent?.includes(label)) ?? null

const match_count = () => document.querySelector(`.match-count`)?.textContent ?? ``
// Type into the search box, faking the 150 ms debounce, and check the reported `expected`
async function type_search(query: string, expected?: string): Promise<void> {
  vi.useFakeTimers({ toFake: [`setTimeout`, `clearTimeout`] })
  await fire_input(doc_query<HTMLInputElement>(`.search-input`), query, `input`)
  await vi.advanceTimersByTimeAsync(150)
  vi.useRealTimers()
  await tick()
  if (expected !== undefined) expect(match_count()).toBe(expected)
}

describe(`rendering`, () => {
  it(`renders header, content and ARIA roles; spreads attributes`, () => {
    mount_tree({
      value: { nested: { a: 1 } },
      default_fold_level: 5,
      style: `max-height: 300px`,
      'data-testid': `json-tree`,
    })
    // the tree role sits on the node container, not on the root that also holds the header
    expect(doc_query(`[role="tree"]`).className).toContain(`json-tree-content`)
    expect([tree().getAttribute(`role`), tree().getAttribute(`aria-label`)]).toEqual([
      null,
      null,
    ])
    expect(tree().dataset.testid).toBe(`json-tree`)
    expect(tree().style.maxHeight).toBe(`300px`)
    expect(document.querySelector(`.json-tree-header .search-input`)).toBeInstanceOf(
      HTMLInputElement,
    )
    expect(document.querySelectorAll(`[role="treeitem"]`)).toHaveLength(3)
    expect(node_at(``)?.getAttribute(`aria-expanded`)).toBe(`true`)
    // leaf values are clickable (copy) but carry no native tooltip
    const value_el = doc_query(`.json-value`)
    expect(value_el.getAttribute(`role`)).toBe(`button`)
    expect(value_el.getAttribute(`title`)).toBeNull()
    // keys are buttons whose text is just the key (hover hint lives in CSS ::after)
    const key = doc_query<HTMLButtonElement>(`.node-key`)
    expect(key.tagName).toBe(`BUTTON`)
    expect(key.textContent?.trim()).toBe(`"nested"`)
  })

  // a consumer aria-labelledby replaces the default aria-label; Ctrl/Shift-click multi-selects
  it.each([
    [{}, [`JSON tree viewer`, null]],
    [{ 'aria-label': `Config` }, [`Config`, null]],
    [{ 'aria-label': `Config`, labels: { tree: `Viewer` } }, [`Config`, null]],
    [{ 'aria-labelledby': `heading` }, [null, `heading`]],
  ])(`%j names the tree, not its root`, (aria_props, expected) => {
    mount_tree({ value: { a: 1 }, ...aria_props })
    const tree_el = doc_query(`[role="tree"]`)
    const names = [`aria-label`, `aria-labelledby`]
    expect(names.map((attr) => tree_el.getAttribute(attr))).toEqual(expected)
    expect(names.map((attr) => tree().getAttribute(attr))).toEqual([null, null])
    expect(tree_el.getAttribute(`aria-multiselectable`)).toBe(`true`)
  })

  it.each<NonNullable<ComponentProps<typeof JsonTree>[`ui`]>>([
    {},
    { header: false },
    { path: false },
    { node_actions: false },
    { size_hints: false },
    { header: false, path: false, node_actions: false, size_hints: false },
  ])(
    `configures optional UI %j while preserving highlighting and folding`,
    async (ui) => {
      mount_tree({
        value: { nested: { name: `test`, count: 42 } },
        root_label: `items`,
        default_fold_level: 1,
        ui,
      })
      for (const [selector, visible] of [
        [`.json-tree-header`, ui.header !== false],
        [`.collapse-level-btn`, ui.node_actions !== false],
        [`.node-key.with-actions`, ui.node_actions !== false],
        [`.size-hint`, ui.size_hints !== false],
      ] as const) {
        expect(Boolean(document.querySelector(selector)), selector).toBe(visible)
      }
      expect(node_at(`items`)?.querySelector(`.node-key`)?.textContent).toContain(
        `"items"`,
      )

      const nested = node_at(`items.nested`)
      await click(nested)
      expect(Boolean(document.querySelector(`.path-breadcrumb`))).toBe(ui.path !== false)
      const menu_event = mouse(`contextmenu`, { cancelable: true })
      fire(nested, menu_event)
      expect(menu_event.defaultPrevented).toBe(ui.node_actions !== false)
      expect(Boolean(document.querySelector(`[role="menu"]`))).toBe(
        ui.node_actions !== false,
      )
      await click(nested?.querySelector(`.collapse-toggle`))
      expect(nested?.getAttribute(`aria-expanded`)).toBe(`true`)
      expect(nested?.querySelector(`.json-value.string`)?.textContent?.trim()).toBe(
        `"test"`,
      )
      expect(nested?.querySelector(`.json-value.number`)?.textContent?.trim()).toBe(`42`)
    },
  )

  it.each([
    [`hello`, `string`, `"hello"`],
    [42, `number`, `42`],
    [true, `boolean`, `true`],
    [null, `null`, `null`],
    [undefined, `undefined`, `undefined`],
    [BigInt(9007199254740991), `bigint`, `9007199254740991n`],
    [new Date(`2024-01-15T10:30:00.000Z`), `date`, `2024-01-15T10:30:00.000Z`],
    [/test/gi, `regexp`, `/test/gi`],
    [new Error(`Something failed`), `error`, `Error: Something failed`],
    [Symbol(`description`), `symbol`, `Symbol(description)`],
    [function example_fn() {}, `function`, `ƒ example_fn()`],
    [`<div>html</div>`, `string`, `"<div>html</div>"`],
  ])(`renders leaf %p with class %s as %p`, (value, css_class, expected) => {
    mount_expanded({ value: { test: value } })
    const value_el = doc_query(`.json-value`)
    expect(value_el.classList.contains(css_class)).toBe(true)
    expect(value_el.textContent?.trim()).toBe(expected)
  })

  it.each([
    [`just a string`, `"just a string"`],
    [null, `null`],
  ])(`renders primitive root %p`, (value, expected) => {
    mount_expanded({ value })
    expect(doc_query(`.json-value`).textContent?.trim()).toBe(expected)
  })

  it(`uses [] for arrays, {} for objects and sorts keys with sort_keys`, () => {
    mount_expanded({
      value: { zebra: [1], apple: { a: 1 }, 'key-with-dash': 2 },
      sort_keys: true,
    })
    expect(texts(`.bracket`)).toEqual([`{`, `{`, `}`, `[`, `]`, `}`])
    expect(texts(`.node-key`).map((key) => key?.replaceAll(`"`, ``))).toEqual([
      `apple`,
      `a`,
      `key-with-dash`,
      `zebra`,
      `0`,
    ])
  })

  it.each([
    [{ arr: [1, 2, 3, 4, 5] }, `Array(5)`],
    [{ obj: { a: 1, b: 2 } }, `{2 keys}`],
    [{ empty: [] }, `Array(0)`],
    [{ empty: {} }, `{0 keys}`],
    [{ m: new Map([[`a`, 1]]) }, `Map(1)`],
    [{ s: new Set([1, 2, 3, 4]) }, `Set(4)`],
  ])(`collapsed %j previews as %p with a byte-size hint`, (value, expected) => {
    mount_expanded({ value, default_fold_level: 1 })
    expect(doc_query(`.preview`).textContent?.trim()).toBe(expected)
    expect(doc_query(`.size-hint`).textContent?.trim()).toMatch(/^\d+ B$/)
  })

  it(`renders Map entries as key/value pairs and Set members by index`, () => {
    const nested = new Map([[`inner`, new Set([{ deep: true }])]])
    mount_expanded({ value: { nested }, default_fold_level: 10 })
    expect(node_at(`nested[0].key`)?.textContent).toContain(`"inner"`)
    expect(node_at(`nested[0].value[0].deep`)?.textContent).toContain(`true`)
  })

  it(`truncates long strings behind an expand button`, async () => {
    mount_expanded({ value: { long: `a`.repeat(300) }, max_string_length: 50 })
    const value_el = doc_query(`.json-value`)
    expect(value_el.textContent).toContain(`"${`a`.repeat(50)}..."`)
    await click(`.expand-btn`)
    expect(value_el.textContent).toContain(`"${`a`.repeat(300)}"`)
  })

  it.each([
    [`https://example.com`, `https://example.com/`],
    // already percent-encoded URLs must not be encoded twice (%20 -> %2520)
    [`  https://example.com/a%20b?q=%C3%A9  `, `https://example.com/a%20b?q=%C3%A9`],
    [`not a url`, null],
  ])(`URL auto-link for %p -> %s`, (text, href) => {
    mount_expanded({ value: { link: text } })
    const link = document.querySelector<HTMLAnchorElement>(`.url-link`)
    expect(link?.href ?? null).toBe(href)
    if (link) {
      expect(link.target).toBe(`_blank`)
      expect(link.rel).toBe(`noopener noreferrer`)
    }
  })

  it.each([`#fff`, `hello`])(`color swatch for %p`, (color) => {
    mount_expanded({ value: { color } })
    const swatch = document.querySelector<HTMLSpanElement>(`.color-swatch`)
    expect(Boolean(swatch)).toBe(color !== `hello`)
    if (swatch) expect(swatch.style.background).not.toBe(``)
  })

  it(`marks expanded nodes at depth <= 2 as sticky headers`, () => {
    mount_expanded({ value: { a: { b: { c: { d: 1 } } } } })
    expect(paths_of(`.sticky-header`)).toEqual([``, `a`, `a.b`])
  })
})

describe(`folding`, () => {
  it.each([
    [
      `default_fold_level`,
      { level1: { level2: { level3: `deep` } } },
      { default_fold_level: 1 },
      `{1 key}`,
    ],
    [
      `auto_fold_arrays`,
      Array.from({ length: 15 }, (_, idx) => idx),
      { auto_fold_arrays: 10 },
      `Array(15)`,
    ],
    [
      `auto_fold_objects`,
      Object.fromEntries(Array.from({ length: 25 }, (_, idx) => [`key${idx}`, idx])),
      { auto_fold_objects: 20 },
      `{25 keys}`,
    ],
  ])(
    `%s collapses nodes and the toggle re-expands them`,
    async (_name, value, props, preview) => {
      mount_expanded({ value, ...props })
      const collapsed = doc_query(`.json-node.collapsed`)
      const own_preview = () =>
        collapsed.querySelector(`:scope > .node-content > .preview`)
      expect(collapsed.getAttribute(`aria-expanded`)).toBe(`false`)
      expect(own_preview()?.textContent?.trim()).toBe(preview)

      await click(collapsed.querySelector(`.collapse-toggle`))
      expect(collapsed.getAttribute(`aria-expanded`)).toBe(`true`)
      expect(own_preview()).toBeNull()
    },
  )

  // children in pages of 100; the default 250 hides matches past the first page
  const wide = (prefix: string, length = 250) =>
    Object.fromEntries(
      Array.from({ length }, (_, idx) => [`key${idx}`, `${prefix}${idx}`]),
    )
  const rendered_children = () =>
    document.querySelectorAll(`.json-tree-content > .json-node > .children > .json-node`)
      .length
  const more_labels = () => texts(`.more-children button`)

  it(`mounts long containers in pages of 100 that grow by a page or to the whole list`, async () => {
    const value = wide(`v`, 350)
    const read_last = vi.fn(() => `v349`)
    Object.defineProperty(value, `key349`, { get: read_last })
    mount_expanded({ value, auto_fold_objects: Infinity })
    expect(read_last).not.toHaveBeenCalled()
    expect(rendered_children()).toBe(100)
    expect(more_labels()).toEqual([`Show 100 more`, `Show all 350`])
    // the last rendered child is not the container's last, so it keeps its comma
    expect(node_at(`key99`)?.querySelector(`.comma`)).not.toBeNull()

    await click(`.more-children button`)
    expect(rendered_children()).toBe(200)
    expect(more_labels()).toEqual([`Show 100 more`, `Show all 350`])

    await click(document.querySelectorAll(`.more-children button`)[1])
    expect(rendered_children()).toBe(350)
    expect(read_last).toHaveBeenCalledOnce()
    expect(more_labels()).toEqual([])
    expect(node_at(`key349`)?.querySelector(`.comma`)).toBeNull()
  })

  it.each([``, `data.json`, `my-file[raw]`])(
    `reveals paginated search matches in %s`,
    async (root_label) => {
      mount_tree({
        value: { ...wide(`val`), key230: { target: `val230` } },
        root_label,
        default_fold_level: 1,
        auto_fold_objects: Infinity,
      })
      const match_path = `${root_label ? `${root_label}.` : ``}key230.target`
      expect(node_at(match_path)).toBeNull()
      await type_search(`val230`, `1 of 1`)
      expect(node_at(match_path)?.classList.contains(`current-match`)).toBe(true)
      expect(rendered_children()).toBe(231)
      expect(more_labels()).toEqual([`Show 19 more`])
    },
  )

  it(`clicking a collapsed key expands it, clicking an expanded key copies its value`, async () => {
    const write_text = mock_clipboard_write()
    mount_expanded({ value: { nested: { deep: 42 } }, default_fold_level: 1 })
    expect(node_at(`nested.deep`)).toBeNull()
    expect(doc_query(`.node-key`).classList.contains(`collapsed`)).toBe(true) // ▸ hint
    key_reads.count = 0
    await click(`.node-key`)
    expect(node_at(`nested.deep`)).toBeInstanceOf(HTMLElement)
    // the unfolded node rechecks its 2 fold sets, its new child its 3 keys; the root none
    expect(key_reads.count).toBe(5)
    expect(doc_query(`.node-key`).classList.contains(`collapsed`)).toBe(false) // ⧉ hint
    expect(write_text).not.toHaveBeenCalled()

    await click(`.node-key`)
    expect(write_text).toHaveBeenCalledWith(`{\n  "deep": 42\n}`)
  })

  it(`header buttons expand all, collapse all and collapse to a level`, async () => {
    mount_tree({ value: { a: { b: { c: 1 } } }, default_fold_level: 5 })
    const [expand_all, collapse_all, level_1] = control_group(1)
    const expanded_paths = () => paths_of(`[aria-expanded="true"]`)
    expect(expanded_paths()).toEqual([``, `a`, `a.b`])

    // the root stays open so the tree never collapses to a single preview line
    await click(collapse_all)
    expect(expanded_paths()).toEqual([``])
    expect(doc_query(`.preview`).textContent?.trim()).toBe(`{1 key}`)

    await click(expand_all)
    expect(expanded_paths()).toEqual([``, `a`, `a.b`])

    await click(level_1)
    expect(expanded_paths()).toEqual([``])
  })

  // an unlabeled root's path is empty, and 12 items auto-fold it
  it(`expand all and search open a folded unlabeled root`, async () => {
    const value = Array.from({ length: 12 }, (_, idx) => ({ name: `item ${idx}` }))
    for (const reveal of [
      () => click(control_group(1)[0]),
      () => type_search(`item 3`, `1 of 1`),
    ]) {
      const unmount = mount_tree({ value })
      expect(node_at(`[3].name`)).toBeNull()
      await reveal()
      expect(node_at(`[3].name`)).toBeInstanceOf(HTMLElement)
      await unmount()
    }
  })

  it.each([
    [`expands a collapsed`, 1, [`a.b.c`, `a.d`]],
    [`collapses an expanded`, 10, []],
  ])(`double-click %s subtree`, async (_desc, default_fold_level, rendered_after) => {
    mount_expanded({ value: { a: { b: { c: 1 }, d: 2 } }, default_fold_level })
    fire(node_at(`a`), mouse(`dblclick`))
    await tick()
    expect(
      [node_at(`a.b.c`), node_at(`a.d`)].flatMap((el) => el?.dataset.path ?? []),
    ).toEqual(rendered_after)
  })

  it(`double-click on the unlabeled root toggles every descendant`, async () => {
    mount_expanded({ value: { a: { b: { c: 1 }, d: 2 } }, default_fold_level: 10 })
    const root = node_at(``)
    fire(root, mouse(`dblclick`))
    await tick()
    expect(root?.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(node_at(`a`)).toBeNull()
    fire(root, mouse(`dblclick`))
    await tick()
    expect(node_at(`a`)?.getAttribute(`aria-expanded`)).toBe(`true`)
    expect(node_at(`a.b.c`)).toBeInstanceOf(HTMLElement)
  })

  it(`⊟ collapses children while keeping the node itself open`, async () => {
    mount_expanded({ value: { outer: { inner: { deep: 1 } } } })
    expect(doc_query(`.collapse-level-btn`).textContent?.trim()).toBe(`⊟`)
    await click(node_at(`outer`)?.querySelector(`.collapse-level-btn`))
    expect(node_at(`outer`)?.getAttribute(`aria-expanded`)).toBe(`true`)
    expect(node_at(`outer.inner`)?.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(node_at(`outer.inner.deep`)).toBeNull()
  })

  it(`honors a bound plain Set of collapsed_paths and keeps tracking after toggles`, async () => {
    const collapsed = new Set([`nested`])
    mount_expanded({
      value: { nested: { a: 1 }, other: { b: 2 } },
      collapsed_paths: collapsed,
    })
    expect(node_at(`nested`)?.classList.contains(`collapsed`)).toBe(true)
    expect(node_at(`other`)?.classList.contains(`collapsed`)).toBe(false)
    await click(node_at(`other`)?.querySelector(`.collapse-toggle`))
    expect(node_at(`other`)?.classList.contains(`collapsed`)).toBe(true)
    await click(node_at(`nested`)?.querySelector(`.collapse-toggle`))
    expect(node_at(`nested`)?.classList.contains(`collapsed`)).toBe(false)
  })

  it(`preserves search state and prunes invalid collapsed paths on value replacement`, async () => {
    render(JsonTreeReplacementHarness, {})
    const collapsed_count = () => doc_query(`[data-testid="collapsed-count"]`).textContent
    await type_search(`findme`, `1 of 1`)
    const search_input = doc_query<HTMLInputElement>(`.search-input`)
    expect(search_input.value).toBe(`findme`)

    await click(`[data-testid="replace-json"]`)
    expect(search_input.value).toBe(`findme`)
    expect(document.querySelector(`.json-value.changed`)).toBeNull()

    await click(node_at(`nested`)?.querySelector(`.collapse-toggle`))
    expect(collapsed_count()).toBe(`1`)
    await click(`[data-testid="replace-flat-json"]`)
    expect(collapsed_count()).toBe(`0`)
  })

  it(`flashes a leaf that changes from undefined`, () => {
    const value = $state<{ leaf?: number }>({ leaf: undefined })
    mount_expanded({ value })
    expect(document.querySelector(`.json-value.changed`)).toBeNull()
    value.leaf = 1
    flushSync()
    expect(document.querySelector(`.json-value.changed`)?.textContent).toContain(`1`)
  })

  // The un-flash timer hung off an effect cleanup rerunning on every ctx.settings change, so a
  // toggle mid-flash cancelled it without rescheduling and the node stayed highlighted
  it(`un-flashes a changed value even when a setting is toggled mid-flash`, async () => {
    vi.useFakeTimers()
    render(JsonTreeReplacementHarness, {})
    const flashing = () => document.querySelector(`.json-value.changed`)
    await click(`[data-testid="mutate-leaf"]`)
    expect(flashing()).not.toBeNull()
    vi.advanceTimersByTime(500)
    await click(control_group(0)[0]) // T: show data types
    expect(flashing()).not.toBeNull()
    vi.advanceTimersByTime(600)
    flushSync()
    expect(flashing()).toBeNull()
  })
})

describe(`header toggles`, () => {
  it(`T and # toggle type annotations and array indices from their initial props`, async () => {
    // counts reads of the array's elements, i.e. a node re-listing its children
    let array_reads = 0
    const value = new Proxy([`a`, `b`, `c`], {
      get: (target, key) => {
        if (typeof key === `string` && /^\d+$/.test(key)) array_reads++
        return Reflect.get(target, key)
      },
    })
    mount_tree({
      value,
      default_fold_level: 5,
      show_data_types: true,
      show_array_indices: false,
    })
    const [type_toggle, index_toggle] = control_group(0)
    const state = () => [
      type_toggle.classList.contains(`active`),
      index_toggle.classList.contains(`active`),
      document.querySelectorAll(`.type-annotation`).length,
      document.querySelectorAll(`.array-index .index`).length,
    ]
    expect([type_toggle.textContent, index_toggle.textContent]).toEqual([`T`, `#`])
    expect(state()).toEqual([true, false, 3, 0])
    array_reads = 0
    await click(type_toggle)
    await click(index_toggle)
    expect(state()).toEqual([false, true, 0, 3])
    // only a sort_keys change re-lists a node's children
    expect(array_reads).toBe(0)
  })
})

describe(`copy and download`, () => {
  it(`copy-all writes the JSON, shows feedback and fires on_copy`, async () => {
    const write_text = mock_clipboard_write()
    const on_copy = vi.fn()
    const value = { name: `test`, count: 42, nested: { a: 1 } }
    mount_tree({ value, on_copy })
    const [copy_btn] = control_group(2)

    await click(copy_btn)
    const copied_text = write_text.mock.calls[0][0]
    expect(JSON.parse(copied_text)).toEqual(value)
    expect(doc_query(`.copy-toast`).textContent).toBe(`Copied!`)
    expect(on_copy).toHaveBeenCalledWith(`[root]`, copied_text)
  })

  it(`shows error feedback when the clipboard write fails`, async () => {
    const write_text = mock_clipboard_write(new Error(`Clipboard error`))
    mount_tree({ value: { a: 1 } })
    control_group(2)[0].click()
    await vi.waitFor(() => expect(write_text).toHaveBeenCalled())
    flushSync()
    await tick()
    expect(doc_query(`.copy-toast[data-error]`).textContent).toBe(`Copy failed`)
  })

  it.each([
    [{ name: `test`, count: 42 }, undefined, /^data-\d{4}-\d{2}-\d{2}\.json$/, true],
    [{ a: 1 }, `my-custom-data.json`, /^my-custom-data\.json$/, false],
    [`string value`, undefined, /^data-/, false],
  ])(`downloads %j as %s`, async (value, download_filename, filename_re, override) => {
    vi.useFakeTimers()
    const mock_download = vi.fn()
    if (override) onTestFinished(set_download_handler(mock_download))
    const create_url = vi.spyOn(URL, `createObjectURL`).mockReturnValue(`blob:download`)
    const revoke_url = vi.spyOn(URL, `revokeObjectURL`).mockImplementation(() => {})
    const anchor_click = vi
      .spyOn(HTMLAnchorElement.prototype, `click`)
      .mockImplementation(() => {})
    mount_tree({ value, download_filename })
    await click(control_group(2)[1])
    const blob = create_url.mock.calls[0]?.[0] as Blob | undefined
    const [data, filename, mime_type] = override
      ? mock_download.mock.calls[0]
      : [
          await blob?.text(),
          (anchor_click.mock.instances[0] as HTMLAnchorElement).download,
          blob?.type,
        ]
    // valid JSON even for a string root, which copies verbatim elsewhere
    expect(data).toBe(to_json(value))
    expect(JSON.parse(String(data))).toEqual(value)
    expect(filename).toMatch(filename_re)
    expect(mime_type).toBe(`application/json`)
    expect(revoke_url).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(0)
    expect(revoke_url).toHaveBeenCalledTimes(override ? 0 : 1)
    if (!override) expect(revoke_url).toHaveBeenCalledWith(`blob:download`)
  })

  // beside the copied value, centered on its row, not at the pointer
  it(`clicking a value copies it with feedback beside it and fires on_copy`, async () => {
    const write_text = mock_clipboard_write()
    const on_copy = vi.fn()
    mount_expanded({ value: { name: `test` }, on_copy })
    const value_el = doc_query(`.json-value`)
    value_el.getBoundingClientRect = () => new DOMRect(30, 50, 70, 20)
    fire(value_el, mouse(`click`, { clientX: 40, clientY: 55 }))
    await vi.waitFor(() => expect(on_copy).toHaveBeenCalledWith(`name`, `test`))
    expect(write_text).toHaveBeenCalledWith(`test`)
    const { textContent, style } = doc_query(`.copy-toast`)
    expect([textContent, style.left, style.top]).toEqual([`Copied!`, `106px`, `60px`])
  })

  // every copy trigger shows its feedback beside the element it copied, never in a corner
  const name_row = () => node_at(`name`)?.querySelector(`:scope > .node-content`) ?? null
  it.each<[string, () => Promise<void> | void, () => Element | null]>([
    [
      `Enter on a focused leaf`,
      () => {
        fire(node_at(`name`), mouse(`click`)) // focuses the node without copying
        press(node_at(`name`), `Enter`)
      },
      name_row,
    ],
    [
      `middle-click on a node row`,
      () => fire(node_at(`name`), mouse(`auxclick`, { button: 1 })),
      name_row,
    ],
    [
      `Enter on a value`,
      () => press(doc_query(`.json-value`), `Enter`),
      () => doc_query(`.json-value`),
    ],
    [
      `context menu Copy value`,
      async () => {
        fire(node_at(`name`), mouse(`contextmenu`))
        await tick()
        const copy = [
          ...document.querySelectorAll<HTMLButtonElement>(`[role="menuitem"]`),
        ].find((btn) => btn.textContent?.includes(`Copy value`))
        fire(copy, mouse(`click`))
      },
      name_row,
    ],
    [
      `Ctrl+C on a selection`,
      () => {
        fire(node_at(`name`), mouse(`click`, { ctrlKey: true }))
        press(tree(), `c`, { ctrlKey: true })
      },
      name_row,
    ],
  ])(`%s anchors the copy feedback to what it copied`, async (_desc, act, anchor_of) => {
    mock_clipboard_write()
    mount_expanded({ value: { name: `test` } })
    const anchor = anchor_of()
    if (!anchor) throw new Error(`no anchor element`)
    anchor.getBoundingClientRect = () => new DOMRect(30, 50, 70, 20)
    await act()
    await vi.waitFor(() => expect(document.querySelector(`.copy-toast`)).not.toBeNull())
    const { left, top } = doc_query(`.copy-toast`).style
    expect([left, top]).toEqual([`106px`, `60px`])
  })

  it(`Shift+click and middle-click on a key or node row copy only that path`, async () => {
    const write_text = mock_clipboard_write()
    mount_expanded({ value: { my_key: { inner: 1 } } })
    fire(
      node_at(`my_key.inner`)?.querySelector(`.node-key`),
      mouse(`click`, { shiftKey: true }),
    )
    fire(node_at(`my_key`)?.querySelector(`.node-key`), mouse(`auxclick`, { button: 1 }))
    // middle-click on the nested row itself must not bubble into ancestor rows (which would
    // overwrite the clipboard with their paths)
    fire(node_at(`my_key.inner`), mouse(`auxclick`, { button: 1 }))
    await tick()
    expect(write_text.mock.calls.map(([text]) => text)).toEqual([
      `my_key.inner`,
      `my_key`,
      `my_key.inner`,
    ])
  })
})

describe(`search`, () => {
  it(`shows match navigation with wrap-around, clamps when results shrink, Escape clears`, async () => {
    mount_tree({ value: { bar: 1, baz: 2, bat: 3, foo: 4 }, default_fold_level: 5 })
    expect(document.querySelector(`.match-nav`)).toBeNull()

    await type_search(`ba`, `1 of 3`)
    const [prev_btn, next_btn] = document.querySelectorAll<HTMLButtonElement>(`.nav-btn`)
    expect(doc_query(`.current-match`).dataset.path).toBe(`bar`)

    await click(next_btn)
    expect(match_count()).toBe(`2 of 3`)
    expect(doc_query(`.current-match`).dataset.path).toBe(`baz`)
    await click(next_btn)
    await click(next_btn)
    expect(match_count()).toBe(`1 of 3`)
    await click(prev_btn)
    expect(match_count()).toBe(`3 of 3`)

    await type_search(`bat`, `1 of 1`)
    expect(doc_query(`.current-match`).dataset.path).toBe(`bat`)

    const input = doc_query<HTMLInputElement>(`.search-input`)
    press(input, `Escape`)
    await tick()
    expect(input.value).toBe(``)
    expect(document.querySelector(`.match-nav`)).toBeNull()
    expect(document.querySelector(`.current-match`)).toBeNull()
  })

  const key_targets = { tree, input: () => doc_query(`.search-input`) }
  it.each([
    [`F3`, false, `tree`, `2 of 3`],
    [`F3`, true, `tree`, `3 of 3`],
    [`Enter`, false, `input`, `2 of 3`],
    [`Enter`, true, `input`, `3 of 3`],
  ] as const)(
    `%s (shift=%s) on the %s steps matches`,
    async (key, shiftKey, target, expected) => {
      mount_tree({ value: { bar: 1, baz: 2, bat: 3 }, default_fold_level: 5 })
      await type_search(`ba`, `1 of 3`)
      key_reads.count = 0
      press(key_targets[target](), key, { shiftKey })
      await tick()
      expect(match_count()).toBe(expected)
      expect(key_reads.count).toBe(2) // only the old and new match re-check
    },
  )

  it(`expands collapsed ancestors to reveal matches and re-reveals them on navigation`, async () => {
    const scroll_into_view = vi.fn()
    Element.prototype.scrollIntoView = scroll_into_view
    mount_tree({
      value: { outer: { inner: { target: `findme` } }, other: { target: `findme too` } },
      default_fold_level: 1,
    })
    expect(node_at(`outer.inner.target`)).toBeNull()

    await type_search(`findme`, `1 of 2`)
    expect(node_at(`outer.inner.target`)?.classList.contains(`current-match`)).toBe(true)
    expect(node_at(`other.target`)).toBeInstanceOf(HTMLElement)
    expect(scroll_into_view).toHaveBeenCalledTimes(1)

    // Collapsing a match's ancestor hides it; stepping to it expands the ancestor again
    await click(node_at(`other`)?.querySelector(`.collapse-toggle`))
    expect(node_at(`other.target`)).toBeNull()
    press(tree(), `F3`)
    await tick()
    expect(match_count()).toBe(`2 of 2`)
    expect(node_at(`other.target`)?.classList.contains(`current-match`)).toBe(true)
    await vi.waitFor(() => expect(scroll_into_view).toHaveBeenCalledTimes(2))
  })

  it(`a new query restarts at its first match`, async () => {
    mount_tree({ value: { a: 1, ab: 2, abc: 3, abcd: 4 }, default_fold_level: 5 })
    await type_search(`a`, `1 of 4`)
    const input = doc_query<HTMLInputElement>(`.search-input`)
    press(input, `Enter`)
    press(input, `Enter`)
    expect(match_count()).toBe(`3 of 4`)
    // typing and deleting within the debounce window keeps the query, so the match stays
    vi.useFakeTimers({ toFake: [`setTimeout`, `clearTimeout`] })
    await fire_input(input, `ab`, `input`)
    await fire_input(input, `a`, `input`)
    await vi.advanceTimersByTimeAsync(200)
    vi.useRealTimers()
    expect(match_count()).toBe(`3 of 4`)
    await type_search(`ab`, `1 of 3`)
  })

  // The search box sits inside the div carrying the tree's keydown handler, so arrows typed
  // there yanked focus onto a tree node and Ctrl/Cmd+C copied the selection
  it(`leaves keys typed in the search box to the input`, async () => {
    const write_text = mock_clipboard_write()
    mount_tree({ value: { bar: 1, baz: 2, bat: 3 }, default_fold_level: 5 })
    fire(node_at(`bar`), mouse(`click`, { ctrlKey: true }))
    const input = doc_query<HTMLInputElement>(`.search-input`)
    input.focus()
    for (const key of [`ArrowLeft`, `ArrowRight`, `ArrowDown`, `ArrowUp`]) {
      press(input, key)
      expect(document.activeElement).toBe(input)
    }
    press(input, `c`, { ctrlKey: true })
    await tick()
    expect(write_text).not.toHaveBeenCalled()
    // F3 stays global, so it still steps matches while the box has focus
    await type_search(`ba`, `1 of 3`)
    press(input, `F3`)
    await tick()
    expect(match_count()).toBe(`2 of 3`)
  })
})

describe(`keyboard navigation and selection`, () => {
  it(`arrow keys walk nodes in DOM order (clamped), breadcrumb shows the path, on_select fires`, async () => {
    const on_select = vi.fn()
    mount_expanded({ value: { a: { b: 1 }, c: 2 }, on_select })
    const focused_path = () =>
      document.querySelector<HTMLElement>(`.json-node.focused`)?.dataset.path
    press(tree(), `ArrowDown`)
    expect(focused_path()).toBe(``)
    expect(on_select).toHaveBeenLastCalledWith(``, { a: { b: 1 }, c: 2 })
    for (const _ of [1, 2, 3, 4]) press(tree(), `ArrowDown`)
    expect(focused_path()).toBe(`c`)
    expect(on_select).toHaveBeenLastCalledWith(`c`, 2)
    await tick()
    expect(doc_query(`.path-breadcrumb`).textContent?.trim()).toBe(`c`)
    expect(document.activeElement).toBe(node_at(`c`))
    press(tree(), `ArrowUp`)
    press(tree(), `ArrowUp`)
    expect(focused_path()).toBe(`a`)
    expect(on_select).toHaveBeenLastCalledWith(`a`, { b: 1 })
    key_reads.count = 0
    press(tree(), `End`)
    expect(focused_path()).toBe(`c`)
    expect(key_reads.count).toBe(2) // only the nodes losing and gaining focus re-check
    press(tree(), `Home`)
    expect(focused_path()).toBe(``)
  })

  // roving tabindex: before any node is focused no treeitem was tabbable, while every fold
  // toggle was its own tab stop. Collapsing the focused node's ancestor unmounted it and
  // left no tab stop at all.
  it(`exposes exactly one tab stop, the root until a node is focused`, () => {
    mount_tree({ value: { a: { b: 1 }, c: 2 }, default_fold_level: 5 })
    const tab_stops = () =>
      paths_of(`.json-node[tabindex="0"]`).concat(
        [
          ...document.querySelectorAll(`.json-tree-content button:not([tabindex="-1"])`),
        ].map((btn) => btn.className),
      )
    expect(tab_stops()).toEqual([``])
    // tabbing onto the root adopts it, so its keys work before any arrow was pressed
    const root = node_at(``)
    root?.focus()
    flushSync()
    press(root, `Enter`)
    expect(root?.getAttribute(`aria-expanded`)).toBe(`false`)
    press(root, `ArrowRight`)
    expect(root?.getAttribute(`aria-expanded`)).toBe(`true`)
    press(tree(), `End`)
    expect(tab_stops()).toEqual([`c`])

    // collapsing an ancestor via its toggle hands focus (DOM focus too) to that ancestor
    press(tree(), `ArrowUp`)
    expect(document.activeElement).toBe(node_at(`a.b`))
    fire(node_at(`a`)?.querySelector(`.collapse-toggle`), mouse(`click`))
    expect(tab_stops()).toEqual([`a`])
    expect(document.activeElement).toBe(node_at(`a`))

    // Collapse all (which keeps an unlabeled root open) hands it to the outermost collapsed
    // ancestor but leaves DOM focus on the clicked button
    press(node_at(`a`), `ArrowRight`)
    press(tree(), `ArrowDown`)
    expect(tab_stops()).toEqual([`a.b`])
    const collapse_all = control_group(1)[1]
    collapse_all.focus()
    fire(collapse_all, mouse(`click`))
    expect(tab_stops()).toEqual([`a`])
    expect(document.activeElement).toBe(collapse_all)
  })

  // in a widget's shadow root document.activeElement is the host, so a collapse must ask the
  // tree's own root whether DOM focus was on a node before pulling it along
  it(`collapsing a focused node's ancestor in a shadow root moves DOM focus to it`, () => {
    const target = tree_target(`open`)
    render(JsonTree, { value: { a: { b: 1 } }, default_fold_level: 5 }, target)
    const node = (path: string) =>
      tree_query(target, `.json-node[data-path="${CSS.escape(path)}"]`)
    node(`a.b`).focus()
    flushSync()
    fire(node(`a`).querySelector(`.collapse-toggle`), mouse(`click`))
    expect(active_in(target)).toBe(node(`a`))
  })

  it(`click focuses only the clicked node and on_select resolves Map entry paths through their wrapper`, async () => {
    const on_select = vi.fn()
    const value = { m: new Map([[`k`, { deep: `v` }]]) }
    mount_tree({ value, default_fold_level: 10, on_select })
    // a mouse press focuses the node before its click lands, which must not notify twice
    node_at(`m[0].value.deep`)?.focus()
    await click(node_at(`m[0].value.deep`))
    // the click must not bubble into ancestor rows, which would re-focus each of them in
    // turn (ending on the root) and fire on_select once per ancestor
    expect(on_select).toHaveBeenCalledTimes(1)
    expect(on_select).toHaveBeenCalledWith(`m[0].value.deep`, `v`)
    expect(doc_query(`.path-breadcrumb`).textContent?.trim()).toBe(`m[0].value.deep`)
    expect(document.querySelectorAll(`.json-node.focused`)).toHaveLength(1)
    await click(node_at(`m[0]`))
    expect(on_select).toHaveBeenCalledTimes(2)
    expect(on_select).toHaveBeenLastCalledWith(`m[0]`, { key: `k`, value: { deep: `v` } })
  })

  it(`focused node: Enter/Space copy leaves and toggle containers, arrows fold/unfold`, async () => {
    const write_text = mock_clipboard_write()
    mount_expanded({ value: { key: 42, obj: { a: 1 } } })
    press(tree(), `ArrowDown`)
    press(tree(), `ArrowDown`)
    const leaf = node_at(`key`)
    expect(leaf?.classList.contains(`focused`)).toBe(true)
    press(leaf, `Enter`)
    // Enter on the value itself (focusable by click) must not also copy via the focused row
    press(leaf?.querySelector(`.json-value`), `Enter`)
    expect(write_text.mock.calls).toEqual([[`42`], [`42`]])

    press(tree(), `ArrowDown`)
    const container = node_at(`obj`)
    press(container, `ArrowLeft`)
    press(container, `ArrowLeft`) // no-op on a collapsed node
    expect(container?.getAttribute(`aria-expanded`)).toBe(`false`)
    press(container, `ArrowRight`)
    press(container, `ArrowRight`) // no-op on an expanded node
    expect(container?.getAttribute(`aria-expanded`)).toBe(`true`)
    press(container, ` `)
    expect(container?.getAttribute(`aria-expanded`)).toBe(`false`)
    press(container, `c`, { ctrlKey: true })
    await vi.waitFor(() => expect(write_text).toHaveBeenCalledWith(`{\n  "a": 1\n}`))
  })

  it.each([
    [`url`, `.url-link`, 2],
    [`long`, `.expand-btn`, 3],
  ])(
    `Enter/Space on the %s value's %s stays native on its focused row`,
    (key, selector, arrow_downs) => {
      const write_text = mock_clipboard_write()
      mount_expanded({
        value: { url: `https://example.com`, long: `a`.repeat(300) },
        max_string_length: 50,
      })
      for (let idx = 0; idx < arrow_downs; idx++) press(tree(), `ArrowDown`)
      expect(node_at(key)?.classList.contains(`focused`)).toBe(true)
      for (const key_name of [`Enter`, ` `])
        expect(press_key(doc_query(selector), key_name).defaultPrevented).toBe(false)
      expect(write_text).not.toHaveBeenCalled()
    },
  )

  it(`Ctrl+click toggles selection, Shift extends a range, Ctrl+C copies all, Escape clears`, async () => {
    const write_text = mock_clipboard_write()
    mount_expanded({ value: { a: 1, b: 2, c: 3, d: 4 } })
    const selected = () => paths_of(`.json-node.selected`)
    fire(node_at(`b`), mouse(`click`, { ctrlKey: true }))
    expect(selected()).toEqual([`b`])
    expect(node_at(`b`)?.getAttribute(`aria-selected`)).toBe(`true`)
    fire(node_at(`d`), mouse(`click`, { ctrlKey: true, shiftKey: true }))
    expect(selected()).toEqual([`b`, `c`, `d`])
    key_reads.count = 0
    fire(node_at(`c`), mouse(`click`, { metaKey: true }))
    expect(selected()).toEqual([`b`, `d`])
    expect(key_reads.count).toBe(1) // only the deselected node re-checks

    press(tree(), `c`, { ctrlKey: true })
    await vi.waitFor(() => expect(write_text).toHaveBeenCalledWith(`2\n4`))

    press(tree(), `Escape`)
    expect(selected()).toEqual([])
  })
})

describe(`context menu and pinning`, () => {
  it(`opens a flat menu on nodes and leaf values, keeps arrow keys in it, closes on an outside press`, async () => {
    mount_expanded({ value: { key: { a: 1 } } })
    fire(node_at(`key`), mouse(`click`))
    const menu = await open_menu(node_at(`key`))
    expect(menu.getAttribute(`aria-label`)).toBe(`JSON node actions`)
    expect(menu.querySelectorAll(`[role="group"]`)).toHaveLength(0)
    expect(menu_items().map((btn) => btn.textContent?.trim())).toEqual([
      `Copy value`,
      `Copy path`,
      `Collapse all children`,
      `Pin this path`,
    ])
    // focus enters the menu and arrows step through its items, not the tree's nodes
    expect(document.activeElement).toBe(menu_button(`Copy value`))
    press(document.activeElement, `ArrowDown`)
    expect(document.activeElement).toBe(menu_button(`Copy path`))
    expect(paths_of(`.json-node.focused`)).toEqual([`key`])
    fire(document.body, new PointerEvent(`pointerdown`, { bubbles: true, button: 2 }))
    expect(document.querySelector(`[role="menu"]`)).toBeNull()

    await open_menu(doc_query(`.json-value`))
    expect(menu_items().map((btn) => btn.textContent?.trim())).toEqual([
      `Copy value`,
      `Copy path`,
      `Pin this path`,
    ])
  })

  it(`renders the menu inside the tree so its CSS vars reach it, keeping Escape in the menu`, async () => {
    mount_expanded({ value: { key: { a: 1 } }, style: `--action-menu-bg: rgb(1, 2, 3)` })
    fire(node_at(`key`), mouse(`click`, { ctrlKey: true }))
    const menu = await open_menu(node_at(`key`))
    // happy-dom resolves no inherited custom properties, so check the ancestry they follow
    expect(menu.closest(`.json-tree`)).toBe(tree())
    // Escape belongs to the menu: the tree's selection survives it
    press(document.activeElement, `Escape`)
    expect(paths_of(`.json-node.selected`)).toEqual([`key`])
  })

  it(`copies value/path and folds children from the menu`, async () => {
    const write_text = mock_clipboard_write()
    mount_expanded({ value: { key: { a: { b: 1 } } } })
    await open_menu(node_at(`key`))
    await click(menu_button(`Copy path`))
    await open_menu(node_at(`key.a.b`))
    await click(menu_button(`Copy value`))
    await vi.waitFor(() =>
      expect(write_text.mock.calls.map(([text]) => text)).toEqual([`key`, `1`]),
    )

    await open_menu(node_at(`key`))
    await click(menu_button(`Collapse all children`))
    expect(node_at(`key`)?.getAttribute(`aria-expanded`)).toBe(`true`)
    expect(node_at(`key.a`)?.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(node_at(`key.a.b`)).toBeNull()
    await open_menu(node_at(``))
    await click(menu_button(`Collapse all children`))
    expect(node_at(`key`)?.getAttribute(`aria-expanded`)).toBe(`false`)
    await open_menu(node_at(`key`))
    await click(menu_button(`Expand all children`))
    expect(node_at(`key.a.b`)).toBeInstanceOf(HTMLElement)
  })

  // the documented edit flow (value = set_at_path(value, ...)) passes a new root per edit
  it(`keeps expansion, focus, selection and pins whose paths survive a new value`, async () => {
    const props = $state<ComponentProps<typeof JsonTree>>({
      value: { a: { b: { c: 1 }, d: 2 } },
      ui: { header: false },
      default_fold_level: 1,
    })
    mount_tree(props)
    await click(node_at(`a`)?.querySelector(`.collapse-toggle`))
    await click(node_at(`a.b`)?.querySelector(`.collapse-toggle`))
    fire(node_at(`a.b.c`), mouse(`click`))
    for (const path of [`a.b.c`, `a.d`]) {
      fire(node_at(path), mouse(`click`, { ctrlKey: true }))
      await open_menu(node_at(path))
      await click(menu_button(`Pin this path`))
    }
    props.value = set_at_path(props.value, `a`, { b: { c: 5 } })
    await tick()
    expect(paths_of(`.json-node:not(.collapsed)`)).toEqual([``, `a`, `a.b`, `a.b.c`])
    expect(paths_of(`.json-node.focused`)).toEqual([`a.b.c`])
    expect(paths_of(`.json-node.selected`)).toEqual([`a.b.c`])
    expect(doc_query(`.pinned-panel`).textContent).toContain(`Pinned (1)`)
  })

  // paths are kept by existence, not value, and the unlabeled root (path ``) is a path too
  it(`keeps undefined-valued and root paths across a new value, hoisting focus an auto-fold hides`, async () => {
    const props = $state<ComponentProps<typeof JsonTree>>({
      // oxlint-disable-next-line no-sparse-arrays -- a hole renders as an undefined child
      value: { a: { u: undefined, n: 1 }, list: [1, , 3] },
      ui: { header: false },
      default_fold_level: 5,
      auto_fold_objects: 3,
    })
    mount_tree(props)
    const replace = (patch: object) => {
      props.value = { ...(props.value as object), ...patch }
      return tick()
    }
    for (const path of [`a.u`, `list[1]`]) {
      fire(node_at(path), mouse(`click`))
      await replace({})
      expect(paths_of(`.json-node.focused`)).toEqual([path])
    }
    // `a` grows past auto_fold_objects: its focused child unmounts, so focus moves up to `a`
    fire(node_at(`a.n`), mouse(`click`))
    await replace({ a: { u: undefined, n: 1, p: 2, q: 3 } })
    expect(node_at(`a`)?.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(paths_of(`.json-node.focused`)).toEqual([`a`])
    expect(paths_of(`.json-node[tabindex="0"]`)).toEqual([`a`])
    // an explicitly collapsed unlabeled root stays collapsed
    await click(node_at(``)?.querySelector(`.collapse-toggle`))
    await replace({ b: 1 })
    expect(node_at(``)?.getAttribute(`aria-expanded`)).toBe(`false`)
  })

  it(`hoists focus out of an ancestor a lowered fold level folds`, async () => {
    let fold_level = $state(5)
    mount_tree({
      value: { a: { b: { c: 1 } } },
      ui: { header: false },
      get default_fold_level() {
        return fold_level
      },
    })
    fire(node_at(`a.b.c`), mouse(`click`))
    fold_level = 1
    await tick()
    expect(node_at(`a`)?.getAttribute(`aria-expanded`)).toBe(`false`)
    expect(paths_of(`.json-node.focused`)).toEqual([`a`])
  })

  it(`pins paths into a panel that copies, unpins and clears`, async () => {
    const write_text = mock_clipboard_write()
    const node_actions = fromStore(writable(true))
    mount_tree({
      value: { a: 1, b: { c: 2 } },
      get ui() {
        return { header: false, node_actions: node_actions.current }
      },
      default_fold_level: 5,
    })
    await open_menu(node_at(`a`))
    await click(menu_button(`Pin this path`))
    await open_menu(node_at(`b`))
    await click(menu_button(`Pin this path`))
    await open_menu(node_at(`b`))
    node_actions.current = false
    flushSync()
    expect(document.querySelector(`.pinned-panel, [role="menu"]`)).toBeNull()
    node_actions.current = true
    flushSync()
    expect(document.querySelector(`[role="menu"]`)).toBeNull()
    const panel = doc_query(`.pinned-panel`)
    expect(panel.textContent).toContain(`Pinned (2)`)
    expect(texts(`.pinned-value`, panel)).toEqual([`1`, `{1 key}`])
    await open_menu(node_at(`a`))
    expect(menu_button(`Unpin this path`)).toBeInstanceOf(HTMLButtonElement)
    await click(menu_button(`Unpin this path`))
    expect(panel.textContent).toContain(`Pinned (1)`)

    await click(panel.querySelector(`.pinned-path`))
    await vi.waitFor(() => expect(write_text).toHaveBeenCalledWith(`{\n  "c": 2\n}`))
    await click(panel.querySelector(`.unpin-btn`))
    expect(document.querySelector(`.pinned-panel`)).toBeNull()
  })
})

describe(`diff mode`, () => {
  it.each([
    [`added`, { a: 1, b: 2 }, { a: 1 }, [`b`]],
    [`changed`, { a: 99 }, { a: 1 }, [`a`]],
    [`no`, { a: 1 }, undefined, []],
  ])(`marks %s values`, (status, value, compare_value, marked_paths) => {
    mount_expanded({ value, compare_value })
    const selector = `.diff-added, .diff-changed, .ghost`
    expect(paths_of(selector)).toEqual(marked_paths)
    for (const el of document.querySelectorAll(selector))
      expect(el.classList.contains(`diff-${status}`)).toBe(true)
  })

  it.each([``, `data.json`, `data[raw]`, `quote"\\file`])(
    `shows removed children under verbatim root label %s`,
    (root_label) => {
      mount_expanded({
        value: { nested: { a: 1 } },
        compare_value: { nested: { a: 1, removed_key: `gone` }, removed: 2 },
        root_label,
      })
      const ghost = doc_query(`.json-node .json-node .ghost`)
      expect(ghost.textContent).toContain(`removed_key`)
      expect(ghost.textContent).toContain(`"gone"`)
      expect(ghost.dataset.path).toBe(
        `${root_label ? `${root_label}.` : ``}nested.removed_key`,
      )
      expect(document.querySelectorAll(`.ghost`)).toHaveLength(2)
    },
  )
})

describe(`inline editing`, () => {
  test.each([1, `1`, `null`, `true`, ``, ` 123 `, null, true, -0])(
    `leaves %j unchanged on blur, commits changed text, and cancels on Escape`,
    async (original) => {
      const on_change = vi.fn()
      mount_expanded({ value: { n: original, s: `x` }, editable: true, on_change })
      fire(node_at(`n`)?.querySelector(`.json-value`), mouse(`dblclick`))
      await tick()
      fire(doc_query(`.edit-input`), new FocusEvent(`blur`))
      expect(on_change).not.toHaveBeenCalled()
      fire(node_at(`n`)?.querySelector(`.json-value`), mouse(`dblclick`))
      await tick()
      const input = doc_query<HTMLInputElement>(`.edit-input`)
      await fire_input(input, `42`, `input`)
      for (const key of [`Enter`, `Escape`]) {
        press(input, key, { isComposing: true })
        expect(document.querySelector(`.edit-input`)).toBe(input)
        expect(on_change).not.toHaveBeenCalled()
      }
      press(input, `Enter`)
      expect(on_change).toHaveBeenCalledWith(`n`, 42, original)

      fire(node_at(`s`)?.querySelector(`.json-value`), mouse(`dblclick`))
      await tick()
      press(doc_query(`.edit-input`), `Escape`)
      expect(document.querySelector(`.edit-input`)).toBeNull()
      expect(on_change).toHaveBeenCalledTimes(1)
    },
  )

  test.each([undefined, 123n, new Date(), () => 1, NaN, -Infinity])(
    `does not offer inline editing for %s`,
    (value) => {
      const on_change = vi.fn()
      mount_tree({ value, editable: true, on_change })
      const leaf = doc_query(`.json-value`)
      expect(leaf.title).toBe(``)
      fire(leaf, mouse(`dblclick`))
      expect(document.querySelector(`.edit-input`)).toBeNull()
      expect(on_change).not.toHaveBeenCalled()
    },
  )

  test(`a value update inside the click-to-copy delay does not cancel the pending copy`, async () => {
    mock_clipboard_write()
    const on_copy = vi.fn()
    render(JsonTreeReplacementHarness, { editable: true, on_change: vi.fn(), on_copy })
    fire(node_at(`nested.findme`)?.querySelector(`.json-value`), mouse(`click`))
    // live data: the leaf re-renders with a new value before the 250 ms copy delay elapses
    await click(`[data-testid="replace-json"]`)
    await vi.waitFor(() => expect(on_copy).toHaveBeenCalledWith(`nested.findme`, `new`))
  })
})

describe(`unmount`, () => {
  test(`pending search debounce timer is cleared`, async () => {
    vi.useFakeTimers()
    const unmount_tree = mount_tree({ value: { a: 1 } })
    await fire_input(doc_query<HTMLInputElement>(`.search-input`), `a`, `input`)
    await vi.advanceTimersByTimeAsync(0) // flush mount-time zero-delay work
    expect(vi.getTimerCount()).toBe(1)
    await unmount_tree()
    expect(vi.getTimerCount()).toBe(0)
  })
})

test.each([5, Infinity])(
  `a cyclic value renders [Circular] instead of recursing (default_fold_level=%s)`,
  (default_fold_level) => {
    const list: unknown[] = []
    const value: Record<string, unknown> = { a: 1, list }
    value.self = value
    list.push(value, { back: value })
    mount_tree({ value, default_fold_level })

    for (const path of [`self`, `list[0]`, `list[1].back`])
      expect(node_at(path)?.textContent).toContain(`[Circular]`)
    // a circular leaf has no toggle and no children
    expect(node_at(`self`)?.querySelector(`.collapse-toggle, .children`)).toBeNull()
  },
)

describe(`labels`, () => {
  const new_label = `⟦label⟧`
  const as_label = () => new_label
  const base_value = { obj: { a: 1 }, url: `https://example.com`, long: `x`.repeat(30) }
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  // 250 children: one 100-child page shown, then both paging buttons
  const paged = {
    value: { arr: Array.from({ length: 250 }, (_, idx) => idx) },
    auto_fold_arrays: Infinity,
  }
  const menu_on_obj = () => open_menu(node_at(`obj`))
  const pin_obj = async () => {
    await menu_on_obj()
    await click(menu_button(`Pin this path`))
  }
  // the tooltip attachment strips a title into its popover, which opens on focus
  const show_tooltip = async (target: Element | null | undefined) => {
    fire(target, new FocusEvent(`focusin`, { bubbles: true }))
    await tick()
  }
  const header_tooltip = (group_idx: number, btn_idx: number) => () =>
    show_tooltip(control_group(group_idx)[btn_idx])
  const search = () => type_search(`a`)
  type LabelCase = [
    Partial<JsonTreeLabels>,
    Partial<ComponentProps<typeof JsonTree>>,
    (() => Promise<unknown>)?,
  ]
  const label_cases = {
    tree: [{ tree: new_label }, {}],
    search: [{ search: new_label }, {}],
    search_placeholder: [{ search_placeholder: new_label }, {}],
    clear_search: [
      { clear_search: new_label },
      {},
      () => fire_input(doc_query<HTMLInputElement>(`.search-input`), `a`, `input`),
    ],
    previous_match: [{ previous_match: new_label }, {}, search],
    next_match: [{ next_match: new_label }, {}, search],
    match_position: [{ match_position: as_label }, {}, search],
    show_data_types: [{ show_data_types: new_label }, {}, header_tooltip(0, 0)],
    hide_data_types: [
      { hide_data_types: new_label },
      { show_data_types: true },
      header_tooltip(0, 0),
    ],
    show_array_indices: [
      { show_array_indices: new_label },
      { show_array_indices: false },
      header_tooltip(0, 1),
    ],
    hide_array_indices: [{ hide_array_indices: new_label }, {}, header_tooltip(0, 1)],
    expand_all: [{ expand_all: new_label }, {}],
    collapse_all: [{ collapse_all: new_label }, {}],
    collapse_to_level: [{ collapse_to_level: as_label }, {}, header_tooltip(1, 2)],
    copy_json: [{ copy_json: new_label }, {}],
    download_json: [{ download_json: new_label }, {}],
    copied: [
      { copied: new_label },
      {},
      async () => {
        mock_clipboard_write()
        await click(control_group(2)[0])
      },
    ],
    copy_failed: [
      { copy_failed: new_label },
      {},
      async () => {
        const write_text = mock_clipboard_write(new Error(`denied`))
        await click(control_group(2)[0])
        await vi.waitUntil(() => write_text.mock.calls.length > 0)
        await tick()
      },
    ],
    copy_focused_path: [
      { copy_focused_path: new_label },
      {},
      async () => {
        fire(node_at(`obj`), mouse(`click`))
        await show_tooltip(document.querySelector(`.copy-path-btn`))
      },
    ],
    pinned: [{ pinned: as_label }, {}, pin_obj],
    clear_pinned: [{ clear_pinned: new_label }, {}, pin_obj],
    copy_pinned_value: [
      { copy_pinned_value: new_label },
      {},
      async () => {
        await pin_obj()
        await show_tooltip(document.querySelector(`.pinned-path`))
      },
    ],
    unpin: [{ unpin: new_label }, {}, pin_obj],
    unpin_path: [{ unpin_path: as_label }, {}, pin_obj],
    node_actions: [{ node_actions: new_label }, {}, menu_on_obj],
    copy_value: [{ copy_value: new_label }, {}, menu_on_obj],
    copy_path: [{ copy_path: new_label }, {}, menu_on_obj],
    expand_children: [
      { expand_children: new_label },
      { default_fold_level: 1 },
      menu_on_obj,
    ],
    collapse_children: [{ collapse_children: new_label }, {}, menu_on_obj],
    pin_this_path: [{ pin_this_path: new_label }, {}, menu_on_obj],
    unpin_this_path: [
      { unpin_this_path: new_label },
      {},
      async () => {
        await pin_obj()
        await menu_on_obj()
      },
    ],
    expand_node: [{ expand_node: new_label }, { default_fold_level: 1 }],
    collapse_node: [{ collapse_node: new_label }, {}],
    collapse_to_this_level: [{ collapse_to_this_level: new_label }, {}],
    circular: [{ circular: new_label }, { value: cyclic }],
    n_keys: [{ n_keys: as_label }, { default_fold_level: 1 }],
    anonymous_function: [{ anonymous_function: new_label }, { value: [() => {}] }],
    show_more: [{ show_more: as_label }, paged],
    show_all: [{ show_all: as_label }, paged],
    edit_hint: [{ edit_hint: new_label }, { editable: true, on_change: () => {} }],
    open_url: [{ open_url: new_label }, {}],
    show_full_string: [{ show_full_string: new_label }, {}],
    collapse_string: [{ collapse_string: new_label }, {}, () => click(`.expand-btn`)],
  } satisfies Record<keyof JsonTreeLabels, LabelCase>
  it.each(Object.entries<LabelCase>(label_cases))(
    `labels.%s replaces its built-in text`,
    async (_key, [labels, props, open]) => {
      mount_tree({
        value: base_value,
        default_fold_level: 5,
        max_string_length: 10,
        ...props,
        labels,
      })
      await open?.()
      expect(document.body.innerHTML).toContain(new_label)
    },
  )

  it(`a labels change after mount reaches JsonNode and JsonValue`, async () => {
    let labels = $state<Partial<JsonTreeLabels>>({})
    // not mount_expanded: its spread would read the getter once
    mount_tree({
      ui: { header: false },
      default_fold_level: 5,
      value: { obj: { a: 1 }, fns: [() => {}] },
      get labels() {
        return labels
      },
    })
    const toggle = () => node_at(`obj`)?.querySelector(`.collapse-toggle`)
    const fn_text = () =>
      node_at(`fns[0]`)?.querySelector(`.json-value`)?.textContent?.trim()
    // the toggle's title (hover tooltip) mirrors its aria-label
    const toggle_names = () =>
      [`aria-label`, `title`].map((key) => toggle()?.getAttribute(key))
    expect([...toggle_names(), fn_text()]).toEqual([
      `Collapse`,
      `Collapse`,
      `ƒ anonymous()`,
    ])
    labels = { collapse_node: `Zuklappen`, anonymous_function: `anonym` }
    await tick()
    expect([...toggle_names(), fn_text()]).toEqual([
      `Zuklappen`,
      `Zuklappen`,
      `ƒ anonym()`,
    ])
    // collapsed, both flip to the expand label
    toggle()?.dispatchEvent(new MouseEvent(`click`, { bubbles: true }))
    await tick()
    expect(toggle_names()).toEqual([`Expand`, `Expand`])
  })
})
