// Prop docs for a generated API reference: name, type, default and `//` comment of every prop
// in each component's `$props()` destructuring, for PropsTable to render (`//` comments, unlike
// JSDoc, never reach IDE hovers). One TypeScript program over all component scripts resolves
// props a component inherits through imported or intersected types (shared prop types,
// Omit<...>, HTMLAttributes) to their declarations. Also the public CSS variables each
// component reads (css-vars.ts). Served by prop_docs_plugin as the
// `virtual:prop-docs` module, so nothing is written to disk.
import { globSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import {
  getLeadingCommentRanges,
  getTrailingCommentRanges,
  isArrayLiteralExpression,
  isAsExpression,
  isCallExpression,
  isIdentifier,
  isImportDeclaration,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isSatisfiesExpression,
  isStringLiteral,
  isTypeAliasDeclaration,
  isVariableDeclaration,
  SyntaxKind,
  type CallExpression,
  type CommentRange,
  type Expression,
  type Node,
  type SourceFile,
  type TypeNode,
  type VariableDeclaration,
} from 'tsrs/ast'
import { serverFS } from 'tsrs/fs'
import {
  API,
  flattenDiagnosticMessage,
  isUnionType,
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
  SymbolFlags,
  type Checker,
  type RawCompilerOptions,
  type Type,
} from 'tsrs/sync'
import type { Plugin } from 'vite'
import { component_css_vars, root_css_vars } from './css-vars.ts'
import type { ComponentDoc, PropDoc } from './types.ts'

// Each component's merged <script> blocks become a virtual `X.svelte.ts` next to it, which TS
// resolves `./X.svelte` and `#lib/.../X.svelte` imports to (it tries appending `.ts`)
const VIRTUAL_SUFFIX = `.ts`
const svelte_file = (virtual_file: string): string =>
  virtual_file.slice(0, -VIRTUAL_SUFFIX.length)
const LINT_PRAGMA_RE = /^(?:oxlint|eslint|oxfmt|prettier|@ts-)/
// specifiers the extraction can't resolve and needn't: assets, which carry no types
// (`./data.json?raw`, `./logo.svg`), and framework or plugin modules typed by ambient
// declarations it doesn't load (`$app/state`, `$env/static/public`, `virtual:x`, `~icons/x`)
const ASSET_SPEC_RE =
  /\?|\.(?:css|scss|sass|less|json|svg|png|jpe?g|gif|webp|avif|woff2?|wasm|txt|md|ya?ml)$|^(?:\$app\/|\$env\/|virtual:|~icons\/)/

// Multi-line source text on one line, minus the padding and trailing commas its line breaks
// left, with plain string literals as '...': backticks would read as nested code in the
// rendered table. Template literals with ${...} (template literal types) keep theirs.
const one_line = (text: string): string =>
  text
    .replaceAll(/\s+/g, ` `)
    .replaceAll(/(?<open>[([]) /g, `$<open>`)
    .replaceAll(/,? (?<close>[)\]])/g, `$<close>`)
    .replaceAll(`, }`, ` }`)
    .replaceAll(/`[^`]*`/g, (lit) => (/[$\\']/.test(lit) ? lit : `'${lit.slice(1, -1)}'`))
    .trim()

// A type on one line, also without the padding inside <...> and the union operator line breaks
// left leading it or a type argument: `| Pick< T, | 'a' | 'b' >` -> `Pick<T, 'a' | 'b'>`
const type_line = (text: string): string =>
  one_line(text)
    .replaceAll(`< `, `<`)
    .replaceAll(` >`, `>`)
    .replaceAll(/(?<before>^|[<([]|, ) ?[|&] /g, `$<before>`)

// Source comments are often lowercase fragments: capitalize a leading plain word for the table,
// but not an identifier (`x_axis`, `on_click(...)`) or a JS literal whose case is meaningful
const KEEP_CASE = new Set([`null`, `undefined`, `true`, `false`])
export const sentence_case = (text: string): string => {
  const word = /^[a-z]+(?![\w.(])/.exec(text)?.[0]
  return word && !KEEP_CASE.has(word) ? text[0].toUpperCase() + text.slice(1) : text
}

const comment_lines = (text: string, ranges: readonly CommentRange[]): string[] =>
  ranges
    .filter(({ kind }) => kind === SyntaxKind.SingleLineCommentTrivia)
    .map(({ pos, end }) => text.slice(pos + 2, end).trim())
    .filter((line) => line && !LINT_PRAGMA_RE.test(line))

// `//` lines directly above a node (the block touching it, no blank line in between) and a
// `//` comment trailing it on the same line, after an optional separator
const comment_parts = (node: Node): { above: string[]; trailing: string[] } => {
  const { text } = node.getSourceFile()
  const leading = getLeadingCommentRanges(text, node.pos) ?? []
  let block_start = leading.length
  let next_start = node.getStart()
  while (
    block_start > 0 &&
    !/\n[^\S\n]*\n/.test(text.slice(leading[block_start - 1].end, next_start))
  )
    next_start = leading[--block_start].pos
  const after = `;,`.includes(text[node.end]) ? node.end + 1 : node.end
  return {
    above: comment_lines(text, leading.slice(block_start)),
    trailing: comment_lines(text, getTrailingCommentRanges(text, after) ?? []),
  }
}

// A node's description from comment_parts, minus a leading line of at most three unpunctuated
// words, which heads a group of props rather than describing this one
// (`// Controls`, `// Axis configuration`)
const node_comment = (node: Node): string | undefined => {
  const { above, trailing } = comment_parts(node)
  // also when the prop's own description follows it (`// Component-specific props` then
  // `// Bars grow upward...`): the heading belongs to the group, not this prop
  const heads_group = /^[A-Z][\w-]*(?: [\w-]+){0,2}$/.test(above[0] ?? ``)
  const lines = [...(heads_group ? above.slice(1) : above), ...trailing]
  return lines.length ? lines.join(` `) : undefined
}

const is_file = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
const is_virtual = (name: string): boolean => {
  if (!name.endsWith(`.svelte${VIRTUAL_SUFFIX}`) || !is_file(svelte_file(name)))
    return false
  if (is_file(name)) throw new Error(`prop-docs: ${name} shadows its component's types`)
  return true
}

// The AST is local, so the server's copy can go right away
const parse = (api: API, text: string): SourceFile => {
  const retained = api.createSourceFile(`script.ts`, text)
  retained.dispose()
  return retained.sourceFile
}

const is_call_to = (node: Node | undefined, name: string): node is CallExpression =>
  node !== undefined &&
  isCallExpression(node) &&
  isIdentifier(node.expression) &&
  node.expression.text === name

// The `$props()` declaration and its type (annotation or `$props<T>()` argument)
const find_props = (source: SourceFile) => {
  let found: { declaration: VariableDeclaration; type_node?: TypeNode } | undefined
  const visit = (node: Node): void => {
    if (found) return
    if (isVariableDeclaration(node) && is_call_to(node.initializer, `$props`))
      found = {
        declaration: node,
        type_node: node.type ?? node.initializer.typeArguments?.[0],
      }
    else node.forEachChild(visit)
  }
  visit(source)
  return found
}

// TS for a component: its <script> blocks (module first, so the props annotation can use its
// types) plus a default export typed like the component, so `ComponentProps<typeof X>` in other
// components resolves to X's documented props. Generic parameters (`generics="T extends U"`)
// also become top-level aliases of their default or constraint for the annotation to use.
const component_ts = (api: API, svelte_source: string): string => {
  // attribute values may contain `>` (generics="T extends Record<K, V>")
  const scripts = [
    ...svelte_source.matchAll(
      /<script\b(?<attrs>(?:[^>"']|"[^"]*"|'[^']*')*)>(?<body>[\s\S]*?)<\/script>/g,
    ),
  ].map(({ groups: { attrs = ``, body = `` } = {} }) => ({ attrs, body }))
  const by_module = Object.groupBy(scripts, ({ attrs }) =>
    /\bmodule\b/.test(attrs) ? `module` : `instance`,
  )
  const body = [...(by_module.module ?? []), ...(by_module.instance ?? [])]
    .map((script) => script.body)
    .join(`\n`)
  const generics = scripts
    .map(({ attrs }) => /\bgenerics="(?<generics>[^"]*)"/.exec(attrs)?.groups?.generics)
    .find(Boolean)
  const lines = [body]
  if (generics) {
    const [alias] = parse(api, `type _<${generics}> = 0`).statements
    for (const param of isTypeAliasDeclaration(alias)
      ? (alias.typeParameters ?? [])
      : []) {
      const target = param.defaultType ?? param.constraint
      lines.push(`type ${param.name.text} = ${target?.getText() ?? `unknown`}`)
    }
  }
  const props_type = find_props(parse(api, body))?.type_node?.getText() ?? `{}`
  const type_params = generics ? `<${generics}>` : ``
  lines.push(
    `declare function __component${type_params}(this: void, internals: unknown, props: ${props_type}): {}`,
    `export default __component`,
  )
  return lines.join(`\n`)
}

const find_prop = (checker: Checker, type: Type, name: string) =>
  isUnionType(type)
    ? type
        .getTypes()
        .map((member) => checker.getPropertyOfType(member, name))
        .find(Boolean)
    : checker.getPropertyOfType(type, name)

// `x as T`, `x satisfies T` and `(x)` without the wrapper: the cast says nothing about the value
const unwrap = (node: Expression): Expression =>
  isAsExpression(node) || isSatisfiesExpression(node) || isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node

const LITERAL_KINDS = new Set([
  SyntaxKind.NumericLiteral,
  SyntaxKind.StringLiteral,
  SyntaxKind.NoSubstitutionTemplateLiteral,
  SyntaxKind.TrueKeyword,
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
])
const is_literal = (node: Expression): boolean =>
  LITERAL_KINDS.has(node.kind) ||
  (isPrefixUnaryExpression(node) &&
    node.operator === SyntaxKind.MinusToken &&
    isNumericLiteral(node.operand)) ||
  (isArrayLiteralExpression(node) && node.elements.every((el) => is_literal(unwrap(el))))

// The literal a constant (`DEFAULT_FPS`) or setting (`DEFAULTS.player.fps`) default stands
// for: its declaration's initializer, or the `value` of an object it names (a settings entry
// `{ value, description }`), followed through further constants. Undefined for anything else
// (calls, other objects, arithmetic), which the table shows as written.
const resolve_literal = (
  node: Expression,
  checker: Checker,
  depth = 0,
): string | undefined => {
  const expr = unwrap(node)
  if (is_literal(expr)) return one_line(expr.getText())
  if (depth > 4 || !(isIdentifier(expr) || isPropertyAccessExpression(expr)))
    return undefined
  let symbol = checker.getSymbolAtLocation(
    isPropertyAccessExpression(expr) ? expr.name : expr,
  )
  if (symbol && symbol.flags & SymbolFlags.Alias)
    symbol = checker.getAliasedSymbol(symbol)
  const decl = (symbol?.valueDeclaration ?? symbol?.declarations[0])?.resolve()
  const init =
    decl && (isVariableDeclaration(decl) || isPropertyAssignment(decl))
      ? decl.initializer && unwrap(decl.initializer)
      : undefined
  if (!init || !isObjectLiteralExpression(init))
    return init && resolve_literal(init, checker, depth + 1)
  const entry = init.properties
    .filter(isPropertyAssignment)
    .find(({ name }) => name.getText() === `value`)
  return entry && resolve_literal(entry.initializer, checker, depth + 1)
}

// DOM interfaces whose tag isn't the stem lowercased (HTML) or with its first letter or `FE`
// lowercased (SVG), several standing for a family of tags
const IRREGULAR_TAGS: Record<string, string> = {
  HTMLAnchor: `<a>`,
  HTMLDList: `<dl>`,
  HTMLHeading: `<h1> to <h6>`,
  HTMLImage: `<img>`,
  HTMLMedia: `<audio> or <video>`,
  HTMLMod: `<ins> or <del>`,
  HTMLOList: `<ol>`,
  HTMLParagraph: `<p>`,
  HTMLQuote: `<q> or <blockquote>`,
  HTMLTableCaption: `<caption>`,
  HTMLTableCell: `<td> or <th>`,
  HTMLTableCol: `<col> or <colgroup>`,
  HTMLTableRow: `<tr>`,
  HTMLTableSection: `<thead>, <tbody> or <tfoot>`,
  HTMLUList: `<ul>`,
  SVGMPath: `<mpath>`,
  SVGSVG: `<svg>`,
  SVGTSpan: `<tspan>`,
}
// lib.dom's abstract SVG interfaces (no SVGElementTagNameMap entry): base types of
// several tags, which no tag name of their own covers
const ABSTRACT_SVG_STEMS = new Set([
  `Animation`,
  `ComponentTransferFunction`,
  `Geometry`,
  `Gradient`,
  `Graphics`,
  `TextContent`,
  `TextPositioning`,
])
// The element(s) behind `HTMLAttributes<HTMLUListElement>` (`<ul>`) or `SVGAttributes<...>`
// in a props type's text; `HTML`/`SVG` for the generic HTMLElement/SVGElement and abstract SVG
// interfaces, which no single tag implements
export const attributes_element = (type_text: string): string | undefined => {
  const groups = /\b(?:HTML|SVG)Attributes<(?<kind>HTML|SVG)(?<stem>\w*?)Element>/.exec(
    type_text,
  )?.groups
  if (!groups) return undefined
  const { kind, stem } = groups
  if (!stem || (kind === `SVG` && ABSTRACT_SVG_STEMS.has(stem))) return kind
  const tag =
    kind === `HTML`
      ? stem.toLowerCase()
      : stem.replace(/^(?:FE|.)/, (head) => head.toLowerCase())
  return IRREGULAR_TAGS[kind + stem] ?? `<${tag}>`
}

// The element(s) a props type passes attributes to (see attributes_element), else `HTML` when
// it takes svelte/elements' attributes through some other type
const rest_attributes = (
  type_node: TypeNode | undefined,
  props_type: Type | undefined,
  checker: Checker,
): string | undefined => {
  const named = attributes_element(type_node?.getText() ?? ``)
  if (named) return named
  const onclick = props_type && find_prop(checker, props_type, `onclick`)
  const from_svelte = onclick?.declarations.some(({ path }) =>
    path.includes(`/svelte/elements`),
  )
  return from_svelte ? `HTML` : undefined
}

const component_props = (source: SourceFile, checker: Checker): ComponentDoc => {
  const { declaration, type_node } = find_props(source) ?? {}
  if (!declaration || !isObjectBindingPattern(declaration.name)) return { props: [] }
  const props_type = type_node && checker.getTypeFromTypeNode(type_node)
  const has_rest = declaration.name.elements.some((element) => element.dotDotDotToken)
  const rest = has_rest ? rest_attributes(type_node, props_type, checker) : undefined
  const props = declaration.name.elements
    .filter((element) => !element.dotDotDotToken)
    .map((element) => {
      // tsrs types a binding's name as optional, but parsing always sets one
      const key = element.propertyName ?? element.name
      if (!key) throw new Error(`prop-docs: unnamed prop binding in ${source.fileName}`)
      const name = key.getText().replaceAll(/^['"`]|['"`]$/g, ``)
      const symbol = props_type ? find_prop(checker, props_type, name) : undefined
      // Intersections list a prop's declaration in every member type: prefer the project's own
      // (e.g. BasePlotProps.children) over a library one (HTMLAttributes.children), and among
      // those the first with a comment
      const declarations = (symbol?.declarations ?? []).flatMap(
        (handle) => handle.resolve() ?? [],
      )
      const own = declarations.filter(
        (decl) => !decl.getSourceFile().fileName.includes(`/node_modules/`),
      )
      const commented = own
        .map((decl) => ({ decl, comment: node_comment(decl) }))
        .find(({ comment }) => comment)
      const member = commented?.decl ?? own[0] ?? declarations[0]
      const written_type =
        member && isPropertySignatureDeclaration(member)
          ? member.type?.getText()
          : undefined
      const type =
        written_type ?? (symbol && checker.typeToString(checker.getTypeOfSymbol(symbol)))
      const description = commented?.comment ?? node_comment(element)
      const bindable = is_call_to(element.initializer, `$bindable`)
      const written_init = bindable
        ? element.initializer.arguments[0]
        : element.initializer
      const init = written_init && unwrap(written_init)
      const doc: PropDoc = { name }
      if (type) doc.type = type_line(type)
      if (init) {
        doc.default = one_line(init.getText())
        const value = resolve_literal(init, checker)
        if (value !== undefined && value !== doc.default) doc.default_value = value
      }
      if (description) doc.description = sentence_case(description)
      if (bindable) doc.bindable = true
      if (symbol && !(symbol.flags & SymbolFlags.Optional)) doc.required = true
      return doc
    })
  return rest ? { props, rest_attributes: rest } : { props }
}

const find_config = (dir: string): string | undefined => {
  const file = `${dir}/tsconfig.json`
  if (is_file(file)) return file
  const parent = dirname(dir)
  return parent === dir ? undefined : find_config(parent)
}

// tsrs resolves `paths` from `pathsBasePath`, which its option types leave out
type PathsOptions = Pick<RawCompilerOptions, 'paths'> & { pathsBasePath?: string }
// The `paths` of the tsconfig nearest to `dir` (after `extends`, e.g. SvelteKit's `$lib`), with
// the declaring config's directory they resolve from. Extensionless package.json `imports`
// (`#lib/...`) need them too: TS resolves those without trying extensions.
const tsconfig_paths = (api: API, dir: string): PathsOptions => {
  const file = find_config(dir)
  if (!file) return {}
  const { options, errors } = api.parseConfigFile(file)
  // TS18003 "No inputs were found": a Svelte-only `include`, whose .svelte files TS doesn't
  // enumerate; the components are passed as roots anyway
  // parsing skips syntax errors in the config itself, which only reading reports
  const first_error =
    api.readConfigFile(file).error ?? errors.find(({ code }) => code !== 18003)
  if (first_error)
    throw new Error(
      `prop-docs: invalid ${file}: ${flattenDiagnosticMessage(first_error, ` `)}`,
    )
  const { paths, pathsBasePath }: PathsOptions = options
  return { paths, pathsBasePath }
}

// Prop docs keyed by component name (file basename) for the given .svelte files. Components
// they import are loaded too (lazily, as virtual TS files) to resolve inherited prop types.
// Imports resolve with the tsconfig nearest to the first file. Throws on a component import
// of a script module TypeScript can't resolve: its types would silently read as `any`.
// CSS variables declared on `:root`/`:host` in the `shared_css` stylesheet (the app's theme
// tokens) are left out of each component's `css_vars`.
export const extract_prop_docs = (
  files: readonly string[],
  { shared_css }: { shared_css?: string } = {},
): Record<string, ComponentDoc> => {
  // docs are keyed by file name, so a second X.svelte would silently replace the first's
  const by_name = Map.groupBy(files, (file) => basename(file, `.svelte`))
  const clashes = [...by_name.values()].filter((paths) => paths.length > 1)
  if (clashes.length) throw new Error(`Components share a name: ${clashes.join(`; `)}`)
  // A tsrs process per extraction serves each component's virtual TS to the program it builds
  // from the files on disk. A callback that throws leaves the process unusable.
  const api: API = new API({
    fs: {
      fileExists: (name) => is_virtual(name) || serverFS.useOS,
      readFile: (name): string | typeof serverFS.useOS =>
        is_virtual(name)
          ? component_ts(api, readFileSync(svelte_file(name), `utf8`))
          : serverFS.useOS,
      directoryExists: serverFS.useOS,
      getAccessibleEntries: serverFS.useOS,
      realpath: serverFS.useOS,
      stat: serverFS.useOS,
      writeFile: serverFS.error,
      removeFile: serverFS.error,
    },
  })
  try {
    const options = {
      target: ScriptTarget.ESNext,
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true,
      ...(files.length ? tsconfig_paths(api, dirname(resolve(files[0]))) : {}),
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      types: [],
    }
    const roots = files.map((file) => `${file}${VIRTUAL_SUFFIX}`)
    const program = api.createProgram(roots, options)
    const { checker } = program.getProject()
    // imports binding names (not side-effect ones, e.g. of a stylesheet) TS can't resolve,
    // which would silently type them `any`
    const unresolved = roots.flatMap((root) =>
      (program.getSourceFile(root)?.statements ?? []).flatMap((node) =>
        isImportDeclaration(node) &&
        node.importClause &&
        isStringLiteral(node.moduleSpecifier) &&
        !ASSET_SPEC_RE.test(node.moduleSpecifier.text) &&
        !checker.getSymbolAtLocation(node.moduleSpecifier)
          ? [`${svelte_file(root)}: ${node.moduleSpecifier.text}`]
          : [],
      ),
    )
    if (unresolved.length)
      throw new Error(
        `prop-docs: unresolved component imports:\n${unresolved.join(`\n`)}`,
      )
    const shared = shared_css
      ? root_css_vars(readFileSync(shared_css, `utf8`))
      : new Set<string>()
    return Object.fromEntries(
      roots.map((root) => {
        const source = program.getSourceFile(root)
        if (!source) throw new Error(`tsrs program is missing ${root}`)
        const file = svelte_file(root)
        const doc = component_props(source, checker)
        const css_vars = component_css_vars(readFileSync(file, `utf8`), file, shared)
        if (css_vars.length) doc.css_vars = css_vars
        return [basename(file, `.svelte`), doc]
      }),
    )
  } finally {
    api.close()
  }
}

const MODULE_ID = `virtual:prop-docs`
const RESOLVED_ID = `\0${MODULE_ID}`

// `virtual:prop-docs` default-exports a loader per component name importing
// `virtual:prop-docs/<name>` (that component's ComponentDoc), so a page fetches only its own
// components' docs. One shared extraction (seconds for a large library, well under one after
// an edit) runs on the first per-component import. Components are every .svelte file under
// `dir` (relative to Vite's root) that calls `$props(`. `shared_css` (also relative to the
// root) is the app stylesheet whose `:root`/`:host` tokens aren't listed per component.
export const prop_docs_plugin = ({
  dir = `src/lib`,
  shared_css,
}: { dir?: string; shared_css?: string } = {}): Plugin => {
  let lib_dir = `` // absolute, with a trailing slash, once Vite resolved its root
  let shared_css_file: string | undefined // absolute
  const component_files = (): string[] => {
    if (!lib_dir) throw new Error(`prop-docs: no root before Vite resolved its config`)
    return globSync(`**/*.svelte`, { cwd: lib_dir })
      .map((path) => `${lib_dir}${path}`)
      .filter((file) => readFileSync(file, `utf8`).includes(`$props(`))
  }
  let docs: Record<string, ComponentDoc> | undefined
  const extract = () =>
    (docs ??= extract_prop_docs(component_files(), { shared_css: shared_css_file }))
  return {
    name: `prop-docs`,
    configResolved(config) {
      lib_dir = `${resolve(config.root, dir)}/`
      if (shared_css) shared_css_file = resolve(config.root, shared_css)
    },
    // Dev server: extract once it is up rather than on the first page's prefetch, so that one
    // doesn't wait (blocking, while nothing else is being served yet)
    configureServer(server) {
      server.httpServer?.once(`listening`, () => {
        setTimeout(() => {
          // a failure here (e.g. a file mid-edit) must not crash the server: the first
          // per-component load extracts again and reports it there
          try {
            extract()
          } catch (error) {
            server.config.logger.warn(`prop-docs prewarm failed: ${error}`)
          }
        }, 500)
      })
    },
    resolveId: (id) =>
      id === MODULE_ID || id.startsWith(`${MODULE_ID}/`) ? `\0${id}` : null,
    load(id) {
      if (id === RESOLVED_ID) {
        const loaders = component_files().map((file) => {
          const name = basename(file, `.svelte`)
          const module_id = JSON.stringify(`${MODULE_ID}/${name}`)
          return `${JSON.stringify(name)}: () => import(${module_id})`
        })
        return `export default {${loaders.join(`,`)}}`
      }
      if (!id.startsWith(`${RESOLVED_ID}/`)) return null
      const name = id.slice(`${RESOLVED_ID}/`.length)
      const component_docs = extract()[name]
      if (!component_docs)
        throw new Error(`No component named ${name} in ${dir} has $props()`)
      return `export default ${JSON.stringify(component_docs)}`
    },
    // A component, a type it imports or the shared stylesheet changed: drop the extraction and
    // invalidate the loaded per-component modules, so their next import re-extracts. Not
    // propagated as an HMR update: it would bubble through the loader index to whatever
    // imports it (a layout) and remount that, so an open table shows the new props after a
    // reload. A created or deleted component changes the index itself, which is updated.
    hotUpdate({ type, file, modules }) {
      const in_lib = file.startsWith(lib_dir) && /\.(?:svelte|ts)$/.test(file)
      if (!in_lib && file !== shared_css_file) return undefined
      docs = undefined
      const { moduleGraph } = this.environment
      const loaded = [...moduleGraph.idToModuleMap.values()].filter(({ id }) =>
        id?.startsWith(RESOLVED_ID),
      )
      for (const module of loaded) moduleGraph.invalidateModule(module)
      const index = loaded.find(({ id }) => id === RESOLVED_ID)
      return type !== `update` && index ? [...modules, index] : undefined
    },
  }
}
