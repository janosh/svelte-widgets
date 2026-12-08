import type { CmdAction, Option, OptionStyle } from '#lib'
import {
  abortable,
  clamp,
  chain_handlers,
  evict_oldest,
  get_label,
  get_option_key,
  get_style,
  has_group,
  hash_string,
  is_object,
  is_plain_object,
  lower_bound,
  make_change_detector,
  memo_by_identity,
  observe_subtree,
  plain_copy,
  same_while_equal,
  slug_to_title,
  escape_html,
  strip_html,
  to_error,
  value_key,
  with_defaults,
  with_timeout,
  yield_turn,
} from '#lib/utils.ts'
import {
  create_cmd_action_filter,
  create_term_matcher,
  format_cmd_metadata,
  fuzzy_match,
  fuzzy_match_indices,
} from '#lib/match.ts'
import {
  compute_position,
  type PositionOptions,
  type PositionResult,
} from '#lib/position.ts'
import {
  event_to_combo,
  format_shortcut,
  is_editable_event_target,
  is_modifier_chord,
  matches_shortcut,
  normalize_combo,
  parse_shortcut,
  run_hotkeys,
  sanitize_shortcut_overrides,
  step_focus,
} from '#lib/shortcuts.ts'
import { assert, beforeEach, describe, expect, test, vi } from 'vite-plus/test'
import { create_element, doc_query, emulate_retargeting, stub_props } from './index'

// only letters not preceded by a letter/mark/number/underscore get capitalized
test.each([
  [`über-café`, `Über Café`], // Unicode slug words
  [`hello-world-again`, `Hello World Again`],
  [`2d-plot`, `2d Plot`], // letter after a digit stays lowercase
  [`snake_case-slug`, `Snake_case Slug`], // underscore blocks capitalization
  [`already Capitalized`, `Already Capitalized`],
  [``, ``],
])(`slug_to_title(%j) returns %j`, (slug, expected) => {
  expect(slug_to_title(slug)).toBe(expected)
})

describe(`get_label`, () => {
  test.each([
    [{ label: `Test Label`, value: 42 }, `Test Label`],
    [`Simple String`, `Simple String`],
    [123, `123`],
    [null, `null`],
    [undefined, `undefined`],
  ])(`handles option %j correctly`, (input, expected) => {
    // @ts-expect-error testing runtime behavior with non-Option types
    expect(get_label(input)).toBe(expected)
  })

  test(`rejects object options without a label`, () => {
    // @ts-expect-error testing runtime behavior with a non-Option object
    expect(() => get_label({ value: 42, name: `Test` })).toThrow(
      `MultiSelect: option object must have a label key`,
    )
  })
})

describe(`get_style`, () => {
  test.each([
    [`plain string`, ``],
    [{ style: `color: red` }, `color: red;`],
    [{ style: `color: red;` }, `color: red;`],
    [{ style: `` }, ``],
    [{ style: `   ` }, `   `], // whitespace is preserved, not trimmed
    [{ label: `Test`, value: 42 }, ``],
  ])(`returns correct style for %j`, (option, expected) => {
    // @ts-expect-error testing with mixed types for get_style
    expect(get_style(option)).toBe(expected)
  })

  const option_style: OptionStyle = {
    selected: `color: blue`,
    option: `color: green`,
  }
  // object styles normalize trailing semicolons like string styles, and may be partial;
  // a null/undefined key selects no sub-style but still validates the style object
  test.each([
    [option_style, `selected`, `color: blue;`],
    [option_style, `option`, `color: green;`],
    [{ selected: `color: blue` }, `option`, ``], // missing key → empty, no error
    [{}, `option`, ``],
    [option_style, null, ``],
    [option_style, undefined, ``],
    // unknown keys are covered by the fail-fast cases below
  ] as const)(`object style %j with key %s returns %j`, (style, key, expected) => {
    const option = { label: `test`, style }
    expect(get_style(option, key)).toBe(expected)
  })

  test.each([
    { selected: `color: blue`, custom: `color: red` },
    { invalid_key: `some-style` },
    { custom: `color: red` },
  ])(`rejects unknown object style keys in %j`, (style) => {
    const option = { label: `test`, style }
    expect(() => get_style(option, `selected`)).toThrow(
      `option style may only contain "option" and "selected" keys`,
    )
  })

  test(`rejects an invalid key before reading style`, () => {
    // @ts-expect-error invalid key — style is never consulted once the key fails
    expect(() => get_style({ style: `color: red;` }, `invalid_key`)).toThrow(
      `MultiSelect: invalid key=invalid_key for get_style`,
    )
  })
})

const [mac, linux] = [`Macintosh; Intel Mac OS X 10_15`, `X11; Linux x86_64`]

describe(`keyboard shortcut parsing`, () => {
  test.each([
    [`+`, { key: `+`, ctrl: false, shift: false, alt: false, meta: false }],
    [`ctrl++`, { key: `+`, ctrl: true, shift: false, alt: false, meta: false }],
    [`ctrl+shift++`, { key: `+`, ctrl: true, shift: false, alt: false, meta: false }], // implied by +
    // non-plus keys and the remaining modifiers (alt, meta, cmd alias)
    [`k`, { key: `k`, ctrl: false, shift: false, alt: false, meta: false }],
    [`cmd+k`, { key: `k`, ctrl: false, shift: false, alt: false, meta: true }],
    [`Meta+Alt+X`, { key: `x`, ctrl: false, shift: false, alt: true, meta: true }],
    [`ctrl+shift+k`, { key: `k`, ctrl: true, shift: true, alt: false, meta: false }],
    // spelled-out keys resolve to the `event.key` they stand for, so a combo survives the
    // split on `+`. `space` never matched before: parts are trimmed, so ` ` was unspellable.
    [`ctrl+plus`, { key: `+`, ctrl: true, shift: false, alt: false, meta: false }],
    [`ctrl+space`, { key: ` `, ctrl: true, shift: false, alt: false, meta: false }],
    [`shift+comma`, { key: `,`, ctrl: false, shift: false, alt: false, meta: false }],
  ])(`parse_shortcut(%j)`, (shortcut, expected) => {
    expect(parse_shortcut(shortcut)).toEqual(expected)
  })

  // parse_shortcut resolves `mod` itself, so matches_shortcut is correct on its own
  // rather than only when run_hotkeys pre-resolves the binding
  test.each([
    [mac, { meta: true, ctrl: false }],
    [linux, { meta: false, ctrl: true }],
  ])(`parse_shortcut resolves mod per platform (%s)`, (user_agent, expected) => {
    stub_props(globalThis.navigator, { userAgent: user_agent })
    const parsed = parse_shortcut(`mod+shift+k`)
    expect(parsed).toEqual({ key: `k`, shift: true, alt: false, ...expected })
  })

  // spelled-out tokens render as the literal `event.key` they stand for
  test.each([
    [`control+comma`, [`Ctrl`, `,`]],
    [`cmd+plus`, [`⌘`, `+`]],
    [`option+space`, [`⌥`, `␣`]],
    [` SHIFT + Escape `, [`⇧`, `Esc`]],
    // aria-keyshortcuts spelling (`Control+PageDown`) renders the same as the short form
    [`Control+PageDown`, [`Ctrl`, `PgDn`]],
    [`F12`, [`F12`]],
    [`ß`, [`SS`]],
    [`😀`, [`😀`]],
    [`𐐨rest`, [`𐐀rest`]],
    [`constructor`, [`Constructor`]],
    [`__proto__`, [`__proto__`]],
  ])(`format_shortcut(%j) renders %j`, (shortcut, expected) => {
    expect(format_shortcut(shortcut)).toEqual(expected)
  })

  test.each([
    [`ctrl++`, { key: `+`, ctrlKey: true }, true],
    [`ctrl++`, { key: `+`, ctrlKey: true, shiftKey: true }, true],
    // a caseless symbol's event.key already says whether Shift typed it (US Shift+/ is `?`
    // with shiftKey), so shift is dropped from its combos: `shift+?` is just `?`
    [`ctrl+shift++`, { key: `+`, ctrlKey: true }, true],
    [`?`, { key: `?`, shiftKey: true }, true],
    [`?`, { key: `?` }, true], // layouts typing ? unshifted
    [`shift+?`, { key: `?` }, true],
    [`ctrl+!`, { key: `!`, ctrlKey: true, shiftKey: true }, true],
    [`shift+/`, { key: `?`, shiftKey: true }, false], // event.key is `?`, never `/`
    [`ctrl+`, { key: `+`, ctrlKey: true }, false],
    // letters and whitespace keep Shift significant, as do all other modifiers
    [`k`, { key: `K`, shiftKey: true }, false],
    [`space`, { key: ` `, shiftKey: true }, false],
    [`shift+space`, { key: ` `, shiftKey: true }, true],
    [`cmd+k`, { key: `K`, metaKey: true }, true], // event key is lowercased
    [`command+k`, { key: `k`, metaKey: true }, true],
    [`control+k`, { key: `k`, ctrlKey: true }, true],
    [`option+k`, { key: `k`, altKey: true }, true],
    [`cmd+k`, { key: `k`, metaKey: true, shiftKey: true }, false],
    [`cmd+k`, { key: `k`, ctrlKey: true }, false],
    [`alt+k`, { key: `k`, altKey: true }, true],
  ])(`matches_shortcut(%j) with %j`, (shortcut, event_init, expected) => {
    const event = new KeyboardEvent(`keydown`, event_init)
    expect(matches_shortcut(event, shortcut)).toBe(expected)
  })

  test.each([``, `ctrl+`, `ctrl+a+b`, `hyper+k`, `ctrl++k`, `ctrl+shift`])(
    `all shortcut APIs reject malformed %j`,
    (shortcut) => {
      expect(normalize_combo(shortcut)).toBeNull()
      expect(parse_shortcut(shortcut)).toBeNull()
      expect(format_shortcut.bind(null, shortcut)).toThrow(`Invalid keyboard shortcut`)
      const event = new KeyboardEvent(`keydown`, { key: `b`, ctrlKey: true })
      expect(matches_shortcut(event, shortcut)).toBe(false)
    },
  )
})

describe(`shortcut rebinding`, () => {
  const keydown = (init: KeyboardEventInit) => new KeyboardEvent(`keydown`, init)

  // Here meta is literal; mod is the platform's primary modifier.
  test.each([
    [mac, { key: `k`, metaKey: true }, `mod+k`],
    [linux, { key: `k`, ctrlKey: true }, `mod+k`],
    [mac, { key: `k`, ctrlKey: true }, `ctrl+k`], // Ctrl is its own modifier on a Mac
    [linux, { key: `k`, metaKey: true }, `meta+k`], // ...as is the Windows key elsewhere
    // Libraries aliasing primary as meta must not collapse both-held combinations.
    [linux, { key: `k`, ctrlKey: true, metaKey: true }, `mod+meta+k`],
    [mac, { key: `k`, ctrlKey: true, metaKey: true }, `mod+ctrl+k`],
    // modifier order is fixed regardless of which flags are set
    [mac, { key: `T`, metaKey: true, shiftKey: true, altKey: true }, `mod+alt+shift+t`],
    // keys that would otherwise break a split on `+`
    [linux, { key: `,`, ctrlKey: true }, `mod+comma`],
    [linux, { key: `+`, ctrlKey: true }, `mod+plus`],
    [linux, { key: ` `, altKey: true }, `alt+space`],
    [linux, { key: `ArrowRight`, altKey: true }, `alt+arrowright`],
    [linux, { key: `constructor`, ctrlKey: true }, `mod+constructor`],
    [linux, { key: `__proto__` }, `__proto__`],
    [linux, { key: `Escape` }, `escape`], // bare keys are combos too
    // Shift that typed a caseless symbol is part of the symbol, not of the combo
    [linux, { key: `?`, shiftKey: true }, `?`],
    [linux, { key: `!`, shiftKey: true, altKey: true }, `alt+!`],
    [linux, { key: `+`, ctrlKey: true, shiftKey: true }, `mod+plus`],
    [linux, { key: `K`, shiftKey: true }, `shift+k`],
    [linux, { key: ` `, shiftKey: true }, `shift+space`],
  ])(`event_to_combo on %s`, (user_agent, init, expected) => {
    stub_props(globalThis.navigator, { userAgent: user_agent })
    const event = keydown(init)
    const combo = event_to_combo(event)
    expect(combo).toBe(expected)
    if (expected === `mod+k`) {
      expect(event_to_combo(event, { mod: false })).toBe(
        user_agent === mac ? `meta+k` : `ctrl+k`,
      )
    }
    // A rebinding UI must emit a canonical combo that matches the keydown it recorded.
    for (const round_trip of [combo, event_to_combo(event, { mod: false })]) {
      assert(round_trip !== null)
      expect(round_trip.split(`+`)).not.toContain(``)
      expect(matches_shortcut(event, round_trip)).toBe(true)
      expect(normalize_combo(round_trip)).toBe(round_trip)
      expect(format_shortcut(round_trip)).not.toContain(``)
    }
  })

  test.each([[`Meta`], [`Control`], [`Alt`], [`Shift`], [`CapsLock`], [`AltGraph`]])(
    `event_to_combo(%s) is null while only modifiers are down`,
    (key) => {
      expect(event_to_combo(keydown({ key, shiftKey: true }))).toBeNull()
    },
  )

  test.each<[string, string | null, { require_modifier: boolean }?]>([
    [`Ctrl+Shift+K`, `ctrl+shift+k`], // case folded
    [`shift+ctrl+k`, `ctrl+shift+k`], // modifiers reordered
    [`Cmd+K`, `meta+k`], // aliases folded onto one spelling
    [`command+k`, `meta+k`],
    [`control+k`, `ctrl+k`],
    [`option+k`, `alt+k`],
    [`MOD+K`, `mod+k`], // mod is a modifier in its own right, not resolved here
    [`ctrl++`, `ctrl+plus`], // this repo's literal plus spelling, canonicalized
    [`ctrl+plus`, `ctrl+plus`],
    [`ctrl+shift+?`, `ctrl+?`], // shift is implied by a caseless symbol
    [`shift+comma`, `comma`], // spelled-out tokens too
    [`ctrl+,`, `ctrl+comma`],
    [`  Alt +  Space `, `alt+space`], // segments are trimmed
    [`escape`, `escape`], // bare key
    [`ctrl`, null], // modifiers only
    [`shift+alt`, null],
    [`ctrl+capslock`, null], // key that is only ever a modifier
    [`meta+control`, null],
    [`mod+k`, `mod+k`, { require_modifier: true }],
    [`k`, null, { require_modifier: true }], // an unmodified key would swallow typing
    [`escape`, null, { require_modifier: true }],
  ])(`normalize_combo(%j) is %j (%j)`, (combo, expected, options) => {
    expect(normalize_combo(combo, options)).toBe(expected)
  })

  describe(`sanitize_shortcut_overrides`, () => {
    const defaults = { copy: `mod+c`, cut: `mod+x`, paste: `mod+v` }

    test(`invalid defaults fail with the action ID instead of becoming active shortcuts`, () => {
      expect(() => sanitize_shortcut_overrides(null, { copy: `ctrl+a+b` })).toThrow(
        `Invalid shortcut for action copy: ctrl+a+b`,
      )
    })

    test.each([
      [`non-object input`, `mod+c`, {}],
      [`null`, null, {}],
      [`unknown action id`, { nope: `mod+q` }, {}],
      [`inherited action ids`, { constructor: `mod+q`, toString: `mod+t` }, {}],
      [`non-string combo`, { copy: 42 }, {}],
      [`junk combo`, { copy: `mod+` }, {}],
      [`no-op override`, { copy: `mod+c` }, {}],
      // differently spelled but the same combo is still a no-op
      [`no-op in another spelling`, { copy: `C+MOD` }, {}],
      [`valid override`, { copy: `mod+shift+c` }, { copy: `mod+shift+c` }],
      [`normalizes what it keeps`, { copy: `Shift+MOD+C` }, { copy: `mod+shift+c` }],
      [`round-trips canonical output`, { copy: `MOD+Shift+C` }, { copy: `mod+shift+c` }],
      // an override landing on another action's default loses, and so does a pair of
      // overrides landing on each other
      [`collides with a default`, { copy: `mod+v` }, {}],
      [`two overrides collide`, { copy: `mod+q`, cut: `mod+q` }, {}],
      // a straight swap leaves no two actions sharing a combo, so it survives
      [`swap`, { copy: `mod+x`, cut: `mod+c` }, { copy: `mod+x`, cut: `mod+c` }],
      // copy/cut collide, so both are dropped; that frees `mod+c` again, which paste's
      // override had been holding uncontested until copy's default came back
      [`cascading collision`, { copy: `mod+q`, cut: `mod+q`, paste: `mod+c` }, {}],
      // `?` and `shift+?` are one shortcut, so they collide
      [
        `symbol collides with its shift spelling`,
        { copy: `mod+?`, cut: `mod+shift+?` },
        {},
      ],
    ])(`%s`, (_desc, value, expected) => {
      const overrides = sanitize_shortcut_overrides(value, defaults)
      expect(overrides).toEqual(expected)
      expect(sanitize_shortcut_overrides(overrides, defaults)).toEqual(overrides)
    })

    test(`defaults that already collide do not void unrelated overrides`, () => {
      const clashing = { copy: `mod+c`, cut: `mod+c`, paste: `mod+v` }
      expect(sanitize_shortcut_overrides({ paste: `mod+p` }, clashing)).toEqual({
        paste: `mod+p`,
      })
    })

    test.each([`__proto__`, `constructor`, `toString`])(
      `preserves an explicitly declared action ID %s`,
      (action_id) => {
        const declared = { [action_id]: `ctrl+c`, paste: `ctrl+v` }
        const override = { [action_id]: `ctrl+x` }
        expect(sanitize_shortcut_overrides(override, declared)).toEqual(override)
        expect(sanitize_shortcut_overrides({ [action_id]: `ctrl+v` }, declared)).toEqual(
          {},
        )
      },
    )

    // `mod` resolves to the platform's primary modifier, so an override spelling that
    // modifier out lands on the very same keystroke as a `mod` default
    test.each([
      [mac, `meta+x`, {}],
      [mac, `ctrl+x`, { copy: `ctrl+x` }], // Ctrl is its own modifier on a Mac
      [linux, `ctrl+x`, {}],
      [linux, `meta+x`, { copy: `meta+x` }],
    ])(`on %s an override of %j resolves against mod defaults`, (ua, combo, expected) => {
      stub_props(globalThis.navigator, { userAgent: ua })
      expect(sanitize_shortcut_overrides({ copy: combo }, defaults)).toEqual(expected)
    })
  })
})

test.each([
  [{ key: `value` }, true],
  [[], true], // arrays are objects in JS
  [null, false],
  [`string`, false],
  [() => {}, false],
])(`is_object(%j) returns %s`, (input, expected) => {
  expect(is_object(input)).toBe(expected)
})

describe(`make_change_detector`, () => {
  const shared = { key: 1 }
  const then_changed = [false, false, true]
  test.each([
    [`first call never counts`, [1], [false]],
    [`repeats are unchanged`, [1, 1, 1], [false, false, false]],
    [`each differing value counts`, [1, 2, 2, 3, 1], [false, true, false, true, true]],
    [`compares by identity, not structure`, [shared, shared, { key: 1 }], then_changed],
    [`undefined is a real first value`, [undefined, undefined, null], then_changed],
    [`NaN never equals itself`, [Number.NaN, Number.NaN], [false, true]],
  ])(`%s`, (_desc, values, expected) => {
    const changed = make_change_detector()
    expect(values.map(changed)).toEqual(expected)
  })

  test(`detectors keep independent history`, () => {
    const [first, second] = [make_change_detector(), make_change_detector()]
    first(`a`)
    expect([first(`b`), second(`b`)]).toEqual([true, false])
  })
})

test.each([
  [{ label: `Test`, group: `Group1` }, true],
  [{ label: `Test`, group: `` }, true], // empty string is still a string
  [{ label: `Test` }, false],
  [{ label: `Test`, group: null }, false],
  [{ label: `Test`, group: 123 }, false], // group must be string
  [`plain string`, false],
])(`has_group(%j) returns %s`, (input, expected) => {
  // @ts-expect-error testing runtime behavior with non-Option types
  expect(has_group(input)).toBe(expected)
})

const [first_value, second_value] = [{ id: 1 }, { id: 2 }]
test.each<[Option, unknown]>([
  [{ label: `Apple`, value: 1 }, 1],
  [{ label: `Apple` }, `Apple`], // no value → label
  [{ label: `Apple`, value: undefined }, `Apple`],
  [{ label: `Apple`, value: null }, `Apple`],
  // falsy but defined values are kept (?? only)
  [{ label: `Apple`, value: 0 }, 0],
  [{ label: `Apple`, value: `` }, ``],
  [{ label: `Apple`, value: false }, false],
  [`Apple`, `Apple`], // primitive option is its own key
  [0, 0],
  [{ label: `Item`, value: first_value }, first_value],
  [{ label: `Item`, value: second_value }, second_value],
])(`get_option_key(%j) returns %j`, (input, expected) => {
  // Keys are the actual objects, not stringified
  expect(get_option_key(input)).toBe(expected)
})

describe(`compute_position`, () => {
  const viewport = (width: number, height: number) =>
    stub_props(globalThis, { innerWidth: width, innerHeight: height })
  const rect = (top: number, height: number, left = 100, width = 200) => ({
    top,
    left,
    bottom: top + height,
    right: left + width,
  })

  test(`flips to the side with room, and center vs start line up differently`, () => {
    viewport(1000, 800)
    const anchor = rect(700, 30) // only 70px below, 700px above
    const box = { width: 300, height: 200 }

    const centered = compute_position(anchor, box, { placement: `bottom` })
    expect(centered).toEqual({ top: 500, left: 50, placement: `top` }) // centered on 100..300
    const aligned = compute_position(anchor, box, { placement: `bottom`, align: `start` })
    expect(aligned.left).toBe(100) // flush with the anchor's left edge
  })

  test.each([
    [`most room below`, 400, 400, rect(10, 20, 190, 20), `bottom`],
    [`most room above`, 400, 400, rect(370, 20, 190, 20), `top`],
    // the sides only win when neither above nor below fits
    [`below over more room right`, 400, 400, rect(190, 20, 10, 20), `bottom`],
    [`above over more room left`, 400, 400, rect(370, 20, 300, 20), `top`],
    [`right when above and below overflow`, 400, 60, rect(20, 20, 10, 20), `right`],
    [`left when above and below overflow`, 400, 60, rect(20, 20, 370, 20), `left`],
    [`a stable four-way tie`, 400, 400, rect(190, 20, 190, 20), `bottom`],
    [`a top/bottom tie`, 400, 400, rect(300, 20, 80, 20), `top`],
    [`a right/left tie`, 600, 60, rect(20, 20, 290, 20), `right`],
  ] as const)(`auto chooses %s`, (_description, width, height, anchor, expected) => {
    viewport(width, height)
    expect(
      compute_position(anchor, { width: 40, height: 40 }, { placement: `auto` })
        .placement,
    ).toBe(expected)
  })

  test.each([
    [`aligns the end edge`, `bottom`, { align: `end` }, { top: 140, left: 250 }],
    [`aligns the end edge`, `right`, { align: `end` }, { top: 120, left: 280 }],
    [
      `applies the cross-axis offset`,
      `bottom`,
      { align: `start`, cross_axis_offset: 7 },
      { top: 140, left: 207 },
    ],
    [
      `applies the cross-axis offset`,
      `right`,
      { align: `start`, cross_axis_offset: 7 },
      { top: 107, left: 280 },
    ],
  ] as const)(`%s on %s`, (_description, placement, options, expected) => {
    expect(
      compute_position(
        rect(100, 40, 200, 80),
        { width: 30, height: 20 },
        { placement, ...options, flip: false, shift: false },
      ),
    ).toMatchObject(expected)
  })

  test.each([
    [`keeps a named placement ahead of its fallbacks`, rect(180, 20, 200, 40), `left`],
    [
      `takes the fallbacks in order once the named side has no room`,
      rect(180, 20, 10, 40),
      `right`,
    ],
  ] as const)(`%s`, (_description, anchor, expected) => {
    viewport(400, 400)
    expect(
      compute_position(
        anchor,
        { width: 100, height: 100 },
        { placement: `left`, flip: [`right`, `top`], shift: false },
      ).placement,
    ).toBe(expected)
  })

  test(`shift pulls the box back inside the viewport, padding included`, () => {
    viewport(400, 800)
    const anchor = rect(100, 30, 380, 20) // near the right edge
    const box = { width: 300, height: 100 }

    // flip off, else the box would simply move to the anchor's left where it fits
    const opts = { placement: `bottom`, padding: 8, flip: false } as const
    expect(compute_position(anchor, box, opts)).toEqual({
      top: 130,
      left: 92, // 400 - 300 - 8
      placement: `bottom`,
    })
    // centered, hanging off the right edge
    expect(compute_position(anchor, box, { ...opts, shift: false })).toEqual({
      top: 130,
      left: 240,
      placement: `bottom`,
    })
  })

  const boundary = { top: 100, left: 100, right: 500, bottom: 500 }
  type Box = { width: number; height: number }
  type Rect = ReturnType<typeof rect>
  // description, viewport size, anchor, box, options, expected
  // oxfmt-ignore
  test.each<[string, [number, number], Rect, Box, PositionOptions, Partial<PositionResult>]>([
    [`keeps the preferred side when the box fits`,
      [1000, 800], rect(100, 30), { width: 200, height: 100 },
      { placement: `bottom`, offset: 8 },
      { top: 138, left: 100, placement: `bottom` }],
    // same anchor the `most room above` row flips to `top`
    [`auto prefers a fitting side over greater unusable clearance`,
      [400, 400], rect(180, 20, 50, 20), { width: 350, height: 100 },
      { placement: `auto`, shift: false },
      { placement: `bottom` }],
    [`explicit fallback order wins equal overflow inside a custom boundary`,
      [1000, 800], rect(290, 20, 290, 20), { width: 300, height: 300 },
      { placement: `auto`, boundary, padding: 10, shift: false,
        flip: [`right`, `top`, `left`] },
      { placement: `right` }],
    [`offset and boundary padding count toward fallback overflow`,
      [1000, 800], rect(110, 20, 90, 20), { width: 50, height: 50 },
      { placement: `auto`, boundary: { top: 0, left: 0, right: 200, bottom: 200 },
        padding: 10, offset: 15, flip: [`bottom`, `top`], shift: false },
      { placement: `top` }],
    [`custom boundaries clamp shifted coordinates`,
      [1000, 800], rect(200, 20, 480, 20), { width: 200, height: 100 },
      { placement: `bottom`, align: `start`, boundary, padding: 10, flip: false },
      { top: 220, left: 290, placement: `bottom` }],
    [`oversize boxes retain minimum-overflow cross-axis alignment`,
      [100, 100], rect(40, 20, 40, 20), { width: 200, height: 200 },
      { placement: `bottom`, padding: 10, flip: false },
      { top: 10, left: -50, placement: `bottom` }],
  ])(`%s`, (_description, [width, height], anchor, box, options, expected) => {
    viewport(width, height)
    expect(compute_position(anchor, box, options)).toMatchObject(expected)
  })

  // compute_position replaced the dropdown's own above/below rule, so it must agree
  // everywhere, including with the anchor scrolled out of view
  test(`reproduces the dropdown's above/below rule across a grid`, () => {
    const view_height = 800
    viewport(1000, view_height)
    const legacy_place_above = (
      anchor: { top: number; bottom: number },
      height: number,
    ) =>
      height > 0 &&
      anchor.bottom + height > view_height &&
      anchor.top > view_height - anchor.bottom

    const options = { placement: `auto`, align: `start`, shift: false } as const
    const mismatches: string[] = []
    for (const top of [-200, -30, 0, 50, 400, 700, 780, 900]) {
      for (const anchor_height of [0, 30, 120]) {
        for (const height of [1, 50, 200, 600, 1200]) {
          const anchor = rect(top, anchor_height)
          const box = { width: 200, height }
          const flip: PositionOptions[`flip`] = [`bottom`, `top`]
          const { placement } = compute_position(anchor, box, { ...options, flip })
          const expected = legacy_place_above(anchor, height) ? `top` : `bottom`
          if (placement !== expected) {
            mismatches.push(`top=${top} h=${anchor_height} box=${height}`)
          }
        }
      }
    }
    expect(mismatches).toEqual([])
  })
})

describe(`chain_handlers`, () => {
  // oxfmt-ignore
  test.each([
    [[`a`, null, `b`], [`a`, `b`]],
    [[undefined, `a`], [`a`]],
    [[null, undefined], []],
  ])(`runs %s in order, skipping nullish`, (names, expected) => {
    const calls: string[] = []
    const event = new MouseEvent(`click`)
    const handlers = names.map((name) =>
      name == null
        ? name
        : (received: MouseEvent) => {
            expect(received).toBe(event)
            calls.push(name)
          },
    )
    chain_handlers(...handlers)(event)
    expect(calls).toEqual(expected)
  })

  // hazard: an internal handler that throws swallows the consumer's
  test(`a throwing handler stops the chain`, () => {
    const later = vi.fn()
    const boom = () => {
      throw new Error(`boom`)
    }
    expect(() => chain_handlers(boom, later)(new MouseEvent(`click`))).toThrow(`boom`)
    expect(later).not.toHaveBeenCalled()
  })
})

// Indices must stay offsets into the original target even when matching runs against
// a whitespace-normalized copy (highlight spans depend on that).
test.each([
  [`abc`, `abc`, [0, 1, 2]],
  [`ac`, `abc`, [0, 2]], // subsequence, not substring
  [`tageoo`, `tasks/geo-opt`, [0, 1, 6, 7, 8, 10]],
  [`AB`, `ab`, [0, 1]], // case-insensitive both ways
  [`ab`, `AB`, [0, 1]],
  [`ba`, `abc`, null], // order matters
  [`abcd`, `abc`, null],
  [``, `abc`, []], // empty search matches with no indices
  [``, ``, []],
  [`a`, ``, null],
  [`aa`, `aba`, [0, 2]], // repeats consume distinct positions
  [`aa`, `ab`, null],
  [`hello`, `h-e-l-l-o`, [0, 2, 4, 6, 8]],
  [`hello`, `h-e-l-o`, null],
  [`abc`, `a-b-c`, [0, 2, 4]],
  [`aaa`, `banana`, [1, 3, 5]],
  [`aaaa`, `banana`, null],
  [`test`, `testing`, [0, 1, 2, 3]],
  [`test`, `best`, null],
  [`@`, `@user`, [0]],
  [`#`, `#hashtag`, [0]],
  [`/`, `path/to/file`, [4]],
  [`123`, `abc123def`, [3, 4, 5]],
  [`ñ`, `niño`, [2]],
  [`x`, `İx`, [1]], // lowercasing İ grows to i + combining dot; x stays at source 1
  [`ΟΣ`, `İΟΣ`, [1, 2]], // preserve context-sensitive final sigma after expansion
  [`😀x`, `😁😀x`, [2, 3, 4]], // never borrow another emoji's leading surrogate
  [`😀`, `\u{1F601}\u{1FA00}`, null], // matching halves exist, but no whole emoji does
  [`😀`, `İ😀`, [1, 2]], // offsets remain UTF-16 units after a case expansion
  [`i\u0307`, `İ`, [0, 0]], // a boolean match must preserve case-fold expansion too
  [`😀😀`, `😀`, null], // each whole code point must consume a distinct occurrence
  [`中文`, `中文测试`, [0, 1]],
  [`a  b`, `a b`, [0, 1, 2]], // a run in the search collapses to a single space
  [`a b`, `a\tb`, [0, 1, 2]], // any target whitespace reads as a plain space
  [`a\tb`, `a b`, [0, 1, 2]], // ...and so does any search whitespace
  [`a b`, `a  b`, [0, 1, 3]], // target runs are not collapsed, so `b` stays at 3
  [`a b`, `a\u00A0b`, [0, 1, 2]],
  [`a b c`, `a\t\nb  c`, [0, 1, 3, 4, 6]],
  [`form submit`, `form\n submit`, [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11]],
])(`fuzzy_match_indices(%j, %j)`, (search, target, expected) => {
  expect(fuzzy_match_indices(search, target)).toEqual(expected)
  expect(fuzzy_match(search, target)).toBe(expected !== null)
})

describe(`is_editable_event_target`, () => {
  test.each([
    [`<input />`, `input`, true],
    [`<textarea></textarea>`, `textarea`, true],
    [`<select></select>`, `select`, true],
    [`<div contenteditable="true"></div>`, `div`, true],
    [`<div contenteditable=""></div>`, `div`, true],
    [`<div contenteditable="false"></div>`, `div`, false],
    [`<div></div>`, `div`, false],
    [`<button></button>`, `button`, false], // a button is focusable, not editable
    // closest() walks up, so a span inside an editable region counts as typing
    [`<div contenteditable="true"><span></span></div>`, `span`, true],
    [`<div contenteditable="false"><span></span></div>`, `span`, false],
    [`<div contenteditable><span contenteditable="false"></span></div>`, `span`, false],
    [`<div contenteditable="FALSE"><span></span></div>`, `span`, false],
    [`<div contenteditable="invalid"><span></span></div>`, `span`, false],
    [`<div contenteditable><span contenteditable="invalid"></span></div>`, `span`, true],
    [
      `<div contenteditable="false"><span contenteditable="plaintext-only"></span></div>`,
      `span`,
      true,
    ],
  ])(`%s -> %s`, (html, selector, expected) => {
    document.body.innerHTML = html
    expect(is_editable_event_target(doc_query(selector))).toBe(expected)
  })

  test.each([[null], [new EventTarget()]])(`non-Element target %j is false`, (target) => {
    expect(is_editable_event_target(target)).toBe(false)
  })

  // a document listener sees typing in a shadow-root field on the field's host
  test(`run_hotkeys treats a bare key typed into a shadow-root input as typing`, () => {
    emulate_retargeting()
    const handler = vi.fn()
    const on_key = (event: KeyboardEvent) => run_hotkeys(event, [{ keys: `k`, handler }])
    document.addEventListener(`keydown`, on_key)
    const [input, button] = [`input`, `button`].map((tag) => document.createElement(tag))
    create_element().attachShadow({ mode: `open` }).append(input, button)
    for (const target of [input, button]) {
      target.dispatchEvent(
        new KeyboardEvent(`keydown`, { key: `k`, bubbles: true, composed: true }),
      )
    }
    document.removeEventListener(`keydown`, on_key)
    expect(handler).toHaveBeenCalledOnce() // from the button only
  })
})

// Shift is excluded on purpose: it types capitals, so `shift+a` is still typing
test.each([
  [{ altKey: true }, true],
  [{ ctrlKey: true }, true],
  [{ metaKey: true }, true],
  [{ shiftKey: true }, false],
  [{}, false],
  [{ shiftKey: true, ctrlKey: true }, true],
])(`is_modifier_chord(%j) -> %s`, (init, expected) => {
  expect(is_modifier_chord(new KeyboardEvent(`keydown`, init))).toBe(expected)
})

test.each([
  [[`a`, `b`], `a · b`],
  [[], ``],
  [`plain`, `plain`],
  [undefined, ``],
])(`format_cmd_metadata(%j) -> %j`, (metadata, expected) => {
  expect(format_cmd_metadata(metadata)).toBe(expected)
})

test.each([
  // every whitespace-separated term must appear, in any order and case
  [`Data Sets`, `sets data`, {}, true],
  [`Data Sets`, `data  missing`, {}, false],
  [`anything`, `   `, {}, true],
  [`toggle theme`, `tgtm`, {}, false],
  // a plain term ignores diacritics (NFC or NFD text); an accented term requires them
  [`Café au lait`, `cafe`, {}, true],
  // an accented fuzzy term can't borrow its mark from a later letter
  [`cafe á`, `café`, { fuzzy: true }, false],
  // dakuten and Indic vowel signs change the letter, so they are not ignored
  [`が`, `か`, {}, false],
  [`किम`, `कम`, {}, false],
  // NFC can't compose the nukta, so a hit must not stop before it (exact or fuzzy)
  [`क़`, `क`, {}, false],
  [`क़`, `क`, { fuzzy: true }, false],
  [`क़क`, `क`, {}, true],
  [`क़`, `क़`, { fuzzy: true }, true],
  [`Cafe\u0301 au lait`, `cafe`, {}, true],
  [`Crème Brûlée`, `brulee creme`, {}, true],
  [`cafe au lait`, `café`, {}, false],
  [`Cafe\u0301`, `café`, {}, true],
  [`crème brulee`, `crème brûlée`, {}, false],
  [`résumé`, `rsm`, { fuzzy: true }, true],
  // final sigma folds to medial
  [`ΟΔΟΣ`, `οδοσ`, {}, true],
  // split: false (MultiSelect options) matches the whole query, whitespace collapsed
  [`Crème  Brûlée`, `creme b`, { split: false }, true],
  [`Data Sets`, `sets data`, { split: false }, false],
  [`Crème\tBrûlée`, `cm  bl`, { fuzzy: true, split: false }, true],
])(`create_term_matcher: %j matches %j (%j) -> %s`, (text, query, options, expected) => {
  expect(create_term_matcher(query, options)(text)).toBe(expected)
})

describe(`create_cmd_action_filter`, () => {
  const action: CmdAction = {
    id: `Toggle theme`,
    label: `Toggle theme`,
    action: () => {},
    description: `Switch between light and dark`,
    badge: `New`,
    group: `Appearance`,
    keywords: [`color`, `scheme`],
    metadata: [`site`, `chrome`],
    shortcut: `mod+j`,
  }

  // one term per field so dropping any field from the haystack fails this case
  test.each([
    [`toggle`, undefined, true],
    [`dark`, undefined, true],
    [`new`, undefined, true],
    [`appearance`, undefined, true],
    [`color`, undefined, true],
    [`chrome`, undefined, true],
    [`mod+j`, undefined, true],
    // every term must hit; blank search filters nothing out
    [`toggle appearance`, undefined, true],
    [`toggle nonsense`, undefined, false],
    [`   `, undefined, true],
    [``, undefined, true],
    [`tgtm`, true, true], // subsequence of "toggle theme", fuzzy only
    [`tgtm`, false, false],
    [`toggle`, false, true], // substring still matches with fuzzy off
  ])(`%j with fuzzy=%s -> %s`, (search, fuzzy, expected) => {
    expect(create_cmd_action_filter(search, fuzzy)(action)).toBe(expected)
  })

  test(`an action with only a label does not throw on absent fields`, () => {
    const bare: CmdAction = { id: `Bare`, label: `Bare`, action: () => {} }
    expect(create_cmd_action_filter(`missing`)(bare)).toBe(false)
    const matches = create_cmd_action_filter(`bare`)
    expect(matches(bare)).toBe(true)
    bare.label = `Changed`
    expect(matches(bare)).toBe(false)
  })
})

describe(`step_focus`, () => {
  let items: HTMLButtonElement[] = []
  beforeEach(() => {
    document.body.innerHTML = `<button>0</button><button>1</button><button>2</button>`
    items = [...document.querySelectorAll(`button`)]
  })

  const press = (key: string, options?: { horizontal?: boolean }) => {
    const event = new KeyboardEvent(`keydown`, { key, cancelable: true })
    const target = step_focus(event, items, options)
    return { target, event }
  }

  // -1 is focus entering from outside the list: each key lands where it implies
  test.each([
    [-1, `ArrowDown`, 0],
    [-1, `ArrowUp`, 2],
    [-1, `Home`, 0],
    [-1, `End`, 2],
    [0, `ArrowDown`, 1],
    [0, `ArrowUp`, 2], // wraps backward off the first item
    [2, `ArrowDown`, 0], // wraps forward off the last
    [1, `Home`, 0],
    [1, `End`, 2],
  ])(`from idx %s, %s focuses idx %s`, (from, key, expected) => {
    const host = document.createElement(`div`)
    document.body.append(host)
    const shadow = host.attachShadow({ mode: `open` })
    for (const root of [document, shadow]) {
      if (root === shadow) shadow.append(...items)
      if (from >= 0) items[from].focus()
      else for (const item of items) item.blur()
      const { target, event } = press(key)
      expect(target).toBe(items[expected])
      expect(root.activeElement).toBe(items[expected])
      expect(event.defaultPrevented).toBe(true)
    }
  })

  // the document reports a focusable host as focused beside the item inside its shadow root:
  // stepping from the host would land back on that item, and on a closed root the host is
  // all there is to step from
  test.each([`open`, `closed`] as const)(
    `steps from the innermost focused item in a %s shadow host`,
    (mode) => {
      const host = create_element(`span`)
      host.tabIndex = 0
      const inner = document.createElement(`button`)
      host.attachShadow({ mode }).append(inner)
      const list = [items[0], host, ...(mode === `open` ? [inner] : []), items[1]]
      inner.focus()
      expect(document.activeElement).toBe(host)
      const event = new KeyboardEvent(`keydown`, { key: `ArrowDown`, cancelable: true })
      expect(step_focus(event, list)).toBe(items[1])
    },
  )

  // Left/Right are opt-in so a vertical menu leaves them to the page's own handling, and
  // swap in RTL text; the direction is read only for a horizontal Left/Right
  test.each([
    [`ArrowRight`, false, `ltr`, undefined, 0],
    [`ArrowLeft`, false, `rtl`, undefined, 0],
    [`ArrowRight`, true, `ltr`, 1, 1],
    [`ArrowLeft`, true, `ltr`, 2, 1],
    [`ArrowRight`, true, `rtl`, 2, 1],
    [`ArrowLeft`, true, `rtl`, 1, 1],
    [`ArrowDown`, true, `rtl`, 1, 0],
  ] as const)(
    `%s with horizontal=%s in %s text`,
    (key, horizontal, direction, expected, style_reads) => {
      const group = create_element(`div`, { direction })
      group.append(...items)
      items[0].focus()
      const style_spy = vi.spyOn(globalThis, `getComputedStyle`)
      let target: HTMLButtonElement | undefined
      group.addEventListener(`keydown`, (event) => {
        target = step_focus(event, items, { horizontal })
      })
      const event = new KeyboardEvent(`keydown`, { key, cancelable: true })
      group.dispatchEvent(event)
      expect(target).toBe(expected === undefined ? undefined : items[expected])
      expect(event.defaultPrevented).toBe(expected !== undefined)
      expect(style_spy).toHaveBeenCalledTimes(style_reads)
    },
  )

  test.each([
    [`Tab`, `Tab`, {}, false],
    [`PageDown`, `PageDown`, {}, false],
    [`prevented arrow`, `ArrowDown`, {}, true],
    [`composing arrow`, `ArrowDown`, { isComposing: true }, false],
    [`WebKit IME arrow`, `ArrowDown`, { keyCode: 229 }, false],
    [`modified arrow`, `ArrowDown`, { ctrlKey: true }, false],
  ] as const)(`leaves %s untouched`, (_desc, key, init, prevented) => {
    items[0].focus()
    const event = new KeyboardEvent(`keydown`, { key, cancelable: true, ...init })
    if (prevented) event.preventDefault()
    expect(step_focus(event, items)).toBeUndefined()
    expect(document.activeElement).toBe(items[0])
    expect(event.defaultPrevented).toBe(prevented)
  })

  // an empty list must not preventDefault, or a menu with no items would swallow arrows
  test(`an empty list is a no-op that leaves the event alone`, () => {
    items = []
    const { target, event } = press(`ArrowDown`)
    expect(target).toBeUndefined()
    expect(event.defaultPrevented).toBe(false)
  })
})

describe(`observe_subtree`, () => {
  const flush = () => new Promise((resolve) => void queueMicrotask(() => resolve(null)))

  test(`coalesces a burst of mutations into one deferred call`, async () => {
    const root = create_element()
    const refresh = vi.fn()
    const stop = observe_subtree(root, [`data-key`], refresh)

    // the caller owns the first pass, so that `$effect(refresh)` can run it while tracking
    expect(refresh).not.toHaveBeenCalled()

    const child = document.createElement(`span`)
    root.append(child)
    child.setAttribute(`data-key`, `radius`)
    root.append(document.createElement(`b`))
    expect(refresh).not.toHaveBeenCalled() // deferred, not synchronous
    await flush()
    expect(refresh).toHaveBeenCalledOnce()

    child.setAttribute(`data-key`, `diameter`)
    await flush()
    expect(refresh).toHaveBeenCalledTimes(2)

    // attributes outside the filter, and anything at all after teardown, are ignored
    child.setAttribute(`data-label`, `Diameter`)
    await flush()
    expect(refresh).toHaveBeenCalledTimes(2)

    child.setAttribute(`data-key`, `radius`)
    stop()
    await flush()
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  test.each([
    [`ignores text edits by default`, undefined, 0],
    [`refreshes when text watching is enabled`, true, 1],
  ] as const)(`%s`, async (_description, watch_text, calls) => {
    const root = create_element()
    const text_node = document.createTextNode(`before`)
    root.append(text_node)
    const refresh = vi.fn()
    const stop = observe_subtree(root, [], refresh, watch_text)

    text_node.nodeValue = `after`
    await flush()
    expect(refresh).toHaveBeenCalledTimes(calls)
    stop()
  })
})

test.each([
  [[], 5, 0],
  [[1, 2, 3], 0, 0],
  [[1, 2, 3], 9, 3],
  [[1, 3, 3, 5], 3, 1],
  [[1, 3, 3, 5], 4, 3],
])(`lower_bound(%j, >= %d) = %d`, (sorted, target, expected) => {
  expect(lower_bound(sorted.length, (idx) => sorted[idx] >= target)).toBe(expected)
})

const throwing_to_string = {
  toString: () => {
    throw new Error(`nope`)
  },
}
test.each([
  [new TypeError(`boom`), `boom`],
  [`plain`, `plain`],
  [42, `42`],
  [undefined, `undefined`],
  [null, `null`],
  [Symbol(`failure`), `Symbol(failure)`],
  [Object.create(null), `Thrown value cannot be converted to a string`],
  [{ toString: null }, `Thrown value cannot be converted to a string`],
  [throwing_to_string, `Thrown value cannot be converted to a string`],
])(`to_error(%j) has message %j`, (input, message) => {
  const error = to_error(input)
  expect(error).toBeInstanceOf(Error)
  expect(error.message).toBe(message)
  if (input instanceof Error) expect(error).toBe(input)
  else expect(error.cause).toBe(input)
})

test.each([
  [`<b>bold</b> &amp; <i class="x">it</i>`, `bold &amp; it`],
  // comparisons aren't tags, so the prose between them survives
  [`T < 300 K and P > 1 bar`, `T < 300 K and P > 1 bar`],
  [`<span title="x>0">a</span>`, `a`],
  [`a<!-- note -->b<br/>c`, `abc`],
  [``, ``],
  [`<a title="<b>">link</a>`, `link`], // `<` inside a quoted attribute
  [`<B>UPPER</B>`, `UPPER`], // tags are case-insensitive
  // an unterminated `<` is text, not a tag swallowing everything up to the next `>`
  [`<b>bold</b`, `bold</b`],
  [`a <b c <i>d</i>`, `a <b c d`], // a browser reads `<i` as an attribute, here it is text
  [`<a "unclosed`, `<a "unclosed`],
  // not a sanitizer: removing the inner tag reassembles an outer one
  [`<<b>img src=x onerror=alert(1)>`, `<img src=x onerror=alert(1)>`],
])(`strip_html(%j) = %j`, (input, expected) => {
  expect(strip_html(input)).toBe(expected)
  // escaped, the result is safe in HTML text and quoted attribute values
  expect(escape_html(strip_html(input))).not.toMatch(/<[a-z]/iu)
})

// `[^>"']` in the attribute run let every unclosed `<` rescan to the end of input, so 48 KB of
// `<a ` took 631 ms and grew quadratically. Linear, these finish in well under 1 ms.
test.each([`<a `, `<a "`, `<a '`, `<a "'`, `</b`, `<!`, `<a "<a" `])(
  `strip_html stays linear on 200 KB of %j`,
  (unit) => {
    const input = unit.repeat(Math.ceil(200_000 / unit.length))
    const start = performance.now()
    strip_html(input)
    expect(performance.now() - start).toBeLessThan(200)
  },
)

test.each([
  [
    `<a b="c">Tom & Jerry's</a>`,
    `&lt;a b=&quot;c&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;`,
  ],
  [`&amp;`, `&amp;amp;`],
  [`plain`, `plain`],
])(`escape_html(%j) = %j`, (input, expected) => {
  expect(escape_html(input)).toBe(expected)
})

// bounds in order clamp as usual; inverted bounds let the lower bound win, as CSS clamp()
// does, so an index clamped into an empty list ([0, -1]) stays 0 rather than -1
test.each([
  [5, 0, 10, 5],
  [-3, 0, 10, 0],
  [12, 0, 10, 10],
  [Number.NaN, 0, 10, Number.NaN],
  [3, 0, -1, 0],
  [-5, 2, 1, 2],
  [Infinity, 0, -1, 0],
])(`clamp(%s, %s, %s) = %s`, (value, lower, upper, expected) => {
  expect(clamp(value, lower, upper)).toBe(expected)
})

class RecordLike {
  value = 1
}
test.each([
  [{}, true],
  [Object.create(null), true],
  [JSON.parse(`{"value": 1}`), true],
  [new Proxy({ value: 1 }, {}), true],
  [null, false],
  [0, false],
  [`value`, false],
  [[], false],
  [new Date(0), false],
  [new Map(), false],
  [/pattern/u, false],
  [new Float64Array(2), false],
  [new RecordLike(), false],
])(`is_plain_object(%j) = %s`, (value, expected) => {
  expect(is_plain_object(value)).toBe(expected)
})

test.each([
  [true, { size: 10, open: false }],
  [{ open: true }, { size: 10, open: true }],
  [false, null],
  [undefined, null],
])(`with_defaults(%j) = %j`, (option, expected) => {
  expect(with_defaults(option, { size: 10, open: false })).toEqual(expected)
})

test(`evict_oldest drops the first-inserted key once the limit is reached`, () => {
  const cache = new Map(Object.entries({ a: 1, b: 2 }))
  evict_oldest(cache, 3)
  expect([...cache.keys()]).toEqual([`a`, `b`])
  evict_oldest(cache, 2)
  expect([...cache.keys()]).toEqual([`b`])
})

// JSON.stringify writes Infinity, -Infinity, NaN and null alike, so a cache keyed on it
// reused an unlimited option's entry for an unset one
test(`value_key tells values apart by type and content, and Maps by identity`, () => {
  const map = new Map([[`a`, 1]])
  const distinct = [Infinity, -Infinity, Number.NaN, null, `Infinity`, 0, -0, 1, `1`, map]
  const keys = distinct.map((value) => value_key({ value }))
  expect(new Set(keys).size).toBe(keys.length)
  expect(value_key(new Map(map))).not.toBe(value_key(map)) // a Map isn't spelled out as {}
  expect(value_key({ value: map })).toBe(value_key({ value: map }))
  // key order and undefined (unset) entries don't matter
  expect(value_key({ a: 1, b: [Infinity], c: undefined })).toBe(
    value_key({ b: [Infinity], a: 1 }),
  )
})

test(`memo_by_identity recomputes per object only when its key changes`, async () => {
  const memo = memo_by_identity<number>()
  const [one, two] = [{}, {}]
  const compute = vi.fn(() => compute.mock.calls.length)
  // reused; another object, however alike; another key replaces the kept result, so the first
  // key recomputes; the other object is untouched by those keys
  const results = [one, one, two, one, one, two].map((target, idx) =>
    memo(target, `aaabaa`[idx], compute),
  )
  expect(results).toEqual([1, 1, 2, 3, 4, 2])
  // a throwing compute caches nothing, and a rejected promise is dropped for a retry
  expect(() => memo(one, `c`, () => JSON.parse(`{`))).toThrow(SyntaxError)
  expect(memo(one, `c`, () => 7)).toBe(7)
  const async_memo = memo_by_identity<Promise<number>>()
  const failed = async_memo(one, `a`, () => Promise.reject(new Error(`lost`)))
  await expect(failed).rejects.toThrow(`lost`)
  await expect(async_memo(one, `a`, () => Promise.resolve(2))).resolves.toBe(2)
})

// value_key, not JSON: Infinity and null (which JSON writes alike) are different runs
test(`same_while_equal keeps the first of a run of equal values`, () => {
  const keep = same_while_equal<{ gap: number | null }>()
  const first = { gap: Infinity }
  expect(keep(first)).toBe(first)
  expect(keep({ gap: Infinity })).toBe(first)
  const next = { gap: null }
  expect(keep(next)).toBe(next)
})

test(`plain_copy deep-copies plain data, keeps other objects and an own __proto__ key`, () => {
  const own_proto = JSON.parse(`{"__proto__":{"flag":true}}`)
  const input = { list: [{ num: 1 }], typed: new Float64Array([1]), ...own_proto }
  const copy = plain_copy(input)
  expect(copy).toEqual(input)
  expect([copy.list[0] === input.list[0], copy.typed === input.typed]).toEqual([
    false,
    true,
  ])
  expect(Object.hasOwn(copy, `__proto__`)).toBe(true) // not assigned as the copy's prototype
  expect(Object.getPrototypeOf(copy)).toBe(Object.prototype)
})

// reference values of 32-bit FNV-1a
test.each([
  [``, 0x811c9dc5],
  [`a`, 0xe40c292c],
  [`foobar`, 0xbf9cf968],
])(`hash_string(%j) is %i`, (text, expected) => {
  expect(hash_string(text)).toBe(expected)
})

describe(`abortable`, () => {
  test(`settles with the task, a synchronous throw included`, async () => {
    const { signal } = new AbortController()
    await expect(abortable(() => 3, signal)).resolves.toBe(3)
    const fail = () => {
      throw new Error(`sync`)
    }
    await expect(abortable(fail, signal)).rejects.toThrow(`sync`)
  })

  // either way the caller gets an Error carrying the reason, never the raw reason
  test.each([`before`, `during`])(
    `an abort %s the task rejects with an Error`,
    async (when) => {
      const controller = new AbortController()
      if (when === `before`) controller.abort(`gone`)
      const task = vi.fn(() => new Promise<never>(() => {}))
      const run = abortable(task, controller.signal)
      expect(task).toHaveBeenCalledTimes(when === `before` ? 0 : 1) // started synchronously
      controller.abort(`gone`)
      await expect(run).rejects.toThrow(new Error(`gone`))
    },
  )
})

// the operation's outcome as an Error either way, or a timeout naming it, never a leaked timer
test.each<[string, () => Promise<number>, number | string]>([
  [`resolves`, async () => 3, 3],
  // oxlint-disable-next-line prefer-promise-reject-errors -- non-Errors become Errors
  [`rejects with a non-Error`, () => Promise.reject(`gone`), `gone`],
  [`times out`, () => new Promise<never>(() => {}), `encode timed out after 50ms`],
])(`with_timeout when the operation %s`, async (label, operation, expected) => {
  vi.useFakeTimers()
  try {
    const result = with_timeout(operation, 50, `encode`).catch((error: unknown) => error)
    if (label === `times out`) await vi.advanceTimersByTimeAsync(50)
    if (typeof expected === `number`) expect(await result).toBe(expected)
    else expect(await result).toEqual(new Error(expected))
    // settled before the deadline: its timer is cleared, not left to fire
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

test(`yield_turn resolves after a macrotask, not within the current microtask run`, async () => {
  const order: string[] = []
  const turn = yield_turn().then(() => order.push(`turn`))
  // a long microtask chain drains before any macrotask (queueMicrotask(resolve) would not wait)
  const chain = (async () => {
    for (let hop = 0; hop < 50; hop++) await Promise.resolve()
    order.push(`microtasks`)
  })()
  await Promise.all([turn, chain])
  expect(order).toEqual([`microtasks`, `turn`])
})
