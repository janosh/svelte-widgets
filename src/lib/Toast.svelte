<script lang="ts">
  import { type Snippet, tick, untrack } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'
  import { hotkey } from './attachments/index.ts'
  import {
    deep_active_element,
    escape_layer,
    focus_within,
  } from './attachments/shared.ts'
  import { merge_defaults, TOAST_LABELS, type ToastLabels } from './labels.ts'
  import { toast as default_store } from './toast-queue.svelte.ts'
  import type { ToastItem, ToastPosition, ToastStore } from './toast-queue.svelte.ts'
  import { chain_handlers } from './utils.ts'

  // Priorities are widened to `string`: this renders whatever ladder its store was built
  // with and never ranks anything itself.
  let {
    store = default_store,
    position = `bottom-right`,
    dismissible = true,
    pause_on_hover = true,
    focus_hotkey = `alt+t`,
    assertive,
    labels,
    children,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, `children`> & {
    store?: ToastStore<string>
    position?: ToastPosition
    dismissible?: boolean
    // Hovering suspends the countdown. Focus always does, hover or not.
    pause_on_hover?: boolean
    // Jumps the keyboard to the toast's controls, which sit at the end of the DOM and can be
    // a long Tab away. `null` opts out.
    focus_hotkey?: string | string[] | null
    // Rendered into the assertive live region, interrupting whatever is being read.
    // Defaults to the store's sticky priorities, so urgency tracks what stays on screen.
    assertive?: readonly string[]
    labels?: Partial<ToastLabels>
    children?: Snippet<[ToastItem<string>]>
  } = $props()

  const msg = $derived(merge_defaults(TOAST_LABELS, labels))

  let stack: HTMLDivElement | null = $state(null)
  let [is_hovered, is_focused] = $state([false, false])

  const active_toast = $derived(store.active_toast)
  // Read off the store's own sticky set, not a copy of its rule: a toast held until
  // dismissed must interrupt, or it can sit there unread.
  const assertive_priorities = $derived(assertive ?? store.sticky_priorities)
  const is_assertive = $derived(
    active_toast !== null && assertive_priorities.includes(active_toast.priority),
  )

  // pause_on_hover is applied on top of the recorded pointer state, so flipping the prop over
  // an already-hovered stack takes effect without a fresh enter
  const should_pause = $derived((is_hovered && pause_on_hover) || is_focused)
  // Called straight from the handlers, not left to the effect below: an effect flushes a
  // microtask later, and a toast whose timer expires in between is already gone.
  const sync_pause = () => (should_pause ? store.pause() : store.resume())
  const set_hovered = (value: boolean) => {
    is_hovered = value
    sync_pause()
  }
  const set_focused = (value: boolean) => {
    is_focused = value
    sync_pause()
  }
  // Covers what the handlers cannot: a toast promoted under a stationary pointer fires no
  // enter event, and flipping pause_on_hover fires none at all.
  $effect(() => {
    void should_pause // pinned as a dependency, so a bare prop flip re-runs this too
    if (active_toast) untrack(sync_pause)
  })

  // Where the keyboard was before focus_hotkey pulled it in: removing the toast unmounts the
  // focused button, which would otherwise drop focus on <body>.
  let focus_origin: HTMLElement | null = null

  const focus_toast = () => {
    const first_button = stack?.querySelector(`button`)
    if (!first_button) return
    // a second press while already inside the toast must not overwrite the real origin
    if (!focus_within(stack)) {
      const previous = deep_active_element()
      focus_origin = previous instanceof HTMLElement ? previous : null
    }
    first_button.focus()
  }

  const restore_focus = async () => {
    const origin = focus_origin
    focus_origin = null
    await tick() // the toast that had focus is gone only after the DOM catches up
    // Only reclaim focus the toast still holds or dropped on <body>: once the user tabbed
    // elsewhere, yanking them back is worse than not restoring.
    const on_body = (document.activeElement ?? document.body) === document.body
    if (origin && (on_body || focus_within(stack))) origin.focus()
    // Removing the focused button fires no focusout, so re-derive the focus pause or the
    // promoted toast sits paused until the keyboard or pointer comes back.
    set_focused(focus_within(stack))
  }

  // The buttons restore focus themselves (dismissing can promote the next toast, leaving
  // `active_toast` non-null); this covers the clickless exits: deadline or queue clear.
  $effect(() => {
    if (!active_toast) void restore_focus()
  })

  const dismiss = (id: string) => {
    store.dismiss(id)
    void restore_focus()
  }
  const run_action = (id: string) => {
    store.run_action(id)
    void restore_focus()
  }

  // Bound only while a toast is up, so with none on screen Option+T still types `†`.
  // hotkey({ global }) leaves keys behind a foreign modal dialog alone.
  const bindings = $derived(
    active_toast && focus_hotkey?.length
      ? [{ keys: focus_hotkey, allow_in_inputs: true, handler: focus_toast }]
      : [],
  )
  // Scoped to focus inside the stack so a global Escape doesn't fight every dialog, and on
  // the Escape layer stack so an open pane or menu behind it can't take the key first.
  // Gated on `dismissible`, or Escape would be the one way to close an undismissable toast.
  const dismiss_on_escape = (event: KeyboardEvent) => {
    if (!active_toast || !dismissible) return false
    event.preventDefault()
    event.stopPropagation()
    dismiss(active_toast.id)
    return true
  }
</script>

{#snippet toast_card(item: ToastItem<string>)}
  {const count = $derived(store.pending.length)}
  <div class="toast" data-priority={item.priority}>
    {#if children}
      {@render children(item)}
    {:else}
      <span class="toast-message" style="min-width: 0">{item.message}</span>
    {/if}
    {#if count > 0}
      <!-- aria-atomic reads the whole card, so an aria-label here would splice the badge's
      wording into the message; the count is announced separately -->
      <span class="toast-pending" aria-hidden="true">+{count}</span>
      <span class="sr-only">{msg.pending(count)}</span>
    {/if}
    {#if item.action}
      <button class="toast-action" type="button" onclick={() => run_action(item.id)}>
        {item.action.label}
      </button>
    {/if}
    {#if dismissible}
      <button
        class="toast-dismiss"
        type="button"
        aria-label={msg.dismiss}
        title={msg.dismiss}
        onclick={() => dismiss(item.id)}>
        &times;
      </button>
    {/if}
  </div>
{/snippet}

<!-- Both regions stay mounted and empty: a live region inserted together with its content is
announced by only some screen readers, and swapping aria-live mid-flight is as unreliable -->
<div
  bind:this={stack}
  {...rest}
  class={[`toast-stack`, rest.class]}
  data-export-exclude
  data-position={position}
  onpointerenter={chain_handlers(() => set_hovered(true), rest.onpointerenter)}
  onpointerleave={chain_handlers(() => set_hovered(false), rest.onpointerleave)}
  onfocusin={chain_handlers(() => set_focused(true), rest.onfocusin)}
  onfocusout={chain_handlers(() => set_focused(false), rest.onfocusout)}
  {@attach hotkey({ bindings, global: true })}
  {@attach (node) => escape_layer(dismiss_on_escape, { while_focused: node })}>
  <div role="status" aria-live="polite" aria-atomic="true">
    {#if active_toast && !is_assertive}
      {#key active_toast.id}{@render toast_card(active_toast)}{/key}
    {/if}
  </div>
  <div role="alert" aria-live="assertive" aria-atomic="true">
    {#if active_toast && is_assertive}
      {#key active_toast.id}{@render toast_card(active_toast)}{/key}
    {/if}
  </div>
</div>

<style>
  .toast-stack {
    position: var(--toast-stack-position, fixed);
    z-index: var(--toast-z-index, 30);
    display: flex;
    flex-direction: column;
    gap: var(--toast-gap, 0.4em);
    max-width: var(--toast-max-width, min(90vw, 28rem));
    /* the stack spans the viewport edge even when empty, so it must not swallow presses */
    pointer-events: none;
    &[data-position^='top'] {
      top: var(--toast-inset, 1rem);
    }
    &[data-position^='bottom'] {
      bottom: var(--toast-inset, 1rem);
    }
    &[data-position$='left'] {
      left: var(--toast-inset, 1rem);
    }
    &[data-position$='right'] {
      right: var(--toast-inset, 1rem);
    }
    &[data-position$='center'] {
      left: 50%;
      transform: translateX(-50%);
    }
  }
  .toast {
    pointer-events: auto;
    display: flex;
    align-items: center;
    gap: var(--toast-item-gap, 0.6em);
    padding: var(--toast-padding, 6pt 8pt);
    border: var(--toast-border, 1px solid light-dark(lightgray, #555));
    border-radius: var(--toast-radius, 5pt);
    /* Accent stripe as a background layer inside the border, not in place of its left side:
       a neutral toast has no accent and must keep a full border */
    background:
      linear-gradient(var(--toast-accent, transparent) 0 0) left / 3px 100% no-repeat,
      var(--toast-bg, var(--sms-options-bg, light-dark(#fff, #2a2a2e)));
    color: var(--toast-color, inherit);
    box-shadow: var(--toast-shadow, 0 3px 12px rgba(0, 0, 0, 0.3));
    font-size: var(--toast-font-size, inherit);
    overflow-wrap: anywhere;
    button {
      flex: 0 0 auto;
      padding: var(--toast-button-padding, 2pt 5pt);
      border: none;
      border-radius: 3pt;
      background: var(--toast-button-bg, rgba(255, 255, 255, 0.15));
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    button:hover,
    button:focus-visible {
      background: var(--toast-button-hover-bg, rgba(255, 255, 255, 0.3));
    }
    .toast-pending {
      flex: 0 0 auto;
      margin-left: auto;
      opacity: 0.7;
      font-size: 0.85em;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
      border: 0;
    }
    .toast-dismiss {
      background: none;
      font-size: 1.2em;
      line-height: 1;
    }
    &[data-priority='success'] {
      --toast-accent: var(--toast-success-color, #4a8f67);
    }
    &[data-priority='warning'] {
      --toast-accent: var(--toast-warning-color, orange);
    }
    &[data-priority='error'] {
      --toast-accent: var(--toast-error-color, crimson);
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .toast {
      animation: toast-in 0.15s ease-out;
    }
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translateY(0.4em);
    }
  }
</style>
