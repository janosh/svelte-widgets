import { url_state } from '#lib/browser/index.ts'
import { flushSync } from 'svelte'
import { expect, expectTypeOf, test, vi } from 'vite-plus/test'

test(`url_state takes the URL's params on mount and writes changes back after a pause`, () => {
  vi.useFakeTimers()
  const query = `file=old.cif&view=slice&keep=1&flag=maybe&level=2&atom=3&pick=9`
  let current = new URL(`https://example.test/demo?${query}#top`)
  const write = vi.fn((next: string) => void (current = new URL(next, current)))
  type View = `volume` | `slice`
  type Ui = { file: string; view: View; depth: number; flag: boolean; level: number }
  const ui: Ui = $state({
    file: `new.cif`,
    view: `volume`,
    depth: 3,
    flag: true,
    level: 0.5,
  })
  let [ids, atom_idx] = $state([[`mp-1`], 0])
  const set_pick = vi.fn()
  const options = { url: () => current, write }
  const dispose = $effect.root(() => {
    url_state(
      ui,
      {
        file: { 'new.cif': 1 },
        view: new Set([`volume`, `slice`]),
        depth: [1, 5, 1],
        level: [0, 1],
      },
      options,
    )
    // values kept elsewhere
    url_state(
      {
        ids: { get: () => ids.join(`,`), set: (text) => (ids = text.split(`,`)) },
        atom: {
          get: () => atom_idx + 1,
          set: (num) => {
            expectTypeOf(num).toEqualTypeOf<number>()
            atom_idx = num - 1
          },
        },
        pick: { get: () => 1, set: set_pick },
      },
      { atom: [1, Infinity, 1], pick: [1, 5, 1] },
      options,
    )
  })
  const settle = (elapsed_ms: number) => {
    flushSync()
    vi.advanceTimersByTime(elapsed_ms)
  }
  settle(0)
  // old.cif is no option, maybe no flag and 2 out of range: those keep their defaults
  expect($state.snapshot(ui)).toEqual({
    file: `new.cif`,
    view: `slice`,
    depth: 3,
    flag: true,
    level: 0.5,
  })
  expect(atom_idx).toBe(2)
  expect(set_pick).not.toHaveBeenCalled() // 9 is out of range: a setter never sees it
  expect(write).not.toHaveBeenCalled()
  // and their params go, the page's other params and hash staying
  settle(300)
  expect(write).toHaveBeenLastCalledWith(`/demo?view=slice&keep=1&atom=3#top`)
  // a slider drag: one write, a pause after its last step
  write.mockClear()
  ui.depth = 4
  settle(200)
  ui.depth = 5
  settle(299)
  expect(write).not.toHaveBeenCalled()
  settle(1)
  expect(write).toHaveBeenCalledExactlyOnceWith(
    `/demo?view=slice&keep=1&atom=3&depth=5#top`,
  )
  // back at its initial value a param is left off, a flag is 0 or 1, a list keeps its commas
  Object.assign(ui, { depth: 3, view: `volume`, flag: false })
  ids = [`mp-1`, `mp-2`]
  atom_idx = 0
  settle(300)
  expect(write).toHaveBeenLastCalledWith(`/demo?keep=1&flag=0&ids=mp-1,mp-2#top`)
  // a change undone within the pause writes nothing, nor does one cut short by the teardown
  write.mockClear()
  ui.depth = 4
  settle(100)
  ui.depth = 3
  settle(300)
  ui.depth = 4
  settle(200)
  flushSync(dispose)
  settle(300)
  expect(write).not.toHaveBeenCalled()
  vi.useRealTimers()
})
