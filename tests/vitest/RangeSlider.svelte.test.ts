import { RangeSlider, type RangeValue } from '#lib'
import RangeSliderDemo from '../../src/routes/(demos)/(inputs)/range-slider/+page.md'
import {
  create_range_scale,
  snap_range_value,
  step_range_value,
  validate_range,
} from '#lib/range-slider.ts'
import { tick, type ComponentProps } from 'svelte'
import { describe, expect, test, vi } from 'vite-plus/test'
import {
  doc_query,
  fire_input,
  mock_rect,
  render,
  pointer_event,
  press_key,
} from './index'

type Props = ComponentProps<typeof RangeSlider>
const setup = (props: Props = {}) => {
  render(RangeSlider, props)
  const thumbs = [...document.querySelectorAll<HTMLButtonElement>(`[role=slider]`)]
  const inputs = [...document.querySelectorAll<HTMLInputElement>(`input[type=number]`)]
  const rail = doc_query(`.rail`)
  mock_rect(rail, { left: 0, top: 0, width: 100, height: 44 })
  rail.setPointerCapture = vi.fn()
  rail.hasPointerCapture = vi.fn(() => true)
  rail.releasePointerCapture = vi.fn()
  const pointer = (
    type: string,
    position: number,
    target: HTMLElement = rail,
    init: PointerEventInit = {},
  ) => {
    target.dispatchEvent(
      pointer_event(type, position, 22, { pointerId: 1, cancelable: true, ...init }),
    )
  }
  return { thumbs, inputs, rail, pointer }
}
const attrs = (thumbs: HTMLButtonElement[], name: string) =>
  thumbs.map((thumb) => thumb.getAttribute(name))
const announced = (thumbs: HTMLButtonElement[]) =>
  attrs(thumbs, `aria-valuenow`).map(Number)
const max_safe = Number.MAX_SAFE_INTEGER
const log_props = { min: 0.001, max: 1000, step: 1, scale: `log` } as const
const decades = { ...log_props, value: [0.1, 10] } satisfies Props

test(`demo renders highlighted usage, the props table and superscript pressure labels`, () => {
  render(RangeSliderDemo, {})
  const usage = doc_query(`[aria-label="RangeSlider usage"]`)
  expect(usage.querySelector(`.pl-k`)?.textContent).toBe(`import`)
  expect(doc_query(`table`).textContent).toContain(`Bindable [lower, upper] pair.`)
  expect(usage.textContent).toContain(`bind:value`)
  expect(usage.querySelector(`script`)).toBeNull()
  const pressure = doc_query(`.range-slider:has([aria-label="Pressure window Minimum"])`)
  expect(
    [...pressure.querySelectorAll(`.limit, .ticks span`)].map((node) => node.textContent),
  ).toEqual([`10⁻¹⁰ bar`, `10⁻⁶ bar`, `10⁻² bar`, `10² bar`])
  expect(
    [...pressure.querySelectorAll(`.formatted`)].map((node) => node.textContent),
  ).toEqual([`10⁻⁶ bar`, `10⁰ bar`])
})

describe(`range arithmetic`, () => {
  test.each([
    [1e-300, 1e300, [1e-240, 1e-120, 1, 1e120, 1e240]],
    [0.003, 3700, [0.01, 0.2, 1, 17, 900]],
  ])(
    `logarithmic transforms preserve endpoints and real units in [%s, %s]`,
    (min, max, samples) => {
      const domain = create_range_scale(min, max, `log`)
      expect(domain.from_position(domain.min)).toBe(min)
      expect(domain.from_position(domain.max)).toBe(max)
      expect(domain.from_position(domain.min - 1)).toBe(min)
      expect(domain.from_position(domain.max + 1)).toBe(max)
      for (const value of samples) {
        const actual = domain.from_position(domain.to_position(value))
        // log10 followed by exponentiation amplifies exponent error. Bound the relative
        // error by 4 ulps of the exponent times ln(10), with no absolute-error allowance.
        const rtol =
          4 * Number.EPSILON * Math.max(1, Math.abs(Math.log10(value))) * Math.LN10
        expect(Math.abs(actual - value) / value).toBeLessThanOrEqual(rtol)
      }
    },
  )
  test(`snapping and stepping match an integer-built decimal grid`, () => {
    const expected_grid = Array.from(
      { length: 11 },
      (_value, idx) => (-35 + idx * 10) / 100,
    )
    for (const [idx, value] of expected_grid.entries()) {
      expect(snap_range_value(value, -0.35, 0.65, 0.1)).toBe(value)
      expect(step_range_value(value, -0.35, 0.65, 0.1, 1, 1)).toBe(
        expected_grid[Math.min(10, idx + 1)],
      )
      expect(step_range_value(value, -0.35, 0.65, 0.1, -1, 1)).toBe(
        expected_grid[Math.max(0, idx - 1)],
      )
    }
  })
  test.each([
    [1e16, 1e16 + 100, 2, 1e16 + 8, 1, 1e16 + 10],
    [-1e16, 1e16, 4.5, 9999999999999968, -1, 9999999999999960],
    [max_safe - 3, max_safe, 1, max_safe - 1, 1, max_safe],
  ])(
    `large-domain stepping from %s to %s at step %s`,
    (min, max, step, value, direction, expected) => {
      validate_range([min, max], min, max, step)
      expect(step_range_value(value, min, max, step, direction, 1)).toBe(expected)
      expect(snap_range_value(expected, min, max, step)).toBe(expected)
    },
  )
  test.each([
    [0.26, 0, 1, 0.1, 0.3],
    [-0.24, -0.35, 0.65, 0.1, -0.25],
    [0.00000026, 0, 0.000001, 1e-7, 3e-7],
    [4, 0, 10, 3, 3],
    [9.6, 0, 10, 3, 10],
    [5, 0, 10, 20, 0],
    [6, 0, 10, 20, 10],
    [-100, -5, 5, 0.5, -5],
    [100, -5, 5, 0.5, 5],
    [2e-101, 0, 1e-100, 1e-101, 2e-101],
  ])(`snaps %s within [%s, %s] at step %s to %s`, (value, min, max, step, expected) => {
    expect(snap_range_value(value, min, max, step)).toBe(expected)
  })
  test.each([
    [0, 0, 1],
    [10, 0, 1],
    [0, Infinity, 1],
    [NaN, 100, 1],
    [0, 100, 0],
    [0, 100, -1],
    [0, 100, NaN],
    [0, 100, Infinity],
    [-Number.MAX_VALUE, Number.MAX_VALUE, 1],
    [0, 1, 1e-20],
    [1e20, 1e21, 1],
    [1e16, 1e16 + 100, 1.5],
  ])(`rejects invalid min/max/step %s/%s/%s`, (min, max, step) => {
    expect(() => validate_range([min, max], min, max, step)).toThrow(`RangeSlider needs`)
  })
  test.each([
    [80, 20],
    [-1, 50],
    [20, 101],
    [NaN, 80],
    [20, Infinity],
  ] as RangeValue[])(`rejects invalid pair %s/%s`, (lower, upper) => {
    expect(() => validate_range([lower, upper], 0, 100, 1)).toThrow(`ordered pair`)
  })
})

describe(`logarithmic RangeSlider`, () => {
  test(`positions thumbs and ticks geometrically while exposing real values`, () => {
    const { thumbs, inputs } = setup({ ...decades, tick_count: 7 })
    expect(announced(thumbs)).toEqual([0.1, 10])
    expect(inputs.map((input) => input.valueAsNumber)).toEqual([0.1, 10])
    for (const [idx, expected] of [100 / 3, 200 / 3].entries()) {
      // Two arithmetic operations convert the log fraction to percent.
      const actual = Number(thumbs[idx].style.insetInlineStart.slice(0, -1))
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(
        2 * Number.EPSILON * expected,
      )
    }
    expect(
      [...document.querySelectorAll(`.ticks span`)].map((node) => node.textContent),
    ).toEqual([`0.01`, `0.1`, `1`, `10`, `100`])
    expect(thumbs[0].getAttribute(`aria-valuemin`)).toBe(`0.001`)
    expect(thumbs[1].getAttribute(`aria-valuemax`)).toBe(`1000`)
  })
  test(`pointer picking, grab offsets and commits use logarithmic distances`, async () => {
    const on_commit = vi.fn()
    const wide = { ...log_props, min: 1, max: 10000, value: [10, 1000] } satisfies Props
    const { thumbs, pointer } = setup({ ...wide, on_commit })
    pointer(`pointerdown`, 60)
    await tick()
    expect(announced(thumbs)).toEqual([10, 100])
    expect(document.activeElement).toBe(thumbs[1])
    expect(on_commit).not.toHaveBeenCalled()
    pointer(`pointerup`, 60)
    expect(on_commit).toHaveBeenCalledExactlyOnceWith([10, 100])
    pointer(`pointerdown`, 30, thumbs[0])
    pointer(`pointermove`, 55)
    pointer(`pointerup`, 55)
    await tick()
    expect(announced(thumbs)).toEqual([100, 100])
    expect(on_commit.mock.calls).toEqual([[[10, 100]], [[100, 100]]])
  })
  test.each([
    [0, 100, 1, `Logarithmic range needs`],
    [-1, 100, 1, `Logarithmic range needs`],
    [1, Infinity, 1, `Logarithmic range needs`],
    [1e20, 1e20 + 16384, 1, `Logarithmic range needs`],
    // exponent step too small to move a subnormal endpoint
    [Number.MIN_VALUE, 1, 0.1, `logarithmic step must change a representable value`],
  ])(`rejects invalid logarithmic domain [%s, %s] at step %s`, (min, max, step, msg) => {
    expect(() => setup({ min, max, step, scale: `log` })).toThrow(msg)
  })
  const coarse = { min: 0.003, max: 3, step: 0.3 }
  const tiny = { min: 0.5, max: 0.50005, step: 1.3368417291558519e-16 }
  test.each<[Props, 0 | 1, number?]>([
    // ten 0.3-decade steps land exactly on the far bound
    [coarse, 0, 3],
    [coarse, 1, 0.003],
    // tiny exponent steps still advance off-grid values
    [{ ...tiny, value: [0.5000014999272548, 0.50005] }, 0],
    [{ ...tiny, value: [0.5, 0.5000019999040063] }, 1],
  ])(`log keys never stall from %j moving thumb %s`, async (props, active, limit) => {
    const on_commit = vi.fn()
    const { thumbs, inputs } = setup({ ...props, scale: `log`, on_commit })
    const direction = active === 0 ? 1 : -1
    const initial = announced(thumbs)
    let previous = initial[active]
    for (let idx = 0; idx < 10; idx++) {
      press_key(thumbs[active], direction > 0 ? `ArrowUp` : `ArrowDown`)
      await tick()
      const current = announced(thumbs)
      expect(direction * (current[active] - previous)).toBeGreaterThan(0)
      expect(current[1 - active]).toBe(initial[1 - active])
      expect(inputs[active].valueAsNumber).toBe(current[active])
      expect(on_commit).toHaveBeenLastCalledWith(current)
      previous = current[active]
    }
    expect(on_commit).toHaveBeenCalledTimes(10)
    if (limit !== undefined) expect(previous).toBe(limit)
  })
})

describe(`RangeSlider`, () => {
  test.each([
    [`below`, 2, []],
    [`below`, 3, [`3`]],
    [`below`, 5, [`0`, `3`, `6`]],
    [`sides`, 3, [`3`]],
    [`sides`, 5, [`0`, `3`, `6`]],
  ] as const)(
    `renders %s with %s evenly spaced labels independent of step`,
    (tick_position, tick_count, expected) => {
      setup({ min: -3, max: 9, step: 5, tick_position, tick_count })
      expect(
        [...document.querySelectorAll(`.limit`)].map((node) => node.textContent),
      ).toEqual([`-3`, `9`])
      const interior = [...document.querySelectorAll<HTMLElement>(`.ticks span`)]
      expect(interior.map((node) => node.textContent)).toEqual(expected)
      expect(interior.map((node) => node.style.insetInlineStart)).toEqual(
        expected.map((_value, idx) => `${((idx + 1) / (tick_count - 1)) * 100}%`),
      )
      expect(interior.every((node) => node.closest(`[aria-hidden=true]`))).toBe(true)
    },
  )
  test.each([0, 1, -2, 2.5, NaN, Infinity])(
    `rejects invalid tick_count %s`,
    (tick_count) => {
      expect(() => setup({ tick_count })).toThrow(
        `integer tick_count >= 2; got ${tick_count}`,
      )
    },
  )
  test.each<[string, (controls: ReturnType<typeof setup>) => unknown]>([
    [`keyboard`, ({ thumbs }) => press_key(thumbs[0], `ArrowUp`)],
    [`number`, ({ inputs }) => fire_input(inputs[0], `40`, `input`, `change`)],
    [
      `pointer`,
      ({ pointer }) => [`pointerdown`, `pointerup`].map((type) => pointer(type, 40)),
    ],
  ])(
    `synchronous external resets inside on_input do not commit (%s)`,
    async (_mode, interact) => {
      const on_commit = vi.fn()
      const props = $state<Props>({
        value: [20, 80],
        on_commit,
        on_input: () => {
          props.value = [25, 75]
        },
      })
      const controls = setup(props)
      await interact(controls)
      await tick()
      const { thumbs } = controls
      expect(announced(thumbs)).toEqual([25, 75])
      expect(on_commit).not.toHaveBeenCalled()
    },
  )
  test.each([
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { isComposing: true },
  ])(
    `modified or composing keys preserve thumb values and numeric drafts %j`,
    async (modifiers) => {
      const { inputs, thumbs } = setup({ value: [20, 80] })
      expect(press_key(thumbs[0], `ArrowRight`, modifiers).defaultPrevented).toBe(false)
      await tick()
      expect(announced(thumbs)).toEqual([20, 80])
      await fire_input(inputs[0], `43`, `input`)
      expect(press_key(inputs[0], `ArrowUp`, modifiers).defaultPrevented).toBe(false)
      await tick()
      expect(inputs[0].value).toBe(`43`)
      expect(announced(thumbs)).toEqual([20, 80])
    },
  )
  test.each([false, true])(
    `form reset discards drafts only unless prevented=%s`,
    async (prevented) => {
      const form = document.createElement(`form`)
      document.body.append(form)
      render(RangeSlider, { value: [20, 80] }, form)
      const input = form.querySelector(`input`)
      if (!input) throw new Error(`Missing numeric field`)
      await fire_input(input, `43`, `input`)
      if (prevented) form.addEventListener(`reset`, (event) => event.preventDefault())
      // happy-dom resets controls before dispatch and ignores preventDefault. Exercise
      // cancellation directly here; real native reset is covered in Playwright.
      if (prevented) form.dispatchEvent(new Event(`reset`, { cancelable: true }))
      else form.reset()
      await tick()
      expect(input.value).toBe(prevented ? `43` : `20`)
    },
  )
  test(`supported off-grid values remain valid native form fields`, () => {
    const { inputs, rail } = setup({ value: [2, 10], min: 0, max: 10, step: 3 })
    const form = document.createElement(`form`)
    document.body.append(form)
    form.append(rail.closest(`.range-slider`) as HTMLElement)
    expect(inputs.every((input) => input.checkValidity())).toBe(true)
    expect(form.checkValidity()).toBe(true)
  })
  test.each([false, true])(
    `an external reset during a drag does not commit (moved=%s)`,
    async (moved) => {
      const props = $state<Props>({ value: [20, 80], on_commit: vi.fn() })
      const { thumbs, pointer } = setup(props)
      pointer(`pointerdown`, 20, thumbs[0])
      if (moved) pointer(`pointermove`, 40)
      props.value = [30, 70]
      await tick()
      pointer(`pointerup`, 20)
      await tick()
      expect(announced(thumbs)).toEqual([30, 70])
      expect(props.on_commit).not.toHaveBeenCalled()
    },
  )
  test(`names both ends, reports dependent limits and follows external state without events`, async () => {
    const props = $state<Props>({
      value: [20, 80],
      label: `Budget`,
      description: `Per night`,
      format_value: (value: number) => `$${value}`,
      on_input: vi.fn(),
      on_commit: vi.fn(),
    })
    const { thumbs, inputs } = setup(props)
    const ticks = [...document.querySelectorAll(`.limit`)]
    expect(ticks.map((node) => node.textContent)).toEqual([`$0`, `$100`])
    expect(ticks.every((node) => node.getAttribute(`aria-hidden`) === `true`)).toBe(true)
    expect(doc_query(`.track-space`).classList.contains(`side-ticks`)).toBe(false)
    expect(inputs).toHaveLength(2)
    expect(inputs.every((input) => input.closest(`.heading .summary`))).toBe(true)
    expect(inputs.some((input) => input.closest(`[aria-hidden=true]`))).toBe(false)
    for (const [idx, thumb] of thumbs.entries()) {
      const label = thumb.getAttribute(`aria-label`)
      expect(label).toBe(`Budget ${idx === 0 ? `Minimum` : `Maximum`}`)
      expect(inputs[idx].getAttribute(`aria-label`)).toBe(label)
      expect(thumb.getAttribute(`aria-valuetext`)).toBe(idx === 0 ? `$20` : `$80`)
      expect(
        document.querySelector(`[id="${thumb.getAttribute(`aria-describedby`)}"]`)
          ?.textContent,
      ).toBe(`Per night`)
    }
    expect(attrs(thumbs, `aria-valuemin`)).toEqual([`0`, `20`])
    expect(attrs(thumbs, `aria-valuemax`)).toEqual([`80`, `100`])
    props.min = -50
    props.max = 50
    props.value = [-10, 40]
    props.tick_position = `sides`
    props.tick_count = 3
    await tick()
    expect(doc_query(`.track-space`).classList.contains(`side-ticks`)).toBe(true)
    expect(ticks.map((node) => node.textContent)).toEqual([`$-50`, `$50`])
    expect(doc_query(`.ticks`).textContent?.trim()).toBe(`$0`)
    expect(announced(thumbs)).toEqual([-10, 40])
    expect(inputs.map((input) => input.valueAsNumber)).toEqual([-10, 40])
    expect(
      [...document.querySelectorAll(`.formatted`)].map((node) => node.textContent),
    ).toEqual([`$-10`, `$40`])
    expect(props.on_input).not.toHaveBeenCalled()
    expect(props.on_commit).not.toHaveBeenCalled()
    props.tick_count = 2
    await tick()
    expect(document.querySelector(`.ticks`)).toBeNull()
  })
  test(`defaults to the full interval and keeps names when numeric inputs are hidden`, () => {
    const { thumbs, inputs } = setup({ min: -1, max: 1, step: 0.1, show_inputs: false })
    expect(announced(thumbs)).toEqual([-1, 1])
    expect(inputs).toHaveLength(0)
    expect(attrs(thumbs, `aria-label`)).toEqual([`Range Minimum`, `Range Maximum`])
  })
  // label stays a content prop; labels translate the endpoint names and their word order
  test.each<[Props, string[], string[]]>([
    [{}, [`Range Minimum`, `Range Maximum`], [`Minimum`, `Maximum`]],
    [
      { label: `Preis`, labels: { lower: `von`, upper: `bis` } },
      [`Preis von`, `Preis bis`],
      [`von`, `bis`],
    ],
    [
      {
        label: `Preis`,
        labels: { endpoint: (range: string, end: string) => `${end} (${range})` },
      },
      [`Minimum (Preis)`, `Maximum (Preis)`],
      [`Minimum`, `Maximum`],
    ],
  ])(`labels %j name thumbs, number fields and their titles`, (props, names, titles) => {
    const { thumbs, inputs } = setup(props)
    expect(attrs(thumbs, `aria-label`)).toEqual(names)
    expect(inputs.map((input) => input.getAttribute(`aria-label`))).toEqual(names)
    expect(inputs.map((input) => input.title)).toEqual(titles)
  })
  const off_grid = { max: 10, step: 3 }
  test.each<[Props, 0 | 1, string, RangeValue, KeyboardEventInit?]>([
    [{}, 0, `ArrowRight`, [21, 80]],
    [{}, 0, `ArrowDown`, [19, 80]],
    [{}, 1, `ArrowUp`, [20, 81]],
    [{}, 1, `ArrowLeft`, [20, 79]],
    [{}, 0, `Home`, [0, 80]],
    [{}, 0, `End`, [80, 80]],
    [{}, 1, `Home`, [20, 20]],
    [{}, 1, `End`, [20, 100]],
    [{}, 0, `PageUp`, [30, 80]],
    [{}, 1, `PageDown`, [20, 70]],
    [{}, 0, `ArrowRight`, [30, 80], { shiftKey: true }],
    // off-grid values step to adjacent grid points, and max stays reachable
    [{ ...off_grid, value: [0, 10] }, 1, `ArrowLeft`, [0, 9]],
    [{ ...off_grid, value: [0, 9] }, 1, `ArrowRight`, [0, 10]],
    [{ ...off_grid, value: [2, 8] }, 1, `Home`, [2, 2]],
    [{ ...off_grid, value: [2, 8] }, 0, `End`, [8, 8]],
    [{ ...off_grid, value: [2, 8] }, 0, `ArrowUp`, [3, 8]],
    [{ ...off_grid, value: [2, 8] }, 1, `ArrowDown`, [2, 6]],
    // logarithmic steps move whole decades in real units
    [decades, 0, `ArrowUp`, [1, 10]],
    [decades, 1, `ArrowDown`, [0.1, 1]],
    [decades, 0, `Home`, [0.001, 10]],
    [decades, 1, `End`, [0.1, 1000]],
    [decades, 0, `PageUp`, [10, 10]],
    [decades, 1, `PageDown`, [0.1, 0.1]],
  ])(
    `%j: thumb %s %s settles at %j`,
    async (overrides, thumb, key, expected, modifiers) => {
      const props = $state<Props>({
        value: [20, 80],
        ...overrides,
        on_input: vi.fn(),
        on_commit: vi.fn(),
      })
      const { thumbs } = setup(props)
      expect(press_key(thumbs[thumb], key, modifiers).defaultPrevented).toBe(true)
      await tick()
      expect(props.value).toEqual(expected)
      expect(announced(thumbs)).toEqual(expected)
      expect(props.on_input).toHaveBeenCalledExactlyOnceWith(expected)
      expect(props.on_commit).toHaveBeenCalledExactlyOnceWith(expected)
    },
  )
  test(`ignores claimed and unrelated keys, and emits nothing at a bound`, async () => {
    const on_commit = vi.fn()
    const { thumbs } = setup({ value: [0, 100], on_commit })
    const claimed = { key: `ArrowRight`, bubbles: true, cancelable: true }
    const event = new KeyboardEvent(`keydown`, claimed)
    event.preventDefault()
    thumbs[0].dispatchEvent(event)
    expect(press_key(thumbs[0], `Tab`).defaultPrevented).toBe(false)
    press_key(thumbs[0], `ArrowLeft`)
    await tick()
    expect(announced(thumbs)).toEqual([0, 100])
    expect(on_commit).not.toHaveBeenCalled()
  })
  test(`mirrors horizontal keys in RTL while keeping vertical keys increasing upwards`, async () => {
    const { thumbs, rail, pointer } = setup({ value: [20, 80], dir: `rtl` })
    vi.spyOn(window, `getComputedStyle`).mockReturnValue({
      direction: `rtl`,
    } as CSSStyleDeclaration)
    press_key(thumbs[0], `ArrowLeft`)
    press_key(thumbs[1], `ArrowRight`)
    await tick()
    expect(announced(thumbs)).toEqual([21, 79])
    pointer(`pointerdown`, 10, rail)
    pointer(`pointerup`, 10, rail)
    await tick()
    expect(announced(thumbs)).toEqual([21, 90])
  })
  test.each<[string, string, number, Props?]>([
    [`43`, `blur`, 45],
    [`-100`, `blur`, 0],
    [`100`, `blur`, 80],
    [``, `blur`, 20],
    [`not a number`, `blur`, 20],
    [`43`, `ArrowUp`, 45],
    [`43`, `ArrowDown`, 40],
    [`40`, `ArrowUp`, 45],
    [``, `ArrowUp`, 25],
    // logarithmic drafts snap to decades; zero and negative drafts are discarded
    [`0`, `change`, 0.1, decades],
    [`-1`, `change`, 0.1, decades],
    [`0.0001`, `change`, 0.001, decades],
    [`0.3`, `change`, 0.1, decades],
    [`0.4`, `change`, 1, decades],
    [`100`, `change`, 10, decades],
    [`0.0001`, `ArrowUp`, 0.01, decades],
    [``, `ArrowUp`, 1, decades],
  ])(
    `numeric draft %j on %s settles at %s without crossing`,
    async (draft, action, expected, overrides = { step: 5 }) => {
      const on_commit = vi.fn()
      const { inputs, thumbs } = setup({ value: [20, 80], ...overrides, on_commit })
      const initial = announced(thumbs)
      await fire_input(inputs[0], draft, `input`)
      expect(announced(thumbs)).toEqual(initial)
      if (action.startsWith(`Arrow`)) press_key(inputs[0], action)
      else await fire_input(inputs[0], undefined, action)
      await tick()
      expect(announced(thumbs)).toEqual([expected, initial[1]])
      expect(inputs[0].valueAsNumber).toBe(expected)
      expect(on_commit).toHaveBeenCalledTimes(expected === initial[0] ? 0 : 1)
    },
  )
  test(`Enter commits once, Escape discards, and numeric arrows use the configured step`, async () => {
    const props = $state<Props>({
      min: 0,
      max: 1,
      step: 0.1,
      value: [0.2, 0.8],
      on_commit: vi.fn(),
    })
    const { inputs, thumbs } = setup(props)
    await fire_input(inputs[0], `0.34`, `input`)
    expect(press_key(inputs[0], `Enter`).defaultPrevented).toBe(true)
    inputs[0].dispatchEvent(new Event(`blur`))
    await tick()
    expect(props.on_commit).toHaveBeenCalledExactlyOnceWith([0.3, 0.8])
    await fire_input(inputs[0], `0.7`, `input`)
    press_key(inputs[0], `Escape`)
    await tick()
    expect(inputs[0].value).toBe(`0.3`)
    // Left/Right and Home/End stay native text-editing keys in number fields
    for (const key of [`Home`, `End`, `ArrowLeft`, `ArrowRight`])
      expect(press_key(inputs[0], key).defaultPrevented, key).toBe(false)
    press_key(inputs[0], `ArrowUp`)
    await tick()
    expect(announced(thumbs)).toEqual([0.4, 0.8])
  })
  test.each([`pointerup`, `pointercancel`, `lostpointercapture`])(
    `drag updates live, clamps without crossing and commits once on %s`,
    async (ending) => {
      const props = $state<Props>({
        value: [20, 80],
        on_input: vi.fn(),
        on_commit: vi.fn(),
      })
      const { thumbs, rail, pointer } = setup(props)
      pointer(`pointerdown`, 20, thumbs[0])
      pointer(`pointermove`, 40)
      await tick()
      expect(props.value).toEqual([40, 80])
      expect(rail.closest(`.range-slider`)?.classList.contains(`dragging`)).toBe(true)
      expect(props.on_commit).not.toHaveBeenCalled()
      pointer(`pointermove`, 120)
      pointer(ending, 120)
      pointer(`pointerup`, 120)
      await tick()
      expect(props.value).toEqual([80, 80])
      expect(props.on_commit).toHaveBeenCalledExactlyOnceWith([80, 80])
      expect(rail.releasePointerCapture).toHaveBeenCalledWith(1)
      expect(rail.closest(`.range-slider`)?.classList.contains(`dragging`)).toBe(false)
    },
  )
  test.each<[number, RangeValue, RangeValue?]>([
    [30, [30, 80]],
    [70, [20, 70]],
    [0, [0, 80]],
    [100, [20, 100]],
    // coincident thumbs: the press side picks the thumb, else its neighbor clamps it
    [70, [50, 70], [50, 50]],
    [30, [30, 50], [50, 50]],
    [60, [0, 60], [0, 0]],
    [40, [40, 100], [100, 100]],
  ])(
    `track press at %s selects nearest thumb`,
    async (position, expected, value = [20, 80]) => {
      const { thumbs, pointer } = setup({ value: [...value] })
      pointer(`pointerdown`, position)
      pointer(`pointerup`, position)
      await tick()
      expect(announced(thumbs)).toEqual(expected)
      const moved = expected[0] === value[0] ? 1 : 0
      expect(document.activeElement).toBe(thumbs[moved])
    },
  )
  test.each<[string, RangeValue, number, number, RangeValue]>([
    [`coincident handles separate down`, [50, 50], 50, 30, [30, 50]],
    [`coincident handles separate up`, [50, 50], 50, 70, [50, 70]],
    [`grabbing a thumb edge keeps its offset`, [20, 80], 25, 35, [30, 80]],
  ])(`%s`, async (_name, value, grab, release, expected) => {
    const { thumbs, pointer } = setup({ value })
    pointer(`pointerdown`, grab, thumbs[0])
    await tick()
    expect(announced(thumbs)).toEqual(value)
    pointer(`pointermove`, release)
    pointer(`pointerup`, release)
    await tick()
    expect(announced(thumbs)).toEqual(expected)
  })
  test(`ignores other pointers and non-primary buttons, no-op gestures do not commit`, async () => {
    const on_commit = vi.fn()
    const { thumbs, rail, pointer } = setup({ value: [20, 80], on_commit })
    pointer(`pointerdown`, 50, rail, { button: 2 })
    pointer(`pointerdown`, 50, rail, { isPrimary: false })
    pointer(`pointerdown`, 20, thumbs[0])
    pointer(`pointermove`, 50, rail, { pointerId: 2 })
    pointer(`pointerup`, 50, rail, { pointerId: 2 })
    pointer(`pointerup`, 20)
    await tick()
    expect(announced(thumbs)).toEqual([20, 80])
    expect(on_commit).not.toHaveBeenCalled()
  })
  test(`disabled controls reject input and disabling during a drag releases capture`, async () => {
    const props = $state<Props>({ value: [20, 80], disabled: true, on_commit: vi.fn() })
    const { thumbs, inputs, rail, pointer } = setup(props)
    expect([...thumbs, ...inputs].every((input) => input.disabled)).toBe(true)
    pointer(`pointerdown`, 40)
    press_key(thumbs[0], `ArrowRight`)
    await fire_input(inputs[0], `50`, `input`, `change`)
    expect(announced(thumbs)).toEqual([20, 80])
    props.disabled = false
    await tick()
    pointer(`pointerdown`, 20, thumbs[0])
    pointer(`pointermove`, 30)
    props.disabled = true
    await tick()
    pointer(`pointermove`, 40)
    pointer(`pointerup`, 40)
    await tick()
    expect(announced(thumbs)).toEqual([30, 80])
    expect(rail.closest(`.range-slider`)?.classList.contains(`dragging`)).toBe(false)
    expect(rail.releasePointerCapture).toHaveBeenCalledWith(1)
    expect(props.on_commit).not.toHaveBeenCalled()
  })
})
