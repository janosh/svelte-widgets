<script lang="ts" generics="Action extends CmdAction = CmdAction">
  import { untrack } from 'svelte'
  import type { HTMLDialogAttributes } from 'svelte/elements'
  import { fade } from 'svelte/transition'
  import { is_active_element } from './attachments/shared.ts'
  import { show_modal, track_backdrop_dismiss } from './dialog.ts'
  import OptionList from './internal/OptionList.svelte'
  import { create_recent_list } from './browser/index.ts'
  import { validate_cmd_actions } from './internal/command.ts'
  import { track_open } from './internal/open-state.svelte.ts'
  import type {
    CmdAction,
    CmdEntry,
    CmdPage,
    CommandMenuCloseVia,
    CommandMenuOpenVia,
    LoadOptionsParams,
    OptionListProps,
  } from './types.ts'
  import type { Hotkey } from './shortcuts.ts'
  import { create_cmd_action_filter, format_cmd_metadata } from './match.ts'
  import {
    COMMAND_MENU_LABELS,
    merge_defaults,
    type CommandMenuLabels,
  } from './labels.ts'
  import { chain_handlers, clamp_integer, get_label } from './utils.ts'
  import { format_shortcut, run_hotkeys } from './shortcuts.ts'

  type DialogEvent = Parameters<NonNullable<HTMLDialogAttributes[`oncancel`]>>[0]
  type EntryArgs = Parameters<NonNullable<OptionListProps<CmdEntry<Action>>[`option`]>>[0]

  let {
    actions,
    active_index: active_idx = $bindable(null),
    active_option = $bindable(null),
    triggers = [`k`],
    close_keys = [`Escape`],
    backdrop_dim = true,
    backdrop_blur = false,
    fade_duration_ms = 200,
    open = $bindable(false),
    dialog = $bindable(null),
    input = $bindable(null),
    outer_div = $bindable(null),
    load_error = $bindable(null),
    collapsed_groups = $bindable(new Set<string>()),
    collapse_all_groups = $bindable(),
    expand_all_groups = $bindable(),
    filter_func,
    fuzzy = true,
    input_props,
    labels,
    matching_options: matching_actions = $bindable([]),
    on_execute,
    on_open,
    on_close,
    onkeydown,
    option: option_snippet,
    search_text = $bindable(``),
    dialog_props,
    global_shortcuts = true,
    recent_actions_key = null,
    max_recent = 20,
    ...rest
  }: Omit<
    OptionListProps<CmdEntry<Action>>,
    | `auto_active_first_option`
    | `children`
    | `disabled`
    | `key`
    | `labels`
    | `options`
    | `placeholder`
  > & {
    // Leaves run their `action`. An entry with a `children` array instead opens a nested
    // page. Backspace on an empty query goes back a page, the breadcrumb jumps to any level,
    // Escape closes the whole menu.
    actions: CmdEntry<Action>[]
    // Called after a menu selection or global shortcut invokes a leaf action.
    on_execute?: (detail: { action: Action }) => unknown
    // Each real change of `open` reports once, never on mount.
    on_open?: (detail: { via: CommandMenuOpenVia }) => void
    on_close?: (detail: { via: CommandMenuCloseVia }) => void
    triggers?: string[]
    close_keys?: string[]
    backdrop_dim?: boolean
    backdrop_blur?: boolean
    fade_duration_ms?: number
    open?: boolean
    dialog?: HTMLDialogElement | null
    // i18n overrides, shallow-merged over COMMAND_MENU_LABELS (see labels.ts): the dialog and
    // input names, placeholder and no-match row, plus the option list's MultiSelect entries
    labels?: Partial<CommandMenuLabels>
    dialog_props?: HTMLDialogAttributes
    // run action.shortcut hotkeys globally while the menu is closed (default: true). A page's
    // shortcut opens the menu on that page. Neither these nor the triggers fire while a modal
    // dialog outside the menu is open, so a CommandMenu mounted inside another modal stays
    // inert while that modal is open.
    global_shortcuts?: boolean
    // localStorage key persisting recently triggered actions, which then rank first
    // (most recent on top); null disables
    recent_actions_key?: string | null
    max_recent?: number // cap on persisted recent actions (default: 20)
  } = $props()

  const msg = $derived(merge_defaults(COMMAND_MENU_LABELS, labels))
  const action_filter = $derived(
    filter_func ?? create_cmd_action_filter(search_text, fuzzy),
  )

  // === Recent actions (most-recently-used ranking) ===
  let recent_action_ids = $state<string[]>([])

  const recent_actions = $derived(
    recent_actions_key
      ? create_recent_list<string>({
          storage_key: recent_actions_key,
          max_items: clamp_integer(max_recent, 0, Infinity, 20),
          key_of: (action_id) => action_id,
          is_valid: (value): value is string => typeof value === `string`,
        })
      : null,
  )
  // CmdAction takes arbitrary extra keys, so a `children` field on a leaf is user data; the
  // required `action` callback is what a leaf has and a page lacks
  const is_page = (entry: CmdEntry<Action>): entry is CmdPage<Action> =>
    !(`action` in entry)
  // Every entry with the pages leading to it
  const walk = (
    entries: readonly CmdEntry<Action>[],
    path: CmdPage<Action>[] = [],
  ): { entry: CmdEntry<Action>; path: CmdPage<Action>[] }[] =>
    entries.flatMap((entry) => {
      if (!is_page(entry)) return [{ entry, path }]
      if (!Array.isArray(entry.children))
        throw new TypeError(
          `Command entry '${entry.id}' needs an \`action\` function or a \`children\` array`,
        )
      return [{ entry, path }, ...walk(entry.children, [...path, entry])]
    })
  const walked = $derived(walk(actions))
  const static_ids = $derived(validate_cmd_actions(walked.map(({ entry }) => entry)))
  // Reject invalid initial props during SSR, before client effects can run.
  untrack(() => static_ids)
  // Includes dynamically loaded options and appended pages.
  $effect(() => {
    void static_ids
    validate_cmd_actions(matching_actions)
  })
  // Validate remote batches before the option loader merges and proxies the static matches.
  const remote_fetch = $derived(
    typeof rest.load_options === `function`
      ? rest.load_options
      : rest.load_options?.fetch,
  )
  const checked_fetch = $derived.by(() => {
    const fetch = remote_fetch
    if (!fetch) return undefined
    let loaded_ids = new Set<string>()
    return async (params: LoadOptionsParams) => {
      const result = await fetch(params)
      if (params.signal?.aborted) return result
      const appended = Boolean(params.offset) && !result.replace
      loaded_ids = validate_cmd_actions(
        walk(result.options).map(({ entry }) => entry),
        appended ? new Set(loaded_ids) : new Set(),
        static_ids,
      )
      remote_entries = appended ? [...remote_entries, ...result.options] : result.options
      return result
    }
  })
  const load_options = $derived(
    checked_fetch && {
      ...(typeof rest.load_options === `object` ? rest.load_options : {}),
      fetch: checked_fetch,
    },
  )

  // load persisted recents (client-only since $effect doesn't run during SSR)
  $effect(() => {
    if (recent_actions) recent_action_ids = recent_actions.load()
  })

  // === Nested pages ===
  // Root entries a page id can resolve against: the static actions and the latest remote
  // batch (no refetch runs while a page is open, so a remote page stays resolvable on it)
  let remote_entries = $state.raw<CmdEntry<Action>[]>([])
  // Pages are held by id and resolved against the live entries, so a replaced `actions` prop
  // updates an open page and its breadcrumb, and a page that disappeared (or stopped being
  // a page) drops the stack to its last surviving ancestor for good
  let page_ids = $state.raw<string[]>([])
  const page_stack = $derived.by(() => {
    const stack: CmdPage<Action>[] = []
    let entries: readonly CmdEntry<Action>[] = [...actions, ...remote_entries]
    for (const id of page_ids) {
      const page = entries.find((entry) => entry.id === id)
      if (!page || !is_page(page)) break
      stack.push(page)
      entries = page.children
    }
    return stack
  })
  // forget the unresolved tail, else a page that came back would reopen
  $effect.pre(() => {
    if (page_stack.length < page_ids.length)
      page_ids = page_ids.slice(0, page_stack.length)
  })
  const current_page = $derived(page_stack.at(-1))
  // refocuses the input: an activated breadcrumb unmounts and would drop focus to <body>
  const go_to = (stack: CmdPage<Action>[]) => {
    page_ids = stack.map(({ id }) => id)
    search_text = ``
    input?.focus()
  }

  // recently triggered actions first (most recent on top), rest keep original order
  const shown_entries = $derived.by(() => {
    const entries = current_page?.children ?? actions
    if (!recent_actions || recent_action_ids.length === 0) return entries
    const rank = new Map(recent_action_ids.map((id, idx) => [id, idx]))
    return entries.toSorted(
      (left, right) =>
        (rank.get(left.id) ?? recent_action_ids.length) -
        (rank.get(right.id) ?? recent_action_ids.length),
    )
  })

  // Dynamic actions may contain metadata not present in the static action list.
  const has_action_meta = $derived(
    (!current_page && Boolean(rest.load_options)) ||
      shown_entries.some(
        (entry) => entry.shortcut || entry.description || entry.badge || entry.metadata,
      ),
  )
  // `$effect.pre` closes before `{#if open}` unmounts so native `onclose` still fires.
  $effect.pre(() => {
    if (!open && dialog?.open) dialog.close()
  })
  $effect(() => {
    if (!open) return
    if (dialog && !dialog.open) show_modal(dialog)
    if (input && !is_active_element(input)) input.focus()
  })

  const change_open = track_open<CommandMenuOpenVia, CommandMenuCloseVia>(
    () => open,
    (value) => (open = value),
    () => on_open,
    () => on_close,
  )

  function close_menu(via: CommandMenuCloseVia) {
    change_open(false, via)
    active_idx = null
    active_option = null
    search_text = ``
    page_ids = []
  }

  // The native dialog closes on its own for Escape and light dismiss; the last input names
  // which, so its close event reports the right cause.
  let native_close_via: CommandMenuCloseVia | null = null

  // A queued close must not shut a menu reopened since (remounted, or reshown mid-fade)
  function handle_dialog_close(event: Event) {
    const via = native_close_via ?? `programmatic`
    native_close_via = null
    if (open && (event.currentTarget !== dialog || dialog?.open)) return
    close_menu(via)
  }

  // Cmd and Ctrl both open the menu on every platform, so `mod` is too narrow here
  const open_shortcuts = $derived(
    triggers.flatMap((key) => [`meta+${key}`, `ctrl+${key}`]),
  )
  const effective_closedby = $derived(
    dialog_props?.closedby ?? (close_keys.includes(`Escape`) ? `any` : `none`),
  )
  const close_hotkeys = $derived(
    close_keys.filter((key) => key !== `Escape` || effective_closedby !== `none`),
  )
  const toggle_bindings = $derived<Hotkey[]>([
    {
      keys: open_shortcuts,
      handler: () => change_open(true, `shortcut`),
      disabled: open,
    },
    // Escape has to work while the search input has focus, hence allow_in_inputs
    {
      keys: close_hotkeys,
      handler: (event) => close_menu(event.key === `Escape` ? `escape` : `shortcut`),
      disabled: !open,
      allow_in_inputs: true,
    },
  ])
  // Backdrop clicks close by default even when Escape doesn't (native closedby `none`)
  const backdrop_closes = $derived((dialog_props?.closedby ?? `any`) === `any`)
  // Backspace on an empty query goes back a page; held down, it stops at the current one
  const input_bindings = $derived<Hotkey[]>([
    ...toggle_bindings,
    {
      keys: `Backspace`,
      handler: (event) => {
        if (!event.repeat) go_to(page_stack.slice(0, -1))
      },
      disabled: !page_stack.length || search_text !== ``,
      allow_in_inputs: true,
    },
  ])
  // Bare action shortcuts stay inert while the menu is up: the keyboard belongs to the
  // search input then. Nothing under a disabled page fires.
  const key_bindings = $derived.by(() => {
    if (open || !global_shortcuts) return toggle_bindings
    const bindings = [...toggle_bindings]
    for (const { entry, path } of walked) {
      if (!entry.shortcut || entry.disabled || path.some((page) => page.disabled))
        continue
      const handler = is_page(entry)
        ? () => {
            go_to([...path, entry])
            change_open(true, `shortcut`)
          }
        : () => execute_action(entry)
      bindings.push({ keys: entry.shortcut, handler })
    }
    return bindings
  })

  function handle_dialog_cancel(event: DialogEvent) {
    if (effective_closedby === `none`) event.preventDefault()
    dialog_props?.oncancel?.(event)
  }

  // browsers with `closedby` support have already light-dismissed an `any` dialog
  const backdrop = track_backdrop_dismiss(
    () => dialog,
    () => {
      if (backdrop_closes && dialog?.open) close_menu(`pointer`)
    },
  )

  function handle_window_keydown(event: KeyboardEvent) {
    if (open) native_close_via = event.key === `Escape` ? `escape` : null
    // a close key still lands after another handler already called preventDefault
    if (event.defaultPrevented && !(open && close_keys.includes(event.key))) return
    // the dialog is only mounted while open, so a closed menu yields to any open modal
    run_hotkeys(event, key_bindings, { modal_owner: dialog ?? document.body })
  }

  // A page opens instead of running; recents and on_execute track leaves only
  function execute_action(entry: CmdEntry<Action>) {
    if (entry.disabled) return
    if (is_page(entry)) return go_to([...page_stack, entry])
    if (recent_actions)
      recent_action_ids = recent_actions.remember(entry.id, recent_action_ids)
    if (open) close_menu(`select`)
    entry.action(entry.label)
    on_execute?.({ action: entry })
  }
</script>

<svelte:window onkeydown={handle_window_keydown} />

{#snippet action_item({ option }: { option: CmdEntry<Action> })}
  {const metadata = $derived(format_cmd_metadata(option.metadata))}
  <span class="cmd-action">
    <span class="cmd-label">
      {option.label}
      {#if option.description}
        <small class="cmd-description">{option.description}</small>
      {/if}
    </span>
    {#if metadata || option.badge || option.shortcut}
      <span class="cmd-meta">
        {#if metadata}<small class="cmd-metadata">{metadata}</small>{/if}
        {#if option.badge}<span class="cmd-badge">{option.badge}</span>{/if}
        {#if option.shortcut}
          <span class="cmd-shortcut" aria-hidden="true">
            {#each format_shortcut(option.shortcut) as part, idx (idx)}
              <kbd>{part}</kbd>
            {/each}
          </span>
        {/if}
      </span>
    {/if}
  </span>
{/snippet}

<!-- every row goes through here, so pages get their chevron and screen-reader cue with a
caller's option snippet too -->
{#snippet entry_item(args: EntryArgs)}
  {#snippet content()}
    {#if option_snippet}
      {@render option_snippet(args)}
    {:else if has_action_meta}
      {@render action_item(args)}
    {:else}
      {get_label(args.option)}
    {/if}
  {/snippet}
  {#if is_page(args.option)}
    <span class="cmd-page">
      {@render content()}
      <span class="sr-only">{msg.opens_page}</span>
    </span>
  {:else}
    {@render content()}
  {/if}
{/snippet}

{#if open}
  <dialog
    bind:this={dialog}
    transition:fade={{ duration: fade_duration_ms }}
    aria-label={msg.menu}
    {...dialog_props}
    data-backdrop-dim={backdrop_dim || undefined}
    data-backdrop-blur={backdrop_blur || undefined}
    closedby={effective_closedby}
    onclose={chain_handlers(handle_dialog_close, dialog_props?.onclose)}
    oncancel={handle_dialog_cancel}
    onpointerdown={chain_handlers((event: PointerEvent) => {
      backdrop.onpointerdown(event)
      native_close_via = backdrop.press_started ? `pointer` : null
    }, dialog_props?.onpointerdown)}
    onpointercancel={chain_handlers(
      backdrop.onpointercancel,
      dialog_props?.onpointercancel,
    )}
    onclick={chain_handlers(backdrop.onclick, dialog_props?.onclick)}>
    {#if page_stack.length}
      <nav aria-label={msg.pages}>
        <ol class="cmd-pages">
          <li><button type="button" onclick={() => go_to([])}>{msg.root}</button></li>
          {#each page_stack as page, idx (page.id)}
            <li>
              {#if idx < page_stack.length - 1}
                <button type="button" onclick={() => go_to(page_stack.slice(0, idx + 1))}>
                  {page.label}
                </button>
              {:else}
                <span aria-current="page">{page.label}</span>
              {/if}
            </li>
          {/each}
        </ol>
      </nav>
    {/if}
    <OptionList
      {...rest}
      options={shown_entries}
      load_options={current_page ? undefined : load_options}
      bind:active_index={active_idx}
      bind:active_option
      auto_active_first_option
      bind:input
      bind:outer_div
      bind:load_error
      bind:collapsed_groups
      bind:collapse_all_groups
      bind:expand_all_groups
      bind:matching_options={matching_actions}
      bind:search_text
      filter_func={action_filter}
      {fuzzy}
      input_props={{ 'aria-label': msg.search, ...input_props }}
      labels={msg}
      placeholder={msg.search_placeholder}
      key={({ id }) => id}
      on_execute={execute_action}
      onkeydown={chain_handlers((event) => run_hotkeys(event, input_bindings), onkeydown)}
      option={entry_item}
      --sms-bg="var(--sms-options-bg)"
      --sms-width="var(--cmd-width, min(38rem, 90vw))" />
  </dialog>
{/if}

<style>
  .cmd-action {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1em;
    min-width: 0;
  }
  .cmd-description {
    display: block;
    opacity: 0.6;
    font-size: var(--cmd-description-font-size, 0.75em);
  }
  .cmd-meta {
    display: flex;
    min-width: 0;
    flex-shrink: 0;
    align-items: center;
    gap: 0.5em;
  }
  .cmd-metadata {
    max-width: var(--cmd-metadata-max-width, 14em);
    overflow: hidden;
    opacity: 0.6;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cmd-badge {
    padding: 0.05em 0.4em;
    border-radius: 999px;
    background: var(--cmd-badge-bg, color-mix(in srgb, currentColor 10%, transparent));
    opacity: 0.7;
    font-size: var(--cmd-badge-font-size, 0.7em);
  }
  .cmd-page {
    display: flex;
    align-items: center;
    gap: 0.5em;
  }
  .cmd-page::after {
    content: var(--cmd-page-arrow, '›') / '';
    margin-inline-start: auto;
    opacity: 0.6;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .cmd-pages {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3em;
    margin: 0 0 4pt;
    padding: 2pt 6pt;
    border-radius: 4pt;
    background: var(--sms-options-bg, Canvas);
    list-style: none;
    font-size: 0.8em;
    li:not(:first-child)::before {
      content: var(--cmd-crumb-separator, '›') / '';
      margin-inline-end: 0.3em;
      opacity: 0.6;
    }
    button {
      padding: 0;
      border: none;
      background: none;
      color: inherit;
      font: inherit;
      text-decoration: underline;
      cursor: pointer;
    }
  }
  .cmd-shortcut {
    flex-shrink: 0;
    display: flex;
    gap: 2pt;
  }
  .cmd-shortcut kbd {
    background: var(
      --cmd-kbd-bg,
      light-dark(rgba(0, 0, 0, 0.08), rgba(255, 255, 255, 0.15))
    );
    border-radius: 3pt;
    padding: 0 4pt;
    font-size: var(--cmd-kbd-font-size, 0.8em);
    line-height: 1.5;
  }
  :where(dialog) {
    position: fixed;
    top: 30%;
    left: 0;
    right: 0;
    bottom: auto;
    margin: 0 auto;
    border: none;
    padding: var(--cmd-dialog-padding, 6pt);
    background-color: transparent;
    display: flex;
    flex-direction: column;
    /* Let command results/popovers escape the dialog; default clipping hides suggestions. */
    overflow: visible;
    color: light-dark(#222, #eee);
    z-index: var(--cmd-menu-z-index, 10);
    font-size: 2.4ex;
  }
  :where(dialog)::backdrop {
    background: transparent;
    backdrop-filter: none;
  }
  :where(dialog)[data-backdrop-dim]::backdrop {
    background: var(--cmd-dialog-backdrop, rgba(0, 0, 0, 0.42));
  }
  :where(dialog)[data-backdrop-blur]::backdrop {
    backdrop-filter: var(--cmd-dialog-backdrop-filter, blur(2px));
  }
</style>
