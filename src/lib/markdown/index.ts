import { alert_extension } from './alerts.ts'
import { create_footnotes } from './footnotes.ts'
import { indented_extension, strict_tokenizer } from './strict.ts'
import { example_key, is_markdown_file, type ExampleOptions } from './meta.ts'
import { scientific_references, type ReferenceOptions } from './references.ts'
import { CORE_SCHEMA, load, YAMLException } from 'js-yaml'
import {
  Lexer,
  Marked,
  Renderer,
  Tokenizer,
  type Token,
  type Tokens,
  type TokenizerAndRendererExtension,
  type TokenizerObject,
  type TokenizerStartFunction,
} from 'marked'
import type * as Temml from 'temml'
import type { PreprocessorGroup } from 'svelte/compiler'
import type { MermaidDiagramConfig } from './mermaid.ts'
import { escape_attribute, escape_braces, escape_html_text } from '../highlight/hast.ts'
import { assert_json_node, script_json } from '../serialization.ts'
import { is_object } from '../utils.ts'
import {
  decode_entities,
  heading_anchor_html,
  has_heading_anchor,
} from '../heading-anchors.ts'
import {
  source_map,
  edit_source,
  offset_spans,
  type SourceMap,
  type SourceSpan,
  type SourceEdit,
  type MappedSource,
} from './source-map.ts'
import {
  assert_ok,
  DiagnosticError,
  diagnostic_result,
  error_diagnostics,
  source_locator,
  freeze_data,
  type DeepReadonly,
  type Diagnostic,
  type DiagnosticResult,
} from './diagnostics.ts'
import {
  child_tokens,
  content_manifest,
  escaped_at,
  table_cells,
  walk_tokens,
  type ContentFence,
  type ContentManifest,
  type FrontmatterValidator,
  type TokenSource,
} from './content.ts'

export { assert_ok, DiagnosticError } from './diagnostics.ts'
export type { Diagnostic, DiagnosticResult, SourceRange } from './diagnostics.ts'
export type {
  Citation,
  ContentReference,
  ReferenceDefinition,
  ReferenceOptions,
} from './references.ts'

export {
  assert_valid_content,
  content_search_record,
  content_toc,
  validate_content,
} from './content.ts'
export type {
  ContentFence,
  ContentHeading,
  ContentLink,
  ContentManifest,
  FrontmatterValidator,
  SourcePosition,
} from './content.ts'

export type { Options as TemmlOptions } from 'temml'

export type { ExampleOptions, FenceSettings } from './meta.ts'
export type MarkdownOptions = {
  extensions?: string[]
  // Disable YAML frontmatter extraction for embedded Markdown data fields.
  frontmatter?: boolean
  // Omit authored HTML tokens in the Markdown dialect; this is not sanitization.
  raw_html?: 'preserve' | 'omit'
  // Render heading links in the initial HTML; false emits IDs without links.
  heading_links?: boolean | { icon_svg?: string }
  // Return the HTML inside <code>. Omit for plain, escaped code.
  highlight?: (code: string, language: string) => string | Promise<string>
  math?: boolean | Temml.Options
  // Emit ```mermaid fences as <pre class="mermaid"> for client-side rendering through
  // the optional Mermaid peer (see svelte-widgets/markdown/mermaid). A config object
  // (JSON-serializable) is passed to the diagrams of compiled Svelte pages.
  mermaid?: boolean | MermaidDiagramConfig
  references?: boolean | ReferenceOptions
  typography?: boolean
  examples?: ExampleOptions
  validate_frontmatter?: FrontmatterValidator
}
export type MarkdownFile = { filename?: string }
export type LiveExample = { id: string; source: string }
export type MarkdownResult<
  Metadata extends Record<string, unknown> = Record<string, unknown>,
> = {
  readonly code: string
  readonly metadata: DeepReadonly<Metadata>
  readonly examples: DeepReadonly<LiveExample[]>
  readonly map: DeepReadonly<SourceMap>
  readonly manifest: ContentManifest<Metadata>
}

export type MarkdownDocument<
  Metadata extends Record<string, unknown> = Record<string, unknown>,
> = {
  readonly source: string
  readonly filename: string
  readonly dialect: 'markdown' | 'svelte'
  readonly metadata: DeepReadonly<Metadata>
  readonly manifest: ContentManifest<Metadata>
}
export type MarkdownInput = MarkdownFile & { dialect?: 'markdown' | 'svelte' }
export type MarkdownEngine<
  Metadata extends Record<string, unknown> = Record<string, unknown>,
> = {
  readonly options: MarkdownOptions
  parse: (
    source: string,
    input?: MarkdownInput,
  ) => Promise<DiagnosticResult<MarkdownDocument<Metadata>>>
  render: (source: string, input?: MarkdownFile) => Promise<DiagnosticResult<string>>
}
type PreparedDocument = { code: string; examples: LiveExample[]; map: SourceMap }
const prepared_documents = new WeakMap<
  MarkdownDocument,
  () => Promise<PreparedDocument>
>()

// annotated because Renderer.prototype is typed Renderer<any, any>
const default_renderer: Renderer = Renderer.prototype
// Browsers may break a line on either side of an inline formula, even before a period. This
// matches a rendered formula with the character before and after it, where one may be an HTML
// entity. It leaves out letters of scripts that wrap without spaces (\p{Lo}, e.g. Chinese)
// and their marks, placeholders (\p{Co}), zero-width spaces and, after it, opening brackets.
const inline_math = (() => {
  const formula = String.raw`(?:<math>.*?</math>|\{@html "\\u003cmath>(?:[^"\\]|\\.)*"\})`
  const beside = (excluded = ``) =>
    String.raw`(?:&#?\w+;|[\xa0\u202f]|[^\s<>{}\p{Lo}\p{M}\p{Co}\u200B${excluded}])?`
  return new RegExp(beside() + formula + beside(String.raw`\p{Ps}\p{Pi}`), `gsu`)
})()

// Math options can contain callbacks and cyclic token/lexer graphs. Retain callbacks
// and prototypes while copying data so later configuration edits cannot alter a document.
const copy_options = <Value>(
  value: Value,
  copies = new WeakMap<object, object>(),
): Value => {
  if (value === null || typeof value !== `object`) return value
  const existing = copies.get(value)
  if (existing) return existing as Value
  const copy: object = Array.isArray(value)
    ? []
    : Object.create(Object.getPrototypeOf(value) as object | null)
  copies.set(value, copy)
  for (const [key, entry] of Object.entries(value))
    Object.defineProperty(copy, key, {
      value: copy_options(entry, copies),
      enumerable: true,
      writable: true,
      configurable: true,
    })
  return copy as Value
}

// A quote opens after whitespace or an opening bracket, and at the start of a text token
// unless inline content precedes it (`**bold**'s`), which `opens` reports
const smart_quotes = (text: string, opens: boolean): string =>
  text.replaceAll(/\.{3}|(?<!-)--(?!-)|["']/gu, (match, offset: number) => {
    if (match === `...`) return `…`
    if (match === `--`) return `—`
    const opening = offset ? /[\s([{]/u.test(text.charAt(offset - 1)) : opens
    return match === `"` ? (opening ? `“` : `”`) : opening ? `‘` : `’`
  })
const inline_parents = new Set([`strong`, `em`, `del`, `link`, `text`])

// Marked cuts each top-level paragraph at the earliest block `start` index, calling every
// hook on the whole rest of the document once per paragraph. No paragraph spans an empty
// line, so later matches cannot change the cut; bounding the search there keeps lexing
// linear in document length instead of quadratic.
const bounded_start = (start: TokenizerStartFunction): TokenizerStartFunction =>
  function (text) {
    const empty_line = text.indexOf(`\n\n`)
    return start.call(this, empty_line === -1 ? text : text.slice(0, empty_line + 1))
  }

function serialize_metadata(value: unknown): Record<string, unknown> {
  if (!is_object(value) || Array.isArray(value))
    throw new Error(`Frontmatter must be a mapping`)
  const serialized = JSON.stringify(
    value,
    function (this: Record<string, unknown>, key: string, item: unknown) {
      const original: unknown = this[key]
      if (!Object.is(original, item))
        throw new Error(`Frontmatter value at ${JSON.stringify(key)} must be JSON data`)
      assert_json_node(item, `frontmatter[${JSON.stringify(key)}]`, true)
      return item
    },
  )
  return JSON.parse(serialized) as Record<string, unknown>
}

function frontmatter(source: string): {
  body: string
  metadata?: Record<string, unknown>
} {
  const match =
    /^\uFEFF?---[ \t]*\r?\n(?<yaml>(?:[^\n]*\n)*?)(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u.exec(
      source,
    )
  const yaml = match?.groups?.yaml
  if (!match || yaml === undefined) {
    if (/^\uFEFF?---[ \t]*\r?\n/u.test(source))
      throw new Error(`Unclosed YAML frontmatter`)
    return { body: source }
  }
  const header = source.slice(0, source.indexOf(`\n`) + 1)
  const value: unknown = load(header + yaml, { schema: CORE_SCHEMA })
  // non-mapping content between the fences usually means an opening thematic break
  if (yaml.trim() && (!is_object(value) || Array.isArray(value))) {
    const only_comments = yaml
      .split(`\n`)
      .every((line) => !line.trim() || line.trim().startsWith(`#`))
    throw new Error(
      `${only_comments ? `Frontmatter holds no YAML mapping, only comments` : `Frontmatter must be a YAML mapping`}. To open with a thematic break, use *** or ___ instead of ---, or set frontmatter: false`,
    )
  }
  return {
    body: source.slice(match[0].length),
    metadata: serialize_metadata(value ?? {}),
  }
}

async function prepare_document(
  source: string,
  options: MarkdownOptions,
  filename: string,
  dialect: 'markdown' | 'svelte',
): Promise<MarkdownDocument> {
  if (dialect === `svelte` && options.raw_html === `omit`)
    throw new Error(`raw_html: 'omit' requires the markdown dialect (${filename})`)
  const syntax = dialect === `svelte` ? await import('./svelte.ts') : undefined
  const locate = source_locator(source, filename)
  let body = source
  let metadata: Record<string, unknown> | undefined
  try {
    const parsed = options.frontmatter === false ? { body: source } : frontmatter(source)
    body = parsed.body
    metadata = options.validate_frontmatter
      ? serialize_metadata(
          options.validate_frontmatter(
            parsed.metadata ?? {},
            locate(0, source.length - body.length),
          ),
        )
      : parsed.metadata
  } catch (error) {
    const mark = error instanceof YAMLException ? error.mark : undefined
    const offset = mark?.position ?? 0
    throw new DiagnosticError(
      error_diagnostics(
        error,
        `frontmatter`,
        locate(offset, mark ? offset + 1 : source.length - body.length),
      ),
    )
  }
  let math: typeof Temml.default | undefined
  let rendering = false
  const examples: LiveExample[] = []
  const imports = new Set<string>()
  const wrappers = new Map<string, string>()
  const example_keys = new Map<string, { identity: string; count: number }>()
  const positions = new Map<Token, TokenSource>()
  const heading_ids = new Map<Token, string>()
  const unlinked_headings = new Set<Token>()
  const html_edits = new Map<Token, SourceEdit[]>()
  const code_html = new Map<Token, string>()
  const retained: MappedSource[] = []
  // Collision-free placeholders avoid re-parsing expressions as Markdown or typography.
  let sentinel = `\uE000widgets`
  while (source.includes(sentinel)) sentinel += `_`
  const retained_pattern = new RegExp(`${sentinel}(\\d+)\uE001`, `gu`)
  const retain = (text: string, spans: SourceSpan[] = []): string =>
    `${sentinel}${retained.push({ code: text, spans }) - 1}\uE001`
  // First definition per normalized label, the one Marked resolves reference links to.
  const definitions = new Map<string, Tokens.Def>()
  // Marked drops the backslash of `\{` in link URLs and titles, so recover escapes from the
  // raw source: the inline link itself, or the definition a reference link resolves to.
  // The title is the last field and the URL precedes it, so their braces are the final
  // braces of that source, in order. Escaped braces stay literal like in alt text and
  // prose; unescaped ones open Svelte expressions.
  const link_origin = (token: Tokens.Link | Tokens.Image) => {
    const { reflink, nolink } = Lexer.rules.inline.gfm
    const reference = token.raw.endsWith(`]`)
      ? (reflink.exec(token.raw) ?? nolink.exec(token.raw))
      : null
    const label = (reference?.[2] ?? reference?.[1])?.replaceAll(/\s+/gu, ` `)
    const origin = label ? definitions.get(label.toLowerCase()) : token
    if (!origin) throw new Error(`No definition for reference link ${token.raw}`)
    const { raw } = origin
    const count = (text: string | null | undefined) => text?.match(/[{}]/gu)?.length ?? 0
    const [url_count, title_count] = [count(token.href), count(token.title)]
    const all_braces = [...raw.matchAll(/[{}]/gu)].map(({ index }) => index)
    const braces = all_braces.slice(all_braces.length - url_count - title_count)
    if (braces.length !== url_count + title_count)
      throw new Error(`Cannot locate braces of ${token.raw} in ${raw}`)
    // Each value brace maps to its raw index; odd runs of backslashes escape it.
    const field = (value: string, raw_braces: number[]) => ({
      value,
      raw_braces,
      escaped: raw_braces.map((index) => escaped_at(raw, index)),
    })
    return {
      raw,
      offsets: positions.get(origin)?.offsets ?? [],
      url: field(token.href, braces.slice(0, url_count)),
      title: field(token.title ?? ``, braces.slice(url_count)),
    }
  }
  type LinkOrigin = ReturnType<typeof link_origin>
  const url_expression = (token: Tokens.Link | Tokens.Image): boolean => {
    const { value, escaped } = link_origin(token).url
    return [...value.matchAll(/[{}]/gu)].some(
      ([brace], idx) => brace === `{` && !escaped[idx],
    )
  }
  // Encode literal text and retain unescaped Svelte expressions with their source spans.
  const svelte_field = (
    { raw, offsets }: LinkOrigin,
    { value, raw_braces, escaped }: LinkOrigin['url'],
    encode: (literal: string) => string,
  ): string => {
    let result = ``
    let cursor = 0
    let brace = 0
    for (let idx = 0; idx < value.length; idx++) {
      if (value[idx] !== `{` && value[idx] !== `}`) continue
      if (value[idx] === `}` || escaped[brace]) {
        brace++
        continue
      }
      const expression = syntax?.read_expression(value.slice(idx))
      if (!expression) throw new Error(`Invalid expression in ${value}`)
      const raw_start = raw_braces[brace]
      const spans =
        raw_start !== undefined && raw.startsWith(expression, raw_start)
          ? offset_spans(offsets.slice(raw_start, raw_start + expression.length))
          : []
      result += encode(value.slice(cursor, idx)) + retain(expression, spans)
      brace += expression.match(/[{}]/gu)?.length ?? 0
      idx += expression.length - 1
      cursor = idx + 1
    }
    return result + encode(value.slice(cursor))
  }
  // Literal braces become entities, which Marked's title escaping keeps.
  const svelte_title = (origin: LinkOrigin): string =>
    svelte_field(origin, origin.title, escape_braces)
  // Marked URI-encodes braces. Preserve authored Svelte URL expressions instead.
  const with_url = (result: string, origin: LinkOrigin, attr: string) =>
    origin.url.value.includes(`{`)
      ? result.replace(
          new RegExp(`${attr}="[^"]*"`, `u`),
          () =>
            `${attr}="${svelte_field(origin, origin.url, (literal) =>
              encodeURI(literal).replaceAll(`%25`, `%`),
            )}"`,
        )
      : result
  const html = (text: string): string => (syntax ? `{@html ${script_json(text)}}` : text)
  const render_math = options.math
    ? (tex: string, displayMode: boolean) =>
        math
          ? html(
              // annotate keeps the TeX source, which heading IDs read back; parse errors
              // fail the build unless the caller opts out
              math.renderToString(tex.trim(), {
                annotate: true,
                throwOnError: true,
                ...(typeof options.math === `object` ? options.math : {}),
                displayMode,
              }),
            )
          : escape_html_text(tex.trim().replaceAll(/[{}]/gu, ``))
    : undefined
  const references = options.references
    ? scientific_references(
        typeof options.references === `object` ? options.references : {},
        render_math ? (tex) => render_math(tex, true) : undefined,
      )
    : undefined
  const footnotes = create_footnotes(() => rendering)
  const extensions: TokenizerAndRendererExtension[] = [
    ...footnotes.extensions,
    alert_extension,
    indented_extension,
  ]
  let tokenizer: TokenizerObject = strict_tokenizer
  if (syntax) {
    // Lines opening block-level Svelte markup: control-flow and `{@…}` tags, components,
    // scripts, styles and special elements.
    const block_line = String.raw`\{[#:/@]|<(?:script|style|svelte:|[A-Z])`
    // Lists absorb unindented lines as lazy continuations and table rows run to the next
    // blank line, so a `{/each}` or `</Component>` right after one would land in its last
    // item. (Quotes end at their first line without a `>`.) End them before any line holding only block-level markup or
    // a closing component tag, as the block extension below does for paragraphs. None of
    // them continues past a blank line followed by an unindented non-list-marker line.
    const block_lines = new RegExp(
      String.raw`\n(?=${block_line}|<\/(?:svelte:|[A-Z]))`,
      `gu`,
    )
    const block_bound = /\n[ \t]*\n(?![ \t\n*+\d-])/u
    // Only a probe: lines in fences or comments need not be valid Svelte. Markup that is
    // invalid outside code still fails in the Svelte tokenizers.
    const markup_line = (line: string): boolean => {
      try {
        const raw = syntax.read_expression(line) ?? syntax.read_tag(line)
        return raw !== undefined && /^[ \t]*(?:\n|$)/u.test(line.slice(raw.length))
      } catch {
        return false
      }
    }
    // A line like `{#if a}more{/if}` closes every block it opens, so it is paragraph
    // content: block tags around it would split the paragraph into invalid markup. Blocks
    // left open, empty or wrapping block-level markup at any depth stay block-level, as do
    // snippets, which a <p> would scope. Escapes and code spans hold no tags, as inline.
    const block_content = new RegExp(String.raw`^(?!\{#)(?:${block_line})`, `u`)
    const read_inline = (text: string): string | undefined =>
      text.startsWith(`\\`)
        ? text.slice(0, 2)
        : text.startsWith(`\``)
          ? (Lexer.rules.inline.gfm.code.exec(text) ?? /^`+/u.exec(text))?.[0]
          : (syntax.read_expression(text) ?? syntax.read_tag(text))
    const inline_block_line = (text: string): boolean => {
      const [line] = text.split(`\n`, 1)
      if (!line?.startsWith(`{#`) || line.startsWith(`{#snippet`)) return false
      // Only a probe: unparsable markup stays block-level, where the Svelte tokenizers
      // re-read it and report the error
      try {
        let depth = 0
        for (let idx = 0; idx < line.length;) {
          const raw = read_inline(line.slice(idx)) ?? line.charAt(idx)
          if (idx === 0 && raw.length < 2) return false // unparsable opening tag
          idx += raw.length
          if (raw.startsWith(`{#`)) {
            const content = text.slice(idx)
            if (block_content.test(content) || Lexer.rules.block.gfm.html.test(content))
              return false
            depth++
          } else if (/^\{\/\w+\s*\}$/u.test(raw) && --depth < 0) return false
        }
        return depth === 0
      } catch {
        return false
      }
    }
    const before_block_line = (text: string): string => {
      const bound = text.search(block_bound)
      const scope = bound === -1 ? text : text.slice(0, bound)
      for (const { index } of scope.matchAll(block_lines))
        if (markup_line(text.slice(index + 1))) return text.slice(0, index + 1)
      return text
    }
    tokenizer = {
      ...strict_tokenizer,
      ...Object.fromEntries(
        ([`list`, `table`] as const).map((name) => [
          name,
          function (this: Tokenizer, src: string) {
            const tokenize: (this: Tokenizer, src: string) => Token | undefined =
              Tokenizer.prototype[name]
            return this.rules.block[name].test(src)
              ? tokenize.call(this, before_block_line(src))
              : undefined
          },
        ]),
      ),
    }
    const svelte_extension = (
      level: 'block' | 'inline',
      start: TokenizerStartFunction,
      accept?: (text: string) => boolean,
    ): TokenizerAndRendererExtension => ({
      name: `svelte_${level}`,
      level,
      start,
      tokenizer(text) {
        const raw =
          accept && !accept(text)
            ? undefined
            : (syntax.read_expression(text) ?? syntax.read_tag(text))
        return raw ? { type: `svelte_${level}`, raw, text: retain(raw) } : undefined
      },
      renderer: (token) => String(token.text),
    })
    const block_start = new RegExp(`^(?:${block_line})`, `u`)
    const block_starts = new RegExp(String.raw`\n(?=${block_line})`, `gu`)
    extensions.push(
      svelte_extension(
        `block`,
        (text) => {
          for (const { index } of text.matchAll(block_starts))
            if (!inline_block_line(text.slice(index + 1))) return index
          return undefined
        },
        (text) => block_start.test(text) && !inline_block_line(text),
      ),
      svelte_extension(`inline`, (text) => text.search(/[<{]/u)),
    )
  }
  if (render_math) {
    extensions.push(
      // GitHub's math syntax, which renders the same file on GitHub: a ```math fence for
      // display math and $`x`$ (a code span in dollars) inline, both with raw TeX
      {
        name: `math_fence`,
        level: `block`,
        tokenizer(text) {
          // info is exactly `math`: anything after it (e.g. an equation label) stays code
          const open = /^ {0,3}(?<fence>`{3,}|~{3,})[ \t]*math[ \t]*\n/u.exec(text)
          if (!open?.groups?.fence) return undefined
          const { fence } = open.groups
          const close = new RegExp(
            String.raw`\n {0,3}${fence.charAt(0)}{${fence.length},}[ \t]*(?:\n|$)`,
            `u`,
          ).exec(text.slice(open[0].length - 1))
          if (!close) return undefined // an unclosed fence stays a code block
          const end = open[0].length - 1 + close.index
          return {
            type: `math_block`,
            raw: text.slice(0, end + close[0].length),
            tex: text.slice(open[0].length, end),
          }
        },
      },
      {
        name: `math_block`,
        level: `block`,
        start: (text) => text.search(/\n {0,3}\$\$/u),
        tokenizer(text) {
          const match =
            /^ {0,3}\$\$[ \t]*\n(?<tex>[\s\S]*?)\n {0,3}\$\$[ \t]*(?:\n|$)/u.exec(text)
          return match ? { type: `math_block`, raw: match[0], tex: match[1] } : undefined
        },
        renderer: (token) => `${render_math(String(token.tex), true)}\n`,
      },
      {
        name: `math_inline`,
        level: `inline`,
        start: (text) => text.indexOf(`$`),
        tokenizer(text) {
          if (this.lexer.state.inRawBlock) return undefined
          const display = /^\$\$(?<tex>[^\n]+?)\$\$(?!\$)/u.exec(text)
          // `$` before a backtick is GitHub's $`…`$ (math_code) or plain text, never `$…$`
          const inline =
            /^\$(?![\s${`])(?<tex>(?:\\.|[^\\\n$])+?)(?<![\s\\])\$(?![\d$])/u.exec(text)
          const match = display ?? inline
          return match
            ? {
                type: `math_inline`,
                raw: match[0],
                tex: match[1],
                display: Boolean(display),
              }
            : undefined
        },
        renderer: (token) => render_math(String(token.tex), Boolean(token.display)),
      },
      // after math_inline: marked tries later inline extensions first, and `$…$` would
      // otherwise read the backticks as TeX
      {
        name: `math_code`,
        level: `inline`,
        start: (text) => text.indexOf(`$\``),
        tokenizer(text) {
          if (this.lexer.state.inRawBlock) return undefined
          const match = /^\$(?<ticks>`{1,2})(?!`)(?<tex>[^\n]*?[^`\n])\k<ticks>\$/u.exec(
            text,
          )
          const { ticks, tex } = match?.groups ?? {}
          // as in a code span, a backtick run of the opening length closes it early, and
          // padding is trimmed (render_math trims), so blank TeX is no math
          if (!match || !ticks || !tex?.trim()) return undefined
          if (tex.match(/`+/gu)?.some((run) => run.length === ticks.length))
            return undefined
          return { type: `math_inline`, raw: match[0], tex, display: false }
        },
      },
    )
  }
  if (references) extensions.push(...references.extensions)
  const icon_svg =
    typeof options.heading_links === `object` ? options.heading_links.icon_svg : undefined
  const heading_icon = icon_svg && html(icon_svg)
  const parser = new Marked({
    gfm: true,
    tokenizer,
    extensions: extensions.map((extension) =>
      `start` in extension && extension.level === `block` && extension.start
        ? { ...extension, start: bounded_start(extension.start) }
        : extension,
    ),
    renderer: {
      heading(token) {
        const id = heading_ids.get(token)
        const inner = this.parser.parseInline(token.tokens)
        const anchor =
          id &&
          options.heading_links !== false &&
          !unlinked_headings.has(token) &&
          !has_heading_anchor(restore_text(inner), Boolean(syntax))
            ? heading_anchor_html(id, heading_icon)
            : ``
        return `<h${token.depth}${id ? ` id="${escape_attribute(id)}"` : ``}>${inner}${anchor}</h${token.depth}>\n`
      },
      html(token) {
        if (options.raw_html === `omit`) return ``
        const mapped = mapped_token(token)
        return retain(mapped.code, mapped.spans)
      },
      link(token) {
        if (!syntax) return default_renderer.link.call(this, token)
        const origin = link_origin(token)
        const link = token.title ? { ...token, title: svelte_title(origin) } : token
        if (!token.autolink)
          return with_url(default_renderer.link.call(this, link), origin, `href`)
        // Marked prints autolink text verbatim, repeating the URL's braces after any
        // `mailto:` or `http://` prefix; literal ones become entities as in prose.
        const text = svelte_field(origin, { ...origin.url, value: token.text }, String)
        const rendered = default_renderer.link.call(this, { ...link, text })
        return with_url(escape_braces(rendered), origin, `href`)
      },
      image(token) {
        // Math in alt text stays as authored TeX (like figure captions) instead of MathML.
        // Marked unescapes `\{` in alt text; only retained expressions may stay live.
        // Flatten formatting first: the text renderer prints `*Hi {name}*` from its raw
        // text, which would bypass the expression placeholders in its child tokens.
        const flat = (tokens: Token[]): Token[] =>
          tokens.flatMap((child) =>
            child.type === `math_inline`
              ? [{ type: `text`, raw: child.raw, text: child.raw }]
              : `tokens` in child && child.tokens
                ? flat(child.tokens)
                : [child],
          )
        const text = this.parser.parseInline(flat(token.tokens), this.parser.textRenderer)
        const alt = syntax ? escape_braces(text) : text
        const image: Tokens.Image = {
          ...token,
          tokens: [{ type: `text`, raw: alt, text: alt }],
        }
        if (!syntax) return default_renderer.image.call(this, image)
        const origin = link_origin(token)
        if (token.title) image.title = svelte_title(origin)
        return with_url(default_renderer.image.call(this, image), origin, `src`)
      },
      code(token) {
        return code_html.get(token) ?? ``
      },
      codespan({ text }) {
        return `<code>${escape_braces(escape_html_text(text))}</code>`
      },
      text(token) {
        if (`tokens` in token && token.tokens)
          return this.parser.parseInline(token.tokens)
        const text =
          options.typography && token.type !== `escape`
            ? smart_quotes(token.text, !after_inline.has(token))
            : token.text
        return escape_braces(default_renderer.text.call(this, { ...token, text }))
      },
    },
  })
  const mapped_token = (token: Token): MappedSource => {
    const spans = offset_spans(positions.get(token)?.offsets ?? [])
    return edit_source({ code: token.raw, spans }, html_edits.get(token) ?? [])
  }
  const retained_source = (index: string | undefined): MappedSource => {
    const retained_entry = retained[Number(index)]
    if (!retained_entry) throw new Error(`Unknown retained expression ${index}`)
    return retained_entry
  }
  const restore_text = (text: string) =>
    text.replaceAll(
      retained_pattern,
      (_match, index: string) => retained_source(index).code,
    )
  const tokens = parser.lexer(body)
  // Text tokens that inline content precedes within their block, so quotes after inline
  // markup close (`**bold**'s`). Opening tags, <br> and Svelte block openers start fresh
  // (`<b>"x"</b>`, `{#if a}"x"{/if}` open); closing tags, comments and `{/...}` are transparent.
  const after_inline = new Set<Token>()
  const scan_quotes = (children: readonly Token[], before = ``): string => {
    for (const token of children) {
      if (token.type === `table`) {
        for (const cell of table_cells(token as Tokens.Table)) scan_quotes(cell.tokens)
        continue
      }
      const nested = token.type === `image` ? [] : child_tokens(token)
      if (nested.length) {
        const inline = inline_parents.has(token.type)
        const after = scan_quotes(nested, inline ? before : ``)
        before = inline ? after : ``
        continue
      }
      if (before && !/[\s([{]/u.test(before)) after_inline.add(token)
      if (/^(?:<br\b|<[a-z][^>]*(?<!\/)>|\{[#:])/iu.test(token.raw)) before = ``
      else if (!/^(?:<|\{\/)/u.test(token.raw)) {
        // a text token's rendered text, not its source: `A&#32;` and `A&nbsp;` end in a space,
        // not `;` (marked decodes numeric entities but leaves named ones)
        const text = token.type === `text` ? (token as Tokens.Text).text : token.raw
        const is_entity = token.type === `text` && text.endsWith(`;`)
        before = (is_entity ? decode_entities(text) : text).at(-1) ?? before
      }
    }
    return before
  }
  if (options.typography) scan_quotes(tokens)
  if (syntax)
    walk_tokens(tokens, (token) => {
      const { tag } = token as Tokens.Def
      if (token.type === `def` && !definitions.has(tag))
        definitions.set(tag, token as Tokens.Def)
    })
  // footnotes first: definitions that won't render drop their citations too
  footnotes.resolve(tokens)
  references?.resolve(tokens)
  const manifest = content_manifest(
    source,
    body,
    filename,
    metadata ?? {},
    tokens,
    parser,
    restore_text,
    {
      svelte: dialect === `svelte`,
      omit_html: options.raw_html === `omit`,
      positions,
      heading_ids,
      unlinked_headings,
      html_edits,
      heading_link:
        options.heading_links === false
          ? undefined
          : (id) => heading_anchor_html(id, heading_icon),
      url_expression: syntax ? url_expression : undefined,
      reserved_ids: [...(references?.reserved_ids() ?? []), ...footnotes.reserved_ids()],
      examples: options.examples,
    },
  )
  references?.update_manifest(manifest, positions)
  footnotes.update_manifest(manifest, positions)
  const fences: { token: Token; fence: ContentFence }[] = []
  for (const [token, { fence }] of positions) {
    if (fence) fences.push({ token, fence })
    if (token.type !== `svelte_block` && token.type !== `svelte_inline`) continue
    const index = Number(String(token.text).slice(sentinel.length, -1))
    retained[index] = mapped_token(token)
  }
  const document: MarkdownDocument = freeze_data({
    source,
    filename,
    dialect,
    metadata: manifest.metadata,
    manifest,
  })
  // Validate fence settings and assign identities during analysis, before rendering.
  const prepare_fence = (fence: ContentFence): (() => Promise<string>) => {
    const { code, language, settings: meta } = fence
    try {
      if (options.mermaid && language === `mermaid`) {
        // Svelte pages render their own diagrams; HTML strings need the mermaid_diagrams
        // attachment (or render_mermaid) on a container in the browser
        if (syntax)
          imports.add(
            `import { mermaid_diagrams as WidgetsMermaidDiagrams } from 'svelte-widgets/markdown/mermaid';\n`,
          )
        const config = options.mermaid === true ? `` : JSON.stringify(options.mermaid)
        const attach = syntax ? ` {@attach WidgetsMermaidDiagrams(${config})}` : ``
        const diagram = escape_braces(escape_html_text(code))
        return async () => `<pre class="mermaid"${attach}>${diagram}</pre>\n`
      }
      const highlight = async (text: string): Promise<string> =>
        options.highlight ? options.highlight(text, language) : escape_html_text(text)
      const live =
        options.examples && meta.example && (language === `svelte` || language === `html`)
      if (!live) {
        const language_class = language && ` highlight-${escape_attribute(language)}`
        // for a site's CSS, e.g. `pre::before { content: attr(data-label) }`
        const label = meta.title ?? language
        const data_label = label && ` data-label="${escape_attribute(label)}"`
        return async () =>
          `<pre class="highlight${language_class}"${data_label}><code>${html(`${await highlight(code)}\n`)}</code></pre>\n`
      }
      if (!syntax) throw new Error(`Live examples require Svelte output`)
      const display_code = syntax.visible_code(
        code,
        meta.hide_script === true,
        meta.hide_style === true,
      )
      const wrapper = meta.wrapper ?? [`svelte-widgets`, `CodeExample`]
      const wrapper_key = JSON.stringify(wrapper)
      const alias = wrappers.get(wrapper_key) ?? `WidgetsExampleWrapper${wrappers.size}`
      wrappers.set(wrapper_key, alias)
      const [path, binding] =
        typeof wrapper === `string`
          ? [wrapper, alias]
          : [wrapper[0], `{ ${wrapper[1]} as ${alias} }`]
      imports.add(`import ${binding} from ${script_json(path)};\n`)
      const identity = meta.id === undefined ? `${language}\0${code}` : `id:${meta.id}`
      const identity_key = example_key(identity)
      const existing = example_keys.get(identity_key)
      if (existing && existing.identity !== identity)
        throw new Error(`Example identity collision; assign distinct explicit id values`)
      if (existing && meta.id !== undefined)
        throw new Error(`Duplicate example id: ${meta.id}`)
      const occurrence = existing?.count ?? 0
      example_keys.set(identity_key, { identity, count: occurrence + 1 })
      const component = `WidgetsLiveExample_${identity_key.replaceAll(`-`, `_`)}_${occurrence}`
      const module_id = `${filename}.widgets-example-${identity_key}-${occurrence}.svelte`
      examples.push({ id: module_id, source: code })
      if (!meta.csr) imports.add(`import ${component} from ${script_json(module_id)};\n`)
      const example = meta.csr
        ? `{#if typeof window !== 'undefined'}{#await import(${script_json(module_id)}) then module}{@const ${component} = module.default}<${component} />{/await}{/if}`
        : `<${component} />`
      return async () =>
        `<${alias} src={${script_json(display_code)}} meta={${script_json({ ...meta, lang: language })}}>{#snippet example()}${example}{/snippet}{#snippet code()}${html(await highlight(display_code))}{/snippet}</${alias}>\n`
    } catch (error) {
      throw new DiagnosticError(error_diagnostics(error, `fence`, fence.range))
    }
  }
  const render_fences = fences.map(({ token, fence }) => ({
    token,
    range: fence.range,
    render: prepare_fence(fence),
  }))
  let pending: Promise<PreparedDocument> | undefined
  const emit = async () => {
    math = options.math ? (await import('temml')).default : undefined
    rendering = true
    const fence_diagnostics = await Promise.all(
      render_fences.map(async ({ token, range, render }): Promise<Diagnostic[]> => {
        try {
          code_html.set(token, await render())
          return []
        } catch (error) {
          return error_diagnostics(error, `highlight`, range)
        }
      }),
    )
    const diagnostics = fence_diagnostics.flat()
    if (diagnostics.length) throw new DiagnosticError(diagnostics)
    // GitHub puts footnotes last, after everything including a bibliography
    const rendered = (
      parser.parser(tokens) +
      (references?.bibliography() ?? ``) +
      footnotes.section((note_tokens) => parser.parser(note_tokens))
    ).replaceAll(inline_math, `<span style="white-space: nowrap">$&</span>`)
    let mapped: MappedSource = { code: ``, spans: [] }
    let cursor = 0
    for (const match of rendered.matchAll(retained_pattern)) {
      mapped.code += rendered.slice(cursor, match.index)
      const { code, spans } = retained_source(match[1])
      mapped.spans.push(
        ...spans.map((span) => ({
          ...span,
          generated: mapped.code.length + span.generated,
        })),
      )
      mapped.code += code
      cursor = match.index + match[0].length
    }
    mapped.code += rendered.slice(cursor)
    if (syntax)
      mapped = edit_source(
        mapped,
        syntax.script_edits(mapped.code, [...imports].join(``), metadata),
      )
    return {
      code: mapped.code,
      examples,
      map: source_map(source, mapped.code, filename, mapped.spans),
    }
  }
  prepared_documents.set(document, () => (pending ??= emit()))
  return document
}

export function create_markdown<
  Metadata extends Record<string, unknown> = Record<string, unknown>,
>(
  options: MarkdownOptions & {
    validate_frontmatter: (...args: Parameters<FrontmatterValidator>) => Metadata
  },
): MarkdownEngine<Metadata>
export function create_markdown(options?: MarkdownOptions): MarkdownEngine
export function create_markdown(options: MarkdownOptions = {}): MarkdownEngine {
  const engine: MarkdownEngine = {
    options,
    async parse(source, { filename = `document.md`, dialect = `svelte` } = {}) {
      try {
        return diagnostic_result(
          await prepare_document(source, copy_options(options), filename, dialect),
          [],
        )
      } catch (error) {
        return failure(error, `markdown`, source, filename, source.length)
      }
    },
    async render(source, input) {
      const result = await engine.parse(source, { ...input, dialect: `markdown` })
      return result.ok ? render_markdown(result.value) : result
    },
  }
  return engine
}

export const compile_markdown = <Metadata extends Record<string, unknown>>(
  document: MarkdownDocument<Metadata>,
): Promise<DiagnosticResult<MarkdownResult<Metadata>>> =>
  emit_document(document, `svelte`)

const failure = (
  error: unknown,
  code: string,
  source: string,
  filename: string,
  end = 0,
): { ok: false; diagnostics: Diagnostic[] } => ({
  ok: false,
  diagnostics: error_diagnostics(error, code, source_locator(source, filename)(0, end)),
})

async function emit_document<Metadata extends Record<string, unknown>>(
  document: MarkdownDocument<Metadata>,
  dialect: MarkdownDocument['dialect'],
): Promise<DiagnosticResult<MarkdownResult<Metadata>>> {
  const { source, filename, metadata, manifest } = document
  if (document.dialect !== dialect)
    return failure(
      new Error(
        dialect === `svelte`
          ? `Svelte compilation requires a Svelte document`
          : `HTML rendering requires a Markdown document`,
      ),
      `dialect`,
      source,
      filename,
    )
  const emit = prepared_documents.get(document)
  if (!emit) throw new Error(`Document was not created by create_markdown().parse()`)
  try {
    const { code, examples, map } = await emit()
    return diagnostic_result(freeze_data({ code, metadata, examples, manifest, map }), [])
  } catch (error) {
    return failure(error, `render`, source, filename, source.length)
  }
}
export async function render_markdown(
  document: MarkdownDocument,
): Promise<DiagnosticResult<string>> {
  const result = await emit_document(document, `markdown`)
  return result.ok ? { ...result, value: result.value.code } : result
}

export function markdown(engine: MarkdownEngine): PreprocessorGroup {
  return {
    name: `widgets-markdown`,
    async markup({ content, filename }) {
      if (!filename || !is_markdown_file(engine.options.extensions, filename))
        return undefined
      const document = assert_ok(await engine.parse(content, { filename }))
      const result = assert_ok(await compile_markdown(document))
      if (result.examples.length)
        throw new Error(`${filename}: use markdown_vite() for live examples`)
      return result
    },
  }
}
