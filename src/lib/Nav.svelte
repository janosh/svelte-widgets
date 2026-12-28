<script lang="ts">
  import { ChevronDown } from './icons.ts'
  import { tick, type Snippet } from 'svelte'
  import type {
    HTMLAnchorAttributes,
    HTMLAttributes,
    HTMLButtonAttributes,
  } from 'svelte/elements'
  import type { TooltipOptions } from './attachments/index.ts'
  import {
    auto_update_position,
    click_outside,
    focus_trap,
    tooltip,
  } from './attachments/index.ts'
  import Icon from './Icon.svelte'
  import { track_open } from './internal/open-state.svelte.ts'
  import { create_key_selector } from './internal/key-selector.svelte.ts'
  import { merge_defaults, NAV_LABELS, type NavLabels } from './labels.ts'
  import type { NavCloseVia, NavGroup, NavLink, NavOpenVia, NavRoute } from './types.ts'
  import { deep_active_element, is_composing } from './attachments/shared.ts'
  import { chain_handlers } from './utils.ts'
  import { step_focus } from './shortcuts.ts'

  type Route = NavLink | NavGroup
  let {
    routes,
    open = $bindable(false),
    children,
    item,
    menu_props,
    link_props,
    burger_props,
    pathname,
    labels,
    tooltip_options,
    breakpoint = 767,
    dropdown_column_threshold = 10,
    on_navigate,
    on_open,
    on_close,
    ...rest
  }: {
    routes: readonly NavRoute[]
    open?: boolean
    children?: Snippet<[{ open: boolean; panel_id: string; routes: readonly NavRoute[] }]>
    item?: Snippet<[{ route: Route; is_active: boolean }]>
    menu_props?: Omit<HTMLAttributes<HTMLDivElement>, `id`>
    // Component-owned href/aria-current cannot be replaced by shared attributes.
    link_props?: Omit<HTMLAnchorAttributes, `aria-current` | `href`>
    burger_props?: Omit<HTMLButtonAttributes, `aria-controls` | `aria-expanded` | `type`>
    pathname?: string
    labels?: Partial<NavLabels>
    tooltip_options?: Omit<TooltipOptions, `content`>
    breakpoint?: number
    // Desktop panes use two columns above this many items (child links plus section headings).
    dropdown_column_threshold?: number
    on_navigate?: (data: {
      href: string
      event: MouseEvent
      route: Route
    }) => false | undefined
    on_open?: (detail: { via: NavOpenVia }) => void
    on_close?: (detail: { via: NavCloseVia }) => void
  } & Omit<HTMLAttributes<HTMLElementTagNameMap[`nav`]>, `children`> = $props()

  const msg = $derived(merge_defaults(NAV_LABELS, labels))
  const checked_routes = $derived.by(() => {
    for (const [idx, route] of routes.entries()) {
      if (!route || typeof route !== `object`)
        throw new TypeError(`Nav route ${idx} must be a link, group, or separator object`)
      if (route.separator) continue
      if (
        typeof route.label !== `string` ||
        (!route.children && typeof route.href !== `string`)
      )
        throw new TypeError(`Nav route ${idx} needs a label and href or children`)
      if (
        route.children &&
        (!Array.isArray(route.children) ||
          route.children.some(
            (child) => typeof child.href !== `string` || typeof child.label !== `string`,
          ))
      )
        throw new TypeError(
          `Nav route ${idx} children must be link objects with href and label`,
        )
    }
    return routes
  })
  let open_dropdown = $state.raw<NavRoute | null>(null)
  let burger = $state<HTMLButtonElement>()
  let nav = $state<HTMLElement>()
  let hover_open = $state(false)
  // Start from the real client width to avoid flashing desktop navigation on phones.
  let viewport_width = $state(globalThis.innerWidth ?? Infinity)
  const is_mobile = $derived(viewport_width <= breakpoint)
  const unique_id = $props.id()
  const script_tag = `script` // a literal tag in the template would end this <script>
  const panel_id = `nav-menu-${unique_id}`
  const change_open = track_open<NavOpenVia, NavCloseVia>(
    () => open,
    (value) => (open = value),
    () => on_open,
    () => (detail) => {
      open_dropdown = null
      on_close?.(detail)
    },
  )
  $effect(() => {
    if (open_dropdown && !checked_routes.includes(open_dropdown)) open_dropdown = null
  })

  function close_menus(via: NavCloseVia, focus_inside = false) {
    // Escape hides the focused surface without a focus_trap restore (a hover-opened
    // dropdown, the mobile panel), which would strand focus on a hidden element or <body>:
    // hand it to the control that reopens it. The parent link beside a submenu stays visible.
    if (via === `escape` && focus_inside) {
      if (is_mobile && open) burger?.focus()
      else
        deep_active_element()
          ?.closest(`[data-submenu]`)
          ?.parentElement?.querySelector<HTMLElement>(`[data-dropdown-toggle]`)
          ?.focus()
    }
    change_open(false, via)
    open_dropdown = null
  }

  // Instance and position identify a dropdown, even when destinations repeat. Queried from
  // the nav, not the document, which can't see into a shadow root holding it.
  const dropdown_sel = (idx: number) =>
    `[data-nav="${unique_id}"] .dropdown[data-dropdown-index="${idx}"]`
  const dropdown_links = (idx: number) => [
    ...(nav?.querySelectorAll<HTMLElement>(`${dropdown_sel(idx)} [data-submenu] a`) ??
      []),
  ]
  const dropdown_toggle = (idx: number) =>
    nav?.querySelector<HTMLButtonElement>(`${dropdown_sel(idx)} [data-dropdown-toggle]`)

  function toggle_dropdown(idx: number, focus_first = false) {
    hover_open = false
    const opening = open_dropdown !== checked_routes[idx]
    open_dropdown = opening ? (checked_routes[idx] ?? null) : null
    // the links are hidden until the panel renders open; skip if it closed again meanwhile
    if (opening && focus_first)
      void tick().then(() => {
        if (open_dropdown === checked_routes[idx]) dropdown_links(idx)[0]?.focus()
      })
  }
  function handle_dropdown_pointer(event: PointerEvent, idx: number) {
    if (is_mobile || event.pointerType !== `mouse`) return
    const entering = event.type === `pointerenter`
    const is_open = open_dropdown === checked_routes[idx]
    // leaving closes only what hovering opened
    if (entering ? is_open : !is_open || !hover_open) return
    hover_open = entering
    open_dropdown = entering ? (checked_routes[idx] ?? null) : null
  }
  function handle_toggle_keydown(event: KeyboardEvent, idx: number) {
    const { key } = event
    const opens = key === `ArrowDown` && open_dropdown !== checked_routes[idx]
    if (!opens && key !== `Enter` && key !== ` `) return
    event.preventDefault()
    toggle_dropdown(idx, true)
  }
  function handle_dropdown_keydown(event: KeyboardEvent, idx: number) {
    if (open_dropdown !== checked_routes[idx]) return
    if (
      (event.key === `Tab` && !is_composing(event)) ||
      step_focus(event, dropdown_links(idx))
    )
      hover_open = false
  }
  // `/docs` and `/docs/` name one page. Only slash-less hrefs also match their subpages: a
  // trailing-slash href like the root `/` or a base-path home `/base/` prefixes every page.
  const trim_slash = (path: string) => path.replace(/\/$/u, ``)
  // URL keeps existing escapes as written: uppercase them so `%c3%a9` and `%C3%A9` match
  const upper_escapes = (path: string) =>
    path.replaceAll(/%[\da-f]{2}/giu, (escape) => escape.toUpperCase())
  // Only the most specific matching link is current: a section link like `/docs` stays lit on
  // its subpages, unless the nav also links that subpage (`/docs/api`) itself. Disabled links
  // render as a <span> without aria-current, so they can't claim it either.
  // Holds the link object, not its href, so two links to the same page (`/docs` and
  // `/docs/`) can't both be current.
  const current_link = $derived.by(() => {
    if (pathname === undefined) return undefined
    // hrefs may carry a query or hash and spell paths raw or percent-encoded: compare the
    // same-origin paths a URL parser resolves them to. Hash- or query-only hrefs point into
    // the current page on every page, so they never name it. Assigning the pathname keeps a
    // `//x` path from parsing as host x.
    const page = new URL(`http://nav.invalid`)
    page.pathname = pathname
    const page_pathname = upper_escapes(page.pathname)
    const page_path = trim_slash(page_pathname)
    let best: Route | undefined
    let best_rank = -1
    for (const route of checked_routes) {
      if (route.separator) continue
      for (const link of [route, ...(route.children ?? [])]) {
        const { href, disabled } = link
        if (!href || disabled || /^[#?]/u.test(href)) continue
        // new URL over URL.parse (Safari 18): the library's floor is Safari 17.4, set by
        // Map.groupBy and Promise.withResolvers. An unparsable href names no page.
        let url: URL
        try {
          url = new URL(href, page)
        } catch {
          continue
        }
        if (url.origin !== page.origin) continue
        const link_pathname = upper_escapes(url.pathname)
        const path = trim_slash(link_pathname)
        if (path !== page_path && !page_pathname.startsWith(`${link_pathname}/`)) continue
        // longer paths win; at equal length the plain page link beats its hash or query
        // variants, and links differing only in query or hash tie, so the first one wins
        const rank = path.length * 2 + Number(!url.search && !url.hash)
        if (rank > best_rank) [best, best_rank] = [link, rank]
      }
    }
    return best
  })
  // the current link and the group holding it
  const active_routes = $derived(
    new Set([
      current_link,
      ...checked_routes.filter(
        (route): route is Route =>
          !route.separator &&
          Boolean(route.children?.some((child) => child === current_link)),
      ),
    ]),
  )
  // per-key, so navigating or opening a dropdown re-runs only the routes it changes
  const is_current_link = create_key_selector(() => current_link)
  const is_current = (route: Route) => (is_current_link(route) ? `page` : undefined)
  const is_active = create_key_selector(() => active_routes)
  const is_open_dropdown = create_key_selector(() => open_dropdown)
  const route_tooltip = (route: Route) => {
    if (!route.tooltip) return
    const options = {
      ...tooltip_options,
      ...(typeof route.tooltip === `string` ? { content: route.tooltip } : route.tooltip),
    }
    // An open dropdown hangs below its parent, where the parent's tooltip would open
    return tooltip({ ...options, disabled: options.disabled || is_open_dropdown(route) })
  }
  function handle_link_click(event: MouseEvent, route: Route) {
    if (
      route.href === undefined ||
      route.disabled ||
      on_navigate?.({ href: route.href, event, route }) === false
    ) {
      event.preventDefault()
      return
    }
    close_menus(`select`)
  }
</script>

<svelte:window bind:innerWidth={viewport_width} />

<!-- column: which outer edge of a multi-column dropdown the item sits against -->
{#snippet default_link(route: Route, column?: `first` | `last`, edge?: string)}
  {#if route.disabled || route.href === undefined}
    <span
      data-column={column}
      data-edge={edge}
      class={[{ disabled: route.disabled }, route.class]}
      style={route.style}
      aria-disabled={route.disabled || undefined}
      {@attach route_tooltip(route)}>
      {@render item_content(route)}
    </span>
  {:else}
    <a
      {...link_props}
      href={route.href}
      target={route.target ?? link_props?.target}
      rel={route.rel ?? link_props?.rel}
      title={route.title ?? link_props?.title}
      aria-current={is_current(route)}
      data-column={column}
      data-edge={edge}
      class={[route.class, link_props?.class]}
      style={`${link_props?.style ?? ``}; ${route.style ?? ``}`}
      onclick={chain_handlers(
        (event: MouseEvent) => handle_link_click(event, route),
        link_props?.onclick,
      )}
      {@attach route_tooltip(route)}>
      {@render item_content(route)}
    </a>
  {/if}
{/snippet}

{#snippet item_content(route: Route)}
  {#if item}
    {@render item({ route, is_active: is_active(route) })}
  {:else}
    {route.label}
  {/if}
{/snippet}

<nav
  {...rest}
  bind:this={nav}
  data-nav={unique_id}
  class={[rest.class, { mobile: is_mobile }]}
  onclick={chain_handlers((event: MouseEvent) => {
    const target = event.target
    if (target instanceof Element && target.closest(`a[href]`) && !event.defaultPrevented)
      close_menus(`select`)
  }, rest.onclick)}
  {@attach click_outside({
    // `open` only shows the mobile panel and stays as it was when the viewport widens
    disabled: !(is_mobile && open) && open_dropdown === null,
    escape: true,
    callback: (_node, _config, { via, focus_inside }) => close_menus(via, focus_inside),
  })}>
  <!-- the server can't know the viewport and renders the desktop menu: this applies the
  mobile layout hydration would (script_tag: see its comment). It must precede the menu: a
  menu styled before .mobile lands would fade out from visible (opacity transition). -->
  {@html `<${script_tag}>document.currentScript.parentElement.classList.toggle('mobile', innerWidth <= ${Number(breakpoint)})</${script_tag}>`}
  <button
    bind:this={burger}
    aria-label={msg.toggle_menu}
    {...burger_props}
    type="button"
    aria-expanded={open}
    aria-controls={panel_id}
    class={[`burger`, burger_props?.class]}
    onclick={chain_handlers(() => change_open(!open, `trigger`), burger_props?.onclick)}>
    <span aria-hidden="true"></span>
    <span aria-hidden="true"></span>
    <span aria-hidden="true"></span>
  </button>
  <div {...menu_props} id={panel_id} class={[`menu`, menu_props?.class, { open }]}>
    {#each checked_routes as route, route_idx (route)}
      {#if route.separator}
        <div class="separator" role="separator"></div>
      {:else if route.children}
        <!-- grid items in flat order: a section heading (its name) before each run's first link -->
        {const items = $derived(
          route.children.flatMap((child, idx, children) =>
            child.section && child.section !== children[idx - 1]?.section
              ? [child.section, child]
              : [child],
          ),
        )}
        <!-- columns fill top to bottom, so a heading in slot half_rows - 1 would end column 1
        apart from its links. One more row moves it to column 2: a link follows every heading
        and 2 (half_rows + 1) >= items.length, so no third column. -->
        {const half_rows = $derived(Math.ceil(items.length / 2))}
        {const n_rows = $derived(
          typeof items[half_rows - 1] === `string` ? half_rows + 1 : half_rows,
        )}
        {const two_columns = $derived(
          !is_mobile && items.length > dropdown_column_threshold,
        )}
        {const dropdown_open = $derived(is_open_dropdown(route))}
        <!-- svelte-ignore a11y_no_static_element_interactions -- links keep native semantics; the handler routes arrows and Tab -->
        <div
          class={[
            `dropdown`,
            { active: is_active(route), 'align-right': route.align === `right` },
          ]}
          data-href={route.href}
          data-dropdown-index={route_idx}
          onpointerenter={(event) => handle_dropdown_pointer(event, route_idx)}
          onpointerleave={(event) => handle_dropdown_pointer(event, route_idx)}
          onkeydown={(event: KeyboardEvent) => handle_dropdown_keydown(event, route_idx)}>
          <div>
            {@render default_link(route)}
            <button
              type="button"
              class={[`dropdown-toggle`, { open: dropdown_open }]}
              data-dropdown-toggle
              aria-label={msg.toggle_submenu(route.label)}
              title={msg.toggle_submenu(route.label)}
              aria-expanded={dropdown_open}
              aria-controls={`${panel_id}-${route_idx}`}
              onclick={() => toggle_dropdown(route_idx)}
              onkeydown={(event: KeyboardEvent) =>
                handle_toggle_keydown(event, route_idx)
              }>
              <Icon icon={ChevronDown} style="width: 1.3em; height: 1.3em" />
            </button>
          </div>
          <div
            class={{ visible: dropdown_open, 'two-columns': two_columns }}
            style:--submenu-rows={n_rows}
            data-submenu
            id={`${panel_id}-${route_idx}`}
            tabindex="-1"
            {@attach (node) => {
              if (is_mobile || !dropdown_open) return
              let shift = 0
              const update = () => {
                const { left, right } = node.getBoundingClientRect()
                // Remove the previous translation before measuring the anchored position.
                shift = Math.max(
                  8 - left + shift,
                  Math.min(0, innerWidth - 8 - right + shift),
                )
                node.style.translate = `${shift}px`
              }
              update()
              const stop = auto_update_position(node.parentElement, node, update)
              return () => {
                stop()
                node.style.removeProperty(`translate`)
              }
            }}
            {@attach 
              dropdown_open &&
              // closed dropdowns read no hover state, so hovering one rebuilds no other trap
              focus_trap({
                initial: false, // toggle_dropdown already picks the entry point
                restore: hover_open ? false : (dropdown_toggle(route_idx) ?? false),
              })
            }>
            <!-- display: contents on desktop; the mobile grid row animates 0fr to 1fr. -->
            <div class="submenu-inner">
              <!-- headings key on their slot: one section name may head several runs -->
              {#each items as item, slot (typeof item === `string` ? slot : item)}
                {const column = $derived(
                  two_columns ? (slot < n_rows ? `first` : `last`) : undefined,
                )}
                <!-- top/bottom of its column: the inner corner there meets the rule square -->
                {const edge = $derived(
                  two_columns
                    ? [
                        (slot === 0 || slot === n_rows) && `top`,
                        (slot === n_rows - 1 || slot === items.length - 1) && `bottom`,
                      ]
                        .filter(Boolean)
                        .join(` `) || undefined
                    : undefined,
                )}
                {#if typeof item === `string`}
                  <!-- a heading topping column 2 gets no top margin -->
                  <div
                    class={[
                      `submenu-section`,
                      { 'column-start': two_columns && slot === n_rows },
                    ]}
                    data-column={column}
                    data-edge={edge}>
                    {item}
                  </div>
                {:else}
                  {@render default_link(item, column, edge)}
                {/if}
              {/each}
              <!-- pinned to the middle grid track, so the links flow around it -->
              {#if two_columns}<span class="column-rule" aria-hidden="true"></span>{/if}
            </div>
          </div>
        </div>
      {:else}
        <span class={{ 'align-right': route.align === `right` }}>
          {@render default_link(route)}
        </span>
      {/if}
    {/each}
    {@render children?.({ open, panel_id, routes })}
  </div>
</nav>

<style>
  nav {
    position: relative;
    margin: var(--nav-margin, -0.75em auto 1.25em);
    --nav-radius: 3pt;
    --nav-surface-bg: light-dark(#fafafa, #222226);
    --nav-surface-border: light-dark(rgba(128, 128, 128, 0.25), rgba(200, 200, 200, 0.2));
    /* light-dark() takes colors only: one shadow layer per theme, transparent in the other */
    --nav-surface-shadow:
      0 2px 8px light-dark(rgba(0, 0, 0, 0.15), transparent),
      0 4px 12px light-dark(transparent, rgba(0, 0, 0, 0.5));
    --nav-link-bg-hover: light-dark(rgba(70, 70, 140, 0.2), rgba(120, 170, 255, 0.2));
    --nav-dropdown-border-color: color-mix(in srgb, currentColor 30%, transparent 70%);
    /* Shared geometry keeps the mobile panel aligned with its burger button. */
    --nav-burger-inset: 1rem;
    --nav-burger-height: calc(var(--nav-burger-size, 1.4rem) * 0.9);
    /* content-box: the chip is the icon plus its padding and border */
    --nav-burger-box: calc(
      var(--nav-burger-height) + 2 * var(--nav-burger-padding, 0.25rem) + 2px
    );
  }
  .menu {
    display: flex;
    gap: 1em;
    place-content: center;
    place-items: center;
    flex-wrap: wrap;
    padding: 0.5em;
  }
  .menu > span,
  .dropdown > div:first-child {
    display: flex;
    align-items: center;
    border-radius: var(--nav-radius);
    background-color: var(--nav-link-bg);
    transition: background-color 0.2s;
  }
  .menu > span:hover,
  .dropdown > div:first-child:hover {
    background-color: var(--nav-link-bg-hover, rgba(0, 0, 0, 0.1));
  }
  .menu > span > :is(a, span.disabled),
  .dropdown > div:first-child > :is(a, span) {
    line-height: 1.3;
    padding: var(--nav-item-padding, 1pt 4pt);
    text-decoration: none;
    color: inherit;
  }
  .menu > span > a[aria-current='page'],
  .dropdown > div:first-child > a[aria-current='page'] {
    color: var(--nav-link-active-color);
  }
  .menu .disabled {
    opacity: var(--nav-disabled-opacity, 0.5);
    cursor: not-allowed;
  }
  /* only the first right-aligned item gets the auto margin */
  .menu > .align-right {
    margin-inline-start: auto;
  }
  .menu > .align-right + .align-right {
    margin-inline-start: 0;
  }
  .menu > .separator {
    width: 1px;
    height: 1.2em;
    background-color: var(--nav-separator-color, currentColor);
    opacity: 0.3;
    margin: var(--nav-separator-margin, 0 0.25em);
  }
  .dropdown {
    position: relative;
  }
  .dropdown.active > div:first-child :is(a, span) {
    color: var(--nav-link-active-color);
  }
  .dropdown > div:first-child > :is(a, span) {
    padding-inline-end: 2pt;
    border-start-start-radius: var(--nav-radius);
    border-end-start-radius: var(--nav-radius);
  }
  .dropdown > div:first-child > button {
    position: relative;
    padding-block: 1pt;
    padding-inline: 0 4pt;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    border-start-end-radius: var(--nav-radius);
    border-end-end-radius: var(--nav-radius);
    outline: none;
    opacity: 0.6;
    transition:
      opacity 0.15s,
      color 0.15s;
  }
  /* the caret is smaller than the 24px minimum target */
  .dropdown > div:first-child > button::before {
    content: '';
    position: absolute;
    inset: min(0px, (100% - 24px) / 2);
  }
  .dropdown > div:first-child > button :global(svg) {
    transition: transform 0.2s ease;
  }
  /* A distinct accent identifies the caret on hover and keyboard focus without a box. */
  .dropdown > div:first-child > button:is(:hover, :focus-visible) {
    opacity: 1;
    color: var(--nav-dropdown-toggle-hover-color, light-dark(#2563eb, #7db4ff));
  }
  .dropdown > div:first-child > button.open {
    opacity: 1;
  }
  .dropdown > div:first-child > button.open :global(svg) {
    transform: rotate(180deg);
  }
  .dropdown > div:last-child {
    position: absolute;
    top: 100%;
    inset-inline-start: var(--nav-dropdown-left, 0);
    inset-inline-end: var(--nav-dropdown-right, auto);
    margin: var(--nav-dropdown-margin, 2pt) 0 0 0;
    min-width: var(--nav-dropdown-min-width, 100%);
    max-width: var(--nav-dropdown-max-width, none);
    width: var(--nav-dropdown-width, max-content);
    background-color: var(--nav-dropdown-bg, var(--nav-surface-bg));
    border: 1px solid var(--nav-dropdown-border-color, var(--nav-surface-border));
    border-radius: var(--nav-radius, 6pt);
    box-shadow: var(--nav-dropdown-shadow, var(--nav-surface-shadow));
    padding: var(--nav-dropdown-padding, 0);
    display: none;
    flex-direction: column;
    z-index: var(--nav-dropdown-z-index, 100);
  }
  .dropdown > div:last-child.visible {
    display: flex;
  }
  .dropdown > div:last-child.visible.two-columns {
    display: grid;
    grid-template-columns: max-content 0.5px max-content; /* a hairline on HiDPI */
    grid-template-rows: repeat(var(--submenu-rows), auto);
    grid-auto-flow: column;
    column-gap: 0.25em;
  }
  /* Bridge the floating panel's margin so the pointer can reach its links. */
  nav:not(.mobile) .dropdown > div:last-child::before {
    content: '';
    position: absolute;
    inset-inline: 0;
    bottom: 100%;
    height: calc(var(--nav-dropdown-margin, 2pt) + 1px);
  }
  /* on desktop the links are direct items of the popover; only mobile gives this
     wrapper a box of its own */
  .submenu-inner {
    display: contents;
  }
  .dropdown > div:last-child :is(a, span.disabled) {
    padding: var(--nav-dropdown-link-padding, 2pt 6pt);
    text-decoration: none;
    color: inherit;
    white-space: nowrap;
    font-size: 0.9em;
    transition: background-color 0.15s;
  }
  /* a shaded band; the text dims via color-mix, not opacity, which would fade the band too */
  .submenu-section {
    padding: var(--nav-section-padding, 3pt 6pt);
    margin-bottom: 2pt;
    font-size: var(--nav-section-font-size, 0.72em);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: color-mix(
      in srgb,
      currentColor calc(var(--nav-section-opacity, 0.6) * 100%),
      transparent
    );
    background-color: var(
      --nav-section-bg,
      light-dark(rgba(0, 0, 0, 0.05), rgba(255, 255, 255, 0.06))
    );
    white-space: nowrap;
    &:not(:first-child, .column-start) {
      margin-top: 3pt;
    }
    /* a band at the panel's top edge follows its rounded corners */
    &:first-child {
      border-start-start-radius: calc(var(--nav-radius, 6pt) - 1px);
      border-start-end-radius: calc(var(--nav-radius, 6pt) - 1px);
    }
  }
  .column-rule {
    grid-column: 2;
    grid-row: 1 / -1;
    margin-block: 6pt;
    background-color: var(
      --nav-column-rule-color,
      light-dark(rgba(128, 128, 128, 0.15), rgba(200, 200, 200, 0.1))
    );
  }
  /* in columns, bands and hovers round only the sides facing a neighbour column: outer
     sides sit flush with the panel edge (a middle column would round all four). An item
     topping or ending a column squares that end, so it meets the column rule flush. */
  .two-columns :is(a, span.disabled, .submenu-section) {
    border-radius: var(--nav-item-radius, 3pt);
    &[data-column='first'] {
      border-start-start-radius: 0;
      border-end-start-radius: 0;
    }
    &[data-column='last'] {
      border-start-end-radius: 0;
      border-end-end-radius: 0;
    }
  }
  .two-columns [data-column][data-edge~='top'] {
    border-start-start-radius: 0;
    border-start-end-radius: 0;
  }
  .two-columns [data-column][data-edge~='bottom'] {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }
  /* a heading topping a column follows the panel's outer corner */
  .two-columns .submenu-section[data-column='first']:first-child {
    border-start-start-radius: calc(var(--nav-radius, 6pt) - 1px);
  }
  .two-columns .submenu-section[data-column='last'].column-start {
    border-start-end-radius: calc(var(--nav-radius, 6pt) - 1px);
  }
  .dropdown > div:last-child a:hover {
    background-color: var(--nav-link-bg-hover, rgba(0, 0, 0, 0.1));
  }
  .dropdown > div:last-child a[aria-current='page'] {
    color: var(--nav-link-active-color);
  }
  .burger {
    display: none;
    /* set `absolute` (with --nav-mobile-menu-position) for embedded demos: two fixed Navs
       pin two burgers to the same corner and the top one wins every tap */
    position: var(--nav-burger-position, fixed);
    top: var(--nav-burger-inset);
    inset-inline-start: var(--nav-burger-inset);
    flex-direction: column;
    justify-content: space-around;
    /* sized to match Toc's mobile toggle — the only other pinned mobile chrome */
    width: var(--nav-burger-size, 1.4rem);
    height: var(--nav-burger-height);
    box-sizing: content-box;
    padding-block: var(--nav-burger-padding, 0.25rem);
    padding-inline: var(--nav-burger-padding, 0.3rem);
    /* opaque chip like Toc's toggle: pinned over scrolling content, a transparent button
       leaves the bars on whatever text passes beneath */
    background: var(--nav-burger-bg, var(--nav-surface-bg));
    border: 1px solid var(--nav-burger-border-color, var(--nav-surface-border));
    border-radius: var(--nav-radius, 6pt);
    box-shadow: var(--nav-burger-shadow, var(--nav-surface-shadow));
    z-index: var(--nav-toggle-btn-z-index, 10);
  }
  .burger span {
    width: 100%;
    height: 0.18rem;
    /* hosts that don't define --text-color still get visible bars */
    background-color: var(--text-color, currentColor);
    border-radius: 8pt;
    transition:
      opacity 0.2s linear,
      transform 0.2s linear;
    transform-origin: center;
  }
  /* height/3 is the exact gap between adjacent bar centres under `space-around`, so both
     strokes land on the centre line; a hardcoded 0.4rem left them ~1px shy of meeting */
  .burger[aria-expanded='true'] span:first-child {
    transform: translateY(calc(var(--nav-burger-height) / 3)) rotate(45deg);
  }
  .burger[aria-expanded='true'] span:nth-child(2) {
    opacity: 0;
  }
  .burger[aria-expanded='true'] span:nth-child(3) {
    transform: translateY(calc(var(--nav-burger-height) / -3)) rotate(-45deg);
  }
  /* .mobile is set in JS from the breakpoint prop, not a media query */
  nav.mobile .burger {
    display: flex;
  }
  nav.mobile .menu {
    position: var(--nav-mobile-menu-position, fixed);
    /* clears the burger's own box rather than a constant guessed from it */
    top: calc(
      var(--nav-burger-inset) + var(--nav-burger-box) + var(--nav-mobile-menu-gap, 0.5rem)
    );
    /* hugs the widest entry from the burger's side, up to the inset on the far one;
       --nav-mobile-width: auto spans both */
    inset-inline: var(--nav-mobile-inset, var(--nav-burger-inset));
    box-sizing: border-box;
    width: var(--nav-mobile-width, fit-content);
    /* fit-content alone outgrows the insets for an entry that can't wrap */
    max-width: -webkit-fill-available;
    max-width: stretch;
    /* stay below the burger where the page's direction differs from the nav's */
    margin-inline-end: auto;
    background-color: var(--nav-surface-bg);
    border: 1px solid var(--nav-surface-border);
    box-shadow: var(--nav-surface-shadow);
    opacity: 0;
    visibility: hidden;
    transition:
      opacity 0.3s ease,
      visibility 0.3s ease;
    z-index: var(--nav-mobile-z-index, 2);
    flex-direction: column;
    /* wrapping would spill entries into a second column off the panel once several
       submenus are expanded */
    flex-wrap: nowrap;
    align-items: stretch;
    justify-content: start;
    gap: 0.4em;
    max-height: calc(100dvh - 4rem);
    overflow-y: auto;
    overscroll-behavior: contain;
    border-radius: 6pt;
  }
  nav.mobile .menu.open {
    opacity: 1;
    visibility: visible;
  }
  /* both selectors paint a row's highlight, so padding must land on both or neither —
     padding `.dropdown` itself grew the row around the pill, not the pill */
  nav.mobile :is(.menu > span, .dropdown > div:first-child) {
    padding: 1pt 4pt;
  }
  /* make the whole pill tappable: flex:1 only fills the content box, so the negative margin
     pulls the link out over the span's padding, which would otherwise be a dead band. The
     padding stays on the span so a custom `item` snippet still gets it. */
  nav.mobile .menu > span > :is(a, span.disabled) {
    flex: 1;
    margin: -1pt -4pt;
    padding: 1pt 4pt;
  }
  /* same pull-out, inline-start only (the chevron owns the other end): the link's own
     --nav-item-padding stacked on the row's and indented every expandable entry */
  nav.mobile .dropdown > div:first-child > :is(a, span) {
    flex: 1;
    border-radius: var(--nav-radius);
    margin-inline-start: -4pt;
    padding-inline-start: 4pt;
    padding-block: 0;
  }
  nav.mobile .menu > .separator {
    width: 100%;
    height: 1px;
    margin: var(--nav-separator-margin, 0.25em 0);
  }
  nav.mobile .dropdown > div:first-child {
    justify-content: space-between;
  }
  nav.mobile .dropdown > div:first-child > button {
    /* the caret is the only way to open a section, so give it the largest tap target: full
       row height, and negative margins running it out to the row's painted edge (the
       padding puts back what they take, keeping the glyph in place) */
    align-self: stretch;
    margin: -1pt -4pt -1pt 0;
    padding: 1pt 4pt 1pt 14pt;
    border-radius: var(--nav-radius);
  }
  /* `display: none` can't transition, so collapse via a 0fr grid row + fade. `visibility`
     keeps the still-mounted links out of the tab order. */
  nav.mobile .dropdown > div:last-child {
    position: static;
    margin: 0;
    /* the desktop panel floats free of the page, so it hugs its content and may be given a
       floor wider than its trigger. Inline in the mobile column both push the menu past the
       phone's edge, so drop each to the column's own width. */
    width: auto;
    min-width: 0;
    border: none;
    box-shadow: none;
    padding: 0;
    background-color: transparent;
    display: grid;
    grid-template-rows: 0fr;
    opacity: 0;
    visibility: hidden;
    transition:
      grid-template-rows var(--nav-submenu-duration, 0.25s) ease,
      opacity var(--nav-submenu-duration, 0.25s) ease,
      visibility var(--nav-submenu-duration, 0.25s);
  }
  nav.mobile .dropdown > div:last-child.visible {
    grid-template-rows: 1fr;
    opacity: 1;
    visibility: visible;
  }
  /* the animated row. Its top gap is padding that opens with it: `min-height: 0` zeroes the
     row's content but not its padding, so a static 2pt would leave a sliver when collapsed. */
  nav.mobile .submenu-inner {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    padding-top: 0;
    transition: padding-top var(--nav-submenu-duration, 0.25s) ease;
    /* one rule down the whole section, not one per link: per-link borders leave a notch
       under the section's opening padding instead of a single stroke. Its own colour, since
       --nav-surface-border is tuned for a panel edge over the page, not a rule over the
       panel's fill. */
    margin-inline-start: 6pt;
    border-inline-start: 1px solid
      var(
        --nav-submenu-line-color,
        light-dark(rgba(128, 128, 128, 0.55), rgba(200, 200, 200, 0.4))
      );
  }
  nav.mobile .dropdown > div:last-child.visible .submenu-inner {
    padding-top: 2pt;
  }
  nav.mobile .dropdown > div:last-child :is(a, span.disabled) {
    /* the desktop rule's nowrap makes a long label set the panel's min-content width, so the
       phone menu scrolled sideways to reach the tail. `anywhere` (not break-word) is what
       lowers min-content, and top-level rows already wrap this way. */
    white-space: normal;
    overflow-wrap: anywhere;
    padding-block: 1pt;
    padding-inline: 4pt 8pt;
    border-start-end-radius: var(--nav-radius);
    border-end-end-radius: var(--nav-radius);
    /* matches the top-level rows; an inherited 1.6 made child rows taller than their parent */
    line-height: 1.3;
    /* pull the link's border onto the wrapper's guide line so the active row recolours a
       segment of it rather than drawing a second line beside it (hence the equal width) */
    margin-inline-start: -1px;
    border-inline-start: 1px solid transparent;
    font-size: 0.9em;
  }
  nav.mobile .dropdown > div:last-child a[aria-current='page'] {
    border-inline-start-color: var(--nav-link-active-color, currentColor);
  }
  nav.mobile .menu > .align-right {
    margin-inline-start: 0;
  }
</style>
