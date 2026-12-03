import {
  create_find_state,
  type FindOptions,
  type FindState,
} from '#lib/find-in-page.svelte.ts'
import FindBar from '#lib/FindBar.svelte'
import { escape_layer } from '#lib/attachments/shared.ts'
import type { ComponentProps } from 'svelte'
import { flushSync, mount, tick, unmount } from 'svelte'
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test'
import { click, doc_query, fire_input, press_key, stub_css_highlights } from './index'

type Props = ComponentProps<typeof FindBar>

const render_root = (html: string): HTMLElement => {
  document.body.innerHTML = `<main>${html}</main><div id="bar"></div>`
  return doc_query(`main`)
}

const mount_bar = (html: string, extra: Partial<Props> = {}) => {
  const root = render_root(html)
  const on_close = vi.fn()
  const bar = mount(FindBar, {
    target: doc_query(`#bar`),
    props: { root, on_close, ...extra },
  })
  let unmounted: Promise<void> | undefined
  const unmount_bar = () => (unmounted ??= unmount(bar))
  onTestFinished(unmount_bar)
  return { bar, root, on_close, unmount_bar }
}

const input = () => doc_query<HTMLInputElement>(`.find-bar input`)
const status = () => doc_query(`.find-status`).textContent?.trim()
const nav_button = (name: `Previous` | `Next`) =>
  doc_query<HTMLButtonElement>(`.find-bar button[aria-label="${name} match"]`)

// Use a real input event so FindBar's async path runs.
const type_query = (query: string) => fire_input(input(), query, `input`)

const jumped = () => document.querySelector(`.search-match-jump`)?.textContent

describe(`FindBar`, () => {
  test(`focus_input focuses and selects the query, and mounting does not`, async () => {
    const { bar } = mount_bar(`<p>alpha</p>`)
    await type_query(`alpha`)
    expect(document.activeElement).not.toBe(input())

    bar.focus_input()
    expect(document.activeElement).toBe(input())
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, `alpha`.length])
  })

  test(`counts every hit, walks them with the arrows and wraps at both ends`, async () => {
    // The second paragraph has two hits: navigation is per occurrence, not per element.
    const disconnect = vi.spyOn(MutationObserver.prototype, `disconnect`)
    mount_bar(`<p>alpha</p><p>beta alpha alpha</p>`)
    expect(status()).toBe(``)

    await type_query(`alpha`)
    expect(disconnect).not.toHaveBeenCalled()
    expect(status()).toBe(`1 of 3`)
    expect(jumped()).toBe(`alpha`)

    await click(nav_button(`Next`))
    expect(status()).toBe(`2 of 3`)
    expect(jumped()).toBe(`beta alpha alpha`)

    for (const expected_status of [`3 of 3`, `1 of 3`]) {
      await click(nav_button(`Next`))
      expect(status()).toBe(expected_status)
    }
    await click(nav_button(`Previous`))
    expect(status()).toBe(`3 of 3`)
    press_key(input(), `Enter`)
    await tick()
    expect(status()).toBe(`1 of 3`)
    press_key(input(), `Enter`, { shiftKey: true })
    await tick()
    expect(status()).toBe(`3 of 3`)
    // other keys keep their native input behavior and never step
    expect(press_key(input(), `ArrowDown`).defaultPrevented).toBe(false)
    await tick()
    expect(status()).toBe(`3 of 3`)
  })

  test(`a bar mounted before its root searches nothing until the root binds`, async () => {
    const root = render_root(`<p>alpha</p>`)
    const props = $state<Props>({ root: undefined, on_close: vi.fn() })
    const bar = mount(FindBar, { target: doc_query(`#bar`), props })
    onTestFinished(() => unmount(bar))
    await type_query(`alpha`)
    expect(status()).toBe(`No matches`)

    props.root = root
    await tick()
    expect(status()).toBe(`1 of 1`)
    // the bound root is observed, so later content joins the matches
    root.insertAdjacentHTML(`beforeend`, `<p>alpha</p>`)
    await vi.waitFor(() => expect(status()).toBe(`1 of 2`))
  })

  test(`reports no matches and disables the arrows`, async () => {
    mount_bar(`<p>alpha</p>`)
    await type_query(`omega`)

    expect(status()).toBe(`No matches`)
    for (const name of [`Previous`, `Next`] as const)
      expect(nav_button(name).disabled).toBe(true)
  })

  // the default absolute placement puts the bar inside its root, whose status text would
  // otherwise match the query and flip the count on every observed re-search
  test(`never searches its own chrome when mounted inside the root`, async () => {
    vi.useFakeTimers()
    const root = render_root(`<p>alpha</p>`)
    const bar = mount(FindBar, { target: root, props: { root, on_close: vi.fn() } })
    onTestFinished(() => unmount(bar))
    await type_query(`matches`)
    expect(status()).toBe(`No matches`)
    await vi.advanceTimersByTimeAsync(400)
    expect(status()).toBe(`No matches`)
  })

  test(`the close button and Escape close the bar, Escape without reaching the page`, () => {
    const { on_close } = mount_bar(`<p>alpha</p>`)
    const outer = vi.fn()
    document.body.addEventListener(`keydown`, outer)
    onTestFinished(() => document.body.removeEventListener(`keydown`, outer))

    doc_query<HTMLButtonElement>(`.find-close`).click()
    flushSync() // attachments run before a user could focus anything
    input().focus()
    expect(press_key(input(), `Escape`).defaultPrevented).toBe(true)
    expect(on_close.mock.calls).toEqual([[{ via: `close` }], [{ via: `escape` }]])
    expect(outer).not.toHaveBeenCalled()
  })

  // outer surfaces (panes, popovers) claim Escape in the capture phase, which a keydown
  // listener on the input can never outrank
  test(`Escape in the bar closes it, not the surface hosting it`, () => {
    const { on_close } = mount_bar(`<p>alpha</p>`)
    const close_surface = vi.fn()
    onTestFinished(escape_layer(close_surface, { consume: true }))

    flushSync()
    input().focus()
    press_key(input(), `Escape`)
    expect([on_close.mock.calls.length, close_surface.mock.calls.length]).toEqual([1, 0])

    input().blur()
    press_key(document.body, `Escape`)
    expect([on_close.mock.calls.length, close_surface.mock.calls.length]).toEqual([1, 1])
  })

  test(`opens every collapsed <details> ancestor holding a match`, async () => {
    mount_bar(
      `<details><summary>outer</summary><details><summary>inner</summary>` +
        `<p>buried alpha</p></details></details>`,
    )
    const details = [...document.querySelectorAll<HTMLDetailsElement>(`details`)]
    expect(details.map(({ open }) => open)).toEqual([false, false])

    await type_query(`buried`)
    expect(details.map(({ open }) => open)).toEqual([true, true])
  })

  test(`required labels and role override rest props`, () => {
    mount_bar(`<p>alpha</p>`, { label: `x`, 'aria-label': `y`, role: `none` })

    expect(input().closest(`[role=search]`)?.getAttribute(`aria-label`)).toBe(`Find in x`)
    expect(input().placeholder).toBe(`Find in x…`)
    expect(doc_query(`.find-close`).getAttribute(`aria-label`)).toBe(`Close x search`)
  })

  test(`labels prop overrides strings, omitted keys keep the English defaults`, () => {
    mount_bar(`<p>alpha</p>`, {
      label: `x`,
      labels: {
        find_in: (scope: string) => `Suchen in ${scope}`,
        next_match: `Nächster Treffer`,
        close: (scope: string) => `${scope}-Suche schließen`,
      },
    })

    // one find_in override moves both the placeholder and the input label
    expect(input().placeholder).toBe(`Suchen in x…`)
    expect(input().getAttribute(`aria-label`)).toBe(`Suchen in x`)
    // omitted keys (previous_match, close_shortcut) keep the defaults
    const buttons = [...document.querySelectorAll(`.find-bar button`)].map((btn) => [
      btn.getAttribute(`aria-label`),
      btn.getAttribute(`title`),
    ])
    expect(buttons).toEqual([
      [`Previous match`, `Previous match (Shift+Enter)`],
      [`Nächster Treffer`, `Nächster Treffer (Enter)`],
      [`x-Suche schließen`, `Close (Escape)`],
    ])
  })

  // aria-hidden and .sr-only are never findable; also_ignore adds to them and
  // only_within scopes the search without lifting them inside the scope
  test.each([
    [{}, `1 of 3`],
    [{ also_ignore: `.skip` }, `1 of 2`],
    [{ only_within: `.content` }, `1 of 2`],
    [{ only_within: `.content`, also_ignore: `.skip` }, `1 of 1`],
  ])(`counts findable hits with %j`, async (options, count) => {
    mount_bar(
      `<div class="content"><p>alpha</p><p aria-hidden="true">alpha</p>` +
        `<p class="sr-only">alpha</p><p class="skip">alpha</p></div><nav><p>alpha</p></nav>`,
      options,
    )
    await type_query(`alpha`)
    expect(status()).toBe(count)
  })
})

describe(`create_find_state`, () => {
  const setup = (html: string, options: FindOptions = {}) => {
    const root = render_root(html)
    return { root, find: create_find_state(() => options) }
  }
  const run_search = (root: Element, find: FindState, query: string) => {
    find.query = query
    find.refresh(root)
  }

  test(`setting a query resets navigation and refresh recomputes matches`, () => {
    const { root, find } = setup(`<p>alpha two</p><p>alpha two</p>`)

    run_search(root, find, `alpha`)
    expect(find.matches).toHaveLength(2)
    expect(find.status).toBe(`1 of 2`) // idx -1 reads as the first match

    find.jump_to(1)
    expect(find.status).toBe(`2 of 2`)
    run_search(root, find, `two`)
    expect(find.status).toBe(`1 of 2`)
  })

  // status is the only text create_find_state renders and it feeds an aria-live region,
  // so both branches are exercised at the state level
  test(`labels reword both status branches, falling back per key`, () => {
    const { root, find } = setup(`<p>alpha</p><p>alpha</p>`, {
      labels: { match_position: (position, total) => `${position} von ${total}` },
    })

    run_search(root, find, `alpha`)
    expect(find.status).toBe(`1 von 2`)

    run_search(root, find, `nothing`)
    expect(find.status).toBe(`No matches`) // omitted key keeps the English default
  })

  // Public jump_to must handle values below -length; bare `% length` stays negative.
  test.each([
    [-5, 1],
    [-1, 2],
    [4, 1],
  ])(`jump_to(%i) wraps into range`, (idx, expected) => {
    const { root, find } = setup(`<p>a x</p><p>b x</p><p>c x</p>`)
    run_search(root, find, `x`)

    find.jump_to(idx)
    expect(find.status).toBe(`${expected + 1} of 3`)
  })

  test(`refresh with no root clears the matches`, () => {
    const { root, find } = setup(`<p>alpha</p>`)
    run_search(root, find, `alpha`)
    expect(find.matches).toHaveLength(1)

    find.refresh(undefined)
    expect(find.matches).toEqual([])
    expect(find.status).toBe(`No matches`)
  })

  test.each([
    [`preserves the surviving cursor`, 0, 2],
    [`clamps the removed cursor`, 2, 1],
  ] as const)(`refresh %s`, (_case, removed_idx, expected_idx) => {
    const { root, find } = setup(`<p>alpha one</p><p>alpha two</p><p>alpha three</p>`)
    run_search(root, find, `alpha`)
    find.jump_to(2)
    const expected = find.matches[expected_idx]

    root.querySelectorAll(`p`)[removed_idx].remove()
    find.refresh(root)
    expect(find.status).toBe(`2 of 2`)
    expect(find.matches[1]).toBe(expected)
  })

  test(`before_search runs ahead of the search, so its [hidden] writes take effect`, () => {
    const { root, find } = setup(`<p>alpha one</p><p id="two">alpha two</p>`, {
      before_search: (query) => {
        doc_query(`#two`).hidden = query === `alpha`
      },
    })

    run_search(root, find, `alpha`)
    expect(find.matches).toHaveLength(1)
  })

  test(`observe re-searches after the DOM settles and jumps to a first match`, async () => {
    vi.useFakeTimers()
    const { root, find } = setup(`<p>nothing here</p>`)
    run_search(root, find, `late`)
    expect(find.matches).toEqual([])

    const stop = find.observe(root)
    root.append(Object.assign(document.createElement(`p`), { textContent: `late hit` }))
    await vi.advanceTimersByTimeAsync(200)

    expect(find.matches).toHaveLength(1)
    expect(jumped()).toBe(`late hit`)
    stop()
  })

  test(`swapping a mounted FindBar root replaces its highlight ownership`, async () => {
    const { registry } = stub_css_highlights()
    document.body.innerHTML =
      `<main id="first"><p>alpha first</p></main>` +
      `<main id="second"><p>alpha second</p></main><div id="bar"></div>`
    const [first_root, second_root] = [doc_query(`#first`), doc_query(`#second`)]
    const props = $state<Props>({ root: first_root, on_close: vi.fn() })
    const bar = mount(FindBar, { target: doc_query(`#bar`), props })
    onTestFinished(() => unmount(bar))
    const match_node = () =>
      (registry.get(`find-match`) as { ranges: Range[] }).ranges[0].startContainer

    await type_query(`alpha`)
    expect(first_root.contains(match_node())).toBe(true)

    props.root = second_root
    await tick()
    expect(second_root.contains(match_node())).toBe(true)
  })

  test(`a mounted FindBar stops observing and drops its highlight on unmount`, async () => {
    const { registry } = stub_css_highlights()
    const disconnect = vi.spyOn(MutationObserver.prototype, `disconnect`)
    const { root, unmount_bar } = mount_bar(`<p>alpha</p>`)
    await type_query(`alpha`)
    expect(registry.has(`find-match`)).toBe(true)

    await unmount_bar()
    expect(disconnect).toHaveBeenCalled()
    expect(registry.has(`find-match`)).toBe(false)
    expect(root.isConnected).toBe(true) // the searched subtree is left alone
  })
})
