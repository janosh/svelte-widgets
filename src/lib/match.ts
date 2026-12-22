import type { CmdBase } from './types.ts'
import {
  DIACRITIC,
  collapse_spaces,
  fold_decomposed,
  fold_case,
  is_plain,
  scan_fuzzy,
  splits_letter,
} from './internal/text-fold.ts'

const NON_ASCII = /\P{ASCII}/u
const NON_PRINTABLE_ASCII = /[^ -~]/
// Text units that fold independently: a letter with its marks, or a lone mark run. NFC
// composes across a non-mark only for Hangul L+V and LV+T jamo and Kirat Rai vowel signs, so
// those sequences stay whole. fold_case is unit-safe: Final_Sigma is its only
// context-sensitive lowercasing, and ς folds to σ anyway.
// oxlint-disable-next-line no-misleading-character-class
const FOLD_CLUSTER =
  /(?:[\u1100-\u1112]\p{M}*[\u1161-\u1175]|[\uAC00-\uD7A3])\p{M}*(?:[\u11A8-\u11C2]\p{M}*)?|[\u{16D63}\u{16D67}-\u{16D69}](?:\p{M}*[\u{16D67}\u{16D68}])*\p{M}*|\P{M}\p{M}*|\p{M}+/gu

// Case- and (unless keep_marks) accent-folded text. Both forms compare composed (NFC), so a
// decomposed mark can neither come from another letter nor let か match the start of が.
const fold = (text: string, keep_marks: boolean): string =>
  keep_marks
    ? fold_case(text).normalize(`NFC`)
    : fold_decomposed(text, false).normalize(`NFC`)

type Term = { term: string; chars: string[]; keep_marks: boolean }
// Like search_text, a term without diacritics ignores them (`cafe` matches `café`) while an
// accented term requires them.
function prepare_term(term: string): Term {
  if (!NON_ASCII.test(term)) {
    const lower = term.toLowerCase()
    return { term: lower, chars: lower.split(``), keep_marks: false }
  }
  const decomposed = fold_case(term).normalize(`NFD`)
  const folded = decomposed.normalize(`NFC`)
  return {
    term: folded,
    chars: Array.from(folded),
    keep_marks: DIACRITIC.test(decomposed),
  }
}
// Table and highlighting call the fuzzy helpers per cell or text node with one query, so the
// last query's preparation is reused
let last_search: { search: string; term: Term } | undefined
function prepared(search: string): Term {
  if (last_search?.search !== search)
    last_search = { search, term: prepare_term(collapse_spaces(search)) }
  return last_search.term
}

// Folds a target like split: false matching does: whitespace runs collapse to one space,
// then case and (unless keep_marks) accents fold. offsets[k] is the source index of folded
// unit k and ends[k] the last source index of its text unit (FOLD_CLUSTER).
function fold_target(
  target: string,
  keep_marks: boolean,
): { folded: string; offsets?: number[]; ends?: number[] } {
  // a space run matches like its first space, so lowercasing alone keeps offsets aligned
  if (!NON_PRINTABLE_ASCII.test(target)) return { folded: target.toLowerCase() }
  const text = collapse_spaces(target)
  // collapsed index -> target index, where collapsing moved any
  const source =
    text.length === target.length
      ? undefined
      : Array.from(target.matchAll(/\s+|\S/g), ({ index }) => index)
  if (!NON_ASCII.test(text)) return { folded: text.toLowerCase(), offsets: source }
  let folded = ``
  const offsets: number[] = []
  const ends: number[] = []
  for (const { 0: unit, index } of text.matchAll(FOLD_CLUSTER)) {
    // shortcut: normalizing is slow, and a lone ASCII char has no marks to fold
    const piece = /^[ -~]$/.test(unit) ? unit.toLowerCase() : fold(unit, keep_marks)
    const last_idx = index + unit.length - 1
    for (let unit_idx = 0; unit_idx < piece.length; unit_idx++) {
      const idx = Math.min(index + unit_idx, last_idx)
      offsets.push(source?.[idx] ?? idx)
      ends.push(source?.[last_idx] ?? last_idx)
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
  const { chars, keep_marks } = prepared(search_text)
  const { folded, offsets, ends } = fold_target(target_text, keep_marks)
  const starts: number[] = []
  if (!scan_fuzzy(chars, folded, 0, starts)) return null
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
export const fuzzy_match = (search_text: string, target_text: string): boolean => {
  const { chars, keep_marks } = prepared(search_text)
  if (!chars.length) return true
  const text = is_plain(target_text)
    ? target_text.toLowerCase()
    : fold(collapse_spaces(target_text), keep_marks)
  return scan_fuzzy(chars, text)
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
  const terms = (split ? query.trim().split(/\s+/) : [collapse_spaces(query)])
    .filter(Boolean)
    .map(prepare_term)
  if (!terms.length) return () => true
  // A hit may not stop before a mark NFC couldn't compose, which belongs to its letter.
  const occurs = ({ term, chars }: Term, text: string): boolean => {
    if (fuzzy) return scan_fuzzy(chars, text)
    for (let idx = text.indexOf(term); idx >= 0; idx = text.indexOf(term, idx + 1))
      if (!splits_letter(text, idx + term.length)) return true
    return false
  }
  return (text) => {
    if (is_plain(text)) {
      const lower = text.toLowerCase()
      return terms.every((term) => occurs(term, lower))
    }
    if (!split) text = collapse_spaces(text)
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
