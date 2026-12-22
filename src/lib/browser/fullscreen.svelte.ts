import { get_bg_color, pick_contrast_color } from '../attachments/index.ts'
import { composed_contains, deep_tree_element } from '../attachments/shared.ts'
import { watch_theme_changes } from '../theme-core.ts'

// The fullscreen element node is in (node itself or a composed ancestor), else null.
// document.fullscreenElement is only the outermost shadow host (a notebook widget's).
export const fullscreen_container = (node: Element): Element | null => {
  const fullscreen = deep_tree_element(`fullscreenElement`)
  return fullscreen && composed_contains(fullscreen, node) ? fullscreen : null
}

export type FullscreenSyncOptions = {
  // the element that goes fullscreen; sync is inert until this resolves
  get_wrapper: () => HTMLElement | undefined
  get_fullscreen: () => boolean
  set_fullscreen: (fullscreen: boolean) => void
  // Reports each real transition (click, flag write, Esc, F11), not rejections or wrapper swaps.
  on_change?: (fullscreen: boolean) => void
  // Reports rejected enter and exit requests.
  on_request_error?: (error: unknown) => void
}

// A document and its shadow roots can share a constructed sheet. A different document
// (e.g. an iframe) needs its own. Only wrappers carrying our variable get the backdrop.
const backdrop_sheets = new WeakMap<Document, CSSStyleSheet>()

function adopt_backdrop_sheet(wrapper: HTMLElement): void {
  const doc = wrapper.ownerDocument
  const root: Node & { adoptedStyleSheets?: CSSStyleSheet[] } = wrapper.getRootNode()
  const sheets = root.adoptedStyleSheets
  if (!sheets || !doc.defaultView) return
  let sheet = backdrop_sheets.get(doc)
  if (!sheet) {
    sheet = new doc.defaultView.CSSStyleSheet()
    sheet.replaceSync(
      `:where(:fullscreen[style*='--fullscreen-bg'])::backdrop { background: var(--fullscreen-bg) }`,
    )
    backdrop_sheets.set(doc, sheet)
  }
  if (!sheets.includes(sheet)) sheets.push(sheet)
}

// Two-way sync between a bindable `fullscreen` flag and the browser's fullscreen state,
// scoped to one wrapper element. Creates $effects, so call during component init.
export function sync_fullscreen(options: FullscreenSyncOptions): void {
  let pending_request: { wrapper: HTMLElement; entering: boolean } | null = null
  // last state passed to on_change, shared across wrappers so a swap mid-fullscreen that hands
  // fullscreen to the new wrapper isn't reported as a second entry. Deduped against the
  // wrapper's state, not the flag, which a click flips early
  let reported: boolean | undefined

  function reconcile(wrapper: HTMLElement): void {
    if (options.get_wrapper() !== wrapper) return
    const entering = options.get_fullscreen()
    if (entering !== (fullscreen_container(wrapper) === wrapper))
      void request_fullscreen(wrapper, entering)
  }

  async function request_fullscreen(
    wrapper: HTMLElement,
    entering: boolean,
  ): Promise<void> {
    if (pending_request?.wrapper === wrapper && pending_request.entering === entering)
      return
    const request = { wrapper, entering }
    pending_request = request
    try {
      if (entering) await wrapper.requestFullscreen()
      else await document.exitFullscreen()
    } catch (error) {
      if (pending_request !== request) return
      pending_request = null
      if (options.get_wrapper() !== wrapper) return
      if (entering && !options.get_fullscreen()) return
      if (entering || fullscreen_container(wrapper) === wrapper)
        options.set_fullscreen(!entering)
      const operation = entering ? `requestFullscreen` : `exitFullscreen`
      console.error(`${operation} failed for`, wrapper, error)
      options.on_request_error?.(error)
    }
  }

  // browser -> flag, covering Esc, F11 and programmatic exits. Declared first so on a wrapper
  // swap its teardown clears the old wrapper's request before the flag effect files one for
  // the new wrapper (else that request's rejection is dropped as stale), and `reported` is
  // seeded before a mount's own request can land
  $effect(() => {
    const wrapper = options.get_wrapper()
    if (!wrapper) return undefined
    // adopting a wrapper that is already fullscreen is no transition, but its exit will be
    if (fullscreen_container(wrapper) === wrapper) reported = true
    else reported ??= false

    const handle_change = () => {
      // key the flag to this wrapper: a bare fullscreenElement check would flip every
      // mounted flag on any fullscreen, each then firing its own requestFullscreen
      const is_fullscreen = fullscreen_container(wrapper) === wrapper
      // any change ends our request, landed or overtaken (an exit before the entry's event):
      // left pending, it would swallow the next same-direction request as a duplicate
      const own_request = pending_request?.wrapper === wrapper ? pending_request : null
      if (own_request) pending_request = null
      // our own request landed: follow the flag in case it moved on while in flight
      if (own_request?.entering === is_fullscreen) reconcile(wrapper)
      else options.set_fullscreen(is_fullscreen)
      if (is_fullscreen === reported) return
      reported = is_fullscreen
      options.on_change?.(is_fullscreen)
    }
    document.addEventListener(`fullscreenchange`, handle_change)
    return () => {
      pending_request = null
      document.removeEventListener(`fullscreenchange`, handle_change)
    }
  })

  // flag -> browser
  $effect(() => {
    const wrapper = options.get_wrapper()
    if (!wrapper) return undefined
    const fullscreen = options.get_fullscreen()
    reconcile(wrapper)

    if (!fullscreen) return undefined
    adopt_backdrop_sheet(wrapper)
    // Restore each inline value and priority on exit unless the host took it over.
    const { style } = wrapper
    const follow_style = (property: string) => {
      const original = style.getPropertyValue(property)
      const priority = style.getPropertyPriority(property)
      let applied = original
      return (value = original) => {
        if (
          value === applied ||
          style.getPropertyValue(property) !== applied ||
          style.getPropertyPriority(property) !== priority
        )
          return
        style.setProperty(property, value, priority)
        applied = value
      }
    }
    const background = follow_style(`--fullscreen-bg`)
    const scheme = follow_style(`color-scheme`)
    // re-read on a theme toggle while fullscreen, else wrapper and page part ways
    const paint = () => {
      const bg_color = get_bg_color(document.body)
      background(bg_color)
      // Match text, Canvas and light-dark() to the actual page color.
      scheme(pick_contrast_color({ bg_color }) === `white` ? `dark` : `light`)
    }
    paint()
    const unwatch = watch_theme_changes(document.body, paint, [`background-color`])
    return () => {
      unwatch()
      background()
      scheme()
    }
  })
}
