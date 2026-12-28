import { event_origin, is_active_element, is_composing } from './attachments/shared.ts'
import type { ShortcutEntry } from './types.ts'
import { is_object } from './utils.ts'

// `mod` is Cmd on Apple keyboards and Ctrl everywhere else, so one binding covers both
const primary_modifier = (): `meta` | `ctrl` =>
  /mac|iphone|ipad|ipod/iu.test(globalThis.navigator?.userAgent ?? ``) ? `meta` : `ctrl`

// `,`, `+` and space are spelled out so a combo always splits on `+`; TOKEN_KEYS maps back
const KEY_TOKENS = new Map([
  [`,`, `comma`],
  [`+`, `plus`],
  [` `, `space`],
])
const TOKEN_KEYS = new Map([...KEY_TOKENS].map(([key, token]) => [token, key]))

// Matching rules. event.key is tried first. Layouts that type something else on a key fall
// back to its physical event.code: a Digit* code for any key that is not an ASCII letter or
// digit (US Shift+1 is `!` but matches `shift+1`), a Key* code only in Alt/Ctrl/Meta chords
// whose key the layout composed (macOS Option+K is `˚`, German macOS Option+L is `@`, Ctrl+K
// on a Cyrillic layout is `л`). AltGr (Windows Ctrl+Alt off Apple, Linux AltGraph) types real
// characters and is never remapped. In a text field an Option-composed character stays typing.
// Known limitations:
// - Both fallbacks are positional. On AZERTY bare digit bindings follow the key (`1` fires on
//   `&`, not on Shift+& which types 1), and on AZERTY, QWERTZ or Dvorak Macs Option chords
//   name the US key at that position (Option+A on AZERTY sends KeyQ and matches `alt+q`).
// - On macOS `alt+space`, `alt+/` and other Option chords of non-letter keys never match:
//   Option types a different character there and only Key*/Digit* codes are remapped.
// - `!` and `shift+1` match the same US keystroke and are not flagged as conflicting.
// - hotkey digits are positional (Digit* codes), while viewer_keys matches by character.

// A caseless symbol like `?` or `!` already says in event.key whether Shift produced it (on
// US layouts Shift+/ arrives as `?` with shiftKey), so `shift` is dropped from its combos and
// `?` and `shift+?` are one shortcut. Letters fold case, digits are bound by their Digit*
// code (`shift+1`), and whitespace keys look alike with and without Shift, so for those
// Shift stays significant.
const shift_in_key = (key: string): boolean => /^[^\p{L}\p{N}\s]$/u.test(key)

// A key the layout composed rather than plain ASCII: é, ˚, a dead key, or any character of a
// Mac Option layer (German Option+L types an ASCII `@`)
const is_composed = ({ key, altKey, ctrlKey }: KeyboardEvent): boolean =>
  key === `Dead` ||
  (key.codePointAt(0) ?? 0) > 0x7e ||
  (altKey && !ctrlKey && key.length === 1 && primary_modifier() === `meta`)

// The key event.code stands for when event.key is something the layout composed (see the
// matching rules above), else null
const code_key = (event: KeyboardEvent): string | null => {
  const { key, code, altKey, ctrlKey, metaKey } = event
  if (key !== `Dead` && !/^[^a-z\d]$/iu.test(key)) return null
  const alt_graph =
    (ctrlKey && altKey && primary_modifier() !== `meta`) ||
    (event.getModifierState(`AltGraph`) && !altKey)
  if (alt_graph) return null
  const { kind, char } = /^(?<kind>Digit|Key)(?<char>.)$/u.exec(code)?.groups ?? {}
  if (!char || kind === `Digit`) return char ?? null
  return is_composed(event) && (altKey || ctrlKey || metaKey) ? char.toLowerCase() : null
}

export function parse_shortcut(shortcut: string) {
  const parts = shortcut_parts(shortcut, true)
  if (!parts) return null
  const key = parts.pop() ?? ``
  return {
    key: TOKEN_KEYS.get(key) ?? key,
    ctrl: parts.includes(`ctrl`),
    shift: parts.includes(`shift`),
    alt: parts.includes(`alt`),
    meta: parts.includes(`meta`),
  }
}

export function matches_shortcut(
  event: KeyboardEvent,
  shortcut: string | null | undefined,
): boolean {
  const parsed = shortcut ? parse_shortcut(shortcut) : null
  if (!parsed) return false
  const { key, ctrl, shift, alt, meta } = parsed
  return (
    (event.key.toLowerCase() === key || code_key(event) === key) &&
    event.ctrlKey === ctrl &&
    (event.shiftKey === shift || shift_in_key(key)) &&
    event.altKey === alt &&
    event.metaKey === meta
  )
}

// Display symbols per segment. Only `mod` is platform-dependent, the rest render alike.
const key_symbols = new Map([
  [`meta`, `⌘`],
  [`shift`, `⇧`],
  [`alt`, `⌥`],
  [`ctrl`, `Ctrl`],
  [`enter`, `↵`],
  [`backspace`, `⌫`],
  [`delete`, `⌦`],
  [`escape`, `Esc`],
  [`pageup`, `PgUp`],
  [`pagedown`, `PgDn`],
  [`arrowup`, `↑`],
  [`arrowdown`, `↓`],
  [`arrowleft`, `←`],
  [`arrowright`, `→`],
  [`comma`, `,`],
  [`plus`, `+`],
  [`space`, `␣`],
])

export const format_shortcut = (shortcut: string): string[] =>
  resolved_parts(shortcut).map(
    (part) =>
      key_symbols.get(part) ?? part.replace(/^./u, (first) => first.toUpperCase()),
  )

export type Hotkey = {
  keys: string | string[] // e.g. `mod+k`, `ctrl+shift+p`, `Escape`
  handler: (event: KeyboardEvent) => void
  disabled?: boolean
  // bare keys and Option-composed characters are ignored while typing in a text field
  // (other chords fire); set true for keys that must work either way
  allow_in_inputs?: boolean
  prevent_default?: boolean // default true
}

// In a text field a bare key is typing, and so is an Option-composed character
const is_typing = (event: KeyboardEvent): boolean =>
  (!is_modifier_chord(event) ||
    (event.altKey && !event.ctrlKey && !event.metaKey && is_composed(event))) &&
  is_typing_event(event)

// Runs the first matching binding and reports whether one fired. With a modal_owner, a match
// is dropped untouched (no preventDefault, so the key reaches the modal) while a modal
// <dialog> is open that does not contain the owner; pass document.body to yield to any
// modal. Shadow-root modals are not seen.
export function run_hotkeys(
  event: KeyboardEvent,
  bindings: Hotkey[],
  { modal_owner }: { modal_owner?: Element } = {},
): boolean {
  if (is_composing(event)) return false // mid-IME the keystroke belongs to the editor
  for (const binding of bindings) {
    if (binding.disabled) continue
    const keys = Array.isArray(binding.keys) ? binding.keys : [binding.keys]
    if (!keys.some((key) => matches_shortcut(event, key))) continue
    if (!binding.allow_in_inputs && is_typing(event)) continue
    if (modal_owner) {
      // the focused modal is the topmost one (a lower modal's subtree is inert); without
      // focus in one, the first open modal stands in
      const origin = event_origin(event)
      const modal =
        (origin instanceof Element ? origin.closest(`dialog:modal`) : null) ??
        modal_owner.ownerDocument.querySelector(`dialog:modal`)
      if (modal && !modal.contains(modal_owner)) return false
    }
    if (binding.prevent_default !== false) event.preventDefault()
    binding.handler(event)
    return true
  }
  return false
}

// event came from a text-entry control, where a bare key is typing
export const is_editable_event_target = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false
  if (target.closest(`input, textarea, select`)) return true
  // Only valid values override inheritance; a false island stops an editable ancestor.
  const editable = target.closest(
    `[contenteditable=""], [contenteditable="true" i], [contenteditable="plaintext-only" i], [contenteditable="false" i]`,
  )
  return editable ? !editable.matches(`[contenteditable="false" i]`) : false
}

// The event started in a text-entry control. Reads the composed origin: a window or document
// listener sees `target` retargeted to the outermost shadow host (a notebook widget's).
export const is_typing_event = (event: Event): boolean =>
  is_editable_event_target(event_origin(event))

// Alt/Ctrl/Meta make a keystroke a chord. Shift is excluded: it types capitals.
export const is_modifier_chord = (event: KeyboardEvent): boolean =>
  event.altKey || event.ctrlKey || event.metaKey

// A link click the browser handles itself (new tab or window, download), so skip in-page routing
export const is_modified_click = (event: MouseEvent): boolean =>
  event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey

// ArrowLeft/ArrowRight swapped in right-to-left text (the computed direction of `element`), so
// callers can treat ArrowRight as forward. Direction is read only for those two keys.
export const reading_order_key = (key: string, element: unknown): string => {
  if (key !== `ArrowLeft` && key !== `ArrowRight`) return key
  if (!(element instanceof Element) || getComputedStyle(element).direction !== `rtl`)
    return key
  return key === `ArrowLeft` ? `ArrowRight` : `ArrowLeft`
}

// Move focus within items, wrapping at both ends, returning the newly focused item so a
// radio group can carry its selection along; undefined (event untouched) for a non-nav key
// or empty list. Left/Right are opt-in so vertical menus leave them to the page, and swap in
// right-to-left text (the direction of event.currentTarget). Focus from outside gives idx -1:
// forward/Home land on the first item, backward/End on the last.
export function step_focus<T extends HTMLElement>(
  event: KeyboardEvent,
  items: T[],
  { horizontal = false }: { horizontal?: boolean } = {},
): T | undefined {
  if (event.defaultPrevented || is_composing(event) || is_modifier_chord(event))
    return undefined
  const key = horizontal ? reading_order_key(event.key, event.currentTarget) : event.key
  const back = key === `ArrowUp` || (horizontal && key === `ArrowLeft`)
  const forward = key === `ArrowDown` || (horizontal && key === `ArrowRight`)
  if (!back && !forward && key !== `Home` && key !== `End`) return undefined
  const count = items.length
  if (count === 0) return undefined
  event.preventDefault()
  const idx = items.findIndex(is_active_element)
  let next = count - 1 // End, and a backward step from outside the list
  if (key === `Home`) next = 0
  else if (forward) next = (idx + 1) % count
  else if (back) next = (Math.max(idx, 0) - 1 + count) % count
  const target = items[next]
  target?.focus()
  return target
}

// === Shortcut rebinding ===
// Reverse of parse_shortcut, for UIs recording user shortcuts. Canonical spelling:
// modifiers in fixed order, `mod` for the platform primary, nothing that breaks a `+` split.

const MODIFIER_ORDER = [`mod`, `meta`, `ctrl`, `alt`, `shift`]
// other spellings users and `event.key` produce for the modifiers above
const MODIFIER_ALIASES = new Map([
  [`cmd`, `meta`],
  [`command`, `meta`],
  [`control`, `ctrl`],
  [`option`, `alt`],
])

// `event.key` values that are a modifier in their own right, never a combo's key
const MODIFIER_EVENT_KEYS = new Set(
  `meta control alt altgraph shift capslock fn`.split(` `),
)

// Canonical combo for a keydown, e.g. `mod+shift+t`; null for a pure-modifier press.
// `mod` keeps one recording working on both platforms; mod: false records the physical
// modifier instead, for a combo deliberately bound to one platform.
export function event_to_combo(
  event: KeyboardEvent,
  { mod = true }: { mod?: boolean } = {},
): string | null {
  const key = (is_composed(event) ? code_key(event) : null) ?? event.key.toLowerCase()
  if (MODIFIER_EVENT_KEYS.has(key)) return null
  const held: Record<string, boolean> = {
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey && !shift_in_key(key),
  }
  const primary = primary_modifier()
  if (mod && held[primary]) {
    held[primary] = false
    held.mod = true
  }
  const mods = MODIFIER_ORDER.filter((name) => held[name])
  return [...mods, KEY_TOKENS.get(key) ?? key].join(`+`)
}

// Parsing, formatting, matching and conflict detection all use this grammar.
function shortcut_parts(combo: string, resolve_mod = false): string[] | null {
  const segments = combo
    .toLowerCase()
    .split(`+`)
    .map((part) => part.trim())
  // a trailing `++` is the plus key itself
  if (segments.at(-1) === `` && segments.at(-2) === ``) segments.splice(-2, 2, `+`)
  const parts = segments.map((part) => {
    const name = MODIFIER_ALIASES.get(part) ?? part
    return resolve_mod && name === `mod` ? primary_modifier() : name
  })
  if (parts.includes(``)) return null
  const [name, ...extra_keys] = parts.filter((part) => !MODIFIER_ORDER.includes(part))
  if (!name || extra_keys.length || MODIFIER_EVENT_KEYS.has(name)) return null
  const key = KEY_TOKENS.get(name) ?? name
  const shift_implied = shift_in_key(TOKEN_KEYS.get(key) ?? key)
  const mods = MODIFIER_ORDER.filter(
    (modifier) => parts.includes(modifier) && !(shift_implied && modifier === `shift`),
  )
  return [...mods, key]
}

// shortcut_parts with `mod` resolved, throwing on junk
function resolved_parts(combo: string): string[] {
  const parts = shortcut_parts(combo, true)
  if (!parts) throw new TypeError(`Invalid keyboard shortcut: ${combo}`)
  return parts
}

// Canonical form of a hand-written or stored combo; null for junk (no key, several keys,
// lone modifier). Bare keys like `escape` pass since run_hotkeys accepts them;
// require_modifier rejects them for rebinding UIs, where they'd swallow ordinary typing.
export function normalize_combo(
  combo: string,
  { require_modifier = false }: { require_modifier?: boolean } = {},
): string | null {
  const parts = shortcut_parts(combo)
  if (!parts || (require_modifier && parts.length === 1)) return null
  return parts.join(`+`)
}

// `mod+k` and the platform's own spelling of that chord are one shortcut and must collide,
// so conflicts are judged on this resolved form; storage keeps the `mod` spelling.
const resolve_combo = (combo: string): string => resolved_parts(combo).join(`+`)

// Validate stored `action id -> combo` overrides against defaults, dropping unknown ids,
// junk combos, ones restating the default, and ones that would shadow another action.
export function sanitize_shortcut_overrides(
  value: unknown,
  defaults: Record<string, string>,
): Record<string, string> {
  const canonical_defaults = Object.fromEntries(
    Object.entries(defaults).map(([id, combo]) => {
      const normalized = normalize_combo(combo)
      if (!normalized) throw new TypeError(`Invalid shortcut for action ${id}: ${combo}`)
      return [id, normalized]
    }),
  )
  if (!is_object(value)) return {}
  const entries: [string, string][] = []
  for (const [action_id, combo] of Object.entries(value)) {
    if (!Object.hasOwn(canonical_defaults, action_id) || typeof combo !== `string`)
      continue
    const normalized = normalize_combo(combo)
    if (normalized && normalized !== canonical_defaults[action_id])
      entries.push([action_id, normalized])
  }
  const overrides = Object.fromEntries(entries)
  // dropping an override reinstates its default, which can collide in turn, so repeat
  for (;;) {
    const effective = Object.values({ ...canonical_defaults, ...overrides }).map(
      resolve_combo,
    )
    const conflicting = Object.entries(overrides).filter(([, combo]) => {
      const resolved = resolve_combo(combo)
      return effective.indexOf(resolved) !== effective.lastIndexOf(resolved)
    })
    if (conflicting.length === 0) return overrides
    for (const [id] of conflicting) Reflect.deleteProperty(overrides, id)
  }
}

// === Shortcut registries ===
// One table of the shortcuts an app handles, so its ShortcutsList rows and its buttons'
// aria-keyshortcuts and title hints cannot drift apart.

export type Shortcut = {
  keys: string // aria-keyshortcuts value: space-separated alternatives of `+`-joined chords
  label?: string // shown instead of the formatted keys (a key range like 0-9)
  description: string
  scopes: readonly string[] // surfaces that handle it, e.g. per viewer kind or mode
}

// Human-readable keys of a shortcut: `Home Control+ArrowLeft` -> `Home / Ctrl+←`
export const format_shortcut_keys = ({
  keys,
  label,
}: Pick<Shortcut, 'keys' | 'label'>): string =>
  label ??
  keys
    .split(` `)
    .map((chord) => format_shortcut(chord).join(`+`))
    .join(` / `)

// `Reset camera (R)`: a button's title naming its shortcut
export const shortcut_title = (
  shortcut: Shortcut,
  label = shortcut.description,
): string => `${label} (${format_shortcut_keys(shortcut)})`

// aria-keyshortcuts plus title hint, spread onto the button that does what the key does
export const shortcut_attrs = (shortcut: Shortcut, label?: string) => ({
  'aria-keyshortcuts': shortcut.keys,
  title: shortcut_title(shortcut, label),
})

// ShortcutsList rows of the given shortcuts, in order
export const shortcut_entries = (shortcuts: Iterable<Shortcut>): ShortcutEntry[] =>
  Array.from(shortcuts, ({ keys, label, description }) => ({
    keys: keys.split(` `),
    label: description,
    keys_label: label,
  }))

// Shortcuts of any of the given scopes, each once, in input order
export const shortcuts_in_scopes = <Entry extends Shortcut>(
  shortcuts: Iterable<Entry>,
  scopes: Iterable<string>,
): Entry[] => {
  const wanted = new Set(scopes)
  return [...shortcuts].filter((shortcut) =>
    shortcut.scopes.some((scope) => wanted.has(scope)),
  )
}
