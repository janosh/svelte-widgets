import { foods, languages, octicons } from '#site/options.ts'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { box_of, goto, reload } from './helpers.ts'

async function open_portal_modal(page: Page): Promise<Locator> {
  await goto(page, `/portal`)
  await page.getByRole(`button`, { name: `Open Modal` }).click()
  return page.locator(`div.modal-content.modal`)
}

const open_portalled = (page: Page): Locator =>
  page.locator(`body > ul.options:not(.hidden)`)

const store_binding_input = `#store-binding input[placeholder='Select colors...']`

async function goto_persistent(page: Page): Promise<void> {
  await goto(page, `/persistent`)
  await expect(page.locator(`#languages input[autocomplete]`)).toBeVisible()
  await expect(page.locator(store_binding_input)).toBeVisible()
}

// Issue #309: Array cloning by reactive wrappers (stores, Superforms) caused infinite loops
// https://github.com/janosh/svelte-widgets/issues/309
test(`array cloning infinite loop prevention (issue #309)`, async ({ page }) => {
  await goto_persistent(page)

  const input = page.locator(store_binding_input)
  await input.focus()
  await input.press(`ArrowDown`)
  await input.press(`Enter`)

  const status = page.locator(`#store-binding-status`)
  await expect(status.locator(`text=✅ Fixed`)).toBeVisible()
  await expect(status.locator(`text=⚠️ Regression`)).not.toBeVisible()
  await expect(status).toContainText(/Modified: \d times/u) // fewer than 10 updates
})

// https://github.com/janosh/svelte-widgets/issues/289
test(`programmatic focus opens dropdown`, async ({ page }) => {
  await goto(page, `/ui`)
  const input = page.locator(`#foods input[autocomplete]`)
  const dropdown = page.locator(`#foods div.multiselect > ul.options`)
  await expect(dropdown).toBeHidden()
  // raw DOM calls: locator.focus() would bypass the component's .focus() override
  await input.evaluate((element: HTMLInputElement) => element.focus())
  await expect(dropdown).toBeVisible()
  await input.evaluate((element: HTMLInputElement) => element.blur())
  await expect(dropdown).toBeHidden()
})

// https://github.com/janosh/svelte-widgets/issues/423
test(`retain-focus keeps input focused after mouse selection`, async ({ page }) => {
  await goto(page, `/ui`)
  const input = page.locator(`#retain-focus input[autocomplete]`)
  const dropdown = page.locator(`#retain-focus ul.options`)

  await input.click()
  await expect(input).toBeFocused()
  await expect(dropdown).toBeVisible()

  await dropdown.getByRole(`option`, { name: `Svelte`, exact: true }).click()
  await expect(dropdown).toBeHidden()
  await expect(input).toBeFocused()

  await page.keyboard.type(`r`)
  await expect(dropdown.getByRole(`option`, { name: `React`, exact: true })).toBeVisible()
})

// https://github.com/janosh/svelte-widgets/issues/111 and 357
test(`arrow keys loop through all options, ignoring mouseover until the pointer moves`, async ({
  page,
}) => {
  await goto(page, `/ui`)
  const input = page.locator(`#foods input[autocomplete]`)
  await input.click()
  await expect(input).toBeFocused()
  // without a portal, the dropdown renders inside the component, not in body
  await expect(page.locator(`#foods > div.multiselect > ul.options`)).toBeVisible()
  await expect(open_portalled(page)).toHaveCount(0)

  const options = page.locator(`#foods ul.options > li`)
  const active_option = page.locator(`#foods ul.options > li.active`)
  for (const expected_fruit of [...foods, foods[0]]) {
    await input.press(`ArrowDown`)
    await expect(active_option).toHaveText(expected_fruit)
  }
  await input.press(`ArrowUp`)
  await expect(active_option).toHaveText(foods.at(-1) ?? ``)

  // keyboard navigation scrolls rows under a still pointer, which fires mouseover
  await options.first().dispatchEvent(`mouseover`)
  await expect(active_option).toHaveText(foods.at(-1) ?? ``)
  await options.nth(4).hover()
  await expect(active_option).toHaveText(foods[4])
  // Safari fires mousemove for it too, shortly after the scroll
  for (const expected_fruit of foods.slice(5, 20)) {
    await input.press(`ArrowDown`)
    await expect(active_option).toHaveText(expected_fruit)
  }
  await page.waitForTimeout(300)
  await expect(active_option).toHaveText(foods[19])
})

test(`validates and retains its selected state in sessionStorage across reloads`, async ({
  page,
}) => {
  await goto_persistent(page)
  const stored = () => page.evaluate(() => sessionStorage.getItem(`languages`))
  const selected = page.locator(`#languages ul.selected > li`)
  const defaults = [`Python`, `TypeScript`, `C`, `Haskell`]
  await expect.poll(stored).toBe(JSON.stringify(defaults)) // nothing stored yet
  for (const [value, expected] of [
    [`[]`, []],
    [`["Ruby"]`, [`Ruby`]],
    [`invalid JSON`, defaults],
    [`42`, defaults],
    [`["Python", 42]`, defaults],
    [`["Unknown language"]`, defaults],
  ] as const) {
    await page.evaluate((text) => sessionStorage.setItem(`languages`, text), value)
    await reload(page)
    await expect.poll(stored, value).toBe(JSON.stringify(expected))
    await expect(selected).toHaveCount(expected.length)
  }

  await page.click(`#languages input[autocomplete]`)
  await page.locator(`#languages ul.options li:has-text("Ruby")`).first().click()
  await reload(page)
  await expect(selected).toContainText([...defaults, `Ruby`])
})

// https://github.com/janosh/svelte-widgets/issues/176
test(`browser drag reorders selected options`, async ({ page }) => {
  await goto_persistent(page)
  const selected = page.locator(`#languages ul.selected`)
  await expect(selected).toHaveText(`1  Python 2  TypeScript 3  C 4  Haskell`)

  const chips = selected.locator(`li`)
  await chips.nth(0).dragTo(chips.nth(1))

  await expect(selected).toHaveText(`1  TypeScript 2  Python 3  C 4  Haskell`)
})

test.describe(`portal feature`, () => {
  test(`dropdowns in modal render in body when portal is active`, async ({ page }) => {
    const modal_content = await open_portal_modal(page)
    const open_dropdown = open_portalled(page)
    for (const [placeholder, label] of [
      [`Choose languages...`, languages[0]],
      [`Choose octicons...`, octicons[0]],
    ]) {
      const multiselect = modal_content.locator(
        `div.multiselect:has(input[placeholder='${placeholder}'])`,
      )
      await multiselect.locator(`input[placeholder='${placeholder}']`).click()

      await expect(open_dropdown).toContainText(label)
      await expect(multiselect.locator(`> ul.options`)).not.toBeAttached()

      await open_dropdown.getByRole(`option`, { name: label, exact: true }).click()
      // clicks inside the portalled list must not count as clicks outside the component
      // https://github.com/janosh/svelte-widgets/issues/336
      await expect(open_dropdown).toBeVisible()
      await expect(
        modal_content.getByRole(`button`, { name: `Remove ${label}` }),
      ).toBeVisible()

      await page.keyboard.press(`Escape`)
      await expect(open_dropdown).toBeHidden()
      await expect(modal_content).toBeVisible()
    }
    await page.getByRole(`button`, { name: `Close Modal` }).click()
    await expect(modal_content).toBeHidden()
  })

  test(`portalled dropdown tracks trigger after nested scroll and resize`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 900, height: 700 })
    const modal_content = await open_portal_modal(page)
    const wrapper = modal_content.locator(
      `div.multiselect:has(input[placeholder='Choose languages...'])`,
    )
    await modal_content.evaluate((modal: HTMLElement) => {
      modal.style.cssText += `max-height: 220px; overflow-y: auto`
      const spacer = document.createElement(`div`)
      spacer.style.height = `120px`
      modal.querySelector(`div.multiselect`)?.before(spacer)
    })
    await wrapper.locator(`input[placeholder]`).click()
    const dropdown = open_portalled(page)
    await expect(dropdown).toContainText(languages[0])

    const expect_aligned = (viewport_width: number) =>
      expect(async () => {
        const [anchor, list] = [await box_of(wrapper), await box_of(dropdown)]
        // auto placement may flip the dropdown above the trigger, so measure the gap on
        // whichever edge the portal chose
        const gap =
          (await dropdown.getAttribute(`data-placement`)) === `top`
            ? anchor.y - list.y - list.height
            : list.y - anchor.y - anchor.height
        expect(Math.abs(gap)).toBeLessThanOrEqual(10)
        expect(Math.abs(list.x - anchor.x)).toBeLessThanOrEqual(2)
        expect(Math.abs(list.width - anchor.width)).toBeLessThanOrEqual(2)
        expect(list.y).toBeGreaterThanOrEqual(0)
        expect(list.x + list.width).toBeLessThanOrEqual(viewport_width + 1)
      }).toPass({ timeout: 5000 })

    await expect_aligned(900)
    const before = await box_of(wrapper)
    await modal_content.evaluate((modal) => (modal.scrollTop = 80))
    expect((await box_of(wrapper)).y).toBeLessThan(before.y)
    await expect_aligned(900)
    await page.setViewportSize({ width: 760, height: 620 })
    await expect_aligned(760)
  })
})

// Windowing needs real layout (happy-dom reports zero heights). The internal /multiselect-virtual-list
// page mounts 2000 options, which MultiSelect pins to the default 30px item_height.
test(`virtual_list keeps the active option in view and re-windows the 2000-option list on scroll`, async ({
  page,
}) => {
  await goto(page, `/multiselect-virtual-list`)
  const options_list = page.locator(`.virtual ul.options`)
  const rendered = options_list.locator(`> li[role="option"]`)
  const spacers = options_list.locator(`> li[aria-hidden="true"]`)
  // spacers keep scrollHeight at the full 2000 * 30px list height
  const expect_full_scroll_height = async () => {
    const scroll_height = await options_list.evaluate((ul_el) => ul_el.scrollHeight)
    expect(Math.abs(scroll_height - 2000 * 30)).toBeLessThanOrEqual(100)
  }

  await expect(rendered.first()).toHaveText(`Option 0`)
  const option_count = await rendered.count()
  expect(option_count).toBeGreaterThan(5)
  expect(option_count).toBeLessThan(100)
  await expect(spacers).toHaveCount(2)
  await expect_full_scroll_height()

  // 15 rows * 30px > 300px dropdown viewport → navigation must scroll the window
  const input = page.locator(`.virtual input[autocomplete]`)
  await input.click()
  for (let idx = 0; idx < 15; idx++) await input.press(`ArrowDown`)
  const active_option = options_list.locator(`> li.active`)
  await expect(active_option).toHaveText(`Option 14`)
  // the active row must lie fully inside the dropdown's scroll viewport
  await expect
    .poll(async () => {
      const [list, active] = [await box_of(options_list), await box_of(active_option)]
      return (
        active.y >= list.y - 2 && active.y + active.height <= list.y + list.height + 2
      )
    })
    .toBe(true)

  const target_scroll = 15_000 // row 500 of 2000
  await options_list.evaluate(
    (ul_el, scroll_top) => (ul_el.scrollTop = scroll_top),
    target_scroll,
  )

  // window start = floor(15_000 / 30) - default overscan 10 = 490
  await expect(rendered.first()).toHaveText(`Option 490`)
  await expect(
    options_list.getByRole(`option`, { name: `Option 0`, exact: true }),
  ).toHaveCount(0)

  const [top_spacer_height, bottom_spacer_height] = await spacers.evaluateAll(
    (spacer_els) => spacer_els.map((el) => (el as HTMLElement).offsetHeight),
  )
  expect(top_spacer_height).toBe(490 * 30)
  expect(bottom_spacer_height).toBeGreaterThan(40_000)

  expect(await options_list.evaluate((ul_el) => ul_el.scrollTop)).toBe(target_scroll)
  await expect_full_scroll_height()
})

// `auto` placement flips the dropdown above the input when it would overflow the viewport
// bottom. In the /portal modal's short viewport, the lower (octicons) input has more space above.
for (const [height, placeholder, placement] of [
  [500, `Choose octicons...`, `top`],
  [900, `Choose languages...`, `bottom`],
] as const) {
  test(`portal auto placement opens ${placeholder} dropdown at the ${placement} in a ${height}px viewport`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height })
    const modal_content = await open_portal_modal(page)
    if (placement === `top`) {
      // the centered modal never leaves enough room above AND too little below, so pin it to
      // the viewport bottom to make the flip geometry deterministic
      await page
        .locator(`.modal-backdrop`)
        .evaluate((backdrop: HTMLElement) => (backdrop.style.alignItems = `flex-end`))
    }
    const input = modal_content.locator(`input[placeholder='${placeholder}']`)
    const dropdown = open_portalled(page)
    await input.click()
    await expect(dropdown).toHaveAttribute(`data-placement`, placement)

    const [dropdown_box, input_box] = [await box_of(dropdown), await box_of(input)]
    if (placement === `top`)
      expect(dropdown_box.y + dropdown_box.height).toBeLessThanOrEqual(input_box.y + 1)
    else expect(dropdown_box.y).toBeGreaterThanOrEqual(input_box.y + input_box.height - 1)
  })
}

test(`--sms-selected-max-rows scrolls further chips and keeps the highlighted one in view`, async ({
  page,
}) => {
  await goto_persistent(page)
  const selected = page.locator(`#languages ul.selected`)
  const n_chips = await selected.locator(`li`).count()
  // one chip per row
  await page.addStyleTag({ content: `#languages ul.selected > li { width: 90% }` })
  const { height } = await box_of(selected)
  expect(height).toBeCloseTo(24 * n_chips, 0)
  await expect(selected).toHaveCSS(`overflow`, `visible`)

  await page.addStyleTag({ content: `:root { --sms-selected-max-rows: 2 }` })
  await expect(selected).toHaveCSS(`overflow`, `auto`)
  expect((await box_of(selected)).height).toBe(48)
  const input = page.locator(`#languages input[autocomplete]`)
  await input.focus()
  for (let idx = n_chips - 1; idx >= 0; idx--) {
    await input.press(`ArrowLeft`)
    const chip = selected.locator(`li`).nth(idx)
    await expect(chip).toHaveClass(/highlighted/)
    await expect(chip).toBeInViewport({ ratio: 1 })
  }
  // removing a chip leaves the list where it is, adding one scrolls on to the input
  const middle = selected.locator(`li`).nth(1)
  await middle.scrollIntoViewIfNeeded()
  const scroll_top = () => selected.evaluate((list) => Math.round(list.scrollTop))
  const scrolled = await scroll_top()
  await middle.getByRole(`button`).click()
  await expect(selected.locator(`li`)).toHaveCount(n_chips - 1)
  expect(await scroll_top()).toBe(scrolled)
  await input.click()
  const options = page.locator(`#languages ul.options`)
  await options.locator(`li`).first().click()
  await expect(selected.locator(`li`)).toHaveCount(n_chips)
  await expect(input).toBeInViewport({ ratio: 0.99 }) // Safari rounds the ratio
  // chips wider than the list wrap their text instead of scrolling it sideways, measured
  // at their final size and with room for one letter beside the remove button
  await page.addStyleTag({
    content: `#languages ul.selected > li { width: auto; font-size: 3em; transition: none }
      #languages ul.selected { max-width: 10em }`,
  })
  expect(
    await selected.evaluate((list) => list.scrollWidth - list.clientWidth),
  ).toBeLessThanOrEqual(0)
})

test(`--sms-selected-max-rows keeps an input in view that stays focused once closed`, async ({
  page,
}) => {
  await goto(page, `/ui`)
  await page.addStyleTag({
    content: `:root { --sms-selected-max-rows: 1 } #retain-focus ul.selected > li { width: 100% }`,
  })
  const input = page.locator(`#retain-focus input[autocomplete]`)
  await input.click()
  await page.keyboard.press(`ArrowDown`)
  await page.keyboard.press(`Enter`)
  await expect(page.locator(`#retain-focus ul.selected > li`)).toHaveCount(1)
  await expect(input).toBeFocused()
  await expect(input).toBeInViewport({ ratio: 1 })
})

test(`picking options does not scroll the page to an input out of view`, async ({
  page,
}) => {
  await goto_persistent(page)
  const input = page.locator(`#languages input[autocomplete]`)
  const options = page.locator(`#languages ul.options > li`)
  const chips = page.locator(`#languages ul.selected > li`)
  await input.click()
  await expect(options.nth(3)).toBeVisible()
  await page.keyboard.press(`ArrowDown`) // reveals the first option
  const { y, height } = await box_of(input)
  // room to scroll on to
  await page.addStyleTag({ content: `body { padding-bottom: 100vh }` })
  await page.evaluate(
    (top) => window.scrollBy({ top, behavior: `instant` }),
    Math.ceil(y + height),
  )
  await expect(input).not.toBeInViewport()
  const scrolled = await page.evaluate(() => scrollY)
  const n_chips = await chips.count()

  await page.keyboard.press(`Enter`)
  await expect(chips).toHaveCount(n_chips + 1)
  const row = await box_of(options.nth(1))
  await page.mouse.click(row.x + 20, row.y + row.height / 2)
  await expect(chips).toHaveCount(n_chips + 2)
  await expect(input).toBeFocused()
  expect(await page.evaluate(() => scrollY)).toBe(scrolled)
})

test(`pressing anything in the dropdown keeps the keyboard in the input`, async ({
  page,
}) => {
  await goto(page, `/grouping`)
  const select = page.locator(`div.multiselect`).first()
  const input = select.locator(`input[autocomplete]`)
  await input.click()
  const list = select.locator(`ul.options`)
  await list.locator(`li.group-header`).first().click()
  await expect(input).toBeFocused()
  await page.keyboard.press(`Escape`)
  await expect(list).toBeHidden()
})

test(`input width minimizes when options are selected`, async ({ page }) => {
  await goto(page, `/ui`)
  const input = page.locator(`#foods input[autocomplete]`)
  await expect(input).toHaveCSS(`min-width`, `32px`)

  await input.click()
  await page.click(`text=🍌 Banana`)
  await expect(input).toHaveCSS(`min-width`, `1px`)

  await page.click(`button[title='Remove 🍌 Banana']`)
  await expect(input).toHaveCSS(`min-width`, `32px`)
})

// Issue #380: CSS class specificity - user classes should override component defaults
// https://github.com/janosh/svelte-widgets/issues/380
test(`component buttons are styled correctly with border: none`, async ({ page }) => {
  await goto(page, `/css-classes`)
  const button = page.locator(`ul.selected > li button`).first()
  await expect(button).toBeVisible()
  await expect(button).toHaveCSS(`border-style`, `none`)
})

// The component pairs a light-dark() text-color default with its light-dark() backgrounds so
// text can't inherit a near-white page color where `color-scheme` is never declared. happy-dom
// strips light-dark() from computed styles. light-dark(#222, #eee) → #222 under light.
test.describe(`schemeless-dark-page text-color readability`, () => {
  test.use({ colorScheme: `light` }) // schemeless subtree takes light-dark()'s light branch
  const readable = `rgb(34, 34, 34)`
  // a dark page that never declares color-scheme, with a distinctive color to inherit
  const darken = (element: HTMLElement) =>
    Object.assign(element.style, { colorScheme: `normal`, color: `rgb(255, 0, 0)` })

  // in-place: the div.multiselect root default cascades to the input the user types in
  test(`in-place widget text uses the light-dark() default, not the inherited page color`, async ({
    page,
  }) => {
    await goto(page, `/ui`)
    const root = page.locator(`#foods div.multiselect`)
    await root.locator(`..`).evaluate(darken)
    await expect(root).toHaveCSS(`color`, readable)
    await expect(root.locator(`input[autocomplete]`)).toHaveCSS(`color`, readable)
  })

  // portalled ul.options moves to document.body and no longer inherits div.multiselect's
  // color, so it needs its own default
  test(`portalled dropdown text uses the light-dark() default, not the inherited page color`, async ({
    page,
  }) => {
    const modal_content = await open_portal_modal(page)
    await modal_content.locator(`input[placeholder='Choose languages...']`).click()
    const dropdown = open_portalled(page)
    await expect(dropdown).toBeVisible()
    await page.locator(`body`).evaluate(darken)
    await expect(dropdown).toHaveCSS(`color`, readable)
    await expect(dropdown.locator(`> li`).first()).toHaveCSS(`color`, readable)
  })
})

// spreading the submitted FormData into JSON.stringify() silently dropped every field but the
// first (extra entries land in the replacer/space args)
test(`form demo previews every submitted FormData field`, async ({ page }) => {
  await goto(page, `/form`)

  const label = `Which colors would you pick for the Martian flag?`
  await page.getByLabel(label).click()
  for (const color of [`Red`, `Green`]) await page.click(`ul.options >> text=${color}`)
  await page.keyboard.press(`Escape`) // dropdown would otherwise cover the submit button
  await page.getByRole(`button`, { name: `Submit` }).click()

  // the page also renders the example's source in a <pre>, so match on content
  const json_preview = page.locator(`pre code`).filter({ hasText: /^\{"martian-flag"/u })
  await expect(json_preview).toHaveCount(1)
  expect(JSON.parse((await json_preview.textContent()) ?? ``)).toEqual({
    'martian-flag': `["Red","Green"]`,
  })
  await expect(
    page.locator(`pre code`).filter({ hasText: /^\["Red","Green"\]$/u }),
  ).toHaveCount(1)
  await goto(page, `/kit-form-actions`)
  await page.getByText(label, { exact: true }).click()
  await expect(page.getByLabel(label)).toBeFocused()
})

test(`failed option loads can be retried from the keyboard without selecting an option`, async ({
  page,
}) => {
  await goto(page, `/infinite-scroll`)
  await page.getByRole(`checkbox`, { name: `Fail the next request` }).check()
  const input = page.getByPlaceholder(`Search 10,000 items...`)
  const multiselect = page.locator(`div.multiselect`).filter({ has: input })
  await input.click()
  await expect(multiselect.getByRole(`alert`)).toHaveText(`Could not load options`)
  await input.press(`Tab`)
  const retry = multiselect.getByRole(`button`, { name: `Retry` })
  await expect(retry).toBeFocused()
  await expect(
    page.getByRole(`listbox`).getByRole(`button`, { name: `Retry` }),
  ).toHaveCount(0)
  const [input_box, retry_box] = await Promise.all([box_of(input), box_of(retry)])
  expect(retry_box.y).toBeGreaterThanOrEqual(input_box.y + input_box.height)
  await retry.press(`Enter`)
  await expect(input).toBeFocused()
  await expect(multiselect.getByRole(`alert`)).toHaveCount(0)
  await expect(
    multiselect.getByRole(`option`, { name: `Item 1`, exact: true }),
  ).toBeVisible()
  await expect(multiselect.locator(`ul.selected > li`)).toHaveCount(0)
})
