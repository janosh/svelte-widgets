import { expect, test } from 'vite-plus/test'
import { create_term_matcher, fuzzy_match, fuzzy_match_indices } from '#lib/match.ts'

const nfd = (text: string) => text.normalize(`NFD`)

// Highlights cover whole matched graphemes, in source UTF-16 offsets; the boolean matchers
// agree with them row by row
test.each([
  [`mul`, `Müller`, [0, 1, 2]],
  [`mul`, nfd(`Müller`), [0, 1, 2, 3]], // the decomposed mark joins its letter
  [`cafe`, `Café`, [0, 1, 2, 3]],
  [`cafe`, nfd(`café`), [0, 1, 2, 3, 4]],
  [`café`, `cafe`, null], // an accented query requires the accent
  [`ñ`, `niño`, [2]],
  [`é`, `eé`, [1]],
  [`ö`, `koö`, [2]],
  [`é`, `eá`, null],
  [`é`, `ex́`, null], // the mark belongs to x, not e
  [`é`, `ex́ é`, [4]],
  [`か`, `が`, null], // dakuten changes the letter
  [`क`, `क़`, null], // precomposed nukta, which NFC keeps decomposed
  [`क`, `क़`, null],
  [`ড`, `ড়`, null],
  [`क`, `क़क`, [2]],
  [`o`, `Ö😀`, [0]],
  [`σ`, `ς`, [0]],
  [`한`, nfd(`한`), [0, 1, 2]], // conjoining jamo compose across non-marks
  [`\u{16D69}`, `\u{16D63}\u{16D67}`, [0, 1, 2, 3]], // so do Kirat Rai vowel signs
  [`\u{16D6A}`, `\u{16D69}\u{16D67}`, [0, 1, 2, 3]], // a composed sign composes further
  [`\u{16D6A}`, `\u{16D63}\u{16D68}`, [0, 1, 2, 3]],
  [`a b`, `a  b`, [0, 1, 3]], // target runs collapse, indices stay source offsets
])(`fuzzy_match_indices(%j, %j) -> %j`, (query, target, expected) => {
  expect(fuzzy_match_indices(query, target)).toEqual(expected)
  expect(create_term_matcher(query, { fuzzy: true, split: false })(target)).toBe(
    expected !== null,
  )
  expect(fuzzy_match(query, target)).toBe(expected !== null)
})

// mulberry32: a fixed seed keeps the differential reproducible
const make_random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) % 2 ** 32
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  value ^= value + Math.imul(value ^ (value >>> 7), 61 | value)
  return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32
}
const pieces = [
  ...Array.from(`abceinouxAEIOéèüöñçÅकかがİςΣσ😀😁한`),
  // decomposed letters and nukta, lone marks, jamo, Kirat Rai vowel signs, whitespace
  `e\u0301`,
  `u\u0308`,
  `a\u030A`,
  `\u0915\u093C`,
  `\u0958`,
  `\u0301`,
  `\u0308`,
  `\u093C`,
  `\u3099`,
  nfd(`한`),
  `\u1112`,
  `\u1161`,
  `\u11AB`,
  `\u1161\u1112`,
  `\u11AB\u1112\u1161`,
  `\u{16D63}`,
  `\u{16D67}`,
  `\u{16D68}`,
  `\u{16D69}`,
  `\u{16D6A}`,
  ` `,
  `  `,
  `\t`,
  `\u00A0`,
  `\n `,
]

test(`fuzzy matchers agree on seeded random pairs`, () => {
  const random = make_random(1234)
  const pick = (max_len: number) =>
    Array.from(
      { length: Math.floor(random() * (max_len + 1)) },
      () => pieces[Math.floor(random() * pieces.length)],
    ).join(``)
  const mismatches: [string, string][] = []
  for (let pair_idx = 0; pair_idx < 20_000; pair_idx++) {
    const [query, target] = [pick(4), pick(10)]
    const by_matcher = create_term_matcher(query, { fuzzy: true, split: false })(target)
    const by_indices = fuzzy_match_indices(query, target) !== null
    if (by_matcher !== by_indices || fuzzy_match(query, target) !== by_matcher)
      mismatches.push([query, target])
  }
  expect(mismatches).toEqual([])
})
