import {
  type ActionMenu,
  type MultiSelectProps,
  type Accordion,
  type ButtonGroup,
  type ButtonGroupOption,
  type TreeView,
  type LoadOptionsResult,
  type Nav,
  type RangeSlider,
  type CommandMenu,
  init_theme,
  type CmdAction,
  type CmdSection,
  type LinkItem,
  type NavRoute,
  type Subpage,
  type PrevNext,
  type NumberRangeInput,
  type CodeHighlighter,
  type StatItem,
  type DialogCloseDetail,
  type DialogProps,
  type ThemeMode,
} from 'svelte-widgets'
import type { ComponentProps } from 'svelte'
import type { FileDropOptions } from 'svelte-widgets/attachments'
import type {
  CodeEditorOptions,
  DiffViewOptions,
  EditorModel,
  LineWindow,
} from 'svelte-widgets/code-editor'
import { theme } from 'svelte-widgets/theme'
import { get_label } from 'svelte-widgets/utils'
import type { PositionOptions, PositionResult } from 'svelte-widgets/position'
import type { Hotkey } from 'svelte-widgets/shortcuts'
import { audit_a11y, type A11yIssue } from 'svelte-widgets/a11y'
import { rows_to_csv, format_bytes, format_locale } from 'svelte-widgets/format'
import { url_with_params, string_from_param } from 'svelte-widgets/browser'
import { draw_markup_strokes, object_fit_contain_box } from 'svelte-widgets/canvas'
import {
  configure_default_highlighter,
  create_highlighter,
  default_highlighter,
  type HighlighterOptions,
} from 'svelte-widgets/highlight'
import { assert_ok, create_markdown, compile_markdown } from 'svelte-widgets/markdown'
import { content_toc } from 'svelte-widgets/markdown/content'
import { parse_yaml, stringify_yaml } from 'svelte-widgets/yaml'

export { asset_imports } from 'svelte-widgets/assets'
export { yaml_plugin } from 'svelte-widgets/yaml'

export const yaml_text: string = stringify_yaml({ date: `2026-09-07` }, { lineWidth: -1 })
// @ts-expect-error Parsed YAML must be narrowed before treating it as a known shape.
export const unchecked_yaml: { date: string } = parse_yaml(yaml_text)

export { check_document as check_markdown_document } from 'svelte-widgets/markdown/check'

// Custom callbacks and payloads use snake_case; DOM handlers keep native names.
export const multiselect_api: MultiSelectProps<string> = {
  options: [`Alpha`],
  search_text: `Al`,
  max_select: 2,
  on_change: ({ type }) => type,
  on_search: ({ search_text, matching_options }) => [search_text, matching_options],
  oninput: (event) => event.currentTarget,
  onchange: (event) => event.currentTarget,
}
export const loaded_options: LoadOptionsResult<string> = {
  options: [`Alpha`],
  has_more: false,
}
// @ts-expect-error The old custom prop is removed, not retained as an alias.
export const removed_search_prop: MultiSelectProps<string> = { searchText: `Al` }
// @ts-expect-error Custom callback names need the on_ prefix.
export const removed_add_callback: MultiSelectProps<string> = { onadd: () => {} }
// @ts-expect-error Action IDs must be strings in both menu components.
export const numeric_action_id: CmdAction[`id`] = 1
// @ts-expect-error Radio sections select the same string action IDs.
export const numeric_section_selection: CmdSection[`selected`] = 1
export const nav_callback: ComponentProps<typeof Nav>[`on_navigate`] = ({ href }) =>
  href ? undefined : false
export const slider_callbacks: ComponentProps<typeof RangeSlider> = {
  on_input: ([lower, upper]) => lower + upper,
  oninput: (event) => event.currentTarget,
}

export const button_options: ButtonGroupOption<`alpha` | `beta`>[] = [{ value: `alpha` }]
export const button_selection: ComponentProps<typeof ButtonGroup<`alpha` | `beta`>> = {
  options: button_options,
  value: `alpha`,
  on_change: (value) => value?.toUpperCase(),
}
export const accordion_selection: ComponentProps<typeof Accordion> = {
  items: button_options,
  mode: `multiple`,
  value: [`alpha`],
  on_change: (value) => value.join(`,`),
}
export const tree_selection: ComponentProps<typeof TreeView> = {
  nodes: [{ id: `alpha`, label: `Alpha` }],
  mode: `multiple`,
  value: [`alpha`],
  on_change: (value) => value.join(`,`),
}
// @ts-expect-error Single selection cannot carry an array.
export const wrong_button_selection: ComponentProps<typeof ButtonGroup> = {
  options: [],
  mode: `single`,
  value: [`alpha`],
}
// @ts-expect-error Multiple selection cannot carry one value.
export const wrong_accordion_selection: ComponentProps<typeof Accordion> = {
  items: [],
  mode: `multiple`,
  value: `alpha`,
}
export const wrong_tree_selection: ComponentProps<typeof TreeView> = {
  nodes: [],
  mode: `multiple`,
  // @ts-expect-error Tree selection uses arrays, not sets.
  value: new Set<string>(),
}
export const record_button_options: ComponentProps<typeof ButtonGroup> = {
  // @ts-expect-error ButtonGroup options have one array representation.
  options: { alpha: `Alpha` },
}

// The published callback must preserve the consumer's custom action fields.
export const on_execute: NonNullable<
  ComponentProps<typeof CommandMenu<CmdAction & { route: string }>>[`on_execute`]
> = ({ action }) => action.route.toUpperCase()
export const action_menu_execute: NonNullable<
  ComponentProps<typeof ActionMenu<CmdAction & { route: string }>>[`on_execute`]
> = ({ action, section }) => [
  action.route.toUpperCase(),
  section?.actions.map((entry) => entry.route.toUpperCase()),
]

export const links: readonly LinkItem[] = [
  { href: `/guide`, label: `Guide`, target: `_blank` },
]
export const nav_routes: readonly NavRoute[] = [
  { label: `Docs`, children: links },
  { separator: true },
]
export const nav_api: ComponentProps<typeof Nav> = {
  routes: nav_routes,
  pathname: `/guide`,
  open: true,
}
export const subpages: readonly Subpage[] = [
  { ...links[0], description: `Read the guide` },
]
export const prev_next_api: ComponentProps<typeof PrevNext> = {
  items: links,
  current: `/guide`,
  as: `div`,
  labels: { previous: `Back` },
}
// @ts-expect-error Positional navigation tuples are removed.
export const tuple_route: NavRoute = [`/guide`, `Guide`]
// @ts-expect-error Bounds must be numbers.
export const numeric_string_bound: ComponentProps<typeof NumberRangeInput>[`min`] = `1`

export const command_labels: ComponentProps<typeof CommandMenu>[`labels`] = {
  loading_more: `Wird geladen`,
  loading_failed: `Laden fehlgeschlagen`,
  retry: `Erneut versuchen`,
  group: (name) => `Gruppe: ${name}`,
}

type MenuProps = ComponentProps<typeof ActionMenu>
declare const dropdown_trigger: Exclude<MenuProps[`trigger`], string | undefined>
export const context_menu: MenuProps = {
  actions: [],
  trigger: `none`,
  at: { x: 1, y: 2 },
}
export const dropdown_menu: MenuProps = {
  actions: [],
  trigger: dropdown_trigger,
  open: true,
}
// @ts-expect-error Context menus use coordinates, not dropdown open state.
export const mixed_menu: MenuProps = { ...context_menu, open: true }
// @ts-expect-error Dropdown menus use open state, not context coordinates.
export const positioned_dropdown: MenuProps = { ...dropdown_menu, at: context_menu.at }

export const label = get_label(`package smoke`)
export const theme_mode: ThemeMode = theme.mode
export const diff_options: DiffViewOptions = {
  font_size: 13,
  context_lines: 3,
  layout: `side-by-side`,
}
export const editor_options: CodeEditorOptions = {
  font_size: 13,
  tab_size: 2,
  insert_spaces: true,
  line_numbers: true,
}
export const editor_model_type: EditorModel | null = null
export const dialog_close_detail: DialogCloseDetail = { via: `close` }
export const dialog_closedby: DialogProps[`closedby`] = `closerequest`
export const dialog_open: DialogProps[`open`] = false
export const hotkey: Hotkey = { keys: `Escape`, handler: () => undefined }
export const line_window: LineWindow = { start: 0, end: 0 }
export const position_options: PositionOptions = { placement: `auto` }
export const position_result: PositionResult = { top: 0, left: 0, placement: `bottom` }
export const start_theme_watcher = () => init_theme()
export const file_drop_handler: FileDropOptions[`on_files`] = (files, signal) => ({
  aborted: signal.aborted,
  file_count: files.length,
})

export const highlighter: CodeHighlighter = (code) => [{ text: code }]
export const markdown_highlighter = default_highlighter.highlight
const highlighter_options: HighlighterOptions = {
  onig_url: new URL(`https://cdn.test/onig.wasm`),
}
export const custom_highlighter = create_highlighter([], highlighter_options)
export const configure_highlighter = () =>
  configure_default_highlighter(highlighter_options)
// @ts-expect-error Typed metadata requires a validator that produces that shape.
create_markdown<{ title: string }>({})

export const typed_content = async () => {
  const engine = create_markdown({
    validate_frontmatter(metadata) {
      if (typeof metadata.title !== `string`) throw new TypeError(`Missing title`)
      return { title: metadata.title, nested: { tags: [`docs`] } }
    },
  })
  const document = assert_ok(await engine.parse(`---\ntitle: Guide\n---\n# Guide`))
  const html: string = assert_ok(
    await engine.render(`---\ntitle: Guide\n---\n# Guide`, { filename: `guide.md` }),
  )
  const result = assert_ok(await compile_markdown(document))
  const title: string = result.manifest.metadata.title
  const enabled: boolean | undefined = result.manifest.fences[0]?.settings.check
  // @ts-expect-error Analyzed settings cannot be mutated.
  if (result.manifest.fences[0]) result.manifest.fences[0].settings.check = true
  // @ts-expect-error Nested metadata is readonly.
  result.metadata.nested.tags[0] = `mutated`
  // @ts-expect-error Manifest heading records are readonly.
  if (document.manifest.headings[0]) document.manifest.headings[0].text = `mutated`
  // @ts-expect-error Manifest arrays are readonly.
  document.manifest.headings.length = 0
  // @ts-expect-error Source positions are readonly.
  if (document.manifest.headings[0]) document.manifest.headings[0].range.start.line = 0
  // @ts-expect-error Published source maps are readonly.
  result.map.sources[0] = `mutated`
  void enabled
  return { title, html, toc: content_toc(result.manifest) }
}
export const statistic: StatItem = { label: 'Count', value: 3, delta: 1 }
export const csv = rows_to_csv([{ name: 'one,two', count: 2 }])
export const a11y_issues: A11yIssue[] = audit_a11y({ ignore: `.embed`, rules: [`name`] })
export const bytes = format_bytes(1024)
export const formatted: string = format_locale(1234.5, {
  digits: 4,
  sci_range: [1e-3, 1e6],
})
export const relative_url = url_with_params(
  [['page', '2']],
  new URL('https://example.com/'),
)
export { create_canvas_surface as canvas_factory } from 'svelte-widgets/canvas'
export { create_roving_focus as focus_factory } from 'svelte-widgets/roving-focus'
export { create_on_screen, motion_duration } from 'svelte-widgets/effects'
export { create_shortcut_flash } from 'svelte-widgets/browser'
export { create_worker_client, type WorkerClient } from 'svelte-widgets/worker-client'
export { create_sequence_player } from 'svelte-widgets/sequence-player'
export { serve_worker } from 'svelte-widgets/worker-serve'

export const image_box = object_fit_contain_box(200, 100, 100, 100)
const sort = string_from_param(new URLSearchParams(`sort=energy`), `sort`, `force`, {
  force: 0,
  energy: 1,
})
export const sort_key: `energy` | `force` = sort
// @ts-expect-error The validator may return any record key, not just the fallback.
export const unsound_sort: `force` = sort
export const empty_csv = rows_to_csv([], [`name`, `value`] as const)
export const draw_worker_markup = (context: OffscreenCanvasRenderingContext2D) =>
  draw_markup_strokes(context, [{ color: `red`, points: [{ x: 1, y: 2 }] }] as const, 3)
