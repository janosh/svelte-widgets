<script lang="ts" generics="Item">
  import { untrack, type Snippet } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import { flip } from 'svelte/animate'
  import type { HTMLAttributes } from 'svelte/elements'
  import { fade } from 'svelte/transition'
  import { chain_handlers, lower_bound, type MasonryOrder } from './utils.ts'

  type ItemId = string | number
  type ItemRecord = { id: ItemId; idx: number; item: Item }

  // With the default get_id, non-primitive items need an id property (name it via id_key) to
  // key the each block; a custom get_id can derive the key from anything.
  // See https://svelte.dev/docs/svelte/each#Keyed-each-blocks.
  let {
    animate = true,
    order = `balanced-stable`,
    calc_cols = (masonry_width: number, min_col_width: number, gap: number): number =>
      Math.min(
        items.length,
        Math.floor((masonry_width + gap) / (min_col_width + gap)) || 1,
      ),
    duration_ms = 200,
    gap = 20,
    get_id = (item: Item): ItemId => {
      if (typeof item === `number` || typeof item === `string`) return item
      const resolved = (item as Record<string, unknown>)[id_key]
      if (typeof resolved === `string` || typeof resolved === `number`) return resolved
      throw new Error(
        `Masonry: item[${JSON.stringify(id_key)}] is ${typeof resolved}, expected string | number (or pass get_id). Item: ${JSON.stringify(item)}`,
      )
    },
    id_key = `id`,
    initial_cols,
    items,
    masonry_height = $bindable(0),
    masonry_width = $bindable(0),
    max_col_width = 500,
    min_col_width = 330,
    column_props = {},
    children,
    div = $bindable(),
    // Virtualization props
    virtualize = false,
    get_estimated_height,
    overscan = 5,
    height,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, `children`> & {
    // FLIP animations; ignored when virtualize is true
    animate?: boolean
    order?: MasonryOrder
    calc_cols?: (masonry_width: number, min_col_width: number, gap: number) => number
    duration_ms?: number
    gap?: number
    get_id?: (item: Item) => ItemId
    id_key?: string
    initial_cols?: number
    items: Item[]
    masonry_height?: number
    masonry_width?: number
    max_col_width?: number
    min_col_width?: number
    column_props?: Omit<HTMLAttributes<HTMLDivElement>, `children`>
    children?: Snippet<[{ idx: number; item: Item }]>
    div?: HTMLDivElement
    // Virtualization props
    virtualize?: boolean
    get_estimated_height?: (item: Item) => number
    overscan?: number
    height?: number | string
  } = $props()

  // Needed over a random uuid so the id survives hydration.
  const unique_id = $props.id()

  // Measurements are the source of truth; the average is only needed for unseen items.
  const item_heights = new SvelteMap<ItemId, number>()
  const avg_measured_height = $derived(
    item_heights.size
      ? [...item_heights.values()].reduce((sum, item_height) => sum + item_height, 0) /
          item_heights.size
      : 150,
  )
  // Assignments and render records are non-reactive caches, preserving existing children.
  const stable_assignments = new Map<ItemId, number>()
  let prev_stable_num_cols = 0
  const item_records = new Map<ItemId, ItemRecord>()

  $effect(() => {
    const current_ids = new Set(items.map(get_id))
    untrack(() => {
      for (const cache of [item_heights, stable_assignments, item_records]) {
        for (const id of cache.keys()) {
          if (!current_ids.has(id)) cache.delete(id)
        }
      }
    })
  })

  function get_item_record(item: Item, idx: number): ItemRecord {
    const id = get_id(item)
    const existing = item_records.get(id)
    if (existing?.item === item && existing.idx === idx) return existing
    const record = { id, idx, item }
    item_records.set(id, record)
    return record
  }

  // Zero heights/estimates are unmeasured, so continue to the next estimate.
  const get_height = ({ id, item }: ItemRecord): number =>
    item_heights.get(id) || get_estimated_height?.(item) || avg_measured_height

  // Keep measuring when order changes; virtualized grids use estimates only. One observer
  // serves every card: per-card observers cost an allocation and a callback each.
  const measured_ids = new Map<Element, ItemId>()
  let item_observer: ResizeObserver | undefined
  const measure_height = (item_id: ItemId) => (node: HTMLElement) => {
    if (virtualize) return
    item_observer ??= new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const id = measured_ids.get(target)
        const item_height = target instanceof HTMLElement ? target.offsetHeight : 0
        if (id !== undefined && item_height > 0) item_heights.set(id, item_height)
      }
    })
    measured_ids.set(node, item_id)
    item_observer.observe(node)
    return () => {
      measured_ids.delete(node)
      item_observer?.unobserve(node)
    }
  }

  let effective_order = $derived(virtualize ? `row-first` : order)

  $effect.pre(() => {
    if (max_col_width < min_col_width) {
      console.warn(
        `Masonry: max_col_width (${max_col_width}) < min_col_width (${min_col_width}).`,
      )
    }
  })
  // masonry_width is 0 during SSR: prefer initial_cols over the historical 1920px fallback.
  // CSS container queries hide the excess SSR columns before hydration.
  let n_cols = $derived.by(() => {
    if (
      initial_cols !== undefined &&
      (!Number.isInteger(initial_cols) || initial_cols < 1)
    ) {
      throw new Error(
        `Masonry: initial_cols must be a positive integer when provided, received ${initial_cols}.`,
      )
    }
    if (!(masonry_width > 0) && initial_cols !== undefined)
      return Math.min(items.length, initial_cols)
    const cols = calc_cols(masonry_width > 0 ? masonry_width : 1920, min_col_width, gap)
    // Indexing columns requires a positive integer; zero is valid for an empty list.
    if (!Number.isInteger(cols) || cols < (items.length > 0 ? 1 : 0)) {
      throw new Error(
        `Masonry: calc_cols must return a positive integer, received ${cols}.`,
      )
    }
    return cols
  })

  // n columns need (min_col_width + gap) * n - gap: hide the rest in narrower containers
  let container_query_css = $derived.by(() => {
    const width_of = (cols: number) => (min_col_width + gap) * cols - gap
    return Array.from({ length: n_cols - 1 }, (_, idx) => {
      const cols = idx + 1
      const min_width = cols === 1 ? `` : `(min-width: ${width_of(cols)}px) and `
      return `@container masonry ${min_width}(max-width: ${width_of(cols + 1) - 1}px) { [data-masonry-id="${unique_id}"] > .col:nth-child(n+${cols + 1}) { display: none !important; } }`
    }).join(`\n`)
  })

  let items_to_cols = $derived.by(() => {
    const cols: ItemRecord[][] = Array.from({ length: n_cols }, () => [])
    const records = items.map(get_item_record)
    const heights = cols.map(() => 0)
    const stable = effective_order === `balanced-stable`
    const use_heights =
      stable ||
      ((effective_order === `balanced` || effective_order === `column-balanced`) &&
        item_heights.size >= items.length)
    if (stable) {
      // Growing resets placement; shrinking only reseats out-of-range assignments.
      if (n_cols > prev_stable_num_cols) stable_assignments.clear()
      prev_stable_num_cols = n_cols
    }
    let remaining_height =
      use_heights && effective_order === `column-balanced`
        ? records.reduce((sum, record) => sum + get_height(record) + gap, 0)
        : 0
    let col_idx = 0
    for (const record of records) {
      const { id, idx } = record
      // Untracked when stable: a later measurement moves no placed item, so it must not
      // rebuild every column (once per loaded image)
      const full_height = () => get_height(record) + gap
      const item_height = !use_heights ? 0 : stable ? untrack(full_height) : full_height()
      if (effective_order === `column-sequential`) {
        col_idx = Math.floor((idx * Math.min(n_cols, items.length)) / items.length)
      } else if (!use_heights) {
        col_idx = idx % n_cols
      } else if (effective_order === `column-balanced`) {
        // Split near the remaining average and reserve one item for each later column.
        const col_height = heights[col_idx] ?? 0
        const remaining_cols = n_cols - col_idx - 1
        const target = remaining_height / (remaining_cols + 1)
        if (
          col_height > 0 &&
          remaining_cols > 0 &&
          (items.length - idx <= remaining_cols ||
            Math.abs(col_height - target) <= Math.abs(col_height + item_height - target))
        ) {
          remaining_height -= col_height
          col_idx++
        }
      } else {
        const assigned = (stable ? stable_assignments.get(id) : undefined) ?? n_cols
        col_idx = assigned < n_cols ? assigned : heights.indexOf(Math.min(...heights))
        if (stable) stable_assignments.set(id, col_idx)
      }
      const col = cols[col_idx]
      const height_above = heights[col_idx]
      if (!col || height_above === undefined)
        throw new Error(`Masonry: no column ${col_idx} among ${n_cols}`)
      col.push(record)
      heights[col_idx] = height_above + item_height
    }
    return cols
  })

  let scroll_top = $state(0)
  let ticking = false

  function on_scroll(event: Event) {
    if (ticking) return
    ticking = true
    requestAnimationFrame(() => {
      scroll_top = (event.target as HTMLElement).scrollTop
      ticking = false
    })
  }

  // prefix_heights[col][idx] = cumulative height of items 0..idx. Virtualizing uses ONLY
  // estimates, never measured heights, so the scroll window can't drift.
  let prefix_heights = $derived(
    items_to_cols.map((column_items) => {
      let sum = 0
      return column_items.map(({ item }) => {
        // `||` as in get_height: `??` would collapse the scroll window to gaps alone
        sum += (get_estimated_height?.(item) || 150) + gap
        return sum
      })
    }),
  )

  // viewport height: numbers used directly, CSS strings like `80vh` need the measured value
  let container_height = $derived(typeof height === `number` ? height : masonry_height)

  // Emitted after any consumer style so virtualization keeps the sizing it depends on.
  // Strings like `80vh` pass through as the CSS height. Read while rendering, so a missing
  // height also fails server-side rendering.
  let virtual_style = $derived.by(() => {
    if (!virtualize) return ``
    if (height === undefined)
      throw new Error(`Masonry: virtualize=true requires a height prop`)
    return `overflow-y: auto; height: ${typeof height === `number` ? `${height}px` : height};`
  })

  // wait for a real container height, else CSS units like `80vh` flicker
  let can_virtualize = $derived(
    virtualize && (typeof height === `number` || masonry_height > 0),
  )
  // Filtering can shrink the grid before the browser reports its clamped scroll offset.
  // Clamp against the tallest column so shorter columns stay aligned with the shared view.
  let window_scroll_top = $derived.by(() => {
    const max_scroll_top = Math.max(
      0,
      ...prefix_heights.map((heights) => (heights.at(-1) ?? 0) - gap - container_height),
    )
    return Math.min(scroll_top, max_scroll_top)
  })

  // Per-column render window, null to render everything: on-screen slice plus padding for the
  // culled items. Recomputes on scroll, so it reads prefix_heights rather than redoing those
  // O(n) prefix sums.
  let col_windows = $derived(
    can_virtualize
      ? prefix_heights.map((ph) => {
          // first index whose cumulative height reaches the window's top/bottom edge
          const top_idx = lower_bound(
            ph.length,
            (idx) => (ph[idx] ?? -Infinity) >= window_scroll_top,
          )
          const bottom_edge = window_scroll_top + container_height
          const bottom_idx = lower_bound(
            ph.length,
            (idx) => (ph[idx] ?? -Infinity) >= bottom_edge,
          )
          const start = Math.max(0, top_idx - 1 - overscan)
          // the item straddling the bottom edge is on screen, so the exclusive end must
          // clear it (mirrors the row of margin `start` takes)
          const end = Math.min(ph.length, bottom_idx + 1 + overscan)
          return {
            start,
            end,
            pad_top: ph[start - 1] ?? 0,
            pad_bottom: Math.max(0, (ph.at(-1) ?? 0) - (ph[end - 1] ?? 0)),
          }
        })
      : null,
  )
</script>

<!-- container queries in <head> hide excess SSR columns -->
<svelte:head>
  <svelte:element this={`style`}>{container_query_css}</svelte:element>
</svelte:head>

{#snippet render_item(idx: number, item: Item)}
  {#if children}
    {@render children({ idx, item })}
  {:else}
    <span>{item}</span>
  {/if}
{/snippet}

<div
  bind:clientWidth={masonry_width}
  bind:clientHeight={masonry_height}
  bind:this={div}
  style:gap="{gap}px"
  {...rest}
  onscroll={chain_handlers(virtualize ? on_scroll : undefined, rest.onscroll)}
  style={`display: flex; width: 100%; justify-content: center; box-sizing: border-box; ${rest.style ? `${rest.style}; ` : ``}${virtual_style}`}
  class={[`masonry`, rest.class]}
  data-masonry-id={unique_id}>
  {#each items_to_cols as col, col_idx (col_idx)}
    {const col_window = $derived(col_windows?.[col_idx])}
    {const visible_items = $derived(
      col_window ? col.slice(col_window.start, col_window.end) : col,
    )}
    <div
      {...column_props}
      class={[`col`, `col-${col_idx}`, column_props.class]}
      style:display="grid"
      style:flex="1 1 0"
      style:min-width="0"
      style:gap="{gap}px"
      style:max-width="{max_col_width}px"
      style:padding-top={col_window && `${col_window.pad_top}px`}
      style:padding-bottom={col_window && `${col_window.pad_bottom}px`}>
      <!-- FLIP animations don't work well with virtualization. Branch on the prop, not on
      can_virtualize: that flips once the height is measured and would remount every card. -->
      {#if animate && !virtualize}
        {#each visible_items as { id, idx, item } (id)}
          <div
            {@attach measure_height(id)}
            in:fade={{ delay: 100, duration: duration_ms }}
            out:fade={{ delay: 0, duration: duration_ms }}
            animate:flip={{ duration: duration_ms }}>
            {@render render_item(idx, item)}
          </div>
        {/each}
      {:else}
        {#each visible_items as { id, idx, item } (id)}
          <div {@attach measure_height(id)}>
            {@render render_item(idx, item)}
          </div>
        {/each}
      {/if}
    </div>
  {/each}
</div>

<style>
  /* layout properties live inline (see issue #48) so CSS resets can't override them */
  div.masonry {
    container-type: inline-size;
    container-name: masonry;
    overflow-wrap: anywhere;
  }
  div.masonry div.col {
    height: max-content;
  }
</style>
