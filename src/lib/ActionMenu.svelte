<script lang="ts" generics="Action extends CmdAction = CmdAction">
  import { onDestroy, untrack, type Snippet } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'
  import { click_outside, type DismissConfig, float } from './attachments/index.ts'
  import type {
    ActionMenuCloseVia,
    ActionMenuOpenVia,
    ActionMenuTriggerProps,
    CmdAction,
    CmdSection,
  } from './types.ts'
  import { show_popover } from './attachments/anchored-popover.ts'
  import { deep_active_element, focus_within, focusable } from './attachments/shared.ts'
  import { ACTION_MENU_LABELS, merge_defaults, type ActionMenuLabels } from './labels.ts'
  import { validate_cmd_actions } from './internal/command.ts'
  import { track_open } from './internal/open-state.svelte.ts'
  import { chain_handlers } from './utils.ts'
  import { format_shortcut, step_focus } from './shortcuts.ts'
  import type { Placement } from './position.ts'

  type ContextMode = {
    // Where the menu is open, as viewport coordinates. null while closed.
    at?: { x: number; y: number } | null
    // Region the right-click applies to. Omit and the whole document qualifies.
    children?: Snippet
    // What picks up the opening right-click: the region when `children` is given, the
    // document otherwise. `none` installs no handler, for a consumer that sets `at`.
    trigger?: `body` | `region` | `none`
    open?: never
    placement?: never
    align?: never
    offset?: never
    match_width?: never
  }
  type DropdownMode = {
    trigger: Snippet<[ActionMenuTriggerProps]>
    open?: boolean
    placement?: Placement | `auto`
    align?: `center` | `start` | `end`
    offset?: number
    match_width?: boolean
    at?: never
    children?: never
  }
  type Props = HTMLAttributes<HTMLMenuElement> & {
    actions: readonly (Action | CmdSection<Action>)[]
    disabled?: boolean
    // Native light-dismiss by default; press dismissal, escape/enabled false, or extra
    // inside regions switch to the custom dismissal path.
    dismiss?: DismissConfig
    item?: Snippet<[{ action: Action; section?: CmdSection<Action>; checked?: boolean }]>
    // i18n overrides, shallow-merged over ACTION_MENU_LABELS (see labels.ts)
    labels?: Partial<ActionMenuLabels>
    on_execute?: (detail: { action: Action; section?: CmdSection<Action> }) => unknown
    // Each real change of the open state (`open`, or `at` in context mode) reports once,
    // never on mount.
    on_open?: (detail: { via: ActionMenuOpenVia }) => void
    on_close?: (detail: { via: ActionMenuCloseVia }) => void
    padding?: number
    strategy?: `fixed` | `absolute`
  } & (ContextMode | DropdownMode)

  const unique_id = $props.id()
  let {
    actions,
    at = $bindable(null),
    children,
    disabled = false,
    dismiss,
    item,
    labels,
    on_execute,
    on_open,
    on_close,
    open = $bindable(false),
    placement = `bottom`,
    align = `start`,
    offset = 4,
    padding = 8,
    match_width = false,
    strategy = `fixed`,
    trigger,
    ...rest
  }: Props = $props()

  const msg = $derived(merge_defaults(ACTION_MENU_LABELS, labels))
  const menu_id = $derived(rest.id ?? `action-menu-${unique_id}`)
  const trigger_snippet = $derived(typeof trigger === `function` ? trigger : undefined)
  const context_trigger = $derived.by(() => {
    if (typeof trigger === `function`) return undefined
    const mode = trigger ?? (children ? `region` : `body`)
    if (mode === `region` && !children)
      throw new Error(`ActionMenu: trigger="region" requires children`)
    return mode
  })
  let trigger_wrapper = $state<HTMLSpanElement | null>(null)
  const trigger_element = $derived(trigger_wrapper?.firstElementChild ?? trigger_wrapper)
  const native_dismiss = $derived(
    !dismiss?.disabled &&
      dismiss?.escape !== false &&
      (dismiss?.dismiss_on ?? `release`) === `release` &&
      !dismiss?.inside?.some(Boolean) &&
      !dismiss?.scope,
  )
  let focus_origin: HTMLElement | SVGElement | null = null
  let context_open_timeout: ReturnType<typeof setTimeout> | undefined

  // A right-click is a zero-size anchor; dropdown mode uses the rendered trigger element.
  const anchor = $derived.by(() => {
    if (trigger_snippet) return open ? trigger_element : null
    return at && { top: at.y, bottom: at.y, left: at.x, right: at.x }
  })

  // CmdAction takes arbitrary extra keys, so a `title`/`actions` pair is no proof of a
  // section; its required `action` callback is what one entry has and the other lacks.
  const is_section = (entry: Action | CmdSection<Action>): entry is CmdSection<Action> =>
    !(`action` in entry)
  const flat_actions = $derived(
    actions.flatMap((entry) => (is_section(entry) ? entry.actions : [entry])),
  )
  // Validate during SSR and on updates, including while the menu is closed.
  untrack(() => validate_cmd_actions(flat_actions))
  $effect(() => {
    validate_cmd_actions(flat_actions)
  })
  // Empty sections are headings over nothing, dropped once anything else has content; a menu
  // of only empty sections stays externally controllable.
  const all_empty = $derived(flat_actions.length === 0)
  const inert = $derived(disabled || all_empty)
  const remember_focus_origin = (target: unknown) => {
    focus_origin ??= focusable(target)
  }
  const restore_focus = (closing_menu: HTMLMenuElement) => {
    if (document.activeElement === document.body || focus_within(closing_menu))
      focus_origin?.focus()
    focus_origin = null
  }
  // where a context-mode open places the menu, read by the setter below
  let next_at: { x: number; y: number } | null = null
  const change_open = track_open<ActionMenuOpenVia, ActionMenuCloseVia>(
    () => (trigger_snippet ? open : Boolean(at)),
    (value) => {
      if (trigger_snippet) open = value
      else at = value ? next_at : null
    },
    () => on_open,
    () => on_close,
  )
  const close = (via: ActionMenuCloseVia) => change_open(false, via)
  // disabling an open menu closes it, so its items can't run while the trigger is disabled
  $effect(() => {
    if (disabled && (open || at)) untrack(() => close(`programmatic`))
  })
  const trigger_props = $derived<ActionMenuTriggerProps>({
    onclick: (event) => {
      if (!open && inert) return
      if (!open) remember_focus_origin(event.currentTarget)
      change_open(!open, `trigger`)
    },
    'aria-controls': open ? menu_id : undefined,
    'aria-expanded': open,
    'aria-haspopup': `menu`,
    'aria-disabled': inert || undefined,
  })

  function open_at(event: MouseEvent) {
    if (inert) return
    event.preventDefault() // replace the browser's own menu
    const point = { x: event.clientX, y: event.clientY }
    clearTimeout(context_open_timeout)
    // Chromium fires contextmenu before pointerup, which would light-dismiss an auto popover
    // opened synchronously from the same gesture.
    context_open_timeout = setTimeout(() => {
      if (inert) return
      next_at = point
      if (at) at = point // a right-click on an open menu only moves it
      else change_open(true, `contextmenu`)
    }, 0)
  }

  onDestroy(() => clearTimeout(context_open_timeout))

  function run(action: Action, section?: CmdSection<Action>) {
    close(`select`)
    action.action(action.label)
    on_execute?.({ action, section })
  }

  const enabled_items = (parent: ParentNode) => [
    ...parent.querySelectorAll<HTMLButtonElement>(`[role^=menuitem]:not(:disabled)`),
  ]
  const show_menu = (node: HTMLMenuElement) => {
    remember_focus_origin(deep_active_element())
    const hide = show_popover(node, {
      source: trigger_element,
      on_close: close,
      close_on_secondary_press: true,
    })
    enabled_items(node)[0]?.focus()
    return () => {
      hide()
      restore_focus(node)
    }
  }

  // Arrows wrap enabled items; Tab closes and resumes page order.
  function handle_menu_keys(event: KeyboardEvent) {
    if (!(event.currentTarget instanceof HTMLMenuElement)) return
    if (event.key === `Tab`) {
      restore_focus(event.currentTarget)
      close(`tab`)
      return
    }
    step_focus(event, enabled_items(event.currentTarget))
  }
</script>

<svelte:body oncontextmenu={context_trigger === `body` ? open_at : undefined} />

{#if trigger_snippet}
  <span bind:this={trigger_wrapper} style="display: contents">
    {@render trigger_snippet(trigger_props)}
  </span>
{:else if children}
  {const region_click = $derived(context_trigger === `region` ? open_at : undefined)}
  <!-- svelte-ignore a11y_no_static_element_interactions -- the menu itself carries the semantics; this is only the region a right-click applies to -->
  <div oncontextmenu={region_click} style="display: contents">{@render children()}</div>
{/if}

{#if anchor}
  <menu
    role="menu"
    tabindex="-1"
    {...rest}
    id={menu_id}
    popover={native_dismiss ? `auto` : `manual`}
    aria-label={rest[`aria-label`] ?? (rest[`aria-labelledby`] ? undefined : msg.menu)}
    class={[`action-menu`, rest.class]}
    onkeydown={chain_handlers(handle_menu_keys, rest.onkeydown)}
    {@attach show_menu}
    {@attach float({
      anchor,
      placement: trigger_snippet ? placement : `bottom`,
      align: trigger_snippet ? align : `start`,
      offset: trigger_snippet ? offset : 0,
      padding,
      match_width: trigger_snippet && match_width,
      strategy,
    })}
    {@attach 
      native_dismiss
        ? null
        : click_outside({
            escape: true,
            ...dismiss,
            inside: trigger_snippet
              ? [...(dismiss?.inside ?? []), trigger_wrapper]
              : dismiss?.inside,
            callback: (_node, _config, { via }) => close(via),
          })
    }>
    {#each actions as entry (is_section(entry) ? entry : entry.id)}
      {#if is_section(entry)}
        {#if entry.actions.length || all_empty}
          <!-- role="group" names the run of items without taking them out of the menu;
          the title is hidden from AT because aria-label already announces it -->
          <li role="group" aria-label={entry.title}>
            <span class="section-title" aria-hidden="true">{entry.title}</span>
            {#each entry.actions as action (action.id)}
              {@render menu_item(action, entry)}
            {/each}
          </li>
        {/if}
      {:else}
        <li role="none">{@render menu_item(entry)}</li>
      {/if}
    {/each}
  </menu>
{/if}

{#snippet menu_item(action: Action, section?: CmdSection<Action>)}
  <!-- Undefined leaves the item a plain menuitem; a boolean makes it a radio. -->
  {const checked = $derived(
    section?.selected === undefined ? undefined : section.selected === action.id,
  )}
  <button
    type="button"
    role={checked === undefined ? `menuitem` : `menuitemradio`}
    aria-checked={checked}
    disabled={action.disabled}
    tabindex="-1"
    title={action.description}
    onclick={() => run(action, section)}>
    {#if item}
      {@render item({ action, section, checked })}
    {:else}
      {action.label}
      {#if action.shortcut}
        <span aria-hidden="true">
          {#each format_shortcut(action.shortcut) as part, idx (idx)}
            <kbd>{part}</kbd>
          {/each}
        </span>
      {/if}
    {/if}
  </button>
{/snippet}

<style>
  .action-menu {
    inset: auto;
    z-index: var(--action-menu-z-index, 20);
    margin: 0;
    padding: var(--action-menu-padding, 2pt);
    /* else rows inherit the page line-height: on a 16px/1.6 body each item is 33px tall
       before its own padding */
    line-height: var(--action-menu-line-height, 1.35);
    font-size: var(--action-menu-font-size, 0.75rem);
    text-align: left; /* else headings and items inherit a centered host card's alignment */
    list-style: none;
    min-width: var(--action-menu-min-width, 10rem);
    background: var(--action-menu-bg, var(--sms-options-bg, light-dark(#fff, #2a2a2e)));
    border: var(
      --action-menu-border,
      1px solid var(--border-color, light-dark(lightgray, #555))
    );
    border-radius: var(--action-menu-radius, 5pt);
    box-shadow: var(--action-menu-shadow, 0 3px 12px rgba(0, 0, 0, 0.3));
    button {
      display: flex;
      align-items: center;
      gap: 0.5em;
      width: 100%;
      padding: var(--action-menu-item-padding, 2pt 6pt);
      background: none;
      border: none;
      border-radius: var(--action-menu-item-radius, 3pt);
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    @media (pointer: coarse) {
      button {
        min-height: 24px;
      }
    }
    button:hover:not(:disabled),
    button:focus-visible {
      background: var(
        --action-menu-item-hover-bg,
        light-dark(rgba(0, 0, 0, 0.07), rgba(255, 255, 255, 0.15))
      );
    }
    button:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    button[aria-checked='true'] {
      /* the surface is light-dark, so a bare white overlay is invisible in light mode */
      background: var(
        --action-menu-item-checked-bg,
        light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.08))
      );
      font-weight: 600;
    }
    button > span[aria-hidden] {
      margin-left: auto; /* shortcut hugs the right edge */
      padding-left: 1em;
    }
    kbd {
      /* a bare `monospace` family resolves `em` against the browser's monospace default
         (13px, not 16px), shrinking symbol keys like ⌘ ⇧ ⌥ past legibility */
      font-family: inherit;
      font-size: 0.9em;
      opacity: 0.85;
    }
    li[role='group'] + li[role='group'] {
      margin-top: 3pt;
      border-top: var(
        --action-menu-section-border,
        1px solid var(--border-color, light-dark(lightgray, #555))
      );
      padding-top: 3pt;
    }
    .section-title {
      display: block;
      padding: var(--action-menu-item-padding, 2pt 6pt);
      font-size: 0.8em;
      letter-spacing: 0.05em;
      font-weight: 600; /* headings outweigh the items they group */
      opacity: 0.75;
      text-transform: uppercase;
    }
  }
</style>
