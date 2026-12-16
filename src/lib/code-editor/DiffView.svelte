<script lang="ts">
  // Side-by-side/unified DiffBackend renderer. The backend already pairs replacements;
  // This component only flattens hunks, elisions, and no-newline markers for virtualization.
  import { untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import type { HTMLAttributes } from 'svelte/elements'
  import { tooltip } from '../attachments/index'
  import { merge_defaults, DIFF_VIEW_LABELS, type DiffViewLabels } from '../labels'
  import {
    editor_font_size,
    editor_line_height,
    split_text_lines,
    visible_line_window,
  } from './edit-ops'
  import { render_tokens } from './tokens'
  import { resolve_diff_backend } from './types'
  import { lower_bound, to_error } from '../utils'
  import type {
    DiffBackend,
    DiffLayout,
    DiffLine,
    DiffResult,
    DiffTextArgs,
    DiffViewOptions,
    RowKind,
  } from './types'

  let {
    old_text,
    new_text,
    filename,
    options,
    old_label = `Original`,
    new_label = `Modified`,
    single_col = false,
    on_error,
    backend,
    labels,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    // The two versions as written to disk; the backend normalizes CRLF itself.
    old_text: string
    new_text: string
    // Drives grammar detection; comes back as `DiffResult.language`, shown in the header.
    filename: string
    // `context_lines` re-diffs when it changes, `layout` seeds the toggle once,
    // `font_size` drives the integral row height.
    options: DiffViewOptions
    // Column headings for unsaved-changes or history diffs.
    old_label?: string
    new_label?: string
    // Created file: one plain column, no empty left side or header/layout toggle.
    single_col?: boolean
    // Called once per failed diff, in addition to the inline error row.
    on_error?: (message: string) => void
    // Override set_diff_backend for tests or multi-engine hosts.
    backend?: DiffBackend
    // Override any user-facing string; omitted keys keep the English default.
    labels?: Partial<DiffViewLabels>
  } = $props()

  const msg = $derived(merge_defaults(DIFF_VIEW_LABELS, labels))

  type Side = `old` | `new`
  // Single-column mode: unified-shaped rows without old gutter, signs, or tones.
  type RowLayout = DiffLayout | `solo`
  // Stands in for the line of a side whose file lacks a trailing newline
  const NO_NEWLINE: DiffLine = { line_no: 0, text: ``, spans: [] }

  // One scroller row: side-by-side shows both sides of a row, unified/solo only one cell,
  // so there a changed row holds one side. Flat, so the virtualized list stays indexable.
  type DisplayRow =
    | { kind: `gap`; gap_idx: number; skipped: number }
    | { kind: RowKind | `no_newline`; old: DiffLine | null; new: DiffLine | null }

  // Rows kept above/below the viewport so a fast scroll shows content, not blank space.
  const OVERSCAN_ROWS = 8

  // Raw: a backend result can hold 100k+ rows, and deep-proxying it on load cost ~12x.
  let diff = $state.raw<DiffResult | null>(null)
  // Texts the loaded `diff` came from. Gap expansion reads these, not props still being
  // re-diffed, so expanded rows never mix the old hunk layout with the new text.
  let diff_texts = $state.raw<[string, string]>([``, ``])
  let error_message = $state<string | null>(null)
  let is_loading = $state(false)
  // Seed once from options; the toggle owns layout afterward.
  let layout = $state<DiffLayout>(untrack(() => options.layout))
  const row_layout = $derived<RowLayout>(single_col ? `solo` : layout)
  let scroll_top = $state(0)
  let viewport_height = $state(0)
  let scroll_container = $state<HTMLDivElement | null>(null)
  // Gap index -> expanded. The trailing gap uses index `hunks.length`.
  const expanded_gaps = new SvelteSet<number>()

  // Share one integer height with CSS; measuring it back from DOM can drift virtualization.
  const font_size = $derived(editor_font_size(options.font_size))
  const row_height = $derived(editor_line_height(font_size))

  let load_generation = 0

  const load_diff = async (args: DiffTextArgs, diff_backend?: DiffBackend) => {
    const generation = ++load_generation
    is_loading = true
    try {
      const result = await resolve_diff_backend(diff_backend).diff_text(args)
      // A slower earlier request must not overwrite a newer one that already finished.
      if (generation !== load_generation) return
      diff = result
      diff_texts = [args.old_text, args.new_text]
      error_message = null
      expanded_gaps.clear()
      // New diff rows invalidate the old scroll offset.
      scroll_to_row(0)
    } catch (error) {
      if (generation !== load_generation) return
      diff = null
      error_message = to_error(error).message
      on_error?.(error_message)
    } finally {
      if (generation === load_generation) is_loading = false
    }
  }

  // Through a $derived so the effect tracks the *value*, not the `options` object: reading
  // `options.context_lines` inside it re-ran the whole diff on any other field change.
  const context_lines = $derived(options.context_lines)
  $effect(() => {
    const args = { old_text, new_text, filename, context_lines }
    const diff_backend = backend
    // Untracked: a synchronous failure runs `on_error`, and host state it reads must not
    // re-run the diff (a handler appending to a $state array looped forever).
    untrack(() => void load_diff(args, diff_backend))
    return () => void load_generation++
  })

  // Expanded gaps are rebuilt from the diffed texts since DiffResult keeps only hunk lines;
  // gap text has no spans, so it renders unhighlighted.
  const old_lines = $derived(split_text_lines(diff_texts[0]))
  const new_lines = $derived(split_text_lines(diff_texts[1]))

  const plain_line = (lines: string[], line_no: number): DiffLine | null => {
    const text = lines[line_no - 1]
    return text === undefined ? null : { line_no, text, spans: [] }
  }

  const display_rows = $derived.by((): DisplayRow[] => {
    const result = diff
    const rows: DisplayRow[] = []
    if (!result) return rows
    const push_row = (row: Exclude<DisplayRow, { kind: `gap` }>) => {
      if (row_layout === `side-by-side`) return void rows.push(row)
      const { kind, old, new: next } = row
      // Context appears once; changes appear delete then insert with one gutter each.
      if (kind !== `equal` && old && next)
        rows.push({ kind, old, new: null }, { kind, old: null, new: next })
      else if (old || next) rows.push(row)
    }
    const push_gap = (gap_idx: number, skipped: number, starts: [number, number]) => {
      if (skipped <= 0) return
      if (!expanded_gaps.has(gap_idx)) rows.push({ kind: `gap`, gap_idx, skipped })
      else {
        for (let offset = 0; offset < skipped; offset++) {
          const old = plain_line(old_lines, starts[0] + offset)
          const next = plain_line(new_lines, starts[1] + offset)
          // Discard gaps beyond both source texts when backend counts disagree.
          if (old || next) push_row({ kind: `equal`, old, new: next })
        }
      }
    }

    result.hunks.forEach((hunk, hunk_idx) => {
      // 1-based starts: the elided run is [start - skipped_before, start).
      const skipped = hunk.skipped_before
      push_gap(hunk_idx, skipped, [hunk.old_start - skipped, hunk.new_start - skipped])
      for (const row of hunk.rows) push_row(row)
    })

    if (result.hunks.length === 0) return rows

    // The trailing elided run is unchanged: the last `skipped_after` lines of a side.
    const { skipped_after: skipped } = result
    push_gap(result.hunks.length, skipped, [
      result.old_line_count - skipped + 1,
      result.new_line_count - skipped + 1,
    ])

    // Solo has no old column to mark, and the side it would mark is empty anyway.
    const no_newline_old = row_layout !== `solo` && !result.old_ends_with_newline
    const no_newline_new = !result.new_ends_with_newline
    if (no_newline_old || no_newline_new)
      push_row({
        kind: `no_newline`,
        old: no_newline_old ? NO_NEWLINE : null,
        new: no_newline_new ? NO_NEWLINE : null,
      })
    return rows
  })

  // Per-field, so a scroll within a row re-renders nothing
  const { start: window_start, end: window_end } = $derived(
    visible_line_window(
      scroll_top,
      viewport_height,
      row_height,
      display_rows.length,
      OVERSCAN_ROWS,
    ),
  )
  const visible_rows = $derived(display_rows.slice(window_start, window_end))

  // First row of each run of changed rows, so prev/next steps between edits, not lines.
  const change_anchors = $derived.by(() => {
    const anchors: number[] = []
    let in_change = false
    for (const [row_idx, { kind }] of display_rows.entries()) {
      const is_change = kind === `delete` || kind === `insert` || kind === `replace`
      if (is_change && !in_change) anchors.push(row_idx)
      in_change = is_change
    }
    return anchors
  })
  let navigation_row = $derived(Math.round(scroll_top / row_height))
  const adjacent_change = (direction: 1 | -1): number | undefined => {
    const next_idx = lower_bound(change_anchors.length, (idx) =>
      direction === 1
        ? change_anchors[idx] > navigation_row
        : change_anchors[idx] >= navigation_row,
    )
    return change_anchors[direction === 1 ? next_idx : next_idx - 1]
  }

  const scroll_to_row = (row_idx: number) => {
    const target = row_idx * row_height
    // Keep virtualization on the browser-clamped offset but navigation on the requested row.
    if (scroll_container) scroll_container.scrollTop = target
    scroll_top = scroll_container?.scrollTop ?? target
    navigation_row = row_idx
  }

  // `cell` must wrap token spans on both replace sides: editor.css colors .tok-emph through
  // this ancestor.
  const TONES = {
    old: { gutter: `del`, cell: `diff-row-delete`, sign: `-` },
    new: { gutter: `ins`, cell: `diff-row-insert`, sign: `+` },
    equal: { gutter: ``, cell: ``, sign: ` ` },
    no_newline: { gutter: ``, cell: ``, sign: `` },
  }
  const tone_of = (kind: RowKind | `no_newline`, side: Side | `equal`) =>
    TONES[kind === `equal` || kind === `no_newline` ? kind : side]
</script>

{#snippet layout_option(option: DiffLayout, label: string, divider: string)}
  <button
    aria-label={label}
    aria-pressed={layout === option}
    class="icon-btn"
    onclick={() => (layout = option)}
    title={label}
    type="button"
    {@attach tooltip()}
  >
    <svg viewBox="0 0 16 16">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d={divider} />
    </svg>
  </button>
{/snippet}

{#snippet nav_button(label: string, direction: 1 | -1, glyph: string)}
  {@const target = adjacent_change(direction)}
  <button
    aria-label={label}
    class="icon-btn"
    disabled={target === undefined}
    onclick={() => target !== undefined && scroll_to_row(target)}
    title={label}
    type="button"
    {@attach tooltip()}
  >
    {glyph}
  </button>
{/snippet}

{#snippet gutter_cell(line: DiffLine | null, tone: string)}
  <!-- line numbers are 1-based: NO_NEWLINE's 0 shows none -->
  <span class="gutter {tone}">{line?.line_no || ``}</span>
{/snippet}

{#snippet code_cell(line: DiffLine | null, row_class: string, side: string)}
  <!-- white-space: pre turns stray text nodes into real spaces, hence the tight fragment
  boundaries; the diff-view test pins indented-line reassembly -->
  {#if line === NO_NEWLINE}
    <span class="code no-newline-note" data-no-newline={side}>{msg.no_newline}</span>
  {:else if line}
    <span class="code {row_class}" data-side={side}>
      {#each render_tokens(line.text, line.spans) as token (token.start)}
        <span class={token.css}>{token.text}</span>
      {/each}
    </span>
  {:else}
    <span class="code spacer" data-spacer={side}></span>
  {/if}
{/snippet}

{#snippet pair_side(line: DiffLine | null, kind: RowKind | `no_newline`, side: Side)}
  {@const tone = tone_of(kind, side)}
  {@render gutter_cell(line, line || kind === `no_newline` ? tone.gutter : `spacer`)}
  {@render code_cell(line, tone.cell, side)}
{/snippet}

<div
  {...rest}
  aria-busy={is_loading}
  class={[`diff-view`, rest.class]}
  style:--editor-font-size={`${font_size}px`}
  style:--editor-line-height={`${row_height}px`}
  style:--diff-old-gutter={`${String(diff?.old_line_count ?? 1).length + 2}ch`}
  style:--diff-new-gutter={`${String(diff?.new_line_count ?? 1).length + 2}ch`}
>
  {#if !single_col}
    <header class="panel-header">
      <div class="panel-summary">
        <strong>{old_label} → {new_label}</strong>
        <span>
          {#if diff}
            {diff.language}
            <span class="added">+{diff.added}</span>
            <span class="removed">-{diff.removed}</span>
          {:else if is_loading}
            {msg.diffing(filename)}
          {/if}
        </span>
      </div>
      <div class="panel-actions">
        {@render nav_button(msg.previous_change, -1, `↑`)}
        {@render nav_button(msg.next_change, 1, `↓`)}
        <div class="layout-toggle">
          {@render layout_option(`side-by-side`, msg.side_by_side, `M8 3v10`)}
          {@render layout_option(`unified`, msg.unified, `M2 8h12`)}
        </div>
      </div>
    </header>
  {/if}

  {#if error_message}
    <div class="diff-note error" role="alert">{error_message}</div>
  {/if}
  {#if diff?.truncated}
    <div class="diff-note" data-note="truncated">{msg.truncated}</div>
  {/if}

  {#if diff && diff.hunks.length === 0}
    <div class="diff-empty" data-empty>
      <strong>{single_col ? msg.empty_file : msg.no_changes}</strong>
      {#if !single_col}
        <span>{msg.identical(old_label, new_label, diff.new_line_count)}</span>
      {/if}
    </div>
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -- enables keyboard scrolling -->
    <div
      aria-label={msg.diff_region(old_label, new_label)}
      bind:this={scroll_container}
      bind:clientHeight={viewport_height}
      class="diff-scroll"
      onscroll={(event) => {
        scroll_top = event.currentTarget.scrollTop
      }}
      role="region"
      tabindex="0"
    >
      <div
        class="diff-body"
        style:padding-block={`${window_start * row_height}px ${(display_rows.length - window_end) * row_height}px`}
      >
        {#each visible_rows as row, row_idx (window_start + row_idx)}
          {#if row.kind === `gap`}
            <button
              aria-expanded="false"
              class="diff-gap"
              onclick={() => expanded_gaps.add(row.gap_idx)}
              type="button"
            >
              {msg.unchanged_lines(row.skipped)}
            </button>
          {:else if row_layout === `side-by-side`}
            <div class="diff-row pair">
              {@render pair_side(row.old, row.kind, `old`)}
              {@render pair_side(row.new, row.kind, `new`)}
            </div>
          {:else}
            {@const side = row.kind === `equal` ? `equal` : row.old ? `old` : `new`}
            {@const tone = tone_of(row.kind, side)}
            <div class="diff-row {row_layout}">
              {#if row_layout === `solo`}
                <!-- Every line is new, so tones would paint the whole file one color. -->
                {@render gutter_cell(row.new ?? row.old, ``)}
              {:else}
                {@render gutter_cell(row.old, row.old ? tone.gutter : ``)}
                {@render gutter_cell(row.new, row.new ? tone.gutter : ``)}
                <span class={[`sign`, row.kind !== `no_newline` && side]}>
                  {tone.sign}
                </span>
              {/if}
              {@render code_cell(
                row.old ?? row.new,
                row_layout === `solo` ? `` : tone.cell,
                side,
              )}
            </div>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .diff-view {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--page-bg, light-dark(#fff, #0d0f14));
  }
  .panel-header {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    min-width: 0;
    padding: 0.125rem 1rem;
    border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent);
    background: var(--surface-bg, light-dark(#f6f8fa, #181b22));
  }
  .panel-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.5rem;
    min-width: 0;
    font-size: 0.82rem;
  }
  .panel-summary > * {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .panel-summary span {
    color: var(--text-color-muted, light-dark(#5c6270, #aab0bf));
    font-size: 0.74rem;
  }
  .panel-actions {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    gap: 0.35rem;
  }
  .icon-btn {
    --icon-size: 16px;
    box-sizing: border-box;
    display: inline-grid;
    flex: 0 0 auto;
    place-items: center;
    inline-size: var(--icon-btn-size, 24px);
    block-size: var(--icon-btn-size, 24px);
    padding: 0;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    color: var(--text-color-muted, light-dark(#5c6270, #aab0bf));
    font: inherit;
    cursor: pointer;
  }
  .icon-btn > svg {
    inline-size: var(--icon-size);
    block-size: var(--icon-size);
    overflow: visible;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .icon-btn:hover:not(:disabled) {
    color: var(--text-color, light-dark(#24292e, #fff));
  }
  .icon-btn:disabled {
    cursor: not-allowed;
  }
  .icon-btn[aria-pressed='true'] {
    border-color: color-mix(in srgb, var(--active-color, #6ea8ff) 45%, transparent);
    background: color-mix(
      in srgb,
      var(--active-color, #6ea8ff) 22%,
      var(--btn-bg, light-dark(#e8ebf0, #242936))
    );
    color: color-mix(
      in srgb,
      var(--active-color, #6ea8ff) 45%,
      var(--text-color, light-dark(#24292e, white))
    );
  }
  .icon-btn:focus-visible,
  .diff-scroll:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--active-color, #6ea8ff) 60%, transparent);
    outline-offset: 1px;
  }
  .layout-toggle {
    display: inline-flex;
    gap: 1px;
    /* Quiet icon toggle; size the button because .icon-btn sets --icon-size itself. */
    .icon-btn {
      --icon-btn-size: 18px;
      --icon-size: 12px;
      opacity: 0.6;
      &:hover {
        opacity: 1;
      }
      &:first-child {
        border-start-end-radius: 0;
        border-end-end-radius: 0;
      }
      &:last-child {
        border-start-start-radius: 0;
        border-end-start-radius: 0;
      }
    }
  }
  .diff-note {
    flex: 0 0 auto;
    padding: 0.35rem 0.65rem;
    border-bottom: 1px solid color-mix(in srgb, currentColor 9%, transparent);
    color: var(--text-color-muted, #aab0bf);
    font-size: 0.78rem;
  }
  .diff-note.error {
    color: var(--error-color, #ff7b72);
  }
  .diff-empty {
    display: grid;
    flex: 1 1 auto;
    gap: 0.4rem;
    place-content: center;
    justify-items: center;
    color: var(--text-color-muted, #aab0bf);
    font-size: 0.85rem;
  }
  .diff-scroll {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    /* resolved here, not on :root, so --code-font/--font-mono set on any ancestor apply */
    font-family: var(
      --editor-font,
      var(--code-font, var(--font-mono, ui-monospace, Menlo, Consolas, monospace))
    );
    font-size: var(--editor-font-size);
  }
  .diff-scroll:focus-visible {
    outline-offset: -2px;
  }
  /* max-content lets long lines scroll and keeps both columns equally wide. */
  .diff-body {
    min-width: max-content;
  }
  .diff-row {
    display: grid;
    box-sizing: border-box;
    height: var(--editor-line-height);
    line-height: var(--editor-line-height);
    &.pair {
      grid-template-columns: var(--diff-old-gutter) 1fr var(--diff-new-gutter) 1fr;
    }
    &.unified {
      grid-template-columns: var(--diff-old-gutter) var(--diff-new-gutter) 1.6ch 1fr;
    }
    &.solo {
      grid-template-columns: var(--diff-new-gutter) 1fr;
    }
  }
  .gutter,
  .sign {
    color: var(--editor-gutter-color);
    text-align: center;
    user-select: none;
  }
  .gutter {
    padding-inline: 0.4rem;
    overflow: hidden;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .panel-summary .removed,
  .gutter.del,
  .sign.old {
    color: var(--diff-del-marker);
  }
  .panel-summary .added,
  .gutter.ins,
  .sign.new {
    color: var(--diff-add-marker);
  }
  .code {
    padding-inline: 0.4rem;
    color: var(--tok-plain);
    tab-size: 4;
    white-space: pre;
    &.diff-row-delete {
      background: var(--diff-del-bg);
    }
    &.diff-row-insert {
      background: var(--diff-add-bg);
    }
  }
  .spacer {
    background: var(--diff-spacer-bg);
  }
  .no-newline-note {
    color: var(--text-color-muted, #aab0bf);
    font-style: italic;
  }
  .diff-gap {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    height: var(--editor-line-height);
    padding-inline: 0.6rem;
    border: 0;
    background: var(--diff-skip-bg);
    color: var(--text-color-muted, #aab0bf);
    font-size: 0.75rem;
    text-align: left;
  }
  .diff-gap:hover {
    color: var(--text-color, light-dark(#24292e, #fff));
  }
  @media (max-width: 800px) {
    .panel-header {
      align-items: stretch;
      flex-direction: column;
      gap: 0.4rem;
    }
    .panel-actions {
      flex-wrap: wrap;
    }
  }
</style>
