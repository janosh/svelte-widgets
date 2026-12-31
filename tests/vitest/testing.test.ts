import {
  button_for,
  checkbox_for,
  doc_query,
  mock_kit,
  mock_observers,
} from '#lib/testing.svelte.ts'
import NodeUtility from 'happy-dom/lib/nodes/node/NodeUtility.js'
import { onDestroy } from 'svelte'
import { expect, test, vi } from 'vite-plus/test'
import SetupProbe from './SetupProbe.svelte'

// setup.ts has called patch_happy_dom()

test(`isFollowing gives the same order as happy-dom's document walk`, () => {
  type HappyDomNode = Parameters<typeof NodeUtility.following>[0]
  const walk_is_following = (node_a: HappyDomNode, node_b: HappyDomNode): boolean => {
    let current = node_a === node_b ? null : NodeUtility.following(node_b)
    while (current && current !== node_a) current = NodeUtility.following(current)
    return current !== null
  }
  // form and select elements are proxies
  document.body.innerHTML = `<!--c--><form><select><option>a</option><option>b</option></select>
    text<table><tr><td></td><td>x<a></a></td></tr></table></form><div><p></p>y</div>`
  const shadow_root = doc_query(`div`).attachShadow({ mode: `open` })
  shadow_root.innerHTML = `<i></i>z`
  const detached = document.createElement(`section`)
  detached.innerHTML = `<b></b><b><u></u></b>`
  const nodes_in = (root: Node): Node[] => [
    root,
    ...[...root.childNodes].flatMap(nodes_in),
  ]
  const nodes = [document, shadow_root, detached].flatMap(nodes_in)
  const pairs = nodes.flatMap((node_a) => nodes.map((node_b) => [node_a, node_b]))
  const results = pairs.map((pair) => {
    const [node_a, node_b] = pair as unknown as [HappyDomNode, HappyDomNode]
    return [
      NodeUtility.isFollowing(node_a, node_b),
      walk_is_following(node_a, node_b),
    ] as const
  })
  expect(results.map(([patched]) => patched)).toEqual(results.map(([, walked]) => walked))
  expect(new Set(results.map(([patched]) => patched)).size).toBe(2)
})

test(`popovers report their open state and toggle events`, () => {
  document.body.innerHTML = `<div popover></div>`
  const popover = doc_query(`div`)
  const states: unknown[] = []
  popover.addEventListener(`toggle`, (event) => states.push(event.newState))
  popover.showPopover()
  popover.showPopover() // already open
  expect(popover.matches(`:popover-open`)).toBe(true)
  popover.hidePopover()
  popover.hidePopover()
  expect(popover.matches(`:popover-open`)).toBe(false)
  expect(popover.matches(`div[popover]`)).toBe(true)
  expect(states).toEqual([`open`, `closed`])
})

test(`:checked follows every change of a select`, () => {
  document.body.innerHTML = `<select><option>a</option><option>b</option><option>c</option></select>`
  const select = doc_query<HTMLSelectElement>(`select`)
  for (const value of [`b`, `c`, `a`]) {
    select.value = value
    expect(select.querySelector<HTMLOptionElement>(`:checked`)?.value).toBe(value)
    expect(select.querySelectorAll(`:checked`)).toHaveLength(1)
  }
  expect(select.querySelectorAll(`option`)).toHaveLength(3)
})

test(`the base nodeName getter names every node`, () => {
  const node_name = Object.getOwnPropertyDescriptor(Node.prototype, `nodeName`)?.get
  expect(node_name?.call(document.createElement(`sub`))).toBe(`SUB`)
  expect(node_name?.call(document.createTextNode(`x`))).toBe(`#text`)
})

test(`mock_observers reports targets as on screen, and sizes only after observe() returns`, async () => {
  for (const name of [`IntersectionObserver`, `ResizeObserver`] as const)
    vi.stubGlobal(name, globalThis[name]) // restored after this file
  mock_observers()
  vi.spyOn(HTMLElement.prototype, `clientWidth`, `get`).mockReturnValue(320)
  const [on_intersect, on_resize] = [vi.fn(), vi.fn()]
  new IntersectionObserver(on_intersect).observe(document.body)
  expect(on_intersect.mock.lastCall?.[0]).toMatchObject([{ isIntersecting: true }])
  new ResizeObserver(on_resize).observe(document.body)
  expect(on_resize).not.toHaveBeenCalled()
  await Promise.resolve()
  expect(on_resize.mock.lastCall?.[0]).toMatchObject([{ contentRect: { width: 320 } }])
})

test(`mock_kit replays navigations to mounted components only`, async () => {
  const kit = mock_kit(vi.fn)
  kit.reset()
  const seen: string[] = []
  const destroyed = vi.fn()
  const mount_page = (name: string) => {
    const setup = () => {
      kit.navigation.afterNavigate((navigation) => {
        const { type, to } = navigation as { type: string; to: { url: URL } }
        seen.push(`${name} ${type} ${to.url.pathname}`)
      })
      onDestroy(destroyed)
    }
    kit.mount(SetupProbe, { target: document.body, props: { setup } })
  }
  mount_page(`first`)
  mount_page(`second`)
  await Promise.resolve()
  expect(seen).toEqual([`first enter /`, `second enter /`])

  await kit.navigate(`/docs?tab=2#api`)
  expect(seen.slice(2)).toEqual([`first link /docs`, `second link /docs`])
  expect(kit.state.page.url.search).toBe(`?tab=2`)
  expect(location.hash).toBe(`#api`)

  await kit.navigation.goto(`/docs?tab=3`, { shallow: true })
  await kit.navigation.goto(`/elsewhere`)
  expect(location.search).toBe(`?tab=3`)
  expect(kit.state.page.url.search).toBe(`?tab=2`) // Kit leaves page.url alone, too
  expect(vi.mocked(kit.navigation.goto)).toHaveBeenCalledTimes(2)

  await kit.unmount_all()
  expect(destroyed).toHaveBeenCalledTimes(2)
  await kit.navigate(`/after`)
  expect(seen).toHaveLength(4)
  document.body.innerHTML = `<p></p>`
  kit.state.page.data = { title: `x` }
  kit.reset()
  expect(location.pathname + location.search).toBe(`/`)
  expect(kit.state.page.data).toEqual({})
  expect(document.body.innerHTML).toBe(``)
})

test(`DOM queries find elements by text and throw when there is none`, () => {
  document.body.innerHTML = `<button>Save all</button><button> Save </button>
    <label>Log <input type="checkbox"></label><label>Name <input></label>`
  expect(button_for(`Save`)).toBe(document.querySelectorAll(`button`)[1])
  expect(checkbox_for(`Log`).type).toBe(`checkbox`)
  expect(doc_query(`input`, doc_query(`label:last-of-type`))).toBe(
    document.querySelectorAll(`input`)[1],
  )
  expect(() => button_for(`Load`)).toThrow(`No button found with text Load`)
  expect(() => checkbox_for(`Name`)).toThrow(`No checkbox found for label Name`)
  expect(() => doc_query(`i`)).toThrow(`No element found for selector: i`)
})
