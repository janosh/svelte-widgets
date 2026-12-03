// Components a demo page lists props tables for below its content: each one a heading of
// the page names exactly (`### \`Tag\``), plus those listed here because the page covers
// them under a broader heading or is a Svelte page, which has no heading manifest
import loaders from 'virtual:prop-docs'
import type { TocHeadingData } from '#lib/types.ts'

const listed_components: Record<string, string[]> = {
  '/dialogs': [`ConfirmDialog`],
  '/fullscreen': [`FullscreenButton`],
  '/multiselect': [`MultiSelect`],
  '/site-chrome': [`ErrorPage`],
  '/table': [`ColumnPicker`, `ColumnFilter`],
  '/toc': [`Heading`],
  '/workbench': [
    `Progress`,
    `TaskStatus`,
    `EmptyState`,
    `CodeBlock`,
    `StatGrid`,
    `StatusMessage`,
    `DragOverlay`,
    `LiveMessage`,
    `KeyValueList`,
    `GlassChip`,
  ],
}

// globs read `(demos)` as a pattern group, so match every page and skip non-demo ones
const page_headings = import.meta.glob<TocHeadingData[]>(`../routes/**/+page.md`, {
  // Rolldown's production glob parser requires string literals for these options.
  query: '?toc',
  import: 'default',
  eager: true,
})

export const page_components: Record<string, string[]> = {}
for (const [file, headings] of Object.entries(page_headings)) {
  if (!file.startsWith(`../routes/(demos)/`)) continue
  // drop route groups like `(demos)` from the path
  const route = file.replaceAll(/^\.\.\/routes|\/\([^)]+\)|\/\+page\.md$/g, ``)
  page_components[route] = headings
    .map(({ title }) => title)
    .filter((name) => name in loaders)
}
for (const [route, names] of Object.entries(listed_components)) {
  const unknown = names.filter((name) => !(name in loaders))
  if (unknown.length)
    throw new Error(`No prop docs for ${unknown.join(`, `)} on ${route}`)
  page_components[route] = [...new Set([...(page_components[route] ?? []), ...names])]
}
