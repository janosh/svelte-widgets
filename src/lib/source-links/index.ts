// Link unambiguous source names and function calls to files or exported definitions.
// `virtual:source-symbols` supplies locations pinned to the build commit.

import { merge_defaults, SOURCE_LINKS_LABELS, type SourceLinksLabels } from '../labels.ts'

export type SourceSymbols = {
  repo: string // repository URL, e.g. https://github.com/janosh/svelte-widgets
  ref: string // commit the site was built from (`main` when built outside git)
  files: string[] // repo-relative source paths, e.g. /src/lib/Footer.svelte
  symbols: Record<string, string> // exported name -> `/path.ts#L12`
}

export type SourceLinks = {
  // Accepts a source name or function call; undefined when unknown or ambiguous.
  // Returns the repo path, with `#Lline` for exported definitions.
  source_location: (name: string) => string | undefined
  source_href: (name: string) => string | undefined
  // Svelte attachment: links every matching <code> under `root`, now and as content arrives
  link_source_mentions: (root: HTMLElement) => () => void
}

// Marks generated anchors and records the code-span text each was built from, so a later
// scan can tell a stale link from a current one
const OWN_LINK_ATTR = `data-source-link`
// code blocks, links and controls: a link nested in a control is a focus stop assistive tech
// can't reach
const SKIPPED_CONTEXTS = `a, pre, button, summary, [role="button"], [role="link"], [role="tab"], [role="option"], [role^="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="treeitem"]`

export function create_source_links(
  { repo, ref, files, symbols }: SourceSymbols,
  labels?: Partial<SourceLinksLabels>,
): SourceLinks {
  const msg = merge_defaults(SOURCE_LINKS_LABELS, labels)
  // name -> repo path, or null once two files claim the name
  const location_by_name = new Map<string, string | null>()
  const register = (name: string, location: string): void => {
    location_by_name.set(name, location_by_name.has(name) ? null : location)
  }
  for (const path of files) {
    const basename = path.split(`/`).pop() ?? path
    register(basename, path)
    // Components are referred to by bare name far more often than by file name
    if (basename.endsWith(`.svelte`)) register(basename.slice(0, -`.svelte`.length), path)
  }
  for (const [name, location] of Object.entries(symbols))
    if (!location_by_name.has(name)) location_by_name.set(name, location)

  const source_location = (name: string): string | undefined => {
    const mention = name.trim()
    const source_name = location_by_name.has(mention)
      ? mention
      : mention.replace(/^(?<name>[A-Za-z_$][\w$]*)\s*\(.*\)$/su, `$<name>`)
    return location_by_name.get(source_name) ?? undefined
  }
  const source_href = (name: string): string | undefined => {
    const location = source_location(name)
    return location && `${repo}/blob/${ref}${location}`
  }

  // Client-side navigation swaps the page inside the same root, hence the MutationObserver.
  // The anchor goes inside the code element and adopts its child nodes, keeping Svelte's
  // references to them valid; code already holding a link is left alone.
  const link_source_mentions = (root: HTMLElement): (() => void) => {
    const scan = (): void => {
      for (const code of root.querySelectorAll(`code`)) {
        if (code.closest(SKIPPED_CONTEXTS)) continue
        const existing = code.querySelector(`a`)
        const built_from = existing?.getAttribute(OWN_LINK_ATTR) ?? null
        // An anchor without the generated-link marker is authored and stays untouched.
        if (existing && built_from === null) continue
        const name = code.textContent.trim()
        if (existing) {
          // The generated anchor owns the span's text nodes, so Svelte patches text in place and the
          // span stops matching the name the link was built from — without this the link
          // points at what the span used to say, forever.
          if (built_from === name) continue
          code.append(...existing.childNodes)
          existing.remove()
        }
        const location = source_location(name)
        if (!location) continue
        const link = document.createElement(`a`)
        link.href = `${repo}/blob/${ref}${location}`
        link.target = `_blank`
        link.rel = `noopener`
        link.title = msg.link_title(location.slice(1))
        link.setAttribute(OWN_LINK_ATTR, name)
        link.append(...code.childNodes)
        code.append(link)
      }
    }
    let frame = 0
    // Keeps a pending scan: replacing it would starve scans on a page mutating every frame
    const schedule = (): void => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        scan()
      })
    }
    schedule()
    const observer = new MutationObserver(schedule)
    // `characterData` because a reactive `<code>{name}</code>` rewrites its text node in
    // place: no childList record, but the link built from the old text is now wrong. The
    // rAF above coalesces the extra traffic to one scan per frame.
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }

  return { source_location, source_href, link_source_mentions }
}
