<script lang="ts">
  import type { ComponentProps } from 'svelte'
  import CommandMenu from './CommandMenu.svelte'
  import { merge_defaults, PAGE_SEARCH_LABELS, type PageSearchLabels } from './labels.ts'
  import {
    create_pagefind_loader,
    strip_html_extension,
    type PagefindLoaderOptions,
  } from './pagefind.ts'
  import type { CmdAction } from './types.ts'
  import { clamp_integer } from './utils.ts'

  type Props = Omit<
    ComponentProps<typeof CommandMenu>,
    `actions` | `labels` | `load_options` | `max_recent` | `recent_actions_key`
  > &
    PagefindLoaderOptions & {
      batch_size?: number
      debounce_ms?: number
      // matched locally, so these stay searchable while the Pagefind index loads
      fallback_actions?: CmdAction[]
      // CommandMenu's labels with site-search defaults (see PAGE_SEARCH_LABELS)
      labels?: Partial<PageSearchLabels>
      // pagefind_path: where the Pagefind bundle loads from; pagefind_key: with load_pagefind,
      // names its index so a new key loads afresh
      pagefind_key?: string
      pagefind_path?: string
      strip_html_suffix?: boolean
    }

  let {
    fallback_actions = [],
    labels,
    load_pagefind,
    navigate,
    pagefind_key,
    pagefind_path = `/pagefind/pagefind.js`,
    transform_url,
    strip_html_suffix = false,
    batch_size = 12,
    debounce_ms = 120,
    fuzzy = false,
    open = $bindable(false),
    dialog = $bindable(null),
    input = $bindable(null),
    outer_div = $bindable(null),
    load_error = $bindable(null),
    search_text = $bindable(``),
    matching_options = $bindable([]),
    active_index = $bindable(null),
    active_option = $bindable(null),
    collapsed_groups = $bindable(new Set<string>()),
    collapse_all_groups = $bindable(),
    expand_all_groups = $bindable(),
    ...rest
  }: Props = $props()

  const pagefind_source = $derived(
    load_pagefind ? `custom-loader:${pagefind_key ?? ``}` : pagefind_path,
  )
  // The option loader reloads when fetch identity changes, so key it only to the index.
  const load_options = $derived(
    create_pagefind_loader(pagefind_source, () => ({
      load_pagefind,
      navigate,
      transform_url: (url) => {
        const normalized_url = strip_html_suffix ? strip_html_extension(url) : url
        return transform_url?.(normalized_url) ?? normalized_url
      },
    })),
  )
</script>

<CommandMenu
  actions={fallback_actions}
  bind:open
  bind:dialog
  bind:input
  bind:outer_div
  bind:load_error
  bind:search_text
  bind:matching_options
  bind:active_index
  bind:active_option
  bind:collapsed_groups
  bind:collapse_all_groups
  bind:expand_all_groups
  {fuzzy}
  labels={merge_defaults(PAGE_SEARCH_LABELS, labels)}
  load_options={{
    fetch: load_options,
    debounce_ms,
    batch_size: clamp_integer(batch_size, 1, Infinity, 12),
  }}
  {...rest} />
