/* oxlint-disable no-template-curly-in-string -- Literal JavaScript and Svelte fixtures. */
import {
  compile_source as compile_markdown,
  hook,
  markdown_integration as markdown_vite,
  markdown_preprocessor as markdown,
  render_source as render_markdown,
} from './markdown-helpers'
import {
  assert_ok,
  create_markdown,
  compile_markdown as compile_document,
  render_markdown as render_document,
  DiagnosticError,
  type MarkdownDocument,
} from '#lib/markdown/index.ts'
import {
  decode_source_map,
  original_position,
  source_map,
} from '#lib/markdown/source-map.ts'
import { compile, preprocess } from 'svelte/compiler'
import { heading_anchors } from '#lib/heading-anchors.ts'
import { describe, expect, test, vi } from 'vite-plus/test'
import { readFile, writeFile } from 'node:fs/promises'
import { next_task, temp_dir } from './index'
import { build } from 'vite'

const compile_page = async (
  source: string,
  options: Parameters<typeof compile_markdown>[1] = {},
) => {
  const result = await compile_markdown(source, {
    filename: `/project/page.md`,
    ...options,
  })
  compile(result.code, { generate: false })
  for (const example of result.examples) compile(example.source, { generate: false })
  return result
}

// markdown-dialect HTML without heading anchor links
const render_html = async (source: string) =>
  assert_ok(await create_markdown({ heading_links: false }).render(source))

// HTML for the markdown dialect, Svelte component source for the svelte dialect
const emit = async (document: MarkdownDocument) =>
  document.dialect === `markdown`
    ? assert_ok(await render_document(document))
    : assert_ok(await compile_document(document)).code

describe(`Markdown output`, () => {
  test.each([`markdown`, `svelte`] as const)(
    `renders one stable heading anchor in the %s dialect`,
    async (dialect) => {
      const source = `# Diatomics\n\nLiteral \uE000widgets placeholder prefix.\n\n## Explicit <a aria-hidden="true" href="#custom">custom</a>`
      const result = await emit(
        assert_ok(await create_markdown().parse(source, { dialect })),
      )
      const container = document.createElement(`main`)
      container.innerHTML = result
      const anchor = container.querySelector(`h1 a`)
      expect(anchor?.getAttribute(`href`)).toBe(`#diatomics`)
      expect(anchor?.querySelector(`svg`)).not.toBeNull()
      const cleanup = heading_anchors()(container)
      expect(container.querySelector(`h1 a`)).toBe(anchor)
      expect(container.querySelectorAll(`h2 a`)).toHaveLength(1)
      expect(container.querySelector(`h2 a`)?.getAttribute(`href`)).toBe(`#custom`)
      cleanup()
      compile(result, { generate: false })
    },
  )

  test.each([
    `<a href="/foo">\n\n## Inside\n\n</a>`,
    `<a href="/foo">\n\n<h2>Inside</h2>\n\n</a>`,
    `<h2 data-heading-anchor = "false">Inside</h2>`,
    `<h2 data-heading-anchor=false>Inside</h2>`,
    `<h2 DATA-HEADING-ANCHOR = 'false'>Inside</h2>`,
  ])(
    `omits links inside interactive containers and opted-out headings: %s`,
    async (source) => {
      const output = await compile_page(`${source}\n\n## Outside`)
      const container = document.createElement(`main`)
      container.innerHTML = output.code
      const [inside, outside] = container.querySelectorAll(`h2`)
      expect(inside.id).toBe(`inside`)
      expect(inside.querySelector(`a`)).toBeNull()
      expect(outside.querySelector(`a[data-heading-anchor]`)?.getAttribute(`href`)).toBe(
        `#outside`,
      )
    },
  )

  test.each([
    [
      `# Title\n\n**bold** and _em_ and ~~gone~~`,
      [
        `<h1 id="title">Title<a data-heading-anchor`,
        `<strong>bold</strong>`,
        `<em>em</em>`,
        `<del>gone</del>`,
      ],
    ],
    [
      `| A | B |\n| - | - |\n| 1 | 2 |\n\n- [x] Done\n- [ ] Next`,
      [`<table>`, `<td>1</td>`, `checked=""`, `disabled=""`],
    ],
    [`A & B &amp; &#123; \\{literal\\}`, [`A &amp; B &amp; &#123; &#123;literal&#125;`]],
    [
      '`a > b` `<input>` `&gt;` `&lt;input&gt;`',
      [
        `<code>a &gt; b</code>`,
        `<code>&lt;input&gt;</code>`,
        `<code>&amp;gt;</code>`,
        `<code>&amp;lt;input&amp;gt;</code>`,
      ],
    ],
    [`[link][target]\n\n[target]: /path "Title"`, [`href="/path" title="Title"`]],
    [
      `Visit <https://example.org> or <mailto:hi@example.org>`,
      [`href="https://example.org"`, `href="mailto:hi@example.org"`],
    ],
    // Autolinks keep backslashes, so escaped braces stay literal in href and text alike
    [
      `<http://a/\\{b\\}> <http://a/{b}> www.c.org/\\{d\\}`,
      [
        `<a href="http://a/%5C%7Bb%5C%7D">http://a/\\&#123;b\\&#125;</a>`,
        `<a href="http://a/{b}">http://a/{b}</a>`,
        `<a href="http://www.c.org/%5C%7Bd%5C%7D">www.c.org/\\&#123;d\\&#125;</a>`,
      ],
    ],
    // encodeURI rejects lone surrogates; browsers serialize them as U+FFFD
    [`<h2 id="x\uD800y">T</h2>`, [`href="#x%EF%BF%BDy"`]],
  ])(`renders %s`, async (source, snippets) => {
    const { code } = await compile_page(source)
    for (const snippet of snippets) expect(code).toContain(snippet)
  })

  // named references beyond the basic few must not leak their names into ids (`a-rarr-b`)
  test.each([
    [`A &rarr; B`, `A → B`, `a-b`],
    [`Na&iuml;ve`, `Naïve`, `naïve`],
    [`&frac12; cup`, `½ cup`, `½-cup`],
    [`R&amp;D`, `R&D`, `r-d`],
    [`It&#x27;s &#39;ok&#39;`, `It's 'ok'`, `it-s-ok`],
    [`A &foo; B`, `A &foo; B`, `a-foo-b`],
  ])(`heading %j has text %j and id %j`, async (heading, text, id) => {
    const { manifest } = assert_ok(
      await create_markdown().parse(`# ${heading}`, { dialect: `markdown` }),
    )
    expect(manifest.headings.map((entry) => [entry.text, entry.id])).toEqual([[text, id]])
    expect(await render_html(`# ${heading}`)).toContain(`<h1 id="${id}">`)
  })

  test(`HTML mode retains literal braces without loading Svelte semantics`, async () => {
    const { render } = create_markdown()
    expect(assert_ok(await render(`Hello {name} and <b>HTML</b>`))).toBe(
      `<p>Hello &#123;name&#125; and <b>HTML</b></p>\n`,
    )
    expect(await render_markdown(`\`{code}\` &amp;`)).toBe(
      `<p><code>&#123;code&#125;</code> &amp;</p>\n`,
    )
  })

  test.each([
    [`---\n\n**Visible**`, `<hr>\n<p><strong>Visible</strong></p>\n`],
    [
      // no setext heading: both separators stay thematic breaks
      `---\ntitle: Keep me\n---\nAfter`,
      `<hr>\n<p>title: Keep me</p>\n<hr>\n<p>After</p>\n`,
    ],
  ])(
    `preserves leading separators when frontmatter is disabled: %s`,
    async (source, expected) => {
      const engine = create_markdown({ frontmatter: false, heading_links: false })
      const document = assert_ok(await engine.parse(source, { dialect: `markdown` }))
      expect(document.metadata).toEqual({})
      expect(document.manifest.headings).toEqual([])
      expect(assert_ok(await engine.render(source))).toBe(expected)
      expect(assert_ok(await render_document(document))).toBe(expected)
    },
  )

  test.each([
    [`Before <b>bold</b> after`, `<p>Before bold after</p>\n`],
    [`<div>Hidden **block**</div>\n\nVisible`, `<p>Visible</p>\n`],
    [`Before <!-- comment --> after`, `<p>Before  after</p>\n`],
    [
      '`<b>code</b>` and [reference][target]\n\n[target]: https://example.org',
      `<p><code>&lt;b&gt;code&lt;/b&gt;</code> and <a href="https://example.org">reference</a></p>\n`,
    ],
  ])(`omits raw HTML in %s`, async (source, expected) => {
    expect(await render_markdown(source, { raw_html: `omit` })).toBe(expected)
  })

  test(`omitted HTML does not populate the manifest and requires Markdown mode`, async () => {
    const engine = create_markdown({ raw_html: `omit` })
    const source = `<div id="gone"><a href="/hidden">Hidden</a></div>\n\n# Visible\n\n[Kept](/visible)`
    const document = assert_ok(await engine.parse(source, { dialect: `markdown` }))
    expect(document.manifest.anchors.map(({ id }) => id)).toEqual([`visible`])
    expect(document.manifest.links.map(({ url }) => url)).toEqual([`/visible`])
    expect(document.manifest.text).not.toContain(`Hidden`)
    expect((await engine.parse(source)).ok).toBe(false)
  })

  test(`typography affects prose, preserving code and attributes`, async () => {
    const { code } = await compile_page(
      `"Hello" -- it's... <span title='plain'>\`"code"\`</span>`,
      { typography: true },
    )
    expect(code).toContain(`“Hello” — it’s…`)
    expect(code).toContain(`title='plain'`)
    expect(code).toContain(`<code>"code"</code>`)
    // quotes after inline content close, while ones opening a block or emphasis open
    const { code: inline } = await compile_page(
      `[Svelte](/x)'s **bold**'s \`code\`'s <b>x</b>'s {a}'s *"em"* <b>"tag"</b> a<br>"br" x<i>"y"</i> {#if a}"if"{/if} "**strong**" A&#32;**"ent"** B&nbsp;**"nb"**\n\n| "x" | it's |\n| - | - |`,
      { typography: true },
    )
    for (const snippet of [
      `</a>’s`,
      `</strong>’s`,
      `</code>’s`,
      `</b>’s`,
      `{a}’s`,
      `<em>“em”</em>`,
      `<b>“tag”</b>`,
      `<br>“br”`,
      `<i>“y”</i>`,
      `“if”`,
      `“<strong>strong</strong>”`,
      // an entity's rendered text, not its source's trailing `;`, decides the quote
      `<strong>“ent”</strong>`,
      `<strong>“nb”</strong>`,
      `<th>“x”</th>`,
      `<th>it’s</th>`,
    ])
      expect(inline).toContain(snippet)
  })
})

// Redundant and invisible syntax removed as in mdsvex's Penguin-Flavoured Markdown
describe(`Removed syntax`, () => {
  test.each([
    // setext headings: `===` is text, `---` after text a thematic break
    [`Title\n===`, `<p>Title\n===</p>\n`],
    [`Title\n---`, `<p>Title</p>\n<hr>\n`],
    // indentation means nothing: an indented block reads as it would unindented
    [`para\n\n    not code`, `<p>para</p>\n<p>not code</p>\n`],
    [
      `    # T\n\n    - a\n    - b`,
      `<h1 id="t">T</h1>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>\n`,
    ],
    [`    \`\`\`\n    x\n    \`\`\``, `<pre class="highlight"><code>x\n</code></pre>\n`],
    // an indented fence runs to its close, even through unindented lines
    [
      '    ```txt\n# literal\n```\nafter',
      `<pre class="highlight highlight-txt"><code># literal\n</code></pre>\n<p>after</p>\n`,
    ],
    [`- a\n\n      deep`, `<ul>\n<li><p>a</p>\n<p>deep</p>\n</li>\n</ul>\n`],
    // trailing-space hard breaks: only a backslash breaks a line
    [`one  \ntwo`, `<p>one  \ntwo</p>\n`],
    [`one\\\ntwo`, `<p>one<br>two</p>\n`],
    // lazy quote lines: every line of a quote starts with `>`
    [
      `> quote\nnot quote`,
      `<blockquote>\n<p>quote</p>\n</blockquote>\n<p>not quote</p>\n`,
    ],
    [`> one\n>\n> two`, `<blockquote>\n<p>one</p>\n<p>two</p>\n</blockquote>\n`],
    // closing hashes: kept as heading text; `#` alone is still an empty heading
    [`## C# ##`, `<h2 id="c">C# ##</h2>\n`],
    [`para\n#\nnext`, `<p>para</p>\n<h1></h1>\n<p>next</p>\n`],
    // a heading's blank lines still make its list loose
    [
      `- # a\n\n  text\n- c`,
      `<ul>\n<li><h1 id="a">a</h1>\n<p>text</p>\n</li>\n<li><p>c</p>\n</li>\n</ul>\n`,
    ],
  ])(`renders %j`, async (source, expected) => {
    expect(await render_html(source)).toBe(expected)
  })

  // doubling the input should about double the time (a quadratic quote scan quadrupled it).
  // Timing is load-sensitive, so opt-in: RUN_LARGE_MARKDOWN_TESTS=1 vp test run <this file>
  test.skipIf(!process.env.RUN_LARGE_MARKDOWN_TESTS)(
    `parses a long document of quotes and lists in linear time`,
    async () => {
      const engine = create_markdown({ heading_links: false })
      const once = async (source: string) => {
        const start = performance.now()
        assert_ok(await engine.render(source))
        return performance.now() - start
      }
      // the faster of two runs per size, after a warm-up, to damp runner noise
      const time = async (repeats: number) => {
        const source = `para\n\n- item\n\n> quote\n\n`.repeat(repeats)
        return Math.min(await once(source), await once(source))
      }
      await time(2000)
      // measured: 1.6-2.5 linear, 4.2 for the quadratic version (smaller inputs blur the two)
      expect((await time(12_000)) / (await time(6000))).toBeLessThan(3.2)
    },
    60_000,
  )
})

describe(`GitHub alerts`, () => {
  const alert = (kind: string, title: string, body: string) =>
    `<div class="markdown-alert markdown-alert-${kind}">\n<p class="markdown-alert-title">${title}</p>\n${body}</div>\n`

  test.each([
    [`> [!NOTE]\n> Body *text*`, alert(`note`, `Note`, `<p>Body <em>text</em></p>\n`)],
    [`> [!tip]\n> Lower case`, alert(`tip`, `Tip`, `<p>Lower case</p>\n`)],
    [
      `>[!IMPORTANT]  \n> Tight marker`,
      alert(`important`, `Important`, `<p>Tight marker</p>\n`),
    ],
    [
      `> [!WARNING]\n>\n> - one\n> - two`,
      alert(`warning`, `Warning`, `<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n`),
    ],
    [
      `> [!CAUTION]\n> First\n>\n> Second\n\nAfter`,
      `${alert(`caution`, `Caution`, `<p>First</p>\n<p>Second</p>\n`)}<p>After</p>\n`,
    ],
    // not alerts on GitHub either: text after the marker, unknown kinds, marker-only quotes
    [
      `> [!NOTE] inline\n> Body`,
      `<blockquote>\n<p>[!NOTE] inline\nBody</p>\n</blockquote>\n`,
    ],
    [`> [!TODO]\n> Body`, `<blockquote>\n<p>[!TODO]\nBody</p>\n</blockquote>\n`],
    [`> [!NOTE]`, `<blockquote>\n<p>[!NOTE]</p>\n</blockquote>\n`],
    [`> [!NOTE]\n>`, `<blockquote>\n<p>[!NOTE]</p>\n</blockquote>\n`],
    // no setext heading: `===` is the alert's text
    [`> [!NOTE]\n> ===`, alert(`note`, `Note`, `<p>===</p>\n`)],
    // indentation means nothing, so an indented top-level quote is still an alert
    [`    > [!NOTE]\n    > body`, alert(`note`, `Note`, `<p>body</p>\n`)],
    // GitHub renders alerts only at the top level
    [
      `- > [!NOTE]\n  > body`,
      `<ul>\n<li><blockquote>\n<p>[!NOTE]\nbody</p>\n</blockquote>\n</li>\n</ul>\n`,
    ],
    // marked resets state.top after a nested list, so only token depth tells the item apart
    [
      `- a\n  - b\n\n  > [!NOTE]\n  > inlist`,
      `<ul>\n<li><p>a</p>\n<ul>\n<li>b</li>\n</ul>\n<blockquote>\n<p>[!NOTE]\ninlist</p>\n</blockquote>\n</li>\n</ul>\n`,
    ],
    [
      `> > [!NOTE]\n> > body`,
      `<blockquote>\n<blockquote>\n<p>[!NOTE]\nbody</p>\n</blockquote>\n</blockquote>\n`,
    ],
    [
      `> [!NOTE]\n> > [!TIP]\n> > inner`,
      alert(`note`, `Note`, `<blockquote>\n<p>[!TIP]\ninner</p>\n</blockquote>\n`),
    ],
    // no lazy continuation (every quote line needs `>`); marker indentation and CRLF
    [`> [!NOTE]\nlazy`, `<blockquote>\n<p>[!NOTE]</p>\n</blockquote>\n<p>lazy</p>\n`],
    [`>  [!TIP]\n> body`, alert(`tip`, `Tip`, `<p>body</p>\n`)],
    [`   > [!NOTE]\n   > body`, alert(`note`, `Note`, `<p>body</p>\n`)],
    [`> [!NOTE]\r\n> body`, alert(`note`, `Note`, `<p>body</p>\n`)],
  ])(`renders %j`, async (source, expected) => {
    // title icons are checked below; here only the structure around them
    expect(
      (await render_html(source)).replaceAll(/<svg class="octicon".*?<\/svg>/gu, ``),
    ).toBe(expected)
  })

  test.each([`note`, `tip`, `important`, `warning`, `caution`])(
    `puts a decorative octicon before the %s title`,
    async (kind) => {
      const rendered = await render_html(`> [!${kind}]\n> body`)
      const title =
        /<p class="markdown-alert-title">(?<icon><svg[^>]*>.*?<\/svg>)(?<label>\w+)<\/p>/u.exec(
          rendered,
        )?.groups
      expect(title?.label).toBe(`${kind[0].toUpperCase()}${kind.slice(1)}`)
      expect(title?.icon).toMatch(
        /^<svg class="octicon" viewBox="0 0 16 16"[^>]* aria-hidden="true"><path fill="currentColor" d="M[^"]+"\/><\/svg>$/u,
      )
    },
  )

  test(`maps headings inside alerts to their source line`, async () => {
    const source = `Intro\n\n> [!NOTE]\n> ## Inside`
    const document = assert_ok(
      await create_markdown().parse(source, { dialect: `markdown` }),
    )
    const [heading] = document.manifest.headings
    expect([heading?.id, heading?.range.start.line]).toEqual([`inside`, 4])
  })
})

describe(`GitHub footnotes`, () => {
  const ref = (label: string, number: number, occurrence = 1) =>
    `<sup><a href="#fn-${label}" id="fnref-${label}${occurrence === 1 ? `` : `-${occurrence}`}" data-footnote-ref aria-describedby="footnote-label">${number}</a></sup>`
  const back = (label: string, number: number, occurrence = 1) =>
    occurrence === 1
      ? `<a href="#fnref-${label}" data-footnote-backref aria-label="Back to reference ${number}">↩</a>`
      : `<a href="#fnref-${label}-${occurrence}" data-footnote-backref aria-label="Back to reference ${number}-${occurrence}">↩<sup>${occurrence}</sup></a>`
  // [label, rendered body] per footnote, in order
  const section = (...items: [string, string][]) =>
    `<section data-footnotes class="footnotes" aria-labelledby="footnote-label">\n<span id="footnote-label" hidden>Footnotes</span>\n<ol>\n${items.map(([label, body]) => `<li id="fn-${label}">\n${body}</li>\n`).join(``)}</ol>\n</section>\n`

  test.each([
    [
      `Claim[^1].\n\n[^1]: Source.`,
      `<p>Claim${ref(`1`, 1)}.</p>\n${section([`1`, `<p>Source. ${back(`1`, 1)}</p>\n`])}`,
    ],
    // numbered by first reference, labels case-insensitive, repeats get their own back-links
    [
      `A[^b] B[^a] again[^B].\n\n[^a]: Alpha.\n[^b]: Beta.`,
      `<p>A${ref(`b`, 1)} B${ref(`a`, 2)} again${ref(`b`, 1, 2)}.</p>\n${section(
        [`b`, `<p>Beta. ${back(`b`, 1)} ${back(`b`, 1, 2)}</p>\n`],
        [`a`, `<p>Alpha. ${back(`a`, 2)}</p>\n`],
      )}`,
    ],
    // indented continuation holds paragraphs and lists; lazy lines continue a paragraph
    [
      `X[^n]\n\n[^n]: One\nlazy\n\n    Two\n\n    - item\n\nAfter`,
      `<p>X${ref(`n`, 1)}</p>\n<p>After</p>\n${section([
        `n`,
        `<p>One\nlazy</p>\n<p>Two</p>\n<ul>\n<li>item</li>\n</ul>\n<p>${back(`n`, 1)}</p>\n`,
      ])}`,
    ],
    // a footnote referenced only from another one follows it
    [
      `X[^1]\n\n[^1]: See[^2]\n[^2]: inner`,
      `<p>X${ref(`1`, 1)}</p>\n${section(
        [`1`, `<p>See${ref(`2`, 2)} ${back(`1`, 1)}</p>\n`],
        [`2`, `<p>inner ${back(`2`, 2)}</p>\n`],
      )}`,
    ],
    // a heading, quote or fence (closed only by a matching run) can't be continued lazily
    [
      `x[^n]\n\n[^n]: # Note heading\nOutside paragraph`,
      `<p>x${ref(`n`, 1)}</p>\n<p>Outside paragraph</p>\n${section([`n`, `<h1 id="note-heading">Note heading</h1>\n<p>${back(`n`, 1)}</p>\n`])}`,
    ],
    ...[
      `x[^n]\n\n[^n]: > quoted\nOutside`,
      `x[^n]\n\n[^n]: one\n\n    > quoted\nOutside`,
    ].map((source) => [
      source,
      `<p>x${ref(`n`, 1)}</p>\n<p>Outside</p>\n${section([`n`, `${source.includes(`one`) ? `<p>one</p>\n` : ``}<blockquote>\n<p>quoted</p>\n</blockquote>\n<p>${back(`n`, 1)}</p>\n`])}`,
    ]),
    // a thematic break repeats one marker and ends the definition; a mix is lazy text
    [
      `x[^n]\n\n[^n]: one\n* * *`,
      `<p>x${ref(`n`, 1)}</p>\n<hr>\n${section([`n`, `<p>one ${back(`n`, 1)}</p>\n`])}`,
    ],
    [
      `x[^n]\n\n[^n]: one\n-*-`,
      `<p>x${ref(`n`, 1)}</p>\n${section([`n`, `<p>one\n-*- ${back(`n`, 1)}</p>\n`])}`,
    ],
    [
      'x[^n]\n\n[^n]: one\n\n    ````\n    ```\n    code\nOutside',
      `<p>x${ref(`n`, 1)}</p>\n<p>Outside</p>\n${section([`n`, `<p>one</p>\n<pre class="highlight"><code>\`\`\`\ncode\n</code></pre>\n<p>${back(`n`, 1)}</p>\n`])}`,
    ],
    // as on GitHub: undefined references stay text, unreferenced definitions vanish,
    // and a definition interrupts a paragraph
    [`Undefined[^x].`, `<p>Undefined[^x].</p>\n`],
    [`Unused.\n\n[^u]: dropped`, `<p>Unused.</p>\n`],
    [
      `See[^1]\n[^1]: text`,
      `<p>See${ref(`1`, 1)}</p>\n${section([`1`, `<p>text ${back(`1`, 1)}</p>\n`])}`,
    ],
    [
      `a[^1]\n\n[^1]: one\n===`,
      `<p>a${ref(`1`, 1)}</p>\n${section([`1`, `<p>one\n=== ${back(`1`, 1)}</p>\n`])}`,
    ],
    // a definition nested in an unused one still renders
    [
      `[^1]: one\n    [^2]: nested\n\nb[^2]`,
      `<p>b${ref(`2`, 1)}</p>\n${section([`2`, `<p>nested ${back(`2`, 1)}</p>\n`])}`,
    ],
    // a definition in a list item still wraps its text in a paragraph
    [
      `- item[^1]\n\n  [^1]: in list`,
      `<ul>\n<li><p>item${ref(`1`, 1)}</p>\n</li>\n</ul>\n${section([`1`, `<p>in list ${back(`1`, 1)}</p>\n`])}`,
    ],
    // lazy lines can't continue code inside a definition
    [
      `a[^1]\n\n[^1]: one\n\n    \`\`\`\n    code\nnext line`,
      `<p>a${ref(`1`, 1)}</p>\n<p>next line</p>\n${section([`1`, `<p>one</p>\n<pre class="highlight"><code>code\n</code></pre>\n<p>${back(`1`, 1)}</p>\n`])}`,
    ],
    [`[link [^1]](/x)\n\n[^1]: n`, `<p><a href="/x">link [^1]</a></p>\n`],
  ])(`renders %j`, async (source, expected) => {
    expect(await render_html(source)).toBe(expected)
  })

  test(`keeps its ids from headings and lists footnote content in the manifest`, async () => {
    // headings whose slugs would take the footnote, reference and hidden label ids
    const source = `# fn 1\n\n# Footnote label\n\nX[^1]\n\n[^1]: A [link](/in-note).`
    const document = assert_ok(
      await create_markdown().parse(source, { dialect: `markdown` }),
    )
    expect(document.manifest.headings.map(({ id }) => id)).toEqual([
      `fn-1-1`,
      `footnote-label-1`,
    ])
    expect(document.manifest.links.map(({ url }) => url)).toContain(`/in-note`)
    expect(document.manifest.anchors.map(({ id }) => id)).toEqual([
      `fn-1-1`,
      `footnote-label-1`,
      `footnote-label`,
      `fn-1`,
      `fnref-1`,
    ])
  })

  test(`keeps footnote numbers out of heading ids and unrendered notes out of the manifest`, async () => {
    const source = `# **Title[^1]**\n\n[^1]: kept\n\n[^2]: unused [dead](/nowhere)\n\n    ## Ghost`
    const { manifest } = assert_ok(
      await create_markdown().parse(source, { dialect: `markdown` }),
    )
    expect(manifest.headings.map(({ id, text }) => [id, text])).toEqual([
      [`title`, `Title`],
    ])
    expect(manifest.links.map(({ url }) => url)).not.toContain(`/nowhere`)
  })

  // SvelteKit's prerender crawler decodeURIs every href and id and throws on a bare `%`
  test.each([
    [`50%`, `50%25`],
    [`ü`, `%C3%BC`],
  ])(`label %j gets percent-encoded hrefs and ids`, async (label, encoded) => {
    const html = await render_html(`x[^${label}]\n\n[^${label}]: note`)
    const container = document.createElement(`div`)
    container.innerHTML = html
    const hrefs = [...container.querySelectorAll(`a[href^="#"]`)].map(
      (link) => link.getAttribute(`href`) ?? ``,
    )
    expect(hrefs).toEqual([`#fn-${encoded}`, `#fnref-${encoded}`])
    const ids = [...container.querySelectorAll(`[id]`)].map(({ id }) => id)
    for (const href of hrefs) expect(ids).toContain(href.slice(1))
    for (const value of [...hrefs, ...ids]) expect(() => decodeURI(value)).not.toThrow()
  })

  test(`gives every reference a document-unique id`, async () => {
    // `[^a]`'s second reference and `[^a-2]`'s first would both be fnref-a-2
    const html = await render_html(`A[^a] again[^a] B[^a-2]\n\n[^a]: x\n[^a-2]: y`)
    const ids = [...html.matchAll(/ id="(?<id>fnref-[^"]+)"/gu)].map(
      ({ groups }) => groups?.id,
    )
    expect(ids).toEqual([`fnref-a`, `fnref-a-2`, `fnref-a-2-1`])
    expect(html).toContain(`<p>y <a href="#fnref-a-2-1" data-footnote-backref`)
  })

  test(`keeps a rendered definition nested in a dropped one whole, without duplicates`, async () => {
    const source = `Refs[^b][^c].\n\n[^a]:\n    [^b]: B\n        [^c]: [C](c)`
    const { manifest } = assert_ok(
      await create_markdown().parse(source, { dialect: `markdown` }),
    )
    expect(manifest.links.map(({ url }) => url)).toEqual([`c`])
  })

  // the footnote renders after the document, outside the block that declares `item`; block
  // tags inside strings don't count
  test.each([`items`, `['{/if}']`])(
    `rejects Svelte markup in a definition inside {#each %s}`,
    async (list) => {
      const source = `<script>let items = [1]</script>\n\n{#each ${list} as item}\nA[^n]\n\n[^n]: About {item}\n{/each}`
      const parsed = await create_markdown().parse(source, { filename: `/page.md` })
      expect(parsed.ok).toBe(false)
      if (!parsed.ok)
        expect(parsed.diagnostics).toMatchObject([
          { code: `footnote`, range: { start: { line: 6 } } },
        ])
    },
  )

  test.each([
    `a[^1]\n\n{#if true}\n[^1]: text\n{/if}`,
    `<script>const text = "{#if";</script>\n\na[^1]\n\n[^1]: About {text}`,
  ])(`accepts a definition outside Svelte markup scope: %j`, async (source) => {
    expect((await create_markdown().parse(source, { filename: `/page.md` })).ok).toBe(
      true,
    )
  })
})

describe(`Svelte integration`, () => {
  test.each([
    `{#if ready}\n# Hello {name}\n{:else}\nNope\n{/if}`,
    `{#each items as { name, value }}\n**{name}**: {value}\n{/each}`,
    `{#await promise}\nLoading\n{:then { title }}\n# {title}\n{:catch error}\n{error.message}\n{/await}`,
    '{#snippet item(value)}\n**{value}**\n{/snippet}\n{@render item(1)}',
    '{(/}/).test("}") ? `value ${1 + 2}` : "none"}',
    '<script lang="ts">let value: number = 1</script>\n\n<span title={value > 1 ? "a" : "b"}>{value}</span>\n\n<style>span { color: red }</style>',
  ])(`preserves %s`, async (source) => {
    const result = await compile_page(source)
    expect(result.map.sourcesContent).toEqual([source])
    expect(result.map.mappings).not.toBe(``)
  })

  test.each([
    [`{#each xs as n}\n- {n}\n{/each}`, [`</ul>\n{/each}`]],
    [`{#if a}\n- x\n{:else}\n1. y\n{/if}`, [`</ul>\n{:else}`, `</ol>\n{/if}`]],
    [`{#key a}\n> quote\n{/key}`, [`</blockquote>\n{/key}`]],
    [`{#if a}\n| h |\n| - |\n| 1 |\n{/if}`, [`</table>\n{/if}`]],
    [`{#if a}\npara\n{/if}`, [`</p>\n{/if}`]],
    [`{#if a}\n- x\n{@html y}\n{/if}`, [`</ul>\n{@html y}\n{/if}`]],
    [`<Wrapper>\n- x\n</Wrapper>`, [`</ul>\n</Wrapper>`]],
    [`- a\n  {#each xs as x}\n  - {x}\n  {/each}`, [`</ul>\n{/each}</li>`]],
    // Inline markup sharing a line with text stays a lazy continuation
    [`- item\n{#if a}more{/if}`, [`<li>item\n{#if a}more{/if}</li>`]],
    // quotes have no lazy lines, so the inline block line starts its own paragraph
    [`> q\n{#if a}more{/if}`, [`<p>q</p>\n</blockquote>\n<p>{#if a}more{/if}</p>`]],
    // A line closing every block it opens is inline content, not block markup
    [`{#if a}more{/if}`, [`<p>{#if a}more{/if}</p>`]],
    [`{#each xs as x}{x}{/each}`, [`<p>{#each xs as x}{x}{/each}</p>`]],
    [`{#key k}text{/key} tail`, [`<p>{#key k}text{/key} tail</p>`]],
    [`{#if a}x{:else}\\{y\\}{/if}`, [`<p>{#if a}x{:else}&#123;y&#125;{/if}</p>`]],
    [`para\n{#if a}<b>x</b>{/if}\nafter`, [`<p>para\n{#if a}<b>x</b>{/if}\nafter</p>`]],
    [
      `{#each ys as y}\n{#if a}more{/if}\n{/each}`,
      [`\n<p>{#if a}more{/if}</p>\n{/each}`],
    ],
    // A block left open stays block markup
    [`{#if a}more\n{/if}`, [`{#if a}<p>more</p>\n{/if}`]],
    // Lines inside fences are only probed, never required to be valid Svelte
    ['- a\n```\n{#if\n```', [`</ul>\n<pre`]],
  ])(`Svelte block lines end lists, quotes and tables: %j`, async (source, snippets) => {
    const { code } = await compile_page(source)
    for (const snippet of snippets) expect(code).toContain(snippet)
  })

  // alerts, footnotes and indented blocks inside Svelte blocks, with live expressions
  test.each([
    ['{#if true}\n> [!NOTE]\n> body\n{/if}', [`<p>body</p>\n</div>\n{/if}`]],
    [`<script>let name = 'x'</script>\n\n> [!TIP]\n> Hi {name}`, [`<p>Hi {name}</p>`]],
    [
      `<script>let name = 'x'</script>\n\n{#if true}\nHi[^1] {name}\n{/if}\n\n[^1]: About {name}.`,
      [`>1</a></sup> {name}`, `<p>About {name}. <a href="#fnref-1"`],
    ],
    [`a[^1]\n\n{#if true}\n[^1]: inside if\n{/if}`, [`<p>inside if <a href="#fnref-1"`]],
    [
      '{#if true}\n    ```txt\n    a {b}\n    c\n    ```\n{/if}',
      [`<code>{@html "a {b}\\nc\\n"}</code>`],
    ],
  ])(
    `compiles Svelte content in alerts, footnotes and indented blocks: %j`,
    async (source, snippets) => {
      const { code } = await compile_page(source)
      for (const snippet of snippets) expect(code).toContain(snippet)
    },
  )

  // empty blocks and blocks wrapping block-level markup at any depth stay out of <p>
  test.each([
    `{#if a}{/if}`,
    `{#if a}<div>x</div>{/if}`,
    `{#if a}<Comp />{/if}`,
    `{#if a}{#each xs as x}<div/>{/each}{/if}`,
    `{#if a}{#if b}<div>x</div>{/if}{/if}`,
  ])(`%s stays block markup`, async (source) => {
    const { code } = await compile_page(source)
    expect(code).toContain(source)
    expect(code).not.toContain(`<p>${source}`)
  })

  // a snippet nested in a <p> would be out of scope where it's rendered
  test(`a one-line snippet fails to compile instead of nesting in a paragraph`, async () => {
    await expect(
      compile_page(`{#snippet greet(n)}Hello {n}{/snippet}\n\n{@render greet('x')}`),
    ).rejects.toThrow(`Unexpected block closing tag`)
  })

  test(`frontmatter merges into a module script and remains available to the template`, async () => {
    const result = await compile_page(
      `---\ntitle: "A </script> title"\ndate: 2026-09-06\nflags: [true, false]\n---\n<script module>export const answer = 42</script>\n<script>let value = 1</script>\n\n# {metadata.title} {value}`,
    )
    expect(result.metadata).toEqual({
      title: `A </script> title`,
      date: `2026-09-06`,
      flags: [true, false],
    })
    expect(result.code.match(/<script module>/gu)).toHaveLength(1)
    expect(result.code).toContain(`export const metadata`)
    expect(result.code).not.toContain(`const { title, date, flags }`)
    const empty = await compile_page(`---\n---\n# Empty`)
    expect(empty.metadata).toEqual({})
    expect(empty.code).toContain(`export const metadata`)
    const scoped = await compile_page(
      `---\ntitle: Frontmatter\nawait: keyword\nmetadata: nested\n---\n<script>const title = "Local"</script>\n\n{title} {metadata.title} {metadata.await} {metadata.metadata}`,
    )
    expect(scoped.code).toContain(`const title = "Local"`)
    expect(scoped.code).toContain(`{metadata.title}`)
    expect(scoped.code).not.toContain(`const {`)
  })

  test(`source maps distinguish retained characters from generated markup`, async () => {
    expect(
      source_map(`abc\ndef`, `<p>abc</p>\n<p>def</p>`, `page.md`, [
        { generated: 3, original: 0, length: 3 },
        { generated: 14, original: 4, length: 3 },
      ]),
    ).toEqual({
      version: 3,
      sources: [`page.md`],
      sourcesContent: [`abc\ndef`],
      names: [],
      mappings: `GAAA,CAAC,CAAC,C;GACF,CAAC,CAAC,C`,
    })
    expect(
      source_map(`{name}`, `{name} {name}`, `page.md`, [
        { generated: 7, original: 0, length: 6 },
      ]).mappings,
    ).toBe(`OAAA,CAAC,CAAC,CAAC,CAAC,CAAC`)
    // spans over several lines, starting mid-line and mapping back to an earlier offset
    expect(
      source_map(`ab\ncd\n`, `<ab cd\n>x\ncd\n`, `page.md`, [
        { generated: 1, original: 0, length: 6 },
        { generated: 10, original: 2, length: 4 },
      ]).mappings,
    ).toBe(`CAAA,CAAC,CAAC,CACF,CAAC,CAAC;;AADA,CACF,CAAC;`)
  })

  // Escaped braces in alt text, titles and URLs stay literal while unescaped ones remain
  // live Svelte expressions
  test.each([
    [
      `[Paper]({paper.URL}) ![Image](/assets/{name}.png)\n\n[Details](<{base + '/details'}>)`,
      [`href="{paper.URL}"`, `src="/assets/{name}.png"`, `href="{base + '/details'}"`],
    ],
    [
      String.raw`![a \{b\} {c} *Hi {name}*](/x.png)`,
      [`alt="a &#123;b&#125; {c} Hi {name}"`],
    ],
    [String.raw`[l](/u "t \{c\}")`, [`title="t &#123;c&#125;"`]],
    [`[l](/u "t {c}")`, [`title="t {c}"`]],
    [`[l](/u "{a && b ? '<' : 1} &amp; }")`, [`title="{a && b ? '<' : 1} &amp; &#125;"`]],
    [String.raw`![i](/u.png "t \{c\} {d}")`, [`title="t &#123;c&#125; {d}"`]],
    [`[l][r]\n\n[r]: /u "t \\{c\\}"`, [`title="t &#123;c&#125;"`]],
    [
      `![i][R  x]\n\n[r x]: /u/\\{a\\}/{b} "\\{c\\} {d}"`,
      [`src="/u/%7Ba%7D/{b}"`, `title="&#123;c&#125; {d}"`],
    ],
    [String.raw`[a](/x/\{b\}/{c})`, [`href="/x/%7Bb%7D/{c}"`]],
    [String.raw`[a](/x/\\{b})`, [`href="/x/%5C{b}"`]],
  ])(
    `link and image attributes distinguish escaped braces: %s`,
    async (source, snippets) => {
      const { code } = await compile_page(source)
      for (const snippet of snippets) expect(code).toContain(snippet)
    },
  )

  test.each([
    `---\ntitle: A`,
    `---\n- a\n- b\n---`,
    `---\ntitle: A\ntitle: B\n---`,
    `---\nnumber: .inf\n---`,
    `{invalid`,
  ])(`reports filename for invalid input %s`, async (source) => {
    await expect(compile_markdown(source, { filename: `broken.md` })).rejects.toThrow(
      `broken.md:`,
    )
  })

  test(`preprocessor filters extensions and composes with Svelte`, async () => {
    const processor = markdown()
    expect(
      (await preprocess(`# Hello`, processor, { filename: `page.svelte` })).code,
    ).toBe(`# Hello`)
    expect(
      (await preprocess(`# Hello`, processor, { filename: `page.md` })).code,
    ).toContain(`<h1 id="hello">Hello<a data-heading-anchor`)
  })
})

describe(`code and math`, () => {
  test(`awaits custom highlighting and keeps JavaScript-like content literal`, async () => {
    const calls: string[] = []
    const result = await compile_page('```js\nconst text = `${value}`\n```', {
      highlight: async (code, lang) => {
        calls.push(lang)
        return `<b>${code}</b>`
      },
    })
    expect(calls).toEqual([`js`])
    expect(result.code).toContain(`{@html`)
    expect(result.code).toContain('`${value}`')
  })

  test(`renders math while excluding code, escapes, attributes and scripts`, async () => {
    const source =
      '<script>const currency = "$5 and $10"</script>\n\n$x^2$\n\n$$\nx+y\n$$\n\n`$code$` \\$escaped$ <span title="$attribute$">text</span>\n\n```txt\n$fenced$\n```'
    const { code } = await compile_page(source, { math: true })
    expect(code.replaceAll(`\\u003c`, `<`).match(/<math[ >]/gu)).toHaveLength(2)
    for (const literal of [`$attribute$`, `$code$`, `$escaped$`, `$fenced$`])
      expect(code).toContain(literal)
  })

  // GitHub's math syntax renders exactly like the dollar forms
  test.each([
    ['```math\n\\frac{1}{2}\n```', `$$\n\\frac{1}{2}\n$$`],
    ['~~~~ math\nx\n~~~~~', `$$\nx\n$$`],
    ['- item\n\n  ```math\n  x\n  ```', `- item\n\n  $$\n  x\n  $$`],
    ['$`e^{i\\pi}`$ and $`` a`b ``$', '$e^{i\\pi}$ and $a`b$'],
  ])(`renders GitHub math %j like %j`, async (source, dollar_form) => {
    const engine = create_markdown({ heading_links: false, math: true })
    const html = assert_ok(await engine.render(source))
    expect(html).toBe(assert_ok(await engine.render(dollar_form)))
  })

  // near misses stay text or code, as on GitHub
  test.each([
    ['$`x`', `$<code>x</code>`],
    ['`x`$', `<code>x</code>$`],
    ['\\$`x`$', `$<code>x</code>$`],
    ['$`x` b`$', `$<code>x</code> b\``],
    ['<code>$`x`$</code>', `<code>$<code>x</code>$</code>`],
    ['$``$ and $```x```$', `$<code>`],
    ['```math\nx', `<code>x\n</code>`],
    ['```math\nx\n~~~', `<code>x\n~~~\n</code>`],
    ['```math {#eq:x}\nx\n```', `<code>x\n</code>`],
  ])(`keeps %j as text or code`, async (source, expected) => {
    const engine = create_markdown({ heading_links: false, math: true })
    const html = assert_ok(await engine.render(source))
    expect(html).not.toContain(`<math`)
    expect(html).toContain(expected)
  })

  test(`keeps GitHub math syntax as code when math is off`, async () => {
    const html = assert_ok(
      await create_markdown({ heading_links: false }).render('```math\nx\n```\n\n$`x`$'),
    )
    expect(html).toBe(
      `<pre class="highlight highlight-math"><code>x\n</code></pre>\n<p>$<code>x</code>$</p>\n`,
    )
  })

  test.each([
    [`markdown`, true, `<pre class="mermaid">`],
    [`svelte`, true, `<pre class="mermaid" {@attach WidgetsMermaidDiagrams()}>`],
    [`markdown`, { theme: `forest` }, `<pre class="mermaid">`],
    [
      `svelte`,
      { theme: `forest`, flowchart: { curve: `basis` } },
      `<pre class="mermaid" {@attach WidgetsMermaidDiagrams({"theme":"forest","flowchart":{"curve":"basis"}})}>`,
    ],
    [`markdown`, false, `<pre class="highlight highlight-mermaid">`],
    [`svelte`, false, `<pre class="highlight highlight-mermaid">`],
  ] as const)(
    `%s dialect with mermaid=%o renders mermaid fences as %s`,
    async (dialect, mermaid, opening) => {
      const source =
        '```mermaid\ngraph TD\n  A{x} --> B<y>\n```\n\n```mermaid collapsible\nsequenceDiagram\n```\n\n```js\nconst a = 1\n```'
      const highlight = vi.fn((code: string, _lang: string) => `<b>${code}</b>`)
      const parsed = await create_markdown({ mermaid, highlight }).parse(source, {
        filename: `/p/page.md`,
        dialect,
      })
      const document = assert_ok(parsed)
      const output = await emit(document)
      if (dialect === `svelte`) compile(output, { generate: false })
      expect(output.split(opening)).toHaveLength(3)
      // diagrams skip the highlighter but stay ordinary fences in the manifest
      expect(highlight.mock.calls.map(([, lang]) => lang)).toEqual(
        mermaid ? [`js`] : [`mermaid`, `mermaid`, `js`],
      )
      expect(document.manifest.fences.map(({ language }) => language)).toEqual([
        `mermaid`,
        `mermaid`,
        `js`,
      ])
      if (mermaid) expect(output).toContain(`A&#123;x&#125; --&gt; B&lt;y&gt;</pre>`)
      // the Svelte dialect imports the client renderer exactly once
      expect(output.match(/from 'svelte-widgets\/markdown\/mermaid'/gu)?.length).toBe(
        dialect === `svelte` && mermaid ? 1 : undefined,
      )
    },
  )

  test.each([`markdown`, `svelte`] as const)(
    `keeps inline math in plain image alt text as authored TeX in the %s dialect`,
    async (dialect) => {
      const parsed = await create_markdown({ math: true }).parse(
        `![area $x^2$ m](/a.png)`,
        { filename: `/p/page.md`, dialect },
      )
      const output = await emit(assert_ok(parsed))
      if (dialect === `svelte`) compile(output, { generate: false })
      expect(output).toContain(`alt="area $x^2$ m"`)
      expect(output).not.toContain(`<math`)
    },
  )

  test(`?toc and ?metadata imports are plain JS modules from the current parse`, async () => {
    // Exercise the production glob parser against the actual consumer: template-valued
    // options are silently ignored by Rolldown, unlike Vite's development transform.
    const layout_file = `${process.cwd()}/src/routes/+layout.svelte`
    const layout_source = await readFile(layout_file, `utf8`)
    const output = await build({
      configFile: false,
      logLevel: `silent`,
      experimental: { importGlobRestoreExtension: true },
      plugins: [
        {
          name: `toc-layout-fixture`,
          load(id) {
            if (id === layout_file)
              return compile(layout_source, { filename: layout_file, generate: `server` })
                .js.code
            return undefined
          },
        },
      ],
      build: {
        ssr: true,
        write: false,
        minify: false,
        rolldownOptions: {
          input: layout_file,
          external: (id) => id !== layout_file,
        },
      },
    })
    if (!(`output` in output)) throw new Error(`Expected in-memory bundle`)
    const generated = output.output.find((chunk) => chunk.type === `chunk`)?.code
    expect(generated).toMatch(/from "[^"\n]+\+page\.md\?toc&lang\.md"/u)
    const directory = await temp_dir(`widgets-toc-`)
    const filename = `${directory}/page.md`
    const highlight = vi.fn((code: string) => code)
    const instance = markdown_vite({ highlight })
    const [load, resolve_id] = [
      hook(instance.plugin, `load`),
      hook(instance.plugin, `resolveId`),
    ]
    const context = {
      resolve: vi.fn(async () => ({ id: filename })),
      addWatchFile: vi.fn(),
    }
    const module_ids: string[] = []
    for (const name of [`toc`, `metadata`]) {
      const ids = await Promise.all(
        [`?${name}`, `?${name}&lang.md`, `?lang.md&${name}`].map(async (query) =>
          resolve_id(context, `./page.md${query}`, undefined, {}),
        ),
      )
      expect(new Set(ids).size).toBe(1)
      const [module_id] = ids
      if (typeof module_id !== `string`) throw new TypeError(`Expected virtual module ID`)
      expect(module_id).toMatch(/\.js$/u)
      module_ids.push(module_id)
      expect(resolve_id(context, `./data.json?${name}`, undefined, {})).toBeUndefined()
    }
    expect(new Set(module_ids).size).toBe(2)
    const resolve = vi.fn(async () => null)
    expect(await resolve_id({ resolve }, `./missing.md?toc`)).toBeUndefined()
    expect(resolve).toHaveBeenCalledWith(`./missing.md`, undefined, { skipSelf: true })
    expect(() => resolve_id(context, `./page.md?toc&metadata`, undefined, {})).toThrow(
      `Import one of ?toc or ?metadata at a time: ./page.md?toc&metadata`,
    )
    const [toc_id, metadata_id] = module_ids
    const load_json = async (module_id: string): Promise<unknown> => {
      const code = await load(context, module_id)
      if (typeof code !== `string`) throw new TypeError(`Expected JS module source`)
      return JSON.parse(code.slice(`export default `.length, -1))
    }
    for (const title of [`First`, `Changed`]) {
      await writeFile(
        filename,
        `---\ntitle: ${title}\n---\n\n## ${title}\n\n\`\`\`ts\nconst value = 1\n\`\`\``,
      )
      expect(await load_json(toc_id)).toEqual([
        { id: title.toLowerCase(), level: 2, title },
      ])
      expect(await load_json(metadata_id)).toEqual({ title })
    }
    expect(context.addWatchFile).toHaveBeenCalledWith(filename)
    expect(highlight).not.toHaveBeenCalled()
    const update = hook(instance.plugin, `hotUpdate`)
    const query_modules = module_ids.map((id) => ({ id }))
    const graph = {
      idToModuleMap: new Map(query_modules.map((module) => [module.id, module])),
      invalidateModule: vi.fn(),
    }
    expect(
      await update(
        { environment: { moduleGraph: graph } },
        { file: filename, type: `update`, modules: [], timestamp: 1 },
      ),
    ).toEqual(query_modules)
    for (const module of query_modules)
      expect(graph.invalidateModule).toHaveBeenCalledWith(module, new Set(), 1)
  })

  test.each([
    [`no frontmatter`, ``, undefined, {}],
    [`no frontmatter, validated`, ``, true, { title: `Untitled`, validated: true }],
    [
      `frontmatter, validated`,
      `---\ntitle: Page\n---\n`,
      true,
      { title: `Page`, validated: true },
    ],
  ])(
    `?metadata exports the document metadata: %s`,
    async (_label, header, validate, expected) => {
      const directory = await temp_dir(`widgets-metadata-`)
      const filename = `${directory}/page.md`
      await writeFile(filename, `${header}# Heading\n\nBody`)
      const instance = markdown_vite({
        validate_frontmatter: validate
          ? (metadata) => ({
              title: typeof metadata.title === `string` ? metadata.title : `Untitled`,
              validated: true,
            })
          : undefined,
      })
      const context = { resolve: async () => ({ id: filename }), addWatchFile: vi.fn() }
      const module_id = await hook(instance.plugin, `resolveId`)(
        context,
        `./page.md?metadata`,
        undefined,
        {},
      )
      const code = await hook(instance.plugin, `load`)(context, module_id)
      expect(code).toBe(`export default ${JSON.stringify(expected)};`)
    },
  )

  test.each([undefined, true])(
    `live examples register complete source and respect hide_style=%s`,
    async (hide_style) => {
      const on_manifest = vi.fn()
      const instance = markdown_vite({ examples: { hide_style }, on_manifest })
      const source =
        '<script module>export const value = 1</script>\n\n```svelte example id="test"\n<script>let count = 0</script>\n<button onclick={() => count++}>{count}</button>\n<style>button { color: red }</style>\n```'
      const result = await preprocess(source, instance.preprocess, {
        filename: `/project/page.md`,
      })
      compile(result.code, { generate: false })
      expect(on_manifest).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ filename: `/project/page.md` }),
      )
      expect(result.code).not.toContain(`__live_example_src`)
      expect(result.code.includes(`button { color: red }`)).toBe(!hide_style)
      expect(result.code).toContain(`<script>import`)
      const load = hook(instance.plugin, `load`)
      const module_id = /"(?<id>\/project\/page\.md\.widgets-example-[^"]+)"/u.exec(
        result.code,
      )?.[1]
      if (!module_id) throw new Error(`Missing example import`)
      const resolve_id = hook(instance.plugin, `resolveId`)
      for (const suffix of [``, `?inline&svelte&type=style&lang.css`]) {
        for (const path of [module_id, module_id.slice(`/project`.length)]) {
          expect(
            await resolve_id(
              { environment: { config: { root: `/project` } } },
              `${path}${suffix}`,
              undefined,
              {},
            ),
          ).toBe(`${module_id}${suffix}`)
        }
      }
      // A served URL can equal a different example's absolute ID when the root repeats.
      const nested_id = `/project${module_id}`
      await preprocess(source.replace(`color: red`, `color: blue`), instance.preprocess, {
        filename: `/project/project/page.md`,
      })
      const context = {
        environment: {
          mode: `dev`,
          config: { root: `/project` },
          moduleGraph: {
            urlToModuleMap: new Map([
              [module_id, { id: nested_id }],
              [module_id.slice(`/project`.length), { id: module_id }],
            ]),
          },
        },
      }
      const unknown_id = `/missing.md.widgets-example-ab-cd-0.svelte`
      for (const [path, importer, resolved] of [
        [module_id, undefined, nested_id],
        [module_id, `/project/index.html`, nested_id],
        [module_id, `/project/importer.js`, module_id],
        [module_id.slice(`/project`.length), undefined, module_id],
        // unknown IDs pass through so load() reports them as unregistered
        [unknown_id, undefined, unknown_id],
      ]) {
        const suffix = `?inline&svelte&type=style&lang.css`
        expect(await resolve_id(context, `${path}${suffix}`, importer, {})).toBe(
          `${resolved}${suffix}`,
        )
      }
      expect(await load({}, nested_id)).toMatchObject({
        code: expect.stringContaining(`color: blue`),
      })
      const loaded = await load({}, module_id)
      expect(loaded).toMatchObject({
        code: expect.stringContaining(`button { color: red }`),
        map: { sourcesContent: [expect.stringContaining(`button { color: red }`)] },
      })
      expect(await load({}, `${module_id}?svelte&type=style`)).toBeUndefined()
      await preprocess(`# Removed`, instance.preprocess, { filename: `/project/page.md` })
      expect(() => load({}, module_id)).toThrow(`not registered`)
      on_manifest.mockImplementationOnce(() => {
        throw new Error(`Manifest rejected`)
      })
      await expect(
        preprocess(`# Retry`, instance.preprocess, { filename: `/project/page.md` }),
      ).rejects.toThrow(`Manifest rejected`)
      await expect(
        preprocess(`# Retry`, instance.preprocess, { filename: `/project/page.md` }),
      ).resolves.toHaveProperty(`code`)
    },
  )

  test(`CSR examples use dynamic imports, ordinary code fences do not create components`, async () => {
    const result = await compile_page(
      '```svelte example csr\n<p>Hello</p>\n```\n\n```js example\nconst value = 1\n```',
      { examples: {} },
    )
    expect(result.examples).toHaveLength(1)
    expect(result.code).toContain(`{#await import(`)
    expect(result.code).not.toContain(`import WidgetsLiveExample`)
    await expect(
      preprocess('```svelte example\n<p>Hi</p>\n```', markdown({ examples: {} }), {
        filename: `page.md`,
      }),
    ).rejects.toThrow(`markdown_vite`)
  })

  test.each([
    `example csr="yes"`,
    `example hide_style=1`,
    `example wrapper=[1,2]`,
    `example wrapper=["pkg","not-valid-name"]`,
    `example malformed=[no]`,
    `example invalid!`,
    `example id=1`,
    `example id=""`,
    `example id="a" id="b"`,
  ])(`rejects invalid example options %s`, async (meta) => {
    await expect(
      compile_markdown(`\`\`\`svelte ${meta}\n<p>Hello</p>\n\`\`\``, { examples: {} }),
    ).rejects.toThrow(`document.md:`)
  })

  test(`concurrent highlighting keeps source order and deduplicates wrappers`, async () => {
    const slow = Promise.withResolvers<string>()
    const second = Promise.withResolvers<undefined>()
    const source =
      '```svelte example\n<p>First</p>\n```\n\n```svelte example\n<p>Second</p>\n```'
    const pending = compile_page(source, {
      examples: {},
      highlight: (code) => {
        if (code.includes(`First`)) return slow.promise
        second.resolve(undefined)
        return `<b>Second</b>`
      },
    })
    await second.promise
    slow.resolve(`<b>First</b>`)
    const result = await pending
    expect(result.examples.map(({ source: example_source }) => example_source)).toEqual([
      `<p>First</p>`,
      `<p>Second</p>`,
    ])
    expect(result.code.match(/import \{ CodeExample as/gu)).toHaveLength(1)
    expect(result.code.indexOf(result.examples[0].id)).toBeLessThan(
      result.code.indexOf(result.examples[1].id),
    )
  })

  test(`fence metadata handles delimiters and escaped quotes inside JSON values`, async () => {
    const result = await compile_page(
      '```svelte example wrapper=["./Wrapper].svelte", "Wrapper"] id="quoted\\" id"\n<p>Example</p>\n```',
      { examples: {} },
    )
    expect(result.code).toContain(`from "./Wrapper].svelte"`)
    expect(result.examples).toHaveLength(1)
  })
})

describe(`incremental Markdown compilation`, () => {
  const fence = (code: string, meta = ``) =>
    `\`\`\`svelte example ${meta}\n${code}\n\`\`\``

  // Vitest 5 names the hook defineCacheKeyGenerator, Vitest 4 its experimental_ form
  test.each([`defineCacheKeyGenerator`, `experimental_defineCacheKeyGenerator`] as const)(
    `keeps Markdown pages out of Vitest's module cache via %s`,
    (hook_name) => {
      let generator: ((module: { id: string }) => false | undefined) | undefined
      markdown_vite({ examples: {} }).plugin.configureVitest({
        [hook_name]: (callback: typeof generator) => (generator = callback),
      })
      for (const id of [`/a.md`, `/a.md?toc`]) expect(generator?.({ id })).toBe(false)
      for (const id of [`/App.svelte`, `/a.ts`])
        expect(generator?.({ id })).toBeUndefined()
      // Vitest 3 has neither hook
      expect(() =>
        markdown_vite({ examples: {} }).plugin.configureVitest({}),
      ).not.toThrow()
    },
  )

  test(`hot updates ignore unrelated and deleted inputs while retrying failed pages`, async () => {
    const docs = markdown_vite({ examples: {} })
    // preprocess skips non-Markdown and unnamed inputs
    for (const filename of [`/project/Component.svelte`, undefined]) {
      const { code } = await preprocess(`# Not a heading`, docs.preprocess, { filename })
      expect(code).toBe(`# Not a heading`)
    }
    const [update, remove] = [
      hook(docs.plugin, `hotUpdate`),
      hook(docs.plugin, `watchChange`),
    ]
    const source = fence(`<p>Fixed example</p>`, `id="fixed"`)
    const read = vi.fn(async () => source)
    const environment = {
      moduleGraph: { idToModuleMap: new Map(), invalidateModule: vi.fn() },
    }
    const hot_update = (file: string, type = `update`) =>
      update({ environment }, { file, type, read, modules: [], timestamp: 1 })
    await expect(
      hot_update(`/project/.svelte-kit/__package__/markdown/readme.md`),
    ).resolves.toBeUndefined()
    expect(read).not.toHaveBeenCalled()

    const filename = `/project/failed.md`
    await expect(
      preprocess(fence(`<p>Broken metadata</p>`, `id=""`), docs.preprocess, { filename }),
    ).rejects.toThrow(`Code fence option id`)
    await expect(hot_update(filename)).resolves.toEqual([])
    expect(read).toHaveBeenCalledOnce()
    const fixed = await preprocess(source, docs.preprocess, { filename })
    expect(fixed.code).toContain(`widgets-example-`)

    read.mockClear()
    await expect(hot_update(filename, `delete`)).resolves.toBeUndefined()
    await remove({}, filename, { event: `delete` })
    await expect(hot_update(filename)).resolves.toBeUndefined()
    expect(read).not.toHaveBeenCalled()
  })

  test(`hot updates invalidate changed and removed examples and order styles after scripts`, async () => {
    const docs = markdown_vite({ examples: {} })
    const [load, update] = [hook(docs.plugin, `load`), hook(docs.plugin, `hotUpdate`)]
    const filename = `/project/page.md`
    const kept = fence(`<p>Kept</p>`, `id="kept"`)
    const removed = fence(`<p>Removed</p>`, `id="removed"`)
    const changed = (html: string) => fence(html, `id="changed"`)
    const initial = [kept, changed(`<p>Before</p>`), removed].join(`\n\n`)
    const { code } = await preprocess(initial, docs.preprocess, { filename })
    const ids = [...new Set(code.match(/\/project\/page\.md\.widgets-[\w-]+\.svelte/gu))]
    expect(ids).toHaveLength(3)
    const style = `?svelte&type=style&lang.css`
    // styles precede scripts in the graph so the returned order relies on sorting
    const modules = [...ids.map((id) => `${id}${style}`), ...ids].map((id) => ({ id }))
    const [, changed_css, removed_css, , changed_js, removed_js] = modules
    const [page, page_style] = [{ id: filename }, { id: `${filename}${style}` }]
    const anonymous = { id: null } // virtual modules without an id count as scripts
    const environment = {
      moduleGraph: {
        idToModuleMap: new Map(modules.map((module) => [module.id, module])),
        invalidateModule: vi.fn(),
      },
    }
    for (const id of ids) await load({ environment }, id)
    const context = { file: filename, type: `update`, timestamp: 7 }
    // example modules Vite lists for the file are re-derived from the graph
    const listed = [page_style, anonymous, changed_css, page]
    const hot_update = (source: string) =>
      update({ environment }, { ...context, modules: listed, read: () => source })
    const edited = [kept, changed(`<p>After</p>`)].join(`\n\n`)
    expect(await hot_update(edited)).toEqual([
      anonymous,
      page,
      changed_js,
      page_style,
      changed_css,
    ])
    const invalidated = [changed_css, removed_css, changed_js, removed_js]
    expect(environment.moduleGraph.invalidateModule.mock.calls).toEqual(
      invalidated.map((module) => [module, new Set(), 7]),
    )
    expect(() => load({ environment }, removed_js.id)).toThrow(`not registered`)
    // a restored example was dropped from the loaded record, so it updates again even
    // though its source equals what this environment last loaded
    expect(await hot_update(`${edited}\n\n${removed}`)).toEqual([
      anonymous,
      page,
      changed_js,
      removed_js,
      page_style,
      changed_css,
      removed_css,
    ])
  })

  test.each([`C:/project/page.md`, `C:\\project\\page.md`])(
    `deleting %s removes registered modules and cached compilations`,
    async (filename) => {
      const docs = markdown_vite({ examples: {} })
      const [load, on_change] = [
        hook(docs.plugin, `load`),
        hook(docs.plugin, `watchChange`),
      ]
      const source = fence(`<p>Example</p>`, `id="example"`)
      const render = () => preprocess(source, docs.preprocess, { filename })
      const result = await render()
      const id = /"(?<id>C:\/[^"\n]+\.widgets-example-[^"\n]+)"/u.exec(result.code)?.[1]
      if (!id) throw new Error(`Missing example module`)
      // only delete events drop compiled examples
      for (const event of [`create`, `update`, `delete`]) {
        expect(await load({}, id)).toMatchObject({ code: `<p>Example</p>` })
        await on_change({}, filename, { event })
      }
      expect(() => load({}, id)).toThrow(`not registered`)
      await render()
      expect(await load({}, id)).toMatchObject({ code: `<p>Example</p>` })
    },
  )

  // a request started before closeBundle must neither repopulate the closed cache nor
  // evict the newer pending request for the same fence when it settles
  test.each([`fulfilled`, `rejected`] as const)(
    `shares pending work beyond cache capacity when a pre-closeBundle highlight is %s`,
    async (status) => {
      const [closed, other, fresh] = [0, 1, 2].map(() => Promise.withResolvers<string>())
      const highlight = vi.fn().mockResolvedValue(`uncached`)
      for (const { promise } of [closed, other, fresh])
        highlight.mockReturnValueOnce(promise)
      const docs = markdown_vite({ highlight, highlight_cache_size: 1 })
      const render = (code: string, filename: string) =>
        preprocess(`\`\`\`txt\n${code}\n\`\`\``, docs.preprocess, { filename })
      const same_before = render(`same`, `first.md`)
      const other_before = render(`other`, `second.md`)
      const same_shared = render(`same`, `third.md`)
      await vi.waitFor(() => expect(highlight).toHaveBeenCalledTimes(2))
      await hook(docs.plugin, `closeBundle`)({})
      const same_after = render(`same`, `fourth.md`)
      await vi.waitFor(() => expect(highlight).toHaveBeenCalledTimes(3))
      if (status === `fulfilled`) closed.resolve(`closed`)
      else closed.reject(new Error(`closed build failed`))
      const settled = await Promise.allSettled([same_before, same_shared])
      expect(settled.map((result) => result.status)).toEqual([status, status])
      other.resolve(`other`)
      await other_before
      await render(`other`, `fifth.md`)
      expect(highlight).toHaveBeenCalledTimes(4)
      const same_later = render(`same`, `sixth.md`)
      // let the new request reach the highlighter before the shared one settles
      await next_task()
      fresh.resolve(`fresh`)
      for (const { code } of await Promise.all([same_after, same_later]))
        expect(code).toContain(`fresh`)
      expect(highlight).toHaveBeenCalledTimes(4)
    },
  )

  test(`an obsolete compilation failing late keeps the newer cached result`, async () => {
    const old_highlight = Promise.withResolvers<string>()
    const highlight = vi.fn((code: string) =>
      code === `old` ? old_highlight.promise : `<b>${code}</b>`,
    )
    const docs = markdown_vite({ highlight, highlight_cache_size: 0 })
    const render = (code: string) =>
      preprocess(`\`\`\`txt\n${code}\n\`\`\``, docs.preprocess, { filename: `page.md` })
    const stale = render(`old`)
    await vi.waitFor(() => expect(highlight).toHaveBeenCalledOnce())
    await expect(render(`new`)).resolves.toHaveProperty(`code`)
    old_highlight.reject(new Error(`stale failure`))
    await expect(stale).rejects.toThrow(`stale failure`)
    await render(`new`)
    expect(highlight.mock.calls.map(([code]) => code)).toEqual([`old`, `new`])
  })

  test(`example identities survive prose, preceding fences and explicit-id edits`, async () => {
    const source = fence(`<p>Original</p>`)
    const initial = await compile_page(source, { examples: {} })
    const edited = await compile_page(
      `# New prose\n\n${fence(`<b>New example</b>`)}\n\n${source}`,
      { examples: {} },
    )
    expect(edited.examples[1].id).toBe(initial.examples[0].id)
    expect(edited.code).toContain(`<h1 id="new-prose">New prose<a data-heading-anchor`)
    const duplicates = await compile_page(`${source}\n\n${source}`, { examples: {} })
    expect(new Set(duplicates.examples.map(({ id }) => id)).size).toBe(2)
    const named = await compile_page(fence(`<p>First</p>`, `id="counter"`), {
      examples: {},
    })
    const renamed = await compile_page(fence(`<p>Changed</p>`, `id="counter"`), {
      examples: {},
    })
    expect(renamed.examples[0].id).toBe(named.examples[0].id)
    await expect(
      compile_page(
        `${fence(`<p>First</p>`, `id="counter"`)}\n\n${fence(`<p>Second</p>`, `id="counter"`)}`,
        { examples: {} },
      ),
    ).rejects.toThrow(`Duplicate example id: counter`)
  })

  test(`shares concurrent highlight work, reuses unchanged fences, and evicts least-recently-used entries`, async () => {
    const highlight = vi.fn(
      async (code: string, language: string) => `${language}:${code}`,
    )
    const docs = markdown_vite({ highlight, highlight_cache_size: 2 })
    const render = (code: string, filename = `page.md`) =>
      preprocess(`\`\`\`txt\n${code}\n\`\`\``, docs.preprocess, { filename })
    await Promise.all([render(`first`), render(`first`, `other.md`)])
    expect(highlight).toHaveBeenCalledTimes(1)
    await render(`second`)
    await render(`first`)
    await render(`third`)
    await render(`second`)
    expect(highlight.mock.calls.map(([code]) => code)).toEqual([
      `first`,
      `second`,
      `third`,
      `second`,
    ])
    await preprocess(`# Prose changed\n\n\`\`\`txt\nsecond\n\`\`\``, docs.preprocess, {
      filename: `page.md`,
    })
    expect(highlight).toHaveBeenCalledTimes(4)
    await hook(docs.plugin, `closeBundle`)({})
    await render(`second`)
    expect(highlight).toHaveBeenCalledTimes(5)
  })

  test(`retries rejected highlights and validates cache configuration`, async () => {
    const highlight = vi
      .fn()
      .mockRejectedValueOnce(new Error(`temporary failure`))
      .mockResolvedValue(`ok`)
    const docs = markdown_vite({ highlight })
    const source = '```txt\nsource\n```'
    const render = () => preprocess(source, docs.preprocess, { filename: `page.md` })
    await expect(render()).rejects.toThrow(`temporary failure`)
    const update = hook(docs.plugin, `hotUpdate`)
    const environment = { moduleGraph: { idToModuleMap: new Map() } }
    await update(
      { environment },
      {
        file: `page.md`,
        type: `update`,
        read: async () => source,
        modules: [],
        timestamp: 0,
      },
    )
    await expect(render()).resolves.toMatchObject({ code: expect.stringContaining(`ok`) })
    expect(highlight).toHaveBeenCalledTimes(2)
    for (const value of [-1, 1.5, Infinity, NaN])
      expect(() => markdown_vite({ highlight_cache_size: value })).toThrow(
        `highlight_cache_size`,
      )
    const uncached = markdown_vite({ highlight, highlight_cache_size: 0 })
    await preprocess('```txt\nsource\n```\n\n```txt\nsource\n```', uncached.preprocess, {
      filename: `other.md`,
    })
    expect(highlight).toHaveBeenCalledTimes(4)
  })
})

describe(`document pipeline`, () => {
  test(`published documents and emitted artifacts own deeply immutable data`, async () => {
    const input = { title: `Guide`, nested: { tags: [`original`] } }
    const engine = create_markdown({ examples: {}, validate_frontmatter: () => input })
    const document = assert_ok(
      await engine.parse(`# Heading\n\n\`\`\`svelte example\n<p>Demo</p>\n\`\`\``),
    )
    input.nested.tags.push(`external`)
    expect(document.metadata.nested.tags).toEqual([`original`])
    expect(document.metadata).toBe(document.manifest.metadata)
    expect(Object.isFrozen(document)).toBe(true)
    expect(Reflect.set(document.metadata.nested.tags, `0`, `changed`)).toBe(false)
    expect(Reflect.set(document.manifest.headings[0], `text`, `changed`)).toBe(false)
    expect(Reflect.set(document.manifest.headings[0].range.start, `offset`, 100)).toBe(
      false,
    )
    expect(Reflect.set(document.manifest.fences[0].line_positions[0], `line`, 100)).toBe(
      false,
    )
    expect(() =>
      Reflect.apply(Array.prototype.pop, document.manifest.headings, []),
    ).toThrow(TypeError)
    const first = assert_ok(await compile_document(document))
    expect(Reflect.set(first, `code`, `changed`)).toBe(false)
    expect(Reflect.set(first.map.sources, `0`, `changed`)).toBe(false)
    expect(Reflect.set(first.examples[0], `source`, `changed`)).toBe(false)
    const second = assert_ok(await compile_document(document))
    expect(second).toEqual(first)
    expect(second.manifest).toBe(document.manifest)
    expect(second.metadata).toBe(document.metadata)
    expect(second.manifest.headings[0].text).toBe(`Heading`)
    expect(second.code).toContain(`<h1 id="heading">Heading<a data-heading-anchor`)
  })

  test(`decoded maps preserve gaps, duplicate columns, other sources, and signed deltas`, () => {
    const decoded = decode_source_map(`AAAA,AACA,C;ACCA,EDDA;`)
    expect(original_position(decoded, 0, -1)).toBeUndefined()
    expect(original_position(decoded, 0, 0)).toEqual({ line: 1, column: 0 })
    expect(original_position(decoded, 0, 1)).toBeUndefined()
    expect(original_position(decoded, 1, 0)).toBeUndefined()
    expect(original_position(decoded, 1, 2)).toEqual({ line: 1, column: 0 })
    expect(original_position(decoded, 1, 100)).toEqual({ line: 1, column: 0 })
    expect(original_position(decoded, 2, 0)).toBeUndefined()
    expect(original_position(decoded, 3, 0)).toBeUndefined()
    for (const mappings of [`!`, `g`, `AA`, `D`])
      expect(() => decode_source_map(mappings)).toThrow(/source-map/u)
  })

  test(`deferred rendering owns its options, including nested math and citation data`, async () => {
    const { default: temml } = await import('temml')
    const macros: Record<string, string | object> = { '\\value': `x` }
    temml.renderToString(`\\gdef\\stored{z}`, { macros })
    const options = {
      typography: false,
      math: { macros, trust: () => false },
      references: {
        bibliography: {
          paper: { title: `Original paper`, authors: [`Original author`] },
        },
      },
      highlight: vi.fn(async () => `original highlight`),
    }
    const engine = create_markdown(options)
    const source = `"Hello" $\\value$ $\\stored$ [@paper]\n\n\`\`\`txt\ncode\n\`\`\``
    const first = assert_ok(await engine.parse(source, { dialect: `markdown` }))
    options.typography = true
    options.math.macros[`\\value`] = `y`
    options.references.bibliography.paper.title = `Changed paper`
    options.references.bibliography.paper.authors[0] = `Changed author`
    const original_highlight = options.highlight
    options.highlight = vi.fn(async () => `changed highlight`)
    const second = assert_ok(await engine.parse(source, { dialect: `markdown` }))
    const first_html = assert_ok(await render_document(first))
    const second_html = assert_ok(await render_document(second))
    for (const text of [
      `&quot;Hello&quot;`,
      `Original paper`,
      `Original author`,
      `original highlight`,
      `<mi>x</mi>`,
      `<mi>z</mi>`,
    ])
      expect(first_html).toContain(text)
    for (const text of [
      `“Hello”`,
      `Changed paper`,
      `Changed author`,
      `changed highlight`,
      `<mi>y</mi>`,
    ])
      expect(second_html).toContain(text)
    expect(original_highlight).toHaveBeenCalledTimes(1)
    expect(options.highlight).toHaveBeenCalledTimes(1)
  })

  test(`analysis defers highlighting and emission is shared across concurrent callers`, async () => {
    const highlight = vi.fn(async (code: string) => code)
    const engine = create_markdown({
      highlight,
      examples: {},
      validate_frontmatter: (metadata) => ({ title: String(metadata.title) }),
    })
    const document = assert_ok(
      await engine.parse(
        '---\ntitle: Guide\n---\n# Guide\n\n```svelte example id="demo"\n<p>Demo</p>\n```',
        { filename: 'guide.md' },
      ),
    )
    expect(highlight).not.toHaveBeenCalled()
    expect(document.manifest.fences).toHaveLength(1)
    expect(document.metadata).toEqual({ title: `Guide` })
    const results = await Promise.all([
      compile_document(document),
      compile_document(document),
    ])
    expect(highlight).toHaveBeenCalledTimes(1)
    for (const result of results) {
      const output = assert_ok(result)
      expect(output.manifest).toBe(document.manifest)
      expect(output.examples).toHaveLength(1)
      expect(output.code).toContain('<h1 id="guide">Guide<a data-heading-anchor')
    }
    const bad = await engine.parse('```svelte example csr="yes"\n<p/>\n```', {
      filename: 'bad.md',
    })
    expect(bad).toMatchObject({
      ok: false,
      diagnostics: [{ code: `fence`, range: { start: { filename: `bad.md`, line: 1 } } }],
    })
    expect(highlight).toHaveBeenCalledTimes(1)
    expect(() => assert_ok(bad)).toThrow(DiagnosticError)
    expect(await engine.render(`---\n`, { filename: `bad.md` })).toMatchObject({
      ok: false,
      diagnostics: [{ code: `frontmatter`, range: { start: { filename: `bad.md` } } }],
    })
  })

  test(`dialects fail explicitly and highlighter failures retain every fence range`, async () => {
    const engine = create_markdown({
      highlight: () => {
        throw new Error(`Highlight unavailable`)
      },
    })
    const source = '```js\none\n```\n\n```js\ntwo\n```'
    const document = assert_ok(await engine.parse(source, { filename: `broken.md` }))
    const output = await compile_document(document)
    expect(output.ok).toBe(false)
    expect(await engine.render(source, { filename: `broken.md` })).toEqual(output)
    expect(
      output.diagnostics.map(({ code, range }) => [
        code,
        range.start.line,
        range.end.offset,
      ]),
    ).toEqual([
      [`highlight`, 1, 13],
      [`highlight`, 5, source.length],
    ])
    expect(await render_document(document)).toMatchObject({
      ok: false,
      diagnostics: [{ code: `dialect` }],
    })
    const html_document = assert_ok(
      await create_markdown().parse(`# Title {literal}`, { dialect: `markdown` }),
    )
    expect(assert_ok(await render_document(html_document))).toContain(
      `&#123;literal&#125;`,
    )
    expect(await compile_document(html_document)).toMatchObject({
      ok: false,
      diagnostics: [{ code: `dialect` }],
    })
  })

  test.each([
    ['{name} and {name}', [0, 11]],
    ['> {name}\n>\n> {name}', [2, 13]],
    ['`{name}` then {name}', [14]],
    ['[Link]({name}) ![Image]({name})', [7, 24]],
  ])(`maps each authored expression separately in %s`, async (source, offsets) => {
    const document = assert_ok(
      await create_markdown().parse(source, { filename: `repeated.md` }),
    )
    const output = assert_ok(await compile_document(document))
    const matches = [...output.code.matchAll(/\{name\}/gu)]
    expect(matches).toHaveLength(offsets.length)
    expect(output.map).toEqual(
      source_map(
        source,
        output.code,
        `repeated.md`,
        matches.map((match, idx) => ({
          generated: match.index,
          original: offsets[idx],
          length: 6,
        })),
      ),
    )
  })
})

test.each([`---\n`, `---  \r\n`, `\uFEFF---  \r\n`])(
  `YAML diagnostic offsets preserve the authored header %j`,
  async (header) => {
    const source = `${header}title: one\r\ntitle: two\r\n---\r\n# Page`
    const result = await create_markdown().parse(source, { filename: `metadata.md` })
    expect(result).toMatchObject({
      ok: false,
      diagnostics: [
        {
          code: `frontmatter`,
          range: {
            start: {
              filename: `metadata.md`,
              line: 3,
              column: 1,
              offset: source.indexOf(`title: two`),
            },
          },
        },
      ],
    })
  },
)
