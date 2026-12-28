// HTML redrawn as SVG, over a chart or as a figure of its own.
import { paint_color } from '../attachments/contrast-color.ts'
import { embed_canvases } from './canvas.ts'
import {
  is_no_paint,
  NESTED,
  prepare_clone,
  set_attrs,
  svg_color,
  svg_el,
  walk_state,
  type Bounds,
  type Figure,
  type SvgViewbox,
  type WalkState,
} from './svg.ts'

// Legends and color bars are HTML laid over a chart's SVG. Components mark such roots with
// `data-export-overlay`; on export each is redrawn as static SVG at its on-screen position.

const SIDE_DEGREES: Record<string, number> = { top: 0, right: 90, bottom: 180, left: 270 }

// A computed `linear-gradient([to <side> | <angle>deg,] <color> <offset>, ...)` as an SVG
// gradient vector (in bounding-box units, exact for axis-aligned angles) plus [color, offset]
// stops, or null for any other background. Browsers compute `to bottom` as no direction.
function parse_linear_gradient(background_image: string) {
  const { side, deg, args } =
    /^linear-gradient\((?:to (?<side>\w+), |(?<deg>-?[\d.]+)deg, )?(?<args>.*)\)$/s.exec(
      background_image.trim(),
    )?.groups ?? {}
  // a corner (`to top right`) or another angle unit is left unparsed in args
  if (args === undefined || /^(?:to |-?[\d.]+[a-z]+,)/.test(args)) return null
  const angle = deg === undefined ? SIDE_DEGREES[side ?? `bottom`] : Number(deg)
  if (angle === undefined) return null
  const radians = (angle * Math.PI) / 180
  // rounded so axis-aligned angles give exact 0/0.5/1 instead of 6e-17 residues
  const half = (component: number) => Math.round(component * 1e6) / 2e6 || 0
  const [dx, dy] = [half(Math.sin(radians)), half(-Math.cos(radians))]
  const vector = [0.5 - dx, 0.5 - dy, 0.5 + dx, 0.5 + dy] as const
  // split on commas outside parentheses (color functions like rgb(1, 2, 3) nest their own),
  // then each stop at the space before its percent offset. Browsers drop the offsets of
  // evenly spaced stops from computed values, so a stop without one gets its even spacing
  // (color bars set all offsets or none, so mixed lists needn't interpolate per CSS).
  const parts = args.split(/,(?![^(]*\))/).map((stop) => stop.trim())
  const stops = parts.map((stop, idx) => {
    const { color = stop, offset = `${(100 * idx) / Math.max(1, parts.length - 1)}%` } =
      /^(?<color>.+?)\s+(?<offset>-?[\d.]+%)$/.exec(stop)?.groups ?? {}
    return [color, offset] as const
  })
  // anything else between the commas (a second layer, a px offset, a color hint) is no stop
  if (!stops.every(([color]) => paint_color(color))) return null
  return { vector, stops }
}

// numbers the clip paths and gradients overlay redraws define (renamed per export, see rename_ids)
let overlay_def_count = 0

// computed CSS lengths carry px, which Number() rejects
const px = (length: string): number => Number.parseFloat(length) || 0 // oxlint-disable-line unicorn/prefer-number-coercion
const BORDER_SIDES = [`Top`, `Right`, `Bottom`, `Left`] as const

type Box = { x: number; y: number; width: number; height: number }
// What a box that cuts off its overflow shows (its padding box, within what its ancestors
// show), and the call that clips its content once any of it is cut
type Clip = { shown: Bounds; cut: () => void }
// A positioned element its stacking context paints after the in-flow content
type Layered = { node: Element; layer: number; paint: () => void }

// The CSS properties that make any element a stacking context, with the value that doesn't
const STACKING_PROPS = [
  [`opacity`, `1`],
  [`transform`, `none`],
  [`filter`, `none`],
  [`perspective`, `none`],
  [`clipPath`, `none`],
  [`isolation`, `auto`],
  [`mixBlendMode`, `normal`],
] as const
// (an engine that leaves a property out of computed styles reports it empty)
const makes_stacking_context = (style: CSSStyleDeclaration): boolean =>
  STACKING_PROPS.some(([prop, plain]) => style[prop] !== `` && style[prop] !== plain)

// Redraw an HTML element as SVG in the coordinate frame of `origin` (the figure's box): solid
// and gradient backgrounds become rects, borders strokes, nested SVGs (legend markers, whole
// charts) are cloned in place, canvases become images (see embed_canvases), text runs become
// <text> at their laid-out position with the computed font. What a scroller or a rounded box
// cuts off is clipped (and left out where none of it shows), and positioned elements paint
// in stacking order.
function overlay_to_svg(
  root: HTMLElement,
  origin: DOMRect,
  state: WalkState,
): SVGElement {
  // clipPath and linearGradient never render themselves, so they can live in the group. The
  // reset paints stop it inheriting the chart root's (e.g. a centered text-anchor)
  const group = svg_el(`g`, { 'text-anchor': `start`, stroke: `none` })
  const box = (rect: DOMRect): Box => ({
    x: rect.left - origin.left,
    y: rect.top - origin.top,
    width: rect.width,
    height: rect.height,
  })
  // where redraws go, and the clips around them from the outermost in
  let target = group
  let clips: Clip[] = []
  // the content group of every box that cuts off its overflow, outermost first
  const contents: SVGElement[] = []
  // Whether any of a box about to be drawn shows. What shows grows the figure's extent, and
  // a box reaching (by half a px or more) past a clip has that clip cut it.
  const drawn = ({ x, y, width, height }: Box): boolean => {
    let [left, top, right, bottom] = [x, y, x + width, y + height]
    for (const { shown, cut } of clips) {
      const [inner_left, inner_top, inner_right, inner_bottom] = shown
      if (
        left < inner_left - 0.5 ||
        top < inner_top - 0.5 ||
        right > inner_right + 0.5 ||
        bottom > inner_bottom + 0.5
      )
        cut()
      left = Math.max(left, inner_left)
      top = Math.max(top, inner_top)
      right = Math.min(right, inner_right)
      bottom = Math.min(bottom, inner_bottom)
    }
    if (left > right || top > bottom) return false
    const extent = state.extent
    state.extent = [
      Math.min(extent[0], left),
      Math.min(extent[1], top),
      Math.max(extent[2], right),
      Math.max(extent[3], bottom),
    ]
    return true
  }
  const faded = (opacity: number) => opacity < 1 && { opacity }

  // An element's own box: its background, then its border over that
  const add_box = (rect: Box, style: CSSStyleDeclaration, opacity: number) => {
    if (!(rect.width > 0 && rect.height > 0)) return
    const radius = px(style.borderTopLeftRadius)
    // the color, then a gradient over it
    const fills = [svg_color(style.backgroundColor)]
    const gradient = parse_linear_gradient(style.backgroundImage)
    if (gradient) {
      const id = `export-overlay-gradient-${++overlay_def_count}`
      const [x1, y1, x2, y2] = gradient.vector
      const element_gradient = svg_el(`linearGradient`, { id, x1, y1, x2, y2 })
      for (const [color, offset] of gradient.stops)
        element_gradient.append(
          svg_el(`stop`, { offset, 'stop-color': svg_color(color) }),
        )
      target.append(element_gradient)
      fills.push(`url(#${id})`)
    }
    for (const fill of fills)
      if (fill && !is_no_paint(fill) && drawn(rect))
        target.append(
          svg_el(`rect`, {
            ...rect,
            ...(radius && { rx: radius }),
            fill,
            ...faded(opacity),
          }),
        )
    // Borders run along the middle of their width (a computed width is 0 for style none)
    const { x, y, width, height } = rect
    const [right, bottom] = [x + width, y + height]
    const ends: Record<(typeof BORDER_SIDES)[number], (half: number) => Bounds> = {
      Top: (half) => [x, y + half, right, y + half],
      Right: (half) => [right - half, y, right - half, bottom],
      Bottom: (half) => [x, bottom - half, right, bottom - half],
      Left: (half) => [x + half, y, x + half, bottom],
    }
    const sides = BORDER_SIDES.flatMap((side) => {
      const thick = px(style[`border${side}Width`])
      const stroke = thick > 0 ? svg_color(style[`border${side}Color`]) : `none`
      return is_no_paint(stroke) ? [] : [{ ends: ends[side], stroke, thick }]
    })
    const [first] = sides
    if (!first || !drawn(rect)) return
    const { stroke, thick } = first
    // one stroked box keeps the corner radius, which separate sides could not
    if (
      sides.length === 4 &&
      sides.every((side) => side.thick === thick && side.stroke === stroke)
    ) {
      const corner = Math.max(0, radius - thick / 2)
      const inset = {
        x: x + thick / 2,
        y: y + thick / 2,
        width: Math.max(0, width - thick),
        height: Math.max(0, height - thick),
      }
      const paint = { fill: `none`, stroke, 'stroke-width': thick, ...faded(opacity) }
      target.append(svg_el(`rect`, { ...inset, ...(corner && { rx: corner }), ...paint }))
      return
    }
    for (const side of sides) {
      const [x1, y1, x2, y2] = side.ends(side.thick / 2)
      const paint = { stroke: side.stroke, 'stroke-width': side.thick, ...faded(opacity) }
      target.append(svg_el(`line`, { x1, y1, x2, y2, ...paint }))
    }
  }

  // One <text> per laid-out line. A text node its container wrapped spans several: its words
  // are measured one by one, each starting a new line where its box sits below the last.
  const add_text = (node: Text, style: CSSStyleDeclaration, opacity: number) => {
    const thick = px(style.getPropertyValue(`-webkit-text-stroke-width`))
    const stroke =
      thick > 0 ? svg_color(style.getPropertyValue(`-webkit-text-stroke-color`)) : `none`
    const range = document.createRange()
    range.selectNodeContents(node)
    const lines: { start: number; end: number; top: number }[] = []
    if (range.getClientRects().length < 2)
      lines.push({ start: 0, end: node.data.length, top: 0 })
    else
      for (const word of node.data.matchAll(/\S+/g)) {
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        const { top, height } = range.getBoundingClientRect()
        const line = lines.at(-1)
        if (line && top - line.top < height / 2) line.end = word.index + word[0].length
        else lines.push({ start: word.index, end: word.index + word[0].length, top })
      }
    for (const { start, end } of lines) {
      const raw = node.data.slice(start, end).replaceAll(/\s+/g, ` `).trim()
      if (!raw) continue
      range.setStart(node, start)
      range.setEnd(node, end)
      const rect = box(range.getBoundingClientRect())
      if (!(rect.width > 0 || rect.height > 0) || !drawn(rect)) continue
      const text_el = svg_el(`text`, {
        x: rect.x,
        y: rect.y + rect.height / 2,
        'dominant-baseline': `central`,
        fill: svg_color(style.color),
        'font-size': px(style.fontSize),
        'font-family': style.fontFamily,
        ...(![`400`, `normal`].includes(style.fontWeight) && {
          'font-weight': style.fontWeight,
        }),
        ...(style.fontStyle !== `normal` && { 'font-style': style.fontStyle }),
        ...(!is_no_paint(stroke) && {
          stroke,
          'stroke-width': thick,
          'paint-order': style.getPropertyValue(`paint-order`),
        }),
        ...faded(opacity),
      })
      // the DOM keeps the authored case: CSS changes it only on screen
      text_el.textContent =
        style.textTransform === `uppercase`
          ? raw.toUpperCase()
          : style.textTransform === `lowercase`
            ? raw.toLowerCase()
            : raw
      target.append(text_el)
    }
  }

  // Paints what a stacking context deferred: lowest layer first, document order within one.
  // Painting an element may defer its own descendants, which then need sorting in.
  const flush = (context: Layered[]) => {
    const scope = [target, clips] as const
    let sorted = false
    while (context.length) {
      if (!sorted)
        context.sort(
          (one, other) =>
            one.layer - other.layer ||
            (one.node.compareDocumentPosition(other.node) &
            Node.DOCUMENT_POSITION_FOLLOWING
              ? -1
              : 1),
        )
      const n_left = context.length - 1
      context.shift()?.paint()
      sorted = context.length === n_left
    }
    ;[target, clips] = scope
  }

  const walk = (element: Element, parent_opacity: number, context: Layered[]) => {
    // Interactive controls have no static rendering (and raster exports must stay untainted)
    if (element.matches(`input, select, button, textarea, [data-export-exclude]`)) return
    const style = getComputedStyle(element)
    // a stand-in hidden on screen keeps its layout, unless it is not displayed at all
    const stand_in = element.hasAttribute(`data-export-only`)
    if (style.display === `none` || (style.visibility === `hidden` && !stand_in)) return
    // clipped to a pixel: screen-reader text (`.sr-only`), on no screen and in no figure
    const rect = box(element.getBoundingClientRect())
    if (style.overflow !== `visible` && rect.width <= 1 && rect.height <= 1) return
    const own_opacity = stand_in || style.opacity === `` ? 1 : Number(style.opacity)
    const opacity = parent_opacity * own_opacity
    if (!(opacity > 0)) return
    if (element instanceof SVGSVGElement) {
      if (!drawn(rect)) return
      const clone = element.cloneNode(true) as SVGSVGElement
      prepare_clone(element, clone, null, false, { ...state, ...NESTED })
      // a chart drawing past its box (axis labels, edge strokes) does so here too
      const overflow = style.overflow === `visible` && { overflow: `visible` }
      target.append(set_attrs(clone, { ...rect, ...faded(opacity), ...overflow }))
      return
    }
    if (element instanceof HTMLCanvasElement) {
      const laid_out = rect.width > 0 && rect.height > 0
      if (!(laid_out && element.width && element.height && drawn(rect))) return
      // stretched to its box, as CSS stretches a canvas
      const stretch = { preserveAspectRatio: `none` }
      const image = svg_el(`image`, { ...rect, ...faded(opacity), ...stretch })
      target.append(image)
      state.canvases.push([element, image])
      return
    }
    if (!element.hasAttribute(`data-export-backdrop`)) add_box(rect, style, opacity)
    const scope = [target, clips] as const
    // A box that cuts off its overflow (a scrolling table or legend, a rounded card) does so
    // here too: its content goes in a group, clipped to its padding box once any is cut
    if (![``, `visible`].includes(style.overflow) && style.display !== `inline`) {
      const [top, bottom] = [px(style.borderTopWidth), px(style.borderBottomWidth)]
      const [left, right] = [px(style.borderLeftWidth), px(style.borderRightWidth)]
      const inner = {
        x: rect.x + left,
        y: rect.y + top,
        width: rect.width - left - right,
        height: rect.height - top - bottom,
      }
      const corner = Math.max(0, px(style.borderTopLeftRadius) - left)
      const content = svg_el(`g`, {})
      const outer = clips.at(-1)?.shown ?? [-Infinity, -Infinity, Infinity, Infinity]
      const cut = () => {
        if (content.hasAttribute(`clip-path`)) return
        const id = `export-overlay-clip-${++overlay_def_count}`
        const clip = svg_el(`clipPath`, { id })
        clip.append(svg_el(`rect`, { ...inner, ...(corner && { rx: corner }) }))
        content.before(clip)
        content.setAttribute(`clip-path`, `url(#${id})`)
      }
      target.append(content)
      contents.push(content)
      target = content
      clips = [
        ...clips,
        {
          shown: [
            Math.max(outer[0], inner.x),
            Math.max(outer[1], inner.y),
            Math.min(outer[2], inner.x + inner.width),
            Math.min(outer[3], inner.y + inner.height),
          ],
          cut,
        },
      ]
      // round corners cut whatever reaches them
      if (corner) cut()
    }
    // Children paint in CSS stacking order, not DOM order: negative z-index first (lowest
    // first), then in-flow content. Positioned ones (z-index auto or 0, then positive) wait
    // for the stacking context they belong to, which may be far up: a sticky table header
    // paints over the rows of a later <tbody>. A numeric z-index starts a context of its own,
    // 0 and negative ones included; a 0 one paints with the auto ones. So does an element
    // that opacity, a transform or the like makes a context, positioned or not.
    const layer_of = (node: Element): [layer: number, isolated: boolean] => {
      const computed = getComputedStyle(node)
      const isolated = makes_stacking_context(computed)
      if (computed.position === `static`) return isolated ? [0.5, true] : [0, false]
      const z_index = Number(computed.zIndex) // NaN for auto
      return [z_index || 0.5, isolated || !Number.isNaN(z_index)]
    }
    const [into, within] = [target, clips]
    const below: Layered[] = []
    const in_flow: (Element | Text)[] = []
    for (const node of element.childNodes) {
      if (node instanceof Text) in_flow.push(node)
      if (!(node instanceof Element)) continue
      const [layer, isolated] = layer_of(node)
      if (layer === 0) in_flow.push(node)
      else {
        const paint = () => {
          ;[target, clips] = [into, within]
          const own: Layered[] = []
          walk(node, opacity, isolated ? own : context)
          flush(own)
        }
        ;(layer < 0 ? below : context).push({ node, layer, paint })
      }
    }
    flush(below)
    for (const node of in_flow) {
      if (node instanceof Text) add_text(node, style, opacity)
      else walk(node, opacity, context)
    }
    ;[target, clips] = scope
  }
  const root_context: Layered[] = []
  walk(root, 1, root_context)
  flush(root_context)
  // a content group nothing was cut from only held its content
  for (const content of contents.toReversed())
    if (!content.hasAttribute(`clip-path`)) content.replaceWith(...content.childNodes)
  return group
}

// SVG redraws of the HTML overlays a chart lays over `svg` (siblings marked
// data-export-overlay), each mapped from its CSS px into the chart's user units
export function export_overlays(svg: SVGElement, state: WalkState): SVGElement[] {
  const overlays = [
    ...(svg.parentElement?.querySelectorAll<HTMLElement>(`[data-export-overlay]`) ?? []),
  ].filter((overlay) => !svg.contains(overlay))
  if (overlays.length === 0) return []
  const origin = svg.getBoundingClientRect()
  // Overlay boxes are CSS px from the SVG's box: a viewBox scaling or offsetting user units
  // (preserveAspectRatio included) needs the inverse screen mapping. Null when not rendered.
  const ctm = svg instanceof SVGGraphicsElement ? svg.getScreenCTM() : null
  const to_user =
    ctm && DOMMatrix.fromMatrix(ctm).inverse().translate(origin.left, origin.top)
  const entries = ([`a`, `b`, `c`, `d`, `e`, `f`] as const).map(
    (entry) => to_user?.[entry],
  )
  return overlays.map((overlay) => {
    const group = overlay_to_svg(overlay, origin, state)
    if (to_user && !to_user.isIdentity)
      group.setAttribute(`transform`, `matrix(${entries})`)
    return group
  })
}

// An HTML element (a CSS-grid heatmap, a viewer's canvas under its labels, a panel of charts)
// as a standalone SVG: the overlay redraw applied to the element itself inside an SVG of its
// size, so HTML figures share the SVG and raster path. Its canvases embed at `dpi`.
export async function html_figure(
  element: HTMLElement,
  dpi: number,
  background?: string,
): Promise<Figure> {
  const rect = element.getBoundingClientRect()
  if (!(rect.width > 0 && rect.height > 0))
    throw new Error(`Cannot export an element that has not been laid out (zero size)`)
  const state = walk_state()
  const group = overlay_to_svg(element, rect, state)
  const [left, top, right, bottom] = state.extent
  if (left > right) throw new Error(`Nothing to export: the element draws nothing`)
  // A backdrop gives up its own box, so the figure spans what it holds (in whole px, within
  // the element): a viewer without the toolbar row left out above it
  let box: SvgViewbox = [0, 0, rect.width, rect.height]
  if (element.hasAttribute(`data-export-backdrop`)) {
    const [x, y] = [Math.max(0, Math.floor(left)), Math.max(0, Math.floor(top))]
    const x_end = Math.min(rect.width, Math.ceil(right))
    const y_end = Math.min(rect.height, Math.ceil(bottom))
    box = [x, y, x_end - x, y_end - y]
  }
  const svg = svg_el(`svg`, {})
  svg.append(group)
  await embed_canvases(state.canvases, dpi, background)
  // borders stroke inside their boxes and nested charts inside theirs: nothing to pad for
  return { svg, box, pad: 0 }
}
