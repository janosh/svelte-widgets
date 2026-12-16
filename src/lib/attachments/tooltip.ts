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
  // what keeps it up: the pointer on the trigger or on the surface, focus in the trigger
  held_by: Set<`pointer` | `surface` | `focus`>
  open: boolean
  // Why a still-active tooltip was hidden: an Escape holds until the interaction ends, a
  // press only until the pointer leaves the trigger
  dismissed: `escape` | `pointer` | false
}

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

// the surface side the arrow hangs off and its rotation
const ARROW_PLACEMENT: Record<Placement, readonly [Placement, number]> = {
  top: [`bottom`, 135],
  bottom: [`top`, 315],
  left: [`right`, 45],
  right: [`left`, 225],
}

const handled_tooltip_events = new WeakSet<Event>()

const is_transparent = (color: string): boolean =>
  [``, `transparent`, `rgba(0, 0, 0, 0)`].includes(color)
// Computed colors give alpha as rgba()'s 4th argument or after a slash (color(), oklch()), and
// omit it when opaque
const is_opaque = (color: string): boolean => {
  const alpha = /(?:^rgba\(.*,|\/)\s*(?<value>[\d.]+)\s*\)$/u.exec(color)?.groups?.value
  return !is_transparent(color) && Number(alpha ?? 1) >= 1
}

const accepts_trigger = (
  { trigger = `hover-focus` }: TooltipOptions,
  kind: `hover` | `focus`,
): boolean => trigger === kind || trigger === `hover-focus`

const collapse_ws = (text: string | null) => text?.replaceAll(/\s+/g, ` `).trim() ?? ``
// A tooltip repeating its trigger's text adds nothing, unless the trigger or a descendant
// overflows (ellipsis, clipping), where it reveals the hidden part
const repeats_visible_text = (trigger: HTMLElement, content: string): boolean =>
  collapse_ws(content) === collapse_ws(trigger.textContent) &&
  ![trigger, ...trigger.querySelectorAll<HTMLElement>(`*`)].some(
    (el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight,
  )
// aria-label names a control for assistive tech. As tooltip text it only helps an icon-only
// trigger: one showing its own text, or a checkbox/radio beside its label, already says it
const aria_label_tooltip = (trigger: HTMLElement): string | null =>
  trigger.textContent?.trim() ||
  trigger.matches(`input:is([type=checkbox], [type=radio])`)
    ? null
    : trigger.getAttribute(`aria-label`)

// Adds or removes one id among the trigger's other aria-describedby tokens
const toggle_description = (element: Element, id: string, described: boolean): void => {
  const tokens =
    element.getAttribute(`aria-describedby`)?.split(/\s+/u).filter(Boolean) ?? []
  if (tokens.includes(id) === described) return
  const updated = described ? [...tokens, id] : tokens.filter((token) => token !== id)
  if (updated.length) element.setAttribute(`aria-describedby`, updated.join(` `))
  else element.removeAttribute(`aria-describedby`)
}

// visual viewport (so an on-screen keyboard shrinks it), clipped to any boundary element
const resolve_boundary = ({ boundary }: TooltipOptions, doc: Document) => {
  const view = doc.defaultView
  const visual = view?.visualViewport
  const [left, top] = [visual?.offsetLeft ?? 0, visual?.offsetTop ?? 0]
  const right = left + (visual?.width ?? view?.innerWidth ?? 0)
  const bottom = top + (visual?.height ?? view?.innerHeight ?? 0)
  if (!(boundary instanceof Element)) return { top, left, right, bottom }
  const limit = boundary.getBoundingClientRect()
  return {
    top: Math.max(top, limit.top),
    left: Math.max(left, limit.left),
    right: Math.min(right, limit.right),
    bottom: Math.min(bottom, limit.bottom),
  }
}

const sync_arrow_styles = (
  surface: HTMLElement,
  arrow: HTMLElement,
  placement: Placement,
  trigger_rect: DOMRect,
  surface_size: { width: number; height: number },
  left: number,
  top: number,
): void => {
  const styles = getComputedStyle(surface)
  const background = styles.backgroundColor
  const arrow_px = css_px(styles.getPropertyValue(`--tooltip-arrow-size`), 6)
  const [inset_side, rotation_deg] = ARROW_PLACEMENT[placement]
  const vertical = placement === `top` || placement === `bottom`
  const [dimension, anchor_center] = vertical
    ? [surface_size.width, (trigger_rect.left + trigger_rect.right) / 2 - left]
    : [surface_size.height, (trigger_rect.top + trigger_rect.bottom) / 2 - top]
  // Keep the tip off a curve: the radii of the two corners flanking the side the arrow hangs
  // off, in cross-axis order. Only a consumer stylesheet makes corners (or the borders below)
  // differ, every --tooltip-* shorthand sets all four alike.
  const [min_center, end_inset] = (vertical ? [`left`, `right`] : [`top`, `bottom`]).map(
    (side) => {
      const corner = vertical ? `${inset_side}-${side}` : `${side}-${inset_side}`
      return arrow_px + css_px(styles.getPropertyValue(`border-${corner}-radius`))
    },
  )
  const max_center = dimension - end_inset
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

// A title is often an icon button's only accessible name, so while one is stripped it names
// the trigger through fallback_name (only while nothing else does); restoring it drops that
const title_names = new WeakMap<HTMLElement, { title: string; release: () => void }>()
const release_title_name = (trigger: HTMLElement): void => {
  title_names.get(trigger)?.release()
  title_names.delete(trigger)
}
const restore_title = (trigger: HTMLElement, title: string): void => {
  if (!trigger.hasAttribute(`title`)) trigger.setAttribute(`title`, title)
  release_title_name(trigger)
}
const remember_and_strip_title = (
  { original_titles }: TooltipRegistration,
  trigger: HTMLElement,
): string | undefined => {
  const title = trigger.getAttribute(`title`)
  if (title === null) return original_titles.get(trigger)
  original_titles.set(trigger, title)
  trigger.removeAttribute(`title`)
  if (title_names.get(trigger)?.title !== title) {
    release_title_name(trigger)
    if (title.trim())
      title_names.set(trigger, { title, release: fallback_name(title)(trigger) })
  }
  return title
}

const registration_target = (
  { root, delegate_selector, original_titles }: TooltipRegistration,
  event_target: EventTarget | null,
): HTMLElement | null => {
  if (!(event_target instanceof Element) || !root.contains(event_target)) return null
  if (!delegate_selector) return root
  let candidate: Element | null = event_target
  while (candidate) {
    // A trigger whose title this registration already holds no longer matches the default
    // selector, so past ownership counts too.
    if (
      candidate instanceof HTMLElement &&
      (candidate.matches(delegate_selector) || original_titles.has(candidate))
    )
      return candidate
    candidate = candidate === root ? null : candidate.parentElement
  }
  return null
}

const tooltip_managers = new WeakMap<
  Document,
  ReturnType<typeof create_tooltip_manager>
>()

// one manager per document, so a module counter keeps their surface ids unique
let tooltip_count = 0
const create_tooltip_manager = (doc: Document) => {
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
  // undefined while none is pending
  let open_timeout: ReturnType<typeof setTimeout> | undefined
  let close_timeout: ReturnType<typeof setTimeout> | undefined
  // subscriptions that live exactly as long as the tooltip is open
  let stop_open_effects: (() => void)[] = []
  let last_closed_at = -Infinity
  // A mouse press focuses what it lands on: that focus is no request for help (browsers keep
  // :focus-visible off for it), so it opens no hover-focus tooltip until a key is pressed
  let last_press: `touch` | `mouse` | null = null

  const clear_open_timeout = () => {
    clearTimeout(open_timeout)
    open_timeout = undefined
  }
  const clear_close_timeout = () => {
    clearTimeout(close_timeout)
    close_timeout = undefined
  }

  const track_input = (event: PointerEvent | KeyboardEvent) => {
    if (!(event instanceof PointerEvent)) {
      last_press = null
      return
    }
    last_press = event.pointerType === `touch` ? `touch` : `mouse`
    // A press dismisses a hover tooltip that would otherwise hang over whatever it opened
    // (and take its clicks); re-entering the trigger brings it back. Only a focus-only
    // tooltip stays, since there the press's focus is the show state.
    if (
      active &&
      active.registration.options.trigger !== `focus` &&
      event.composedPath().includes(active.trigger)
    )
      hide_active(`pointer`, `pointer`)
  }
  doc.addEventListener(`pointerdown`, track_input, true)
  doc.addEventListener(`keydown`, track_input, true)

  surface.addEventListener(`pointerenter`, () => {
    if (!active || !accepts_trigger(active.registration.options, `hover`)) return
    active.held_by.add(`surface`)
    clear_close_timeout()
  })
  surface.addEventListener(`pointerleave`, () => {
    active?.held_by.delete(`surface`)
    close_if_interaction_ended(`pointer`)
  })

  // Rebuilds the surface's inline styles from scratch, so nothing leaks between triggers.
  // Ordering is the contract: the consumer's `style` is the last word, and the scheme
  // fallback judges vars every earlier step may have set.
  const apply_surface_context = (trigger: HTMLElement, options: TooltipOptions): void => {
    const { style } = surface
    style.cssText = `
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

    // theme vars, typography and writing direction come from the trigger, so the surface
    // reads as part of what it describes rather than as page chrome
    const trigger_styles = getComputedStyle(trigger)
    for (const css_var_name of TOOLTIP_CSS_VARS) {
      const value = trigger_styles.getPropertyValue(css_var_name).trim()
      if (value) style.setProperty(css_var_name, value)
    }
    if (!style.getPropertyValue(`--tooltip-font-family`))
      style.setProperty(`--tooltip-font-family`, trigger_styles.fontFamily)
    style.fontStyle = trigger_styles.fontStyle
    style.fontWeight = trigger_styles.fontWeight
    style.letterSpacing = trigger_styles.letterSpacing
    // `closest` matches the trigger itself first, covering its own lang/dir
    const nearest = (name: `lang` | `dir`) =>
      [trigger.closest(`[${name}]`)?.getAttribute(name), doc.documentElement[name]].find(
        Boolean,
      )
    surface.lang = nearest(`lang`) ?? ``
    surface.dir = nearest(`dir`) ?? trigger_styles.direction

    // the base rules already wrap; only `nowrap` has to undo them
    const { wrap = `balance` } = options
    style.textWrap = wrap === `normal` ? `wrap` : wrap
    if (wrap === `nowrap`)
      Object.assign(style, { whiteSpace: `nowrap`, overflowWrap: `normal` })
    if (matchMedia(`(prefers-reduced-motion: reduce)`).matches) style.transition = `none`
    if (options.style) style.cssText += options.style

    // A page going dark through CSS vars alone resolves the default light-dark() background
    // to light while inheriting near-white text, so follow the OS preference unless the page
    // declares a scheme or the trigger overrides either var.
    const body_styles = getComputedStyle(doc.body)
    if (body_styles.colorScheme && body_styles.colorScheme !== `normal`) return
    for (const css_var of [`--tooltip-bg`, `--text-color`]) {
      const value = style.getPropertyValue(css_var)
      if (value && value !== body_styles.getPropertyValue(css_var).trim()) return
    }
    style.setProperty(`color-scheme`, `light dark`)
    style.setProperty(`--text-color`, `light-dark(#222, #eee)`)
  }

  // Fills the recycled surface; false when there is nothing worth showing
  const render_content = ({ registration, trigger }: ActiveTooltip): boolean => {
    const { content: source, show_arrow = true } = registration.options
    const content =
      source === undefined
        ? [
            remember_and_strip_title(registration, trigger),
            aria_label_tooltip(trigger),
            trigger.getAttribute(`data-title`),
          ].find(Boolean)
        : typeof source === `function`
          ? source(trigger)
          : source
    if (!content || repeats_visible_text(trigger, content)) return false
    content_el.textContent = content
    // re-inserting the mounted content would reset its scroll position
    if (content_el.parentNode !== surface) surface.replaceChildren(content_el)
    if (show_arrow) surface.append(arrow_el)
    else arrow_el.remove()
    return true
  }

  const position_active = (): void => {
    if (!active?.open) return
    const { trigger, registration } = active
    const { options } = registration
    // checkVisibility covers detachment, `display: none` and `content-visibility` alike
    if (!trigger.checkVisibility()) return hide_active(`visibility`)
    const boundary = resolve_boundary(options, doc)
    const { viewport_padding = 8 } = options
    const available_width = `${Math.max(0, boundary.right - boundary.left - viewport_padding * 2)}px`
    const previous_available = surface.style.getPropertyValue(`--tooltip-available-width`)
    if (previous_available && previous_available !== available_width)
      apply_surface_context(trigger, options)
    surface.style.setProperty(`--tooltip-available-width`, available_width)
    if (surface.style.width === `max-content` && surface.style.textWrap === `balance`)
      shrink_to_text(surface, content_el)
    const trigger_rect = trigger.getBoundingClientRect()
    // a zero-area rect carries no position, so it never counts as scrolled away
    const has_area =
      trigger_rect.right > trigger_rect.left || trigger_rect.bottom > trigger_rect.top
    const off_screen =
      trigger_rect.right <= boundary.left ||
      trigger_rect.left >= boundary.right ||
      trigger_rect.bottom <= boundary.top ||
      trigger_rect.top >= boundary.bottom
    if (has_area && off_screen) return hide_active(`visibility`)
    const surface_rect = surface.getBoundingClientRect()
    // only placement and offset differ from compute_position's defaults
    const { top, left, placement } = compute_position(trigger_rect, surface_rect, {
      placement: options.placement ?? `auto`,
      offset: options.offset ?? 12,
      align: options.align,
      cross_axis_offset: options.cross_axis_offset,
      flip: options.flip,
      shift: options.shift,
      padding: viewport_padding,
      boundary,
    })
    // absolute positioning offsets from the page origin
    const absolute = options.strategy !== `fixed` && !surface.hasAttribute(`popover`)
    const scroll_view = absolute ? doc.defaultView : null
    surface.style.position = absolute ? `absolute` : `fixed`
    surface.style.left = `${left + (scroll_view?.scrollX ?? 0)}px`
    surface.style.top = `${top + (scroll_view?.scrollY ?? 0)}px`
    surface.dataset.placement = placement
    if (options.show_arrow !== false)
      sync_arrow_styles(
        surface,
        arrow_el,
        placement,
        trigger_rect,
        surface_rect,
        left,
        top,
      )
    surface.style.opacity =
      surface.style.getPropertyValue(`--tooltip-opacity`).trim() || `1`
  }

  // The one exit: hides the surface and releases everything an open or pending tooltip holds.
  // `dismissed` keeps it active but hidden (see ActiveTooltip.dismissed); `via: null` closes
  // without telling on_close.
  function hide_active(
    via: TooltipCloseVia | null,
    dismissed: ActiveTooltip[`dismissed`] = false,
  ): void {
    const closing = active
    clear_open_timeout()
    clear_close_timeout()
    active_observer.disconnect()
    removal_observer.disconnect()
    for (const stop of stop_open_effects.splice(0)) stop()
    if (!closing) return
    const { registration, trigger, open: was_open } = closing
    closing.open = false
    closing.dismissed = dismissed
    toggle_description(trigger, surface.id, false)
    if (surface.hasAttribute(`popover`) && surface.matches(`:popover-open`))
      surface.hidePopover()
    // `hidden` alone loses to the inline `display` the surface context sets, so both go
    surface.hidden = true
    surface.style.display = `none`
    if (dismissed) {
      closing.held_by.delete(`surface`)
      // The pointer may stay on the trigger, and the press that dismissed it can flip its
      // title (collapse ⇄ expand): keep stripping it, else the native tooltip shows meanwhile
      active_observer.observe(trigger, { attributes: true, attributeFilter: [`title`] })
    } else {
      const title = registration.original_titles.get(trigger)
      if (registration.delegate_selector && title !== undefined) {
        restore_title(trigger, title)
        registration.original_titles.delete(trigger)
      }
      active = null
    }
    if (!was_open) return
    last_closed_at = performance.now()
    if (via) registration.options.on_close?.({ trigger, via })
  }

  // A custom element can restore `title` from attributeChangedCallback, so strip until it
  // stops coming back; false if the trigger won.
  const restrip_title = ({ registration, trigger }: ActiveTooltip): boolean => {
    if (!trigger.hasAttribute(`title`)) {
      registration.original_titles.delete(trigger)
      release_title_name(trigger)
      return true
    }
    for (let tries = 0; tries < 10 && trigger.hasAttribute(`title`); tries++)
      remember_and_strip_title(registration, trigger)
    active_observer.takeRecords() // our own writes
    return !trigger.hasAttribute(`title`)
  }

  // Re-applies the open surface's context (rebuilt from scratch, so it covers class, style,
  // lang and dir changes), optionally re-renders its content, then repositions.
  const refresh_open = (opened: ActiveTooltip, render: boolean) => {
    if (render && !render_content(opened)) return hide_active(`visibility`)
    apply_surface_context(opened.trigger, opened.registration.options)
    position_active()
  }

  const active_observer = new MutationObserver((mutations) => {
    const observed = active
    // a cleaned registration's own title restore must not be re-stripped
    if (!observed || observed.registration.cleaned) return
    const changed = new Set(mutations.map(({ attributeName }) => attributeName))
    if (changed.has(`title`) && !restrip_title(observed)) {
      // throwing would only reach the global error handler, so give up loudly and
      // leave the native title in place rather than loop forever
      console.error(
        `tooltip title could not be stripped from <${observed.trigger.tagName.toLowerCase()}>`,
      )
      return hide_active(null)
    }
    // a dismissed tooltip only keeps its trigger's title stripped until the pointer leaves
    if (!observed.open) return
    refresh_open(
      observed,
      observed.registration.options.content === undefined &&
        TOOLTIP_CONTENT_ATTRIBUTES.some((attribute) => changed.has(attribute)),
    )
  })

  // Detaching fires no scroll or resize, so repositioning alone would leave the surface
  // pinned to dead geometry. Detachment is also all a childList record reports, hence
  // `isConnected` over `checkVisibility`'s style resolution on every body-wide batch; a
  // still-connected trigger that stops rendering is the reposition's business.
  const removal_observer = new MutationObserver(() => {
    if (active?.open && !active.trigger.isConnected) hide_active(`visibility`)
  })

  const show_active = (via: TooltipOpenVia): void => {
    clear_open_timeout()
    const opening = active
    if (!opening?.trigger.checkVisibility() || !render_content(opening)) return
    const { trigger, registration } = opening
    const { options } = registration
    apply_surface_context(trigger, options)
    surface.hidden = false
    if (!surface.isConnected) doc.body.append(surface)
    // top-layer mode degrades to absolute positioning without the Popover API rather than
    // throwing on every hover
    const { strategy = `top-layer` } = options
    if (strategy === `top-layer` && typeof surface.showPopover === `function`) {
      surface.setAttribute(`popover`, `manual`)
      surface.showPopover({ source: trigger })
    } else surface.removeAttribute(`popover`)
    // A fresh tooltip starts at the top. Live updates keep the user's scroll position.
    content_el.scrollTop = 0
    toggle_description(trigger, surface.id, true)
    opening.open = true
    active_observer.observe(trigger, {
      attributes: true,
      attributeFilter: TOOLTIP_OBSERVED_ATTRIBUTES,
    })
    removal_observer.observe(doc.body, { childList: true, subtree: true })
    stop_open_effects = [
      auto_update_position(trigger, surface, position_active),
      // Pointer and focus already left a closing tooltip, so Escape dismisses it early but
      // still belongs to whatever the user moved on to, e.g. the pane this trigger opened.
      escape_layer((event) => {
        if (close_timeout !== undefined) {
          hide_active(`escape`)
          return false
        }
        event.preventDefault()
        event.stopPropagation()
        hide_active(`escape`, `escape`)
        return true
      }),
    ]
    // before positioning, which may hide again and must report a close that follows an
    // open rather than one out of nowhere
    options.on_open?.({ trigger, via })
    position_active()
  }

  function close_if_interaction_ended(reason: `pointer` | `blur`): void {
    if (!active) return
    clear_close_timeout()
    if (active.held_by.size > 0) return
    if (!active.open) return hide_active(reason)
    const { close_delay_ms = 100 } = active.registration.options
    close_timeout = setTimeout(() => hide_active(reason), close_delay_ms)
  }

  const enter_trigger = (
    registration: TooltipRegistration,
    event: Event,
    reason: `pointer` | `focus`,
  ): void => {
    const { options } = registration
    // nested tooltip containers both see the event; the innermost to claim it wins, and
    // only claims kinds its trigger accepts, so a focus-only one leaves hovers to its parent
    if (
      options.disabled ||
      handled_tooltip_events.has(event) ||
      !accepts_trigger(options, reason === `pointer` ? `hover` : `focus`)
    )
      return
    const trigger = registration_target(registration, event.target)
    if (!trigger) return
    handled_tooltip_events.add(event)
    if (reason === `pointer`) {
      if (`pointerType` in event && event.pointerType === `touch`) return
      if (last_press === `touch`) last_press = null
    } else if (options.trigger !== `focus`) {
      // A tap focuses after suppressing hover; opening on that focus is opt-in.
      if (last_press === `mouse` || (last_press === `touch` && !options.touch_focus))
        return
    }

    // One surface serves the document, so the newest interaction takes it; a previous
    // tooltip is preempted like any other and hears the close via on_close.
    if (active && (active.registration !== registration || active.trigger !== trigger))
      hide_active(CLOSE_REASON[reason])
    remember_and_strip_title(registration, trigger)
    active ??= {
      registration,
      trigger,
      held_by: new Set(),
      open: false,
      dismissed: false,
    }
    active.held_by.add(reason)
    clear_close_timeout() // re-entering during the close delay supersedes it
    if (active.dismissed || active.open) return
    const { open_delay_ms = 100, skip_delay_ms = 300 } = options
    const warm = performance.now() - last_closed_at <= skip_delay_ms
    if (reason === `focus` || warm || open_delay_ms === 0) return show_active(reason)
    // `pointerover` refires on every crossing between the trigger's own children, so a
    // pending open keeps its original deadline instead of restarting forever
    open_timeout ??= setTimeout(() => show_active(reason), open_delay_ms)
  }

  const leave_trigger = (
    registration: TooltipRegistration,
    event: Event,
    reason: `pointer` | `focus`,
  ): void => {
    if (active?.registration !== registration) return
    const entered =
      `relatedTarget` in event && event.relatedTarget instanceof Node
        ? event.relatedTarget
        : null
    if (active.trigger.contains(entered)) return // moving within the trigger
    active.held_by.delete(reason)
    if (reason === `pointer`) {
      // crossing onto the hoverable surface hands the interaction over rather than ending it
      if (surface.contains(entered)) active.held_by.add(`surface`)
      // a press hid it while focus kept it active: re-entering the trigger shows it again
      else if (active.dismissed === `pointer`) active.dismissed = false
    }
    close_if_interaction_ended(CLOSE_REASON[reason])
  }

  const register = (registration: TooltipRegistration): (() => void) => {
    registration_count += 1
    // Svelte re-runs an attachment whose options changed: the old cleanup runs, then this
    // registration on the same root adopts its still-active tooltip, so it stays open
    // (WCAG 1.4.13) and only takes the new content and options. Disabling, a strategy
    // change (mounted top-layer or not), a trigger mode refusing the interaction holding it
    // open or a new target leave it to the old release's close.
    const { root, options } = registration
    const { strategy = `top-layer` } = options
    const adopted = active
    if (
      adopted?.registration.cleaned &&
      adopted.registration.root === root &&
      !options.disabled &&
      strategy === (adopted.registration.options.strategy ?? `top-layer`) &&
      accepts_trigger(options, adopted.held_by.has(`focus`) ? `focus` : `hover`) &&
      registration_target(registration, adopted.trigger) === adopted.trigger
    ) {
      remember_and_strip_title(registration, adopted.trigger)
      // drop the old cleanup's title restore, else restrip_title drops this registration's
      // copy; class/style/lang/dir records dropped with it are covered by refresh_open
      active_observer.takeRecords()
      adopted.registration = registration
      if (adopted.open) refresh_open(adopted, true)
    }
    const release = () => {
      if (active?.registration === registration) hide_active(`visibility`)
      registration_count -= 1
      if (registration_count > 0) return
      doc.removeEventListener(`pointerdown`, track_input, true)
      doc.removeEventListener(`keydown`, track_input, true)
      surface.remove()
      tooltip_managers.delete(doc)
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

  return { register, enter_trigger, leave_trigger }
}

export const tooltip =
  (options: TooltipOptions = {}): Attachment =>
  (node: Element): (() => void) | undefined => {
    if (!(node instanceof HTMLElement)) return undefined
    const { content, trigger = `hover-focus` } = options
    if (![`hover-focus`, `hover`, `focus`].includes(trigger))
      throw new Error(
        `tooltip trigger must be hover-focus, hover, or focus; got ${trigger}`,
      )

    const delegate =
      options.delegate ??
      (content === undefined && !node.matches(TOOLTIP_SOURCE_SELECTOR))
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

    const doc = node.ownerDocument
    let manager = tooltip_managers.get(doc)
    if (!manager) tooltip_managers.set(doc, (manager = create_tooltip_manager(doc)))
    const { register, enter_trigger, leave_trigger } = manager
    const unregister = register(registration)

    const listeners = {
      pointerover: (event: Event) => enter_trigger(registration, event, `pointer`),
      focusin: (event: Event) => enter_trigger(registration, event, `focus`),
      pointerout: (event: Event) => leave_trigger(registration, event, `pointer`),
      focusout: (event: Event) => leave_trigger(registration, event, `focus`),
    }
    // removed one by one: an AbortSignal tripled the cost of attaching each tooltip
    const entries = Object.entries(listeners)
    for (const [type, listener] of entries) node.addEventListener(type, listener)
    return () => {
      for (const [type, listener] of entries) node.removeEventListener(type, listener)
      unregister()
    }
  }
