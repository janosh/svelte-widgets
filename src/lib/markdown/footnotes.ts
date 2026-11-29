import type { Token, TokenizerAndRendererExtension } from 'marked'
import { escape_attribute } from '../highlight/hast.ts'
import {
  child_tokens,
  walk_tokens,
  type ContentManifestDraft,
  type TokenSource,
} from './content.ts'
import { DiagnosticError } from './diagnostics.ts'
import { closes_fence, opens_fence } from './strict.ts'

// GitHub footnotes: `[^label]` references a `[^label]: text` definition anywhere in the
// document. Numbers follow the order of first reference, definitions render in a closing
// <section data-footnotes> with back-links, and unreferenced definitions are dropped.
// Undefined references stay literal text. Markup and ids mirror GitHub's (minus its
// user-content- prefix).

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
// A hidden label names the section and describes every reference ("Footnotes 1"), as GitHub's
// sr-only heading does. ARIA references resolve to hidden elements, so it takes no layout and
// isn't a heading that tables of contents or heading anchors would pick up.
const label_id = `footnote-label`
const label_html = `<span id="${label_id}" hidden>Footnotes</span>`
const base_ref_id = (label: string, occurrence: number): string =>
  occurrence === 1 ? `fnref-${label}` : `fnref-${label}-${occurrence}`

// Lines belonging to a definition starting at src: the rest of its first line, then lines
// indented 4+ spaces (blank lines included when such a line follows) and lazy lines that
// continue a paragraph (never code or a heading). Returns the raw text consumed and the
// dedented body.
function definition_extent(src: string, head: string): { raw: string; body: string } {
  const lines = src.slice(head.length).split(`\n`)
  const body = [lines[0]]
  let consumed = head.length + lines[0].length
  let open_fence = opens_fence(lines[0])
  let in_paragraph = !open_fence && paragraph_text(lines[0])
  for (const [idx, line] of lines.entries()) {
    if (idx === 0) continue
    if (line.trim() === ``) {
      const next = lines.slice(idx + 1).find((candidate) => candidate.trim() !== ``)
      if (next === undefined || !indented.test(next)) break
      body.push(``)
      in_paragraph = false
    } else if (indented.test(line)) {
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
    consumed += line.length + 1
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
  const order: string[] = []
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
        return `<sup><a href="#${escape_attribute(`fn-${label}`)}" id="${escape_attribute(id)}" data-footnote-ref aria-describedby="${label_id}">${number}</a></sup>`
      },
    },
  ]

  // Collect definitions (first per label wins, as on GitHub), number references in
  // document order, then those inside footnote bodies as they come up, so a footnote
  // referenced only from another one follows it. Definitions that won't render lose their
  // children, so their links, headings and citations stay out of the manifest.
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
          if (!refs.length) order.push(reference.label)
          references.set(reference.label, [...refs, reference])
          reference.number = order.indexOf(reference.label) + 1
          reference.occurrence = refs.length + 1
        }
        visit(child_tokens(token))
      }
    }
    visit(tokens)
    // labels pushed while visiting a definition are visited too: the iterator re-reads length
    for (const label of order) visit(definitions.get(label)?.tokens ?? [])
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

  // Every rendered footnote's id and its references' ids with the tokens they come from.
  // Heading ids avoid them, and as manifest anchors links to them validate and collisions
  // with heading or raw HTML ids are reported.
  const anchors = (): { id: string; token: Definition | Reference }[] => {
    const ids = [...references].flatMap(([label, refs]) => {
      const definition = definitions.get(label)
      return [
        ...(definition ? [{ id: `fn-${label}`, token: definition }] : []),
        ...refs.map((reference) => ({ id: reference.id, token: reference })),
      ]
    })
    // the section's hidden label, sourced at the first footnote's definition
    const first = definitions.get(order[0] ?? ``)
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
    const items = order.map((label, idx) => {
      const definition = definitions.get(label)
      const refs = references.get(label)
      if (!definition || !refs)
        throw new Error(`footnote ${label} resolved without a definition`)
      const backrefs = refs
        .map(({ occurrence, id }) => {
          const suffix = occurrence === 1 ? `` : `-${occurrence}`
          const sup = occurrence === 1 ? `` : `<sup>${occurrence}</sup>`
          return `<a href="#${escape_attribute(id)}" data-footnote-backref aria-label="Back to reference ${idx + 1}${suffix}">↩${sup}</a>`
        })
        .join(` `)
      const body = render(definition.tokens)
      const content = body.endsWith(`</p>\n`)
        ? `${body.slice(0, -`</p>\n`.length)} ${backrefs}</p>\n`
        : `${body}<p>${backrefs}</p>\n`
      return `<li id="${escape_attribute(`fn-${label}`)}">\n${content}</li>\n`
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
