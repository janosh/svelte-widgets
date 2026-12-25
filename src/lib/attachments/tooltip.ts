import type { Attachment } from 'svelte/attachments'
import type {
  create_tooltip_manager,
  TooltipManager,
} from '../internal/tooltip-manager.ts'
import type { PositionOptions } from '../position.ts'
import { fallback_name } from './shared.ts'

export type TooltipTrigger = `hover-focus` | `hover` | `focus`
export type TooltipWrap = `balance` | `normal` | `nowrap`
export type TooltipStrategy = `top-layer` | `fixed` | `absolute`
export type TooltipOpenVia = `pointer` | `focus`
// `visibility`: the trigger was hidden, disconnected or lost its content
export type TooltipCloseVia = `pointer` | `blur` | `escape` | `visibility`

export type TooltipOpenDetail = { trigger: HTMLElement; via: TooltipOpenVia }
export type TooltipCloseDetail = { trigger: HTMLElement; via: TooltipCloseVia }

export interface TooltipOptions extends Omit<PositionOptions, `padding` | `boundary`> {
  content?: string | ((trigger: HTMLElement) => string)
  viewport_padding?: number
  boundary?: Element | `viewport`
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

// internal: one attached element
export type TooltipRegistration = {
  root: HTMLElement
  options: TooltipOptions
  delegate_selector: string | null
  original_titles: Map<HTMLElement, string>
  cleaned: boolean
}

const TOOLTIP_SOURCE_SELECTOR = `[title], [aria-label], [data-title]`

const handled_tooltip_events = new WeakSet<Event>()

export const accepts_trigger = (
  { trigger = `hover-focus` }: TooltipOptions,
  kind: `hover` | `focus`,
): boolean => trigger === kind || trigger === `hover-focus`

// A title is often an icon button's only accessible name, so while one is stripped it names
// the trigger through fallback_name (only while nothing else does); restoring it drops that
const title_names = new WeakMap<HTMLElement, { title: string; release: () => void }>()
export const release_title_name = (trigger: HTMLElement): void => {
  title_names.get(trigger)?.release()
  title_names.delete(trigger)
}
export const restore_title = (trigger: HTMLElement, title: string): void => {
  if (!trigger.hasAttribute(`title`)) trigger.setAttribute(`title`, title)
  release_title_name(trigger)
}
export const remember_and_strip_title = (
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

export const registration_target = (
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

// what keeps a tooltip up: the pointer on the trigger or on the surface, focus in the trigger
type Held = {
  registration: TooltipRegistration
  trigger: HTMLElement
  held_by: Set<TooltipOpenVia | `surface`>
}
// Whether a registration may take over what a removed one on the same root was showing
export const can_adopt = (
  registration: TooltipRegistration,
  { registration: previous, trigger, held_by }: Held,
): boolean =>
  previous.cleaned &&
  previous.root === registration.root &&
  !registration.options.disabled &&
  accepts_trigger(registration.options, held_by.has(`focus`) ? `focus` : `hover`) &&
  registration_target(registration, trigger) === trigger

// What opens, positions and closes tooltips loads on the first hover or focus that wants one
let create_manager: typeof create_tooltip_manager | undefined
export const load_tooltips = async (): Promise<void> => {
  const module = await import('../internal/tooltip-manager.ts')
  create_manager = module.create_tooltip_manager
}

const tooltip_hosts = new WeakMap<Document, ReturnType<typeof create_tooltip_host>>()

// The part of a document's tooltips every page with a trigger pays for: decides which events
// ask for a tooltip and hands them to the manager
const create_tooltip_host = (doc: Document) => {
  let registration_count = 0
  let manager: TooltipManager | undefined
  // the hover or focus the loading manager will open a tooltip for, if it lasts that long
  let waiting: {
    registration: TooltipRegistration
    trigger: HTMLElement
    held_by: Set<TooltipOpenVia>
  } | null = null
  // A mouse press focuses what it lands on: that focus is no request for help (browsers keep
  // :focus-visible off for it), so it opens no hover-focus tooltip until a key is pressed
  let last_press: `touch` | `mouse` | null = null

  const open = (
    registration: TooltipRegistration,
    trigger: HTMLElement,
    reason: TooltipOpenVia,
  ): void => {
    if (create_manager) {
      manager ??= create_manager(doc)
      manager.enter(registration, trigger, reason)
      return
    }
    if (waiting?.registration !== registration || waiting.trigger !== trigger)
      waiting = { registration, trigger, held_by: new Set() }
    waiting.held_by.add(reason)
    const settle = () => {
      const held = waiting
      waiting = null
      return held
    }
    void load_tooltips().then(
      () => {
        const held = settle()
        if (!held || held.registration.cleaned) return
        for (const held_reason of held.held_by)
          open(held.registration, held.trigger, held_reason)
      },
      (error: unknown) => {
        settle() // the next hover tries again
        throw error
      },
    )
  }

  const track_input = (event: PointerEvent | KeyboardEvent) => {
    if (!(event instanceof PointerEvent)) {
      last_press = null
      return
    }
    last_press = event.pointerType === `touch` ? `touch` : `mouse`
    const pressed = event.composedPath()
    manager?.press(pressed)
    if (
      waiting &&
      waiting.registration.options.trigger !== `focus` &&
      pressed.includes(waiting.trigger)
    )
      waiting = null
  }
  doc.addEventListener(`pointerdown`, track_input, true)
  doc.addEventListener(`keydown`, track_input, true)

  const enter_trigger = (
    registration: TooltipRegistration,
    event: Event,
    reason: TooltipOpenVia,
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
    open(registration, trigger, reason)
  }

  const leave_trigger = (
    registration: TooltipRegistration,
    event: Event,
    reason: TooltipOpenVia,
  ): void => {
    const entered =
      `relatedTarget` in event && event.relatedTarget instanceof Node
        ? event.relatedTarget
        : null
    manager?.leave(registration, entered, reason)
    if (waiting?.registration !== registration || waiting.trigger.contains(entered))
      return
    waiting.held_by.delete(reason)
    if (waiting.held_by.size === 0) waiting = null
  }

  const register = (registration: TooltipRegistration): (() => void) => {
    registration_count += 1
    manager?.adopt(registration)
    if (waiting && can_adopt(registration, waiting)) waiting.registration = registration
    const release = () => {
      manager?.close(registration)
      if (waiting?.registration === registration) waiting = null
      registration_count -= 1
      if (registration_count > 0) return
      doc.removeEventListener(`pointerdown`, track_input, true)
      doc.removeEventListener(`keydown`, track_input, true)
      manager?.destroy()
      tooltip_hosts.delete(doc)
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
      if (waiting?.registration === registration || manager?.holds(registration))
        queueMicrotask(release)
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
    let host = tooltip_hosts.get(doc)
    if (!host) tooltip_hosts.set(doc, (host = create_tooltip_host(doc)))
    const { register, enter_trigger, leave_trigger } = host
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
