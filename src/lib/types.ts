import type { Snippet } from 'svelte'
import type { FlipParams } from 'svelte/animate'
import type {
  ClassValue,
  HTMLAnchorAttributes,
  HTMLAttributes,
  HTMLInputAttributes,
} from 'svelte/elements'
import type { DismissConfig, TooltipOptions } from './attachments/index'
import type { IconData } from './icons/types'
import type { MultiSelectLabels } from './labels'

export type Option = string | number | ObjectOption

export type ActionState = `ready` | `pending` | `success` | `error`
export type ActionButtonContent<State extends ActionState = ActionState> = {
  state: State
  icon?: IconData
  text: string
  disabled: boolean
}
export type ActionButtonSnippetProps<Result = unknown> = ActionButtonContent & {
  result: Result | undefined
  error: unknown
}

export type TabItem<Value extends string = string> = {
  value: Value
  label?: string
  disabled?: boolean
}

export type AccordionItem<Value extends string = string> = TabItem<Value>

// Selection controls share one binding and callback; the mode determines their shape.
export type SelectionProps<Value = string> =
  | {
      mode?: `single`
      value?: Value | null
      on_change?: (value: Value | null) => void
    }
  | {
      mode: `multiple`
      value?: Value[]
      on_change?: (value: Value[]) => void
    }

export type ButtonGroupOption<Value extends string = string> = TabItem<Value> & {
  tooltip?: string
  icon?: IconData
  loading?: boolean // trailing spinner; pass false initially to reserve its width
}

// `option` styles the dropdown list, `selected` the list of selected options
export type OptionStyle = string | { option?: string; selected?: string }

export type ObjectOption = {
  label: string | number // user-displayed text
  value?: unknown // associated value; option identity falls back to label when null or undefined
  title?: string // on-hover tooltip
  disabled?: boolean // make this option unselectable
  disabled_title?: string // override labels.option_disabled for this option
  selected_title?: string // tooltip to display when this option is selected and hovered
  style?: OptionStyle
  group?: string // optional group name for grouping options in dropdown
  [key: string]: unknown // allow any other keys users might want
}

// Fields shared by CommandMenu actions and pages
export type CmdBase = {
  // Non-empty string, unique across the menu, including sections, nested pages and loaded
  // pages. Whitespace-only IDs are invalid. Labels may repeat.
  id: string
  label: string
  badge?: string
  description?: string
  disabled?: boolean
  group?: string
  keywords?: string[]
  metadata?: string | string[]
  shortcut?: string
} & Record<string, unknown>

export type CmdAction = CmdBase & { action: (label: string) => void }

// A CommandMenu entry that opens a nested page of its children instead of running
export type CmdPage<Action extends CmdAction = CmdAction> = CmdBase & {
  children: CmdEntry<Action>[]
}
export type CmdEntry<Action extends CmdAction = CmdAction> = Action | CmdPage<Action>

// A titled group of actions; selected makes it a radio group, with null for no selection.
export type CmdSection<Action extends CmdAction = CmdAction> = {
  title: string
  actions: readonly Action[]
  selected?: string | null
}

// What opened or closed a CommandMenu (or PageSearch): `shortcut` a trigger key combo or a
// non-Escape close key, `escape` Escape, `pointer` a backdrop click, `select` running an
// action, `programmatic` a change to the bound `open` or a direct dialog.close()
export type CommandMenuOpenVia = `shortcut` | `programmatic`
export type CommandMenuCloseVia = CommandMenuOpenVia | `escape` | `pointer` | `select`

// What opened or closed an ActionMenu: `trigger` the dropdown trigger, `contextmenu` a
// right-click, `pointer` a press outside, `select` choosing an item, `tab` Tab leaving the
// menu, `programmatic` a change to the bound `open`/`at`, a `disabled` flip or hidePopover()
export type ActionMenuOpenVia = `trigger` | `contextmenu` | `programmatic`
export type ActionMenuCloseVia =
  | Exclude<ActionMenuOpenVia, `contextmenu`>
  | `escape`
  | `pointer`
  | `select`
  | `tab`

export type PageSearchNavigateDetails = {
  query: string
  label: string
  description: string
}

export type PlaceholderConfig = {
  text: string
  persistent?: boolean // keep placeholder visible even when options are selected
}

export interface OptionListEvents<T extends Option = Option> {
  on_group_toggle?: (data: { group: string; collapsed: boolean }) => unknown
  on_collapse_all?: (data: { groups: string[] }) => unknown
  on_expand_all?: (data: { groups: string[] }) => unknown
  on_search?: (data: { search_text: string; matching_options: T[] }) => unknown // debounced
  on_activate?: (data: { option: T | null; index: number | null }) => unknown // keyboard nav
}

// What closed the dropdown: `select` covers close_dropdown_on_select and reaching max_select,
// `pointer` a press outside, `trigger` the expand icon, `shortcut` the `close` hotkey,
// `programmatic` a parent setting `open`
export type MultiSelectCloseVia =
  | `escape`
  | `tab`
  | `shortcut`
  | `select`
  | `blur`
  | `pointer`
  | `trigger`
  | `disabled`
  | `programmatic`

// What opened the dropdown: `pointer` a click on the already focused input or the component
// outside it, `trigger` the expand icon, `focus` focusing the input (also
// programmatically), `keyboard` Enter or an arrow key, `input` typing, `shortcut` the `open` hotkey,
// `programmatic` a parent setting `open`
export type MultiSelectOpenVia =
  | `pointer`
  | `trigger`
  | `focus`
  | `keyboard`
  | `input`
  | `shortcut`
  | `programmatic`

export interface MultiSelectEvents<
  T extends Option = Option,
> extends OptionListEvents<T> {
  on_open?: (data: { via: MultiSelectOpenVia }) => unknown
  on_close?: (data: { via: MultiSelectCloseVia }) => unknown
  on_add?: (data: { option: T; selected: T[] }) => unknown
  on_create?: (data: {
    option: T
  }) => false | T | undefined | Promise<false | T | undefined> // false rejects, T transforms, undefined accepts as-is
  on_remove?: (data: { option: T; selected: T[] }) => unknown
  on_remove_all?: (data: { options: T[] }) => unknown
  on_select_all?: (data: { options: T[]; scope?: SelectAllScope }) => unknown
  on_range_select?: (data: { added: T[]; from: T; to: T; selected: T[] }) => unknown
  on_reorder?: (data: { options: T[]; previous: T[] }) => unknown // drag-and-drop reorder
  on_change?: (data: {
    option?: T
    options?: T[]
    type: `add` | `remove` | `remove_all` | `select_all` | `range_select` | `reorder`
  }) => unknown
  on_max_reached?: (data: {
    selected: T[]
    max_select: number
    attempted_option: T
  }) => unknown // user tried to exceed max_select
  on_duplicate?: (data: { option: T }) => unknown // attempted duplicate when duplicates is false or 'case-insensitive'
  on_parsed_paste?: (data: {
    added: T[]
    rejected: T[]
    overflow: T[]
    raw_text: string
  }) => unknown
}

// Dynamic options loading (https://github.com/janosh/svelte-widgets/discussions/342)
export interface LoadOptionsParams {
  search: string
  offset: number
  limit: number
  signal?: AbortSignal
}

export interface LoadOptionsResult<T extends Option = Option> {
  options: T[]
  has_more: boolean
  replace?: boolean // Replace loaded options with an ordered snapshot instead of appending.
  error?: Error // Display partial results alongside Retry.
}

export type LoadOptionsFn<T extends Option = Option> = (
  params: LoadOptionsParams,
) => Promise<LoadOptionsResult<T>>

export interface LoadOptionsConfig<T extends Option = Option> {
  fetch: LoadOptionsFn<T>
  debounce_ms?: number // default: 300
  batch_size?: number // default: 50
  on_open?: boolean // default: true
}

export type LoadOptions<T extends Option = Option> =
  | LoadOptionsFn<T>
  | LoadOptionsConfig<T>

export type FormSerialize<T extends Option = Option> = (selected: T[]) => string | null

// passed to before_input+after_input snippets
type InputSnippetProps<T extends Option = Option> = Pick<
  MultiSelectProps<T>,
  `disabled` | `invalid` | `id` | `open` | `required` | `search_text`
> & { selected: T[]; placeholder: string | null }
type UserMsgProps = {
  search_text: string
  msg_type: `dupe` | `create` | `no-match`
  msg: string
}
export type GroupHeaderProps<T extends Option = Option> = {
  group: string
  options: T[]
  collapsed: boolean
}

// shape of one option group in the dropdown
export type GroupedOptions<T extends Option = Option> = {
  group: string | null
  options: T[]
  collapsed: boolean
}

export interface OptionListSnippets<T extends Option = Option> {
  children?: Snippet<[{ option: T; idx: number; type: `option` | `selected` }]>
  option?: Snippet<
    [{ option: T; idx: number; selected: boolean; active: boolean; disabled: boolean }]
  >
  group_header?: Snippet<[GroupHeaderProps<T>]>
}

export interface MultiSelectSnippets<
  T extends Option = Option,
> extends OptionListSnippets<T> {
  // icon marking the input as expandable into a dropdown; placed by expand_icon_position
  expand_icon?: Snippet<[{ open: boolean; disabled: boolean }]>
  before_input?: Snippet<[InputSnippetProps<T>]>
  after_input?: Snippet<[InputSnippetProps<T>]>
  spinner?: Snippet
  disabled_icon?: Snippet
  selected_item?: Snippet<[{ option: T; idx: number }]>
  remove_icon?: Snippet<
    [{ option: T; is_remove_all: false } | { option?: undefined; is_remove_all: true }]
  >
  user_msg?: Snippet<[UserMsgProps]>
}

export interface PortalParams {
  // portal the dropdown to document.body; honored at runtime, so toggling portals or
  // un-portals the open dropdown in place
  active?: boolean
  // `auto` (default) sits below the input and flips above when it would overflow the
  // viewport bottom and there is more space above
  placement?: `auto` | `bottom` | `top`
}

export type SelectAllScope = `visible` | `matching`

// Why the select-all row is disabled, handed to `select_all_disabled_title`. The booleans name
// the reason; `default_title` lets a callback wrap the default instead of rebuilding it.
export interface SelectAllDisabledState {
  max_reached: boolean
  max_select: number | null
  selected_count: number
  all_selectable_selected: boolean
  matching_scope_unavailable: boolean
  default_title: string
}

type InputEventProp = Extract<keyof HTMLInputAttributes, `on${string}`>
export type InputProps = Omit<HTMLInputAttributes, InputEventProp>
// attributes for an inner element; event handlers stay internal since the component's own win
export type ElementProps<E extends EventTarget> = Omit<
  HTMLAttributes<E>,
  Extract<keyof HTMLAttributes<E>, `on${string}`>
>

export interface OptionListProps<T extends Option = Option>
  extends
    OptionListEvents<T>,
    OptionListSnippets<T>,
    Omit<HTMLAttributes<HTMLDivElement>, `children` | `placeholder`> {
  active_index?: number | null
  active_option?: T | null
  // false (MultiSelect default): a typed non-empty search activates its first enabled match
  // once rendered (late loader results too); true: also on open, on empty text and when the
  // active option disappears
  auto_active_first_option?: boolean
  autocomplete?: HTMLInputAttributes[`autocomplete`]
  auto_scroll?: boolean
  disabled?: boolean
  // Unique option key, default value ?? label for objects and the primitive otherwise.
  key?: (opt: T) => unknown
  filter_func?: (opt: T, search_text: string) => boolean
  fuzzy?: boolean // fuzzy (default) vs substring matching
  highlight_matches?: boolean
  id?: string | null
  input?: HTMLInputElement | null
  input_props?: InputProps
  inputmode?: HTMLInputAttributes[`inputmode`] | null
  // i18n overrides, shallow-merged over MULTI_SELECT_LABELS (see labels.ts)
  labels?: Partial<MultiSelectLabels>
  // class for the keyboard-active option row: a state, which li_option_props can't express
  li_active_option_class?: ClassValue
  // `style` merges after each option's own `style` field
  li_option_props?: ElementProps<HTMLLIElement>
  loading?: boolean
  matching_options?: T[]
  max_options?: number | undefined
  // Render only rows near the scroll viewport. `item_height` (px, default 30, group headers
  // included, rendered rows are pinned to it) and `overscan` (extra rows each side, default 10) tune it. Groups work, but
  // not with sticky_group_headers: a header outside the render window cannot stay pinned.
  virtual_list?: boolean | { item_height?: number; overscan?: number }
  options?: T[] // static options, or omit when using load_options
  outer_div?: HTMLDivElement | null
  pattern?: string | null
  placeholder?: string | PlaceholderConfig | null
  search_text?: string
  style?: string | null
  ul_options_props?: ElementProps<HTMLUListElement>
  load_options?: LoadOptions<T>
  load_error?: Error | null // bindable, cleared on retry or a new search
  // Option grouping feature (https://github.com/janosh/svelte-widgets/issues/135)
  collapsible_groups?: boolean // enable click-to-collapse groups
  collapsed_groups?: Set<string> // externally controlled collapsed state (bindable)
  ungrouped_position?: `first` | `last` // where to render options without a group
  // group order: 'none' (default, source order), alphabetical 'asc'/'desc', or a comparator
  group_sort_order?: `none` | `asc` | `desc` | ((a: string, b: string) => number)
  search_expands_collapsed_groups?: boolean // auto-expand collapsed groups when search matches their options
  search_matches_groups?: boolean // include group name in search matching
  keyboard_expands_collapsed_groups?: boolean // auto-expand collapsed groups when navigating with arrow keys
  sticky_group_headers?: boolean // keep group headers visible at top when scrolling
  li_group_header_props?: ElementProps<HTMLLIElement>
  // Programmatic group control (exposed via bindable)
  collapse_all_groups?: () => void
  expand_all_groups?: () => void
}

interface MultiSelectBaseProps<T extends Option = Option>
  extends OptionListProps<T>, MultiSelectEvents<T>, MultiSelectSnippets<T> {
  breakpoint?: number // wider screens count as desktop, narrower as mobile
  expand_icon_position?: `left` | `right` | `none`
  close_dropdown_on_select?: boolean | `if-mobile` | `retain-focus`
  form_input?: HTMLInputElement | null
  form_serialize?: FormSerialize<T>
  invalid?: boolean
  name?: string | null
  open?: boolean
  // Mostly reaches portalled dropdowns: an outside press blurs the focused input, which
  // already closes an in-place dropdown before any click. See dismiss_on_outside_press.
  dismiss_on?: DismissConfig[`dismiss_on`]
  required?: boolean | number
  reset_filter_on_add?: boolean
  portal?: PortalParams
  // Keyboard shortcuts for common actions
  shortcuts?: Partial<KeyboardShortcuts>
  create_option_msg?:
    | string
    | ((state: {
        search_text: string
        selected: T[]
        options: T[]
        matching_options: T[]
      }) => string)
    | null
  allow_user_options?: boolean | `append`
  // false (default) blocks dupes case-sensitively, true allows all, 'case-insensitive'
  // also blocks case variants
  duplicates?: boolean | `case-insensitive`
  // keep selected options in the dropdown, marked either by a left border and background
  // ('plain') or a checkbox prefix ('checkboxes')
  keep_selected_in_dropdown?: false | `plain` | `checkboxes`
  // `style` merges after each option's own `selected` style
  li_selected_props?: ElementProps<HTMLLIElement>
  li_user_msg_props?: ElementProps<HTMLLIElement>
  // class for the user message row while it is keyboard-active
  li_active_user_msg_class?: ClassValue
  max_select_msg?: ((current: number, max: number) => string) | null
  max_select_msg_props?: ElementProps<HTMLSpanElement>
  // Chips rendered before the rest collapse into a "+N more" toggle; null (default) renders
  // all. Ignored unless selected_display="chips"; keyboard chip navigation auto-expands.
  max_visible_chips?: number | null
  min_select?: number | null // null means there is no lower limit for selected.length
  parse_paste?: (text: string) => T[]
  sort_selected?: boolean | ((op1: T, op2: T) => number)
  selected_options_draggable?: boolean
  range_select?: boolean
  ul_selected_props?: ElementProps<HTMLUListElement>
  // Select all feature
  select_all_option?: boolean | string // enable select all; if string, use as label
  select_all_scope?: SelectAllScope
  select_all_disabled_title?: string | ((state: SelectAllDisabledState) => string) | null
  li_select_all_props?: ElementProps<HTMLLIElement>
  // flip animation for selected options; { duration: 0 } disables
  // (https://github.com/janosh/svelte-widgets/issues/356)
  selected_flip_params?: FlipParams
  group_select_all?: boolean // per-group header select/deselect-all toggle
}

export type MultiSelectProps<T extends Option = Option> = MultiSelectBaseProps<T> &
  (
    | {
        mode: `single`
        value?: T | null
        max_select?: never
        selected_display?: `chips` | `input`
      }
    | {
        mode?: `multiple`
        value?: T[]
        max_select?: number | null
        // summary: one plain "N of M selected" line instead of chips, for long selections
        selected_display?: `chips` | `summary`
      }
  )

// "modifier+...+key" with modifiers ctrl, shift, alt, meta, cmd (e.g. 'ctrl+shift+a');
// null disables. Evaluated BEFORE built-in handlers (Enter, Escape, arrows, Backspace), so
// shortcuts={{ open: 'enter' }} deliberately overrides Enter's select.
export interface KeyboardShortcuts {
  select_all?: string | null // default: null (opt-in, e.g. 'ctrl+a')
  clear_all?: string | null // default: 'ctrl+backspace' (meta+backspace on Mac)
  open?: string | null // default: null (use existing behavior)
  close?: string | null // default: null (Escape already works)
}

// Navigation components use explicit labels and native link attributes.
export type LinkItem = Pick<HTMLAnchorAttributes, `target` | `rel` | `title`> & {
  href: string
  label: string
}
// A trail level navigates by href, by its own onclick, or through Breadcrumbs' on_navigate,
// so router-free views (a file browser, a wizard) need no URLs. Extra fields reach snippets.
export type BreadcrumbItem = Omit<LinkItem, `href`> & {
  href?: string
  onclick?: (event: MouseEvent) => void
  icon?: IconData
}
type NavDetails = Omit<LinkItem, `href`> & {
  disabled?: boolean
  tooltip?: string | Omit<TooltipOptions, `disabled`>
  class?: ClassValue
  style?: string
  [key: string]: unknown
}
// `section` on submenu links: a run of links sharing one gets a heading above its first link
export type NavLink = NavDetails & { href: string; children?: never; section?: string }
// Omit href for a heading without a destination; children contain only submenu links.
export type NavGroup = NavDetails & { href?: string; children: readonly NavLink[] }
// What opened or closed Nav's mobile menu: `trigger` the burger button, `pointer` a press
// outside, `select` a followed link, `programmatic` a change to the bound `open`
export type NavOpenVia = `trigger` | `programmatic`
export type NavCloseVia = NavOpenVia | `escape` | `pointer` | `select`
export type NavRoute =
  | ((NavLink | NavGroup) & { align?: `left` | `right`; separator?: false })
  | { separator: true }

// === Toc ===
export type CollapseMode = boolean | `h${2 | 3 | 4 | 5 | 6}`
// What opened or closed the mobile ToC: `trigger` the toggle button, `pointer` a click
// outside, `select` a ToC item, `programmatic` a change to the bound `open`
export type TocOpenVia = `trigger` | `programmatic`
export type TocCloseVia = TocOpenVia | `escape` | `pointer` | `tab` | `select`
export type TocHeadingData = { id: string; level: number; title: string }

// === Footer ===
export type FooterLink = LinkItem & {
  icon?: IconData
}

export type Subpage = LinkItem & { description: string; icon?: IconData }

// === ContributorList ===
// structural, so a GitHub API response satisfies it without a cast
export interface Contributor {
  login: string
  avatar_url: string
  html_url: string
}

export type FileRejection = { file: File; reason: `type` | `size` | `count` }

export type TreeNode = {
  id: string
  label: string
  children?: readonly TreeNode[]
  load?: (signal: AbortSignal) => Promise<readonly TreeNode[]>
  disabled?: boolean
}

// What opened or closed a Popover: `trigger` a click on it or a hover/focus enter/leave,
// `pointer` a press outside, `programmatic` a change to the bound `open`
export type PopoverOpenVia = `trigger` | `programmatic`
export type PopoverCloseVia = PopoverOpenVia | `pointer` | `escape`

// What opened or closed a DraggablePane: `trigger` its toggle button, `close` the pane's
// close button, `pointer` a press outside, `programmatic` a change to the bound `open`
export type DraggablePaneOpenVia = `trigger` | `programmatic`
export type DraggablePaneCloseVia = DraggablePaneOpenVia | `close` | `pointer` | `escape`

// Attributes Popover hands its `trigger` snippet to spread, so consumers keep their own markup
export type PopoverTriggerProps = {
  onclick?: (event: MouseEvent) => void
  onmouseenter?: (event: MouseEvent) => void
  onmouseleave?: (event: MouseEvent) => void
  onfocusin?: (event: FocusEvent) => void
  onfocusout?: (event: FocusEvent) => void
  'aria-expanded': boolean
  'aria-haspopup': `dialog` | `menu` | `listbox` | `tree` | `grid`
  'aria-controls': string | undefined
}

// Attributes ActionMenu hands its `trigger` snippet to spread
export type ActionMenuTriggerProps = {
  onclick: (event: MouseEvent) => void
  'aria-controls': string | undefined
  'aria-expanded': boolean
  'aria-haspopup': `menu`
  'aria-disabled': boolean | undefined
}

// One ShortcutsList row: `keys` in the hotkey grammar (format_shortcut renders them), several
// alternatives joined by ` / `. `keys_label` replaces the rendered keys for gestures the grammar
// can't spell (e.g. `⌘/Ctrl + scroll`, `0-9`).
export type ShortcutEntry = {
  keys: string | readonly string[]
  label: string
  keys_label?: string
}

// One InfoCard row. `label` and string values are trusted HTML. A row without a value is
// hidden. `format` overrides the card's number formatter.
export type InfoCardItem = {
  label: string
  value?: string | number | readonly number[] | null
  unit?: string
  format?: (num: number) => string
  tooltip?: string
}

// One StatGrid tile
export interface StatItem {
  label: string
  value: string | number
  unit?: string
  delta?: number
  // Direction alone does not imply improvement (e.g. increasing cost or latency).
  delta_tone?: `positive` | `negative`
  hint?: string
}
