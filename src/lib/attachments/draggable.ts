import type { Attachment } from 'svelte/attachments'
import { clamp } from '../utils.ts'
import type { AnchorRect } from './float.ts'
import {
  claimed_pointer_events,
  css_px,
  follow_pointer,
  is_primary_press,
} from './shared.ts'

export interface DraggableOptions {
  handle_selector?: string
  axis?: `x` | `y` | `both`
  bounds?: `parent` | Element | AnchorRect
  disabled?: boolean
  on_drag_start?: (event: PointerEvent) => void
  on_drag?: (event: PointerEvent) => void
  on_drag_end?: (event: PointerEvent) => void
}

const AXES = {
  x: {
    start: `left`,
    end: `right`,
    client: `clientX`,
    offset: `offsetLeft`,
    margin: `marginLeft`,
  },
  y: {
    start: `top`,
    end: `bottom`,
    client: `clientY`,
    offset: `offsetTop`,
    margin: `marginTop`,
  },
} as const

export const draggable =
  (options: DraggableOptions = {}): Attachment =>
  (node: Element): (() => void) | undefined => {
    const { handle_selector, axis = `both`, bounds } = options
    if (options.disabled || !(node instanceof HTMLElement)) return undefined

    const drag_handle = handle_selector
      ? node.querySelector<HTMLElement>(handle_selector)
      : node
    if (!drag_handle) {
      console.warn(`Draggable: handle not found with selector "${handle_selector}"`)
      return undefined
    }

    const axes = axis === `both` ? [AXES.x, AXES.y] : [AXES[axis]]
    let dragging = false
    let stop_pointer_follow: (() => void) | undefined

    const on_pointerdown = (event: PointerEvent) => {
      // `dragging` bars a second primary pointer mid-drag (mouse while a touch is down),
      // which would strand the first follower's listeners past cleanup
      if (dragging || !is_primary_press(event) || claimed_pointer_events.has(event))
        return

      dragging = true
      // A fixed node is placed in viewport coordinates (what its rect reports), an absolute
      // one against its offset parent. A relative or promoted-static node is already in
      // flow, where offsetLeft would double its position, so continue from its insets.
      const styles = getComputedStyle(node)
      const { position } = styles
      const rect = node.getBoundingClientRect()
      // Rect and offsetLeft report the border edge, but left/top place the margin edge, so
      // an out-of-flow node with margins would jump by them on the first press
      const origin_along = ({ start, offset, margin }: (typeof axes)[number]) =>
        position === `fixed`
          ? rect[start] - css_px(styles[margin])
          : position === `absolute`
            ? node[offset] - css_px(styles[margin])
            : css_px(styles[start])
      const moves = axes.map((along) => ({
        ...along,
        origin: origin_along(along),
        press: event[along.client],
        // pointer delta range keeping the node inside `bounds`
        min: -Infinity,
        max: Infinity,
      }))
      if (position === `static`) node.style.position = `relative`
      for (const { start, end, origin } of moves) {
        node.style[start] = `${origin}px`
        node.style[end] = `auto` // prevent conflict with the start inset
      }

      const boundary = bounds === `parent` ? node.parentElement : bounds
      const bounds_rect =
        boundary instanceof Element ? boundary.getBoundingClientRect() : boundary
      // A box-less Element (not an explicit zero-sized rect) cannot contain anything.
      const box_less =
        boundary instanceof Element &&
        bounds_rect?.left === bounds_rect?.right &&
        bounds_rect?.top === bounds_rect?.bottom
      if (bounds_rect && !box_less) {
        // after normalizing inset styles, which can move a node positioned from its right
        // or bottom edge
        const node_rect = node.getBoundingClientRect()
        for (const move of moves) {
          const { start, end } = move
          move.min = bounds_rect[start] - node_rect[start]
          move.max = Math.max(move.min, bounds_rect[end] - node_rect[end])
        }
      }
      drag_handle.style.cursor = `grabbing`

      const on_pointermove = (move_event: PointerEvent) => {
        for (const { start, client, origin, press, min, max } of moves)
          node.style[start] = `${origin + clamp(move_event[client] - press, min, max)}px`
        options.on_drag?.(move_event)
      }
      options.on_drag_start?.(event)
      stop_pointer_follow = follow_pointer(
        drag_handle,
        event.pointerId,
        on_pointermove,
        on_pointerup,
      )
    }

    const on_pointerup = (event: PointerEvent) => {
      dragging = false
      event.stopPropagation()
      drag_handle.style.cursor = `grab`
      stop_pointer_follow?.()
      options.on_drag_end?.(event)
    }

    // restore consumer inline styles on teardown rather than blanking them
    const { cursor, touchAction } = drag_handle.style
    drag_handle.addEventListener(`pointerdown`, on_pointerdown)
    drag_handle.style.cursor = `grab`
    drag_handle.style.touchAction = `none` // else the browser pans and the drag never moves

    return () => {
      stop_pointer_follow?.()
      drag_handle.removeEventListener(`pointerdown`, on_pointerdown)
      Object.assign(drag_handle.style, { cursor, touchAction })
    }
  }
