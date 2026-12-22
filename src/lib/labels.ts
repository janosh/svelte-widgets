// Defaults for each component's `labels` prop, the one place its built-in English text is
// overridden; interpolated messages are functions for locale-specific word order and plural
// rules. Types derive from these records. Consumer content (e.g. Toc.title, a per-option
// `disabled_title`, MultiSelect's per-state `create_option_msg`) and icons stay separate props.

import { plural } from './internal/plural.ts'

// Top-level spreads retain the source labels in unrelated component bundles.
/* #__NO_SIDE_EFFECTS__ */ function combine<Base extends object, Extra extends object>(
  base: Base,
  extra: Extra,
) {
  return { ...base, ...extra }
}

// keyed by ActionState; per-state icons live in ActionButton's separate `icons` prop
export const ACTION_BUTTON_LABELS = {
  ready: `Run`,
  pending: `Working…`,
  success: `Done`,
  error: `Failed`,
}
export type ActionButtonLabels = typeof ACTION_BUTTON_LABELS

export const ACTION_MENU_LABELS = {
  // aria-label naming the menu; an aria-label or aria-labelledby prop wins
  menu: `Actions`,
}
export type ActionMenuLabels = typeof ACTION_MENU_LABELS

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
  previous_change: `Previous change`,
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

// accessible name of each drag handle; `edge` is the raw enum, so translate it here too
const resize_handle = (edge: `top` | `right` | `bottom` | `left`) =>
  `Resize from ${edge} edge`
export const RESIZABLE_LABELS = { handle: resize_handle }
export type ResizableLabels = typeof RESIZABLE_LABELS

export const DRAGGABLE_PANE_LABELS = {
  reset_position: `Reset pane position`,
  pin_pane: `Keep pane open on outside clicks`,
  // close_pane titles both the header's close button and the toggle in its open state
  close_pane: `Close pane`,
  open_pane: `Open pane`,
  // aria-label naming the pane dialog; an aria-label in pane_props wins
  pane: `Draggable pane`,
  // handed to the `resizable` attachment, whose handles are focusable and get announced
  resize_handle,
}
export type DraggablePaneLabels = typeof DRAGGABLE_PANE_LABELS

// the file name field and destination choice above an export pane's formats
export const EXPORT_DESTINATION_LABELS = {
  file_name: `File name`,
  file_name_title: `Base file name; the selected format adds its extension`,
  // shown in place of an unusable file name
  filename_empty: `Enter a file name.`,
  filename_separator: `Enter a name without path separators; choose the folder below.`,
  save_to: `Save to`,
  downloads: `Downloads`,
  save_as: `Ask each time`,
  choose_folder: `Choose folder…`,
}
export type ExportDestinationLabels = typeof EXPORT_DESTINATION_LABELS

const EXPORT_FORMAT_NAMES: Record<string, string> = {
  webp: `WebP`,
  md: `Markdown`,
  tex: `LaTeX`,
}
export const EXPORT_PANEL_LABELS = combine(EXPORT_DESTINATION_LABELS, {
  // titles of the standard sections and names of their formats (see export_sections)
  image: `Image`,
  data: `Data`,
  format: (format: string): string => EXPORT_FORMAT_NAMES[format] ?? format.toUpperCase(),
  // aria-label and tooltip of each format's buttons
  download: (format: string) => `Download ${format}`,
  copy: (format: string) => `Copy ${format} to clipboard`,
  copied: `Copied!`,
  copy_failed: `Copy failed`,
  // appended to a raster format's download tooltip
  at_dpi: (dpi: number) => `(${dpi} DPI)`,
  dpi: `DPI`,
  dpi_title: `Resolution of PNG, WebP and JPEG in dots per inch`,
  background: `Background`,
  background_title: `Paint the page's background behind the figure (default: transparent)`,
  // aria-labels of the hover popovers holding a section's or format's hint
  section_details: `Export section details`,
  format_details: `Export format details`,
})
export type ExportPanelLabels = typeof EXPORT_PANEL_LABELS

export const FILE_DETAILS_LABELS = {
  toggle_all: `Toggle all`, // title of the open/close-all button
  open_all: `Open all`,
  close_all: `Close all`,
}
export type FileDetailsLabels = typeof FILE_DETAILS_LABELS

// Shared with FileInput
export const TASK_STATUS_LABELS = { cancel: `Cancel`, retry: `Retry` }
export type TaskStatusLabels = typeof TASK_STATUS_LABELS

export const FILE_INPUT_LABELS = combine(
  {
    // visible text of the picker's <label>, which also names the file input
    choose: `Choose files or drop them here`,
    remove: `Remove`, // the per-file remove button's own text
    remove_file: (file_name: string) => `Remove ${file_name}`, // and its accessible name
    // shown after each rejected file's name, keyed by `rejected_${FileRejection['reason']}`
    rejected_type: `File type not accepted`,
    rejected_size: `File too large`,
    rejected_count: `Too many files`,
    processing: `Processing files`, // TaskStatus label while on_files runs
  },
  TASK_STATUS_LABELS,
)
export type FileInputLabels = typeof FILE_INPUT_LABELS

export const FIND_BAR_LABELS = {
  // `scope` is FindBar's `label` prop ('page', 'settings', ...). Names the search region
  // and, with an ellipsis, the input placeholder.
  find_in: (scope: string) => `Find in ${scope}`,
  previous_match: `Previous match`,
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

export const JSON_TREE_LABELS = {
  // aria-label naming the tree; an aria-label or aria-labelledby prop on JsonTree wins
  tree: `JSON tree viewer`,
  search: `Search keys and values`, // the search input's aria-label
  search_placeholder: `Search keys and values...`,
  clear_search: `Clear search (Esc)`,
  previous_match: `Previous match (Shift+F3)`,
  next_match: `Next match (F3)`,
  match_position: (position: number, total: number) => `${position} of ${total}`,
  // header toggle titles, named by what a press does
  show_data_types: `Show data types`,
  hide_data_types: `Hide data types`,
  show_array_indices: `Show array indices`,
  hide_array_indices: `Hide array indices`,
  expand_all: `Expand all`,
  collapse_all: `Collapse all`,
  collapse_to_level: (level: number) => `Collapse to level ${level}`,
  copy_json: `Copy JSON to clipboard`,
  download_json: `Download as JSON file`,
  copy_focused_path: `Click to copy path`, // title of the focused-path breadcrumb
  // copy confirmation toast (also announced)
  copied: `Copied!`,
  copy_failed: `Copy failed`,
  // pinned-paths panel
  pinned: (count: number) => `Pinned (${count})`,
  clear_pinned: `Clear`,
  copy_pinned_value: `Click to copy value`,
  unpin: `Unpin`, // the unpin button's title
  unpin_path: (path: string) => `Unpin ${path}`, // and its accessible name
  // right-click menu: its aria-label, then its items
  node_actions: `JSON node actions`,
  copy_value: `Copy value`,
  copy_path: `Copy path`,
  expand_children: `Expand all children`,
  collapse_children: `Collapse all children`,
  pin_this_path: `Pin this path`,
  unpin_this_path: `Unpin this path`,
  // per-node controls
  expand_node: `Expand`,
  collapse_node: `Collapse`,
  collapse_to_this_level: `Collapse children to this level`,
  circular: `[Circular]`, // stands in for a value that contains itself
  // collapsed previews: an object's key count (wrapped in braces) and an unnamed function's
  // name (as in `ƒ anonymous()`)
  n_keys: (count: number) => `${count} ${plural(count, `key`)}`,
  anonymous_function: `anonymous`,
  // paging buttons of a container with more children than fit in one page
  show_previous: (count: number) => `Show previous ${count}`,
  show_more: (count: number) => `Show ${count} more`,
  show_all: (count: number) => `Show all ${count}`,
  // leaf values
  edit_hint: `Double-click to edit`, // title of an editable leaf
  open_url: `Open URL in new tab`,
  show_full_string: `Show full string`,
  collapse_string: `Collapse string`,
}
export type JsonTreeLabels = typeof JSON_TREE_LABELS

export const MULTI_SELECT_LABELS = {
  // chip overflow toggle rendered when max_visible_chips collapses selected chips
  more_chips: (hidden_count: number) => `+${hidden_count} more`,
  show_less: `show less`,
  // selected_display="summary" text. Both count distinct keys: option_count is `options`
  // plus selected entries outside them; with duplicates, a repeated option counts once
  selected_summary: (selected_count: number, option_count: number) =>
    `${selected_count} of ${option_count} selected`,
  // aria-label on the <ul> holding selected chips
  selected_options: `selected options`,
  // aria-label on the options listbox when the input has no aria-label(ledby) to share
  options: `options`,
  // dropdown message rows; an empty string hides the row
  no_matches: `No matching options`,
  duplicate_option: `This option is already selected`,
  // native tooltips: a disabled option (whose own `disabled_title` wins) and the disabled input
  option_disabled: `This option is disabled`,
  input_disabled: `This input is disabled`,
  // titles of the per-chip and remove-all buttons
  remove_option: (option_label: string) => `Remove ${option_label}`,
  remove_all: `Remove all`,
  // one title per reason the select-all row is disabled, and `select_all_disabled_title`'s
  // fallback; 'matching' scope needs local options, so load_options rules it out
  matching_scope_unavailable: `Matching select-all is only available with local options`,
  max_select_reached: (max_select: number) => `Maximum of ${max_select} options selected`,
  all_options_selected: `All options already selected`,
  group: (group_name: string) => `Group: ${group_name}`,
  // titles of the collapsible group header's chevron toggle
  collapse_group: `Collapse group`,
  expand_group: `Expand group`,
  group_count: (selected_count: number, total_count: number) =>
    selected_count > 0 ? `(${selected_count}/${total_count})` : `(${total_count})`,
  // select-all row text when select_all_option is `true` rather than a string, and once
  // every option is selected (the row then deselects them all)
  select_all: `Select all`,
  deselect_all: `Deselect all`,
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

// out of alphabetical order: CommandMenu's option list reads the MultiSelect entries it shares
// (loading, retry, groups, disabled options, the no-match row)
export const COMMAND_MENU_LABELS = combine(MULTI_SELECT_LABELS, {
  menu: `Command menu`, // aria-label naming the dialog
  search: `Search commands`, // the search input's aria-label; an input_props one wins
  search_placeholder: `Type a command…`,
  no_matches: `No matching commands`,
  pages: `Command pages`, // aria-label of the nested-page breadcrumb
  root: `All commands`, // breadcrumb button back to the top level
  opens_page: `opens a page`, // screen-reader cue on entries that open a nested page
})
export type CommandMenuLabels = typeof COMMAND_MENU_LABELS

// PageSearch is a CommandMenu over a site's pages, so it only rewords CommandMenu's defaults
export const PAGE_SEARCH_LABELS = combine(COMMAND_MENU_LABELS, {
  menu: `Site search`,
  search: `Site search`,
  search_placeholder: `Search every page...`,
  no_matches: `No matching pages`,
})
export type PageSearchLabels = typeof PAGE_SEARCH_LABELS

export const NAV_LABELS = {
  // aria-label on the mobile burger button; an aria-label in burger_props wins
  toggle_menu: `Toggle navigation menu`,
  toggle_submenu: (route_label: string) => `Toggle ${route_label} submenu`,
}
export type NavLabels = typeof NAV_LABELS

export const PREV_NEXT_LABELS = { previous: `← Previous`, next: `Next →` }
export type PrevNextLabels = typeof PREV_NEXT_LABELS

// last-resort slider name, only when the row has no title, schema description or `setting` key
export const NUMBER_RANGE_INPUT_LABELS = { value: `Value` }
export type NumberRangeInputLabels = typeof NUMBER_RANGE_INPUT_LABELS

// `range_label` is RangeSlider's `label` prop, the visible name of the whole control.
// lower/upper title the number fields; endpoint names each thumb and number field.
export const RANGE_SLIDER_LABELS = {
  lower: `Minimum`,
  upper: `Maximum`,
  endpoint: (range_label: string, end_label: string) => `${range_label} ${end_label}`,
}
export type RangeSliderLabels = typeof RANGE_SLIDER_LABELS

// `item` is SequenceControls' `item_name` prop (`step`, `frame`, ...)
export const SEQUENCE_CONTROLS_LABELS = {
  play: `Play`,
  pause: `Pause`,
  previous: (item: string) => `Previous ${item}`,
  next: (item: string) => `Next ${item}`,
  step_input: (item: string) => `${item} input`,
  step_input_title: (item: string) => `Enter ${item} number to jump to`,
  // `count` is the item count already formatted (e.g. `1.2k`)
  total: (count: string, item: string) => `${count} total ${item}s`,
  slider_title: (item: string) => `Drag to navigate ${item}s`,
  // slider aria-valuetext, 1-based; an aria_valuetext prop wins
  position: (position: number, count: number) => `${position} of ${count}`,
  fps: `FPS`,
  fps_title: (fps: string) => `Frame rate: ${fps} fps`,
}
export type SequenceControlsLabels = typeof SEQUENCE_CONTROLS_LABELS

export const SETTINGS_SEARCH_LABELS = {
  // the field's visible <label>, or with trigger='icon' its and the trigger's aria-label
  search: `Search settings`,
  search_placeholder: `Search settings`,
  clear_search: `Clear settings search`,
  // status-region text when the query matches no setting
  no_matches: (query: string) => `No settings match “${query}”.`,
}
export type SettingsSearchLabels = typeof SETTINGS_SEARCH_LABELS

export const SETTINGS_SECTION_LABELS = {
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

export const SPLIT_PANE_LABELS = {
  // aria-label naming the separator; an aria-label prop on the component wins
  separator: `Resize panes`,
  separator_title: `Drag to resize panes`, // its native tooltip
  // aria-valuetext of the separator, in pixel or ratio mode or while collapsed
  pixels: (value: number) => `${value} pixels`,
  percent: (value: number) => `${value}%`,
  collapsed: `Collapsed`,
}
export type SplitPaneLabels = typeof SPLIT_PANE_LABELS

export const STATUS_MESSAGE_LABELS = { dismiss: `Dismiss message` }
export type StatusMessageLabels = typeof STATUS_MESSAGE_LABELS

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

// the mobile toggle stays put and becomes the close button while open, so it has two names
export const TOC_LABELS = {
  open: `Open table of contents`,
  close: `Close table of contents`,
}
export type TocLabels = typeof TOC_LABELS

// name (and tooltip) of a branch's toggle button, given the branch's label
export const TREE_VIEW_LABELS = {
  collapse: (label: string) => `Collapse ${label}`,
  expand: (label: string) => `Expand ${label}`,
}
export type TreeViewLabels = typeof TREE_VIEW_LABELS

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
