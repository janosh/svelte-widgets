import { sync_url_params, type UrlLocation, type UrlParamEntry } from './url-params.ts'

type Navigation = { type: string; shallow?: boolean; to: { url: UrlLocation } | null }
// What a SvelteKit site passes in from `$app/navigation` and `$app/state`
type Router<Nav extends Navigation, State> = {
  afterNavigate: (callback: (navigation: Nav) => void) => void
  goto: (
    url: string,
    options: { shallow: true; replace: true; state: State },
  ) => Promise<unknown>
  page: { readonly state: State }
}

// Binds component state to query params through SvelteKit's router, so links, back/forward and
// late-mounted components all read the right query. Create once per site, and bind at least once in
// the root layout: a component mounting later reads only if a binding has seen a navigation.
//   export const bind_url_params = create_url_binder({ afterNavigate, goto, page })
export function create_url_binder<Nav extends Navigation, State>({
  afterNavigate,
  goto,
  page,
}: Router<Nav, State>) {
  // Shallow goto() awaits route resolution before writing history, so bindings syncing in
  // the same flush would each build on a `location` that earlier writes haven't reached yet
  // and drop each other's params. Build on the latest requested URL until it has landed
  // or a router navigation (which brings its own query) supersedes it.
  let pending_url: URL | null = null
  let last_navigation: Nav | undefined

  // Replaces the URL without a navigation
  const write_url = (next_url: string, state: State): void => {
    const requested_url = new URL(next_url, location.href)
    pending_url = requested_url
    void goto(next_url, { shallow: true, replace: true, state }).finally(() => {
      if (pending_url === requested_url) pending_url = null
    })
  }

  // Bind during component init. `read_params` sets the state from the query after each
  // navigation, `entries` lists the params to write back whenever that state changes.
  return (
    read_params: (params: URLSearchParams, navigation: Nav) => void,
    entries: () => readonly UrlParamEntry[],
  ): void => {
    // until the first navigation, the URL may hold a query that a write would overwrite
    let url_ready = $state(false)

    const read_url = (navigation: Nav, search = ``): void => {
      const params = new URLSearchParams(search)
      // components start with their defaults, which reading an empty query would only set again
      if (params.size || url_ready) read_params(params, navigation)
      url_ready = true
    }
    // Reads the navigation's own URL: on back/forward it includes shallow edits, which
    // page.url lacks, and other bindings' writes can't have changed it yet.
    afterNavigate((navigation) => {
      if (navigation.shallow && navigation.type === `goto`) return // write_url's own
      pending_url = null
      last_navigation = navigation
      read_url(navigation, navigation.to?.url.search)
    })

    // Kit doesn't replay afterNavigate for late-mounted components. They read at init, before
    // the first render. Read from an effect instead, the writes land mid-flush, which since
    // Svelte 5.58.1 can re-run a keyed each item's {@const} before its {#if} branch updates
    // (DataTable sort headers read `rank` of null).
    const navigation = last_navigation
    if (navigation) read_url(navigation, location.search)

    $effect(() => {
      // Kit replaces page.state on every navigation, also on back/forward over a hash link, which
      // skips afterNavigate. Reading it here writes state back that the new URL lacks.
      const { state } = page
      if (!url_ready) return
      sync_url_params(entries(), pending_url ?? location, (url) => write_url(url, state))
    })
  }
}
