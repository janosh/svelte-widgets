# Changelog

## [v1.14.0](https://github.com/janosh/svelte-widgets/compare/v1.13.0...v1.14.0)

> 20 December 2026

- **Breaking** — Table `is_missing` replaces `is_invalid` and also counts blank strings, textless markup and `MISSING_PLACEHOLDERS` (`n/a`, `NaN`, dashes) as missing. Custom `FileWriter`s must accept `FileData`, including byte streams. See the [1.14 migration guide](https://github.com/janosh/svelte-widgets#migrating-to-114) for renamed labels and callbacks [`#487`](https://github.com/janosh/svelte-widgets/pull/487) [`#489`](https://github.com/janosh/svelte-widgets/pull/489)
- **Breaking** — Require Svelte 5.62. `markdown/check` and `prop-docs` type-check with tsrs (TypeScript 7) in place of `typescript`, so `check_document` drops its `typescript` option
- Add `url_state` to mirror `$state` records or `{ get, set }` accessors to URL query params, plus `param_text` and `value_from_text`. Add `sanitize_label`, `label_to_text` and `escape_stray_tags`, which keep non-markup brackets such as `<uvw>` and `a < b` while `<sub>` still typesets [`9914734`](https://github.com/janosh/svelte-widgets/commit/9914734)
- DataTable loads indexed rows on demand, MultiSelect toggles select-all into deselect-all, CommandMenu entries can open nested pages and `Popover` accepts `flip`, `shift`, `boundary` and `cross_axis_offset` [`#487`](https://github.com/janosh/svelte-widgets/pull/487) [`#489`](https://github.com/janosh/svelte-widgets/pull/489)
- Speed up table sorting, selection and highlights, editor replacements and heading IDs, and extract prop docs 2.5x faster. Hotkeys handle stacked modals, IME composition and Option/AltGr layers [`#487`](https://github.com/janosh/svelte-widgets/pull/487) [`#488`](https://github.com/janosh/svelte-widgets/pull/488) [`#489`](https://github.com/janosh/svelte-widgets/pull/489)
- A DataTable row's own `class` wins over the table's `selected`, `stripe` and `hovered` classes, and Nav, NumberRangeInput and Toc join a `class` passed through their props with their own state classes
- Support Mermaid 13, which renders diagrams as images: one without an `accTitle` gets an `aria-label` naming its kind, such as "flowchart diagram"

## [v1.13.0](https://github.com/janosh/svelte-widgets/compare/v1.12.0...v1.13.0)

> 12 December 2026

- **Breaking** — Use `disabled` with inverted values in place of `enabled`, pass element attributes through `*_props` and translate strings through `labels`. Overlay callbacks now report the cause as `{ via }`. See the [1.13 migration guide](https://github.com/janosh/svelte-widgets#migrating-to-113) for prop, event and CSS changes [`#481`](https://github.com/janosh/svelte-widgets/pull/481) [`#482`](https://github.com/janosh/svelte-widgets/pull/482)
- **Breaking** — DataTable exports now use `on_export(format, context)`. `ExportPanel` handles file destinations, image options and copying data. Add `svelte-widgets/figure-export` and `svelte-widgets/sanitize` [`#484`](https://github.com/janosh/svelte-widgets/pull/484)
- **Breaking** — Remove `FullscreenButton.bg_css_var` and `sync_fullscreen`'s `get_bg_css_var`. The fullscreen backdrop uses `--fullscreen-bg` in documents and open shadow roots. Focus and keyboard handling also follow widgets into shadow roots [`#485`](https://github.com/janosh/svelte-widgets/pull/485)
- Add `create_worker_client`, `serve_worker`, `create_sequence_player` and `SequenceControls` [`#479`](https://github.com/janosh/svelte-widgets/pull/479)
- Virtualize large tables, add `PropsTable` and expose component metadata through `svelte-widgets/prop-docs/vite-plugin` [`#480`](https://github.com/janosh/svelte-widgets/pull/480)
- Markdown supports GitHub alerts, footnotes and math fences. Add an accessibility audit in `svelte-widgets/a11y` [`#482`](https://github.com/janosh/svelte-widgets/pull/482)
- Add `format_duration`, `format_power_ten` and icon aliases [`#483`](https://github.com/janosh/svelte-widgets/pull/483)
- Defer DataTable indexing until search, page through JsonTree children and speed up number formatting, footnotes and worker queues. Fix stale MultiSelect results, missing group names in virtualized lists, Unicode search offsets and overflowing table means

## [v1.12.0](https://github.com/janosh/svelte-widgets/compare/v1.11.0...v1.12.0)

> 21 November 2026

- **Breaking:** Export paths are reorganized (49 to 43). `svelte-widgets/utils` keeps general helpers; positioning moves to `/position`, keyboard shortcuts to `/shortcuts` and fuzzy/term matching to `/match`. `clipboard`, `download`, `print`, `storage`, `url-params`, `poll` and `fullscreen` fold into `/browser`, `csv` and `stats` into `/format`, and `image-markup` into `/canvas`. The root package no longer re-exports helper types (only `MasonryOrder` stays) [`#478`](https://github.com/janosh/svelte-widgets/pull/478)
- **Breaking:** `create_wiggle(options)` returns `{ attach, trigger }` and replaces the `Wiggle` component; `Spinner` absorbs `CircleSpinner` (`status={false}` for decoration); `SettingsGroup` absorbs `ControlGroup` (`collapsible={false}`, `disabled`) [`#478`](https://github.com/janosh/svelte-widgets/pull/478)
- **Breaking:** `format_num(value, { digits, sci_range, grouping, locale, non_finite })` replaces `format_stat_value` and `default_format_number`. `-0` prints `0`, and StatGrid rounds once to 4 significant digits (`1234500.4` gives `1.235e+6`) [`#478`](https://github.com/janosh/svelte-widgets/pull/478)
- Add `InfoTag`, `InfoCard` and `ShortcutsList`, moved from MatterViz (string fields are trusted HTML); export `PopoverTriggerProps` and `ActionMenuTriggerProps`. `float` counts an element's margins, and `compute_position`'s `shift` accepts an edge list. MultiSelect's portalled dropdown uses the shared `portal` and `float` attachments [`#478`](https://github.com/janosh/svelte-widgets/pull/478)
- Pane toggle tooltips open above, tooltip arrows are seamless, DataTable scrolls only on real overflow, and Nav submenus get section headings [`ee9814a`](https://github.com/janosh/svelte-widgets/commit/ee9814aa1c5d92fdf95e3c16446a52fba0708fc5)

## [v1.11.0](https://github.com/janosh/svelte-widgets/compare/v1.10.0...v1.11.0)

> 9 November 2026

- **Breaking:** Close callbacks report their cause as `{ via }`: MultiSelect `on_close({ via })` (`escape`, `tab`, `shortcut`, `select`, `blur`, `pointer`, `trigger`, `disabled`) replaces the event payload and `on_open` takes no argument; Tooltip `on_open_change(open, { trigger, via })`, Toc's `OpenChangeEvent.via` and the toast queue's `on_close(toast, { via })` follow suit. `escape_layer(handler, { consume, while_focused })` replaces `register_escape_layer`, CommandMenu drops its accidental `disabled` prop (disable individual actions instead), and a disabled tooltip keeps its trigger's `title` stripped so the native tooltip stays hidden [`#475`](https://github.com/janosh/svelte-widgets/pull/475)
- **Breaking:** `pick_contrast_color` and `contrast_color` pick by WCAG contrast: `min_ratio` (default 4.5:1) replaces `luminance_threshold`, the order of `choices` no longer matters, and a `backdrop` handles translucent fills. `contrast_ratio` and `parse_color` are now exported [`#474`](https://github.com/janosh/svelte-widgets/pull/474)
- **Breaking:** `JsonTreeContext` replaces `collapsed` and `force_expanded` with per-path `has_collapsed`, `has_force_expanded`, `is_current_match`, `is_focused` and `has_selected` functions [`#473`](https://github.com/janosh/svelte-widgets/pull/473)
- **Breaking:** Markdown math renders TeX to native MathML via [Temml](https://temml.org) instead of KaTeX HTML. The optional math peer is now `temml`, `KatexOptions` becomes `TemmlOptions`, and apps import `temml/dist/Temml-Local.css` instead of `katex/dist/katex.min.css`. Parse errors still throw by default and the TeX source stays in an `annotation`, so math headings keep their IDs
- **Breaking:** Nav's burger bars and Toc's mobile toggle read `--text-color` instead of `--text`, and SubpageGrid reads `--text-color-muted`, matching every other component. The Nav mobile menu spans the viewport at the burger's inset; set `--nav-mobile-inset: 1rem auto` for the previous content-hugging menu [`#471`](https://github.com/janosh/svelte-widgets/pull/471)
- **Breaking:** Heading anchors, Toc entries and docs reference links use `encodeURI` fragments (`#fig:plot` instead of `#fig%3Aplot`) via a new `fragment_href`, so SvelteKit's prerender crawler resolves them; old encoded links still scroll to their target
- Add `DataTable` to `svelte-widgets/table`, ported from MatterViz's `HeatmapTable`: multi-column sorting through one bindable `sort: { column, dir }[]` (a header click cycles first direction, flipped, unsorted; Shift-click adds or removes a column), per-column filters and search, a column picker (`visible: false` starts hidden), resizable and left/right-pinned columns (`pin`, stored in `column_prefs[id].pinned`), drag reorder, pagination or row virtualization, cell-range selection with copy, summary rows and CSV/TSV/JSON/Markdown/LaTeX export. `format_number`, `render_html`, `column_color`, `menu_sections` and a `controls` snippet are hooks, so the package gains no dependencies. MatterViz users: `--heatmap-*` variables are now `--table-*`, the table class is `data-table`, pinned cells use `pinned`, `resolve_color_domain` is `resolve_domain` and `render_as: 'heatmap'` is `'fill'` [`#475`](https://github.com/janosh/svelte-widgets/pull/475)
- Add the table building blocks underneath it: `ColumnPicker`, `ColumnFilter`, `cell_range_select`, headless `compile_filter`/`filter_rows`, and `table_to_text` (CSV, TSV, Markdown, LaTeX) and `table_to_json` export [`#474`](https://github.com/janosh/svelte-widgets/pull/474)
- Markdown renders `mermaid` code fences as diagrams with `create_markdown({ mermaid: true })` (or a Mermaid config) and the `mermaid_diagrams(config)` attachment or `render_mermaid(root, config)`; `mermaid` is a new optional peer. Comment-only frontmatter now throws instead of silently dropping a leading `---` divider's content [`#475`](https://github.com/janosh/svelte-widgets/pull/475)
- Add `Tag`, `Breadcrumbs`, the `create_stick_to_bottom` attachment for streaming logs and chats, `start_polling` (`svelte-widgets/poll`) that pauses on hidden pages and never overlaps async runs, and `theme.resolved` [`#474`](https://github.com/janosh/svelte-widgets/pull/474)
- Add components and helpers upstreamed from MatterViz and the docs sites: `ErrorPage`, `ThemeScript`/`theme_init_script` against theme flashes, `EmptyState`, `LiveMessage`, `KeyValueList`, `ControlGroup`, `GlassChip`, `TaskStatus`, the `in_view`, `anchored_popover` and `close_before_removal` attachments, a `/download` subpath, `strip_html`/`escape_html` utils and a `light-dark()` `/highlight/theme.css` [`#472`](https://github.com/janosh/svelte-widgets/pull/472)
- Large lists, trees and menus re-run only the rows whose active, selected or focused state changed (10k-option MultiSelect arrow key: 10,006 to 9 reactions; 20k-node JsonTree click: 20,000+ to under 25), CodeEditor re-tokenizes only the edited line, and text search is about 5x faster on long non-ASCII pages [`#473`](https://github.com/janosh/svelte-widgets/pull/473)
- `resizable` no longer forces a style recalc per handle (MatterViz page-load style and layout down about 25%), and unused custom icons tree-shake (a one-icon bundle drops from 52.8 kB to 0.7 kB) [`#472`](https://github.com/janosh/svelte-widgets/pull/472)
- Disabling an open MultiSelect or ActionMenu closes it; Dialog and ConfirmDialog block older Escape handlers while open; the Enter confirming an IME candidate in Safari no longer selects or creates; JsonTree renders cyclic values as `[Circular]`; CodeEditor drag-and-drop and Ctrl+T apply and find reaches matches past the 5000-match cap; and Toc activates the last heading at the page bottom [`#475`](https://github.com/janosh/svelte-widgets/pull/475)
- Fix about 30 more bugs, including smart quotes after links and code, JsonTree Enter copying twice and lost focus or selection after edits, ButtonGroup capturing arrow keys in suffix content, header controls re-sorting sortable tables, rowspan headers shifting the sorted column, Sheet not reaching the screen edge and MultiSelect's "Remove all" opening the dropdown [`#473`](https://github.com/janosh/svelte-widgets/pull/473) [`#474`](https://github.com/janosh/svelte-widgets/pull/474)
- `CodeBlock` takes an optional source-file header: a `title` with optional `icon` and `line_count`, a `copy` button and an `actions` snippet for links (e.g. GitHub or Overleaf), with `labels` for its texts. Without them it renders the bare `<pre>` as before; with a header, `class` and `style` apply to the wrapping `<figure>`. `title` is now this header rather than the native tooltip attribute. Global `CopyButton` mode skips code blocks whose figure caption already has a copy button
- Add a `/theming` page generated at build time from every component's CSS custom properties: per-component tables with defaults, the property each variable feeds and notes for runtime-set or derived values, plus shared tokens [`#471`](https://github.com/janosh/svelte-widgets/pull/471)
- Markdown renders a line closing every block it opens (`{#if a}more{/if}`) inside one paragraph, keeps escaped braces literal in autolink text, maps C1 numeric references like the HTML parser and no longer throws on ids with lone surrogates. `markdown_vite` invalidates both modules of a removed example and keeps Markdown pages out of Vitest's module cache so examples always register [`#471`](https://github.com/janosh/svelte-widgets/pull/471)
- Stop automatic paths from undoing host or user state: a DraggablePane keeps a host-set size when it re-anchors, a portalled MultiSelect dropdown gets its `ul_options_style` back when the portal turns off, a SettingsSearch refresh no longer reopens a group collapsed mid-search, and CommandMenu stays open when Ctrl/Cmd+K reopens it during its close fade
- `VirtualList.scroll_to_index` rejects non-integer indices on empty lists too, and MultiSelect's dark-mode active-row fallback uses the intended blue [`#471`](https://github.com/janosh/svelte-widgets/pull/471)

## [v1.10.0](https://github.com/janosh/svelte-widgets/compare/v1.9.0...v1.10.0)

> 18 October 2026

- **Breaking:** Remove `file_matches_accept` from `svelte-widgets/file-drop` (use `create_file_accept_filter(accept)(file)`) and move `to_error` from `svelte-widgets/code-editor` to `svelte-widgets/utils`. `FileInput` calls `on_reject` only when files were rejected, MultiSelect chips no longer render `id` attributes, and `Icon` without `aria-label`, `aria-labelledby` or `title` is `aria-hidden`. `StatusMessage` keeps its empty `role="status"` and `role="alert"` regions mounted (boxless via `display: contents`), so tests counting alert roles should look for message content instead [`#470`](https://github.com/janosh/svelte-widgets/pull/470)
- **Breaking:** An empty MultiSelect option list shows `no_matching_options_msg` when opened (set it to `""` to opt out), and `on_duplicate` reports the resolved option instead of the typed string [`#466`](https://github.com/janosh/svelte-widgets/pull/466) [`#469`](https://github.com/janosh/svelte-widgets/pull/469)
- Migrate the docs site, tests and packaging to SvelteKit 3 and vite-plus 1.0; the library itself has no Kit dependency. Add a `QueryParams` type to `svelte-widgets/url-params` so read-only search params type-check, a DraggablePane pin button and a `--btn-group-flex-wrap` CSS variable. Accept KaTeX 0.19 as a peer dependency [`#465`](https://github.com/janosh/svelte-widgets/pull/465) [`#467`](https://github.com/janosh/svelte-widgets/pull/467)
- Escape inside a `DraggablePane` reaches the inner widget first: open MultiSelect dropdowns, ColorInput/NumberRangeInput/RangeSlider drafts, SettingsSearch, JsonTree edits and selections, and native Popovers dismiss before the pane [`#470`](https://github.com/janosh/svelte-widgets/pull/470)
- MultiSelect adds the option named by typed or pasted text instead of creating a user option, keeps collapsed group headers visible, and no longer skips a server item or renders a created option twice under `load_options` [`#466`](https://github.com/janosh/svelte-widgets/pull/466) [`#469`](https://github.com/janosh/svelte-widgets/pull/469) [`#470`](https://github.com/janosh/svelte-widgets/pull/470)
- Restore the default DraggablePane, MultiSelect, Nav and Toc shadows, which passed whole `box-shadow` values to `light-dark()` and silently vanished [`#467`](https://github.com/janosh/svelte-widgets/pull/467)
- Markdown ends lists, quotes and tables at Svelte block lines such as `{/each}`, keeps escaped braces literal in alt text, link titles and URLs, renders figure captions and manifest link text as plain text, and source links accept `github:`, `gitlab:` and `bitbucket:` repository shorthands [`#470`](https://github.com/janosh/svelte-widgets/pull/470)
- Fix about 60 more bugs, including backdrop dismiss without `closedby` in ConfirmDialog and CommandMenu, Tabs manual-activation focus, Toggle knob travel with custom sizes, contrast color on translucent backgrounds and in shadow roots, sortable `colspan` columns, a DiffView `on_error` loop, JsonTree keyboard focus and search, Nav trailing-slash matching, Toc duplicate ids and StatusMessage announcements [`#470`](https://github.com/janosh/svelte-widgets/pull/470)
- Cut about 3,600 lines by sharing internals and fold tests into `test.each` tables with shared helpers [`#465`](https://github.com/janosh/svelte-widgets/pull/465) [`#466`](https://github.com/janosh/svelte-widgets/pull/466) [`#470`](https://github.com/janosh/svelte-widgets/pull/470)

## [v1.9.0](https://github.com/janosh/svelte-widgets/compare/v1.8.0...v1.9.0)

> 25 September 2026

- **Breaking:** Unify selection and navigation APIs. MultiSelect, ButtonGroup, Accordion and TreeView share `mode`, `bind:value` and `on_change`; Nav, PrevNext, Footer and SubpageGrid take `{ href, label, target?, rel?, title? }` link objects; ActionMenu uses `on_execute({ action, section })`. See the [migration guide](https://github.com/janosh/svelte-widgets/blob/main/readme.md#migrating-to-19)
- **Breaking:** Dialog and Sheet dismiss via native `closedby`; `watch_theme()` replaces `listen_theme_storage()`; tooltips take plain text only; native Svelte headings use `Heading` instead of `heading_ids()`; NumberRangeInput requires numeric bounds and step; SettingsSection takes `changed_keys` and `on_reset_key`
- **Breaking:** Rename CodeEditor `RangeEdit` fields to `from`/`to`/`insert`/`anchor`/`head`; JsonTree `matches_search` drops its path argument; `fuzzy_match` throws on `null`/`undefined`; MultiSelect `collapsed_groups` is a plain `Set`
- Add `ColorInput` with editable hex, opacity and presets, logarithmic scales for `NumberRangeInput` and `RangeSlider`, and TreeView multi-selection with Ctrl/Cmd toggles and Shift ranges
- Add CodeEditor find/replace and go-to-line with Unicode case and whole-word matching; the open find panel patches matches near each edit instead of rescanning. Saves track the written text with `model.checkpoint()` and `mark_saved(state_id)`, so edits made during an async save stay dirty
- Plain queries ignore diacritics (`resume` matches `résumé`) in FindBar, `highlight_matches`, CommandMenu and MultiSelect's default filter; add `create_term_matcher` and `make_change_detector` utils, JsonTree `to_json` and Toast `labels.dismiss`
- Parse Markdown in linear time (a 341 KB document drops from 3.3 s to 145 ms) and speed up DiffView loading, MultiSelect keep-selected toggles, `search_text` and the viewport-windowed CodeEditor input
- Fix about 30 bugs, including JsonTree search/copy/edit, focus-trap recapture, toast timer overflow, RangeSlider coincident thumbs, text typed while MultiSelect creates an option asynchronously, and CodeEditor selection sync after a no-op Backspace

## [v1.8.0](https://github.com/janosh/svelte-widgets/compare/v1.7.1...v1.8.0)

> 9 September 2026

- **Breaking:** Standardize custom props, callbacks, snippet fields and editor backend payloads on snake_case, including `search_text`, `max_select`, `on_change` and `on_select`; remove old names. Native DOM handlers keep their standard names
- **Breaking:** Replace `/live-examples`, `/live-examples/create-highlighter` and `/katex` with `/markdown`, `/markdown/vite` and `/highlight`. The Markdown engine supports Svelte, math, scientific references, live examples, content validation and code checks; see the [migration guide](https://svelte-widgets.janosh.dev/markdown#migration)
- **Breaking:** Require unique, nonempty string action IDs in `CommandMenu` and `ActionMenu`, including sections and loaded pages; `CmdSection.selected` also uses string IDs. Replace `CommandMenu.onadd` with `on_execute({ action })` and remove command selection/creation controls
- **Breaking:** Remove MultiSelect history, `parseLabelsAsHtml` and `activeOptionFallbackKey`; use caller-owned history, rendering snippets and stable option keys. Require explicit `min`, `max` and `step` on `NumberRangeInput` instead of `schema`
- **Breaking:** Replace `print_element(node, options)` with whole-page `print_page({ filename })`; remove `single_page`, `page_width_mm` and `px_per_inch`. Use print CSS to control visibility and pagination
- Add `RangeSlider` with two handles, numeric fields, ticks, keyboard controls, RTL support and form reset behavior
- Add `/assets` for relative media imports and `/yaml` for YAML imports with build-time validation and transformation
- Restore desktop hover navigation while preserving menus opened by click or keyboard; improve mobile submenu layout and focus handling
- Fix async loading retries and partial Pagefind results, TOC history and scrolling, masonry balancing, and virtualized views after content shrinks; reduce repeated selection, search and editor work
- Repair published component declarations and validate package imports and copied examples in an isolated tarball consumer
- Reorganize demos into six categories, add focused component guides, and replace the README-based homepage with a compact overview and live example

## [v1.7.1](https://github.com/janosh/svelte-widgets/compare/v1.7.0...v1.7.1)

> 5 September 2026

- Add `ClickFeedback`, `DragOverlay`, `StatusMessage` and `Spinner` for pointer feedback, file-drop overlays and loading/error states
- Add `CodeBlock` with injectable asynchronous syntax highlighting and `StatGrid` with typed statistics; reuse `CodeBlock` in `FileDetails`, which now accepts readonly file lists
- Add headless helpers at `svelte-widgets/canvas`, `/csv`, `/format`, `/roving-focus`, `/stats`, `/url-params` and `/image-markup`
- Fix focus eligibility and backward group navigation, including open shadow roots and stale focus recapture
- **Breaking:** `CodeExample.meta.github` now takes a resolved URL; remove `meta.repo`, `meta.file` and `meta.filename`. `PrevNext` removes global arrow-key navigation, `nav_options`, `log` and separate `prev_snippet`/`next_snippet` props; use its `children` snippet with `kind` to customize both links
- Correct `CommandMenu` dialog and `VirtualList` snippet types, and preserve editor autocorrect settings
- Adopt Vitest 5 and official `svelte-check` for development and CI

## [v1.7.0](https://github.com/janosh/svelte-widgets/compare/v1.6.1...v1.7.0)

> 4 September 2026

- **Breaking:** `ActionButton` and `CopyButton` now take partial, text-only `labels` maps and separate `icons` maps; replace `labels={{ ready: { text, icon } }}` with `labels={{ ready: text }}` and `icons={{ ready: icon }}`. Rename `Nav.labels` to `route_labels` for route names; `labels` now customizes built-in interface text [`#452`](https://github.com/janosh/svelte-widgets/pull/452)
- **Breaking:** `Nav` dropdowns open on click, tap or keyboard activation instead of hover; remove the retired `dropdown_cooldown_ms` prop. Rebuild mobile submenus and isolate keyboard focus between multiple navigation instances [`#453`](https://github.com/janosh/svelte-widgets/pull/453)
- Add `SplitPane` with horizontal/vertical layouts, ratio or pixel sizing, size bounds, collapse controls, pointer and keyboard resizing, and RTL support [`#454`](https://github.com/janosh/svelte-widgets/pull/454)
- Add `FileInput` with file selection and drop handling, type/size/count validation, abortable processing and remove/retry/cancel controls; add `Progress` and `TaskStatus` for determinate or indeterminate progress and task feedback [`#454`](https://github.com/janosh/svelte-widgets/pull/454)
- Add `VirtualList` for fixed-height windowed rendering and the headless `virtual_window` helper at `svelte-widgets/virtual`; add `TreeView` with lazy loading, bindable expansion/selection and keyboard navigation [`#454`](https://github.com/janosh/svelte-widgets/pull/454)
- Add `JsonTree` with search, folding, copying, export, inline editing and diffs, including cycle-safe objects, Maps and Sets; expose its types and helpers through `svelte-widgets/json-tree`, `/json-tree/utils` and `/json-tree/path` [`#454`](https://github.com/janosh/svelte-widgets/pull/454)
- Extend `NumberRangeInput` with editable drafts, configurable empty-value and commit behavior, `oncommit`, and separate `number_props`/`range_props`; invalid drafts retain the committed value and missing schema bounds fail explicitly [`#454`](https://github.com/janosh/svelte-widgets/pull/454)
- Add partial `labels` overrides for built-in widget text, including accessibility announcements, with typed defaults exported from `svelte-widgets/labels` [`#452`](https://github.com/janosh/svelte-widgets/pull/452)
- Fix Unicode search offsets, reuse `MultiSelect` filtering and selection lookups, cache table sort values and batch global copy-button scans; harden grouped selection, duplicate option identities and keyboard-to-pointer navigation [`#454`](https://github.com/janosh/svelte-widgets/pull/454)
- Fix tooltip arrow centering and delayed opening across child elements, bordered scrollbar detection, draggable margins and pane positioning, table-of-contents centering and queued toast deadlines [`#450`](https://github.com/janosh/svelte-widgets/pull/450)
- Fix editor token invalidation, native history handling and line-ending scans; clear stale `ActionButton` results on reset and report the content actually copied when clipboard operations finish asynchronously [`#450`](https://github.com/janosh/svelte-widgets/pull/450) [`#454`](https://github.com/janosh/svelte-widgets/pull/454)
- Refresh stale implementation comments, fold duplicate tests and strengthen checks for component exports, highlighting, disabled controls and live-example transformations

## [v1.6.1](https://github.com/janosh/svelte-widgets/compare/v1.6.0...v1.6.1)

> 25 August 2026

- Add `svelte-widgets/source-links`: a Vite plugin indexes a project's source files and exported definitions into `virtual:source-symbols`, and `create_source_links` turns inline code mentions of them into GitHub links pinned to the build commit, via `source_href` or the `link_source_mentions` attachment [`#449`](https://github.com/janosh/svelte-widgets/pull/449)
- Add 493 icons from the installed Iconify sets with new transport, maps & GIS, shapes & math and accessibility blocks [`#449`](https://github.com/janosh/svelte-widgets/pull/449)
- `tooltip`: re-entering during the close delay keeps it open, top-layer mode falls back to absolute positioning without the Popover API instead of throwing, Escape passes through when nothing is open and `on_open_change(true)` always precedes a close; `portal` no longer re-inserts nodes Svelte already removed; `draggable` no longer jumps `position: relative` nodes and moves static ones [`#449`](https://github.com/janosh/svelte-widgets/pull/449)
- `CodeEditor`: `transact` without a selection maps it through the edits instead of throwing, Shift+Tab on an unindented line keeps focus, highlight resyncs snapshot at enqueue time and unchanged DOM selections are left alone so IME composition survives [`#449`](https://github.com/janosh/svelte-widgets/pull/449)
- `Nav` submenu arrow keys work from links (wrapping, with Home/End) and Escape returns focus to the toggle; `MultiSelect` only auto-activates while open and stops Escape/Tab propagation only while open; `Dialog` backdrop clicks close without native `closedby`; global `CopyButton` instances coexist, release removed blocks and copy live content; `Toast` no longer stays paused after dismissing a focused toast; `FileDetails` highlights each file once; `DraggablePane` and `Toc` hand Escape and focus back correctly; `Popover` chains a consumer's `ontoggle`; build-time heading ids decode HTML entities [`#449`](https://github.com/janosh/svelte-widgets/pull/449)

## [v1.6.0](https://github.com/janosh/svelte-widgets/compare/v1.5.0...v1.6.0)

> 19 August 2026

- **Breaking:** Stop re-exporting runtime utilities from the package root, remove the `svelte-widgets/types` entry point and retire `backdrop_dismiss`; import helpers from `svelte-widgets/utils`, continue importing shared types from the package root and use the native dialog/popover dismissal APIs instead
- Add `Dialog`, a native modal primitive with composable trigger, header, body and footer snippets, explicit close reasons, configurable backdrop/Escape dismissal, focus restoration and nested-dialog handling [`#446`](https://github.com/janosh/svelte-widgets/pull/446)
- Add `CodeEditor` with a host-owned rope model, UTF-16 transactions and selection, dirty checkpoints, bounded grouped undo/redo, exact native-input edits, injectable persistence/highlighting backends, revision recovery and virtualized token rows; validate the model at 100 MB / 1 million lines while documenting the temporary browser textarea ceiling [`#446`](https://github.com/janosh/svelte-widgets/pull/446) [`#448`](https://github.com/janosh/svelte-widgets/pull/448)
- Move `Popover`, `ActionMenu`, `Dialog` and `Sheet` onto browser top-layer primitives; preserve focus and keyboard behavior across nested, rapidly reopened and controlled surfaces
- Reject invalid `MultiSelect` configurations early, support Svelte `ClassValue` props, preserve two-way selection ordering, and harden asynchronous loading, grouping, virtualization, search and comparator failures
- Expand `SettingsSection` reset behavior and the icon catalog; preserve mixed file drops, suppress disabled custom actions, keep `ActionMenu` item keys stable and share escaped language labels
- Harden asynchronous lifecycle handling across editor highlighting, `DiffView`, `PageSearch`, fullscreen state and tooltips so stale or failed work cannot overwrite newer state or block teardown

## [v1.5.0](https://github.com/janosh/svelte-widgets/compare/v1.4.0...v1.5.0)

> 10 August 2026

- **Breaking:** Rename 33 icon exports, remove `Divider`, `Forward` and `XML`, and replace the `XRay` glyph [`#443`](https://github.com/janosh/svelte-widgets/pull/443)
- **Breaking:** `ActionButton` labels are now plain text, and `DraggablePane.max_width` is optional [`#442`](https://github.com/janosh/svelte-widgets/pull/442)
- **Breaking:** Rebuild `tooltip` with shared top-layer rendering, automatic placement and richer content/state controls. Rename its delay props, remove the touch-device disable mode, default placement to `auto` and default trigger to `hover-focus` [`#444`](https://github.com/janosh/svelte-widgets/pull/444)
- **Breaking:** Rename `ContextMenu` to `ActionMenu`, including the `.context-menu` class and `--context-menu-*` CSS variables. `ActionMenu` now covers both right-click context menus and bindable, trigger-anchored dropdowns with mode-specific TypeScript props, placement/alignment/width controls and ARIA-aligned Arrow/Home/End navigation; Tab/Shift+Tab close it and resume page order [`#445`](https://github.com/janosh/svelte-widgets/pull/445)
- **Breaking:** Replace `DiffView`'s `--diff-gutter` with digit-sized `--diff-old-gutter`/`--diff-new-gutter`; publish it from the package root and `svelte-widgets/DiffView.svelte`, add a dependency-free live demo, forward root HTML attributes, keep change navigation advancing when virtual scrolling clamps and strengthen add/delete contrast with non-color-only word cues [`#445`](https://github.com/janosh/svelte-widgets/pull/445)
- Extend `draggable` with x/y axis locks and parent, element or rectangle bounds; make `float.match_width` use the anchor's exact border-box width; expose `register_escape_layer` and `auto_update_position` [`#445`](https://github.com/janosh/svelte-widgets/pull/445)
- Use native modal focus containment for `ConfirmDialog` and `Sheet`; harden `focus_trap` for open shadow roots, radio groups, disabled fieldsets and hidden/inert content; let inactive nested Escape/Tab layers fall through; preserve deliberate outside focus and restore overlays to their exact origin [`#445`](https://github.com/janosh/svelte-widgets/pull/445)
- Keep `Masonry`'s virtual height/overflow authoritative when merging caller styles; expand live demos for resizable corner/keyboard/aspect controls, measurable Masonry virtualization, table-of-contents behavior and KaTeX; make custom demo labels searchable in the site command menu [`#445`](https://github.com/janosh/svelte-widgets/pull/445)
- Add `SettingsSection`, `SettingsGroup`, `SettingsSearch` and `NumberRangeInput`; upgrade `resizable` with corner, keyboard and aspect-locked resizing [`#442`](https://github.com/janosh/svelte-widgets/pull/442) [`#443`](https://github.com/janosh/svelte-widgets/pull/443)
- Expand the icon catalog from 806 to 1129 glyphs and reject name or rendered-glyph collisions at build time [`#442`](https://github.com/janosh/svelte-widgets/pull/442) [`#443`](https://github.com/janosh/svelte-widgets/pull/443)
- Add `observe_subtree` and improve accessibility across settings, buttons and find controls [`#442`](https://github.com/janosh/svelte-widgets/pull/442)

## [v1.4.0](https://github.com/janosh/svelte-widgets/compare/v1.3.0...v1.4.0)

> 5 August 2026

- **Breaking:** Replace string icon names, `IconName` and `icon_data` with 800+ named `IconData` exports from `svelte-widgets/icons`; pass imported glyphs directly to `Icon` and icon-bearing props. Tree-shaking cuts a one-icon Vite 8.2 bundle from 57.5/20.0 kB minified/gzip to 0.3/0.2 kB (98.9% smaller gzip) [`#440`](https://github.com/janosh/svelte-widgets/pull/440)
- **Breaking:** Standardize timing props on milliseconds and `_ms`: `CopyButton.reset_sec`→`reset_ms`, `Toc.flashClickedHeadingsFor`→`flash_clicked_headings_for_ms`, and append `_ms` to `CommandMenu.fade_duration`, `Masonry.duration`, `Nav.dropdown_cooldown`, `Popover.open_delay`/`close_delay`, `TooltipOptions.delay`/`hide_delay` and `Wiggle.duration` [`#441`](https://github.com/janosh/svelte-widgets/pull/441)
- Add a searchable icon gallery with click-to-copy imports [`#440`](https://github.com/janosh/svelte-widgets/pull/440)
- Add typed, bindable `ActionButton` with pending/success/error feedback and reset timing; compose `CopyButton` from it [`#440`](https://github.com/janosh/svelte-widgets/pull/440)
- Keep `svelte-widgets/vite-config` types structural across Vite+ installations; give `CopyButton` an explicit `type="button"` and styleable `data-state` [`#440`](https://github.com/janosh/svelte-widgets/pull/440)

## [v1.3.0](https://github.com/janosh/svelte-widgets/compare/v1.2.0...v1.3.0)

> 3 August 2026

- **Breaking:** Rename `DraggablePane.show`→`open`, `ToastQueue.active`/`ToastStore.active`→`active_toast` and `forward_window_keydown` callback `handle`→`on_key`, including direct-construction fields [`#438`](https://github.com/janosh/svelte-widgets/pull/438)
- **Breaking:** Remove MultiSelect's default barrel export (use `import { MultiSelect } from 'svelte-widgets'`), legacy `theme_mode` storage reads (only `theme` remains) and the barrel's `scrollIntoViewIfNeeded` polyfill; MultiSelect now uses standard `scrollIntoView` [`#438`](https://github.com/janosh/svelte-widgets/pull/438)
- Add `FindBar` and the `svelte-widgets/find-in-page` headless API with per-occurrence navigation, DOM mutation observation, collapsed-details expansion and shared CSS Custom Highlight ownership [`#439`](https://github.com/janosh/svelte-widgets/pull/439)
- Add `svelte-widgets/code-editor`: `DiffView`, pure transforms, incremental line splices, token rendering, injectable editor/diff backends and standalone CSS [`#439`](https://github.com/janosh/svelte-widgets/pull/439)
- Add `svelte-widgets/storage` with guarded localStorage, JSON/panel-size helpers, persisted choices and deduplicated MRU lists; adopt it in CommandMenu and theme persistence [`#439`](https://github.com/janosh/svelte-widgets/pull/439)
- Move `Sheet` to native modal-dialog lifecycle; sync themes across tabs and before paint; reserve heading IDs; add nested attribute bags for component-owned controls [`#437`](https://github.com/janosh/svelte-widgets/pull/437)
- Add cooperative file-drop cancellation, non-collapsible single accordions and correct Popover ARIA relationships [`#437`](https://github.com/janosh/svelte-widgets/pull/437)
- Fix CommandMenu/Sheet teardown, tooltip timer leaks, rejected fullscreen exits, SSR-stable IDs, duplicate DiffView backend calls and dark editor token contrast [`#437`](https://github.com/janosh/svelte-widgets/pull/437) [`#438`](https://github.com/janosh/svelte-widgets/pull/438) [`#439`](https://github.com/janosh/svelte-widgets/pull/439)

## [v1.2.0](https://github.com/janosh/svelte-widgets/compare/v1.1.0...v1.2.0)

> 30 July 2026

- Add accessible portal-rendered `Sheet` edge panels, snippet-driven `Tabs` with automatic/manual activation and `Accordion` with single/multiple expansion [`#436`](https://github.com/janosh/svelte-widgets/pull/436)
- Add `file_drop` attachment with accept filtering, directory expansion and explicit drop errors [`#436`](https://github.com/janosh/svelte-widgets/pull/436)
- Add hover/focus triggers and open/close delays to `Popover`
- Add rich snippet bodies and validated `ask_prompt()` requests to the queued dialog API
- Extract `apply_theme_mode`, `resolve_theme_mode`, `system_preference` and shared `theme` state to `svelte-widgets/theme`, keeping ThemeToggle, CommandMenu and PageSearch synchronized without duplicated storage/DOM logic [`#435`](https://github.com/janosh/svelte-widgets/pull/435)
- Add `svelte-widgets/katex` with `katex_preprocess()`, a before/after pair protecting rendered KaTeX from mdsvex via collision-safe placeholders [`#435`](https://github.com/janosh/svelte-widgets/pull/435)
- Move `draggable`/`resizable` to pointer events with touch, pointer filtering/cancel/capture, reliable completion across iframes or focus loss and border-covering edge hit zones [`#434`](https://github.com/janosh/svelte-widgets/pull/434)
- Harden `dismiss_on: 'release'` against inside-origin clicks; add `backdrop_dismiss` to distinguish modal `::backdrop` from padding; wire dismissal through MultiSelect, Popover and DraggablePane, whose default is `release` and whose `inside` prop is element-only [`#434`](https://github.com/janosh/svelte-widgets/pull/434)
- Add `FullscreenButton` `placement="corner"` and optional per-page icons on `SubpageGrid`
- Make text search match NFC/NFD-equivalent Unicode and skip hidden form-control text
- **Breaking:** Unify build-time IDs, runtime anchors and `Toc` on one Unicode-preserving slugger/collision allocator; parse `>` in quoted attributes and ignore comments/code/script/style. IDs with punctuation/non-ASCII and duplicate suffixes change
- Document every headless subpath and attachment, including the lower-level backdrop and outside-press dismissal primitives

## [v1.1.0](https://github.com/janosh/svelte-widgets/compare/v1.0.0...v1.1.0)

> 27 July 2026

- Consolidate eight downstream components: generalized segmented control `ButtonGroup`, `Toast`, `ConfirmDialog`, `DraggablePane`, `FullscreenButton`, `Footer`, `ContributorList` and `LiteYouTubeEmbed` [`#433`](https://github.com/janosh/svelte-widgets/pull/433)
- Add `portal`, `contrast_color` and `forward_window_keydown` attachments, bringing the total to thirteen
- Add headless `svelte-widgets/toast-queue`, `/dialogs`, `/fullscreen`, `/clipboard`, `/print`, `/file-drop` and `/text-search` subpaths; text search spans inline nodes, skips `script`/`style`/`noscript` and preserves continuity around them
- Add shortcut rebinding via `event_to_combo`, `normalize_combo` and `sanitize_shortcut_overrides`, canonicalizing keydowns and resolving collisions
- Add `CmdSection` entries to `ContextMenu.actions` as ARIA `group`s of `menuitemradio`s with per-section selection
- Add `create_highlighter(grammars)` and `svelte-widgets/live-examples/create-highlighter`, avoiding the barrel's eager load of 34 grammars
- Expand `icon_data` from 25 to 142 matterviz-curated glyphs; support fill/stroke and multi-element SVGs. Name lookup still ships the full 56 kB map with any icon
- Add arbitrary-icon `DraggablePane.toggle` snippets while retaining component-owned buttons/geometry and `icon_style` for bundled icons; add `toc-exclude` and open-state `pane-open` classes
- Add sibling-rendered `ButtonGroup.option_suffix` for trailing links without nested controls, conditionally preserving `.options > button`; add `--btn-group-justify-content`, `--btn-group-btn-cursor`, `--btn-group-btn-hover-color`, `--btn-group-btn-hover-transform`, `--btn-group-btn-transition` and rich `tooltip_options`
- Add `ContextMenu.dismiss` for full `click_outside` configuration over `{ escape: true }`, including `dismiss_on: 'release'`; add `trigger: 'none'` for externally controlled positioning
- Add opt-in `focus_trap.root`, `on_escape` and `recapture`; `root` shares `click_outside.scope`'s shape, resolves per keystroke and routes Escape through the layer stack so nested traps close independently
- Add custom priority ladders via `create_toast_queue({ priorities })`, with related types generic over the configured list; unknown values throw instead of ranking `-1`, and the function now takes options rather than bare `max_pending`
- Mark only `dist/index.js`, which patches `Element.prototype.scrollIntoViewIfNeeded` on import, as side-effectful so bundlers can drop all other unused modules
- Add `svelte-widgets/icons`; re-export `icon_data` and `IconName` from the root, using `IconName` for `Icon`, `ButtonGroup`, `DraggablePane` and `FullscreenButton` props
- Drop the unused `vite-plus` peer dependency; it only appears in `vite-config.d.ts`, whose subpath already requires vite-plus
- Fix `parse_shortcut` resolving `mod` as no modifier in `matches_shortcut`; add `space` matching (`run_hotkeys` was unaffected)
- Make same-name `highlight_matches`/`highlight_ranges` share the union of their ranges until the last owner releases it
- Fix npm `Toast.svelte` store resolution by rewriting `.ts` specifiers inside packaged `.svelte` files
- Fix `MultiSelect`, `Masonry`, `Popover`, `ContextMenu`, `LiteYouTubeEmbed` and `Nav` stringifying legal `ClassValue` arrays/objects as `[object Object]`; pass them through Svelte's clsx handling
- Preserve both internal and consumer handlers: `Masonry.onscroll` no longer disables virtualization and `LiteYouTubeEmbed.onclick` is no longer discarded

## [v1.0.0](https://github.com/janosh/svelte-widgets/compare/v11.8.0...v1.0.0)

> 27 July 2026

- Add `Popover`, `ContextMenu`, and `float`/`focus_trap`/`hotkey` attachments with layer-by-layer Escape dismissal [`#431`](https://github.com/janosh/svelte-widgets/pull/431)
- Absorb `svelte-toc` and `svelte-bricks`, shipping `Toc`/`Masonry`, tests and `svelte-widgets/Toc.svelte`/`svelte-widgets/Masonry.svelte` subpaths [`#432`](https://github.com/janosh/svelte-widgets/pull/432)
- Add Pagefind-powered `PageSearch` and expand `CommandMenu` with async action loading, navigation and match highlighting [`#428`](https://github.com/janosh/svelte-widgets/pull/428)
- Add Shift-click/Shift+Arrow `rangeSelect`, `onrangeSelect` and `selectAllScope` values `visible`/`matching` [`#429`](https://github.com/janosh/svelte-widgets/pull/429)
- Pass an `AbortSignal` to `loadOptions` and abort superseded searches [`#429`](https://github.com/janosh/svelte-widgets/pull/429)
- Speed up hot paths: 2.4x option filtering on 2000 labels, 7.0x hotkey matching on 500 actions, 3.9x syntax-highlight HTML [`#430`](https://github.com/janosh/svelte-widgets/pull/430)
- Chain consumer handlers so `onclick`/`onkeydown`/`onclose` cannot disable `CopyButton`, `ThemeToggle`, `FileDetails`, `CodeExample`, `CommandMenu` or `Nav` internals [`#429`](https://github.com/janosh/svelte-widgets/pull/429)
- Ignore modifier-free `CommandMenu` hotkeys while focus sits in a text field [`#430`](https://github.com/janosh/svelte-widgets/pull/430)
- Fix dropdown portal activation in shadow roots and teardown `NotFoundError` [`#429`](https://github.com/janosh/svelte-widgets/pull/429)
- Validate `OptionStyle` objects even when no style key is passed [`#429`](https://github.com/janosh/svelte-widgets/pull/429)
- Add a `svelte-widgets/types` subpath export [`#428`](https://github.com/janosh/svelte-widgets/pull/428)
- Make previously vacuous Vitest tests effective [`79625e0`](https://github.com/janosh/svelte-widgets/commit/79625e0)
- **Breaking:** Rename `svelte-multiselect` to `svelte-widgets` and restart at v1.0.0; `MultiSelect` becomes one of 19 components, imports move to the root and subpaths such as `svelte-widgets/attachments`, and older entries refer to `svelte-multiselect` [`#432`](https://github.com/janosh/svelte-widgets/pull/432)
- **Breaking:** Deprecate `svelte-toc`/`svelte-bricks`; replace their default imports with `import { Toc, Masonry } from 'svelte-widgets'`. Warnings now name the component instead of the old package [`#432`](https://github.com/janosh/svelte-widgets/pull/432)
- **Breaking:** Rename `CmdPalette` to `CommandMenu` and `PagefindPalette` to `PageSearch`. The old names are removed [`#428`](https://github.com/janosh/svelte-widgets/pull/428)
- **Breaking:** Change `click_outside` from `click` to `pointerdown`; merge `exclude`/`include` into `inside`; rename `trigger`→`dismiss_on: press | release` and `outside-click`→`dismiss`; add `{ focus_inside, via, event }` callback detail [`#431`](https://github.com/janosh/svelte-widgets/pull/431)

## [v11.8.0](https://github.com/janosh/svelte-widgets/compare/v11.7.2...v11.8.0)

> 9 July 2026

- Add async `oncreate` support: return a Promise (or thenable) to persist user-created options before they're added; spinner + `aria-busy` while pending, rejections abort the add [`#427`](https://github.com/janosh/svelte-widgets/pull/427)
- Add `virtualList` prop for windowed dropdown rendering of large flat option lists (tunable `itemHeight`/`overscan`) [`#427`](https://github.com/janosh/svelte-widgets/pull/427)
- Add portal `placement` param: `auto` (new default) flips the dropdown above the input when it would overflow the viewport bottom [`#427`](https://github.com/janosh/svelte-widgets/pull/427)
- Fix 19 bugs across `MultiSelect`, attachments, `CmdPalette`, `CodeExample`, and heading-anchors, incl. falsy options (`0`) unselectable via keyboard, foreign drag-drops corrupting `selected`, keyboard nav escaping `maxOptions`, group deselect bypassing `minSelect`, missing IME composition guard, duplicate options crashing the keyed each, `sortable` destroying header markup, cross-instance tooltip clearing, and Unicode highlight offsets [`#427`](https://github.com/janosh/svelte-widgets/pull/427)
- Give tooltips a visible theme-aware default border and audit the test suite (~58 redundant tests removed, ~50 regression tests added) [`#427`](https://github.com/janosh/svelte-widgets/pull/427)
- Fix schemeless-page tooltip readability and support partial `OptionStyle` objects [`#426`](https://github.com/janosh/svelte-widgets/pull/426)
- Fix tooltip, focus, and shortcut edge cases [`#425`](https://github.com/janosh/svelte-widgets/pull/425)
- Fix retain-focus dropdown behavior [`#424`](https://github.com/janosh/svelte-widgets/pull/424)
- Clean up Svelte formatting, types, and low-value tests [`#422`](https://github.com/janosh/svelte-widgets/pull/422)
- Simplify Vite/Svelte setup and tighten tests [`#421`](https://github.com/janosh/svelte-widgets/pull/421)

## [v11.7.2](https://github.com/janosh/svelte-widgets/compare/v11.7.1...v11.7.2)

> 11 June 2026

- Harden components, add CmdPalette frecency feature, and expand test coverage [`#418`](https://github.com/janosh/svelte-widgets/pull/418)
- Add `expandIconPosition` prop, `beforeInput` snippet, and expand icon dropdown toggle [`#420`](https://github.com/janosh/svelte-widgets/pull/420)
- Fix command palette dialog positioning [`2fa2ade`](https://github.com/janosh/svelte-widgets/commit/2fa2ade)
- Tighten lint rules and fix violations [`d081170`](https://github.com/janosh/svelte-widgets/commit/d081170)

## [v11.7.1](https://github.com/janosh/svelte-widgets/compare/v11.7.0...v11.7.1)

> 14 May 2026

- Add editable input dropdown mode [`#416`](https://github.com/janosh/svelte-widgets/pull/416)
- Fix `loadOptions` scrollbar absence with small `batchSize` [`#413`](https://github.com/janosh/svelte-widgets/pull/413)
- Improve `MultiSelect`, `CmdPalette`, and `Nav` accessibility; add package smoke coverage in CI [`#417`](https://github.com/janosh/svelte-widgets/pull/417)
- **Breaking:** Remove attachments from the main package export. Import them from `svelte-multiselect/attachments` instead [`c50fb7f`](https://github.com/janosh/svelte-widgets/commit/c50fb7f)
- **Breaking:** Make tooltip HTML rendering opt-in via `allow_html: true` and treat tooltip content as plain text by default [`#417`](https://github.com/janosh/svelte-widgets/pull/417)

## [v11.7.0](https://github.com/janosh/svelte-widgets/compare/v11.6.4...v11.7.0)

> 9 April 2026

- Add `parse_paste` prop, fix shortcut defaults and select-all UX [`#407`](https://github.com/janosh/svelte-widgets/pull/407)
- Add `oncreate` reject/transform, `onparsed_paste` event, `selectAllDisabledTitle` i18n [`#408`](https://github.com/janosh/svelte-widgets/pull/408)
- Reject whitespace-only input in `allowUserOptions` mode [`#410`](https://github.com/janosh/svelte-widgets/pull/410)
- Fix whitespace guards, falsy value sync, paste reporting, sortable bugs, and type safety [`#411`](https://github.com/janosh/svelte-widgets/pull/411)
- Block option creation during `loadOptions` debounce window [`#404`](https://github.com/janosh/svelte-widgets/pull/404)
- Fix tooltip background not inheriting page theme [`#405`](https://github.com/janosh/svelte-widgets/pull/405)

## [v11.6.4](https://github.com/janosh/svelte-widgets/compare/v11.6.3...v11.6.4)

> 19 March 2026

- Suppress user messages during async loading [`#403`](https://github.com/janosh/svelte-widgets/pull/403)
- Add left/right arrow key navigation between selected items [`#402`](https://github.com/janosh/svelte-widgets/pull/402)
- Replace pre-commit/prek with vp staged, enable pedantic linting category [`6317a47`](https://github.com/janosh/svelte-widgets/commit/6317a47)
- Enable type-aware linting and fix all 168 errors [`3fd9b2c`](https://github.com/janosh/svelte-widgets/commit/3fd9b2c)
- Migrate project tooling to vite-plus and align CI/test commands [`9bfac33`](https://github.com/janosh/svelte-widgets/commit/9bfac33)
- Fix spurious onopen/onclose events and vite plugin HMR reload [`0ad83f8`](https://github.com/janosh/svelte-widgets/commit/0ad83f8)
- Add theme toggle and demo overview navigation pages [`351baf9`](https://github.com/janosh/svelte-widgets/commit/351baf9)
- Replace svelte-preprocess with acorn, update deps, harden test assertions [`6fe18c2`](https://github.com/janosh/svelte-widgets/commit/6fe18c2)

## [v11.6.3](https://github.com/janosh/svelte-widgets/compare/v11.6.2...v11.6.3)

> 8 March 2026

- Tooltip: suppress native title, auto-flip placement, sync arrow [`#398`](https://github.com/janosh/svelte-widgets/pull/398)
- Fix live example CSS resolution during SSR [`#399`](https://github.com/janosh/svelte-widgets/pull/399)
- Enrich snippet props and event callback payloads [`#400`](https://github.com/janosh/svelte-widgets/pull/400)

## [v11.6.2](https://github.com/janosh/svelte-widgets/compare/v11.6.1...v11.6.2)

> 19 February 2026

- Add `CopyButton` disabled/reset/callback support with demo page [`#397`](https://github.com/janosh/svelte-widgets/pull/397)
- Fix hidden dropdown scroll height and dynamic `createOptionMsg` support [`#396`](https://github.com/janosh/svelte-widgets/pull/396)

## [v11.6.1](https://github.com/janosh/svelte-widgets/compare/v11.6.0...v11.6.1)

> 3 February 2026

- Use value field for key function to prevent case-variant crashes [`#392`](https://github.com/janosh/svelte-widgets/pull/392)
- Add dropdown cooldown and CSS custom properties to Nav [`#393`](https://github.com/janosh/svelte-widgets/pull/393)
- Add tooltip shrink-to-fit algorithm and fix reactive content updates [`#394`](https://github.com/janosh/svelte-widgets/pull/394)
- Simplify syntax highlighting with starry-night common bundle [`#395`](https://github.com/janosh/svelte-widgets/pull/395)

### New contributors

- @davidamacey made their first contribution in [`#392`](https://github.com/janosh/svelte-widgets/pull/392)

## [v11.6.0](https://github.com/janosh/svelte-widgets/compare/v11.5.2...v11.6.0)

> 25 January 2026

- Add fallback for crypto.randomUUID to prevent crash in non-secure contexts [`#386`](https://github.com/janosh/svelte-widgets/pull/386)
- Add pinned dropdown feature to Nav component [`#387`](https://github.com/janosh/svelte-widgets/pull/387)
- Add selection history with undo/redo support [`#388`](https://github.com/janosh/svelte-widgets/pull/388)
- Reduce live-examples dependencies by 4 packages [`#390`](https://github.com/janosh/svelte-widgets/pull/390)

### New contributors

- @AlessioBugetti made their first contribution in [`#386`](https://github.com/janosh/svelte-widgets/pull/386)

## [v11.5.2](https://github.com/janosh/svelte-widgets/compare/v11.5.0...v11.5.2)

> 18 January 2026

- Enhance tooltip attachment with new options and accessibility [`#378`](https://github.com/janosh/svelte-widgets/pull/378)
- Use :where() for user-overridable CSS selectors [`#381`](https://github.com/janosh/svelte-widgets/pull/381)
- Add heading-anchors module for SSR-compatible heading links [`#382`](https://github.com/janosh/svelte-widgets/pull/382)
- Add 4 new event callbacks for user feedback and analytics [`#383`](https://github.com/janosh/svelte-widgets/pull/383)
- Enhance Nav component with extended route configuration [`#384`](https://github.com/janosh/svelte-widgets/pull/384)

## [v11.5.0](https://github.com/janosh/svelte-widgets/compare/v11.4.0...v11.5.0)

> 4 January 2026

- Add `MultiSelect` `onreorder` event and fire `onchange` event on drag-drop reordering [`#373`](https://github.com/janosh/svelte-widgets/pull/373)
- Prevent extra binding updates on init and selection [`#374`](https://github.com/janosh/svelte-widgets/pull/374)
- Option grouping with collapsible headers and per-group select all [`#375`](https://github.com/janosh/svelte-widgets/pull/375)
- `resizable` attachment + `MultiSelect` keyboard shortcuts + more test coverage [`#376`](https://github.com/janosh/svelte-widgets/pull/376)
- ARIA 1.2 combobox pattern for VoiceOver accessibility [`#377`](https://github.com/janosh/svelte-widgets/pull/377)

## [v11.4.0](https://github.com/janosh/svelte-widgets/compare/v11.3.0...v11.4.0)

> 25 December 2025

- Add prop `selectAllOption: boolean = false` to `MultiSelect` [`#345`](https://github.com/janosh/svelte-widgets/pull/345)
- Change `closeDropdownOnSelect` default from `'if-mobile'` to `false` [`#349`](https://github.com/janosh/svelte-widgets/pull/349)
- Don't open dropdown when clicking on selected options [`#355`](https://github.com/janosh/svelte-widgets/pull/355)
- Add `MultiSelect` prop `selectedFlipParams` for customizable flip animation [`#358`](https://github.com/janosh/svelte-widgets/pull/358)
- Prevent mouse hover during scroll from overriding `MultiSelect` arrow key navigation [`#359`](https://github.com/janosh/svelte-widgets/pull/359)
- Overload `placeholder` prop to support `object | string` with `persistent` option [`#360`](https://github.com/janosh/svelte-widgets/pull/360)
- Fix `resetFilterOnAdd` for Enter/selectAll, add `can_remove`/`is_object` helpers, prevent spurious `removeAll` events [`#361`](https://github.com/janosh/svelte-widgets/pull/361)
- Fix enter key deselection now preserves `searchText` (matching mouse behavior) [`#363`](https://github.com/janosh/svelte-widgets/pull/363)
- Prevent infinite loops with array-cloning reactive wrappers (stores, Superforms) [`#365`](https://github.com/janosh/svelte-widgets/pull/365)
- Don't render message `<li>` when duplicateOptionMsg/noMatchingOptionsMsg/createOptionMsg is empty [`#366`](https://github.com/janosh/svelte-widgets/pull/366)
- Release v11.4.0 + fix Svelte Playground links and npm package compatibility [`#368`](https://github.com/janosh/svelte-widgets/pull/368)

## [v11.3.0](https://github.com/janosh/svelte-widgets/compare/v11.2.4...v11.3.0)

> 9 November 2025

- Allow initializing `selected` from `value` prop [`#338`](https://github.com/janosh/svelte-widgets/pull/338)
- Fix generic type inference in `MultiSelect` [`#340`](https://github.com/janosh/svelte-widgets/pull/340)
- Better `Nav.svelte` with dropdown menus and a burger button for mobile views [`#341`](https://github.com/janosh/svelte-widgets/pull/341)

## [v11.2.4](https://github.com/janosh/svelte-widgets/compare/v11.2.3...v11.2.4)

> 4 October 2025

- Add prop `fuzzy: boolean = true` to `MultiSelect` and `CmdPalette` for fuzzy option filtering [`#334`](https://github.com/janosh/svelte-widgets/pull/334) by @janosh
- Fix broken mobile touch selection with portal enabled [`#336`](https://github.com/janosh/svelte-widgets/pull/336) by @janosh
- Immediately hide tooltip on scroll + icon fixes in MultiSelect + type fixes in CmdPalette and PrevNext by @janosh

## [v11.2.3](https://github.com/janosh/svelte-widgets/compare/v11.2.2...v11.2.3)

> 13 August 2025

- Items can no longer be removed via backspace when that would violate minSelect [`#328`](https://github.com/janosh/svelte-widgets/pull/328)
- Add `/events` demo page [`#329`](https://github.com/janosh/svelte-widgets/pull/329)
- Add MultiSelect prop `keepSelectedInDropdown: false | 'plain' | 'checkboxes'` [`#331`](https://github.com/janosh/svelte-widgets/pull/331)
- Add /attachments demo page + add arrow to tooltip [`#332`](https://github.com/janosh/svelte-widgets/pull/332)

## [v11.2.2](https://github.com/janosh/svelte-widgets/compare/v11.2.1...v11.2.2)

> 12 July 2025

- Add Svelte attachments: `draggable`, `sortable`, `tooltip`, `highlight_matches`, `click_outside` [`#325`](https://github.com/janosh/svelte-widgets/pull/325)

## [v11.2.1](https://github.com/janosh/svelte-widgets/compare/v11.2.0...v11.2.1)

> 11 July 2025

- Drop accidental `highlight.js` dependency [`#324`](https://github.com/janosh/svelte-widgets/pull/324)

## [v11.2.0](https://github.com/janosh/svelte-widgets/compare/v11.1.1...v11.2.0)

> 11 July 2025

- Better getting started docs [`#312`](https://github.com/janosh/svelte-widgets/pull/312)
- `removeAll` event timing: clear `selected` before events fire [`#313`](https://github.com/janosh/svelte-widgets/pull/313)
- Open dropdown on programmatic focus and close it on blur [`#314`](https://github.com/janosh/svelte-widgets/pull/314)
- Fix `<input>` adding unwanted width when options selected [`#315`](https://github.com/janosh/svelte-widgets/pull/315)
- MultiSelect fire `oncreate` event for all user-created options [`#316`](https://github.com/janosh/svelte-widgets/pull/316)
- Add new value `'retain-focus'` for prop `closeDropdownOnSelect` [`#318`](https://github.com/janosh/svelte-widgets/pull/318)
- Swap `node` for `deno` [`#319`](https://github.com/janosh/svelte-widgets/pull/319)
- Migrate useful Svelte components: `CodeExample`, `CopyButton`, `FileDetails`, `GitHubCorner`, `Icon`, `PrevNext`, `RadioButtons`, `Toggle` [`#323`](https://github.com/janosh/svelte-widgets/pull/323)

## [v11.1.1](https://github.com/janosh/svelte-widgets/compare/v11.1.0...v11.1.1)

> 20 May 2025

- More playwright tests for active+inactive portal [`66ebd8d`](https://github.com/janosh/svelte-widgets/commit/66ebd8dedc799180daba0af734f9cbebd1b7c723)
- Remove `svelte-multiselect` with pnpm [`bc6ee6c`](https://github.com/janosh/svelte-widgets/commit/bc6ee6c5a75d0c7c223159ee72da568e5eb6befd)
- Replace `browser` from @app/env import with `typeof window` check in portal() action to support non-sveltekit apps [`2a8f116`](https://github.com/janosh/svelte-widgets/commit/2a8f116b89b9f42e075f57dc7ecb2b63a4065723)
- Remove unused link-check-config.json [`c4f26ef`](https://github.com/janosh/svelte-widgets/commit/c4f26efda66e3a153cf2a5ec0fcd2de29d19f4bc)

## [v11.1.0](https://github.com/janosh/svelte-widgets/compare/v11.0.0...v11.1.0)

> 17 May 2025

- Multiselect portal [`#306`](https://github.com/janosh/svelte-widgets/pull/306) [`#301`](https://github.com/janosh/svelte-widgets/issues/301)

## [v11.0.0](https://github.com/janosh/svelte-widgets/compare/v11.0.0-rc.1...v11.0.0)

> 15 May 2025

- Prevent empty style attributes on `ul.selected > li` and `ul.options > li` [`#304`](https://github.com/janosh/svelte-widgets/pull/304)
- **Breaking:** Svelte 5 [`#295`](https://github.com/janosh/svelte-widgets/pull/295)
- Update and fix linting, fix 2 dead readme links [`91f22d0`](https://github.com/janosh/svelte-widgets/commit/91f22d0cafdf931607288d18c5268badd358d83b)

## [v11.0.0-rc.1](https://github.com/janosh/svelte-widgets/compare/v10.3.0...v11.0.0-rc.1)

> 24 October 2024

- Update `MultiSelect.svelte` for Svelte 5 compatibility [`#293`](https://github.com/janosh/svelte-widgets/pull/293)

## [v10.3.0](https://github.com/janosh/svelte-widgets/compare/v10.2.0...v10.3.0)

> 8 April 2024

- `MultiSelect` fix form validation not resetting when `required` prop changes [`#286`](https://github.com/janosh/svelte-widgets/pull/286)
- Update readme.md [`#283`](https://github.com/janosh/svelte-widgets/pull/283)
- Housekeeping [`#282`](https://github.com/janosh/svelte-widgets/pull/282)
- Improve docs around Events [`#280`](https://github.com/janosh/svelte-widgets/pull/280)
- Add props `style`, `inputStyle`, `liOptionStyle`, `liSelectedStyle`, `ulSelectedStyle`, `ulOptionsStyle` [`#279`](https://github.com/janosh/svelte-widgets/pull/279)
- Add props `liUserMsgClass` and `liUserMsgActiveClass` [`#274`](https://github.com/janosh/svelte-widgets/pull/274)
- Link check treat 403 http status as alive, update deps [`1b04c15`](https://github.com/janosh/svelte-widgets/commit/1b04c15eb71ba608c863562cb81e66bc24d21baf)

## [v10.2.0](https://github.com/janosh/svelte-widgets/compare/v10.1.0...v10.2.0)

> 21 September 2023

- **Breaking:** Rename `focusInputOnSelect` to `closeDropdownOnSelect` [`#267`](https://github.com/janosh/svelte-widgets/pull/267)
- Fix empty `event.detail.options` payload on `removeAll` [`#266`](https://github.com/janosh/svelte-widgets/pull/266)
- Update deps [`58cee43`](https://github.com/janosh/svelte-widgets/commit/58cee43adc8bb4a25befb0d804a73752e1d4ced5)

## [v10.1.0](https://github.com/janosh/svelte-widgets/compare/v10.0.0...v10.1.0)

> 18 July 2023

- Always show `createOptionMsg` if `allowUserOptions` is truthy and user entered text [`#254`](https://github.com/janosh/svelte-widgets/pull/254)
- Add key `style` to `ObjectOption` for per-option inline CSS [`#252`](https://github.com/janosh/svelte-widgets/pull/252)
- Make `selected` and `value` each reactive to each other [`#250`](https://github.com/janosh/svelte-widgets/pull/250)
- [pre-commit.ci] pre-commit autoupdate [`#246`](https://github.com/janosh/svelte-widgets/pull/246)

## [v10.0.0](https://github.com/janosh/svelte-widgets/compare/v9.0.0...v10.0.0)

> 1 July 2023

- Release v10.0.0 [`#245`](https://github.com/janosh/svelte-widgets/pull/245)
- Add Multiselect prop `maxOptions: number` [`#243`](https://github.com/janosh/svelte-widgets/pull/243)
- Add `<slot name="user-msg">` [`#240`](https://github.com/janosh/svelte-widgets/pull/240)
- Rename prop `duplicateFunc()` to `key()` [`#238`](https://github.com/janosh/svelte-widgets/pull/238)
- Declare types [`#236`](https://github.com/janosh/svelte-widgets/pull/236)
- Add `<slot name="after-input">` [`0fe8e8d`](https://github.com/janosh/svelte-widgets/commit/0fe8e8d59e7dbfe8a650079c052a1ed7902c69fa)
- Add sentence on inputmode='none' use case for hiding on-screen keyboards to readme [`466f0a1`](https://github.com/janosh/svelte-widgets/commit/466f0a12e866ba525194924902b67401397aa21f)

## [v9.0.0](https://github.com/janosh/svelte-widgets/compare/v8.6.2...v9.0.0)

> 1 June 2023

- Revert "Fix Svelte 3.57 a11y [`#215`](https://github.com/janosh/svelte-widgets/pull/215)" [`#232`](https://github.com/janosh/svelte-widgets/pull/232)
- Add default slot [`#231`](https://github.com/janosh/svelte-widgets/pull/231)
- CmdPalette add prop close_keys [`099e1ac`](https://github.com/janosh/svelte-widgets/commit/099e1acbae8b66b0a10129ecb2930bb10920974f)
- Add copy buttons to all code fences [`950dcf6`](https://github.com/janosh/svelte-widgets/commit/950dcf64ccc91471ebf5dc3b7ef169156ef86e44)

## [v8.6.2](https://github.com/janosh/svelte-widgets/compare/v8.6.1...v8.6.2)

> 15 May 2023

- Remove circular import between `MultiSelect` and `index.ts` [`#230`](https://github.com/janosh/svelte-widgets/pull/230)
- Automatically add "bug" label to bug report issues [`#229`](https://github.com/janosh/svelte-widgets/pull/229)
- Allow `createOptionMsg=null` to suppress console error when `allowUserOptions` thruthy [`#227`](https://github.com/janosh/svelte-widgets/pull/227)
- Fix MultiSelect unable to deselect object options [`#226`](https://github.com/janosh/svelte-widgets/pull/226)
- Update pnpm instructions [`#224`](https://github.com/janosh/svelte-widgets/pull/224)

## [v8.6.1](https://github.com/janosh/svelte-widgets/compare/v8.6.0...v8.6.1)

> 30 April 2023

- Fix `svelte-check` errors [`#223`](https://github.com/janosh/svelte-widgets/pull/223)
- Hide dropdown when custom messages are empty [`#220`](https://github.com/janosh/svelte-widgets/pull/220)
- DRY workflows [`#218`](https://github.com/janosh/svelte-widgets/pull/218)
- Allow object options to share the same label [`#217`](https://github.com/janosh/svelte-widgets/pull/217)
- Delete wait_for_animation_end() and fix tests to use playwright auto-waiting correctly [`2493029`](https://github.com/janosh/svelte-widgets/commit/249302938315a69dd6d16c9f35b0a1fb5471bbeb)
- Don't highlight noMatchingOptionsMsg `<span>` in sms-search-matches [`a1feca7`](https://github.com/janosh/svelte-widgets/commit/a1feca747ac5cf7de4e2de2408d14b9a033e8afa)

## [v8.6.0](https://github.com/janosh/svelte-widgets/compare/v8.5.0...v8.6.0)

> 19 March 2023

- Fix Svelte 3.57 a11y [`#215`](https://github.com/janosh/svelte-widgets/pull/215)
- Add prop `highlightMatches` to `MultiSelect` [`#212`](https://github.com/janosh/svelte-widgets/pull/212)
- Add missing role attr for `<li>` [`#211`](https://github.com/janosh/svelte-widgets/pull/211)
- Update deps, set TS moduleResolution=bundler [`a12835e`](https://github.com/janosh/svelte-widgets/commit/a12835ee312174fa247a38742a8724ac540c8808)

## [v8.5.0](https://github.com/janosh/svelte-widgets/compare/v8.4.0...v8.5.0)

> 9 March 2023

- Fix Lighthouse a11y issues [`#210`](https://github.com/janosh/svelte-widgets/pull/210)
- Clear selected and searchText first, then trigger removeAll and change events in remove_all() [`#208`](https://github.com/janosh/svelte-widgets/issues/208)
- Add props style, span_style, open, dialog, input, placeholder to CmdPalette + pipe through all other props to MultiSelect [`97e6815`](https://github.com/janosh/svelte-widgets/commit/97e6815cf0eb87a13303922f0186ceb0434b72a9)
- Fix /css-classes example not applying styles from external classes [`aa1e28e`](https://github.com/janosh/svelte-widgets/commit/aa1e28e482999ff496a2b12a1aefc4cc80ada798)

## [v8.4.0](https://github.com/janosh/svelte-widgets/compare/v8.3.0...v8.4.0)

> 1 March 2023

- Make first matching option active automatically on entering searchText [`#206`](https://github.com/janosh/svelte-widgets/pull/206)
- Add src/lib/NavPalette.svelte invoked with cmd+k for keyboard-only site navigation [`e3f4ea9`](https://github.com/janosh/svelte-widgets/commit/e3f4ea955970bc81973420fb197ce68ac55cc391)
- Rename NavPalette to CmdPalette and make it execute generic actions on item select [`b27cd80`](https://github.com/janosh/svelte-widgets/commit/b27cd806c4c7c1bbf3d311e2d5ba6c7844eabb8d)
- Update to svelte-package v2 [`8d3df3e`](https://github.com/janosh/svelte-widgets/commit/8d3df3ef5d742f3f3b7041f339d4b8cac556e0e6)
- Fix selected options having cursor: grab (to indicate drag and drop support to change order) even if only single option selected [`3309e1e`](https://github.com/janosh/svelte-widgets/commit/3309e1e176e0a55945fdc9b30e7ff290dabe3cf0)

## [v8.3.0](https://github.com/janosh/svelte-widgets/compare/v8.2.4...v8.3.0)

> 25 January 2023

- Don't error on removing options that are in `selected` but not in `options` array [`#204`](https://github.com/janosh/svelte-widgets/pull/204)
- Add class 'remove' to buttons that remove selected options [`#202`](https://github.com/janosh/svelte-widgets/pull/202)
- Add prop allowEmpty: boolean = false [`#198`](https://github.com/janosh/svelte-widgets/pull/198)
- Support `immutable` Svelte compiler option [`#197`](https://github.com/janosh/svelte-widgets/pull/197)
- Group demo routes [`e813e48`](https://github.com/janosh/svelte-widgets/commit/e813e480716f29ab4bdd53f90afe56485507fb1c)
- **Breaking:** Rename addOptionMsg to createOptionMsg [`f24e025`](https://github.com/janosh/svelte-widgets/commit/f24e0256fcdc32c90ed798edbb663a6be18ebe00)

## [v8.2.4](https://github.com/janosh/svelte-widgets/compare/v8.2.3...v8.2.4)

> 8 January 2023

- Coverage badges [`#190`](https://github.com/janosh/svelte-widgets/pull/190)
- Add type inference for the `options` prop [`#189`](https://github.com/janosh/svelte-widgets/pull/189)
- Add type inference for the `options` prop [`#189`](https://github.com/janosh/svelte-widgets/pull/189) [`#78`](https://github.com/janosh/svelte-widgets/issues/78)
- Merge ExampleCode.svelte with CollapsibleCode.svelte [`56ff99b`](https://github.com/janosh/svelte-widgets/commit/56ff99bcc378c5582b303aa1c03302cdbceb3076)
- Add `svelte-zoo` with pnpm to outsource some site components and icons [`f2a387c`](https://github.com/janosh/svelte-widgets/commit/f2a387cbcc9b1471c4f76fb0df2b7c2a09c52951)
- Restore reactive searchText block in loading example [`846da66`](https://github.com/janosh/svelte-widgets/commit/846da66af058ac1f448c8aaa513d12fb4c2ac4cc)
- Fix bunch of TS errors, add playwright test for dragging selected options to reorder [`a483217`](https://github.com/janosh/svelte-widgets/commit/a4832176f6fceb5346af2d4cd8ecc01a5626ab43)
- Add update-coverage package.json script [`1094f08`](https://github.com/janosh/svelte-widgets/commit/1094f08cec9d6fd2f54b058af05022ab35ec4ac9)
- Add vite alias $root to clean up package.json, readme|contributing|changelog.md imports [`c19cbe4`](https://github.com/janosh/svelte-widgets/commit/c19cbe4e38413bbcd04d4e35eddcd4cd88c67662)
- Mv src/components src/site [`3683ed7`](https://github.com/janosh/svelte-widgets/commit/3683ed70f19498070ffe9e95c0261c688fb2f7c7)

## [v8.2.3](https://github.com/janosh/svelte-widgets/compare/v8.2.2...v8.2.3)

> 28 December 2022

- Add 'Open in StackBlitz' links to example code fences [`ac07557`](https://github.com/janosh/svelte-widgets/commit/ac075576c261892807faa0071b5f3e0b5b4fcd2c)

## [v8.2.2](https://github.com/janosh/svelte-widgets/compare/v8.2.1...v8.2.2)

> 18 December 2022

- Issue console warning if `sortSelected && selectedOptionsDraggable` [`#187`](https://github.com/janosh/svelte-widgets/pull/187)
- Add new slot named 'expand-icon' [`#186`](https://github.com/janosh/svelte-widgets/pull/186)

## [v8.2.1](https://github.com/janosh/svelte-widgets/compare/v8.2.0...v8.2.1)

> 10 December 2022

- Fix `allowUserOptions` preventing dropdown list navigation with up/down arrow keys [`#184`](https://github.com/janosh/svelte-widgets/pull/184)
- Mdsvexamples [`#182`](https://github.com/janosh/svelte-widgets/pull/182)
- Add changelog & contributing pages to site [`#181`](https://github.com/janosh/svelte-widgets/pull/181)
- Tweak contributing.md and css-classes example [`6f78033`](https://github.com/janosh/svelte-widgets/commit/6f78033826beb34cd00bf3282c93ac5328905735)
- Fix build error [`b896d36`](https://github.com/janosh/svelte-widgets/commit/b896d3643a0988b0d0bed832ba46bcad0e2c4494)
- Fix readme badge for gh-pages.yml status [`906b560`](https://github.com/janosh/svelte-widgets/commit/906b56024a826ed45263197b1267015d88f0a660)

## [v8.2.0](https://github.com/janosh/svelte-widgets/compare/v8.1.0...v8.2.0)

> 30 November 2022

- Add `changelog.md` [`#180`](https://github.com/janosh/svelte-widgets/pull/180)
- Draggable selected options [`#178`](https://github.com/janosh/svelte-widgets/pull/178)
- Set `<base href="/svelte-multiselect" />` `if !dev && !prerendering` [`#172`](https://github.com/janosh/svelte-widgets/pull/172)
- Publish docs to GitHub pages [`#170`](https://github.com/janosh/svelte-widgets/pull/170)
- Contributing docs plus issue and PR templates with StackBlitz repro starter [`#169`](https://github.com/janosh/svelte-widgets/pull/169)
- Add missing about field to bug-report issue template (closes [`#171`](https://github.com/janosh/svelte-widgets/issues/171)) [`#171`](https://github.com/janosh/svelte-widgets/issues/171)
- Fix prop form_input: set default value null to make it optional [`b150fe0`](https://github.com/janosh/svelte-widgets/commit/b150fe0032ebde82a319b23bd5e6b573e0c31721)

## [v8.1.0](https://github.com/janosh/svelte-widgets/compare/v8.0.4...v8.1.0)

> 18 November 2022

- Add minSelect prop [`#166`](https://github.com/janosh/svelte-widgets/pull/166)
- Add `pnpm test` to readme [`#168`](https://github.com/janosh/svelte-widgets/pull/168)
- Add class for maxSelectMsg [`#167`](https://github.com/janosh/svelte-widgets/pull/167)
- Allow `required=1 | 2 | ...` to set minimum number of selected options for form submission [`#161`](https://github.com/janosh/svelte-widgets/pull/161)
- Add minSelect prop [`#166`](https://github.com/janosh/svelte-widgets/pull/166) [`#163`](https://github.com/janosh/svelte-widgets/issues/163) [`#163`](https://github.com/janosh/svelte-widgets/issues/163) [`#163`](https://github.com/janosh/svelte-widgets/issues/163)
- Mv /max-select example to /min-max-select [`9838db8`](https://github.com/janosh/svelte-widgets/commit/9838db87d044a0d3d261c82ac1d654b9e32310d1)

## [v8.0.4](https://github.com/janosh/svelte-widgets/compare/v8.0.3...v8.0.4)

> 15 November 2022

- Form validation docs [`#159`](https://github.com/janosh/svelte-widgets/pull/159)
- Don't `console.error` about missing `options` if `disabled=true` [`#158`](https://github.com/janosh/svelte-widgets/pull/158)

## [v8.0.3](https://github.com/janosh/svelte-widgets/compare/v8.0.2...v8.0.3)

> 15 November 2022

- Test uncovered lines [`#157`](https://github.com/janosh/svelte-widgets/pull/157)
- Don't `console.error` about missing `options` if `loading=true` [`#156`](https://github.com/janosh/svelte-widgets/pull/156)
- Measure `vitest` coverage with `c8` [`#155`](https://github.com/janosh/svelte-widgets/pull/155)
- Increase --sms-min-height 19 → 22pt [`5d0e081`](https://github.com/janosh/svelte-widgets/commit/5d0e0815d0b488ae23b439a3f085dd083138c326)

## [v8.0.2](https://github.com/janosh/svelte-widgets/compare/v8.0.1...v8.0.2)

> 7 November 2022

- Pass JSON.stringified selected options to form submission handlers [`#152`](https://github.com/janosh/svelte-widgets/pull/152)
- Link check CI and readme housekeeping [`#149`](https://github.com/janosh/svelte-widgets/pull/149)
- REPL links for landing page examples [`#148`](https://github.com/janosh/svelte-widgets/pull/148)
- Add Collapsible code blocks to usage examples [`#143`](https://github.com/janosh/svelte-widgets/pull/143)
- REPL links for landing page examples [`#148`](https://github.com/janosh/svelte-widgets/pull/148) [`#144`](https://github.com/janosh/svelte-widgets/issues/144) [`#145`](https://github.com/janosh/svelte-widgets/issues/145) [`#146`](https://github.com/janosh/svelte-widgets/issues/146) [`#147`](https://github.com/janosh/svelte-widgets/issues/147)

## [v8.0.1](https://github.com/janosh/svelte-widgets/compare/v8.0.0...v8.0.1)

> 30 October 2022

- Revert SCSS preprocessing [`#141`](https://github.com/janosh/svelte-widgets/pull/141)
- Add unit tests for 2-/1-way binding of `activeIndex` and `activeOption` [`#139`](https://github.com/janosh/svelte-widgets/pull/139)

## [v8.0.0](https://github.com/janosh/svelte-widgets/compare/v7.1.0...v8.0.0)

> 22 October 2022

- Add new prop `value` [`#138`](https://github.com/janosh/svelte-widgets/pull/138)
- New prop resetFilterOnAdd [`#137`](https://github.com/janosh/svelte-widgets/pull/137)
- `yarn` to `pnpm` [`#134`](https://github.com/janosh/svelte-widgets/pull/134)
- Rename prop `noOptionsMsg` → `noMatchingOptionsMsg` [`#133`](https://github.com/janosh/svelte-widgets/pull/133)
- Remove props selectedLabels and selectedValues [`ef6598e`](https://github.com/janosh/svelte-widgets/commit/ef6598e8b0dc1f2f8cb687074463cb73b2f9ebff)

## [v7.1.0](https://github.com/janosh/svelte-widgets/compare/v7.0.2...v7.1.0)

> 13 October 2022

- Allow preventing duplicate options when allowUserOptions is thruthy [`#132`](https://github.com/janosh/svelte-widgets/pull/132)

## [v7.0.2](https://github.com/janosh/svelte-widgets/compare/v7.0.1...v7.0.2)

> 8 October 2022

- Fix TypeError: Cannot read properties of null (reading 'get_label') - take 2 [`#131`](https://github.com/janosh/svelte-widgets/pull/131)
- Fix selecting options with falsy labels (like 0) [`#130`](https://github.com/janosh/svelte-widgets/pull/130)

## [v7.0.1](https://github.com/janosh/svelte-widgets/compare/v7.0.0...v7.0.1)

> 6 October 2022

- Fix single select with arrow and enter keys [`#128`](https://github.com/janosh/svelte-widgets/pull/128)
- Add SCSS preprocessing [`#126`](https://github.com/janosh/svelte-widgets/pull/126)
- [pre-commit.ci] pre-commit autoupdate [`#124`](https://github.com/janosh/svelte-widgets/pull/124)
- More unit tests [`1adbc99`](https://github.com/janosh/svelte-widgets/commit/1adbc994b746b39c4ad081dc2573bf37f27c96c0)
- Test required but empty MultiSelect fails form validity check (i.e. causes unsubmittable form) and filled one passes it [`fd8b377`](https://github.com/janosh/svelte-widgets/commit/fd8b37782cd508aacfc8125c6647cefe56144b80)

## [v7.0.0](https://github.com/janosh/svelte-widgets/compare/v6.1.0...v7.0.0)

> 3 October 2022

- Make selected a single value (not a length-1 array) if maxSelect=1 [`#123`](https://github.com/janosh/svelte-widgets/pull/123)
- Fix TypeError: Cannot read properties of null (reading 'get_label') at MultiSelect.svelte:75 [`#122`](https://github.com/janosh/svelte-widgets/pull/122)
- Add stopPropagation to keydown handler (closes [`#114`](https://github.com/janosh/svelte-widgets/issues/114)) [`#114`](https://github.com/janosh/svelte-widgets/issues/114)

## [v6.1.0](https://github.com/janosh/svelte-widgets/compare/v6.0.3...v6.1.0)

> 30 September 2022

- Forward input DOM events [`#120`](https://github.com/janosh/svelte-widgets/pull/120)
- Props to manipulating inputmode and pattern attributes [`#116`](https://github.com/janosh/svelte-widgets/pull/116)
- Remove `userInputAs` prop reference [`#115`](https://github.com/janosh/svelte-widgets/pull/115)
- Fix top option not selectable with enter key [`#113`](https://github.com/janosh/svelte-widgets/pull/113)

## [v6.0.3](https://github.com/janosh/svelte-widgets/compare/v6.0.2...v6.0.3)

> 20 September 2022

- Fix using arrow keys to control active option in dropdown list [`#111`](https://github.com/janosh/svelte-widgets/pull/111)
- Set `@typescript-eslint/no-inferrable-types: off` in eslintrc [`c688773`](https://github.com/janosh/svelte-widgets/commit/c6887737871709cdadc2ef0835795d6c1696e34c)

## [v6.0.2](https://github.com/janosh/svelte-widgets/compare/v6.0.1...v6.0.2)

> 17 September 2022

- Test readme docs on CSS variables [`#109`](https://github.com/janosh/svelte-widgets/pull/109)
- Fix selected array not being initialized to options with preselected=true [`#108`](https://github.com/janosh/svelte-widgets/pull/108)

## [v6.0.1](https://github.com/janosh/svelte-widgets/compare/v6.0.0...v6.0.1)

> 13 September 2022

- Better props docs and test [`#105`](https://github.com/janosh/svelte-widgets/pull/105)
- Fix breaking change sveltekit:prefetch renamed to data-sveltekit-prefetch [`65ddbb9`](https://github.com/janosh/svelte-widgets/commit/65ddbb93c720e3d92d7bc3fec232f58e87c0ea6d)
- Fix .svx demo routes [`fde53f1`](https://github.com/janosh/svelte-widgets/commit/fde53f1225fda928412303256d48b77d122d19f1)
- Revert from adapter-netlify to adapter-static [`224144d`](https://github.com/janosh/svelte-widgets/commit/224144dce012d1eef515abafa542c6a6b7e063e8)

## [v6.0.0](https://github.com/janosh/svelte-widgets/compare/v5.0.6...v6.0.0)

> 3 September 2022

- Better on mobile and better about which option is active [`#103`](https://github.com/janosh/svelte-widgets/pull/103)
- SvelteKit routes auto migration [`#101`](https://github.com/janosh/svelte-widgets/pull/101)

## [v5.0.6](https://github.com/janosh/svelte-widgets/compare/v5.0.5...v5.0.6)

> 2 August 2022

- Fix 'Cannot find module `scroll-into-view-if-needed`' [`#99`](https://github.com/janosh/svelte-widgets/pull/99)

## [v5.0.5](https://github.com/janosh/svelte-widgets/compare/v5.0.4...v5.0.5)

> 2 August 2022

- Add `scroll-into-view-if-needed` ponyfill [`#97`](https://github.com/janosh/svelte-widgets/pull/97)

## [v5.0.4](https://github.com/janosh/svelte-widgets/compare/v5.0.3...v5.0.4)

> 17 July 2022

- Convert E2E tests from`vitest` to `@playwright/test` [`#95`](https://github.com/janosh/svelte-widgets/pull/95)
- Allow empty Multiselect [`#94`](https://github.com/janosh/svelte-widgets/pull/94)
- Add new slot `'remove-icon'` [`#93`](https://github.com/janosh/svelte-widgets/pull/93)
- [pre-commit.ci] pre-commit autoupdate [`#92`](https://github.com/janosh/svelte-widgets/pull/92)

## [v5.0.3](https://github.com/janosh/svelte-widgets/compare/v5.0.2...v5.0.3)

> 1 July 2022

- Reset `activeOption` to `null` if not in `matchingOptions` [`#90`](https://github.com/janosh/svelte-widgets/pull/90)

## [v5.0.2](https://github.com/janosh/svelte-widgets/compare/v5.0.1...v5.0.2)

> 27 June 2022

- Replace `li.scrollIntoViewIfNeeded()` with `li.scrollIntoView()` [`#88`](https://github.com/janosh/svelte-widgets/pull/88)
- Add new prop `parseLabelsAsHtml` [`#84`](https://github.com/janosh/svelte-widgets/pull/84)
- Try fix flaky test 'multiselect > can select and remove many options' [`2b0c453`](https://github.com/janosh/svelte-widgets/commit/2b0c453c794c0b3b82e81c5b994c10bc305a98d6)
- Bump netlify node to v18, update readme + deps [`586c724`](https://github.com/janosh/svelte-widgets/commit/586c724d471aece2b5a3726bb5eb145e36073fe3)
- Remove plausible.js analytics [`cd4c9f6`](https://github.com/janosh/svelte-widgets/commit/cd4c9f6e18e13959dfb4fcebe9acba7a875b83a2)

## [v5.0.1](https://github.com/janosh/svelte-widgets/compare/v5.0.0...v5.0.1)

> 23 April 2022

- Strongly typed custom events [`#79`](https://github.com/janosh/svelte-widgets/pull/79)

## [v5.0.0](https://github.com/janosh/svelte-widgets/compare/v4.0.6...v5.0.0)

> 21 April 2022

- Release v5 release [`#76`](https://github.com/janosh/svelte-widgets/pull/76)
- Work with string options as is, don't convert to objects internally [`#75`](https://github.com/janosh/svelte-widgets/pull/75)
- Release v5 release [`#76`](https://github.com/janosh/svelte-widgets/pull/76) [`#57`](https://github.com/janosh/svelte-widgets/issues/57)

## [v4.0.6](https://github.com/janosh/svelte-widgets/compare/v4.0.5...v4.0.6)

> 7 April 2022

- Fix backspace deleting multiple selected options if identical labels [`#72`](https://github.com/janosh/svelte-widgets/pull/72)
- Several fixes for `allowUserOptions` [`#69`](https://github.com/janosh/svelte-widgets/pull/69)
- [pre-commit.ci] pre-commit autoupdate [`#70`](https://github.com/janosh/svelte-widgets/pull/70)

## [v4.0.5](https://github.com/janosh/svelte-widgets/compare/v4.0.4...v4.0.5)

> 2 April 2022

- Fix MultiSelect `localStorage` binding [`#66`](https://github.com/janosh/svelte-widgets/pull/66)

## [v4.0.4](https://github.com/janosh/svelte-widgets/compare/v4.0.3...v4.0.4)

> 30 March 2022

- Move examples to new `src/routes/demos` dir [`#63`](https://github.com/janosh/svelte-widgets/pull/63)
- Make ToC position fixed (closes [`#64`](https://github.com/janosh/svelte-widgets/issues/64)) [`#64`](https://github.com/janosh/svelte-widgets/issues/64)
- Check for undefined (not falsy) value in rawOp processing (fixes #65) [`#65`](https://github.com/janosh/svelte-widgets/issues/65)
- LanguageSnippet change SVG icons src repo to vscode-icons for more coverage [`92390e9`](https://github.com/janosh/svelte-widgets/commit/92390e937a063b2b0c88e0ac6f9a9d8f3cb1eadd)
- More preselected slots in Examples.svelte [`cd0a01a`](https://github.com/janosh/svelte-widgets/commit/cd0a01a7a6b319299642b3c24c5caea8dc9dc24d)

## [v4.0.3](https://github.com/janosh/svelte-widgets/compare/v4.0.2...v4.0.3)

> 23 March 2022

- Add `aria-label` to hidden `.form-control` input [`#62`](https://github.com/janosh/svelte-widgets/pull/62)
- Add `aria-label` to hidden `.form-control` input [`#62`](https://github.com/janosh/svelte-widgets/pull/62) [`#58`](https://github.com/janosh/svelte-widgets/issues/58) [`#35`](https://github.com/janosh/svelte-widgets/issues/35)
- Fix dropdown closing when clicking between list items (closes [`#61`](https://github.com/janosh/svelte-widgets/issues/61)) [`#61`](https://github.com/janosh/svelte-widgets/issues/61)
- Add `kit.prerender.default: true` to `svelte.config.js` and move `src/{global,app}.d.ts` [`4a84913`](https://github.com/janosh/svelte-widgets/commit/4a8491380e08bad137ca7bdda9ee4ddd38abe3d6)

## [v4.0.2](https://github.com/janosh/svelte-widgets/compare/v4.0.1...v4.0.2)

> 13 March 2022

- Improve a11y [`#60`](https://github.com/janosh/svelte-widgets/pull/60)
- Convert tests to Playwright [`#59`](https://github.com/janosh/svelte-widgets/pull/59)
- Convert tests to Playwright [`#59`](https://github.com/janosh/svelte-widgets/pull/59) [`#58`](https://github.com/janosh/svelte-widgets/issues/58)
- Add and document prop invalid (closes [`#47`](https://github.com/janosh/svelte-widgets/issues/47)) [`#47`](https://github.com/janosh/svelte-widgets/issues/47)
- Set width (not height) on svg icons and as px (not em) so they don't shrink with fluid typography on mobile screens [`ba77f93`](https://github.com/janosh/svelte-widgets/commit/ba77f93b23b375bb650411b580406f1f7d55f365)

## [v4.0.1](https://github.com/janosh/svelte-widgets/compare/v4.0.0...v4.0.1)

> 5 March 2022

- Rename readonly to disabled [`#55`](https://github.com/janosh/svelte-widgets/pull/55)
- CSS and UX tweaks [`#52`](https://github.com/janosh/svelte-widgets/pull/52)
- Readme document test runner config to avoid transpiling errors in downstream testing [`#54`](https://github.com/janosh/svelte-widgets/pull/54)
- More tests [`#51`](https://github.com/janosh/svelte-widgets/pull/51)
- Add `vitest` [`#50`](https://github.com/janosh/svelte-widgets/pull/50)
- Rename readonly to disabled [`#55`](https://github.com/janosh/svelte-widgets/pull/55) [`#45`](https://github.com/janosh/svelte-widgets/issues/45)
- Close options dropdown list on input blur (fixes #53) [`#53`](https://github.com/janosh/svelte-widgets/issues/53)
- CSS and UX tweaks [`#52`](https://github.com/janosh/svelte-widgets/pull/52) [`#44`](https://github.com/janosh/svelte-widgets/issues/44) [`#44`](https://github.com/janosh/svelte-widgets/issues/44) [`#44`](https://github.com/janosh/svelte-widgets/issues/44)
- Readme document test runner config to avoid transpiling errors in downstream testing [`#54`](https://github.com/janosh/svelte-widgets/pull/54) [`#48`](https://github.com/janosh/svelte-widgets/issues/48)

## [v4.0.0](https://github.com/janosh/svelte-widgets/compare/v3.3.0...v4.0.0)

> 21 February 2022

- Implement `allowUserOptions`, `autoScroll` and `loading` (closes [`#39`](https://github.com/janosh/svelte-widgets/issues/39)) [`#41`](https://github.com/janosh/svelte-widgets/pull/41)
- Define DispatchEvents type used to annotate createEventDispatcher() [`#32`](https://github.com/janosh/svelte-widgets/pull/32)
- Add prop required to prevent form submission if no options selected (closes [`#42`](https://github.com/janosh/svelte-widgets/issues/42)) [`#42`](https://github.com/janosh/svelte-widgets/issues/42)
- Implement `allowUserOptions`, `autoScroll` and `loading` (closes [`#39`](https://github.com/janosh/svelte-widgets/issues/39)) [`#41`](https://github.com/janosh/svelte-widgets/pull/41) [`#39`](https://github.com/janosh/svelte-widgets/issues/39) [`#39`](https://github.com/janosh/svelte-widgets/issues/39)

## [v3.3.0](https://github.com/janosh/svelte-widgets/compare/v3.2.3...v3.3.0)

> 20 February 2022

- By default, only show maxSelectMsg if maxSelect != null and > 1 (closes [`#37`](https://github.com/janosh/svelte-widgets/issues/37)) [`#37`](https://github.com/janosh/svelte-widgets/issues/37)
- Add CSS var --sms-options-shadow defaults to subtle black shadow around dropdown list (0 0 14pt -8pt black) (closes [`#36`](https://github.com/janosh/svelte-widgets/issues/36)) [`#36`](https://github.com/janosh/svelte-widgets/issues/36)
- Add prop liActiveOptionClass = '' (closes [`#35`](https://github.com/janosh/svelte-widgets/issues/35)) [`#35`](https://github.com/janosh/svelte-widgets/issues/35)
- Turn searchText = and showOptions = false into bindable props (closes [`#33`](https://github.com/janosh/svelte-widgets/issues/33)) [`#33`](https://github.com/janosh/svelte-widgets/issues/33)
- Document missing noOptionsMsg prop (closes [`#34`](https://github.com/janosh/svelte-widgets/issues/34)) [`#34`](https://github.com/janosh/svelte-widgets/issues/34)
- Ensure custom class names (outerDivClass, ulOptionsClass) come last (closes [`#38`](https://github.com/janosh/svelte-widgets/issues/38)) [`#38`](https://github.com/janosh/svelte-widgets/issues/38)
- Fix ToC scroll to heading (closes [`#31`](https://github.com/janosh/svelte-widgets/issues/31)) [`#31`](https://github.com/janosh/svelte-widgets/issues/31)
- Only show remove all btn when maxSelect !== 1 (for #37) [`64cfd8a`](https://github.com/janosh/svelte-widgets/commit/64cfd8a1108e19aae12e65c3ad17177f09a066d8)

## [v3.2.3](https://github.com/janosh/svelte-widgets/compare/v3.2.2...v3.2.3)

> 19 February 2022

- Fixes for focus on click and wiggle on hitting maxSelect [`#30`](https://github.com/janosh/svelte-widgets/pull/30)

## [v3.2.2](https://github.com/janosh/svelte-widgets/compare/v3.2.1...v3.2.2)

> 16 February 2022

- Expose filter method [`#29`](https://github.com/janosh/svelte-widgets/pull/29)
- Readme improve docs on css variables and granular control through :global() selectors (closes [`#27`](https://github.com/janosh/svelte-widgets/issues/27)) [`#27`](https://github.com/janosh/svelte-widgets/issues/27)

## [v3.2.1](https://github.com/janosh/svelte-widgets/compare/v3.2.0...v3.2.1)

> 7 February 2022

- Mv input outside ul.selected for better HTML semantics (closes [`#26`](https://github.com/janosh/svelte-widgets/issues/26)) [`#26`](https://github.com/janosh/svelte-widgets/issues/26)

## [v3.2.0](https://github.com/janosh/svelte-widgets/compare/v3.1.1...v3.2.0)

> 3 February 2022

- Apply id prop to `<input>` instead of outer div (closes [`#25`](https://github.com/janosh/svelte-widgets/issues/25)) [`#25`](https://github.com/janosh/svelte-widgets/issues/25)
- Add eslint commit hook + update deps [`6ad44b8`](https://github.com/janosh/svelte-widgets/commit/6ad44b85057aef71eae19293de80f9d42f91f87b)
- Release v3.2.0 [`71ff2d1`](https://github.com/janosh/svelte-widgets/commit/71ff2d192caccacbe41f83949c14d7d4ca87d590)
- Add readme badge to document minimum svelte version (for #24) [`7d9fe5a`](https://github.com/janosh/svelte-widgets/commit/7d9fe5a977b56dab95069b64321f0718e0d61f08)

## [v3.1.1](https://github.com/janosh/svelte-widgets/compare/v3.1.0...v3.1.1)

> 25 January 2022

- Wiggle the maxSelect msg on hitting selection limit (closes [`#19`](https://github.com/janosh/svelte-widgets/issues/19)) [`#19`](https://github.com/janosh/svelte-widgets/issues/19)
- Readme better docs for CSS variables, rename slots {options,selected}Renderer → render{options,selected} [`c8ab724`](https://github.com/janosh/svelte-widgets/commit/c8ab7241506cfe6b5930d098150a251e85c52afd)

## [v3.1.0](https://github.com/janosh/svelte-widgets/compare/v3.0.1...v3.1.0)

> 22 January 2022

- Add selectedRenderer + optionRenderer named slots (closes [`#21`](https://github.com/janosh/svelte-widgets/issues/21)) [`#21`](https://github.com/janosh/svelte-widgets/issues/21)
- Docs site use unmodified readme with slot to insert examples, yarn add svelte-github-corner [`1072691`](https://github.com/janosh/svelte-widgets/commit/10726916ea2a72560cd8ee6f2806526bf932e771)
- Readme add note on type exports for TS users, add error page that redirects to index [`dde76c8`](https://github.com/janosh/svelte-widgets/commit/dde76c8b92408b7fddca0b555a63c2b1bfd0dbe8)

## [v3.0.1](https://github.com/janosh/svelte-widgets/compare/v3.0.0...v3.0.1)

> 7 January 2022

- Favorite web framework show Confetti.svelte on:add Svelte [`8d109ee`](https://github.com/janosh/svelte-widgets/commit/8d109ee5c7755e447fcb72419f3b7ecc19cac0b2)
- Bump svelte@3.45.0 to silence warning: MultiSelect has unused export property 'defaultDisabledTitle' (sveltejs/svelte#6964) [`f80a7a6`](https://github.com/janosh/svelte-widgets/commit/f80a7a622310005407585298f2611597c0941990)
- Update readme + svelte-toc@0.2.0 [`40013ba`](https://github.com/janosh/svelte-widgets/commit/40013badd61dd0fcade7ab295dabd26693e3cc51)
- [pre-commit.ci] pre-commit autoupdate [`0d05864`](https://github.com/janosh/svelte-widgets/commit/0d05864d19987460dd30d667eb22deb91a520668)
- iOS Safari prevent zoom into page on focus MultiSelect input [`44f17be`](https://github.com/janosh/svelte-widgets/commit/44f17be53378e38f4a8748b815737d25cdebc85f)

## [v3.0.0](https://github.com/janosh/svelte-widgets/compare/v2.0.0...v3.0.0)

> 29 December 2021

- Ensure active option is scrolled into view if needed (closes [`#15`](https://github.com/janosh/svelte-widgets/issues/15)), breaking change: renames tokens to options [`#15`](https://github.com/janosh/svelte-widgets/issues/15)

## [v2.0.0](https://github.com/janosh/svelte-widgets/compare/v1.2.2...v2.0.0)

> 24 December 2021

- Convert options from simple strings to objects [`#16`](https://github.com/janosh/svelte-widgets/pull/16)
- Add local to transition:fly [`#14`](https://github.com/janosh/svelte-widgets/pull/14)
- Add onClickOutside action, used to replace input.on:blur() for hiding options (closes [`#18`](https://github.com/janosh/svelte-widgets/issues/18)) [`#18`](https://github.com/janosh/svelte-widgets/issues/18)
- Update deps [`fb90f93`](https://github.com/janosh/svelte-widgets/commit/fb90f936fa0d49f81e6c9c60986dd04749ea6a67)
- More keyboard friendliness by showing remove button focus and triggering on space bar or enter key [`b87d22b`](https://github.com/janosh/svelte-widgets/commit/b87d22bc5706acd18e1e79c40b3845f2ee3615b2)
- Add plausible [`0557c0f`](https://github.com/janosh/svelte-widgets/commit/0557c0f2bbef80820540302af29c79b7ac89023b)

## [v1.2.2](https://github.com/janosh/svelte-widgets/compare/v1.2.1...v1.2.2)

> 27 October 2021

- Set `<input>` width back to 1pt as it's only needed to tab into, focus and blur `<MultiSelect>` (closes [`#12`](https://github.com/janosh/svelte-widgets/issues/12)) [`#12`](https://github.com/janosh/svelte-widgets/issues/12)
- Update readme [`45c7993`](https://github.com/janosh/svelte-widgets/commit/45c7993398c986499d4c0729177620cbec719cb7)

## [v1.2.1](https://github.com/janosh/svelte-widgets/compare/v1.2.0...v1.2.1)

> 21 October 2021

- Make internal CSS easily overridable (sveltejs/svelte#6859) [`d15a445`](https://github.com/janosh/svelte-widgets/commit/d15a44504707c178c67e22318b2cc6095b1b192f)

## [v1.2.0](https://github.com/janosh/svelte-widgets/compare/v1.1.13...v1.2.0)

> 12 October 2021

- Add src/lib/index.ts for package path export '.' (closes [`#11`](https://github.com/janosh/svelte-widgets/issues/11)) [`#11`](https://github.com/janosh/svelte-widgets/issues/11)

## [v1.1.13](https://github.com/janosh/svelte-widgets/compare/v1.1.12...v1.1.13)

> 12 October 2021

- Add src/lib/index.ts for package path export '.' (closes [`#11`](https://github.com/janosh/svelte-widgets/issues/11)) [`#11`](https://github.com/janosh/svelte-widgets/issues/11)

## [v1.1.12](https://github.com/janosh/svelte-widgets/compare/v1.1.11...v1.1.12)

> 11 October 2021

- Add new prop disabledOptions [`#9`](https://github.com/janosh/svelte-widgets/pull/9)
- Add pre-commit hooks [`dfb6399`](https://github.com/janosh/svelte-widgets/commit/dfb6399a77b705f8e5979eb887d345a5f52ff929)
- [pre-commit.ci] pre-commit autoupdate [`b69425d`](https://github.com/janosh/svelte-widgets/commit/b69425d18473122f1af889d2f48c60d02e43b99f)

## [v1.1.11](https://github.com/janosh/svelte-widgets/compare/v1.1.10...v1.1.11)

> 3 September 2021

- Fix removeAll button not dispatching remove and change events (closes [`#7`](https://github.com/janosh/svelte-widgets/issues/7)) [`#7`](https://github.com/janosh/svelte-widgets/issues/7)
- Remove @tsconfig/svelte, update deps [`9b2c231`](https://github.com/janosh/svelte-widgets/commit/9b2c23181f4a96bd9d002f535dd669153e772b72)
- Add type=(add|remove) detail to 'change' event dispatch [`8290458`](https://github.com/janosh/svelte-widgets/commit/8290458b898292a28d65710d6941f193fb9964aa)

## [v1.1.10](https://github.com/janosh/svelte-widgets/compare/v1.1.9...v1.1.10)

> 12 August 2021

- Add on:change event and document events in readme (closes [`#5`](https://github.com/janosh/svelte-widgets/issues/5)) [`#5`](https://github.com/janosh/svelte-widgets/issues/5)

## [v1.1.9](https://github.com/janosh/svelte-widgets/compare/v1.1.8...v1.1.9)

> 12 July 2021

- Convert to typescript [`bd391c5`](https://github.com/janosh/svelte-widgets/commit/bd391c5aba615ab41e2f561f81e057928a7064a8)
- Update to @sveltejs/kit@1.0.0-next.124+ to use svelte field in package.json [`2367e38`](https://github.com/janosh/svelte-widgets/commit/2367e38d699e503e6dc98808904278f96eb54ee7)

## [v1.1.8](https://github.com/janosh/svelte-widgets/compare/v1.1.7...v1.1.8)

> 7 July 2021

- Turn hard-coded remove button titles into props [`c35162b`](https://github.com/janosh/svelte-widgets/commit/c35162b0d0c1ed183bc23dbf15b0ff46638cbb3b)
- Guard against selected being nullish, keep ul.options in the DOM even if showoptions is false to allow selecting in dev tools for styling [`b9bd576`](https://github.com/janosh/svelte-widgets/commit/b9bd576f6f76ec86ebeff1d899d8947bef64f66f)

## [v1.1.7](https://github.com/janosh/svelte-widgets/compare/v1.1.6...v1.1.7)

> 5 July 2021

- Add css classes as props for use with tailwind (closes [`#3`](https://github.com/janosh/svelte-widgets/issues/3)) [`#3`](https://github.com/janosh/svelte-widgets/issues/3)

## [v1.1.6](https://github.com/janosh/svelte-widgets/compare/v1.1.5...v1.1.6)

> 23 June 2021

- Don't remove tags if search string is non-empty, open options on clicking selected tags [`#2`](https://github.com/janosh/svelte-widgets/pull/2) [`5ffed50`](https://github.com/janosh/svelte-widgets/commit/5ffed50617f47dba6ffbafd6ce266fa6e064c7de)
- Update svelte-toc to fix deploy [`d5279dd`](https://github.com/janosh/svelte-widgets/commit/d5279dd11279509493030aeb26295873929b2253)

## [v1.1.5](https://github.com/janosh/svelte-widgets/compare/v1.1.4...v1.1.5)

> 22 June 2021

- Convert to svelte-kit package [`9db3cfb`](https://github.com/janosh/svelte-widgets/commit/9db3cfb5b6e2db844961be5bc59fc12e5d5b6b76)

## [v1.1.4](https://github.com/janosh/svelte-widgets/compare/v1.1.3...v1.1.4)

> 21 June 2021

- Fix setting initial value for selected, fix setting class 'selected' in single mode [`16d11de`](https://github.com/janosh/svelte-widgets/commit/16d11de77567f9d30e37e815dfcb9a7d580d6500)

## [v1.1.3](https://github.com/janosh/svelte-widgets/compare/v1.1.2...v1.1.3)

> 20 June 2021

- Replace prop single with maxSelect to specify any number of selectable options, add class single to div.multiselect if maxSelect===1 [`#2`](https://github.com/janosh/svelte-widgets/pull/2) [`36e916f`](https://github.com/janosh/svelte-widgets/commit/36e916f4a42d395c394ddff47364a17fd22a7ec1)
- Add linked headings [`2eedf9a`](https://github.com/janosh/svelte-widgets/commit/2eedf9aa24512ff96f8ccff564d3a1fa7615388a)

## [v1.1.2](https://github.com/janosh/svelte-widgets/compare/v1.1.1...v1.1.2)

> 28 May 2021

- Add css var props [`f591814`](https://github.com/janosh/svelte-widgets/commit/f5918141805cfc6acda28c836a57c3df81fa758f)

## [v1.1.1](https://github.com/janosh/svelte-widgets/compare/v1.1.0...v1.1.1)

> 25 May 2021

- Add GitHubCorner.svelte for link to repo [`e80a402`](https://github.com/janosh/svelte-widgets/commit/e80a402556783108bc5dc626f9816b647e2c937f)
- Remove selected tokens with backspace [`c5d7495`](https://github.com/janosh/svelte-widgets/commit/c5d7495a43b945dd56ad06fbe639de0db542d5f4)
- Add readme badges [`992eaa4`](https://github.com/janosh/svelte-widgets/commit/992eaa43ec19841b3035a5dcf9996eaf58316fa8)
- Demo site fix stripping start of readme for docs [`107273d`](https://github.com/janosh/svelte-widgets/commit/107273de356f176cb0fc94f28ae4f2e773b62d42)
- Add svelte-toc table of contents to demo site [`36aa1c5`](https://github.com/janosh/svelte-widgets/commit/36aa1c523c5bc3acb14e9613b61c04ffd54c6100)

## [v1.1.0](https://github.com/janosh/svelte-widgets/compare/v1.0.1...v1.1.0)

> 9 May 2021

- Import readme on demo site instead of duplication [`c0e4924`](https://github.com/janosh/svelte-widgets/commit/c0e49246e76a81600bb35931fd7d30f6f6aeb550)
- Remove unused example.svx [`2138caa`](https://github.com/janosh/svelte-widgets/commit/2138caa171f20a2f80c2e75d0dffd066caf17a83)
- Rename package dir, improve readme [`0150378`](https://github.com/janosh/svelte-widgets/commit/015037848f666a76b24b93603764084b41611740)

## [v1.0.1](https://github.com/janosh/svelte-widgets/compare/v1.0.0...v1.0.1)

> 8 May 2021

- Remove hidden input for storing currently selected as JSON [`802a219`](https://github.com/janosh/svelte-widgets/commit/802a2195a28986c219298d7d9e7ca47f2aaf7db6)

## v1.0.0

> 7 May 2021

- Initial commit [`14dd38a`](https://github.com/janosh/svelte-widgets/commit/14dd38adb06a8899e39efabdb114faab943cedf0)
