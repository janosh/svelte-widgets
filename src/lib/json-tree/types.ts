import { createContext, type Snippet } from 'svelte'
import type { JsonTreeLabels } from '../labels.ts'
import type { GhostEntry } from './utils.ts'

// Value type classification for rendering and styling
export type JsonValueType =
  | `string`
  | `number`
  | `boolean`
  | `null`
  | `undefined`
  | `object`
  | `array`
  | `date`
  | `regexp`
  | `map`
  | `set`
  | `symbol`
  | `bigint`
  | `error`
  | `function`

// Props for the main JsonTree component
export interface JsonTreeProps {
  // The data to display - can be any JSON-serializable value
  value: unknown
  // Optional label for the root node (if undefined, no root label shown)
  root_label?: string
  // Number of levels to expand by default (default: 2)
  default_fold_level?: number
  // Auto-collapse arrays longer than this (default: 10)
  auto_fold_arrays?: number
  // Auto-collapse objects with more keys than this (default: 20)
  auto_fold_objects?: number
  // Bindable set of collapsed paths for external control
  collapsed_paths?: Set<string>
  // Optional UI elements; omitted flags default to true. Basic folding stays available.
  ui?: { header?: boolean; path?: boolean; node_actions?: boolean; size_hints?: boolean }
  // Show type annotations next to values (default: false)
  show_data_types?: boolean
  // Show numeric indices for array items (default: true)
  show_array_indices?: boolean
  // Sort object keys alphabetically (default: false)
  sort_keys?: boolean
  // Maximum string length before truncation (default: 200)
  max_string_length?: number
  // Highlight values that change between renders (default: true)
  highlight_changes?: boolean
  // Callback when a node is selected/clicked
  on_select?: (path: string, value: unknown) => void
  // Callback when a value is copied
  on_copy?: (path: string, value: string) => void
  // Custom filename for JSON download (default: "data-YYYY-MM-DD.json")
  download_filename?: string
  // Optional value to diff against - highlights additions, removals, and changes
  compare_value?: unknown
  // Enable inline editing of leaf values (double-click to edit)
  editable?: boolean
  // Callback when a value is edited inline (path, new_value, old_value)
  on_change?: (path: string, new_value: unknown, old_value: unknown) => void
  // Extra content behind a node's key, e.g. a badge (not on removed diff rows). Clicks bubble to
  // the row and select it unless stopped
  node_extra?: Snippet<[path: string]>
  // i18n overrides, shallow-merged over JSON_TREE_LABELS (see labels.ts)
  labels?: Partial<JsonTreeLabels>
}

// Context shared with child components (state + methods)
export interface JsonTreeContext {
  settings: {
    default_fold_level: number
    auto_fold_arrays: number
    auto_fold_objects: number
    show_data_types: boolean
    show_array_indices: boolean
    sort_keys: boolean
    max_string_length: number
    highlight_changes: boolean
    editable: boolean
    ui: NonNullable<JsonTreeProps['ui']>
  }
  msg: JsonTreeLabels // JSON_TREE_LABELS merged with the tree's `labels` prop
  node_extra: JsonTreeProps['node_extra']
  current_match_path: string | null
  focused_path: string | null
  selected_paths: Set<string>
  shown_counts: Map<string, number>
  // per-path membership tests, re-running a node only when its own path's answer changes
  has_collapsed: (path: string) => boolean
  has_force_expanded: (path: string) => boolean
  is_current_match: (path: string) => boolean
  is_focused: (path: string) => boolean
  has_selected: (path: string) => boolean
  diff_map: Map<string, DiffEntry> | null
  ghost_map: Map<string, GhostEntry[]>
  prev_values: Map<string, unknown>
  toggle_collapse: (path: string, is_currently_collapsed: boolean) => void
  toggle_collapse_recursive: (path: string, collapse: boolean) => void
  collapse_children_only: (path: string) => void
  set_focused: (path: string | null) => void
  toggle_select: (path: string, shift: boolean) => void
  // anchor: the clicked element, whose right edge the copy feedback sits beside
  copy_value: (
    path: string,
    value: unknown,
    anchor: EventTarget | null | undefined,
  ) => Promise<void>
  copy_path: (path: string, anchor: EventTarget | null | undefined) => Promise<void>
  show_context_menu: (
    event: MouseEvent,
    path: string,
    value: unknown,
    expandable: boolean,
    is_collapsed: boolean,
  ) => void
  on_change?: (path: string, new_value: unknown, old_value: unknown) => void
}

export const [get_json_tree_context, set_json_tree_context] =
  createContext<JsonTreeContext>()

// Single entry in a diff result (one path that differs between old and new)
export interface DiffEntry {
  status: `added` | `removed` | `changed`
  path: string
  old_value?: unknown
  new_value?: unknown
}
