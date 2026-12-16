<script lang="ts" generics="Item extends import('../types').Option">
  import { flushSync, tick, untrack } from 'svelte'
  import { highlight_matches as highlight } from '../attachments/highlight-matches'
  import { is_composing } from '../attachments/shared'
  import { get_label, get_option_key, has_group } from '../utils'
  import type { OptionListProps } from '../types'
  import { merge_defaults, MULTI_SELECT_LABELS } from '../labels'
  import { create_key_selector } from './key-selector.svelte.ts'
  import { create_option_loader } from './option-loader.svelte.ts'
  import {
    create_option_rows,
    group_id,
    group_names,
    group_options,
    matches_query,
    navigable_options,
    next_option_index,
    option_disabled,
    option_matches,
    option_row_mounted,
    option_window,
    reveal_option_row,
    validate_option_list_config,
  } from './option-list'
  import OptionRows from './OptionRows.svelte'

  let {
    options = [],
    active_index = $bindable(null),
    active_option = $bindable(null),
    matching_options = $bindable([]),
    search_text = $bindable(``),
    input = $bindable(null),
    load_error = $bindable(null),
    load_options,
    key = get_option_key,
    fuzzy = true,
    filter_func = (item, query) => option_matches(item, query, fuzzy),
    max_options,
    virtual_list = false,
    auto_scroll = true,
    auto_active_first_option = true,
    collapsed_groups = $bindable(new Set<string>()),
    collapsible_groups = false,
    group_sort_order = `none`,
    ungrouped_position = `first`,
    search_matches_groups = false,
    search_expands_collapsed_groups = false,
    keyboard_expands_collapsed_groups = false,
    sticky_group_headers = false,
    on_group_toggle,
    on_activate,
    on_search,
    collapse_all_groups = $bindable(),
    expand_all_groups = $bindable(),
    on_collapse_all,
    on_expand_all,
    class: class_name,
    placeholder = null,
    autocomplete = `off`,
    disabled = false,
    loading = false,
    labels,
    highlight_matches = true,
    input_props = {},
    inputmode,
    pattern,
    id,
    outer_div = $bindable(null),
    style,
    li_option_props = {},
    li_active_option_class,
    ul_options_props = {},
    li_group_header_props = {},
    option,
    children: option_children,
    group_header,
    onkeydown,
    oninput,
    onfocus,
    onblur,
    onclick,
    on_execute,
    ...rest
  }: OptionListProps<Item> & { on_execute: (item: Item) => void } = $props()

  const unique_id = $props.id()
  const msg = $derived(merge_defaults(MULTI_SELECT_LABELS, labels))
  const base_id = $derived(id ?? `options-${unique_id}`)
  const query = $derived(search_text.trim() ? search_text : ``)
  let list = $state<HTMLUListElement>()
  let scroll_top = $state(0)
  let client_height = $state(0)
  const loader = create_option_loader<Item>({
    config: () => load_options,
    query: () => query,
    open: () => true,
    element: () => list,
    search_text: () => search_text,
    matching_options: () => matching,
    on_search: () => on_search,
  })
  $effect(() => {
    load_error = loader.error
  })
  // internal readers use the raw derived: the bindable copy proxies every option read
  const matching = $derived.by((): Item[] => {
    const config = { filter_func, search_matches_groups, fuzzy }
    const local = options.filter((item) => matches_query(item, query, config))
    return loader.config ? local.concat(loader.options) : local
  })
  $effect.pre(() => {
    matching_options = matching
  })
  const groups = $derived(
    group_options(matching, {
      collapsed: collapsed_groups,
      sort: group_sort_order,
      ungrouped: ungrouped_position,
    }),
  )
  const visible_options = $derived(
    navigable_options(groups, collapsible_groups, max_options),
  )
  const build_rows = create_option_rows<Item>()
  const rows = $derived(build_rows(groups, key, collapsible_groups, max_options))
  const validate_config = (has_grouped_options = options.some(has_group)) =>
    validate_option_list_config({
      max_options,
      load_options,
      virtual_list,
      sticky_group_headers,
      has_grouped_options,
    })
  untrack(validate_config)
  $effect(() => validate_config(groups.some(({ group }) => group !== null)))
  const viewport = $derived(
    option_window(virtual_list, scroll_top, client_height, rows.length),
  )
  const row_height = $derived(viewport?.row_height)
  function reveal_active_row() {
    if (virtual_list)
      scroll_top = reveal_option_row(list, rows, active_index, viewport, scroll_top)
  }
  const is_active_idx = create_key_selector(() => active_index)
  // a virtual list unmounts rows scrolled out of its window: drop the active descendant
  // with them while active_index survives, so Enter still runs it
  const active_option_id = $derived(
    option_row_mounted(rows, active_index, viewport)
      ? `${base_id}-opt-${active_index}`
      : undefined,
  )
  let previous_index: number | null = untrack(() => active_index)
  let previous_option: Item | null = null
  // a parent's bound $state proxies each written option anew, so rewrite only on a change
  // of the raw row (or of the bound value), else every write would rerun this effect
  let written_option: Item | null = null
  let previous_key: unknown
  let previous_options: Item[] | undefined
  $effect.pre(() => {
    const items = visible_options
    const requested_option = active_option
    const parent_changed = requested_option !== previous_option
    const option_changed = requested_option !== null && parent_changed
    // previous_key is only set once a run has recorded previous_options
    const items_changed = items !== previous_options && previous_key !== undefined
    if (active_index === previous_index && (option_changed || items_changed)) {
      const active_key = option_changed ? key(requested_option) : previous_key
      const found = items.findIndex((item) => key(item) === active_key)
      active_index = found === -1 ? null : found
    }
    const current = active_index === null ? undefined : items[active_index]
    if (current === undefined || option_disabled(current))
      active_index = auto_active_first_option ? next_option_index(items, null, 1) : null
    const next_option = active_index === null ? null : items[active_index]
    if (parent_changed || next_option !== written_option) active_option = next_option
    written_option = next_option
    previous_option = active_option
    previous_index = active_index
    previous_key = active_option === null ? undefined : key(active_option)
    previous_options = items
  })
  function toggle_group(group: string) {
    const next = new Set(collapsed_groups)
    if (next.has(group)) next.delete(group)
    else next.add(group)
    collapsed_groups = next
    on_group_toggle?.({ group, collapsed: next.has(group) })
  }
  collapse_all_groups = () => {
    const names = group_names(groups)
    if (!names.length) return
    collapsed_groups = new Set(names)
    on_collapse_all?.({ groups: names })
  }
  expand_all_groups = () => {
    const names = [...collapsed_groups]
    if (!names.length) return
    collapsed_groups = new Set()
    on_expand_all?.({ groups: names })
  }
  const expand_matching_groups = () => group_names(groups, true).forEach(toggle_group)
  $effect(() => {
    if (query && search_expands_collapsed_groups && collapsible_groups)
      untrack(expand_matching_groups)
    if (auto_scroll) untrack(reveal_active_row)
  })
  async function handle_keydown(event: KeyboardEvent) {
    if (disabled || is_composing(event)) return
    if (event.key === `Enter`) {
      event.preventDefault()
      if (active_option !== null && !option_disabled(active_option))
        on_execute(active_option)
    } else if (event.key === `ArrowDown` || event.key === `ArrowUp`) {
      event.preventDefault()
      // flush synchronously so the active-index remap settles before stepping and
      // before the forwarded onkeydown runs, same as when no group needs expanding
      if (keyboard_expands_collapsed_groups && collapsible_groups)
        flushSync(expand_matching_groups)
      active_index = next_option_index(
        visible_options,
        active_index,
        event.key === `ArrowDown` ? 1 : -1,
      )
      active_option = active_index === null ? null : visible_options[active_index]
      on_activate?.({ option: active_option, index: active_index })
      if (!auto_scroll || active_index === null) return
      reveal_active_row()
      await tick()
      list?.querySelector(`.active`)?.scrollIntoView({ block: `nearest` })
    }
  }
</script>

<div {...rest} class={[`option-list`, class_name]} bind:this={outer_div} {style}>
  <input
    bind:this={input}
    bind:value={search_text}
    {...input_props}
    {autocomplete}
    {disabled}
    {inputmode}
    {pattern}
    {id}
    placeholder={typeof placeholder === `object` ? placeholder?.text : placeholder}
    role="combobox"
    aria-haspopup="listbox"
    aria-expanded="true"
    aria-controls="{base_id}-listbox"
    aria-activedescendant={active_option_id}
    aria-busy={loading || loader.pending}
    onkeydown={(event) => {
      void handle_keydown(event) // internal logic first, then the forwarded handler
      onkeydown?.(
        event as KeyboardEvent & { currentTarget: EventTarget & HTMLDivElement },
      )
    }}
    {oninput}
    {onfocus}
    {onblur}
    {onclick}
  />
  <!-- named like the combobox, which callers name through input_props -->
  <ul
    aria-labelledby={input_props[`aria-labelledby`]}
    aria-label={input_props[`aria-labelledby`] ? undefined : input_props[`aria-label`]}
    {...ul_options_props}
    class={[`options`, ul_options_props.class]}
    id="{base_id}-listbox"
    role="listbox"
    bind:this={list}
    bind:clientHeight={client_height}
    onscroll={(event) => {
      scroll_top = event.currentTarget.scrollTop
      loader.on_scroll(event)
    }}
    {@attach highlight({
      query,
      disabled: !highlight_matches,
      fuzzy,
      css_class: `sms-search-matches`,
      scroll_to_match: false,
    })}
  >
    <OptionRows {base_id} describe={msg.group} {rows} window={viewport}>
      {#snippet children(row)}
        {#if row.kind === `header`}
          <li
            {...li_group_header_props}
            class={[
              `group-header`,
              li_group_header_props.class,
              { sticky: sticky_group_headers },
            ]}
            role="presentation"
            style:height={row_height}
            style:box-sizing={row_height && `border-box`}
          >
            <span hidden id={group_id(base_id, row.group)}>{msg.group(row.group)}</span>
            <span>
              {#if group_header}{@render group_header({
                  group: row.group,
                  options: row.options,
                  collapsed: row.collapsed,
                })}{:else}{row.group}{/if}
            </span>
            {#if collapsible_groups}<button
                type="button"
                aria-expanded={!row.collapsed}
                onclick={() => toggle_group(row.group)}
                aria-label={msg.group(row.group)}
                title={row.collapsed ? msg.expand_group : msg.collapse_group}
              >
                {row.collapsed ? `▸` : `▾`}
              </button>{/if}
          </li>
        {:else}
          {@const disabled_option = disabled || option_disabled(row.option)}
          <!-- per-key, so an arrow key re-runs only the two rows it moves between -->
          {@const is_active = is_active_idx(row.flat_idx)}
          <li
            {...li_option_props}
            id="{base_id}-opt-{row.flat_idx}"
            role="option"
            aria-selected="false"
            aria-disabled={disabled_option || undefined}
            aria-describedby={group_id(base_id, row.group)}
            aria-posinset={row.flat_idx + 1}
            aria-setsize={visible_options.length}
            class={[
              li_option_props.class,
              is_active && li_active_option_class,
              { active: is_active, disabled: disabled_option },
            ]}
            style:height={row_height}
            style:box-sizing={row_height && `border-box`}
            title={disabled_option ? msg.option_disabled : li_option_props.title}
            onmousemove={() => {
              if (!disabled_option) active_index = row.flat_idx
            }}
            onclick={() => {
              if (!disabled_option) on_execute(row.option)
            }}
            onkeydown={(event) => {
              if (!disabled_option && [`Enter`, ` `].includes(event.key)) {
                event.preventDefault()
                on_execute(row.option)
              }
            }}
          >
            {#if option}{@render option({
                option: row.option,
                idx: row.flat_idx,
                selected: false,
                active: is_active,
                disabled: disabled_option,
              })}
            {:else if option_children}{@render option_children({
                option: row.option,
                idx: row.flat_idx,
                type: `option`,
              })}
            {:else}{get_label(row.option)}{/if}
          </li>
        {/if}
      {/snippet}
    </OptionRows>
    {#if !matching.length && !loading && !loader.pending && !loader.error && msg.no_matches}<li
        class="user-msg"
        role="option"
        aria-selected="false"
      >
        {msg.no_matches}
      </li>{/if}
    {#if loading || loader.loading}<li role="status">{msg.loading_more}</li>{/if}
  </ul>
  {#if loader.error}<div class="load-error">
      <span role="alert">{msg.loading_failed}</span><button
        type="button"
        onclick={() => {
          input?.focus()
          void loader.load(!loader.options.length)
        }}
      >
        {msg.retry}
      </button>
    </div>{/if}
</div>

<style>
  .option-list {
    width: var(--sms-width, 100%);
    background: var(--sms-bg, Canvas);
    color: CanvasText;
    border-radius: 6px;
  }
  input {
    box-sizing: border-box;
    width: 100%;
    border: none;
    border-radius: inherit;
    padding: 0.6em;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    overflow: auto;
    max-height: var(--sms-options-max-height, 40vh);
    background: var(--sms-options-bg, Canvas);
  }
  li {
    padding: 0.35em 0.6em;
    cursor: pointer;
  }
  li.active {
    background: var(
      --sms-li-active-bg,
      color-mix(in srgb, currentColor 12%, transparent)
    );
  }
  li.disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  li.group-header {
    font-size: 0.85em;
    font-weight: bold;
    display: flex;
    justify-content: space-between;
  }
  li.sticky {
    position: sticky;
    top: 0;
    background: var(--sms-options-bg, Canvas);
  }
  .load-error {
    display: flex;
    gap: 1em;
    padding: 0.5em;
  }
</style>
