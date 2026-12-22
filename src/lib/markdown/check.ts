import { readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compile } from 'svelte/compiler'
import type * as TsrsAst from 'tsrs/ast'
import type * as TsrsFs from 'tsrs/fs'
import type * as Tsrs from 'tsrs/sync'
import type { MarkdownDocument } from './index.ts'
import {
  diagnostic_result,
  error_message,
  line_starts,
  make_diagnostic,
  position_locator,
  source_locator,
  type Diagnostic,
  type DiagnosticResult,
} from './diagnostics.ts'
import type { ContentFence, SourcePosition } from './content.ts'
import {
  decode_source_map,
  original_position,
  type DecodedSourceMap,
} from './source-map.ts'
import { is_object } from '../utils.ts'

export type SvelteTypeChecker = {
  transform: (
    source: string,
    options: { filename: string; isTsFile: boolean },
  ) => { code: string; map: { mappings: string } }
  // Absolute paths to the transformer's ambient Svelte declarations.
  shims: string[]
}
export type CheckOptions = {
  filename?: string
  // Explicit config path, relative to the document directory. Omit for standalone defaults.
  tsconfig?: string
  // Static checks never execute examples. Only explicitly named assertions can run code.
  assertions?: Record<string, (example: ContentFence) => void | Promise<void>>
  svelte_typechecker?: SvelteTypeChecker
  // As in a tsconfig's compilerOptions, with paths relative to the document directory
  compiler_options?: Record<string, unknown>
  typecheck?: boolean
}
export type CheckSummary = { checked: number; asserted: number }
export type CheckResult = DiagnosticResult<CheckSummary> & { value: CheckSummary }

type Location = { line: number; column: number }
// The zero-based `start` and `end` a compiler error or warning carries
const error_locations = (error: unknown) => {
  const location = (key: 'start' | 'end'): Location | undefined => {
    const position = is_object(error) ? error[key] : undefined
    return is_object(position) &&
      typeof position.line === `number` &&
      typeof position.column === `number`
      ? { line: position.line - 1, column: position.column }
      : undefined
  }
  return { start: location(`start`), end: location(`end`) }
}

const is_file = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false

// Case-insensitive filesystems also find Theme.svelte as theme.svelte
const is_exact_file = (path: string): boolean =>
  is_file(path) && readdirSync(dirname(path)).includes(basename(path))

type SourceSpan = Pick<
  Tsrs.Diagnostic,
  'fileName' | 'pos' | 'end' | 'startPosition' | 'endPosition'
>
// A span in a file on disk (a config, an imported module), else the start of `filename`
const file_diagnostic = (
  { fileName: file_name, pos, end }: SourceSpan,
  code: string,
  message: string,
  filename: string,
): Diagnostic => {
  const locate =
    file_name && is_file(file_name)
      ? source_locator(readFileSync(file_name, `utf8`), file_name)
      : source_locator(``, filename)
  return make_diagnostic(code, message, locate(pos, end))
}

// Fences are the roots: the program ignores the config's own include/files, which would
// check unrelated code. An unreadable config is the one error parsing it can't report.
function project_config(
  tsrs: typeof Tsrs,
  api: Tsrs.API,
  path: string,
  reported_in = path,
) {
  const { error } = api.readConfigFile(path)
  const parsed = error ? undefined : api.parseConfigFile(path)
  const diagnostics = (error ? [error] : (parsed?.errors ?? []))
    .filter(({ code }) => code !== 18002 && code !== 18003)
    .map((diagnostic) =>
      file_diagnostic(
        diagnostic,
        `TS${diagnostic.code}`,
        tsrs.flattenDiagnosticMessage(diagnostic, `\n`),
        reported_in,
      ),
    )
  return { options: parsed?.options ?? {}, diagnostics }
}

// TypeScript normalizes every path it passes to the host to forward slashes, so Windows
// paths from node:path must match that spelling to find the virtual example modules.
const ts_path = (path: string): string => path.replaceAll(`\\`, `/`)

// Keeps a component's checked TS clear of an authored X.svelte.ts next to X.svelte
const COMPONENT_SUFFIX = `.component`

type CheckedSource = Pick<ContentFence, 'code' | 'range' | 'line_positions'>
type CheckedFile = { fence: CheckedSource; code: string; mappings?: DecodedSourceMap }

const source_position = (fence: CheckedSource, location?: Location): SourcePosition => {
  const start = location && fence.line_positions[location.line]
  if (!location || !start) return fence.range.start
  return {
    ...start,
    column: start.column + location.column,
    offset: start.offset + location.column,
  }
}

// Check explicitly opted-in fences. The caller supplies execution and assertion semantics.
export async function check_examples(
  fences: readonly ContentFence[],
  options: CheckOptions = {},
): Promise<CheckResult> {
  const diagnostics: Diagnostic[] = []
  const selected = fences.filter(
    ({ settings }) => settings.check === true || settings.test !== undefined,
  )
  const report = (
    fence: CheckedSource,
    code: string,
    error: unknown,
    located: { start?: Location; end?: Location } = {},
    severity: Diagnostic['severity'] = `error`,
  ) => {
    const start = source_position(fence, located.start)
    const end = located.end
      ? source_position(fence, located.end)
      : located.start
        ? start
        : fence.range.end
    const message = error_message(error)
    diagnostics.push({ range: { start, end }, code, message, severity })
  }
  const filename = resolve(
    options.filename ?? fences[0]?.range.start.filename ?? `document.md`,
  )
  const root = dirname(filename)
  const require_tool = createRequire(`${root}/package.json`)
  // Optional peers resolve from the documentation project, so checks use its versions
  const require_peer = (name: string, option?: string): unknown => {
    try {
      return require_tool(name)
    } catch (error) {
      throw new Error(
        `Checking ${filename} requires ${name.split(`/`)[0]}; install it in the documentation project${option ? ` or pass options.${option}` : ``}`,
        { cause: error },
      )
    }
  }
  const files = new Map<string, CheckedFile>()
  let tsrs: typeof Tsrs | undefined
  let script_parser: { dispose: () => void } | undefined
  const load_svelte_checker = async (): Promise<SvelteTypeChecker> => {
    const { svelte2tsx } = require_peer(`svelte2tsx`, `svelte_typechecker`) as {
      svelte2tsx: (
        source: string,
        options: { filename: string; isTsFile: boolean; typescript: unknown },
      ) => ReturnType<SvelteTypeChecker['transform']>
    }
    // `svelte2tsx/tsgo` loads CommonJS, which mistakes happy-dom's document for a browser
    const tsgo_entry = pathToFileURL(require_tool.resolve(`svelte2tsx/tsgo.mjs`)).href
    const { createTsgoFacade } = (await import(/* @vite-ignore */ tsgo_entry)) as {
      createTsgoFacade: (options: {
        typescript: string
      }) => Promise<{ dispose: () => void }>
    }
    // svelte2tsx parses scripts with TypeScript 6 unless given tsrs
    const typescript = await createTsgoFacade({
      typescript: dirname(require_tool.resolve(`tsrs/package.json`)),
    })
    script_parser = typescript
    return {
      transform: (source, transform_options) =>
        svelte2tsx(source, { ...transform_options, typescript }),
      shims: [
        require_tool.resolve(`svelte2tsx/svelte-shims-v4.d.ts`),
        require_tool.resolve(`svelte2tsx/svelte-jsx-v4.d.ts`),
      ],
    }
  }
  // Imported components transform in synchronous callbacks, too late to await the checker, and
  // failing to load it only matters once there is a component
  const [svelte_checker] = await Promise.allSettled([
    options.svelte_typechecker ?? load_svelte_checker(),
  ])
  const transform_component = (
    fence: CheckedSource,
    component_filename: string,
  ): void => {
    if (svelte_checker.status === `rejected`) throw svelte_checker.reason
    const checker = svelte_checker.value
    const { code, map } = checker.transform(fence.code, {
      filename: component_filename,
      isTsFile: true,
    })
    // Leading references attach the ambient Svelte declarations, one line each above the
    // mapped code, also to components only an import brings into the program
    const references = checker.shims.map((shim) => `/// <reference path="${shim}" />\n`)
    files.set(`${component_filename}${COMPONENT_SUFFIX}.ts`, {
      fence,
      code: references.join(``) + code,
      mappings: [...references.map(() => []), ...decode_source_map(map.mappings)],
    })
  }
  const example_counts = new Map<string, number>()
  for (const fence of selected) {
    const document_filename = resolve(options.filename ?? fence.range.start.filename)
    const idx = example_counts.get(document_filename) ?? 0
    example_counts.set(document_filename, idx + 1)
    const language = fence.language.toLowerCase()
    const component = language === `svelte` || language === `html`
    const javascript = language === `js` || language === `javascript`
    if (!component && !javascript && language !== `ts` && language !== `typescript`) {
      report(fence, `language`, `Unsupported checked fence language: ${fence.language}`)
      continue
    }
    const example_filename = ts_path(
      `${document_filename}.example-${idx}.${component ? `svelte` : javascript ? `js` : `ts`}`,
    )
    try {
      if (component) {
        const result = compile(fence.code, {
          filename: example_filename,
          generate: false,
        })
        for (const warning of result.warnings)
          report(
            fence,
            warning.code,
            warning.message,
            error_locations(warning),
            `warning`,
          )
      }
      if (component && options.typecheck === false) continue
      tsrs ??= require_peer(`tsrs/sync`) as typeof Tsrs
      if (component) transform_component(fence, example_filename)
      else files.set(example_filename, { fence, code: fence.code })
    } catch (error) {
      report(fence, `compile`, error, error_locations(error))
    }
  }
  if (tsrs && files.size) {
    const { serverFS } = require_tool(`tsrs/fs`) as typeof TsrsFs
    const { isStringLiteralLikeNode } = require_tool(`tsrs/ast`) as typeof TsrsAst
    // TypeScript looks up `X.d.svelte.ts` first for `X.svelte`, whether imported by path, alias
    // or package.json `imports`/`exports`, so serve one that re-exports the component's checked
    // TS. Callbacks must not throw: that leaves the tsrs process unusable.
    const component_file = (path: string): boolean => {
      if (files.has(path)) return true
      if (!path.endsWith(`.d.svelte.ts`) || is_file(path)) return false
      const component_filename = path.replace(/\.d\.svelte\.ts$/u, `.svelte`)
      if (!is_exact_file(component_filename)) return false
      let imported_fence: CheckedSource | undefined
      try {
        const source = readFileSync(component_filename, `utf8`)
        const position = position_locator(source, component_filename)
        imported_fence = {
          code: source,
          range: { start: position(0), end: position(source.length) },
          line_positions: line_starts(source).map((offset) => position(offset)),
        }
        compile(source, { filename: component_filename, generate: false })
        transform_component(imported_fence, component_filename)
        const module = JSON.stringify(
          `./${basename(component_filename)}${COMPONENT_SUFFIX}.js`,
        )
        const code = `export { default } from ${module}\nexport * from ${module}\n`
        files.set(path, { fence: imported_fence, code })
        return true
      } catch (error) {
        if (imported_fence)
          report(imported_fence, `compile`, error, error_locations(error))
        else {
          const message = `Cannot read imported Svelte component: ${error_message(error)}`
          diagnostics.push(
            make_diagnostic(`import`, message, source_locator(``, component_filename)(0)),
          )
        }
        return false
      }
    }
    // Svelte 5's types declare any *.svelte module, which Svelte 6 drops and svelte-check
    // blanks in the install: drop it here too, so every install reports a missing component
    // as TS2307
    const svelte_types = /[\\/]node_modules[\\/]svelte[\\/]types[\\/]index\.d\.ts$/u
    // tsrs parses `compiler_options` as a config next to the document, since programs only take
    // parsed options: enum numbers, resolved `lib` names and the directory `paths` start from
    const options_path = `${ts_path(filename)}.compiler_options.json`
    const options_json = JSON.stringify({
      compilerOptions: options.compiler_options,
      files: [],
    })
    const api = new tsrs.API({
      cwd: root,
      fs: {
        fileExists: (path) =>
          path === options_path || component_file(path) || serverFS.useOS,
        readFile: (path) => {
          if (path === options_path) return options_json
          if (component_file(path)) return files.get(path)?.code
          if (!svelte_types.test(path)) return serverFS.useOS
          const declaration =
            /declare module (?<quote>['"])\*\.svelte\k<quote> \{[\s\S]*?\n\}/gu
          return readFileSync(path, `utf8`).replaceAll(declaration, ``)
        },
        directoryExists: serverFS.useOS,
        getAccessibleEntries: serverFS.useOS,
        realpath: serverFS.useOS,
        stat: serverFS.useOS,
        writeFile: serverFS.error,
        removeFile: serverFS.error,
      },
    })
    try {
      const config =
        options.tsconfig === undefined
          ? undefined
          : project_config(tsrs, api, resolve(root, options.tsconfig))
      const overrides = project_config(tsrs, api, options_path, filename)
      const config_diagnostics = [
        ...(config?.diagnostics ?? []),
        ...overrides.diagnostics,
      ]
      if (config_diagnostics.length) {
        diagnostics.push(...config_diagnostics)
        return {
          ok: false,
          diagnostics,
          value: { checked: selected.length, asserted: 0 },
        }
      }
      const settings = {
        moduleDetection: tsrs.ModuleDetectionKind.Force,
        skipLibCheck: true,
        allowJs: true,
        checkJs: true,
        ...(config?.options ?? {
          target: tsrs.ScriptTarget.ESNext,
          module: tsrs.ModuleKind.ESNext,
          moduleResolution: tsrs.ModuleResolutionKind.Bundler,
          strict: true,
          types: [],
        }),
        ...overrides.options,
        // Default `typeRoots` resolve from the explicit config, if any
        configFilePath: config?.options.configFilePath,
        // Components resolve to `.d.svelte.ts` files
        allowArbitraryExtensions: true,
        // Fences form a virtual checking program, not the project's output/build graph.
        rootDir: undefined,
        composite: false,
        incremental: false,
        tsBuildInfoFile: undefined,
        noEmit: true,
      }
      const program = api.createProgram([...files.keys()], settings)
      // Both unresolved imports and diagnostics report at their authored location
      const report_source = (span: SourceSpan, code: string, text: string): void => {
        const { fileName: file_name, startPosition: start, endPosition: end } = span
        const entry = file_name && files.get(file_name)
        if (!entry || !start || !end) {
          diagnostics.push(file_diagnostic(span, code, text, filename))
          return
        }
        const authored = ({ line, character }: TsrsAst.LineAndCharacter) =>
          entry.mappings === undefined
            ? { line, column: character }
            : original_position(entry.mappings, line, character)
        report(entry.fence, code, text, { start: authored(start), end: authored(end) })
      }
      const program_diagnostics = [
        ...program.getProgramDiagnostics(),
        ...program.getSyntacticDiagnostics(),
      ]
      // TypeScript's pre-emit diagnostics
      const type_diagnostics =
        options.typecheck === false
          ? program_diagnostics
          : tsrs.sortAndDeduplicateDiagnostics([
              ...program_diagnostics,
              ...program.getGlobalDiagnostics(),
              ...program.getSemanticDiagnostics(),
              ...(settings.declaration ? program.getDeclarationDiagnostics() : []),
            ])
      // A project's own ambient *.svelte declaration matches any missing .svelte import,
      // relative ones too, so TypeScript reports none of them: check every authored module's
      // .svelte imports
      const missing = new Set(
        type_diagnostics
          .filter(({ code }) => code === 2307)
          .map(({ fileName: file_name, pos }) => `${file_name}:${pos}`),
      )
      const authored = program
        .getSourceFileNames()
        .filter((name) => !name.endsWith(`.d.ts`) && !name.includes(`/node_modules/`))
      for (const file_name of authored) {
        const source = program.getSourceFile(file_name)
        for (const literal of source?.imports ?? []) {
          if (
            !source ||
            !isStringLiteralLikeNode(literal) ||
            !literal.text.endsWith(`.svelte`) ||
            program.getResolvedModuleFromModuleSpecifier(literal, file_name)
          )
            continue
          const pos = literal.getStart(source)
          if (missing.has(`${file_name}:${pos}`)) continue
          const position = source.getLineAndCharacterOfPosition(pos)
          report_source(
            {
              fileName: source.fileName,
              pos,
              end: pos,
              startPosition: position,
              endPosition: position,
            },
            `import`,
            `Cannot resolve imported Svelte component: ${literal.text}`,
          )
        }
      }
      // tsrs types a diagnostic's category as a plain number
      const error_category: number = tsrs.DiagnosticCategory.Error
      for (const diagnostic of type_diagnostics) {
        if (diagnostic.category !== error_category) continue
        report_source(
          diagnostic,
          `TS${diagnostic.code}`,
          tsrs.flattenDiagnosticMessage(diagnostic, `\n`),
        )
      }
    } finally {
      api.close()
      script_parser?.dispose()
    }
  } else script_parser?.dispose()
  let asserted = 0
  // Assertions only run after the entire batch has passed static validation.
  if (!diagnostics.some(({ severity }) => severity === `error`)) {
    for (const fence of selected) {
      const assertion = fence.settings.test
      if (!assertion) continue
      const run = Object.hasOwn(options.assertions ?? {}, assertion)
        ? options.assertions?.[assertion]
        : undefined
      if (!run) report(fence, `assertion`, `Missing assertion runner: ${assertion}`)
      else {
        try {
          await run(fence)
          asserted++
        } catch (error) {
          report(fence, `assertion`, `${assertion}: ${error_message(error)}`)
        }
      }
    }
  }
  const value = { checked: selected.length, asserted }
  return { ...diagnostic_result(value, diagnostics), value }
}

export const check_document = (
  document: MarkdownDocument,
  options: CheckOptions = {},
): Promise<CheckResult> =>
  check_examples(document.manifest.fences, { ...options, filename: document.filename })
