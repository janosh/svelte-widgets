import { css_px } from '../attachments/shared.ts'
import type { AnchorRect, Placement, PositionResult } from '../position.ts'
import { clamp } from '../utils.ts'

// The look tooltips and popovers share. Inline, so that they need no stylesheet of their own:
// pages theme both through the variables, a single one through its `style`.
// `break-word` over `anywhere`, which lets a popover's table columns shrink to one letter.
export const SURFACE_STYLE = `
  background-color: var(--tooltip-bg, light-dark(#fff, #2a2a2e));
  color: var(--text-color, light-dark(#222, #eee));
  border: var(--tooltip-border, 1px solid var(--border-color, light-dark(lightgray, #555)));
  padding: var(--tooltip-padding, 2px 6px); border-radius: var(--tooltip-radius, 5pt);
  font-size: var(--tooltip-font-size, 0.8rem); line-height: 1.4;
  overflow-wrap: break-word; white-space: normal;
  filter: var(--tooltip-shadow, drop-shadow(0 2px 8px rgba(0,0,0,0.25)));
`

// the surface side the arrow hangs off and its rotation
const ARROW_PLACEMENT: Record<Placement, readonly [Placement, number]> = {
  top: [`bottom`, 135],
  bottom: [`top`, 315],
  left: [`right`, 45],
  right: [`left`, 225],
}
const is_transparent = (color: string): boolean =>
  [``, `transparent`, `rgba(0, 0, 0, 0)`].includes(color)
// Computed colors give alpha as rgba()'s 4th argument or after a slash (color(), oklch()), and
// omit it when opaque
const is_opaque = (color: string): boolean => {
  const alpha = /(?:^rgba\(.*,|\/)\s*(?<value>[\d.]+)\s*\)$/u.exec(color)?.groups?.value
  return !is_transparent(color) && Number(alpha ?? 1) >= 1
}

// Shapes and places the arrow of a tooltip or popover `surface`, a child of it, so that its tip
// points at the anchor's center
export const sync_arrow_styles = (
  surface: HTMLElement,
  arrow: HTMLElement,
  { placement, top, left }: PositionResult,
  anchor_rect: AnchorRect,
  surface_size: { width: number; height: number },
): void => {
  const styles = getComputedStyle(surface)
  const background = styles.backgroundColor
  const arrow_px = css_px(styles.getPropertyValue(`--tooltip-arrow-size`), 6)
  const [inset_side, rotation_deg] = ARROW_PLACEMENT[placement]
  const vertical = placement === `top` || placement === `bottom`
  const [dimension, anchor_center] = vertical
    ? [surface_size.width, (anchor_rect.left + anchor_rect.right) / 2 - left]
    : [surface_size.height, (anchor_rect.top + anchor_rect.bottom) / 2 - top]
  // Keep the tip off a curve: the radii of the two corners flanking the side the arrow hangs
  // off, in cross-axis order. Only a consumer stylesheet makes corners (or the borders below)
  // differ, every shorthand variable sets all four alike.
  const corner_inset = (side: string): number => {
    const corner = vertical ? `${inset_side}-${side}` : `${side}-${inset_side}`
    return arrow_px + css_px(styles.getPropertyValue(`border-${corner}-radius`))
  }
  const min_center = corner_inset(vertical ? `left` : `top`)
  const max_center = dimension - corner_inset(vertical ? `right` : `bottom`)
  const cross_axis_center =
    max_center < min_center ? dimension / 2 : clamp(anchor_center, min_center, max_center)
  const fill_color = is_transparent(background)
    ? `var(--tooltip-bg, light-dark(#fff, #2a2a2e))`
    : background
  // A transparent border still takes up layout, but the arrow only continues a painted one,
  // at its edge's width
  const layout_border = (side: string) =>
    css_px(styles.getPropertyValue(`border-${side}-width`))
  const border_color = styles.getPropertyValue(`border-${inset_side}-color`)
  const border_width = is_transparent(border_color) ? 0 : layout_border(inset_side)
  const arrow_side = (arrow_px + border_width) * Math.SQRT2
  // The kept triangle's legs (the square's top and right sides) draw the outline; its base
  // sits on the surface's inner border edge, so its fill hides the surface border there. With
  // no margin, device-pixel snapping could stop the fill at the outer edge and leave the border
  // as a seam across the base, so the clip reaches 1px past the base into the surface (√2 along
  // a side), over the other two sides, kept transparent so the overlap is fill on fill. Only an
  // opaque surface hides that strip: over a translucent or transparent one it would show.
  const overlap = Math.SQRT2
  const clip = is_opaque(background)
    ? `polygon(0 0, 100% 0, 100% 100%, calc(100% - ${overlap}px) 100%, 0 ${overlap}px)`
    : `polygon(0 0, 100% 0, 100% 100%)`
  // Insets resolve against the padding box, the measurements above are border-box, so both
  // axes add the surface's border back. On the main axis the square's center sits on the border
  // edge, so the tip clears the surface by exactly `arrow_px`.
  const cross_side = vertical ? `left` : `top`
  const cross_inset = cross_axis_center - arrow_side / 2 - layout_border(cross_side)
  const main_inset = -arrow_side / 2 - (layout_border(inset_side) - border_width)
  arrow.style.cssText = `position: absolute; box-sizing: border-box; width: ${arrow_side}px; height: ${arrow_side}px; pointer-events: none; background: ${fill_color}; border: ${border_width}px solid transparent; border-top-color: ${border_color}; border-right-color: ${border_color}; clip-path: ${clip}; transform: rotate(${rotation_deg}deg); ${cross_side}: ${cross_inset}px; ${inset_side}: ${main_inset}px;`
}
