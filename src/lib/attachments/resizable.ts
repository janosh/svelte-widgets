import { untrack } from 'svelte'
import type { Attachment } from 'svelte/attachments'
import { merge_defaults, RESIZABLE_LABELS, type ResizableLabels } from '../labels.ts'
import { clamp } from '../utils.ts'
import {
  claimed_pointer_events,
  css_px,
  follow_pointer,
  is_primary_press,
} from './shared.ts'

export type Dimensions = { width: number; height: number }
export type ResizeEvent = MouseEvent | KeyboardEvent
export type ResizeCallback = (event: ResizeEvent, dimensions: Dimensions) => void
export type ResizeLimit = number | ((node: HTMLElement) => number)

type Edge = `top` | `right` | `bottom` | `left`

export interface ResizableOptions {
  edges?: Edge[]
  min_width?: number
  min_height?: number
  // a function is resolved at gesture time, for bounds moving with node or viewport
  max_width?: ResizeLimit
  max_height?: ResizeLimit
  handle_size?: number // px, default 8
  disabled?: boolean
  // names the focusable drag handles, which are keyboard-operable and so get announced
  labels?: Partial<ResizableLabels>
  on_resize_start?: ResizeCallback
  on_resize?: ResizeCallback
  on_resize_end?: ResizeCallback
  on_resize_reset?: ResizeCallback
}

const AXES = {
  x: { start: `left`, end: `right`, size: `width`, offset: `offsetWidth` },
  y: { start: `top`, end: `bottom`, size: `height`, offset: `offsetHeight` },
} as const
type Axis = keyof typeof AXES
// the side grabbed on each axis: an edge strip drives one axis, a corner both
type Grab = { x?: `left` | `right`; y?: `top` | `bottom` }

const ARROW_STEPS = new Map<string, readonly [Axis, -1 | 1]>([
  [`ArrowLeft`, [`x`, -1]],
  [`ArrowRight`, [`x`, 1]],
  [`ArrowUp`, [`y`, -1]],
  [`ArrowDown`, [`y`, 1]],
])

// One `[data-resize-edge]` child per edge plus a `[data-resize-corner]` wherever two enabled
// edges meet (touch-action has no per-region form). Handles are focusable, take arrow keys
// and reset on Enter. Promotes `position: static` to `relative`. Put overflow on a child: a
// scrollable node scrolls the handles out of view.
export const resizable =
  (options: ResizableOptions = {}): Attachment =>
  (node: Element): (() => void) | undefined => {
    if (options.disabled || !(node instanceof HTMLElement)) return undefined
    const {
      edges = [`right`, `bottom`],
      min_width = 50,
      min_height = 50,
      max_width = Infinity,
      max_height = Infinity,
      handle_size = 8,
      labels,
      on_resize_start,
      on_resize,
      on_resize_end,
      on_resize_reset,
    } = options
    const msg = merge_defaults(RESIZABLE_LABELS, labels)

    const invalid_width = typeof max_width === `number` && min_width > max_width
    const invalid_height = typeof max_height === `number` && min_height > max_height
    if (invalid_width || invalid_height) {
      console.warn(
        `resizable: min dimensions exceed max dimensions (min_width=${min_width}, max_width=${max_width}, min_height=${min_height}, max_height=${max_height})`,
      )
      return undefined // Invalid config would cause clamp() to produce inconsistent results
    }
    const limits = {
      x: { min: min_width, max: max_width },
      y: { min: min_height, max: max_height },
    }

    let is_resizing = false
    let stop_pointer_follow: (() => void) | undefined
    // insets a left/top resize wrote, so a reset clears no offset of the consumer's
    const repositioned = new Set<`left` | `top`>()

    const border_box = (): Dimensions => ({
      width: node.offsetWidth,
      height: node.offsetHeight,
    })
    const resolve_max = (axis: Axis) => {
      const { max } = limits[axis]
      return Math.max(0, typeof max === `function` ? max(node) : max)
    }
    // the box and bounds a gesture starts from
    const measure = () => {
      const style = getComputedStyle(node)
      const px = (property: string) => css_px(style.getPropertyValue(property))
      const along = (axis: Axis) => {
        const { start, end, offset } = AXES[axis]
        // what offsetWidth/Height carry beyond CSS width/height on a content-box node
        const inset =
          style.boxSizing === `border-box`
            ? 0
            : px(`padding-${start}`) +
              px(`padding-${end}`) +
              px(`border-${start}-width`) +
              px(`border-${end}-width`)
        const max = resolve_max(axis)
        // padding and borders cannot shrink, so they set the real floor
        const min = Math.min(Math.max(limits[axis].min, inset), max)
        return { size: node[offset], position: px(start), inset, min, max }
      }
      return { x: along(`x`), y: along(`y`) }
    }
    // this instance's strips only: `querySelectorAll` would also rewrite a nested
    // resizable's separators, which report a different element's size
    const separators: { handle: HTMLElement; axis: Axis }[] = []
    const sync_separator_values = (
      current = border_box(),
      maximum = { x: resolve_max(`x`), y: resolve_max(`y`) },
    ) => {
      for (const { handle, axis } of separators) {
        const max = maximum[axis]
        const aria_max = Number.isFinite(max) ? max : Number.MAX_SAFE_INTEGER
        handle.setAttribute(`aria-valuemin`, `${Math.min(limits[axis].min, max)}`)
        handle.setAttribute(`aria-valuemax`, `${aria_max}`)
        handle.setAttribute(`aria-valuenow`, `${current[AXES[axis].size]}`)
      }
    }
    const apply_resize = (
      event: ResizeEvent,
      grab: Grab,
      measured: ReturnType<typeof measure>,
      delta: Record<Axis, number>,
      lock_aspect_ratio = false,
    ): Dimensions => {
      const { x, y } = measured
      const grabbed = ([`x`, `y`] as const).filter((axis) => grab[axis])
      const sizes = { x: x.size, y: y.size }
      // grow from the far edge; a left/top shrink moves the node so the opposite corner stays
      for (const axis of grabbed)
        sizes[axis] += grab[axis] === AXES[axis].end ? delta[axis] : -delta[axis]

      if (lock_aspect_ratio && grabbed.length === 2 && x.size > 0 && y.size > 0) {
        // clamp both axes in width space (scaling height bounds by the ratio makes the two
        // directions one computation); the axis that moved further drives
        const aspect_ratio = x.size / y.size
        const width_change = Math.abs(sizes.x - x.size) / x.size
        const height_change = Math.abs(sizes.y - y.size) / y.size
        const upper = Math.min(x.max, y.max * aspect_ratio)
        const lower = Math.min(Math.max(x.min, y.min * aspect_ratio), upper)
        const driven = width_change >= height_change ? sizes.x : sizes.y * aspect_ratio
        sizes.x = clamp(driven, lower, upper)
        sizes.y = sizes.x / aspect_ratio
      } else {
        for (const axis of grabbed)
          sizes[axis] = clamp(sizes[axis], measured[axis].min, measured[axis].max)
      }

      // Callbacks and constraints are border-box, unlike CSS width/height on content-box
      // elements. Only the grabbed axis is written; pinning the other would freeze a
      // height-only node's natural width.
      for (const axis of grabbed) {
        const { start, size } = AXES[axis]
        const before = measured[axis]
        if (grab[axis] === start) {
          node.style[start] = `${before.position - (sizes[axis] - before.size)}px`
          repositioned.add(start)
        }
        node.style[size] = `${Math.max(0, sizes[axis] - before.inset)}px`
      }
      const dimensions = { width: sizes.x, height: sizes.y }
      sync_separator_values(dimensions, { x: x.max, y: y.max })
      on_resize?.(event, dimensions)
      return dimensions
    }

    const on_pointerdown = (event: PointerEvent, grab: Grab) => {
      // bars a second primary mid-resize (mouse while a touch is down)
      if (is_resizing || !is_primary_press(event)) return
      is_resizing = true
      // the handle owns this press: a `draggable` on the node or an ancestor must not also
      // start moving it. Claim rather than stopPropagation so outer listeners still see it.
      claimed_pointer_events.add(event)

      const { clientX, clientY } = event
      const measured = measure()
      on_resize_start?.(event, { width: measured.x.size, height: measured.y.size })
      const on_pointermove = (move: PointerEvent) => {
        const delta = { x: move.clientX - clientX, y: move.clientY - clientY }
        apply_resize(move, grab, measured, delta, move.shiftKey)
      }
      stop_pointer_follow = follow_pointer(
        node,
        event.pointerId,
        on_pointermove,
        on_pointerup,
      )
    }

    const on_pointerup = (event: PointerEvent) => {
      on_resize_end?.(event, border_box())
      stop_pointer_follow?.()
      is_resizing = false
    }

    // Only clear styles written by resizable; preserve consumer height and draggable offsets.
    const reset_size = (event: ResizeEvent) => {
      if (event instanceof KeyboardEvent) event.preventDefault()
      for (const { start, end, size } of Object.values(AXES))
        if (edges.includes(start) || edges.includes(end)) node.style[size] = ``
      for (const side of repositioned) node.style[side] = ``
      repositioned.clear()
      const dimensions = border_box()
      sync_separator_values(dimensions)
      on_resize_reset?.(event, dimensions)
    }

    const on_keydown = (event: KeyboardEvent, grab: Grab) => {
      if (event.key === `Enter`) return reset_size(event)
      const [axis, direction = 1] = ARROW_STEPS.get(event.key) ?? []
      if (!axis || !grab[axis]) return // a strip ignores the axis it cannot move
      event.preventDefault()
      const measured = measure()
      on_resize_start?.(event, { width: measured.x.size, height: measured.y.size })
      const delta = { x: 0, y: 0, [axis]: direction * (event.shiftKey ? 50 : 10) }
      const dimensions = apply_resize(event, grab, measured, delta)
      on_resize_end?.(event, dimensions)
    }

    const listeners = new AbortController()
    const { signal } = listeners
    const computed = getComputedStyle(node)
    // Absolute children anchor to the padding box, so a strip at `edge: 0` sits inside the
    // border and leaves the visible edge ungrabbable; negative insets restore the border box.
    const pin_to = (edge: Edge) =>
      `${edge}: ${-css_px(computed.getPropertyValue(`border-${edge}-width`))}px`

    const create_handle = (grab: Grab) => {
      const { x, y } = grab
      const handle = document.createElement(`div`)
      let css = `position: absolute; touch-action: none`
      if (x) css += `; width: ${handle_size}px`
      if (y) css += `; height: ${handle_size}px`
      if (x && y) {
        // top-left/bottom-right share a diagonal, as do top-right/bottom-left
        const diagonal = (y === `top`) === (x === `left`) ? `nwse` : `nesw`
        css += `; cursor: ${diagonal}-resize; ${pin_to(y)}; ${pin_to(x)}`
        handle.dataset.resizeCorner = `${y}-${x}`
        handle.setAttribute(`aria-hidden`, `true`)
      } else {
        const edge = x ?? y ?? `bottom`
        const across = x ? AXES.y : AXES.x // the axis the strip spans
        css += `; cursor: ${x ? `ew` : `ns`}-resize; ${[edge, across.start, across.end].map(pin_to).join(`; `)}`
        const keys = x ? [`ArrowLeft`, `ArrowRight`] : [`ArrowUp`, `ArrowDown`]
        const shifted = keys.map((key) => `Shift+${key}`)
        handle.tabIndex = 0
        handle.dataset.resizeEdge = edge
        handle.setAttribute(`aria-keyshortcuts`, [...keys, ...shifted, `Enter`].join(` `))
        handle.setAttribute(`role`, `separator`)
        handle.setAttribute(`aria-label`, msg.handle(edge))
        handle.setAttribute(`aria-orientation`, x ? `vertical` : `horizontal`)
        separators.push({ handle, axis: x ? `x` : `y` })
        handle.addEventListener(`keydown`, (event) => on_keydown(event, grab), { signal })
      }
      handle.style.cssText = css
      const start = (event: PointerEvent) => on_pointerdown(event, grab)
      handle.addEventListener(`pointerdown`, start, { signal })
      handle.addEventListener(`dblclick`, reset_size, { signal })
      return handle
    }

    const strips: Grab[] = [{ y: `top` }, { x: `left` }, { y: `bottom` }, { x: `right` }]
    // after the strips, so they paint over their overlap, which would otherwise resize one axis
    const corners = strips.flatMap(({ y }) =>
      y ? strips.flatMap(({ x }) => (x ? [{ x, y }] : [])) : [],
    )
    const handles = [...strips, ...corners]
      .filter(({ x, y }) => (!x || edges.includes(x)) && (!y || edges.includes(y)))
      .map(create_handle)

    // Handles stay detached until all setup reads (borders above, size and limits here) are
    // done, as each read after a DOM write forces a synchronous style and layout pass.
    // Absolute handles and `position: relative` don't change the size measured here.
    // Untracked: a limit function is resolved per gesture, and state it reads (a caller's cap)
    // would otherwise rebuild the handles, dropping a gesture when it changes mid-resize.
    untrack(() => sync_separator_values())
    const previous_position =
      computed.position === `static` ? node.style.position : undefined
    if (previous_position !== undefined) node.style.position = `relative`
    node.append(...handles)

    return () => {
      stop_pointer_follow?.()
      listeners.abort() // removal alone leaves a retained strip ref able to fire on_pointerdown
      for (const handle of handles) handle.remove()
      if (previous_position !== undefined) node.style.position = previous_position
    }
  }
