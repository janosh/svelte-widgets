<script lang="ts">
  import type { Snippet } from 'svelte'
  import { untrack } from 'svelte'
  import type { SVGAttributes, SvelteHTMLElements } from 'svelte/elements'
  import { blur, type BlurParams } from 'svelte/transition'
  import type { CollapseMode, TocCloseVia, TocHeadingData, TocOpenVia } from './types'
  import { create_key_selector } from './internal/key-selector.svelte.ts'
  import { flash_toc_target, get_heading_visibility } from './toc-utils'
  import {
    is_editable_event_target,
    is_modified_click,
    is_modifier_chord,
  } from './shortcuts'
  import {
    deep_active_element,
    escape_layer,
    focus_within,
    is_composing,
    override_style,
  } from './attachments/shared'
  import { fragment_href } from './heading-anchors'
  import { track_open } from './internal/open-state.svelte.ts'
  import { merge_defaults, TOC_LABELS, type TocLabels } from './labels'

  let {
    active_heading = $bindable(null),
    active_heading_scroll_offset = 100,
    active_toc_li = $bindable(null),
    aside = $bindable(),
    breakpoint = 1000,
    desktop = $bindable(true),
    flash_clicked_headings_for_ms: flash_duration_ms = 1500,
    get_heading_data = (node: HTMLHeadingElement): TocHeadingData => ({
      id: node.id,
      level: Number(node.nodeName[1]),
      title: node.textContent ?? ``,
    }),
    headings = $bindable([]),
    heading_selector = `:is(h2, h3, h4)`,
    exclude_selector = `.toc-exclude`,
    hide = $bindable(false),
    hide_on_intersect = null,
    items,
    dynamic = false,
    auto_hide = true,
    keep_active_toc_item_in_view = true,
    min_items = 0,
    nav = $bindable(),
    open = $bindable(false),
    labels,
    react_to_keys = [`ArrowDown`, `ArrowUp`, ` `, `Enter`, `Escape`, `Tab`],
    scroll_behavior = `smooth`,
    scroll_root = null,
    title = `On this page`,
    toc_items = $bindable([]),
    update_fragment = true,
    warn_on_empty = false,
    collapse_subheadings = false,
    blur_params = { duration: 200 },
    open_toc_icon,
    title_snippet,
    toc_item,
    footer,
    on_open,
    on_close,
    aside_props = {},
    nav_props = {},
    title_props = {},
    ol_props = {},
    li_props = {},
    open_button_props = {},
    open_button_icon_props = {},
  }: {
    active_heading?: HTMLHeadingElement | null
    active_heading_scroll_offset?: number
    // row rendered for active_heading, re-derived whenever the list re-renders
    active_toc_li?: HTMLLIElement | null
    aside?: HTMLElement | undefined
    breakpoint?: number // px window width below which the ToC switches to mobile
    desktop?: boolean
    flash_clicked_headings_for_ms?: number
    get_heading_data?: (node: HTMLHeadingElement) => TocHeadingData | null
    // the querySelectorAll(heading_selector) result, exposed for binding
    headings?: HTMLHeadingElement[]
    heading_selector?: string
    exclude_selector?: string
    hide?: boolean
    hide_on_intersect?: string | HTMLElement[] | null
    // Static heading metadata renders links on the server; DOM IDs remain authoritative.
    items?: readonly TocHeadingData[]
    // Observe headings added, removed, or changed after mount.
    dynamic?: boolean
    auto_hide?: boolean
    keep_active_toc_item_in_view?: boolean // requires scrollend event browser support
    min_items?: number
    nav?: HTMLElement | undefined
    open?: boolean
    labels?: Partial<TocLabels>
    react_to_keys?: false | string[]
    scroll_behavior?: `auto` | `smooth`
    // The scrolling element holding the headings, for a ToC beside a pane inside an app
    // rather than the page: headings are queried and watched inside it, its scrolling
    // drives the active heading, and the active offset counts from its top edge.
    scroll_root?: HTMLElement | null
    title?: string
    toc_items?: HTMLLIElement[]
    // Clicking an item also navigates to its `#id` fragment. Off for a pane inside an app,
    // whose URL is not the page's to change and whose ids may repeat in other mounted panes.
    update_fragment?: boolean
    warn_on_empty?: boolean
    // collapse subheadings under inactive parents. true = every level collapses
    // independently; 'h3' = deepest collapsing level, h4+ expand with their h3 ancestor
    collapse_subheadings?: CollapseMode
    blur_params?: BlurParams | null | undefined
    open_toc_icon?: Snippet
    title_snippet?: Snippet
    toc_item?: Snippet<[TocHeadingData]>
    // Supplemental navigation inside the same desktop/mobile panel.
    footer?: Snippet
    // Panel transitions with their cause: `trigger` the toggle button, `pointer` a click outside,
    // `select` a ToC item, `escape`, `tab`, or `programmatic` for a bound `open` change.
    on_open?: (detail: { via: TocOpenVia; desktop: boolean }) => void
    on_close?: (detail: { via: TocCloseVia; desktop: boolean }) => void
    aside_props?: SvelteHTMLElements[`aside`]
    nav_props?: SvelteHTMLElements[`nav`]
    title_props?: SvelteHTMLElements[`h2`]
    ol_props?: SvelteHTMLElements[`ol`]
    li_props?: SvelteHTMLElements[`li`]
    open_button_props?: SvelteHTMLElements[`button`]
    open_button_icon_props?: SVGAttributes<SVGSVGElement>
  } = $props()

  // Distinguish the TOC from Nav's burger; cropped viewBoxes align their visual weight.
  const TOGGLE_ICONS = {
    closed: {
      view_box: `1.9 3.9 16.2 12.2`,
      stroke_width: 2.1,
      path: `M3 5.5h.01M7 5.5h10M6 10h.01M10 10h7M6 14.5h.01M10 14.5h7`,
    },
    open: { view_box: `2.5 2.5 15 15`, stroke_width: 1.95, path: `M5 5l10 10M15 5L5 15` },
  }
  // fallback to clear scroll_target if scrollend never fires (e.g. no scroll needed)
  const scroll_target_fallback_ms = 1000
  // distance increase (px) that counts as the user manually scrolling away from a target
  const manual_scroll_threshold_px = 50
  const custom_interactive_selector = `a, button, input, select, textarea, summary, [role="button"], [role="link"], [tabindex]`
  // Shift+Space and chords (Ctrl+Enter etc.) stay the browser's
  const is_activation_key = (event: KeyboardEvent) =>
    !is_modifier_chord(event) &&
    (event.key === `Enter` || (event.key === ` ` && !event.shiftKey))

  let window_width: number = $state(0)
  let toggle_button: HTMLButtonElement | null = $state(null)
  // ignores spurious scrollend events chrome fires on page load before any real scrolling
  let page_has_scrolled: boolean = $state(false)
  // desktop only
  let is_overlapping_hide_target: boolean = $state(false)
  // target of a programmatic scroll; keeps scroll events from moving active_heading to
  // intermediate headings while a smooth scroll is under way
  let scroll_target: HTMLHeadingElement | null = $state(null)
  let scroll_target_timeout: ReturnType<typeof setTimeout> | undefined
  // Infinity so the first scroll event always passes the "distance increasing" check
  let prev_scroll_target_distance = Infinity
  let discovered_items: TocHeadingData[] = $state([])
  // rows are keyed by id and `#id` only reaches the first match, so keep each id's first entry
  function first_per_id<T extends { id: string }>(entries: Iterable<T>): T[] {
    const seen_ids = new Set<string>()
    const unique: T[] = []
    for (const entry of entries) {
      if (seen_ids.has(entry.id)) continue
      seen_ids.add(entry.id)
      unique.push(entry)
    }
    return unique
  }
  const heading_data = $derived(items ? first_per_id(items) : discovered_items)
  // without this a heading-less page can't tell its first update_toc_headings pass apart
  // from "nothing changed": both compare an empty query result against an empty headings
  let headings_initialized = false

  function clear_scroll_target() {
    restore_scroll_behavior?.()
    clearTimeout(scroll_target_timeout)
    scroll_target = null
    prev_scroll_target_distance = Infinity
  }

  const change_open = track_open<TocOpenVia, TocCloseVia>(
    () => open,
    (value) => (open = value),
    () => on_open && (({ via }) => on_open?.({ via, desktop })),
    () => on_close && (({ via }) => on_close?.({ via, desktop })),
  )

  type LiEvent = (MouseEvent | KeyboardEvent) & {
    currentTarget: EventTarget & HTMLLIElement
  }

  // an interactive element of a custom toc_item nested *inside* the li; the li's own
  // fallback semantics must not count as custom content
  const in_custom_interactive = (element: unknown, li: Element | null | undefined) => {
    if (!toc_item || !(element instanceof Element) || !li) return false
    const interactive = element.closest(custom_interactive_selector)
    return interactive !== null && interactive !== li && li.contains(interactive)
  }

  const heading_indices = $derived(new Map(heading_data.map(({ id }, idx) => [id, idx])))
  const active_idx = $derived(
    active_heading ? (heading_indices.get(active_heading.id) ?? -1) : null,
  )
  // Re-read the row after insertions or removals shift its index.
  const current_toc_li = $derived(
    active_idx === null ? null : (toc_items[active_idx] ?? null),
  )
  $effect(() => {
    active_toc_li = current_toc_li
  })

  const levels = $derived(heading_data.map(({ level }) => level))
  const min_level = $derived(
    levels.reduce((min, level) => Math.min(min, level), Infinity),
  )

  function get_collapse_threshold(mode: CollapseMode): number {
    if (mode === false) return Infinity
    if (mode === true) return 6
    if (/^h[2-6]$/u.test(mode)) return Number(mode[1])
    throw new Error(`Toc received invalid collapse_subheadings='${mode}'`)
  }

  // Infinity disables both the visibility calculation and the collapsible UI.
  let collapse_threshold = $derived(get_collapse_threshold(collapse_subheadings))
  let collapse_enabled = $derived(collapse_threshold !== Infinity)

  // Per-key so a scroll re-renders only rows whose highlight or visibility changes.
  const is_active_id = create_key_selector(() => active_heading?.id)
  const collapsed_ids = $derived.by(() => {
    const hidden = new Set<string>()
    if (collapse_enabled && active_idx !== null) {
      const visible = get_heading_visibility(levels, active_idx, collapse_threshold)
      for (const [idx, heading] of heading_data.entries())
        if (!visible[idx]) hidden.add(heading.id)
    }
    return hidden
  })
  const is_collapsed_id = create_key_selector(() => collapsed_ids)

  $effect(() => {
    desktop = window_width > breakpoint
  })
  // The server can't know the window width, so it renders the desktop panel. Until hydration a
  // media query hides it below the breakpoint, and the first mobile switch skips the blur:
  // otherwise narrow windows see the panel flash and fade out on load.
  const toc_id = $props.id()
  const msg = $derived(merge_defaults(TOC_LABELS, labels))
  // the mobile toggle's aria-controls target; a caller's nav_props.id is kept
  const nav_id = $derived(nav_props.id ?? `${toc_id}-nav`)
  const style_tag = `style` // a literal tag in the template would end this component's styles
  let hydrated = $state(false)
  let animate_nav = false // plain: read when a transition starts, not tracked
  $effect(() => {
    hydrated = true
    const frame = requestAnimationFrame(() => (animate_nav = true))
    return () => cancelAnimationFrame(frame)
  })
  const nav_blur = (node: Element) =>
    blur(node, animate_nav && blur_params !== null ? blur_params : { duration: 0 })
  $effect(() => {
    void headings // heading changes can move the aside; check_toc_overlap reads the rest
    check_toc_overlap()
  })

  const close = (event: MouseEvent) => {
    if (!aside || !event.composedPath().includes(aside)) {
      change_open(false, `pointer`)
    }
  }

  function visible_toc_sibling(
    node: HTMLLIElement,
    prop: `nextElementSibling` | `previousElementSibling`,
  ) {
    for (
      let sibling = node[prop];
      sibling instanceof HTMLLIElement;
      sibling = sibling[prop]
    ) {
      if (!sibling.classList.contains(`collapsed`)) return sibling
    }
    return null
  }

  const first_custom_interactive = (node: HTMLLIElement | null) =>
    node?.querySelector<HTMLElement>(custom_interactive_selector) ?? null

  const focus_toc_item = (node: HTMLLIElement | null) =>
    (first_custom_interactive(node) ?? node)?.focus({ preventScroll: true })

  const href_for_id = (id: string | undefined) => (id ? fragment_href(id) : undefined)

  let restore_scroll_behavior: (() => void) | undefined

  function activate_heading(node: HTMLHeadingElement) {
    active_heading = node
    scroll_target = node
    prev_scroll_target_distance = Infinity
    clearTimeout(scroll_target_timeout)
    scroll_target_timeout = setTimeout(clear_scroll_target, scroll_target_fallback_ms)
    node.scrollIntoView?.({ behavior: scroll_behavior, block: `start` })

    // Keep root CSS until scrolling ends: browsers may start fragment scrolling after a frame.
    restore_scroll_behavior?.()
    restore_scroll_behavior = override_style(
      (scroll_root ?? document.documentElement).style,
      `scroll-behavior`,
      scroll_behavior,
    )

    if (flash_duration_ms) flash_toc_target(node, flash_duration_ms)
  }

  // An id inside scroll_root, not the page's first: other mounted panes may repeat it.
  const heading_by_id = (id: string) =>
    scroll_root
      ? scroll_root.querySelector(`#${CSS.escape(id)}`)
      : // eslint-disable-next-line unicorn/prefer-query-selector -- IDs need not be valid CSS selectors.
        document.getElementById(id)

  function query_toc_headings() {
    if (items) {
      return heading_data.flatMap(({ id }) => {
        const heading = heading_by_id(id)
        return heading instanceof HTMLHeadingElement ? [heading] : []
      })
    }
    return first_per_id(
      Array.from(
        (scroll_root ?? document).querySelectorAll<HTMLHeadingElement>(heading_selector),
      ).filter(
        (heading) =>
          heading.id &&
          !heading.closest(`aside.toc`) &&
          (!exclude_selector || !heading.closest(exclude_selector)),
      ),
    )
  }

  const all_headings = `h1, h2, h3, h4, h5, h6`
  // Explicit items resolve by ID at any heading level, independent of heading_selector.
  const watched_selector = $derived(items ? all_headings : heading_selector)
  const in_heading = (element: Element | null) =>
    Boolean(element?.closest(watched_selector))
  // Index ancestors while attached. Removing a virtualized row then costs one lookup
  // even when a page has thousands of headings, including with contextual selectors.
  const heading_ancestors = new Set<Node>()

  // only nodes that are or contain a heading can change the result: short-circuiting every
  // childList record to `true` re-queried all headings on any DOM insertion (toast, tooltip,
  // virtualized row). NodeList is iterable, so this stays allocation-free.
  const some_element = (nodes: NodeList, match: (node: Element) => boolean): boolean => {
    for (const node of nodes) if (node instanceof Element && match(node)) return true
    return false
  }

  const should_update_for_mutations = (records: MutationRecord[]) =>
    records.some(({ type, target, addedNodes, removedNodes, attributeName }) => {
      if (type === `characterData`) return in_heading(target.parentElement)
      if (!(target instanceof Element)) return false
      if (type === `childList`) {
        // `heading.textContent = '…'` swaps a text node: no Element in either node list,
        // but the record targets the heading itself. A removed node is detached, so
        // `main > h2` can't match it — compare against the headings currently held instead.
        return (
          in_heading(target) ||
          some_element(
            addedNodes,
            (node) =>
              node.matches(watched_selector) ||
              node.querySelector(watched_selector) !== null,
          ) ||
          some_element(removedNodes, (node) => heading_ancestors.has(node))
        )
      }
      // An attribute on a heading or any ancestor, <html> and <body> included, can flip
      // membership (`.dark h2`, `main.expanded h3`). Re-querying is cheap, as an unchanged set
      // skips all state updates. `style` is skipped: pages write it per frame, as does this
      // component's scroll-behavior override.
      return (
        attributeName !== `style` &&
        (in_heading(target) ||
          heading_ancestors.has(target) ||
          target.querySelector(`${heading_selector}, ${all_headings}`) !== null)
      )
    })

  // (re-)query headings on mount and on route changes
  function update_toc_headings() {
    // guards the async MutationObserver callback firing after document teardown
    if (typeof document === `undefined`) return

    // Even when the heading list stays unchanged, moving a section changes its ancestors.
    heading_ancestors.clear()
    const heading_entries = query_toc_headings().flatMap((heading) => {
      for (
        let node: Node | null = heading;
        node && !heading_ancestors.has(node);
        node = node.parentNode
      )
        heading_ancestors.add(node)
      const heading_meta = get_heading_data(heading)
      return heading_meta === null
        ? []
        : [{ data: { ...heading_meta, id: heading.id }, heading }]
    })

    // untrack: this writes the very state it would otherwise depend on
    untrack(() => {
      // skip state churn when an unrelated mutation left the heading set unchanged — the
      // empty set included, else every mutation on a heading-less page repeats warn_on_empty
      const unchanged =
        headings_initialized &&
        heading_entries.length === headings.length &&
        heading_entries.every(
          ({ heading, data }, idx) =>
            heading === headings[idx] &&
            data.id === discovered_items[idx]?.id &&
            data.level === discovered_items[idx]?.level &&
            data.title === discovered_items[idx]?.title,
        )
      if (unchanged) {
        // a restyle can hide the active heading (or reveal one when none was shown) while
        // leaving the heading set as it was
        if (!active_heading || !is_shown(active_heading)) set_active_heading()
        return
      }
      headings_initialized = true

      headings = heading_entries.map(({ heading }) => heading)
      discovered_items = heading_entries.map(({ data }) => data)
      if (scroll_target && !headings.includes(scroll_target)) clear_scroll_target()
      if (headings.length === 0) {
        active_heading = null
        if (warn_on_empty) {
          const exclude_msg = exclude_selector
            ? ` after applying exclude_selector='${exclude_selector}'`
            : ``
          console.warn(
            `Toc found no headings for heading_selector='${heading_selector}'${exclude_msg}. ${
              auto_hide && !footer ? `Hiding` : `Showing`
            } table of contents.`,
          )
        }
      } else {
        set_active_heading()
      }
    })
  }

  $effect(() => {
    // validate every selector prop up front: an invalid one throws here instead of on the
    // first match or scroll, and changing any of them re-queries the headings
    document.querySelector(heading_selector)
    if (exclude_selector) document.querySelector(exclude_selector)
    if (typeof hide_on_intersect === `string`) document.querySelector(hide_on_intersect)
    update_toc_headings()
  })
  $effect(() => {
    if (auto_hide) hide = heading_data.length === 0 && !footer
  })

  let toc_item_has_interactive = $derived(
    toc_item ? toc_items.map((item) => Boolean(first_custom_interactive(item))) : [],
  )

  $effect(() => {
    if (!dynamic) return
    const observer = new MutationObserver((records) => {
      if (should_update_for_mutations(records)) update_toc_headings()
    })

    // Attribute changes can affect heading_selector/exclude_selector membership.
    observer.observe(scroll_root ?? document.body, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    })
    observer.observe(document.documentElement, { attributes: true })

    return () => observer.disconnect()
  })

  // A pane's scroll events reach neither the window nor its listeners: scroll does not bubble.
  $effect(() => {
    const root = scroll_root
    if (!root) return
    root.addEventListener(`scroll`, on_scroll, { passive: true })
    root.addEventListener(`scrollend`, on_scrollend)
    return () => {
      root.removeEventListener(`scroll`, on_scroll)
      root.removeEventListener(`scrollend`, on_scrollend)
    }
  })

  // clear_scroll_target writes component state, so its timer must not outlive the component.
  // The flash timer only strips a class off a detached node, so it can run.
  $effect(() => () => {
    restore_scroll_behavior?.()
    clearTimeout(scroll_target_timeout)
  })

  // Rendered and visible: `display: none` and content-visibility drop a heading's box, and
  // `visibility: hidden` keeps the box but shows nothing
  const is_shown = (heading: HTMLElement): boolean =>
    heading.checkVisibility({ visibilityProperty: true })

  function set_active_heading() {
    // during a programmatic scroll keep the target active until scrollend, so intermediate
    // headings aren't highlighted on the way. A target that stopped rendering (a class hid it
    // mid-scroll) can't stay active.
    if (scroll_target && (!headings.includes(scroll_target) || !is_shown(scroll_target)))
      clear_scroll_target()
    // headings' tops count from the viewport; a pane's own top edge is its zero
    const root_top = scroll_root?.getBoundingClientRect().top ?? 0
    if (scroll_target) {
      const distance = Math.abs(
        scroll_target.getBoundingClientRect().top -
          root_top -
          active_heading_scroll_offset,
      )
      // growing distance means the user scrolled away; the threshold tolerates jitter
      if (distance > prev_scroll_target_distance + manual_scroll_threshold_px) {
        clear_scroll_target()
      } else {
        prev_scroll_target_distance = distance
        return
      }
    }

    // At the very bottom, short trailing sections can never pass the offset line, so the last
    // heading inside the viewport wins. scrollTop > 0 leaves unscrollable pages alone.
    // scrollingElement: in quirks mode the body, not <html>, scrolls the page
    const root = scroll_root ?? document.scrollingElement ?? document.documentElement
    const { scrollTop, clientHeight, scrollHeight, clientTop } = root
    if (scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 1) {
      // a pane's scrollport starts below its top border
      const in_view = headings.findLast(
        (heading) =>
          is_shown(heading) &&
          heading.getBoundingClientRect().top - root_top - clientTop < clientHeight,
      )
      if (in_view) {
        active_heading = in_view
        return
      }
    }

    // last heading the viewport (or pane) has scrolled past, else the first visible one. A
    // heading without a box (display: none) reports top 0, so it counts as never passed.
    let idx = headings.length
    while (idx--) {
      const top = headings[idx].getBoundingClientRect().top - root_top
      if (top < active_heading_scroll_offset && is_shown(headings[idx])) {
        active_heading = headings[idx]
        return
      }
    }
    active_heading = headings.find(is_shown) ?? null
  }

  function check_toc_overlap() {
    if (!hide_on_intersect || !aside || !desktop) {
      is_overlapping_hide_target = false
      return
    }

    const toc = aside.getBoundingClientRect()
    const targets =
      typeof hide_on_intersect === `string`
        ? Array.from(document.querySelectorAll<HTMLElement>(hide_on_intersect))
        : hide_on_intersect
    is_overlapping_hide_target = targets.some((element) => {
      const rect = element.getBoundingClientRect()
      return !(
        toc.right < rect.left ||
        toc.left > rect.right ||
        toc.bottom < rect.top ||
        toc.top > rect.bottom
      )
    })
  }

  let forwarding_navigation = false
  // click/key handler on ToC items: scrolls to the heading
  const li_click_key_handler = (id: string) => (event: LiEvent) => {
    const node = headings.find((heading) => heading.id === id)
    if (!node || forwarding_navigation) return
    if (event instanceof KeyboardEvent) li_props.onkeydown?.(event)
    else li_props.onclick?.(event)
    if (event.defaultPrevented) return
    if (in_custom_interactive(event.target, event.currentTarget)) return
    if (event instanceof MouseEvent && is_modified_click(event)) return
    if (event instanceof KeyboardEvent && !is_activation_key(event)) return
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>(`a[href]`)
        : null
    if (event instanceof KeyboardEvent && link) {
      if (event.key === `Enter`) return // the browser clicks the focused anchor
      event.preventDefault()
      link.click() // Space activates that same anchor, preserving inherited options
      return
    }
    activate_heading(node)
    if (!update_fragment) event.preventDefault()
    else if (!link) {
      event.preventDefault()
      // Reuse the real link; plain snippets need a temporary child to inherit li_props.
      const anchor =
        (toc_item
          ? null
          : event.currentTarget.querySelector<HTMLAnchorElement>(`a[href]`)) ??
        document.createElement(`a`)
      const temporary = !anchor.parentElement
      if (temporary) {
        anchor.href = href_for_id(id) ?? `#`
        event.currentTarget.append(anchor)
      }
      forwarding_navigation = true
      try {
        anchor.click()
      } finally {
        forwarding_navigation = false
        if (temporary) anchor.remove()
      }
    }
    change_open(false, `select`)
  }

  function scroll_to_active_toc_item(behavior: `auto` | `smooth` | `instant` = `smooth`) {
    if (keep_active_toc_item_in_view && current_toc_li && nav) {
      // centre the active item: offsetTop and scrollTop both count from the padding box,
      // so halve clientHeight (the scrollport), not the border box
      const top = current_toc_li.offsetTop - nav.clientHeight / 2
      nav.scrollTo?.({ top, behavior })
    }
  }

  // show the active item when the mobile ToC opens. untracked because tracking active_heading
  // (which set_active_heading writes) would re-run this on every arrow-key move.
  $effect(() => {
    if (!open || !nav) return
    untrack(() => {
      set_active_heading()
      scroll_to_active_toc_item(`instant`)
    })
  })

  // Escape rides the shared layer stack (newest first), so a dialog or popover opened over
  // the mobile ToC takes the key first. Desktop has nothing to close. Focus inside the
  // panel moves to the toggle first, or unmounting the panel would drop it on <body>.
  $effect(() => {
    if (!open || desktop || !react_to_keys || !react_to_keys.includes(`Escape`)) return
    return escape_layer((event) => {
      event.preventDefault()
      if (focus_within(nav)) toggle_button?.focus()
      change_open(false, `escape`)
      return true
    })
  })

  function on_keydown(event: KeyboardEvent) {
    // IME composition, chords (Cmd+Arrow etc.) and Shift+Space (page up) stay the browser's
    if (
      event.defaultPrevented ||
      event.key === `Escape` ||
      is_composing(event) ||
      is_modifier_chord(event) ||
      (event.key === ` ` && event.shiftKey)
    )
      return
    if (!react_to_keys || !react_to_keys.includes(event.key)) return

    const toc_has_focus = focus_within(nav)
    const is_open = open

    if (
      // ignore keyboard events when ToC is closed on mobile or inactive on desktop. :hover
      // matches every ancestor of the pointer, so nav.matches() asks the same question as
      // scanning the whole document for hovered elements on each page-scrolling keystroke.
      (!desktop && !is_open) ||
      (desktop && !toc_has_focus && !nav?.matches(`:hover`))
    )
      return

    const focused = deep_active_element()
    // Supplemental links and disclosure controls keep native keyboard behavior.
    if (focused?.closest(`[data-toc-footer]`)) return
    if (event.key === `Tab`) {
      if (toc_has_focus) change_open(false, `tab`)
      return
    }
    const focused_li = focused?.closest(`li`)
    if (
      is_activation_key(event) &&
      nav?.contains(focused_li ?? null) &&
      in_custom_interactive(focused, focused_li)
    )
      return
    // Navigation must not consume keys owned by outside controls; Tab is handled above.
    const focus_is_idle =
      !focused || focused === document.body || focused === document.documentElement
    // a text field owns its arrows even when a custom toc_item renders it inside nav
    const key_belongs_elsewhere = !toc_has_focus || is_editable_event_target(focused)
    if (!focus_is_idle && key_belongs_elsewhere) return
    if (event.key === `Enter` && focused?.matches(`a[href]`)) return

    event.preventDefault()
    if (!current_toc_li) return
    if (event.key === `ArrowDown` || event.key === `ArrowUp`) {
      const sibling_prop =
        event.key === `ArrowDown` ? `nextElementSibling` : `previousElementSibling`
      const next_toc_li =
        visible_toc_sibling(current_toc_li, sibling_prop) ?? current_toc_li
      // move DOM focus along, else the previously focused link's keydown handler hijacks
      // the next Enter/Space (tab -> arrow -> Enter)
      focus_toc_item(next_toc_li)
      const next_id = heading_data[toc_items.indexOf(next_toc_li)]?.id
      active_heading = headings.find(({ id }) => id === next_id) ?? null
    } else if (is_activation_key(event)) {
      const link = toc_item
        ? null
        : current_toc_li.querySelector<HTMLAnchorElement>(`a[href]`)
      ;(link ?? current_toc_li).click()
    }
  }

  function on_scroll() {
    page_has_scrolled = true
    on_resize()
  }

  function on_scrollend() {
    clear_scroll_target()
    if (!page_has_scrolled) return
    // wait for scroll end since Chrome doesn't support multiple simultaneous scrolls,
    // smooth or otherwise (https://stackoverflow.com/a/63563437)
    scroll_to_active_toc_item()
  }

  // desktop follows window_width through its own effect
  function on_resize() {
    set_active_heading()
    check_toc_overlap()
  }
</script>

<svelte:window
  bind:innerWidth={window_width}
  onscroll={on_scroll}
  onclick={close}
  onscrollend={on_scrollend}
  onresize={on_resize}
  onkeydown={on_keydown}
/>

<aside
  {...aside_props}
  class={[`toc`, aside_props.class]}
  class:collapsible={collapse_enabled}
  class:desktop
  class:hidden={hide}
  class:intersecting={is_overlapping_hide_target}
  class:mobile={!desktop}
  data-toc-pending={hydrated ? undefined : toc_id}
  bind:this={aside}
  hidden={hide}
  aria-hidden={hide || is_overlapping_hide_target}
  {@attach (node) => {
    // while intersecting the aside is only opacity: 0, so without inert it stays tabbable
    // even though aria-hidden tells assistive tech it is gone
    node.toggleAttribute(`inert`, is_overlapping_hide_target)
  }}
>
  {#if !hydrated}
    {@html `<${style_tag}>@media (max-width: ${Number(breakpoint)}px) { [data-toc-pending="${toc_id}"] > nav { display: none } }</${style_tag}>`}
  {/if}
  <!-- the toggle stays mounted and becomes the close button: unmounting it left touch users
  no visible way out, only an outside click, Escape or a tab-out -->
  {#if !desktop && (heading_data.length >= min_items || footer)}
    <button
      bind:this={toggle_button}
      {...open_button_props}
      onclick={(event) => {
        open_button_props.onclick?.(event)
        if (event.defaultPrevented) return
        event.stopPropagation()
        event.preventDefault()
        change_open(!open, `trigger`)
      }}
      type="button"
      aria-expanded={open}
      aria-controls={nav_id}
      aria-label={open ? msg.close : msg.open}
    >
      {#if open_toc_icon}{@render open_toc_icon()}{:else}
        <!-- both glyphs stay mounted and cross-fade instead of swapping in one frame -->
        {#each Object.entries(TOGGLE_ICONS) as [state, icon] (state)}
          <svg
            width="1em"
            height="0.9em"
            {...open_button_icon_props}
            viewBox={icon.view_box}
            fill="none"
            stroke="currentColor"
            stroke-width={icon.stroke_width}
            stroke-linecap="round"
            stroke-linejoin="round"
            class:shown={open === (state === `open`)}
            aria-hidden="true"
          >
            <path d={icon.path} />
          </svg>
        {/each}
      {/if}
    </button>
  {/if}
  {#if open || (desktop && (heading_data.length >= min_items || footer))}
    <nav {...nav_props} id={nav_id} transition:nav_blur bind:this={nav}>
      {#if title_snippet}
        {@render title_snippet()}
      {:else if title}
        <h2
          data-heading-anchor="false"
          {...title_props}
          class={[`toc-title`, `toc-exclude`, title_props.class]}
        >
          {title}
        </h2>
      {/if}
      <ol {...ol_props}>
        {#each heading_data as heading, idx (heading.id)}
          {@const indent = heading.level - min_level}
          {@const collapsed = is_collapsed_id(heading.id)}
          {@const is_active = is_active_id(heading.id)}
          {@const item_tabindex = collapsed ? -1 : 0}
          {@const use_fallback_toc_item =
            toc_item && toc_item_has_interactive[idx] === false}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex - fallback for custom toc_item snippets without their own focusable element -->
          <li
            {...li_props}
            class:active={is_active}
            class:guessed={!hydrated && idx === 0}
            class:collapsed
            aria-hidden={collapsed || undefined}
            aria-current={toc_item && is_active ? `location` : undefined}
            bind:this={toc_items[idx]}
            role={use_fallback_toc_item ? `link` : undefined}
            tabindex={use_fallback_toc_item ? item_tabindex : undefined}
            style:margin-left={`calc(${indent} * var(--toc-indent-per-level, 1em))`}
            style:font-size={`max(var(--toc-li-font-size-min, 2ex), calc(var(--toc-li-font-size-base, 3ex) - ${indent} * var(--toc-li-font-size-step, 0.1ex)))`}
            onclick={li_click_key_handler(heading.id)}
            onkeydown={li_click_key_handler(heading.id)}
          >
            {#if toc_item}
              {@render toc_item(heading)}
            {:else}
              <a
                href={href_for_id(heading.id)}
                tabindex={item_tabindex}
                aria-current={is_active ? `location` : undefined}
              >
                {heading.title}
              </a>
            {/if}
          </li>
        {/each}
      </ol>
      {#if footer}
        <div data-toc-footer>{@render footer()}</div>
      {/if}
    </nav>
  {/if}
</aside>

<style>
  :global(.toc-clicked) {
    animation: toc-flash var(--toc-flash-duration, 1500ms) ease-out;
  }
  :global(.toc-clicked a) {
    color: inherit;
  }
  @keyframes toc-flash {
    0%,
    30% {
      color: var(
        --toc-flash-color,
        var(--accent-color, light-dark(#4a7abf, cornflowerblue))
      );
    }
  }
  :where(aside.toc) {
    /* shared by the mobile panel and its toggle; values match Nav's --nav-surface-* */
    --toc-surface-border: 1px solid
      light-dark(rgba(128, 128, 128, 0.25), rgba(200, 200, 200, 0.2));
    /* light-dark() takes colors only: one shadow layer per theme, transparent in the other */
    --toc-surface-shadow:
      0 2px 8px light-dark(rgba(0, 0, 0, 0.15), transparent),
      0 4px 12px light-dark(transparent, rgba(0, 0, 0, 0.5));
    box-sizing: border-box;
    height: max-content;
    overflow-wrap: break-word;
    font-size: var(--toc-font-size, 0.7em);
    min-width: var(--toc-min-width, 15em);
    width: var(--toc-width);
    z-index: var(--toc-z-index);
    text-wrap: var(--toc-text-wrap, balance);
    transition: opacity 0.15s;
  }
  :where(aside.toc > nav) {
    overflow: var(--toc-overflow, auto);
    overscroll-behavior: contain;
    max-height: var(--toc-max-height, 90vh);
    padding: var(--toc-padding, 1em 1em 0 3em);
    position: relative;
  }
  aside.toc > nav > ol {
    list-style: var(--toc-ol-list-style, none);
    padding: var(--toc-ol-padding, 0);
    margin: var(--toc-ol-margin);
  }
  :where(aside.toc .toc-title) {
    padding: var(--toc-title-padding);
    margin: var(--toc-title-margin, 1em 0);
    font-size: var(--toc-title-font-size, initial);
    color: var(--toc-title-color);
    font-weight: var(--toc-title-font-weight);
  }
  :where(aside.toc > nav > ol > li) {
    cursor: pointer;
    color: var(--toc-li-color);
    background: var(--toc-li-bg);
    border: var(--toc-li-border);
    border-radius: var(--toc-li-radius, 3pt);
    margin: var(--toc-li-margin);
    padding: var(--toc-li-padding, 2pt 4pt);
    font: var(--toc-li-font);
    transition: var(--toc-li-transition, background-color 0.2s);
  }
  :where(aside.toc > nav > ol > li > a) {
    color: inherit;
    display: block;
    text-decoration: none;
  }
  :is(
    aside.toc > nav > ol > li:focus-visible,
    aside.toc > nav > ol > li > a:focus-visible
  ) {
    outline: var(--toc-focus-outline, 2px solid currentColor);
    outline-offset: var(--toc-focus-outline-offset, 1px);
  }
  aside.toc.collapsible > nav > ol > li {
    max-height: var(--toc-li-max-height, 10em);
    overflow: hidden;
    transition:
      max-height var(--toc-collapse-duration, 0.2s) ease-out,
      opacity var(--toc-collapse-duration, 0.2s) ease-out,
      padding var(--toc-collapse-duration, 0.2s) ease-out,
      margin var(--toc-collapse-duration, 0.2s) ease-out;
  }
  aside.toc.collapsible > nav > ol > li.collapsed {
    max-height: 0;
    opacity: 0;
    padding-block: 0;
    margin-block: 0;
  }
  aside.toc > nav > ol > li.active {
    background: var(--toc-active-bg);
    color: var(--toc-active-color);
    font: var(--toc-active-li-font);
    text-shadow: var(--toc-active-text-shadow);
    border: var(--toc-active-border);
    border-width: var(--toc-active-border-width);
    border-radius: var(--toc-active-radius, var(--toc-li-radius, 3pt));
  }
  /* Picking the active heading needs the client, so the server-rendered list highlights its
     first item (`.guessed`, until hydration): right whenever the page opens at its top. A URL
     targeting an element scrolls past it, so then nothing is guessed; a reload restoring a
     scroll position still shows the guess until hydration. Its own rule: in a selector list,
     a browser without :has() would also drop `.active`. */
  :global(:root:not(:has(:target))) aside.toc > nav > ol > li.guessed {
    background: var(--toc-active-bg);
    color: var(--toc-active-color);
    font: var(--toc-active-li-font);
    text-shadow: var(--toc-active-text-shadow);
    border: var(--toc-active-border);
    border-width: var(--toc-active-border-width);
    border-radius: var(--toc-active-radius, var(--toc-li-radius, 3pt));
  }
  /* must follow `.active`: equal specificity, so source order decides whether the active
     row (the likeliest hover target) keeps its hover fill. An unset --toc-active-bg made
     `background` invalid there and swallowed the fill entirely. */
  aside.toc > nav > ol > li:hover {
    color: var(--toc-li-hover-color);
    /* mirrors Nav's --nav-link-bg-hover so ToC and Nav rows share one hover language */
    background: var(
      --toc-li-hover-bg,
      light-dark(rgba(70, 70, 140, 0.2), rgba(120, 170, 255, 0.2))
    );
  }
  /* an unset --toc-li-hover-color is guaranteed-invalid, so the rule above computes `color`
     to inherited text instead of dropping out, wiping the accent off the active row on
     hover. Restating the active colour as the fallback fixes it; an explicit one still wins. */
  aside.toc > nav > ol > li.active:hover {
    color: var(--toc-li-hover-color, var(--toc-active-color));
  }
  /* cosmetics in `:where()` so a host can restyle without fighting specificity; the box
     is not, see the structural rule below */
  :where(aside.toc > button) {
    cursor: pointer;
    font: var(--toc-mobile-btn-font, 1.4rem sans-serif);
    line-height: var(--toc-mobile-btn-line-height, 0);
    /* relative, not absolute: the aside lays both children out, but the public bottom/right
       vars must still nudge the toggle off its flex slot */
    position: relative;
    bottom: var(--toc-mobile-btn-bottom, 0);
    right: var(--toc-mobile-btn-right, 0);
    z-index: var(--toc-mobile-btn-z-index, 2);
    border: var(--toc-mobile-btn-border, var(--toc-surface-border));
    border-radius: var(--toc-mobile-btn-radius, 3pt);
    background: var(--toc-mobile-btn-bg, var(--toc-mobile-bg, rgba(255, 255, 255, 0.2)));
    color: var(--toc-mobile-btn-color, var(--text-color, black));
    box-shadow: var(--toc-mobile-btn-shadow, var(--toc-surface-shadow));
  }
  /* sized to match Nav's burger, the only other pinned mobile toggle. Not `:where()`: a host
     `button { padding }` reset outweighs a zero-specificity selector and silently resized the
     hit target. Tune with --toc-mobile-btn-padding / --toc-mobile-btn-font, which still win. */
  aside.toc > button {
    display: grid;
    place-items: center;
    box-sizing: content-box;
    /* 1em so the box tracks --toc-mobile-btn-font, which the icon already sizes from */
    width: 1em;
    height: 0.9em;
    padding-block: var(--toc-mobile-btn-padding, 0.25rem);
    padding-inline: var(--toc-mobile-btn-padding, 0.3rem);
  }
  /* both glyphs share one grid cell and swap by opacity + quarter turn, on the 0.2s linear
     Nav's burger bars use */
  aside.toc > button > svg {
    grid-area: 1 / 1;
    opacity: 0;
    transform: rotate(-90deg) scale(0.7);
    transition:
      opacity var(--toc-mobile-btn-transition-duration, 0.2s) linear,
      transform var(--toc-mobile-btn-transition-duration, 0.2s) linear;
  }
  aside.toc > button > svg.shown {
    opacity: 1;
    transform: none;
  }
  :where(aside.toc > nav > .toc-title) {
    margin-top: var(--toc-title-margin-top, 0);
  }
  /* in the floating panel the title is a header, not a paragraph, so it drops the desktop
     1em gap and cancels the panel's inline padding: a divider stopping short of the sides
     reads as an underline on the words rather than a break above the list */
  :where(aside.toc.mobile > nav > .toc-title) {
    margin-block-end: var(--toc-mobile-title-margin-bottom, 0.35em);
    padding-block-end: var(--toc-mobile-title-padding-bottom, 0.2em);
    /* the inherited 1.6 is prose leading; on one header line it is just space above and
       below the words, which reads as padding inside the rule */
    line-height: var(--toc-mobile-title-line-height, 1.3);
    margin-inline: calc(-1 * var(--toc-mobile-padding-inline));
    padding-inline: var(--toc-mobile-padding-inline);
    border-bottom: var(--toc-mobile-title-border, var(--toc-surface-border));
  }
  /* column-reverse against the DOM order [button, nav] pins the toggle in the corner and
     opens the panel above it. Absolute positioning off this anchor stacked the two once the
     toggle stopped unmounting on open. */
  aside.toc.mobile {
    position: fixed;
    z-index: var(--toc-z-index, 2);
    bottom: var(--toc-mobile-bottom, 1em);
    right: var(--toc-mobile-right, 1em);
    display: flex;
    flex-direction: column-reverse;
    align-items: end;
    gap: var(--toc-mobile-gap, 0.5em);
    /* overrides the base --toc-width/--toc-min-width: on mobile the aside is a corner anchor
       sized to whichever of panel or toggle is wider. The 15em floor left a closed toggle
       dragging a transparent 15em box that still ate taps aimed at the page beneath. */
    width: max-content;
    min-width: 0;
    /* a fixed panel can't scroll with the document, so cap the stack against the viewport
       and let the panel scroll inside */
    max-height: calc(100dvh - 2 * var(--toc-mobile-bottom, 1em));
    max-width: calc(100dvw - 2 * var(--toc-mobile-right, 1em));
  }
  aside.toc.mobile > nav {
    /* the desktop 3em inset is just a blank band in a floating panel. The inline half is its
       own token because the title's rule cancels it to reach the panel edge — a host replacing
       --toc-mobile-padding should set it to match. rem, not em: a custom property substitutes
       its text, so `em` would resolve against the reading element (the title is larger). */
    --toc-mobile-padding-inline: 1rem;
    padding: var(--toc-mobile-padding, 0.5em var(--toc-mobile-padding-inline) 1em);
    /* --toc-font-size shrinks the desktop column to fit beside the content; the floating
       panel has no such constraint and is read at arm's length, so it matches Nav's menu */
    font-size: var(--toc-mobile-font-size, 1rem);
    border-radius: var(--toc-mobile-radius, 6pt);
    box-sizing: border-box;
    background: var(--toc-mobile-bg, white);
    width: var(--toc-mobile-width, 18em);
    max-width: 100%;
    /* flex items floor at content height, so a tall toc would push the toggle off-screen
       instead of scrolling */
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    z-index: var(--toc-mobile-z-index, 2);
    box-shadow: var(--toc-mobile-shadow, var(--toc-surface-shadow));
    border: var(--toc-mobile-border, var(--toc-surface-border));
  }
  aside.toc.desktop {
    position: sticky;
    background: var(--toc-desktop-bg);
    margin: var(--toc-desktop-aside-margin);
    max-width: var(--toc-desktop-max-width);
    top: var(--toc-desktop-sticky-top, 2em);
  }
  aside.toc.desktop > nav {
    margin: var(--toc-desktop-nav-margin);
  }
  aside.toc.intersecting {
    opacity: 0;
    pointer-events: none;
  }
</style>
