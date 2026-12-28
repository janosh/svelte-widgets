import { fallback_name } from '#lib/attachments/shared.ts'
import { describe, expect, it, onTestFinished } from 'vite-plus/test'
import { create_element, next_task } from '../index.ts'

// renders html and names its button or input; setup.ts empties the body between tests
const attach = (html: string) => {
  const wrapper = create_element()
  wrapper.innerHTML = html
  const element = wrapper.querySelector<HTMLElement>(`button, input`)
  if (!element) throw new Error(`no button or input in ${html}`)
  const cleanup = fallback_name(`Copy`)(element)
  onTestFinished(cleanup)
  return { element, cleanup }
}

describe(`fallback_name`, () => {
  it.each([
    [`icon-only button`, `<button><svg aria-hidden="true"></svg></button>`, `Copy`],
    [`text button`, `<button>Save</button>`, null],
    [`named icon`, `<button><svg role="img" aria-label="Save"></svg></button>`, null],
    [`hidden text only`, `<button><span aria-hidden="true">x</span></button>`, `Copy`],
    [`titled button`, `<button title="Copy code"></button>`, null],
    [`enclosing label without an id`, `<label>Pick <input></label>`, null],
    [`label for its id`, `<label for="pick">Pick</label><input id="pick">`, null],
    [`label for another id`, `<label for="other">Pick</label><input id="pick">`, `Copy`],
    [`no label and no id`, `<label>Pick</label><input>`, `Copy`],
  ])(`%s: %s gets aria-label %s`, (_case, html, expected) => {
    expect(attach(html).element.getAttribute(`aria-label`)).toBe(expected)
  })

  it(`follows content changes and removes its label on cleanup`, async () => {
    const { element, cleanup } = attach(`<button></button>`)
    element.textContent = `Copied`
    await next_task()
    expect(element.hasAttribute(`aria-label`)).toBe(false)
    element.textContent = ``
    await next_task()
    expect(element.getAttribute(`aria-label`)).toBe(`Copy`)
    cleanup()
    expect(element.hasAttribute(`aria-label`)).toBe(false)
  })

  // a label the page writes is its own, even one equal to the fallback
  it.each([
    [`Copy`, false],
    [`Copy snippet`, false],
    [`Copy`, true],
    [`Copy snippet`, true],
  ])(
    `never takes over a foreign aria-label %j (focused in the same task: %s)`,
    async (label, focused) => {
      const { element, cleanup } = attach(`<button></button>`)
      element.setAttribute(`aria-label`, label)
      if (focused) element.dispatchEvent(new FocusEvent(`focusin`))
      await next_task()
      element.textContent = `x`
      await next_task()
      expect(element.getAttribute(`aria-label`)).toBe(label)
      cleanup()
      expect(element.getAttribute(`aria-label`)).toBe(label)
    },
  )

  it(`yields on focus to a <label> that renders later`, () => {
    const { element } = attach(`<input id="late-label">`)
    expect(element.getAttribute(`aria-label`)).toBe(`Copy`)
    const label = create_element(`label`)
    label.setAttribute(`for`, `late-label`)
    label.textContent = `Fruits`
    element.dispatchEvent(new FocusEvent(`focusin`))
    expect(element.hasAttribute(`aria-label`)).toBe(false)
  })
})
