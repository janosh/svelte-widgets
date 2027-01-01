// Live SVG as standalone markup: paint styles inlined, dead weight dropped, ids renumbered
import { paint_color } from '../attachments/contrast-color.ts'
import { clamp, hash_string } from '../utils.ts'

const SVG_NS = `http://www.w3.org/2000/svg`

type Attrs = Record<string, string | number>
export const set_attrs = <El extends Element>(element: El, attrs: Attrs): El => {
  for (const [name, value] of Object.entries(attrs))
    element.setAttribute(name, String(value))
  return element
}
export const svg_el = (tag: string, attrs: Attrs, text = ``): SVGElement => {
  const element = set_attrs(document.createElementNS(SVG_NS, tag), attrs)
  if (text) element.textContent = text
  return element
}

// Paint properties a standalone SVG must carry itself (it loses the page stylesheets), with
// their initial values. Inherited ones are written only where they change from the parent,
// the others only where they leave their initial value, so the file stays small. The fonts
// have no fixed initial value, so the root always pins the page's.
const INHERITED_STYLES = {
  fill: `rgb(0, 0, 0)`,
  'fill-opacity': `1`,
  stroke: `none`,
  'stroke-width': `1`,
  'stroke-opacity': `1`,
  'stroke-dasharray': `none`,
  'stroke-dashoffset': `0`,
  'stroke-linecap': `butt`,
  'stroke-linejoin': `miter`,
  'font-family': ``,
  'font-size': ``,
  'font-weight': `400`,
  'font-style': `normal`,
  'text-anchor': `start`,
  'dominant-baseline': `auto`,
  'paint-order': `normal`,
  visibility: `visible`,
}
const OWN_STYLES = {
  opacity: `1`,
  'stop-color': `rgb(0, 0, 0)`,
  'stop-opacity': `1`,
  // a figure stretching a large viewBox into a few px would otherwise lose its strokes
  'vector-effect': `none`,
  // page CSS may clip a plot area, and a lost clip shows marks panned beyond it
  'clip-path': `none`,
}
const PAINT_STYLES = [
  ...Object.entries(INHERITED_STYLES).map((entry) => [...entry, true] as const),
  ...Object.entries(OWN_STYLES).map((entry) => [...entry, false] as const),
]
// Containers whose content only renders where referenced, so nothing in them is stripped
const DEFINITION_TAGS = new Set([
  `defs`,
  `clipPath`,
  `mask`,
  `pattern`,
  `marker`,
  `symbol`,
  `linearGradient`,
  `radialGradient`,
  `filter`,
])
// oxfmt-ignore
const SHAPE_TAGS = new Set([`rect`, `circle`, `ellipse`, `path`, `line`, `polyline`, `polygon`])
export const is_no_paint = (paint: string): boolean =>
  paint === `none` || paint === `transparent` || /^rgba\(.*,\s*0\)$/.test(paint)
// A computed color as paint every SVG reader takes: color-mix() and the wide-gamut functions
// compute to `color(srgb …)`, `oklch(…)` and the like, which only browsers parse
export const svg_color = (color: string): string => {
  const rgba = /^(?:color|(?:ok)?l(?:ab|ch))\(/.test(color) && paint_color(color)
  if (!rgba) return color
  const [red, green, blue, opacity] = rgba
  // the canvas reads alpha in 8 bits: two decimals unless the byte needs a third, as CSSOM
  const short = Math.round(opacity * 100) / 100
  const alpha =
    Math.round(short * 255) === Math.round(opacity * 255)
      ? short
      : Math.round(opacity * 1000) / 1000
  return alpha < 1
    ? `rgba(${red}, ${green}, ${blue}, ${alpha})`
    : `rgb(${red}, ${green}, ${blue})`
}
const COLOR_STYLES = new Set([`fill`, `stroke`, `stop-color`])
// What a non-scaling stroke keeps in px of the file, however large the file is
const NON_SCALING_PROPS = [
  `stroke-width`,
  `stroke-dasharray`,
  `stroke-dashoffset`,
] as const

type ResolvedStyles = Record<string, string> &
  typeof INHERITED_STYLES &
  typeof OWN_STYLES & { display: string }

// Write each paint property onto `clone` where it differs from what the clone would inherit,
// and drop authored ones that are redundant, except in definitions: content a <use> clones
// inherits from the use site, so its authored values are never redundant. Reads the browser's
// computed style, then the authored style and attribute for engines that don't compute SVG
// presentation attributes.
function inline_styles(
  live: Element,
  clone: Element,
  parent: ResolvedStyles | null,
  in_defs: boolean,
): ResolvedStyles {
  const computed = getComputedStyle(live)
  // the loop below overwrites every initial value
  const resolved: ResolvedStyles = {
    ...INHERITED_STYLES,
    ...OWN_STYLES,
    // Read for stripping, never written: an element is either exported visible or dropped
    // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- an empty value is unset too
    display: computed.display || live.getAttribute(`display`) || `inline`,
  }
  // reading .style off an element without one builds it an empty declaration
  const clone_style = clone.hasAttribute(`style`) && (clone as SVGElement).style
  for (const [prop, initial, inherited] of PAINT_STYLES) {
    const expected = (inherited ? parent?.[prop] : undefined) ?? initial
    // empty strings mean "not set" at every level, hence || rather than ??
    let value =
      computed.getPropertyValue(prop) ||
      (live as SVGElement).style?.getPropertyValue(prop) ||
      // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- an empty attribute is unset too
      live.getAttribute(prop) ||
      expected
    if (value.includes(`px`)) value = value.replaceAll(/(?<num>\d)px\b/g, `$<num>`)
    if (prop === `font-weight` && value === `normal`) value = `400`
    if (COLOR_STYLES.has(prop)) value = svg_color(value)
    resolved[prop] = value
    if (clone_style) clone_style.removeProperty(prop)
    if (value !== expected) clone.setAttribute(prop, value)
    else if (!in_defs) clone.removeAttribute(prop)
  }
  return resolved
}

// Hidden elements, transparent hit targets and interaction-only markup render nothing
function renders_nothing(live: Element, styles: ResolvedStyles): boolean {
  if (live.hasAttribute(`data-export-exclude`)) return true
  if (live.hasAttribute(`data-export-only`)) return false
  if (styles.display === `none` || styles.opacity === `0`) return true
  if (styles.visibility === `hidden` && live.childElementCount === 0) return true
  return (
    SHAPE_TAGS.has(live.localName) &&
    (live.localName === `line` || is_no_paint(styles.fill)) && // lines have no fill
    (is_no_paint(styles.stroke) || styles[`stroke-width`] === `0`)
  )
}

export type SvgViewbox = [x: number, y: number, width: number, height: number]

export type Bounds = [left: number, top: number, right: number, bottom: number]

export type WalkState = {
  // how far strokes reach past the figure's viewBox, in its user units (its edge padding)
  pad: number
  // The figure's viewBox and the matrix from screen px into its user units, for measuring
  // that reach. Null where there is nothing to measure against (nested and unrendered SVGs).
  frame: { viewbox: SvgViewbox; to_user: DOMMatrix } | null
  // Canvases met on the way, each with the <image> standing in for it (see embed_canvases)
  canvases: [canvas: HTMLCanvasElement, image: SVGElement][]
  // [left, top, right, bottom] around the HTML redrawn so far, in its figure's CSS px
  extent: Bounds
}
export const walk_state = (frame: WalkState[`frame`] = null): WalkState => ({
  pad: 0,
  frame,
  canvases: [],
  extent: [Infinity, Infinity, -Infinity, -Infinity], // nothing drawn yet
})

// A nested <svg> draws inside its own viewport, so its strokes never pad the figure around it
export const NESTED = { pad: Infinity, frame: null }

// How far a stroke of half-width `half` on `live` reaches past the figure's viewBox, in its
// user units and at most the half-width: only that much is clipped without padding. Wide
// strokes well inside the figure (Sankey links) reach nowhere near an edge. A non-scaling
// stroke keeps its screen width whatever transforms its element. Under an uneven scale the
// stroke reaches a different distance along each axis.
function stroke_reach(
  live: Element,
  half: number,
  frame: WalkState[`frame`],
  non_scaling: boolean,
): number {
  if (!frame || !(live instanceof SVGGraphicsElement)) return half
  const ctm = live.getScreenCTM()
  if (!ctm) return half // not rendered, so nothing says it stays inside
  const to_figure = frame.to_user.multiply(ctm)
  const { x, y, width, height } = live.getBBox()
  const corners = [x, x + width].flatMap((corner_x) =>
    [y, y + height].map((corner_y) =>
      new DOMPoint(corner_x, corner_y).matrixTransform(to_figure),
    ),
  )
  const [xs, ys] = [corners.map((point) => point.x), corners.map((point) => point.y)]
  const [left, top, box_width, box_height] = frame.viewbox
  // the stroke's round pen maps to an ellipse: its half-extents along the figure's axes
  const { a, b, c, d } = non_scaling ? frame.to_user : to_figure
  const [reach_x, reach_y] = [half * Math.hypot(a, c), half * Math.hypot(b, d)]
  const past = (along: number[], start: number, size: number, reach: number) => {
    const overflow = Math.max(
      start - Math.min(...along),
      Math.max(...along) - start - size,
    )
    return clamp(overflow + reach, 0, reach)
  }
  return Math.max(past(xs, left, box_width, reach_x), past(ys, top, box_height, reach_y))
}

// Walk the live tree and its clone in lockstep: inline styles, strip what renders nothing,
// swap foreign canvases for images and track how far strokes reach past the viewBox
export function prepare_clone(
  live: Element,
  clone: Element,
  parent: ResolvedStyles | null,
  in_defs: boolean,
  state: WalkState,
): void {
  const styles = inline_styles(live, clone, parent, in_defs)
  // serialize_svg scales these for rasters, so each such element needs its own
  if (styles[`vector-effect`] === `non-scaling-stroke`)
    for (const prop of NON_SCALING_PROPS)
      if (styles[prop] !== INHERITED_STYLES[prop]) clone.setAttribute(prop, styles[prop])
  // Static stand-ins for interactive markup, hidden on screen
  if (live.hasAttribute(`data-export-only`)) clone.removeAttribute(`display`)
  if (!in_defs && renders_nothing(live, styles)) return clone.remove()
  if (live.localName === `foreignObject`) {
    const canvas = live.querySelector(`canvas`)
    if (!canvas) return
    if (!canvas.width || !canvas.height) return clone.remove()
    const image = svg_el(`image`, {})
    for (const attr of [`x`, `y`, `width`, `height`]) {
      const value = live.getAttribute(attr)
      if (value != null) image.setAttribute(attr, value)
    }
    clone.replaceWith(image)
    state.canvases.push([canvas, image])
    return
  }
  if (!in_defs && !is_no_paint(styles.stroke)) {
    // stroke widths may carry units (`1.5px`), which Number() rejects
    const half = Number.parseFloat(styles[`stroke-width`]) / 2 // oxlint-disable-line unicorn/prefer-number-coercion
    // a thinner stroke cannot reach further than one already found, so it is not measured
    const non_scaling = styles[`vector-effect`] === `non-scaling-stroke`
    if (half > state.pad)
      state.pad = Math.max(state.pad, stroke_reach(live, half, state.frame, non_scaling))
  }
  const children_in_defs = in_defs || DEFINITION_TAGS.has(live.localName)
  const clone_children = [...clone.children]
  ;[...live.children].forEach((child, idx) => {
    if (clone_children[idx])
      prepare_clone(
        child,
        clone_children[idx],
        styles,
        children_in_defs,
        child.localName === `svg` ? { ...state, ...NESTED } : state,
      )
  })
}

// Rounds decimals with more than `digits` fraction digits (or a negative exponent) to `digits`
// places, long floats dominating chart file sizes. url(#…) references match first and stay
// verbatim: ids are UUIDs, whose `3e-1234` reads as a number. Whole number tokens match, never
// a tail like `99.9999` in compact path data `0.99.9999`, and a rounded number that lost the
// dot or sign separating it from a neighbor (`0.99.9999`, `1-0.001`) gets a space.
const NUMBER_TOKEN = /url\([^)]*\)|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi
const decimal_rounder = (digits: number): ((text: string) => string) => {
  const long_decimal = new RegExp(`\\.\\d{${digits + 1}}|e-`, `i`)
  const factor = 10 ** digits
  return (text) =>
    !long_decimal.test(text)
      ? text
      : text.replaceAll(NUMBER_TOKEN, (match, offset: number) => {
          // a leading zero before a digit marks compact arc flags (`a5 5 0 011.5 2`)
          if (/^url\(|^-?0\d/.test(match) || !long_decimal.test(match)) return match
          const rounded = String(Math.round(Number(match) * factor) / factor || 0)
          const merges_before =
            /[\d.]/.test(text[offset - 1] ?? ``) && /^\d/.test(rounded)
          const merges_after =
            text[offset + match.length] === `.` && !rounded.includes(`.`)
          return `${merges_before ? ` ` : ``}${rounded}${merges_after ? ` ` : ``}`
        })
}
// Fraction digits resolving 1/10000 of the viewBox's shorter side, at least 2 (0.01 units, far
// below a pixel when user units are px): fixed 2 would zero marks drawn in tiny user units
function fraction_digits(viewbox: SvgViewbox | null): number {
  if (!viewbox) return 2
  const shorter_side = Math.min(viewbox[2], viewbox[3])
  return Math.max(2, Math.ceil(4 - Math.log10(shorter_side)))
}
// Markup the standalone file has no use for: interaction and test hooks and event routing.
// Classes stay as layer names for editing the figure in vector tools, minus Svelte's
// scoping hashes, which only meant something to the page stylesheet.
const DROP_ATTR = /^(?:data-|aria-|role$|tabindex$|pointer-events$|cursor$)/
// transforms carry dimensionless factors (`scale(0.004)`), not coordinates
// oxfmt-ignore
const NOT_ROUNDED = new Set([`href`, `xlink:href`, `id`, `class`, `font-family`, `transform`, `gradientTransform`, `patternTransform`])
const INTERACTION_STYLES = [`cursor`, `pointer-events`, `user-select`, `touch-action`]

function minify_clone(root: Element, digits: number): [Attr, string][] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT)
  const comments: Node[] = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  // a TreeWalker yields plain Nodes, which lack ChildNode.remove()
  // oxlint-disable-next-line prefer-dom-node-remove
  for (const comment of comments) comment.parentNode?.removeChild(comment)
  const elements = [root, ...root.querySelectorAll(`*`)]
  // Custom properties mean something only to styles reading them. Paint styles are inlined
  // resolved, so unless a style left in the figure still reads one, they are dead weight.
  const reads_vars = elements.some((element) =>
    element.getAttribute(`style`)?.includes(`var(`),
  )
  // Groups emptied by the stripping above render nothing (definition containers may be
  // referenced by id, so they stay)
  for (const group of [...root.querySelectorAll(`g`)].toReversed())
    if (!group.firstElementChild && !group.closest(`defs`)) group.remove()
  const refs: [Attr, string][] = []
  const round_decimals = decimal_rounder(digits)
  for (const element of elements) {
    if (element !== root && !element.parentNode) continue
    // a foreign-namespace element (Inkscape metadata) has the attribute but no `.style`
    const style = element.hasAttribute(`style`) && (element as SVGElement).style
    if (style) {
      for (const prop of INTERACTION_STYLES) style.removeProperty(prop)
      if (!reads_vars)
        for (const prop of Array.from(style))
          if (prop.startsWith(`--`)) style.removeProperty(prop)
      if (!style.length) element.removeAttribute(`style`)
    }
    const class_attr = element.getAttribute(`class`)
    if (class_attr !== null) {
      const classes = class_attr
        .split(/\s+/)
        .filter((name) => name && !/^svelte-[a-z0-9]+$/.test(name))
      if (classes.length) element.setAttribute(`class`, classes.join(` `))
      else element.removeAttribute(`class`)
    }
    // Retain references in document order. Removing a live attribute slides the next one in.
    const attrs = element.attributes
    let idx = 0
    for (let attr = attrs[0]; attr; attr = attrs[idx]) {
      const { name, value } = attr
      if (DROP_ATTR.test(name)) {
        element.removeAttributeNode(attr)
        continue
      }
      if (!NOT_ROUNDED.has(name)) {
        const rounded = round_decimals(value)
        if (rounded !== value) attr.value = rounded
      }
      if (
        name === `id` ||
        (value.includes(`#`) && (name.endsWith(`href`) || value.includes(`url(`)))
      )
        refs.push([attr, attr.value])
      idx++
    }
  }
  return refs
}

// Ids from overlay-def counters and mount-order $props.id() made every export of an unchanged
// figure differ, so all ids are renumbered in document order, with every same-document
// reference (href="#id", url(#id) in attributes and inline styles) following. A reference to
// an id outside the figure gets a fresh number too: still dangling, but stable and unable to
// hit a renumbered id. The ids are prefixed by a hash of the figure, so two exports inlined in
// one page don't resolve each other's clip paths. Returns the prefix, itself an id no
// renumbered one takes.
const URL_REF = /url\(\s*(?<quote>['"]?)#(?<ref>[^'")\s]+)\k<quote>\s*\)/g
function renumber_ids(root: Element, ref_attrs: [Attr, string][]): string {
  const numbers = new Map<string, number>()
  const number_of = (id: string): number => {
    const number = numbers.get(id) ?? numbers.size
    numbers.set(id, number)
    return number
  }
  for (const [attr, value] of ref_attrs) if (attr.name === `id`) number_of(value)
  const rename_ids = (prefix: string) => {
    const new_id = (id: string) => `${prefix}${number_of(id)}`
    for (const [attr, value] of ref_attrs) {
      if (attr.name === `id`) attr.value = new_id(value)
      else if (/^(?:xlink:)?href$/.test(attr.name))
        attr.value = value.replace(/^#(?<ref>.+)$/, (_, ref: string) => `#${new_id(ref)}`)
      else
        attr.value = value.replaceAll(
          URL_REF,
          (_, quote: string, ref: string) => `url(${quote}#${new_id(ref)}${quote})`,
        )
    }
  }
  rename_ids(`id`)
  const prefix = `f${hash_string(root.outerHTML).toString(36)}`
  rename_ids(`${prefix}-`)
  return prefix
}

export function svg_viewbox(svg: SVGElement): SvgViewbox | null {
  const viewbox = svg.getAttribute(`viewBox`)?.trim()
  // Without a viewBox, SVG coordinates use the viewport's resolved length units.
  const { width: css_width, height: css_height } = viewbox ? {} : getComputedStyle(svg)
  const parts = viewbox
    ? viewbox.split(/[\s,]+/).map(Number)
    : // oxlint-disable-next-line unicorn/prefer-number-coercion -- computed CSS dimensions include px
      [0, 0, Number.parseFloat(css_width ?? ``), Number.parseFloat(css_height ?? ``)]
  const [x = NaN, y = NaN, width = NaN, height = NaN] = parts
  return parts.length === 4 && parts.every(Number.isFinite) && width > 0 && height > 0
    ? [x, y, width, height]
    : null
}

// A figure as an SVG tree of its own, ready to serialize: its viewBox (null if it has no
// valid one) and how far strokes reach past that
export type Figure = { svg: SVGElement; box: SvgViewbox | null; pad: number }

// Standalone markup of a figure, whose tree it finishes in place: coordinates rounded (see
// fraction_digits), ids renumbered, the viewBox padded by as much as strokes reach past it so
// edge strokes aren't clipped. A `scale` (raster exports) sizes the root to its viewBox times
// that in pixels. Without one (SVG files) the root keeps its viewBox size as width/height, the
// natural size <img> and vector tools read, plus a rule sizing it width: 100%; height: auto,
// which only applies opened on its own or inlined: there it scales to the window or container
// width. The rule sits in @media: CairoSVG skips that, but reads an inline height: auto as 0 and
// renders a blank figure.
// A `background` paints the whole viewBox behind the figure.
export function serialize_svg(
  { svg, box, pad }: Figure,
  scale: number | null,
  background: string | undefined,
): { markup: string; size: [width: number, height: number] | null } {
  const digits = fraction_digits(box)
  // the figure's accessible name, as a <title> since minify_clone drops aria attributes
  const name = svg.getAttribute(`aria-label`)
  const id_prefix = renumber_ids(svg, minify_clone(svg, digits))
  const viewbox: SvgViewbox | null = box && [
    box[0] - pad,
    box[1] - pad,
    box[2] + 2 * pad,
    box[3] + 2 * pad,
  ]
  const round_decimals = decimal_rounder(digits)
  if (background !== undefined) {
    const [left, top] = viewbox ?? [0, 0]
    const [x, y] = [round_decimals(`${left}`), round_decimals(`${top}`)]
    const size = { width: `100%`, height: `100%` }
    svg.prepend(svg_el(`rect`, { x, y, ...size, fill: svg_color(background) }))
  }
  if (name) svg.prepend(svg_el(`title`, {}, name))
  // Floor at 1px: small viewBoxes at low DPI round to 0 and make toBlob fail confusingly
  const to_size = (len: number) =>
    scale === null
      ? Math.round(len * 10 ** digits) / 10 ** digits
      : Math.max(1, Math.round(len * scale))
  const size: [number, number] | null = viewbox && [
    to_size(viewbox[2]),
    to_size(viewbox[3]),
  ]
  if (viewbox) svg.setAttribute(`viewBox`, round_decimals(viewbox.join(` `)))
  if (size) set_attrs(svg, { width: size[0], height: size[1] })
  if (size && scale === null) {
    svg.id ||= id_prefix
    svg.append(svg_el(`style`, {}, `@media all{#${svg.id}{width:100%;height:auto}}`))
  }
  // Whole pixels rarely keep the viewBox's aspect ratio exactly. Fitting it would letterbox
  // the figure by a fraction of a pixel, resampling every canvas frame in it and leaving a
  // see-through seam beside the background, so the raster stretches that fraction instead.
  if (scale !== null) {
    svg.setAttribute(`preserveAspectRatio`, `none`)
    // (on a group it does nothing but what it holds would inherit the scaled width)
    const non_scaling = `:not(svg, g, a, use)[vector-effect='non-scaling-stroke']`
    for (const element of svg.querySelectorAll(non_scaling))
      for (const prop of NON_SCALING_PROPS) {
        const value = element.getAttribute(prop) ?? INHERITED_STYLES[prop]
        const scaled = value.replaceAll(/[\d.]+/g, (num) => `${Number(num) * scale}`)
        element.setAttribute(prop, scaled)
      }
  }
  svg.setAttribute(`xmlns`, SVG_NS)
  return { markup: new XMLSerializer().serializeToString(svg), size }
}
