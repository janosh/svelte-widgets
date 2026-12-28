// CSS custom properties a component, stylesheet or module reads and sets, statically: for
// prop docs' per-component CSS variables and the docs site's theming tables. Files READ `--x`
// via `var(--x, fallback)` or `getPropertyValue(`--x`)` and SET it in a stylesheet
// (`--x: value`, a default only on a root rule: top level, outside at-rules, one compound
// selector, else `scoped`) or at runtime (`style:--x={...}`, inline `--x:`,
// `setProperty(`--x`, ...)`).
import { type AST, parseCss } from 'svelte/compiler'
import type { CssVarDoc } from './types.ts'

type CssVarRead = {
  name: string
  // text after the first top-level comma in `var()`, null without one or for JS reads
  fallback: string | null
  // CSS property (or custom property) the read feeds, when statically derivable
  property: string | null
}
type CssVarSet = {
  name: string
  value: string
  kind: `stylesheet` | `scoped` | `runtime`
}
export type FileCssVars = { reads: CssVarRead[]; sets: CssVarSet[] }

// a single compound selector: no combinator, selector list or attribute qualifier
const root_selector_re = /^[^\s,>+~[]+$/u
const collapse = (text: string) =>
  text
    .replaceAll(/\s+/gu, ` `)
    .replaceAll(/\( | \)/gu, (match) => match.trim())
    .replaceAll(`\${`, `{`)
    .trim()

// Index of the first char in `stops` at paren depth 0 from `start`, or of the `)` that
// closes an enclosing paren, or -1 when neither occurs
function scan(text: string, start: number, stops: string): number {
  let depth = 0
  let quote: string | undefined
  for (let idx = start; idx < text.length; idx++) {
    const char = text.charAt(idx)
    // CSS strings may hold `;` `,` `)`, unless `"` itself ends the value (inline style attrs)
    if (quote) {
      if (char === `\\`) idx++
      else if (char === quote) quote = undefined
    } else if ((char === `"` || char === `'`) && !stops.includes(`"`)) quote = char
    else if (char === `(`) depth++
    else if (char === `)` && --depth < 0) return idx
    else if (depth === 0 && stops.includes(char)) return idx
  }
  return -1
}

// The property whose value contains offset `idx` in markup or script: the `prop:` after
// the nearest declaration boundary, else the markup attribute the value sits in on the
// same line. Single-quoted strings and `"` inside values (e.g. `url("…") var(--x)`) aren't
// treated as boundaries correctly; the library has neither outside stylesheets.
function property_at(text: string, idx: number): string | null {
  const before = text.slice(0, idx)
  const boundary = Math.max(
    ...[`;`, `{`, `}`, `\``, `"`].map((ch) => before.lastIndexOf(ch)),
  )
  const declaration = /^\s*-{0,2}[a-z][\w-]*(?=\s*:(?!:))/iu.exec(
    before.slice(boundary + 1),
  )
  if (declaration) return declaration[0].trim()
  const line = before.slice(before.lastIndexOf(`\n`) + 1)
  // `style:prop={...}`, a component's `--prop="..."` or a plain prop like `size="..."`
  return /[\w-]+(?==["{][^=]*$)/u.exec(line)?.[0] ?? null
}

// `var()` reads in `text`, feeding `property` when known (stylesheet declarations), else
// the property found around each read. A name built at runtime reads as its pattern:
// `--${chart}-bg` (script template) and `--{chart}-bg` (markup) both as `--{chart}-bg`.
function find_reads(text: string, property?: string): CssVarRead[] {
  const reads: CssVarRead[] = []
  for (const { index } of text.matchAll(/\bvar\(/gu)) {
    const name_end = scan(text, index + 4, `,`)
    const close_idx = text[name_end] === `,` ? scan(text, name_end + 1, ``) : name_end
    const name = collapse(text.slice(index + 4, name_end))
    if (close_idx < 0 || !/^--[\w{}-]+$/u.test(name)) continue
    const fallback =
      name_end === close_idx ? null : collapse(text.slice(name_end + 1, close_idx))
    reads.push({ name, fallback, property: property ?? property_at(text, index) })
  }
  return reads
}

// Reads and declarations in a stylesheet, parsed by Svelte's CSS parser so strings,
// comments and nesting need no handling here. Declarations are defaults (`stylesheet`) on
// root rules: top level, one compound selector. All others are `scoped`.
function extract_stylesheet(css: string): FileCssVars {
  const result: FileCssVars = { reads: [], sets: [] }
  const walk = (block: AST.CSS.Block | null, kind: CssVarSet[`kind`]): void => {
    for (const node of block?.children ?? []) {
      if (node.type !== `Declaration`) walk(node.block, `scoped`)
      else {
        const { property, value } = node
        result.reads.push(...find_reads(value, property))
        if (property.startsWith(`--`))
          result.sets.push({ name: property, value: collapse(value), kind })
      }
    }
  }
  for (const node of parseCss(css).children) {
    const is_root =
      node.type === `Rule` &&
      root_selector_re.test(css.slice(node.prelude.start, node.prelude.end))
    walk(node.block, is_root ? `stylesheet` : `scoped`)
  }
  return result
}

// Inline `--x: value` declarations in markup `style` attributes and script strings; the
// value runs to the next top-level `;`, `}`, quote or end of line
const find_runtime_declarations = (text: string): CssVarSet[] =>
  [...text.matchAll(/(?<![\w-])--[\w-]+(?=\s*:(?!:))/gu)].map((match) => {
    const start = text.indexOf(`:`, match.index) + 1
    const end = scan(text, start, `;}"\`\n`)
    const value = collapse(text.slice(start, end < 0 ? text.length : end))
    return { name: match[0], value, kind: `runtime` }
  })

export const names = (text: string, re: RegExp) =>
  [...text.matchAll(re)].map(([name]) => name)
const runtime_set = (name: string): CssVarSet => ({ name, value: ``, kind: `runtime` })

// Reads and sets in one `.svelte`, `.css` or `.ts` source. Svelte `<style>` blocks
// extract like `.css` files, the rest (markup and script) like `.ts` files.
export function extract_css_vars(source: string, filename: string): FileCssVars {
  if (filename.endsWith(`.css`)) return extract_stylesheet(source)
  const styles: FileCssVars[] = []
  const code = filename.endsWith(`.svelte`)
    ? source
        .replaceAll(/<!--[\s\S]*?-->/gu, `\n`)
        .replaceAll(/<style[^>]*>(?<css>[\s\S]*?)<\/style>/gu, (_match, css: string) => {
          styles.push(extract_stylesheet(css))
          return ``
        })
    : source
  const js_reads = names(code, /(?<=getPropertyValue\(\s*[`'"])--[\w-]+(?=[`'"])/gu)
  return {
    reads: [
      ...styles.flatMap(({ reads }) => reads),
      ...find_reads(code),
      ...js_reads.map((name) => ({ name, fallback: null, property: null })),
    ],
    sets: [
      ...styles.flatMap(({ sets }) => sets),
      ...find_runtime_declarations(code),
      // `setProperty(`--x`, ...)` in script, `style:--x={...}` on elements and
      // `--x="..."` passed to child components
      ...names(code, /(?<=setProperty\(\s*[`'"])--[\w-]+(?=[`'"])/gu).map(runtime_set),
      ...names(code, /(?<=style:|\s)--[\w-]+(?==)/gu).map(runtime_set),
    ],
  }
}

// Shared design tokens: custom properties a stylesheet (an app's theme) declares on rules
// for `:root` or `:host` (`:root[data-theme=dark]`, `:host(.x)`), at-rules included
export const root_css_vars = (css: string): Set<string> => {
  const tokens = new Set<string>()
  const walk = (
    nodes: readonly AST.CSS.Block['children'][number][],
    root: boolean,
  ): void => {
    for (const node of nodes) {
      if (node.type === `Declaration`) {
        if (root && node.property.startsWith(`--`)) tokens.add(node.property)
      } else if (node.type === `Atrule`) walk(node.block?.children ?? [], root)
      else {
        const selectors = css.slice(node.prelude.start, node.prelude.end).split(`,`)
        const on_root = selectors.some((selector) =>
          /^:(?:root|host)(?![\w-])[^\s>+~]*$/u.test(selector.trim()),
        )
        walk(node.block.children, on_root)
      }
    }
  }
  walk(parseCss(css).children, false)
  return tokens
}

// A component's public CSS variables: those its <style> and markup read (script strings
// may feed anything, so they're skipped), minus `shared` tokens and those it sets at runtime
// (`style:--x`, inline `--x:`, `setProperty`), each with every distinct default: the value
// a root rule declares, then the fallbacks it's read with. Variables a scoped rule sets
// (a media query, a state) stay public: they apply only there. Names built at runtime
// list as patterns (`--{chart}-bg`).
export const component_css_vars = (
  source: string,
  file: string,
  shared: ReadonlySet<string>,
): CssVarDoc[] => {
  const { sets } = extract_css_vars(source, file)
  const own = new Set(sets.flatMap(({ name, kind }) => (kind === `runtime` ? name : [])))
  const template = source.replaceAll(/<script\b[\s\S]*?<\/script>/gu, ``)
  const { reads } = extract_css_vars(template, file)
  const read = new Set(reads.map(({ name }) => name))
  const declared = sets.flatMap(({ name, value, kind }) =>
    kind === `stylesheet` && read.has(name) ? { name, fallback: value } : [],
  )
  const defaults = new Map<string, Set<string>>()
  for (const { name, fallback } of [...declared, ...reads]) {
    if (shared.has(name) || own.has(name)) continue
    const values = defaults.get(name) ?? new Set<string>()
    defaults.set(name, values)
    if (fallback !== null) values.add(fallback)
  }
  return [...defaults]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([name, values]) => ({ name, defaults: [...values] }))
}
