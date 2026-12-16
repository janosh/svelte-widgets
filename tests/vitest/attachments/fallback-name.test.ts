import { fallback_name } from '#lib/attachments/shared.ts'
import { describe, expect, it, onTestFinished } from 'vite-plus/test'
import { next_task } from '../index'

const attach = (html = ``) => {
  const button = document.createElement(`button`)
  button.innerHTML = html
  document.body.append(button)
  const cleanup = fallback_name(`Copy`)(button)
  onTestFinished(() => {
    cleanup()
    button.remove()
  })
  return { button, cleanup }
}

describe(`fallback_name`, () => {
  it.each([
    [`icon-only`, `<svg aria-hidden="true"></svg>`, `Copy`],
    [`text`, `Save`, null],
    [`named icon`, `<svg role="img" aria-label="Save"></svg>`, null],
    [`hidden text only`, `<span aria-hidden="true">x</span>`, `Copy`],
  ])(`names %s content with %s`, (_case, html, expected) => {
    expect(attach(html).button.getAttribute(`aria-label`)).toBe(expected)
  })

  it.each([
    [`enclosing label without an id`, `<label>Pick <input></label>`, null],
    [`label for its id`, `<label for="pick">Pick</label><input id="pick">`, null],
    [`label for another id`, `<label for="other">Pick</label><input id="pick">`, `Copy`],
    [`no label and no id`, `<label>Pick</label><input>`, `Copy`],
  ])(`names an input with %s`, (_case, html, expected) => {
    const wrapper = document.createElement(`div`)
    wrapper.innerHTML = html
    document.body.append(wrapper)
    const input = wrapper.querySelector(`input`)
    if (!input) throw new Error(`no input in ${html}`)
    const cleanup = fallback_name(`Copy`)(input)
    onTestFinished(() => {
      cleanup()
      wrapper.remove()
    })
    expect(input.getAttribute(`aria-label`)).toBe(expected)
  })

  it(`follows content changes and removes its label on cleanup`, async () => {
    const { button, cleanup } = attach()
    button.textContent = `Copied`
    await next_task()
    expect(button.hasAttribute(`aria-label`)).toBe(false)
    button.textContent = ``
    await next_task()
    expect(button.getAttribute(`aria-label`)).toBe(`Copy`)
    cleanup()
    expect(button.hasAttribute(`aria-label`)).toBe(false)
  })

  // a label the page writes is its own, even one equal to the fallback
  it.each([`Copy`, `Copy snippet`])(
    `never takes over a foreign aria-label %j`,
    async (label) => {
      const { button, cleanup } = attach()
      button.setAttribute(`aria-label`, label)
      await next_task()
      button.textContent = `x`
      await next_task()
      expect(button.getAttribute(`aria-label`)).toBe(label)
      cleanup()
      expect(button.getAttribute(`aria-label`)).toBe(label)
    },
  )

  it(`yields to a title and to a <label> that renders later, on focus`, () => {
    const titled = document.createElement(`button`)
    titled.title = `Copy code`
    document.body.append(titled)
    onTestFinished(() => titled.remove())
    fallback_name(`Copy`)(titled)
    expect(titled.hasAttribute(`aria-label`)).toBe(false)

    const input = document.createElement(`input`)
    input.id = `late-label`
    document.body.append(input)
    const cleanup = fallback_name(`Pick fruits`)(input)
    onTestFinished(() => {
      cleanup()
      input.remove()
    })
    expect(input.getAttribute(`aria-label`)).toBe(`Pick fruits`)
    const label = document.createElement(`label`)
    label.htmlFor = `late-label`
    label.textContent = `Fruits`
    document.body.append(label)
    onTestFinished(() => label.remove())
    input.dispatchEvent(new FocusEvent(`focusin`))
    expect(input.hasAttribute(`aria-label`)).toBe(false)
  })
})
