// Unit tests for JSON tree utility functions
import {
  build_ghost_map,
  collect_all_paths,
  index_diff,
  compute_diff,
  estimate_byte_size,
  find_matching_paths,
  format_preview,
  get_ancestor_paths,
  get_child_count,
  get_children,
  get_value_at_path,
  get_value_type,
  is_css_color,
  is_expandable,
  is_expandable_type,
  is_url,
  node_matches_search,
  parse_edited_value,
  relative_path_segments,
  serialize_for_copy,
  set_at_path,
  to_json,
  values_equal,
} from '#lib/json-tree/utils.ts'
import { JSON_TREE_LABELS } from '#lib/labels.ts'
import { describe, expect, it } from 'vite-plus/test'

it.each([
  [null, `null`, 0, false],
  [undefined, `undefined`, 0, false],
  [`hello`, `string`, 0, false],
  [42, `number`, 0, false],
  [NaN, `number`, 0, false],
  [true, `boolean`, 0, false],
  [Symbol(`test`), `symbol`, 0, false],
  [123n, `bigint`, 0, false],
  [() => {}, `function`, 0, false],
  [[], `array`, 0, true],
  [[1, 2, 3], `array`, 3, true],
  [new Uint8Array(12), `array`, 12, true],
  [new DataView(new ArrayBuffer(8)), `object`, 0, true],
  [{}, `object`, 0, true],
  [{ a: 1, b: 2 }, `object`, 2, true],
  [new Date(), `date`, 0, false],
  [/test/g, `regexp`, 0, false],
  [new Map(Object.entries({ a: 1, b: 2 })), `map`, 2, true],
  [new Set([1, 2, 3, 4]), `set`, 4, true],
  [new Error(`test`), `error`, 0, false],
] as const)(
  `classifies %o as %s with %s children (expandable=%s)`,
  (value, type, count, expandable) => {
    expect(get_value_type(value)).toBe(type)
    expect(is_expandable_type(type)).toBe(expandable)
    expect(is_expandable(value)).toBe(expandable)
    expect(get_child_count(value)).toBe(count)
  },
)

it.each([
  [undefined, `undefined`],
  [null, `null`],
  [`hello`, `hello`, `"hello"`],
  [`a`.repeat(100), `a`.repeat(100), `"${`a`.repeat(50)}..."`], // previews truncate at 50
  [42, `42`],
  [true, `true`],
  [123n, `123n`],
  [Symbol(`test`), `Symbol(test)`],
  [new Date(`2024-01-15T10:30:00.000Z`), `2024-01-15T10:30:00.000Z`],
  [new Date(NaN), `Invalid Date`],
  [/test/gi, `/test/gi`],
  [new Error(`Something went wrong`), `Error: Something went wrong`],
  [[], [], `Array(0)`],
  [[1, 2, 3], [1, 2, 3], `Array(3)`],
  [Float32Array.of(1, 2), [1, 2], `Float32Array(2)`],
  [BigInt64Array.of(-1n), [`-1n`], `BigInt64Array(1)`],
  [{}, {}, `{0 keys}`],
  [{ a: 1 }, { a: 1 }, `{1 key}`],
  [{ a: 1, b: 2 }, { a: 1, b: 2 }, `{2 keys}`],
  [{ toJSON: () => undefined }, `null`, `{1 key}`],
  [new Map(Object.entries({ a: 1, b: 2 })), Object.entries({ a: 1, b: 2 }), `Map(2)`],
  [new Set([1, 2, 3]), [1, 2, 3], `Set(3)`],
  [6.022e23, `6.022e+23`],
])(`copies and previews %o`, (value, copied, preview?: string) => {
  expect(serialize_for_copy(value)).toBe(
    typeof copied === `string` ? copied : JSON.stringify(copied, null, 2),
  )
  expect(format_preview(value, JSON_TREE_LABELS)).toBe(preview ?? copied)
})

it(`copies function source and previews its name`, () => {
  function named_fn() {
    return 42
  }
  expect(serialize_for_copy(named_fn)).toContain(`function named_fn()`)
  expect(format_preview(named_fn, JSON_TREE_LABELS)).toBe(`ƒ named_fn()`)
  expect(format_preview(() => {}, JSON_TREE_LABELS)).toBe(`ƒ anonymous()`)
  // the preview words come from the labels, and search matches the displayed text
  const labels = { n_keys: (count: number) => `${count} clés`, anonymous_function: `λ` }
  expect(format_preview({ a: 1 }, labels)).toBe(`{1 clés}`)
  expect(format_preview(() => {}, labels)).toBe(`ƒ λ()`)
  expect(find_matching_paths({ fn: [() => {}] }, `λ`, labels)).toEqual([`fn[0]`])
})

it(`serializes nested Maps, Sets, Errors and RegExps instead of dropping them to {}`, () => {
  const inner: Record<string, unknown> = { a: 1 }
  const value = {
    map: new Map<unknown, unknown>([
      [`k`, new Set([1, 2])],
      [{ id: 1 }, new Map([[`deep`, inner]])],
    ]),
    err: new RangeError(`bad`),
    re: /x+/g,
    when: new Date(Date.UTC(2024, 0, 2)),
  }
  inner.back = value.map
  expect(JSON.parse(serialize_for_copy(value))).toEqual({
    map: [
      [`k`, [1, 2]],
      [{ id: 1 }, [[`deep`, { a: 1, back: `[Circular]` }]]],
    ],
    err: `RangeError: bad`,
    re: `/x+/g`,
    when: `2024-01-02T00:00:00.000Z`,
  })
})

it.each([
  [`text`, `"text"`],
  [undefined, `null`],
  [12n, `"12n"`],
  [new Date(Date.UTC(2024, 0, 2)), `"2024-01-02T00:00:00.000Z"`],
  [new Map([[`a`, 1]]), `[\n  [\n    "a",\n    1\n  ]\n]`],
])(`to_json(%o) is valid JSON %s`, (value, expected) => {
  expect(to_json(value)).toBe(expected)
})

it.each([
  [`42`, 42],
  [` -1.5e3 `, -1500],
  [`0`, 0],
  [`true`, true],
  [`null`, null],
  // Number() accepts these, but they are text: leading zeros, hex, signs, bare dots
  [`02139`, `02139`],
  [`0x1F`, `0x1F`],
  [`+5`, `+5`],
  [`1.`, `1.`],
  [`.5`, `.5`],
  [`Infinity`, `Infinity`],
  [``, ``],
])(`parse_edited_value(%o) = %o`, (text, expected) => {
  expect(parse_edited_value(text)).toBe(expected)
})

it(`serializes shared and circular references in objects, Maps and Sets`, () => {
  const obj: Record<string, unknown> = { a: 1 }
  obj.self = obj
  for (const value of [obj, new Map([[`circular`, obj]]), new Set([obj])])
    expect(serialize_for_copy(value)).toContain(`[Circular]`)
  for (const shared of [{ a: 1 }, obj]) {
    const copied = JSON.parse(serialize_for_copy({ left: shared, right: shared }))
    expect(copied).toEqual({
      left: JSON.parse(serialize_for_copy(shared)),
      right: JSON.parse(serialize_for_copy(shared)),
    })
  }
})

it.each([
  // empty query
  [`key`, `value`, ``, false],
  // key matches (case-insensitive)
  [`FIRSTNAME`, `John`, `name`, true],
  // numeric key
  [123, `value`, `12`, true],
  // string value (case-insensitive)
  [`key`, `Hello World`, `WORLD`, true],
  // number value
  [`key`, 3.14, `3.14`, true],
  // boolean value
  [`key`, false, `fal`, true],
  // other leaves match their displayed text
  [`key`, 12n, `12n`, true],
  [`key`, undefined, `undef`, true],
  [`key`, new Date(Date.UTC(2024, 0, 2)), `2024-01-02`, true],
  [`key`, /ab+c/i, `/ab+c/`, true],
  [`key`, new TypeError(`boom`), `typeerror: boom`, true],
  [`key`, Symbol(`tag`), `tag`, true],
  // object/array don't match directly
  [`key`, { nested: true }, `nested`, false],
  [`key`, [1, 2, 3], `1`, false],
  // null key (root)
  [null, `value`, `root`, false],
] as const)(`node_matches_search(%o, %o, %o) = %o`, (key, value, query, expected) => {
  expect(node_matches_search(key, value, query, JSON_TREE_LABELS)).toBe(expected)
})

describe(`collect_all_paths`, () => {
  const circular: Record<string, unknown> = { a: 1 }
  circular.self = circular
  const shared = { nested: { value: 1 } }
  it.each([
    [`string`, `root`, Infinity, []],
    [42, ``, Infinity, []],
    [null, `root`, Infinity, []],
    [{ a: { b: { c: 1 } }, d: 2 }, `root`, Infinity, [`root`, `root.a`, `root.a.b`]],
    [[{ a: 1 }, { b: 2 }], `items`, Infinity, [`items`, `items[0]`, `items[1]`]],
    [{ a: { b: { c: { d: 1 } } } }, `root`, 2, [`root`, `root.a`]],
    // the self reference is listed once; its (already seen) children are not walked again
    [circular, `root`, Infinity, [`root`, `root.self`]],
    [
      { left: shared, right: shared },
      ``,
      Infinity,
      [`left`, `left.nested`, `right`, `right.nested`],
    ],
    [
      { map: new Map([[`key`, { nested: true }]]) },
      `root`,
      Infinity,
      [`root`, `root.map`, `root.map[0]`, `root.map[0].value`],
    ],
    [
      { set: new Set([{ inner: 1 }]) },
      `root`,
      Infinity,
      [`root`, `root.set`, `root.set[0]`],
    ],
  ])(
    `collect_all_paths(%j, %o, max_depth=%s) = %j`,
    (value, path, max_depth, expected) => {
      expect(collect_all_paths(value, path, max_depth)).toEqual(expected)
    },
  )
})

describe(`find_matching_paths`, () => {
  const obj = {
    users: [{ name: `Alice` }, { name: `Bob` }],
    alice: `x`,
    other: `Alice is here`,
  }
  it.each([
    [``, []],
    [`bob`, [`users[1].name`]],
    // key, path and value matches, in render order
    [`alice`, [`users[0].name`, `alice`, `other`]],
    // a matching key matches once, not every descendant whose path contains it
    [`users`, [`users`]],
  ])(`query %o finds %j in render order`, (query, expected) => {
    expect(find_matching_paths(obj, query, JSON_TREE_LABELS)).toEqual(expected)
  })

  it(`does not match every node through the root label prefix`, () => {
    expect(find_matching_paths(obj, `dat`, JSON_TREE_LABELS, `data`)).toEqual([])
    expect(find_matching_paths(obj, `bob`, JSON_TREE_LABELS, `data`)).toEqual([
      `data.users[1].name`,
    ])
  })

  it(`matches Map keys through their { key, value } wrapper`, () => {
    const map = new Map(Object.entries({ Alice_Key: `value1`, bob_key: `value2` }))
    expect(find_matching_paths({ data: map }, `alice`, JSON_TREE_LABELS)).toEqual([
      `data[0].key`,
    ])
  })

  it(`follows sort_keys so match order tracks the rendered order`, () => {
    const shared = { name: `hit` }
    const value = { zeta: shared, alpha: shared }
    expect(find_matching_paths(value, `hit`, JSON_TREE_LABELS)).toEqual([
      `zeta.name`,
      `alpha.name`,
    ])
    expect(find_matching_paths(value, `hit`, JSON_TREE_LABELS, ``, true)).toEqual([
      `alpha.name`,
      `zeta.name`,
    ])
  })
})

describe(`get_children / get_value_at_path`, () => {
  const map = new Map<unknown, unknown>([[{ id: 1 }, `v1`]])
  const root = {
    arr: [10, 20],
    map,
    set: new Set([`s0`]),
    obj: { b: 1, a: 2 },
    'odd key': 4,
  }

  it.each([
    [
      root.arr,
      false,
      [
        { key: 0, value: 10 },
        { key: 1, value: 20 },
      ],
    ],
    [
      root.obj,
      false,
      [
        { key: `b`, value: 1 },
        { key: `a`, value: 2 },
      ],
    ],
    [
      root.obj,
      true,
      [
        { key: `a`, value: 2 },
        { key: `b`, value: 1 },
      ],
    ],
    [map, false, [{ key: 0, value: { key: { id: 1 }, value: `v1` } }]],
    [root.set, false, [{ key: 0, value: `s0` }]],
    [
      Uint8Array.of(2, 0),
      true,
      [
        { key: 0, value: 2 },
        { key: 1, value: 0 },
      ],
    ],
    [`leaf`, false, []],
    // holes become undefined children (toStrictEqual tells holes from undefined)
    [
      // oxlint-disable-next-line no-sparse-arrays
      [1, , 3],
      false,
      [
        { key: 0, value: 1 },
        { key: 1, value: undefined },
        { key: 2, value: 3 },
      ],
    ],
  ])(`get_children(%j, sort=%s)`, (value, sort_keys, expected) => {
    expect(get_children(value, sort_keys)).toStrictEqual(expected)
    expect(get_children(value, sort_keys, 1)).toStrictEqual(expected.slice(0, 1))
    expect(get_children(value, sort_keys, 2, 1)).toStrictEqual(expected.slice(1, 3))
  })

  it(`reads only the requested array page`, () => {
    const data = Array<number>(50_000)
    Object.defineProperty(data, 0, {
      get: () => {
        throw new Error(`read before offset`)
      },
    })
    data[49_999] = 33
    expect(get_children(data, true, 1, 49_999)).toEqual([{ key: 49_999, value: 33 }])
  })

  it.each([
    [``, undefined, root],
    [`arr[1]`, undefined, 20],
    [`obj.a`, undefined, 2],
    // Map entries resolve through the same wrapper JsonNode renders
    [`map[0]`, undefined, { key: { id: 1 }, value: `v1` }],
    [`map[0].value`, undefined, `v1`],
    [`map[0].key.id`, undefined, 1],
    [`set[0]`, undefined, `s0`],
    [`["odd key"]`, undefined, 4],
    [`arr[1].nope`, undefined, undefined],
    [`arr[9]`, undefined, undefined],
    [`arr.length`, undefined, undefined],
    [`arr[0x1]`, undefined, undefined],
    [`arr[""]`, undefined, undefined],
    [`missing.deeper`, undefined, undefined],
    [`__proto__`, undefined, undefined],
    [`toString`, undefined, undefined],
    [`obj.constructor`, undefined, undefined],
    [`data.obj.b`, `data`, 1],
    [`data`, `data`, root],
    // Dotted root labels (filenames) are stripped textually, never split by parse_path
    [`data.json`, `data.json`, root],
    [`data.json.obj.b`, `data.json`, 1],
    [`data.json.arr[1]`, `data.json`, 20],
    [`data.json[0]`, `data.json`, undefined],
    [`results.v2.json.map[0].value`, `results.v2.json`, `v1`],
    // a path that merely starts with the label text is not the root
    [`arr[1]`, `ar`, 20],
  ])(`get_value_at_path(%o, root_label=%o) = %j`, (path, root_label, expected) => {
    expect(get_value_at_path(root, path, root_label)).toEqual(expected)
  })

  it.each([
    [`data.json`, `data.json`, []],
    [`data.json.obj.b`, `data.json`, [`obj`, `b`]],
    [`data.json[0].x`, `data.json`, [0, `x`]],
    [`data.jsonl.x`, `data.json`, [`data`, `jsonl`, `x`]],
    [`obj.b`, undefined, [`obj`, `b`]],
  ])(`relative_path_segments(%o, %o) = %j`, (path, root_label, expected) => {
    expect(relative_path_segments(path, root_label)).toEqual(expected)
  })
})

describe(`set_at_path`, () => {
  it(`edits typed values without mutating or flattening their view`, () => {
    const buf = Uint16Array.of(7, 8, 9).subarray(1)
    expect(set_at_path({ buf }, `buf[1]`, 11)).toStrictEqual({
      buf: Uint16Array.of(8, 11),
    })
    expect(buf[1]).toBe(9)
    expect(() => set_at_path(buf, `[0]`, `NaN`)).toThrow(`Expected number`)
    expect(get_value_at_path({ buf }, `buf[1]`)).toBe(9)
    expect(get_value_at_path({ buf }, `buf.length`)).toBeUndefined()
  })

  const root = { obj: { b: 1, a: 2 }, arr: [10, 20] }

  it.each([
    [`obj.b`, undefined, { obj: { b: 9, a: 2 }, arr: [10, 20] }],
    [`arr[1]`, undefined, { obj: { b: 1, a: 2 }, arr: [10, 9] }],
    [`diagram.obj.a`, `diagram`, { obj: { b: 1, a: 9 }, arr: [10, 20] }],
    [`data.json.arr[0]`, `data.json`, { obj: { b: 1, a: 2 }, arr: [9, 20] }],
    [`data.json`, `data.json`, 9], // editing the root replaces it
  ])(`set_at_path(%o, root_label=%o)`, (path, root_label, expected) => {
    const result = set_at_path(root, path, 9, root_label)
    expect(result).toEqual(expected)
    expect(root.obj.b).toBe(1) // never mutates the input
    if (typeof result === `object` && result !== null) {
      const edited = result as typeof root
      expect(edited.obj === root.obj).toBe(path.includes(`arr[`))
      expect(edited.arr === root.arr).toBe(!path.includes(`arr[`))
    }
  })

  it.each([
    `obj.missing.deep`,
    `obj.missing`,
    `__proto__.polluted`,
    `obj.constructor.prototype`,
    `obj.b.deep`,
    `arr.length`,
    `arr[0x1]`,
  ])(`rejects missing or inherited path %s`, (path) => {
    expect(() => set_at_path(root, path, 9)).toThrow(`Cannot edit missing path ${path}`)
  })

  it(`fills a sparse slot rendered as undefined without touching the original`, () => {
    const source = Array<unknown>(1)
    expect(set_at_path(source, `[0]`, 9)).toStrictEqual([9])
    expect(Object.hasOwn(source, 0)).toBe(false)
  })

  it(`edits literal prototype keys and proxy values without cloning unrelated data`, () => {
    const original: Record<string, unknown> & { __proto__: { value: number } } =
      JSON.parse(`{"__proto__":{"value":1},"constructor":2}`)
    original.callback = () => 1
    original.symbol = Symbol(`untouched`)
    const result = set_at_path(new Proxy(original, {}), `["__proto__"].value`, 9)
    expect(result).toEqual({ ...original, [`__proto__`]: { value: 9 } })
    expect(original.__proto__.value).toBe(1)
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
  })

  it.each([
    [new Map(Object.entries({ first: { n: 1 }, last: { n: 2 } })), `[0].value.n`, 9],
    [new Map(Object.entries({ first: 1, last: 2 })), `[0].key`, `renamed`],
    [new Map([[`first`, 1]]), `[0]`, { key: `renamed`, value: 9 }],
    [new Set([{ n: 1 }, { n: 2 }]), `[0].n`, 9],
    [new Set([1, 2]), `[0]`, 9],
    [new Map([[`first`, new Set([1, 2])]]), `[0].value[1]`, 9],
  ])(`edits collection path %s %s immutably`, (collection, path, next) => {
    const before = get_value_at_path(collection, path)
    const updated = set_at_path(collection, path, next)
    expect(get_value_at_path(updated, path)).toEqual(next)
    expect(get_value_at_path(collection, path)).toEqual(before)
    expect(() => set_at_path(collection, `[9]`, next)).toThrow(`missing path`)
    if (collection instanceof Map)
      expect(() => set_at_path(collection, `[0]`, 9)).toThrow(
        `must contain key and value`,
      )
  })
})

it.each([
  [``, ``, []],
  [`root`, ``, []],
  [`users[0].name`, ``, [`users`, `users[0]`]],
  [`a.b.c.d`, ``, [`a`, `a.b`, `a.b.c`]],
  [`my-file[raw].nested.value`, `my-file[raw]`, [`my-file[raw]`, `my-file[raw].nested`]],
  [`data.json`, `data.json`, []],
])(`get_ancestor_paths(%o, %o) = %o`, (path, root_label, expected) => {
  expect(get_ancestor_paths(path, root_label)).toEqual(expected)
})

it.each([
  [`hello`, `hello`, true],
  [null, null, true],
  [`hello`, `world`, false],
  [null, undefined, false],
  [{}, null, false],
  [`42`, 42, false],
  [true, 1, false],
  [/test/gi, /test/gi, true],
  [/test/g, /test/i, false],
  // distinct containers are never equal, even with the same size
  [[1, 2, 3], [4, 5, 6], false],
  [{ a: 1 }, [1], false], // object vs array subtypes differ
  [new Date(`2024-01-01`), {}, false], // date vs object
  [new Date(`2024-01-15`), new Date(`2024-01-15`), true], // dates compare by timestamp
  [new Date(`2024-01-15`), new Date(`2024-01-16`), false],
  // NaN === NaN is false in JS, but change detection should treat NaN values as equal.
  [NaN, NaN, true],
  [NaN, 0, false],
  [new Date(`nope`), new Date(`nope`), true], // invalid dates stay equal to each other
  [new Date(0), new Date(1), false], // 1 ms apart: equal as strings, unequal as timestamps
  // other leaves compare by their displayed string form
  [new Error(`boom`), new Error(`boom`), true],
  [new Error(`boom`), new TypeError(`boom`), false],
  [Symbol(`s`), Symbol(`s`), true],
  [10n, 11n, false],
])(`values_equal(%o, %o) = %o`, (val_a, val_b, expected) => {
  expect(values_equal(val_a, val_b)).toBe(expected)
})

it.each([
  [`https://example.com`, true],
  [`http://localhost:3000/path`, true],
  [`https://example.com/path?q=1&b=2#hash`, true],
  [`ftp://example.com`, false],
  [`not a url`, false],
  [`example.com`, false],
  [``, false],
  [`https://`, false], // no path after protocol
  [` https://example.com `, true], // trimmed
])(`is_url(%o) = %o`, (str, expected) => {
  expect(is_url(str)).toBe(expected)
})

it.each([
  // hex colors (case-insensitive, 3/4/6/8 digit)
  [`#fff`, true],
  [`#ABCDEF`, true],
  [`#abcd`, true], // 4-digit with alpha
  [`#aabbccdd`, true], // 8-digit with alpha
  // functional colors
  [`rgb(255, 0, 0)`, true],
  [`rgba(255, 0, 0, 0.5)`, true],
  [`hsl(120, 100%, 50%)`, true],
  [`hsla(120, 100%, 50%, 0.5)`, true],
  [`oklch(0.5 0.2 120)`, true],
  [`oklab(0.5 0.1 -0.1)`, true],
  [`lch(50 30 120)`, true],
  [`lab(50 20 -30)`, true],
  [`color(display-p3 1 0 0)`, true],
  // non-colors
  [`red`, false],
  [`not a color`, false],
  [`#gg`, false],
  [`#12345`, false], // 5 digits invalid
  [`rgb`, false],
  [``, false],
  [` #fff `, true], // trimmed
  // CSS injection prevention: semicolons rejected
  [`rgb(0,0,0);position:fixed`, false],
  [`#fff;background:red`, false],
  // CSS injection prevention: url() injection blocked by [^)]* regex
  [`rgb(255,0,0) url(https://evil.com/track.png)`, false],
  [`hsl(0,0%,0%) url(data:,x)`, false],
])(`is_css_color(%o) = %o`, (str, expected) => {
  expect(is_css_color(str)).toBe(expected)
})

describe(`estimate_byte_size`, () => {
  const deep = { a: { b: { c: { d: { e: 1 } } } } }
  it.each([
    [null, undefined, 4],
    [undefined, undefined, 9],
    [true, undefined, 4],
    [false, undefined, 5],
    [42, undefined, 2],
    [3.14, undefined, 4],
    [`hello`, undefined, 7], // 5 chars + 2 for quotes
    [``, undefined, 2], // empty string + quotes
    [[], undefined, 2], // empty array brackets
    [{}, undefined, 2], // empty object braces
    [[1, 2, 3], undefined, 8], // 2 + 3*(1+1)
    [{ ab: 1 }, undefined, 9], // 2 + 2(key) + 4(quotes+colon+comma) + 1(value)
    [new Map([[`key`, `val`]]), undefined, 17], // 2 + 5(value) + 10(key allowance)
    [new Set([1, 2, 3]), undefined, 8], // same as the array
    [new Float32Array(100).subarray(9, 12), undefined, 12],
    [deep, 2, 24], // subtrees at max_depth count a flat 10: 2+5+(2+5+10)
    [deep, 5, 45],
  ])(`estimates %o (max_depth=%s) as %d bytes`, (value, max_depth, expected) => {
    expect(estimate_byte_size(value, max_depth)).toBe(expected)
  })
})

describe(`compute_diff`, () => {
  it.each([
    [`hello`, `hello`],
    [null, null],
    [NaN, NaN],
    [{ x: NaN }, { x: NaN }],
    [new Date(`2024-01-15`), new Date(`2024-01-15`)],
    [
      { a: 1, b: [2, 3], c: { d: 4 } },
      { a: 1, b: [2, 3], c: { d: 4 } },
    ],
    [new Map([[`a`, 1]]), new Map([[`a`, 1]])],
    [new Set([1, 2]), new Set([1, 2])],
    [Float32Array.of(NaN, 1), Float32Array.of(NaN, 1)],
  ])(`returns an empty map for equal values %j vs %j`, (old_val, new_val) => {
    expect(compute_diff(old_val, new_val).size).toBe(0)
  })

  const map = (entries: Record<string, number>) => new Map(Object.entries(entries))
  const added = (path: string, new_value: unknown) => ({
    status: `added`,
    path,
    new_value,
  })
  const removed = (path: string, old_value: unknown) => ({
    status: `removed`,
    path,
    old_value,
  })
  const changed = (path: string, old_value: unknown, new_value: unknown) => ({
    status: `changed`,
    path,
    old_value,
    new_value,
  })
  it.each([
    [`primitive`, 1, 2, `root`, changed(`root`, 1, 2)],
    [`default empty root`, NaN, 42, undefined, changed(``, NaN, 42)],
    [`type change`, `string`, 42, `val`, changed(`val`, `string`, 42)],
    [
      `date within a second`,
      new Date(0),
      new Date(1),
      `d`,
      changed(`d`, new Date(0), new Date(1)),
    ],
    [`added key`, { a: 1 }, { a: 1, b: 2 }, `root`, added(`root.b`, 2)],
    [`removed key`, { a: 1, b: 2 }, { a: 1 }, `root`, removed(`root.b`, 2)],
    [
      `nested change only`,
      { user: { name: `Al`, age: 30 } },
      { user: { name: `Bo`, age: 30 } },
      undefined,
      changed(`user.name`, `Al`, `Bo`),
    ],
    [`added sparse slot`, [], Array<unknown>(1), `arr`, added(`arr[0]`, undefined)],
    [`added item`, [1, 2], [1, 2, 3], `arr`, added(`arr[2]`, 3)],
    [`removed item`, [1, 2, 3], [1, 2], `arr`, removed(`arr[2]`, 3)],
    [
      `typed item`,
      Uint8Array.of(0, 1),
      Uint8Array.of(0, 2),
      `arr`,
      changed(`arr[1]`, 1, 2),
    ],
    [
      `dtype`,
      new Float32Array(1),
      new Int32Array(1),
      `arr`,
      changed(`arr`, new Float32Array(1), new Int32Array(1)),
    ],
    [
      `changed Map value`,
      map({ a: 1, b: 2 }),
      map({ a: 1, b: 99 }),
      `m`,
      changed(`m[1].value`, 2, 99),
    ],
    [`changed Map key`, map({ a: 1 }), map({ b: 1 }), `m`, changed(`m[0].key`, `a`, `b`)],
    [
      `added Map entry`,
      map({ a: 1 }),
      map({ a: 1, b: 2 }),
      `m`,
      added(`m[1]`, { key: `b`, value: 2 }),
    ],
    [`removed Set member`, new Set([1, 2]), new Set([1]), `s`, removed(`s[1]`, 2)],
  ])(`detects %s`, (_desc, old_val, new_val, root, entry) => {
    const diff = compute_diff(old_val, new_val, root)
    expect([...diff]).toStrictEqual([[entry.path, entry]])
    expect(index_diff(old_val, new_val, root)).toStrictEqual({
      diff_map: diff,
      ghost_map: build_ghost_map(diff, root),
    })
  })

  it(`handles multiple changes at different depths`, () => {
    const shared = { value: 1 }
    const untouched = {
      get value(): never {
        throw new Error(`Unchanged branches should not be traversed`)
      },
    }
    const diff = compute_diff(
      { a: 1, b: { c: 2, d: 3 }, left: shared, right: shared, untouched },
      {
        a: 99,
        b: { c: 2, d: 100, e: 5 },
        left: { value: 2 },
        right: { value: 3 },
        untouched,
      },
    )
    expect([...diff.values()].map(({ path, status }) => [path, status])).toEqual([
      [`a`, `changed`],
      [`b.d`, `changed`],
      [`b.e`, `added`],
      [`left.value`, `changed`],
      [`right.value`, `changed`],
    ])
  })

  it(`handles circular references without infinite loop`, () => {
    const obj: Record<string, unknown> = { a: 1 }
    obj.self = obj
    const diff = compute_diff(obj, { a: 2 })
    expect(diff.get(`a`)?.status).toBe(`changed`)
    expect(diff.get(`self`)?.status).toBe(`removed`)
    expect([...compute_diff(obj, { a: 1, self: { a: 2 } }).keys()]).toEqual([
      `self.a`,
      `self.self`,
    ])
    const other: Record<string, unknown> = { a: 2 }
    other.self = other
    expect([...compute_diff(obj, other).keys()]).toEqual([`a`])
  })
})
