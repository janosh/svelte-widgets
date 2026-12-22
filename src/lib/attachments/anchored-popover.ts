import type { TransitionConfig } from 'svelte/transition'
import { float } from './float.ts'
import {
  escape_layer,
  focus_within,
  is_active_element,
  is_primary_press,
} from './shared.ts'

// Each open anchored popover's silent close (hide without reporting it through on_close)
const silent_closers = new WeakMap<Element, () => void>()

// Shows a popover (`popover` attribute already set) and reports every close its owner didn't
// make; the returned teardown hides it unreported. Light dismiss names no cause, so the input
// before it does: an outside primary press or Escape, else `programmatic`.
// `close_on_secondary_press` also closes on presses native light dismiss ignores, as native
// context menus do.
export const show_popover = (
  node: HTMLElement,
  options: {
    source?: Element | null
    on_close: (via: `pointer` | `escape` | `programmatic`) => void
    close_on_secondary_press?: boolean
  },
): (() => void) => {
  const { source, on_close, close_on_secondary_press } = options
  // shown first, so a throw leaves no listeners behind; its `toggle` event is async
  node.showPopover(source instanceof HTMLElement ? { source } : undefined)
  let via: `pointer` | `escape` | null = null
  const listeners = new AbortController()
  const { signal } = listeners
  // aborted before teardown's hidePopover(), so that close goes unreported
  node.addEventListener(
    `toggle`,
    (event) => event.newState === `closed` && on_close(via ?? `programmatic`),
    { signal },
  )
  // a manual popover dismisses nothing itself: no cause to track, no Escape to claim
  if (node.popover === `auto`) {
    const on_press = (event: PointerEvent) => {
      const outside = !event.composedPath().includes(node) // target is retargeted to a host
      via = outside && is_primary_press(event) ? `pointer` : null
      if (outside && close_on_secondary_press && event.button !== 0) on_close(`pointer`)
    }
    // Only the Escape layer below records `escape` (innermost layer only, so not while a
    // nested popover holds the key); any other key, or an Escape it didn't take, clears it
    const on_key = (event: KeyboardEvent) => {
      if (event.key !== `Escape` || via !== `escape`) via = null
    }
    document.addEventListener(`pointerdown`, on_press, { capture: true, signal })
    document.addEventListener(`keydown`, on_key, { capture: true, signal })
    // claim Escape from outer layers (a host pane's capture listener would cancel it) without
    // canceling it: the browser's close watcher does the dismissing
    signal.addEventListener(
      `abort`,
      escape_layer(() => {
        if (!node.matches(`:popover-open`)) return false
        via = `escape`
        return true
      }),
    )
  }
  return () => {
    listeners.abort()
    if (node.matches(`:popover-open`)) node.hidePopover()
  }
}

export type AnchoredPopoverOptions = {
  anchor: HTMLButtonElement | null | undefined
  on_close: () => void
  placement?: `top` | `bottom` // preferred side; float flips when it doesn't fit
  align?: `start` | `center` | `end`
}

// Shows a dropdown as a native auto popover floated beside its trigger: the top layer escapes
// overflow clipping and stacking contexts, and the browser owns light dismiss. The trigger is
// the invoker (`popovertarget`), so pressing it toggles rather than dismissing and reopening.
// `on_close` reports every close from the synchronous `beforetoggle` (the async `toggle` comes
// a frame late, painting a closed menu in normal flow). Unmounting closes it silently. Pair it
// with `out:close_before_removal`.
export const anchored_popover =
  ({ anchor, on_close, placement = `bottom`, align = `end` }: AnchoredPopoverOptions) =>
  (node: HTMLElement): (() => void) | undefined => {
    if (!anchor) return undefined
    const handle_toggle = (event: ToggleEvent) => {
      if (event.newState === `closed`) on_close()
    }
    // Escape belongs to the open popover (the innermost Escape layer), before a host's own
    // Escape handling. Focus returns to the trigger before hiding: the browser's own restore
    // fires focusin mid-hide, where a tooltip's showPopover throws.
    const release_escape = escape_layer((event) => {
      if (!node.matches(`:popover-open`)) return false
      event.preventDefault()
      event.stopPropagation()
      if (focus_within(node)) anchor.focus()
      node.hidePopover()
      return true
    })
    // Teardown restores what this changes: a rerun that bails (the anchor gone) must leave the
    // node as it was, not a hidden popover
    const { pointerEvents, inset, margin } = node.style
    const before = {
      popover: node.popover,
      style: { pointerEvents, inset, margin },
      target: anchor.popoverTargetElement,
      action: anchor.popoverTargetAction,
    }
    node.popover = `auto`
    // The top layer doesn't escape inherited styles: a click-through host overlay would pass
    // `pointer-events: none` on to the menu. `inset` and `margin` undo the UA [popover] box,
    // which would center the menu over `float`'s top/left.
    Object.assign(node.style, { pointerEvents: `auto`, inset: `auto`, margin: `0` })
    anchor.popoverTargetElement = node
    // `show`: the click that just opened it (its native step runs after the caller's handler)
    // must not hide it again; closing on a trigger click is the caller's handler's job
    anchor.popoverTargetAction = `show`
    node.addEventListener(`beforetoggle`, handle_toggle)
    node.showPopover({ source: anchor })
    const stop_float = float({ anchor, placement, align, offset: 4, padding: 4 })(node)
    const close_silently = () => {
      node.removeEventListener(`beforetoggle`, handle_toggle)
      if (!node.matches(`:popover-open`)) return
      const focus_inside = focus_within(node)
      node.hidePopover()
      // With focus inside, hiding refocuses the trigger. Keep that for keyboard users; after a
      // mouse pick it would open the trigger's tooltip, so drop focus. Blur after hiding:
      // blurring first left the host's :hover stale.
      const refocused = focus_inside && is_active_element(anchor)
      if (refocused && !anchor.matches(`:focus-visible`)) anchor.blur()
    }
    silent_closers.set(node, close_silently)
    return () => {
      close_silently()
      silent_closers.delete(node)
      release_escape()
      stop_float?.()
      node.popover = before.popover
      Object.assign(node.style, before.style)
      anchor.popoverTargetElement = before.target
      anchor.popoverTargetAction = before.action
    }
  }

// Outro hiding an anchored popover before Svelte removes it. Svelte detaches DOM before
// attachment teardown, and Chromium leaves stale :hover on the host (hiding its hover-only
// chrome) when an open top-layer element is removed under the pointer. An outro
// runs before the removal, and with no duration the removal still happens synchronously.
export const close_before_removal = (node: Element): TransitionConfig => {
  silent_closers.get(node)?.()
  return {}
}
