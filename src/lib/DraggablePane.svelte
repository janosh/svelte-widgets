<script lang="ts">
  import type { Snippet } from 'svelte'
  import type {
    HTMLAttributes,
    HTMLButtonAttributes,
    SVGAttributes,
  } from 'svelte/elements'
  import type { ResizableOptions } from './attachments/index.ts'
  import { click_outside, draggable, resizable, tooltip } from './attachments/index.ts'
  import {
    composed_contains,
    composed_parent,
    fallback_name,
    focus_within,
  } from './attachments/shared.ts'
  import { fullscreen_container } from './browser/fullscreen.svelte.ts'
  import Icon from './Icon.svelte'
  import { Close, DragIndicator, Expand, Pin, Reset, type IconData } from './icons.ts'
  import {
    merge_defaults,
    DRAGGABLE_PANE_LABELS,
    type DraggablePaneLabels,
  } from './labels.ts'
  import type { DraggablePaneCloseVia, DraggablePaneOpenVia } from './types.ts'
  import { track_open } from './internal/open-state.svelte.ts'
  import { chain_handlers } from './utils.ts'

  // Handed to both snippets so they can react to pane chrome, e.g. a plot pausing its
  // animation while the pane is dragged over it.
  type PaneState = { open: boolean; has_been_dragged: boolean; dragging: boolean }

  let {
    open = $bindable(false),
    children,
    toggle,
    toggle_props = {},
    open_icon = Close,
    closed_icon = Expand,
    icon_props = {},
    offset = { x: 5, y: 5 },
    align = `end`,
    max_width,
    pane_props = {},
    persistent = $bindable(false),
    // default `release`: outside bind:checked can close; pan-behind does not. See attachments.
    dismiss_on = `release`,
    inside = [],
    resize = `none`,
    position = `absolute`,
    on_open,
    on_close,
    on_drag_start,
    toggle_btn = $bindable(null),
    pane = $bindable(null),
    has_been_dragged = $bindable(false),
    dragging = $bindable(false),
    labels,
  }: {
    open?: boolean
    children: Snippet<[PaneState]>
    // Replaces the toggle button's content, for icons this library doesn't bundle
    toggle?: Snippet<[PaneState]>
    toggle_props?: Omit<HTMLButtonAttributes, `aria-expanded` | `type`>
    open_icon?: IconData
    closed_icon?: IconData
    // Attributes for the bundled icon, e.g. its size; reach for `toggle` only to replace it
    icon_props?: Omit<SVGAttributes<SVGSVGElement>, `path` | `stroke` | `viewBox`>
    // Horizontal edge shared by the toggle and pane before dragging.
    align?: `start` | `end`
    // Gap between the aligned edges and below the toggle.
    offset?: { x?: number; y?: number }
    max_width?: string
    // `aria-label` deliberately not omitted: several panes on a page need distinct names
    pane_props?: Omit<HTMLAttributes<HTMLDivElement>, `aria-modal` | `role`>
    // Only Escape and the close button dismiss — ignore outside presses. The pane's pin button toggles it.
    persistent?: boolean
    dismiss_on?: `press` | `release`
    // Outside controls that drive `open`; the pane's own toggle is always included. Elements
    // only — click_outside's selector form needs a `scope` guard this doesn't expose
    inside?: (Element | null | undefined)[]
    resize?: `both` | `width` | `height` | `none`
    // `fixed` escapes overflow-clipping ancestors and follows its toggle as anything scrolls;
    // height capped to space below top edge
    position?: `absolute` | `fixed`
    on_open?: (detail: { via: DraggablePaneOpenVia }) => void
    on_close?: (detail: { via: DraggablePaneCloseVia }) => void
    on_drag_start?: () => void
    toggle_btn?: HTMLButtonElement | null
    pane?: HTMLDivElement | null
    has_been_dragged?: boolean
    dragging?: boolean
    labels?: Partial<DraggablePaneLabels>
  } = $props()

  const msg = $derived(merge_defaults(DRAGGABLE_PANE_LABELS, labels))
  const viewport_margin_px = 8
  // without it, a toggle near the bottom parks the pane in the last few px of the viewport
  const min_reachable_height_px = 180
  // doubles as `resizable`'s handle_size and the padding reserving it, so the grab zone
  // never overlaps content or its scrollbar
  const resize_gutter_px = 8
  const default_pane_width_px = 450
  // room for the control tab right of the pane: 29px on touch, 23px with a mouse, where 100vw
  // may also include a scrollbar
  const control_tab_px = 32
  const fallback_position = { left: 50, top: 50 }
  let resized_max_width = $state<string | null>(null)
  let resize_start = { width: 0, height: 0 }
  let height_dragged = false
  // The pane is as tall as its content, never taller: a dragged height only caps a pane whose
  // content is too tall to show whole (where it scrolls), and only below the height it has
  // without one (a higher cap would bind nothing now and the pane later, in a taller window)
  const cap_height = (height?: number) => {
    if (!pane) return
    pane.style.height = ``
    pane.style.removeProperty(`--pane-resized-height`)
    const content = pane.querySelector(`:scope > .pane-content`)
    if (
      height &&
      height < pane.offsetHeight &&
      content &&
      content.scrollHeight > content.clientHeight
    )
      pane.style.setProperty(`--pane-resized-height`, `${height}px`)
  }
  // Explicit caps survive manual resize; otherwise the attachment's viewport bound takes over.
  // The initial width leaves the control tab room on screen.
  const viewport_max_width = `calc(100vw - ${2 * viewport_margin_px}px)`
  const pane_max_width = $derived(
    max_width ??
      resized_max_width ??
      `min(${default_pane_width_px}px, calc(100vw - ${2 * viewport_margin_px + control_tab_px}px))`,
  )

  const pane_state = $derived({ open, has_been_dragged, dragging })
  // the toggle's aria-controls target; a caller's pane_props.id is kept
  const uid = $props.id()
  const pane_id = $derived(pane_props.id ?? `${uid}-pane`)

  // One mapping drives the attachment, its disabled state and the content gutters.
  const edges_by_resize: Record<typeof resize, NonNullable<ResizableOptions[`edges`]>> = {
    both: [`right`, `bottom`],
    width: [`right`],
    height: [`bottom`],
    none: [],
  }
  const resize_edges = $derived(edges_by_resize[resize])
  const gutter = (edge: `right` | `bottom`) =>
    resize_edges.includes(edge) ? `${resize_gutter_px}px` : null

  const change_open = track_open<DraggablePaneOpenVia, DraggablePaneCloseVia>(
    () => open,
    (value) => (open = value),
    () => on_open,
    () => on_close,
  )
  const close_pane = (via: DraggablePaneCloseVia) => {
    // display: none drops focus on the body; hand it back to the toggle instead
    if (focus_within(pane)) toggle_btn?.focus()
    change_open(false, via)
  }
  const toggle_pane = () => (open ? close_pane(`trigger`) : change_open(true, `trigger`))

  const clamp_to_viewport = (value: number, upper: number) =>
    Math.max(viewport_margin_px, Math.min(value, upper))

  // Undragged: under the toggle, moved sideways to keep the pane and its control tab on screen.
  // Fixed panes stay in the viewport vertically too.
  const anchor_position = (
    toggle_node: HTMLButtonElement,
    pane_node: HTMLDivElement,
  ): { left: number; top: number } => {
    const toggle_rect = toggle_node.getBoundingClientRect()
    const pane_rect = pane_node.getBoundingClientRect()
    const pane_width = pane_rect.width || default_pane_width_px
    const tab_width = visual_rect(pane_node).right - pane_rect.right
    // not innerWidth, which phones widen to fit a pane that overflows the page
    const viewport_width = document.documentElement.clientWidth
    const [offset_x, offset_y] = [offset.x ?? 5, offset.y ?? 5]
    // the anchor in viewport coordinates; each strategy below restates it in its own space
    const aligned_left =
      (align === `start` ? toggle_rect.left : toggle_rect.right - pane_width) + offset_x
    // a toggle scrolled out of view takes its pane along instead of pinning it to an edge
    const toggle_in_view_x = toggle_rect.right > 0 && toggle_rect.left < viewport_width
    const left = toggle_in_view_x
      ? clamp_to_viewport(
          aligned_left,
          viewport_width - pane_width - tab_width - viewport_margin_px,
        )
      : aligned_left
    const top = toggle_rect.bottom + offset_y

    if (position === `fixed`) {
      const toggle_in_view_y =
        toggle_rect.bottom > 0 && toggle_rect.top < globalThis.innerHeight
      return {
        left,
        top: toggle_in_view_y
          ? clamp_to_viewport(
              top,
              globalThis.innerHeight - min_reachable_height_px - viewport_margin_px,
            )
          : top,
      }
    }

    // The pane's containing block, not the toggle's: the siblings usually share one, but
    // toggle_props can position the toggle independently.
    const ancestor = pane_node.offsetParent
    // No positioned ancestor means the pane is placed against the document
    if (!ancestor) {
      return { left: left + globalThis.scrollX, top: top + globalThis.scrollY }
    }
    // An absolute child's insets resolve against the ancestor's padding box while its rect is
    // the border box, so subtract that border (clientLeft/clientTop).
    const ancestor_rect = ancestor.getBoundingClientRect()
    return {
      left: left - ancestor_rect.left - ancestor.clientLeft,
      top: top - ancestor_rect.top - ancestor.clientTop,
    }
  }

  // Anchor under the toggle at the pane's current size, so a host-set size survives re-anchoring.
  // --pane-viewport-clamp (min()'d with --pane-max-height in CSS) keeps a fixed pane above the
  // bottom edge and is rewritten on every move, else a reset after a drag plus window resize
  // keeps a stale cap.
  const position_pane = (toggle_node: HTMLButtonElement) => {
    if (!pane) return
    const { left, top } = anchor_position(toggle_node, pane)
    Object.assign(pane.style, { left: `${left}px`, top: `${top}px`, right: `auto` })
    if (position === `fixed`) {
      const available = globalThis.innerHeight - top - viewport_margin_px
      pane.style.setProperty(`--pane-viewport-clamp`, `${Math.max(0, available)}px`)
    }
  }

  // Back to the natural size; clearing has_been_dragged re-runs the reanchor effect, which then
  // measures the natural width under the default max-width cap
  const reset_position = () => {
    if (pane) pane.style.width = ``
    cap_height()
    has_been_dragged = false
    resized_max_width = null
  }

  // Set while an absolute pane sits at its anchor: keeps it inside its container (see below)
  let constrain_to_container: (() => void) | undefined
  const reanchor = () => {
    if (!open || !toggle_btn || has_been_dragged) return
    position_pane(toggle_btn)
    constrain_to_container?.()
  }
  $effect(reanchor)
  // Async content, fonts and CSS size changes can move the anchored edges without a
  // viewport resize, which is debounced. A fixed pane is out of the page's flow, so it also
  // follows its toggle through any scroll (captured: scroll doesn't bubble). All of it stops
  // once a drag or manual resize owns the position, so a closed or dragged pane listens to
  // nothing.
  $effect(() => {
    if (!open || !pane || !toggle_btn || has_been_dragged) return
    const observer = new ResizeObserver(reanchor)
    observer.observe(pane, { box: `border-box` })
    observer.observe(toggle_btn, { box: `border-box` })
    let resize_timeout: ReturnType<typeof setTimeout> | undefined
    const on_viewport_resize = () => {
      clearTimeout(resize_timeout)
      resize_timeout = setTimeout(reanchor, 50)
    }
    let scroll_frame = 0
    const toggle_el = toggle_btn
    const on_scroll = ({ target }: Event) => {
      // only the page or a scroller around the toggle moves it (not the pane's own content)
      const moves_toggle =
        target === toggle_el.ownerDocument ||
        (target instanceof Element && composed_contains(target, toggle_el))
      if (!moves_toggle) return
      cancelAnimationFrame(scroll_frame)
      scroll_frame = requestAnimationFrame(reanchor)
    }
    const listeners = new AbortController()
    const { signal } = listeners
    globalThis.addEventListener(`resize`, on_viewport_resize, { signal })
    // scroll isn't composed: one in a shadow root never leaves it, so listen in the tree of
    // every composed ancestor of the toggle, including the shadow roots of slots it renders in
    const trees = new Set<Node>()
    for (
      let element: Element | null = position === `fixed` ? toggle_btn : null;
      element;
      element = composed_parent(element)
    )
      trees.add(element.getRootNode())
    for (const tree of trees)
      tree.addEventListener(`scroll`, on_scroll, { capture: true, passive: true, signal })
    return () => {
      observer.disconnect()
      listeners.abort()
      clearTimeout(resize_timeout)
      cancelAnimationFrame(scroll_frame)
    }
  })

  // === Absolute panes: staying within reach ===
  // A fixed pane is clamped to the viewport as it is anchored. An absolute one scrolls with the
  // page inside its host, so it is kept on screen in fullscreen, above whatever clips it and,
  // where it has one, inside its container (the nearest container-query ancestor).
  const container_gap_px = 4
  // The pane's box on screen, its protruding control tab included
  const visual_rect = (pane_node: HTMLElement) => {
    const { left, top, right, bottom } = pane_node.getBoundingClientRect()
    const tab = pane_node.querySelector(`:scope > .control-tab`)?.getBoundingClientRect()
    return {
      left,
      top,
      right: Math.max(right, tab?.right ?? right),
      bottom: Math.max(bottom, tab?.bottom ?? bottom),
    }
  }
  // Move the pane by a distance on screen, which a scaled ancestor makes longer or shorter in
  // the inset's own pixels (`parent_size` is the offset parent's unscaled size). From the
  // computed inset: offsetLeft/Top round to integers, which can make corrections oscillate.
  const nudge = (
    pane_node: HTMLElement,
    side: `left` | `top`,
    shift: number,
    parent_size = 0,
  ) => {
    if (Math.abs(shift) < 0.5) return
    const parent_rect = pane_node.offsetParent?.getBoundingClientRect()
    const size_on_screen = parent_rect?.[side === `left` ? `width` : `height`] ?? 0
    const scale = parent_size > 0 ? size_on_screen / parent_size : 1
    if (scale === 0) return
    const inset = Number(getComputedStyle(pane_node)[side].slice(0, -2))
    pane_node.style[side] = `${inset + shift / scale}px`
  }

  $effect(() => {
    if (!open || !pane || position === `fixed`) return
    const pane_element = pane
    let frame_id = 0
    const keep_in_viewport = () => {
      if (!fullscreen_container(pane_element)) return
      const { left, top, right, bottom } = visual_rect(pane_element)
      if (right === left || bottom === top) return
      const parent = pane_element.offsetParent
      const { offsetWidth, offsetHeight } =
        parent instanceof HTMLElement ? parent : { offsetWidth: 0, offsetHeight: 0 }
      const shift_within = (start: number, end: number, size: number) =>
        Math.max(container_gap_px - start, Math.min(0, size - container_gap_px - end))
      const shift_x = shift_within(left, right, innerWidth)
      const shift_y = shift_within(top, bottom, innerHeight)
      nudge(pane_element, `left`, shift_x, offsetWidth)
      nudge(pane_element, `top`, shift_y, offsetHeight)
    }
    // Not only this component moves the pane in fullscreen: a drag does, and responsive
    // pane_props can rewrite its inline position after fullscreenchange. Keep those on screen
    // too, without resetting manual placement ownership.
    const position_observer = new MutationObserver(keep_in_viewport)
    const handle_fullscreen = () => {
      cancelAnimationFrame(frame_id)
      position_observer.disconnect()
      if (!fullscreen_container(pane_element)) return
      position_observer.observe(pane_element, {
        attributes: true,
        attributeFilter: [`style`],
      })
      frame_id = requestAnimationFrame(keep_in_viewport)
    }
    document.addEventListener(`fullscreenchange`, handle_fullscreen)
    handle_fullscreen()
    return () => {
      cancelAnimationFrame(frame_id)
      position_observer.disconnect()
      document.removeEventListener(`fullscreenchange`, handle_fullscreen)
    }
  })

  // Boxes that cut the pane off with no way to scroll to the rest, walking its containing blocks:
  // an absolute box escapes the clipping between it and its offset parent, a fixed one all of it.
  // The walk ends at the first scroller (the user can reach the rest) or a fullscreen host.
  const clipping_ancestors = (pane_node: HTMLElement): HTMLElement[] => {
    const clippers: HTMLElement[] = []
    const fullscreen = fullscreen_container(pane_node)
    let element: Element | null = pane_node
    while (element instanceof HTMLElement && element !== fullscreen) {
      const { overflowY, position: css_position } = getComputedStyle(element)
      if (overflowY === `auto` || overflowY === `scroll`) break
      if (overflowY === `hidden` || overflowY === `clip`) clippers.push(element)
      if (css_position === `fixed`) break
      element = css_position === `absolute` ? element.offsetParent : element.parentElement
    }
    return clippers
  }
  // A root or body that clips does so at the viewport (overflow propagates there), not its box.
  const clip_bottom = (clipper: HTMLElement): number =>
    clipper === document.documentElement || clipper === document.body
      ? globalThis.innerHeight
      : clipper.getBoundingClientRect().bottom

  // Shift the pane sideways just enough to sit inside the container, control tab included
  const shift_into = (pane_element: HTMLElement, container: HTMLElement): void => {
    const { offsetParent } = pane_element
    if (!(offsetParent instanceof HTMLElement)) return
    const { left, right } = visual_rect(pane_element)
    const bounds = container.getBoundingClientRect()
    const shift_right = Math.max(bounds.left + container_gap_px - left, 0)
    const shift = Math.min(shift_right, bounds.right - container_gap_px - right)
    nudge(pane_element, `left`, shift, offsetParent.clientWidth)
  }

  // Container width and fullscreen element a manual position was last checked against, kept
  // while the pane is closed so a container narrowed meanwhile still pulls it in on reopen
  let manual_width = 0
  let manual_fullscreen: Element | null = null
  $effect(() => {
    if (!open || !pane || position === `fixed`) return
    const pane_element = pane
    // the nearest query container; engines without container queries report no type
    let container = pane_element.parentElement
    while (
      container &&
      (getComputedStyle(container).containerType || `normal`) === `normal`
    )
      container = container.parentElement
    if (has_been_dragged) {
      if (!container) return
      // Manual placement is the user's until Reset, unless the container narrows under it (a
      // docking sidebar) and pulls it back inside; leaving fullscreen doesn't count.
      if (!manual_width) manual_fullscreen = fullscreen_container(pane_element)
      manual_width ||= container.clientWidth
      const narrow_observer = new ResizeObserver(() => {
        const width = container.clientWidth
        const fullscreen = fullscreen_container(pane_element)
        if (width < manual_width && fullscreen === manual_fullscreen)
          shift_into(pane_element, container)
        manual_width = width
        manual_fullscreen = fullscreen
      })
      narrow_observer.observe(container)
      return () => narrow_observer.disconnect()
    }
    manual_width = 0

    const constrain = (): void => {
      if (!open || has_been_dragged) return
      if (!(pane_element.offsetParent instanceof HTMLElement)) return
      const pane_rect = pane_element.getBoundingClientRect()
      const clippers = clipping_ancestors(pane_element)
      // re-observing is a no-op, and a stale clipper only costs an idempotent re-check
      for (const clipper of clippers) resize_observer.observe(clipper)
      // The pane ends above whatever clips it, else a host card with overflow: hidden cuts its
      // bottom off out of reach: a hard limit, however little room it leaves. Phone widths also
      // end it inside the container so the whole pane is on screen whenever its host is, a soft
      // limit floored at 150px since the pane may overflow the container. Measured in JS, not
      // 100cqh: a container whose height comes from min-height reports 100cqh as 0px, which
      // collapsed the pane.
      const room_above = (bound: HTMLElement) =>
        clip_bottom(bound) - pane_rect.top - container_gap_px
      const caps = clippers.map(room_above)
      if (container && globalThis.innerWidth <= 640)
        caps.push(Math.max(room_above(container), 150))
      const cap = Math.max(0, Math.min(globalThis.innerHeight - 64, ...caps))
      const clamp = caps.length ? `${cap}px` : ``
      const { style } = pane_element
      if (style.getPropertyValue(`--pane-viewport-clamp`) !== clamp)
        style.setProperty(`--pane-viewport-clamp`, clamp) // an empty value removes it
      if (container) shift_into(pane_element, container)
    }
    // the pane's own resizes reach `constrain` through reanchor
    const resize_observer = new ResizeObserver(constrain)
    if (container) resize_observer.observe(container)
    constrain_to_container = constrain
    constrain()
    return () => {
      resize_observer.disconnect()
      constrain_to_container = undefined
    }
  })

  // Resolved at gesture time: the pane may have moved since attach. Bounding-client
  // coordinates work for both fixed and absolute panes.
  const resize_width_limit = (pane_node: HTMLElement) => {
    const { left, width } = pane_node.getBoundingClientRect()
    const room =
      globalThis.innerWidth - Math.max(viewport_margin_px, left) - viewport_margin_px
    const explicit_px = Number(max_width?.trim().match(/^(?<px>.+)px$/u)?.groups?.px)
    // cap at least the pane's width so starting a resize doesn't yank an overflowing pane
    // narrower; an explicit pixel cap stays authoritative
    return Math.min(Math.max(room, width), explicit_px >= 0 ? explicit_px : Infinity)
  }
</script>

<button
  bind:this={toggle_btn}
  {...toggle_props}
  {@attach 
    !toggle_props[`aria-label`] && fallback_name(open ? msg.close_pane : msg.open_pane)
  }
  type="button"
  aria-expanded={open}
  aria-controls={pane_id}
  onclick={chain_handlers(toggle_pane, toggle_props.onclick)}
  class={[`pane-toggle`, toggle_props.class]}
  {@attach tooltip({
    content: toggle_props.title ?? (open ? msg.close_pane : msg.open_pane),
    // above the toggle: below it the tooltip covers the top of the pane it opens, and beside
    // it the neighboring toolbar buttons; below only when there's no room above
    placement: `top`,
    flip: [`bottom`],
  })}>
  {#if toggle}
    {@render toggle(pane_state)}
  {:else}
    <Icon {...icon_props} icon={open ? open_icon : closed_icon} />
  {/if}
</button>

<!-- toc-exclude keeps pane headings out of a page's Toc. aria-label sits before the spread so
several panes can be renamed via pane_props -->
<div
  bind:this={pane}
  aria-label={msg.pane}
  {...pane_props}
  id={pane_id}
  role="dialog"
  aria-modal="false"
  data-resize={resize}
  data-dragging={dragging}
  style:position
  style:max-width={pane_max_width}
  style:top="{fallback_position.top}px"
  style:left="{fallback_position.left}px"
  style:display={open ? `grid` : `none`}
  style:padding-right={gutter(`right`)}
  style:padding-bottom={gutter(`bottom`)}
  class={[`draggable-pane`, `toc-exclude`, pane_props.class, { 'pane-open': open }]}
  {@attach draggable({
    handle_selector: `.drag-handle`,
    on_drag_start: () => {
      has_been_dragged = true
      dragging = true
      on_drag_start?.()
    },
    on_drag_end: () => (dragging = false),
  })}
  {@attach resizable({
    // a closed pane has no size to measure for the handles
    disabled: !open || resize_edges.length === 0,
    edges: resize_edges,
    min_width: 200,
    min_height: 100,
    // Width only: height is bounded by the content and CSS max-height (see cap_height)
    max_width: resize_width_limit,
    handle_size: resize_gutter_px,
    labels: { handle: msg.resize_handle },
    on_resize_start: (_event, dimensions) => {
      has_been_dragged = true
      resize_start = dimensions
      height_dragged = false
    },
    on_resize: (_event, { width, height }) => {
      // a width-only drag keeps the cap; the attachment still pinned a corner drag's height
      height_dragged ||= height !== resize_start.height
      if (height_dragged) cap_height(height)
      else pane?.style.setProperty(`height`, ``)
      if (width === resize_start.width) return
      resized_max_width =
        width > globalThis.innerWidth - 2 * viewport_margin_px
          ? `max(${viewport_max_width}, ${width}px)`
          : viewport_max_width
    },
    on_resize_reset: () => {
      resized_max_width = null
      cap_height()
    },
  })}
  {@attach click_outside({
    disabled: !open,
    inside: [toggle_btn, ...inside],
    escape: true,
    dismiss_on,
    // Escape always dismisses; a press outside is what `persistent` suppresses
    callback: (_node, _config, { via }) => {
      if (via === `escape` || !persistent) close_pane(via)
    },
  })}>
  {#snippet control(
    name: string,
    label: string,
    icon: IconData,
    onclick: () => void,
    pressed?: boolean,
  )}
    <button
      type="button"
      class="{name}-button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      {onclick}>
      <Icon {icon} />
    </button>
  {/snippet}
  <div class="control-tab">
    <span class="drag-handle" aria-hidden="true"><Icon icon={DragIndicator} /></span>
    {@render control(
      `pin`,
      msg.pin_pane,
      Pin,
      () => (persistent = !persistent),
      persistent,
    )}
    {#if has_been_dragged}
      {@render control(`reset`, msg.reset_position, Reset, reset_position)}
      {@render control(`close`, msg.close_pane, Close, () => close_pane(`close`))}
    {/if}
  </div>
  <div class="pane-content">
    {@render children(pane_state)}
  </div>
  {#if resize === `both`}
    <!-- affordance only; sized to the 8px gutter so its lines sit over pixels that resize -->
    <svg class="resize-grip" viewBox="0 0 8 8" aria-hidden="true">
      <line x1="7" y1="1" x2="1" y2="7" />
      <line x1="7" y1="3" x2="3" y2="7" />
      <line x1="7" y1="5" x2="5" y2="7" />
    </svg>
  {/if}
</div>

<style>
  button.pane-toggle {
    box-sizing: border-box;
    display: flex;
    place-items: center;
    padding: var(--pane-toggle-padding, 2pt);
    border-radius: var(--pane-toggle-radius, var(--border-radius, 3pt));
    background-color: transparent;
    transition: var(--pane-toggle-transition, background-color 0.2s);
    font-size: var(--pane-toggle-font-size, 0.875rem);
    &:hover {
      background-color: color-mix(in srgb, currentColor 8%, transparent);
    }
  }
  div.draggable-pane {
    /* position comes from style:position, default absolute so it scrolls with the page */
    box-sizing: border-box;
    /* one in-flow child; minmax(0, 1fr) lets it scroll once the pane has a definite height */
    grid-template-rows: minmax(0, 1fr);
    text-align: left;
    width: var(--pane-width, 28em);
    min-height: var(--pane-min-height, auto);
    /* --pane-viewport-clamp keeps a low fixed pane above the bottom edge, and an absolute one
       above what clips it; --pane-resized-height is the height a drag capped it at */
    max-height: min(
      var(--pane-max-height, 80vh),
      var(--pane-viewport-clamp, 200vh),
      var(--pane-resized-height, 200vh)
    );
    overflow: visible; /* the control tab protrudes past the pane's right border */
    background: var(--pane-bg, var(--page-bg, light-dark(white, black)));
    /* pair ink with a custom --pane-bg, else a light pane inherits a dark host's light text */
    color: var(--pane-color, inherit);
    border: var(
      --pane-border,
      1px solid light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.15))
    );
    border-radius: var(--pane-radius, var(--border-radius, 3pt));
    /* light-dark() takes colors only: one shadow layer per theme, transparent in the other */
    box-shadow: var(
      --pane-box-shadow,
      0 4px 20px -4px light-dark(rgba(0, 0, 0, 0.15), transparent),
      0 8px 16px -4px light-dark(transparent, rgba(0, 0, 0, 0.3))
    );
    z-index: var(--pane-z-index, 10);
    /* position is deliberately not transitioned, which would make dragging sluggish */
    transition:
      opacity 0.3s,
      background-color 0.3s,
      border-color 0.3s,
      box-shadow 0.3s;
    .pane-content {
      --pane-resized-height: initial; /* this pane's cap, not one for a pane nested in it */
      padding: var(--pane-padding, 1ex);
      display: grid;
      gap: var(--pane-gap, 4pt);
      /* rows size to content and sit at the top; `normal` stretches auto rows to fill a pane
         taller than its content, inflating e.g. a lone filtered row to hundreds of pixels */
      align-content: var(--pane-align-content, start);
      box-sizing: border-box;
      min-height: 0; /* or the row refuses to shrink below its content */
      overflow-x: var(--pane-overflow-x, hidden);
      overflow-y: var(--pane-overflow-y, auto);
      overscroll-behavior: contain;
    }
    .control-tab {
      position: absolute;
      top: 6px;
      right: -1px;
      transform: translateX(100%);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1px;
      padding: 3px 2px;
      background: inherit;
      border: inherit;
      border-left: none;
      border-radius: 0 5px 5px 0;
      z-index: var(--pane-control-tab-z-index, 1);
      > * {
        width: 1.1em;
        height: 1.1em;
        padding: 1px;
        box-sizing: border-box;
        display: flex;
        place-items: center;
        border: none;
        border-radius: 3px;
        background: none;
        opacity: 0.5;
        :global(svg) {
          width: 100%;
          height: 100%;
        }
        &:hover {
          opacity: 0.8;
          background-color: color-mix(in srgb, currentColor 15%, transparent);
        }
      }
      /* touch: 24px targets, reaching 3px past both sides of a tab that hugs the glyphs */
      @media (pointer: coarse) {
        gap: 0;
        padding: 0 1px;
        > * {
          position: relative;
          width: 18px;
          min-width: 0; /* a host may enforce 24px boxes */
          height: 24px;
          padding: 5px 2px;
          &::after {
            content: '';
            position: absolute;
            inset: 0 -3px;
          }
        }
      }
      /* .drag-handle's own cursor is inline, set by `draggable` */
      button {
        cursor: pointer;
        font-size: inherit; /* not the UA's 13.3px: sized in em like .drag-handle */
      }
      button[aria-pressed='true'] {
        opacity: 1;
        background-color: color-mix(in srgb, currentColor 20%, transparent);
        &:hover {
          background-color: color-mix(in srgb, currentColor 28%, transparent);
        }
      }
    }
    .resize-grip {
      position: absolute;
      bottom: 0;
      right: 0;
      width: 8px; /* match resize_gutter_px / resizable handle_size */
      height: 8px;
      opacity: 0.3;
      pointer-events: none; /* gutter underneath belongs to `resizable` */
      line {
        stroke: currentColor;
        stroke-width: 1.5;
        stroke-linecap: round;
      }
    }
  }
  /* Defaults for the caller's controls, so global. `.draggable-pane :where(x)` is (0,1,0):
     above a host's bare `button {}`, below component styles like SettingsSection's h4 (0,1,1)
     or reset button (0,2,0), whatever order the stylesheets load in. A hashed
     div.draggable-pane would reach (0,2,1) and beat those. */
  :global {
    .draggable-pane {
      :where(h4) {
        margin: var(--pane-h4-margin, 2pt 0);
        font-size: var(--pane-h4-font-size, 0.95em);
      }
      :where(hr) {
        border: none;
        background: light-dark(rgba(0, 0, 0, 0.08), rgba(255, 255, 255, 0.1));
        margin: 4pt 0;
        height: 1px;
      }
      :where(label) {
        display: inline-flex;
        align-items: center;
        gap: 2pt;
      }
      /* a field gets more room from its label text than a checkbox does (columns only: a
         column-direction label keeps its 2pt between text and field) */
      :where(:is(label, .setting):has(> :is(input[type='text'], select))) {
        column-gap: 5pt;
      }
      :where(button) {
        background-color: var(
          --btn-bg,
          light-dark(rgba(0, 0, 0, 0.04), rgba(255, 255, 255, 0.1))
        );
      }
      :where(button:hover) {
        background-color: var(
          --btn-bg-hover,
          light-dark(rgba(0, 0, 0, 0.08), rgba(255, 255, 255, 0.2))
        );
      }
      :where(.pane-content button) {
        font-size: 1em;
        padding: 3px 6px;
      }
      :where(table) {
        width: 100%; /* no blank strip beside a table */
      }
    }
    /* fields at (0,0,0): a caller's own field sizing (say, for settings grid rows) wins at
       any specificity, not only when its stylesheet happens to load after this one */
    :where(.draggable-pane) {
      /* the field size NumberRangeInput and the export fields read: standalone they keep 1em */
      --pane-field-size: var(--pane-input-font-size, 0.85em);
      /* iOS Safari zooms the page when a focused field's font is below 16px */
      @media (pointer: coarse) {
        --pane-field-size: max(16px, var(--pane-input-font-size, 0.85em));
      }
      /* fields in the pane's font, all one size; line-height normal, not the pane's 1.5: a
         box no taller than its text. MultiSelect sizes its own search input. */
      :where(
        select,
        textarea,
        input:is(:not([type]), [type='text'], [type='search'], [type='number']):not(
            .multiselect *
          )
      ) {
        font: inherit;
        font-size: var(--pane-field-size);
        line-height: normal;
      }
      /* native row fields fill the rest of the row, spaced by the label's gap; composite
         widgets manage their own. flex-grow alone: the shorthand's zero basis would squash a
         field in a column-direction label */
      :where(label > input[type='text'], label > select, .setting > input[type='text']) {
        flex-grow: 1;
        min-width: 0;
      }
      :where(label > input[type='text'], .setting > input[type='text']) {
        padding: 2px 6px;
      }
      :where(select) {
        border-radius: 3px;
        padding: 2px 4px;
      }
    }
  }
</style>
