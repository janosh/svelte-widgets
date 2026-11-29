import { audit_a11y, type A11yAuditOptions, type A11yRule } from '#lib/a11y.ts'
import { describe, expect, it, onTestFinished } from 'vite-plus/test'

const mount = (html: string) => {
  const root = document.createElement(`div`)
  root.innerHTML = html
  document.body.append(root)
  onTestFinished(() => root.remove())
  return root
}
const audit = (html: string, options: A11yAuditOptions = {}) =>
  audit_a11y(mount(html), options)
const rules_of = (html: string) => audit(html).map(({ rule }) => rule)

describe(`audit_a11y`, () => {
  it.each<[string, string, A11yRule[]]>([
    // accessible names
    [`icon-only button`, `<button><svg aria-hidden="true"></svg></button>`, [`name`]],
    [`button text`, `<button>Save</button>`, []],
    [`aria-label`, `<button aria-label="Close"></button>`, []],
    [
      `aria-labelledby`,
      `<span id="l">Close</span><button aria-labelledby="l"></button>`,
      [],
    ],
    [`title`, `<button title="Close"></button>`, []],
    [`named svg icon`, `<button><svg role="img" aria-label="Close"></svg></button>`, []],
    [`img alt in a link`, `<a href="/"><img alt="Home"></a>`, []],
    [
      `text under aria-hidden`,
      `<a href="/"><span aria-hidden="true">x</span></a>`,
      [`name`],
    ],
    [`placeholder field`, `<input placeholder="Search">`, []],
    [`unlabeled field`, `<input>`, [`name`]],
    [`label[for]`, `<label for="f">Name</label><input id="f">`, []],
    [`wrapping label`, `<label>Name <input></label>`, []],
    [`unlabeled checkbox`, `<input type="checkbox">`, [`name`]],
    // a combobox field isn't named by its content
    [`unlabeled combobox`, `<div role="combobox">text</div>`, [`name`]],
    [`unlabeled listbox`, `<ul role="listbox"><li role="option">A</li></ul>`, [`name`]],
    [`submit button`, `<input type="submit">`, []],
    [`empty value button`, `<input type="button">`, [`name`]],
    [`value button`, `<input type="button" value="Go">`, []],
    [`image input alt`, `<input type="image" alt="Search">`, []],
    [`image input without alt`, `<input type="image">`, [`name`]],
    [
      `empty heading`,
      `<h2><a href="#x" aria-hidden="true" tabindex="-1"></a></h2>`,
      [`name`],
    ],
    [`hidden subtree`, `<div hidden><button></button></div>`, []],
    [`inert subtree`, `<div inert><button></button></div>`, []],
    // images
    [`img without alt`, `<img src="x.png">`, [`img-alt`]],
    [`decorative img`, `<img src="x.png" alt="">`, []],
    [`unnamed role=img`, `<svg role="img"></svg>`, [`img-alt`]],
    [`svg title`, `<svg role="img"><title>Logo</title></svg>`, []],
    // focus hidden from assistive tech
    [
      `link in aria-hidden`,
      `<div aria-hidden="true"><a href="/">x</a></div>`,
      [`hidden-focus`],
    ],
    [`untabbable link`, `<a href="/" aria-hidden="true" tabindex="-1">x</a>`, []],
    [`disabled button`, `<div aria-hidden="true"><button disabled>x</button></div>`, []],
    // id references
    [`missing describedby`, `<button aria-describedby="nope">x</button>`, [`idref`]],
    [`missing label[for]`, `<label for="nope">x</label>`, [`idref`]],
    [
      `collapsed popup`,
      `<button aria-expanded="false" aria-controls="menu">x</button>`,
      [],
    ],
    [
      `open popup`,
      `<button aria-expanded="true" aria-controls="menu">x</button>`,
      [`idref`],
    ],
    [`duplicate id`, `<p id="a">1</p><p id="a">2</p>`, [`duplicate-id`]],
    // structure
    [
      `link in button`,
      `<button>Copy <a href="/">src</a></button>`,
      [`nested-interactive`],
    ],
    [
      `input in tab`,
      `<div role="tab">x <input aria-label="y"></div>`,
      [`nested-interactive`],
    ],
    [`untabbable child`, `<button>x <span tabindex="-1">y</span></button>`, []],
    [`invalid tabindex child`, `<button>x <span tabindex="abc">y</span></button>`, []],
    // child treeitems nest in their parent and take the roving tab stop
    [
      `nested tree`,
      `<div role="tree" aria-label="t"><div role="treeitem" tabindex="-1">A<div role="group"><div role="treeitem" tabindex="0">B</div></div></div></div>`,
      [],
    ],
    [`presentational link`, `<a href="/" role="none"></a>`, [`name`]],
    [
      `display: contents text`,
      `<button><span style="display: contents">Save</span></button>`,
      [],
    ],
    [
      `labelledby img`,
      `<img id="i" alt="Home" src="x"><a href="/" aria-labelledby="i"></a>`,
      [],
    ],
    [`empty aria-label falls through`, `<button aria-label="">Close</button>`, []],
    [`hidden label[for]`, `<label for="f" hidden>Name</label><input id="f">`, []],
    [
      `unselected tab`,
      `<div role="tab" aria-selected="false" aria-controls="p2">B</div>`,
      [],
    ],
    [
      `selected tab`,
      `<div role="tab" aria-selected="true" aria-controls="p2">B</div>`,
      [`idref`],
    ],
    [
      `hidden-focus under hidden`,
      `<div hidden><div aria-hidden="true"><a href="/">x</a></div></div>`,
      [],
    ],
    [`select`, `<select></select>`, [`name`]],
    [`textarea`, `<textarea aria-label="Notes"></textarea>`, []],
    [`summary text`, `<details><summary>More</summary></details>`, []],
    [`untitled iframe`, `<iframe></iframe>`, [`name`]],
    [
      `multi-id labelledby`,
      `<span id="a"></span><span id="b">Go</span><button aria-labelledby="a b"></button>`,
      [],
    ],
    [`positive tabindex`, `<button tabindex="2">x</button>`, [`tabindex`]],
  ])(`%s`, (_case, html, expected) => {
    expect(rules_of(html)).toEqual(expected)
  })

  it(`reports the rule, a message, a selector and the opening tag`, () => {
    const html = `<p><button>a</button><button data-x="a>b"><svg aria-hidden="true"></svg></button></p>`
    expect(audit(html)).toEqual([
      {
        rule: `name`,
        message: `button has no accessible name`,
        selector: `p > button:nth-of-type(2)`,
        html: `<button data-x="a>b">`,
      },
    ])
  })

  it(`honors ignore and rules, audits the root itself and rejects unknown rules`, () => {
    const html = `<button></button><div class="embed"><img src="x"></div>`
    expect(rules_of(html)).toEqual([`name`, `img-alt`])
    expect(audit(html, { ignore: `.embed` }).map(({ rule }) => rule)).toEqual([`name`])
    expect(audit(html, { rules: [`img-alt`] }).map(({ rule }) => rule)).toEqual([
      `img-alt`,
    ])
    const button = mount(`<button></button>`).firstElementChild
    if (!button) throw new Error(`no button`)
    expect(audit_a11y(button).map(({ rule }) => rule)).toEqual([`name`])
    // @ts-expect-error a typo'd rule must fail loudly, not silently pass
    expect(() => audit(``, { rules: [`img_alt`] })).toThrow(`unknown rules img_alt`)
  })

  it(`throws without Element.checkVisibility, as in jsdom`, () => {
    const { checkVisibility } = Element.prototype
    // @ts-expect-error removed to simulate a DOM without it
    delete Element.prototype.checkVisibility
    onTestFinished(() => {
      Element.prototype.checkVisibility = checkVisibility
    })
    expect(() => audit(`<button></button>`)).toThrow(`needs Element.checkVisibility`)
  })

  it(`checks the document's lang and title when auditing the whole document`, () => {
    const { documentElement } = document
    const [lang, title] = [documentElement.getAttribute(`lang`), document.title]
    onTestFinished(() => {
      if (lang === null) documentElement.removeAttribute(`lang`)
      else documentElement.lang = lang
      document.title = title
    })
    documentElement.removeAttribute(`lang`)
    document.title = ``
    // page.evaluate(audit_a11y, options) passes the options first
    const messages = audit_a11y({ rules: [`document`] }).map(({ message }) => message)
    expect(messages).toEqual([`<html> has no lang attribute`, `document has no <title>`])
    documentElement.lang = `en`
    document.title = `Docs`
    expect(audit_a11y({ rules: [`document`] })).toEqual([])
  })

  // Playwright serializes the function with toString and runs it in the page, so it must not
  // reach for module-level helpers or imports
  it(`runs as a standalone function`, () => {
    // oxlint-disable-next-line no-implied-eval -- rebuilds the function from its source alone
    const standalone = new Function(
      `return (${audit_a11y.toString()})`,
    )() as typeof audit_a11y
    expect(standalone(mount(`<button></button>`)).map(({ rule }) => rule)).toEqual([
      `name`,
    ])
  })
})
