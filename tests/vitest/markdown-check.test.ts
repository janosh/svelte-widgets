import { dirname, relative, resolve } from 'node:path'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { createRequire as CreateRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import {
  check_examples,
  check_document,
  type CheckResult,
  type CheckOptions,
} from '#lib/markdown/check.ts'
import { assert_ok, create_markdown } from '#lib/markdown/index.ts'
import { describe, expect, onTestFinished, test, vi } from 'vite-plus/test'

const filename = resolve(`tests/checked-examples.md`)
const fence = (language: string, code: string, info = `check`) =>
  `\`\`\`${language} ${info}\n${code}\n\`\`\``
// inside the repo, so checked examples resolve its packages
const temporary_directory = async (files: Record<string, string>) => {
  const directory = await mkdtemp(resolve(`tests/.checked-docs-`))
  onTestFinished(() => rm(directory, { recursive: true }))
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(`${directory}/${path}`), { recursive: true })
    await writeFile(`${directory}/${path}`, content)
  }
  return directory
}

const check_source = async (
  source: string,
  options: CheckOptions = {},
): Promise<CheckResult> => {
  options = { filename, ...options }
  const parsed = await create_markdown().parse(source, { filename: options.filename })
  return parsed.ok
    ? check_document(parsed.value, options)
    : { ...parsed, value: { checked: 0, asserted: 0 } }
}
const diagnostics_at_start = (result: CheckResult) =>
  result.diagnostics.map(({ range, ...diagnostic }) => ({
    ...diagnostic,
    ...range.start,
  }))
const expect_diagnostic = (result: CheckResult, expected: Record<string, unknown>) =>
  expect(diagnostics_at_start(result)).toContainEqual(expect.objectContaining(expected))

describe(`checked Markdown examples`, () => {
  test(`composes scientific Markdown options with checked examples`, async () => {
    const source = `See [@eq:energy].\n\n$$ {#eq:energy}\nE=mc^2\n$$\n\n${fence(`js`, `const value = 1`)}`
    let highlight_calls = 0
    const document = assert_ok(
      await create_markdown({
        math: true,
        references: true,
        highlight: () => {
          highlight_calls++
          throw new Error(`Do not render during analysis`)
        },
      }).parse(source, { filename }),
    )
    const result = await check_document(document, { typecheck: false })
    expect(highlight_calls).toBe(0)
    expect(result).toEqual({
      ok: true,
      value: { checked: 1, asserted: 0 },
      diagnostics: [],
    })
  })

  test(`does nothing to unmarked code, checks valid isolated modules and Svelte templates`, async () => {
    const source = [
      fence(`ts`, `not valid code`, ``),
      fence(`python`, `this is displayed only`, `title="Lines 1–4"`),
      fence(`ts`, `const value: number = 1`),
      fence(`ts`, `const value: string = "one"`),
      fence(`js`, `const value = 1; value.toFixed()`),
      fence(
        `svelte`,
        `<script lang="ts">let count = $state(0)</script><button onclick={() => count++}>{count}</button>`,
      ),
      fence(`html`, `<p>Static example</p>`),
    ].join(`\n\n`)
    expect(await check_source(source)).toMatchObject({
      ok: true,
      value: { checked: 5, asserted: 0 },
      diagnostics: [],
    })
  })

  // tsrs hands the host forward-slash paths, also for Windows backslash filenames
  const backslash_filename = resolve(`tests\\checked-examples.md`)
  test.each([
    [`ts`, filename],
    [`typescript`, filename],
    [`js`, filename],
    [`javascript`, filename],
    [`ts`, backslash_filename],
  ])(`checks real %s semantic errors in %s`, async (language, document_filename) => {
    const source = fence(language, `const value = 1;\nvalue.toUpperCase()`)
    const result = await check_source(source, { filename: document_filename })
    expect(result.ok).toBe(false)
    expect(diagnostics_at_start(result)).toMatchObject([
      {
        filename: document_filename,
        line: 3,
        column: 7,
        code: `TS2339`,
        severity: `error`,
        message: expect.stringContaining(`toUpperCase`),
      },
    ])
  })

  test(`Svelte checks script assignments and template expressions with original locations`, async () => {
    const source = `---\ntitle: Checks\n---\n\n${fence(`svelte`, `<script lang="ts">\nlet count: number = "bad"\n</script>\n<p>{count.toUpperCase()}</p>`)}`
    const result = await check_source(source)
    expect(diagnostics_at_start(result)).toMatchObject([
      { filename, code: `TS2322`, line: 7, column: 5 },
      { filename, code: `TS2339`, line: 9, column: 11 },
    ])
  })

  test(`checks prop types of imported local Svelte components`, async () => {
    const directory = await temporary_directory({
      'Counter.svelte': `<script lang="ts">let { count }: { count: number } = $props()</script><p>{count}</p>`,
      'broken.ts': `export const count: number = "bad"`,
    })
    const page_filename = `${directory}/page.md`
    const counter_filename = `${directory}/Counter.svelte`
    const check = (source: string, options: CheckOptions = {}) =>
      check_source(source, { filename: page_filename, ...options })
    const alias_options = {
      compiler_options: { paths: { '$docs/*': [`${directory}/*`] } },
    }

    const source = fence(
      `svelte`,
      `<script lang="ts">import Counter from "./Counter.svelte"</script>\n<Counter count="wrong" />`,
    )
    const result = await check(source)
    expect(diagnostics_at_start(result)).toMatchObject([
      {
        code: `TS2322`,
        line: 3,
        column: 10,
        message: expect.stringContaining(`not assignable to type 'number'`),
      },
    ])
    const valid = await check(source.replace(`count="wrong"`, `count={1}`))
    expect(valid.ok).toBe(true)
    const imported_by_ts = await check(
      fence(`ts`, `import Counter from "./Counter.svelte"; console.log(Counter)`),
    )
    expect(imported_by_ts).toMatchObject({ ok: true, diagnostics: [] })
    const alias_source = source.replace(`./Counter.svelte`, `$docs/Counter.svelte`)
    const alias = await check(alias_source, alias_options)
    expect(diagnostics_at_start(alias)).toEqual([
      {
        ...diagnostics_at_start(result)[0],
        offset: alias_source.indexOf(`count="wrong"`),
      },
    ])
    await writeFile(counter_filename, `<p>{#if true}`)
    expect_diagnostic(await check(source), {
      code: `compile`,
      filename: counter_filename,
    })
    // TS2307 whether or not the install still declares any *.svelte module
    for (const specifier of [
      `./Missing.svelte`,
      `$docs/Missing.svelte`,
      `absent-package/Missing.svelte`,
    ]) {
      const missing_source = source.replace(`./Counter.svelte`, specifier)
      const unresolved = await check(missing_source, alias_options)
      expect(diagnostics_at_start(unresolved)).toMatchObject([
        {
          filename: page_filename,
          line: 2,
          offset: missing_source.indexOf(`"${specifier}"`),
          code: `TS2307`,
        },
      ])
    }
    await writeFile(
      `${directory}/ambient.d.ts`,
      `declare module '*.svelte' { const component: unknown; export default component }`,
    )
    // ambient declarations match relative imports too, and a .ts module's imports count
    const barrel = `export { default } from './Missing.svelte'\n`
    await writeFile(`${directory}/barrel.ts`, barrel)
    for (const [specifier, reported_in, missing] of [
      [`$docs/Missing.svelte`, page_filename, `$docs/Missing.svelte`],
      [`./Missing.svelte`, page_filename, `./Missing.svelte`],
      [`./barrel`, `${directory}/barrel.ts`, `./Missing.svelte`],
    ]) {
      const ambient_source = fence(
        `ts`,
        `/// <reference path="./ambient.d.ts" />\nimport Missing from "${specifier}"\nconsole.log(Missing)`,
      )
      const in_barrel = reported_in !== page_filename
      expect(
        diagnostics_at_start(await check(ambient_source, alias_options)),
      ).toMatchObject([
        {
          filename: reported_in,
          offset: in_barrel
            ? barrel.indexOf(`'${missing}'`)
            : ambient_source.indexOf(`"${missing}"`),
          code: `import`,
          message: `Cannot resolve imported Svelte component: ${missing}`,
        },
      ])
    }
    // an unreadable component is a diagnostic, not a crash of the check
    await writeFile(`${directory}/Locked.svelte`, `<p>locked</p>`)
    await chmod(`${directory}/Locked.svelte`, 0o000)
    const locked = await check(source.replace(`./Counter.svelte`, `./Locked.svelte`))
    await chmod(`${directory}/Locked.svelte`, 0o644)
    expect_diagnostic(locked, {
      code: `import`,
      filename: `${directory}/Locked.svelte`,
      message: expect.stringContaining(`Cannot read imported Svelte component`),
    })
    const invalid_component = `<script>let value = $state(0)</script>\r\n\r\n<button onclick={()=>{}} on:click={()=>{}}>Click</button>\r\n`
    await writeFile(counter_filename, invalid_component)
    const invalid_import = await check(source)
    expect(invalid_import.ok).toBe(false)
    expect_diagnostic(invalid_import, {
      filename: counter_filename,
      line: 3,
      offset: invalid_component.indexOf(`on:click`),
      code: `compile`,
      message: expect.stringContaining(`Mixing old (on:click)`),
    })
    const dependency_error = await check(
      fence(`ts`, `import { count } from "./broken"; console.log(count)`),
    )
    expect(diagnostics_at_start(dependency_error)).toMatchObject([
      {
        filename: `${directory}/broken.ts`,
        line: 1,
        column: 14,
        offset: 13,
        code: `TS2322`,
      },
    ])
  }, 60_000)

  test(`resolves components through package maps and keeps modules named like one`, async () => {
    const component = `<script lang="ts">let { count }: { count: number } = $props()</script><p>{count}</p>`
    const directory = await temporary_directory({
      'package.json': JSON.stringify({
        type: `module`,
        imports: { '#lib/*': `./lib/*` },
      }),
      'lib/Counter.svelte': component,
      'lib/Counter.svelte.ts': `export const counter_state = { count: 1 }`,
      // Case-insensitive filesystems find Theme.svelte as theme.svelte too
      'lib/Theme.svelte': component,
      'lib/theme.svelte.ts': `export const theme_state = { count: 2 }`,
      'node_modules/fixture-widgets/package.json': JSON.stringify({
        name: `fixture-widgets`,
        exports: { './*': `./dist/*` },
      }),
      'node_modules/fixture-widgets/dist/Counter.svelte': component,
    })
    const check = (source: string, options: CheckOptions = {}) =>
      check_source(source, { filename: `${directory}/page.md`, ...options })
    for (const specifier of [
      `./lib/Counter.svelte`,
      `#lib/Counter.svelte`,
      `fixture-widgets/Counter.svelte`,
    ]) {
      const usage = (count: string) =>
        fence(
          `svelte`,
          `<script lang="ts">import Counter from "${specifier}"</script>\n<Counter count=${count} />`,
        )
      expect(await check(usage(`{1}`)), specifier).toMatchObject({ diagnostics: [] })
      const wrong = await check(usage(`"wrong"`))
      expect(diagnostics_at_start(wrong), specifier).toMatchObject([
        { code: `TS2322`, line: 3, column: 10 },
      ])
    }
    const modules = fence(
      `ts`,
      `import { counter_state } from './lib/Counter.svelte.js'\nimport { theme_state } from '$lib/theme'\nconst total: number = counter_state.count + theme_state.count\nconsole.log(total)`,
    )
    const paths = { '$lib/*': [`./lib/*`, `./lib/*.svelte`] }
    expect(await check(modules, { compiler_options: { paths } })).toMatchObject({
      ok: true,
      diagnostics: [],
    })
  }, 60_000)

  test.each([
    [`blockquote`, '> ```ts check\n> const value: number = "bad"\n> ```', [[2, 9]]],
    [
      `repeated nested fences with frontmatter and CRLF`,
      `---\ntitle: Repeated\n---\n\n${fence(`ts`, `const value: number = "bad"`)}\n\n> ${fence(`ts`, `const value: number = "bad"`).replaceAll(`\n`, `\n> `)}\n\n- Nested\n\n  ${fence(`ts`, `const value: number = "bad"`).replaceAll(`\n`, `\n  `)}`.replaceAll(
        `\n`,
        `\r\n`,
      ),
      [
        [6, 7],
        [10, 9],
        [16, 9],
      ],
    ],
  ] as const)(
    `maps diagnostic locations and token spans in %s`,
    async (_, source, positions) => {
      const result = await check_source(source)
      const offsets = [...source.matchAll(/value/gu)].map(({ index }) => index)
      expect(result.diagnostics).toMatchObject(
        positions.map(([line, column], idx) => ({
          code: `TS2322`,
          range: { start: { filename, line, column, offset: offsets[idx] } },
        })),
      )
      for (const { range } of result.diagnostics)
        expect(source.slice(range.start.offset, range.end.offset)).toBe(`value`)
      expect(result.value).toEqual({ checked: positions.length, asserted: 0 })
    },
  )

  test(`reports compiler failures and never runs assertions after a static failure`, async () => {
    const run = vi.fn()
    await expect(
      check_source(fence(`svelte`, `<div>{#if true}`, `test="render"`), {
        assertions: { render: run },
      }).then(assert_ok),
    ).rejects.toThrow(`${filename}:2:`)
    expect(run).not.toHaveBeenCalled()
  })

  test.each<[string, CheckOptions, boolean, Record<string, unknown>]>([
    [fence(`js`, `const =`), { typecheck: false }, false, { line: 2, code: `TS1134` }],
    [
      fence(`ts`, `const value = 1`),
      { compiler_options: { noLib: true, lib: [`esnext`] } },
      false,
      { line: 1, column: 1, offset: 0, code: `TS5053` },
    ],
    [
      fence(`ts`, `const value = 1`),
      { compiler_options: { module: `nope` } },
      false,
      { line: 1, column: 1, offset: 0, code: `TS6046` },
    ],
    [
      // no `dom` in `lib`
      fence(`ts`, `const value = document.title.at(0)`),
      { compiler_options: { target: `es2022`, module: `esnext`, lib: [`es2022`] } },
      false,
      { line: 2, code: `TS2584` },
    ],
    [
      fence(`ts`, `const value = 1`),
      { typecheck: false, compiler_options: { emitDeclarationOnly: true } },
      false,
      { code: `TS5069` },
    ],
    [
      fence(`html`, `<img src="x.png">`),
      { typecheck: false },
      true,
      { severity: `warning`, code: `a11y_missing_attribute` },
    ],
  ])(`reports static diagnostics for %s`, async (source, options, ok, diagnostic) => {
    const result = await check_source(source, options)
    expect(result.ok).toBe(ok)
    expect_diagnostic(result, { filename, ...diagnostic })
  })

  test.each([false, true])(
    `explicit async assertions preserve interaction results (fail=%s)`,
    async (fail) => {
      const code = `const button = document.createElement("button");\nbutton.textContent = "0";\nbutton.onclick = () => { button.textContent = "1" };\ndocument.body.append(button);`
      const assert_increment = async ({ code: source }: { code: string }) => {
        // Execution belongs to this caller, never to the static checker.
        runInNewContext(source, { document })
        const button = document.querySelector(`button`)
        expect(button).not.toBeNull()
        button?.click()
        await Promise.resolve()
        expect(button?.textContent).toBe(`1`)
        if (fail) throw new Error(`Expected count 2, received 1`)
      }
      const source = fence(`js`, code, `test="increments"`)
      const result = await check_source(source, {
        assertions: { increments: assert_increment },
      })
      expect(result).toMatchObject({
        ok: !fail,
        value: { checked: 1, asserted: fail ? 0 : 1 },
      })
      expect(diagnostics_at_start(result)).toMatchObject(
        fail
          ? [
              {
                filename,
                line: 1,
                column: 1,
                code: `assertion`,
                message: `increments: Expected count 2, received 1`,
              },
            ]
          : [],
      )
    },
  )

  test.each([
    [`python check`, `language`, `Unsupported checked fence language: python`],
    [`js check="yes"`, `fence`, `Code fence option check must be boolean`],
    [`js test=true`, `fence`, `Code fence option test must be a nonempty string`],
    [`js test="missing"`, `assertion`, `Missing assertion runner: missing`],
    [`js test="toString"`, `assertion`, `Missing assertion runner: toString`],
  ])(`fails clearly for %s`, async (info, code, message) => {
    const result = await check_source(`\`\`\`${info}\n\`\`\``)
    expect(result.ok).toBe(false)
    expect(diagnostics_at_start(result)).toMatchObject([
      { code, message, filename, line: 1 },
    ])
  })

  test(`a missing compiler fails at the selected fence`, async () => {
    // vp's NODE_PATH reaches the tsrs vite-plus ships, so hide tsrs from the project's require
    vi.resetModules()
    vi.doMock(`node:module`, async (original) => {
      const { createRequire: create_require } = await original<{
        createRequire: typeof CreateRequire
      }>()
      const createRequire = (path: string) => {
        const require_from = create_require(path)
        return Object.assign((id: string): unknown => {
          if (id.startsWith(`tsrs`)) throw new Error(`Cannot find module '${id}'`)
          return require_from(id)
        }, require_from)
      }
      return { createRequire } // all check.ts imports from node:module
    })
    onTestFinished(() => {
      vi.doUnmock(`node:module`)
      vi.resetModules()
    })
    const { check_document: check_without_tsrs } = await import(`#lib/markdown/check.ts`)
    const parsed = await create_markdown().parse(fence(`ts`, `const value = 1`), {
      filename: `/no-docs-project/page.md`,
    })
    const result = await check_without_tsrs(assert_ok(parsed), {
      filename: `/no-docs-project/page.md`,
    })
    expect(diagnostics_at_start(result)).toMatchObject([
      {
        filename: `/no-docs-project/page.md`,
        line: 1,
        message: expect.stringContaining(`requires tsrs; install it`),
      },
    ])
  })
})

test(`one-shot batches resolve each document's imports and rebuild after dependency changes`, async () => {
  const directory = await temporary_directory({
    'value.ts': `export const value = 1`,
    'nested/value.ts': `export const value = 'text'`,
  })
  const dependency = `${directory}/value.ts`
  const documents = await Promise.all(
    [
      [`guide.md`, `number`],
      [`nested/guide.md`, `string`],
    ].map(async ([path, type]) => {
      const document_filename = relative(process.cwd(), `${directory}/${path}`)
      return assert_ok(
        await create_markdown().parse(
          fence(
            `ts`,
            `import { value } from './value'; const count: ${type} = value`,
            `test="validate"`,
          ),
          { filename: document_filename },
        ),
      )
    }),
  )
  const fences = documents.flatMap(({ manifest }) => manifest.fences)
  const assertion = vi.fn()
  const options: CheckOptions = { assertions: { validate: assertion } }
  expect(await check_examples(fences, options)).toMatchObject({
    ok: true,
    value: { checked: 2, asserted: 2 },
  })
  expect((await check_document(documents[0], options)).ok).toBe(true)
  assertion.mockClear()
  await writeFile(dependency, `export const value = 'wrong'`)
  expect_diagnostic(await check_examples(fences, options), { code: `TS2322` })
  expect(assertion).not.toHaveBeenCalled()
  await rm(dependency)
  expect_diagnostic(await check_document(documents[0], options), { code: `TS2307` })
  await writeFile(dependency, `export const value = 2`)
  expect((await check_examples(fences, options)).ok).toBe(true)
  expect(await check_examples([])).toEqual({
    ok: true,
    diagnostics: [],
    value: { checked: 0, asserted: 0 },
  })
}, 60_000)

test(`explicit configuration inherits aliases and types without discovering a project config`, async () => {
  const directory = await temporary_directory({
    // an unrelated nearest config must never affect a standalone check
    'tsconfig.json': `{ broken`,
    'value.ts': `export const value = 1`,
    'types/project/index.d.ts': `declare const PROJECT_LABEL: string`,
    'settings/base.json': JSON.stringify({
      compilerOptions: {
        lib: [`es2023`],
        types: [`project`],
        typeRoots: [`../types`],
        paths: { $value: [`../value.ts`] },
        strict: true,
        composite: true,
        incremental: true,
        rootDir: `../application`,
      },
    }),
    'node_modules/fixture-config/package.json': JSON.stringify({
      tsconfig: `config.json`,
    }),
    'node_modules/fixture-config/config.json': JSON.stringify({
      extends: `../../settings/base.json`,
    }),
    'docs.json': JSON.stringify({ extends: `fixture-config`, files: [] }),
  })
  const page_filename = `${directory}/guide.md`
  const config_path = `${directory}/docs.json`
  const standalone = await check_source(fence(`ts`, `const value: number = 1`), {
    filename: page_filename,
  })
  expect(standalone.ok).toBe(true)
  const source = fence(
    `ts`,
    `import { value } from '$value'; const count: number = value; const label: string = PROJECT_LABEL; [count].toSorted()`,
  )
  const check = (options: CheckOptions = {}) =>
    check_source(source, { filename: page_filename, tsconfig: `docs.json`, ...options })
  expect(await check()).toMatchObject({ ok: true, diagnostics: [] })
  expect(
    (await check({ compiler_options: { paths: { $value: [`./value.ts`] } } })).ok,
  ).toBe(true)
  expect_diagnostic(await check({ compiler_options: { types: [] } }), { code: `TS2304` })
  await writeFile(config_path, `{ "compilerOptions": { "strict": } }`)
  const invalid = await check()
  expect(invalid.ok).toBe(false)
  expect(invalid.diagnostics[0].range.start.filename).toBe(config_path)
  await rm(config_path)
  expect_diagnostic(await check(), { code: `TS5083` })
}, 60_000)
