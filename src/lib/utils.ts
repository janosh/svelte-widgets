import type { Option } from './types.ts'

export const chain_handlers =
  <EventType>(...handlers: (((event: EventType) => unknown) | null | undefined)[]) =>
  (event: EventType): void =>
    handlers.forEach((handler) => handler?.(event))

export const is_object = (val: unknown): val is Record<string, unknown> =>
  typeof val === `object` && val !== null

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value))

// Returns a detector reporting whether each value differs (===) from the previous call's.
// The first call only records its value and returns false; NaN always counts as changed.
export const make_change_detector = (): ((value: unknown) => boolean) => {
  const unset = Symbol(`unset`)
  let previous: unknown = unset
  return (value: unknown) => {
    const changed = previous !== unset && value !== previous
    previous = value
    return changed
  }
}

export const clamp_integer = (
  value: number,
  minimum: number,
  maximum = Infinity,
  fallback = minimum,
): number =>
  Number.isFinite(value) ? clamp(Math.floor(value), minimum, maximum) : fallback

// Binary search: first index in [0, count) where `is_past(idx)` holds, else `count`.
// `is_past` must be monotone: false for a prefix, then true for the rest.
export const lower_bound = (count: number, is_past: (idx: number) => boolean): number => {
  let low = 0
  let high = count
  while (low < high) {
    // not `>>> 1`: that wraps for counts past 2^31
    const middle = low + Math.floor((high - low) / 2)
    if (is_past(middle)) high = middle
    else low = middle + 1
  }
  return low
}

// The same search over a sorted array: index of its first item where `is_past(item)` holds,
// else its length.
export const first_index = <Item>(
  items: ArrayLike<Item>,
  is_past: (item: Item) => boolean,
): number =>
  // the search only visits indices below `length`
  lower_bound(items.length, (idx) => is_past(items[idx] as Item))

// Coerce a thrown value into an Error, keeping the original as `cause`. String() throws for
// null-prototype objects and objects whose toString throws, so those get a generic message.
export const to_error = (value: unknown): Error => {
  if (value instanceof Error) return value
  try {
    return new Error(String(value), { cause: value })
  } catch {
    return new Error(`Thrown value cannot be converted to a string`, { cause: value })
  }
}

// A tag opens with a letter, `/` or `!`: a bare `<[^>]*>` ate the prose between a comparison
// pair, so `T < 300 K and P > 1 bar` read back as `T  1 bar`. Quoted attribute values may
// hold `>` (`title="x>0"`), so they are skipped whole. Outside quotes the run stops at `<`:
// with `[^>"']` every unclosed `<` rescanned to the end of input (quadratic), at the cost of
// reading a malformed `<b c <i>` as text up to the `<i>` tag. Comments come first and end at
// `-->` (or `--!>`) whatever they hold, as in HTML: `<!-->` and `<!--->` are empty ones and an
// unclosed one runs to the end of input.
export const HTML_TAG_SRC = `<!--(?:-?>|[^]*?(?:--!?>|$))|<(?:/?[a-z]|!)(?:[^<>"']|"[^"]*"|'[^']*')*>`
const HTML_TAG_RE = /* @__PURE__ */ new RegExp(HTML_TAG_SRC, `gi`)
// One attribute per match in a start tag's attribute text, as groups [name (compare it
// lowercased), double-quoted, single-quoted, unquoted value]; numbered, as named groups cost
// an object per match. As in HTML, `/` separates attributes like whitespace, and a quoted value
// can't start a match (`title="id=x"`); \x60 is a backtick. A source, not a shared /g regex:
// an exec loop that returns early leaves lastIndex set, and matchAll starts from it.
export const HTML_ATTR_SRC = `(?:^|[\\s/])([^\\s/"'=<>\\x60]+)(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\x60]+))?)?`
// Tags only, entities kept, for plain-text uses (titles, search records, lengths). Not a sanitizer:
// a split tag reassembles (`<<b>img onerror=x>` leaves `<img onerror=x>`), so escape_html or
// sanitize the result before it reaches {@html} or any other HTML sink.
export const strip_html = (html: string): string => html.replaceAll(HTML_TAG_RE, ``)

// A decimal literal, typeset Unicode minus (U+2212) included: the one number syntax table
// cells, filters and filter bounds read. Not Number() alone: it reads hex/binary/octal, so a
// "0x1f" ID would read as 31, and blank strings as 0. The mantissa alternatives never
// overlap: `\d+\.?\d*` split a digit run between its two quantifiers in O(n²) ways, so a
// 30k-digit cell ending in a letter took over a second.
export const DECIMAL_SRC = /[-+−]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+−]?\d+)?/.source

export const HTML_ENTITY_SRC =
  /&(?:#(?<dec>\d+)|#x(?<hex>[\da-f]+)|(?<name>[a-z][\da-z]+));/.source
// Entity names: every HTML 4 name plus a few later ones, in a Map so `&constructor;` can't hit
// Object.prototype. Built on first use, so importers of other utils don't keep the table.
// The same table decides on server and client, so SSR text matches the first client render.
const build_named_entities = (): Map<string, string> => {
  const entities = new Map<string, string>()
  // `name char` pairs, space-separated (the space-like chars are escapes, which split keeps)
  // oxfmt-ignore
  const pairs = `amp & lt < gt > quot " apos ' AMP & LT < GT > QUOT " COPY © REG ®
    OElig Œ oelig œ Scaron Š scaron š Yuml Ÿ fnof ƒ circ ˆ tilde ˜ ensp   emsp  
    thinsp   zwnj ‌ zwj ‍ lrm ‎ rlm ‏ ndash – mdash — lsquo ‘ rsquo ’
    sbquo ‚ ldquo “ rdquo ” bdquo „ dagger † Dagger ‡ bull • hellip … permil ‰ prime ′ Prime ″
    lsaquo ‹ rsaquo › oline ‾ frasl ⁄ euro € image ℑ weierp ℘ real ℜ trade ™ alefsym ℵ
    larr ← uarr ↑ rarr → darr ↓ harr ↔ crarr ↵ lArr ⇐ uArr ⇑ rArr ⇒ dArr ⇓ hArr ⇔
    forall ∀ part ∂ exist ∃ empty ∅ nabla ∇ isin ∈ notin ∉ ni ∋ prod ∏ sum ∑ minus − lowast ∗
    radic √ prop ∝ infin ∞ ang ∠ and ∧ or ∨ cap ∩ cup ∪ int ∫ there4 ∴ sim ∼ cong ≅ asymp ≈
    ne ≠ equiv ≡ le ≤ ge ≥ sub ⊂ sup ⊃ nsub ⊄ sube ⊆ supe ⊇ oplus ⊕ otimes ⊗ perp ⊥ sdot ⋅
    lceil ⌈ rceil ⌉ lfloor ⌊ rfloor ⌋ lang ⟨ rang ⟩ loz ◊ spades ♠ clubs ♣ hearts ♥ diams ♦
    thetasym ϑ upsih ϒ piv ϖ sigmaf ς hbar ℏ planck ℏ angst Å check ✓ cross ✗`
    .trim().split(/[ \n]+/)
  let pair_name = ``
  for (const [idx, part] of pairs.entries()) {
    if (idx % 2) entities.set(pair_name, part)
    else pair_name = part
  }
  // Latin-1 names spell U+00A0-U+00FF in code point order
  // oxfmt-ignore
  const latin1 = `nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml`
  for (const [idx, name] of latin1.split(` `).entries())
    entities.set(name, String.fromCodePoint(0xa0 + idx))
  const greek = `alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega`
  for (const [idx, name] of greek.split(` `).entries()) {
    const letter = `αβγδεζηθικλμνξοπρστυφχψω`.charAt(idx)
    entities.set(name, letter)
    entities.set(name.charAt(0).toUpperCase() + name.slice(1), letter.toUpperCase())
  }
  return entities
}
let named_entities: Map<string, string> | undefined
// Visible text of an HTML string without a DOM (SSR-safe). One pass drops tags and decodes
// entities, so `&amp;lt;` reads `&lt;` and `&l<i></i>t;` stays `&lt;` as in a browser. Unknown
// names and references without their `;` stay as written (`?id=1&copy&lang=en` is a URL, not
// `©`). NUL, surrogate and > U+10FFFF references read U+FFFD as in a browser, but
// &#128;-&#159; stay C1 controls (browsers remap those to Windows-1252: &#128; reads €).
// Numbered groups: named ones allocate a groups object per match (2x the time on entity cells).
const HTML_TEXT_RE = /* @__PURE__ */ new RegExp(
  `${HTML_TAG_SRC}|&(?:#(\\d+)|#x([\\da-f]+)|([a-z][\\da-z]+));`,
  `gi`,
)
export const html_to_text = (str: string): string => {
  // without `&` there is no entity to decode: tags, if any, drop without a per-match callback
  if (!str.includes(`&`)) return str.includes(`<`) ? strip_html(str) : str
  return str.replaceAll(
    HTML_TEXT_RE,
    (match, dec?: string, hex?: string, name?: string) => {
      if (match.startsWith(`<`)) return ``
      if (name) return (named_entities ??= build_named_entities()).get(name) ?? match
      const code = hex ? Number.parseInt(hex, 16) : Number(dec)
      const invalid = code === 0 || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff
      return invalid ? `�` : String.fromCodePoint(code)
    },
  )
}

// The formatting tags sanitize_html keeps, and the only tags label text means as markup
// oxfmt-ignore
export const FORMAT_TAGS: readonly string[] = Object.freeze([`a`, `b`, `i`, `em`, `strong`, `sub`, `sup`, `br`, `span`, `code`, `small`])
// A whole formatting tag (quoted attribute values may hold `<` and `>`), else any other `<`
// with the text up to its `>`
const STRAY_TAG_RE = /* @__PURE__ */ new RegExp(
  `(?<tag></?(?:${FORMAT_TAGS.join(`|`)})(?:[\\s/](?:[^"'<>]|"[^"]*"|'[^']*')*)?>)|<(?<inner>[^<>]*)(?<close>>?)`,
  `gi`,
)
// Label text with every tag that is no FORMAT_TAGS markup escaped, so `<uvw> family` and
// `a < b` read as written instead of parsing as unknown tags that a sanitizer drops, while
// Li<sub>2</sub>O still typesets. Labels hold text plus formatting; HTML documents don't.
export const escape_stray_tags = (label: string): string =>
  label.includes(`<`)
    ? label.replaceAll(
        STRAY_TAG_RE,
        (_match, tag?: string, inner?: string, close?: string) =>
          tag ?? `&lt;${inner}${close && `&gt;`}`,
      )
    : label
// html_to_text of a label: stray tags (see escape_stray_tags) read as text
export const label_to_text = (label: string): string =>
  html_to_text(escape_stray_tags(label))

// Escape text for HTML element content and quoted attribute values (also valid XML)
export const escape_html = (text: string): string =>
  text
    .replaceAll(`&`, `&amp;`)
    .replaceAll(`<`, `&lt;`)
    .replaceAll(`>`, `&gt;`)
    .replaceAll(`"`, `&quot;`)
    .replaceAll(`'`, `&#39;`)

export const slug_to_title = (slug: string): string =>
  slug
    .replaceAll(`-`, ` `)
    .replaceAll(/(?<![\p{L}\p{M}\p{N}_])\p{L}/gu, (letter) => letter.toUpperCase())

export const has_group = <T extends Option>(opt: T): opt is T & { group: string } =>
  is_object(opt) && typeof opt.group === `string`

// Label of an object option, or the primitive option stringified
export const get_label = (opt: Option) => {
  if (!is_object(opt)) return `${opt}`
  if (opt.label === undefined)
    throw new TypeError(
      `MultiSelect: option object must have a label key, got ${JSON.stringify(opt)}`,
    )
  return opt.label
}

// Unique option key: value ?? label for objects, the primitive itself otherwise
export const get_option_key = (opt: Option): unknown =>
  is_object(opt) ? (opt.value ?? get_label(opt)) : opt

const is_style_key = (name: string): boolean => name === `option` || name === `selected`
// CSS from an option's style (string or {option, selected}); non-empty result ends in `;`
export function get_style(
  option: Option,
  key: `selected` | `option` | null | undefined = null,
) {
  if (key !== null && !is_style_key(key))
    throw new TypeError(`MultiSelect: invalid key=${key} for get_style`)
  if (!is_object(option) || !option.style) return ``
  const { style } = option
  // partial style objects are fine; unknown keys are not
  if (typeof style !== `string` && Object.keys(style).some((name) => !is_style_key(name)))
    throw new TypeError(
      `MultiSelect: option style may only contain "option" and "selected" keys`,
    )
  const css_str = typeof style === `string` ? style : ((key && style[key]) ?? ``)
  const trimmed = css_str.trim()
  return trimmed && !trimmed.endsWith(`;`) ? `${css_str};` : css_str
}

// Coalesces subtree mutations (including ones `refresh` causes) into one refresh per
// microtask; callers do their own initial refresh. watch_text is needed because Svelte
// updates a reactive `{value}` via the text node's `nodeValue`, a characterData mutation
// that fires no childList record.
export function observe_subtree(
  root: Element,
  attribute_filter: string[],
  refresh: () => void,
  watch_text = false,
): () => void {
  let queued = false
  let disposed = false
  const observer = new MutationObserver(() => {
    if (queued || disposed) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!disposed) refresh()
    })
  })
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: attribute_filter,
    characterData: watch_text,
  })
  return () => {
    disposed = true
    observer.disconnect()
  }
}

// === Masonry ===
export const order_options = [
  `balanced`, // rebalances all items to shortest columns (items may jump)
  // new items go to the shortest column, placed items stay put; a growing column count
  // resets assignments so the new columns get used
  `balanced-stable`,
  `row-first`, // round-robin: 1->2->3->1->2->3...
  `column-sequential`, // first N items in col 1, next N in col 2
  `column-balanced`, // height-aware: fill col 1 to target height, then col 2, etc.
] as const
export type MasonryOrder = (typeof order_options)[number]

export const is_plain_object = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== `object` || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

// A boolean-or-object option merged over defaults, null when off
export const with_defaults = <Defaults extends object, Config extends object>(
  option: boolean | Config | undefined,
  defaults: Defaults,
): (Defaults & Partial<Config>) | null =>
  option ? { ...defaults, ...(typeof option === `object` ? option : {}) } : null

// Drop the oldest entry (Maps iterate in insertion order) once `cache` holds `limit`, so
// caches keyed by data stay bounded without a wholesale clear recomputing the working set
export const evict_oldest = (cache: Map<unknown, unknown>, limit = 4096): void => {
  if (cache.size < limit) return
  const [oldest] = cache.keys()
  cache.delete(oldest)
}

// Tokens for values a key can't spell out (Maps, class instances, functions): those compare by
// identity, where JSON wrote a Map as {} and a function not at all
const identity_tokens = new WeakMap<object, number>()
let next_identity_token = 0
export const identity_token = (value: object): number => {
  let token = identity_tokens.get(value)
  if (token === undefined) identity_tokens.set(value, (token = ++next_identity_token))
  return token
}

// A value's identity for caches, change checks and worker-request dedupe: plain objects (keys
// sorted, undefined entries dropped like unset ones) and arrays by content, primitives tagged
// with their type, so 1 and "1", 0 and -0, and Infinity, NaN and null all differ (JSON.stringify
// writes the last three alike, which merged an unlimited option with an unset one), and
// anything else by identity. reject_functions throws on functions (no worker can receive
// them); symbols always throw.
export function value_key(value: unknown, reject_functions = false): string {
  const seen = new WeakMap<object, number>()
  let next_reference = 0
  const encode = (item: unknown): unknown[] => {
    if (item === null || item === undefined) return [String(item)]
    if (
      typeof item === `number` ||
      typeof item === `string` ||
      typeof item === `boolean` ||
      typeof item === `bigint`
    )
      return [typeof item, Object.is(item, -0) ? `-0` : String(item)]
    if (typeof item === `symbol` || (reject_functions && typeof item === `function`))
      throw new TypeError(`cannot contain ${typeof item} values`)
    const reference = seen.get(item)
    if (reference !== undefined) return [`reference`, reference]
    seen.set(item, next_reference++)
    if (Array.isArray(item))
      return [
        `array`,
        Array.from({ length: item.length }, (_unused, idx) =>
          Object.hasOwn(item, idx) ? encode(item[idx]) : [`hole`],
        ),
      ]
    if (is_plain_object(item))
      return [
        `object`,
        Object.entries(item)
          .filter(([, entry]) => entry !== undefined)
          .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
          .map(([key, entry]) => [key, encode(entry)]),
      ]
    return [`identity`, Object.prototype.toString.call(item), identity_token(item)]
  }
  return JSON.stringify(encode(value))
}

// Deep copy of the arrays and plain objects in `value`, the only things Svelte proxies (typed
// arrays, maps and class instances are kept as they are). $state.snapshot does the same but
// passes every number through structuredClone, which tripled the copy of 100k-item data.
export const plain_copy = <Value>(value: Value): Value => {
  if (typeof value !== `object` || value === null) return value
  if (Array.isArray(value)) {
    const copy: unknown[] = Array(value.length)
    for (let idx = 0; idx < value.length; idx++) copy[idx] = plain_copy(value[idx])
    return copy as Value
  }
  if (!is_plain_object(value)) return value
  const copy: Record<string, unknown> = {}
  // Not Object.keys: it runs a proxy's getOwnPropertyDescriptor trap per key (~11% slower)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== `string`) continue
    const nested = plain_copy(Reflect.get(value, key))
    // assigning `__proto__` (an own key after JSON.parse) would set the copy's prototype
    if (key === `__proto__`)
      Object.defineProperty(copy, key, {
        value: nested,
        enumerable: true,
        writable: true,
        configurable: true,
      })
    else copy[key] = nested
  }
  return copy as Value
}

// 32-bit FNV-1a hash, for short stable ids and cache keys (not cryptographic)
export const hash_string = (text: string): number => {
  let hash = 0x811c9dc5
  for (let idx = 0; idx < text.length; idx++) {
    // oxlint-disable-next-line eslint-plugin-unicorn/prefer-code-point -- hashes UTF-16 code units
    hash ^= text.charCodeAt(idx)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

// Keeps returning the first of a run of value-equal arguments (by value_key), so a caller that
// rebuilds an equal options object on every read hands its consumers one identity
export function same_while_equal<T>(): (value: T) => T {
  let last: { key: string; value: T } | undefined
  return (value) => {
    const key = value_key(value)
    if (last?.key !== key) last = { key, value }
    return last.value
  }
}

// Memo of a computation per input object and options key: the latest result is kept with
// the object (a WeakMap, so it goes when the object does) and reused while `key` repeats, so
// a list analysed entry by entry recomputes only its new members. By identity: an object
// edited in place keeps its stale result, pass a new one. A rejected promise is not kept.
export function memo_by_identity<Result>(): (
  target: object,
  key: string,
  compute: () => Result,
) => Result {
  const cache = new WeakMap<object, { key: string; result: Result }>()
  return (target, key, compute) => {
    const cached = cache.get(target)
    if (cached?.key === key) return cached.result
    const result = compute()
    cache.set(target, { key, result })
    if (result instanceof Promise) {
      result.catch(() => {
        if (cache.get(target)?.result === result) cache.delete(target)
      })
    }
    return result
  }
}

// Starts `task` now and settles with it, or rejects as soon as `signal` aborts, releasing the
// caller even when the task ignores cancellation (it keeps running, its result is dropped)
export async function abortable<Value>(
  task: () => Value | Promise<Value>,
  signal: AbortSignal,
): Promise<Value> {
  if (signal.aborted) throw to_error(signal.reason) // same Error as a later abort
  const stopped = Promise.withResolvers<never>()
  const abort = () => stopped.reject(to_error(signal.reason))
  signal.addEventListener(`abort`, abort, { once: true })
  try {
    return await Promise.race([task(), stopped.promise]) // a sync throw rejects too
  } finally {
    signal.removeEventListener(`abort`, abort)
  }
}

// `operation`'s result, or an Error naming `message` once `timeout_ms` passes first
export async function with_timeout<Value>(
  operation: () => Promise<Value>,
  timeout_ms: number,
  message: string,
): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${message} timed out after ${timeout_ms}ms`)),
          timeout_ms,
        )
      }),
    ])
  } catch (error) {
    throw to_error(error)
  } finally {
    clearTimeout(timer)
  }
}

// Yield one event-loop turn via a message task: setTimeout(0) is clamped to 4 ms once timers
// nest, which in a long chunked loop leaves the main thread idle for much of its budget.
export const yield_turn = (): Promise<void> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.addEventListener(`message`, () => {
      port1.close() // closing one end closes the channel
      resolve()
    })
    port1.start() // addEventListener (unlike onmessage) does not start the port
    port2.postMessage(null)
  })
