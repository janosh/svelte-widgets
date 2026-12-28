import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { exports as pkg_exports } from '#root/package.json'
import { expect, test } from 'vite-plus/test'

const root = resolve(import.meta.dirname, `../..`)

// Subpaths whose purpose is to ship Svelte components; every other subpath must stay importable
// where no Svelte compiler runs on .svelte files (web workers, Node scripts, other bundlers)
const COMPONENT_SUBPATHS = new Set([
  `.`,
  `./*.svelte`,
  `./CodeEditor.svelte`,
  `./DiffView.svelte`,
  `./JsonTree.svelte`,
  `./code-editor`,
  `./json-tree`,
  `./table`,
])

// relative imports, re-exports and dynamic imports, with or without bindings
const IMPORT_RE = /(?:from|import)\s*\(?\s*['"](?<spec>\.{1,2}\/[^'"]+)['"]/gu

const is_file = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false

// svelte-package only swaps .ts for .js, and Node resolves no extensions or directories
test(`relative imports in src/lib name their file`, () => {
  const lib = resolve(root, `src/lib`)
  const unresolved = readdirSync(lib, { recursive: true, encoding: `utf8` })
    .filter((path) => /\.(?:ts|svelte)$/u.test(path))
    .flatMap((path) => {
      const file = resolve(lib, path)
      return [...readFileSync(file, `utf8`).matchAll(IMPORT_RE)]
        .map(({ groups }) => groups?.spec.replace(/\?.*$/u, ``) ?? ``)
        .filter((spec) => !is_file(resolve(dirname(file), spec)))
        .map((spec) => `${path}: ${spec}`)
    })
  expect(unresolved).toEqual([])
})

// every source file reachable from entry through relative imports
const reachable = (entry: string): Set<string> => {
  const seen = new Set<string>()
  const queue = [entry]
  for (let path = queue.pop(); path; path = queue.pop()) {
    if (seen.has(path)) continue
    seen.add(path)
    if (path.endsWith(`.svelte`) || !/\.(?:ts|js)$/u.test(path)) continue
    for (const { groups } of readFileSync(path, `utf8`).matchAll(IMPORT_RE)) {
      if (groups?.spec) queue.push(resolve(dirname(path), groups.spec))
    }
  }
  return seen
}

const pure_subpaths = Object.entries(pkg_exports).flatMap(([subpath, target]) => {
  // null blocks an internal subpath, a string is a file to extend or read
  if (target === null || typeof target === `string`) return []
  const dist = `default` in target ? target.default : target.types
  if (COMPONENT_SUBPATHS.has(subpath) || !dist.endsWith(`.js`)) return []
  const source = dist.replace(`./dist/src/`, `src/lib/`).replace(/\.js$/u, `.ts`)
  return [[subpath, resolve(root, source)]]
})

test(`the component allowlist only names real subpaths`, () => {
  expect([...COMPONENT_SUBPATHS].filter((subpath) => !(subpath in pkg_exports))).toEqual(
    [],
  )
  // an empty list would pass the test below vacuously
  expect(pure_subpaths.length).toBeGreaterThan(20)
})

test.each(pure_subpaths)(`%s reaches no Svelte component`, (_subpath, entry) => {
  const components = [...reachable(entry)]
    .filter((path) => path.endsWith(`.svelte`))
    .map((path) => path.replace(`${root}/`, ``))
  expect(components).toEqual([])
})

// Node's PACKAGE_EXPORTS_RESOLVE: an exact key wins, else the single-`*` pattern with the
// longest prefix. Returns the src/lib file behind the `default` target, or null if blocked.
const resolve_export = (subpath: string): string | null => {
  const patterns = Object.keys(pkg_exports)
    .filter((key) => {
      const [prefix, suffix] = key.split(`*`)
      return (
        suffix !== undefined && subpath.startsWith(prefix) && subpath.endsWith(suffix)
      )
    })
    .toSorted((key_a, key_b) => key_b.indexOf(`*`) - key_a.indexOf(`*`))
  const key = subpath in pkg_exports ? subpath : patterns[0]
  if (key === undefined) return null
  const target = pkg_exports[key as keyof typeof pkg_exports]
  if (target === null || typeof target === `string` || !(`default` in target)) return null
  const [prefix, suffix] = key.split(`*`)
  const match = suffix === undefined ? `` : subpath.slice(prefix.length, -suffix.length)
  return resolve(
    root,
    target.default.replace(`*`, match).replace(`./dist/src/`, `src/lib/`),
  )
}

// `export { default as X } from './dir/X.svelte'` in each barrel a component subpath exports
const component_exports = [`.`, `./code-editor`, `./json-tree`, `./table`].flatMap(
  (subpath) => {
    const barrel = resolve(root, `src/lib`, subpath, `index.ts`)
    return [
      ...readFileSync(barrel, `utf8`).matchAll(
        /default as (?<name>\w+) \} from '(?<spec>[^']+\.svelte)'/gu,
      ),
    ].map(({ groups }) => [
      groups?.name ?? ``,
      resolve(dirname(barrel), groups?.spec ?? ``),
    ])
  },
)

test(`every exported component has a flat subpath to its own source`, () => {
  expect(component_exports.length).toBeGreaterThan(50)
  const mismatched = component_exports.filter(([name, source]) => {
    const resolved = resolve_export(`./${name}.svelte`)
    return resolved !== source || !statSync(resolved, { throwIfNoEntry: false })?.isFile()
  })
  expect(mismatched).toEqual([])
})

// components in subdirectories are internals or reachable through a flat alias
const nested_components = readdirSync(resolve(root, `src/lib`), { recursive: true })
  .map(String)
  .filter((path) => path.includes(`/`) && path.endsWith(`.svelte`))
  .map((path) => `./${path}`)

test(`nested component paths are not exported`, () => {
  expect(nested_components).toEqual(
    expect.arrayContaining([
      `./internal/OptionList.svelte`,
      `./table/DateTimeFormatMenu.svelte`,
      `./json-tree/JsonNode.svelte`,
      `./code-editor/CodeEditor.svelte`,
    ]),
  )
  const exported = nested_components.filter((subpath) => resolve_export(subpath) !== null)
  expect(exported).toEqual([])
  // the blocking patterns must not shadow exact keys in the same directories
  const kept = [`./code-editor/editor.css`, `./json-tree/utils`, `./table`]
  expect(kept.map((subpath) => resolve_export(subpath)?.replace(`${root}/`, ``))).toEqual(
    [
      `src/lib/code-editor/editor.css`,
      `src/lib/json-tree/utils.js`,
      `src/lib/table/index.js`,
    ],
  )
})
