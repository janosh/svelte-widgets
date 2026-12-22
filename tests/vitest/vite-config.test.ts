import { make_config, type ConfigOverrides } from '#lib/vite-config.ts'
import { expect, test } from 'vite-plus/test'

test(`overrides merge into their section without dropping the rest`, () => {
  const defaults = make_config()
  const merged = make_config({ staged: { '*': `codespell` }, fmt: { printWidth: 95 } })

  expect(merged.staged).toEqual({ ...defaults.staged, '*': `codespell` })
  expect(merged.fmt).toEqual({ ...defaults.fmt, printWidth: 95 })
  expect(merged.lint).toEqual(defaults.lint) // untouched section
  expect(defaults.lint.rules[`@typescript-eslint/consistent-return`]).not.toBe(`off`)
  // arrays still replace wholesale — `ignorePatterns: [...]` means exactly that
  expect(
    make_config({ lint: { ignorePatterns: [`static/**`] } }).lint.ignorePatterns,
  ).toEqual([`static/**`])
})

// Lint's object members merge a second level down, unlike every other section.
test.each([
  [`rules`, { 'no-var': `off` }],
  [`options`, { typeCheck: false }],
  [`categories`, { perf: `warn` }],
] as const)(`overriding one lint %s entry keeps the rest`, (member, override) => {
  const defaults = make_config()
  const merged = make_config({ lint: { [member]: override } })

  expect(merged.lint).toEqual({
    ...defaults.lint,
    [member]: { ...defaults.lint[member], ...override },
  })
})

// oxlint silently ignores a rule whose plugin isn't enabled
test(`every configured rule belongs to an enabled plugin`, () => {
  const { plugins, rules } = make_config().lint
  const scopes = Object.keys(rules)
    .filter((rule) => rule.includes(`/`))
    .map((rule) => rule.split(`/`)[0].replaceAll(/^eslint-plugin-|^@|-eslint$/gu, ``))
  expect(new Set(scopes)).toEqual(new Set(plugins))
})

// Importing Vite+ types ties this config to one dependency copy and can overflow TS
// when consumers resolve another, so the public shapes must stay structural.
test(`config types stay independent of vite-plus`, async () => {
  const { default: source } = await import(`#lib/vite-config.ts?raw`)
  expect(source).not.toMatch(/from\s+['"`](?:vite-plus|oxlint)/)
})

test(`a returned config owns its nested state`, () => {
  // Snapshot first; comparing another aliased result after mutation would be vacuous.
  const before = structuredClone(make_config())
  const config = make_config()
  config.lint.rules[`no-var`] = `off` // a nested map
  config.lint.ignorePatterns.push(`LEAKED`) // a nested array
  config.staged[`*`] = `LEAKED` // a sibling section

  expect(make_config()).toEqual(before)

  const overrides = {
    lint: {
      ignorePatterns: [`custom/**`],
      rules: { 'no-console': [`error`, { allow: [`info`] }] },
    },
  } satisfies ConfigOverrides
  const overridden = make_config(overrides)
  overridden.lint.ignorePatterns.push(`LEAKED`)
  const [, rule_options] = overridden.lint.rules[
    `no-console`
  ] as (typeof overrides.lint.rules)[`no-console`]
  rule_options.allow.push(`LEAKED`)
  expect(overrides.lint.ignorePatterns).toEqual([`custom/**`])
  expect(overrides.lint.rules[`no-console`]).toEqual([`error`, { allow: [`info`] }])
})

const stateful_sources = import.meta.glob([
  `/src/lib/*.svelte.ts`,
  `/src/lib/browser/index.ts`,
  `/src/lib/theme-core.ts`,
])
test.each([
  [`browser/index.ts`, () => import(`svelte-widgets/browser`)],
  [`dialogs.svelte.ts`, () => import(`svelte-widgets/dialogs`)],
  [`find-in-page.svelte.ts`, () => import(`svelte-widgets/find-in-page`)],
  [`toast-queue.svelte.ts`, () => import(`svelte-widgets/toast-queue`)],
  [`theme.svelte.ts`, () => import(`svelte-widgets/theme`)],
  [`theme-core.ts`, () => import(`svelte-widgets/theme-core`)],
  [`roving-focus.svelte.ts`, () => import(`svelte-widgets/roving-focus`)],
  [`canvas.svelte.ts`, () => import(`svelte-widgets/canvas`)],
  [`effects.svelte.ts`, () => import(`svelte-widgets/effects`)],
  [`sequence-player.svelte.ts`, () => import(`svelte-widgets/sequence-player`)],
  [`worker-client.svelte.ts`, () => import(`svelte-widgets/worker-client`)],
] as const)(`public %s imports share the live source module`, async (file, load) => {
  expect(await load()).toBe(await stateful_sources[`/src/lib/${file}`]())
})
