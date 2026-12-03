// Docs prop_docs_plugin extracts and PropsTable renders. Vite-free, so component consumers
// never type-depend on vite or typescript.
export type PropDoc = {
  name: string
  type?: string // as written in the declaring type, on one line
  default?: string // destructuring initializer, $bindable(...) and type assertions unwrapped
  // the literal a constant or setting default stands for (`DEFAULT_FPS` -> `24`)
  default_value?: string
  description?: string
  bindable?: true
  required?: true
}

// A CSS custom property a component reads that consumers may set: neither a shared theme
// token nor one the component sets at runtime. A runtime-built name is its pattern
// (`--{chart}-bg`).
export type CssVarDoc = {
  name: string
  // its root-rule declaration, then every distinct `var()` fallback it's read with
  defaults: string[]
}

export type ComponentDoc = {
  props: PropDoc[]
  // what a `...rest` binding passes on, e.g. `<div>`: the element whose HTML attributes the
  // component also accepts (`HTML` or `SVG` when no single element can be told from the type)
  rest_attributes?: string
  css_vars?: CssVarDoc[] // sorted by name, omitted when there are none
}

// `virtual:prop-docs`'s default export, PropsTable's `loaders` prop
export type ComponentDocLoaders = Record<string, () => Promise<{ default: ComponentDoc }>>
