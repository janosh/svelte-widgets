<script lang="ts" generics="Item extends import('../types').Option">
  import { flushSync, untrack } from 'svelte'
  import { highlight_matches as highlight } from '../attachments/highlight-matches'
  import { is_composing } from '../attachments/shared'
  import { get_label, get_option_key } from '../utils'
  import type { OptionListProps } from '../types'
  import { merge_defaults, MULTI_SELECT_LABELS } from '../labels'
  import { create_option_loader } from './option-loader.svelte.ts'
  import {
    group_id,
    matches_query,
    next_option_index,
    option_disabled,
    option_matches,
    same_value_zero,
  } from './option-list'
  import { OptionView } from './option-view.svelte.ts'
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
  const loader = create_option_loader<Item>({
    config: () => load_options,
    query: () => query,
    open: () => true,
    element: () => view.list,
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
    const text = query // read once, not per option
    const local = options.filter((item) => matches_query(item, text, config))
    return loader.config ? local.concat(loader.options) : local
  })
  $effect.pre(() => {
    matching_options = matching
  })
  const view = new OptionView<Item>(`OptionList`, {
    matching: () => matching,
    grouping: () => ({ collapsed_groups, group_sort_order, ungrouped_position }),
    limits: () => ({ collapsible_groups, max_options }),
    key: () => key,
    base_id: () => base_id,
    virtual_list: () => virtual_list,
    config: () => ({
      options,
      load_options,
      sticky_group_headers,
      on_group_toggle,
      on_collapse_all,
      on_expand_all,
    }),
    active_index: () => active_index,
    write_collapsed: (groups) => (collapsed_groups = groups),
  })
  collapse_all_groups = view.collapse_all
  expand_all_groups = view.expand_all
  let previous_index: number | null = untrack(() => active_index)
  let previous_option: Item | null = null
  // a parent's bound $state proxies each written option anew, so rewrite only on a change
  // of the raw row (or of the bound value), else every write would rerun this effect
  let written_option: Item | null = null
  let previous_key: unknown
  let previous_options: Item[] | undefined
  $effect.pre(() => {
    const items = view.navigable
    const requested_option = active_option
    const parent_changed = requested_option !== previous_option
    const option_changed = requested_option !== null && parent_changed
    const target = option_changed ? requested_option : written_option
    if (
      target !== null &&
      active_index === previous_index &&
      (option_changed || items !== previous_options)
    ) {
      // An append or reorder can leave several rows with the same key. Prefer the
      // actual row and preserve its position across a refresh that replaces every item.
      const index = active_index ?? -1
      const current = items[index]
      let found = current === target ? index : items.indexOf(target)
      if (found === -1) {
        const active_key = option_changed ? key(target) : previous_key
        const matches = (item: Item) => same_value_zero(key(item), active_key)
        found =
          current !== undefined && matches(current) ? index : items.findIndex(matches)
      }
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
  $effect(() => {
    if (query && search_expands_collapsed_groups && collapsible_groups)
      untrack(view.expand_matching)
    if (auto_scroll) untrack(view.reveal_active)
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
        flushSync(view.expand_matching)
      active_index = next_option_index(
        view.navigable,
        active_index,
        event.key === `ArrowDown` ? 1 : -1,
      )
      active_option = active_index === null ? null : view.navigable[active_index]
      on_activate?.({ option: active_option, index: active_index })
      if (auto_scroll && active_index !== null) await view.scroll_to_active()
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
    aria-activedescendant={view.active_id}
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
    bind:this={view.list}
    bind:clientHeight={view.client_height}
    onscroll={(event) => {
      view.scroll_top = event.currentTarget.scrollTop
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
    <OptionRows {base_id} describe={msg.group} rows={view.rows} window={view.window}>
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
            style:height={view.row_height}
            style:box-sizing={view.row_height && `border-box`}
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
                onclick={() => view.toggle_group(row.group)}
                aria-label={msg.group(row.group)}
                title={row.collapsed ? msg.expand_group : msg.collapse_group}
              >
                {row.collapsed ? `▸` : `▾`}
              </button>{/if}
          </li>
        {:else}
          {@const disabled_option = disabled || option_disabled(row.option)}
          {@const is_active = view.is_active(row.flat_idx)}
          <li
            {...li_option_props}
            id="{base_id}-opt-{row.flat_idx}"
            role="option"
            aria-selected="false"
            aria-disabled={disabled_option || undefined}
            aria-describedby={group_id(base_id, row.group)}
            aria-posinset={row.flat_idx + 1}
            aria-setsize={view.navigable.length}
            class={[
              li_option_props.class,
              is_active && li_active_option_class,
              { active: is_active, disabled: disabled_option },
            ]}
            style:height={view.row_height}
            style:box-sizing={view.row_height && `border-box`}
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
