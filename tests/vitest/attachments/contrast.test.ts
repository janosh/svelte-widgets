import type { ContrastOptions } from '#lib/attachments/index.ts'
import { paint_color, parse_color_literal } from '#lib/attachments/contrast-color.ts'
import {
  computed_color,
  contrast_color,
  get_bg_color,
  parse_color,
  pick_contrast_color,
} from '#lib/attachments/index.ts'
import { describe, expect, it, onTestFinished, vi } from 'vite-plus/test'
import { create_element } from '../index'

describe(`contrast_color`, () => {
  it.each([
    [`light rgb background`, `rgb(255, 255, 255)`, `black`],
    [`dark rgb background`, `rgb(20, 20, 20)`, `white`],
    [`space-separated rgb`, `rgb(255 255 255)`, `black`],
    [`rgba with alpha`, `rgba(10, 10, 10, 0.9)`, `white`],
    [`six-digit hex`, `#ffffff`, `black`],
    [`three-digit hex`, `#111`, `white`],
    [`eight-digit hex`, `#ffffffcc`, `black`],
    [`named color the browser paints`, `navy`, `white`],
  ])(`picks contrast text for a %s`, (_desc, bg_color, expected) => {
    expect(pick_contrast_color({ bg_color, backdrop: `white` })).toBe(expected)
  })

  // read without a DOM: hex, number rgb()/rgba() and hsl()/hsla() (channels and alpha
  // clamp) and the defaults; hsl() matches Chromium's computed rgb() before its 8-bit rounding
  it.each([
    [`#f008`, [255, 0, 0, 0x88 / 255]],
    [`#1A2b3C`, [26, 43, 60, 1]],
    [`#1a2b3c80`, [26, 43, 60, 0x80 / 255]],
    [`rgb(300 -10 0)`, [255, 0, 0, 1]],
    [`rgba(0, 255, 0, 50%)`, [0, 255, 0, 0.5]],
    [` rgb(255 0 0 / 1.5) `, [255, 0, 0, 1]],
    [`RGBA(1e2, .5, 0, 0.25)`, [100, 0.5, 0, 0.25]],
    [`White`, [255, 255, 255, 1]],
    [`transparent`, [0, 0, 0, 0]],
    [`hsl(120, 100%, 25%)`, [0, 127.5, 0, 1]],
    [`hsla(240, 50%, 50%, 0.5)`, [63.75, 63.75, 191.25, 0.5]],
    [`hsl(200 60% 40% / 25%)`, [40.8, 122.4, 163.2, 0.25]],
    [`HSL(-30 80% 60%)`, [234.6, 71.4, 153, 1]], // hues wrap
    [`hsl(0.5turn 50% 50%)`, [63.75, 191.25, 191.25, 1]],
    [`hsl(100grad 30% 20%)`, [51, 66.3, 35.7, 1]],
    [`hsl(90deg 100 50)`, [127.5, 255, 0, 1]], // modern syntax takes plain numbers
    [`hsl(60 120% -5%)`, [0, 0, 0, 1]],
  ])(`parse_color_literal(%j) = %j`, (color, expected) => {
    for (const parsed of [parse_color_literal(color), parse_color(color)]) {
      expect(parsed).toHaveLength(4)
      // hsl() channels drift by a few ulps of 255 (~1e-13) through the f64 conversion
      parsed?.forEach((part, idx) => expect(part).toBeCloseTo(expected[idx], 12))
    }
  })

  // CSS decimals only, no empty fields, and comma syntax never mixed with spaces or a slash;
  // the rest (names, percentage channels, other functions) is left to the browser
  it.each([
    `rgb(0x10, 0, 0)`,
    `rgba(255, 0, 0, )`,
    `rgb(, , )`,
    `rgb(1e, 0, 0)`,
    `rgb(255 0 0 0.5)`,
    `rgb(1 2, 3)`,
    `rgb(255, 0, 0 / 0.5)`,
    `rgb(1,2,3 4)`,
    `rgb(100% 0% 0%)`,
    `#12345`,
    `ffffff`,
    `navy`,
    `constructor`,
    `hsl(0, 100, 50)`, // legacy syntax needs percentages
    `hsl(0 100% 50% 0.5)`,
    `hsl(none 100% 50%)`,
  ])(`parse_color_literal leaves %j to the browser`, (color) =>
    expect(parse_color_literal(color)).toBeNull(),
  )

  // the canvas ignores what it can't paint, so only colors it took read back
  it.each([
    [`color(srgb 1 0 0 / 0.5)`, [255, 0, 0, 128 / 255]],
    [`rgb(0, 0, 0)`, [0, 0, 0, 1]], // equal to the first sentinel, still a color
    [`#fff`, [255, 255, 255, 1]],
    [`not-a-color`, null],
    [`30%`, null],
  ])(`paint_color(%j) = %j`, (color, expected) => {
    expect(paint_color(color)).toEqual(expected)
  })

  // the browser's computed style reads what the syntax parser can't (color-mix(), system and
  // light-dark() colors; see the e2e test), never context-dependent values a lone probe would
  // resolve wrongly
  it.each([
    `var(--x)`,
    `rgb(var(--x) 0 0)`,
    `currentcolor`,
    `color-mix(in srgb, currentcolor 50%, white)`,
    `inherit`,
    ` unset `,
    `revert-layer`,
    `revert-rule`,
    `env(safe-area-inset-top)`,
  ])(`computed_color(%j) is null and leaves the DOM untouched`, (value) => {
    const append = vi.spyOn(document.documentElement, `append`)
    expect(computed_color(value)).toBeNull()
    expect(append).not.toHaveBeenCalled()
  })

  // a computed rgb() is read as text: the canvas would round this alpha to 0 or 1/255
  it(`parse_color reads the computed value as text before painting it`, () => {
    const real = globalThis.getComputedStyle
    vi.spyOn(globalThis, `getComputedStyle`).mockImplementation((element) =>
      element instanceof HTMLSpanElement && element.style.color === `navy`
        ? ({ color: `rgba(0, 0, 128, 0.002)` } as CSSStyleDeclaration)
        : real(element),
    )
    expect(parse_color(`navy`)).toEqual([0, 0, 128, 0.002])
  })

  it(`computed_color removes its probe`, () => {
    const children = document.documentElement.children.length
    expect(computed_color(`rgb(1 2 3)`)).toBe(`rgb(1 2 3)`)
    expect(computed_color(`not-a-color`)).toBeNull()
    expect(document.documentElement.children).toHaveLength(children)
  })

  it.each<[string, ContrastOptions & { bg_color: string }, string]>([
    [`custom choices`, { bg_color: `#000`, choices: [`#222`, `#eee`] }, `#eee`],
    // the lighter choice reaches AA here, so a stricter bar flips it to the darker one
    [`custom min_ratio`, { bg_color: `#4e79a7`, min_ratio: 5 }, `black`],
    [`named colors`, { bg_color: `navy`, choices: [`gold`, `black`] }, `gold`],
    // neither red (4.0:1 on white) reaches AA, so the higher-ratio blue wins
    [`choices in either order`, { bg_color: `#fff`, choices: [`red`, `blue`] }, `blue`],
    [
      `translucent fill over a dark backdrop`,
      { bg_color: `rgba(255 255 255 / 0.1)`, backdrop: `black` },
      `white`,
    ],
    [
      `translucent fill over white`,
      { bg_color: `rgba(0, 0, 0, 0.1)`, backdrop: `white` },
      `black`,
    ],
    [
      `transparent fill shows the backdrop`,
      { bg_color: `#0000`, backdrop: `black` },
      `white`,
    ],
    // a translucent choice is judged blended over the background it sits on
    [
      `translucent choice`,
      { bg_color: `#000`, choices: [`rgb(255 255 255 / 0.2)`, `#777`] },
      `#777`,
    ],
  ])(`honors %s`, (_desc, options, expected) => {
    expect(pick_contrast_color(options)).toBe(expected)
  })

  // the lighter choice wins whenever it reaches AA (near-ties like steelblue read better in
  // white), else the higher ratio; black or white always reaches 4.58:1
  it.each([
    [`#000000`, `white`],
    [`#4fc3f7`, `black`], // light cyan
    [`#1f77b4`, `white`], // white 4.8:1 vs black 4.4:1
    [`#4e79a7`, `white`], // near-tie: black 4.60 vs white 4.57, white still reaches AA
    [`#00a1ff`, `black`], // white 2.8:1
    [`#59a14f`, `black`], // white 3.2:1
    [`#808080`, `black`], // white 3.9:1
  ])(`prefers white at WCAG AA on %s, else the higher ratio`, (bg_color, expected) => {
    expect(pick_contrast_color({ bg_color })).toBe(expected)
  })

  it(`rejects a translucent backdrop`, () => {
    expect(() =>
      pick_contrast_color({ bg_color: `#000`, backdrop: `rgb(0 0 0 / 0.5)` }),
    ).toThrow(/backdrop must be opaque/u)
  })

  // context-dependent and rejected colors throw instead of guessing
  it.each([
    `notacolor`,
    `ffffff`, // a hex without `#` is no name
    `currentcolor`,
    `var(--x)`,
    `#12345`,
    `rgb(1, 2)`,
    `rgb(a, b, c)`,
  ])(`throws on the unparsable color %s`, (bg_color) => {
    expect(() => pick_contrast_color({ bg_color })).toThrow(/cannot read color/u)
  })

  // SSR reads literals alone, and says which ones when it meets another color
  it(`reads hex, rgb() and hsl() without a DOM and names them when it can't`, () => {
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    vi.stubGlobal(`document`, undefined)
    expect(pick_contrast_color({ bg_color: `hsl(137.5 65% 47%)`, min_ratio: 3 })).toBe(
      `black`,
    )
    expect(pick_contrast_color({ bg_color: `hsl(240 100% 25%)` })).toBe(`white`)
    for (const bg_color of [`gray`, `oklch(0.5 0.1 200)`])
      expect(() => pick_contrast_color({ bg_color })).toThrow(
        `without a DOM only hex, rgb()/rgba() and hsl()/hsla() with number channels, black, white and transparent are read`,
      )
  })

  it.each([undefined, ``])(
    `throws on a translucent bg_color with backdrop %j`,
    (backdrop) => {
      // an empty string is no color, not an absent one
      expect(() => pick_contrast_color({ bg_color: `#0001`, backdrop })).toThrow(
        backdrop === undefined ? /needs a backdrop/u : /cannot read color/u,
      )
    },
  )

  // an all-transparent chain reports no background; a node with nothing behind it is white
  const tint = `rgba(0, 0, 0, 0.05)`
  it.each([
    [`the first painted ancestor`, `rgb(10, 10, 10)`, ``, `rgb(10, 10, 10)`, `white`],
    [
      `the page canvas when all are transparent`,
      `rgba(0, 0, 0, 0)`,
      ``,
      `rgb(255 255 255)`,
      `black`,
    ],
    [`translucent over white`, `rgb(255, 255, 255)`, tint, `rgb(242 242 242)`, `black`],
    [`translucent over the page`, `rgba(0, 0, 0, 0)`, tint, `rgb(242 242 242)`, `black`],
  ])(`resolves %s`, (_desc, background, overlay, expected_bg, expected_color) => {
    const painted = create_element(`div`, { backgroundColor: background })
    const [middle, node] = [document.createElement(`div`), document.createElement(`span`)]
    middle.style.backgroundColor = overlay
    painted.append(middle)
    middle.append(node)

    expect(get_bg_color(node)).toBe(expected_bg)
    contrast_color()(node)
    expect(node.style.color).toBe(expected_color)
  })

  // the walk stops at the first painted bg, whatever syntax it computes to
  it.each([
    [`navy`, `white`, true],
    [`hsl(0 0% 0% / 0)`, `black`, false],
    [`rgb(0 0 0 / 0%)`, `black`, false], // a percentage alpha reads as transparent too
  ])(`sees %s as a painted ancestor: %s`, (background, expected_color, painted) => {
    const [ancestor, node] = [create_element(), document.createElement(`span`)]
    ancestor.append(node)
    // only the walk is stubbed: computed_color's probe still reads its real style
    const real = globalThis.getComputedStyle
    vi.spyOn(globalThis, `getComputedStyle`).mockImplementation((element) =>
      element === ancestor || element === node
        ? ({
            backgroundColor: element === ancestor ? background : `rgba(0, 0, 0, 0)`,
          } as CSSStyleDeclaration)
        : real(element),
    )

    expect(get_bg_color(node)).toBe(painted ? background : `rgb(255 255 255)`) // the page canvas
    contrast_color()(node)
    expect(node.style.color).toBe(expected_color)
  })

  it(`walks out of a shadow root to the painted host`, () => {
    const host = create_element(`div`, { backgroundColor: `rgb(10, 10, 10)` })
    const node = document.createElement(`span`)
    host.attachShadow({ mode: `open` }).append(node)

    expect(get_bg_color(node)).toBe(`rgb(10, 10, 10)`)
  })

  // the node's own fill is what bg_color replaces, so only its parent's backdrop shows;
  // cleanup restores the inline color it overwrote
  it.each([
    [`rgb(0, 0, 0)`, `rgb(255, 255, 255)`, `white`], // opaque: the parent's white is moot
    [`rgba(255, 0, 0, 0.3)`, `rgb(20, 20, 20)`, `white`], // blending over white said black
    [`rgba(255, 0, 0, 0.3)`, `rgb(255, 255, 255)`, `black`],
    [`rgba(255, 0, 0, 0.3)`, `rgba(0, 0, 0, 0)`, `black`], // nothing painted: white page
    [`rgba(0, 0, 0, 0)`, `rgb(20, 20, 20)`, `white`],
  ])(
    `bg_color %s over the parent's %s picks %s`,
    (bg_color, parent_bg, expected_color) => {
      const parent = create_element(`div`, { backgroundColor: parent_bg })
      const node = document.createElement(`span`)
      Object.assign(node.style, {
        backgroundColor: `rgb(255, 255, 255)`,
        color: `rebeccapurple`,
      })
      parent.append(node)

      const cleanup = contrast_color({ bg_color })(node)
      expect(node.style.color).toBe(expected_color)
      cleanup?.()
      expect(node.style.color).toBe(`rebeccapurple`)
    },
  )
})
