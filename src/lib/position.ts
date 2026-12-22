import { clamp } from './utils.ts'

// "pick a side that fits, then stay on screen", shared by every floating surface

export type Placement = `top` | `right` | `bottom` | `left`

export type AnchorRect = { top: number; left: number; bottom: number; right: number }

export type PositionOptions = {
  placement?: Placement | `auto`
  align?: `center` | `start` | `end` // start/end line up the matching anchor/floating edges
  offset?: number // gap between anchor and floating box
  cross_axis_offset?: number // nudge perpendicular to the chosen side
  padding?: number // closest the floating box may come to a viewport edge
  boundary?: AnchorRect
  // true tries the opposite side then the perpendicular ones. A list is the sides `auto` picks
  // from, or a named placement's fallbacks after it, so e.g. a dropdown never lands beside its input
  flip?: boolean | readonly Placement[]
  // true slides along any viewport edge rather than overflow it. An edge list only clamps
  // against those edges: a dropdown passes [`top`] so it never slides up over its input
  // when overflowing below, yet its first entries never leave the top of the screen
  shift?: boolean | readonly Placement[]
}

export type PositionResult = { top: number; left: number; placement: Placement }

const FLIP_ORDER: Record<Placement, Placement[]> = {
  bottom: [`bottom`, `top`, `right`, `left`],
  top: [`top`, `bottom`, `right`, `left`],
  right: [`right`, `left`, `bottom`, `top`],
  left: [`left`, `right`, `bottom`, `top`],
}

// Viewport coordinates by default; callers add scroll offsets when positioning absolutely.
export function compute_position(
  anchor: AnchorRect,
  floating: { width: number; height: number },
  options: PositionOptions = {},
): PositionResult {
  const {
    placement = `bottom`,
    align = `center`,
    offset = 0,
    cross_axis_offset = 0,
    padding = 0,
    boundary = {
      top: 0,
      left: 0,
      right: globalThis.innerWidth,
      bottom: globalThis.innerHeight,
    },
    flip = true,
    shift = true,
  } = options
  const requested = placement === `auto` ? `bottom` : placement
  // Room between the anchor and the boundary on each side, gap already deducted.
  const free_space: Record<Placement, number> = {
    top: anchor.top - boundary.top - padding - offset,
    bottom: boundary.bottom - padding - anchor.bottom - offset,
    left: anchor.left - boundary.left - padding - offset,
    right: boundary.right - padding - anchor.right - offset,
  }
  const vertical = (side: Placement): boolean => side === `top` || side === `bottom`
  // Only main-axis overflow flips; counting the cross axis (shifting's job) would send an
  // edge-aligned bottom tooltip to the left instead.
  const candidates =
    typeof flip !== `boolean`
      ? placement === `auto`
        ? flip
        : [requested, ...flip]
      : flip
        ? FLIP_ORDER[requested]
        : [requested]

  // Plain `auto` breaks overflow ties above or below before beside (a tooltip beside a
  // trigger in a row of chips covers its neighbors), then on free space
  const rank_by_space = flip === true && placement === `auto`
  let chosen = requested
  let least_overflow = Infinity
  let greatest_space = -Infinity
  for (const candidate of candidates) {
    const size = vertical(candidate) ? floating.height : floating.width
    const candidate_overflow = Math.max(0, size - free_space[candidate])
    if (
      candidate_overflow < least_overflow ||
      (rank_by_space &&
        candidate_overflow === least_overflow &&
        (vertical(candidate) === vertical(chosen)
          ? free_space[candidate] > greatest_space
          : vertical(candidate)))
    ) {
      chosen = candidate
      least_overflow = candidate_overflow
      if (!rank_by_space && candidate_overflow === 0) break
      greatest_space = free_space[candidate]
    }
  }

  function coordinate(near: Placement, far: Placement, size: number) {
    const start = near === `top` ? anchor.top : anchor.left
    const end = far === `bottom` ? anchor.bottom : anchor.right
    let value: number
    if (chosen === near) value = start - size - offset
    else if (chosen === far) value = end + offset
    else if (align === `start`) value = start + cross_axis_offset
    else if (align === `end`) value = end - size + cross_axis_offset
    else value = start + (end - start - size) / 2 + cross_axis_offset

    if (!shift) return value
    const min = (near === `top` ? boundary.top : boundary.left) + padding
    const max = (far === `bottom` ? boundary.bottom : boundary.right) - size - padding
    // Oversize boxes reverse the limits. For an explicit edge list, prefer top/left.
    if (shift === true) return clamp(value, Math.min(min, max), Math.max(min, max))
    if (shift.includes(far)) value = Math.min(value, max)
    return shift.includes(near) ? Math.max(value, min) : value
  }
  return {
    top: coordinate(`top`, `bottom`, floating.height),
    left: coordinate(`left`, `right`, floating.width),
    placement: chosen,
  }
}
