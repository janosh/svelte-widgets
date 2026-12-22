import { sveltekit } from '@sveltejs/kit/vite'
import { resolve } from 'node:path'
import { generate_icons } from './scripts/generate-icons.ts'
import { site_adapter } from './scripts/site-content.ts'
import type { ContentManifest } from './src/lib/markdown/content.ts'
import { default_highlighter } from './src/lib/highlight/default-highlighter.ts'
import { create_markdown } from './src/lib/markdown/index.ts'
import { markdown_vite } from './src/lib/markdown/vite.ts'
import { prop_docs_plugin } from './src/lib/prop-docs/vite-plugin.ts'
import source_links from './src/lib/source-links/vite-plugin.ts'
import { check_cmd, check_glob, make_config } from './src/lib/vite-config.ts'
import { asset_imports } from './src/lib/assets.ts'
import package_json from './package.json' with { type: 'json' }

// vp check runs tsconfig.json's contentMappers only with this set, else it rejects the key.
// Remove once https://github.com/oxc-project/oxc/pull/31011 ships in vite-plus.
if (/[\\/]oxlint(?:\.js)?$/u.test(process.argv[1] ?? ``))
  process.env.TSRS_LINT_RUN_EXTERNAL_CODE = `1`

await generate_icons()

const base_segment = (process.env.BASE_PATH ?? ``).replaceAll(/^\/+|\/+$/gu, ``)
const base_path: `` | `/${string}` = base_segment ? `/${base_segment}` : ``
const manifests = new Map<string, ContentManifest>()
const docs = markdown_vite(
  create_markdown({
    math: true,
    mermaid: true,
    references: true,
    typography: true,
    highlight: default_highlighter.highlight,
    examples: { wrapper: '/src/lib/CodeExample.svelte', collapsible: true },
  }),
  { on_manifest: (manifest) => manifests.set(manifest.filename, manifest) },
)

// Demos, tests and docs import the package by name so examples stay copy-pasteable, which
// subpath imports can't express. Stateful exports point at `.svelte.ts` modules, so their
// aliases precede the prefix rule (tsconfig.json `paths` resolves them by a fallback location).
const self_aliases: { find: string | RegExp; replacement: string }[] = []
// TypeScript 7 infers the JSON exports' values as unknown, so name the shape we read
// (null targets block internal subpaths)
for (const [path, target] of Object.entries<{ default?: string; types?: string } | null>(
  package_json.exports,
)) {
  if (target?.default?.endsWith(`.svelte.js`))
    self_aliases.push({
      find: path.replace(`.`, `svelte-widgets`),
      replacement: resolve(
        import.meta.dirname,
        target.default.replace(`./dist/`, `src/lib/`).replace(/\.js$/u, `.ts`),
      ),
    })
}
self_aliases.push({
  find: /^svelte-widgets(?=\/|$)/u,
  replacement: resolve(import.meta.dirname, `src/lib`),
})

// svelte-package loads this config too (as `serve`, so only the running script tells them
// apart; an env var prefix in the npm script would not run under cmd.exe on Windows).
// Keep it to plain `.svelte` without site preprocessors so it neither compiles src/lib
// Markdown guides into dist nor runs docs transforms over library components.
const packaging = /[\\/]svelte-package(?:\.js)?$/u.test(process.argv[1] ?? ``)

// Inline Kit options configure the docs site
const svelte_config = {
  extensions: packaging ? [`.svelte`] : [`.svelte`, `.md`],

  preprocess: packaging ? [] : [docs.preprocess, asset_imports()],

  adapter: site_adapter(manifests),
  paths: { base: base_path },

  prerender: {
    handleHttpError: ({ status, referrer, message }) => {
      // Ignore 404s from the /nav demo page which contains links to non-existent routes
      if (status === 404 && referrer === `${base_path}/nav`) return
      throw new Error(message)
    },
  },
} satisfies Parameters<typeof sveltekit>[0]

// vite-plugin-svelte inlines all of node_modules/svelte so tests get its browser runtime.
// The compiler is ~230 stateless ES modules without browser-specific imports, so loading
// it natively gives identical output while sparing every test file that compiles Markdown
// or Svelte a module-runner transform and evaluation of the whole compiler.
const native_svelte_compiler = {
  name: `test:native-svelte-compiler`,
  configResolved: {
    order: `post`,
    handler({ test }: { test?: { server?: { deps?: { inline?: unknown } } } }) {
      const inline = test?.server?.deps?.inline
      if (!Array.isArray(inline) || !inline.includes(`svelte`))
        throw new Error(`Expected Vitest to inline svelte, got ${String(inline)}`)
      inline[inline.indexOf(`svelte`)] = /\/node_modules\/svelte(?!\/src\/compiler\/)/u
    },
  },
} as const

export default {
  // shared lint/fmt/build/staged, published as svelte-widgets/vite-config
  ...make_config({
    // Vite+ 1.10 flags early exits like `return void_call()` in void functions.
    lint: { rules: { '@typescript-eslint/consistent-return': `off` } },
    // generated fixtures compared byte-for-byte
    fmt: { ignorePatterns: [`tests/vitest/fixtures/*.json`] },
    staged: {
      // --tsgo picks tsrs over the TypeScript 6 that svelte-package still needs
      '*.{ts,svelte}': `sh -c 'npx svelte-kit sync && npx svelte-check --tsgo --threshold error'`,
      // afterAll is a Vitest API; `fo` is a fixture splitting `foo` across markup;
      // `alle` is German for "all", used by the label-override tests; `startIn` is a File
      // System Access API option; `notin` and `curren` are HTML entity names
      '*': `codespell --ignore-words-list afterall,fo,alle,startin,notin,curren --check-filenames`,
      // keep readme #L source links on their symbols as library lines shift, counting lines
      // only once vp check has formatted them
      [check_glob]: [check_cmd, `node scripts/readme-links.ts --stage`],
    },
  }),

  plugins: [
    sveltekit(svelte_config),
    docs.plugin,
    source_links(),
    prop_docs_plugin({ shared_css: `src/app.css` }),
    ...(process.env.VITEST ? [native_svelte_compiler] : []),
  ],

  test: {
    include: [`tests/vitest/**/*.test.ts`],
    environment: `happy-dom`,
    // a clicked link would otherwise navigate the window, fetching localhost:3000 and logging
    // ECONNREFUSED stack traces that bury real test output
    environmentOptions: {
      happyDOM: { settings: { navigation: { disableMainFrameNavigation: true } } },
    },
    // Test files share a worker's module graph and window, roughly halving the run. State
    // must not outlive its file: tests/vitest/setup.ts holds the module mocks and cleanup
    isolate: false,
    css: true,
    coverage: {
      reporter: [`text`, `json-summary`],
      include: [`src/lib/**/*.{ts,svelte}`],
      thresholds: { statements: 95, branches: 89.8, functions: 95, lines: 95 },
    },
    setupFiles: [`tests/vitest/setup.ts`],
  },

  resolve: {
    alias: self_aliases,
    conditions: process.env.TEST ? [`browser`] : undefined,
  },

  server: { port: 3000 },

  preview: { port: 3000 },
}
