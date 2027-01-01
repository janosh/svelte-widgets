<script lang="ts" generics="Option extends import('./types.ts').Option">
  // === Imports ===
  import OptionRows from './internal/OptionRows.svelte'
  import {
    create_render_keys,
    type OptionGroupRow,
    group_id,
    is_integer_at_least,
    next_option_index,
    option_disabled as is_disabled,
    option_matches,
    reject_config,
    pointer_moved,
    same_value_zero,
    unique_enabled_index,
  } from './internal/option-list.ts'
  import { OptionView } from './internal/option-view.svelte.ts'
  import { create_key_selector } from './internal/key-selector.svelte.ts'
  import { track_open } from './internal/open-state.svelte.ts'
  import { tick, untrack } from 'svelte'
  import { flip } from 'svelte/animate'
  import { prefersReducedMotion } from 'svelte/motion'
  import {
    click_outside,
    float,
    highlight_matches as attach_highlight_matches,
    portal,
  } from './attachments/index.ts'
  import {
    deep_active_element,
    escape_layer,
    fallback_name,
    focus_within,
    focusable,
    is_active_element,
    is_composing,
  } from './attachments/shared.ts'
  import { create_wiggle } from './attachments/wiggle.ts'
  import Spinner from './Spinner.svelte'
  import Icon from './Icon.svelte'
  import LiveMessage from './LiveMessage.svelte'
  import { ChevronDown, ChevronExpand, ChevronRight, Close, Ban } from './icons.ts'
  import { merge_defaults, MULTI_SELECT_LABELS } from './labels.ts'
  import type {
    MultiSelectCloseVia,
    MultiSelectOpenVia,
    MultiSelectProps,
    SelectAllScope,
  } from './types.ts'
  import { run_hotkeys } from './shortcuts.ts'
  import {
    chain_handlers,
    get_label,
    get_option_key,
    get_style,
    is_object,
  } from './utils.ts'

  // === Props ===
  let {
    active_index = $bindable(null),
    active_option = $bindable(null),
    auto_active_first_option = false,
    create_option_msg = `Create this option...`,
    allow_user_options = false,
    autocomplete = `off`,
    auto_scroll = true,
    breakpoint = 800,
    disabled = false,
    duplicates = false,
    keep_selected_in_dropdown = false,
    key = (opt) => get_option_key(opt),
    filter_func = (opt, search_text) => option_matches(opt, search_text, fuzzy),
    fuzzy = true,
    close_dropdown_on_select = false,
    form_input = $bindable(null),
    form_serialize = (selected) => JSON.stringify(selected),
    highlight_matches = true,
    id = null,
    input = $bindable(null),
    input_props = {},
    inputmode = null,
    invalid = $bindable(false),
    labels,
    li_option_props = {},
    li_active_option_class,
    li_selected_props = {},
    li_user_msg_props = {},
    li_active_user_msg_class,
    loading = false,
    matching_options = $bindable([]),
    max_options,
    virtual_list = false,
    mode = `multiple`,
    max_select: selection_limit = null,
    max_select_msg = (current, max) => (mode === `multiple` ? `${current}/${max}` : ``),
    max_select_msg_props = {},
    max_visible_chips = null,
    name = null,
    open = $bindable(false),
    dismiss_on = `press`,
    options = $bindable([]),
    outer_div = $bindable(null),
    pattern = null,
    placeholder = null,
    min_select = null,
    required = false,
    reset_filter_on_add = true,
    parse_paste,
    search_text = $bindable(``),
    value = $bindable(mode === `single` ? null : []),
    sort_selected = false,
    selected_options_draggable = !sort_selected,
    selected_display = `chips`,
    style = null,
    ul_options_props = {},
    ul_selected_props = {},
    expand_icon,
    expand_icon_position = `left`,
    selected_item,
    children,
    remove_icon,
    before_input,
    after_input,
    spinner,
    disabled_icon,
    option,
    user_msg,
    onbeforeinput,
    onblur,
    ondrop,
    onfocus,
    oninput,
    onkeydown,
    onmouseup,
    onpaste,
    on_add,
    on_create,
    on_remove,
    on_remove_all,
    on_change,
    on_open,
    on_close,
    on_select_all,
    on_range_select,
    on_reorder,
    portal: portal_params = {},
    select_all_option = false,
    select_all_scope = `visible`,
    select_all_disabled_title,
    li_select_all_props = {},
    load_options,
    load_error = $bindable(null),
    selected_flip_params = { duration: 100 },
    // === Grouping ===
    collapsible_groups = false,
    collapsed_groups = $bindable(new Set<string>()),
    group_select_all = false,
    ungrouped_position = `first`,
    group_sort_order = `none`,
    search_expands_collapsed_groups = false,
    search_matches_groups = false,
    keyboard_expands_collapsed_groups = false,
    sticky_group_headers = false,
    li_group_header_props = {},
    group_header,
    on_group_toggle,
    on_collapse_all,
    on_expand_all,
    on_search,
    on_max_reached,
    on_duplicate,
    on_parsed_paste,
    on_activate,
    collapse_all_groups = $bindable(),
    expand_all_groups = $bindable(),
    shortcuts = {},
    range_select = false,
    ...rest
  }: MultiSelectProps<Option> = $props()

  const max_select = $derived(mode === `single` ? 1 : selection_limit)
  const selected = $derived<Option[]>(
    Array.isArray(value) ? value : value == null ? [] : [value],
  )
  const write_value = (items: Option[]) => {
    value = mode === `single` ? (items[0] ?? null) : items
  }
  // any add or remove clears the error styling; real validity comes from validity_msg, so an
  // unmet `required` re-flags on the next submit
  const set_selection = (items: Option[]) => {
    write_value(items)
    invalid = false
  }

  const msg = $derived(merge_defaults(MULTI_SELECT_LABELS, labels))
  const label_of = (option_item: Option): string => `${get_label(option_item)}`

  const validate_config = (): void => {
    const single = mode === `single`
    const summary = selected_display === `summary`
    reject_config(`MultiSelect`, [
      `selected` in rest && `use value instead of selected`,
      max_select !== null &&
        !is_integer_at_least(max_select, 1) &&
        `max_select must be null or a positive integer, got ${max_select}`,
      !single && mode !== `multiple` && `unknown mode ${mode}`,
      single === Array.isArray(value) &&
        `value must be ${single ? `an option or null` : `an array`} in ${mode} mode`,
      single &&
        selection_limit !== null &&
        `max_select is only available in multiple mode`,
      max_select !== null &&
        typeof required === `number` &&
        required > max_select &&
        `max_select=${max_select} < required=${required}, which makes valid form submission impossible`,
      sort_selected &&
        selected_options_draggable &&
        `sort_selected cannot be combined with selected_options_draggable because sorting would overwrite the user's order`,
      !single &&
        selected_display === `input` &&
        `selected_display="input" requires mode="single"`,
      single && summary && `selected_display="summary" requires mode="multiple"`,
      // the summary counts the `options` prop, which remote batches don't fill
      summary &&
        load_options &&
        `selected_display="summary" can't be combined with load_options`,
      summary &&
        max_visible_chips !== null &&
        `selected_display="summary" renders no chips, drop max_visible_chips`,
      allow_user_options &&
        !create_option_msg &&
        create_option_msg !== null &&
        `allow_user_options=${allow_user_options} requires a non-empty create_option_msg or explicit null, got ${create_option_msg}`,
      max_visible_chips !== null &&
        !is_integer_at_least(max_visible_chips, 0) &&
        `max_visible_chips must be null or a non-negative integer, got ${max_visible_chips}`,
    ])
  }

  // Initial props must fail before any synchronization effect can normalize them.
  untrack(validate_config)
  $effect(validate_config)

  // === Config normalization ===
  // ARIA combobox ids; `$props.id()` survives hydration when the caller omits `id`
  const unique_id = $props.id()
  const base_id = $derived(id ?? `sms-${unique_id}`)
  const listbox_id = $derived(`${base_id}-listbox`)
  const listbox_labelledby = $derived(
    input_props[`aria-labelledby`] ?? rest[`aria-labelledby`] ?? undefined,
  )
  const listbox_label = $derived(
    input_props[`aria-label`] || rest[`aria-label`] || msg.options,
  )
  const input_display = $derived(selected_display === `input`)
  const chip_display = $derived(selected_display === `chips`)
  const multi_select = $derived(mode === `multiple`)

  const effective_shortcuts = $derived({ clear_all: `mod+backspace`, ...shortcuts })

  const view = new OptionView<Option>(`MultiSelect`, {
    filter: () => ({ options, filter_func, search_matches_groups, fuzzy }),
    matching: () => matching,
    load_options: () => load_options,
    query: () => effective_filter_text,
    open: () => open,
    search_text: () => search_text,
    on_search: () => on_search,
    grouping: () => ({ collapsed_groups, group_sort_order, ungrouped_position }),
    limits: () => ({ collapsible_groups, max_options }),
    key: () => key,
    base_id: () => base_id,
    virtual_list: () => virtual_list,
    events: () => ({ on_group_toggle, on_collapse_all, on_expand_all }),
    sticky: () => sticky_group_headers,
    active_index: () => active_index,
    user_message_active: () => is_user_message_active,
    write_collapsed: (groups) => (collapsed_groups = groups),
  })
  const { loader } = view
  $effect(() => {
    load_error = loader.error
  })

  const max_wiggle = create_wiggle({ angle: 20 }) // shakes on attempts to exceed max_select
  let highlighted_idx: number | null = $state(null) // chip index for arrow-key navigation
  let on_scrollbar = false // whether the last press was on the chip list's scrollbar
  const show_chip = (chip: Element) => chip.scrollIntoView({ block: `nearest` })
  // range_select anchor. Plain (non-$state) since only event handlers read it. Matched by
  // key + label (is_same_option) rather than reference, so it survives option refreshes
  // that replace objects; idx is a relocation hint.
  let range_anchor: { option: Option; idx: number | null } | null = null

  // max_visible_chips: chips beyond the limit collapse into a "+N more" toggle.
  let is_chip_list_expanded = $state(false)
  const visible_chips = $derived(
    is_chip_list_expanded ? selected : selected.slice(0, max_visible_chips ?? undefined),
  )
  $effect(() => {
    if (highlighted_idx === null) return
    // keyboard navigation must never highlight an unrendered chip
    if (highlighted_idx >= (max_visible_chips ?? Infinity)) is_chip_list_expanded = true
    // clamp when a parent prop or select_all shrinks the selection
    if (highlighted_idx >= selected.length)
      highlighted_idx = selected.length > 0 ? selected.length - 1 : null
  })

  // carries an id, not just text: re-assigning the same string leaves the live region's
  // content unchanged, so a repeated identical message would never be announced
  let last_announcement = $state<{ text: string; id: number } | null>(null)
  let announcement_count = 0
  const announce = (text: string) => {
    last_announcement = { text, id: ++announcement_count }
  }

  // clears so option counts can be announced again
  $effect(() => {
    if (!last_announcement) return
    const timer = setTimeout(() => (last_announcement = null), 1000)
    return () => clearTimeout(timer)
  })

  // === Derived collections and indexing ===
  const has_search_text = $derived(search_text.trim().length > 0)
  const input_committed_label = $derived(
    input_display && selected[0] !== undefined ? label_of(selected[0]) : null,
  )
  const input_text_is_committed = $derived(
    input_display && search_text === input_committed_label,
  )
  let show_all_input_options = $state(false)
  // whitespace-only input counts as empty, else it would filter out every option; non-blank
  // input stays raw so filter_func and load_options receive exactly what the user typed
  const effective_filter_text = $derived(
    input_text_is_committed || show_all_input_options || !has_search_text
      ? ``
      : search_text,
  )

  // `options` and `load_options` compose: local options filter client-side and lead the list,
  // remote batches (filtered by the server) follow, minus any option the server echoes back,
  // e.g. one that an on_create handler persisted
  const effective_options = $derived.by(() => {
    if (!loader.config) return options
    const { local_matches } = view
    const local_keys = new Set(local_matches.map(key))
    return [
      ...local_matches,
      ...loader.options.filter((opt) => !local_keys.has(key(opt))),
    ]
  })
  const searched_options = $derived(
    loader.config ? effective_options : view.local_matches,
  )

  // Reads the selection only when it filters rows, so a toggle in keep-selected mode doesn't
  // rebuild every group and row. Internal readers use this derived: the bindable copy goes
  // through a proxy trap per option per keystroke.
  const matching = $derived.by((): Option[] => {
    if (duplicates || keep_selected_in_dropdown || input_text_is_committed)
      return searched_options
    const [selected_keys, key_of] = [selected_keys_set, key]
    if (selected_keys.size === 0) return searched_options
    return searched_options.filter((opt) => !selected_keys.has(key_of(opt)))
  })

  const form_value = $derived.by(() => {
    // input mode submits the visible text, committed or draft: the free-text combobox contract
    if (input_display) return has_search_text ? search_text : null
    return selected.length >= Number(required) ? form_serialize(selected) : null
  })
  // validity follows form_value, so a programmatic value or `required` change revalidates
  const is_valid = $derived(!required || form_value !== null)
  const validity_msg = $derived.by(() => {
    if (is_valid) return ``
    const min_required = Number(required)
    if (max_select && max_select > 1 && min_required > 1)
      return msg.select_between(min_required, max_select)
    return min_required > 1 ? msg.select_at_least(min_required) : msg.select_an_option
  })
  // keyed on the boolean, so an empty custom label still clears; only a false-to-true
  // transition clears, so a parent's invalid=true at mount survives
  let prev_valid: boolean | undefined
  $effect(() => {
    form_input?.setCustomValidity(validity_msg)
    if (is_valid && prev_valid === false) invalid = false
    prev_valid = is_valid
  })
  let prev_committed_label: string | null = null
  // keeps search_text in sync with committed selections, external value changes included.
  // onbeforeinput clears input_committed_label ahead of the browser's text mutation, so
  // this pre-effect only ever resets stale committed text.
  $effect.pre(() => {
    if (input_committed_label === null) {
      if (input_display && search_text === prev_committed_label) search_text = ``
    } else if (search_text !== input_committed_label) search_text = input_committed_label
    prev_committed_label = input_committed_label
  })
  const selected_keys_set = $derived(new Set(selected.map((opt) => key(opt))))
  // summary counts distinct keys: selected entries outside `options` (user-created ones)
  // join the total, so it never reads "3 of 2 selected"
  const summary_total = $derived(new Set([...options, ...selected].map(key)).size)
  // duplicate detection: labels as strings (so 123 matches "123"), lowercased when
  // duplicates='case-insensitive'
  const lower_dupes = $derived(duplicates === `case-insensitive`)
  const norm_label = (label: unknown) =>
    lower_dupes ? `${label}`.toLowerCase() : `${label}`
  const selected_labels_set = $derived(
    new Set(selected.map((opt) => norm_label(get_label(opt)))),
  )
  const is_label_selected = (label: string): boolean =>
    selected_labels_set.has(norm_label(label))
  // Where duplicates are allowed, an option is identified by key and label: a custom `key` may
  // deliberately collapse distinct options onto one key. Counts occurrences once rather than
  // scanning the selection for every dropdown row or bulk candidate.
  const option_bag = (items: Option[]) => {
    const counts = new Map<unknown, Map<unknown, number>>()
    for (const item of items) {
      const item_key = key(item)
      const label = get_label(item)
      let by_label = counts.get(item_key)
      if (!by_label) {
        by_label = new Map()
        counts.set(item_key, by_label)
      }
      by_label.set(label, (by_label.get(label) ?? 0) + 1)
    }
    return {
      has: (opt: Option) => (counts.get(key(opt))?.get(get_label(opt)) ?? 0) > 0,
      // uses up one occurrence, false when none is left
      take: (opt: Option) => {
        const by_label = counts.get(key(opt))
        if (!by_label) return false
        const label = get_label(opt)
        const count = by_label.get(label)
        if (!count) return false
        by_label.set(label, count - 1)
        return true
      },
    }
  }
  const selected_bag = $derived(option_bag(selected))
  const has_selected_option = (opt: Option): boolean =>
    duplicates === true ? selected_bag.has(opt) : selected_keys_set.has(key(opt))
  const is_option_selected = (opt: Option): boolean =>
    has_selected_option(opt) || (lower_dupes && is_label_selected(label_of(opt)))
  // An option row's own check: per-key when the key alone decides, so a toggle re-runs only
  // the toggled row. Aggregates (select-all, group headers) keep reading the sets directly:
  // a selector subscription per candidate would cost more than the set lookups it replaces.
  const has_selected_key = create_key_selector(() => selected_keys_set)
  const is_row_selected = (opt: Option): boolean =>
    duplicates ? is_option_selected(opt) : has_selected_key(key(opt))

  // identity check for single options, as in option_bag
  const is_same_option = (opt_a: Option | null | undefined, opt_b: Option): boolean =>
    opt_a != null &&
    same_value_zero(key(opt_a), key(opt_b)) &&
    same_value_zero(get_label(opt_a), get_label(opt_b))

  collapse_all_groups = view.collapse_all
  expand_all_groups = view.expand_all
  const rendered_options = $derived(view.navigable)
  // Keep the anchor in keyboard order even when selecting it hides it from the dropdown.
  const range_options = $derived(
    matching === searched_options && max_options == null
      ? rendered_options
      : view.keyboard_order(searched_options),
  )
  // `matching` scope needs the full local option set, which remote loading can't provide
  const matching_scope_unavailable = $derived(
    select_all_scope === `matching` && Boolean(load_options),
  )
  const select_all_candidates = $derived(
    (select_all_scope === `matching` && !load_options
      ? matching
      : rendered_options
    ).filter((option_item) => !is_disabled(option_item)),
  )

  // two selected entries can share a key (`value={['a', 'a']}`)
  const start_chip_pass = create_render_keys()
  const chip_render_keys = $derived.by(() => {
    const render_key_of = start_chip_pass()
    return visible_chips.map((opt) => render_key_of(key(opt)))
  })

  // auto-expand groups whose options match. Groups stay untracked, else a group the user
  // collapses mid-search is instantly re-expanded.
  $effect(() => {
    void search_text // re-expand on every edit of a non-blank search
    if (has_search_text && search_expands_collapsed_groups && collapsible_groups)
      untrack(view.expand_matching)
  })

  const placeholder_text = $derived(
    typeof placeholder === `string` ? placeholder : (placeholder?.text ?? null),
  )
  const placeholder_persistent = $derived(
    typeof placeholder === `object` && placeholder?.persistent === true,
  )

  const sort_selection = (items: Option[]): Option[] => {
    if (!sort_selected) return items
    return items.toSorted(
      typeof sort_selected === `function`
        ? sort_selected
        : (opt_1, opt_2) => label_of(opt_1).localeCompare(label_of(opt_2)),
    )
  }

  const resolved_create_msg = $derived(
    typeof create_option_msg === `function`
      ? create_option_msg({
          search_text,
          selected,
          options: effective_options,
          matching_options: matching,
        }) || null
      : create_option_msg,
  )

  // active state of the user-message <li> (dupe / create / no-match)
  let is_user_message_active = $state(false)

  // the bindable copy; pre-effect so a parent reading it sees this flush's matches
  $effect.pre(() => {
    matching_options = matching
  })

  // plain (non-reactive) trackers: the effect below compares against the previous run
  let previous_active_index = active_index
  let previous_active_option = active_option
  // A parent's bound $state proxies each written option anew, so the read-back never equals
  // the raw row: track what this effect wrote, compare against it, and rewrite only on a
  // real change, else every write would rerun the effect forever.
  let written_active_option = active_option
  // svelte-ignore state_referenced_locally
  let previous_filter_text = effective_filter_text
  // a non-empty search asks for its first match to become active, held until matches render
  // (e.g. a loader response arriving after typing); cleared once any option is active
  let pending_first_match = false

  // Keep active state valid and preserve option identity across regrouping/refreshes.
  $effect(() => {
    if (is_user_message_active && !has_user_message) {
      is_user_message_active = false
      active_index = null
    }
    if (is_user_message_active) active_index = rendered_options.length
    else if (rendered_options[active_index ?? -1] === undefined) active_index = null
    const index_changed = active_index !== previous_active_index
    const option_changed = active_option !== previous_active_option
    const filter_changed = effective_filter_text !== previous_filter_text
    const previous_option = option_changed ? active_option : written_active_option
    if (
      !index_changed &&
      (!filter_changed || option_changed) &&
      previous_option !== null
    ) {
      let preserved_idx: number | null = -1
      if (!is_disabled(previous_option))
        preserved_idx = Object.is(rendered_options[active_index ?? -1], previous_option)
          ? active_index
          : rendered_options.indexOf(previous_option)
      if (preserved_idx === -1)
        preserved_idx = unique_enabled_index(rendered_options, key, key(previous_option))
      active_index = preserved_idx === -1 ? null : preserved_idx
    }
    if (filter_changed) {
      pending_first_match = effective_filter_text !== ``
      // a new search restarts at its first match, even after arrowing away
      if (
        pending_first_match &&
        !index_changed &&
        !option_changed &&
        !is_user_message_active
      )
        active_index = null
    }
    const current_option = rendered_options[active_index ?? -1]
    const activate_first = auto_active_first_option
      ? active_index === null ||
        (current_option !== undefined && is_disabled(current_option)) ||
        (filter_changed && !option_changed)
      : pending_first_match && active_index === null
    // only while open: a collapsed combobox with an active option would select it on
    // Enter instead of reopening, and point aria-activedescendant at a hidden row
    if (open && activate_first) {
      active_index = next_option_index(rendered_options, null, 1)
      if (active_index !== null) is_user_message_active = false
    }
    if (active_index !== null) pending_first_match = false
    const next_option = rendered_options[active_index ?? -1] ?? null
    if (option_changed || next_option !== written_active_option)
      active_option = next_option
    written_active_option = next_option
    if (filter_changed && auto_scroll) untrack(view.reveal_active)
    previous_active_index = active_index
    previous_active_option = active_option
    previous_filter_text = effective_filter_text
  })

  const user_message_id = $derived(`${base_id}-user-msg`)
  const active_option_id = $derived(
    open ? (is_user_message_active ? user_message_id : view.active_id) : null,
  )

  // false once removing would drop selected below min_select
  const can_remove = $derived(min_select === null || selected.length > min_select)
  // Single mode replaces rather than blocks, so it never counts as at-capacity. Called
  // again after an async on_create resolves.
  const at_max_capacity = () =>
    max_select !== null && mode !== `single` && selected.length >= max_select
  const reject_at_max = (attempted_option: Option) => {
    max_wiggle.trigger()
    if (max_select !== null) on_max_reached?.({ selected, max_select, attempted_option })
  }

  // merges a per-option style with the matching li_*_props.style
  const merge_styles = (
    opt: Option,
    style_key: `selected` | `option`,
    extra_style: string | null | undefined,
  ) => [get_style(opt, style_key), extra_style].filter(Boolean).join(` `) || null

  // One object per option row: each derived that a row reads on its own costs a dependency in
  // every row a toggle shifts. `active` and `selected` stay out, they change far more often.
  const option_row = (opt: Option) => {
    const {
      disabled: row_disabled = null,
      title = null,
      selected_title = null,
      disabled_title = msg.option_disabled,
    } = is_object(opt) ? opt : {}
    return {
      disabled: row_disabled,
      title,
      selected_title,
      disabled_title,
      style: merge_styles(opt, `option`, li_option_props.style),
    }
  }

  // === Selection mutations ===
  // true while an async on_create callback is pending, blocks further create attempts
  let creating_option = $state(false)

  // Typed or pasted text naming an option by its label stands for that option, e.g.
  // { label: 2 } for "2". Keys can't match text: they may be values or non-strings.
  const option_named = (text: string) => {
    const label = norm_label(text)
    return effective_options.find((opt) => norm_label(get_label(opt)) === label)
  }
  // text naming a disabled option adds nothing; text naming no option becomes a user option
  const add_typed_text = (event: Event) => {
    const match = option_named(search_text)
    if (match === undefined || !is_disabled(match))
      void add(match ?? (search_text as Option), event)
  }

  function add(option_to_add: Option, event: Event, from_paste = false) {
    event.stopPropagation()
    if (!is_non_empty_option(option_to_add)) {
      throw new TypeError(
        `MultiSelect: cannot add an empty option, got ${JSON.stringify(option_to_add)}`,
      )
    }
    return add_valid_option(option_to_add, from_paste)
  }

  // from_paste skips option reconstruction so parse_paste() objects keep extra fields
  // (value/group/metadata) instead of being stripped
  async function add_valid_option(option_to_add: Option, from_paste = false) {
    // an async on_create lets the user keep typing, so only a draft still equal to the
    // submitted text is consumed. Pastes never consume it: handle_paste clears it once.
    const submitted_search = search_text

    const option_key = key(option_to_add)
    // text (typed or pasted) never stands for an object option through its key
    const is_from_options = effective_options.some(
      (opt) =>
        same_value_zero(key(opt), option_key) &&
        is_object(opt) === is_object(option_to_add),
    )
    const is_user_option =
      !is_from_options &&
      [true, `append`].includes(allow_user_options) &&
      (has_search_text || from_paste)
    const check_label = lower_dupes || !is_from_options
    // by key, not reference: Svelte proxies break identity. Re-evaluated after on_create.
    const is_dupe = () =>
      duplicates !== true &&
      (selected_keys_set.has(key(option_to_add)) ||
        (check_label && is_label_selected(label_of(option_to_add))))
    const is_duplicate = is_dupe()
    const max_reached = at_max_capacity()
    if (max_reached) reject_at_max(option_to_add)
    if (is_duplicate) on_duplicate?.({ option: option_to_add })
    if (max_reached || is_duplicate) return
    // pasted text naming no option is a new option, which only allow_user_options permits
    // (typed text is already gated before add): handle_paste reports it as rejected
    if (from_paste && !is_from_options && !is_user_option) return
    // This also prevents adding the same custom option twice in append mode.
    if (is_user_option) {
      if (!(from_paste && typeof option_to_add === `object`)) {
        const label_text = from_paste ? label_of(option_to_add) : search_text
        // text becomes a number only beside number options and only when canonical
        // ('42', not '007', '1e3' or 'NaN'); on_create can parse anything else
        const sample = effective_options[0] ?? options[0] ?? selected[0]
        const trimmed = label_text.trim()
        const num = Number(trimmed)
        const is_number =
          typeof sample === `number` && Number.isFinite(num) && String(num) === trimmed
        option_to_add = (
          is_object(sample) ? { label: label_text } : is_number ? num : label_text
        ) as Option
      }
      if (creating_option) return // an async on_create is already pending
      // false rejects the option, an option replaces it
      type CreateResult = false | Option | undefined
      let created: CreateResult
      try {
        const result = on_create?.({ option: option_to_add })
        // await thenables, not just native Promises, else a non-native promise gets added
        // as an option object
        creating_option = typeof (result as PromiseLike<unknown>)?.then === `function`
        created = (creating_option ? await result : result) as CreateResult
      } catch (error) {
        // sync throws too: this function is async, so an uncaught throw would surface as an
        // unhandled rejection in non-awaiting event handlers
        const failure = creating_option ? `promise rejected` : `threw`
        console.error(`MultiSelect: on_create ${failure}:`, error)
        return
      } finally {
        creating_option = false
      }
      if (created === false) return
      if (is_non_empty_option(created)) option_to_add = created
      // even a synchronous callback can change the option's identity or the selection
      if (at_max_capacity() || is_dupe()) return
    }

    // Finish fallible consumer sorting before mutating editor state.
    const next_selected =
      mode === `single` ? [option_to_add] : sort_selection([...selected, option_to_add])
    // local even with load_options: a remote batch would inflate the next page's offset
    if (is_user_option && allow_user_options === `append`)
      options = [...options, option_to_add]
    // Text typed while an async on_create was pending is the newer intent. In input
    // display the visible text is the selection, so a changed draft also skips selecting.
    const draft_changed = search_text !== submitted_search
    if (input_display && draft_changed) return
    if (input_display) search_text = label_of(option_to_add)
    else if (reset_filter_on_add && !from_paste && !draft_changed) search_text = ``
    set_selection(next_selected)

    handle_dropdown_after_select()
    announce(msg.option_selected(label_of(option_to_add)))
    on_add?.({ option: option_to_add, selected })
    on_change?.({ option: option_to_add, type: `add` })
  }

  // at_idx overrides findIndex lookup so duplicates=true removes the correct occurrence
  function remove(option_to_drop: Option, event: Event, at_idx?: number) {
    event.stopPropagation()
    if (selected.length === 0) return
    highlighted_idx = null

    const idx =
      at_idx ??
      selected.findIndex((opt) =>
        duplicates === true
          ? is_same_option(opt, option_to_drop)
          : same_value_zero(key(opt), key(option_to_drop)),
      )
    const option_removed = selected[idx]
    if (option_removed === undefined) {
      throw new Error(
        `MultiSelect: cannot remove option ${JSON.stringify(option_to_drop)} because it is not selected`,
      )
    }

    commit_removal(
      selected.filter((_, remove_idx) => remove_idx !== idx),
      option_removed,
    )
  }

  // Chip removal and editing a committed input share validation, announcements, and events.
  function commit_removal(next_selected: Option[], option_removed: Option) {
    set_selection(next_selected)
    announce(msg.option_removed(label_of(option_removed)))
    on_remove?.({ option: option_removed, selected })
    on_change?.({ option: option_removed, type: `remove` })
  }

  const open_via = (event: Event): MultiSelectOpenVia =>
    event instanceof FocusEvent
      ? `focus`
      : event instanceof KeyboardEvent
        ? `keyboard`
        : event.type === `input`
          ? `input`
          : `pointer`

  function open_dropdown(
    event: Event,
    focus_input = true,
    stop_propagation = true,
    via = open_via(event),
  ) {
    if (stop_propagation) event.stopPropagation()

    if (disabled) return
    const clicked_expand_icon =
      event.target instanceof Element && event.target.closest(`.expand-icon`)
    if (clicked_expand_icon) {
      if (open) return close_dropdown(`trigger`) // expand icon toggles the dropdown
      if (input_display) show_all_input_options = true
    }
    if (open) return
    change_open(true, clicked_expand_icon ? `trigger` : via)
    // skipped for FocusEvents, which already focused the input
    if (focus_input && !(event instanceof FocusEvent)) input?.focus()
  }

  let suppress_next_focus_open = false

  // a handler that unmounts its own button drops focus to <body>: hand it back to the input
  // once Svelte has flushed
  const with_focus_rescue = (handler: (event: Event) => void) => (event: Event) => {
    const button = event.currentTarget
    handler(event)
    void tick().then(() => {
      if (button instanceof HTMLElement && button.isConnected) return
      const active = deep_active_element()
      if (!active || active === document.body) focus_input_without_open()
    })
  }

  function focus_input_without_open(only_if_internal = false) {
    const focus_is_internal = focus_within(outer_div) || focus_within(view.list)
    if (!input || is_active_element(input) || (only_if_internal && !focus_is_internal))
      return
    suppress_next_focus_open = true
    try {
      input.focus({ preventScroll: true })
    } finally {
      suppress_next_focus_open = false
    }
  }

  // change_open's on_close hook resets the active row in the next flush
  function close_dropdown(via: MultiSelectCloseVia, retain_focus = false) {
    if (!open) return
    change_open(false, via)
    if (!retain_focus) input?.blur()
    else {
      focus_input_without_open()
      // a second pass once on_close ran in the flush, unless it moved focus itself
      const focused = deep_active_element()
      void tick().then(() => {
        if (deep_active_element() === focused) focus_input_without_open(true)
      })
    }
  }

  // Disabling closes the list (on_close hears it once) and moves focus out, else a focused
  // select-all row or group button still takes Enter/Space through the fade-out. A later
  // open=true, even from on_close, is shut silently by the second effect, so the two can't
  // ping-pong.
  $effect(() => {
    if (!disabled) return
    untrack(() => {
      if (focus_within(view.list)) focusable(deep_active_element())?.blur()
      close_dropdown(`disabled`)
    })
  })
  $effect(() => {
    if (disabled && open) open = false
  })
  // Created after the two effects above: effects run in creation order, so the disabled
  // shut-off settles `open` before this one compares it, and stays silent.
  const change_open = track_open<MultiSelectOpenVia, MultiSelectCloseVia>(
    () => open,
    (is_open) => (open = is_open),
    () => on_open,
    // Any close, a parent's open=false included, drops the active row: a closed combobox
    // must neither point aria-activedescendant at a hidden row nor select it on Enter
    () => (detail) => {
      active_index = null
      is_user_message_active = false
      show_all_input_options = false
      pending_first_match = false
      on_close?.(detail)
    },
  )

  // close dropdown and (in chip mode) clear the search draft — Escape/Tab + close shortcut
  function close_and_clear(via: MultiSelectCloseVia) {
    close_dropdown(via)
    if (!input_display) search_text = ``
  }

  function handle_dropdown_after_select() {
    const reached_max = selected.length >= (max_select ?? Infinity)
    const { innerWidth: window_width } = globalThis
    const should_close =
      close_dropdown_on_select === `if-mobile`
        ? window_width && window_width < breakpoint
        : close_dropdown_on_select
    if (reached_max || should_close) {
      close_dropdown(`select`, close_dropdown_on_select === `retain-focus`)
    } else input?.focus()
    // the new chip may have pushed the input below the rows --sms-selected-max-rows shows
    void tick().then(() => {
      const list = input?.parentElement
      if (list) list.scrollTop = list.scrollHeight
    })
  }

  const user_message = $derived.by(
    (): { type: `dupe` | `create` | `no-match`; msg: string } | null => {
      const typed = effective_filter_text !== ``
      // a freeform input with nothing typed has nothing to match yet, so it stays quiet
      if (!typed && allow_user_options) return null
      if (typed && duplicates !== true && is_label_selected(search_text)) {
        // a blank message must not leave a navigable row that blocks the create row
        return msg.duplicate_option ? { type: `dupe`, msg: msg.duplicate_option } : null
      }
      if (loader.pending) return null
      if (allow_user_options && resolved_create_msg) {
        return { type: `create`, msg: resolved_create_msg }
      }
      // also without a query, e.g. when a loader returns nothing. matching, not
      // rendered_options: matches hidden in collapsed groups still exist.
      return !load_error && !loading && matching.length === 0 && msg.no_matches
        ? { type: `no-match`, msg: msg.no_matches }
        : null
    },
  )
  const has_user_message = $derived(user_message !== null)
  // mirrors the template's render condition: aria-controls must not name a missing id
  const listbox_rendered = $derived(
    Boolean(user_message || effective_options.length || load_options),
  )

  // === Keyboard and pointer handlers ===
  async function handle_arrow_navigation(event: KeyboardEvent) {
    // anchors on the pre-move position, so an unmodified navigation drops the anchor and
    // the next Shift+Arrow extends from the cursor, not a range navigated away from
    if (!event.shiftKey) range_anchor = null
    else if (range_select && range_anchor === null && active_option)
      range_anchor = { option: active_option, idx: active_index }

    if (
      keyboard_expands_collapsed_groups &&
      collapsible_groups &&
      collapsed_groups.size > 0
    ) {
      view.expand_matching()
      await tick()
    }

    // toggle user message when no options match but user can create
    if (user_message?.type === `create` && rendered_options.length === 0) {
      is_user_message_active = !is_user_message_active
      return
    }
    if (active_index === null && rendered_options.length === 0) return

    active_index = next_option_index(
      rendered_options,
      active_index,
      event.key === `ArrowUp` ? -1 : 1,
      has_user_message,
    )
    if (active_index === null) return

    is_user_message_active = has_user_message && active_index === rendered_options.length
    active_option = rendered_options[active_index] ?? null

    // keyboard navigation only, not mouse hover. Runs before the auto-scroll tick,
    // during which a repeated key press would already have moved the active option.
    on_activate?.({ option: active_option, index: active_index })
    if (event.shiftKey && range_select && active_option)
      handle_option_interact(active_option, event, active_index)

    if (auto_scroll) await view.scroll_to_active()
  }

  // keydown on the search input; option/header rows use if_enter_or_space instead
  async function handle_keydown(event: KeyboardEvent) {
    if (disabled) return
    // during an IME composition Enter confirms the composition and arrows move the
    // candidate window, so acting on them would hijack CJK text input
    if (is_composing(event)) return
    // clear_all also works in summary mode, chip navigation needs visible chips
    const clear_enabled = !input_display && selected.length > 0 && !search_text
    const chip_navigation_enabled = chip_display && clear_enabled

    const hotkeys: [keyof typeof effective_shortcuts, boolean, (event: Event) => void][] =
      [
        [
          `select_all`,
          Boolean(select_all_option) &&
            multi_select &&
            !matching_scope_unavailable &&
            select_all_candidates.length > 0,
          select_all,
        ],
        [`clear_all`, clear_enabled, remove_all],
        [`open`, !open, () => open_dropdown(event, true, true, `shortcut`)],
        [`close`, open, () => close_and_clear(`shortcut`)],
      ]
    const ran_hotkey = run_hotkeys(
      event,
      hotkeys.map(([shortcut, enabled, handler]) => ({
        keys: effective_shortcuts[shortcut] ?? [],
        disabled: !enabled,
        allow_in_inputs: true,
        handler: () => {
          event.stopPropagation()
          handler(event)
        },
      })),
    )
    if (ran_hotkey) return

    if (
      highlighted_idx !== null &&
      ![`ArrowLeft`, `ArrowRight`, `Backspace`].includes(event.key)
    )
      highlighted_idx = null

    // Keep the dropdown open when tabbing forward to its Retry button
    if (event.key === `Tab` && load_error && !event.shiftKey) return
    if (event.key === `Escape` || event.key === `Tab`) {
      // a closed dropdown has nothing to dismiss, so the key belongs to the enclosing pane.
      // While open, the outer div's Escape hold keeps a pane's capture-phase layer off it.
      if (open) event.stopPropagation()
      close_and_clear(event.key === `Escape` ? `escape` : `tab`)
    } else if (event.key === `Enter`) {
      event.stopPropagation()
      event.preventDefault() // else it submits the form
      // != null (not truthiness) so a falsy numeric option like 0 can be selected via Enter
      if (open && active_option != null) {
        if (is_disabled(active_option)) return
        handle_option_interact(active_option, event, active_index)
      } else if (allow_user_options && has_search_text && !loader.pending) {
        add_typed_text(event)
      } else {
        // no active option and no search text: the dropdown is closed, so Enter opens it
        open_dropdown(event)
      }
    } else if (event.key === `ArrowLeft` && chip_navigation_enabled) {
      event.preventDefault()
      highlighted_idx =
        highlighted_idx === null ? selected.length - 1 : Math.max(0, highlighted_idx - 1)
    } else if (event.key === `ArrowRight` && highlighted_idx !== null) {
      event.preventDefault()
      highlighted_idx = highlighted_idx < selected.length - 1 ? highlighted_idx + 1 : null
    } else if (event.key === `ArrowDown` || event.key === `ArrowUp`) {
      event.stopPropagation()
      event.preventDefault()
      if (!open) open_dropdown(event, false)
      await handle_arrow_navigation(event)
    } else if (event.key === `Backspace` && chip_navigation_enabled) {
      event.stopPropagation()
      if (can_remove) {
        const prev_highlighted = highlighted_idx
        const target_idx = prev_highlighted ?? selected.length - 1
        const target = selected[target_idx]
        if (target !== undefined) remove(target, event, target_idx)
        if (prev_highlighted !== null && selected.length > 0)
          highlighted_idx = Math.min(prev_highlighted, selected.length - 1)
      }
    }
  }

  function remove_all(event: Event) {
    event.stopPropagation()
    highlighted_idx = null

    const keep_count = min_select ?? 0
    const removed_options = selected.slice(keep_count)
    if (removed_options.length === 0) return

    search_text = `` // always clear: reset_filter_on_add only governs adds
    commit_bulk_removal(selected.slice(0, keep_count), removed_options)
  }

  function commit_bulk_removal(kept: Option[], removed: Option[]) {
    set_selection(kept)
    announce(msg.options_removed(removed.length))
    on_remove_all?.({ options: removed })
    on_change?.({ options: selected, type: `remove_all` })
  }

  function apply_bulk_add(options_to_add: Option[]): Option[] {
    const unselected = get_unique_bulk_options(options_to_add)
    const remaining = Math.max(0, (max_select ?? Infinity) - selected.length)
    const added = unselected.slice(0, remaining)
    if (added.length > 0) {
      set_selection(sort_selection([...selected, ...added]))
      if (reset_filter_on_add) search_text = ``
      handle_dropdown_after_select()
      announce(msg.options_selected(added.length))
    }
    const rejected = unselected[added.length]
    if (rejected !== undefined) reject_at_max(rejected)
    return added
  }

  function get_unique_bulk_options(options_to_filter: Option[]): Option[] {
    if (duplicates === true) {
      // each selected occurrence stands for one candidate
      const unclaimed = option_bag(selected)
      return options_to_filter.filter((opt) => !is_disabled(opt) && !unclaimed.take(opt))
    }
    const seen_keys = new Set(selected_keys_set)
    const seen_labels = new Set(selected_labels_set)
    return options_to_filter.filter((option_item) => {
      const option_key = key(option_item)
      const option_label = norm_label(get_label(option_item))
      if (
        is_disabled(option_item) ||
        seen_keys.has(option_key) ||
        (lower_dupes && seen_labels.has(option_label))
      )
        return false
      seen_keys.add(option_key)
      seen_labels.add(option_label)
      return true
    })
  }

  const all_candidates_selected = $derived(
    select_all_candidates.every(is_option_selected),
  )
  // once everything is selected the row (and hotkey) deselects it all, unless min_select
  // leaves nothing to remove: exactly when toggle_selection would remove something, as
  // candidates selected only by a case-insensitive label match no selected key
  const select_all_deselects = $derived(
    all_candidates_selected &&
      !matching_scope_unavailable &&
      can_remove &&
      select_all_candidates.some(has_selected_option),
  )
  const select_all = (event: Event) =>
    toggle_selection(select_all_candidates, select_all_deselects, event, select_all_scope)

  function get_select_all_disabled_title() {
    if (select_all_disabled_title === null) return ``
    const max_reached = at_max_capacity()
    const default_title = matching_scope_unavailable
      ? msg.matching_scope_unavailable
      : max_select !== null && max_reached && !all_candidates_selected
        ? msg.max_select_reached(max_select)
        : msg.all_options_selected
    return typeof select_all_disabled_title === `function`
      ? select_all_disabled_title({
          max_reached,
          max_select,
          selected_count: selected.length,
          all_selectable_selected: all_candidates_selected,
          matching_scope_unavailable,
          default_title,
        })
      : (select_all_disabled_title ?? default_title)
  }

  // Select-all row and group headers (which work even when collapsed): add the options, or
  // remove them once all are selected, never dropping below min_select and, like
  // remove_all, keeping the earliest selections
  function toggle_selection(
    targets: Option[],
    deselect: boolean,
    event: Event,
    scope?: SelectAllScope,
  ) {
    event.stopPropagation()
    if (!deselect) {
      const added = apply_bulk_add(targets)
      if (added.length === 0) return
      on_select_all?.({ options: added, scope })
      on_change?.({ options: selected, type: `select_all` })
      return
    }
    const target_keys = new Set(targets.map((opt) => key(opt)))
    const target_bag = option_bag(duplicates === true ? targets : [])
    const is_match = (opt: Option) =>
      duplicates === true ? target_bag.has(opt) : target_keys.has(key(opt))
    const matched = selected.filter(is_match)
    const max_removals = selected.length - Math.ceil(min_select ?? 0)
    let n_protected = Math.max(0, matched.length - max_removals)
    const removed = matched.slice(n_protected)
    const kept = selected.filter((opt) => !is_match(opt) || n_protected-- > 0)
    if (removed.length > 0) commit_bulk_removal(kept, removed)
  }

  const is_non_empty_option = (
    candidate: Option | null | undefined,
  ): candidate is Option => candidate != null && candidate !== ``

  const if_enter_or_space =
    (handler: (event: KeyboardEvent) => void) => (event: KeyboardEvent) => {
      if (event.key === `Enter` || event.code === `Space`) {
        event.preventDefault()
        handler(event)
      }
    }

  // true only when a range was actually selected; false tells the caller to do a plain add
  function select_range(
    target: Option,
    event: Event,
    target_idx_hint?: number | null,
  ): boolean {
    // a row past max_options or gone from the list can't be a range endpoint; report it
    // unhandled so the caller still does a plain add rather than swallowing the click
    if (
      !multi_select ||
      (!is_same_option(rendered_options[target_idx_hint ?? -1], target) &&
        !rendered_options.some((item) => is_same_option(item, target)))
    )
      return false
    // Applying a range can clear the filter. Resolve both ends in the original order.
    const visible_options = range_options
    // the hint indexes the dropdown rows, an order-preserving subsequence, so the real
    // position is at or after it: that keeps indistinguishable rows on the clicked
    // occurrence. Look before it only if the hint overshot.
    const index_of = (option_to_find: Option, hint?: number | null): number => {
      const start = Math.min(hint ?? 0, visible_options.length)
      for (let idx = start; idx < visible_options.length; idx++)
        if (is_same_option(visible_options[idx], option_to_find)) return idx
      for (let idx = start - 1; idx >= 0; idx--)
        if (is_same_option(visible_options[idx], option_to_find)) return idx
      return -1
    }
    const anchor_idx = range_anchor ? index_of(range_anchor.option, range_anchor.idx) : -1
    const anchor_option = visible_options[anchor_idx]
    if (anchor_option === undefined) {
      range_anchor = null
      return false
    }
    const target_idx = index_of(target, target_idx_hint)
    event.stopPropagation()
    const candidates = visible_options.slice(
      Math.min(anchor_idx, target_idx),
      Math.max(anchor_idx, target_idx) + 1,
    )
    const added = apply_bulk_add(candidates)
    range_anchor = { option: anchor_option, idx: anchor_idx }
    if (added.length > 0) {
      on_range_select?.({ added, from: anchor_option, to: target, selected })
      on_change?.({ options: selected, type: `range_select` })
    }
    return true
  }

  // shared click/keyboard/range entry point for selecting an option
  const handle_option_interact = (
    opt: Option,
    event: MouseEvent | KeyboardEvent,
    option_idx?: number | null,
  ) => {
    if (is_disabled(opt)) return
    // only Shift-click and Shift+Arrow extend a range, not e.g. Shift+Enter
    const extends_range =
      event.shiftKey &&
      (!(`key` in event) || event.key === `ArrowUp` || event.key === `ArrowDown`)
    // select_range reports false when there's no usable anchor
    if (range_select && extends_range && select_range(opt, event, option_idx)) return
    const selected_before = selected.length
    // keep_selected_in_dropdown toggles: a selected option is removed instead
    if (keep_selected_in_dropdown && !input_display && has_selected_option(opt)) {
      if (can_remove) remove(opt, event)
    } else void add(opt, event)
    if (!range_select) return
    // anchor only on an add that landed: after a rejected add or a toggle-off, a later
    // Shift+click would extend from a stale position
    range_anchor =
      selected.length > selected_before ? { option: opt, idx: option_idx ?? null } : null
  }

  // === Drag, input, and paste handlers ===
  let drag_idx: number | null = $state(null)
  // chip index captured on dragstart: a drop whose text/plain doesn't match it is foreign
  // (page text, a chip from another MultiSelect) and must not reorder
  let drag_start_idx: number | null = null
  const on_chip_drop = (target_idx: number) => (event: DragEvent) => {
    if (!event.dataTransfer) return
    event.dataTransfer.dropEffect = `move`
    // parseInt yields NaN for empty/foreign drag data; Number('') → 0 would move item 0
    // oxlint-disable-next-line unicorn/prefer-number-coercion
    const start_idx = parseInt(event.dataTransfer.getData(`text/plain`), 10)
    const dragged = selected[start_idx]
    // the undefined check guards `selected` shrinking mid-drag
    if (start_idx !== drag_start_idx || dragged === undefined) return
    drag_start_idx = null
    const previous = [...selected]
    const new_selected = previous
      .toSpliced(start_idx, 1)
      .toSpliced(target_idx, 0, dragged)
    write_value(new_selected)
    drag_idx = null
    highlighted_idx = null
    on_reorder?.({ options: new_selected, previous })
    on_change?.({ options: new_selected, type: `reorder` })
  }

  const on_chip_drag_start = (idx: number) => (event: DragEvent) => {
    if (!event.dataTransfer) return
    // only allow moving, not copying (also affects the cursor during drag)
    event.dataTransfer.effectAllowed = `move`
    event.dataTransfer.dropEffect = `move`
    event.dataTransfer.setData(`text/plain`, `${idx}`)
    drag_start_idx = idx
  }

  // shared props for before_input/after_input
  const input_snippet_props = $derived({
    selected,
    disabled,
    invalid,
    id,
    placeholder: placeholder_text,
    open,
    required,
    search_text,
  })

  // Clears the committed input-mode selection, keeping search_text as a draft. Runs on
  // beforeinput, ahead of the value change, so the pre-effect syncing search_text to the
  // committed label can't clobber the draft on the same tick (matters in real browsers).
  const handle_input_beforeinput = () => {
    show_all_input_options = false
    if (input_committed_label !== null && selected[0] !== undefined)
      commit_removal([], selected[0])
  }

  const handle_input_input = (event: Event) => {
    if (!open) open_dropdown(event, false, false)
    // some programmatic value setters fire input without beforeinput; bind:value has
    // already synced search_text
    if (search_text !== input_committed_label) handle_input_beforeinput()
    show_all_input_options = false
  }

  const handle_input_focus = (event: FocusEvent) => {
    highlighted_idx = null
    if (!suppress_next_focus_open) open_dropdown(event)
  }

  // patch input.focus() so programmatic focus also opens the dropdown
  // https://github.com/janosh/svelte-widgets/issues/289
  const patch_focus = (node: HTMLInputElement) => {
    node.focus = (focus_options?: FocusOptions) => {
      HTMLElement.prototype.focus.call(node, focus_options)
      if (!suppress_next_focus_open && !disabled && !open) {
        open_dropdown(new FocusEvent(`focus`, { bubbles: true }))
      }
    }
    return () => Reflect.deleteProperty(node, `focus`)
  }

  const handle_input_blur = (event: FocusEvent) => {
    // a portalled dropdown's own clicks blur the input; closing then would break selection
    // on touch
    // https://github.com/janosh/svelte-widgets/issues/335
    if (
      !portal_params.active &&
      (!(event.relatedTarget instanceof Node) ||
        !outer_div?.contains(event.relatedTarget))
    )
      close_dropdown(`blur`)
  }

  // Native onpaste stays synchronous; on_parsed_paste reports async creation completion.
  async function handle_paste(event: ClipboardEvent) {
    if (!parse_paste) return
    const text = event.clipboardData?.getData(`text/plain`)
    if (!text) return
    const parsed = parse_paste(text)
    if (parsed.length === 0) return
    event.preventDefault()
    const search_before_paste = search_text
    const added: Option[] = []
    const rejected: Option[] = []
    const overflow: Option[] = []
    for (const [idx, parsed_option] of parsed.entries()) {
      // `text.split(',')` yields an empty entry for a trailing separator, on which `add`
      // would throw
      const match = is_object(parsed_option)
        ? undefined
        : option_named(`${parsed_option}`)
      if (!is_non_empty_option(parsed_option) || (match && is_disabled(match))) {
        rejected.push(parsed_option)
        continue
      }
      if (at_max_capacity()) {
        overflow.push(parsed_option, ...parsed.slice(idx + 1))
        reject_at_max(parsed_option)
        break
      }
      const before = selected.length
      const before_first = mode === `single` ? selected[0] : undefined
      // add() only suspends on a pending async on_create (creating_option is set
      // synchronously), so awaiting just then keeps on_parsed_paste in the paste's own task
      const add_result = add(match ?? parsed_option, event, true)
      if (creating_option) await add_result
      if (
        selected.length > before ||
        (mode === `single` && selected[0] !== before_first)
      ) {
        added.push(parsed_option)
      } else rejected.push(parsed_option)
      if (mode === `single`) {
        overflow.push(...parsed.slice(idx + 1))
        break
      }
    }
    // keep text typed while an async on_create was pending
    if (!input_display && reset_filter_on_add && search_text === search_before_paste)
      search_text = ``
    on_parsed_paste?.({ added, rejected, overflow, raw_text: text })
  }
</script>

{#snippet render_label(opt: Option, idx: number, type: `selected` | `option`)}
  {#if children}
    {@render children({ option: opt, idx, type })}
  {:else}
    {get_label(opt)}
  {/if}
{/snippet}

{#snippet render_expand_icon()}
  <span class="expand-icon" style="display: flex; align-items: center">
    {#if expand_icon}
      {@render expand_icon({ open, disabled })}
    {:else}
      <Icon
        icon={ChevronExpand}
        style="width: 15px; min-width: 1em; padding: 0 1pt; cursor: pointer" />
    {/if}
  </span>
{/snippet}

<!-- shared by per-chip remove buttons and the remove-all button -->
{#snippet remove_btn(
  handler: (event: Event) => void,
  title: string,
  icon_props: { option: Option; is_remove_all: false } | { is_remove_all: true },
)}
  <button
    onclick={with_focus_rescue(handler)}
    onmouseup={(event) => event.stopPropagation()}
    type="button"
    {title}
    class={[
      [`remove`, { 'remove-all': icon_props.is_remove_all }],
      { 'default-icon': !remove_icon },
    ]}>
    {#if remove_icon}
      {@render remove_icon(icon_props)}
    {:else}
      <Icon icon={Close} style="width: {icon_props.is_remove_all ? 17 : 15}px" />
    {/if}
  </button>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -- the nested combobox input owns the interactive ARIA semantics -->
<div
  bind:this={outer_div}
  class={[
    [`multiselect`, rest.class],
    {
      disabled,
      single: mode === `single`,
      open,
      invalid,
      'input-display': input_display,
    },
  ]}
  onmousedown={({ target, offsetX }) => {
    on_scrollbar = target instanceof HTMLUListElement && offsetX > target.clientWidth
  }}
  onmouseup={(event) => {
    if (!on_scrollbar) open_dropdown(event)
  }}
  {@attach click_outside({
    disabled: !open,
    // a portalled dropdown is no longer a descendant of this div
    inside: [view.list],
    dismiss_on,
    callback: () => close_dropdown(`pointer`),
  })}
  {@attach (node) => escape_layer(() => open, { while_focused: node })}
  title={disabled ? msg.input_disabled : null}
  data-id={id}
  tabindex="-1"
  {style}>
  <!-- hidden control for validation and form submission; its value mirrors the selected
  options in chip mode and the visible text in input mode, also once the form is reset -->
  <input
    {name}
    required={Boolean(required)}
    value={form_value}
    defaultValue={form_value ?? ``}
    tabindex="-1"
    aria-hidden="true"
    class="form-control"
    bind:this={form_input}
    oninvalid={() => (invalid = true)} />
  {#if expand_icon_position === `left`}
    {@render render_expand_icon()}
  {/if}
  <ul
    {...ul_selected_props}
    class={[`selected`, ul_selected_props.class]}
    aria-label={msg.selected_options}>
    {@render before_input?.(input_snippet_props)}
    {#if selected_display === `summary` && selected.length > 0}
      <li class="summary">
        {msg.selected_summary(selected_keys_set.size, summary_total)}
      </li>
    {:else if chip_display}
      {#each visible_chips as option, idx (chip_render_keys[idx])}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -- selected chips stay plain list items; nested buttons handle removal -->
        <li
          {...li_selected_props}
          class={[
            li_selected_props.class,
            { highlighted: highlighted_idx === idx, active: drag_idx === idx },
          ]}
          {@attach highlighted_idx === idx && show_chip}
          animate:flip={
            prefersReducedMotion.current ? { duration: 0 } : selected_flip_params
          }
          draggable={selected_options_draggable && !disabled && selected.length > 1}
          ondragstart={on_chip_drag_start(idx)}
          ondragover={(event) => {
            // accept the drop (needed for ondrop to fire) only for chip drags started here;
            // foreign data (text, files, other instances) gets the no-drop cursor
            if (drag_start_idx !== null) event.preventDefault()
          }}
          ondrop={on_chip_drop(idx)}
          ondragenter={() => {
            // foreign drags never fire dragend here, so they must not mark a target
            if (drag_start_idx !== null) drag_idx = idx
          }}
          ondragend={() => {
            drag_idx = null
            drag_start_idx = null
          }}
          style={merge_styles(option, `selected`, li_selected_props.style)}
          onmouseup={
            can_remove && !disabled ? (event) => event.stopPropagation() : undefined
          }>
          {#if selected_item}
            {@render selected_item({ option, idx })}
          {:else}
            {@render render_label(option, idx, `selected`)}
          {/if}
          {#if !disabled && can_remove}
            {@render remove_btn(
              (event) => remove(option, event, idx),
              msg.remove_option(label_of(option)),
              { option, is_remove_all: false },
            )}
          {/if}
        </li>
      {/each}
      {#if max_visible_chips !== null && selected.length > max_visible_chips}
        <li class="more-chip">
          <button
            type="button"
            class="more-chips"
            aria-expanded={is_chip_list_expanded}
            onclick={(event) => {
              event.stopPropagation()
              is_chip_list_expanded = !is_chip_list_expanded
              // clear a beyond-limit highlight, else the auto-expand effect undoes this
              // collapse instantly and "show less" is a no-op
              if (!is_chip_list_expanded) highlighted_idx = null
            }}
            onmouseup={(event) => event.stopPropagation()}>
            {is_chip_list_expanded
              ? msg.show_less
              : msg.more_chips(selected.length - visible_chips.length)}
          </button>
        </li>
      {/if}
    {/if}
    <input
      {...rest}
      {...input_props}
      class={input_props.class}
      bind:this={input}
      {@attach patch_focus}
      {@attach placeholder_text ? fallback_name(placeholder_text) : null}
      bind:value={search_text}
      {id}
      {disabled}
      {autocomplete}
      {inputmode}
      {pattern}
      placeholder={
        selected.length === 0 || input_display || placeholder_persistent
          ? placeholder_text
          : null
      }
      role="combobox"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={listbox_rendered ? listbox_id : undefined}
      aria-activedescendant={active_option_id}
      aria-busy={loading || loader.pending || creating_option || null}
      aria-invalid={invalid ? `true` : null}
      ondrop={chain_handlers((event) => {
        // block text drops into the search box, but leave file drops to an enclosing drop
        // zone (file_drop ignores drops already claimed with preventDefault)
        if (!event.dataTransfer?.types.includes(`Files`)) event.preventDefault()
      }, ondrop)}
      onpaste={chain_handlers(handle_paste, onpaste)}
      onbeforeinput={chain_handlers(handle_input_beforeinput, onbeforeinput)}
      oninput={chain_handlers(handle_input_input, oninput)}
      onmouseup={chain_handlers(open_dropdown, onmouseup)}
      onkeydown={chain_handlers(handle_keydown, onkeydown)}
      onfocus={chain_handlers(handle_input_focus, onfocus)}
      onblur={chain_handlers(handle_input_blur, onblur)} />
    {@render after_input?.(input_snippet_props)}
  </ul>
  {#if expand_icon_position === `right`}
    {@render render_expand_icon()}
  {/if}
  {#if loading || creating_option}
    {#if spinner}
      {@render spinner()}
    {:else}
      <Spinner status={false} />
    {/if}
  {/if}
  {#if disabled}
    {#if disabled_icon}
      {@render disabled_icon()}
    {:else}
      <Icon
        icon={Ban}
        style="width: 14pt; margin: 0 2pt"
        data-name="disabled-icon"
        aria-disabled="true" />
    {/if}
  {:else if !input_display && selected.length > 0}
    {#if max_select && (max_select > 1 || max_select_msg)}
      <span
        {...max_select_msg_props}
        {@attach max_wiggle.attach}
        class={[`max-select-msg`, max_select_msg_props.class]}>
        {max_select_msg?.(selected.length, max_select)}
      </span>
    {/if}
    {#if mode !== `single` && selected.length > 1 && can_remove}
      {@render remove_btn(remove_all, msg.remove_all, { is_remove_all: true })}
    {/if}
  {/if}

  {#if listbox_rendered}
    <!-- named like the combobox where the caller named it via ARIA, else generically -->
    <ul
      aria-labelledby={listbox_labelledby}
      aria-label={listbox_labelledby ? undefined : listbox_label}
      {...ul_options_props}
      {@attach portal(portal_params.active ? document.body : null)}
      {@attach float({
        anchor: outer_div,
        disabled: !portal_params.active || !open,
        placement: portal_params.placement ?? `auto`,
        align: `start`,
        match_width: true,
        // only above or below: a dropdown beside its input is not a dropdown
        flip: (portal_params.placement ?? `auto`) === `auto` && [`bottom`, `top`],
        // never slide up over the input, but keep the first options on screen
        shift: [`top`],
      })}
      {@attach attach_highlight_matches({
        query: effective_filter_text,
        disabled: !highlight_matches,
        fuzzy,
        css_class: `sms-search-matches`,
        scroll_to_match: false,
        // don't highlight text in the "Create this option..." message
        node_filter: (node) =>
          node.parentElement?.closest(`li.user-msg`)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      })}
      id={listbox_id}
      class={[`options`, ul_options_props.class, { hidden: !open }]}
      hidden={portal_params.active && (!open || !outer_div)}
      inert={!open}
      role="listbox"
      aria-multiselectable={multi_select}
      aria-disabled={disabled ? `true` : null}
      bind:this={view.list}
      bind:clientHeight={view.client_height}
      onscroll={view.on_scroll}
      onmousedown={(event) => {
        // pressing a row must not blur the input, which handles typing, arrows and Escape
        const fields = `input:not(.option-checkbox), select, textarea, [contenteditable]`
        if (!(event.target as Element).closest(fields)) event.preventDefault()
      }}>
      {#if select_all_option && effective_options.length > 0 && multi_select}
        {const row_disabled = $derived(
          !select_all_deselects &&
            (at_max_capacity() || matching_scope_unavailable || all_candidates_selected),
        )}
        <li
          {...li_select_all_props}
          class={[`select-all`, li_select_all_props.class, { disabled: row_disabled }]}
          onclick={row_disabled ? undefined : select_all}
          onkeydown={row_disabled ? undefined : if_enter_or_space(select_all)}
          role="option"
          aria-selected={selected.length > 0 && all_candidates_selected}
          aria-disabled={row_disabled || undefined}
          title={row_disabled ? get_select_all_disabled_title() : null}
          tabindex={row_disabled ? -1 : 0}>
          {select_all_deselects
            ? msg.deselect_all
            : typeof select_all_option === `string`
              ? select_all_option
              : msg.select_all}
        </li>
      {/if}
      <!-- option <li> shared by the virtual and non-virtual render paths. flat_idx comes in
        positionally so duplicate option values still get unique ids/posinset/hover indices -->
      {#snippet option_li(option_item: Option, flat_idx: number, group: string | null)}
        {const row = $derived(option_row(option_item))}
        {const is_selected = $derived(is_row_selected(option_item))}
        {const is_active = $derived(view.is_active(flat_idx))}
        <li
          {...li_option_props}
          id="{base_id}-opt-{flat_idx}"
          onclick={(event) => handle_option_interact(option_item, event, flat_idx)}
          title={
            row.disabled
              ? row.disabled_title
              : (is_selected && row.selected_title) || row.title || li_option_props.title
          }
          class={[
            [li_option_props.class, is_active && li_active_option_class],
            { selected: is_selected, active: is_active, disabled: row.disabled },
          ]}
          onmousemove={(event) => {
            if (row.disabled || !pointer_moved(event)) return
            // release the user-message row so it cannot pin active_index
            is_user_message_active = false
            active_index = flat_idx
          }}
          role="option"
          aria-selected={is_selected ? `true` : `false`}
          aria-disabled={row.disabled ? `true` : undefined}
          aria-describedby={group_id(base_id, group)}
          aria-posinset={flat_idx + 1}
          aria-setsize={view.navigable.length}
          style={row.style}
          style:height={view.row_height}
          style:box-sizing={view.row_height && `border-box`}
          onkeydown={if_enter_or_space((event) =>
            handle_option_interact(option_item, event, flat_idx),
          )}>
          {#if keep_selected_in_dropdown === `checkboxes`}
            <!-- suppressing the native toggle leaves the box driven only by `is_selected`;
                 the click still bubbles to the <li>, so a rejected toggle (max_select/min_select
                 reached, disabled option) can't leave the box flipped -->
            <input
              type="checkbox"
              class="option-checkbox"
              checked={is_selected}
              defaultChecked={is_selected}
              aria-label={msg.toggle_option(label_of(option_item))}
              tabindex="-1"
              onclick={(event) => event.preventDefault()} />
          {/if}
          {#if option}
            {@render option({
              option: option_item,
              idx: flat_idx,
              selected: is_selected,
              active: is_active,
              disabled: row.disabled ?? false,
            })}
          {:else}
            {@render render_label(option_item, flat_idx, `option`)}
          {/if}
        </li>
      {/snippet}
      <!-- group header <li> shared by the virtual and non-virtual render paths -->
      {#snippet group_header_li(row: OptionGroupRow<Option>)}
        {const { group: group_name, options: group_opts } = $derived(row)}
        {const { collapsed, selectable } = $derived(row)}
        {const all_selected = $derived(
          selectable.length > 0 && selectable.every(has_selected_option),
        )}
        {const selected_count = $derived(
          keep_selected_in_dropdown ? group_opts.filter(has_selected_option).length : 0,
        )}
        {const handle_toggle = $derived((event: Event) => {
          // the collapse button sits inside the header, whose own click also toggles
          event.stopPropagation()
          if (collapsible_groups) view.toggle_group(group_name)
        })}
        <!-- Keep the header presentational. Focus and ARIA belong on the nested button,
             and options cite only the group name, without the count or controls. -->
        <li
          {...li_group_header_props}
          class={[
            [`group-header`, li_group_header_props.class],
            { collapsible: collapsible_groups, sticky: sticky_group_headers },
          ]}
          role="presentation"
          style:height={view.row_height}
          style:box-sizing={view.row_height && `border-box`}
          onclick={handle_toggle}>
          <span hidden id={group_id(base_id, group_name)}>{msg.group(group_name)}</span>
          {#if group_header}
            {@render group_header({ group: group_name, options: group_opts, collapsed })}
          {:else}
            <span class="group-label">{group_name}</span>
            <span class="group-count">
              {msg.group_count(selected_count, group_opts.length)}
            </span>
            {#if group_select_all && multi_select}
              {const group_blocked = $derived(
                !all_selected && (at_max_capacity() || selectable.length === 0),
              )}
              <button
                type="button"
                class={[`group-select-all`, { deselect: all_selected }]}
                disabled={group_blocked}
                onclick={(event) => toggle_selection(selectable, all_selected, event)}>
                {all_selected ? msg.group_deselect_all : msg.group_select_all}
              </button>
            {/if}
            {#if collapsible_groups}
              <button
                type="button"
                class="group-collapse-toggle"
                aria-expanded={!collapsed}
                aria-label={msg.group(group_name)}
                title={collapsed ? msg.expand_group : msg.collapse_group}
                onclick={handle_toggle}>
                <Icon icon={collapsed ? ChevronRight : ChevronDown} style="width: 12px" />
              </button>
            {/if}
          {/if}
        </li>
      {/snippet}
      <OptionRows {base_id} describe={msg.group} rows={view.rows} window={view.window}>
        {#snippet children(row)}
          {#if row.kind === `option`}
            {@render option_li(row.option, row.flat_idx, row.group)}
          {:else}
            {@render group_header_li(row)}
          {/if}
        {/snippet}
      </OptionRows>
      {#if user_message}
        {const { type: msg_type, msg: user_msg_text } = $derived(user_message)}
        {const can_add_user_option = $derived(msg_type === `create`)}
        {const handle_create = $derived(
          (event: Event) => can_add_user_option && add_typed_text(event),
        )}
        <li
          {...li_user_msg_props}
          id={user_message_id}
          onclick={handle_create}
          onkeydown={can_add_user_option ? if_enter_or_space(handle_create) : undefined}
          title={msg_type !== `no-match` ? user_msg_text : ``}
          onmousemove={(event) => {
            if (pointer_moved(event)) is_user_message_active = true
          }}
          onmouseout={() => (is_user_message_active = false)}
          onblur={() => (is_user_message_active = false)}
          role="option"
          aria-selected="false"
          class={[
            [
              `user-msg`,
              li_user_msg_props.class,
              is_user_message_active && li_active_user_msg_class,
            ],
            { active: is_user_message_active },
          ]}
          style:cursor={
            { dupe: `not-allowed`, create: `pointer`, 'no-match': `default` }[msg_type]
          }>
          {#if user_msg}
            {@render user_msg({ search_text, msg_type, msg: user_msg_text })}
          {:else}
            {user_msg_text}
          {/if}
        </li>
      {/if}
      {#if loader.config && loader.loading}
        <li class="loading-more" role="status" aria-label={msg.loading_more}>
          <Spinner status={false} />
        </li>
      {/if}
    </ul>
  {/if}
  {#if open && load_error}
    <div class="load-error" style="flex-basis: 100%">
      <span role="alert">{msg.loading_failed}</span>
      <button
        type="button"
        {disabled}
        onclick={with_focus_rescue(() => {
          void loader.load(!loader.options.length)
        })}>
        {msg.retry}
      </button>
    </div>
  {/if}
  <!-- live region: selection changes, else available option count while open -->
  <LiveMessage aria-atomic="true">
    {#if last_announcement}
      {#key last_announcement.id}{last_announcement.text}{/key}
    {:else if open}
      {msg.options_available(matching.length)}
    {/if}
  </LiveMessage>
</div>

<style>
  /* :where() so user classes (class, ul_selected_props.class, li_selected_props.class) win
     https://github.com/janosh/svelte-widgets/issues/380 */
  :where(div.multiselect) {
    position: relative;
    align-items: center;
    display: flex;
    cursor: text;
    box-sizing: border-box;
    border: var(--sms-border, 1px solid var(--border-color, light-dark(lightgray, #555)));
    border-radius: var(--sms-radius, 3pt);
    background: var(--sms-bg, light-dark(white, #222226));
    width: var(--sms-width);
    max-width: var(--sms-max-width);
    padding: var(--sms-padding, 0 3pt);
    /* pairs with the light-dark() background so the widget stays readable on dark pages
       that never declare color-scheme. Set --sms-text-color: inherit to blend in instead. */
    color: var(--sms-text-color, light-dark(#222, #eee));
    font-size: var(--sms-font-size, inherit);
    min-height: var(--sms-min-height, 20.5pt);
    margin: var(--sms-margin);
  }
  :where(div.multiselect.open) {
    /* so an open dropdown covers the MultiSelect below it on the page */
    z-index: var(--sms-open-z-index, 4);
  }
  :where(div.multiselect:has(> .load-error)) {
    flex-wrap: wrap;
  }
  :where(div.multiselect:focus-within) {
    border: var(--sms-focus-border, 1px solid var(--sms-active-color, cornflowerblue));
  }
  :where(div.multiselect.disabled) {
    background: var(--sms-disabled-bg, light-dark(lightgray, #444));
    cursor: not-allowed;
  }
  :where(div.multiselect > ul.selected) {
    display: flex;
    flex: 1;
    padding: 0;
    margin: 0;
    flex-wrap: wrap;
  }
  :where(div.multiselect.input-display > ul.selected) {
    flex-wrap: nowrap;
  }
  /* queried since a scroll container clips what chips show outside the list */
  @container style(--sms-selected-max-rows) {
    :where(div.multiselect:not(.single) > ul.selected) {
      max-height: calc(var(--sms-selected-max-rows) * var(--sms-remove-btn-size, 24px));
      @media (pointer: coarse) {
        /* rows are 1px taller there, see below */
        max-height: calc(
          var(--sms-selected-max-rows) * (var(--sms-remove-btn-size, 24px) + 1px)
        );
      }
      overflow: auto;
      > li {
        scroll-margin: 1.25pt; /* the gap between rows, which holds a highlighted chip's outline */
        /* a chip wider than the list wraps its text, else the list scrolls sideways too */
        white-space: normal;
        overflow-wrap: anywhere;
      }
      /* styled so macOS keeps showing it, as the only sign of more chips */
      &::-webkit-scrollbar {
        width: 6px;
        height: 6px;
      }
      &::-webkit-scrollbar-thumb {
        background: color-mix(in srgb, currentcolor 35%, transparent);
        border-radius: 3px;
      }
    }
  }
  :where(div.multiselect > ul.selected > li) {
    align-items: center;
    border-radius: 3pt;
    display: flex;
    margin: 1.25pt 2pt;
    /* margins included, wrapped rows are one remove target apart */
    min-height: calc(var(--sms-remove-btn-size, 24px) - 2.5pt);
    box-sizing: border-box;
    line-height: normal;
    transition: 0.3s;
    white-space: nowrap;
    background: var(
      --sms-selected-bg,
      light-dark(rgba(100, 120, 140, 0.15), rgba(120, 170, 255, 0.2))
    );
    padding: var(--sms-selected-li-padding, 0 0 0 5pt);
    color: var(--sms-selected-text-color, var(--sms-text-color, light-dark(#222, #eee)));
  }
  /* summary text reads as the field's value, not a chip */
  :where(div.multiselect > ul.selected > li.summary) {
    background: none;
    padding: 0;
  }
  :where(div.multiselect > ul.selected > li[draggable='true']) {
    cursor: grab;
  }
  :where(div.multiselect > ul.selected > li.active) {
    background: var(
      --sms-li-active-bg,
      var(--sms-active-color, light-dark(rgba(0, 0, 0, 0.15), rgba(255, 255, 255, 0.15)))
    );
  }
  :where(div.multiselect > ul.selected > li).highlighted {
    outline: 2px solid var(--sms-active-color, cornflowerblue);
  }
  :is(div.multiselect button) {
    border-radius: 50%;
    aspect-ratio: 1; /* ensure circle, not ellipse */
    display: flex;
    align-items: center;
    justify-content: center;
    transition: 0.2s;
    color: inherit;
    background: transparent;
    border: none;
    cursor: pointer;
    outline: none;
    padding: 0;
    margin: 0;
    margin-inline-start: 2pt;
  }
  :is(div.multiselect button.default-icon) {
    min-height: 0; /* let aspect-ratio win over content sizing */
  }
  :is(div.multiselect button.remove) {
    position: relative;
    /* margins included as wide as its hit area, however small the glyph */
    min-width: calc(var(--sms-remove-btn-size, 24px) - 4pt);
    margin-inline: 2pt;
  }
  /* invisible hit area around the small glyph */
  :is(div.multiselect button.remove)::before {
    content: '';
    position: absolute;
    inset: min(0px, (100% - var(--sms-remove-btn-size, 24px)) / 2);
  }
  :is(div.multiselect button.remove-all:not(.default-icon)) {
    border-radius: 3pt;
    aspect-ratio: auto;
    padding: 0 2pt;
  }
  /* "+N more" toggle, rendered when max_visible_chips collapses overflow */
  :is(div.multiselect li.more-chip button.more-chips) {
    border-radius: 3pt;
    aspect-ratio: auto;
    padding: 0 4pt;
    margin: 0;
    font-size: inherit;
    white-space: nowrap;
  }
  :is(ul.selected > li button:hover, button.remove-all:hover, button:focus) {
    color: var(--sms-remove-btn-hover-color, inherit);
    background: var(
      --sms-remove-btn-hover-bg,
      light-dark(rgba(0, 0, 0, 0.2), rgba(255, 255, 255, 0.2))
    );
  }
  :is(div.multiselect input) {
    margin: auto 0; /* CSS reset */
    padding: 0; /* CSS reset */
  }
  :where(div.multiselect > ul.selected > input) {
    border: none;
    outline: none;
    background: none;
    /* flex + min-width fix https://github.com/janosh/svelte-widgets/issues/12 */
    flex: 1;
    min-width: 2em;
    /* ensure input uses text color and not --sms-selected-text-color */
    color: var(--sms-text-color, light-dark(#222, #eee));
    font-size: inherit;
    cursor: inherit; /* needed for disabled state */
    border-radius: 0; /* reset ul.selected > li */
  }
  @media (pointer: coarse) {
    /* 1px more than above, or rounding makes the remove targets of wrapped rows overlap */
    :where(div.multiselect > ul.selected > li) {
      min-height: calc(var(--sms-remove-btn-size, 24px) - 2.5pt + 1px);
    }
    /* iOS Safari zooms the page when a focused field's font is below 16px */
    :where(div.multiselect > ul.selected > input) {
      min-height: 24px;
      font-size: max(16px, 1em);
    }
  }
  :where(div.multiselect.input-display > ul.selected > input) {
    width: 100%;
    min-width: 0;
  }
  /* with the placeholder hidden the input must not pad out div.multiselect's width */
  :where(
    div.multiselect:not(.input-display) > ul.selected > input:not(:placeholder-shown)
  ) {
    min-width: 1px; /* Minimal width to remain interactive */
  }
  /* not wrapped in :is(): browser defaults then outweigh it on specificity */
  div.multiselect > ul.selected > input::placeholder {
    padding-inline-start: 5pt;
    color: var(--sms-placeholder-color);
    opacity: var(--sms-placeholder-opacity);
  }
  :is(div.multiselect > input.form-control) {
    width: 2em;
    position: absolute;
    background: transparent;
    border: none;
    outline: none;
    z-index: -1;
    opacity: 0;
    pointer-events: none;
  }
  /* :where() so classes from ul_options_props, li_option_props etc. win */
  :where(ul.options) {
    list-style: none;
    /* float manages top/left/width/position while portalled and open; these are the
       defaults for the non-portalled and closed states */
    position: absolute;
    top: 100%;
    /* deliberately physical: at width 100% left/right anchoring is identical, and a logical
       inset would resolve to `right` in RTL, over-constraining float's fixed `left` */
    left: 0;
    width: 100%;
    z-index: var(--sms-options-z-index, 3);
    overflow: auto;
    transition:
      opacity 0.2s,
      transform 0.2s,
      visibility 0.2s;
    box-sizing: border-box;
    background: var(--sms-options-bg, light-dark(#fcfcfc, #222226));
    /* portalling moves the dropdown to document.body, where it no longer inherits
       div.multiselect's color */
    color: var(--sms-text-color, light-dark(#222, #eee));
    max-height: var(--sms-options-max-height, 50vh);
    overscroll-behavior: var(--sms-options-overscroll, none);
    /* light-dark() takes colors only: one shadow layer per theme, transparent in the other */
    box-shadow: var(
      --sms-options-shadow,
      0 0 14pt -3pt light-dark(rgba(0, 0, 0, 0.2), transparent),
      0 0 14pt -4pt light-dark(transparent, rgba(0, 0, 0, 0.8))
    );
    border: var(
      --sms-options-border,
      1px solid var(--border-color, light-dark(lightgray, #555))
    );
    border-width: var(--sms-options-border-width, 1px);
    border-radius: var(--sms-options-radius, 1ex);
    padding: var(--sms-options-padding, 0);
    margin: var(--sms-options-margin, 6pt 0 0 0);
  }
  :where(ul.options:not(:has(li))) {
    visibility: hidden;
    height: 0;
    overflow: hidden;
    padding: 0;
    margin: 0;
    border: none;
  }
  :where(ul.options.hidden) {
    visibility: hidden;
    opacity: 0;
    transform: translateY(50px);
    pointer-events: none;
    /* fixed keeps the hidden dropdown out of ancestor scrollHeight, which absolute extends */
    position: fixed;
  }
  :where(ul.options > li) {
    padding: var(--sms-options-li-padding, 2pt 1ex);
    cursor: pointer;
    scroll-margin: var(--sms-options-scroll-margin, 100px);
    border-inline-start: 1px solid transparent;
  }
  :where(ul.options .user-msg) {
    display: block;
    /* tracks ul.options > li so this row is no taller than an option */
    padding: 2pt 2ex;
  }
  :where(ul.options > li.selected) {
    background: var(
      --sms-li-selected-plain-bg,
      light-dark(rgba(0, 123, 255, 0.1), rgba(100, 180, 255, 0.2))
    );
    border-inline-start: var(
      --sms-li-selected-plain-border,
      1px solid var(--sms-active-color, cornflowerblue)
    );
  }
  :where(ul.options > li.active) {
    background: var(
      --sms-li-active-bg,
      var(
        --sms-active-color,
        light-dark(rgba(70, 70, 140, 0.2), rgba(120, 170, 255, 0.2))
      )
    );
  }
  :where(ul.options > li.disabled) {
    cursor: not-allowed;
    background: var(--sms-li-disabled-bg, light-dark(#f5f5f6, #2a2a2a));
    color: var(--sms-li-disabled-text, light-dark(#b8b8b8, #666));
  }
  /* keep_selected_in_dropdown='checkboxes' */
  :is(ul.options > li > input.option-checkbox) {
    width: 16px;
    height: 16px;
    margin-inline-end: 6px;
    accent-color: var(--sms-active-color, cornflowerblue);
  }
  :where(ul.options > li.select-all) {
    border-bottom: var(
      --sms-select-all-border-bottom,
      1px solid var(--border-color, light-dark(lightgray, #555))
    );
    font-weight: var(--sms-select-all-font-weight, 500);
    color: var(--sms-select-all-color, inherit);
    background: var(--sms-select-all-bg, transparent);
    margin-bottom: var(--sms-select-all-margin-bottom, 2pt);
  }
  :where(ul.options > li.select-all.disabled),
  :is(ul.options > li.group-header button.group-select-all:disabled) {
    opacity: 0.4;
    cursor: not-allowed;
  }
  :where(ul.options > li.select-all:hover:not(.disabled)) {
    background: var(
      --sms-select-all-hover-bg,
      var(
        --sms-li-active-bg,
        var(
          --sms-active-color,
          light-dark(rgba(70, 70, 140, 0.2), rgba(120, 170, 255, 0.2))
        )
      )
    );
  }
  :where(ul.options > li.group-header) {
    display: flex;
    align-items: center;
    font-weight: var(--sms-group-header-font-weight, 600);
    font-size: var(--sms-group-header-font-size, 0.9em);
    color: var(--sms-group-header-color, light-dark(#666, #aaa));
    background: var(--sms-group-header-bg, transparent);
    padding: var(--sms-group-header-padding, 2pt 1ex);
    cursor: default;
    border-inline-start: none;
    text-transform: var(--sms-group-header-text-transform, uppercase);
    letter-spacing: var(--sms-group-header-letter-spacing, 0.5px);
  }
  :where(ul.options > li.group-header:not(:first-child)) {
    margin-top: var(--sms-group-header-margin-top, 4pt);
    border-top: var(--sms-group-header-border-top, 1px solid light-dark(#eee, #333));
  }
  :where(ul.options > li.group-header.collapsible) {
    cursor: pointer;
  }
  :where(ul.options > li.group-header.collapsible:hover) {
    background: var(
      --sms-group-header-hover-bg,
      light-dark(rgba(0, 0, 0, 0.05), rgba(255, 255, 255, 0.05))
    );
  }
  /* a portalled list is outside div.multiselect, whose buttons are reset above */
  :is(ul.options > li.group-header button:is(.group-select-all, .group-collapse-toggle)) {
    border: none;
    background: transparent;
    cursor: pointer;
  }
  :is(ul.options > li.group-header button.group-collapse-toggle) {
    display: flex;
    align-items: center;
    margin-inline-start: auto;
    padding: 0;
    color: inherit;
  }
  :is(ul.options > li.group-header .group-label) {
    flex: 1;
  }
  :is(ul.options > li.group-header .group-count) {
    opacity: 0.6;
    font-size: 0.9em;
    font-weight: normal;
    margin-inline-start: 4pt;
  }
  :where(ul.options > li.group-header.sticky) {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(
      --sms-group-header-sticky-bg,
      var(--sms-options-bg, light-dark(#fcfcfc, #222226))
    );
  }
  /* indent options so groups read as a hierarchy */
  :where(
    ul.options > li:not(.group-header):not(.select-all):not(.user-msg):not(.loading-more)
  ) {
    padding-inline-start: var(
      --sms-group-item-padding-left,
      var(--sms-group-option-indent, 1.5ex)
    );
  }
  :is(ul.options > li.group-header) :global(svg) {
    transition: transform var(--sms-group-collapse-duration, 0.15s) ease-out;
  }
  :is(ul.options > li.group-header button.group-select-all) {
    font-size: 0.9em;
    font-weight: normal;
    text-transform: none;
    color: var(--sms-active-color, cornflowerblue);
    padding: 2pt 4pt;
    margin-inline-start: 8pt;
    border-radius: 3pt;
    aspect-ratio: auto; /* override global button aspect-ratio: 1 */
  }
  :is(ul.options > li.group-header button.group-select-all:hover:not(:disabled)) {
    background: var(
      --sms-group-select-all-hover-bg,
      light-dark(rgba(0, 0, 0, 0.1), rgba(255, 255, 255, 0.1))
    );
  }
  :is(ul.options > li.group-header button.group-select-all.deselect) {
    color: var(--sms-group-deselect-color, light-dark(#c44, #f77));
  }
  :where(div.multiselect) :global(:where(span.max-select-msg)) {
    display: inline-block;
    padding: 0 3pt;
  }
  :global(::highlight(sms-search-matches)) {
    color: light-dark(#1a8870, #6cc9a8);
  }
  :is(ul.options > li.loading-more) {
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 8pt;
    cursor: default;
  }
  @media (prefers-reduced-motion: reduce) {
    :where(div.multiselect > ul.selected > li),
    :is(div.multiselect button),
    :where(ul.options),
    :is(ul.options > li.group-header) :global(svg) {
      transition: none;
    }
  }
</style>
