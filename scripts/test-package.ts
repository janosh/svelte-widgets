// Build a consumer of the real tarball outside the checkout so development dependencies
// and source aliases cannot hide missing files or undeclared package dependencies.
/// <reference types="node" />
import { execFileSync } from 'node:child_process'
import {
  cp,
  mkdtempDisposable,
  readFile,
  readdir,
  rename,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, `..`)
await using directory = await mkdtempDisposable(`${tmpdir()}/svelte-widgets-package-`)
const consumer = directory.path
const run = (command: string, args: string[]) =>
  execFileSync(command, args, { cwd: consumer, stdio: `inherit` })

await cp(resolve(root, `tests/package-smoke`), consumer, { recursive: true })

// Import every package entry, so a new export is smoke-tested without listing it here.
// Node-only entries (Vite plugins and config, build-time checks) load in Node, types-only
// entries in tsc with the virtual module they declare served by its plugin (registered in
// vite.config.ts), and every other entry in the app bundle.
const node_entries = [
  `./assets`,
  `./markdown/check`,
  `./markdown/vite`,
  `./prop-docs/vite-plugin`,
  `./source-links/vite-plugin`,
  `./vite-config`,
]
const {
  exports: package_exports,
}: { exports: Record<string, { types?: string; default?: string } | string | null> } =
  JSON.parse(await readFile(resolve(root, `package.json`), `utf8`))
const stale = node_entries.filter((entry) => !package_exports[entry])
if (stale.length) throw new Error(`Not exported: ${stale.join(`, `)}`)
const css_imports: string[] = []
const app_specifiers: string[] = []
const node_specifiers: string[] = []
const type_references: string[] = []
for (const [entry, target] of Object.entries(package_exports)) {
  // a plain string is a file to extend or read, not a module to import
  if (!target || typeof target === `string` || entry.includes(`*`)) continue
  const specifier = entry.replace(`.`, `svelte-widgets`)
  if (!target.default) {
    if (!target.types) throw new Error(`${entry} exports neither default nor types`)
    const declaration = await readFile(resolve(root, target.types), `utf8`)
    const [module] = /(?<=declare module ')virtual:[^'*]+(?=')/.exec(declaration) ?? []
    if (!module) throw new Error(`${entry} has neither runtime code nor a virtual module`)
    type_references.push(`/// <reference types="${specifier}" />`)
    app_specifiers.push(module)
  } else if (entry.endsWith(`.css`)) css_imports.push(`import '${specifier}'`)
  else (node_entries.includes(entry) ? node_specifiers : app_specifiers).push(specifier)
}
// The bundle uses every namespace, which keeps side-effect-free entries in it
await writeFile(
  resolve(consumer, `package-entries.ts`),
  [
    ...css_imports,
    ...app_specifiers.map((module, idx) => `import * as entry_${idx} from '${module}'`),
    `console.log(${app_specifiers.map((_, idx) => `entry_${idx}`).join(`, `)})`,
  ].join(`\n`),
)
for (const [file, header] of [
  [`main.ts`, `import './package-entries.ts'`],
  [`types.ts`, type_references.join(`\n`)],
] as const) {
  const path = resolve(consumer, file)
  await writeFile(path, `${header}\n${await readFile(path, `utf8`)}`)
}

// Bundle actual copied demos, not hand-maintained approximations that can drift from docs.
// These exercise root exports, types, attachments, stateful utilities, and editor CSS.
const demo_ids = new Set([
  `multiselect-form-data`,
  `languages-2`,
  `sort-selected`,
  `attachments-tooltip-styling`,
  `attachments-tooltip-placement`,
  `settings-section`,
  `number-range-input`,
  `nav-links`,
  `nav-items`,
  `nav-controlled`,
  `action-menu-basic`,
  `prev-next-demo`,
  `button-group-single`,
  `button-group-multi`,
  `patterns-accordion`,
  `patterns-dialog`,
  `tree-view-basic`,
  `tree-view-multiple`,
  `toast-actions`,
  `code-editor-basic`,
])
const demo_components: string[] = []
const { create_markdown } = await import(`svelte-widgets/markdown`)
const engine = create_markdown({ math: true, references: true, examples: {} })
for (const entry of await readdir(resolve(root, `src/routes/(demos)`), {
  recursive: true,
  withFileTypes: true,
})) {
  if (!entry.isFile() || entry.name !== `+page.md`) continue
  const filename = resolve(entry.parentPath, entry.name)
  const source = await readFile(filename, `utf8`)
  const parsed = await engine.parse(source, { filename })
  if (!parsed.ok)
    throw new Error(
      `Cannot parse demo ${filename}: ${JSON.stringify(parsed.diagnostics)}`,
    )
  for (const fence of parsed.value.manifest.fences) {
    if (!fence.settings.example) continue
    if (/\bdemo-box\b/u.test(fence.code))
      throw new Error(
        `Demo ${filename}:${fence.range.start.line} depends on site-only frame styling`,
      )
    if (/from\s+['"][#$](?:lib|site|root)(?:\/|['"])/u.test(fence.code))
      throw new Error(
        `Demo ${filename}:${fence.range.start.line} uses a private repository import`,
      )
    const { id } = fence.settings
    if (!id || !demo_ids.delete(id)) continue
    const component = `Demo${demo_components.length}`
    demo_components.push(component)
    await writeFile(resolve(consumer, `${component}.svelte`), fence.code)
  }
}
if (demo_ids.size)
  throw new Error(`Package smoke demos missing: ${[...demo_ids].join(`, `)}`)
const smoke_app = resolve(consumer, `SmokeApp.svelte`)
const smoke_source = (await readFile(smoke_app, `utf8`)).replace(
  `<script lang="ts">`,
  `<script lang="ts">\n${demo_components.map((name) => `import ${name} from './${name}.svelte'`).join(`\n`)}`,
)
await writeFile(
  smoke_app,
  `${smoke_source}\n${demo_components.map((name) => `<${name} />`).join(`\n`)}\n`,
)
const [tarball] = Object.values(
  JSON.parse(
    execFileSync(
      `npm`,
      [`pack`, `--ignore-scripts`, `--json`, `--pack-destination`, consumer],
      { cwd: root, encoding: `utf8` },
    ),
  ) as Record<string, { filename: string }>,
)
if (!tarball) throw new Error(`npm pack returned no tarball for ${root}`)

// Reuse the versions under test, but install independent copies in the consumer.
const packages = [`./${tarball.filename}`]
for (const name of [
  `svelte`,
  `vite`,
  `@sveltejs/vite-plugin-svelte`,
  `tsrs`,
  `@sveltejs/ts-content-mapper`,
  `@types/node`,
  `@wooorm/starry-night`,
  `temml`,
]) {
  const {
    version,
    bundledVersions,
  }: { version: string; bundledVersions?: Record<string, string> } = JSON.parse(
    await readFile(resolve(root, `node_modules`, name, `package.json`), `utf8`),
  )
  // vite is aliased to vite-plus-core, which records the upstream vite it wraps; consumers
  // install plain vite, so the smoke test does too
  packages.push(`${name}@${bundledVersions?.[name] ?? version}`)
}
// source_links reads the repository its links point at
await writeFile(
  resolve(consumer, `package.json`),
  `{"private":true,"type":"module","repository":"github:janosh/svelte-widgets"}`,
)
run(`npm`, [
  `install`,
  `--no-save`,
  `--ignore-scripts`,
  `--package-lock=false`,
  `--no-audit`,
  `--no-fund`,
  ...packages,
])
run(process.execPath, [
  `--input-type=module`,
  `--eval`,
  `for (const name of ${JSON.stringify(node_specifiers)})
    if (!Object.keys(await import(name)).length) throw new Error(\`\${name} has no exports\`)`,
])
run(process.execPath, [`node_modules/tsrs/bin/tsrs`, `-p`, `tsconfig.json`])
// projects extend the published tsconfig by package name
await writeFile(
  resolve(consumer, `tsconfig.extends.json`),
  `{"extends":"svelte-widgets/tsconfig.json","files":["types.ts"]}`,
)
const { compilerOptions: inherited_options }: { compilerOptions?: object } = JSON.parse(
  execFileSync(
    process.execPath,
    [`node_modules/tsrs/bin/tsrs`, `-p`, `tsconfig.extends.json`, `--showConfig`],
    { cwd: consumer, encoding: `utf8` },
  ),
)
if (!inherited_options || !(`noUncheckedIndexedAccess` in inherited_options))
  throw new Error(`svelte-widgets/tsconfig.json passes no strict options on`)
run(process.execPath, [`node_modules/vite/bin/vite.js`, `build`])

// Vite bundles an import of a missing optional peer as a stub that throws once loaded. Only
// Mermaid may be missing, being imported on demand: other imports belong in `dependencies`,
// or in `packages` above if they are the peer of an opt-in feature.
const stubbed = new Set<string>()
const assets = resolve(consumer, `dist/assets`)
for (const file of await readdir(assets)) {
  const code = file.endsWith(`.js`) ? await readFile(resolve(assets, file), `utf8`) : ``
  for (const [name] of code.matchAll(/(?<=Could not resolve ")[^"]+(?=" imported by)/gu))
    stubbed.add(name)
}
const missing = [...stubbed].join(`, `)
if (missing !== `mermaid`)
  throw new Error(`Expected only mermaid missing, got: ${missing}`)

// Root component imports must also bundle when the highlighting peer is absent (unlike
// entries such as highlight/theme.css that need it).
await writeFile(resolve(consumer, `package-entries.ts`), ``)
await rename(
  resolve(consumer, `node_modules/@wooorm/starry-night`),
  resolve(consumer, `missing-starry-night`),
)
run(process.execPath, [`node_modules/vite/bin/vite.js`, `build`])
