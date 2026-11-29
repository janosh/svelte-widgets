import {
  Lexer,
  Tokenizer,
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
    if (!match?.groups) return undefined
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
  tokenizer(src) {
    const raw = Lexer.rules.block.gfm.code.exec(src)?.[0]
    if (!raw) return undefined
    const body = raw.replaceAll(/^(?: {1,4}|\t)/gmu, ``)
    // as top-level blocks: inside a list item one follows a blank line, so the item is loose
    // and its text is paragraphs. blockTokens resets state.top on return; restore the caller's.
    const { state } = this.lexer
    const { top } = state
    state.top = true
    const tokens = this.lexer.blockTokens(body, [])
    state.top = top
    return { type: `indented`, raw, tokens }
  },
  renderer(token) {
    return this.parser.parse(token.tokens ?? [])
  },
}
