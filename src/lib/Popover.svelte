<script lang="ts">
  import type { PopoverCloseVia, PopoverOpenVia, PopoverTriggerProps } from './types.ts'
  import type { Snippet } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'
  import type { DismissConfig, FloatOptions } from './attachments/index.ts'
  import { click_outside, float, focus_trap } from './attachments/index.ts'
  import { show_popover } from './attachments/anchored-popover.ts'
  import { focusable, shrink_to_text } from './attachments/shared.ts'
  import { SURFACE_STYLE, sync_arrow_styles } from './internal/surface.ts'
  import { track_open } from './internal/open-state.svelte.ts'
  import { chain_handlers } from './utils.ts'

  type PopupRole = `alertdialog` | `dialog` | `menu` | `listbox` | `tree` | `grid`
  type TriggerMode = `click` | `hover` | `focus`
  const unique_id = $props.id()

  let {
    open = $bindable(false),
    placement = `bottom`,
    align = `center`,
    flip,
    shift,
    boundary,
    cross_axis_offset,
    offset = 8,
    padding = 8,
    match_width = false,
    fit_text = false,
    show_arrow = true,
    strategy = `fixed`,
    escape = true,
    dismiss_on = `release`,
    trap_focus = true,
    open_delay_ms = 0,
    close_delay_ms,
    surface = $bindable(null),
    trigger,
    trigger_mode = `click`,
    children,
    on_open,
    on_close,
    id,
    role = `dialog`,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, `children` | `role`> &
    Omit<FloatOptions, `anchor` | `disabled` | `on_position`> & {
      open?: boolean
      // narrow the surface to its longest line of wrapped text, tooltip-like (match_width wins)
      fit_text?: boolean
      // point an arrow at the trigger. It sticks out of the surface, which therefore can't scroll
      show_arrow?: boolean
      escape?: boolean
      dismiss_on?: DismissConfig[`dismiss_on`] // see dismiss_on_outside_press
      trap_focus?: boolean
      open_delay_ms?: number
      close_delay_ms?: number
      surface?: HTMLDivElement | null
      role?: PopupRole
      // Snippets stay owned by their declaring component; Popover invokes them in that scope
      // and retains neither past teardown.
      trigger?: Snippet<[PopoverTriggerProps]>
      trigger_mode?: TriggerMode
      children: Snippet
      on_open?: (detail: { via: PopoverOpenVia }) => void
      on_close?: (detail: { via: PopoverCloseVia }) => void
    } = $props()

  const surface_id = $derived(id ?? unique_id)
  const native_dismiss = $derived(escape && dismiss_on === `release`)
  const click_mode = $derived(trigger_mode === `click`)
  const hover_mode = $derived(trigger_mode === `hover`)
  let arrow = $state<HTMLDivElement | null>(null)
  let trigger_wrapper = $state<HTMLSpanElement | null>(null)
  // The `display: contents` wrapper has no box; measuring it would pin every popover to the
  // viewport corner, so anchor to what the snippet rendered.
  const anchor = $derived(trigger_wrapper?.firstElementChild ?? trigger_wrapper)
  let open_timeout: ReturnType<typeof setTimeout> | undefined
  let close_timeout: ReturnType<typeof setTimeout> | undefined
  let [pointer_inside, focus_inside] = [false, false]
  let focus_open_blocked = false
  let trigger_focus = $state<HTMLElement | SVGElement | null>(null)
  let next_trigger_focus: HTMLElement | SVGElement | null = null

  const clear_close_timeout = () => clearTimeout(close_timeout)
  // Open and close are tracked separately: a pointer leaving while focus stays inside
  // cancels only the pending close, leaving a pending open to still fire.
  const clear_timeouts = () => {
    clearTimeout(open_timeout)
    clear_close_timeout()
  }

  const change_open = track_open<PopoverOpenVia, PopoverCloseVia>(
    () => open,
    (value) => (open = value),
    () => on_open,
    () => on_close,
  )
  const close = (via: PopoverCloseVia) => {
    clear_timeouts()
    change_open(false, via)
  }

  // Reset stale interaction state on every close and block focus restoration from
  // immediately reopening a hover/focus popover.
  let was_open = false
  let trap_was_enabled = false
  $effect.pre(() => {
    if (!was_open && open) {
      trigger_focus = next_trigger_focus
      next_trigger_focus = null
    }
    if (was_open && !open) {
      focus_open_blocked =
        focus_inside && trap_was_enabled && Boolean(trigger_focus?.isConnected)
      focus_inside = false
      pointer_inside = false
    }
    was_open = open
    trap_was_enabled = trap_focus
  })

  const open_after_delay = (target: EventTarget | null) => {
    clear_timeouts()
    if (open) return
    const scheduled_mode = trigger_mode
    open_timeout = setTimeout(() => {
      if (trigger_mode === scheduled_mode) {
        next_trigger_focus = focusable(target)
        change_open(true, `trigger`)
      }
    }, open_delay_ms)
  }
  const close_after_delay = () => {
    clear_timeouts()
    if (!open) return
    const scheduled_mode = trigger_mode
    // only hover/focus handlers schedule closes, hence their 150 ms default
    close_timeout = setTimeout(() => {
      if (trigger_mode === scheduled_mode) close(`trigger`)
    }, close_delay_ms ?? 150)
  }
  const contains_interaction_target = (target: EventTarget | null) =>
    target instanceof Node &&
    Boolean(trigger_wrapper?.contains(target) || surface?.contains(target))
  const close_if_interaction_ended = () => {
    if (focus_inside || (hover_mode && pointer_inside)) clear_close_timeout()
    else close_after_delay()
  }
  const enter_pointer = (event: MouseEvent) => {
    pointer_inside = true
    open_after_delay(event.currentTarget)
  }
  const leave_pointer = (event: MouseEvent) => {
    pointer_inside = contains_interaction_target(event.relatedTarget)
    close_if_interaction_ended()
  }
  const enter_focus = (event: FocusEvent) => {
    focus_inside = true
    if (!focus_open_blocked) open_after_delay(event.currentTarget)
  }
  const leave_focus = (event: FocusEvent) => {
    focus_inside = contains_interaction_target(event.relatedTarget)
    if (!focus_inside) focus_open_blocked = false
    close_if_interaction_ended()
  }
  // Cancel a delayed timer left by an earlier trigger mode.
  const toggle_from_click = (event: MouseEvent) => {
    if (open) return close(`trigger`)
    clear_timeouts()
    next_trigger_focus = focusable(event.currentTarget)
    change_open(true, `trigger`)
  }

  const trigger_props: PopoverTriggerProps = $derived.by(() => {
    const aria = {
      'aria-expanded': open,
      'aria-haspopup': role === `alertdialog` ? `dialog` : role,
      'aria-controls': open ? surface_id : undefined,
    }
    // click_outside already treats the trigger as inside, so this can toggle directly.
    if (click_mode) return { ...aria, onclick: toggle_from_click }
    const on_focus = { ...aria, onfocusin: enter_focus, onfocusout: leave_focus }
    if (trigger_mode === `focus`) return on_focus
    // Hover also opens on focus so the same content remains keyboard-reachable.
    return { ...on_focus, onmouseenter: enter_pointer, onmouseleave: leave_pointer }
  })

  // Returning the function clears pending timers on teardown.
  $effect(() => clear_timeouts)
</script>

<span bind:this={trigger_wrapper} style="display: contents">
  {@render trigger?.(trigger_props)}
</span>

{#if open}
  <div
    bind:this={surface}
    {...rest}
    style="{SURFACE_STYLE}{rest.style ?? ``}"
    id={surface_id}
    popover={native_dismiss ? `auto` : `manual`}
    {role}
    aria-label={rest[`aria-label`] ?? (rest[`aria-labelledby`] ? undefined : `Popover`)}
    class={[`popover`, { arrowed: show_arrow }, rest.class]}
    {@attach (node) => show_popover(node, { source: anchor, on_close: close })}
    {@attach fit_text && shrink_to_text}
    {@attach float({
      anchor,
      placement,
      align,
      offset,
      padding,
      match_width,
      strategy,
      flip,
      shift,
      boundary,
      cross_axis_offset,
      on_position: (...placed) => {
        if (surface && arrow) sync_arrow_styles(surface, arrow, ...placed)
      },
    })}
    {@attach 
      native_dismiss
        ? null
        : click_outside({
            inside: [trigger_wrapper],
            escape,
            dismiss_on,
            callback: (_node, _config, { via }) => close(via),
          })
    }
    {@attach focus_trap({
      disabled: !trap_focus,
      // Hover/focus opening must not steal focus.
      initial: click_mode ? undefined : false,
      // Return focus to the exact trigger that opened this instance; `false` for one the
      // surface removed. Opened from outside, leave the default (focus before opening).
      restore: trigger_focus?.isConnected === false ? false : trigger_focus || undefined,
    })}
    onmouseenter={chain_handlers(hover_mode ? enter_pointer : null, rest.onmouseenter)}
    onmouseleave={chain_handlers(hover_mode ? leave_pointer : null, rest.onmouseleave)}
    onfocusin={chain_handlers(click_mode ? null : enter_focus, rest.onfocusin)}
    onfocusout={chain_handlers(click_mode ? null : leave_focus, rest.onfocusout)}>
    {@render children()}
    {#if show_arrow}<div bind:this={arrow} class="popover-arrow"></div>{/if}
  </div>
{/if}

<style>
  .popover {
    inset: auto;
    margin: 0;
    z-index: var(--popover-z-index, 10);
    max-width: var(--popover-max-width, min(90vw, 30rem));
  }
  .popover:where(.arrowed) {
    overflow: visible; /* popovers scroll by default, which would clip the arrow */
  }
  .popover-arrow {
    position: absolute; /* from the start, else fit_text takes it for a full-width line */
  }
</style>
