import type { Attachment } from 'svelte/attachments'
import type { Placement, PositionOptions } from '../position'
import { clamp } from '../utils'
import { compute_position } from '../position'
import { auto_update_position } from './float'
import { css_px, escape_layer, fallback_name, shrink_to_text } from './shared'

export type TooltipTrigger = `hover-focus` | `hover` | `focus`
export type TooltipWrap = `balance` | `normal` | `nowrap`
export type TooltipStrategy = `top-layer` | `fixed` | `absolute`
export type TooltipOpenVia = `pointer` | `focus`
// `visibility`: the trigger was hidden, disconnected or lost its content
export type TooltipCloseVia = `pointer` | `blur` | `escape` | `visibility`

export type TooltipOpenDetail = { trigger: HTMLElement; via: TooltipOpenVia }
export type TooltipCloseDetail = { trigger: HTMLElement; via: TooltipCloseVia }

export interface TooltipOptions {
  content?: string | ((trigger: HTMLElement) => string)
  placement?: Placement | `auto`
  align?: PositionOptions[`align`]
  offset?: number
  cross_axis_offset?: number
  viewport_padding?: number
  boundary?: Element | `viewport`
  flip?: PositionOptions[`flip`]
  shift?: boolean
  strategy?: TooltipStrategy
  wrap?: TooltipWrap
  trigger?: TooltipTrigger
  // Allow touch-induced focus to open hover-focus help; touch hover stays suppressed.
  touch_focus?: boolean
  open_delay_ms?: number
  close_delay_ms?: number
  skip_delay_ms?: number
  on_open?: (detail: TooltipOpenDetail) => void
  on_close?: (detail: TooltipCloseDetail) => void
  // Never opens, but still holds the trigger's title so no native tooltip shows instead.
  // Toggling it re-attaches, which closes a tooltip that is open.
  disabled?: boolean
  delegate?: boolean | string
  style?: string
  show_arrow?: boolean
}

type TooltipRegistration = {
  root: HTMLElement
  options: TooltipOptions
  delegate_selector: string | null
  original_titles: Map<HTMLElement, string>
  cleaned: boolean
}

type ActiveTooltip = {
  registration: TooltipRegistration
  trigger: HTMLElement
  pointer_trigger: boolean
  pointer_surface: boolean
  focus: boolean
  open: boolean
  // Why a still-active tooltip was hidden: an Escape holds until the interaction ends, a
  // press only until the pointer leaves the trigger
  dismissed: `escape` | `pointer` | false
}

// `dismiss` keeps the tooltip active but hidden (see ActiveTooltip.dismissed)
type HideOptions = { dismiss?: ActiveTooltip[`dismissed`]; notify?: boolean }

const TOOLTIP_SOURCE_SELECTOR = `[title], [aria-label], [data-title]`
const TOOLTIP_CONTENT_ATTRIBUTES = [`title`, `aria-label`, `data-title`]
const TOOLTIP_OBSERVED_ATTRIBUTES = [
  ...TOOLTIP_CONTENT_ATTRIBUTES,
  `class`,
  `style`,
  `lang`,
  `dir`,
]
const TOOLTIP_CSS_VARS = [
  `--tooltip-bg`,
  `--text-color`,
  `--tooltip-border`,
  `--tooltip-padding`,
  `--tooltip-radius`,
  `--tooltip-font-size`,
  `--tooltip-font-family`,
  `--tooltip-shadow`,
  `--tooltip-max-width`,
  `--tooltip-max-height`,
  `--tooltip-opacity`,
  `--tooltip-arrow-size`,
  `--tooltip-transition`,
  `--tooltip-z-index`,
] as const

// how an ending interaction names its close: focus becomes blur, pointer keeps its name
const CLOSE_REASON = { pointer: `pointer`, focus: `blur` } as const

// how far the arrow's fill reaches into the surface past its base (see sync_arrow_styles)
const ARROW_OVERLAP_PX = 1

const ARROW_PLACEMENT: Record<Placement, readonly [Placement, number]> = {
  top: [`bottom`, 135],
  bottom: [`top`, 315],
  left: [`right`, 45],
  right: [`left`, 225],
}

const handled_tooltip_events = new WeakSet<Event>()

const is_transparent = (color: string): boolean =>
  [``, `transparent`, `rgba(0, 0, 0, 0)`].includes(color.trim())
// Computed colors give alpha as rgba()'s 4th argument or after a slash (color(), oklch()), and
// omit it when opaque
const is_opaque = (color: string): boolean => {
  if (is_transparent(color)) return false
  const alpha = /(?:^rgba\(.*,|\/)\s*(?<value>[\d.]+)(?<percent>%?)\s*\)$/u.exec(
    color.trim(),
  )?.groups
  return !alpha || Number(alpha.value) >= (alpha.percent ? 100 : 1)
}

const tooltip_trigger = (options: TooltipOptions): TooltipTrigger =>
  options.trigger ?? `hover-focus`
const accepts_tooltip_trigger = (
  options: TooltipOptions,
  trigger: `hover` | `focus`,
): boolean => [trigger, `hover-focus`].includes(tooltip_trigger(options))

// A detached or non-rendering trigger anchors nothing. `checkVisibility` covers detachment,
// `display: none` and `content-visibility` alike.
const is_trigger_visible = (trigger: HTMLElement): boolean => trigger.checkVisibility()

const changed_attribute_names = (records: MutationRecord[], skip?: string): string[] =>
  records.flatMap(({ attributeName }) =>
    attributeName && attributeName !== skip ? [attributeName] : [],
  )

const described_by_tokens = (element: Element): string[] =>
  (element.getAttribute(`aria-describedby`) ?? ``).split(/\s+/u).filter(Boolean)

const first_nonempty = (...values: (string | null | undefined)[]): string | null =>
  values.find((value): value is string => Boolean(value)) ?? null

// A tooltip repeating its trigger's text adds nothing, unless the trigger or a descendant
// overflows (ellipsis, clipping), where it reveals the hidden part
const collapse_ws = (text: string | null) => text?.replaceAll(/\s+/g, ` `).trim() ?? ``
// aria-label names a control for assistive tech. As tooltip text it only helps an icon-only
// trigger: one showing its own text, or a checkbox/radio beside its label, already says it
const aria_label_tooltip = (trigger: HTMLElement): string | null =>
  trigger.textContent?.trim() ||
  trigger.matches(`input:is([type=checkbox], [type=radio])`)
    ? null
    : trigger.getAttribute(`aria-label`)
const repeats_visible_text = (trigger: HTMLElement, content: string): boolean =>
  collapse_ws(content) === collapse_ws(trigger.textContent) &&
  ![trigger, ...trigger.querySelectorAll<HTMLElement>(`*`)].some(
    (el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
  )

const add_description = (element: Element, id: string): void => {
  const tokens = described_by_tokens(element)
  if (!tokens.includes(id)) tokens.push(id)
  element.setAttribute(`aria-describedby`, tokens.join(` `))
}

const remove_description = (element: Element, id: string): void => {
  const tokens = described_by_tokens(element).filter((token) => token !== id)
  if (tokens.length > 0) element.setAttribute(`aria-describedby`, tokens.join(` `))
  else element.removeAttribute(`aria-describedby`)
}

// visual viewport (so an on-screen keyboard shrinks it), clipped to any boundary element
const resolve_boundary = (options: TooltipOptions, doc: Document) => {
  const view = doc.defaultView
  const visual = view?.visualViewport
  const [left, top] = [visual?.offsetLeft ?? 0, visual?.offsetTop ?? 0]
  const right = left + (visual?.width ?? view?.innerWidth ?? 0)
  const bottom = top + (visual?.height ?? view?.innerHeight ?? 0)
  if (!(options.boundary instanceof Element)) return { top, left, right, bottom }
  const limit = options.boundary.getBoundingClientRect()
  return {
    top: Math.max(top, limit.top),
    left: Math.max(left, limit.left),
    right: Math.min(right, limit.right),
    bottom: Math.min(bottom, limit.bottom),
  }
}

const sync_arrow_styles = (
  tooltip_el: HTMLElement,
  placement: Placement,
  trigger_rect: DOMRect,
  tooltip_rect: { width: number; height: number },
  left: number,
  top: number,
): void => {
  const arrow = tooltip_el.querySelector<HTMLElement>(`.custom-tooltip-arrow`)
  if (!arrow) return
  const styles = getComputedStyle(tooltip_el)
  const background = styles.backgroundColor.trim()
  const arrow_px = css_px(styles.getPropertyValue(`--tooltip-arrow-size`), 6)
  const [inset_side, rotation_deg] = ARROW_PLACEMENT[placement]
  const vertical = placement === `top` || placement === `bottom`
  const dimension = vertical ? tooltip_rect.width : tooltip_rect.height
  const anchor_center = vertical
    ? (trigger_rect.left + trigger_rect.right) / 2 - left
    : (trigger_rect.top + trigger_rect.bottom) / 2 - top
  // clamp keeps the tip off a curve, so it measures the two corners flanking the side the
  // arrow hangs off, in cross-axis order. Arrow tracks that edge (here and for its border
  // below), which only a consumer stylesheet can make differ from a fixed side: every
  // --tooltip-* shorthand sets all four alike.
  const corner_radius = (corner: string) =>
    css_px(styles.getPropertyValue(`border-${corner}-radius`))
  const [start_corner, end_corner] = vertical
    ? [`${inset_side}-left`, `${inset_side}-right`]
    : [`top-${inset_side}`, `bottom-${inset_side}`]
  const min_center = arrow_px + corner_radius(start_corner)
  const max_center = dimension - arrow_px - corner_radius(end_corner)
  const cross_axis_center =
    max_center < min_center ? dimension / 2 : clamp(anchor_center, min_center, max_center)
  const fill_color = is_transparent(background)
    ? `var(--tooltip-bg, light-dark(#fff, #2a2a2e))`
    : background
  // Width the border occupies in layout. `border_width` below is the painted width — the
  // same measurement zeroed on a see-through color — which is what the arrow draws; a
  // transparent border still takes up layout, so the two differ.
  const layout_border = (side: string) =>
    css_px(styles.getPropertyValue(`border-${side}-width`))
  // the arrow paints the border of the edge it continues, at that edge's width
  const border_color = styles.getPropertyValue(`border-${inset_side}-color`)
  const border_width = is_transparent(border_color) ? 0 : layout_border(inset_side)
  const arrow_side = (arrow_px + border_width) * Math.SQRT2
  // The kept triangle's legs (the square's top and right sides) draw the outline; its base
  // sits on the surface's inner border edge, so its fill hides the surface border there. With
  // no margin, device-pixel snapping could stop the fill at the outer edge and leave the border
  // as a seam across the base, so the clip reaches ARROW_OVERLAP_PX past the base into the
  // surface, over the other two sides, kept transparent so the overlap is fill on fill. Only
  // an opaque surface hides that strip: over a translucent or transparent one it would show.
  const overlap = is_opaque(background) ? ARROW_OVERLAP_PX * Math.SQRT2 : 0 // along a side
  const clip = overlap
    ? `polygon(0 0, 100% 0, 100% 100%, calc(100% - ${overlap}px) 100%, 0 ${overlap}px)`
    : `polygon(0 0, 100% 0, 100% 100%)`
  arrow.style.cssText = `position: absolute; box-sizing: border-box; width: ${arrow_side}px; height: ${arrow_side}px; pointer-events: none; background: ${fill_color}; border: ${border_width}px solid transparent; border-top-color: ${border_color}; border-right-color: ${border_color}; clip-path: ${clip}; transform: rotate(${rotation_deg}deg);`
  const set = (property: string, value: string) =>
    arrow.style.setProperty(property, value)
  // insets resolve against the padding box, measurements above are border-box, so both
  // axes add the surface's border back
  const cross_side = vertical ? `left` : `top`
  set(cross_side, `${cross_axis_center - arrow_side / 2 - layout_border(cross_side)}px`)
  // main axis: the square's center sits on the border edge, so the tip clears the surface
  // by exactly `arrow_px` and the painted border covers the overlap
  set(inset_side, `${-arrow_side / 2 - (layout_border(inset_side) - border_width)}px`)
}

// A title is often an icon button's only accessible name, so while one is stripped it names
// the trigger through fallback_name (only while nothing else does); restoring it drops that
const title_names = new WeakMap<HTMLElement, { title: string; release: () => void }>()
const release_title_name = (trigger: HTMLElement): void => {
  title_names.get(trigger)?.release()
  title_names.delete(trigger)
}
const strip_title = (trigger: HTMLElement, title: string): void => {
  trigger.removeAttribute(`title`)
  if (title_names.get(trigger)?.title === title) return
  release_title_name(trigger)
  if (title.trim())
    title_names.set(trigger, { title, release: fallback_name(title)(trigger) })
}
const restore_title = (trigger: HTMLElement, title: string): void => {
  if (!trigger.hasAttribute(`title`)) trigger.setAttribute(`title`, title)
  release_title_name(trigger)
}

const remember_and_strip_title = (
  registration: TooltipRegistration,
  trigger: HTMLElement,
): string | null => {
  const title = trigger.getAttribute(`title`)
  if (title === null) return registration.original_titles.get(trigger) ?? null
  registration.original_titles.set(trigger, title)
  strip_title(trigger, title)
  return title
}

// one manager per document, so a module counter keeps their surface ids unique
let tooltip_count = 0
const create_tooltip_manager = (doc: Document, on_empty: () => void) => {
  let registration_count = 0
  let active: ActiveTooltip | null = null
  const surface = doc.createElement(`div`)
  surface.className = `custom-tooltip`
  surface.id = `tooltip-${++tooltip_count}`
  surface.setAttribute(`role`, `tooltip`)
  const content_el = doc.createElement(`div`)
  content_el.className = `tooltip-content`
  const arrow_el = doc.createElement(`div`)
  arrow_el.className = `custom-tooltip-arrow`
  let open_timeout: ReturnType<typeof setTimeout> | undefined
  let close_timeout: ReturnType<typeof setTimeout> | undefined
  // subscriptions that live exactly as long as the tooltip is open; collecting their
  // stoppers means opening can't start one that closing forgets
  let stop_open_effects: (() => void)[] = []
  let last_closed_at = -Infinity
  let last_input_was_touch = false
  // A mouse press focuses what it lands on: that focus is no request for help (browsers keep
  // :focus-visible off for it), so it opens no hover-focus tooltip until a key is pressed
  let last_input_was_mouse_press = false

  const compact_balanced_tooltip = () => {
    const can_compact =
      surface.style.width === `max-content` && surface.style.textWrap === `balance`
    if (can_compact) shrink_to_text(surface, content_el)
  }

  // `hidden` alone loses to the inline `display` the surface context sets, so both go.
  const hide_surface = () => {
    surface.hidden = true
    surface.style.display = `none`
  }

  // Every exit path releases the observers and Escape layer of the open tooltip.
  const stop_open_subscriptions = () => {
    active_observer.disconnect()
    removal_observer.disconnect()
    for (const stop of stop_open_effects.splice(0)) stop()
  }

  const clear_open_timeout = () => {
    clearTimeout(open_timeout)
    open_timeout = undefined
  }
  // reset so the Escape layer can tell a pending close from none
  const clear_close_timeout = () => {
    clearTimeout(close_timeout)
    close_timeout = undefined
  }

  const track_input = (event: PointerEvent | KeyboardEvent) => {
    const is_pointer = event instanceof PointerEvent
    last_input_was_touch = is_pointer && event.pointerType === `touch`
    last_input_was_mouse_press = is_pointer && !last_input_was_touch
    if (!active || !is_pointer) return
    // A press dismisses a hover tooltip that would otherwise hang over whatever it opened
    // (and take its clicks); re-entering the trigger brings it back. Only a focus-only
    // tooltip stays, since there the press's focus is the show state.
    if (tooltip_trigger(active.registration.options) === `focus`) return
    if (event.composedPath().includes(active.trigger)) {
      hide_active(`pointer`, { dismiss: `pointer` })
    }
  }
  doc.addEventListener(`pointerdown`, track_input, true)
  doc.addEventListener(`keydown`, track_input, true)

  surface.addEventListener(`pointerenter`, () => {
    if (!active || !accepts_tooltip_trigger(active.registration.options, `hover`)) return
    active.pointer_surface = true
    clear_close_timeout()
  })
  surface.addEventListener(`pointerleave`, () => {
    if (!active) return
    active.pointer_surface = false
    close_if_interaction_ended(`pointer`)
  })

  const release_delegated_title = (
    registration: TooltipRegistration,
    trigger: HTMLElement,
  ): void => {
    const title = registration.original_titles.get(trigger)
    if (!registration.delegate_selector || title === undefined) return
    restore_title(trigger, title)
    registration.original_titles.delete(trigger)
  }

  const resolve_content = (
    registration: TooltipRegistration,
    trigger: HTMLElement,
  ): string | null => {
    const { content } = registration.options
    if (content !== undefined) {
      return first_nonempty(typeof content === `function` ? content(trigger) : content)
    }
    return first_nonempty(
      remember_and_strip_title(registration, trigger),
      aria_label_tooltip(trigger),
      trigger.getAttribute(`data-title`),
    )
  }

  // wipes the previous owner's inline styles, so nothing leaks between triggers
  const reset_surface_styles = () => {
    surface.style.cssText = `
      position: fixed; inset: auto; margin: 0; z-index: var(--tooltip-z-index, 9999);
      opacity: 0; display: inline-block; box-sizing: border-box; width: max-content;
      max-width: min(var(--tooltip-max-width, 280px), var(--tooltip-available-width, calc(100dvw - 16px)));
      overflow: visible;
      background-color: var(--tooltip-bg, light-dark(#fff, #2a2a2e));
      color: var(--text-color, light-dark(#222, #eee));
      border: var(--tooltip-border, 1px solid light-dark(lightgray, #555));
      padding: var(--tooltip-padding, 2px 6px); border-radius: var(--tooltip-radius, 5pt);
      font-family: var(--tooltip-font-family, inherit); font-size: var(--tooltip-font-size, 0.8rem);
      line-height: 1.4; overflow-wrap: anywhere; text-wrap: balance; white-space: normal;
      pointer-events: auto; filter: var(--tooltip-shadow, drop-shadow(0 2px 8px rgba(0,0,0,0.25)));
      transition: opacity var(--tooltip-transition, 0.15s ease-out);
    `
    content_el.style.cssText = `
      max-height: var(--tooltip-max-height, min(50dvh, 480px)); overflow-y: auto;
    `
  }

  // theme vars, typography and writing direction come from the trigger, so the surface
  // reads as part of what it describes rather than as page chrome
  const inherit_trigger_styles = (trigger: HTMLElement) => {
    const trigger_styles = getComputedStyle(trigger)
    for (const css_var_name of TOOLTIP_CSS_VARS) {
      const value = trigger_styles.getPropertyValue(css_var_name).trim()
      if (value) surface.style.setProperty(css_var_name, value)
    }
    if (!surface.style.getPropertyValue(`--tooltip-font-family`)) {
      surface.style.setProperty(`--tooltip-font-family`, trigger_styles.fontFamily)
    }
    surface.style.fontStyle = trigger_styles.fontStyle
    surface.style.fontWeight = trigger_styles.fontWeight
    surface.style.letterSpacing = trigger_styles.letterSpacing
    // `closest` matches the trigger itself first, covering its own lang/dir
    const nearest = (attribute: string, ...rest: (string | undefined)[]) =>
      first_nonempty(
        trigger.closest(`[${attribute}]`)?.getAttribute(attribute),
        ...rest,
      ) ?? ``
    surface.lang = nearest(`lang`, doc.documentElement.lang)
    surface.dir = nearest(`dir`, doc.documentElement.dir, trigger_styles.direction)
  }

  // A page going dark through CSS vars alone resolves the default light-dark() background
  // to light while inheriting near-white text, so follow the OS preference unless the page
  // declares a scheme or the trigger overrides either var.
  const apply_color_scheme_fallback = () => {
    const body_styles = getComputedStyle(doc.body)
    if (body_styles.colorScheme && body_styles.colorScheme !== `normal`) return
    const overrides_page = (css_var: string) => {
      const value = surface.style.getPropertyValue(css_var)
      return value && value !== body_styles.getPropertyValue(css_var).trim()
    }
    if (overrides_page(`--tooltip-bg`) || overrides_page(`--text-color`)) return
    surface.style.setProperty(`color-scheme`, `light dark`)
    surface.style.setProperty(`--text-color`, `light-dark(#222, #eee)`)
  }

  // Ordering is the contract: the consumer's `style` is the last word, and the scheme
  // fallback judges vars every earlier step may have set.
  const apply_surface_context = (trigger: HTMLElement, options: TooltipOptions): void => {
    reset_surface_styles()
    inherit_trigger_styles(trigger)
    // base rules already wrap; only `nowrap` has to undo them
    const wrap = options.wrap ?? `balance`
    surface.style.textWrap = wrap === `normal` ? `wrap` : wrap
    if (wrap === `nowrap`) {
      surface.style.whiteSpace = `nowrap`
      surface.style.overflowWrap = `normal`
    }
    if (matchMedia(`(prefers-reduced-motion: reduce)`).matches) {
      surface.style.transition = `none`
    }
    if (options.style) surface.style.cssText += options.style
    apply_color_scheme_fallback()
  }

  const render_active_content = (): boolean => {
    if (!active) return false
    const content = resolve_content(active.registration, active.trigger)
    if (!content || repeats_visible_text(active.trigger, content)) return false
    content_el.textContent = content
    return true
  }

  const position_active = (): void => {
    if (!active?.open) return
    if (!is_trigger_visible(active.trigger)) return hide_active(`visibility`)
    const { options } = active.registration
    const boundary = resolve_boundary(options, doc)
    const viewport_padding = options.viewport_padding ?? 8
    const available_width = `${Math.max(0, boundary.right - boundary.left - viewport_padding * 2)}px`
    const previous_available = surface.style.getPropertyValue(`--tooltip-available-width`)
    if (previous_available && previous_available !== available_width)
      apply_surface_context(active.trigger, options)
    surface.style.setProperty(`--tooltip-available-width`, available_width)
    compact_balanced_tooltip()
    const trigger_rect = active.trigger.getBoundingClientRect()
    // a zero-area rect carries no position, so it never counts as scrolled away
    const has_area =
      trigger_rect.right > trigger_rect.left || trigger_rect.bottom > trigger_rect.top
    const off_screen =
      trigger_rect.right <= boundary.left ||
      trigger_rect.left >= boundary.right ||
      trigger_rect.bottom <= boundary.top ||
      trigger_rect.top >= boundary.bottom
    if (has_area && off_screen) return hide_active(`visibility`)
    const tooltip_rect = surface.getBoundingClientRect()
    // only placement and offset differ from compute_position's defaults
    const { top, left, placement } = compute_position(trigger_rect, tooltip_rect, {
      placement: options.placement ?? `auto`,
      offset: options.offset ?? 12,
      align: options.align,
      cross_axis_offset: options.cross_axis_offset,
      flip: options.flip,
      shift: options.shift,
      padding: viewport_padding,
      boundary,
    })
    const view = doc.defaultView
    const add_scroll = options.strategy !== `fixed` && !surface.hasAttribute(`popover`)
    surface.style.position = add_scroll ? `absolute` : `fixed`
    surface.style.left = `${left + (add_scroll ? (view?.scrollX ?? 0) : 0)}px`
    surface.style.top = `${top + (add_scroll ? (view?.scrollY ?? 0) : 0)}px`
    surface.dataset.placement = placement
    sync_arrow_styles(surface, placement, trigger_rect, tooltip_rect, left, top)
    surface.style.opacity =
      surface.style.getPropertyValue(`--tooltip-opacity`).trim() || `1`
  }

  function hide_active(
    via: TooltipCloseVia,
    { dismiss = false, notify = true }: HideOptions = {},
  ): void {
    const closing = active
    clear_open_timeout()
    clear_close_timeout()
    stop_open_subscriptions()
    if (!closing) return
    const was_open = closing.open
    closing.open = false
    closing.dismissed = dismiss
    remove_description(closing.trigger, surface.id)
    if (surface.hasAttribute(`popover`) && surface.matches(`:popover-open`))
      surface.hidePopover()
    hide_surface()
    if (dismiss) {
      closing.pointer_surface = false
      // The pointer may stay on the trigger, and the press that dismissed it can flip its
      // title (collapse ⇄ expand): keep stripping it, else the native tooltip shows meanwhile
      active_observer.observe(closing.trigger, {
        attributes: true,
        attributeFilter: [`title`],
      })
    } else {
      release_delegated_title(closing.registration, closing.trigger)
      active = null
    }
    if (was_open) last_closed_at = Date.now()
    if (was_open && notify)
      closing.registration.options.on_close?.({ trigger: closing.trigger, via })
  }

  // A custom element can restore `title` from attributeChangedCallback, so strip until it
  // stops coming back. Returns attributes those synchronous rounds also changed, or null
  // if the trigger won.
  const restrip_title = (observed: ActiveTooltip): string[] | null => {
    const { original_titles } = observed.registration
    let title = observed.trigger.getAttribute(`title`)
    if (title === null) {
      original_titles.delete(observed.trigger)
      release_title_name(observed.trigger)
      return []
    }
    for (let strip_count = 0; title !== null; strip_count += 1) {
      if (strip_count >= 10) return null
      original_titles.set(observed.trigger, title)
      strip_title(observed.trigger, title)
      title = observed.trigger.getAttribute(`title`)
    }
    return changed_attribute_names(active_observer.takeRecords(), `title`)
  }

  // Re-applies the open surface's context (rebuilt from scratch, so it covers class, style,
  // lang and dir changes), optionally re-renders its content, then repositions.
  const refresh_open = ({ trigger, registration }: ActiveTooltip, render: boolean) => {
    apply_surface_context(trigger, registration.options)
    if (render && !render_active_content()) return hide_active(`visibility`)
    position_active()
  }

  const active_observer = new MutationObserver((mutations) => {
    const observed = active
    // a cleaned registration's own title restore must not be re-stripped
    if (!observed || observed.registration.cleaned) return
    const changed_attributes = changed_attribute_names(mutations)
    if (changed_attributes.includes(`title`)) {
      const also_changed = restrip_title(observed)
      if (!also_changed) {
        // throwing would only reach the global error handler, so give up loudly and
        // leave the native title in place rather than loop forever
        console.error(
          `tooltip title could not be stripped from <${observed.trigger.tagName.toLowerCase()}>`,
        )
        return hide_active(`visibility`, { notify: false })
      }
      changed_attributes.push(...also_changed)
    }
    // a dismissed tooltip only keeps its trigger's title stripped until the pointer leaves
    if (!observed.open) return
    const content_changed = changed_attributes.some((attribute) =>
      TOOLTIP_CONTENT_ATTRIBUTES.includes(attribute),
    )
    refresh_open(
      observed,
      content_changed && observed.registration.options.content === undefined,
    )
  })

  // Detaching fires no scroll or resize, so repositioning alone would leave the surface
  // pinned to dead geometry. Detachment is also all a childList record reports, hence
  // `isConnected` over `checkVisibility`'s style resolution on every body-wide batch; a
  // still-connected trigger that stops rendering is the reposition's business.
  const removal_observer = new MutationObserver(() => {
    if (active?.open && !active.trigger.isConnected) hide_active(`visibility`)
  })

  // Fill the recycled surface and show it. Top-layer mode degrades to absolute positioning
  // without the Popover API rather than throwing on every hover.
  const fill_surface = (options: TooltipOptions) => {
    surface.replaceChildren(content_el)
    if (options.show_arrow !== false) surface.append(arrow_el)
  }
  const mount_surface = (trigger: HTMLElement, options: TooltipOptions) => {
    fill_surface(options)
    surface.hidden = false
    if (!surface.isConnected) doc.body.append(surface)
    const top_layer = (options.strategy ?? `top-layer`) === `top-layer`
    if (top_layer && typeof surface.showPopover === `function`) {
      surface.setAttribute(`popover`, `manual`)
      surface.showPopover({ source: trigger })
    } else surface.removeAttribute(`popover`)
  }

  const show_active = (via: TooltipOpenVia): void => {
    clear_open_timeout()
    if (!active || active.dismissed || active.open || !is_trigger_visible(active.trigger))
      return
    const opening = active
    const { options } = opening.registration
    apply_surface_context(opening.trigger, options)
    if (!render_active_content()) return hide_surface()
    mount_surface(opening.trigger, options)
    add_description(opening.trigger, surface.id)
    opening.open = true
    opening.dismissed = false
    active_observer.observe(opening.trigger, {
      attributes: true,
      attributeFilter: TOOLTIP_OBSERVED_ATTRIBUTES,
    })
    removal_observer.observe(doc.body, { childList: true, subtree: true })
    stop_open_effects = [
      auto_update_position(opening.trigger, surface, position_active),
      // Pointer and focus already left a closing tooltip, so Escape dismisses it early but
      // still belongs to whatever the user moved on to, e.g. the pane this trigger opened.
      escape_layer((event) => {
        if (close_timeout !== undefined) {
          hide_active(`escape`)
          return false
        }
        event.preventDefault()
        event.stopPropagation()
        hide_active(`escape`, { dismiss: `escape` })
        return true
      }),
    ]
    // before positioning, which may hide again and must report a close that follows an
    // open rather than one out of nowhere
    options.on_open?.({ trigger: opening.trigger, via })
    position_active()
  }

  const request_open = (reason: `pointer` | `focus`): void => {
    clear_close_timeout() // re-entering during the close delay supersedes it
    if (!active || active.dismissed || active.open) return
    const { options } = active.registration
    const elapsed_since_close = Date.now() - last_closed_at
    const warm =
      elapsed_since_close >= 0 && elapsed_since_close <= (options.skip_delay_ms ?? 300)
    const delay = reason === `pointer` && !warm ? (options.open_delay_ms ?? 100) : 0
    // show_active clears the pending timer itself, so an immediate open supersedes it
    if (delay === 0) return show_active(reason)
    // `pointerover` refires on every crossing between the trigger's own children, so a
    // pending open keeps its original deadline instead of restarting forever
    open_timeout ??= setTimeout(() => show_active(reason), delay)
  }

  function close_if_interaction_ended(reason: `pointer` | `blur`): void {
    if (!active) return
    clear_close_timeout()
    if (active.pointer_trigger || active.pointer_surface || active.focus) return
    clear_open_timeout()
    if (active.dismissed || !active.open) {
      stop_open_subscriptions()
      release_delegated_title(active.registration, active.trigger)
      active = null
      return
    }
    close_timeout = setTimeout(
      () => hide_active(reason),
      active.registration.options.close_delay_ms ?? 100,
    )
  }

  const activate = (
    registration: TooltipRegistration,
    trigger: HTMLElement,
    reason: `pointer` | `focus`,
  ): void => {
    // One surface serves the document, so the newest interaction takes it; a previous
    // tooltip is preempted like any other and hears the close via on_close.
    if (active && (active.registration !== registration || active.trigger !== trigger))
      hide_active(CLOSE_REASON[reason])
    remember_and_strip_title(registration, trigger)
    active ??= {
      registration,
      trigger,
      pointer_trigger: false,
      pointer_surface: false,
      focus: false,
      open: false,
      dismissed: false,
    }
    if (reason === `pointer`) active.pointer_trigger = true
    else active.focus = true
    request_open(reason)
  }

  const enter_pointer = (
    registration: TooltipRegistration,
    trigger: HTMLElement,
    pointer_type: string,
  ): void => {
    if (pointer_type === `touch`) return
    if (!accepts_tooltip_trigger(registration.options, `hover`)) return
    last_input_was_touch = false
    activate(registration, trigger, `pointer`)
  }

  const leave_trigger = (
    registration: TooltipRegistration,
    event: PointerEvent | FocusEvent,
    reason: `pointer` | `focus`,
  ): void => {
    if (!active || active.registration !== registration) return
    const entered = event.relatedTarget instanceof Node ? event.relatedTarget : null
    if (entered && active.trigger.contains(entered)) return // moving within the trigger
    // crossing onto the hoverable surface hands the interaction over rather than ending it
    if (reason === `pointer` && entered && surface.contains(entered)) {
      active.pointer_trigger = false
      active.pointer_surface = true
      return clear_close_timeout()
    }
    if (reason === `pointer`) {
      active.pointer_trigger = false
      // a press hid it while focus kept it active: re-entering the trigger shows it again
      if (active.dismissed === `pointer`) active.dismissed = false
    } else active.focus = false
    close_if_interaction_ended(CLOSE_REASON[reason])
  }

  const enter_focus = (registration: TooltipRegistration, trigger: HTMLElement): void => {
    const { options } = registration
    if (!accepts_tooltip_trigger(options, `focus`)) return
    // A tap focuses after suppressing hover; opening on that focus is opt-in.
    if (last_input_was_touch && options.trigger !== `focus` && !options.touch_focus)
      return
    if (last_input_was_mouse_press && options.trigger !== `focus`) return
    activate(registration, trigger, `focus`)
  }

  const register = (registration: TooltipRegistration): (() => void) => {
    registration_count += 1
    // Svelte re-runs an attachment whose options changed: the old cleanup runs, then this
    // registration on the same root adopts its still-active tooltip, so it stays open
    // (WCAG 1.4.13) and only takes the new content and options. Disabling, a strategy
    // change (mounted top-layer or not), a trigger mode refusing the interaction holding it
    // open or a new target leave it to the old release's close.
    const { root, options } = registration
    const adopted = active
    if (
      adopted?.registration.cleaned &&
      adopted.registration.root === root &&
      !options.disabled &&
      (options.strategy ?? `top-layer`) ===
        (adopted.registration.options.strategy ?? `top-layer`) &&
      accepts_tooltip_trigger(options, adopted.focus ? `focus` : `hover`) &&
      registration_target(registration, adopted.trigger) === adopted.trigger
    ) {
      remember_and_strip_title(registration, adopted.trigger)
      // drop the old cleanup's title restore, else restrip_title drops this registration's
      // copy; class/style/lang/dir records dropped with it are covered by refresh_open
      active_observer.takeRecords()
      adopted.registration = registration
      if (adopted.open) {
        fill_surface(options)
        refresh_open(adopted, true)
      }
    }
    const release = () => {
      if (active?.registration === registration) hide_active(`visibility`)
      registration_count -= 1
      if (registration_count > 0) return
      doc.removeEventListener(`pointerdown`, track_input, true)
      doc.removeEventListener(`keydown`, track_input, true)
      surface.remove()
      on_empty()
    }
    return () => {
      if (registration.cleaned) return
      registration.cleaned = true
      // restored synchronously, so a re-run attachment sees and strips the title again
      for (const [element, title] of registration.original_titles)
        restore_title(element, title)
      registration.original_titles.clear()
      // A re-run attachment registers on the same root within this task and adopts the
      // tooltip, so its close waits a microtask. With `experimental.async` and pending
      // async work, Svelte may defer the new effect past it, and the tooltip closes.
      if (active?.registration === registration) queueMicrotask(release)
      else release()
    }
  }

  return { register, enter_pointer, leave_trigger, enter_focus }
}

const tooltip_managers = new WeakMap<
  Document,
  ReturnType<typeof create_tooltip_manager>
>()

const get_tooltip_manager = (doc: Document) => {
  const existing = tooltip_managers.get(doc)
  if (existing) return existing
  const manager = create_tooltip_manager(doc, () => tooltip_managers.delete(doc))
  tooltip_managers.set(doc, manager)
  return manager
}

const registration_target = (
  registration: TooltipRegistration,
  event_target: EventTarget | null,
): HTMLElement | null => {
  const { root, delegate_selector, original_titles } = registration
  if (!(event_target instanceof Element) || !root.contains(event_target)) return null
  if (!delegate_selector) return root
  // Walk up to the root. A trigger whose title this registration already holds no longer
  // matches the default selector, so past ownership counts too.
  let candidate: Element | null = event_target
  while (candidate) {
    if (
      candidate instanceof HTMLElement &&
      (candidate.matches(delegate_selector) || original_titles.has(candidate))
    ) {
      return candidate
    }
    candidate = candidate === root ? null : candidate.parentElement
  }
  return null
}

export const tooltip =
  (options: TooltipOptions = {}): Attachment =>
  (node: Element): (() => void) | undefined => {
    if (!(node instanceof HTMLElement)) return undefined
    if (
      options.trigger !== undefined &&
      ![`hover-focus`, `hover`, `focus`].includes(options.trigger)
    )
      throw new Error(
        `tooltip trigger must be hover-focus, hover, or focus; got ${options.trigger}`,
      )

    const has_root_source =
      options.content !== undefined || node.matches(TOOLTIP_SOURCE_SELECTOR)
    const delegate = options.delegate ?? !has_root_source
    const delegate_selector =
      typeof delegate === `string` ? delegate : delegate ? TOOLTIP_SOURCE_SELECTOR : null
    // Throws the native SyntaxError naming the selector here rather than on first hover
    if (delegate_selector) node.matches(delegate_selector)

    const registration: TooltipRegistration = {
      root: node,
      options,
      delegate_selector,
      original_titles: new Map(),
      cleaned: false,
    }
    if (!delegate_selector) remember_and_strip_title(registration, node)

    const manager = get_tooltip_manager(node.ownerDocument)
    const unregister = manager.register(registration)

    // nested tooltip containers both see the event; the innermost to claim it wins, and
    // only claims kinds its trigger accepts, so a focus-only one leaves hovers to its parent
    const claim = (event: Event, kind: `hover` | `focus`): HTMLElement | null => {
      if (
        options.disabled ||
        handled_tooltip_events.has(event) ||
        !accepts_tooltip_trigger(options, kind)
      )
        return null
      const trigger = registration_target(registration, event.target)
      if (trigger) handled_tooltip_events.add(event)
      return trigger
    }
    const on_pointer_over = (event: PointerEvent) => {
      const trigger = claim(event, `hover`)
      if (trigger) manager.enter_pointer(registration, trigger, event.pointerType)
    }
    const on_focus_in = (event: FocusEvent) => {
      const trigger = claim(event, `focus`)
      if (trigger) manager.enter_focus(registration, trigger)
    }
    const leave = (reason: `pointer` | `focus`) => (event: PointerEvent | FocusEvent) =>
      manager.leave_trigger(registration, event, reason)

    const listeners = new AbortController()
    const { signal } = listeners
    node.addEventListener(`pointerover`, on_pointer_over, { signal })
    node.addEventListener(`focusin`, on_focus_in, { signal })
    node.addEventListener(`pointerout`, leave(`pointer`), { signal })
    node.addEventListener(`focusout`, leave(`focus`), { signal })

    return () => {
      listeners.abort()
      unregister()
    }
  }
