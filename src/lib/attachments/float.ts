import type { Attachment } from 'svelte/attachments'
import type { AnchorRect, PositionOptions, PositionResult } from '../position.ts'
import { compute_position } from '../position.ts'
import { css_px, observe_resize } from './shared.ts'

export type { AnchorRect } from '../position.ts'

// Only absolute surfaces need the owning window's scroll offsets.
export function apply_position(
  node: HTMLElement,
  { top, left, placement }: PositionResult,
  view: Window | null,
) {
  node.style.left = `${left + (view?.scrollX ?? 0)}px`
  node.style.top = `${top + (view?.scrollY ?? 0)}px`
  node.dataset.placement = placement
}

// Coalesces position updates from scroll, resize and observed size changes; the caller
// does the initial update.
export const auto_update_position = (
  anchor: Element | null,
  floating: Element,
  update: () => void,
): (() => void) => {
  const view = floating.ownerDocument.defaultView ?? globalThis
  let frame_id: number | undefined
  const schedule_update = () => {
    if (frame_id !== undefined) return
    frame_id = view.requestAnimationFrame(() => {
      frame_id = undefined
      update()
    })
  }

  const listeners = new AbortController()
  // capture: a scroll in any ancestor moves the anchor, and scroll does not bubble
  const options = { capture: true, signal: listeners.signal }
  for (const type of [`scroll`, `resize`]) {
    view.addEventListener(type, schedule_update, options)
    view.visualViewport?.addEventListener(type, schedule_update, options)
  }
  const unobserve = observe_resize(
    anchor ? [floating, anchor] : [floating],
    schedule_update,
  )

  return () => {
    listeners.abort()
    unobserve()
    if (frame_id !== undefined) view.cancelAnimationFrame(frame_id)
  }
}

export interface FloatOptions extends PositionOptions {
  // a rect covers anchors with no markup: a context menu's pointer position, a text
  // selection, a canvas cell
  anchor?: Element | AnchorRect | null
  disabled?: boolean
  // `fixed` needs no scroll bookkeeping but an ancestor transform clips it; `absolute`
  // survives that, paying page scroll on every update
  strategy?: `fixed` | `absolute`
  match_width?: boolean // use the anchor's exact border-box width, for dropdowns
  // after every placement, e.g. to point an arrow at the anchor
  on_position?: (
    position: PositionResult,
    anchor_rect: AnchorRect,
    size: { width: number; height: number },
  ) => void
}

// Parks an element next to an anchor and keeps it there while the page moves. Geometry
// comes from compute_position, so tooltip, portalled dropdown and this flip and shift alike.
// Margins count as part of the floating box, since inline top/left place its margin edge.
export const float =
  (options: FloatOptions = {}) =>
  (node: Element): (() => void) | undefined => {
    const {
      anchor,
      disabled = false,
      strategy = `fixed`,
      match_width = false,
      on_position,
      ...position_options
    } = options
    if (disabled || !anchor || !(node instanceof HTMLElement)) return undefined

    const anchor_element = anchor instanceof Element ? anchor : null
    // every inline value `update` may write, so a node outliving the attachment (a
    // persistent surface toggled by `disabled`) is handed back as it arrived
    const original_styles = {
      position: node.style.position,
      left: node.style.left,
      top: node.style.top,
      ...(match_width && {
        boxSizing: node.style.boxSizing,
        minWidth: node.style.minWidth,
        width: node.style.width,
      }),
    }
    const original_placement = node.dataset.placement
    const scroll_view = strategy === `absolute` ? node.ownerDocument.defaultView : null
    const update = () => {
      // out of flow before measuring: in flow it is a sibling pushing the very anchor it
      // measures, landing half its height off
      node.style.position = strategy
      const anchor_rect =
        anchor instanceof Element ? anchor.getBoundingClientRect() : anchor
      if (match_width) {
        const width = `${anchor_rect.right - anchor_rect.left}px`
        node.style.boxSizing = `border-box`
        node.style.minWidth = width
        node.style.width = width
      }
      const { width, height } = node.getBoundingClientRect()
      const { marginTop, marginRight, marginBottom, marginLeft } = getComputedStyle(node)
      const position = compute_position(
        anchor_rect,
        {
          width: width + css_px(marginLeft) + css_px(marginRight),
          height: height + css_px(marginTop) + css_px(marginBottom),
        },
        position_options,
      )
      apply_position(node, position, scroll_view)
      on_position?.(position, anchor_rect, { width, height })
    }

    update()
    const stop_auto_update = auto_update_position(anchor_element, node, update)
    return () => {
      stop_auto_update()
      Object.assign(node.style, original_styles)
      if (original_placement === undefined) delete node.dataset.placement
      else node.dataset.placement = original_placement
    }
  }

// Move into `target`; a comment anchor preserves the original position for teardown.
// Use to escape clipping/transformed ancestors or place controls in a host toolbar.
// Pair with `float` for positioning.
export const portal =
  (target: Element | null | undefined): Attachment =>
  (node: Element): (() => void) | undefined => {
    if (!target || target === node.parentNode) return undefined
    const anchor = node.ownerDocument.createComment(`portal`)
    node.before(anchor)
    target.append(node)
    return () => {
      // Svelte removes a destroyed block's nodes before running teardown, so a node no
      // longer in the target must not be put back: its home is still live markup.
      if (node.parentNode !== target) anchor.remove()
      // Restore at a surviving anchor, otherwise remove the orphaned node.
      else if (anchor.parentNode) anchor.replaceWith(node)
      else node.remove()
    }
  }
