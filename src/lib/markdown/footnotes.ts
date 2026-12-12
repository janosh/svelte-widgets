import type { Token, TokenizerAndRendererExtension } from 'marked'
import { fragment_href } from '../heading-anchors.ts'
import { escape_attribute } from '../highlight/hast.ts'
import {
  child_tokens,
  walk_tokens,
  type ContentManifestDraft,
  type TokenSource,
} from './content.ts'
import { DiagnosticError } from './diagnostics.ts'
import { closes_fence, opens_fence } from './strict.ts'

// GitHub footnotes: `[^label]` references a `[^label]: text` definition anywhere, numbered by
// first reference and rendered with back-links in a closing <section data-footnotes>, markup
// and ids as on GitHub (minus user-content-). Unreferenced definitions drop, undefined
// references stay text.

type Definition = {
  type: `footnote_definition`
  raw: string
  label: string
  tokens: Token[]
}
type Reference = {
  type: `footnote_ref`
  raw: string
  label: string
  // set by resolve: the footnote's number, which reference to it this is (1, 2, …) and a
  // document-unique id
  number: number
  occurrence: number
  id: string
}

const definition_start = /^ {0,3}\[\^(?<label>[^\]\s]+)\]:[ \t]*/u
const reference_pattern = /^\[\^(?<label>[^\]\s]+)\]/u
const indented = /^(?: {4}|\t)/u
// a thematic break repeats one marker: `***`, `- - -`, never a mix like `*_*`
const thematic_break = String.raw`(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$`
// blocks the next unindented line can't continue lazily: headings, breaks and quotes (which
// strict Markdown ends at their first line without a `>`)
const no_lazy_block = new RegExp(
  String.raw`^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|${thematic_break})`,
  `u`,
)
const paragraph_text = (line: string) => line.trim() !== `` && !no_lazy_block.test(line)
// Lines that end a lazy paragraph continuation: any block start (incl. math and directive
// fences, Svelte block tags) rather than paragraph text
const block_start = new RegExp(
  String.raw`^ {0,3}(?:\[\^[^\]\s]+\]:|#{1,6}(?:[ \t]|$)|>|[*+-][ \t]|\d{1,9}[.)][ \t]|\x60{3}|~~~|\$\$|:::|<|\||\{[#:/@]|${thematic_break})`,
  `u`,
)
// GitHub matches labels case-insensitively
const normalize = (label: string): string => label.toLowerCase()
// A hidden label names the section and describes every reference ("Footnotes 1") like GitHub's
// sr-only heading, without a heading that tables of contents or heading anchors would pick up
const label_id = `footnote-label`
const label_html = `<span id="${label_id}" hidden>Footnotes</span>`
const base_ref_id = (label: string, occurrence: number): string =>
  occurrence === 1 ? `fnref-${label}` : `fnref-${label}-${occurrence}`

// A definition's lines from src: the rest of its first line, lines indented 4+ spaces (blank
// lines too when one follows) and lazy lines continuing a paragraph. Returns raw and the
// dedented body.
function definition_extent(src: string, head: string): { raw: string; body: string } {
  // Read only this definition. Splitting the remaining document for each is quadratic.
  const line_end = (start: number) => {
    const end = src.indexOf(`\n`, start)
    return end === -1 ? src.length : end
  }
  let consumed = line_end(head.length)
  const first = src.slice(head.length, consumed)
  const body = [first]
  let open_fence = opens_fence(first)
  let in_paragraph = !open_fence && paragraph_text(first)
  let blanks = 0
  for (let start = consumed + 1; start < src.length;) {
    const end = line_end(start)
    const line = src.slice(start, end)
    start = end + 1
    if (!line.trim()) {
      blanks++
      in_paragraph = false
      continue
    }
    if (indented.test(line)) {
      for (; blanks > 0; blanks--) body.push(``)
      const dedented = line.replace(indented, ``)
      body.push(dedented)
      if (open_fence) {
        if (closes_fence(open_fence, dedented)) open_fence = undefined
        in_paragraph = false
      } else {
        open_fence = opens_fence(dedented)
        in_paragraph = !open_fence && paragraph_text(dedented)
      }
    } else if (in_paragraph && !block_start.test(line)) body.push(line)
    else break
    consumed = end
  }
  return {
    raw: src.slice(0, consumed + (src[consumed] === `\n` ? 1 : 0)),
    body: body.join(`\n`),
  }
}

export function create_footnotes() {
  // defined labels, for inline lexing (which runs after block lexing)
  const labels = new Set<string>()
  // filled by resolve from the final token tree: re-lexed passes leave stale tokens
  const definitions = new Map<string, Definition>()
  // labels by first reference, and every reference to each
  const references = new Map<string, Reference[]>()
  // definitions inside a Svelte block that hold Svelte markup: it would render outside the
  // block's scope, in the closing section
  const out_of_scope: Definition[] = []

  const extensions: TokenizerAndRendererExtension[] = [
    {
      name: `footnote_definition`,
      level: `block`,
      // a definition interrupts a paragraph, as on GitHub
      start: (src) => {
        const match = /(?:^|\n)(?= {0,3}\[\^[^\]\s]+\]:)/u.exec(src)
        return match ? match.index + match[0].length : undefined
      },
      tokenizer(src) {
        const head = definition_start.exec(src)
        if (!head?.groups) return undefined
        const { raw, body } = definition_extent(src, head[0])
        const label = normalize(head.groups.label)
        labels.add(label)
        // lex the body as its own top-level document so paragraphs stay paragraphs inside
        // list items; blockTokens resets state.top on return, so restore the caller's
        const { state } = this.lexer
        const { top } = state
        state.top = true
        const tokens = this.lexer.blockTokens(body, [])
        state.top = top
        return { type: `footnote_definition`, raw, label, tokens } satisfies Definition
      },
      // definitions render in the closing section, not in place
      renderer: () => ``,
    },
    {
      name: `footnote_ref`,
      level: `inline`,
      start: (src) => src.indexOf(`[^`),
      tokenizer(src) {
        if (this.lexer.state.inLink) return undefined
        const match = reference_pattern.exec(src)
        const label = match?.groups && normalize(match.groups.label)
        if (!match || !label || !labels.has(label)) return undefined
        return {
          type: `footnote_ref`,
          raw: match[0],
          label,
          number: 0,
          occurrence: 0,
          id: ``,
        } satisfies Reference
      },
      renderer(token) {
        const { label, number, id } = token as Reference
        return `<sup><a href="${escape_attribute(fragment_href(`fn-${label}`))}" id="${escape_attribute(fragment_href(id).slice(1))}" data-footnote-ref aria-describedby="${label_id}">${number}</a></sup>`
      },
    },
  ]

  // Collect definitions (first per label wins, as on GitHub) and number references in document
  // order, then those in footnote bodies, so a footnote cited only by another follows it.
  // Definitions that won't render lose their children, keeping them out of the manifest.
  function resolve(tokens: Token[]): void {
    const all_definitions: Definition[] = []
    const svelte_markup = (token: Token) => token.type.startsWith(`svelte_`)
    let block_depth = 0 // open Svelte blocks ({#if}, {#each}, …) in document order
    walk_tokens(tokens, (token) => {
      // one tag per token: only its leading `{#…}` or `{/…}` counts, not braces inside an
      // expression's strings or a script
      if (svelte_markup(token)) {
        const tag = token.raw.trimStart()
        block_depth += tag.startsWith(`{#`) ? 1 : tag.startsWith(`{/`) ? -1 : 0
      }
      if (token.type !== `footnote_definition`) return
      const definition = token as unknown as Definition
      all_definitions.push(definition)
      if (!definitions.has(definition.label))
        definitions.set(definition.label, definition)
      let has_markup = false
      walk_tokens(definition.tokens, (child) => {
        has_markup ||= svelte_markup(child)
      })
      if (block_depth > 0 && has_markup) out_of_scope.push(definition)
    })
    const visit = (list: readonly Token[]) => {
      for (const token of list) {
        if (token.type === `footnote_definition`) continue
        if (token.type === `footnote_ref`) {
          const reference = token as unknown as Reference
          const refs = references.get(reference.label) ?? []
          if (!refs.length) references.set(reference.label, refs)
          reference.number = refs[0]?.number ?? references.size
          reference.occurrence = refs.push(reference)
        }
        visit(child_tokens(token))
      }
    }
    visit(tokens)
    // Map iteration visits new labels discovered in definition bodies too.
    for (const label of references.keys()) visit(definitions.get(label)?.tokens ?? [])
    // unique ids in label order: `[^a]`'s second reference and `[^a-2]`'s first would both
    // be fnref-a-2
    const used_ids = new Set<string>()
    for (const [label, refs] of references)
      for (const reference of refs) {
        const base = base_ref_id(label, reference.occurrence)
        let id = base
        for (let suffix = 1; used_ids.has(id); suffix++) id = `${base}-${suffix}`
        used_ids.add(id)
        reference.id = id
      }
    const renders = (token: Token) =>
      definitions.get((token as unknown as Definition).label) === token &&
      references.has((token as unknown as Definition).label)
    // a rendered definition nested in a dropped one is kept whole, its own nested ones with it
    const kept = (list: readonly Token[]): Token[] =>
      list.flatMap((token) => (renders(token) ? [token] : kept(child_tokens(token))))
    for (const definition of all_definitions)
      if (!renders(definition)) definition.tokens = kept(definition.tokens)
  }

  // Rendered footnote and reference ids with their tokens: as manifest anchors, heading ids
  // avoid them, links to them validate and collisions with other ids are reported.
  const anchors = (): { id: string; token: Definition | Reference }[] => {
    const ids = [...references].flatMap(([label, refs]) => {
      const definition = definitions.get(label)
      return [
        ...(definition ? [{ id: `fn-${label}`, token: definition }] : []),
        ...refs.map((reference) => ({ id: reference.id, token: reference })),
      ]
    })
    // the section's hidden label, sourced at the first footnote's definition
    const first = definitions.get(references.keys().next().value ?? ``)
    return first ? [{ id: label_id, token: first }, ...ids] : ids
  }
  function update_manifest(
    manifest: ContentManifestDraft,
    positions: Map<Token, TokenSource>,
  ) {
    const range_of = (token: Definition | Reference) => {
      const range = positions.get(token)?.range
      if (!range)
        throw new Error(`Missing source position for ${token.type} ${token.label}`)
      return range
    }
    if (out_of_scope.length)
      throw new DiagnosticError(
        out_of_scope.map((definition) => ({
          code: `footnote`,
          severity: `error`,
          message: `Footnote [^${definition.label}] uses Svelte markup inside a Svelte block, but footnotes render after the document, outside that block: move the definition out of the block`,
          range: range_of(definition),
        })),
      )
    for (const { id, token } of anchors())
      manifest.anchors.push({ id, range: range_of(token) })
  }

  // The closing footnotes section, rendering each referenced definition's blocks with
  // its back-links appended to the last paragraph (or a paragraph of their own)
  function section(render: (tokens: Token[]) => string): string {
    const items = Array.from(references, ([label, refs], idx) => {
      const definition = definitions.get(label)
      if (!definition) throw new Error(`footnote ${label} resolved without a definition`)
      const backrefs = refs
        .map(({ occurrence, id }) => {
          const suffix = occurrence === 1 ? `` : `-${occurrence}`
          const sup = occurrence === 1 ? `` : `<sup>${occurrence}</sup>`
          return `<a href="${escape_attribute(fragment_href(id))}" data-footnote-backref aria-label="Back to reference ${idx + 1}${suffix}">↩${sup}</a>`
        })
        .join(` `)
      const body = render(definition.tokens)
      const content = body.endsWith(`</p>\n`)
        ? `${body.slice(0, -`</p>\n`.length)} ${backrefs}</p>\n`
        : `${body}<p>${backrefs}</p>\n`
      return `<li id="${escape_attribute(fragment_href(`fn-${label}`).slice(1))}">\n${content}</li>\n`
    })
    return items.length
      ? `<section data-footnotes class="footnotes" aria-labelledby="${label_id}">\n${label_html}\n<ol>\n${items.join(``)}</ol>\n</section>\n`
      : ``
  }

  return {
    extensions,
    resolve,
    update_manifest,
    section,
    reserved_ids: (): string[] => anchors().map(({ id }) => id),
  }
}
