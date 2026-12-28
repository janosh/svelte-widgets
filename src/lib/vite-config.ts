// Shared vite-plus config for janosh's Svelte/Vite projects, as `make_config(overrides)`:
//
//   export default { ...make_config({ fmt: { printWidth: 95 } }), plugins: [sveltekit()] }
//
// Merge sections and lint's object-valued members; replace arrays.
// Structural types avoid TS stack overflow when consumers use another vite-plus/oxlint version.
// Literal unions preserve compatibility; extra options belong in the consumer's config.
type Severity = `error` | `warn` | `off`
// a rule is a severity, or a severity plus its options
type Rules = Record<string, Severity | [Severity, ...unknown[]]>

export type SharedConfig = {
  lint: {
    plugins: (`oxc` | `typescript` | `unicorn` | `import` | `vitest` | `promise`)[]
    options: Record<string, boolean | Severity>
    categories: Record<string, Severity>
    ignorePatterns: string[]
    rules: Rules
    overrides: { files: string[]; rules: Rules }[]
  }
  fmt: {
    semi: boolean
    singleQuote: boolean
    printWidth: number
    objectWrap: `preserve` | `collapse`
    bracketSameLine: boolean
    svelte: boolean
    ignorePatterns?: string[]
  }
  build: { cssTarget: string }
  // lint-staged allows a function here, but vite-plus JSON.stringifies this to reach its
  // Rust side, which drops functions, so this config always uses a glob map. A list of
  // commands runs in order, while separate globs run concurrently.
  staged: Record<string, string | string[]>
}

// Rules at plain `error` severity beyond the categories enabled below, by plugin (`eslint` for
// core rules). Those with options or a reason for being off are listed in `lint.rules`.
const error_rules = {
  eslint: `
    array-callback-return arrow-body-style default-case-last default-param-last
    guard-for-in logical-assignment-operators no-array-constructor
    no-constructor-return no-else-return no-implicit-coercion no-lone-blocks
    no-lonely-if no-multi-assign no-new-wrappers no-object-constructor no-self-compare
    no-template-curly-in-string no-unreachable-loop no-useless-computed-key
    no-useless-return no-var object-shorthand operator-assignment
    prefer-arrow-callback prefer-exponentiation-operator prefer-named-capture-group
    prefer-numeric-literals prefer-object-has-own prefer-object-spread prefer-template
    radix symbol-description`,
  '@typescript-eslint': `
    array-type ban-ts-comment consistent-generic-constructors
    consistent-indexed-object-style consistent-type-assertions
    consistent-type-exports consistent-type-imports dot-notation no-deprecated
    no-dynamic-delete no-empty-object-type no-explicit-any
    no-import-type-side-effects no-inferrable-types no-invalid-void-type
    no-misused-promises no-mixed-enums no-non-null-assertion no-require-imports
    no-unsafe-argument no-unsafe-call no-unsafe-member-access no-unsafe-return
    only-throw-error prefer-enum-initializers prefer-find prefer-for-of
    prefer-function-type prefer-includes prefer-literal-enum-member
    prefer-nullish-coalescing prefer-optional-chain prefer-promise-reject-errors
    prefer-readonly prefer-reduce-type-parameter prefer-regexp-exec
    prefer-string-starts-ends-with prefer-ts-expect-error restrict-plus-operands
    return-await switch-exhaustiveness-check unified-signatures
    use-unknown-in-catch-callback-variable`,
  'eslint-plugin-unicorn': `
    consistent-date-clone consistent-empty-array-spread
    consistent-existence-index-check consistent-template-literal-escape
    custom-error-definition error-message escape-case explicit-timer-delay
    no-array-method-this-argument no-console-spaces no-hex-escape
    no-immediate-mutation no-instanceof-array no-length-as-slice-end
    no-negation-in-equality-check no-typeof-undefined no-unnecessary-array-flat-depth
    no-unnecessary-array-splice-count no-unnecessary-slice-end no-unreadable-iife
    no-useless-collection-argument no-useless-promise-resolve-reject
    no-useless-switch-case prefer-array-flat prefer-array-index-of prefer-array-some
    prefer-classlist-toggle prefer-code-point prefer-date-now
    prefer-default-parameters prefer-dom-node-append prefer-dom-node-dataset
    prefer-dom-node-remove prefer-dom-node-text-content prefer-event-target
    prefer-export-from prefer-import-meta-properties prefer-includes
    prefer-keyboard-event-key prefer-logical-operator-over-ternary
    prefer-math-min-max prefer-math-trunc prefer-modern-dom-apis
    prefer-modern-math-apis prefer-native-coercion-functions prefer-negative-index
    prefer-node-protocol prefer-number-coercion prefer-object-from-entries
    prefer-optional-catch-binding prefer-prototype-methods prefer-query-selector
    prefer-regexp-test prefer-single-call prefer-string-raw prefer-string-replace-all
    prefer-string-slice prefer-string-trim-start-end prefer-structured-clone
    prefer-type-error relative-url-style require-array-join-separator
    require-number-to-fixed-digits-argument text-encoding-identifier-case
    throw-new-error`,
  'eslint-plugin-vitest': `
    no-alias-methods no-identical-title no-test-return-statement
    no-unneeded-async-expect-function prefer-called-exactly-once-with
    prefer-comparison-matcher prefer-each prefer-equality-matcher
    prefer-hooks-in-order prefer-hooks-on-top prefer-strict-boolean-matchers
    prefer-to-be prefer-to-contain prefer-to-have-length`,
  'eslint-plugin-promise': `no-return-in-finally param-names`,
  'eslint-plugin-import': `first newline-after-import no-cycle`,
  oxc: `bad-bitwise-operator branches-sharing-code`,
}

const plain_error_rules: Rules = {}
for (const [plugin, names] of Object.entries(error_rules))
  for (const name of names.trim().split(/\s+/u))
    plain_error_rules[plugin === `eslint` ? name : `${plugin}/${name}`] = `error`

const lint: SharedConfig[`lint`] = {
  plugins: [`oxc`, `typescript`, `unicorn`, `import`, `vitest`, `promise`],
  options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: `error` },
  categories: { correctness: `error`, suspicious: `error`, perf: `error` },
  // Generic build-output dirs; projects append their own (e.g. `extensions/**`, `static/**`)
  ignorePatterns: [`build/**`, `.svelte-kit/**`, `package/**`, `dist/**`],
  rules: {
    ...plain_error_rules,
    // the rest carry an option, or a reason for being off
    'no-promise-executor-return': [`error`, { allowVoid: true }],
    // closures that read a binding before its single later assignment need `let`, and
    // `[before, tail]` stays one destructuring when only `before` is reassigned
    'prefer-const': [`error`, { destructuring: `all`, ignoreReadBeforeAssign: true }],
    // `void` marks intentionally ignored Promise-executor return values
    'typescript/no-meaningless-void-operator': `off`,
    'no-console': [`error`, { allow: [`info`, `warn`, `error`] }],
    'eslint-plugin-unicorn/max-nested-calls': [`error`, { max: 3 }],
    'eslint-plugin-unicorn/numeric-separators-style': [
      `error`,
      { onlyIfContainsSeparator: true },
    ],
    // `null: ignore` keeps the idiomatic `== null` nullish check (null OR undefined)
    eqeqeq: [`error`, `always`, { null: `ignore` }],
    // hoisting these out of Svelte reactive closures needs manual type annotations
    'eslint-plugin-unicorn/consistent-function-scoping': `off`,
    // pervasive intentional patterns
    '@typescript-eslint/no-unsafe-type-assertion': `off`,
    '@typescript-eslint/restrict-template-expressions': `off`,
    // vitest's `expect.any()` and other asymmetric matchers return `any`
    '@typescript-eslint/no-unsafe-assignment': `off`,
    // without tsconfig's noUncheckedIndexedAccess it flags needed guards like `match[1] ?? ''`
    '@typescript-eslint/no-unnecessary-condition': `off`,
    'no-await-in-loop': `off`,
    // flags `return void_call()` in void functions; TypeScript catches paths missing a value
    '@typescript-eslint/consistent-return': `off`,
    // `.then()` callbacks run for their side effects have nothing to return
    'eslint-plugin-promise/always-return': `off`,
    // permit sorting fresh/local arrays as a standalone statement
    'eslint-plugin-unicorn/no-array-sort': [`error`, { allowExpressionStatement: true }],
    // `.map((item) => ({ ...item, key }))` is the idiomatic immutable update for small arrays
    'oxc/no-map-spread': `off`,
    // parameterized tests branch on case data to pick which expectation applies
    'eslint-plugin-vitest/no-conditional-expect': `off`,
    // typing every `vi.fn()` adds noise where call sites already infer the mock's shape
    'eslint-plugin-vitest/require-mock-type-parameters': `off`,
    // `X.svelte?raw` and `X.svelte` are different modules, so importing both is fine
    'eslint-plugin-import/no-duplicates': [`error`, { considerQueryString: true }],
    // Local imports name the file they load, so `./x.svelte` can't mean x.svelte.ts. ignorePackages
    // would skip aliases like `#lib/*` too, so ignore packages and whole-name aliases (`#lib`)
    'eslint-plugin-import/extensions': [
      `error`,
      `always`,
      {
        checkTypeImports: true,
        // SvelteKit generates `./$types`
        pathGroupOverrides: [`[!#.]*`, `[!#.]*/**`, `#*`, `**/$types`].map((pattern) => ({
          pattern,
          action: `ignore`,
        })),
      },
    ],
    // maxArgs 2 because vitest supports expect(actual, message)
    'eslint-plugin-vitest/valid-expect': [`error`, { maxArgs: 2 }],
    // count *assert*/*expect* helpers as assertions so tests delegating to them pass
    // (oxlint's `*` matches one [a-z\d] run, so such helpers must be camelCase)
    'eslint-plugin-vitest/expect-expect': [
      `error`,
      { assertFunctionNames: [`*assert*`, `*expect*`] },
    ],
  },
  overrides: [
    {
      // `expect(obj.method).toHaveBeenCalled()` trips unbound-method (false positive on
      // spies) and no-underscore-dangle; typescript-eslint recommends relaxing both in tests
      files: [`tests/**`, `**/*.test.ts`, `**/*.test.svelte.ts`],
      rules: {
        '@typescript-eslint/unbound-method': `off`,
        'no-underscore-dangle': `off`,
      },
    },
  ],
}

const fmt: SharedConfig[`fmt`] = {
  semi: false,
  singleQuote: true,
  printWidth: 90,
  // put an object on one line whenever it fits, and a multi-line tag's `>` on its last line
  objectWrap: `collapse`,
  bracketSameLine: true,
  svelte: true,
}

// the default chrome111 lacks light-dark(), which LightningCSS polyfills into broken toggles
const build: SharedConfig[`build`] = { cssTarget: `esnext` }

// the files `vp check --fix` formats, exported so a caller can run a command after it
export const check_glob = `*.{js,ts,svelte,html,css,scss,less,md,json,yaml,graphql,gql}`
// Linting rejects tsconfig.json's contentMappers without the variable. Remove it once
// https://github.com/oxc-project/oxc/pull/31011 ships in vite-plus.
export const check_cmd = `env TSRS_LINT_RUN_EXTERNAL_CODE=1 vp check --fix --no-error-on-unmatched-pattern`

const staged: SharedConfig[`staged`] = {
  [check_glob]: check_cmd,
  '*.{ts,svelte}': `sh -c 'vp exec svelte-kit sync && vp exec svelte-check --fail-on-warnings'`,
}

// `staged` skips Partial: an index-signature record already accepts a subset of globs, and
// Partial would widen every value to `| undefined`.
export type ConfigOverrides = {
  lint?: Partial<SharedConfig[`lint`]>
  fmt?: Partial<SharedConfig[`fmt`]>
  build?: Partial<SharedConfig[`build`]>
  staged?: SharedConfig[`staged`]
}

// A factory, not a spreadable object: spreading a function trips no-misused-spread, and
// vite-plus JSON.stringifies these members to reach Rust, silently dropping functions.
// Clone the merged result: neither defaults nor caller-owned overrides are shared.
export const make_config = (overrides: ConfigOverrides = {}): SharedConfig =>
  structuredClone({
    lint: {
      ...lint,
      ...overrides.lint,
      options: { ...lint.options, ...overrides.lint?.options },
      categories: { ...lint.categories, ...overrides.lint?.categories },
      rules: { ...lint.rules, ...overrides.lint?.rules },
    },
    fmt: { ...fmt, ...overrides.fmt },
    build: { ...build, ...overrides.build },
    staged: { ...staged, ...overrides.staged },
  })
