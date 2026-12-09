import {
  composed_contains,
  deep_active_element,
  escape_layer,
  event_origin,
  focus_within,
  focusable,
  is_focus_available,
  register_trap_layer,
} from './shared'

export interface FocusTrapOptions {
  disabled?: boolean
  // element, selector resolved within the root, or `false` to leave focus put; defaults to
  // the first tabbable descendant
  initial?: Element | string | false
  // where focus returns on teardown, default whatever held it on activation; `false` leaves
  // it alone, for a trigger the surface itself removed
  restore?: Element | false
  // Further containers the trap covers, for portalled parts of the same surface
  include?: (Element | null | undefined)[]
  // Narrows Tab cycling to a descendant. Resolved per keystroke; falls back to the node.
  root?: Element | string | null | (() => Element | null | undefined)
  // on `click_outside`'s layer stack, so only the innermost trap hears the key; omit and
  // Escape passes through untouched
  on_escape?: (event: KeyboardEvent) => void
  // pull focus back to where it last sat inside whenever something outside takes it
  recapture?: boolean
}

// CSS candidates only; filtering and ordering stay private below.
export const tabbable_selector = [
  `a[href]`,
  `area[href]`,
  `button`,
  `input`,
  `select`,
  `textarea`,
  `summary`,
  `iframe`,
  `object`,
  `embed`,
  `audio[controls]`,
  `video[controls]`,
  `[contenteditable]:not([contenteditable=false])`,
  `[tabindex]`,
].join(`,`)

const candidate_tab_index = (element: Element) =>
  Number(element.getAttribute(`tabindex`) ?? 0)
const candidate_order = (element: Element) =>
  candidate_tab_index(element) || Number.MAX_SAFE_INTEGER

const is_tab_candidate = (element: Element): element is HTMLElement | SVGElement =>
  focusable(element) !== null &&
  candidate_tab_index(element) >= 0 &&
  is_focus_available(element)

const is_named_radio = (element: Element): element is HTMLInputElement =>
  element instanceof HTMLInputElement && element.type === `radio` && Boolean(element.name)

const collect_tab_candidates = (
  root: Element | ShadowRoot,
  candidates: Set<Element>,
): void => {
  if (root instanceof Element && root.shadowRoot)
    collect_tab_candidates(root.shadowRoot, candidates)
  for (const child of root.children) {
    if (child.matches(tabbable_selector)) candidates.add(child)
    collect_tab_candidates(child, candidates)
  }
}

// Covers light DOM and open shadow roots; closed roots are necessarily opaque.
const get_tab_candidates = (roots: Element[]): (HTMLElement | SVGElement)[] => {
  const candidate_set = new Set<Element>()
  for (const root of roots) collect_tab_candidates(root, candidate_set)
  const candidates = [...candidate_set]
  // Radio groups are scoped by name and form owner, formless ones by DOM root (a form
  // owner always shares its radios' root). Index checked peers once, including disabled
  // peers, which still exclude unchecked radios from the tab order.
  const group_of = (radio: HTMLInputElement): Node => radio.form ?? radio.getRootNode()
  const checked_radios = new Map<Node, Map<string, HTMLInputElement>>()
  for (const element of candidates) {
    if (!is_named_radio(element) || !element.checked) continue
    const group = group_of(element)
    let names = checked_radios.get(group)
    if (!names) checked_radios.set(group, (names = new Map()))
    if (!names.has(element.name)) names.set(element.name, element)
  }
  const tabbable = candidates.filter((element): element is HTMLElement | SVGElement => {
    if (is_named_radio(element)) {
      const checked_peer = checked_radios.get(group_of(element))?.get(element.name)
      if (checked_peer && checked_peer !== element) return false
    }
    return is_tab_candidate(element)
  })
  tabbable.sort((left, right) => candidate_order(left) - candidate_order(right))
  return tabbable
}

// Keep Tab inside a surface and hand focus back when it closes.
export const focus_trap =
  (options: FocusTrapOptions = {}) =>
  (node: Element): (() => void) | undefined => {
    const {
      disabled = false,
      initial,
      restore,
      include = [],
      root,
      on_escape,
      recapture = false,
    } = options
    if (disabled || !(node instanceof HTMLElement)) return undefined

    const extra_containers = include.filter((el) => el instanceof Element)
    const containers = [node, ...extra_containers]
    const resolve_root = (): Element =>
      (typeof root === `function`
        ? root()
        : typeof root === `string`
          ? node.querySelector(root)
          : root) ?? node
    // `root` narrows Tab order, but the whole node stays inside the trap. Recollected per
    // keystroke: menus grow, filter and disable items while open.
    const tabbables = () => get_tab_candidates([resolve_root(), ...extra_containers])
    const is_inside = (target: unknown): target is Element =>
      target instanceof Element && containers.some((el) => composed_contains(el, target))
    const holds_focus = () => containers.some(focus_within)

    const focus_origin = deep_active_element()
    // Recapture can inject tabindex into several roots; teardown restores them all.
    const tabindex_added_to: Element[] = []
    let last_inside: Element | null = null
    let trap_active = true

    // Recapture still needs a fallback when initial activation left focus alone.
    const wanted = initial === false ? undefined : initial

    const focus_into = () => {
      const root_el = resolve_root()
      // Recapture prefers the last focused element over the initial entry point.
      const requested =
        typeof wanted === `string` ? root_el.querySelector(wanted) : wanted
      const target =
        [is_inside(last_inside) ? last_inside : null, requested].find(
          (element) => element?.isConnected && is_focus_available(element),
        ) ??
        tabbables()[0] ??
        root_el
      if (target === root_el && !root_el.hasAttribute(`tabindex`)) {
        root_el.setAttribute(`tabindex`, `-1`)
        tabindex_added_to.push(root_el)
      }
      focusable(target)?.focus()
    }

    // the composed origin: focus in a nested shadow root arrives retargeted to its host, which
    // may not take focus back itself
    const on_focusin = (event: Event) => {
      const active = event_origin(event)
      if (is_inside(active)) last_inside = active
    }

    // A user-initiated move runs microtasks between focusout and focusin while focus sits on
    // body, so a move landing inside must be recognized by relatedTarget, else the
    // microtask would snap focus back and no click could move it within the trap. A move
    // into a container in another shadow root reports only that root's host, so recheck
    // once focus has landed.
    const recheck = () => {
      if (trap_active && !holds_focus()) focus_into()
    }
    const on_focusout = (event: Event) => {
      const next = event instanceof FocusEvent ? event.relatedTarget : null
      if (is_inside(next)) return
      const hides_container =
        next instanceof Element && containers.some((el) => composed_contains(next, el))
      if (hides_container) setTimeout(recheck, 0)
      else queueMicrotask(recheck)
    }

    // Registered before the initial focus so `last_inside` starts out recorded, on the
    // containers themselves: a move within a shadow root never reaches the document
    const listeners = new AbortController()
    const { signal } = listeners
    for (const container of recapture ? containers : []) {
      container.addEventListener(`focusin`, on_focusin, { signal })
      container.addEventListener(`focusout`, on_focusout, { signal })
    }

    if (initial !== false) focus_into()

    const on_tab = (event: KeyboardEvent) => {
      // A document-wide trap must ignore Tab until focus has entered it.
      if (!holds_focus()) return false
      const items = tabbables()
      event.preventDefault() // even with nothing to focus, Tab must not leave
      if (items.length === 0) return true
      const step = event.shiftKey ? -1 : 1
      const active = deep_active_element()
      // findIndex keeps the SVG candidate type compatible: indexOf won't take an Element | null
      // oxlint-disable-next-line prefer-array-index-of
      const idx = items.findIndex((item) => item === active)
      // Focus on the container enters at the edge Tab would reach first.
      const edge = event.shiftKey ? items.at(-1) : items[0]
      const next = idx === -1 ? edge : items[(idx + step + items.length) % items.length]
      next?.focus()
      return true
    }

    const unregister = register_trap_layer(on_tab)
    const unregister_escape = on_escape
      ? escape_layer(on_escape, { consume: true })
      : undefined

    return () => {
      trap_active = false
      unregister()
      unregister_escape?.()
      listeners.abort()
      for (const element of tabindex_added_to) element.removeAttribute(`tabindex`)
      if (restore === false) return
      // Preserve a deliberate focus move outside the trap.
      if (!holds_focus() && document.activeElement !== document.body) return
      focusable(restore ?? focus_origin)?.focus()
    }
  }
