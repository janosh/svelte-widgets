// Combining diacritical marks (accents, umlauts, cedillas) that plain-letter queries ignore.
// Narrower than \p{M}, which also covers marks that change the letter itself, like Japanese
// dakuten (か vs が) or Indic vowel signs.
export const DIACRITIC =
  // the class lists marks by escape to match a lone mark, so none can merge with a neighbor
  // oxlint-disable-next-line no-misleading-character-class
  /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/u
export const DIACRITICS = new RegExp(DIACRITIC.source, `gu`)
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
  COMBINING_MARK.test(text[after]) &&
  text[after] !== next_query_char

// Greedy leftmost subsequence scan from `offset`, pushing each matched char's start into
// positions. Offsets only move forward, so it stays linear.
export function scan_fuzzy(
  chars: string[],
  text: string,
  offset = 0,
  positions?: number[],
): boolean {
  for (let char_idx = 0; char_idx < chars.length; char_idx++) {
    const char = chars[char_idx]
    let position = text.indexOf(char, offset)
    while (
      position !== -1 &&
      splits_letter(text, position + char.length, chars[char_idx + 1])
    )
      position = text.indexOf(char, position + 1)
    if (position === -1) return false
    positions?.push(position)
    offset = position + char.length
  }
  return true
}
