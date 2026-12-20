// Normalize module specifiers after svelte-package without rewriting strings or comments,
// and fail on repo-private specifiers it left unresolved.
/// <reference types="node" />
/// <reference lib="es2023.array" />
import { existsSync } from 'node:fs'
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { parse } from 'svelte/compiler'
import {
  isCallExpression,
  isExportDeclaration,
  isImportDeclaration,
  isImportTypeNode,
  isLiteralTypeNode,
  isStringLiteralLikeNode,
  SyntaxKind,
  type Node,
} from 'tsrs/ast'
import { API } from 'tsrs/sync'
import { edit_source, type SourceEdit } from '../src/lib/markdown/source-map.ts'

// started on first use, so importing this module (as its tests do) spawns no tsrs process
let api: API | undefined

export const rewrite_imports = (source: string, filename: string): string => {
  const edits: SourceEdit[] = []
  const visit_script = (code: string, offset = 0) => {
    // the AST is local, so the server's copy can go right away
    api ??= new API()
    const retained = api.createSourceFile(filename, code)
    retained.dispose()
    const ast = retained.sourceFile
    const visit = (node: Node) => {
      const specifier =
        isImportDeclaration(node) || isExportDeclaration(node)
          ? node.moduleSpecifier
          : isImportTypeNode(node) && isLiteralTypeNode(node.argument)
            ? node.argument.literal
            : isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword
              ? node.arguments[0]
              : undefined
      node.forEachChild(visit)
      if (!specifier || !isStringLiteralLikeNode(specifier)) return
      const path = specifier.text
      // svelte-package skips default/namespace imports named with `_` or `$`, e.g.
      // `import icon_data from '#lib/...'`, which consumers can't resolve
      if (/^(?:#|\$(?:app|lib|env)\b)/u.test(path))
        throw new Error(`${filename} keeps repo-private import '${path}' in dist/`)
      if (!path.startsWith(`./`) && !path.startsWith(`../`)) return
      const text = path.endsWith(`.ts`)
        ? `${path.slice(0, -3)}.js`
        : !extname(path) || (filename.endsWith(`.d.ts`) && path.endsWith(`.svelte`))
          ? `${path}.js`
          : path
      if (text !== path)
        edits.push({
          start: offset + specifier.getStart(ast) + 1,
          end: offset + specifier.end - 1,
          text,
        })
    }
    visit(ast)
  }
  if (filename.endsWith(`.svelte`)) {
    const { instance, module } = parse(source, { modern: true })
    for (const script of [instance, module]) {
      if (!script) continue
      // Svelte includes source offsets on Program nodes but omits them from its types.
      const { start, end } = script.content as typeof script.content & {
        start: number
        end: number
      }
      visit_script(source.slice(start, end), start)
      const generics = script.attributes.find(
        (attribute) => attribute.name === `generics`,
      )
      const value = Array.isArray(generics?.value) ? generics.value[0] : undefined
      if (value?.type === `Text`) {
        const prefix = `type Props<`
        visit_script(`${prefix}${value.raw}> = unknown`, value.start - prefix.length)
      }
    }
  } else visit_script(source)
  return edit_source({ code: source, spans: [] }, edits).code
}

// Node resolves no extensions, so a relative import of a file dist/ lacks (e.g.
// `./clipboard.svelte` for clipboard.svelte.js) breaks consumers outside Vite
const RELATIVE_IMPORT = /(?:from|import)\s*\(?\s*['"](?<spec>\.{1,2}\/[^'"]+)['"]/gu
const missing_imports = (path: string, source: string): string[] =>
  [...source.matchAll(RELATIVE_IMPORT)]
    .map((match) => match.groups?.spec ?? ``)
    .filter((spec) => !existsSync(resolve(dirname(path), spec)))

export const finalize_package = async (directory: string): Promise<void> => {
  const code_files: [string, string][] = []
  for (const file of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue
    const path = resolve(file.parentPath, file.name)
    // svelte-package copies src/lib Markdown guides verbatim; they're docs, not package code
    if (file.name === `readme.md`) await unlink(path)
    // a compiled guide means svelte-package loaded the site's `.md` extension and preprocessors
    else if (file.name === `readme.svelte`)
      throw new Error(
        `${path}: svelte-package compiled a site guide; run it as \`npm run package\` so vite.config.ts sees svelte-package as the running script`,
      )
    else if (/\.(?:js|ts|svelte)$/.test(file.name)) {
      const source = await readFile(path, `utf8`)
      const output = rewrite_imports(source, file.name)
      if (output !== source) await writeFile(path, output)
      if (!file.name.endsWith(`.d.ts`)) code_files.push([path, output])
    }
  }
  const broken = code_files.flatMap(([path, source]) =>
    missing_imports(path, source).map((spec) => `${path}: ${spec}`),
  )
  if (broken.length)
    throw new Error(`dist/ imports files it does not contain:\n${broken.join(`\n`)}`)
}

if (import.meta.main) await finalize_package(resolve(import.meta.dirname, `../dist`))
