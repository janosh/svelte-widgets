// Combining diacritical marks (accents, umlauts, cedillas) that plain-letter queries ignore.
// Narrower than \p{M}, which also covers marks that change the letter itself, like Japanese
// dakuten (か vs が) or Indic vowel signs.
export const DIACRITIC =
  // the class lists marks by escape to match a lone mark, so none can merge with a neighbor
  // oxlint-disable-next-line no-misleading-character-class
  /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/u
const DIACRITICS = new RegExp(DIACRITIC.source, `gu`)
// Printable ASCII without space runs: folding it is lowercasing, which keeps every offset
export const is_plain = (text: string) => /^[ -~]*$/.test(text) && !text.includes(`  `)
// Most labels already use single spaces. Only allocate a replacement for other whitespace.
export const collapse_spaces = (text: string) =>
  /[^\S ]|  /.test(text) ? text.replaceAll(/\s+/g, ` `) : text
// Lowercase with final sigma as medial, so a case fold doesn't depend on word position
export const fold_case = (text: string): string => text.toLowerCase().replaceAll(`ς`, `σ`)
export const fold_decomposed = (text: string, keep_marks: boolean): string => {
  const folded = fold_case(text).normalize(`NFD`)
  return keep_marks ? folded : folded.replaceAll(DIACRITICS, ``)
}
const COMBINING_MARK = /\p{M}/u
// True when a hit ending at `after` would stop before a mark that belongs to its last letter
// (か vs が, क vs क़), unless the query's next char is that mark.
export const splits_letter = (text: string, after: number, next_query_char?: string) =>
  (text.codePointAt(after) ?? 0) >= 0x300 && // cheap guard: no mark sits below U+0300
  COMBINING_MARK.test(text.charAt(after)) &&
  text[after] !== next_query_char

// Greedy leftmost subsequence scan from `offset`, returning the end of the last matched char
// or -1, and pushing each matched char's first and last index into hits. Offsets only move
// forward, so it stays linear.
export function scan_fuzzy(
  chars: string[],
  text: string,
  offset = 0,
  hits?: [start: number, last: number][],
): number {
  let next_idx = 0
  for (const char of chars) {
    next_idx++
    let position = text.indexOf(char, offset)
    while (
      position !== -1 &&
      splits_letter(text, position + char.length, chars[next_idx])
    )
      position = text.indexOf(char, position + 1)
    if (position === -1) return -1
    offset = position + char.length
    hits?.push([position, offset - 1])
  }
  return offset
}
