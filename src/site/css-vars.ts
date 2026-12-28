// The docs site's theming tables: CSS custom properties library components read (see
// `#lib/prop-docs/css-vars.ts` for what counts as a read or set), documented per group
// (component, attachment or library subdir) with a note when the group sets them at runtime
// or derives them from other variables. Variables read without a note by at least
// `shared_min_groups` groups are shared tokens.
import { extract_css_vars, type FileCssVars, names } from '#lib/prop-docs/css-vars.ts'
import { posix } from 'node:path'

export const shared_min_groups = 3

const lib_prefix_re = /^.*?src\/lib\//u
const sorted_unique = (values: Iterable<string>) =>
  [...new Set(values)].toSorted((left, right) => left.localeCompare(right))

// `src/lib/Nav.svelte` -> `Nav`, `src/lib/attachments/tooltip.ts` -> `tooltip`,
// `src/lib/json-tree/JsonNode.svelte` -> `json-tree`: feature subdirs document as one unit,
// while attachments and internal sub-components are independent per file
export function css_var_group(path: string): string {
  const lib_path = path.replace(lib_prefix_re, ``)
  const directory = /^[^/]*(?=\/)/u.exec(lib_path)?.[0]
  if (directory !== undefined && ![`attachments`, `internal`].includes(directory))
    return directory
  return posix.basename(lib_path).replace(/(?:\.svelte)?\.(?:svelte|ts|css)$/u, ``)
}

// `internal/*` files and top-level `.ts` modules aren't documented on their own: their
// variables belong to every group importing them (transitively). Without importers they
// form their own group.
function owner_groups(sources: Record<string, string>): (path: string) => string[] {
  const importers = new Map<string, string[]>()
  for (const [path, source] of Object.entries(sources))
    for (const specifier of names(source, /(?<=\bimport\b[^'"`;]*?['"`])\.[^'"`]+/gu)) {
      const target = posix.join(posix.dirname(path), specifier)
      for (const candidate of [target, `${target}.ts`, `${target}.svelte.ts`])
        importers.set(candidate, [...(importers.get(candidate) ?? []), path])
    }
  const is_helper = (path: string) => /src\/lib\/(?:internal\/|[^/]+\.ts$)/u.test(path)
  const owners = (path: string, seen: Set<string>): string[] => {
    const parents = (importers.get(path) ?? []).filter((parent) => !seen.has(parent))
    if (!is_helper(path) || parents.length === 0) return [css_var_group(path)]
    return parents.flatMap((parent) => owners(parent, new Set([...seen, path])))
  }
  return (path) => [...new Set(owners(path, new Set([path])))]
}

// Group per-file extraction results, note how each variable is set and pull out the
// shared tokens (see rule at top).
export function collect_css_vars(sources: Record<string, string>) {
  const by_group = new Map<string, FileCssVars & { files: string[] }>()
  const owners_of = owner_groups(sources)
  for (const [path, source] of Object.entries(sources)) {
    const { reads, sets } = extract_css_vars(source, path)
    if (reads.length + sets.length === 0) continue
    for (const group_name of owners_of(path)) {
      const group = by_group.get(group_name) ?? { files: [], reads: [], sets: [] }
      by_group.set(group_name, group)
      group.files.push(path.replace(lib_prefix_re, ``))
      group.reads.push(...reads)
      group.sets.push(...sets)
    }
  }

  // groups that only set variables (e.g. on child components) document nothing
  const groups = [...by_group]
    .filter(([, { reads }]) => reads.length > 0)
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([name, { files, reads, sets }]) => ({
      name,
      files: files.toSorted(),
      shared: new Array<string>(),
      vars: sorted_unique(reads.map((read) => read.name)).map((var_name) => {
        const var_reads = reads.filter((read) => read.name === var_name)
        const own_sets = sets.filter((set) => set.name === var_name)
        const inputs = sorted_unique(
          own_sets.flatMap(({ value }) => names(value, /(?<=var\()--[\w-]+/gu)),
        )
        return {
          name: var_name,
          fallbacks: sorted_unique(var_reads.flatMap(({ fallback }) => fallback ?? [])),
          declared: sorted_unique(
            own_sets.flatMap(({ kind, value }) => (kind === `stylesheet` ? value : [])),
          ),
          properties: sorted_unique(var_reads.flatMap(({ property }) => property ?? [])),
          // why the variable may not take a consumer's value, empty when public
          note: own_sets.some(({ kind }) => kind === `runtime`)
            ? `set by component at runtime`
            : inputs.length
              ? `derived from ${inputs.join(`, `)}`
              : ``,
        }
      }),
    }))

  const public_reads = groups.flatMap((group) =>
    group.vars.flatMap((entry) => (entry.note ? [] : [{ group, entry }])),
  )
  const shared = []
  for (const name of sorted_unique(public_reads.map(({ entry }) => entry.name))) {
    const readers = public_reads.filter(({ entry }) => entry.name === name)
    if (readers.length < shared_min_groups) continue
    shared.push({
      name,
      properties: sorted_unique(readers.flatMap(({ entry }) => entry.properties)),
      groups: readers.map(({ group }) => group.name).toSorted(),
    })
    for (const { group } of readers) {
      group.shared.push(name)
      group.vars = group.vars.filter((entry) => entry.name !== name)
    }
  }
  return { groups, shared }
}
