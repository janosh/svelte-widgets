import { sanitize_html, sanitize_html_ssr, sanitize_svg } from '#lib/sanitize.ts'
import type * as Sanitize from '#lib/sanitize.ts'
import DOMPurify from 'dompurify'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vite-plus/test'

// happy-dom implements `nodeName` per subclass and its base Node.prototype getter returns ''.
// DOMPurify >= 3.4.13 reads nodeName through that base getter (so a clobbering child named
// "nodeName" cannot shadow it), which makes every element look like an unknown tag here and
// the sanitizer strip all markup. Dispatch the base getter to the subclass getter instead;
// browsers and jsdom define it once on Node.prototype and need nothing. Delete once
// https://github.com/capricorn86/happy-dom/issues/2182 is fixed (its NodeIterator also stops
// after a removal, https://github.com/capricorn86/happy-dom/issues/2310, which DOMPurify's
// element-dropping paths hit; these tests only exercise ours with allowed markup).
// Test files share one window, so the getter is put back when this file finishes.
const node_proto = Node.prototype
const base_node_name = Object.getOwnPropertyDescriptor(node_proto, `nodeName`)
beforeAll(() => {
  const base_getter = base_node_name?.get
  if (!base_getter) throw new Error(`expected a nodeName getter on Node.prototype`)
  Object.defineProperty(node_proto, `nodeName`, {
    configurable: true,
    get(this: Node): string {
      for (
        let proto = Object.getPrototypeOf(this);
        proto && proto !== node_proto;
        proto = Object.getPrototypeOf(proto)
      ) {
        const getter = Object.getOwnPropertyDescriptor(proto, `nodeName`)?.get
        if (getter) return getter.call(this)
      }
      return base_getter.call(this)
    },
  })
})
afterAll(() => {
  if (base_node_name) Object.defineProperty(node_proto, `nodeName`, base_node_name)
})

// XSS payloads that must never survive any sanitizer
const XSS_PAYLOADS = [
  `<script>alert('xss')</script>`,
  `<img src=x onerror=alert(1)>`,
  `<svg onload=alert(1)>`,
  `<iframe src="javascript:alert(1)"></iframe>`,
  `<b onclick=alert(1)>bold</b>`,
  `<a href="javascript:alert(1)">click</a>`,
  `<a href="data:text/html,<script>alert(1)</script>">click</a>`,
  `<div><script>alert(1)</script></div>`,
  `<object data="data:text/html,<script>alert(1)</script>"></object>`,
  `<embed src="javascript:alert(1)">`,
  `<form action="javascript:alert(1)"><input type=submit></form>`,
  `<meta http-equiv="refresh" content="0;url=javascript:alert(1)">`,
  `<base href="javascript:alert(1)">`,
  `<details open ontoggle=alert(1)>`,
  `<body onload=alert(1)>`,
  `<input onfocus=alert(1) autofocus>`,
  `<marquee onstart=alert(1)>`,
  `<template><script>alert(1)</script></template>`,
  `<math><mi href="javascript:alert(1)">x</mi></math>`,
  `<svg><foreignObject><body onload=alert(1)></body></foreignObject></svg>`,
]

function assertNoXss(result: string): void {
  expect(result).not.toContain(`<script`)
  expect(result).not.toMatch(/on\w+\s*=/i)
  expect(result).not.toMatch(/javascript:/i)
  expect(result).not.toMatch(/\bdata:[^,]*,/i)
  expect(result).not.toContain(`<iframe`)
  expect(result).not.toContain(`<object`)
  expect(result).not.toContain(`<embed`)
  expect(result).not.toContain(`<meta`)
  expect(result).not.toContain(`<base`)
  expect(result).not.toContain(`<template`)
  expect(result).not.toContain(`<form`)
}

describe(`sanitize_html`, () => {
  test.each(XSS_PAYLOADS)(`strips XSS from: %s`, (payload) => {
    assertNoXss(sanitize_html(payload))
  })

  test.each([
    [`bold`, `<b>bold</b>`],
    [`italic`, `<i>italic</i>`],
    [`emphasis`, `<em>emphasis</em>`],
    [`strong`, `<strong>strong</strong>`],
    [`subscript`, `<sub>2</sub>`],
    [`superscript`, `<sup>3+</sup>`],
    [`code`, `<code>x = 1</code>`],
    [`span with class`, `<span class="formula">H<sub>2</sub>O</span>`],
    [`span with title`, `<span title="tooltip">text</span>`],
    [`line break`, `text<br>more`],
    [`small`, `<small>footnote</small>`],
  ])(`preserves safe %s`, (_name, input) => {
    expect(sanitize_html(input)).toBe(input)
  })

  // links survive unchanged apart from noopener, merged into any rel already present
  test.each([
    [`<a href="/materials/mp-123" target="_blank">mp-123</a>`, [`noopener`]],
    [`<a href="/x" rel="noreferrer">x</a>`, [`noopener`, `noreferrer`]],
  ])(`preserves safe link %s with rel tokens %j`, (input, rel_tokens) => {
    const result = sanitize_html(input)
    const rel = /rel="(?<rel>[^"]+)"/.exec(result)?.groups?.rel.split(/\s+/)
    expect(rel?.toSorted()).toEqual(rel_tokens)
    const without_rel = (html: string) => html.replace(/ rel="[^"]*"/, ``)
    expect(without_rel(result)).toBe(without_rel(input))
  })

  test.each([
    [
      `safe color`,
      `<span style="color: red">x</span>`,
      `<span style="color: red">x</span>`,
    ],
    [
      `safe multi`,
      `<span style="font-weight: bold; color: blue">x</span>`,
      `<span style="font-weight: bold; color: blue">x</span>`,
    ],
    [`dangerous bg`, `<span style="background: url(evil)">x</span>`, `<span>x</span>`],
    [
      `dangerous position`,
      `<span style="position: fixed; top: 0">x</span>`,
      `<span>x</span>`,
    ],
    [
      `mixed safe and unsafe content`,
      `<b>bold</b><script>alert(1)</script><sub>2</sub>`,
      `<b>bold</b><sub>2</sub>`,
    ],
    // every wrapper survives intact, only the script leaf is removed
    [
      `deeply nested script`,
      `<b><i><span><em><strong><script>alert(1)</script></strong></em></span></i></b>`,
      `<b><i><span><em><strong></strong></em></span></i></b>`,
    ],
  ])(`filters %s`, (_name, input, expected) => {
    expect(sanitize_html(input)).toBe(expected)
  })

  test.each([`img`, `div`, `p`, `h1`, `table`, `video`, `audio`])(
    `strips non-allowed <%s> tag`,
    (tag) => {
      expect(sanitize_html(`<${tag}>content</${tag}>`)).not.toContain(`<${tag}`)
    },
  )

  test.each([
    [`empty`, ``, ``],
    [`whitespace`, `   `, `   `],
    [`null`, null, ``],
    [`undefined`, undefined, ``],
    [`zero`, 0, `0`],
    [`float`, 42.5, `42.5`],
    [`boolean`, true, `true`],
    [`NaN`, NaN, `NaN`],
  ] as const)(`handles %s input → "%s"`, (_name, input, expected) => {
    expect(sanitize_html(input)).toBe(expected)
  })

  test.each([
    [`malicious toString()`, { toString: (): string => `<script>alert(1)</script>` }],
    [`double-encoded entities`, `<img src=x onerror=&#97;&#108;&#101;&#114;&#116;(1)>`],
    [`null byte injection`, `<scr\u0000ipt>alert(1)</script>`],
  ] as const)(`bypass attempt: %s`, (_name, input) => {
    assertNoXss(sanitize_html(input))
  })

  // Strings with no `<`, or only inert markup, bypass DOMPurify entirely. These pin that
  // shortcut to what the sanitizer it skips would have returned, including the characters an
  // HTML serializer would escape (`>`, `&`, nbsp) if the input ever reached the parser. For
  // markup-free input it never does: DOMPurify returns `dirty` itself on the same
  // indexOf('<') check, so equality here holds in any host, not just happy-dom.
  const inert_inputs = [
    `Density (g/cm³)`,
    `He said "hi" — it's fine`,
    `a > b`,
    `AT&T`,
    `&lt;script&gt;alert(1)&lt;/script&gt;`, // entities decode to text, never re-parse as tags
    `nbsp\u00A0separated`,
    `   `,
    // balanced attribute-free allowlisted tags are a fixed point of DOMPurify too
    `Li<sub>2</sub>O`,
    `x<sup>2</sup> <b><i>bold</i></b><br>next <span>a</span><code>b</code>`,
  ]
  // ...but these must take the DOMPurify path, as its round trip would rewrite them
  const rewritten_markup = [
    `<b>unclosed`,
    `<b><i>misnested</b></i>`,
    `<SUB>2</SUB>`,
    `<sub>a & b</sub>`,
    `<sub>a\u00A0b</sub>`,
    `<br/>`,
    `</br>`,
    `<div>block</div>`,
    // the parser drops a leading run of whitespace holding \f; Blink re-parents deep nesting
    `\f<b>x</b>`,
    ` \fx<b>y</b>`,
    `${`<b>`.repeat(33)}x${`</b>`.repeat(33)}`,
    // links DOMPurify would edit: rel gains noopener, unsafe hrefs and URI-like targets
    // go, style is filtered, values are trimmed, a nested link closes the outer one
    `<a href="#mp-1">mp-1</a>`,
    `<a href="#a" rel="noreferrer">a</a>`,
    `<a href="javascript:alert(1)" rel="noopener">x</a>`,
    `<a href="//evil.com" rel="noopener">x</a>`,
    `<a href="#a" target="a: b" rel="noopener">x</a>`,
    `<a href="#a" rel="noopener" style="color: red">x</a>`,
    `<a href="#a" rel="noopener" onclick="alert(1)">x</a>`,
    `<a href="#a" rel="noopener"><a href="#b" rel="noopener">b</a></a>`,
    `<a title=" docs">x</a>`,
    `<a class="link\v">x</a>`,
    `<a title="a\u3000">x</a>`,
    `<a title="a" title="b">x</a>`,
  ]
  // entry links as tables render them pass through as written (fuzzed against DOMPurify in
  // real browsers; happy-dom's default config would drop `target`, so identity is asserted)
  const inert_links = [
    `<a href="#mp-1-GGA+U" target="_blank" rel="noopener">mp-1-GGA+U</a>`,
    `<a href="https://materialsproject.org/materials/mp-1" rel="noopener noreferrer">mp-1</a>`,
    `see <a href="/docs" title="docs" class="link" rel="noopener">docs</a>`,
    `<a>anchor</a>`,
  ]

  test.each(inert_inputs)(`matches DOMPurify output for %s`, (input) => {
    expect(sanitize_html(input)).toBe(DOMPurify().sanitize(input))
  })

  // Equality alone would still pass if the shortcut were deleted, so assert the bypass:
  // inert input must never reach the sanitizer, other markup must always reach it.
  test(`skips DOMPurify for inert input and uses it otherwise`, async () => {
    vi.resetModules()
    const sanitize_spy = vi.fn((html: string) => html)
    vi.doMock(`dompurify`, () => ({
      default: () => ({ sanitize: sanitize_spy, addHook: () => {} }),
    }))
    try {
      const { sanitize_html: fresh_sanitize } = await import(`#lib/sanitize.ts`)
      for (const input of [...inert_inputs, ...inert_links]) {
        expect(fresh_sanitize(input)).toBe(input)
      }
      expect(sanitize_spy).not.toHaveBeenCalled()

      for (const input of rewritten_markup) {
        sanitize_spy.mockClear()
        fresh_sanitize(input)
        expect(sanitize_spy, input).toHaveBeenCalled()
      }
    } finally {
      vi.doUnmock(`dompurify`)
      vi.resetModules()
    }
  })
})

describe(`sanitize_svg`, () => {
  test.each(XSS_PAYLOADS)(`strips XSS from: %s`, (payload) => {
    assertNoXss(sanitize_svg(payload))
  })

  test.each([
    [`dx/dy`, `<tspan dx="2" dy="5">text</tspan>`],
    [`fill/font-weight`, `<tspan fill="red" font-weight="bold">Fe</tspan>`],
  ])(`preserves tspan with %s`, (_name, input) => {
    expect(sanitize_svg(input)).toBe(input)
  })

  test.each([
    [`<circle cx="10" r="5" />`, ``],
    [`<rect width="10" height="10" />`, ``],
    [`<path d="M0 0" />`, ``],
    [`<script>alert(1)</script>`, ``],
    [``, ``],
    [`<tspan onclick="alert(1)">x</tspan>`, `<tspan>x</tspan>`],
  ])(`strips non-text tags and unsafe attributes: %s -> %s`, (input, expected) => {
    expect(sanitize_svg(input)).toBe(expected)
  })
})

// === SSR (no browser DOM) ===

const without_browser_dom = async <T>(
  run: (sanitizers: typeof Sanitize) => T | Promise<T>,
): Promise<T> => {
  const win = globalThis.window
  try {
    // @ts-expect-error - SSR simulation
    globalThis.window = undefined
    vi.resetModules()
    return await run(await import(`#lib/sanitize.ts`))
  } finally {
    globalThis.window = win
    vi.resetModules()
  }
}

describe(`sanitizers without a browser DOM`, () => {
  test(`provides byte-identical HTML for SSR and the first client render`, async () => {
    const input = `A & B<br><strong>safe</strong><script>alert(1)</script>`
    const initial_client_html = sanitize_html_ssr(input)
    assertNoXss(initial_client_html)
    await without_browser_dom(({ sanitize_html: server_sanitize }) => {
      expect(server_sanitize(input)).toBe(initial_client_html)
    })
  })

  test(`allowlists formula HTML on SSR (no raw passthrough)`, async () => {
    await without_browser_dom(async ({ sanitize_html: sanitize }) => {
      expect(globalThis.window).toBeUndefined()
      await Promise.resolve()
      expect(globalThis.window).toBeUndefined()
      expect(sanitize(`Li<sub>2</sub>O`)).toBe(`Li<sub>2</sub>O`)
      expect(sanitize(`Li<sub>2</sub>O<script>alert(1)</script>`)).toBe(`Li<sub>2</sub>O`)
    })
    expect(globalThis.window).toBeDefined()
  })

  test(`sanitize_svg strips XSS on SSR instead of returning markup unchanged`, async () => {
    await without_browser_dom((sanitizers) => {
      const { sanitize_svg: ssr_sanitize_svg } = sanitizers
      expect(
        ssr_sanitize_svg(`<path d="M0 0" /><script>alert(1)</script>`),
      ).not.toContain(`script`)
      expect(ssr_sanitize_svg(`<path d="M0 0" onclick="alert(1)"></path>`)).not.toContain(
        `onclick`,
      )
    })
  })
})

// An unterminated tag is never matched by a tag regex needing a closing `>`, but SSR emits it
// mid-page where the following markup supplies the `>`: `<img src=x onerror=alert(1)` would
// become a live img with a working handler.
describe(`sanitize_html_ssr escapes unterminated markup`, () => {
  test.each([
    `<img src=x onerror=alert(1)`,
    `<script src=//evil.example/x.js`,
    `<svg/onload=alert(1)`,
    `<iframe srcdoc=<script>`,
  ])(`neutralises %s`, (payload) => {
    const sanitized = sanitize_html_ssr(payload)
    expect(sanitized).not.toContain(`<`)
    // parsed where SSR actually puts it: inside a page, with markup following
    const page = `<!doctype html><html><body><span>${sanitized}</span><p>rest</p></body></html>`
    const doc = new DOMParser().parseFromString(page, `text/html`)
    expect(doc.querySelectorAll(`img, script, svg, iframe`)).toHaveLength(0)
  })

  test(`still passes allowlisted tags through`, () => {
    expect(sanitize_html_ssr(`<b>bold</b> and <i>it</i>`)).toBe(
      `<b>bold</b> and <i>it</i>`,
    )
    expect(sanitize_html_ssr(`plain & text > here`)).toBe(`plain & text > here`)
    // unsafe declarations drop, and a style with none left drops entirely
    expect(
      sanitize_html_ssr(
        `<span style="color: red; position: fixed">x</span><i style="top: 0">y</i>`,
      ),
    ).toBe(`<span style="color: red">x</span><i>y</i>`)
  })

  // a `[^>]*` scan from every unterminated `<` makes a run of them quadratic
  test(`stays linear on a long run of unterminated tags`, () => {
    const timings = [10_000, 20_000, 40_000].map((count) => {
      const start = performance.now()
      sanitize_html_ssr(`<a`.repeat(count))
      return performance.now() - start
    })
    expect(Math.max(...timings)).toBeLessThan(100) // quadratic would put 40k well past this
  })

  // A lazy `[\s\S]*?` scan from every unclosed `<script>` / `<!--` to the end of input, and
  // a backtracking tag-name/attribute split on `<a-a-a…`, made these quadratic (128 KB of
  // `<script>` took 175 ms, 200 KB of `a-` 15 s)
  test.each([`<script>`, `<style x>`, `<!--`, `<a-`, `a-`, `<b:`, `<script></script `])(
    `stays linear on 200 KB of %j`,
    (unit) => {
      const input =
        (unit === `a-` ? `<` : ``) + unit.repeat(Math.ceil(200_000 / unit.length))
      const start = performance.now()
      const sanitized = sanitize_html_ssr(input)
      expect(performance.now() - start).toBeLessThan(200)
      expect(sanitized).not.toMatch(/<(?!\/?(?:b|i)>)/)
    },
  )

  test.each([
    [`a<script>alert(1)</script>b`, `ab`],
    [`a<SCRIPT type="x">alert(1)</script >b<style>p{}</style>c`, `abc`],
    [`<script>x</script><script>y`, `y`], // the unclosed tag is dropped, its text kept
    [`<style>a</style><script>b`, `b`],
    [`a<!-- one -->b<!-- two -->c`, `abc`],
    [`a<!-- open <b>b</b>`, `a&lt;!-- open <b>b</b>`],
    [`<b->x</b->`, `x`], // tag `b-`, not `b` with an attribute `-`
  ])(`removes blocks and comments: %j -> %j`, (input, expected) => {
    expect(sanitize_html_ssr(input)).toBe(expected)
  })
})

describe(`sanitize_html_ssr attribute entities`, () => {
  // Escaping the raw attribute text doubled every entity (`&amp;amp;`), and the href test
  // saw `&#x2f;x` rather than the `/x` a browser follows, dropping a safe link
  test.each([
    [
      `<a href="/x?a=1&amp;b=2" title='R&amp;D'>x</a>`,
      `<a href="/x?a=1&amp;b=2" title="R&amp;D" rel="noopener">x</a>`,
    ],
    [`<a href="&#x2f;x">x</a>`, `<a href="/x" rel="noopener">x</a>`],
    [`<a href="http&#58;//x">x</a>`, `<a href="http://x" rel="noopener">x</a>`],
    [`<a href="&#106;avascript:alert(1)">x</a>`, `<a>x</a>`],
  ])(`decodes attribute entities before vetting: %s`, (input, expected) => {
    expect(sanitize_html_ssr(input)).toBe(expected)
  })
})
