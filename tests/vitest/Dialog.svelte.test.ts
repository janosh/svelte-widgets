import { createRawSnippet, tick, type ComponentProps } from 'svelte'
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test'
import {
  active_in,
  click,
  create_element,
  doc_query,
  escape_key,
  render,
  pointer_event,
  tree_query,
  tree_target,
  type TreeMode,
} from './index'
import TestDialog from './TestDialog.svelte'
import { escape_layer, focusable } from '#lib/attachments/shared.ts'
import Sheet from '#lib/Sheet.svelte'
import * as dialog_helpers from '#lib/dialog.ts'

describe(`Dialog`, () => {
  type DialogProps = ComponentProps<typeof TestDialog>
  let unmount_dialog: () => Promise<void>
  let target: HTMLElement = document.body
  const mount_dialog = (extra: Partial<DialogProps> = {}, mode: TreeMode = `light`) => {
    const props = $state({ ...extra })
    target = tree_target(mode)
    unmount_dialog = render(TestDialog, props, target)
    return props
  }
  const item = (test_id: string) =>
    tree_query<HTMLButtonElement>(target, `[data-testid="${test_id}"]`)
  const trigger = () => item(`dialog-trigger`)
  const surface = () => target.querySelector<HTMLDialogElement>(`dialog.dialog`)
  const open_surface = () => tree_query<HTMLDialogElement>(target, `dialog.dialog`)
  const press_backdrop_at = (
    dialog: HTMLDialogElement,
    client_x: number,
    client_y: number,
  ) => {
    dialog.getBoundingClientRect = () =>
      ({ top: 10, right: 110, bottom: 110, left: 10 }) as DOMRect
    dialog.dispatchEvent(pointer_event(`pointerdown`, client_x, client_y))
  }
  // jsdom has no `closedby` light dismiss, so this doubles as the no-support fallback test
  const press_dialog_at = (dialog: HTMLDialogElement, client_x = 0, client_y = 0) => {
    press_backdrop_at(dialog, client_x, client_y)
    dialog.dispatchEvent(pointer_event(`click`, client_x, client_y))
  }
  // Escape as the browser drives it: a cancelable cancel event, then close unless prevented
  const cancel_dialog = (dialog: HTMLDialogElement) => {
    const event = new Event(`cancel`, { cancelable: true })
    dialog.dispatchEvent(event)
    if (!event.defaultPrevented) dialog.close()
  }
  // Chromium 156+ light dismiss: the backdrop press ends in cancel + close, with no click
  const light_dismiss = (dialog: HTMLDialogElement) => {
    press_backdrop_at(dialog, 0, 0)
    cancel_dialog(dialog)
  }
  const dismiss = { pointer: press_dialog_at, escape: cancel_dialog, light_dismiss }

  test(`trigger opens a native surface with header, footer, attributes and binding`, async () => {
    const show_modal = vi.spyOn(HTMLDialogElement.prototype, `showModal`)
    mount_dialog({
      id: `profile-dialog`,
      class: `consumer-class`,
      backdrop_dim: false,
      backdrop_blur: true,
    })
    expect(surface()).toBeNull()
    expect(trigger().getAttribute(`aria-expanded`)).toBe(`false`)
    expect(trigger().getAttribute(`aria-controls`)).toBeNull()

    await click(trigger())

    const dialog = open_surface()
    expect(show_modal).toHaveBeenCalledOnce()
    expect(dialog.open).toBe(true)
    expect(dialog.id).toBe(`profile-dialog`)
    expect(dialog.id).toBe(trigger().getAttribute(`aria-controls`))
    expect(dialog.getAttribute(`closedby`)).toBe(`any`)
    expect(dialog.getAttribute(`aria-labelledby`)).toBe(`test-dialog-title`)
    expect(dialog.classList.contains(`consumer-class`)).toBe(true)
    expect(dialog.hasAttribute(`data-backdrop-dim`)).toBe(false)
    expect(dialog.hasAttribute(`data-backdrop-blur`)).toBe(true)
    expect(trigger().getAttribute(`aria-expanded`)).toBe(`true`)
    expect(item(`dialog-footer`).textContent).toBe(`Changes are local`)
    expect(item(`bound-surface`).textContent).toBe(dialog.id)
  })

  // `open`: inside a notebook widget's shadow root, where document.activeElement is the host
  test.each([
    [`any`, `escape`, `escape`, `light`],
    [`any`, `pointer`, `pointer`, `light`],
    [`any`, `light_dismiss`, `pointer`, `light`],
    [`closerequest`, `escape`, `escape`, `light`],
    [`any`, `escape`, `escape`, `open`],
    [`any`, `pointer`, `pointer`, `closed`],
  ] as const)(
    `closedby=%s closes on %s, reported as %s, and restores focus (%s DOM)`,
    async (closedby, dismissal, via, mode) => {
      const [on_open, on_close] = [vi.fn(), vi.fn()]
      mount_dialog({ closedby, on_open, on_close }, mode)
      trigger().focus()
      await click(trigger())
      expect(on_open).toHaveBeenCalledExactlyOnceWith({ via: `trigger` })

      const dialog = open_surface()
      press_dialog_at(dialog, 50, 50) // a press inside the box never dismisses
      await tick()
      expect(surface()).toBe(dialog)
      item(`dialog-action`).focus() // happy-dom's showModal leaves focus on the trigger
      dismiss[dismissal](dialog)
      await tick()

      expect(surface()).toBeNull()
      expect(on_close).toHaveBeenCalledExactlyOnceWith({ via })
      expect(active_in(trigger())).toBe(trigger())
      expect(trigger().getAttribute(`aria-controls`)).toBeNull()

      const next_target = create_element(`button`)
      next_target.focus()
      await unmount_dialog()
      expect(document.activeElement).toBe(next_target)
    },
  )

  // a stale opener would yank focus back (and scroll the page) after a blank-page click
  test(`a programmatic reopen from body doesn't restore the previous opener`, async () => {
    const props = mount_dialog({ open: false })
    trigger().focus()
    await click(trigger())
    await click(item(`dialog-action`))
    expect(document.activeElement).toBe(trigger())

    trigger().blur() // a press on blank page leaves focus on body
    props.open = true
    await tick()
    await click(item(`dialog-action`))
    expect(surface()).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })

  test(`snippet, native and controlled closes each report once`, async () => {
    const [on_open, on_close, onclose] = [vi.fn(), vi.fn(), vi.fn()]
    const props = mount_dialog({ open: false, on_open, on_close, onclose })
    const reopen = async () => {
      props.open = true
      await tick()
    }
    trigger().focus()
    await reopen()

    await click(item(`dialog-action`))
    expect([props.open, surface(), on_close.mock.calls]).toEqual([
      false,
      null,
      [[{ via: `close` }]],
    ])

    await reopen()
    open_surface().close()
    await tick()
    expect([props.open, surface()]).toEqual([false, null])
    expect(on_close).toHaveBeenCalledTimes(2)
    expect(on_close).toHaveBeenLastCalledWith({ via: `close` })

    // a controlled close reports `programmatic` and still forwards the native close event
    await reopen()
    props.open = false
    await tick()
    expect(surface()).toBeNull()
    expect(on_close).toHaveBeenLastCalledWith({ via: `programmatic` })
    expect([on_close.mock.calls.length, onclose.mock.calls.length]).toEqual([3, 3])
    expect(on_open.mock.calls).toEqual([1, 2, 3].map(() => [{ via: `programmatic` }]))
    expect(document.activeElement).toBe(trigger())
  })

  test.each([
    [false, false],
    [true, false],
    [false, true],
    [true, true],
  ])(
    `mounting with open=%s (sheet: %s) reports nothing; the bound prop reports programmatic`,
    async (initially_open, sheet) => {
      const [on_open, on_close] = [vi.fn(), vi.fn()]
      const props = mount_dialog({ open: initially_open, sheet, on_open, on_close })
      await tick()
      expect([on_open.mock.calls, on_close.mock.calls]).toEqual([[], []])

      props.open = !initially_open
      await tick()
      props.open = initially_open
      await tick()
      expect(Boolean(surface()?.open)).toBe(initially_open)
      // Sheet forwards both callbacks to its Dialog, which reports each change once
      expect(on_open.mock.calls).toEqual([[{ via: `programmatic` }]])
      expect(on_close.mock.calls).toEqual([[{ via: `programmatic` }]])
    },
  )

  // the first callback flips the state back once; the flip is a new change, reported in turn
  test.each([
    [`on_open closing`, true],
    [`on_close reopening`, false],
  ] as const)(`%s the dialog reports the flip back`, async (_label, flip_on_open) => {
    const [on_open, on_close] = [vi.fn(), vi.fn()]
    const [first, second] = flip_on_open ? [on_open, on_close] : [on_close, on_open]
    first.mockImplementationOnce(() => (props.open = !flip_on_open))
    const props = mount_dialog({ open: !flip_on_open, on_open, on_close })

    await click(flip_on_open ? trigger() : item(`dialog-action`))
    await tick()
    expect([props.open, Boolean(surface()?.open)]).toEqual([!flip_on_open, !flip_on_open])
    expect([first.mock.calls, second.mock.calls]).toEqual([
      [[{ via: flip_on_open ? `trigger` : `close` }]],
      [[{ via: `programmatic` }]],
    ])
  })

  test(`a stale native close cannot close a rapidly reopened dialog`, async () => {
    const props = mount_dialog({ open: true })
    const old_surface = open_surface()

    props.open = false
    await tick()
    props.open = true
    await tick()
    expect(surface()).not.toBe(old_surface)
    old_surface.dispatchEvent(new Event(`close`))
    expect(props.open).toBe(true)
  })

  test.each([
    [`closedby=none`, { closedby: `none` }, `pointer`],
    [`closedby=none`, { closedby: `none` }, `escape`],
    [`closedby=closerequest`, { closedby: `closerequest` }, `pointer`],
    [
      `a preventing oncancel`,
      { oncancel: (event: Event) => event.preventDefault() },
      `escape`,
    ],
  ] as const)(`%s ignores %s dismissal`, async (_label, extra, via) => {
    const on_close = vi.fn()
    mount_dialog({ ...extra, open: true, on_close })
    dismiss[via](open_surface())
    await tick()
    expect(surface()?.open).toBe(true)
    // the ignored dismissal must not leave its reason behind for the next close
    await click(item(`dialog-action`))
    expect(on_close).toHaveBeenCalledExactlyOnceWith({ via: `close` })
  })

  test(`nested dialogs stack, close independently, and restore each opener`, async () => {
    const on_close = vi.fn()
    const on_nested_close = vi.fn()
    mount_dialog({ nested: true, on_close, on_nested_close })
    trigger().focus()
    await click(trigger())

    const nested_trigger = item(`nested-trigger`)
    nested_trigger.focus()
    await click(nested_trigger)

    const dialogs = [...document.querySelectorAll<HTMLDialogElement>(`dialog.dialog`)]
    expect(dialogs).toHaveLength(2)
    expect(dialogs.every(({ open }) => open)).toBe(true)
    expect(dialogs[0].contains(dialogs[1])).toBe(true)

    cancel_dialog(dialogs[1])
    await tick()
    expect(document.querySelectorAll(`dialog.dialog`)).toHaveLength(1)
    expect(dialogs[0].open).toBe(true)
    expect(document.activeElement).toBe(nested_trigger)
    expect(on_nested_close).toHaveBeenCalledExactlyOnceWith({ via: `escape` })
    expect(on_close).not.toHaveBeenCalled()

    cancel_dialog(dialogs[0])
    await tick()
    expect(surface()).toBeNull()
    expect(document.activeElement).toBe(trigger())
    expect(on_close).toHaveBeenCalledExactlyOnceWith({ via: `escape` })
  })

  // the Escape layer stack listens on document capture, so a pane or menu left open behind
  // the modal would otherwise take Escape and cancel the dialog's own close
  test(`an older Escape layer behind the open modal doesn't see Escape`, async () => {
    const pane_escape = vi.fn()
    onTestFinished(escape_layer(pane_escape, { consume: true }))
    mount_dialog()
    await click(trigger())

    const event = escape_key()
    item(`dialog-action`).dispatchEvent(event)
    expect(pane_escape).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false) // native cancel still closes the dialog

    cancel_dialog(open_surface())
    await tick()
    document.body.dispatchEvent(escape_key())
    expect(pane_escape).toHaveBeenCalledOnce() // the barrier left with the dialog
  })

  // browsers fire `close` a task after close(), so a dialog reopened in between hears the
  // earlier opening's close event: that mustn't drop the new opening's barrier
  test(`a late close event from an earlier opening keeps a reopened dialog's barrier`, () => {
    const pane_escape = vi.fn()
    onTestFinished(escape_layer(pane_escape, { consume: true }))
    const dialog = document.createElement(`dialog`)
    document.body.append(dialog)
    dialog_helpers.show_modal(dialog)
    dialog.close()
    dialog_helpers.show_modal(dialog)
    dialog.dispatchEvent(new Event(`close`)) // the first opening's, arriving late
    document.body.dispatchEvent(escape_key())
    expect(pane_escape).not.toHaveBeenCalled()
  })

  test(`Sheet forwards Dialog bindings, attributes, snippets, controls and callbacks`, async () => {
    const [on_open, on_close] = [vi.fn(), vi.fn()]
    const props = mount_dialog({
      open: false,
      sheet: true,
      on_open,
      on_close,
      class: `consumer-class`,
      closedby: `none`,
      side: `left`,
    })
    await click(trigger())

    const dialog = doc_query<HTMLDialogElement>(`dialog.sheet`)
    expect(dialog.classList.contains(`consumer-class`)).toBe(true)
    expect([dialog.getAttribute(`closedby`), dialog.dataset.side]).toEqual([
      `none`,
      `left`,
    ])
    expect(dialog.getAttribute(`aria-labelledby`)).toBe(`test-dialog-title`)
    expect(item(`dialog-footer`).textContent).toBe(`Changes are local`)

    await click(item(`dialog-action`))
    expect([props.open, document.querySelector(`dialog.sheet`)]).toEqual([false, null])
    expect([on_open.mock.calls, on_close.mock.calls]).toEqual([
      [[{ via: `trigger` }]],
      [[{ via: `close` }]],
    ])
  })

  test.each([
    [{}, `Sheet`],
    [{ 'aria-label': `Filters` }, `Filters`],
  ])(`an open Sheet with props %j is named %j`, (label_props, expected) => {
    const children = createRawSnippet(() => ({ render: () => `<p>Body</p>` }))
    render(Sheet, { open: true, children, ...label_props })
    const dialog = doc_query<HTMLDialogElement>(`dialog.sheet`)
    expect(dialog.getAttribute(`aria-label`)).toBe(expected)
    expect(dialog.hasAttribute(`aria-labelledby`)).toBe(false)
  })

  test(`unmounting an open dialog restores focus without reporting a close`, async () => {
    const on_close = vi.fn()
    const focus_origin = create_element(`button`)
    focus_origin.focus()
    mount_dialog({ open: true, on_close })
    expect(open_surface().open).toBe(true)

    await unmount_dialog()
    expect(surface()).toBeNull()
    expect(on_close).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(focus_origin)
  })
})

test.each([
  [`an HTML element`, () => document.createElement(`button`), true],
  [
    `an SVG element`,
    () => document.createElementNS(`http://www.w3.org/2000/svg`, `circle`),
    true,
  ],
  [`a text node`, () => document.createTextNode(`x`), false],
  [`null`, () => null, false],
])(`focusable returns %s only when it can take focus`, (_desc, make, can_focus) => {
  const target = make()
  expect(focusable(target)).toBe(can_focus ? target : null)
})
