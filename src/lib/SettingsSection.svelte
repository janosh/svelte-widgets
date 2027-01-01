<script lang="ts">
  import { tick, type Snippet } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'
  import { deep_active_element, is_active_element } from './attachments/shared.ts'
  import Icon from './Icon.svelte'
  import { Reset } from './icons.ts'
  import {
    merge_defaults,
    SETTINGS_SECTION_LABELS,
    type SettingsSectionLabels,
  } from './labels.ts'
  import { observe_subtree } from './utils.ts'

  let {
    title,
    labels,
    changed_keys = [],
    children,
    layout = `flow`,
    on_reset,
    on_reset_key,
    ...rest
  }: HTMLAttributes<HTMLElementTagNameMap[`section`]> & {
    title: string
    // the Reset strings; the interpolating ones receive `title` verbatim
    labels?: Partial<SettingsSectionLabels>
    // The caller owns values, defaults, and equality; only changed keys belong here.
    changed_keys?: readonly string[]
    children: Snippet
    // `grid` aligns every direct label/.setting row on one [label][value][wide control]
    // rhythm instead of wherever each label's text ends (a fieldset's legend takes the label
    // track) and packs runs of lone-checkbox rows into columns; `flow` leaves layout to the caller.
    layout?: `flow` | `grid`
    // Omit to reset every changed key through `on_reset_key`. Pass one only when reset has to
    // do more than restore values (clearing validation state, say).
    on_reset?: () => void
    // Keyed rows get reset buttons except for lone checkboxes. Section reset covers both.
    on_reset_key?: (key: string) => void
  } = $props()

  const msg = $derived(merge_defaults(SETTINGS_SECTION_LABELS, labels))

  // per-instance id so aria-labelledby stays valid with multiple sections on a page
  const section_id = $props.id()
  const title_id = `settings-section-title-${section_id}`
  const show_reset = $derived(
    changed_keys.length > 0 && Boolean(on_reset || on_reset_key),
  )

  const reset_key = (key: string): void => {
    if (changed_keys.includes(key)) on_reset_key?.(key)
  }

  // Reset buttons may sit inside a <summary> or <label>, neither of which should react to them.
  const swallow_click = (action: () => void) => (event: MouseEvent) => {
    event.stopPropagation()
    event.preventDefault()
    action()
  }

  let section_element = $state<HTMLElement>()
  const handle_reset = swallow_click(async () => {
    const focused = deep_active_element()
    if (on_reset) on_reset()
    // snapshot: each reset_key shrinks changed_keys as the caller writes the value back
    else for (const key of changed_keys.slice()) reset_key(key)
    await tick()
    if (focused && !focused.isConnected && section_element) {
      const control = section_element.querySelector<HTMLElement>(
        `:is(input, select, textarea, button):not(:disabled), [tabindex="0"]`,
      )
      if (!control) section_element.tabIndex = -1
      ;(control ?? section_element).focus()
    }
  })

  const RESET_SELECTOR = `:scope > .setting-reset-button`
  // A fieldset inside a row is a group of controls with a name of its own (and, in a
  // ColorInput, validation text), unlike a fieldset that is the row, whose legend labels it
  const NON_LABEL_SELECTOR = `input, select, textarea, button, fieldset`

  // A <label> only names its first control, so a slider paired with a number input goes
  // unnamed. Recording the generated label lets a later pass rename or revoke it registry-free,
  // even on rows Svelte already detached.
  const AUTO_LABEL_ATTR = `data-auto-label`

  const release_auto_label = (control: Element): void => {
    if (control.getAttribute(`aria-label`) === control.getAttribute(AUTO_LABEL_ATTR)) {
      control.removeAttribute(`aria-label`)
    }
    control.removeAttribute(AUTO_LABEL_ATTR)
  }

  const enhance_rows = (section: HTMLElement): (() => void) => {
    const enhanced_rows = new Set<HTMLElement>()
    const owned_controls = (row: HTMLElement, selector: string): HTMLElement[] =>
      [...row.querySelectorAll<HTMLElement>(selector)].filter((control) => {
        const owner = control.closest(`[data-key], .settings-section`)
        // A removed data-key or detached row still owns its controls; nested rows do not.
        return owner === row || !row.contains(owner)
      })

    const remove_reset_button = (row: HTMLElement): void => {
      const button = row.querySelector(RESET_SELECTOR)
      // Resetting removes this button, so a keyboard user who just pressed it would land on
      // <body>. Hand focus to the row's own control instead.
      const had_focus = button !== null && is_active_element(button)
      button?.remove()
      if (!had_focus) return
      const [control] = owned_controls(row, `input, select, textarea, button`)
      if (control) control.focus()
      else if (row.tabIndex >= 0) row.focus()
    }

    const cleanup_enhancement = (row: HTMLElement): void => {
      remove_reset_button(row)
      delete row.dataset.resettable
      for (const control of owned_controls(row, `[${AUTO_LABEL_ATTR}]`)) {
        release_auto_label(control)
      }
    }

    // The row's text minus its controls, unless `data-label` names it. Walking text nodes and
    // rejecting those subtrees avoids cloning every row per refresh.
    const label_text = (row: HTMLElement): string => {
      let text = row.dataset.label
      if (text === undefined) {
        text = ``
        const walker = document.createTreeWalker(
          row,
          NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
          (node) => {
            if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT
            return node.matches(NON_LABEL_SELECTOR)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_SKIP
          },
        )
        while (walker.nextNode()) text += walker.currentNode.nodeValue
      }
      return text.replaceAll(/\s+/gu, ` `).trim()
    }

    const sync_labeled_controls = (controls: HTMLElement[], label: string): void => {
      for (const control of controls) {
        if (control instanceof HTMLButtonElement) continue
        const marker = control.getAttribute(AUTO_LABEL_ATTR)
        // Preserve author-set names that differ from the recorded generated label.
        if (control.getAttribute(`aria-label`) !== marker) {
          control.removeAttribute(AUTO_LABEL_ATTR)
          continue
        }
        if (marker === null && control.hasAttribute(`aria-labelledby`)) continue
        if (!label) release_auto_label(control)
        else if (marker !== label) {
          control.setAttribute(`aria-label`, label)
          control.setAttribute(AUTO_LABEL_ATTR, label)
        }
      }
    }

    const enhance_row = (row: HTMLElement): void => {
      const key = row.dataset.key
      if (!key) return
      enhanced_rows.add(row)
      const label = label_text(row)
      const controls = owned_controls(
        row,
        `input, select, textarea, button:not(.setting-reset-button)`,
      )
      sync_labeled_controls(controls, row instanceof HTMLLabelElement ? label : ``)

      // Reserve the gutter before the value changes, including during keyboard edits.
      // One click already undoes a checkbox. A checkbox paired with a swatch or
      // another control still needs a way to restore the whole row.
      const lone_checkbox =
        controls.length === 1 && controls[0]?.matches(`input[type="checkbox"]`)
      const resettable = Boolean(on_reset_key) && !lone_checkbox
      // An attribute, since a row whose own `class` changes overwrites classes added here
      row.toggleAttribute(`data-resettable`, resettable)
      if (!resettable || !changed_keys.includes(key)) remove_reset_button(row)
      else {
        let reset_button = row.querySelector<HTMLButtonElement>(RESET_SELECTOR)
        if (!reset_button) {
          reset_button = document.createElement(`button`)
          reset_button.type = `button`
          reset_button.className = `setting-reset-button`
          reset_button.innerHTML = `<svg viewBox="${Reset.viewBox}" width="1em" height="1em" fill="currentColor" aria-hidden="true"><path d="${Reset.d}" /></svg>`
          // Resolve the key at click time so a row that changes data-key needs no rewiring
          reset_button.addEventListener(
            `click`,
            swallow_click(() => {
              if (row.dataset.key) reset_key(row.dataset.key)
            }),
          )
          row.append(reset_button)
        }
        reset_button.title = msg.reset_key(label || key.replaceAll(/[_-]+/gu, ` `))
        reset_button.setAttribute(`aria-label`, reset_button.title)
      }
    }

    const refresh = (): void => {
      for (const row of section.querySelectorAll<HTMLElement>(`[data-key]`)) {
        if (row.closest(`.settings-section`) === section) enhance_row(row)
      }
      for (const row of enhanced_rows) {
        if (
          !row.isConnected ||
          row.closest(`.settings-section`) !== section ||
          !row.dataset.key
        ) {
          cleanup_enhancement(row)
          enhanced_rows.delete(row)
        }
      }
    }

    const stop_observing = observe_subtree(
      section,
      [`data-key`, `data-label`, `type`],
      refresh,
      true,
    )
    // `refresh` reads `changed_keys`, so this re-enhances on change; from the attachment body
    // it would tear everything off first.
    $effect(refresh)

    return () => {
      stop_observing()
      for (const row of enhanced_rows) cleanup_enhancement(row)
    }
  }
</script>

<div class="settings-section-heading">
  <h4 id={title_id} data-heading-anchor="false">{title}</h4>
  {#if show_reset}
    <button
      type="button"
      class="reset-button"
      onclick={handle_reset}
      title={msg.reset_section(title)}
      aria-label={msg.reset_section(title)}>
      <Icon icon={Reset} style="width: 0.9em; height: 0.9em" />
      {msg.reset}
    </button>
  {/if}
</div>
<section
  bind:this={section_element}
  {...rest}
  class={[`settings-section`, rest.class, layout]}
  aria-labelledby={title_id}
  {@attach enhance_rows}>
  {@render children()}
</section>

<style>
  /* flex row, not absolute actions, so a long title is squeezed instead of running under them */
  .settings-section-heading {
    display: flex;
    align-items: center;
    gap: 3pt;
  }
  h4 {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .reset-button {
    padding: var(--reset-btn-padding, 1pt 4pt);
    font-size: 0.65em;
    border-radius: var(--reset-btn-radius, var(--border-radius, 3pt));
    background: var(--btn-bg, rgba(0, 0, 0, 0.1));
    color: inherit;
    border: 1px solid var(--border-color, #d1d5db);
    cursor: pointer;
    box-shadow: none;
    display: flex;
    flex: none;
    align-items: center;
    gap: 2pt;
    margin-inline-start: auto;
    transition: all 0.15s ease;
    &:hover {
      background: var(--btn-bg-hover, rgba(0, 0, 0, 0.2));
      color: var(--text-color, #374151);
      opacity: 1;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
    }
  }
  section :global([data-key][data-resettable]) {
    position: relative;
    box-sizing: border-box;
    padding-inline-end: 1.6em;
  }
  /* A compact toggle with a swatch can occupy a wide grid cell. Keep its reset
     next to the content and let the label shrink in a narrow cell. */
  section :global(label[data-resettable]:has(> input[type='checkbox'])) {
    inline-size: fit-content;
    max-inline-size: 100%;
  }
  section :global(.setting-reset-button) {
    position: absolute;
    top: 50%;
    inset-inline-end: 1pt;
    translate: 0 -50%;
    display: grid;
    place-items: center;
    width: 1.35em;
    height: 1.35em;
    padding: 0;
    border: 0;
    border-radius: var(--border-radius, 3pt);
    background: transparent;
    color: var(--text-color-muted, #6b7280);
    font: inherit;
    line-height: 1;
    cursor: pointer;
    opacity: 0.65;
    &:hover,
    &:focus-visible {
      background: var(--btn-bg-hover, rgba(0, 0, 0, 0.15));
      color: var(--text-color, #374151);
      opacity: 1;
    }
  }
  /* every row spans the section; only lone-checkbox rows (below) fall into these columns */
  section.grid {
    display: grid;
    grid-template-columns: repeat(
      auto-fill,
      minmax(min(100%, var(--settings-pack-min, 8.5em)), 1fr)
    );
    gap: var(--settings-row-gap, 4pt) 0;
    align-content: start;
  }
  /* zero specificity, so any caller placement wins */
  :where(section.grid) > :global(*) {
    grid-column: 1 / -1;
  }
  /* --ctrl-cols is published so panes can give nested rows the same rhythm without restating
     the track list */
  section.grid > :global(:is(label, .setting, fieldset)) {
    display: grid;
    grid-template-columns: var(
      --ctrl-cols,
      var(--ctrl-label-w, 8.5em) var(--ctrl-value-w, 4em) minmax(0, 1fr)
    );
    align-items: center;
    column-gap: var(--ctrl-gap, 7pt);
    min-height: 1.9em;
    margin: 0;
    /* the label cell truncates rather than wrapping the row onto a second line */
    > :global(:first-child) {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    /* a row holding a single control lets it span the last two tracks */
    > :global(:nth-child(2):is(:last-child, :has(+ .setting-reset-button))) {
      grid-column: 2 / -1;
    }
    /* fixed-size controls keep their size instead of stretching across their track */
    > :global(:is(input[type='color'], input[type='checkbox'])) {
      justify-self: start;
      grid-column: 2;
    }
    > :global(input[type='checkbox']) {
      width: auto;
    }
    /* range inputs have an intrinsic width and will not stretch into their track on their own */
    > :global(input[type='range']) {
      box-sizing: border-box;
      width: 100%;
      min-width: 0;
      margin: 0;
      padding: 0;
    }
  }
  /* A label and a lone checkbox (bare or alone in a wrapper element) pack into columns,
     box first. :where() keeps this at the row rule's specificity. */
  section.grid
    > :global(
      :is(label, .setting):where(
        :has(
          > input[type='checkbox']:nth-child(2):last-child,
          > :nth-child(2):last-child > input[type='checkbox']:only-child
        )
      )
    ) {
    grid-column: auto;
    display: flex;
    flex-direction: row-reverse;
    justify-content: flex-end;
    gap: 5pt;
    /* room for a finger between a box and the column before it, also by Safari's margins */
    > :global(input[type='checkbox']) {
      margin-inline-start: 5px;
    }
  }
  /* an in-flow legend sits above its fieldset, so a fieldset row (ColorInput, say) places it in
     the label track. Floating it there doesn't work in Safari. */
  section.grid > :global(fieldset) {
    position: relative;
    > :global(legend) {
      position: absolute;
      grid-area: 1 / 1;
      margin: 0;
      padding: 0;
    }
    /* everything else (controls, error, presets) shares the value tracks */
    > :global(:not(legend)) {
      grid-column: 2 / -1;
    }
  }
</style>
