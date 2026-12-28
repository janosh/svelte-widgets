<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements'
  import {
    create_range_scale,
    range_key_action,
    snap_range_value,
    step_range_coordinate,
    validate_range,
    type RangeScale,
    type RangeValue,
  } from './range-slider.ts'
  import { escape_layer, is_composing, is_primary_press } from './attachments/shared.ts'
  import { clamp } from './utils.ts'
  import {
    merge_defaults,
    RANGE_SLIDER_LABELS,
    type RangeSliderLabels,
  } from './labels.ts'

  let {
    min = 0,
    max = 100,
    step = 1,
    scale = `linear`,
    value = $bindable<RangeValue>([min, max]),
    label = `Range`,
    description,
    labels,
    format_value = String,
    show_inputs = true,
    tick_position = `below`,
    tick_count = 2,
    disabled = false,
    on_input,
    on_commit,
    class: class_name,
    ...rest
  }: {
    min?: number
    max?: number
    step?: number
    // Log mode requires positive bounds; step is measured in base-10 decades.
    scale?: RangeScale
    value?: RangeValue
    // visible name of the control, which also prefixes each thumb's accessible name
    label?: string
    description?: string
    labels?: Partial<RangeSliderLabels>
    format_value?: (value: number) => string
    show_inputs?: boolean
    // Place domain bounds below the track or beside its shortened ends.
    tick_position?: 'below' | 'sides'
    // Total evenly spaced labels, including min and max. Must be an integer >= 2.
    tick_count?: number
    disabled?: boolean
    // on_input follows each accepted change; on_commit runs once on pointer release,
    // each keyboard adjustment, or an accepted numeric edit. Neither fires for prop updates.
    on_input?: (value: RangeValue) => void
    on_commit?: (value: RangeValue) => void
  } & HTMLAttributes<HTMLDivElement> = $props()

  const uid = $props.id()
  const ends = [0, 1] as const
  const map_ends = <Out>(
    [lower, upper]: RangeValue,
    map: (end: number) => Out,
  ): [Out, Out] => [map(lower), map(upper)]
  const values = $derived.by(() => {
    validate_range(value, min, max, step, scale)
    return value
  })
  const msg = $derived(merge_defaults(RANGE_SLIDER_LABELS, labels))
  const names = $derived([msg.lower, msg.upper] as const)
  const domain = $derived(create_range_scale(min, max, scale))
  const coordinates = $derived(map_ends(values, domain.to_position))
  const positions = $derived(
    map_ends(
      coordinates,
      (end) => ((end - domain.min) / (domain.max - domain.min)) * 100,
    ),
  )
  const interior_ticks = $derived.by(() => {
    if (!Number.isSafeInteger(tick_count) || tick_count < 2) {
      throw new Error(`RangeSlider needs an integer tick_count >= 2; got ${tick_count}`)
    }
    return Array.from({ length: tick_count - 2 }, (_value, idx) => {
      const fraction = (idx + 1) / (tick_count - 1)
      return {
        value: domain.from_position(domain.min + (domain.max - domain.min) * fraction),
        position: fraction * 100,
      }
    })
  })
  let drafts = $derived(map_ends(values, String))
  const discard_drafts = () => (drafts = map_ends(values, String))
  let rail = $state<HTMLDivElement>()
  let active = $state<0 | 1>(0)
  // Only starting/ending a gesture drives rendering; in-flight bookkeeping stays unproxied.
  let drag = $state.raw<
    | {
        pointer_id: number
        start: RangeValue
        thumb: 0 | 1 | undefined
        origin: number
        offset: number
        latest?: RangeValue
      }
    | undefined
  >()

  const bounds = (thumb: 0 | 1): RangeValue =>
    thumb === 0 ? [min, values[1]] : [values[0], max]
  const is_rtl = (): boolean =>
    rail !== undefined && getComputedStyle(rail).direction === `rtl`
  // Native :disabled also covers ancestor fieldsets, including their legend exemption.
  const is_disabled = (): boolean =>
    disabled || Boolean(rail?.querySelector(`button`)?.matches(`:disabled`))
  const focus_thumb = (thumb: 0 | 1): void => {
    active = thumb
    const thumbs = rail?.querySelectorAll<HTMLButtonElement>(`[role=slider]`)
    thumbs?.[thumb]?.focus({ preventScroll: true })
  }
  const update = (thumb: 0 | 1, next: number, snap = true): RangeValue | undefined => {
    const [floor, ceiling] = bounds(thumb)
    const snapped =
      snap && next > floor && next < ceiling
        ? domain.from_position(
            snap_range_value(domain.to_position(next), domain.min, domain.max, step),
          )
        : next
    const accepted = clamp(snapped, floor, ceiling)
    if (accepted === values[thumb]) return
    const next_value: RangeValue =
      thumb === 0 ? [accepted, values[1]] : [values[0], accepted]
    value = next_value
    on_input?.([...next_value])
    return next_value
  }
  const commit_value = (next: RangeValue | undefined): void => {
    // A caller can replace the binding synchronously inside on_input. That reset is
    // external state, not a completed user edit, just like a reset between pointer events.
    if (!is_disabled() && next && next[0] === values[0] && next[1] === values[1])
      on_commit?.([...next])
  }
  const commit_number = (input: HTMLInputElement, thumb: 0 | 1): void => {
    // Bad input reads as NaN; log fields also discard zero and negative drafts.
    const typed = input.valueAsNumber
    if (!is_disabled() && Number.isFinite(typed) && (scale !== `log` || typed > 0))
      commit_value(update(thumb, typed))
    input.value = discard_drafts()[thumb]
  }
  // Number fields pass horizontal=0 and step from their draft when it is a number.
  const keydown = (
    event: KeyboardEvent,
    thumb: 0 | 1,
    horizontal: -1 | 0 | 1 = is_rtl() ? -1 : 1,
    baseline = values[thumb],
  ): void => {
    if (is_disabled()) return
    const action = range_key_action(event, horizontal)
    if (action === undefined) return
    let next: number
    if (typeof action === `string`) next = bounds(thumb)[action === `min` ? 0 : 1]
    else {
      const start = clamp(Number.isFinite(baseline) ? baseline : values[thumb], min, max)
      next = domain.from_position(step_range_coordinate(start, domain, step, action))
    }
    event.preventDefault()
    commit_value(update(thumb, next, false))
  }
  const pointer_value = (event: PointerEvent): number | undefined => {
    if (!rail) return
    const rect = rail.getBoundingClientRect()
    if (rect.width <= 0) return
    const fraction =
      (is_rtl() ? rect.right - event.clientX : event.clientX - rect.left) / rect.width
    return domain.min + fraction * (domain.max - domain.min)
  }
  const move_pointer = (event: PointerEvent): void => {
    if (!drag || drag.pointer_id !== event.pointerId) return
    if (is_disabled()) return stop_pointer(event)
    const next = pointer_value(event)
    if (next === undefined) return
    // Coincident handles separate in the direction of the gesture, so neither gets
    // trapped under the other's hit target. Their keyboard tab order never changes.
    if (drag.thumb === undefined) {
      if (next === drag.origin) return
      drag.thumb = next < drag.origin ? 0 : 1
      focus_thumb(drag.thumb)
    }
    const gesture = drag
    const next_value = update(drag.thumb, domain.from_position(next - drag.offset))
    if (next_value) gesture.latest = next_value
  }
  const start_pointer = (event: PointerEvent): void => {
    if (is_disabled() || drag || event.defaultPrevented || !is_primary_press(event))
      return
    const next = pointer_value(event)
    if (next === undefined || !rail) return
    event.preventDefault()
    const [lower_gap, upper_gap] = map_ends(coordinates, (end) => Math.abs(next - end))
    // On a tie (coincident thumbs) pick the side of the press, or the thumb on the
    // wrong side would be clamped by its neighbor and the press would do nothing.
    const thumb =
      lower_gap < upper_gap || (lower_gap === upper_gap && next <= coordinates[1]) ? 0 : 1
    const on_handle =
      event.target instanceof Element && Boolean(event.target.closest(`[role=slider]`))
    const coincident = on_handle && values[0] === values[1]
    drag = {
      pointer_id: event.pointerId,
      start: [...values],
      thumb: coincident ? undefined : thumb,
      origin: next,
      offset: on_handle ? next - coordinates[thumb] : 0,
    }
    focus_thumb(thumb)
    rail.setPointerCapture(event.pointerId)
    if (!on_handle) move_pointer(event)
  }
  const end_drag = (pointer_id: number) => {
    drag = undefined
    if (rail?.hasPointerCapture(pointer_id)) rail.releasePointerCapture(pointer_id)
  }
  const stop_pointer = (event: PointerEvent): void => {
    if (!drag || drag.pointer_id !== event.pointerId) return
    const { start, latest, pointer_id } = drag
    end_drag(pointer_id)
    if (latest && (start[0] !== values[0] || start[1] !== values[1])) commit_value(latest)
  }
  $effect(() => {
    if (disabled && drag) end_drag(drag.pointer_id)
  })
</script>

<div
  {...rest}
  {@attach (node) => {
    const form = node.closest(`form`)
    const reset_drafts = (event: Event): void => {
      queueMicrotask(() => {
        if (event.defaultPrevented || !node.isConnected) return
        // A native reset discards drafts; the caller owns resetting the bound interval.
        const committed = discard_drafts()
        const inputs = node.querySelectorAll<HTMLInputElement>(`input`)
        for (const thumb of ends) {
          const input = inputs[thumb] // none without show_inputs
          if (input) input.value = committed[thumb]
        }
      })
    }
    form?.addEventListener(`reset`, reset_drafts)
    return () => form?.removeEventListener(`reset`, reset_drafts)
  }}
  class={[[`range-slider`, class_name], { dragging: Boolean(drag) }]}
  role="group"
  aria-labelledby={`${uid}-label`}
  aria-describedby={description ? `${uid}-description` : undefined}>
  <div class="heading">
    <span id={`${uid}-label`} class="label">{label}</span>
    <div class="summary">
      {#each ends as thumb}
        {#if thumb === 1}<span aria-hidden="true">–</span>{/if}
        <div class="endpoint">
          <span class="formatted" aria-hidden="true">{format_value(values[thumb])}</span>
          {#if show_inputs}
            <input
              type="number"
              {disabled}
              min={bounds(thumb)[0]}
              max={bounds(thumb)[1]}
              step="any"
              aria-label={msg.endpoint(label, names[thumb])}
              value={drafts[thumb]}
              style:width={`${Math.max(3, drafts[thumb].length)}ch`}
              title={names[thumb]}
              oninput={({ currentTarget: { value: draft } }) =>
                (drafts = thumb === 0 ? [draft, drafts[1]] : [drafts[0], draft])
              }
              onchange={(event) => commit_number(event.currentTarget, thumb)}
              onblur={(event) => commit_number(event.currentTarget, thumb)}
              onkeydown={(event) => {
                if (event.defaultPrevented || is_composing(event)) return
                if (event.key === `Enter`) {
                  event.preventDefault()
                  commit_number(event.currentTarget, thumb)
                } else if (event.key === `Escape`) {
                  event.preventDefault()
                  discard_drafts()
                } else {
                  keydown(event, thumb, 0, event.currentTarget.valueAsNumber)
                  if (event.defaultPrevented) discard_drafts()
                }
              }}
              {@attach (node) =>
                escape_layer(
                  () => drafts.some((draft, idx) => draft !== String(values[idx])),
                  { while_focused: node },
                )
              } />
          {/if}
        </div>
      {/each}
    </div>
  </div>
  {#if description}<p id={`${uid}-description`}>{description}</p>{/if}
  <div class={[`track-space`, { 'side-ticks': tick_position === `sides` }]}>
    <span class="limit" aria-hidden="true">{format_value(min)}</span>
    <!-- Pointer interactions on the rail are also available through its keyboard-operable thumbs. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="rail"
      bind:this={rail}
      onpointerdown={start_pointer}
      onpointermove={move_pointer}
      onpointerup={stop_pointer}
      onpointercancel={stop_pointer}
      onlostpointercapture={stop_pointer}>
      <div class="track" aria-hidden="true">
        <div
          style:inset-inline-start={`${positions[0]}%`}
          style:width={`${positions[1] - positions[0]}%`}></div>
      </div>
      {#each ends as thumb}
        <button
          type="button"
          role="slider"
          class={[`thumb`, { active: active === thumb }]}
          style:inset-inline-start={`${positions[thumb]}%`}
          {disabled}
          aria-label={msg.endpoint(label, names[thumb])}
          aria-describedby={description ? `${uid}-description` : undefined}
          aria-valuemin={bounds(thumb)[0]}
          aria-valuemax={bounds(thumb)[1]}
          aria-valuenow={values[thumb]}
          aria-valuetext={format_value(values[thumb])}
          aria-orientation="horizontal"
          onfocus={() => (active = thumb)}
          onkeydown={(event) => keydown(event, thumb)}>
          <span class="knob"></span>
        </button>
      {/each}
    </div>
    {#if interior_ticks.length}
      <div class="ticks" aria-hidden="true">
        {#each interior_ticks as tick}
          <span style:inset-inline-start={`${tick.position}%`}>
            {format_value(tick.value)}
          </span>
        {/each}
      </div>
    {/if}
    <span class="limit" aria-hidden="true">{format_value(max)}</span>
  </div>
</div>

<style>
  .range-slider {
    --range-color: var(--range-slider-color, var(--active-color, #6366f1));
    width: 100%;
    min-width: 0;
    font: inherit;
    color: inherit;
    &:has(.thumb:disabled) {
      opacity: 0.5;
    }
    .heading {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1em;
      flex-wrap: wrap;
    }
    .label {
      font-weight: 600;
    }
    .summary {
      display: inline-flex;
      align-items: center;
      gap: 0.4em;
      max-width: 100%;
      font-variant-numeric: tabular-nums;
      font-size: 0.9em;
      font-weight: 600;
      color: var(--range-color);
    }
    p {
      margin: 0.35em 0 0;
      font-size: 0.85em;
      opacity: 0.7;
    }
    .track-space {
      display: grid;
      grid-template-columns: 1fr 1fr;
      padding: 0 22px;
      &.side-ticks {
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        column-gap: 12px;
        padding: 0;
        .rail,
        .ticks {
          grid-column: 2;
        }
        .limit {
          grid-row: 1;
          margin-top: 0;
          &:last-child {
            grid-column: 3;
          }
        }
      }
    }
    .rail {
      grid-area: 1 / 1 / 2 / -1;
      position: relative;
      height: 44px;
      touch-action: none;
      cursor: pointer;
    }
    .track {
      position: absolute;
      inset: 19px 0;
      height: 6px;
      border-radius: 9px;
      background: var(
        --range-slider-track,
        color-mix(in srgb, currentColor 15%, transparent)
      );
    }
    .track > div {
      position: absolute;
      height: 100%;
      border-radius: inherit;
      background: var(--range-color);
    }
    .thumb {
      position: absolute;
      top: 0;
      width: 44px;
      height: 44px;
      padding: 0;
      margin: 0;
      border: 0;
      border-radius: 50%;
      background: transparent;
      color: var(--range-color);
      margin-inline-start: -22px;
      display: grid;
      place-items: center;
      cursor: grab;
      box-shadow: none;
      outline: none;
      &.active {
        z-index: 1;
      }
      .knob {
        box-sizing: border-box;
        width: 20px;
        height: 20px;
        border: 3px solid currentColor;
        border-radius: 50%;
        background: var(--range-slider-thumb, #fff);
        box-shadow: 0 1px 4px #0003;
        transition:
          box-shadow 120ms,
          scale 120ms;
      }
      &:hover:not(:disabled) .knob {
        box-shadow: 0 0 0 5px color-mix(in srgb, currentColor 13%, transparent);
      }
      &:focus-visible .knob {
        outline: 2px solid currentColor;
        outline-offset: 4px;
      }
    }
    &.dragging .thumb.active {
      cursor: grabbing;
    }
    &.dragging .thumb.active .knob {
      scale: 1.12;
      box-shadow: 0 0 0 6px color-mix(in srgb, currentColor 15%, transparent);
    }
    .limit,
    .ticks {
      grid-row: 2;
      margin-top: -14px;
      font-size: 0.75em;
      opacity: 0.65;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      pointer-events: none;
    }
    .limit {
      grid-column: 1;
      &:last-child {
        grid-column: 2;
        text-align: end;
      }
    }
    .ticks {
      grid-column: 1 / -1;
      position: relative;
      height: 1lh;
      span {
        position: absolute;
        display: flex;
        justify-content: center;
        width: 0;
      }
    }
    .endpoint {
      display: grid;
      min-width: 0;
      &:has(input) {
        border-bottom: 1px solid color-mix(in srgb, currentColor 30%, transparent);
      }
      > * {
        grid-area: 1 / 1;
      }
      .formatted {
        align-self: center;
        text-align: center;
        padding-inline: 0.25em;
        pointer-events: none;
      }
      &:focus-within .formatted {
        visibility: hidden;
      }
      &:not(:focus-within) input {
        opacity: 0;
      }
    }
    input {
      box-sizing: content-box;
      min-width: calc(100% - 0.5em);
      padding: 0.25em;
      border: 0;
      border-radius: 0;
      background: var(--range-slider-input-bg, transparent);
      color: inherit;
      font: inherit;
      font-variant-numeric: tabular-nums;
      box-shadow: none;
      appearance: textfield;
    }
    input::-webkit-inner-spin-button,
    input::-webkit-outer-spin-button {
      appearance: none;
      margin: 0;
    }
    input:focus-visible {
      outline: 2px solid var(--range-color);
      outline-offset: 2px;
    }
    &:has(.thumb:disabled) :is(.rail, .thumb, input) {
      cursor: not-allowed;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .range-slider .thumb .knob {
      transition: none;
    }
  }
  @media (forced-colors: active) {
    .range-slider {
      --range-color: Highlight;
      --range-slider-track: GrayText;
      --range-slider-thumb: Canvas;
      .track,
      .knob {
        forced-color-adjust: none;
      }
    }
  }
</style>
