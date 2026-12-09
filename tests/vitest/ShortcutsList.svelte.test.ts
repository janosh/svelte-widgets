import { ShortcutsList } from '#lib'
import shortcuts_source from '#lib/ShortcutsList.svelte?raw'
import type { ShortcutEntry } from '#lib'
import { flushSync } from 'svelte'
import { expect, test, vi } from 'vite-plus/test'
import { doc_query, render } from './index'

const text = (node: Element) => node.textContent?.replaceAll(/\s+/g, ` `).trim()

// keys render through format_shortcut (alternatives joined by ` / `), keys_label verbatim
test.each<[string, ShortcutEntry, string[]]>([
  [`single chord`, { keys: `Escape`, label: `Close` }, [`Esc`]],
  [`modifier chord`, { keys: `ctrl+shift+p`, label: `Palette` }, [`Ctrl+⇧+P`]],
  [
    `alternatives`,
    { keys: [`ArrowLeft`, `Control+ArrowLeft`], label: `Back` },
    [`←`, `Ctrl+←`],
  ],
  [
    `keys_label`,
    { keys: [`Control`, `Meta`], keys_label: `⌘/Ctrl + scroll`, label: `Zoom` },
    [`⌘/Ctrl + scroll`],
  ],
])(`%s`, (_name, entry, kbds) => {
  render(ShortcutsList, { shortcuts: [entry] })
  const kbd_texts = [...document.querySelectorAll(`dt kbd`)].map(text)
  expect(kbd_texts).toEqual(kbds)
  expect(text(doc_query(`dt`))).toBe(kbds.join(` / `))
  expect(doc_query(`dd`).textContent).toBe(entry.label)
  // the key cell may wrap (between chords, or inside a free-form keys_label)
  expect(doc_query(`dt`).getAttribute(`style`)).not.toContain(`white-space`)
  expect(doc_query(`dt kbd`).classList.contains(`keys-label`)).toBe(
    Boolean(entry.keys_label),
  )
})

// a long key cell ("Arrows / Home / End / Enter") took ~60% of a narrow row and wrapped the
// descriptions a word per line; happy-dom ignores nested CSS, so this reads the rules
test(`the key column is capped and only free-form key labels wrap inside a chip`, () => {
  expect(shortcuts_source).toMatch(/grid-template-columns: fit-content\(40%\) 1fr;/)
  expect(shortcuts_source).toMatch(
    /white-space: nowrap;[^\n]*\n\s*&\.keys-label \{\s*display: inline-block;[^\n]*\n\s*white-space: normal;/,
  )
})

test(`mod renders as the platform's primary modifier`, () => {
  vi.stubGlobal(`navigator`, { userAgent: `Macintosh` })
  try {
    render(ShortcutsList, { shortcuts: [{ keys: `mod+k`, label: `Search` }] })
    expect(text(doc_query(`dt kbd`))).toBe(`⌘+K`)
  } finally {
    vi.unstubAllGlobals()
  }
})

test(`collapsed by default, keeps row order, takes summary, class and bind:open`, () => {
  const shortcuts = [
    { keys: `r`, label: `Reset camera` },
    { keys: `f`, label: `Toggle fullscreen` },
  ]
  render(ShortcutsList, { shortcuts, summary: `Keys`, class: `extra` })
  const details = doc_query<HTMLDetailsElement>(`details.shortcuts-list.extra`)
  expect(details.open).toBe(false)
  expect(doc_query(`summary`).textContent).toBe(`Keys`)
  expect([...details.querySelectorAll(`dd`)].map(text)).toEqual([
    `Reset camera`,
    `Toggle fullscreen`,
  ])
  document.body.innerHTML = ``

  render(ShortcutsList, { shortcuts, open: true })
  expect(doc_query<HTMLDetailsElement>(`details`).open).toBe(true)
  expect(doc_query(`summary`).textContent).toBe(`Keyboard shortcuts`)
  flushSync()
})
