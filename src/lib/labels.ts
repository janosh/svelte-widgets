// Defaults for `labels` overrides; interpolated messages are functions for locale-specific
// word order and plural rules. Types derive from these records.
// Dedicated text props (e.g. Toc.title) and icons stay separate. Defaults overridden by props
// such as MultiSelect.select_all_disabled_title remain here for untranslated states.

// English plural of `noun`, used only by the defaults below — an override brings its own
// locale's rules, hence every count-bearing entry being a function.
const plural = (count: number, noun: string) => (count === 1 ? noun : `${noun}s`)

// keyed by ActionState; per-state icons live in ActionButton's separate `icons` prop
export const ACTION_BUTTON_LABELS = {
  ready: `Run`,
  pending: `Working…`,
  success: `Done`,
  error: `Failed`,
}
export type ActionButtonLabels = typeof ACTION_BUTTON_LABELS

export const BREADCRUMBS_LABELS = {
  // aria-label naming the <nav> landmark; an aria-label prop on the component wins
  nav: `Breadcrumb`,
  // aria-label on the ellipsis button that reveals the collapsed middle of a long trail
  expand: (count: number) => `Show ${count} hidden ${plural(count, `level`)}`,
}
export type BreadcrumbsLabels = typeof BREADCRUMBS_LABELS

export const BUTTON_GROUP_LABELS = {
  // aria-label on the sort-direction button, naming the current order and what a press does
  sort_ascending: `Sorted ascending, activate to sort descending`,
  sort_descending: `Sorted descending, activate to sort ascending`,
}
export type ButtonGroupLabels = typeof BUTTON_GROUP_LABELS

export const CODE_BLOCK_LABELS = {
  // aria-label on the header's copy button
  copy: `Copy code`,
  line_count: (count: number) => `(${count} ${plural(count, `line`)})`,
}
export type CodeBlockLabels = typeof CODE_BLOCK_LABELS

export const CODE_EDITOR_LABELS = {
  // visually hidden hint announced when the textarea takes focus
  keyboard_help: `Press Escape, then Tab to move focus away`,
  find: `Find`,
  replace: `Replace`,
  replace_all: `Replace all`,
  replacement: `Replacement`,
  match_case: `Match case`,
  whole_word: `Whole word`,
  previous_match: `Previous match`,
  next_match: `Next match`,
  close_search: `Close search`,
  go_to_line: `Go to line`,
  line_number: `Line number`,
  go: `Go`,
  no_matches: `No matches`,
  match_position: (position: number, total: number) => `${position} of ${total}`,
  // position is null for a selected match past the first `limit` (reached via Next)
  match_position_truncated: (position: number | null, limit: number) =>
    position === null
      ? `Match past ${limit} of ${limit}+ (first ${limit} shown)`
      : `${position} of ${limit}+ (first ${limit} shown)`,
}
export type CodeEditorLabels = typeof CODE_EDITOR_LABELS

export const CODE_EXAMPLE_LABELS = {
  show_code: `View code`,
  hide_code: `Close`,
  example: `Interactive example`, // placeholder of a `lazy` example
}
export type CodeExampleLabels = typeof CODE_EXAMPLE_LABELS

export const COLOR_INPUT_LABELS = {
  color: `Color`,
  picker: `Choose color`,
  hex: `Hex color`,
  opacity: `Opacity`,
  preset: (color: string) => `Use ${color}`,
  invalid: `Enter a valid hexadecimal color`,
  invalid_opacity: `Enter a whole percentage from 0 to 100`,
}
export type ColorInputLabels = typeof COLOR_INPUT_LABELS

export const COPY_BUTTON_LABELS = {
  // Icon-only by default; an empty string suppresses ActionButton's text. Set any of these
  // to show a label beside the icon. `pending` is absent: the in-flight copy reuses
  // ActionButton's own.
  ready: ``,
  success: ``,
  error: ``,
  // aria-label while the button's content shows no text; an aria-label prop wins
  name: `Copy to clipboard`,
}
export type CopyButtonLabels = typeof COPY_BUTTON_LABELS

// shared by the dialogs.svelte.ts helpers, none of which is a component with a `labels` prop
export const DIALOG_LABELS = {
  confirm: `OK`,
  cancel: `Cancel`,
  // accessible name of ask_prompt's text field when the caller names no other
  prompt_input: `Response`,
}
export type DialogLabels = typeof DIALOG_LABELS

export const DIFF_VIEW_LABELS = {
  diffing: (filename: string) => `Diffing ${filename}...`,
  prev_change: `Previous change`,
  next_change: `Next change`,
  side_by_side: `Side by side`,
  unified: `Unified`,
  // shown when the word-level refinement budget ran out before the whole diff was refined
  truncated: `Word-level highlighting is incomplete: the diff hit its refinement budget. Line-level changes are still exact.`,
  empty_file: `Empty file`,
  no_changes: `No changes`,
  // git's own marker for a side whose last line has no trailing newline
  no_newline: String.raw`\ No newline at end of file`,
  identical: (old_label: string, new_label: string, line_count: number) =>
    `${old_label} and ${new_label} are identical (${line_count} ${plural(line_count, `line`)}).`,
  diff_region: (old_label: string, new_label: string) =>
    `${old_label} → ${new_label} diff`,
  // label of the button that expands a collapsed run of unchanged lines
  unchanged_lines: (count: number) => `⋯ ${count} unchanged ${plural(count, `line`)}`,
}
export type DiffViewLabels = typeof DIFF_VIEW_LABELS

// out of alphabetical order because DRAGGABLE_PANE_LABELS seeds its own entry from this one
export const RESIZABLE_LABELS = {
  // accessible name of each drag handle; `edge` is the raw enum, so translate it here too
  handle: (edge: `top` | `right` | `bottom` | `left`) => `Resize from ${edge} edge`,
}
export type ResizableLabels = typeof RESIZABLE_LABELS

export const DRAGGABLE_PANE_LABELS = {
  reset_position: `Reset pane position`,
  pin_pane: `Keep pane open on outside clicks`,
  // close_pane titles both the header's close button and the toggle in its open state
  close_pane: `Close pane`,
  open_pane: `Open pane`,
  // handed to the `resizable` attachment, whose handles are focusable and get announced
  resize_handle: RESIZABLE_LABELS.handle,
}
export type DraggablePaneLabels = typeof DRAGGABLE_PANE_LABELS

export const FILE_DETAILS_LABELS = {
  open_all: `Open all`,
  close_all: `Close all`,
}
export type FileDetailsLabels = typeof FILE_DETAILS_LABELS

export const FIND_BAR_LABELS = {
  // `scope` is FindBar's `label` prop ('page', 'settings', ...). Names the search region
  // and, with an ellipsis, the input placeholder.
  find_in: (scope: string) => `Find in ${scope}`,
  prev_match: `Previous match`,
  next_match: `Next match`,
  // tooltip pairing a step button's label with its keyboard shortcut
  match_shortcut: (match_label: string, shortcut: string) =>
    `${match_label} (${shortcut})`,
  close: (scope: string) => `Close ${scope} search`,
  close_shortcut: `Close (Escape)`,
  // the two below are read by create_find_state, which builds the live-region status text
  no_matches: `No matches`,
  match_position: (position: number, total: number) => `${position} of ${total}`,
}
export type FindBarLabels = typeof FIND_BAR_LABELS

// key names mirror FullscreenButton's `icons` prop, so the two stay overridable in step
export const FULLSCREEN_BUTTON_LABELS = {
  enter: `Enter fullscreen`,
  exit: `Exit fullscreen`,
}
export type FullscreenButtonLabels = typeof FULLSCREEN_BUTTON_LABELS

// InfoTag also takes TAG_LABELS, which it hands to Tag
export const INFO_TAG_LABELS = {
  details: `Tag details`, // aria-label naming the hover popover shown for a `title`
}
export type InfoTagLabels = typeof INFO_TAG_LABELS

export const MULTI_SELECT_LABELS = {
  // chip overflow toggle rendered when max_visible_chips collapses selected chips
  more_chips: (hidden_count: number) => `+${hidden_count} more`,
  show_less: `show less`,
  // aria-label on the <ul> holding selected chips
  selected_options: `selected options`,
  // aria-label on the options listbox when the input has no aria-label(ledby) to share
  options: `options`,
  // composed from the remove_btn_title prop and the option's label
  remove_option: (remove_btn_title: string, option_label: string) =>
    `${remove_btn_title} ${option_label}`,
  // one title per reason the select-all row is disabled, and `select_all_disabled_title`'s
  // fallback; 'matching' scope needs local options, so load_options rules it out
  matching_scope_unavailable: `Matching select-all is only available with local options`,
  max_select_reached: (max_select: number) => `Maximum of ${max_select} options selected`,
  all_options_selected: `All options already selected`,
  group: (group_name: string) => `Group: ${group_name}`,
  group_count: (selected_count: number, total_count: number) =>
    selected_count > 0 ? `(${selected_count}/${total_count})` : `(${total_count})`,
  group_select_all: `Select all`,
  group_deselect_all: `Deselect all`,
  // aria-label on the per-option checkbox in keep_selected_in_dropdown='checkboxes' mode
  toggle_option: (option_label: string) => `Toggle ${option_label}`,
  loading_more: `Loading more options`,
  loading_failed: `Could not load options`,
  retry: `Retry`,
  // live-region announcements
  option_selected: (option_label: string) => `${option_label} selected`,
  option_removed: (option_label: string) => `${option_label} removed`,
  options_selected: (count: number) => `${count} ${plural(count, `option`)} selected`,
  options_removed: (count: number) => `${count} ${plural(count, `option`)} removed`,
  options_available: (count: number) => `${count} ${plural(count, `option`)} available`,
  // setCustomValidity text surfaced by the browser on failed form submit
  select_between: (min: number, max: number) =>
    `Please select between ${min} and ${max} options`,
  select_at_least: (min: number) => `Please select at least ${min} options`,
  select_an_option: `Please select an option`,
}
export type MultiSelectLabels = typeof MULTI_SELECT_LABELS

export const NAV_LABELS = {
  toggle_submenu: (route_label: string) => `Toggle ${route_label} submenu`,
}
export type NavLabels = typeof NAV_LABELS

export const PREV_NEXT_LABELS = { prev: `← Previous`, next: `Next →` }
export type PrevNextLabels = typeof PREV_NEXT_LABELS

// last-resort slider name, only when the row has no title, schema description or `setting` key
export const NUMBER_RANGE_INPUT_LABELS = {
  value: `Value`,
}
export type NumberRangeInputLabels = typeof NUMBER_RANGE_INPUT_LABELS

export const SETTINGS_SEARCH_LABELS = {
  clear_search: `Clear settings search`,
  // status-region text when the query matches no setting
  no_matches: (query: string) => `No settings match “${query}”.`,
}
export type SettingsSearchLabels = typeof SETTINGS_SEARCH_LABELS

export const SETTINGS_SECTION_LABELS = {
  explain: `Explain`,
  // aria-label on the Explain toggle; `open` is the state the button is currently in
  explain_toggle: (open: boolean, section_title: string) =>
    `${open ? `Hide` : `Show`} descriptions for ${section_title.toLowerCase()}`,
  reset: `Reset`,
  reset_section: (section_title: string) =>
    `Reset ${section_title.toLowerCase()} to defaults`,
  // title/aria-label of the per-row reset button injected when on_reset_key is set
  reset_key: (setting_key: string) => `Reset ${setting_key} to default`,
}
export type SettingsSectionLabels = typeof SETTINGS_SECTION_LABELS

export const SOURCE_LINKS_LABELS = {
  // native tooltip on each auto-linked <code>; `path` is repo-relative, no leading slash
  link_title: (path: string) => `Source: ${path}`,
}
export type SourceLinksLabels = typeof SOURCE_LINKS_LABELS

export const TAG_LABELS = {
  // the remove button's own text; its accessible name appends the tag's content to it
  remove: `Remove`,
}
export type TagLabels = typeof TAG_LABELS

// light/dark/system name the theme modes; switch_to receives whichever one a press selects
export const THEME_TOGGLE_LABELS = {
  light: `light`,
  dark: `dark`,
  system: `system (auto)`,
  switch_to: (mode_label: string) => `Switch to ${mode_label} theme`,
}
export type ThemeToggleLabels = typeof THEME_TOGGLE_LABELS

export const TOAST_LABELS = {
  dismiss: `Dismiss notification`,
  // visually hidden count of queued toasts waiting behind the visible one
  pending: (count: number) => `${count} more ${plural(count, `notification`)} pending`,
}
export type ToastLabels = typeof TOAST_LABELS

// Ignore explicit undefined overrides, which type-check without exactOptionalPropertyTypes.
export const merge_defaults = <Defaults extends object>(
  defaults: Defaults,
  overrides?: Partial<Defaults>,
): Defaults => {
  if (!overrides) return defaults
  const merged = { ...defaults }
  for (const [key, value] of Object.entries(overrides))
    if (value !== undefined) Reflect.set(merged, key, value)
  return merged
}
