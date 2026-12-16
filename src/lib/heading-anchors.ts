// Shared heading text, Markdown IDs, and opt-in dynamic DOM enhancement.
import { decodeHTML } from 'entities/decode'
import { reserve_heading_id } from './internal/heading-ids.ts'
import {
  mask_svelte_expressions,
  strip_svelte_expressions,
} from './internal/svelte-expressions.ts'
import { HTML_ATTR_SRC } from './utils'

// Comments, then tags. Quoted attributes may contain `>`; only an unquoted one ends a tag.
const heading_attrs = String.raw`(?:[^>"']|"[^"]*"|'[^']*')*`
const markup_regex = new RegExp(
  String.raw`<!--[^]*?-->|<\/?[A-Za-z][^\s/>]*(?<attrs>${heading_attrs})>`,
  `gu`,
)
const attribute_regex = new RegExp(HTML_ATTR_SRC, `g`)
const html_string_expression_regex = /\{@html\s+(?<json>"(?:\\.|[^"\\])*")\s*\}/gu
const tex_annotation_regex =
  /<annotation\b[^>]*encoding="application\/x-tex"[^>]*>(?<tex>[\s\S]*?)<\/annotation>/iu

// Markdown escapes `&`, `<`, `{` and friends in text, so `Using {foo}` arrives as
// `Using &#123;foo&#125;`; slugging the raw source would bake `123` into the id.
// Strict: like CommonMark (and marked's escaping), only `;`-terminated references decode, so
// a URL's `?a&notify=1` keeps its `&not`. Heading text uses the HTML text decoder instead.
export { decodeHTMLStrict as decode_entities } from 'entities/decode'

const extract_math_sources = (inner: string): string =>
  inner.replaceAll(html_string_expression_regex, (expression, json: string) => {
    let html: unknown
    try {
      html = JSON.parse(json)
    } catch {
      return expression
    }
    if (typeof html !== `string`) return expression
    const tex = tex_annotation_regex.exec(html)?.groups?.tex
    // still entity-encoded, so a decoded `<` cannot open a tag before heading_text decodes
    return tex ? tex.replaceAll(/[{}]/gu, ``) : expression
  })

// Shared by heading IDs and the Markdown content manifest. Decode last so escaped tags
// remain text, while rendered markup and dynamic expressions do not enter the slug.
// Expressions go first: a `<` or `>` in their code must not open or end a tag. Decodes like
// the DOM (and Svelte) read text, so `&copy 2024` matches the rendered heading's text.
export const heading_text = (inner: string, svelte = true): string => {
  const markup = svelte ? strip_svelte_expressions(extract_math_sources(inner)) : inner
  return decodeHTML(markup.replaceAll(markup_regex, ``)).trim()
}

// keeps Unicode letters and marks, normalizes to NFC, and separates on punctuation runs so
// distinct headings don't collapse to one slug
export const slugify_heading = (text: string): string =>
  text
    .toLowerCase()
    .normalize(`NFC`)
    // so `foo.bar` cannot collide with `foobar`
    .replaceAll(/[^\p{L}\p{M}\p{N}_]+/gu, `-`)
    .replaceAll(/^-|-$/gu, ``) // trim leading/trailing dashes

const id_cursors = new WeakMap<
  Set<string>,
  {
    tail: SetIterator<string>
    size: number
    suffixes: Map<string, number>
  }
>()

// Reserve the first free id, including holes left by earlier deletions.
export function unique_heading_id(base_id: string, used_ids: Set<string>): string {
  const base = base_id || `section`
  if (!used_ids.has(base)) {
    used_ids.add(base)
    return base
  }
  // Only a native Set can undo a tentative insertion without notifying observers.
  if (
    used_ids.add !== Set.prototype.add ||
    used_ids.delete !== Set.prototype.delete ||
    used_ids.values !== Set.prototype.values
  )
    return reserve_heading_id(base, used_ids)

  let cursor = id_cursors.get(used_ids)
  if (!cursor) {
    // Avoid walking a large pre-filled set for a single collision.
    if (!used_ids.has(`${base}-1`)) return reserve_heading_id(base, used_ids)
    cursor = { tail: used_ids.values(), size: 0, suffixes: new Map() }
    id_cursors.set(used_ids, cursor)
  }
  const id = reserve_heading_id(base, used_ids, cursor.suffixes)
  // Set iterators see later insertions until exhausted. Stop at our new id, the
  // last entry, so the next call sees only additions since this one. Counting
  // those catches a deletion even if another insertion kept the size unchanged.
  let expected = cursor.size
  for (const added of cursor.tail) {
    expected++
    if (added === id) break
  }
  cursor.size = used_ids.size
  if (expected === used_ids.size) return id

  id_cursors.delete(used_ids)
  used_ids.delete(id)
  return reserve_heading_id(base, used_ids)
}

const link_svg = `<svg width="16" height="16" viewBox="0 0 16 16" aria-label="Link to heading" role="img"><path d="M7.775 3.275a.75.75 0 0 0 1.06 1.06l1.25-1.25a2 2 0 1 1 2.83 2.83l-2.5 2.5a2 2 0 0 1-2.83 0 .75.75 0 0 0-1.06 1.06 3.5 3.5 0 0 0 4.95 0l2.5-2.5a3.5 3.5 0 0 0-4.95-4.95l-1.25 1.25zm-4.69 9.64a2 2 0 0 1 0-2.83l2.5-2.5a2 2 0 0 1 2.83 0 .75.75 0 0 0 1.06-1.06 3.5 3.5 0 0 0-4.95 0l-2.5 2.5a3.5 3.5 0 0 0 4.95 4.95l1.25-1.25a.75.75 0 0 0-1.06-1.06l-1.25 1.25a2 2 0 0 1-2.83 0z" fill="currentColor"/></svg>`

// `#id` link that resolves after decodeURI (SvelteKit's prerender crawler, unlike
// encodeURIComponent's `#fig%3Aplot`) and in browsers. Braces become `%7B`/`%7D`, so the
// href stays inert in Svelte markup. Lone surrogates, which encodeURI rejects, become
// U+FFFD as when browsers serialize the URL.
export const fragment_href = (id: string): string => `#${encodeURI(id.toWellFormed())}`

// Shared HTML for Markdown output and explicit Svelte headings. The gap from the heading text
// ships with the markup, so no host stylesheet is needed to keep the icon off the last letter;
// --heading-anchor-gap tunes it. aria-hidden keeps a "link to heading" per heading out of
// screen readers, so tabindex="-1" keeps keyboard focus off the then-nameless link too.
export const heading_anchor_html = (id?: string, icon_markup = link_svg): string => {
  // `&` is legal in fragments but must not start a character reference in the attribute
  const href = id ? ` href="${fragment_href(id).replaceAll(`&`, `&amp;`)}"` : ``
  return `<a data-heading-anchor aria-hidden="true" tabindex="-1" style="padding-inline-start: var(--heading-anchor-gap, 0.3em)"${href}>${icon_markup}</a>`
}

// `svelte` masks expressions, so `onclick={() => go()}` cannot end the tag at its `=>`
export const has_heading_anchor = (inner: string, svelte = true): boolean =>
  [...(svelte ? mask_svelte_expressions(inner) : inner).matchAll(markup_regex)].some(
    (match) =>
      /^<a[\s>]/iu.test(match[0]) &&
      [...(match.groups?.attrs ?? ``).matchAll(attribute_regex)].some(
        ([, name, double, single, unquoted]) =>
          name.toLowerCase() === `aria-hidden` &&
          (double ?? single ?? unquoted) === `true`,
      ),
  )

export interface HeadingAnchorsOptions {
  // heading selector, default h1-h6 direct or 2nd-level children of the attached node. Later
  // DOM changes are picked up when they add an h1-h6 (or a subtree holding one) or set one's id
  selector?: string
  // Assigned via innerHTML, so pass trusted content only; sanitize untrusted input first,
  // e.g. new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  icon_svg?: string
}

const is_heading = (element: Element): boolean => /^H[1-6]$/u.test(element.tagName)
const HEADINGS = `h1, h2, h3, h4, h5, h6`
// Only an added subtree holding a heading (or a custom selector's match), an id written on
// one, or its children or text changing (`textContent` replacing its anchor, text or a Svelte
// `nodeValue` write filling an empty one) can change the anchors. Requerying the container on
// every other change (a plot redrawing thousands of nodes) cost ~90 ms on a 75k-node page.
const touches_headings = (records: MutationRecord[], selector?: string): boolean => {
  // matches() can't see :scope-relative selectors, so headings always count
  const counts = (el: Element) =>
    is_heading(el) || (selector !== undefined && el.matches(selector))
  const query = selector ? `${HEADINGS}, ${selector}` : HEADINGS
  return records.some(
    ({ type, target, addedNodes }) =>
      (target instanceof Element && counts(target)) ||
      (type === `characterData` && Boolean(target.parentElement?.closest(query))) ||
      (type === `childList` &&
        [...addedNodes].some(
          (added) =>
            added instanceof Element &&
            (counts(added) || added.querySelector(query) !== null),
        )),
  )
}

// adds anchor links to headings within a container
export const heading_anchors =
  (options: HeadingAnchorsOptions = {}) =>
  (node: Element): (() => void) => {
    const { selector } = options
    const icon_svg = options.icon_svg ?? link_svg
    const add_anchors = () => {
      // ids already in the document, collected only once a heading lacks one
      let used_ids: Set<string> | undefined
      const next_suffixes = new Map<string, number>()
      const headings = selector
        ? node.querySelectorAll(selector)
        : [...node.children].flatMap((child) =>
            [child, ...child.children].filter(is_heading),
          )
      for (const heading of headings) {
        if (
          heading.closest(`a, button`) ||
          heading.getAttribute(`data-heading-anchor`) === `false`
        )
          continue
        const anchor = heading.querySelector<HTMLAnchorElement>(`a[aria-hidden="true"]`)
        if (anchor && !anchor.hasAttribute(`data-heading-anchor`)) continue
        if (!heading.id) {
          // fall back to the text content, for dynamic headings
          const text = [...heading.childNodes]
            .filter((child) => child !== anchor)
            .map((child) => child.textContent ?? ``)
            .join(``)
          const base_id = slugify_heading(text.trim())
          if (!base_id) continue
          used_ids ??= new Set([...document.querySelectorAll(`[id]`)].map(({ id }) => id))
          heading.id = reserve_heading_id(base_id, used_ids, next_suffixes)
        }
        if (anchor) anchor.href = fragment_href(heading.id)
        else
          heading.insertAdjacentHTML(
            `beforeend`,
            heading_anchor_html(heading.id, icon_svg),
          )
      }
    }
    add_anchors()

    // requery for new headings and keep existing links aligned with dynamic IDs
    const observer = new MutationObserver((records) => {
      if (!touches_headings(records, selector)) return
      add_anchors()
      observer.takeRecords()
    })
    observer.observe(node, {
      attributeFilter: [`id`],
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    })

    return () => observer.disconnect()
  }
