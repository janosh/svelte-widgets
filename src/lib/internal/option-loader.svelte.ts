import { tick, untrack } from 'svelte'
import type { LoadOptions, LoadOptionsConfig, Option, OptionListProps } from '../types'
import { make_change_detector, to_error } from '../utils'

// Owns cancellation, pagination, retry and query scheduling for option-based controls.
export function create_option_loader<T extends Option>(get: {
  config: () => LoadOptions<T> | undefined
  query: () => string
  open: () => boolean
  element: () => HTMLElement | undefined
  search_text: () => string
  matching_options: () => T[]
  on_search: () => OptionListProps<T>[`on_search`]
}) {
  // Notify only after a search change, using the latest matches/callback when the timer
  // fires. Untracked so swapping the callback can't replay an unchanged search.
  const search_changed = make_change_detector()
  $effect(() => {
    const search_text = get.search_text()
    if (!search_changed(search_text) || !untrack(get.on_search)) return undefined
    const timer = setTimeout(
      () => get.on_search()?.({ search_text, matching_options: get.matching_options() }),
      150,
    )
    return () => clearTimeout(timer)
  })
  // normalizes the function-or-config-object prop into one shape
  const load_options_config = $derived.by(() => {
    const load_options = get.config()
    if (!load_options) return null
    const load_config: LoadOptionsConfig<T> =
      typeof load_options === `function` ? { fetch: load_options } : load_options
    return {
      fetch: load_config.fetch,
      debounce_ms: load_config.debounce_ms ?? 300,
      batch_size: load_config.batch_size ?? 50,
      should_fetch_on_open: load_config.on_open ?? true,
    }
  })

  const loader = $state({
    options: [] as T[],
    has_more: true,
    loading: false,
    debouncing: false,
    error: null as Error | null,
    get config() {
      return load_options_config
    },
    // A → B → A still has to reload A after B cleared its results.
    get pending() {
      return loader.loading || loader.debouncing
    },
    load: load_dynamic_options,
    on_scroll: handle_options_scroll,
  })
  // undefined before the first dispatch this open, null once a query invalidates its batch
  let last_search: string | null | undefined
  let load_request_id = 0 // monotonic counter to invalidate stale in-flight fetches
  let load_abort_controller: AbortController | null = null
  let previous_load_options_fetch: LoadOptionsConfig<T>[`fetch`] | null = null
  let auto_fill_count = 0
  const MAX_AUTO_FILL_ROUNDS = 20

  function cancel_in_flight_load() {
    load_request_id++
    load_abort_controller?.abort()
    loader.loading = false
  }
  function reset_loaded_batch() {
    cancel_in_flight_load()
    loader.options = []
    loader.has_more = true
    loader.error = null
  }

  // captures `search` at call time. reset=true bypasses the loading mutex so a new search
  // can start mid-flight; request_id discards the stale result and the old fetch is aborted.
  async function load_dynamic_options(reset: boolean) {
    if (
      !load_options_config ||
      // paginating from nothing repeats the first page and hands out offset 0, which the
      // documented cursor pattern reads as "reset"
      (!reset &&
        (loader.loading || (!loader.has_more && !loader.error) || !loader.options.length))
    )
      return
    if (reset) {
      auto_fill_count = 0
      load_abort_controller?.abort()
    }
    const search = get.query()
    const offset = reset ? 0 : loader.options.length
    const request_id = ++load_request_id
    const abort_controller = new AbortController()
    load_abort_controller = abort_controller
    last_search = search
    loader.debouncing = false
    loader.loading = true
    loader.error = null
    // whether this batch moved the next offset; one that didn't would only repeat itself
    let advanced = false
    try {
      const result = await load_options_config.fetch({
        search,
        offset,
        limit: load_options_config.batch_size,
        signal: abort_controller.signal,
      })
      if (request_id !== load_request_id) return // stale request, discard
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
      if (abort_controller.signal.aborted && (error as Error)?.name === `AbortError`) {
        return
      }
      console.error(`OptionList: load_options error:`, error)
      // a superseded request must not clobber the live request's state
      if (request_id === load_request_id) {
        loader.error = to_error(error)
      }
    } finally {
      // only the active request may clear loading; a newer reset may have started meanwhile
      if (request_id === load_request_id) {
        loader.loading = false
        if (load_abort_controller === abort_controller) load_abort_controller = null
      }
    }
    // auto-fill: a batch that doesn't overflow the dropdown yields no scrollbar, so onscroll
    // can never fire — keep loading until scrollable or done. A batch that didn't move the
    // offset stops it, since the next request would be identical (and an empty first batch
    // keeps offset=0 meaning "reset").
    const live_list = () =>
      request_id === load_request_id && get.open() ? get.element() : undefined
    if (
      !advanced ||
      loader.error ||
      !loader.has_more ||
      auto_fill_count >= MAX_AUTO_FILL_ROUNDS ||
      !live_list()
    )
      return
    await tick()
    const list = live_list()
    if (!list || list.clientHeight <= 0 || list.scrollHeight > list.clientHeight) return
    auto_fill_count++
    void load_dynamic_options(false)
  }

  // Single effect handles initial load + search changes.
  $effect(() => {
    const config = load_options_config
    if (!config) {
      reset_loaded_batch()
      previous_load_options_fetch = null
      return undefined
    }
    const fetch_changed = config.fetch !== previous_load_options_fetch
    previous_load_options_fetch = config.fetch
    // Reset when closed or when the loader changes under the current query.
    const open = get.open()
    if (!open || fetch_changed) {
      reset_loaded_batch()
      last_search = undefined
    }
    if (!open) return undefined

    const search = get.query()
    const is_first_load = last_search === undefined
    if (is_first_load && config.should_fetch_on_open) {
      void load_dynamic_options(true)
      return undefined
    }
    if (search === last_search || (is_first_load && !search)) return undefined
    // Invalidate once per dispatched batch, even across a burst of keystrokes.
    if (last_search != null) {
      reset_loaded_batch()
      last_search = null
    }
    loader.debouncing = true
    const debounce_timer = setTimeout(
      () => void load_dynamic_options(true),
      config.debounce_ms,
    )
    return () => {
      clearTimeout(debounce_timer)
      loader.debouncing = false
    }
  })
  // abort on unmount so callers forwarding `signal` can bail
  $effect(() => () => cancel_in_flight_load())

  function handle_options_scroll(event: Event) {
    if (!(event.target instanceof HTMLElement)) return
    const { scrollTop, scrollHeight, clientHeight } = event.target
    if (!load_options_config || loader.loading || loader.error || !loader.has_more) return
    auto_fill_count = 0
    if (scrollHeight - scrollTop - clientHeight <= 100) void load_dynamic_options(false)
  }
  return loader
}
