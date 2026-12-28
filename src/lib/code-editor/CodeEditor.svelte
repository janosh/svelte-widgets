<script lang="ts" module>
  import { clamp, lower_bound } from '../utils.ts'
  import type { RenderedToken } from './tokens.ts'
  import type { EditorSelection } from './types.ts'

  let next_doc_seq = 0
  const OVERSCAN_ROWS = 8
  const TOKEN_CACHE_LINES = 2048
  const CONTEXT_CHECK_CHARS = 32
  const SEARCH_MATCH_LIMIT = 5000
  // Text metrics a hidden measuring line copies from the textarea
  const MEASURED_STYLES =
    `font-family font-size font-style font-weight font-variant-ligatures
    line-height letter-spacing word-spacing tab-size direction`.split(/\s+/)
  // Which way an input type edits away from a collapsed caret. `diff`: drops and transposes
  // edit away from the selection too (the drop point, the swapped pair), so their range
  // comes from diffing the textarea against the model
  const INPUT_SHAPES = new Map<string, string>()
  for (const [shape, types] of Object.entries({
    replace: `insertText insertCompositionText insertFromComposition insertReplacementText
      insertFromPaste insertFromPasteAsQuotation insertFromYank insertLineBreak
      insertParagraph deleteByComposition deleteByCut deleteContent`,
    backward: `deleteContentBackward deleteWordBackward deleteSoftLineBackward
      deleteHardLineBackward`,
    forward: `deleteContentForward deleteWordForward deleteSoftLineForward
      deleteHardLineForward`,
    around: `deleteEntireSoftLine`,
    diff: `insertFromDrop deleteByDrag insertTranspose`,
  }))
    for (const type of types.split(/\s+/)) INPUT_SHAPES.set(type, shape)
  const HISTORY_GROUPS = new Map([
    [`insertText`, `insert`],
    [`deleteContentBackward`, `backspace`],
    [`deleteContentForward`, `delete`],
  ])
  const ordered = ({ anchor, head }: EditorSelection): [number, number] =>
    anchor <= head ? [anchor, head] : [head, anchor]
  const dom_selection = ({
    selectionStart: start,
    selectionEnd: end,
    selectionDirection: direction,
  }: HTMLTextAreaElement): EditorSelection =>
    direction === `backward` ? { anchor: end, head: start } : { anchor: start, head: end }
  // A line's search matches, in offsets from its start
  type LineMatch = { from: number; to: number; current: boolean }
  const mark_matches = (
    tokens: RenderedToken[],
    matches: LineMatch[],
  ): RenderedToken[] => {
    let match_idx = 0
    const pieces: RenderedToken[] = []
    for (const { start, text, css } of tokens) {
      const end = start + text.length
      let position = start
      const append = (to: number, piece_css: string): void => {
        if (to <= position) return
        const piece = text.slice(position - start, to - start)
        pieces.push({ start: position, text: piece, css: piece_css })
        position = to
      }
      for (
        let match = matches[match_idx];
        match && match.from < end;
        match = matches[++match_idx]
      ) {
        const { from, to, current } = match
        append(from, css)
        append(
          Math.min(end, to),
          `${css} editor-search-match${current ? ` current` : ``}`,
        )
        if (to > end) break // its rest is in the next token
      }
      append(end, css)
    }
    return pieces
  }
</script>

<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte'
  import { MediaQuery } from 'svelte/reactivity'
  import { on } from 'svelte/events'
  import type { HTMLAttributes } from 'svelte/elements'
  import Icon from '../Icon.svelte'
  import { Hash, TextSearch } from '../icons.ts'
  import {
    css_px,
    escape_layer,
    is_active_element,
    is_composing,
  } from '../attachments/shared.ts'
  import { merge_defaults, CODE_EDITOR_LABELS, type CodeEditorLabels } from '../labels.ts'
  import { clamp_integer, to_error } from '../utils.ts'
  import {
    auto_close_pair,
    auto_indent_newline,
    dedent_selection,
    editor_font_size,
    editor_line_height,
    indent_selection,
    toggle_line_comment,
    visible_line_window,
  } from './edit-ops.ts'
  import type { EditorState, LineWindow, RangeEdit } from './edit-ops.ts'
  import { create_highlight_client } from './highlight-client.ts'
  import type { HighlightSpansEvent } from './highlight-client.ts'
  import { line_comment_token } from './languages.ts'
  import {
    iterate_editor_matches,
    replace_editor_matches,
    update_editor_matches,
  } from './search.ts'
  import type { EditorMatch } from './search.ts'
  import { create_key_selector, keep_unchanged } from '../internal/key-selector.svelte.ts'
  import { render_tokens } from './tokens.ts'
  import { resolve_editor_backend } from './types.ts'
  import type {
    CodeEditorOptions,
    EditorBackend,
    EditorDocumentInfo,
    EditorModel,
    EditorTransaction,
    EditorUpdate,
    SpanList,
    TextEdit,
  } from './types.ts'

  const keyboard_help_id = $props.id()
  const graphemes = new Intl.Segmenter(undefined, { granularity: `grapheme` })
  const words = new Intl.Segmenter(undefined, { granularity: `word` })
  let {
    model,
    options = {},
    read_only = false,
    aria_label,
    backend,
    on_update,
    on_ready,
    on_save,
    on_error,
    labels,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    model: EditorModel
    options?: CodeEditorOptions
    read_only?: boolean
    aria_label?: string
    backend?: EditorBackend
    on_update?: (update: EditorUpdate) => void
    on_ready?: (document: EditorDocumentInfo) => void
    on_save?: (text: string, document: EditorDocumentInfo) => Promise<void> | void
    on_error?: (message: string) => void
    // Override any user-facing string; omitted keys keep the English default.
    labels?: Partial<CodeEditorLabels>
  } = $props()

  const msg = $derived(merge_defaults(CODE_EDITOR_LABELS, labels))
  let textarea = $state<HTMLTextAreaElement>()
  let scrollport = $state<HTMLDivElement>()
  let input_from = $state(0)
  let input_to = 0
  // Model revision the textarea's value was sliced at, -1 forcing the next slice
  let input_revision = -1
  let rendered_selection: EditorSelection | null = null
  let doc_info = $state<EditorDocumentInfo | null>(null)
  let error_message = $state<string | null>(null)
  let model_revision = $state(0)
  // Bumped when highlight spans land, so the viewport LRU touch re-runs then
  let token_revision = $state(0)
  let scroll_top = $state(0)
  let viewport_height = $state(0)
  let viewport_width = $state(0)
  let overlay_width = $state(0)
  let caret_line = $state(0)
  let search_panel = $state<`find` | `line` | null>(null)
  // The find query or line number field, whichever panel is open
  let panel_input = $state<HTMLInputElement>()
  let search_query = $state(``)
  let replacement = $state(``)
  let show_replace = $state(false)
  const search_options = $state({ case_sensitive: false, whole_word: false })
  let target_line = $state(1)
  let current_selection = $state.raw<EditorSelection>({ anchor: 0, head: 0 })
  let saving = $state(false)
  // While one of model and textarea is updated from the other, the echo is ignored
  let syncing = false
  let tab_moves_focus = false
  let preferred_column: number | null = null
  let preferred_head = -1
  let composing = false
  let composition_seq = 0
  let composition_range: EditorSelection | null = null
  const in_composition = (input_type: string): boolean =>
    composing || input_type.includes(`Composition`)
  type InputSnapshot = EditorSelection & {
    input_type: string
    value_length: number
    event: InputEvent
  }
  let before_snapshot: InputSnapshot | null = null
  // A listener after ours can cancel beforeinput, and then no input event consumes the
  // snapshot. Drop it once seen so selection sync and input refreshes resume.
  const input_pending = (): boolean => {
    if (before_snapshot?.event.defaultPrevented) before_snapshot = null
    return before_snapshot !== null
  }
  let active_client: ReturnType<typeof create_highlight_client> | null = null
  // Plain Map, not SvelteMap: the LRU touch on every render pass made reactive entries
  // rebuild `visible_rows` and reconcile the DOM twice. `token_revision` sequences reads.
  // Stale entries (at or after an edit) keep painting until fresh spans replace them.
  type TokenEntry = { spans: SpanList; fresh: boolean }
  let token_cache = new Map<number, TokenEntry>()
  // Line count the cached indices refer to, so an edit can shift entries below it.
  let cached_line_count = 0
  // iOS Safari zooms the page when a focused field's font is below 16px
  const coarse_pointer = new MediaQuery(`(pointer: coarse)`)
  const set_font_size = $derived(editor_font_size(Number(options.font_size)))
  const font_size = $derived(
    coarse_pointer.current ? Math.max(16, set_font_size) : set_font_size,
  )
  const tab_size = $derived(clamp_integer(Number(options.tab_size), 1, 16, 2))
  const line_height = $derived(editor_line_height(font_size))
  const indent = $derived(options.insert_spaces === false ? `\t` : ` `.repeat(tab_size))
  const comment_token = $derived(
    options.line_comment === undefined
      ? line_comment_token(model.uri)
      : options.line_comment,
  )
  const editing_disabled = $derived(read_only || !doc_info?.editable)
  type SearchResult = { matches: EditorMatch[]; truncated: boolean; revision: number }
  // Keeps at most SEARCH_MATCH_LIMIT matches; collecting one more marks the list truncated
  const capped = (matches: EditorMatch[], revision: number): SearchResult => ({
    matches: matches.slice(0, SEARCH_MATCH_LIMIT),
    truncated: matches.length > SEARCH_MATCH_LIMIT,
    revision,
  })
  const search_all = (): SearchResult => {
    const matches: EditorMatch[] = []
    if (search_panel === `find`)
      for (const match of iterate_editor_matches(model, search_query, search_options))
        if (matches.push(match) > SEARCH_MATCH_LIMIT) break
    return capped(matches, model.revision)
  }
  // Rescanned in full when the panel, query, options or model change. Transactions patch
  // it near their edits instead (`patch_search`), so typing never rescans the document.
  let search_result = $derived.by(search_all)
  const patch_search = ({ base_revision, revision, edits }: EditorTransaction): void => {
    const { matches, truncated, revision: scanned_revision } = search_result
    if (scanned_revision === revision) return
    // A capped list lacks the matches beyond it, so only a rescan can refill it.
    search_result =
      truncated || scanned_revision !== base_revision
        ? search_all()
        : capped(
            update_editor_matches(model, search_query, matches, edits, search_options),
            revision,
          )
  }
  const search_matches = $derived(search_result.matches)
  const first_after = (offset: number) =>
    lower_bound(
      search_matches.length,
      (idx) => (search_matches[idx]?.to ?? Infinity) > offset,
    )
  const next_match = (offset: number) =>
    search_matches[
      lower_bound(
        search_matches.length,
        (idx) => (search_matches[idx]?.from ?? Infinity) >= offset,
      )
    ]
  const current_match = $derived.by(() => {
    const [from, to] = ordered(current_selection)
    const idx = first_after(from)
    const match = search_matches[idx]
    return match?.from === from && match.to === to ? idx : -1
  })
  // Next can step past a capped list, where the status can't give a position
  const selection_past_cap = $derived(
    search_result.truncated &&
      ordered(current_selection)[0] >= (search_matches.at(-1)?.to ?? Infinity),
  )
  const select = (anchor: number, head = anchor): void =>
    model.set_selection({ anchor, head })
  const report_error = (error: unknown): void => {
    const message = to_error(error).message
    error_message = message
    on_error?.(message)
  }
  // Re-inserting moves a line to the most recently used end of the cache
  const touch = (line_idx: number, entry: TokenEntry): void => {
    token_cache.delete(line_idx)
    token_cache.set(line_idx, entry)
  }
  // Lines before the first edit keep fresh spans. Later ones become stale: shifted by the
  // edit's line delta, they keep painting until re-highlighted. Dropping them repainted
  // every row below the caret unstyled on each keystroke until the backend answered.
  const invalidate_tokens = (
    active_model: EditorModel,
    transaction: EditorTransaction,
  ): void => {
    const [first_edit] = transaction.edits
    if (!first_edit) return
    const line_delta = active_model.line_count - cached_line_count
    cached_line_count = active_model.line_count
    // `validate_edits` rejects `from < previous_end`, so edits ascend; text before the first
    // is identical in both documents, so this line index means the same either side of it.
    const first_line = active_model.line_at(first_edit.from).line_idx
    // Only line-count changes shift the cache. Drop swallowed lines so they
    // cannot overwrite the edited line, and keep the rest in LRU order.
    const entries = token_cache
    if (line_delta) token_cache = new Map()
    entries.forEach((entry, line_idx) => {
      if (line_idx >= first_line) entry.fresh = false
      if (!line_delta) return
      const next_idx = line_idx > first_line ? line_idx + line_delta : line_idx
      if (line_idx <= first_line || next_idx > first_line)
        token_cache.set(next_idx, entry)
    })
  }
  const receive_spans = ({ start_line, revision, spans }: HighlightSpansEvent): void => {
    if (revision !== model.revision) return
    for (const [offset, line_spans] of spans.entries())
      touch(start_line + offset, { spans: line_spans, fresh: true })
    for (const oldest of token_cache.keys()) {
      if (token_cache.size <= TOKEN_CACHE_LINES) break
      token_cache.delete(oldest)
    }
    token_revision += 1
  }
  const line_count = $derived.by(() => {
    void model_revision
    return model.line_count
  })
  const line_window = (count: number): LineWindow =>
    visible_line_window(scroll_top, viewport_height, line_height, count, OVERSCAN_ROWS)
  // Destructured into per-field deriveds: unlike the fresh window object, the numbers stay
  // equal across sub-row scrolls, so row rebuilds and the token LRU touch re-run only when
  // a row enters or leaves
  const { start: window_start, end: window_end } = $derived(line_window(line_count))
  const NO_SPANS: SpanList = []
  // The current matches in a line. Serialized, so `keep_unchanged` compares it by value
  const line_matches = (line_from: number, line_length: number): string => {
    if (!search_matches.length) return ``
    const matches: LineMatch[] = []
    let idx = first_after(line_from)
    for (
      let match = search_matches[idx];
      match && match.from < line_from + line_length;
      match = search_matches[++idx]
    ) {
      const { from, to } = match
      const current = idx === current_match
      matches.push({ from: from - line_from, to: to - line_from, current })
    }
    return matches.length ? JSON.stringify(matches) : ``
  }
  type VisibleRow = {
    line_idx: number
    top: number
    text: string
    spans: SpanList
    matches: string
  }
  // A row whose line text, highlight spans and own search matches are unchanged is reused,
  // so a keystroke (searching or not) re-tokenizes and re-renders only its own line
  let previous_rows: VisibleRow[] = []
  const visible_rows = $derived.by(() => {
    void model_revision
    void token_revision
    const previous_start = previous_rows[0]?.line_idx ?? 0
    const rows = Array.from({ length: window_end - window_start }, (_unused, offset) => {
      const line_idx = window_start + offset
      const { from, text } = model.line(line_idx)
      return keep_unchanged(previous_rows[line_idx - previous_start], {
        line_idx,
        top: line_idx * line_height,
        text,
        spans: token_cache.get(line_idx)?.spans ?? NO_SPANS,
        matches: line_matches(from, text.length),
      })
    })
    previous_rows = rows
    return rows
  })
  const row_tokens = ({ text, spans, matches }: VisibleRow): RenderedToken[] => {
    const tokens = render_tokens(text, spans)
    return matches ? mark_matches(tokens, JSON.parse(matches)) : tokens
  }
  // per-key, so moving the caret to another line re-runs only the two gutter rows it changes
  const is_caret_line = create_key_selector(() => caret_line)
  const total_height = $derived(line_count * line_height)
  const set_dom_selection = (
    area: HTMLTextAreaElement,
    { anchor, head }: EditorSelection,
  ): void => {
    const direction = anchor > head ? `backward` : `forward`
    const to_input = (offset: number) => clamp(offset - input_from, 0, area.value.length)
    const [from, to] = ordered({ anchor, head })
    const [start, end] = [to_input(from), to_input(to)]
    if (
      area.selectionStart !== start ||
      area.selectionEnd !== end ||
      area.selectionDirection !== direction
    )
      area.setSelectionRange(start, end, direction)
    rendered_selection = dom_selection(area)
  }
  const sync = (update: () => void): void => {
    const outer = syncing
    syncing = true
    try {
      update()
    } finally {
      syncing = outer
    }
  }
  // Native input owns only visible lines and explicit selections. A selection spanning
  // the document deliberately expands this window so native copy/cut and AT keep working.
  // Returns whether the textarea's value changed.
  const refresh_input = (reveal = false): boolean => {
    const area = textarea
    if (!area || composing || input_pending()) return false
    if (reveal && scrollport) {
      const head_top = model.line_at(model.selection.head).line_idx * line_height
      const { clientHeight: height } = scrollport
      if (head_top < scroll_top) scroll_top = head_top
      else if (head_top + line_height > scroll_top + height)
        scroll_top = Math.max(0, head_top + line_height - height)
      scrollport.scrollTop = scroll_top
    }
    // read the model directly: line_count only refreshes on a revision bump
    const window = line_window(model.line_count)
    const [from, to] = ordered(model.selection)
    if (from !== to || reveal) {
      window.start = Math.min(window.start, model.line_at(from).line_idx)
      window.end = Math.max(window.end, model.line_at(to).line_idx + 1)
    }
    const slice_from = model.line(window.start).from
    const slice_to =
      window.end < model.line_count ? model.line(window.end).from : model.length
    // An unchanged range and revision means an unchanged value: skip re-slicing it, which
    // for a big selection copies megabytes on every scroll
    const stale =
      slice_from !== input_from ||
      slice_to !== input_to ||
      model.revision !== input_revision
    ;[input_from, input_to, input_revision] = [slice_from, slice_to, model.revision]
    let changed = false
    // Position synchronously before setting a caret: native navigation uses layout before
    // Svelte's next render, and stale window geometry can swallow an arrow-key movement.
    area.style.top = `${window.start * line_height}px`
    area.style.height = `${Math.max(1, window.end - window.start) * line_height}px`
    sync(() => {
      if (stale) {
        const value = model.slice(slice_from, slice_to)
        changed = area.value !== value
        if (changed) area.value = value
      }
      set_dom_selection(area, model.selection)
    })
    // The outer viewport owns scrolling; the native field must not introduce a second offset.
    area.scrollTop = 0
    area.scrollLeft = 0
    if (reveal) {
      measure_overlay_width()
      reveal_horizontal_selection()
    }
    return changed
  }
  $effect(() => {
    const active_model = model
    const active = create_highlight_client({
      doc_id: `code-editor-${++next_doc_seq}`,
      model: active_model,
      backend: resolve_editor_backend(backend),
      // A closed client never emits spans, and it is closed before `active_client` moves on
      on_spans: receive_spans,
      on_error: report_error,
    })
    active_client = active
    const is_current = (): boolean => active_client === active && model === active_model
    untrack(() => {
      token_cache.clear()
      input_revision = -1 // a new model's revisions restart
      cached_line_count = active_model.line_count
      token_revision += 1
    })
    doc_info = null
    error_message = null
    scroll_top = 0
    overlay_width = 0
    caret_line = active_model.line_at(active_model.selection.head).line_idx
    current_selection = active_model.selection
    before_snapshot = null
    const unsubscribe = active_model.subscribe((update) => {
      if (!is_current()) return
      caret_line = active_model.line_at(update.selection.head).line_idx
      current_selection = update.selection
      if (update.transaction) {
        // Bumped only for transactions, which `line_count`/`visible_rows` read to re-read
        // the rope; bumping on bare selection changes re-read every row on each caret move.
        model_revision += 1
        invalidate_tokens(active_model, update.transaction)
        if (search_panel === `find`) patch_search(update.transaction)
        active.apply_transaction(update.transaction)
      }
      if (!syncing) refresh_input(true)
      on_update?.(update)
    })
    queueMicrotask(() => {
      if (!is_current() || !textarea) return
      if (scrollport) {
        scrollport.scrollTop = 0
        scrollport.scrollLeft = 0
      }
      refresh_input(true)
    })
    // Untracked: the backend's open_doc runs synchronously here, and host state it reads
    // must not re-run this effect (a handler bumping a $state counter reopened in a loop)
    untrack(active.open)
      .then((result) => {
        if (!is_current()) return
        doc_info = {
          ...result,
          uri: active_model.uri,
          line_count: active_model.line_count,
          eol: active_model.eol,
          had_bom: active_model.had_bom,
        }
        error_message = null
        on_ready?.(doc_info)
      })
      .catch((error) => {
        if (is_current()) report_error(error)
      })
    return () => {
      active_client = null
      unsubscribe()
      void active.close().catch((error) => {
        console.error(
          `Failed to close editor backend document for ${active_model.uri}`,
          error,
        )
      })
    }
  })
  $effect(() => {
    void model_revision
    // Arriving spans are what make an uncached window cached, so the LRU touch below must
    // re-run then; `model_revision` no longer covers it, hence a signal of its own.
    void token_revision
    let complete = true
    for (let line_idx = window_start; line_idx < window_end; line_idx++) {
      const cached = token_cache.get(line_idx)
      complete &&= cached?.fresh === true
      if (cached) touch(line_idx, cached)
    }
    if (doc_info?.highlightable && !complete)
      active_client?.request_highlight(window_start, window_end)
  })
  const measure_overlay_width = (): void => {
    const area = textarea
    if (!area) return
    area.style.minWidth = `0`
    const width = Math.max(area.scrollWidth, area.clientWidth)
    // Caret scrolling must see the new width before the next Svelte render.
    area.style.minWidth = `${width}px`
    if (width !== overlay_width) overlay_width = width
  }
  let measured_viewport_width = -1
  $effect(() => {
    void viewport_height
    void viewport_width
    void scroll_top
    void model_revision
    const changed = untrack(() => refresh_input())
    if (scrollport) scrollport.scrollTop = scroll_top
    // Measuring forces a layout: only a new value or viewport width can change the width.
    // While composing, refresh_input leaves the field to the IME and reports no change, yet
    // the composed text can widen its line.
    if (!composing && !changed && viewport_width === measured_viewport_width) return
    measured_viewport_width = viewport_width
    // Untracked: it writes `overlay_width`, and reading that back re-ran this whole effect.
    untrack(measure_overlay_width)
  })
  // The textarea still shows the selection refresh_input last set on it
  const shows_rendered = (area: HTMLTextAreaElement): boolean => {
    const { anchor, head } = dom_selection(area)
    return rendered_selection?.anchor === anchor && rendered_selection.head === head
  }
  // The model selection reaches past the textarea's slice (which shows it clamped)
  const selection_outside_input = (): boolean => {
    const [from, to] = ordered(model.selection)
    return from < input_from || to > input_to
  }
  const selection_of = (
    area: HTMLTextAreaElement,
    preserve_clamped = true,
  ): EditorSelection => {
    if (preserve_clamped && selection_outside_input() && shows_rendered(area))
      return model.selection
    const { anchor, head } = dom_selection(area)
    return { anchor: input_from + anchor, head: input_from + head }
  }
  const sync_selection = (): void => {
    const area = textarea
    if (!area || syncing || input_pending()) return
    sync(() => model.set_selection(selection_of(area)))
  }
  const on_before_input = (event: InputEvent): void => {
    const area = textarea
    if (!area) return
    const { inputType: input_type } = event
    if (
      editing_disabled ||
      input_type === `historyUndo` ||
      input_type === `historyRedo`
    ) {
      event.preventDefault()
      before_snapshot = null
      if (!editing_disabled) (input_type === `historyUndo` ? model.undo : model.redo)()
      return
    }
    const composition = in_composition(input_type) ? composition_range : null
    const snapshot = {
      ...(composition ?? selection_of(area)),
      input_type,
      value_length: area.value.length,
      event,
    }
    before_snapshot = snapshot
    // Browsers dispatch input in the same task as its beforeinput, but a no-op deletion
    // (Backspace at offset 0, Delete at the end) fires beforeinput alone. Drop a snapshot
    // still unconsumed afterwards so it stops blocking selection sync, and catch up on the
    // input refreshes that model updates skipped meanwhile.
    setTimeout(() => {
      if (before_snapshot !== snapshot) return
      before_snapshot = null
      refresh_input()
    }, 0)
  }
  const derive_input_edit = (
    before: InputSnapshot,
    next_value: string,
    next_selection: EditorSelection,
  ): TextEdit => {
    const shape = INPUT_SHAPES.get(before.input_type)
    if (!shape) throw new Error(`Unsupported editor input type ${before.input_type}`)
    if (before.value_length !== input_to - input_from)
      throw new Error(
        `Editor input length mismatch: textarea=${before.value_length}, window=${input_to - input_from}`,
      )
    let [from, to] = ordered(before)
    const delta = next_value.length - before.value_length
    if (
      shape === `diff` ||
      (before.input_type === `insertReplacementText` && from === to)
    ) {
      const context = shape === `diff` ? Infinity : CONTEXT_CHECK_CHARS
      const window_from = Math.max(input_from, from - context)
      const window_to = Math.min(input_to, to + context)
      const old_window = model.slice(window_from, window_to)
      const new_window = next_value.slice(
        window_from - input_from,
        window_to + delta - input_from,
      )
      const shortest = Math.min(old_window.length, new_window.length)
      let prefix = 0
      while (prefix < shortest && old_window[prefix] === new_window[prefix]) prefix += 1
      let suffix = 0
      while (
        suffix < shortest - prefix &&
        old_window.at(-suffix - 1) === new_window.at(-suffix - 1)
      )
        suffix += 1
      if (
        (prefix === 0 && window_from > input_from) ||
        (suffix === 0 && window_to < input_to)
      )
        throw new Error(`Replacement exceeds ${CONTEXT_CHECK_CHARS}-character context`)
      from = window_from + prefix
      to = window_to - suffix
    } else if (from === to && shape === `around`) {
      from = ordered(next_selection)[0]
      to = from - delta
    } else if (from === to && shape !== `replace`) {
      if (delta > 0)
        throw new Error(`Deletion ${before.input_type} grew text by ${delta}`)
      if (shape === `backward`) from += delta
      else to -= delta
    }
    const insert_length = to - from + delta
    if (from < 0 || to < from || to > model.length || insert_length < 0)
      throw new Error(
        `Invalid ${before.input_type} edit from=${from}, to=${to}, insert_length=${insert_length}`,
      )
    const prefix_from = Math.max(input_from, from - CONTEXT_CHECK_CHARS)
    const suffix_to = Math.min(input_to, to + CONTEXT_CHECK_CHARS)
    if (
      model.slice(prefix_from, from) !==
        next_value.slice(prefix_from - input_from, from - input_from) ||
      model.slice(to, suffix_to) !==
        next_value.slice(to + delta - input_from, suffix_to + delta - input_from)
    )
      throw new Error(`Editor input context diverged for ${before.input_type}`)
    return {
      from,
      to,
      insert: next_value.slice(from - input_from, from + insert_length - input_from),
    }
  }
  // Undoes what a rejected edit left in the textarea
  const restore_input = (
    area: HTMLTextAreaElement,
    selection: EditorSelection,
    error: unknown,
  ): void => {
    area.value = model.slice(input_from, input_to)
    set_dom_selection(area, selection)
    report_error(error)
  }
  const on_input = (): void => {
    const area = textarea
    if (!area) return
    if (editing_disabled) {
      area.value = model.slice(input_from, input_to)
      before_snapshot = null
      return
    }
    const snapshot = before_snapshot
    try {
      if (!snapshot) throw new Error(`Input arrived without a beforeinput snapshot`)
      sync(() => {
        const next_selection = selection_of(area, false)
        const edit = derive_input_edit(snapshot, area.value, next_selection)
        const composition = in_composition(snapshot.input_type)
        if (model.slice(edit.from, edit.to) === edit.insert)
          model.set_selection(next_selection)
        else
          model.transact([edit], {
            selection: next_selection,
            source: `input`,
            history_group: composition
              ? `composition-${composition_seq}`
              : HISTORY_GROUPS.get(snapshot.input_type),
          })
        const insert_end = edit.from + edit.insert.length
        input_to += insert_end - edit.to
        if (composition)
          composition_range =
            snapshot.input_type === `insertFromComposition`
              ? null
              : { anchor: edit.from, head: insert_end }
      })
    } catch (error) {
      restore_input(area, snapshot ?? model.selection, error)
    } finally {
      before_snapshot = null
    }
    sync_selection()
    refresh_input(true)
  }
  const on_composition_start = (): void => {
    composing = true
    composition_seq += 1
    if (textarea) composition_range = selection_of(textarea)
  }
  const on_composition_end = (): void => {
    composing = false
    // Some browsers deliver the final input after compositionend in the same task.
    queueMicrotask(() => refresh_input(true))
  }
  export const save = async (): Promise<boolean> => {
    const info = doc_info
    const save_handler = on_save
    const save_error_handler = on_error
    const saving_model = model
    if (!save_handler || editing_disabled || saving || !info) return false
    // The written text's history state: undoing back to it after mid-save edits is clean.
    const saving_state = saving_model.checkpoint()
    saving = true
    try {
      await save_handler(saving_model.disk_text(), {
        ...info,
        line_count: saving_model.line_count,
      })
      saving_model.mark_saved(saving_state)
      if (model === saving_model) error_message = null
      return true
    } catch (error) {
      if (model === saving_model) report_error(error)
      else save_error_handler?.(to_error(error).message)
      return false
    } finally {
      saving = false
    }
  }
  const apply_command = (
    event: KeyboardEvent,
    edit: RangeEdit | null,
    source: `command` | `input` = `command`,
  ): void => {
    const area = textarea
    if (!edit || !area) return
    event.preventDefault()
    const { from, to, insert, anchor, head } = edit
    if (from === to && insert === ``) {
      select(anchor, head)
      return
    }
    try {
      sync(() =>
        model.transact([{ from, to, insert }], { selection: { anchor, head }, source }),
      )
    } catch (error) {
      restore_input(area, model.selection, error)
      return
    }
    refresh_input(true)
  }
  // `measure`s a line laid out like the textarea's, in a hidden element of its own
  const measure_line = (
    text: string,
    measure: (element: HTMLDivElement, node: Text) => number,
  ): number => {
    const area = textarea
    if (!area) throw new Error(`Cannot measure editor text before mounting`)
    const style = getComputedStyle(area)
    const element = area.ownerDocument.createElement(`div`)
    element.dataset.editorMeasure = ``
    element.style.cssText = `position: fixed; top: 0; left: 0; z-index: 2147483647; opacity: 0; white-space: pre`
    element.style.width = `${area.clientWidth - css_px(style.paddingLeft) - css_px(style.paddingRight)}px`
    for (const name of MEASURED_STYLES)
      element.style.setProperty(name, style.getPropertyValue(name))
    const node = area.ownerDocument.createTextNode(text || `\u200B`)
    element.append(node)
    area.ownerDocument.body.append(element)
    try {
      return measure(element, node)
    } finally {
      element.remove()
    }
  }
  const column_at = (text: string, offset: number): number =>
    measure_line(text, (element, node) => {
      const range = node.ownerDocument.createRange()
      range.setStart(node, offset)
      range.collapse(true)
      // A bidi boundary can have two caret boxes. Native selection uses the paragraph's
      // leading affinity; getBoundingClientRect() only returns the first box here.
      const rects = [...range.getClientRects()]
      const caret_x =
        element.style.direction === `rtl`
          ? Math.max(...rects.map(({ right }) => right))
          : Math.min(...rects.map(({ left }) => left))
      return caret_x - element.getBoundingClientRect().left
    })
  const reveal_horizontal_selection = (): void => {
    const area = textarea
    const port = scrollport
    if (!area || !port) return
    if (area.clientWidth <= port.clientWidth) {
      port.scrollLeft = 0
      return
    }
    const style = getComputedStyle(area)
    const line = model.line_at(model.selection.head)
    const caret_x =
      area.getBoundingClientRect().left +
      css_px(style.paddingLeft) +
      column_at(line.text, model.selection.head - line.from)
    const viewport_left = port.getBoundingClientRect().left + port.clientLeft
    const left = viewport_left + css_px(style.paddingLeft)
    const right = viewport_left + port.clientWidth - css_px(style.paddingRight) - 1
    if (caret_x < left) port.scrollLeft += caret_x - left
    else if (caret_x > right) port.scrollLeft += caret_x - right
  }
  const offset_at_column = (text: string, target: number): number => {
    if (!text) return 0
    return measure_line(text, (element, node) => {
      const { width } = element.getBoundingClientRect()
      const target_column = Math.max(0, Math.min(target, width - 0.5))
      // Keep the queried caret on screen even when a horizontally scrolled line is wider
      // than the viewport. Moving the measuring surface does not change its line layout.
      element.style.left = `${Math.min(0, node.ownerDocument.documentElement.clientWidth / 2 - target_column)}px`
      const box = element.getBoundingClientRect()
      const caret = node.ownerDocument.caretPositionFromPoint(
        box.left + target_column,
        box.top + box.height / 2,
      )
      if (!caret || caret.offsetNode !== node)
        throw new Error(`Cannot hit-test editor line at column ${target}`)
      // Browser hit-testing owns bidi/shaping; clamp to a complete grapheme boundary.
      return graphemes.segment(text).containing(caret.offset)?.index ?? text.length
    })
  }
  let pointer_selection: { anchor: number; client_x: number; client_y: number } | null =
    null
  let selection_frame = 0
  const pointer_offset = (client_x: number, client_y: number): number => {
    const port = scrollport
    const area = textarea
    if (!port || !area) return model.selection.head
    const box = port.getBoundingClientRect()
    const line_idx = clamp(
      Math.floor((client_y - box.top + port.scrollTop) / line_height),
      0,
      model.line_count - 1,
    )
    const line = model.line(line_idx)
    const column =
      client_x - box.left + port.scrollLeft - css_px(getComputedStyle(area).paddingLeft)
    return line.from + offset_at_column(line.text, Math.max(0, column))
  }
  const stop_pointer_selection = (): void => {
    pointer_selection = null
    if (selection_frame) cancelAnimationFrame(selection_frame)
    selection_frame = 0
  }
  onDestroy(stop_pointer_selection)
  const update_pointer_selection = (): void => {
    const port = scrollport
    const selection = pointer_selection
    if (!port || !selection) return
    const box = port.getBoundingClientRect()
    // Signed distance past the viewport along one axis, 0 while inside it
    const past = (value: number, min: number, max: number): number =>
      value < min ? value - min : Math.max(0, value - max)
    const outside = past(selection.client_y, box.top, box.bottom)
    const outside_x = past(selection.client_x, box.left, box.right)
    if (outside_x) port.scrollLeft += clamp(outside_x, -60, 60)
    if (outside) {
      port.scrollTop += clamp(outside, -3 * line_height, 3 * line_height)
      scroll_top = port.scrollTop
    }
    const head = pointer_offset(selection.client_x, selection.client_y)
    sync(() => select(selection.anchor, head))
    refresh_input()
    if (outside || outside_x)
      selection_frame = requestAnimationFrame(update_pointer_selection)
  }
  const on_pointer_down = (event: PointerEvent): void => {
    // Touch gestures retain native selection handles and scrolling.
    if (event.pointerType === `touch` || event.button !== 0 || composing) return
    event.preventDefault()
    const area = textarea
    if (!area) return
    area.focus({ preventScroll: true })
    const head = pointer_offset(event.clientX, event.clientY)
    pointer_selection = {
      anchor: event.shiftKey ? model.selection.anchor : head,
      client_x: event.clientX,
      client_y: event.clientY,
    }
    preferred_column = null
    area.setPointerCapture(event.pointerId)
    update_pointer_selection()
  }
  const on_pointer_move = (event: PointerEvent): void => {
    if (!pointer_selection) return
    pointer_selection.client_x = event.clientX
    pointer_selection.client_y = event.clientY
    if (selection_frame) cancelAnimationFrame(selection_frame)
    update_pointer_selection()
  }
  const on_pointer_click = (event: MouseEvent): void => {
    if (event.detail < 2) return
    const offset = pointer_offset(event.clientX, event.clientY)
    const line = model.line_at(offset)
    if (event.detail >= 3) {
      select(line.from, Math.min(model.length, line.to + 1))
      return
    }
    // a click past the line end lands on its length, which no segment contains
    const word = words
      .segment(line.text)
      .containing(Math.min(offset - line.from, line.text.length - 1))
    if (!word) return
    const word_from = line.from + word.index
    select(word_from, word_from + word.segment.length)
  }
  const select_match = (match: EditorMatch | undefined): boolean => {
    if (!match) return false
    select(match.from, match.to)
    return true
  }
  const select_nearest_match = (): void => {
    const [from] = ordered(model.selection)
    select_match(next_match(from) ?? search_matches[0])
  }
  const close_search = (): void => {
    search_panel = null
    textarea?.focus({ preventScroll: true })
    refresh_input(true)
  }
  const focus_panel_input = async (): Promise<void> => {
    await tick()
    panel_input?.focus()
    panel_input?.select()
  }
  export const open_search = async (replace = false): Promise<void> => {
    if (textarea && is_active_element(textarea)) sync_selection()
    const [from, to] = ordered(model.selection)
    // only a single-line selection seeds the query (the field strips line breaks); a
    // multi-line one clears it, else an old query's nearest match replaces the selection
    if (from !== to)
      search_query = to <= model.line_at(from).to ? model.slice(from, to) : ``
    search_panel = `find`
    show_replace = replace && !editing_disabled
    await focus_panel_input()
    select_nearest_match()
  }
  export const find_next = (direction: 1 | -1 = 1): boolean => {
    search_panel = `find`
    const [start, end] = ordered(model.selection)
    const scan = (range: { from: number; to?: number }) =>
      iterate_editor_matches(model, search_query, search_options, range)
    // A capped list ends at its SEARCH_MATCH_LIMIT-th match, so past it Next scans the model
    // forward from the selection and Previous the gap between the list's end and the selection
    const { truncated } = search_result
    const last_to = search_matches.at(-1)?.to ?? 0
    if (direction === 1)
      return select_match(
        next_match(end) ??
          (truncated ? scan({ from: end }).next().value : undefined) ??
          search_matches[0],
      )
    let previous: EditorMatch | undefined
    if (truncated && start > last_to)
      for (const match of scan({ from: last_to, to: start }))
        if (match.to <= start) previous = match // not one the caret sits inside
    return select_match(previous ?? search_matches.at(first_after(start) - 1))
  }
  export const replace_current = (): boolean => {
    if (editing_disabled || composing) return false
    const match = search_matches[current_match]
    if (!match) {
      find_next()
      return false
    }
    const insert = replacement.replaceAll(/\r\n?/g, `\n`)
    const head = match.from + insert.length
    model.transact([{ ...match, insert }], {
      source: `command`,
      selection: { anchor: head, head },
    })
    find_next()
    return true
  }
  export const replace_all = (): number => {
    if (editing_disabled || composing || search_panel !== `find`) return 0
    return replace_editor_matches(model, search_query, replacement, search_options)
  }
  // Public line numbers are one-based, matching the gutter. Invalid input is a no-op.
  export const go_to_line = (line_number: number): boolean => {
    if (
      !Number.isInteger(line_number) ||
      line_number < 1 ||
      line_number > model.line_count
    )
      return false
    select(model.line(line_number - 1).from)
    close_search()
    return true
  }
  const open_line_search = async (): Promise<void> => {
    target_line = model.line_at(model.selection.head).line_idx + 1
    search_panel = `line`
    await focus_panel_input()
  }
  const on_search_enter =
    (action: (event: KeyboardEvent) => unknown) =>
    (event: KeyboardEvent): void => {
      if (event.key !== `Enter` || is_composing(event)) return
      event.preventDefault()
      action(event)
    }
  const handle_search_shortcut = (event: KeyboardEvent): boolean => {
    if (is_composing(event)) return false
    const key = event.key.toLowerCase()
    const command = event.ctrlKey || event.metaKey
    if (command && key === `f` && !event.altKey) void open_search()
    else if (
      (event.ctrlKey && !event.metaKey && !event.altKey && key === `h`) ||
      (event.metaKey && event.altKey && key === `f`)
    )
      void open_search(true)
    else if (command && key === `g` && !event.altKey) void open_line_search()
    else if (event.key === `F3` && !command && !event.altKey)
      find_next(event.shiftKey ? -1 : 1)
    else return false
    event.preventDefault()
    event.stopPropagation()
    return true
  }
  // Where a navigation key moves the caret from `head`, null for other keys
  const navigation_target = (event: KeyboardEvent, head: number): number | null => {
    const [, kind, direction] =
      /^(?<kind>Arrow|Page)(?<direction>Up|Down)$/.exec(event.key) ?? []
    const edge = event.key === `Home` || event.key === `End`
    const command = event.metaKey || event.ctrlKey
    const back = event.key === `Home` || direction === `Up`
    if ((command && edge) || (event.metaKey && kind === `Arrow`))
      return back ? 0 : model.length
    const vertical = kind === `Arrow` && !command && !event.altKey
    if (!vertical && !edge && kind !== `Page`) return null
    const line = model.line_at(head)
    if (edge) return back ? line.from : line.to
    if (head !== preferred_head) preferred_column = null
    const column = preferred_column ?? column_at(line.text, head - line.from)
    const distance = vertical ? 1 : Math.max(1, Math.floor(viewport_height / line_height))
    const target_idx = line.line_idx + (back ? -distance : distance)
    let target = target_idx < 0 ? 0 : model.length
    if (target_idx >= 0 && target_idx < model.line_count) {
      const { from, text } = model.line(target_idx)
      target = from + offset_at_column(text, column)
    }
    if (vertical) [preferred_column, preferred_head] = [column, target]
    return target
  }
  const on_keydown = (event: KeyboardEvent): void => {
    const area = textarea
    if (!area || is_composing(event) || handle_search_shortcut(event)) return
    const release_focus = tab_moves_focus
    tab_moves_focus = false
    // Leave Tab native (moving focus) when it cannot indent or follows Escape.
    if (event.key === `Tab` && (editing_disabled || release_focus)) return
    const command = event.metaKey || event.ctrlKey
    const plain = !command && !event.altKey
    const key = event.key.toLowerCase()
    // Only consecutive plain arrow keys share a column
    if (!plain || !/^arrow(?:up|down)$/.test(key)) preferred_column = null
    if (command && key === `a`) {
      event.preventDefault()
      select(0, model.length)
      return
    }
    const selection = selection_of(area)
    const head = navigation_target(event, selection.head)
    if (head !== null) {
      event.preventDefault()
      select(event.shiftKey ? selection.anchor : head, head)
      return
    }
    // Recenter before native navigation/deletion reaches either edge of the input slice.
    // A character typed inside the slice needs none: on_input refreshes after the edit.
    sync_selection()
    if (command || [...event.key].length > 1 || selection_outside_input())
      refresh_input(true)
    if (editing_disabled) return
    if (command && !event.altKey && (key === `z` || (!event.metaKey && key === `y`))) {
      event.preventDefault()
      ;(key === `y` || event.shiftKey ? model.redo : model.undo)()
      return
    }
    if (command && !event.altKey && key === `s` && on_save) {
      event.preventDefault()
      void save()
      return
    }
    const [selection_start, selection_end] = ordered(selection_of(area))
    const state: EditorState = { model, selection_start, selection_end }
    if (key === `tab`) {
      event.preventDefault() // a no-op dedent must not move focus
      // A space unit dedents a leading tab or up to tab_size spaces, even when Tab inserts \t
      apply_command(
        event,
        event.shiftKey
          ? dedent_selection(state, ` `.repeat(tab_size))
          : indent_selection(state, indent),
      )
    } else if (key === `/` && command && comment_token)
      apply_command(event, toggle_line_comment(state, comment_token))
    else if (plain && key === `enter`)
      apply_command(event, auto_indent_newline(state, indent))
    else if (plain) apply_command(event, auto_close_pair(state, event.key), `input`)
  }
  export const focus = (): void => textarea?.focus()
  export const undo = (): boolean => model.undo()
  export const redo = (): boolean => model.redo()
</script>

<div
  {...rest}
  aria-busy={(doc_info === null && error_message === null) || saving}
  class={[`code-editor`, rest.class]}
  style:--editor-font-size={`${font_size}px`}
  style:--editor-line-height={`${line_height}px`}
  style:--editor-tab-size={tab_size}>
  <span hidden id={keyboard_help_id}>{msg.keyboard_help}</span>
  <button
    class="search-toggle"
    type="button"
    onclick={() => void open_search()}
    aria-label={msg.find}
    title={`${msg.find} (Ctrl/Cmd+F)`}>
    <Icon icon={TextSearch} />
  </button>
  {#if search_panel}
    <div
      class={[`editor-search`, { 'line-search': search_panel === `line` }]}
      role="search"
      aria-label={search_panel === `find` ? msg.find : msg.go_to_line}
      {@attach (node) => on(node, `keydown`, handle_search_shortcut)}
      {@attach (node) =>
        escape_layer(close_search, { consume: true, while_focused: node })
      }>
      <div>
        {#if search_panel === `find`}
          <input
            type="search"
            aria-label={msg.find}
            placeholder={msg.find}
            bind:this={panel_input}
            value={search_query}
            oninput={(event) => {
              search_query = event.currentTarget.value
              select_nearest_match()
            }}
            onkeydown={on_search_enter((event) => find_next(event.shiftKey ? -1 : 1))} />
          <span role="status">
            {search_matches.length
              ? search_result.truncated
                ? msg.match_position_truncated(
                    selection_past_cap ? null : current_match + 1,
                    search_matches.length,
                  )
                : msg.match_position(current_match + 1, search_matches.length)
              : msg.no_matches}
          </span>
          {#each
            [
              [-1, `↑`, `Shift+Enter / Shift+F3`, msg.previous_match],
              [1, `↓`, `Enter / F3`, msg.next_match],
            ] as const as [direction, arrow, keys, label]
          }
            <button
              type="button"
              aria-label={label}
              title={keys}
              disabled={!search_matches.length}
              onclick={() => find_next(direction)}>
              {arrow}
            </button>
          {/each}
        {:else}
          <input
            type="number"
            min="1"
            max={line_count}
            required
            aria-label={msg.line_number}
            bind:this={panel_input}
            bind:value={target_line}
            onkeydown={on_search_enter(() => go_to_line(target_line))} />
          <button type="button" onclick={() => go_to_line(target_line)}>{msg.go}</button>
        {/if}
        <button
          type="button"
          aria-label={msg.close_search}
          title="Escape"
          onclick={close_search}>
          ×
        </button>
      </div>
      {#if search_panel === `find`}
        <div>
          {#each
            [
              [`case_sensitive`, msg.match_case],
              [`whole_word`, msg.whole_word],
            ] as const as [option, label]
          }
            <label>
              <input
                type="checkbox"
                checked={search_options[option]}
                onchange={(event) => {
                  search_options[option] = event.currentTarget.checked
                  select_nearest_match()
                }} />{label}
            </label>
          {/each}
          {#if !editing_disabled}
            <button
              type="button"
              aria-pressed={show_replace}
              onclick={() => (show_replace = !show_replace)}>
              {msg.replace}
            </button>
          {/if}
          <button
            type="button"
            onclick={() => void open_line_search()}
            aria-label={msg.go_to_line}
            title={`${msg.go_to_line} (Ctrl/Cmd+G)`}>
            <Icon icon={Hash} />
          </button>
        </div>
        {#if show_replace && !editing_disabled}
          <div>
            <input
              type="text"
              aria-label={msg.replacement}
              placeholder={msg.replacement}
              bind:value={replacement}
              onkeydown={on_search_enter(replace_current)} />
            <button
              type="button"
              disabled={!search_matches.length}
              onclick={replace_current}>
              {msg.replace}
            </button>
            <button type="button" disabled={!search_matches.length} onclick={replace_all}>
              {msg.replace_all}
            </button>
          </div>
        {/if}
      {/if}
    </div>
  {/if}
  {#if error_message}
    <div class="editor-error" role="alert">{error_message}</div>
  {/if}
  <div class="editor-body">
    {#if options.line_numbers ?? true}
      <div
        class="gutter"
        aria-hidden="true"
        style:width={`${String(line_count).length + 1}ch`}>
        <div
          class="layer"
          style:height={`${total_height}px`}
          style:transform={`translateY(${-scroll_top}px)`}>
          {#each visible_rows as row (row.line_idx)}
            <div
              class={[`gutter-line`, { active: is_caret_line(row.line_idx) }]}
              style:top={`${row.top}px`}>
              {row.line_idx + 1}
            </div>
          {/each}
        </div>
      </div>
    {/if}
    <div
      class="content"
      bind:this={scrollport}
      onscroll={(event) => (scroll_top = event.currentTarget.scrollTop)}
      bind:clientHeight={viewport_height}
      bind:clientWidth={viewport_width}>
      <div
        class="scroll-space"
        style:pointer-events="none"
        aria-hidden="true"
        style:height={`${total_height}px`}
        style:width={`${overlay_width}px`}></div>
      <pre
        aria-hidden="true"
        class="token-layer layer"
        style:height={`${total_height}px`}
        style:min-width={`${overlay_width}px`}>{#each visible_rows as row (row.line_idx)}<div
            class="line"
            style:top={`${row.top}px`}>{#each row_tokens(row) as token (token.start)}<span
                class={token.css}>{token.text}</span
              >{/each}</div>{/each}</pre>
      <textarea
        aria-describedby={keyboard_help_id}
        data-input-from={input_from}
        style:min-width={`${overlay_width}px`}
        aria-label={aria_label ?? `${model.uri} source`}
        autocapitalize="off"
        autocomplete="off"
        bind:this={textarea}
        {...{ autocorrect: `off` }}
        {@attach (node) =>
          // Escape is fully consumed here, never reaching outer layers such as a host dialog
          escape_layer(
            () => {
              if (search_panel) close_search()
              else tab_moves_focus = true
            },
            { consume: true, while_focused: node },
          )
        }
        onbeforeinput={on_before_input}
        onblur={() => (tab_moves_focus = false)}
        oncompositionend={on_composition_end}
        oncompositionstart={on_composition_start}
        oninput={on_input}
        onkeydown={on_keydown}
        onkeyup={() => {
          // only a native caret move needs syncing; on_input already refreshed typed text
          if (textarea && shows_rendered(textarea)) return
          sync_selection()
          refresh_input(true)
        }}
        onclick={on_pointer_click}
        onpointerdown={on_pointer_down}
        onpointermove={on_pointer_move}
        onpointercancel={stop_pointer_selection}
        onlostpointercapture={stop_pointer_selection}
        onpointerup={() => {
          stop_pointer_selection()
          rendered_selection = null
          preferred_column = null
          sync_selection()
        }}
        onselect={sync_selection}
        readonly={editing_disabled}
        spellcheck="false"
        wrap="off"></textarea>
    </div>
  </div>
</div>

<style>
  .code-editor {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--page-bg, light-dark(#fff, #0d0f14));
    --editor-pad-x: 8px;
  }
  .editor-error {
    flex: 0 0 auto;
    padding: 0.35rem 0.65rem;
    border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent);
    color: var(--error-color, #cf222e);
    background: color-mix(in srgb, var(--error-color, #f85149) 10%, transparent);
    font-size: 0.78rem;
  }
  .search-toggle,
  .editor-search {
    position: absolute;
    inset-inline-end: 0.375rem;
    z-index: 2;
    background: var(--page-bg, light-dark(#fff, #0d0f14));
  }
  .search-toggle {
    top: 0.375rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0.25em;
    font-size: 1rem;
    transition: opacity 0.15s;
  }
  @media (hover: hover) {
    .code-editor:not(:hover, :focus-within) .search-toggle {
      opacity: 0;
      pointer-events: none;
    }
  }
  .editor-search {
    top: 2.375rem;
    box-sizing: border-box;
    width: 22rem;
    max-width: calc(100% - 0.75rem);
    max-height: calc(100% - 2.75rem);
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.3rem 0.5rem;
    border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
    border-radius: 0.3rem;
    box-shadow: 0 2px 8px #0002;
    font-size: 0.8rem;
    button {
      font: inherit;
      padding: 0.1rem 0.35rem;
    }
    &.line-search {
      width: 14rem;
    }
    input:not([type='checkbox']) {
      flex: 1;
      min-width: 5rem;
      width: 9rem;
      font: inherit;
      /* iOS Safari zooms the page when a focused field's font is below 16px */
      @media (pointer: coarse) {
        font-size: 16px;
      }
    }
    label {
      display: inline-flex;
      align-items: center;
      gap: 0.15rem;
    }
    > div {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: inherit;
    }
    label + button {
      margin-inline-start: auto;
    }
  }
  .editor-body {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }
  .gutter {
    position: relative;
    flex: 0 0 auto;
    overflow: hidden;
    border-right: 1px solid color-mix(in srgb, currentColor 10%, transparent);
    color: var(--editor-gutter-color);
    text-align: right;
    user-select: none;
  }
  .gutter-line {
    position: absolute;
    right: 0.5ch;
    height: var(--editor-line-height);
    &.active {
      color: var(--editor-gutter-active-color);
    }
  }
  .content {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    overflow: auto;
    overflow-anchor: none;
  }
  .layer,
  .gutter,
  textarea {
    /* resolved here, not on :root, so --code-font/--font-mono set on any ancestor apply */
    font-family: var(
      --editor-font,
      var(--code-font, var(--font-mono, ui-monospace, Menlo, Consolas, monospace))
    );
    font-size: var(--editor-font-size);
    font-variant-ligatures: none;
    line-height: var(--editor-line-height);
    letter-spacing: normal;
    word-spacing: normal;
    tab-size: var(--editor-tab-size);
    text-indent: 0;
  }
  .token-layer,
  textarea {
    position: absolute;
    inset: 0 auto auto 0;
    box-sizing: border-box;
    width: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    white-space: pre;
    overflow-wrap: normal;
  }
  .line {
    position: absolute;
    left: var(--editor-pad-x);
    height: var(--editor-line-height);
  }
  .token-layer {
    pointer-events: none;
    border-radius: 0;
    background: none;
    :global(.editor-search-match) {
      background: var(--editor-search-bg, #eac54f66);
      &.current {
        outline: 1px solid var(--editor-search-active-color, #ba8300);
      }
    }
  }
  textarea {
    height: 100%;
    padding: 0 var(--editor-pad-x);
    color: transparent;
    caret-color: var(--text-color, light-dark(#24292e, #e6edf3));
    background: transparent;
    outline: none;
    resize: none;
    overflow: hidden;
    &::selection {
      background: var(--editor-selection-bg);
    }
  }
</style>
