import Tabs from '#lib/Tabs.svelte'
import type { TabItem } from '#lib/types.ts'
import type { ComponentProps } from 'svelte'
import { createRawSnippet, tick } from 'svelte'
import { describe, expect, test, vi } from 'vite-plus/test'
import { click, create_element, press_key, render } from './index'

describe(`Tabs`, () => {
  const items = [
    { value: `overview`, label: `Overview` },
    { value: `disabled`, label: `Disabled`, disabled: true },
    { value: `details`, label: `Details` },
  ] satisfies TabItem[]
  type Props = ComponentProps<typeof Tabs>

  const mount_tabs = (extra: Partial<Props> = {}) => {
    const props: Props = $state({ items, ...extra })
    render(Tabs, props)
    return props
  }
  const tabs = () => [
    ...document.querySelectorAll<HTMLButtonElement>(`button[role="tab"]`),
  ]
  // [aria-selected, tabIndex] per tab
  const tab_states = () =>
    tabs().map((tab) => [tab.getAttribute(`aria-selected`), tab.tabIndex])
  const panels = () => [...document.querySelectorAll<HTMLDivElement>(`[role="tabpanel"]`)]

  test.each([
    [`omitted`, { value: undefined }],
    [`invalid`, { value: `missing` }],
  ] as const)(`materializes the first enabled value when %s`, (_case, extra) => {
    const on_change = vi.fn()
    const props = mount_tabs({ ...extra, on_change })

    expect(props.value).toBe(`overview`)
    expect(tab_states().map(([selected]) => selected)).toEqual([`true`, `false`, `false`])
    expect(on_change).not.toHaveBeenCalled()
  })

  test(`materializes a new fallback when items invalidate the value`, async () => {
    const on_change = vi.fn()
    const props = mount_tabs({ value: `details`, on_change })
    props.items = [
      { value: `unavailable`, disabled: true },
      { value: `replacement`, label: `Replacement` },
    ]
    await tick()

    expect(props.value).toBe(`replacement`)
    expect(
      tabs().map((tab) => [tab.dataset.value, tab.getAttribute(`aria-selected`)]),
    ).toEqual([
      [`unavailable`, `false`],
      [`replacement`, `true`],
    ])
    expect(on_change).not.toHaveBeenCalled()
  })

  test(`renders stable linked tab and panel semantics`, async () => {
    const props = mount_tabs({
      value: `details`,
      label: `Documentation sections`,
      orientation: `vertical`,
    })
    const tab_list = document.querySelector(`[role="tablist"]`)
    expect([
      tab_list?.getAttribute(`aria-label`),
      tab_list?.getAttribute(`aria-orientation`),
    ]).toEqual([`Documentation sections`, `vertical`])

    const initial_ids = tabs().map((tab) => tab.id)
    expect(
      tabs().map((tab, tab_idx) => {
        const panel = panels()[tab_idx]
        return [
          tab.textContent?.trim(),
          tab.getAttribute(`aria-selected`),
          tab.disabled,
          tab.tabIndex,
          panel.hidden,
          tab.getAttribute(`aria-controls`) === panel.id,
          panel.getAttribute(`aria-labelledby`) === tab.id,
        ]
      }),
    ).toEqual([
      [`Overview`, `false`, false, -1, true, true, true],
      [`Disabled`, `false`, true, -1, true, true, true],
      [`Details`, `true`, false, 0, false, true, true],
    ])

    props.value = `overview`
    await tick()
    expect(tabs().map((tab) => tab.id)).toEqual(initial_ids)
    expect(tab_states()).toEqual([
      [`true`, 0],
      [`false`, -1],
      [`false`, -1],
    ])
  })

  test(`clicks update the controlled value and ignore disabled tabs`, async () => {
    const on_change = vi.fn()
    const props = mount_tabs({ value: `overview`, on_change })

    tabs()[1].click()
    expect(props.value).toBe(`overview`)
    expect(on_change).not.toHaveBeenCalled()

    await click(tabs()[2])
    expect(props.value).toBe(`details`)
    expect(on_change).toHaveBeenCalledExactlyOnceWith(`details`)
    expect(panels().map((panel) => panel.hidden)).toEqual([true, true, false])

    tabs()[2].click()
    expect(on_change).toHaveBeenCalledOnce()
  })

  test(`automatic activation follows horizontal focus navigation`, async () => {
    const props = mount_tabs({ value: `overview` })
    tabs()[0].focus()

    for (const [key, expected] of [
      [`ArrowRight`, `details`],
      [`ArrowRight`, `overview`],
      [`End`, `details`],
      [`Home`, `overview`],
      [`ArrowLeft`, `details`],
    ] as const) {
      const event = press_key(document.activeElement ?? document.body, key)
      await tick()
      expect(event.defaultPrevented).toBe(true)
      expect((document.activeElement as HTMLElement | null)?.dataset.value).toBe(expected)
      expect(props.value).toBe(expected)
    }

    const vertical_key = press_key(document.activeElement ?? document.body, `ArrowDown`)
    expect(vertical_key.defaultPrevented).toBe(false)
    expect(props.value).toBe(`details`)
  })

  // ArrowLeft/Right follow the reading direction: in RTL text the next tab sits on the left
  test.each([
    [`ltr`, `ArrowRight`, `b`],
    [`ltr`, `ArrowLeft`, `c`],
    [`rtl`, `ArrowRight`, `c`],
    [`rtl`, `ArrowLeft`, `b`],
  ] as const)(`%s: %s moves to tab %s`, async (direction, key, expected) => {
    const abc = [`a`, `b`, `c`].map((value) => ({ value, label: value }))
    const props: Props = $state({ items: abc, value: `a` })
    render(Tabs, props, create_element(`div`, { direction }))
    tabs()[0].focus()
    press_key(tabs()[0], key)
    await tick()
    expect((document.activeElement as HTMLElement | null)?.dataset.value).toBe(expected)
    expect(props.value).toBe(expected)
  })

  test.each([
    [`ArrowDown`, `details`],
    [`ArrowUp`, `details`],
  ] as const)(`vertical %s navigation skips disabled tabs`, async (key, expected) => {
    const props = mount_tabs({ value: `overview`, orientation: `vertical` })
    tabs()[0].focus()
    press_key(tabs()[0], key)
    await tick()
    expect((document.activeElement as HTMLElement | null)?.dataset.value).toBe(expected)
    expect(props.value).toBe(expected)
  })

  test(`manual activation moves the roving stop before button activation selects`, async () => {
    const on_change = vi.fn()
    const props = mount_tabs({ value: `overview`, activation: `manual`, on_change })
    tabs()[0].focus()

    press_key(tabs()[0], `ArrowRight`)
    await tick()
    expect(document.activeElement).toBe(tabs()[2])
    expect(props.value).toBe(`overview`)
    expect(tab_states()).toEqual([
      [`true`, -1],
      [`false`, -1],
      [`false`, 0],
    ])

    await click(tabs()[2])
    expect(props.value).toBe(`details`)
    expect(on_change).toHaveBeenLastCalledWith(`details`)

    press_key(tabs()[2], `ArrowLeft`)
    await click(tabs()[0])
    expect(props.value).toBe(`overview`)
    expect(on_change).toHaveBeenLastCalledWith(`overview`)

    // leaving the list puts the tab stop back on the selected tab, so Tab returns there
    press_key(tabs()[0], `ArrowRight`)
    await tick()
    create_element(`button`).focus()
    await tick()
    expect(tab_states()).toEqual([
      [`true`, 0],
      [`false`, -1],
      [`false`, -1],
    ])

    tabs()[2].focus()
    props.items = [items[0]]
    await tick()
    expect(tabs()[0].tabIndex).toBe(0)
  })

  test(`tab and panel snippets receive item and selection state`, () => {
    const tab = createRawSnippet<
      [{ item: TabItem; selected: boolean; focused: boolean }]
    >((get_params) => ({
      render: () => {
        const { item, selected, focused } = get_params()
        return `<span data-tab="${item.value}">${selected}/${focused}</span>`
      },
    }))
    const panel = createRawSnippet<[{ item: TabItem; selected: boolean }]>(
      (get_params) => ({
        render: () => {
          const { item, selected } = get_params()
          return `<p data-panel="${item.value}">${item.label}/${selected}</p>`
        },
      }),
    )
    mount_tabs({ value: `details`, tab, panel })

    expect(tabs().map((tab_el) => tab_el.textContent)).toEqual([
      `false/false`,
      `false/false`,
      `true/true`,
    ])
    expect(panels().map((panel_el) => panel_el.textContent)).toEqual([
      `Overview/false`,
      `Disabled/false`,
      `Details/true`,
    ])
  })
})
