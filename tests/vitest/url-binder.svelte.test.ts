import { create_url_binder } from '#lib/browser/index.ts'
import { flushSync } from 'svelte'
import { expect, onTestFinished, test, vi } from 'vite-plus/test'

type Navigation = { type: string; shallow?: boolean; to: { url: URL } }

// a router whose navigations tests fire by hand; goto lands after a microtask, like Kit's
function make_router() {
  const callbacks: ((navigation: Navigation) => void)[] = []
  const page = new (class {
    state = $state.raw({ kept: 1 })
  })()
  const goto = vi.fn(async (url: string, _options: object) => {
    await Promise.resolve()
    history.replaceState(null, ``, url)
  })
  const bind_url_params = create_url_binder({
    afterNavigate: (callback: (navigation: Navigation) => void) =>
      void callbacks.push(callback),
    goto,
    page,
  })
  const bind = (...args: Parameters<typeof bind_url_params>) =>
    onTestFinished($effect.root(() => bind_url_params(...args)))
  const navigate = (url: string, type = `link`, shallow = false) => {
    history.replaceState(null, ``, url)
    page.state = { kept: 1 } // a new object, like Kit's
    const to = { url: new URL(location.href) }
    for (const callback of callbacks) callback({ type, shallow, to })
    flushSync()
  }
  return { bind, goto, navigate }
}

test(`bindings writing in one flush keep each other's params and the page state`, async () => {
  const { bind, goto, navigate } = make_router()
  const state = $state({ weights: ``, train: `` })
  for (const key of [`weights`, `train`] as const)
    bind(
      () => {},
      () => [[key, state[key]]],
    )
  navigate(`/?keep=1#top`)
  Object.assign(state, { weights: `0.5,0.5`, train: `new` })
  flushSync()
  await vi.waitFor(() =>
    expect(location.search).toBe(`?keep=1&weights=0.5,0.5&train=new`),
  )
  expect(goto).toHaveBeenLastCalledWith(`/?keep=1&weights=0.5,0.5&train=new#top`, {
    shallow: true,
    replace: true,
    state: { kept: 1 },
  })
})

test(`a binding waits for the first navigation, then follows its state and the router`, async () => {
  const { bind, goto, navigate } = make_router()
  let sort = $state(`name`)
  const read = vi.fn((params: URLSearchParams) => (sort = params.get(`sort`) ?? `name`))
  bind(read, () => [[`sort`, sort, `name`]])
  flushSync()
  sort = `date`
  flushSync()
  expect(goto).not.toHaveBeenCalled() // the URL may still hold a query to read

  sort = `name`
  navigate(`/`, `enter`)
  expect(read).not.toHaveBeenCalled() // an empty query would only set the defaults again
  navigate(`/?sort=size`)
  expect(sort).toBe(`size`)
  sort = `date`
  flushSync()
  await vi.waitFor(() => expect(location.search).toBe(`?sort=date`))

  navigate(`/?sort=own`, `goto`, true) // shallow writes are not navigations to read
  expect(sort).toBe(`date`)
  navigate(`/?sort=size`, `popstate`, true) // but going back to one is
  expect(sort).toBe(`size`)
  navigate(`/`) // later empty queries do reset the state
  expect(sort).toBe(`name`)
})

test(`late mounts read the browser's query at init, later navigations their own`, () => {
  const { bind, navigate } = make_router()
  bind(
    // writes its own query before the next binding reads
    () => history.replaceState(null, ``, `/?columns=other`),
    () => [],
  )
  navigate(`/`)
  history.replaceState(null, ``, `/?columns=edited`) // a shallow edit, unknown to the router
  const reads: (string | null)[] = []
  bind(
    (params) => reads.push(params.get(`columns`)),
    () => [],
  )
  expect(reads).toEqual([`edited`]) // before any effect ran
  navigate(`/?columns=restored`, `popstate`)
  expect(reads).toEqual([`edited`, `restored`])
})

test(`state a navigation leaves alone is written to its URL, on top of outside edits`, async () => {
  const { bind, navigate } = make_router()
  let weights = $state(``)
  bind(
    (params) => (weights = params.get(`weights`) ?? weights), // in-app links keep the state
    () => [[`weights`, weights]],
  )
  navigate(`/?weights=1,0`, `enter`)
  navigate(`/models`)
  await vi.waitFor(() => expect(location.search).toBe(`?weights=1,0`))
  await Promise.resolve()
  history.replaceState(null, ``, `/models?weights=1,0&other=1`) // once the write has landed
  weights = `0,1`
  flushSync()
  await vi.waitFor(() => expect(location.search).toBe(`?weights=0,1&other=1`))

  weights = `1,1`
  flushSync()
  navigate(`/data`) // supersedes the write still on its way
  await vi.waitFor(() =>
    expect(location.pathname + location.search).toBe(`/data?weights=1,1`),
  )
})
