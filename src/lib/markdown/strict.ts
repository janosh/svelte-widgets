import {
  Lexer,
  Tokenizer,
  type Token,
  type TokenizerAndRendererExtension,
  type TokenizerObject,
  type Tokens,
} from 'marked'

// Redundant and invisible CommonMark syntax removed (as in mdsvex's PFM), each construct
// keeping one explicit form: no setext headings (`===` reads as text, `---` after text as a
// thematic break), indentation means nothing (fences are the only code blocks), no
// trailing-space hard breaks (use `\`), no lazy quote lines, and closing `#`s stay heading
// text.

// a quote is only its run of `>` lines: the first line without one ends it
const quote_run = /^(?: {0,3}>[^\n]*(?:\n|$))+/u
// A fence opens with 3+ backticks or tildes and closes on a run of the same character at
// least as long, with only whitespace after it
const fence_open = /^ {0,3}(?<run>`{3,}|~{3,})/u
export const opens_fence = (line: string): string | undefined =>
  fence_open.exec(line)?.groups?.run
export const closes_fence = (run: string, line: string): boolean =>
  new RegExp(`^ {0,3}${run[0]}{${run.length},}[ \\t]*$`, `u`).test(line)

// Token lists the indented extension fills where its own list was top-level, so alerts (which
// GitHub renders only at the top level) still count them as top-level
export const top_level_lists = new WeakSet<Token[]>()

const heading_pattern = /^ {0,3}(?<hashes>#{1,6})(?=[ \t\n]|$)(?<text>[^\n]*)(?:\n+|$)/u

export const strict_tokenizer = {
  lheading: () => undefined,
  br(this: Tokenizer, src: string) {
    return /^ {2,}\n/u.test(src) ? undefined : Tokenizer.prototype.br.call(this, src)
  },
  blockquote(this: Tokenizer, src: string): Tokens.Blockquote | undefined {
    return Tokenizer.prototype.blockquote.call(this, quote_run.exec(src)?.[0] ?? ``)
  },
  heading(this: Tokenizer, src: string): Tokens.Heading | undefined {
    const match = heading_pattern.exec(src)
    if (!match?.groups?.hashes || match.groups.text === undefined) return undefined
    const text = match.groups.text.trim()
    return {
      type: `heading`,
      // marked leaves following blank lines to a space token, which list looseness reads
      raw: match[0].replace(/\n+$/u, ``),
      depth: match.groups.hashes.length,
      text,
      tokens: this.lexer.inline(text),
    }
  },
} satisfies TokenizerObject

// Where CommonMark sees indented code, read the dedented lines as ordinary blocks, so an
// indented fence, heading, list or HTML block means what it would unindented
export const indented_extension: TokenizerAndRendererExtension = {
  name: `indented`,
  level: `block`,
  tokenizer(src, parent) {
    let raw = Lexer.rules.block.gfm.code.exec(src)?.[0]
    if (!raw) return undefined
    // an indented fence runs to its close (or the end of input) even through unindented
    // lines, scanned line by line so only the fence's own lines are read
    const run = opens_fence(raw.replace(/^(?: {1,4}|\t)/u, ``))
    if (run) {
      let end = src.indexOf(`\n`)
      while (end !== -1) {
        const next = src.indexOf(`\n`, end + 1)
        const line = src.slice(end + 1, next === -1 ? undefined : next)
        end = next
        if (closes_fence(run, line.replace(/^(?: {1,4}|\t)/u, ``))) break
      }
      raw = end === -1 ? src : src.slice(0, end + 1)
    }
    const body = raw.replaceAll(/^(?: {1,4}|\t)/gmu, ``)
    // as top-level blocks: inside a list item one follows a blank line, so the item is loose
    // and its text is paragraphs. blockTokens resets state.top on return; restore the caller's.
    const { state } = this.lexer
    const { top } = state
    state.top = true
    const tokens: Token[] = []
    if (parent === this.lexer.tokens || top_level_lists.has(parent))
      top_level_lists.add(tokens)
    this.lexer.blockTokens(body, tokens)
    state.top = top
    return { type: `indented`, raw, tokens }
  },
  renderer(token) {
    return this.parser.parse(token.tokens ?? [])
  },
}
