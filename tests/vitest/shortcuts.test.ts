import {
  event_to_combo,
  format_shortcut_keys,
  matches_shortcut,
  normalize_combo,
  run_hotkeys,
  shortcut_attrs,
  shortcut_entries,
  shortcuts_in_scopes,
} from '#lib/shortcuts.ts'
import type { Shortcut } from '#lib/shortcuts.ts'
import { describe, expect, test, vi } from 'vite-plus/test'
import { create_element, stub_props } from './index'
import { stub_modal_dialog } from './shortcuts.test-utils'

const reset: Shortcut = { keys: `R`, description: `Reset camera`, scopes: [`camera`] }
const first: Shortcut = {
  keys: `Home Control+ArrowLeft`,
  description: `First frame`,
  scopes: [`sequence`],
}
const jump: Shortcut = {
  keys: `0 1 2`,
  label: `0-2`,
  description: `Jump`,
  scopes: [`sequence`, `camera`],
}

describe(`shortcut registry helpers`, () => {
  test.each([
    [reset, `R`],
    [first, `Home / Ctrl+←`],
    [{ ...reset, keys: `- +` }, `- / +`],
    [{ ...reset, keys: `Escape Shift+V` }, `Esc / ⇧+V`],
    [jump, `0-2`],
  ])(`format_shortcut_keys(%j) is %s`, (shortcut, expected) => {
    expect(format_shortcut_keys(shortcut)).toBe(expected)
  })

  test(`shortcut_attrs gives aria-keyshortcuts and a title naming the keys`, () => {
    expect(shortcut_attrs(reset)).toEqual({
      'aria-keyshortcuts': `R`,
      title: `Reset camera (R)`,
    })
    expect(shortcut_attrs(first, `Rewind`).title).toBe(`Rewind (Home / Ctrl+←)`)
  })

  test(`shortcut_entries maps to ShortcutsList rows`, () => {
    expect(shortcut_entries([first, jump])).toEqual([
      {
        keys: [`Home`, `Control+ArrowLeft`],
        label: `First frame`,
        keys_label: undefined,
      },
      { keys: [`0`, `1`, `2`], label: `Jump`, keys_label: `0-2` },
    ])
  })

  test.each([
    [
      [`camera`, `camera`],
      [reset, jump],
    ],
    [[`sequence`], [first, jump]],
    [[`nope`], []],
    [[], []],
  ])(`shortcuts_in_scopes(%j) keeps input order, each once`, (scopes, expected) => {
    expect(shortcuts_in_scopes([reset, first, jump], scopes)).toEqual(expected)
  })
})

const [mac, linux] = [`Macintosh; Intel Mac OS X 10_15`, `X11; Linux x86_64`]
type KeyInit = KeyboardEventInit & { mod?: boolean; alt_graph?: boolean }
// `mod` is Ctrl here: the platform defaults to Linux unless a row names a user agent.
// alt_graph reports AltGraph from getModifierState, as Linux does for AltGr.
const keydown = ({ mod, alt_graph, ...init }: KeyInit) => {
  const event = new KeyboardEvent(`keydown`, {
    bubbles: true,
    cancelable: true,
    ctrlKey: mod,
    ...init,
  })
  if (alt_graph)
    Object.defineProperty(event, `getModifierState`, {
      value: (key: string) => key === `AltGraph`,
    })
  return event
}

describe(`layout-aware matching`, () => {
  // event.key first, then the physical code: Digit* for non-alphanumeric keys, Key* only in
  // chords whose key is non-ASCII or Dead, never under AltGr
  test.each<[string, KeyInit, boolean, string?]>([
    [`shift+1`, { key: `1` }, false],
    [`shift+1`, { key: `!`, code: `Digit1`, shiftKey: true }, true],
    [`1`, { key: `1`, shiftKey: true }, false],
    [`!`, { key: `!`, code: `Digit1`, shiftKey: true }, true],
    [`alt+k`, { key: `˚`, code: `KeyK`, altKey: true }, true], // macOS Option+K
    [`alt+t`, { key: `†`, code: `KeyT`, altKey: true }, true],
    [`alt+shift+k`, { key: `\uF8FF`, code: `KeyK`, altKey: true, shiftKey: true }, true],
    [`alt+e`, { key: `Dead`, code: `KeyE`, altKey: true }, true],
    [`mod+k`, { key: `л`, code: `KeyK`, mod: true }, true], // Cyrillic Ctrl+K
    [`k`, { key: `л`, code: `KeyK` }, false], // typing Cyrillic is not a shortcut
    [`mod+k`, { key: `t`, code: `KeyK`, ctrlKey: true }, false], // Dvorak: the key says t
    [`w`, { key: `,`, code: `KeyW` }, false],
    [`mod+w`, { key: `,`, code: `KeyW`, ctrlKey: true }, false],
    [`m`, { key: `,`, code: `KeyM` }, false], // AZERTY
    [`1`, { key: `&`, code: `Digit1` }, true], // AZERTY, documented limitation
    [`ctrl+alt+a`, { key: `ą`, code: `KeyA`, ctrlKey: true, altKey: true }, false],
    [`ctrl+alt+7`, { key: `{`, code: `Digit7`, ctrlKey: true, altKey: true }, false],
    [`7`, { key: `{`, code: `Digit7`, alt_graph: true }, false], // Linux AltGr
    [`ctrl+alt+k`, { key: `˚`, code: `KeyK`, ctrlKey: true, altKey: true }, true, mac],
    // positional fallback: mac Dvorak's T key sends KeyK, documented limitation
    [`alt+t`, { key: `†`, code: `KeyK`, altKey: true }, false, mac],
    // a Mac Option layer typing ASCII still counts as composed (German Option+L is `@`)
    [`alt+l`, { key: `@`, code: `KeyL`, altKey: true }, true, mac],
    // Option chords of non-letter keys never match on macOS, documented limitation
    [`alt+space`, { key: `\u00A0`, code: `Space`, altKey: true }, false, mac],
  ])(`matches_shortcut(%j) with %j is %s (%s)`, (combo, init, expected, user_agent) => {
    stub_props(globalThis.navigator, { userAgent: user_agent ?? linux })
    expect(matches_shortcut(keydown(init), combo)).toBe(expected)
  })

  test.each<[string, KeyInit, string]>([
    [mac, { key: `˚`, code: `KeyK`, altKey: true }, `alt+k`],
    [linux, { key: `л`, code: `KeyK`, ctrlKey: true }, `mod+k`],
    // the code fallback records only composed keys: what the layout typed wins otherwise
    [linux, { key: `!`, code: `Digit1`, shiftKey: true }, `!`],
    [linux, { key: `-`, code: `Digit6` }, `-`], // AZERTY minus
    [mac, { key: `@`, code: `KeyL`, altKey: true }, `alt+l`], // German Option+L
    [linux, { key: `,`, code: `KeyW`, ctrlKey: true }, `mod+comma`], // Dvorak
    [linux, { key: `ą`, code: `KeyA`, ctrlKey: true, altKey: true }, `mod+alt+ą`], // AltGr
  ])(`event_to_combo on %s with %j is %s`, (user_agent, init, expected) => {
    stub_props(globalThis.navigator, { userAgent: user_agent })
    const event = keydown(init)
    expect(event_to_combo(event)).toBe(expected)
    expect(matches_shortcut(event, expected)).toBe(true)
  })

  test(`normalize_combo keeps shift on digits`, () => {
    expect(normalize_combo(`shift+1`)).toBe(`shift+1`)
  })
})

describe(`run_hotkeys`, () => {
  // An Option-composed character in a text field is typing (é, ą, German Option+L's `@`),
  // unless the binding opts into inputs; outside a field it is the chord. An ASCII Alt
  // chord off mac (Alt+Shift+1 is `!` there, which types nothing) always fires.
  test.each<[string, boolean, boolean]>([
    [`textarea`, false, false],
    [`div`, false, true],
    [`textarea`, true, true],
  ])(
    `Option-composed key in a %s (allow_in_inputs=%s) fires: %s`,
    (tag, allow_in_inputs, composed_fired) => {
      for (const [keys, init, composed, user_agent] of [
        [`alt+e`, { key: `Dead`, code: `KeyE`, altKey: true }, true, mac],
        [`alt+a`, { key: `ą`, code: `KeyA`, altKey: true }, true, mac],
        [`alt+l`, { key: `@`, code: `KeyL`, altKey: true }, true, mac],
        [
          `alt+shift+1`,
          { key: `!`, code: `Digit1`, altKey: true, shiftKey: true },
          false,
          linux,
        ],
      ] as const) {
        stub_props(globalThis.navigator, { userAgent: user_agent })
        const fired = composed ? composed_fired : true
        const handler = vi.fn()
        const event = keydown(init)
        create_element(tag).addEventListener(`keydown`, (key_event) =>
          run_hotkeys(key_event, [{ keys, handler, allow_in_inputs }]),
        )
        document.body.lastElementChild?.dispatchEvent(event)
        expect(handler).toHaveBeenCalledTimes(fired ? 1 : 0)
        expect(event.defaultPrevented).toBe(fired)
      }
    },
  )

  // modal_owner omitted skips the check, document.body yields to any modal, an owner inside
  // the modal still fires. A blocked key is left unprevented for the modal.
  test.each<[string, `none` | `body` | `inside` | `outside`, boolean, boolean]>([
    [`option omitted, foreign modal`, `none`, true, true],
    [`body owner, no modal`, `body`, false, true],
    [`body owner, foreign modal`, `body`, true, false],
    [`owner inside the modal`, `inside`, true, true],
    [`owner outside the modal`, `outside`, true, false],
  ])(`modal rule: %s`, (_desc, owner_kind, modal, fired) => {
    const owner = create_element()
    if (modal) {
      const dialog = stub_modal_dialog()
      if (owner_kind === `inside`) dialog.append(owner)
    }
    const modal_owner =
      owner_kind === `none` ? undefined : owner_kind === `body` ? document.body : owner
    const handler = vi.fn()
    const event = keydown({ key: `k`, mod: true })
    expect(run_hotkeys(event, [{ keys: `mod+k`, handler }], { modal_owner })).toBe(fired)
    expect(handler).toHaveBeenCalledTimes(fired ? 1 : 0)
    expect(event.defaultPrevented).toBe(fired)
  })
})
