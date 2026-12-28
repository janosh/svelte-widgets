import { untrack } from 'svelte'
import { param_text, sync_url_params, value_from_text } from './url-params.ts'
import type { UrlLocation, UrlRange, UrlValid, UrlValue } from './url-params.ts'

// A param that is no plain field: read and written through `get` and `set`
export type UrlAccessor<Value extends UrlValue = UrlValue> = {
  get: () => Value
  set: (value: Value) => void
}
export type UrlStateOptions = {
  // The current URL and how to replace it, for a router that keeps its own copy of either
  url?: () => UrlLocation
  write?: (url: string) => void
  delay_ms?: number
}
// What a link may set each key to: a string to one of a set or a record's keys, a number to
// `[min, max]`, with a `step` to one of its steps from min
export type UrlLimits<Values> = {
  [Key in keyof Values]?: Values[Key] extends number
    ? UrlRange
    : Values[Key] extends string
      ? ReadonlySet<Values[Key]> | Readonly<Partial<Record<Values[Key], unknown>>>
      : never
}

// Mirrors page state to the URL's query, for a link that reopens the page as it is. Every key
// of `state` is the param of its name. `state` is a $state record of booleans, numbers and
// strings, or a record of `{ get, set }` pairs for values kept elsewhere. Each key takes the
// URL's value once mounted and writes its own back as it changes. Text that is no value of
// the key's type, or not one `valid` allows, leaves it as it is. A param at its initial value
// is left off, so the default view keeps a clean URL. Writes wait for `delay_ms` without a
// change: a dragged slider would otherwise replace the URL on every step. Call during
// component initialization.
export function url_state<Values extends Record<string, UrlValue>>(
  state: Values | { [Key in keyof Values]: UrlAccessor<Values[Key]> },
  valid?: UrlLimits<NoInfer<Values>>,
  options?: UrlStateOptions,
): void
export function url_state(
  state: Record<string, UrlValue | UrlAccessor>,
  valid: Record<string, UrlValid | undefined> = {},
  {
    url = () => location,
    write = (next) => history.replaceState(history.state, ``, next),
    delay_ms = 300,
  }: UrlStateOptions = {},
): void {
  const keys = Object.keys(state)
  const value_of = (key: string): UrlValue => {
    const field = state[key]
    if (field === undefined) throw new Error(`url_state: state has no value for ${key}`)
    return typeof field === `object` ? field.get() : field
  }
  const text_of = (key: string): string => param_text(value_of(key))
  const initial = untrack(() => keys.map((key) => [key, text_of(key)] as const))

  $effect(() =>
    untrack(() => {
      const params = new URLSearchParams(url().search)
      for (const key of keys) {
        const [text, field] = [params.get(key), state[key]]
        const value =
          text === null ? undefined : value_from_text(text, value_of(key), valid[key])
        if (value === undefined) continue
        if (typeof field === `object`) field.set(value)
        else state[key] = value
      }
    }),
  )
  $effect(() => {
    const entries = initial.map(([key, text]) => [key, text_of(key), text] as const)
    const timer = setTimeout(() => sync_url_params(entries, url(), write), delay_ms)
    return () => clearTimeout(timer)
  })
}
