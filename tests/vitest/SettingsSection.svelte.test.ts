import { SettingsSection } from '#lib'
import { tick } from 'svelte'
import { assert, describe, expect, test } from 'vite-plus/test'
import {
  active_in,
  click,
  doc_query,
  render,
  raw_snippet,
  tree_query,
  tree_target,
} from './index'
import SettingsSectionRerenderHarness from './SettingsSectionRerenderHarness.svelte'

type SettingValues = Record<string, unknown>

// A section whose caller writes reference values back, the way a real settings pane does
const mount_tracked_section = (
  initial: SettingValues,
  children: string,
  reset_values?: SettingValues,
  target: HTMLElement = document.body,
) => {
  let current_values = $state<SettingValues>({ ...initial })
  const defaults = reset_values ?? initial
  const reset_calls: string[] = []
  render(
    SettingsSection,
    {
      title: `Atoms`,
      get changed_keys() {
        return Object.keys({ ...defaults, ...current_values }).filter(
          (key) =>
            Object.hasOwn(defaults, key) !== Object.hasOwn(current_values, key) ||
            defaults[key] !== current_values[key],
        )
      },
      children: raw_snippet(children),
      on_reset_key: (key: string) => {
        reset_calls.push(key)
        const next_values = { ...current_values }
        if (Object.hasOwn(defaults, key)) next_values[key] = defaults[key]
        else Reflect.deleteProperty(next_values, key)
        current_values = next_values
      },
    },
    target,
  )
  return {
    reset_calls,
    get values() {
      return current_values
    },
    set values(next: SettingValues) {
      current_values = next
    },
  }
}

describe(`SettingsSection`, () => {
  test(`renders content with unique aria-labelledby targets`, () => {
    for (const title of [`A`, `B`]) {
      render(SettingsSection, { title, children: raw_snippet(`<i>${title} content</i>`) })
    }
    const headings = [...document.querySelectorAll(`h4`)]
    const sections = [...document.querySelectorAll(`section`)]
    const texts = (nodes: Element[]) => nodes.map((node) => node.textContent?.trim())
    expect([texts(headings), texts(sections)]).toEqual([
      [`A`, `B`],
      [`A content`, `B content`],
    ])
    const ids = headings.map(({ id }) => id)
    expect(ids[0]).toMatch(/^settings-section-title-/u)
    expect(ids[0]).not.toBe(ids[1])
    expect(sections.map((node) => node.getAttribute(`aria-labelledby`))).toEqual(ids)
  })

  test(`hides reset controls when no reset callback is available`, () => {
    render(SettingsSection, {
      title: `A`,
      changed_keys: [`radius`],
      children: raw_snippet(`<label data-key="radius"><input></label>`),
    })
    expect(document.querySelector(`.setting-reset-button`)).toBeNull()
    expect(doc_query(`[data-key="radius"]`).classList).not.toContain(`setting-resettable`)
  })

  test(`uses caller-supplied changed keys and gives section reset precedence`, async () => {
    let changed_keys = $state<string[]>([])
    const calls: string[] = []
    render(SettingsSection, {
      title: `Values`,
      get changed_keys() {
        return changed_keys
      },
      on_reset: () => {
        calls.push(`section`)
        changed_keys = []
      },
      on_reset_key: (key: string) => calls.push(key),
      children: raw_snippet(`<label data-key="nested"><input></label>`),
    })
    expect(document.querySelector(`.reset-button`)).toBeNull()
    changed_keys = [`nested`]
    await tick()
    expect(document.querySelector(`.setting-reset-button`)).not.toBeNull()
    await click(`.settings-section-heading .reset-button`)
    expect(calls).toEqual([`section`])
    expect(document.querySelector(`.reset-button`)).toBeNull()
  })

  // `open`: in a widget's shadow root, whose focus document.activeElement shows as the host
  test.each([`light`, `open`] as const)(
    `section reset without on_reset restores changed keys, deletes added ones, keeps focus (%s DOM)`,
    async (mode) => {
      const target = tree_target(mode)
      const tracked = mount_tracked_section(
        { radius: 3, temporary: true },
        `<div>
          <label data-key="radius"><span>Radius</span><input></label>
          <label data-key="temporary"><span>Temporary</span><input></label>
        </div>`,
        { radius: 1 },
        target,
      )

      expect(target.querySelectorAll(`.setting-reset-button`)).toHaveLength(2)
      const reset = tree_query(target, `.settings-section-heading .reset-button`)
      reset.focus()
      await click(reset)

      expect(tracked.values).toStrictEqual({ radius: 1 })
      expect(tracked.reset_calls).toEqual([`radius`, `temporary`])
      expect(target.querySelector(`.reset-button`)).toBeNull()
      // the focused section button unmounted, so focus lands on the first control
      expect(active_in(target)).toBe(tree_query(target, `[data-key="radius"] input`))
    },
  )

  test.each<[string, string, SettingValues, SettingValues]>([
    [`existing key`, `Radius`, { radius: 1, palette: `warm` }, { radius: 2 }],
    [`new key`, `Temporary`, { radius: 1 }, { temporary: undefined }],
    [
      `underscored key`,
      `Same size`,
      { same_size_atoms: false },
      { same_size_atoms: true },
    ],
  ])(`resets %s to its mounted state`, async (_, label, initial, change) => {
    const [key] = Object.keys(change)
    const tracked = mount_tracked_section(
      initial,
      `<div>
        <label data-key="radius"><span>Radius</span><input></label>
        <label data-key="palette"><span>Palette</span><select></select></label>
        <label data-key="temporary"><span>Temporary</span><input></label>
        <label data-key="same_size_atoms"><span>Same size</span><input type="checkbox"></label>
      </div>`,
    )

    tracked.values = { ...tracked.values, ...change }
    await tick()
    expect(document.querySelectorAll(`.setting-reset-button`)).toHaveLength(1)
    const button = doc_query(`[data-key="${key}"] .setting-reset-button`)
    expect([
      button.getAttribute(`aria-label`),
      button.querySelector(`svg`)?.getAttribute(`viewBox`),
    ]).toEqual([`Reset ${label} to default`, `0 0 24 24`])
    await click(button)

    expect(tracked.reset_calls).toEqual([key])
    // strict, so a new key left behind as `undefined` instead of deleted fails
    expect(tracked.values).toStrictEqual(initial)
    expect(document.querySelector(`.setting-reset-button`)).toBeNull()
    expect(document.querySelector(`.reset-button`)).toBeNull()
  })

  // Row text skips controls (incl. option/textarea text and nested fieldsets), but keeps the
  // legend of a fieldset that is the row; data-label wins.
  test.each([
    [
      `Atom radius scale`,
      `<label data-key="k">  Atom\n <b>radius</b>\t scale <input><input></label>`,
    ],
    [
      `Palette`,
      `<label data-key="k"><span>Palette</span><select><option>Jmol</option></select></label>`,
    ],
    [`Notes tail`, `<label data-key="k">Notes<textarea>draft</textarea> tail</label>`],
    [
      `Bonds mode`,
      `<div data-key="k"><span>Bonds <button>?</button></span><button>Go</button> mode</div>`,
    ],
    [
      `Info tip`,
      `<label data-key="k">Info <span class="tooltip">tip</span><!-- x --><input></label>`,
    ],
    [
      `Color`,
      `<div data-key="k"><span>Color</span><select></select><fieldset><legend>Bond color</legend><input><small>Invalid</small></fieldset></div>`,
    ],
    [
      `Edge color`,
      `<fieldset data-key="k"><legend>Edge color</legend><input></fieldset>`,
    ],
    [
      `Custom name`,
      `<label data-key="k" data-label=" Custom\n name "><span>Ignored</span><input></label>`,
    ],
  ])(`derives row label %j`, (label, html) => {
    render(SettingsSection, {
      title: `Atoms`,
      changed_keys: [`k`],
      on_reset_key: () => undefined,
      children: raw_snippet(html),
    })
    expect(doc_query(`.setting-reset-button`).getAttribute(`aria-label`)).toBe(
      `Reset ${label} to default`,
    )
    const input = document.querySelector(`label[data-key] input`)
    if (input) expect(input.getAttribute(`aria-label`)).toBe(label)
  })

  // descriptions are searchable text and tooltips, never inline: no toggle, nothing appended
  test(`renders no description text or toggle, and keeps nested rows' generated labels`, async () => {
    render(SettingsSection, {
      title: `Pointer sensitivity`,
      children: raw_snippet(`
          <div data-key="wrapper">
            <label data-key="rotate_speed" data-description="Pointer rotation speed"><span>Rotate speed</span><input></label>
            <section class="settings-section"><label data-key="nested" data-description="Nested description"><input aria-label="Nested label" data-auto-label="Nested label"><input aria-label="Nested label" data-auto-label="Nested label"></label></section>
          </div>
        `),
    })
    expect(document.querySelectorAll(`.settings-section-heading button`)).toHaveLength(0)
    expect(document.body.textContent).not.toContain(`Pointer rotation speed`)
    const nested_controls = [...document.querySelectorAll(`[data-key="nested"] input`)]
    expect(nested_controls.map((control) => control.getAttribute(`aria-label`))).toEqual([
      `Nested label`,
      `Nested label`,
    ])

    // Cleaning up a keyed wrapper must leave nested rows' generated labels intact too.
    doc_query(`[data-key="wrapper"]`).removeAttribute(`data-key`)
    await tick()
    expect(
      nested_controls.map((control) => control.getAttribute(`data-auto-label`)),
    ).toEqual([`Nested label`, `Nested label`])
    expect(doc_query(`[data-key="rotate_speed"] input`).getAttribute(`aria-label`)).toBe(
      `Rotate speed`,
    )
  })

  // two keys overridden, one omitted, so both halves of the merge run
  test(`labels reword the section and row reset buttons`, async () => {
    render(SettingsSection, {
      title: `Atoms`,
      changed_keys: [`radius`],
      on_reset_key: () => undefined,
      labels: {
        reset_section: (section_title: string) => `${section_title} zurücksetzen`,
        reset_key: (setting_key: string) => `${setting_key} zurücksetzen`,
      },
      children: raw_snippet(
        `<label data-key="radius"><span>Radius</span><input value="2"></label>`,
      ),
    })

    const names = (node: Element) =>
      [`title`, `aria-label`].map((attribute) => node.getAttribute(attribute))
    const reset = doc_query(`.settings-section-heading .reset-button`)
    expect([reset.textContent?.trim(), ...names(reset)]).toEqual([
      `Reset`,
      `Atoms zurücksetzen`,
      `Atoms zurücksetzen`,
    ])
    // the per-row reset button injected by on_reset_key reads from labels too
    const row_reset = doc_query(`.setting-reset-button`)
    expect(names(row_reset)).toEqual([`Radius zurücksetzen`, `Radius zurücksetzen`])

    // Svelte updates reactive label text in place, without replacing the element.
    doc_query(`[data-key="radius"] > span`).childNodes[0].nodeValue = `Atom radius`
    await tick()
    expect([
      ...names(row_reset),
      doc_query(`[data-key="radius"] input`).getAttribute(`aria-label`),
    ]).toEqual([`Atom radius zurücksetzen`, `Atom radius zurücksetzen`, `Atom radius`])
  })

  // Pressing the reset button removes it, which used to drop focus to <body>.
  test.each([`light`, `open`] as const)(
    `keyboard reset moves focus to the row's control instead of losing it (%s DOM)`,
    async (mode) => {
      const target = tree_target(mode)
      const tracked = mount_tracked_section(
        { radius: 2 },
        `<label data-key="radius"><span>Radius</span><input value="2"></label>`,
        { radius: 1 },
        target,
      )
      const button = tree_query(target, `.setting-reset-button`)
      button.focus()
      await click(button)

      expect(tracked.values.radius).toBe(1)
      expect(target.querySelector(`.setting-reset-button`)).toBeNull()
      expect(active_in(target)).toBe(tree_query(target, `[data-key="radius"] input`))
    },
  )

  test(`reserves reset gutters for every keyed row, before and after edits`, async () => {
    const tracked = mount_tracked_section(
      { radius: 1 },
      `<div><label data-key="radius"><span>Radius</span><input type="range"></label><label data-key="unknown">Unchanged<input></label></div>`,
    )
    const row = doc_query(`[data-key="radius"]`)
    for (const radius of [1, 2, 1]) {
      tracked.values = { radius }
      await tick()
      expect(row.classList).toContain(`setting-resettable`)
      expect(Boolean(row.querySelector(`.setting-reset-button`))).toBe(radius !== 1)
      expect(doc_query(`[data-key="unknown"]`).classList).toContain(`setting-resettable`)
    }
    tracked.values = {}
    await tick()
    expect(row.classList).toContain(`setting-resettable`)
  })

  test(`refreshes replaced controls, changed keys, and remounted rows`, async () => {
    render(SettingsSectionRerenderHarness, {})

    const settings_row = (): HTMLElement | null =>
      document.querySelector<HTMLElement>(`[data-generation]`)
    const row_query = (selector: string) => settings_row()?.querySelector(selector)
    const expect_single_enhancement = (): void => {
      expect(settings_row()?.querySelectorAll(`.setting-reset-button`)).toHaveLength(1)
    }

    await click(`[data-testid="change-radius"]`)
    expect_single_enhancement()
    expect(row_query(`input`)?.getAttribute(`aria-label`)).toBe(`Radius`)

    // same reset button, not a replacement: new changed_keys and a new input re-enhance the
    // row in place instead of tearing its reset button off and back on
    const radius_reset = row_query(`.setting-reset-button`)
    const slider = row_query(`input`)
    assert(slider instanceof HTMLInputElement)
    slider.value = `3`
    slider.dispatchEvent(new Event(`input`, { bubbles: true }))
    await tick()
    expect(row_query(`.setting-reset-button`)).toBe(radius_reset)
    const previous_input = row_query(`input`)
    await click(`[data-testid="replace-input"]`)
    expect(row_query(`input`)).not.toBe(previous_input)
    expect(row_query(`.setting-reset-button`)).toBe(radius_reset)
    expect(row_query(`input`)?.getAttribute(`aria-label`)).toBe(`Radius`)
    expect_single_enhancement()

    await click(`[data-testid="change-key"]`)
    expect(settings_row()?.dataset.key).toBe(`diameter`)
    expect(row_query(`.setting-reset-button`)?.getAttribute(`aria-label`)).toBe(
      `Reset Radius to default`,
    )
    await click(row_query(`.setting-reset-button`))
    expect(row_query(`.setting-reset-button`)).toBeNull()
    expect(document.querySelector(`.reset-button`)).not.toBeNull()

    await click(`[data-testid="change-key"]`)
    expect_single_enhancement()

    const previous_row = settings_row()
    await click(`[data-testid="replace-radius"]`)
    expect(settings_row()).not.toBe(previous_row)
    expect_single_enhancement()

    await click(`[data-testid="toggle-radius"]`)
    expect(settings_row()).toBeNull()
    await click(`[data-testid="toggle-radius"]`)
    expect_single_enhancement()

    await click(row_query(`.setting-reset-button`))
    expect(row_query(`.setting-reset-button`)).toBeNull()
    expect(document.querySelector(`.reset-button`)).toBeNull()
  })
})
