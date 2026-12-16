import { highlight_matches } from '#lib/attachments/index.ts'
import type { HighlightRangesOptions } from '#lib/text-search.ts'
import {
  create_burst_debounce,
  create_search_jump,
  DEFAULT_SEGMENT_SELECTOR,
  highlight_ranges,
  observe_text_mutations,
  search_text,
} from '#lib/text-search.ts'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vite-plus/test'
import { doc_query, range_text, stub_css_highlights } from './index'

const render = (html: string): HTMLElement => {
  document.body.innerHTML = `<main>${html}</main>`
  return doc_query(`main`)
}
const ranges_of = (...args: Parameters<typeof search_text>): StaticRangeInit[] =>
  search_text(...args).map((match) => match.range)

// Endpoints, not the range's text: a cross-node range can stringify correctly while
// starting in the wrong node at a coincidentally equal offset.
const range_bounds = (range: StaticRangeInit): [string, number, string, number] => [
  range.startContainer.textContent ?? ``,
  range.startOffset,
  range.endContainer.textContent ?? ``,
  range.endOffset,
]

describe(`search_text`, () => {
  it.each([
    [`<li>ab<p>c<b>d</b></p></li>`, `cd`, `p`],
    [`<li>ab<p>cd</p>ef</li>`, `ef`, `li`],
    [`<blockquote><div>c<em>d</em></div></blockquote>`, `cd`, `blockquote`],
    [`<section><div><span>c</span>d</div></section>`, `cd`, `div`],
  ])(
    `attributes %s matches of %p to the innermost segment or block <%s>`,
    (html, query, tag) => {
      const matches = search_text(render(html), query)
      expect(matches.map(({ element }) => element.localName)).toEqual([tag])
    },
  )

  it.each([
    [`an empty query`, `<p>content</p>`, ``, 0],
    // matches crossing inline markup
    [`nested inline children`, `<p><em><b>fo</b></em><i>o</i>d</p>`, `food`, 1],
    [`inline wrappers without a block ancestor`, `<div>fo<b>o</b></div>`, `foo`, 1],
    // segment boundaries, where no visible text is continuous
    [`sibling list items`, `<ul><li>ab</li><li>cd</li></ul>`, `bc`, 0],
    [`sibling table cells`, `<table><tr><td>ab</td><td>cd</td></tr></table>`, `bc`, 0],
    [`sibling blocks`, `<div>ab</div><div>cd</div>`, `bc`, 0],
    [`a line break`, `<p>a<br>b</p>`, `ab`, 0],
    [`a replaced element`, `<p>a<img alt="">b</p>`, `ab`, 0],
    [`a nested block`, `<div>a<div>b</div>c</div>`, `ac`, 0],
    // a block nested in a block ends the outer run on both sides
    [`text after a nested block`, `<div>a<p>b</p>cd</div>`, `cd`, 1],
    // source text never renders, so a hit inside one would scroll the reader to nothing
    [`script source`, `<p>alpha <script>const alpha = 1</script></p>`, `alpha`, 1],
    // skipping the subtree, not breaking on it: `fo` and `od` render as one run
    [`text either side of a script`, `<p>fo<script>x</script>od</p>`, `food`, 1],
    // Unreadable controls/hidden content would produce hits that scroll nowhere.
    [`textarea`, `<p>before<textarea>secret</textarea>after</p>`, `secret`, 0],
    [`select`, `<p>before<select><option>secret</option></select>after</p>`, `secret`, 0],
    [`hidden content`, `<p>before<span hidden>secret</span>after</p>`, `secret`, 0],
    // hidden="until-found" stays searchable, like it does in the browser's own find
    [
      `hidden-until-found`,
      `<p><span hidden="until-found">secret</span></p>`,
      `secret`,
      1,
    ],
    [`text either side of hidden content`, `<p>fo<span hidden>x</span>od</p>`, `food`, 1],
  ])(`%s`, (_desc, html, query, expected_count) => {
    expect(search_text(render(html), query)).toHaveLength(expected_count)
  })

  it(`keeps a segment intact across empty text nodes`, () => {
    // Svelte emits empty text nodes as anchors between elements, so treating one
    // as the end of a segment would break cross-node matching in real components
    const root = render(`<p><b>fo</b>o</p>`)
    doc_query(`p`).lastChild?.before(document.createTextNode(``))

    expect(search_text(root, `foo`)).toHaveLength(1)
  })

  it.each([
    `<div hidden><span>secret</span></div>`,
    `<select><option>secret</option></select>`,
  ])(`excludes a search root within %s`, (html) => {
    render(html)
    expect(search_text(doc_query(`span, option`), `secret`)).toEqual([])
  })

  const marks = `q\u0301\u0328` // canonically reordered combining marks
  const formatted = `<p>form\n  <b>submit</b></p>`
  it.each([
    // endpoints of a query straddling inline element boundaries
    [`inline markup`, `<p>Hello <b>wo</b>rld</p>`, `world`, [`wo`, 0, `rld`, 3]],
    [
      `decomposed accents across text nodes`,
      `<p>sant<b>e</b>\u0301</p>`,
      `sant\u00E9`,
      [`sant`, 0, `\u0301`, 1],
    ],
    // offsets computed on normalized text must land on the original characters:
    // decomposition/lowercasing expand a char, and 😀 spans two UTF-16 units
    [`length-changing lowercase`, `<p>İİİab</p>`, `ab`, [`İİİab`, 3, `İİİab`, 5]],
    [`length-changing match`, `<p>İ</p>`, `i\u0307`, [`İ`, 0, `İ`, 1]],
    [`astral characters`, `<p>😀ab</p>`, `ab`, [`😀ab`, 2, `😀ab`, 4]],
    [
      `NFC query against NFD source`,
      `<p>Cafe\u0301 noir</p>`,
      `café`,
      [`Cafe\u0301 noir`, 0, `Cafe\u0301 noir`, 5],
    ],
    [
      `NFD query against NFC source`,
      `<p>touché</p>`,
      `touche\u0301`,
      [`touché`, 0, `touché`, 6],
    ],
    [
      `astral prefix before canonical match`,
      `<p>😀éab</p>`,
      `e\u0301a`,
      [`😀éab`, 2, `😀éab`, 4],
    ],
    [
      `case insensitivity`,
      `<p>The TEST case</p>`,
      `test`,
      [`The TEST case`, 4, `The TEST case`, 8],
    ],
    // ΟΔΟΣ lowercases to a final sigma, which readers still search for as σ
    [`final sigma`, `<p>ΟΔΟΣ</p>`, `οδοσ`, [`ΟΔΟΣ`, 0, `ΟΔΟΣ`, 4]],
    [`medial sigma query`, `<p>ΟΔΟΣ</p>`, `οδος`, [`ΟΔΟΣ`, 0, `ΟΔΟΣ`, 4]],
    [`reordered combining marks`, `<p>${marks}</p>`, marks, [marks, 0, marks, 3]],
    [`only reordered marks`, `<p>${marks}</p>`, `\u0301\u0328`, [marks, 1, marks, 3]],
    // canonical order puts the dot below before the circumflex composed into ê
    [
      `a mark composed into its letter`,
      `<p>viê\u0323t</p>`,
      `\u0302`,
      [`viê\u0323t`, 2, `viê\u0323t`, 4],
    ],
    // whitespace runs collapse in both the source and the query
    [`source whitespace runs`, formatted, `form submit`, [`form\n  `, 0, `submit`, 6]],
    [`a padded query`, formatted, `  Form   Submit  `, [`form\n  `, 0, `submit`, 6]],
  ])(`maps offsets back through %s`, (_desc, html, query, expected) => {
    expect(ranges_of(render(html), query).map(range_bounds)).toEqual([expected])
  })

  // A query without diacritics ignores them; one with diacritics requires them. Ranges
  // still cover whole source characters, trailing combining marks included.
  it.each([
    [`plain query, NFC text`, `<p>a café</p>`, `cafe`, [`café`]],
    [`plain query, NFD text`, `<p>a cafe\u0301</p>`, `cafe`, [`cafe\u0301`]],
    [`plain query, inner accent`, `<p>my résumé</p>`, `resume`, [`résumé`]],
    [
      `plain query, inner NFD accent`,
      `<p>re\u0301sume\u0301</p>`,
      `resume`,
      [`re\u0301sume\u0301`],
    ],
    [`plain multi-accent words`, `<p>Crème Brûlée</p>`, `creme brulee`, [`Crème Brûlée`]],
    [`plain query across markup`, `<p>ré<b>su</b>mé</p>`, `resume`, [`résumé`]],
    [`plain query, dotted capital`, `<p>İstanbul</p>`, `istanbul`, [`İstanbul`]],
    [
      `plain query after astral chars`,
      `<p>😀😀re\u0301sumé</p>`,
      `resume`,
      [`re\u0301sumé`],
    ],
    [`accented query, plain text`, `<p>cafe resume</p>`, `café`, []],
    [
      `accented multi-accent query, plain text`,
      `<p>creme brulee</p>`,
      `crème brûlée`,
      [],
    ],
    [`accented query, other accent`, `<p>cafè</p>`, `café`, []],
    [`dakuten is part of the letter`, `<p>が</p>`, `か`, []],
    [`plain query keeps other marks`, `<p>がか</p>`, `か`, [`か`]],
  ])(`diacritics: %s`, (_desc, html, query, expected) => {
    expect(ranges_of(render(html), query).map(range_text)).toEqual(expected)
  })

  it(`reports every non-overlapping hit`, () => {
    const root = render(`<p>aaaa</p><p>Größe naïve</p><p>aa</p>`)
    const [first, , second] = root.querySelectorAll(`p`)
    const normalize_spy = vi.spyOn(String.prototype, `normalize`)
    const hits = search_text(root, `aa`).map(({ element, range }) => [
      element,
      range.startOffset,
      range.endOffset,
    ])
    expect(hits).toEqual([
      [first, 0, 2],
      [first, 2, 4],
      [second, 0, 2],
    ])
    // at most one native pass per segment: the non-ASCII miss builds no per-char offsets
    expect(normalize_spy.mock.calls.length).toBeLessThanOrEqual(3)
  })

  // Pins the binary search that replaced a linear scan: a match on every offset-table
  // boundary is where an off-by-one would show up.
  it(`maps every match onto its node in a segment split across many nodes`, () => {
    const texts = Array.from({ length: 30 }, (_unused, idx) => `a${idx}b`)
    const root = render(`<p>${texts.map((text) => `<b>${text}</b>`).join(``)}</p>`)

    // `ba` straddles every boundary between consecutive nodes and nowhere else
    expect(ranges_of(root, `ba`).map(range_bounds)).toEqual(
      texts.slice(0, -1).map((text, idx) => [text, text.length - 1, texts[idx + 1], 1]),
    )
  })

  it(`skips rejected subtrees and does not join text across them`, () => {
    const root = render(`<p>ab<span class="skip">XX</span>cd</p>`)
    const node_filter = (node: Node) =>
      node.parentElement?.closest(`.skip`)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT

    expect(search_text(root, `xx`, { node_filter })).toEqual([])
    // rejecting also ends the run, so the surrounding text must not concatenate
    expect(search_text(root, `abcd`, { node_filter })).toEqual([])
    // without the filter the same three text nodes are one continuous segment
    expect(search_text(root, `abxxcd`)).toHaveLength(1)
  })

  it(`honors a custom segment selector`, () => {
    const root = render(`<div class="cell">ab<b>c</b></div><div class="cell">d</div>`)
    // extending the default makes each .cell a segment; `main` merges both into one
    const segment_selector = `${DEFAULT_SEGMENT_SELECTOR}, .cell`
    expect(search_text(root, `abc`, { segment_selector })).toHaveLength(1)
    expect(search_text(root, `abcd`, { segment_selector })).toEqual([])
    expect(search_text(root, `abcd`, { segment_selector: `main` })).toHaveLength(1)
  })

  it(`fuzzy-matches the shortest non-overlapping ordered subsequences`, () => {
    const root = render(`<p>a----abc a-b-c</p><p>x<b>y</b>z</p>`)
    expect(ranges_of(root, `abc`).map(range_text)).toEqual([`abc`])
    expect(ranges_of(root, `abc`, { fuzzy: true }).map(range_text)).toEqual([
      `abc`,
      `a-b-c`,
    ])
    // a fuzzy char can't be the base of a marked letter (か is not が)
    expect(
      ranges_of(render(`<p>がき かき</p>`), `かき`, { fuzzy: true }).map(range_text),
    ).toEqual([`かき`])
    // fuzzy spans run on the same segments, so they cross inline markup too
    expect(ranges_of(root, `xz`, { fuzzy: true }).map(range_text)).toEqual([`xyz`])
  })

  // live Ranges slow every later DOM mutation, so searching must create none
  it(`returns ranges from the root's own document without creating live Ranges`, () => {
    const other_doc = document.implementation.createHTMLDocument(`other`)
    other_doc.body.innerHTML = `<p>Hello <b>wo</b>rld</p>`
    const spies = [document, other_doc].map((doc) => vi.spyOn(doc, `createRange`))
    const ranges = ranges_of(other_doc.body, `world`)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    expect(ranges).toHaveLength(1)
    expect(ranges[0].startContainer.ownerDocument).toBe(other_doc)
  })
})

describe(`highlight_ranges`, () => {
  let registry: Map<string, unknown>
  let set_spy: ReturnType<typeof vi.fn>
  let delete_spy: ReturnType<typeof vi.fn>
  beforeEach(() => {
    ;({ registry, set_spy, delete_spy } = stub_css_highlights())
  })

  // installed entries are StaticRange snapshots; toEqual compares them to plain bounds
  const installed_ranges = (css_class = `text-search-match`): StaticRangeInit[] => {
    const highlight = registry.get(css_class)
    if (!(highlight instanceof globalThis.Highlight)) {
      throw new TypeError(`no highlight installed for ${css_class}, got ${highlight}`)
    }
    const { ranges } = highlight as unknown as { ranges: StaticRangeInit[] }
    expect(ranges.every((range) => range instanceof StaticRange)).toBe(true)
    return ranges
  }

  const search = (html: string, query: string): StaticRangeInit[] =>
    ranges_of(render(html), query)

  it(`installs matched ranges and removes them on release`, () => {
    const ranges = search(`<p>Hello <b>wo</b>rld</p>`, `world`)

    const release = highlight_ranges(ranges)

    expect(installed_ranges()).toEqual(ranges)
    expect(set_spy).toHaveBeenCalledExactlyOnceWith(
      `text-search-match`,
      expect.any(globalThis.Highlight),
    )
    release?.()
    expect(registry.has(`text-search-match`)).toBe(false)
    expect(delete_spy).toHaveBeenCalledExactlyOnceWith(`text-search-match`)
  })

  it(`registers more hits than a constructor argument list can hold`, () => {
    const [first, last] = search(`<p>aa</p>`, `a`)
    const release = highlight_ranges([
      ...Array<StaticRangeInit>(150_000).fill(first),
      last,
    ])
    const installed = installed_ranges()
    expect([installed.length, installed[0], installed.at(-1)]).toEqual([
      150_001,
      first,
      last,
    ])
    release?.()
  })

  it(`unions ranges from several owners until the last releases`, () => {
    const first = search(`<p>alpha</p>`, `alpha`)
    const second = search(`<p>beta</p>`, `beta`)

    const release_first = highlight_ranges(first)
    const release_second = highlight_ranges(second)
    expect(installed_ranges()).toEqual([...first, ...second])

    release_first?.()
    expect(installed_ranges()).toEqual(second)
    release_first?.() // releasing twice must not drop the other owner
    expect(installed_ranges()).toEqual(second)

    release_second?.()
    expect(registry.has(`text-search-match`)).toBe(false)
  })

  it(`keeps separate css classes independent`, () => {
    const first = search(`<p>alpha</p>`, `alpha`)
    const second = search(`<p>beta</p>`, `beta`)

    highlight_ranges(first, { css_class: `one` })
    const release = highlight_ranges(second, { css_class: `two` })

    expect(installed_ranges(`one`)).toEqual(first)
    release?.()
    expect(installed_ranges(`one`)).toEqual(first)
    expect(registry.has(`two`)).toBe(false)
  })

  it(`yields the name to another writer, but reclaims it once vacant`, () => {
    highlight_ranges(search(`<p>alpha</p>`, `alpha`))
    const foreign = new globalThis.Highlight()
    registry.set(`text-search-match`, foreign)

    // someone else holds the name now, so a later sync leaves their highlight alone
    highlight_ranges(search(`<p>beta</p>`, `beta`))
    expect(registry.get(`text-search-match`)).toBe(foreign)

    // an external CSS.highlights.clear() leaves no successor; yielding to nobody
    // would strand the highlight for the page's life
    registry.clear()
    highlight_ranges(search(`<p>gamma</p>`, `gamma`))
    expect(installed_ranges()).toHaveLength(3)
  })

  it(`restores a pre-existing highlight it did not install`, () => {
    const foreign = new globalThis.Highlight()
    registry.set(`text-search-match`, foreign)

    const release = highlight_ranges(search(`<p>alpha</p>`, `alpha`))
    expect(registry.get(`text-search-match`)).not.toBe(foreign)

    release?.()
    expect(registry.get(`text-search-match`)).toBe(foreign)
  })

  // Unlike reclaim-on-write above, release after takeover must preserve the new writer.
  it(`releasing after a takeover leaves the new writer's highlight in place`, () => {
    const ranges = search(`<p>alpha</p>`, `alpha`)
    const release_first = highlight_ranges(ranges)
    const usurper = new globalThis.Highlight()
    registry.set(`text-search-match`, usurper)

    // a second owner joining must not stomp the external writer
    const release_second = highlight_ranges(ranges)
    expect(registry.get(`text-search-match`)).toBe(usurper)

    release_first?.()
    release_second?.()
    expect(registry.get(`text-search-match`)).toBe(usurper)
  })

  it.each<[string, HighlightRangesOptions, () => void]>([
    [`disabled`, { disabled: true }, () => {}],
    [`CSS.highlights is missing`, {}, () => vi.stubGlobal(`CSS`, undefined)],
    [`Highlight is missing`, {}, () => vi.stubGlobal(`Highlight`, undefined)],
  ])(`returns undefined when %s`, (_desc, options, prepare) => {
    const ranges = search(`<p>alpha</p>`, `alpha`)
    prepare()

    expect(highlight_ranges(ranges, options)).toBeUndefined()
    expect(set_spy).not.toHaveBeenCalled()
  })

  // highlight_matches registers through the same owner store, so both union on one name
  it(`unions ranges with the highlight_matches attachment on a shared css class`, () => {
    const root = render(`<p>Hello <b>wo</b>rld</p>`)
    const attachment_cleanup = highlight_matches({
      query: `Hello`,
      css_class: `shared`,
      scroll_to_match: false,
    })(root)
    expect(installed_ranges(`shared`)).toHaveLength(1)

    const release = highlight_ranges(ranges_of(root, `world`), {
      css_class: `shared`,
    })
    // both owners share one store, so the name holds their union, not the last write
    expect(installed_ranges(`shared`)).toHaveLength(2)

    // releasing one owner leaves the other's range installed rather than wiping it
    release?.()
    expect(installed_ranges(`shared`)).toHaveLength(1)
    attachment_cleanup?.()
    expect(registry.has(`shared`)).toBe(false)
  })
})

// observe_text_mutations wires a MutationObserver into create_burst_debounce, so the
// two share a clock and are exercised together
describe(`observe_text_mutations and create_burst_debounce`, () => {
  beforeEach(() => vi.useFakeTimers())

  // happy-dom delivers mutation records in a microtask that fake timers ignore, so the
  // async advance is needed to run both observer and debounce
  const mutate = async (node: Element, advance_ms: number) => {
    node.append(document.createElement(`span`))
    await vi.advanceTimersByTimeAsync(advance_ms)
  }
  const observe = (
    options: Parameters<typeof observe_text_mutations>[2],
    html = `<p>content</p>`,
  ) => {
    const root = render(html)
    const on_mutation = vi.fn()
    const stop = observe_text_mutations(root, on_mutation, options)
    onTestFinished(stop)
    return { root, on_mutation, stop }
  }

  it(`ignores mutations whose target skip rejects`, async () => {
    const { root, on_mutation } = observe(
      {
        debounce_ms: 10,
        skip: (target) =>
          Boolean(
            (target instanceof Element ? target : target.parentElement)?.closest(
              `.chrome`,
            ),
          ),
      },
      `<p>content</p><div class="chrome"><span>1 of 2</span></div>`,
    )
    const chrome = root.querySelector(`.chrome`)
    const status = chrome?.querySelector(`span`)?.firstChild
    if (!chrome || !status) throw new Error(`missing find bar chrome`)
    status.nodeValue = `2 of 2` // characterData inside the skipped chrome
    await mutate(chrome, 20) // childList inside it too
    expect(on_mutation).not.toHaveBeenCalled()

    await mutate(root, 20) // a mutation outside still counts
    expect(on_mutation).toHaveBeenCalledOnce()
  })

  it(`collapses a burst of mutations into one call`, async () => {
    const { root, on_mutation } = observe({ debounce_ms: 50 })

    for (let idx = 0; idx < 3; idx++) await mutate(root, 20)
    expect(on_mutation).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(50)
    expect(on_mutation).toHaveBeenCalledTimes(1)
  })

  it(`fires at the max wait ceiling during a sustained burst`, async () => {
    const { root, on_mutation } = observe({ debounce_ms: 50, max_wait_ms: 120 })

    // without the max_wait ceiling these 6 x 20 ms steps would keep resetting the debounce
    for (let idx = 0; idx < 6; idx++) await mutate(root, 20)
    expect(on_mutation).toHaveBeenCalledTimes(1)
  })

  it(`stops observing and cancels a pending call after cleanup`, async () => {
    const { root, on_mutation, stop } = observe({ debounce_ms: 50 })

    await mutate(root, 10)
    stop()

    await vi.advanceTimersByTimeAsync(200)
    expect(on_mutation).not.toHaveBeenCalled()

    await mutate(root, 200)
    expect(on_mutation).not.toHaveBeenCalled()
  })

  it(`cancel starts the next burst's max-wait window over`, () => {
    const callback = vi.fn()
    const { trigger, cancel } = create_burst_debounce(callback, {
      debounce_ms: 50,
      max_wait_ms: 120,
    })

    // spend most of one burst's ceiling, then abandon the burst
    trigger()
    vi.advanceTimersByTime(40)
    trigger()
    vi.advanceTimersByTime(40)
    cancel()
    vi.advanceTimersByTime(200)
    expect(callback).not.toHaveBeenCalled()

    // carrying the canceled burst's start forward would leave the ceiling spent,
    // collapsing the debounce to zero
    trigger()
    vi.advanceTimersByTime(49)
    expect(callback).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(callback).toHaveBeenCalledOnce()
  })
})

describe(`create_search_jump`, () => {
  beforeEach(() => vi.useFakeTimers())

  // stubs scrollIntoView on each top-level element so its calls can be asserted
  const render_spied = (html: string) =>
    Array.from(render(html).children, (element) =>
      Object.assign(element, { scrollIntoView: vi.fn() }),
    )
  const marked = (class_name = `search-match-jump`) =>
    Array.from(document.querySelectorAll(`.${class_name}`), (node) => node.textContent)

  it(`marks and scrolls the target, then clears itself`, () => {
    const [first, second] = render_spied(`<p>first</p><p>second</p>`)
    const on_clear = vi.fn()
    const jump = create_search_jump({ duration_ms: 500, on_clear })

    jump.start(first)
    expect(marked()).toEqual([`first`])
    expect(first.scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      block: `center`,
      inline: `nearest`,
    })

    // a second jump unmarks the previous element without reporting a clear
    jump.start(second)
    expect(marked()).toEqual([`second`])
    expect(on_clear).not.toHaveBeenCalled()

    vi.advanceTimersByTime(500)
    expect(marked()).toEqual([])
    expect(on_clear).toHaveBeenCalledTimes(1)
  })

  it(`clear() always notifies, removes the mark early, and cancels the timeout`, () => {
    const [paragraph] = render_spied(`<p>first</p>`)
    const on_clear = vi.fn()
    const jump = create_search_jump({ class_name: `flash`, on_clear })

    jump.clear()
    expect(on_clear).toHaveBeenCalledOnce()
    jump.start(paragraph)
    expect(marked(`flash`)).toEqual([`first`])
    jump.clear()
    expect(marked(`flash`)).toEqual([])
    expect(on_clear).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(5000)
    expect(on_clear).toHaveBeenCalledTimes(2)
  })

  it.each([
    [`a separate scroll target`, true, false],
    [`scrolling disabled`, false, true],
  ])(`supports %s`, (_desc, use_scroll_target, disable_scroll) => {
    const [match, wrapper] = render_spied(`<p>first</p><section></section>`)

    create_search_jump().start(match, {
      scroll_target: use_scroll_target ? wrapper : undefined,
      scroll: disable_scroll ? false : { block: `start` },
    })

    // the class always lands on the match, never on the scroll target
    expect(marked()).toEqual([`first`])
    expect(match.scrollIntoView).not.toHaveBeenCalled()
    expect(wrapper.scrollIntoView).toHaveBeenCalledTimes(use_scroll_target ? 1 : 0)
  })

  it(`tolerates a null element`, () => {
    const on_clear = vi.fn()
    create_search_jump({ on_clear }).start(null)
    vi.advanceTimersByTime(2000)
    expect(marked()).toEqual([])
    expect(on_clear).toHaveBeenCalledOnce() // a jump to nothing still ends like any other
  })
})
