// Find across DOM node boundaries by matching concatenated text within block elements.
import {
  DIACRITIC,
  DIACRITICS,
  fold_case,
  is_plain,
  scan_fuzzy,
  splits_letter,
} from './internal/text-fold'
import { sync_owned_highlight } from './internal/owned-highlight'
import { evict_oldest, lower_bound } from './utils'

// Block elements define match segments regardless of nested inline markup.
export const DEFAULT_SEGMENT_SELECTOR =
  `p, li, td, th, pre, blockquote, h1, h2, h3, h4, h5, h6, button, label, ` +
  `[role="row"], [role="cell"]`

// No visible text crosses line breaks or replaced elements.
const BREAK_TAGS = new Set(
  `br hr input textarea select img canvas svg video audio iframe`.split(` `),
)
// Inline wrappers do not split otherwise unsegmented text.
const INLINE_TAGS = new Set(
  `a abbr b bdi bdo cite code data del dfn em i ins kbd mark q ruby s samp small span strong sub sup time u var`.split(
    ` `,
  ),
)
// Form controls break the text around them, but their own text is not rendered.
const FORM_CONTROL_TAGS = new Set([`textarea`, `select`])
// Avoid layout-sensitive getComputedStyle checks; cheap hidden content is excluded,
// while hidden="until-found" stays searchable like native find-in-page.
const NON_RENDERED_SELECTOR = `script, style, noscript, [hidden]:not([hidden="until-found" i])`

// Return a NodeFilter constant to accept or reject a text node.
export type TextSearchNodeFilter = (node: Node) => number

export type TextSearchOptions = {
  // Ordered subsequences highlight their shortest greedy span.
  fuzzy?: boolean
  node_filter?: TextSearchNodeFilter
  segment_selector?: string
}

// One hit: its containing block element and range bounds. Bounds describe the DOM at search
// time and do not follow later edits; build a Range (setStart/setEnd) for geometry.
export type TextMatch = { element: Element; range: StaticRangeInit }

type SegmentNode = { node: Text; start: number; end: number }
type TextSegment = { element: Element; nodes: SegmentNode[]; text: string }

const text_segments = (
  root: Element,
  node_filter: TextSearchNodeFilter,
  segment_selector: string,
): TextSegment[] => {
  if (root.closest(`${NON_RENDERED_SELECTOR}, textarea, select`)) return []
  const segments: TextSegment[] = []
  let segment: TextSegment | undefined

  const visit_text = (node: Text, container: Element): void => {
    // Svelte emits empty text anchors; they must not split segments.
    if (!node.data) return
    if (node_filter(node) !== NodeFilter.FILTER_ACCEPT) {
      segment = undefined
      return
    }
    if (segment?.element !== container) {
      segment = { element: container, nodes: [], text: `` }
      segments.push(segment)
    }
    const start = segment.text.length
    segment.text += node.data
    segment.nodes.push({ node, start, end: segment.text.length })
  }
  // container: the element text under parent belongs to, i.e. its enclosing segment element
  // or else its nearest non-inline ancestor, threaded down so text nodes need no closest()
  // climb. Inline wrappers never become containers, so <div>fo<b>o</b></div> stays whole.
  const visit_children = (parent: Element, container: Element, in_segment: boolean) => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node instanceof Text) visit_text(node, container)
      // Source text is invisible, but surrounding rendered text stays continuous.
      else if (node instanceof Element && !node.matches(NON_RENDERED_SELECTOR)) {
        const is_segment = node.matches(segment_selector)
        const is_break = is_segment || BREAK_TAGS.has(node.localName)
        // the innermost segment element wins, as with closest()
        const is_container =
          is_segment || (!in_segment && (is_break || !INLINE_TAGS.has(node.localName)))
        if (is_break) segment = undefined
        if (!FORM_CONTROL_TAGS.has(node.localName))
          visit_children(node, is_container ? node : container, in_segment || is_segment)
        if (is_break) segment = undefined
      }
    }
  }

  visit_children(root, root, root.matches(segment_selector))
  return segments
}

type MatchBounds = { start: number; end: number }

const normalize = (text: string, keep_marks: boolean): string => {
  if (is_plain(text)) return text.toLowerCase()
  const folded = fold_case(text.replaceAll(/\s+/gu, ` `)).normalize(`NFD`)
  return keep_marks ? folded : folded.replaceAll(DIACRITICS, ``)
}

// Text units that normalize independently: an ASCII run (captured: it maps char by char), a
// whitespace run, or a char with its marks
// oxlint-disable-next-line prefer-named-capture-group -- named groups cost an object per match
const CLUSTER = /([!-~]+)(?!\p{M})|\s+|\P{M}\p{M}*|\p{M}+/gu
// What can normalize to fewer UTF-16 units: marks, whitespace runs and astral chars
const SHRINKS = new RegExp(`${DIACRITIC.source}|\\p{M}|\\s\\s|[^\\0-\\uFFFF]`, `u`)
// Source bounds of hits in the normalized source. Hits end on a whole cluster (see
// splits_letter), but one for a query of bare marks may start past its cluster's letter.
const source_offsets = (
  source: string,
  keep_marks: boolean,
  // normalized lengths of [letter, whole cluster], kept across one search: normalizing is slow
  cluster_units: Map<string, [number, number]>,
) => {
  const starts: number[] = []
  const ends: number[] = []
  for (const { 0: cluster, 1: ascii_run, index } of source.matchAll(CLUSTER)) {
    const cluster_end = index + cluster.length
    if (ascii_run) {
      for (let idx = index; idx < cluster_end; idx++) {
        starts.push(idx)
        ends.push(idx + 1)
      }
      continue
    }
    const [letter] = cluster
    let units = cluster_units.get(cluster)
    if (!units) {
      units = [normalize(letter, true).length, normalize(cluster, keep_marks).length]
      cluster_units.set(cluster, units)
    }
    const [letter_units, n_units] = units
    // marks sort canonically, so one composed into the letter (ê) can land past its units
    const marks_start = letter_units > letter.length ? index : index + letter.length
    for (let unit_idx = 0; unit_idx < n_units; unit_idx++) {
      starts.push(unit_idx < letter_units ? index : marks_start)
      ends.push(cluster_end)
    }
  }
  return { starts, ends }
}

// Reuse expensive folds and offsets across keystrokes on short pages. Larger pages
// would evict the entire cache on every pass. Never cache DOM nodes or long blocks.
const FOLD_LIMIT = 512
type FoldedText = {
  text: string
  keep_marks: boolean
  offsets?: ReturnType<typeof source_offsets>
}
const folds = new Map<string, FoldedText>()

// Binary-search cumulative node ends to avoid quadratic scans over tokenized blocks.
const node_reaching = (nodes: SegmentNode[], min_end: number): SegmentNode => {
  const found = nodes[lower_bound(nodes.length, (idx) => nodes[idx].end >= min_end)]
  // offsets come from the segment's own text, so they always land inside it
  if (!found || found.end < min_end) {
    throw new Error(`No text node reaches offset ${min_end} of ${nodes.at(-1)?.end}`)
  }
  return found
}

// start and end are offsets into the segment's concatenated text. Plain bounds: live
// Ranges slow every DOM mutation.
const range_for_match = (
  nodes: SegmentNode[],
  start: number,
  end: number,
): StaticRangeInit => {
  // a match ending exactly on a node boundary stays in that node rather than
  // opening a zero-length tail in the next one
  const start_node = node_reaching(nodes, start + 1)
  const end_node = node_reaching(nodes, end)
  return {
    startContainer: start_node.node,
    startOffset: start - start_node.start,
    endContainer: end_node.node,
    endOffset: end - end_node.start,
  }
}

// Non-overlapping hits. Fuzzy mode finds compact ordered subsequences: the forward pass
// discovers the earliest end, then the backward pass tightens the start.
const match_bounds = (text: string, query: string, fuzzy: boolean): MatchBounds[] => {
  const matches: MatchBounds[] = []
  if (!fuzzy) {
    for (let idx = text.indexOf(query); idx >= 0;) {
      if (splits_letter(text, idx + query.length)) idx = text.indexOf(query, idx + 1)
      else {
        matches.push({ start: idx, end: idx + query.length })
        idx = text.indexOf(query, idx + query.length)
      }
    }
    return matches
  }
  const query_chars = Array.from(query)
  const positions: number[] = []
  let search_from = 0
  while (scan_fuzzy(query_chars, text, search_from, positions)) {
    const end =
      positions[positions.length - 1] + query_chars[query_chars.length - 1].length
    let start = end
    for (let char_idx = query_chars.length - 1; char_idx >= 0; char_idx--) {
      const char = query_chars[char_idx]
      start = text.lastIndexOf(char, start - char.length)
      while (splits_letter(text, start + char.length, query_chars[char_idx + 1]))
        start = text.lastIndexOf(char, start - 1)
    }
    matches.push({ start, end })
    search_from = end
    positions.length = 0
  }
  return matches
}

// every occurrence of query under root, case- and whitespace-insensitively
export const search_text = (
  root: Element,
  query: string,
  options: TextSearchOptions = {},
): TextMatch[] => {
  const {
    fuzzy = false,
    node_filter = () => NodeFilter.FILTER_ACCEPT,
    segment_selector = DEFAULT_SEGMENT_SELECTOR,
  } = options
  const normalized_query = normalize(query, true).trim()
  if (!normalized_query) return []
  // diacritics in the query must match; a query without them ignores them in the text
  const keep_marks = DIACRITIC.test(normalized_query)

  const matches: TextMatch[] = []
  // tables repeat cell texts across many rows
  const hits_by_text = new Map<string, MatchBounds[]>()
  const cluster_units = new Map<string, [number, number]>()
  const segments = text_segments(root, node_filter, segment_selector)
  const find_hits = (text: string): MatchBounds[] => {
    if (is_plain(text)) return match_bounds(text.toLowerCase(), normalized_query, fuzzy)
    const cacheable = segments.length <= FOLD_LIMIT && text.length <= 1024
    let folded = cacheable ? folds.get(text) : undefined
    if (folded?.keep_marks !== keep_marks) {
      folded = { text: normalize(text, keep_marks), keep_marks }
      if (cacheable) {
        evict_oldest(folds, FOLD_LIMIT)
        folds.set(text, folded)
      }
    }
    const hits = match_bounds(folded.text, normalized_query, fuzzy)
    // Without SHRINKS no char can make up for one that grew, so equal length means no shift.
    if (!hits.length || (folded.text.length === text.length && !SHRINKS.test(text)))
      return hits
    folded.offsets ??= source_offsets(text, keep_marks, cluster_units)
    const { starts, ends } = folded.offsets
    return hits.map(({ start, end }) => ({ start: starts[start], end: ends[end - 1] }))
  }
  for (const { element, nodes, text } of segments) {
    let hits = hits_by_text.get(text)
    if (!hits) {
      hits = find_hits(text)
      hits_by_text.set(text, hits)
    }
    for (const { start, end } of hits)
      matches.push({ element, range: range_for_match(nodes, start, end) })
  }
  return matches
}

export type HighlightRangesOptions = { css_class?: string; disabled?: boolean }

// Registers static snapshots of ranges and returns their release; same-name callers share
// the union. Live Ranges passed in are copied and stop tracking edits, so re-register after
// the text changes. Returns undefined where CSS Custom Highlights are unavailable.
export const highlight_ranges = (
  ranges: readonly StaticRangeInit[],
  options: HighlightRangesOptions = {},
): (() => void) | undefined => {
  const { css_class = `text-search-match`, disabled = false } = options
  const registry = globalThis.CSS?.highlights
  if (disabled || !registry || typeof globalThis.Highlight !== `function`)
    return undefined
  const owner = Symbol(css_class)
  sync_owned_highlight(registry, css_class, owner, ranges)
  return () => sync_owned_highlight(registry, css_class, owner)
}

export type TextMutationOptions = {
  debounce_ms?: number
  // ceiling on how long a sustained burst can postpone the callback
  max_wait_ms?: number
}

// Fires debounce_ms after the last trigger but no later than max_wait_ms after the burst's
// first, so a never-pausing stream cannot defer the callback indefinitely.
export const create_burst_debounce = (
  callback: () => void,
  { debounce_ms = 75, max_wait_ms = debounce_ms * 4 }: TextMutationOptions = {},
) => {
  let timeout: ReturnType<typeof setTimeout> | undefined
  let burst_started_at: number | undefined

  // also resets the max-wait window for the next burst
  const cancel = (): void => {
    clearTimeout(timeout)
    timeout = undefined
    burst_started_at = undefined
  }
  const trigger = (): void => {
    const now_ms = Date.now()
    burst_started_at ??= now_ms
    clearTimeout(timeout)
    const remaining_max_wait = Math.max(0, max_wait_ms - (now_ms - burst_started_at))
    timeout = setTimeout(
      () => {
        cancel()
        callback()
      },
      Math.min(debounce_ms, remaining_max_wait),
    )
  }
  return { trigger, cancel }
}

// Call on_mutation after the DOM under root stops changing.
export const observe_text_mutations = (
  root: Node,
  on_mutation: () => void,
  // records whose target this rejects (e.g. a find bar's own status text inside the
  // root) don't count, else updating it after a search would trigger the next one
  { skip, ...options }: TextMutationOptions & { skip?: (target: Node) => boolean } = {},
): (() => void) => {
  const { trigger, cancel } = create_burst_debounce(on_mutation, options)
  const observer = new MutationObserver((records) => {
    if (!skip || records.some(({ target }) => !skip(target))) trigger()
  })
  observer.observe(root, { childList: true, characterData: true, subtree: true })

  return () => {
    observer.disconnect()
    cancel()
  }
}

export type SearchJumpOptions = {
  class_name?: string
  duration_ms?: number
  // runs when the flash ends, whether by timeout or an explicit clear()
  on_clear?: () => void
}

export type SearchJumpStartOptions = {
  scroll_target?: Element | null
  scroll?: false | ScrollIntoViewOptions
}

export type SearchJump = {
  start: (element: Element | null, options?: SearchJumpStartOptions) => void
  clear: () => void
}

// Scroll to a match and mark it temporarily for CSS animation.
export const create_search_jump = (options: SearchJumpOptions = {}): SearchJump => {
  const { class_name = `search-match-jump`, duration_ms = 2000, on_clear } = options
  let marked: Element | null = null
  let timeout: ReturnType<typeof setTimeout> | undefined

  const clear_visual = (): void => {
    clearTimeout(timeout)
    timeout = undefined
    marked?.classList.remove(class_name)
    marked = null
  }
  const clear = (): void => {
    clear_visual()
    on_clear?.()
  }
  const start = (element: Element | null, opts: SearchJumpStartOptions = {}): void => {
    const { scroll_target = element, scroll = { block: `center`, inline: `nearest` } } =
      opts
    clear_visual()
    marked = element
    if (element) {
      // reading layout between removing and re-adding the class restarts the CSS
      // animation when the same element is jumped to twice in a row
      element.classList.remove(class_name)
      element.getBoundingClientRect()
      element.classList.add(class_name)
    }
    if (scroll) scroll_target?.scrollIntoView(scroll)
    timeout = setTimeout(clear, duration_ms)
  }
  return { clear, start }
}
