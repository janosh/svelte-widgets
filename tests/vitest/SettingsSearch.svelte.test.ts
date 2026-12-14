import { SettingsSearch } from '#lib'
import type { SettingsSearchLabels } from '#lib/labels.ts'
import { tick } from 'svelte'
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test'
import { escape_layer } from '#lib/attachments/shared.ts'
import { click, doc_query, escape_key, raw_snippet, render } from './index'
import { type_search_text } from './MultiSelect.test-utils'
import SettingsSearchHarness from './SettingsSearchHarness.svelte'

const setting_row = (key: string) => doc_query(`[data-key="${key}"]`)
// Filtering marks its own attribute, so `hidden` stays whatever the caller set it to
const filtered_out = (element: Element) => element.hasAttribute(`data-search-hidden`)

const mount_harness = async (
  props: { trigger?: `inline` | `icon`; initial_query?: string } = {},
): Promise<void> => {
  render(SettingsSearchHarness, props)
  await tick()
}

const mounted_search = async () => {
  await mount_harness()
  const input = doc_query<HTMLInputElement>(`input[type="search"]`)
  const [appearance, camera] = document.querySelectorAll<HTMLDetailsElement>(`details`)
  return { input, appearance, camera }
}

describe(`SettingsSearch`, () => {
  // true = filtered out. Headings reveal what they hold even though no row repeats their
  // words, and a keyed wrapper matched by its own label never hides its nested rows.
  test.each<[string, string, Record<string, boolean>]>([
    [
      `labels`,
      `radius`,
      {
        appearance: false,
        camera: true,
        atom_radius: false,
        color_scheme: true,
        'chart-legend': false,
        units: true,
      },
    ],
    [
      `descriptions`,
      `motion inertia`,
      { appearance: true, camera: false, rotation_damping: false, zoom_speed: true },
    ],
    [
      `group titles`,
      `camera`,
      { appearance: true, camera: false, rotation_damping: false, zoom_speed: false },
    ],
    // a non-collapsible group is a <fieldset> whose title sits in its <legend>
    [
      `static group titles`,
      `units`,
      { appearance: true, units: false, length_unit: false },
    ],
    [`static group rows`, `length`, { camera: true, units: false, length_unit: false }],
    [`section titles`, `atoms`, { appearance: false, camera: true, atom_radius: false }],
    [`a nested wrapper's label`, `rotation axes`, { rotation: false, rotation_x: false }],
    [`neither end of a nesting`, `sphere`, { rotation: true, rotation_x: true }],
  ])(`matches %s (query=%j)`, async (_, query, expected) => {
    const { input, appearance, camera } = await mounted_search()
    await type_search_text(query, input)
    const units = doc_query(`fieldset.settings-group`)
    const groups: Record<string, Element> = { appearance, camera, units }
    const actual = Object.keys(expected).map((name) => [
      name,
      filtered_out(groups[name] ?? setting_row(name)),
    ])
    expect(Object.fromEntries(actual)).toEqual(expected)
  })

  // Markup splits words across lines and nodes, and plain queries ignore diacritics as
  // in FindBar, CommandMenu and MultiSelect
  test.each([
    [`Damping\n      range`, `damping range`],
    [`Résumé  spacing`, `resume spacing`],
    [`Résumé spacing`, `résumé`],
  ])(`row text %j matches query %j`, async (text, query) => {
    const { input } = await mounted_search()
    const row = setting_row(`atom_radius`)
    row.textContent = text
    await type_search_text(query, input)
    await vi.waitFor(() => expect(filtered_out(row)).toBe(false))
  })

  test(`a matching group title opens its collapsed group`, async () => {
    const { input, camera } = await mounted_search()
    expect(camera.open).toBe(false)
    await type_search_text(`camera`, input)
    expect(camera.open).toBe(true)
  })

  test(`reuses its search index and refreshes changed text, metadata and rows`, async () => {
    const { input } = await mounted_search()
    await type_search_text(`radius`, input)
    const root = doc_query(`.settings-rows`)
    const discover = vi.spyOn(root, `querySelectorAll`)
    await type_search_text(`damping`, input)
    expect(discover).not.toHaveBeenCalled()

    const row = setting_row(`atom_radius`)
    row.textContent = `Damping range`
    await vi.waitFor(() => expect(filtered_out(row)).toBe(false))
    row.textContent = `Bond width`
    await vi.waitFor(() => expect(filtered_out(row)).toBe(true))
    row.dataset.label = `Damping strength`
    await vi.waitFor(() => expect(filtered_out(row)).toBe(false))

    const added = document.createElement(`div`)
    added.textContent = `Other curve`
    discover.mockClear()
    row.parentElement?.append(added)
    await vi.waitFor(() => expect(discover).toHaveBeenCalled())
    added.className = `setting`
    await vi.waitFor(() => expect(filtered_out(added)).toBe(true))
    added.textContent = `Damping curve`
    await vi.waitFor(() => expect(filtered_out(added)).toBe(false))
  })

  // the harness mounts Appearance open and Camera closed; the second case flips both first
  test.each([
    [true, false],
    [false, true],
  ])(
    `Escape clears filtering and restores open state (appearance=%s, camera=%s)`,
    async (appearance_open, camera_open) => {
      const { input, appearance, camera } = await mounted_search()
      appearance.open = appearance_open
      camera.open = camera_open
      for (const group of [appearance, camera]) group.dispatchEvent(new Event(`toggle`))

      await type_search_text(`damping`, input)
      expect([filtered_out(appearance), camera.open]).toEqual([true, true])

      input.focus()
      input.dispatchEvent(escape_key())
      await tick()
      expect(input.value).toBe(``)
      expect([appearance, camera].map(filtered_out)).toEqual([false, false])
      expect([appearance.open, camera.open]).toEqual([appearance_open, camera_open])
      // the caller-hidden color scheme row is never unhidden
      expect([...document.querySelectorAll(`[hidden]`)]).toEqual([
        setting_row(`color_scheme`),
      ])
    },
  )

  // One Escape path, the focused field's layer: it leaves IME composition alone, and with
  // nothing to clear (inline, empty) it passes the key on to an older layer such as a
  // dialog around the settings. An async handler would claim every key, its Promise truthy.
  test.each<[string, string, KeyboardEventInit, string, number]>([
    [`plain Escape clears the query`, `damping`, {}, ``, 0],
    [
      `a composing Escape keeps the query`,
      `damping`,
      { isComposing: true },
      `damping`,
      0,
    ],
    [`Escape in an empty field passes on to older layers`, ``, {}, ``, 1],
  ])(`%s`, async (_desc, text, init, expected_query, outer_calls) => {
    const outer = vi.fn(() => true)
    onTestFinished(escape_layer(outer))
    const { input } = await mounted_search()
    await type_search_text(text, input)
    input.focus()

    // the key still reaches the input's own listeners
    const on_input_keydown = vi.fn()
    input.addEventListener(`keydown`, on_input_keydown)
    const event = escape_key(init)
    input.dispatchEvent(event)
    await tick()

    expect(on_input_keydown).toHaveBeenCalledOnce()
    expect(input.value).toBe(expected_query)
    expect(event.defaultPrevented).toBe(text !== `` && !init.isComposing)
    expect(outer).toHaveBeenCalledTimes(outer_calls)
  })

  test(`leaves rows the caller hides after mount alone`, async () => {
    const { input, camera } = await mounted_search()
    const zoom_speed = setting_row(`zoom_speed`)
    expect(zoom_speed.hidden).toBe(false)

    await click(`[data-testid="hide-zoom-speed"]`)
    expect(zoom_speed.hidden).toBe(true)

    // An idle (empty-query) refresh must not replay a stale baseline back over the caller
    setting_row(`rotation_damping`).append(document.createComment(``))
    await new Promise((resolve) => void queueMicrotask(() => resolve(null)))
    expect(zoom_speed.hidden).toBe(true)

    // ...nor may a match drag it back into view
    await type_search_text(`zoom speed`, input)
    expect(zoom_speed.hidden).toBe(true)
    expect(filtered_out(camera)).toBe(true)
    expect(doc_query(`[role="status"]`).textContent).toContain(`No settings match`)

    await type_search_text(``, input)
    expect(zoom_speed.hidden).toBe(true)
  })

  test(`matches section rows without data-key and keeps forced groups open across queries`, async () => {
    const { input, appearance, camera } = await mounted_search()
    const segments = doc_query(`section.grid > label:not([data-key])`)
    const surface_quality = doc_query(`section.grid > .setting:not([data-key])`)

    await type_search_text(`sphere`, input)
    const nodes = [segments, surface_quality, appearance, setting_row(`atom_radius`)]
    expect(nodes.map(filtered_out)).toEqual([false, true, false, true])

    // search opens the collapsed Camera section; typing on must not drop that state, not
    // an instant, which is what re-running the whole attachment per keystroke did
    await type_search_text(`damping`, input)
    expect(camera.open).toBe(true)
    const open_writes: boolean[] = []
    const observer = new MutationObserver(() => open_writes.push(camera.open))
    observer.observe(camera, { attributes: true, attributeFilter: [`open`] })
    await type_search_text(`damping `, input)
    observer.disconnect()
    expect([open_writes, camera.open, filtered_out(segments)]).toEqual([[], true, true])

    // a group the user collapses mid-search stays shut through refreshes for DOM changes
    // elsewhere (a live value readout), and opens again only for a new query
    camera.open = false
    const atom_radius = setting_row(`atom_radius`)
    atom_radius.append(` (damping 0.8)`)
    await vi.waitFor(() => expect(filtered_out(atom_radius)).toBe(false))
    expect(camera.open).toBe(false)
    await type_search_text(`damp`, input)
    expect(camera.open).toBe(true)

    await type_search_text(``, input)
    expect([camera.open, filtered_out(segments)]).toEqual([false, false])
  })

  // A pane with no room for a standing field parks a magnifier in the corner instead
  test(`trigger="icon" opens on click and collapses back to the trigger on Escape`, async () => {
    await mount_harness({ trigger: `icon` })
    expect(document.querySelector(`input[type="search"]`)).toBeNull()

    await click(`.open-search`)
    const input = doc_query<HTMLInputElement>(`input[type="search"]`)
    expect(document.activeElement).toBe(input)
    expect(input.getAttribute(`aria-label`)).toBe(`Search settings`)

    await type_search_text(`damping`, input)
    expect(filtered_out(setting_row(`zoom_speed`))).toBe(true)

    input.dispatchEvent(escape_key())
    await tick()
    expect(document.querySelector(`input[type="search"]`)).toBeNull()
    expect(document.activeElement).toBe(doc_query(`.open-search`))
    expect(filtered_out(setting_row(`zoom_speed`))).toBe(false)
  })

  // emptying the query must never collapse the field under the cursor: deriving open
  // state from `query` alone breaks the first case, dropping focus on clear the second
  test.each([
    {
      name: `opened by the trigger and cleared by typing`,
      initial_query: ``,
      open: () => click(`.open-search`),
      clear: (input: HTMLInputElement) => type_search_text(``, input),
    },
    {
      // a query the user never typed: a restored session, or a deep link
      name: `opened by an initial query and cleared by the button`,
      initial_query: `radius`,
      open: async () => {},
      clear: () => click(`.clear-search`),
    },
  ])(`trigger="icon" stays open when $name`, async ({ initial_query, open, clear }) => {
    await mount_harness({ trigger: `icon`, initial_query })
    await open()
    await tick()
    const input = doc_query<HTMLInputElement>(`input[type="search"]`)
    await type_search_text(`radius`, input)

    await clear(input)
    await tick()

    expect(document.querySelector(`input[type="search"]`)).toBe(input)
    expect(input.value).toBe(``)
    expect(document.activeElement).toBe(input)
    expect(document.querySelector(`.open-search`)).toBeNull()
  })

  test(`shows a status message for no matches and offers a clear button`, async () => {
    const { input, appearance, camera } = await mounted_search()
    await type_search_text(`unobtainium`, input)

    expect([appearance, camera].map(filtered_out)).toEqual([true, true])
    const status = doc_query(`[role="status"]`)
    expect(status.textContent).toContain(`No settings match “unobtainium”.`)

    // the glyph-only clear button's title (hover tooltip) mirrors its aria-label
    const clear_btn = doc_query<HTMLButtonElement>(`.clear-search`)
    expect([clear_btn.getAttribute(`aria-label`), clear_btn.title]).toEqual([
      `Clear settings search`,
      `Clear settings search`,
    ])
    await click(clear_btn)
    expect(input.value).toBe(``)
    // the button unmounts on clear, so focus has to land back in the field
    expect(document.activeElement).toBe(input)
    // the live region stays mounted and visible while its text clears
    expect(document.querySelector(`[role="status"]`)).toBe(status)
    expect(status.hidden).toBe(false)
    expect(status.textContent).toBe(``)
  })

  // mounted bare rather than through the harness, which forwards no `labels`. A non-empty
  // query opens the field in both modes, so every key renders: `search` as the inline
  // <label> or the icon mode's input aria-label, and `no_matches` receives the query.
  const new_label = `⟦label⟧`
  const label_cases = {
    search: { search: new_label },
    search_placeholder: { search_placeholder: new_label },
    clear_search: { clear_search: new_label },
    no_matches: { no_matches: (query) => (query === `radius` ? new_label : ``) },
  } satisfies Record<keyof SettingsSearchLabels, Partial<SettingsSearchLabels>>
  test.each(
    Object.entries(label_cases).flatMap(([key, labels]) =>
      ([`inline`, `icon`] as const).map((trigger) => [key, trigger, labels] as const),
    ),
  )(
    `labels.%s replaces its built-in text with trigger=%s`,
    async (_key, trigger, labels) => {
      render(SettingsSearch, {
        query: `radius`,
        trigger,
        labels,
        children: raw_snippet(`<div></div>`),
      })
      await tick()
      expect(document.body.innerHTML).toContain(new_label)
    },
  )
})
