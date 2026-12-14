import type { CmdBase } from './types'
import { DIACRITIC, DIACRITICS, splits_letter } from './internal/diacritics'

// replaceAll rebuilds the whole string, so skip it when there is nothing to normalize
const HAS_COLLAPSIBLE_WHITESPACE = /\s\s|[^\S ]/u
const WHITESPACE = /\s/
const NON_ASCII = /\P{ASCII}/u
const NON_PRINTABLE_ASCII = /[^ -~]/
// Text units that fold independently: a letter with its marks, or a lone mark run. NFC
// composes across a non-mark only for Hangul L+V and LV+T jamo and Kirat Rai vowel signs, so
// those sequences stay whole. fold_case is unit-safe: Final_Sigma is its only
// context-sensitive lowercasing, and ς folds to σ anyway.
// oxlint-disable-next-line no-misleading-character-class
const FOLD_CLUSTER =
  /(?:[\u1100-\u1112]\p{M}*[\u1161-\u1175]|[\uAC00-\uD7A3])\p{M}*(?:[\u11A8-\u11C2]\p{M}*)?|[\u{16D63}\u{16D67}-\u{16D69}](?:\p{M}*[\u{16D67}\u{16D68}])*\p{M}*|\P{M}\p{M}*|\p{M}+/gu

// lowercase with final sigma as medial
const fold_case = (text: string): string => text.toLowerCase().replaceAll(`ς`, `σ`)
// Case- and (unless keep_marks) accent-folded text. Both forms compare composed (NFC), so a
// decomposed mark can neither come from another letter nor let か match the start of が.
const fold = (text: string, keep_marks: boolean): string =>
  keep_marks
    ? fold_case(text).normalize(`NFC`)
    : fold_case(text).normalize(`NFD`).replace(DIACRITICS, ``).normalize(`NFC`)

type Term = { term: string; chars: string[]; keep_marks: boolean }
// Like search_text, a term without diacritics ignores them (`cafe` matches `café`) while an
// accented term requires them.
function prepare_term(term: string): Term {
  if (!NON_ASCII.test(term)) {
    const lower = term.toLowerCase()
    return { term: lower, chars: lower.split(``), keep_marks: false }
  }
  const keep_marks = DIACRITIC.test(fold_case(term).normalize(`NFD`))
  const folded = fold(term, keep_marks)
  return { term: folded, chars: Array.from(folded), keep_marks }
}
// Table and highlighting call the fuzzy helpers per cell or text node with one query, so the
// last query's term is reused
let last_search: { search: string; term: Term } | undefined
function prepare_search(search: string): Term {
  if (last_search?.search !== search)
    last_search = { search, term: prepare_term(search.replaceAll(/\s+/g, ` `)) }
  return last_search.term
}
// splits_letter behind a cheap guard: no combining mark sits below U+0300
const splits = (text: string, after: number, next_query_char?: string) =>
  (text.codePointAt(after) ?? 0) >= 0x300 && splits_letter(text, after, next_query_char)

// Greedy leftmost subsequence scan over folded text; offsets only move forward, so it stays
// linear. A hit may not stop before a mark NFC couldn't compose, which belongs to its letter
// (क vs क़). Pushes each matched char's start into positions when given.
function scan_fuzzy(chars: string[], text: string, positions?: number[]): boolean {
  let offset = 0
  for (let char_idx = 0; char_idx < chars.length; char_idx++) {
    const char = chars[char_idx]
    let position = text.indexOf(char, offset)
    while (position !== -1 && splits(text, position + char.length, chars[char_idx + 1]))
      position = text.indexOf(char, position + 1)
    if (position === -1) return false
    positions?.push(position)
    offset = position + char.length
  }
  return true
}

// Folds a target like split: false matching does: whitespace runs collapse to one space,
// then case and (unless keep_marks) accents fold. With track, offsets[k] is the source index
// of folded unit k and ends[k] the last source index of its text unit (FOLD_CLUSTER).
function fold_target(
  target: string,
  keep_marks: boolean,
  track = false,
): { folded: string; offsets?: number[]; ends?: number[] } {
  // Printable ASCII has no marks, so a space run matches like its first space: lowercasing
  // alone keeps offsets aligned and skips the collapse (Table folds every cell per query)
  if (!NON_PRINTABLE_ASCII.test(target)) return { folded: target.toLowerCase() }
  let text = target
  let source: number[] | undefined // collapsed index -> target index
  if (HAS_COLLAPSIBLE_WHITESPACE.test(target)) {
    if (!track) text = target.replaceAll(/\s+/g, ` `)
    else {
      text = ``
      source = []
      for (let idx = 0; idx < target.length; idx++) {
        const is_space = WHITESPACE.test(target[idx])
        if (is_space && idx > 0 && WHITESPACE.test(target[idx - 1])) continue
        text += is_space ? ` ` : target[idx]
        source.push(idx)
      }
    }
  }
  if (!NON_ASCII.test(text)) return { folded: text.toLowerCase(), offsets: source }
  if (!track) return { folded: fold(text, keep_marks) }
  let folded = ``
  const offsets: number[] = []
  const ends: number[] = []
  const to_source = (idx: number) => source?.[idx] ?? idx
  for (const { 0: unit, index } of text.matchAll(FOLD_CLUSTER)) {
    // a lone ASCII char has no marks to fold
    const piece =
      unit.length === 1 && (unit.codePointAt(0) ?? 128) < 128
        ? unit.toLowerCase()
        : fold(unit, keep_marks)
    const end = to_source(index + unit.length - 1)
    for (let unit_idx = 0; unit_idx < piece.length; unit_idx++) {
      offsets.push(to_source(index + Math.min(unit_idx, unit.length - 1)))
      ends.push(end)
    }
    folded += piece
  }
  return { folded, offsets, ends }
}

// Source indices of the graphemes search_text fuzzy-matches in target_text, in order, or
// null. Matching is that of create_term_matcher with fuzzy and split: false: case- and
// accent-insensitive subsequence on whitespace-collapsed text. Each matched code point
// yields one index per source UTF-16 unit it covers, and a decomposed mark folded into the match (U+0308
// after a matched `u`) adds its own. An empty search matches with no indices.
export function fuzzy_match_indices(
  search_text: string,
  target_text: string,
): number[] | null {
  const { chars, keep_marks } = prepare_search(search_text)
  const { folded, offsets, ends } = fold_target(target_text, keep_marks, true)
  if (!chars.length) return []
  const starts: number[] = []
  if (!scan_fuzzy(chars, folded, starts)) return null
  const indices: number[] = []
  for (const [char_idx, start] of starts.entries()) {
    const last = start + chars[char_idx].length - 1
    for (let idx = start; idx <= last; idx++) {
      const source = offsets?.[idx] ?? idx
      // units a case expansion grew from one source unit (İ -> i + U+0307) share its index
      if (source !== indices.at(-1)) indices.push(source)
    }
    // a match ending its text unit takes the unit's remaining source units too
    if (offsets && ends && ends[last] !== ends[last + 1])
      for (let idx = offsets[last] + 1; idx <= ends[last]; idx++) indices.push(idx)
  }
  return indices
}

// True if search is a fuzzy subsequence of target, e.g. "tageoo" matches "tasks/geo-opt",
// ignoring case and, for an unaccented search, accents (`cafe` matches `Café`), with
// whitespace runs collapsed: the boolean twin of fuzzy_match_indices, without offsets.
export function fuzzy_match(search_text: string, target_text: string): boolean {
  const { chars, keep_marks } = prepare_search(search_text)
  const { folded } = fold_target(target_text, keep_marks)
  return !chars.length || scan_fuzzy(chars, folded)
}

export const format_cmd_metadata = (metadata: CmdBase[`metadata`]): string =>
  Array.isArray(metadata) ? metadata.join(` · `) : (metadata ?? ``)

// Splits query into whitespace terms once; the returned predicate is true when every term
// occurs in text (as an ordered subsequence with fuzzy), ignoring case. Like search_text, a
// term without diacritics ignores them (`cafe` matches `café`) while an accented term
// requires them. A blank query matches everything. `split: false` keeps the query as one
// term, collapsing whitespace runs in query and text to single spaces (MultiSelect options).
export function create_term_matcher(
  query: string,
  { fuzzy = false, split = true }: { fuzzy?: boolean; split?: boolean } = {},
): (text: string) => boolean {
  const terms = (split ? query.trim().split(/\s+/) : [query.replaceAll(/\s+/g, ` `)])
    .filter(Boolean)
    .map(prepare_term)
  if (!terms.length) return () => true
  // A hit may not stop before a mark NFC couldn't compose, which belongs to its letter.
  const occurs = ({ term, chars }: Term, text: string): boolean => {
    if (fuzzy) return scan_fuzzy(chars, text)
    for (let idx = text.indexOf(term); idx >= 0; idx = text.indexOf(term, idx + 1))
      if (!splits(text, idx + term.length)) return true
    return false
  }
  return (text) => {
    if (!split && HAS_COLLAPSIBLE_WHITESPACE.test(text))
      text = text.replaceAll(/\s+/g, ` `)
    // ASCII has no combining marks to split, even in a fuzzy match.
    if (!NON_ASCII.test(text)) {
      const lower = text.toLowerCase()
      return terms.every((term) => occurs(term, lower))
    }
    let marked: string | undefined
    let plain: string | undefined
    return terms.every((term) =>
      occurs(
        term,
        term.keep_marks ? (marked ??= fold(text, true)) : (plain ??= fold(text, false)),
      ),
    )
  }
}

// Prepare query terms once for a batch; action fields remain live between calls.
export function create_cmd_action_filter(
  search: string,
  fuzzy = true,
): (action: CmdBase) => boolean {
  if (!search.trim()) return () => true
  const matches = create_term_matcher(search, { fuzzy })
  return (action) =>
    matches(
      [
        action.label,
        action.description,
        action.badge,
        action.group,
        action.shortcut,
        action.keywords?.join(` `),
        format_cmd_metadata(action.metadata),
      ]
        .filter(Boolean)
        .join(` `),
    )
}
