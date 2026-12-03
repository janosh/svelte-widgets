import PaneDivider from '#lib/SplitPane.svelte'
import { flushSync } from 'svelte'
import { expect, test, vi } from 'vite-plus/test'
import {
  create_element,
  pointer_event,
  press_key,
  render,
  resize_observers,
  stub_resize_observer,
} from './index'

type PixelClamps = {
  min_px?: number
  max_px?: number
  second_min_px?: number
  first_px?: number
}
type DividerOptions = {
  orientation?: `horizontal` | `vertical`
  direction?: `ltr` | `rtl`
  ratio?: number
  clamps?: PixelClamps
  width?: number | (() => number) // a getter simulates container resizes
}
// the container is `width` x 200 px at (100, 50). `clamps` is copied by descriptor so a
// bindable `first_px` accessor pair (see bound_first_px) survives
const mount_divider = ({
  orientation = `horizontal`,
  direction = `ltr`,
  ratio,
  clamps = {},
  width = 400,
}: DividerOptions = {}) => {
  const parent = create_element(`div`, { direction })
  parent.dir = direction
  parent.getBoundingClientRect = () =>
    DOMRect.fromRect({
      x: 100,
      y: 50,
      width: typeof width === `function` ? width() : width,
      height: 200,
    })
  const props = Object.defineProperties(
    { orientation, ratio },
    Object.getOwnPropertyDescriptors(clamps),
  )
  stub_resize_observer()
  const unmount_divider = render(PaneDivider, props, parent)
  const divider = parent.querySelector<HTMLElement>(`[role="separator"]`)
  if (!divider) throw new Error(`Missing separator`)
  // one pointer (id 1) unless a test passes its own pointerId
  const pointer = (type: string, init: PointerEventInit = {}) =>
    divider.dispatchEvent(pointer_event(type, 0, 0, { pointerId: 1, ...init }))
  const aria = () => ({
    min: divider.getAttribute(`aria-valuemin`),
    max: divider.getAttribute(`aria-valuemax`),
    now: divider.getAttribute(`aria-valuenow`),
  })
  const size = () => parent.style.getPropertyValue(`--split-pane-size`)
  return { divider, parent, pointer, aria, size, unmount_divider }
}
// A bound first_px readable through a plain accessor (Svelte writes bindable props through the
// prop descriptor's setter)
const bound_first_px = (initial: number, clamps: Omit<PixelClamps, `first_px`>) => {
  let value = initial
  return {
    ...clamps,
    get first_px() {
      return value
    },
    set first_px(next: number) {
      value = next
    },
  }
}

test.each([
  [`horizontal`, `ltr`, { clientX: 400 }, `vertical`],
  [`horizontal`, `rtl`, { clientX: 200 }, `vertical`],
  [`vertical`, `ltr`, { clientY: 200 }, `horizontal`],
] as const)(
  `%s %s divider resizes during pointer movement`,
  (orientation, direction, position, aria_orientation) => {
    const { divider, parent, pointer, aria, size } = mount_divider({
      orientation,
      direction,
    })
    expect(divider.getAttribute(`aria-orientation`)).toBe(aria_orientation)
    // no pixel clamps: the announced range is the bare ratio range
    expect(aria()).toEqual({ min: `15`, max: `85`, now: `50` })
    const remove_spy = vi.spyOn(parent.style, `removeProperty`)
    pointer(`pointerdown`)
    pointer(`pointermove`, position)

    // The split changes before pointerup, rather than snapping on release.
    expect(size()).toBe(`75%`)
    flushSync()
    // a drag step re-sets the size, never removing it from the parent in between
    expect(remove_spy).not.toHaveBeenCalled()
    pointer(`pointerup`)
    pointer(`pointermove`)
    expect(size()).toBe(`75%`)
  },
)

test.each([
  [`horizontal LTR`, `horizontal`, `ltr`, `ArrowRight`, undefined, 10, 85],
  [`horizontal RTL`, `horizontal`, `rtl`, `ArrowLeft`, undefined, 10, 85],
  [`vertical`, `vertical`, `ltr`, `ArrowDown`, undefined, 10, 85],
  [`non-finite start`, `horizontal`, `ltr`, `ArrowRight`, Number.NaN, 1, 55],
] as const)(
  `%s keyboard resizing clamps`,
  (_name, orientation, direction, key, ratio, repeats, expected) => {
    const { divider, aria, size } = mount_divider({ orientation, direction, ratio })
    for (let repeat = 0; repeat < repeats; repeat++) press_key(divider, key)
    flushSync()
    expect(size().endsWith(`%`)).toBe(true)
    expect(Number(size().slice(0, -1))).toBeCloseTo(expected, 12)
    expect(aria().now).toBe(`${expected}`)
  },
)

test(`an active drag ignores other pointers and ends on lost capture`, () => {
  const { pointer, size } = mount_divider()
  pointer(`pointerdown`)
  pointer(`pointerdown`, { pointerId: 2 })
  pointer(`pointermove`, { clientX: 400, pointerId: 2 })
  expect(size()).toBe(`50%`)

  pointer(`pointermove`, { clientX: 400 })
  expect(size()).toBe(`75%`)
  pointer(`lostpointercapture`)
  pointer(`pointermove`, { clientX: 200 })
  expect(size()).toBe(`75%`)

  pointer(`pointerdown`, { button: 1, pointerId: 3 })
  pointer(`pointermove`, { clientX: 200, pointerId: 3 })
  expect(size()).toBe(`75%`)
})

// Pixel clamps tighten the [15%, 85%] ratio clamps using the container's measured size (400
// px wide, 200 px tall here); an over-constrained container settles at the first pane's floor,
// and a floor wider than the container caps at 100% rather than pushing the divider outside.
// Rows: clamps, orientation, then (pointer coordinate along the axis, expected split %) pairs;
// the aria range announces the same tightened bounds (in %), not the bare 15/85
test.each([
  [{ min_px: 120 }, `horizontal`, 120, 30, 480, 85],
  [{ min_px: 500, second_min_px: 50 }, `horizontal`, 120, 100, 480, 100],
  [{ max_px: 100 }, `horizontal`, 480, 25, 120, 15],
  [{ second_min_px: 300 }, `horizontal`, 480, 25, 120, 15],
  [{ min_px: 80 }, `vertical`, 60, 40, 240, 85],
  [{ min_px: 200, second_min_px: 300 }, `horizontal`, 120, 50, 480, 50],
] as const)(
  `%j clamps %s pointer drags in pixels`,
  (clamps, orientation, low, low_pct, high, high_pct) => {
    const { pointer, aria, size } = mount_divider({ orientation, ratio: 0.5, clamps })
    const { min, max } = aria()
    expect([min, max].map(Number)).toEqual([low_pct, high_pct].toSorted((a, b) => a - b))
    const axis = orientation === `horizontal` ? `clientX` : `clientY`
    pointer(`pointerdown`)
    for (const [coord, pct] of [
      [low, low_pct],
      [high, high_pct],
    ]) {
      pointer(`pointermove`, { [axis]: coord })
      expect(size()).toBe(`${pct}%`)
    }
  },
)

test(`an initial ratio outside the pixel clamps is shown clamped`, () => {
  const { aria, size } = mount_divider({ ratio: 0.2, clamps: { min_px: 160 } })
  expect([size(), aria().now]).toEqual([`40%`, `40`])
})

// Pixel mode (first_px set): the first pane is sized in px with no ratio clamps, so a 320 px
// sidebar stays 320 px in a 400 px or a 4000 px container; min_px/max_px/second_min_px clamp
// against the measured container and the clamped value is what gets written (and bound back)
test.each([
  [{ first_px: 320 }, 1000, `320px`, 320],
  [{ first_px: 320 }, 4000, `320px`, 320],
  [{ first_px: 320, second_min_px: 200 }, 400, `200px`, 200],
  [{ first_px: 320, min_px: 150, second_min_px: 200 }, 300, `150px`, 150],
  [{ first_px: 50, min_px: 150 }, 1000, `150px`, 150],
  [{ first_px: 900, max_px: 600 }, 1000, `600px`, 600],
] as const)(`%j in a %i px container shows %s`, (clamps, width, expected, aria_now) => {
  const { aria, size } = mount_divider({ clamps, width })
  expect([size(), aria().now]).toEqual([expected, `${aria_now}`])
})

test(`pixel-mode drags move the first pane in px and bind the clamped value back`, () => {
  const bound = bound_first_px(320, { min_px: 150, second_min_px: 200 })
  const { parent, pointer, size } = mount_divider({ clamps: bound, width: 1000 })
  const measure = vi.spyOn(parent, `getBoundingClientRect`)
  pointer(`pointerdown`)
  // container starts at x=100: pointer at 600 puts the divider 500 px in
  pointer(`pointermove`, { clientX: 600 })
  expect([size(), bound.first_px]).toEqual([`500px`, 500])
  // past the second pane's floor clamps to 800 px; below the first pane's floor to 150 px
  pointer(`pointermove`, { clientX: 1500 })
  expect(bound.first_px).toBe(800)
  pointer(`pointermove`, { clientX: 120 })
  expect(bound.first_px).toBe(150)
  pointer(`pointerup`)
  // one layout read per move (the container is measured once, not once per clamp)
  expect(measure).toHaveBeenCalledTimes(3)
})

// Keyboard steps 5% of the container (50 px here) and never drop below the first pane's floor
test(`pixel-mode keyboard resizing steps in px within the clamps`, () => {
  const clamps = { first_px: 320, min_px: 150, second_min_px: 200 }
  const { divider, aria, size } = mount_divider({ clamps, width: 1000 })
  const press = (key: string) => press_key(divider, key)
  press(`ArrowLeft`)
  expect(size()).toBe(`270px`)
  for (let repeat = 0; repeat < 4; repeat++) press(`ArrowLeft`)
  expect(size()).toBe(`150px`)
  press(`ArrowRight`)
  expect(size()).toBe(`200px`)
  flushSync()
  expect(aria()).toEqual({ min: `150`, max: `800`, now: `200` })
})

// A pixel-sized first pane follows the container: a shrink re-clamps what's shown without
// touching the bound preference, and growing back restores it
test(`pixel mode re-clamps on container resize without overwriting first_px`, () => {
  let width = 1000
  const bound = bound_first_px(320, { second_min_px: 200 })
  const { size, parent } = mount_divider({ clamps: bound, width: () => width })
  expect(size()).toBe(`320px`)

  width = 400
  resize_observers.resize(parent)
  flushSync()
  expect([size(), bound.first_px]).toEqual([`200px`, 320])
  width = 1000
  resize_observers.resize(parent)
  flushSync()
  expect(size()).toBe(`320px`)
})

// A hidden container measures 0 px, so pixel mode has no upper bound unless max_px gives one:
// End must not fall through clamp_size's non-finite path to the floor
test.each([
  [{ first_px: 320, min_px: 100 }, `320px`, `100px`],
  [{ first_px: 320, max_px: 500 }, `500px`, `0px`],
])(`End in an unmeasured %j container shows %s`, (clamps, after_end, after_home) => {
  const { divider, size } = mount_divider({ clamps, width: 0 })
  press_key(divider, `End`)
  expect(size()).toBe(after_end)
  press_key(divider, `Home`)
  expect(size()).toBe(after_home)
})

// The parent outlives the separator, so a leftover size would keep sizing panes for it
test(`unmounting removes --split-pane-size from the parent`, () => {
  const { size, unmount_divider } = mount_divider({ ratio: 0.3 })
  expect(size()).toBe(`30%`)
  void unmount_divider()
  expect(size()).toBe(``)
})

// pixel mode on an unmeasured container keeps first_px as is, so the value texts are exact
test.each([
  [{}, [`Resize panes`, `Drag to resize panes`, `50%`, `120 pixels`, `Collapsed`]],
  [
    {
      labels: {
        separator: `Bereiche anpassen`,
        separator_title: `Ziehen`,
        percent: (value: number) => `${value} %`,
        pixels: (value: number) => `${value} Pixel`,
        collapsed: `Eingeklappt`,
      },
    },
    [`Bereiche anpassen`, `Ziehen`, `50 %`, `120 Pixel`, `Eingeklappt`],
  ],
  [
    { 'aria-label': `Sidebar`, labels: { separator: `Bereiche anpassen` } },
    [`Sidebar`, `Drag to resize panes`, `50%`, `120 pixels`, `Collapsed`],
  ],
])(`labels %j name and describe the separator`, (props, expected) => {
  stub_resize_observer()
  const read = (extra: object) => {
    const parent = create_element(`div`)
    render(PaneDivider, { collapsible: true, ...props, ...extra }, parent)
    const divider = parent.querySelector<HTMLElement>(`[role="separator"]`)
    if (!divider) throw new Error(`Missing separator`)
    return divider
  }
  const ratio_divider = read({})
  const [name, title, percent, pixels, collapsed] = expected
  expect(ratio_divider.getAttribute(`aria-label`)).toBe(name)
  expect(ratio_divider.getAttribute(`title`)).toBe(title)
  expect(ratio_divider.getAttribute(`aria-valuetext`)).toBe(percent)
  expect(read({ first_px: 120 }).getAttribute(`aria-valuetext`)).toBe(pixels)
  press_key(ratio_divider, `Enter`)
  flushSync()
  expect(ratio_divider.getAttribute(`aria-valuetext`)).toBe(collapsed)
})
