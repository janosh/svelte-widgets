## `CommandMenu`

`CommandMenu` renders a searchable option list with keyboard navigation, grouping, and async loading.

It runs one command and closes, keeping no selection; `value` bindings, selection limits, chips, user-created options, bulk selection and pasted option lists belong to [MultiSelect](multiselect). `on_execute({ action })` (formerly `on_add`) reports each command invoked by menu selection or global shortcut, without waiting for async actions to finish, and `on_activate` tracks keyboard navigation. `on_open({ via })` and `on_close({ via })` report each change of `open` once: `shortcut` (a trigger combo or a non-Escape close key), `escape`, `pointer` (backdrop), `select` (running an action) or `programmatic` (the bound `open` or a direct `dialog.close()`); mounting reports nothing. `PageSearch` forwards both.

Search, grouping, loading, and styling props share `OptionListProps` with [MultiSelect](multiselect). `labels` (defaults in `COMMAND_MENU_LABELS`) holds all its text: `menu` and `search` name the dialog and its input, `search_placeholder` and `no_matches` fill the input and the empty list, `pages`, `root` and `opens_page` name the nested-page breadcrumb, its top-level button and the screen-reader cue on page entries, and the option list's MultiSelect entries (`loading_more`, `loading_failed`, `retry`, `group`, `option_disabled`) localize status messages, group buttons and disabled-option tooltips. `PageSearch` takes the same keys with site-search defaults (`PAGE_SEARCH_LABELS`).

```svelte example id="command-menu-basic"
<script lang="ts">
  import { goto } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { CommandMenu } from 'svelte-widgets'
  import { demo_pages } from '../../index'

  // demo routes come from a file glob, so cast resolve to accept plain strings
  const resolve_path = resolve as (path: string) => string
  const actions = demo_pages.map((route) => ({
    id: route,
    label: route,
    action: () => goto(resolve_path(route.slice(1))),
  }))
</script>

<CommandMenu {actions} triggers={[`n`]} />
```

## `PageSearch`

[`PageSearch`](https://github.com/janosh/svelte-widgets/blob/-/src/lib/PageSearch.svelte) wraps [`CommandMenu`](https://github.com/janosh/svelte-widgets/blob/-/src/lib/CommandMenu.svelte) with full-text search over statically generated pages. `fallback_actions` are matched locally on every keystroke, so known routes show up without waiting on the index. A failed index, search or result download shows a Retry button; results that did load stay visible, and Retry fetches only the failed ones, restoring their search order. Install `pagefind` as a dev dependency and index the rendered site after the app build, before previewing or deploying:

```json
{
  "scripts": {
    "build:site": "vite build && pagefind --site build"
  }
}
```

```svelte example id="page-search"
<script lang="ts">
  import { goto } from '$app/navigation'
  import { asset, resolve } from '$app/paths'
  import { PageSearch } from 'svelte-widgets'
  import { demo_pages } from '../../index'

  // demo routes come from a file glob, so cast resolve to accept plain strings
  const resolve_path = resolve as (path: string) => string

  // Pagefind writes its bundle after the build, so it isn't a typed static asset
  const pagefind_path = (asset as (file: string) => string)(`pagefind/pagefind.js`)
  const fallback_actions = demo_pages.map((route) => ({
    id: route,
    label: route,
    action: () => goto(resolve_path(route.slice(1))),
  }))
</script>

<PageSearch
  {fallback_actions}
  navigate={goto}
  strip_html_suffix
  {pagefind_path}
  triggers={[`j`]}
  labels={{ menu: `Search documentation`, search: `Search documentation` }}
/>

<p>Open the documentation search with <kbd>cmd/ctrl+j</kbd>.</p>
```

The `navigate` callback receives the selected result's `query`, `label`, and `description` as its second argument. A persistent layout can carry the query across client-side navigation and apply [`highlight_matches`](https://github.com/janosh/svelte-widgets/blob/-/src/lib/attachments/highlight-matches.ts) to the destination content:

```svelte
<script lang="ts">
  import { afterNavigate, goto } from '$app/navigation'
  import { highlight_matches } from 'svelte-widgets/attachments'
  import type { PageSearchNavigateDetails } from 'svelte-widgets'

  let highlight_query = $state(``)

  const navigate = async (url: string, { query }: PageSearchNavigateDetails) => {
    await goto(url)
    highlight_query = ``
    queueMicrotask(() => (highlight_query = query))
  }

  afterNavigate(() => (highlight_query = ``))
</script>

<main
  {@attach highlight_matches({
    query: highlight_query,
    css_class: `site-search-match`,
    duration_ms: 8000,
  })}
>
  ...
</main>

<style>
  :global(::highlight(site-search-match)) {
    background: gold;
    color: inherit;
  }
</style>
```

See the [`highlight_matches` attachments demo](attachments/highlight-matches) for options and effects. Stemmed Pagefind results may have no exact substring.

## Nested Pages

An entry with a `children` array instead of an `action` opens a page of its own entries. Pages are tracked by `id`, so replacing `actions` updates an open page and its breadcrumb, and a page that disappears falls back to its closest remaining ancestor. Pages may also come from `load_options` results. Entries that open a page end in a chevron (`--cmd-page-arrow`, a CSS `content` value), which custom `option` snippets keep too; `--cmd-crumb-separator` sets the breadcrumb separator. A breadcrumb above the input jumps back to any level, <kbd>Backspace</kbd> on an empty query goes up one, and <kbd>Escape</kbd> closes the whole menu. A page's `shortcut` opens the menu on that page; `disabled` on a page silences every shortcut under it. `on_execute` and recents track leaf actions only. While a modal dialog outside the menu is open, its triggers and shortcuts do nothing.

```svelte example id="command-menu-pages"
<script lang="ts">
  import { CommandMenu, type CmdEntry } from 'svelte-widgets'
  import { apply_theme_mode, THEME_MODES } from 'svelte-widgets/theme'

  let last_triggered = $state(``)
  const run = (label: string) => (last_triggered = label)

  const actions: CmdEntry[] = [
    {
      id: `theme`,
      label: `Theme`,
      description: `Pick a color scheme`,
      shortcut: `ctrl+shift+e`,
      children: THEME_MODES.map((mode) => ({
        id: `theme-${mode}`,
        label: mode,
        action: () => {
          apply_theme_mode(mode)
          run(`Theme: ${mode}`)
        },
      })),
    },
    { id: `pages-help`, label: `Help`, action: run },
  ]
</script>

<CommandMenu {actions} triggers={[`e`]} />
<p>
  Open with <kbd>cmd/ctrl+e</kbd>, or go straight to the theme page with
  <kbd>ctrl+shift+e</kbd>. Last triggered: <strong>{last_triggered || `none`}</strong>
</p>
```

## Shortcuts, Descriptions & Recent Actions

Actions can carry a `description`, `metadata`, `badge`, `keywords`, `shortcut`, and `disabled` state. The default filter matches multiple terms against all visible fields plus `keywords`. Shortcuts render as <kbd>⌘</kbd>-style key hints and trigger globally while the menu is closed unless `global_shortcuts={false}`. Pass `recent_actions_key` to persist triggered actions to `localStorage` and rank them first when the menu reopens.

```svelte example id="command-menu-shortcuts"
<script lang="ts">
  import { CommandMenu } from 'svelte-widgets'
  import { apply_theme_mode, theme, THEME_MODE_CYCLE } from 'svelte-widgets/theme'

  let last_triggered = $state(``)

  const actions = [
    {
      id: `Toggle theme`,
      label: `Toggle theme`,
      description: `Cycle light, system and dark modes`,
      metadata: [`Appearance`],
      badge: `Setting`,
      keywords: [`color scheme`],
      shortcut: `ctrl+shift+l`,
      action: () => {
        const next_mode = THEME_MODE_CYCLE[theme.mode]
        apply_theme_mode(next_mode)
        last_triggered = `Theme: ${next_mode}`
      },
    },
    {
      id: `Copy page URL`,
      label: `Copy page URL`,
      description: `Copy the current address to the clipboard`,
      shortcut: `ctrl+shift+u`,
      action: (label: string) => (last_triggered = label),
    },
    {
      id: `Open settings`,
      label: `Open settings`,
      action: (label: string) => (last_triggered = label),
    },
  ]
</script>

<CommandMenu
  {actions}
  triggers={[`p`]}
  recent_actions_key="demo-recent-actions"
  labels={{ search_placeholder: `Recently used actions float to the top...` }}
/>
<p>
  Open with <kbd>cmd/ctrl+p</kbd> or press <kbd>ctrl+shift+l</kbd> /
  <kbd>ctrl+shift+u</kbd> anywhere on this page. Last triggered:
  <strong>{last_triggered || `none`}</strong>
</p>
```

Empty action lists are valid and can be populated later. Actions require a stable, unique, nonempty string `id`, including across static actions, nested pages and loaded pages. Numeric, empty, whitespace-only, and duplicate IDs are rejected. Labels may repeat or change; exact string IDs identify actions and persisted recents. [`ActionMenu`](popover#actionmenu) uses the same identity rules.
