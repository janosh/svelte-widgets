import { composed_parent } from './shared.ts'

export interface ContrastOptions {
  // Fill behind the text (required by pick_contrast_color); the attachment defaults it to what
  // the node shows, its own background over everything behind it
  bg_color?: string
  // Opaque color a translucent bg_color is painted over, required for one since assuming a
  // white page is wrong in dark mode; the attachment resolves it from behind the node.
  backdrop?: string
  // Contrast ratio the lighter choice needs to win (default 4.5, WCAG AA body text)
  min_ratio?: number
  choices?: readonly [string, string] // in either order; translucent ones blend over the bg
}

// === CSS color parsing ===
// Hex, rgb()/rgba() and hsl()/hsla() literals with number channels, black, white and
// transparent are read here without a DOM, which covers most computed backgrounds and SSR.
// Every other color (named, oklch(), color(), wide gamut, color-mix()) needs a browser: its
// computed value is painted onto a 1x1 canvas and read back as 8-bit sRGB.
type Rgba = [red: number, green: number, blue: number, alpha: number]

const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, value))
const NUMBER = String.raw`([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)`
const [COMMA, SPACE, SLASH] = [String.raw`\s*,\s*`, String.raw`\s+`, String.raw`\s*/\s*`]
// legacy comma syntax and modern space syntax with a slashed alpha, never mixed
const color_fn = (name: string, channels: string[], sep: string, alpha_sep: string) =>
  new RegExp(
    String.raw`^${name}a?\(\s*${channels.join(sep)}(?:${alpha_sep}${NUMBER}(%?))?\s*\)$`,
    `u`,
  )
// every syntax captures the same groups: first channel, its unit (an empty group for rgb()),
// second and third channel, alpha and its `%`
const RGB = [`${NUMBER}()`, NUMBER, NUMBER]
const HUE = `${NUMBER}(deg|grad|rad|turn)?`
const COLOR_SYNTAXES = [
  /* @__PURE__ */ color_fn(`rgb`, RGB, COMMA, COMMA),
  /* @__PURE__ */ color_fn(`rgb`, RGB, SPACE, SLASH),
  // legacy hsl() needs `%` on saturation and lightness, the modern syntax takes plain numbers too
  /* @__PURE__ */ color_fn(`hsl`, [HUE, `${NUMBER}%`, `${NUMBER}%`], COMMA, COMMA),
  /* @__PURE__ */ color_fn(`hsl`, [HUE, `${NUMBER}%?`, `${NUMBER}%?`], SPACE, SLASH),
]
const DEGREES_PER: Record<string, number> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
}
const KEYWORDS = new Map([
  [`black`, `#000`],
  [`white`, `#fff`],
  [`transparent`, `#0000`],
])

// CSS Color 4's hsl-to-rgb: hue in degrees, saturation and lightness 0..1, channels 0..255
const hsl_to_rgb = (hue: number, sat: number, light: number): number[] =>
  [0, 8, 4].map((offset) => {
    const sector = (offset + ((hue % 360) + 360) / 30) % 12
    const chroma = sat * Math.min(light, 1 - light)
    return 255 * (light - chroma * Math.max(-1, Math.min(sector - 3, 9 - sector, 1)))
  })

// hex, rgb()/rgba() and hsl()/hsla() with number channels, black, white and transparent as
// sRGB `[red, green, blue, alpha]` (channels 0..255, alpha 0..1); null for anything else
export const parse_color_literal = (color: string): Rgba | null => {
  const lower = color.trim().toLowerCase()
  const hex = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/u.exec(
    KEYWORDS.get(lower) ?? lower,
  )
  if (hex) {
    // #rgb(a) spells each channel once
    const digits = hex[0].slice(1)
    const pairs = digits.length < 6 ? digits.replaceAll(/./gu, `$&$&`) : digits
    const channel = (start: number) => Number.parseInt(pairs.slice(start, start + 2), 16)
    return [channel(0), channel(2), channel(4), pairs.length === 8 ? channel(6) / 255 : 1]
  }
  for (const syntax of COLOR_SYNTAXES) {
    const match = syntax.exec(lower)
    if (!match) continue
    const [, first, unit, second, third, alpha = `1`, percent] = match
    const channels = lower.startsWith(`rgb`)
      ? [first, second, third].map((channel) => clamp(Number(channel), 255))
      : hsl_to_rgb(
          Number(first) * Number(unit ? DEGREES_PER[unit] : 1),
          clamp(Number(second) / 100, 1),
          clamp(Number(third) / 100, 1),
        )
    return [...channels, clamp(Number(alpha) / (percent ? 100 : 1), 1)] as Rgba
  }
  return null
}

let painter: OffscreenCanvasRenderingContext2D | null = null

// The 8-bit sRGB pixel the browser paints `color` as, or null where the canvas rejects it or
// there is none. The canvas knows no context: currentcolor paints black, light-dark() is
// rejected and system colors take their light value, so pass computed colors (parse_color).
export const paint_color = (color: string): Rgba | null => {
  if (typeof OffscreenCanvas === `undefined`) return null
  painter ??= new OffscreenCanvas(1, 1).getContext(`2d`, { willReadFrequently: true })
  if (!painter) return null
  // the canvas ignores invalid colors, so one it took reads back the same over two sentinels
  painter.fillStyle = `#000`
  painter.fillStyle = color
  const first = painter.fillStyle
  painter.fillStyle = `#fff`
  painter.fillStyle = color
  if (painter.fillStyle !== first) return null
  painter.clearRect(0, 0, 1, 1)
  painter.fillRect(0, 0, 1, 1)
  const pixel = painter.getImageData(0, 0, 1, 1).data
  const [red = NaN, green = NaN, blue = NaN, alpha = NaN] = pixel
  return [red, green, blue, alpha / 255]
}

// `value` as the browser computes it inside `host`, null where it rejects it. The probe has no
// box: one in a grid or size container restyled and laid out all around it. Neither page CSS
// nor forced colors (which turn every text color into CanvasText) override it.
export const probe_color = (host: Element, value: string): string | null => {
  const probe = document.createElement(`span`)
  probe.style.setProperty(`color`, value, `important`)
  if (!probe.style.color) return null
  probe.style.setProperty(`display`, `none`, `important`)
  probe.style.setProperty(`forced-color-adjust`, `none`, `important`)
  // a shadow host's own children are unstyled unless slotted
  ;(host.shadowRoot ?? host).append(probe)
  const { color } = getComputedStyle(probe)
  probe.remove()
  return color || null
}

// The browser's computed value of a color, which resolves color-mix(), relative, system and
// light-dark() colors against the root's color-scheme into syntax the canvas paints. Null
// outside a browser, for rejected values, and for values depending on context the probe
// lacks (var(), currentcolor, attr(), env(), CSS-wide keywords).
export const computed_color = (value: string): string | null => {
  const root = globalThis.document?.documentElement
  const context_free =
    !/var\(|currentcolor|attr\(|env\(|^\s*(?:inherit|initial|unset|revert(?:-(?:layer|rule))?)\s*$/iu.test(
      value,
    )
  return root && context_free ? probe_color(root, value) : null
}

// An absolute (computed) color, read as text where it can be, so alpha stays exact and named
// or hsl() colors skip the canvas readback, else painted
const read_absolute = (color: string): Rgba | null =>
  parse_color_literal(color) ?? paint_color(color)

// Any CSS color but var() and currentcolor as sRGB `[red, green, blue, alpha]` (channels
// 0..255, alpha 0..1), or null when unreadable. The browser resolves what
// parse_color_literal can't against the root's color-scheme (computed_color), then reads it.
export const parse_color = (color: string): Rgba | null => {
  const direct = parse_color_literal(color)
  if (direct) return direct
  const computed = computed_color(color)
  return computed === null ? null : read_absolute(computed)
}

// Computed alphas round-trip through 8 bits, so a nominally opaque one can land just shy of 1
const OPAQUE = 0.999

// Paint `top` over `bottom` (source-over), keeping alpha until a layer is opaque.
const composite_color = (top: Rgba, bottom: Rgba): Rgba => {
  const share = bottom[3] * (1 - top[3])
  const alpha = top[3] + share
  const channel = (idx: 0 | 1 | 2) => (top[idx] * top[3] + bottom[idx] * share) / alpha
  return [channel(0), channel(1), channel(2), alpha]
}

const read_color = (color: string): Rgba => {
  const parsed = parse_color(color)
  if (parsed) return parsed
  const reason = globalThis.document
    ? `var() and currentcolor never resolve`
    : `without a DOM only hex, rgb()/rgba() and hsl()/hsla() with number channels, black, white and transparent are read`
  throw new Error(`pick_contrast_color: cannot read color \`${color}\` (${reason})`)
}

// WCAG 2 relative luminance of an opaque color, from linearized sRGB channels
const relative_luminance = ([red, green, blue]: Rgba): number => {
  const linear = (channel: number) => {
    const unit = channel / 255
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}
const luminance_ratio = (lum_a: number, lum_b: number): number =>
  (Math.max(lum_a, lum_b) + 0.05) / (Math.min(lum_a, lum_b) + 0.05)

// The browser reports 8-bit channels; match that rather than emit blend fractions
const rgb_string = ([red, green, blue]: Rgba): string =>
  `rgb(${Math.round(red)} ${Math.round(green)} ${Math.round(blue)})`

// The page canvas the root paints where nothing else does: white, or the browser's dark
// canvas under a dark root color-scheme. A nested color-scheme repaints nothing, so only the
// root's counts. DOMs without system colors (happy-dom, jsdom) paint white.
const page_canvas = (): Rgba => parse_color(`Canvas`) ?? [255, 255, 255, 1]

// The background-color a node is fading to, else has: right after a theme change, the computed
// one of a node with a CSS transition is still the old theme's
const settled_bg_color = (node: Element): string => {
  const fade = node
    .getAnimations?.()
    .find((anim) => (anim as CSSTransition).transitionProperty === `background-color`)
  const [, end] = (fade?.effect as KeyframeEffect | undefined)?.getKeyframes() ?? []
  return String(end?.backgroundColor ?? getComputedStyle(node).backgroundColor)
}

// Effective background behind a node: a translucent ancestor only tints what it sits on,
// so keep walking and blend, down to the page canvas when nothing opaque is painted.
// Shadow roots paint nothing, so the walk continues at their host.
export const get_bg_color = (element: Element | null): string => {
  let composite: Rgba | undefined
  for (let node = element; node; node = composed_parent(node)) {
    const bg_color = settled_bg_color(node)
    // computed, so already resolved against its context
    const layer = read_absolute(bg_color)
    if (!layer || layer[3] === 0) continue
    // Nothing translucent above it: hand back the color as authored, unconverted
    if (!composite && layer[3] >= OPAQUE) return bg_color
    composite = composite ? composite_color(composite, layer) : layer
    if (composite[3] >= OPAQUE) return rgb_string(composite)
  }
  return rgb_string(composite ? composite_color(composite, page_canvas()) : page_canvas())
}

// The lighter choice whenever it reaches min_ratio, else the higher-contrast one (black or
// white always reaches 4.58:1). Pure max-ratio flips near-ties like #4e79a7 (black 4.62:1,
// white 4.55:1) to black, which reads worse; APCA puts white on mid-tones at 2.7-3.3:1.
export const pick_contrast_color = (
  options: ContrastOptions & { bg_color: string },
): string => {
  const { bg_color, backdrop, min_ratio = 4.5, choices = [`black`, `white`] } = options
  const fill = read_color(bg_color)
  if (backdrop === undefined && fill[3] < OPAQUE) {
    throw new Error(
      `pick_contrast_color: translucent bg_color \`${bg_color}\` needs a backdrop`,
    )
  }
  const base = backdrop === undefined ? fill : read_color(backdrop)
  if (base[3] < OPAQUE) {
    throw new Error(`pick_contrast_color: backdrop must be opaque, got \`${backdrop}\``)
  }
  const background = composite_color(fill, base)
  const bg_luminance = relative_luminance(background)
  const rate = (choice: string) => {
    const luminance = relative_luminance(composite_color(read_color(choice), background))
    return { choice, luminance, ratio: luminance_ratio(luminance, bg_luminance) }
  }
  const [first, second] = [rate(choices[0]), rate(choices[1])]
  const lighter = second.luminance >= first.luminance ? second : first
  if (lighter.ratio >= min_ratio) return lighter.choice
  return first.ratio >= second.ratio ? first.choice : second.choice
}

// Sets text color once at setup to whichever of `choices` reads better on the background
// behind the node. For dynamic fills, re-run with an explicit bg_color.
export const contrast_color =
  (options: ContrastOptions = {}) =>
  (node: Element): (() => void) | undefined => {
    if (!(node instanceof HTMLElement)) return undefined
    const previous_color = node.style.color
    // An explicit bg_color replaces the node's own fill, so only its parent's background
    // shows through a translucent one; otherwise the node's fill is read with what's behind it
    const { bg_color } = options
    node.style.color = pick_contrast_color(
      bg_color === undefined
        ? { ...options, bg_color: get_bg_color(node) }
        : { backdrop: get_bg_color(composed_parent(node)), ...options, bg_color },
    )
    return () => {
      node.style.color = previous_color
    }
  }
