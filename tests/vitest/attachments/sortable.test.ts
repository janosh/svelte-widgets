import {
  get_html_sort_value,
  sortable,
  type SortableOptions,
} from '#lib/attachments/index.ts'
import { is_missing, parse_numeric_val, sort_table_rows } from '#lib/table/index.ts'
import { key_text_sort_val } from '#lib/table/cells.ts'
import { describe, expect, it, onTestFinished, vi } from 'vite-plus/test'
import { create_element, press_key } from '../index'

describe(`get_html_sort_value`, () => {
  it.each<readonly [string, string, string | null]>([
    [`data-sort-value wins over text`, `<p data-sort-value="key">Text</p>`, `key`],
    [`a padded data-sort-value trimmed`, `<p data-sort-value=" 7 ">Text</p>`, `7`],
    [`an empty data-sort-value as missing`, `<p data-sort-value="">Text</p>`, null],
    [`a placeholder data-sort-value as missing`, `<p data-sort-value="n/a">5</p>`, null],
    [`textContent without data-sort-value`, `<p>Element text</p>`, `Element text`],
    [`padded textContent trimmed`, `<p>  Mars\n</p>`, `Mars`],
    [`an empty element as missing`, `<p></p>`, null],
    [`whitespace textContent as missing`, `<p>   \n\t   </p>`, null],
    ...[`n/a`, `N/A`, `NaN`, `nan`, `NAN`, `–`, `—`, ` — `].map(
      (text) => [`placeholder text ${text} as missing`, `<p>${text}</p>`, null] as const,
    ),
    [`an ASCII hyphen as a value`, `<p>-</p>`, `-`],
    [`NA as a value`, `<p>NA</p>`, `NA`],
    [`complete cell text`, `<p>Item <strong>20</strong> kg</p>`, `Item 20 kg`],
    [
      `a child key after text`,
      `<p><span>Label</span><span data-sort-value="2">Two</span></p>`,
      `2`,
    ],
    [
      `an empty child key as missing`,
      `<p><span data-sort-value=""></span><span>Label</span></p>`,
      null,
    ],
    [
      `the first nested key`,
      `<p>Parent<span>Child<em data-sort-value="grandchild">G</em></span><span data-sort-value="sibling">S</span></p>`,
      `grandchild`,
    ],
  ])(`reads %s`, (_desc, markup, expected) => {
    const host = create_element()
    host.innerHTML = markup
    const element = host.firstElementChild
    if (!(element instanceof HTMLElement)) throw new TypeError(`bad markup ${markup}`)
    expect(get_html_sort_value(element)).toBe(expected)
  })

  // DataTable tokenizes the raw HTML string, the attachment asks the DOM: both decode entities,
  // allow spaces around `=` and unquoted values, and read attributes of start tags only
  it.each([
    [`<span data-sort-value="&minus;3">x</span>`, -3],
    [`<span data-sort-value="&mdash;">7</span>`, null],
    [`<span data-sort-value="&nbsp;">7</span>`, null],
    [`<span data-sort-value = "n/a">7</span>`, null],
    [`<span data-sort-value=5>x</span>`, 5],
    [`<span DATA-SORT-VALUE="3">x</span>`, 3], // attribute names are case-insensitive
    [`<span Data-Sort-Value=" ">icon</span>`, null],
    [`<span data-sort-value>9</span>`, null], // a bare attribute is blank
    [`<i title="data-sort-value=7">5</i>`, 5], // inside another attribute's value
    [`<i data-x='data-sort-value="7"'>5</i>`, 5],
    [`<b data-sort-value="1" data-sort-value="2">x</b>`, 1], // the first of duplicates
    [`<b>x</b data-sort-value="6"><i data-sort-value="4">y</i>`, 4], // end tags have none
    [`<span/data-sort-value="4">x</span>`, 4], // `/` separates attributes
  ])(`reads %s as DataTable does: %j`, (markup, num) => {
    const cell = create_element(`td`)
    cell.innerHTML = markup
    const key = get_html_sort_value(cell)
    expect([key === null, key === null ? null : key_text_sort_val(key)]).toEqual([
      is_missing(markup),
      num,
    ])
    expect(parse_numeric_val(markup)).toBe(num)
  })
})

describe(`sortable`, () => {
  const create_table = (
    inner_html = `<thead><tr><th>Planet</th><th>Moons</th></tr></thead>
      <tbody><tr><td>Mars</td><td>2</td></tr>
      <tr><td>Earth</td><td>1</td></tr>
      <tr><td>Jupiter</td><td>95</td></tr></tbody>`,
  ) => {
    const table = document.createElement(`table`)
    table.innerHTML = inner_html
    document.body.append(table)
    return table
  }
  const click = (header: Element) =>
    header.dispatchEvent(new MouseEvent(`click`, { bubbles: true }))
  const attach_sortable = (table: HTMLTableElement, options: SortableOptions = {}) => {
    const cleanup = sortable(options)(table)
    if (cleanup) onTestFinished(cleanup)
    return cleanup
  }
  const headers_of = (table: HTMLTableElement) => [
    ...table.querySelectorAll<HTMLTableCellElement>(`thead th`),
  ]
  const column_values = (table: HTMLTableElement, col_idx = 0) =>
    [...table.querySelectorAll(`tbody tr`)].map(
      (row) => row.children[col_idx].textContent,
    )

  it(`sorts ascending then descending on repeated clicks`, () => {
    const table = create_table()
    attach_sortable(table)
    const [planet_header] = headers_of(table)

    click(planet_header)
    expect(column_values(table)).toEqual([`Earth`, `Jupiter`, `Mars`])
    click(planet_header)
    expect(column_values(table)).toEqual([`Mars`, `Jupiter`, `Earth`])

    // sort keys must refresh after cell edits between clicks
    table.rows[1].cells[0].textContent = `Venus`
    click(planet_header)
    expect(column_values(table)).toEqual([`Earth`, `Jupiter`, `Venus`])
  })

  it(`sorts from the keyboard and restores header a11y attributes`, () => {
    const table = create_table()
    const [first, second] = headers_of(table)
    first.setAttribute(`tabindex`, `-1`)
    first.setAttribute(`aria-sort`, `other`)
    const cleanup = attach_sortable(table)

    expect([first.tabIndex, second.tabIndex]).toEqual([0, 0])
    expect(press_key(first, `Enter`).defaultPrevented).toBe(true)
    expect(first.getAttribute(`aria-sort`)).toBe(`ascending`)
    expect(column_values(table)).toEqual([`Earth`, `Jupiter`, `Mars`])

    expect(press_key(first, ` `).defaultPrevented).toBe(true)
    expect(first.getAttribute(`aria-sort`)).toBe(`descending`)
    expect(column_values(table)).toEqual([`Mars`, `Jupiter`, `Earth`])

    press_key(second, `Enter`)
    expect(first.hasAttribute(`aria-sort`)).toBe(false)
    expect(second.getAttribute(`aria-sort`)).toBe(`ascending`)
    const sorted = column_values(table)

    // keys typed into and clicks on a control inside a header belong to that control
    const filter = document.createElement(`input`)
    second.append(filter)
    expect(press_key(filter, ` `).defaultPrevented).toBe(false)
    filter.click()
    expect(second.getAttribute(`aria-sort`)).toBe(`ascending`)
    // an iframe table's nodes come from another realm, where `instanceof Element` fails: a
    // class the input is not an instance of stands in for this realm's Element
    vi.stubGlobal(`Element`, HTMLCanvasElement)
    filter.click()
    vi.unstubAllGlobals()
    expect(second.getAttribute(`aria-sort`)).toBe(`ascending`)

    cleanup?.()
    expect([first.getAttribute(`tabindex`), first.getAttribute(`aria-sort`)]).toEqual([
      `-1`,
      `other`,
    ])
    expect([second.hasAttribute(`tabindex`), second.hasAttribute(`aria-sort`)]).toEqual([
      false,
      false,
    ])
    press_key(first, `Enter`)
    expect(column_values(table)).toEqual(sorted)
  })

  it(`does not set up sorting when disabled`, () => {
    const table = create_table()
    expect(attach_sortable(table, { disabled: true })).toBeUndefined()
    const [header] = headers_of(table)
    expect(header.style.cursor).toBe(``)

    click(header)
    expect(column_values(table)).toEqual([`Mars`, `Earth`, `Jupiter`]) // unsorted
    expect(header.hasAttribute(`aria-sort`)).toBe(false)
  })

  // direction is styled through aria-sort, the highlight through --sortable-sorted-bg
  it(`marks the sorted header, resetting other columns`, () => {
    const table = create_table()
    attach_sortable(table)
    const [h1, h2] = headers_of(table)
    const sorted_bg = `var(--sortable-sorted-bg, rgba(255, 255, 255, 0.1))`
    const state = (header: HTMLElement) => [
      header.getAttribute(`aria-sort`),
      header.style.backgroundColor,
    ]

    click(h1)
    expect(state(h1)).toEqual([`ascending`, sorted_bg])
    click(h1)
    expect(state(h1)).toEqual([`descending`, sorted_bg])

    click(h2)
    expect(h1.textContent).not.toContain(`↑`)
    expect(state(h1)).toEqual([null, ``]) // the highlight resets too, not just aria-sort
    expect(h1.style.cursor).toBe(`pointer`) // reset must not strip the pointer cursor
    expect(state(h2)).toEqual([`ascending`, sorted_bg])
  })

  it(`handles an empty table body and a custom header_selector`, () => {
    const table = create_table(
      `<thead><tr><th class="sortable">A</th><th>B</th></tr></thead>`,
    )
    attach_sortable(table, { header_selector: `th.sortable` })
    const [sortable_header, other_header] = headers_of(table)

    expect([sortable_header.style.cursor, other_header.style.cursor]).toEqual([
      `pointer`,
      ``,
    ])
    click(sortable_header)
    expect(sortable_header.textContent).toBe(`A ↑`)
    expect(sortable_header.getAttribute(`aria-sort`)).toBe(`ascending`)
  })

  it(`appends custom arrows`, () => {
    const table = create_table()
    attach_sortable(table, { arrows: { asc: `▲`, desc: `▼` } })
    const [header] = headers_of(table)
    click(header)
    expect(header.textContent).toBe(`Planet ▲`)
    click(header)
    expect(header.textContent).toBe(`Planet ▼`)
  })

  const one_column = (...cells: string[]) =>
    `<thead><tr><th>Col</th></tr></thead><tbody>${cells.map((val) => `<tr><td>${val}</td></tr>`).join(``)}</tbody>`
  // the placeholder row has no cell at index 1
  const ragged =
    `<thead><tr><th>Name</th><th>Score</th></tr></thead><tbody>` +
    `<tr><td colspan="2">No data</td></tr>` +
    `<tr><td>Alice</td><td>3</td></tr>` +
    `<tr><td>Bob</td><td>1</td></tr></tbody>`
  const header_colspan =
    `<thead><tr><th colspan="2">Name</th><th>Age</th></tr></thead><tbody>` +
    `<tr><td>Grace</td><td>Hopper</td><td>85</td></tr>` +
    `<tr><td>Alan</td><td>Turing</td><td>41</td></tr>` +
    `<tr><td>Ada</td><td>Lovelace</td><td>36</td></tr></tbody>`
  // Name spans both header rows, so Max sits in the third column
  const header_rowspan =
    `<thead><tr><th rowspan="2">Name</th><th colspan="2">Score</th></tr>` +
    `<tr><th>Min</th><th>Max</th></tr></thead><tbody>` +
    `<tr><td>Ann</td><td>1</td><td>9</td></tr>` +
    `<tr><td>Bob</td><td>2</td><td>5</td></tr>` +
    `<tr><td>Cy</td><td>3</td><td>7</td></tr></tbody>`
  // sorts by the last header's column, then reads the first column
  it.each<[string, string, string[], SortableOptions?]>([
    [`whitespace-only cells as empty`, one_column(`   `, `5`, `1`), [`1`, `5`, ``]],
    [
      `natural text order`,
      one_column(`item10`, `item2`, `item1`),
      [`item1`, `item2`, `item10`],
    ],
    [
      `mixed numeric and text`,
      one_column(`foo`, `10`, `bar`, `2`),
      [`2`, `10`, `bar`, `foo`],
    ],
    [
      `numbers as DataTable reads them (units, uncertainty, Unicode minus, inf; no hex)`,
      one_column(`0x10`, `inf`, `1.5 eV`, `2.890(8)`, `−3`, `1.25 eV`),
      [`−3`, `1.25 eV`, `1.5 eV`, `2.890(8)`, `inf`, `0x10`],
    ],
    [
      `ISO date-times by instant, not text`,
      one_column(`2024-01-02T09:00Z`, `2024-01-02T10:00+02:00`),
      [`2024-01-02T10:00+02:00`, `2024-01-02T09:00Z`],
    ],
    [`missing cells last`, ragged, [`Bob`, `Alice`, `No data`]],
    [
      `the matched header's own column`,
      ragged,
      [`Bob`, `Alice`, `No data`],
      { header_selector: `thead th:last-child` },
    ],
    [`past a header colspan`, header_colspan, [`Ada`, `Alan`, `Grace`]],
    [`past a header rowspan`, header_rowspan, [`Bob`, `Cy`, `Ann`]],
    [
      `past a header rowspan="0" (spanning the rest of its section)`,
      header_rowspan.replace(`rowspan="2"`, `rowspan="0"`),
      [`Bob`, `Cy`, `Ann`],
    ],
  ])(`sorts %s`, (_desc, html, expected, options) => {
    const table = create_table(html)
    attach_sortable(table, options)
    const headers = headers_of(table)
    click(headers[headers.length - 1])
    expect(column_values(table).map((val) => val?.trim())).toEqual(expected)
  })

  it(`keeps text below numbers and missing cells last in both directions, as DataTable`, () => {
    const scores = [
      [`a`, `n/a`],
      [`b`, `5`],
      [`c`, `—`],
      [`d`, `NaN`],
      [`e`, `1`],
      [`f`, `<span data-sort-value="n/a">9</span>`],
      [`g`, `<span data-sort-value=" ">8</span>`],
      [`h`, `timeout`],
      [`i`, `  `],
    ]
    const table = create_table(
      `<thead><tr><th>Name</th><th>Score</th></tr></thead><tbody>${scores
        .map(([name, score]) => `<tr><td>${name}</td><td>${score}</td></tr>`)
        .join(``)}</tbody>`,
    )
    attach_sortable(table)
    const score_header = headers_of(table)[1]
    const rows = scores.map(([name, score]) => ({ name, score }))
    for (const [dir, expected] of [
      [`asc`, [`e`, `b`, `h`, `a`, `c`, `d`, `f`, `g`, `i`]],
      [`desc`, [`b`, `e`, `h`, `a`, `c`, `d`, `f`, `g`, `i`]],
    ] as const) {
      click(score_header)
      expect(column_values(table)).toEqual(expected)
      const table_order = sort_table_rows(rows, [{ column: `score`, dir }])
      expect(table_order.map(({ name }) => name)).toEqual(expected)
    }
  })

  // a same-origin iframe's rows are another realm's HTMLTableRowElement: stubbing this
  // realm's class makes every row foreign, as they are to an iframe-unaware instanceof
  it(`sorts rows that aren't this realm's HTMLTableRowElement by their own column`, () => {
    vi.stubGlobal(
      `HTMLTableRowElement`,
      class ForeignRow {
        readonly foreign = true
      },
    )
    onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    const table = create_table(header_rowspan)
    attach_sortable(table)
    click(headers_of(table).at(-1) as HTMLTableCellElement)
    expect(column_values(table)).toEqual([`Bob`, `Cy`, `Ann`])
  })

  it(`does not re-parent rows of nested tables when sorting`, () => {
    const table = create_table(
      `<thead><tr><th>Name</th><th>Data</th></tr></thead><tbody>` +
        `<tr><td>Beta</td><td><table><tbody><tr><td>nested</td></tr></tbody></table></td></tr>` +
        `<tr><td>Alpha</td><td>plain</td></tr></tbody>`,
    )
    attach_sortable(table)
    click(headers_of(table)[0])

    expect(table.querySelectorAll(`tbody table tr`)).toHaveLength(1)
    const outer_rows = table.querySelectorAll(`:scope > tbody > tr`)
    expect([...outer_rows].map((row) => row.firstElementChild?.textContent)).toEqual([
      `Alpha`,
      `Beta`,
    ])
  })

  it(`preserves header child markup across sort clicks and cleanup`, () => {
    const table = create_table()
    const headers = headers_of(table)
    const [header] = headers
    const original_html = `<span class="icon sort-arrow">▲</span> Planet`
    header.innerHTML = original_html
    const icon = header.querySelector(`.icon`)
    header.style.color = `blue`

    const cleanup = attach_sortable(table)
    expect(headers.map(({ style }) => style.cursor)).toEqual([`pointer`, `pointer`])
    click(header)
    expect(header.querySelector(`span.icon`)).toBe(icon)
    expect(header.querySelector(`span.sort-arrow:not(.icon)`)?.textContent).toContain(`↑`)

    // repeated clicks replace only the attachment's arrow, not the consumer's icon
    click(header)
    expect(header.querySelectorAll(`span.sort-arrow`)).toHaveLength(2)
    expect(header.querySelector(`span.sort-arrow:not(.icon)`)?.textContent).toContain(`↓`)

    cleanup?.()
    expect(header.innerHTML).toBe(original_html)
    expect(header.style.color).toBe(`blue`)
    expect(headers.map(({ style }) => style.cursor)).toEqual([``, ``])
    expect(headers.map(({ className }) => className)).toEqual([``, ``])
  })
})
