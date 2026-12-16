// Source-to-output helpers keep syntax fixtures focused; pipeline contracts are tested directly.
import {
  assert_ok,
  create_markdown,
  compile_markdown,
  markdown,
  type MarkdownOptions,
  type MarkdownInput,
} from '#lib/markdown/index.ts'
import { markdown_vite, type MarkdownViteOptions } from '#lib/markdown/vite.ts'
import { preprocess } from 'svelte/compiler'
import type { Plugin } from 'vite'

export const parse_source = async (
  source: string,
  options: MarkdownOptions & MarkdownInput = {},
) => assert_ok(await create_markdown(options).parse(source, options))
export const compile_source = async (
  source: string,
  options: MarkdownOptions & MarkdownInput = {},
) => assert_ok(await compile_markdown(await parse_source(source, options)))
export const render_source = async (
  source: string,
  options: MarkdownOptions & MarkdownInput = {},
) => assert_ok(await create_markdown(options).render(source, options))
export const markdown_preprocessor = (options: MarkdownOptions = {}) =>
  markdown(create_markdown(options))
// the Vite integration, with its preprocessor applied and its hooks as plain functions
export const markdown_docs = ({
  highlight_cache_size,
  on_manifest,
  ...options
}: MarkdownOptions & MarkdownViteOptions = {}) => {
  const integration = markdown_vite(create_markdown(options), {
    highlight_cache_size,
    on_manifest,
  })
  const plugin: Plugin = integration.plugin
  // Vite types each hook as a function or a { handler } object; tests call the function
  const hook = (name: keyof Plugin) => {
    const value: unknown = plugin[name]
    if (typeof value !== `function`) throw new TypeError(`Expected ${name} hook`)
    return (context: object, ...args: unknown[]): unknown =>
      Reflect.apply(value, context, args)
  }
  return {
    plugin: integration.plugin,
    compile: (source: string, filename?: string) =>
      preprocess(source, integration.preprocess, { filename }),
    resolve_id: hook(`resolveId`),
    load: hook(`load`),
    hot_update: hook(`hotUpdate`),
    watch_change: hook(`watchChange`),
    close_bundle: hook(`closeBundle`),
  }
}
