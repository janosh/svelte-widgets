import { vi } from 'vite-plus/test'

// happy-dom parses `dialog:modal` but never matches it, so report a <dialog> (a new one by
// default) as modal to document.querySelector and Element.closest
export const stub_modal_dialog = (dialog = document.createElement(`dialog`)) => {
  if (!dialog.isConnected) document.body.append(dialog)
  vi.spyOn(document, `querySelector`).mockImplementation((selector: string) =>
    selector === `dialog:modal` ? dialog : document.querySelectorAll(selector).item(0),
  )
  const { closest } = Element.prototype
  vi.spyOn(Element.prototype, `closest`).mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    if (selector !== `dialog:modal`) return closest.call(this, selector)
    return dialog.contains(this) ? dialog : null
  })
  return dialog
}
