import Toc from '#lib/Toc.svelte'
import Dialog from '#lib/Dialog.svelte'
import Heading from '#lib/Heading.svelte'
import type { CollapseMode, TocCloseVia, TocHeadingData, TocOpenVia } from '#lib/types.ts'
import type { ComponentProps } from 'svelte'
import { createRawSnippet, tick } from 'svelte'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from 'vite-plus/test'
import {
  active_in,
  click,
  create_element,
  doc_query,
  mount_test,
  next_task,
  press_key,
  render,
  raw_snippet,
  tree_target,
} from './index.ts'

type TocProps = ComponentProps<typeof Toc>

// observes the DOM (the common case) and flushes the mount's follow-up updates
const mount_toc = async (props: TocProps = {}) => {
  const unmount = render(Toc, { dynamic: true, ...props })
  await tick()
  return unmount
}

const set_body = (html: string) => {
  document.body.innerHTML = html
  for (const [idx, heading] of document.querySelectorAll(`h1,h2,h3,h4,h5,h6`).entries())
    if (!heading.id) heading.id = `fixture-${idx}`
}

const setup_empty_page = () =>
  set_body(`<h1>H1</h1><h2 class="toc-exclude">H2</h2><h5>H5</h5>`)

// `Heading 1`..`Heading n` as h2s with `heading-n` ids. happy-dom gives every heading
// top=0, so the last one starts active.
const set_headings = (count: number) =>
  set_body(
    Array.from(
      { length: count },
      (_, idx) => `<h2 id="heading-${idx + 1}">Heading ${idx + 1}</h2>`,
    ).join(``),
  )

// metadata for set_headings' headings at alternating levels. on_read fires per id read: each
// row's active check reads its heading's id, so the reads count the rows a change re-ran
const heading_items = (count: number, on_read = () => {}): TocHeadingData[] =>
  Array.from({ length: count }, (_, idx) => ({
    get id() {
      on_read()
      return `heading-${idx + 1}`
    },
    level: 2 + (idx % 2),
    title: `Heading ${idx + 1}`,
  }))

const item_snippet = (html: (heading: TocHeadingData) => string) =>
  createRawSnippet<[TocHeadingData]>((heading) => ({ render: () => html(heading()) }))

const set_window_width = (width: number) => {
  globalThis.innerWidth = width
  globalThis.dispatchEvent(new Event(`resize`))
}

// happy-dom has no layout, so only the component's scrollIntoView call is observable.
const spy_scroll_into_view = () =>
  vi.spyOn(Element.prototype, `scrollIntoView`).mockImplementation(() => {})

const scroll = async () => {
  globalThis.dispatchEvent(new Event(`scroll`))
  await tick()
}

const set_nested_pair = () => set_body(`<h2>Heading 1</h2><h3>Heading 2</h3>`)

// only top/bottom/left/right matter; bottom/right collapse onto top/left rather than 0,
// since a negative width or height makes DOMRect swap the edges back
const dom_rect = ({
  top = 0,
  left = 0,
  bottom = top,
  right = left,
}: Partial<DOMRect> = {}) =>
  DOMRect.fromRect({ x: left, y: top, width: right - left, height: bottom - top })

// Mock scroll position to make a specific heading "active" (scrolled past viewport top)
const mock_active_heading = (active_id: string) => {
  const headings = Array.from(document.querySelectorAll(`h2, h3, h4`))
  const active_idx = headings.findIndex((heading) => heading.id === active_id)
  headings.forEach((heading, idx) => {
    // Active heading and all before it are scrolled past (negative top)
    const top =
      idx <= active_idx ? -10 * (active_idx - idx + 1) : 100 * (idx - active_idx)
    vi.spyOn(heading, `getBoundingClientRect`).mockReturnValue(dom_rect({ top }))
  })
}

const toc_lis = () => [...document.querySelectorAll(`aside.toc > nav > ol > li`)]
const toc_texts = () => toc_lis().map((li) => li.textContent.trim())
const active_text = () => doc_query(`aside.toc li.active`).textContent.trim()

const find_matching_css_selector = (style_text: string, declaration_pattern: RegExp) => {
  // the selector group is "everything since the previous rule", so a comment above a rule
  // lands inside it and a `:where(` check would read the comment instead of the selector
  for (const { groups } of style_text
    .replaceAll(/\/\*[^]*?\*\//gu, ``)
    .matchAll(/(?<selector>[^{}]+)\{(?<block>[^{}]+)\}/g)) {
    // every component's CSS shares one head, so a generic declaration could match a neighbor
    if (!groups?.selector.includes(`toc`)) continue
    if (declaration_pattern.test(groups.block)) return groups.selector.trim()
  }
  throw new Error(`No CSS block matched ${declaration_pattern}`)
}

// happy-dom drops declarations whose value holds a var() with a fallback, which is how Toc
// expresses indent and font size, so record the cssText Svelte writes and assert on that
const style_prototype = Object.getPrototypeOf(document.createElement(`div`).style)
const css_text_property = Object.getOwnPropertyDescriptor(style_prototype, `cssText`)
if (!css_text_property?.set) throw new Error(`cssText is not a setter on this DOM`)
const native_css_text_setter = css_text_property.set
let written_css_texts: string[] = []

beforeEach(() => {
  // the shared setup only clears the body, and Toc reads innerWidth for desktop vs mobile
  globalThis.innerWidth = 1024
  written_css_texts = []
  Object.defineProperty(style_prototype, `cssText`, {
    ...css_text_property,
    set(this: CSSStyleDeclaration, value: string) {
      written_css_texts.push(value)
      native_css_text_setter.call(this, value)
    },
  })
})
afterEach(() => {
  Object.defineProperty(style_prototype, `cssText`, css_text_property)
})

// every declaration Svelte wrote for `property`, newest last
const written_style_values = (property: string) =>
  written_css_texts
    .flatMap((css_text) => css_text.split(`;`))
    .map((declaration) => declaration.trim())
    .filter((declaration) => declaration.startsWith(`${property}:`))

// `bind:headings` to a non-`$state` variable compiles to these accessors
test(`tracks headings a host binds to a plain variable`, async () => {
  set_headings(3)
  const scroll_into_view = spy_scroll_into_view()
  let headings: HTMLHeadingElement[] = []
  render(Toc, {
    dynamic: true,
    get headings() {
      return headings
    },
    set headings(value) {
      headings = value
    },
  })
  await tick()
  expect(headings.map(({ id }) => id)).toEqual([`heading-1`, `heading-2`, `heading-3`])
  const items = document.querySelectorAll<HTMLElement>(`aside.toc li`)
  await click(items[1])
  expect(scroll_into_view).toHaveBeenCalledOnce()
  expect([...items].map((item) => item.classList.contains(`active`))).toEqual([
    false,
    true,
    false,
  ])
})

test.each([390, 1200])(
  `supplemental navigation remains usable without headings at width %i`,
  async (width) => {
    const warn_mock = vi.spyOn(console, `warn`).mockImplementation(() => {})
    set_window_width(width)
    setup_empty_page()
    await mount_toc({
      min_items: 5,
      warn_on_empty: true,
      footer: raw_snippet(
        `<details open><summary>Figures and equations</summary><a href="#figure">Figure 1</a></details>`,
      ),
    })
    expect(doc_query(`aside.toc`).hidden).toBe(false)
    expect(warn_mock).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`Showing table of contents.`),
    )
    const mobile = width < 1000
    if (mobile) await click(`aside.toc > button`)
    expect(toc_texts()).toEqual([])
    for (const selector of [`summary`, `a`]) {
      const control = doc_query(`[data-toc-footer] ${selector}`)
      control.focus()
      for (const key of [`Enter`, ` `, `Tab`, `ArrowDown`])
        expect(press_key(control, key).defaultPrevented).toBe(false)
    }
    if (mobile) {
      const toggle = doc_query(`aside.toc > button`)
      expect(toggle.getAttribute(`aria-expanded`)).toBe(`true`)
      press_key(document.body, `Escape`)
      await tick()
      expect(toggle.getAttribute(`aria-expanded`)).toBe(`false`)
    }
  },
)

test.each<[string, TocProps, string, string, string | undefined]>([
  [`defaults`, {}, `Open table of contents`, `Close table of contents`, undefined],
  [
    `labels and a caller's nav id`,
    {
      labels: { open: `Inhalt öffnen`, close: `Inhalt schließen` },
      nav_props: { id: `page-toc` },
    },
    `Inhalt öffnen`,
    `Inhalt schließen`,
    `page-toc`,
  ],
])(
  `mobile toggle with %s: names follow labels, aria-controls targets the nav`,
  async (_desc, props, open_name, close_name, nav_id) => {
    set_nested_pair()
    set_window_width(500)
    await mount_toc(props)
    const toggle = doc_query(`aside.toc > button`)
    expect(toggle.getAttribute(`aria-label`)).toBe(open_name)
    const controls = toggle.getAttribute(`aria-controls`)
    expect(controls).toEqual(nav_id ?? expect.stringMatching(/\S/u))
    await click(toggle)
    expect(toggle.getAttribute(`aria-label`)).toBe(close_name)
    expect(doc_query(`aside.toc nav`).id).toBe(controls)
  },
)

// the server renders the desktop panel, so until hydration a media query at the breakpoint
// hides it on narrow windows instead of letting it flash and fade out
test(`hides the server-rendered panel below the breakpoint and guesses the first item until hydration`, async () => {
  set_headings(6)
  // mounted without render()'s flush: this checks the markup before effects run
  // items are known up front, as a server render gets them
  mount_test(Toc, { breakpoint: 800, items: heading_items(6) })
  const aside = doc_query(`aside.toc`)
  const pending = aside.getAttribute(`data-toc-pending`)
  expect(pending).toMatch(/\S/u)
  // the server's list highlights its first item until the client picks the active one
  const guessed = () =>
    [...aside.querySelectorAll(`li`)].map((li) => li.classList.contains(`guessed`))
  expect(guessed()).toEqual([true, false, false, false, false, false])
  expect(aside.querySelector(`style`)?.textContent).toBe(
    `@media (max-width: 800px) { [data-toc-pending="${pending}"] > nav { display: none } }`,
  )
  await tick()
  expect([aside.hasAttribute(`data-toc-pending`), aside.querySelector(`style`)]).toEqual([
    false,
    null,
  ])
  expect(guessed()).toEqual(Array(6).fill(false))
  expect(aside.querySelectorAll(`li.active`)).toHaveLength(1)
})

// mounting below the breakpoint drops the server's desktop panel at once: a blur-out there
// is the very flash the pre-hydration style exists to avoid
test(`the first switch to mobile on mount skips the panel's blur`, async () => {
  set_headings(6)
  await mount_toc({ breakpoint: innerWidth + 1 })
  // an outro would keep the nav mounted until its blur ends
  expect(document.querySelector(`aside.toc > nav`)).toBeNull()
})

test(`renders the title as an excluded h2`, async () => {
  await mount_toc({ title: `Custom title` })
  expect(doc_query(`h2.toc-title.toc-exclude`).textContent).toBe(`Custom title`)
})

// undefined heading_selector exercises the component default of `:is(h2, h3, h4)`
test.each([
  [undefined, [0, 1, 2].map((lvl) => `Heading ${lvl + 2}`)],
  [
    `body > :is(h1, h2, h3, h4, h5, h6)`,
    Array.from({ length: 5 }, (_, lvl) => `Heading ${lvl + 2}`),
  ],
  [`h1`, []],
])(
  `ToC lists expected headings for heading_selector='%s'`,
  async (heading_selector, expected_text) => {
    set_body(`
    <h1 class="toc-exclude">Heading 1</h1>
    <h2>Heading 2</h2>
    <h3>Heading 3</h3>
    <h4>Heading 4</h4>
    <h5>Heading 5</h5>
    <h6>Heading 6</h6>
  `)

    await mount_toc({ heading_selector })
    expect(toc_texts()).toEqual(expected_text)
    // Read Svelte's writes: happy-dom drops calc() declarations containing var().
    expect(written_style_values(`margin-left`)).toEqual(
      expected_text.map((_, idx): unknown => expect.stringContaining(`calc(${idx} *`)),
    )
  },
)

test.each([
  [undefined, `toc-exclude`, [`Other`]],
  [`.skip-toc`, `skip-toc`, [`Other`]],
  [``, `toc-exclude`, [`Child`, `Nested`, `Other`]], // turned off
])(
  `exclude_selector=%j on headings inside a .%s section lists %j`,
  async (exclude_selector, class_name, expected) => {
    set_body(
      `<section class="${class_name}"><h2>Child</h2><div><h3>Nested</h3></div></section><h2>Other</h2>`,
    )
    await mount_toc({ exclude_selector })
    expect(toc_texts()).toEqual(expected)
  },
)

test(`get_heading_data customizes listed headings but not their DOM ids`, async () => {
  set_body(`<h2>Keep</h2><h3>Skip</h3>`)
  await mount_toc({
    get_heading_data: (node: HTMLHeadingElement) =>
      node.textContent === `Skip` ? null : { id: `custom`, level: 2, title: `Custom` },
  })

  expect(toc_texts()).toEqual([`Custom`])
  expect(doc_query(`body > h2`).id).toBe(`fixture-0`)
  expect(doc_query(`aside.toc li > a`).getAttribute(`href`)).toBe(`#fixture-0`)
})

// links keep native navigation: plain clicks scroll, modified clicks are left alone
test.each([
  [`plain click on an encoded fragment`, false, 1],
  [`ctrl+click`, true, 0],
])(`%s keeps native link behavior`, async (_, ctrlKey, n_scrolls) => {
  set_body(`<h2 id="sec:1">Section</h2>`)
  const replace_state_mock = vi.spyOn(history, `replaceState`)
  const scroll_into_view_mock = spy_scroll_into_view()
  await mount_toc()

  const link = doc_query(`aside.toc li > a`)
  expect(link.getAttribute(`href`)).toBe(`#sec:1`) // ':' is fragment-legal, so it stays literal
  const event = new MouseEvent(`click`, { bubbles: true, cancelable: true, ctrlKey })
  link.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  expect(scroll_into_view_mock).toHaveBeenCalledTimes(n_scrolls)
  expect(replace_state_mock).not.toHaveBeenCalled()
})

test.each([`second`, `sec:1`, `123`, `part.one`])(
  `static metadata keeps matching item indexes for id=%s`,
  async (id) => {
    set_body(`<h2 id="${id}">DOM title</h2>`)
    const scroll_into_view = spy_scroll_into_view()
    const mounted = mount_toc({
      dynamic: false,
      items: [
        { id: `first`, level: 2, title: `First` },
        { id, level: 3, title: `Manifest title` },
      ],
    })
    // static items render before any effect queries the DOM
    expect(toc_texts()).toEqual([`First`, `Manifest title`])
    await mounted
    expect(active_text()).toBe(`Manifest title`)
    doc_query(`aside.toc li:last-child a`).click()
    expect(scroll_into_view).toHaveBeenCalledOnce()
    expect(active_text()).toBe(`Manifest title`)
  },
)

test(`dynamic items track late headings outside the default levels and moved sections`, async () => {
  set_body(`<main></main>`)
  await mount_toc({ items: [{ id: `topic`, title: `Topic`, level: 5 }] })
  const main = doc_query(`main`)
  main.innerHTML = `<h5 id="topic">Topic</h5>`
  await tick()
  expect(active_text()).toBe(`Topic`)
  const section = document.createElement(`section`)
  main.append(section)
  section.append(doc_query(`h5`))
  await tick()
  section.remove()
  await tick()
  expect(document.querySelector(`aside.toc li.active`)).toBeNull()
})

test(`Heading keeps its identity and link synchronized with dynamic props`, async () => {
  const props = $state<ComponentProps<typeof Heading>>({
    id: `initial`,
    level: 2,
    link: true,
  })
  render(Heading, props)
  await tick()
  const heading = doc_query(`h2`)
  expect(heading.querySelector(`a`)?.getAttribute(`href`)).toBe(`#initial`)
  props.id = `changed & id`
  await tick()
  expect(doc_query(`h2`)).toBe(heading)
  expect(heading.id).toBe(props.id)
  expect(heading.querySelectorAll(`a`)).toHaveLength(1)
  expect(heading.querySelector(`a`)?.getAttribute(`href`)).toBe(`#changed%20&%20id`)
  props.level = 3
  props.link = false
  await tick()
  expect(document.querySelector(`h2`)).toBeNull()
  expect(doc_query(`h3`).id).toBe(props.id)
  expect(document.querySelector(`h3 a`)).toBeNull()
})

test(`DOM observation is opt-in`, async () => {
  set_headings(1)
  render(Toc, {})
  await tick()
  document.body.insertAdjacentHTML(`afterbegin`, `<h2 id="later">Later</h2>`)
  await next_task()
  expect(toc_texts()).toEqual([`Heading 1`])
})

test(`ignores headings without IDs and never mutates their markup`, async () => {
  document.body.innerHTML = `<h2>No id</h2><h2 id="stable">Stable</h2>`
  await mount_toc()
  expect(doc_query(`body > h2`).outerHTML).toBe(`<h2>No id</h2>`)
  expect(toc_texts()).toEqual([`Stable`])
})

// rows are keyed by id, so a repeated id crashed the each block; #id only reaches the first
test.each([
  [`DOM headings`, undefined],
  [
    `items prop`,
    [`First`, `Second`, `Other`].map((title, idx) => ({
      id: idx < 2 ? `dup` : `other`,
      level: 2,
      title,
    })),
  ],
])(`lists only the first of several %s sharing an id`, async (_, items) => {
  set_body(`<h2 id="dup">First</h2><h2 id="dup">Second</h2><h2 id="other">Other</h2>`)
  await mount_toc({ items })
  expect(toc_texts()).toEqual([`First`, `Other`])
})

test.each([
  [`anchor keeps its own click behavior`, `a`, false],
  [`button keeps its own click behavior`, `button`, false],
  [`non-interactive span scrolls to the heading`, `span`, true],
])(`toc_item %s`, async (_, tag, scrolls) => {
  set_headings(2)
  mock_active_heading(`heading-1`)
  const replace_state_mock = vi.spyOn(history, `replaceState`)
  const scroll_into_view_mock = spy_scroll_into_view()
  const onclick = vi.fn()
  await mount_toc({
    li_props: { onclick, 'data-sveltekit-replacestate': `` },
    toc_item: item_snippet(({ id, title }) => `<${tag} href="#${id}">${title}</${tag}>`),
  })

  const item = doc_query(`aside.toc li`)
  expect(item.textContent).toContain(`Heading 1`)
  expect(item.querySelectorAll(`a`)).toHaveLength(tag === `a` ? 1 : 0)
  // the li carries the active state whatever the snippet renders
  expect(item.getAttribute(`aria-current`)).toBe(`location`)
  expect(item.getAttribute(`role`)).toBe(scrolls ? `link` : null)
  expect(item.getAttribute(`tabindex`)).toBe(scrolls ? `0` : null)
  const native_click = HTMLAnchorElement.prototype.click
  function checked_click(this: HTMLAnchorElement) {
    expect(this.closest(`[data-sveltekit-replacestate]`)).toBe(item)
    native_click.call(this)
  }
  vi.spyOn(HTMLAnchorElement.prototype, `click`).mockImplementation(checked_click)

  const event = new MouseEvent(`click`, { bubbles: true, cancelable: true })
  doc_query(`aside.toc li > ${tag}`).dispatchEvent(event)
  expect(onclick).toHaveBeenCalledExactlyOnceWith(event)

  // nested interactive elements keep native behavior; plain content falls to the li
  expect(event.defaultPrevented).toBe(scrolls)
  expect(scroll_into_view_mock).toHaveBeenCalledTimes(scrolls ? 1 : 0)
  expect(replace_state_mock).not.toHaveBeenCalled()
})

test(`custom rows inside a focusable wrapper still scroll on click`, async () => {
  set_headings(2)
  const scroll_into_view_mock = spy_scroll_into_view()
  await mount_toc({
    toc_item: item_snippet(
      ({ title }) => `<span class="plain">${title}<button>edit</button></span>`,
    ),
  })
  // e.g. a skip-link target <main tabindex="-1"> or a focus trap's surface: an interactive
  // element outside the row must not turn the row's own clicks into no-ops
  const wrapper = create_element()
  wrapper.tabIndex = -1
  wrapper.append(doc_query(`aside.toc`))
  doc_query(`aside.toc li > span.plain`).click()
  expect(scroll_into_view_mock).toHaveBeenCalledOnce()
})

// the window handler preventDefaults arrows to drive its own list, and a custom toc_item's
// fields sit inside nav, so the focus guard let them through and stole the caret
test.each([
  [`button`, 1], // the list's
  [`input`, 0], // its own
])(`ArrowDown in a toc_item %s focuses item %i`, async (tag, focused_idx) => {
  set_headings(2)
  mock_active_heading(`heading-1`)
  const scroll_into_view_mock = spy_scroll_into_view()
  await mount_toc({ toc_item: item_snippet(() => `<${tag}></${tag}>`) })
  const controls = document.querySelectorAll<HTMLElement>(`aside.toc li > ${tag}`)
  controls[0].focus()
  expect(press_key(controls[0], `ArrowDown`).defaultPrevented).toBe(focused_idx === 1)
  await tick()
  expect(document.activeElement).toBe(controls[focused_idx])
  // Enter is the control's own either way
  expect(press_key(controls[focused_idx], `Enter`).defaultPrevented).toBe(false)
  expect(scroll_into_view_mock).not.toHaveBeenCalled()
})

test(`flash_clicked_headings_for_ms removes the clicked-heading class`, async () => {
  vi.useFakeTimers()
  set_body(`<h2 id="intro">Intro</h2>`)
  await mount_toc({ flash_clicked_headings_for_ms: 10 })

  const heading = doc_query(`#intro`)
  doc_query(`aside.toc li`).click()
  expect(heading.classList.contains(`toc-clicked`)).toBe(true)
  expect(heading.style.getPropertyValue(`--toc-flash-duration`)).toBe(`10ms`)
  vi.advanceTimersByTime(5)
  doc_query(`aside.toc li`).click()
  vi.advanceTimersByTime(5)
  expect(heading.classList.contains(`toc-clicked`)).toBe(true)
  vi.advanceTimersByTime(5)
  expect(heading.classList.contains(`toc-clicked`)).toBe(false)
  expect(heading.style.getPropertyValue(`--toc-flash-duration`)).toBe(``)
})

test.each([
  { heading_selector: `[` },
  { exclude_selector: `((` },
  { hide_on_intersect: `[invalid` },
])(`throws for invalid selectors %j`, async (props) => {
  await expect(mount_toc(props)).rejects.toThrow(/valid selector/u)
})

test.each([
  [{ auto_hide: true }, true],
  [{ auto_hide: false }, false],
  [{ auto_hide: false, hide: true }, true],
])(`%j on an empty page sets hidden=%s`, async (props, hidden) => {
  setup_empty_page()
  await mount_toc(props)

  const node = doc_query(`aside.toc`)
  expect(node.getAttribute(`aria-hidden`)).toBe(String(hidden))
  expect(node.classList.contains(`hidden`)).toBe(hidden)
  expect(node.getAttribute(`hidden`)).toBe(hidden ? `` : null)
})

test.each([true, false])(
  `warn_on_empty=%s stays consistent across later mutations`,
  async (warn_on_empty) => {
    const warn_mock = vi.spyOn(console, `warn`).mockImplementation(() => {})
    await mount_toc({ warn_on_empty })
    const msg = `Toc found no headings for heading_selector=':is(h2, h3, h4)' after applying exclude_selector='.toc-exclude'. Hiding table of contents.`
    const expected_calls = warn_on_empty ? [[msg]] : []
    expect(warn_mock.mock.calls).toEqual(expected_calls)

    // both the ToC render and this unrelated mutation notify the observer, but the empty
    // heading set is unchanged, so neither may rebuild and re-warn
    document.body.append(document.createElement(`p`))
    await tick()
    document.body.append(document.createElement(`p`))
    await tick()

    expect(warn_mock.mock.calls).toEqual(expected_calls)
  },
)

// the default :is(h2, h3, h4) matches 3 of levels [1, 2, 3, 4] and none of [1, 5, 6]
test.each([
  [[1, 2, 3, 4], 1, 3],
  [[1, 2, 3, 4], 3, 3],
  [[1, 2, 3, 4], 4, 0],
  [[1, 5, 6], 1, 0],
])(
  `levels=%j with min_items=%s renders %s items`,
  async (levels, min_items, expected) => {
    set_body(levels.map((lvl) => `<h${lvl}>Heading ${lvl}</h${lvl}>`).join(``))

    await mount_toc({ min_items })
    // below min_items the whole nav is dropped rather than rendered empty
    expect(toc_lis()).toHaveLength(expected)
    expect(document.querySelector(`aside.toc nav`) === null).toBe(expected === 0)
  },
)

test.each([
  [undefined, 1000],
  [500, 500],
])(
  `breakpoint=%s resizes between mobile up to %i and desktop above`,
  async (breakpoint, widest_mobile) => {
    await mount_toc({ breakpoint })
    const { classList } = doc_query(`aside.toc`)
    const modes = () => [`desktop`, `mobile`].filter((cls) => classList.contains(cls))
    set_window_width(widest_mobile)
    await tick()
    expect(modes()).toEqual([`mobile`])
    set_window_width(widest_mobile + 1)
    await tick()
    expect(modes()).toEqual([`desktop`])
  },
)

// the mobile causes are covered one by one below
test(`on_open and on_close receive desktop state and net changes within one tick`, async () => {
  set_window_width(1200)
  set_nested_pair()
  const events: unknown[] = []
  const on_open = (detail: object) => events.push({ open: true, ...detail })
  const on_close = (detail: object) => events.push({ open: false, ...detail })

  const props = $state<TocProps>({ dynamic: true, on_open, on_close, open: false })
  render(Toc, props)
  await tick()
  // mounting reports nothing; a bound change reports as programmatic
  expect(events).toEqual([])
  props.open = true
  await tick()
  props.open = false
  await tick()
  await click(toc_lis()[0]) // a closed panel has nothing to close

  set_window_width(600)
  await tick()
  await click(`aside.toc button`)
  // changes are reported from an effect, so opening and closing in one tick nets to nothing
  doc_query(`aside.toc button`).click()
  doc_query(`aside.toc button`).click()
  await tick()

  expect(events).toEqual([
    { desktop: true, open: true, via: `programmatic` },
    { desktop: true, open: false, via: `programmatic` },
    { desktop: false, open: true, via: `trigger` },
  ])
})

// each cause of a mobile open/close change, starting from the opposite state
const set_open = (open: boolean) => (props: TocProps) => (props.open = open)
test.each([
  { initial: false, via: `trigger`, act: () => click(`aside.toc > button`) },
  { initial: false, via: `programmatic`, act: set_open(true) },
  { initial: true, via: `trigger`, act: () => click(`aside.toc > button`) },
  { initial: true, via: `programmatic`, act: set_open(false) },
  { initial: true, via: `pointer`, act: () => click(document.body) },
  { initial: true, via: `select`, act: () => click(`aside.toc > nav > ol > li`) },
] as const)(
  `open=$initial reports $via exactly once and nothing on mount`,
  async ({ initial, via, act }) => {
    set_headings(2)
    set_window_width(600)
    const [on_open, on_close] = [vi.fn(), vi.fn()]
    const props = $state<TocProps>({ dynamic: true, on_open, on_close, open: initial })
    render(Toc, props)
    await tick()
    expect([on_open.mock.calls, on_close.mock.calls]).toEqual([[], []])

    await act(props)
    await tick()

    expect(props.open).toBe(!initial)
    const [fired, silent] = initial ? [on_close, on_open] : [on_open, on_close]
    expect(fired).toHaveBeenCalledExactlyOnceWith({ desktop: false, via })
    expect(silent).not.toHaveBeenCalled()
  },
)

// the window click listener sees a press inside a widget's shadow root on its host, so
// only the composed path tells a press inside the open ToC from one outside it
test(`an open ToC in a shadow root stays open on presses inside it and keeps its arrows`, async () => {
  set_headings(2)
  set_window_width(600)
  const props = $state<TocProps>({ dynamic: true, open: true })
  const target = tree_target(`open`)
  render(Toc, props, target)
  await tick()
  target
    .querySelector(`aside.toc nav`)
    ?.dispatchEvent(new MouseEvent(`click`, { bubbles: true, composed: true }))
  await tick()
  expect(props.open).toBe(true)
  // the ToC's own arrows still work with focus on one of its links
  const links = [...target.querySelectorAll<HTMLElement>(`aside.toc nav a`)]
  links[1].focus()
  expect(press_key(links[1], `ArrowUp`, { composed: true }).defaultPrevented).toBe(true)
  expect(active_in(target)).toBe(links[0])
  // and leaves Enter on a focused link to the link itself
  expect(press_key(links[0], `Enter`, { composed: true }).defaultPrevented).toBe(false)
  await click(document.body)
  expect(props.open).toBe(false)
})

test(`an on_open that closes the ToC again still reports the close`, async () => {
  set_headings(2)
  set_window_width(600)
  const events: unknown[] = []
  const props: TocProps = $state({
    dynamic: true,
    open: false,
    on_open: ({ via }: { via: TocOpenVia }) => {
      events.push([`open`, via])
      props.open = false
    },
    on_close: ({ via }: { via: TocCloseVia }) => events.push([`close`, via]),
  })
  render(Toc, props)
  await tick()

  await click(`aside.toc > button`)
  await tick()

  expect(events).toEqual([
    [`open`, `trigger`],
    [`close`, `programmatic`],
  ])
  expect(props.open).toBe(false)
})

test(`mobile button opens the ToC, cross-fades its icon and centres the active item`, async () => {
  globalThis.innerWidth = 600
  set_headings(2)
  const scroll_to = vi.spyOn(Element.prototype, `scrollTo`)

  document.body.style.setProperty(`--text-color`, `rgb(1, 2, 3)`)
  onTestFinished(() => void document.body.style.removeProperty(`--text-color`))
  await mount_toc({ desktop: false })
  expect(document.querySelector(`aside.toc > nav`)).toBeNull()
  // the toggle's glyph follows the shared text color token
  expect(getComputedStyle(doc_query(`aside.toc > button`)).color).toBe(`rgb(1, 2, 3)`)
  // both glyphs stay mounted so CSS can transition between them
  const shown_icons = () =>
    [...document.querySelectorAll(`aside.toc > button > svg`)].map((svg) =>
      svg.classList.contains(`shown`),
    )
  expect(shown_icons()).toEqual([true, false]) // [closed, open]

  await click(`aside.toc button`)

  expect(shown_icons()).toEqual([false, true])
  expect(active_text()).toBe(`Heading 2`)
  expect(scroll_to).toHaveBeenCalledExactlyOnceWith({
    top: expect.any(Number),
    behavior: `instant`,
  })
})

// arrows walk the visible list and stop at its ends rather than wrapping
test.each([
  [`moves to the next item`, `ArrowDown`, 4, 1, 2],
  [`moves to the previous item`, `ArrowUp`, 4, 3, 2],
  [`holds at the last item`, `ArrowDown`, 2, 2, 2],
  [`holds at the first item`, `ArrowUp`, 2, 1, 1],
  // removing an earlier heading shifts every index: the arrow must start from the item
  // rendered for the active heading, not a row captured before the list re-rendered
  [`moves on after an earlier heading is removed`, `ArrowDown`, 4, 3, 4, `heading-1`],
])(`%s on %s`, async (_, key, count, active, expected, removed_id?: string) => {
  set_headings(count)
  set_window_width(600)
  mock_active_heading(`heading-${active}`)
  const props = $state<TocProps>({
    dynamic: true,
    open: true,
    active_toc_li: null,
    toc_items: [],
  })
  render(Toc, props)
  await tick()
  if (removed_id) {
    doc_query(`#${removed_id}`).remove()
    await tick()
  }

  press_key(globalThis, key)
  await tick()

  const active_li = doc_query(`aside.toc > nav > ol > li.active`)
  expect(active_li.textContent).toBe(`Heading ${expected}`)
  // the bound row follows the re-rendered list rather than a pre-removal copy
  expect(props.active_toc_li).toBe(active_li)
  expect(props.toc_items?.filter(Boolean)).toHaveLength(count - (removed_id ? 1 : 0))
})

test(`arrow navigation tolerates a target removed by its focus handler`, async () => {
  set_headings(2)
  mock_active_heading(`heading-1`)
  const items = $state(heading_items(2))
  await mount_toc({ items })
  const [first, second] = document.querySelectorAll<HTMLAnchorElement>(`aside.toc li > a`)
  first.focus()
  second.addEventListener(`focus`, () => items.pop())
  press_key(first, `ArrowDown`)
  await tick()
  expect([...document.querySelectorAll(`aside.toc li > a`)]).toHaveLength(1)
  expect(doc_query(`aside.toc li > a`)).toBe(first)
})

test(`moving the active heading re-runs only the two rows it moves between`, async () => {
  set_headings(8)
  set_window_width(1200)
  mock_active_heading(`heading-1`)
  spy_scroll_into_view()
  let id_reads = 0
  await mount_toc({ items: heading_items(8, () => id_reads++) })
  doc_query(`aside.toc > nav > ol > li.active > a`).focus()
  id_reads = 0
  press_key(document.activeElement ?? document.body, `ArrowDown`)
  await tick()
  expect(active_text()).toBe(`Heading 2`)
  // One read to navigate, then one per changed row.
  expect(id_reads).toBe(3)
  // and only the new active row's link is announced as current
  const links = [...document.querySelectorAll(`aside.toc li > a`)]
  expect(links.map((link) => link.getAttribute(`aria-current`))).toEqual(
    links.map((_, idx) => (idx === 1 ? `location` : null)),
  )
})

// a class that hides the active heading leaves the heading set as it was
test(`restyles hiding or revealing headings move the active one to a shown heading`, async () => {
  set_headings(3)
  mock_active_heading(`heading-2`)
  await mount_toc()
  expect(active_text()).toBe(`Heading 2`)
  const style = document.createElement(`style`)
  style.textContent = `.gone { display: none } .faded { visibility: hidden }`
  document.head.append(style)
  onTestFinished(() => style.remove())
  const restyle = async (id: string, css_class: string, on = true) => {
    doc_query(`#${id}`).classList.toggle(css_class, on)
    await next_task()
    await tick()
  }
  await restyle(`heading-2`, `gone`)
  expect(active_text()).toBe(`Heading 1`)
  // a clicked heading stays active while scrolling there, unless it stops showing
  spy_scroll_into_view()
  await click(toc_lis()[2])
  expect(active_text()).toBe(`Heading 3`)
  await restyle(`heading-3`, `faded`) // keeps its box, shows nothing
  expect(active_text()).toBe(`Heading 1`)
  // with every heading hidden none is active, until one shows again
  await restyle(`heading-1`, `faded`)
  expect(document.querySelector(`aside.toc li.active`)).toBeNull()
  await restyle(`heading-1`, `faded`, false)
  expect(active_text()).toBe(`Heading 1`)
})

// the collapsed-id set must be built once per change, not once per row lookup (O(N^2)):
// id reads at mount grow linearly with the heading count
test(`mounting a collapsing Toc reads heading ids in linear time`, async () => {
  const mount_reads = async (count: number) => {
    let id_reads = 0
    const items = heading_items(count, () => id_reads++)
    set_headings(count)
    const unmount = await mount_toc({ items, collapse_subheadings: `h3` })
    await unmount()
    return id_reads
  }
  const [reads_60, reads_120] = [await mount_reads(60), await mount_reads(120)]
  // linear: 2.0x (899 -> 1799); building the set per lookup measured 3.0x (1740 -> 5280)
  expect(reads_120 / reads_60).toBeLessThan(2.5)
})

test.each([`Enter`, ` `])(
  `desktop arrow keys move focus + selection and %j follows the real link`,
  async (key) => {
    set_headings(2)
    set_window_width(1200)
    mock_active_heading(`heading-1`)
    spy_scroll_into_view()
    await mount_toc()

    doc_query(`aside.toc > nav > ol > li.active > a`).focus()
    // dispatch on the focused li (bubbles) to mirror real keyboard usage
    press_key(document.activeElement ?? document.body, `ArrowDown`)
    await tick()

    // selection AND DOM focus move together; otherwise the focused li's own keydown
    // handler would override the arrow-navigation on the next Enter
    const link = doc_query<HTMLAnchorElement>(`aside.toc > nav > ol > li.active > a`)
    expect(link.textContent).toBe(`Heading 2`)
    expect(document.activeElement).toBe(link)

    // Enter activates the arrow-selected Heading 2, not the originally-focused Heading 1
    const click_spy = vi.spyOn(link, `click`)
    expect(press_key(link, key).defaultPrevented).toBe(key === ` `)
    if (key === `Enter`) {
      expect(click_spy).not.toHaveBeenCalled()
      link.click() // happy-dom does not dispatch the browser's default Enter click
    }
    expect(click_spy).toHaveBeenCalledOnce()
    expect(active_text()).toBe(`Heading 2`)
  },
)

// a null key means activate by clicking the first item instead of pressing a key. The
// behavior passes straight through to scrollIntoView, so each path and value appear once.
test.each([
  [`space`, ` `, `smooth`, `smooth`],
  [`enter`, `Enter`, `auto`, `auto`],
  [`enter`, `Enter`, undefined, `smooth`], // default scroll_behavior when prop omitted
  [`click`, null, `auto`, `auto`],
] as const)(
  `%s with scroll_behavior=%s scrolls with behavior %s`,
  async (_, key, scroll_behavior, expected_behavior) => {
    set_headings(2)
    const scroll_into_view_mock = spy_scroll_into_view()
    const replace_state_mock = vi.spyOn(history, `replaceState`)
    const anchor_click = vi.spyOn(HTMLAnchorElement.prototype, `click`)
    const onclick = vi.fn()

    // an open mobile ToC takes keys without needing focus or hover
    set_window_width(600)
    await mount_toc({ open: true, scroll_behavior, li_props: { onclick } })
    // keys act on the active item, the last heading in happy-dom; a click picks the first
    const item_idx = key === null ? 1 : 2
    const expected_link = doc_query(`aside.toc ol li:nth-child(${item_idx}) > a`)
    if (key === null) doc_query(`aside.toc ol li`).click()
    else press_key(globalThis, key)

    expect(scroll_into_view_mock).toHaveBeenCalledWith({
      behavior: expected_behavior,
      block: `start`,
    })
    expect(anchor_click).toHaveBeenCalledOnce()
    expect(anchor_click.mock.contexts[0]).toBe(expected_link)
    expect(expected_link).toHaveProperty(`hash`, `#heading-${item_idx}`)
    expect(onclick).toHaveBeenCalledOnce()
    expect(replace_state_mock).not.toHaveBeenCalled()
  },
)

// a null via means the key is absent from react_to_keys, so nothing should happen. Escape
// from inside the panel hands focus to the toggle, else unmounting the panel drops it on
// <body>; from outside, focus stays put.
test.each([
  [`Escape closes the mobile ToC`, `Escape`, `escape`, false, [`Escape`]],
  [
    `Escape inside the panel hands focus to the toggle`,
    `Escape`,
    `escape`,
    true,
    undefined,
  ],
  [`Tab out of a focused ToC closes it`, `Tab`, `tab`, true, undefined],
  [`an empty react_to_keys ignores Escape`, `Escape`, null, false, []],
])(`%s`, async (_, key, via, inside, react_to_keys) => {
  set_headings(2)
  set_window_width(600)
  const on_close = vi.fn()
  await mount_toc({ open: true, react_to_keys, on_close })

  if (inside) doc_query(`aside.toc > nav > ol > li.active > a`).focus()
  const key_event = press_key(document.activeElement ?? document.body, key)
  await tick()

  // Tab must stay un-prevented so focus still leaves the ToC
  expect(key_event.defaultPrevented).toBe(via === `escape`)
  if (via === null) expect(on_close).not.toHaveBeenCalled()
  else expect(on_close).toHaveBeenCalledExactlyOnceWith({ desktop: false, via })
  if (via === `escape`)
    expect(document.activeElement).toBe(
      inside ? doc_query(`aside.toc > button`) : document.body,
    )
})

// A dialog opened over the mobile panel registers a newer Escape layer, so it closes
// first and the ToC stays open
test(`a modal dialog over the open mobile ToC takes Escape`, async () => {
  set_headings(2)
  set_window_width(600)
  const on_close = vi.fn()
  await mount_toc({ open: true, on_close })
  render(Dialog, { open: true, children: raw_snippet(`<p>dialog</p>`) })
  await tick()

  press_key(document.body, `Escape`)
  await tick()

  expect(on_close).not.toHaveBeenCalled()
  expect(doc_query(`aside.toc > button`).getAttribute(`aria-expanded`)).toBe(`true`)
})

// The hover check used to scan the whole document for :hover on every keystroke. Chords
// (Cmd+Arrow scrolls the page), IME composition and Shift+Space (page up) belong to the
// browser even with focus in the ToC, and desktop has nothing for Escape to close, even
// with `open` left true (bound, or carried over from a resized mobile panel).
test.each<[string, string, KeyboardEventInit, boolean, boolean?]>([
  [`Escape with a focused desktop ToC has nothing to close`, `Escape`, {}, true],
  [`Escape on a desktop ToC with open=true`, `Escape`, {}, true, true],
  [`ArrowUp skips a desktop ToC neither hovered nor focused`, `ArrowUp`, {}, false],
  [`Ctrl+ArrowDown`, `ArrowDown`, { ctrlKey: true }, true],
  [`Meta+ArrowDown`, `ArrowDown`, { metaKey: true }, true],
  [`Alt+ArrowDown`, `ArrowDown`, { altKey: true }, true],
  [`a composing ArrowDown`, `ArrowDown`, { isComposing: true }, true],
  [`Shift+Space on a link`, ` `, { shiftKey: true }, true],
  [`Ctrl+Space on a link`, ` `, { ctrlKey: true }, true],
])(`%s stays un-prevented and moves nothing`, async (_, key, init, focused, open) => {
  set_headings(3)
  const on_close = vi.fn()
  await mount_toc({ open, on_close })
  const active_before = doc_query(`aside.toc li.active`)
  if (focused) doc_query(`aside.toc li.active > a`).focus()
  const on_click = vi.fn()
  doc_query(`aside.toc`).addEventListener(`click`, on_click, true)
  const query_spy = vi.spyOn(document, `querySelectorAll`)
  const key_event = press_key(document.activeElement ?? document.body, key, init)
  await tick()
  expect(query_spy).not.toHaveBeenCalled()
  expect(key_event.defaultPrevented).toBe(false)
  expect(doc_query(`aside.toc li.active`)).toBe(active_before)
  expect(on_click).not.toHaveBeenCalled()
  expect(on_close).not.toHaveBeenCalled()
})

test(`mutation observer tracks headings added and removed after mount`, async () => {
  set_body(`<div id="content"><h2 id="initial">Initial Heading</h2></div>`)
  const scroll_into_view_mock = spy_scroll_into_view()
  await mount_toc()
  expect(toc_texts()).toEqual([`Initial Heading`])
  const stale_item = doc_query(`aside.toc ol li`)

  doc_query(`#content`).insertAdjacentHTML(
    `beforeend`,
    `<h3 id="added-heading">Added Heading</h3>`,
  )
  await tick()
  expect(toc_texts()).toEqual([`Initial Heading`, `Added Heading`])

  doc_query(`#initial`).remove()
  await tick()
  expect(toc_texts()).toEqual([`Added Heading`])

  // the li captured before the rebuild no longer maps to a live heading, so it can't scroll
  stale_item.dispatchEvent(new MouseEvent(`click`, { bubbles: true }))
  expect(scroll_into_view_mock).not.toHaveBeenCalled()
})

test(`heading and ancestor attribute changes update heading_selector membership`, async () => {
  set_body(
    `<h2 id="a">Alpha</h2><h3 id="b">Beta</h3><h4 id="c">Gamma</h4><main><h5 id="d">Delta</h5></main><h2 class="toc-exclude">Epsilon</h2><h6 id="f">Zeta</h6>`,
  )
  onTestFinished(() => {
    document.body.classList.remove(`deep`)
    delete document.documentElement.dataset.full
  })
  await mount_toc({
    heading_selector: `h2, body.deep h3, [data-full] h4, main.expanded h5, h6[data-toc-heading]`,
  })
  expect(toc_texts()).toEqual([`Alpha`])
  // the heading's own class and attributes
  doc_query(`.toc-exclude`).classList.remove(`toc-exclude`)
  doc_query(`#f`).setAttribute(`data-toc-heading`, ``)
  await tick()
  expect(toc_texts()).toEqual([`Alpha`, `Epsilon`, `Zeta`])

  document.body.classList.add(`deep`)
  await tick()
  expect(toc_texts()).toEqual([`Alpha`, `Beta`, `Epsilon`, `Zeta`])
  document.documentElement.dataset.full = ``
  await tick()
  expect(toc_texts()).toEqual([`Alpha`, `Beta`, `Gamma`, `Epsilon`, `Zeta`])
  doc_query(`main`).classList.add(`expanded`)
  await tick()
  expect(toc_texts()).toEqual([`Alpha`, `Beta`, `Gamma`, `Delta`, `Epsilon`, `Zeta`])
})

test(`unrelated DOM mutations skip the heading rebuild while real changes don't`, async () => {
  set_body(`<h2 id="a">Alpha</h2><h2 id="b">Beta</h2><p>Original</p>`)
  const get_heading_data = vi.fn((node: HTMLHeadingElement) => ({
    id: node.id,
    level: Number(node.nodeName[1]),
    title: node.textContent ?? ``,
  }))
  await mount_toc({ get_heading_data })
  get_heading_data.mockClear()

  // happy-dom returns all-zero rects, so set_active_heading picks the last heading
  expect(active_text()).toBe(`Beta`)

  // arrange rects so any rebuild's set_active_heading() would switch active to Alpha
  mock_active_heading(`a`)
  // every childList record used to trigger a full-document heading re-query, so any
  // unrelated insertion paid for it. `doc_query` is singular, so it cannot trip this spy.
  const query_spy = vi.spyOn(document, `querySelectorAll`)

  // a heading-less subtree (a toast, a virtualized row) must skip the rebuild,
  // so set_active_heading never runs and active stays put
  const noise = document.createElement(`div`)
  noise.innerHTML = `<span>row</span><span>row</span>`
  document.body.append(noise)
  await tick()
  expect(query_spy).not.toHaveBeenCalled()
  expect(active_text()).toBe(`Beta`)

  noise.remove()
  await tick()
  expect(query_spy).not.toHaveBeenCalled()

  // Text changes outside headings and root style writes must also leave the active item alone.
  onTestFinished(() => {
    document.documentElement.style.removeProperty(`--scroll-y`)
    document.body.removeAttribute(`data-theme`)
  })
  ;(doc_query(`p`).firstChild as Text).data = `Changed`
  document.documentElement.style.setProperty(`--scroll-y`, `10px`)
  await tick()
  expect(query_spy).not.toHaveBeenCalled()
  expect(get_heading_data).not.toHaveBeenCalled()
  expect(active_text()).toBe(`Beta`)

  // <body>/<html> attributes can change selector membership, so they re-query, but an
  // unchanged heading set keeps the active item
  document.body.setAttribute(`data-theme`, `dark`)
  await tick()
  expect(query_spy).toHaveBeenCalled()
  expect(active_text()).toBe(`Beta`)
  query_spy.mockClear()

  // appending a real heading changes the set, so the rebuild runs and active updates
  document.body.insertAdjacentHTML(`beforeend`, `<h2 id="c">Gamma</h2>`)
  await tick()
  expect(query_spy).toHaveBeenCalled()
  expect(active_text()).toBe(`Gamma`)
})

test.each([
  [
    `characterData`,
    (heading: HTMLElement) => ((heading.firstChild as Text).data = `New`),
    [`New`, `#old`],
  ],
  [`childList`, (heading: HTMLElement) => (heading.textContent = `New`), [`New`, `#old`]],
  [`id attribute`, (heading: HTMLElement) => (heading.id = `new`), [`Old`, `#new`]],
])(`heading %s edits update the ToC`, async (_, edit, expected) => {
  set_body(`<h2 id="old">Old</h2>`)
  await mount_toc()
  expect(toc_texts()).toEqual([`Old`])

  edit(doc_query(`body > h2`))
  await tick()
  const link = doc_query(`aside.toc li > a`)
  expect([link.textContent.trim(), link.getAttribute(`href`)]).toEqual(expected)
})

test(`rebinds when a heading element is replaced with identical content`, async () => {
  set_body(`<h2 id="a">Title</h2>`)
  await mount_toc()

  // a framework re-render can swap in a fresh element with the same id/text; the
  // element-identity check must rebuild so clicks target the live (attached) heading
  doc_query(`#a`).outerHTML = `<h2 id="a">Title</h2>`
  const scroll_spy = vi.spyOn(doc_query(`#a`), `scrollIntoView`)
  await tick()

  doc_query(`aside.toc li`).click()
  expect(scroll_spy).toHaveBeenCalled()
})

// Tests for issue #50: scroll_target prevents flicker during programmatic scrolling
// https://github.com/janosh/svelte-toc/issues/50
describe(`scroll_target behavior`, () => {
  const scroll_mock = vi.fn<Element[`scrollIntoView`]>()

  // unmocked headings all report top=0, so plain detection lands on the last: `Heading 3`
  // means scroll_target was released, `Heading 1` that it still pins the clicked heading
  beforeEach(() => {
    set_headings(3)
    scroll_mock.mockClear()
    vi.spyOn(Element.prototype, `scrollIntoView`).mockImplementation(scroll_mock)
  })

  test.each([
    [`scrollend`, () => globalThis.dispatchEvent(new Event(`scrollend`))],
    [`the fallback timeout`, () => vi.advanceTimersByTime(1000)],
  ])(`%s releases scroll_target back to scroll detection`, async (_, release) => {
    vi.useFakeTimers() // keeps the fallback dormant unless a case advances it
    await mount_toc({ open: true })
    expect(active_text()).toBe(`Heading 3`)

    await click(`aside.toc ol li`)
    // the clicked heading goes active at once and survives intermediate scrolls
    expect(active_text()).toBe(`Heading 1`)
    expect(scroll_mock).toHaveBeenCalledOnce()
    // the last events of a scroll that was under way before the click release nothing
    globalThis.dispatchEvent(new Event(`scrollend`))
    await scroll()
    expect(active_text()).toBe(`Heading 1`)

    vi.spyOn(document.documentElement, `scrollTop`, `get`).mockReturnValue(100)
    release()
    await scroll()
    expect(active_text()).toBe(`Heading 3`)
  })

  // a distance to the target that grows past the 50px threshold reads as the user
  // scrolling away; a shrinking one as the smooth scroll still closing in
  test.each([
    [`holds while the smooth scroll closes in`, 2000, [1500, 800, 200], `Heading 1`],
    [`releases when the user scrolls away`, 150, [150, 500], `Heading 3`],
  ] as const)(`scroll_target %s`, async (_, initial_top, tops, expected) => {
    await mount_toc({ open: true })

    let mock_top: number = initial_top
    vi.spyOn(doc_query(`#heading-1`), `getBoundingClientRect`).mockImplementation(() =>
      dom_rect({ top: mock_top }),
    )

    await click(`aside.toc ol li`)
    expect(active_text()).toBe(`Heading 1`)

    for (const top of tops) {
      mock_top = top
      await scroll()
    }
    expect(active_text()).toBe(expected)
  })

  test(`removing scroll target activates a remaining heading`, async () => {
    await mount_toc({ open: true })

    await click(`aside.toc ol li`)
    expect(active_text()).toBe(`Heading 1`)

    doc_query(`#heading-1`).remove()
    await tick()

    expect(active_text()).toBe(`Heading 3`)
  })

  test(`rapid clicks activate last clicked item`, async () => {
    await mount_toc({ open: true })

    const items = document.querySelectorAll<HTMLLIElement>(`aside.toc ol li`)
    items[2].click()
    items[0].click()
    items[1].click()
    await tick()

    expect(active_text()).toBe(`Heading 2`)
    expect(scroll_mock).toHaveBeenCalledTimes(3)
  })
})

// A ToC beside a scrolling pane inside an app: headings, ids and scrolling all stay in the
// pane, whose top edge is the active offset's zero, and the page's URL stays untouched.
describe(`scroll_root`, () => {
  // an `#a` outside the pane, as another mounted pane would repeat it
  const set_pane = () => {
    set_body(
      `<h2 id="a">Outside</h2><div id="pane"><h2 id="a">Inside A</h2><h2 id="b">Inside B</h2></div>`,
    )
    return doc_query(`#pane`)
  }

  test.each([
    [`discovered`, undefined],
    [`from items`, [{ id: `a`, level: 2, title: `Inside A` }]],
  ] as const)(`%s headings resolve inside the pane, not the page`, async (_, items) => {
    const pane = set_pane()
    const scroll_into_view_mock = spy_scroll_into_view()
    await mount_toc({ scroll_root: pane, items })
    expect(toc_texts()).toEqual(items ? [`Inside A`] : [`Inside A`, `Inside B`])
    await click(`aside.toc ol li`)
    expect(scroll_into_view_mock.mock.contexts).toEqual([pane.querySelector(`#a`)])
  })

  test(`the pane's scroll moves the active heading, measured from the pane's top`, async () => {
    const pane = set_pane()
    vi.spyOn(pane, `getBoundingClientRect`).mockReturnValue(dom_rect({ top: 500 }))
    const [inside_a, inside_b] = pane.querySelectorAll(`h2`)
    let b_top = 700
    vi.spyOn(inside_a, `getBoundingClientRect`).mockReturnValue(dom_rect({ top: 450 }))
    vi.spyOn(inside_b, `getBoundingClientRect`).mockImplementation(() =>
      dom_rect({ top: b_top }),
    )
    await mount_toc({ scroll_root: pane })
    // 200px below the pane's top: not yet past the 100px offset, though far past the page's
    expect(active_text()).toBe(`Inside A`)
    b_top = 550
    pane.dispatchEvent(new Event(`scroll`))
    await tick()
    expect(active_text()).toBe(`Inside B`)
    // a heading without a box is skipped, whatever top its zero rect reports
    inside_b.setAttribute(`style`, `display: none`)
    pane.dispatchEvent(new Event(`scroll`))
    await tick()
    expect(active_text()).toBe(`Inside A`)
    // before any heading is passed, the first visible one is active, not a hidden first one
    inside_b.removeAttribute(`style`)
    inside_a.setAttribute(`style`, `display: none`)
    b_top = 700
    pane.dispatchEvent(new Event(`scroll`))
    await tick()
    expect(active_text()).toBe(`Inside B`)
  })

  test.each([true, false])(
    `update_fragment=%s decides whether a click navigates`,
    async (update_fragment) => {
      const pane = set_pane()
      const scroll_into_view_mock = spy_scroll_into_view()
      const anchor_click = vi.spyOn(HTMLAnchorElement.prototype, `click`)
      await mount_toc({ scroll_root: pane, update_fragment })
      // clicking the link itself: the browser would follow it unless the click is prevented
      const link = doc_query(`aside.toc ol li:nth-child(2) > a`)
      const event = new MouseEvent(`click`, { bubbles: true, cancelable: true })
      link.dispatchEvent(event)
      // clicking the row: forwarded to its link only when the fragment updates
      doc_query(`aside.toc ol li`).click()
      await tick()
      expect(event.defaultPrevented).toBe(!update_fragment)
      expect(anchor_click).toHaveBeenCalledTimes(update_fragment ? 1 : 0)
      expect(scroll_into_view_mock.mock.contexts).toEqual([
        pane.querySelector(`#b`),
        pane.querySelector(`#a`),
      ])
    },
  )
})

const above_toc = { top: 0, bottom: 50 }
const over_toc = { top: 150, bottom: 250 }
test.each([
  [`overlapping a selector's match`, `.banner`, 1200, over_toc, true],
  [`overlapping a given element`, undefined, 1200, over_toc, true],
  [`clear of every banner`, `.banner`, 1200, above_toc, false],
  [`overlapping on mobile`, `.banner`, 600, over_toc, false],
  [`without a matching element`, `.missing`, 1200, over_toc, false],
])(`hide_on_intersect with a ToC %s`, async (_, selector, width, banner_rect, hides) => {
  set_body(`<h2>Heading 1</h2><div class="banner"></div><div class="banner"></div>`)
  globalThis.innerWidth = width
  const banners = [...document.querySelectorAll<HTMLElement>(`.banner`)]
  await mount_toc({ hide_on_intersect: selector ?? banners, open: true })
  const aside = doc_query(`aside.toc`)
  const place = (element: Element, rect: Partial<DOMRect>) =>
    vi
      .spyOn(element, `getBoundingClientRect`)
      .mockReturnValue(dom_rect({ left: 0, right: 1200, ...rect }))
  // top-right, so only a banner's vertical extent decides overlap
  place(aside, { top: 100, bottom: 300, left: 800, right: 1000 })
  place(banners[0], above_toc)
  place(banners[1], banner_rect)
  await scroll()
  // opacity: 0 alone leaves the links tabbable, so the subtree must be inert while hidden
  const hidden = () => [
    aside.classList.contains(`intersecting`),
    aside.hasAttribute(`inert`),
  ]
  expect(hidden()).toEqual([hides, hides])
  // and shows again once the banner scrolls past
  place(banners[1], { top: 500, bottom: 600 })
  await scroll()
  expect(hidden()).toEqual([false, false])
})

describe(`Element Prop Bags`, () => {
  // class values vary (string/array/object) to cover Svelte's forms
  test.each([
    [
      `aside_props`,
      `aside.toc`,
      [`custom`, { object: true }],
      [`toc`, `custom`, `object`],
    ],
    [`nav_props`, `nav`, `custom`, [`custom`]],
    [`title_props`, `nav h2`, { custom: true }, [`toc-title`, `toc-exclude`, `custom`]],
    [`ol_props`, `nav ol`, `custom`, [`custom`], { start: `3` }],
    [`li_props`, `nav li`, `custom`, [`active`, `custom`], { value: `7` }],
  ])(
    `%s merge into %s`,
    async (
      prop_name,
      selector,
      class_value,
      expected_classes,
      native_attributes: Record<string, string> = {},
    ) => {
      set_headings(1)
      const attributes = { 'data-testid': prop_name, ...native_attributes }
      const style = `opacity: 0.5;` // a longhand, since happy-dom would split a shorthand
      await mount_toc({ [prop_name]: { class: class_value, style, ...attributes } })

      const element = doc_query(selector)
      expect([...element.classList]).toEqual(expect.arrayContaining(expected_classes))
      expect(element.getAttribute(`style`)).toContain(style)
      for (const [name, value] of Object.entries(attributes))
        expect(element.getAttribute(name)).toBe(value)
    },
  )

  test(`open_button_props can disable a toggle with headings`, async () => {
    set_headings(1)
    set_window_width(500)
    await mount_toc({ open_button_props: { disabled: true } })
    expect(doc_query<HTMLButtonElement>(`aside.toc > button`).disabled).toBe(true)
  })

  test(`open_button_props merge into the toggle, whose click their onclick can cancel`, async () => {
    set_headings(1)
    set_window_width(500)
    const on_open = vi.fn()
    const onclick = vi.fn((event: MouseEvent) => event.preventDefault())
    const style = `opacity: 0.5;`
    const open_button_props = { class: `custom`, style, title: `Contents`, onclick }
    await mount_toc({ on_open, open_button_props })
    const toggle = doc_query(`aside.toc > button`)
    expect([...toggle.classList]).toContain(`custom`)
    expect(
      [`style`, `title`, `type`, `aria-label`].map((name) => toggle.getAttribute(name)),
    ).toEqual([style, `Contents`, `button`, `Open table of contents`])
    await click(toggle)
    expect(onclick).toHaveBeenCalledOnce()
    expect(on_open).not.toHaveBeenCalled()
  })

  test(`li_props.style preserves generated styles without multiline whitespace`, async () => {
    set_nested_pair()
    await mount_toc({ li_props: { style: `padding-left: 10px;` } })

    const style_attribute = doc_query(`aside.toc nav ol li:nth-child(2)`).getAttribute(
      `style`,
    )
    expect(style_attribute).toContain(`padding-left: 10px;`)
    // happy-dom's parser drops these, so assert on what Svelte wrote, not on the element
    expect(written_style_values(`margin-left`)).toContainEqual(
      expect.stringContaining(`calc(1 *`),
    )
    expect(written_style_values(`font-size`)).not.toEqual([])
    expect(written_css_texts.join(``)).not.toContain(`\n`)
  })

  // equal specificity, so source order decides: with hover first, an unset --toc-active-bg
  // made `background` invalid on the active row and swallowed its hover fill
  test(`the hover rule is declared after the active rule`, async () => {
    set_headings(1)
    await mount_toc()

    const css = document.head.textContent
    expect(css.indexOf(`--toc-li-hover-bg,`)).toBeGreaterThan(
      css.indexOf(`--toc-active-bg`),
    )
  })

  test.each([
    [`aside`, /box-sizing: border-box;/, /^:where\(/],
    [`nav`, /overflow: var\(--toc-overflow, auto\);/, /^:where\(/],
    [`list item`, /color: var\(--toc-li-color\);/, /^:where\(/],
    [`open button`, /bottom: var\(--toc-mobile-btn-bottom, 0\);/, /^:where\(/],
    // https://github.com/janosh/svelte-toc/issues/71
    [
      `ordered list structure`,
      /list-style: var\(--toc-ol-list-style, none\);/,
      /^aside\.toc.*> nav.*> ol/,
    ],
    // under `:where()` a host `button { padding }` reset outweighed this and resized the
    // hit target, leaving the toggle a different size from Nav's burger
    [
      `open button box`,
      /padding-block: var\(--toc-mobile-btn-padding, [\d.]+rem\);/,
      /^aside\.toc.*> button/,
    ],
  ])(`%s rule has the expected specificity`, async (_, declaration, selector) => {
    set_nested_pair()
    await mount_toc()
    const css = document.head.textContent
    expect(find_matching_css_selector(css, declaration)).toMatch(selector)
  })
})

describe(`collapse_subheadings`, () => {
  // expected_collapsed is a 0/1 mask over the 8 nested headings in document order
  test.each([
    [`collapse disabled`, false, `detail-1-2-1`, [0, 0, 0, 0, 0, 0, 0, 0]],
    [`full nesting with h2 active`, true, `section-1`, [0, 0, 1, 1, 0, 1, 0, 1]],
    [`full nesting with h3 active`, true, `sub-1-1`, [0, 0, 0, 0, 0, 1, 0, 1]],
    [`full nesting with h4 active`, true, `detail-1-1-1`, [0, 0, 0, 0, 0, 1, 0, 1]],
    // deep active under a second-position parent: a preceding uncle's subtree
    // (detail-1-1-*) must stay collapsed, exercising the ancestor-chain walk
    [
      `full nesting, active h4 under second h3`,
      true,
      `detail-1-2-1`,
      [0, 0, 1, 1, 0, 0, 0, 1],
    ],
    // the top level never collapses; everything under the unrelated Section 1 does
    [`full nesting, trailing h3 active`, true, `sub-2-1`, [0, 1, 1, 1, 1, 1, 0, 0]],
    [`h3 threshold with h2 active`, `h3`, `section-1`, [0, 0, 0, 0, 0, 0, 0, 1]],
  ] as const)(`%s`, async (_, mode, active_id, collapsed_mask) => {
    set_body(`
      <h2 id="section-1">Section 1</h2>
      <h3 id="sub-1-1">Sub 1.1</h3>
      <h4 id="detail-1-1-1">Detail 1.1.1</h4>
      <h4 id="detail-1-1-2">Detail 1.1.2</h4>
      <h3 id="sub-1-2">Sub 1.2</h3>
      <h4 id="detail-1-2-1">Detail 1.2.1</h4>
      <h2 id="section-2">Section 2</h2>
      <h3 id="sub-2-1">Sub 2.1</h3>
    `)
    mock_active_heading(active_id)
    await mount_toc({ collapse_subheadings: mode })

    // collapsed rows also leave the accessibility tree and the tab order
    const states = toc_lis().map((li) => [
      li.classList.contains(`collapsed`),
      li.getAttribute(`aria-hidden`),
      li.querySelector(`a`)?.getAttribute(`tabindex`),
    ])
    expect(states).toEqual(
      collapsed_mask.map((bit) => (bit ? [true, `true`, `-1`] : [false, null, `0`])),
    )
  })

  test.each([`h9`, `hx`, `3`])(`invalid collapse mode %s throws`, async (mode) => {
    await expect(
      mount_toc({ collapse_subheadings: mode as CollapseMode }),
    ).rejects.toThrow(`Toc received invalid collapse_subheadings='${mode}'`)
  })
})

test.each([`scrollend`, `timeout`, `older unmount`, `newer unmount`])(
  `overlapping TOCs restore root styles on %s`,
  async (completion) => {
    vi.useFakeTimers()
    const { style } = document.documentElement
    style.setProperty(`scroll-behavior`, `auto`, `important`)
    try {
      set_headings(2)
      const unmounts = [await mount_toc(), await mount_toc({ scroll_behavior: `auto` })]
      const panels = document.querySelectorAll(`aside.toc`)
      for (const link of panels[0].querySelectorAll<HTMLAnchorElement>(`li > a`))
        link.click()
      expect(style.scrollBehavior).toBe(`smooth`)
      for (const link of panels[1].querySelectorAll<HTMLAnchorElement>(`li > a`))
        link.click()
      await vi.advanceTimersByTimeAsync(20)
      expect(style.scrollBehavior).toBe(`auto`)
      if (completion === `scrollend`) {
        vi.spyOn(document.documentElement, `scrollTop`, `get`).mockReturnValue(100)
        window.dispatchEvent(new Event(`scrollend`))
      } else if (completion === `timeout`) await vi.advanceTimersByTimeAsync(1000)
      else {
        const idx = completion === `older unmount` ? 0 : 1
        await unmounts[idx]()
        expect(style.scrollBehavior).toBe(idx === 0 ? `auto` : `smooth`)
        await unmounts[1 - idx]()
      }
      expect(style.scrollBehavior).toBe(`auto`)
      expect(style.getPropertyPriority(`scroll-behavior`)).toBe(`important`)
    } finally {
      style.removeProperty(`scroll-behavior`)
    }
  },
)

// short trailing sections never pass the offset line, so at max scroll the last heading in
// the viewport wins; anywhere above the bottom the usual "last scrolled past" rule holds
test.each([
  [500, `Heading 4`], // at the bottom: 500 + 600 >= 1100
  [100, `Heading 2`],
  [0, `Heading 2`], // an unscrolled page keeps the usual rule
])(`at scrollTop=%s the active heading is %s`, async (scroll_top, expected) => {
  set_headings(4)
  mock_active_heading(`heading-2`) // tops: -20, -10, 100, 200
  const root = document.documentElement
  vi.spyOn(root, `scrollTop`, `get`).mockReturnValue(scroll_top)
  vi.spyOn(root, `clientHeight`, `get`).mockReturnValue(scroll_top === 0 ? 1100 : 600)
  vi.spyOn(root, `scrollHeight`, `get`).mockReturnValue(1100)
  await mount_toc()
  await scroll()
  expect(active_text()).toBe(expected)
})
