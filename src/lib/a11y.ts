// Dependency-free accessibility audit of rendered DOM. It covers the failures component
// libraries ship most: unnamed controls, headings and images, focusable content hidden from
// assistive tech, broken ARIA id references, duplicate ids, nested interactive controls and
// positive tabindex. Not covered: color contrast, ARIA role and attribute validity, names from
// CSS generated content, and the rarer corners of accessible-name computation.
//
// audit_a11y is one self-contained function (no imports or module-level helpers), so Playwright
// can serialize it into the page. Coverage instrumentation that rewrites its body breaks that.
//   expect(await page.evaluate(audit_a11y)).toEqual([])
//   expect(await page.locator(`main`).evaluate(audit_a11y)).toEqual([])
//   expect(audit_a11y(container, { rules: [`name`] })).toEqual([])
// Needs Element.checkVisibility: browsers and happy-dom have it, jsdom doesn't.

export type A11yRule =
  | `name`
  | `img-alt`
  | `hidden-focus`
  | `idref`
  | `duplicate-id`
  | `nested-interactive`
  | `tabindex`
  | `document`

export interface A11yIssue {
  rule: A11yRule
  message: string
  // CSS path from the audited root (an id where one is unique) and the element's opening tag
  selector: string
  html: string
}

export interface A11yAuditOptions {
  // elements to skip along with their subtrees, e.g. third-party embeds
  ignore?: string
  // run only these rules
  rules?: A11yRule[]
}

// `root` defaults to the document, where the `document` rule (lang, title) also runs. Called as
// page.evaluate(audit_a11y, options) the options arrive first, hence the either-or. `void` lets
// Playwright pass no argument: page.evaluate(audit_a11y), locator.evaluate(audit_a11y).
/* oxlint-disable typescript/no-invalid-void-type */
export const audit_a11y = (
  root_or_options?: ParentNode | A11yAuditOptions | void,
  options?: A11yAuditOptions | void,
): A11yIssue[] => {
  /* oxlint-enable typescript/no-invalid-void-type */
  const root = root_or_options instanceof Node ? root_or_options : document
  const { ignore, rules } =
    (root_or_options instanceof Node ? options : root_or_options) || {}
  if (!(`checkVisibility` in Element.prototype))
    throw new Error(
      `audit_a11y needs Element.checkVisibility (browsers, happy-dom; not jsdom)`,
    )
  const known_rules: Record<A11yRule, true> = {
    name: true,
    'img-alt': true,
    'hidden-focus': true,
    idref: true,
    'duplicate-id': true,
    'nested-interactive': true,
    tabindex: true,
    document: true,
  }
  const unknown = rules?.filter((rule) => !Object.hasOwn(known_rules, rule)) ?? []
  if (unknown.length > 0)
    throw new Error(`audit_a11y: unknown rules ${unknown.join(`, `)}`)

  const issues: A11yIssue[] = []
  const selector_of = (element: Element) => {
    const parts: string[] = []
    for (
      let node: Element | null = element;
      node && node !== root;
      node = node.parentElement
    ) {
      if (node.id && root.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(node.id)}`)
        break
      }
      const { localName } = node
      const same_tag = [...(node.parentElement?.children ?? [])].filter(
        (sibling) => sibling.localName === localName,
      )
      const nth = same_tag.length > 1 ? `:nth-of-type(${same_tag.indexOf(node) + 1})` : ``
      parts.unshift(`${localName}${nth}`)
    }
    return parts.join(` > `)
  }
  const report = (rule: A11yRule, element: Element, message: string) => {
    if (rules && !rules.includes(rule)) return
    const shallow = element.cloneNode(false)
    const html =
      shallow instanceof Element ? shallow.outerHTML.replace(/<\/[^<]*>$/u, ``) : ``
    const tag = html.length > 200 ? `${html.slice(0, 199)}…` : html
    issues.push({ rule, message, selector: selector_of(element), html: tag })
  }

  // display: contents boxes aren't visible themselves, but their content renders (Svelte wraps
  // components given --css-props in one)
  const rendered = (element: Element) =>
    element.checkVisibility({ visibilityProperty: true }) ||
    getComputedStyle(element).display === `contents`
  // `hidden` removes a subtree through display: none, checked directly where no UA stylesheet
  // applies (happy-dom); inert removes it from focus and the accessibility tree
  const REMOVED = `[inert], [hidden]:not([hidden="until-found"])`
  const hidden = (element: Element) =>
    element.closest(`[aria-hidden="true"], ${REMOVED}`) !== null || !rendered(element)
  const tab_index = (element: Element) => {
    // parsed as browsers do: `2px` is 2, `` and `abc` are no tabindex
    // oxlint-disable-next-line unicorn/prefer-number-coercion
    const index = Number.parseInt(element.getAttribute(`tabindex`) ?? ``, 10)
    return Number.isNaN(index) ? null : index
  }
  const NATIVE_CONTROLS = `button, a[href], input:not([type="hidden"]), select, textarea, details > summary:first-of-type, iframe`
  const FOCUSABLE = `${NATIVE_CONTROLS}, [contenteditable]:not([contenteditable="false"])`
  // focusable by Tab: natively or via tabindex >= 0, and not disabled
  const tabbable = (element: Element) => {
    const index = tab_index(element)
    if ((index !== null && index < 0) || element.matches(`:disabled`)) return false
    return index !== null || element.matches(FOCUSABLE)
  }
  // browsers ignore none/presentation on a focusable element and keep its native role
  const role_of = (element: Element) => {
    const role = element.getAttribute(`role`)?.trim().split(/\s+/u)[0] ?? ``
    const presentational = role === `none` || role === `presentation`
    return presentational && tabbable(element) ? `` : role
  }

  // roles whose content names them, and those whose children are presentational, so a
  // focusable descendant is unreachable
  const CONTENT_NAMED_ROLES = new Set([
    `button`,
    `checkbox`,
    `link`,
    `menuitem`,
    `menuitemcheckbox`,
    `menuitemradio`,
    `option`,
    `radio`,
    `switch`,
    `tab`,
    `treeitem`,
  ])
  const ATOMIC_ROLES = new Set([
    `button`,
    `checkbox`,
    `menuitemcheckbox`,
    `menuitemradio`,
    `option`,
    `radio`,
    `slider`,
    `switch`,
    `tab`,
  ])
  const FIELD_ROLES = new Set([
    `combobox`,
    `listbox`,
    `searchbox`,
    `slider`,
    `spinbutton`,
    `textbox`,
  ])
  const HEADING = /^h[1-6]$/u
  const is_control = (element: Element, role: string) =>
    CONTENT_NAMED_ROLES.has(role) ||
    FIELD_ROLES.has(role) ||
    (!role && element.matches(NATIVE_CONTROLS))
  const named_by_content = (element: Element, role: string) =>
    role
      ? CONTENT_NAMED_ROLES.has(role) || HEADING.test(element.localName)
      : element.matches(`button, a[href], summary, h1, h2, h3, h4, h5, h6`)

  // The text a screen reader reads from a subtree (enough to tell empty from not). Nodes an
  // aria-labelledby or <label> references name the element even when hidden themselves.
  const SILENT = new Set([`script`, `style`, `template`, `noscript`])
  const spoken = (node: Node, include_hidden = false): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ``
    if (!(node instanceof Element) || SILENT.has(node.localName)) return ``
    if (
      !include_hidden &&
      (node.getAttribute(`aria-hidden`) === `true` || !rendered(node))
    )
      return ``
    const label = node.getAttribute(`aria-label`)?.trim()
    if (label) return label
    if (node.localName === `img`) return node.getAttribute(`alt`) ?? ``
    if (node.localName === `svg`)
      return node.querySelector(`:scope > title`)?.textContent ?? ``
    return [...node.childNodes].map((child) => spoken(child, include_hidden)).join(` `)
  }

  // querySelectorAll stays out of shadow roots, so every audited element resolves ids and
  // labels in the root's own tree
  const root_node = root.getRootNode()
  const scope = root_node instanceof ShadowRoot ? root_node : document
  // element.labels walks the whole document per call, so collect them once
  const labels_by_control = new Map<Element, HTMLLabelElement[]>()
  for (const label of scope.querySelectorAll(`label`)) {
    const { control } = label
    if (control)
      labels_by_control.set(control, [...(labels_by_control.get(control) ?? []), label])
  }
  const accessible_name = (element: Element, role: string): string => {
    const labelledby = element.getAttribute(`aria-labelledby`)?.trim().split(/\s+/u) ?? []
    // oxlint-disable-next-line unicorn/prefer-query-selector -- ids needn't be valid CSS
    const refs = labelledby.map((id) => scope.getElementById(id))
    const sources = [
      () => refs.map((ref) => (ref ? spoken(ref, true) : ``)).join(` `),
      () => element.getAttribute(`aria-label`) ?? ``,
      () =>
        (labels_by_control.get(element) ?? [])
          .map((label) => spoken(label, true))
          .join(` `),
      () => {
        if (!(element instanceof HTMLInputElement)) return ``
        const value = element.value.trim()
        // submit and reset buttons fall back to the browser's own label
        if ([`submit`, `reset`].includes(element.type)) return value || element.type
        if (element.type === `button`) return value
        return element.type === `image` ? (element.getAttribute(`alt`) ?? ``) : ``
      },
      () => (named_by_content(element, role) ? spoken(element) : ``),
      () => element.getAttribute(`title`) ?? ``,
      () => element.getAttribute(`placeholder`) ?? ``,
    ]
    for (const source of sources) {
      const name = source().trim()
      if (name) return name
    }
    return ``
  }

  const IDREF_ATTRIBUTES = [
    `aria-activedescendant`,
    `aria-controls`,
    `aria-describedby`,
    `aria-details`,
    `aria-errormessage`,
    `aria-flowto`,
    `aria-labelledby`,
    `aria-owns`,
  ]
  const elements = [
    ...(root instanceof Element ? [root] : []),
    ...root.querySelectorAll(`*`),
  ].filter((element) => !(ignore && element.closest(ignore)))
  const seen_ids = new Set<string>()

  for (const element of elements) {
    const { id } = element
    if (seen_ids.has(id)) report(`duplicate-id`, element, `id "${id}" is already used`)
    else if (id) seen_ids.add(id)

    const index = tab_index(element)
    if (index !== null && index > 0)
      report(`tabindex`, element, `tabindex="${index}" reorders the tab sequence`)

    if (element.closest(REMOVED)) continue
    if (element.closest(`[aria-hidden="true"]`)) {
      if (tabbable(element) && rendered(element))
        report(`hidden-focus`, element, `focusable element inside aria-hidden`)
      continue
    }
    if (!rendered(element)) continue

    // a collapsed control or an unselected tab may point at a popup or panel that only
    // renders once shown
    const inactive =
      element.getAttribute(`aria-expanded`) === `false` ||
      element.getAttribute(`aria-selected`) === `false`
    const attributes = IDREF_ATTRIBUTES.filter(
      (attribute) => attribute !== `aria-controls` || !inactive,
    )
    if (element.localName === `label`) attributes.push(`for`)
    for (const attribute of attributes) {
      for (const ref of element.getAttribute(attribute)?.trim().split(/\s+/u) ?? []) {
        // oxlint-disable-next-line unicorn/prefer-query-selector -- ids needn't be valid CSS
        if (ref && !scope.getElementById(ref))
          report(`idref`, element, `${attribute} references missing id "${ref}"`)
      }
    }

    const role = role_of(element)
    if (is_control(element, role)) {
      if (!accessible_name(element, role))
        report(`name`, element, `${role || element.localName} has no accessible name`)
      const atomic = ATOMIC_ROLES.has(role) || (!role && element.localName === `button`)
      const nested = atomic
        ? [...element.querySelectorAll(`*`)].find(
            (child) => tabbable(child) && !hidden(child),
          )
        : undefined
      if (nested)
        report(
          `nested-interactive`,
          element,
          `contains focusable <${nested.localName}>, which assistive tech can't reach`,
        )
    } else if (HEADING.test(element.localName) && !accessible_name(element, role)) {
      report(`name`, element, `${element.localName} has no text`)
    }

    const unlabelled_img =
      element.localName === `img` && !role && !element.hasAttribute(`alt`)
    if (role === `img` || unlabelled_img) {
      const name =
        accessible_name(element, role) ||
        element.querySelector(`:scope > title`)?.textContent?.trim()
      if (!name)
        report(`img-alt`, element, `${role ? `role="img"` : `img`} has no alt text`)
    }
  }

  if (root === document) {
    const html = document.documentElement
    if (!html.getAttribute(`lang`)?.trim())
      report(`document`, html, `<html> has no lang attribute`)
    if (!document.title.trim()) report(`document`, html, `document has no <title>`)
  }
  return issues
}
