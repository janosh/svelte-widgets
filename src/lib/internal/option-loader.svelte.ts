import { tick, untrack } from 'svelte'
import type { LoadOptions, LoadOptionsConfig, Option, OptionListProps } from '../types.ts'
import { make_change_detector, to_error } from '../utils.ts'

export type LoaderInputs<T extends Option> = {
  load_options: () => LoadOptions<T> | undefined
  query: () => string
  open: () => boolean
  search_text: () => string
  matching: () => T[]
  on_search: () => OptionListProps<T>[`on_search`]
}

// Owns cancellation, pagination, retry and query scheduling for option-based controls.
export function create_option_loader<T extends Option>(
  get: LoaderInputs<T>,
  element: () => HTMLElement | undefined,
) {
  // Notify only after a search change, using the latest matches/callback when the timer
  // fires. Untracked so swapping the callback can't replay an unchanged search.
  const search_changed = make_change_detector()
  $effect(() => {
    const search_text = get.search_text()
    if (!search_changed(search_text) || !untrack(get.on_search)) return undefined
    const timer = setTimeout(
      () => get.on_search()?.({ search_text, matching_options: get.matching() }),
      150,
    )
    return () => clearTimeout(timer)
  })
  const config = $derived.by(() => {
    const load_options = get.load_options()
    if (!load_options) return null
    const load_config: LoadOptionsConfig<T> =
      typeof load_options === `function` ? { fetch: load_options } : load_options
    const { fetch, debounce_ms = 300, batch_size = 50, on_open = true } = load_config
    return { fetch, debounce_ms, batch_size, on_open }
  })

  const loader = $state({
    options: [] as T[],
    has_more: true,
    loading: false,
    debouncing: false,
    error: null as Error | null,
    get config() {
      return config
    },
    get pending() {
      return loader.loading || loader.debouncing
    },
    load,
    on_scroll,
  })
  // undefined before the first dispatch this open, null once a query invalidates its batch
  let last_search: string | null | undefined
  // the latest load; a newer one or a cancel replaces it, which marks it stale
  let live_request: AbortController | null = null
  let previous_fetch: LoadOptionsConfig<T>[`fetch`] | undefined
  let auto_fill_count = 0
  const MAX_AUTO_FILL_ROUNDS = 20

  // only in flight: a consumer may still be using the signal of a settled request
  const abort_load = () => {
    if (untrack(() => loader.loading)) live_request?.abort()
  }
  function cancel_in_flight_load() {
    abort_load()
    live_request = null
    loader.loading = false
  }
  function reset_loaded_batch() {
    cancel_in_flight_load()
    loader.options = []
    loader.has_more = true
    loader.error = null
  }

  // captures `search` at call time. reset=true bypasses the loading mutex so a new search
  // can start mid-flight, aborting the old fetch and discarding its result.
  async function load(reset: boolean) {
    if (
      !config ||
      // paginating from nothing repeats the first page and hands out offset 0, which the
      // documented cursor pattern reads as "reset"
      (!reset &&
        (loader.loading || (!loader.has_more && !loader.error) || !loader.options.length))
    )
      return
    if (reset) {
      auto_fill_count = 0
      abort_load()
    }
    const search = get.query()
    const offset = reset ? 0 : loader.options.length
    const request = new AbortController()
    const is_live = () => live_request === request
    live_request = request
    last_search = search
    loader.debouncing = false
    loader.loading = true
    loader.error = null
    // whether this batch moved the next offset; one that didn't would only repeat itself
    let advanced = false
    try {
      const result = await config.fetch({
        search,
        offset,
        limit: config.batch_size,
        signal: request.signal,
      })
      if (!is_live()) return
      loader.options =
        reset || result.replace ? result.options : [...loader.options, ...result.options]
      // an empty page still reporting has_more leaves the offset where it was; a shorter
      // replace snapshot moves it back, which is progress
      advanced = loader.options.length !== offset
      loader.has_more = result.has_more && (reset || advanced)
      loader.error = result.error ?? null
    } catch (error) {
      // a consumer forwarding `signal` rejects with a self-inflicted AbortError on cancel,
      // but one ignoring `signal` still reports real failures — so swallow aborts only
      if (request.signal.aborted && (error as Error)?.name === `AbortError`) return
      console.error(`OptionList: load_options error:`, error)
      // a superseded request must not clobber the live request's state
      if (is_live()) loader.error = to_error(error)
    } finally {
      if (is_live()) loader.loading = false
    }
    // auto-fill: a batch that doesn't overflow the dropdown yields no scrollbar, so onscroll
    // can never fire — keep loading until scrollable or done. A batch that didn't move the
    // offset stops it, since the next request would be identical (and an empty first batch
    // keeps offset=0 meaning "reset").
    if (advanced && is_live()) await fill()
  }

  async function fill() {
    const request = live_request
    const can_fill =
      !loader.error && loader.has_more && auto_fill_count < MAX_AUTO_FILL_ROUNDS
    if (!can_fill || !get.open() || !element()) return
    await tick()
    const list = live_request === request && get.open() ? element() : undefined
    if (!list || list.clientHeight <= 0 || list.scrollHeight > list.clientHeight) return
    auto_fill_count++
    void load(false)
  }

  // picked options leave the list, which can take its scrollbar away with pages left to load
  let last = { options: loader.options, n_matching: 0 }
  $effect(() => {
    const { options, n_matching } = last
    last = { options: loader.options, n_matching: get.matching().length }
    // a batch that shortens the list is no pick and counts towards MAX_AUTO_FILL_ROUNDS
    if (!config || last.options !== options || last.n_matching >= n_matching) return
    auto_fill_count = 0
    void untrack(fill)
  })

  // Single effect handles initial load + search changes.
  $effect(() => {
    const open = config && get.open()
    if (!open || config.fetch !== previous_fetch) {
      reset_loaded_batch()
      last_search = undefined
      previous_fetch = config?.fetch
    }
    if (!open) return undefined

    const search = get.query()
    const is_first_load = last_search === undefined
    if (is_first_load && config.on_open) {
      void load(true)
      return undefined
    }
    if (search === last_search || (is_first_load && !search)) return undefined
    // Invalidate once per dispatched batch, even across a burst of keystrokes.
    if (last_search != null) {
      reset_loaded_batch()
      last_search = null
    }
    loader.debouncing = true
    const debounce_timer = setTimeout(() => void load(true), config.debounce_ms)
    return () => {
      clearTimeout(debounce_timer)
      loader.debouncing = false
    }
  })
  // abort on unmount so callers forwarding `signal` can bail
  $effect(() => () => cancel_in_flight_load())

  function on_scroll(list: HTMLElement) {
    if (!config || loader.loading || loader.error || !loader.has_more) return
    const { scrollTop, scrollHeight, clientHeight } = list
    auto_fill_count = 0
    if (scrollHeight - scrollTop - clientHeight <= 100) void load(false)
  }
  return loader
}
