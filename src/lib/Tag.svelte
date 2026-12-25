<!-- Inline pill for a category, status, filter or count: a static badge, a link (href) or a button
  (onclick), optionally removable. class and style land on the pill; other attributes on its
  link, button or label span. For a frosted label overlaid on an image or canvas, use GlassChip. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { ClassValue, HTMLAnchorAttributes, HTMLAttributes } from 'svelte/elements'
  import { get_bg_color, pick_contrast_color } from './attachments/contrast-color.ts'
  import Icon from './Icon.svelte'
  import type { IconData } from './icons.ts'
  import { Close } from './icons.ts'
  import { merge_defaults, TAG_LABELS, type TagLabels } from './labels.ts'
  import { watch_theme_changes } from './theme-core.ts'

  let {
    label,
    children,
    href,
    onclick,
    active,
    disabled = false,
    variant = `soft`,
    color,
    icon,
    count,
    on_remove,
    labels,
    class: class_name,
    style,
    ...rest
  }: Omit<HTMLAttributes<HTMLElement>, `children` | `class` | `style` | `onclick`> &
    Pick<HTMLAnchorAttributes, `target` | `rel` | `download`> & {
      label?: string // text content, also part of the remove button's name
      children?: Snippet // replaces label as the content
      href?: string // renders a link
      onclick?: (event: MouseEvent) => void // renders a button (a link keeps its href)
      // Selected state, filled like solid. A button also gets aria-pressed, making it a toggle;
      // a badge or link only takes the style (e.g. a tag matching the active filter).
      active?: boolean
      disabled?: boolean
      variant?: `solid` | `soft` | `outline`
      // Fill (solid, active), tint (soft) or border (outline); any CSS color incl. var()
      color?: string
      icon?: IconData // leading glyph
      count?: number | string // trailing counter badge
      on_remove?: (event: MouseEvent) => void // adds a remove button after the content
      labels?: Partial<TagLabels>
      class?: ClassValue
      style?: string
    } = $props()

  const msg = $derived(merge_defaults(TAG_LABELS, labels))
  const tag_name = $derived(href !== undefined ? `a` : onclick ? `button` : `span`)
  // the remove button is named by its own text plus the content, whether label or children
  const uid = $props.id()
  const content_id = $derived(rest.id ?? `${uid}-content`)

  // Contrast is picked from the painted fill, so var(), color-mix() and a stylesheet --tag-color
  // resolve. Re-picked when a prop or an ancestor's class, data-theme or color-scheme changes.
  let contrast_text = $state<string>()
  const auto_contrast = (node: HTMLElement) => {
    contrast_text = undefined
    if (variant !== `solid` && !active) return
    void [color, style, class_name]
    const pick = () => pick_contrast_color({ bg_color: get_bg_color(node) })
    contrast_text = pick()
    return watch_theme_changes(node, () => (contrast_text = pick()))
  }
</script>

<span
  class={[`tag`, variant, { active, disabled }, class_name]}
  style={[
    color && `--tag-color: ${color}`,
    contrast_text && `--tag-contrast-color: ${contrast_text}`,
    style,
  ]
    .filter(Boolean)
    .join(`; `)}
  {@attach auto_contrast}>
  <svelte:element
    this={tag_name}
    class="content"
    id={content_id}
    href={disabled ? undefined : href}
    role={tag_name === `a` && disabled ? `link` : undefined}
    aria-disabled={tag_name === `a` && disabled ? `true` : undefined}
    type={tag_name === `button` ? `button` : undefined}
    disabled={tag_name === `button` ? disabled : undefined}
    aria-pressed={tag_name === `button` ? active : undefined}
    onclick={disabled ? undefined : onclick}
    {...rest}>
    {#if icon}<Icon {icon} />{/if}
    {#if children}{@render children()}{:else}{label}{/if}
    {#if count !== undefined}<span class="count">{count}</span>{/if}
  </svelte:element>
  {#if on_remove}
    <button
      class="remove"
      type="button"
      id="{uid}-remove"
      aria-label={msg.remove}
      aria-labelledby="{uid}-remove {content_id}"
      title={label ? `${msg.remove} ${label}` : msg.remove}
      {disabled}
      onclick={on_remove}>
      <Icon icon={Close} />
    </button>
  {/if}
</span>

<style>
  .tag {
    --tag-fill: var(
      --tag-color,
      var(--accent-color, light-dark(#3f6db3, cornflowerblue))
    );
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    max-width: 100%;
    vertical-align: middle;
    border: var(--tag-border-width, 1px) solid var(--tag-border-color, transparent);
    border-radius: var(--tag-radius, 1em);
    background: var(--tag-bg, color-mix(in srgb, var(--tag-fill) 18%, transparent));
    color: var(--tag-text-color, inherit);
    font-size: var(--tag-font-size, 0.85em);
    font-weight: var(--tag-font-weight, inherit);
    line-height: var(--tag-line-height, 1.3);
    white-space: nowrap;
  }
  /* flat rather than nested under .tag, which happy-dom's CSS parser drops whole */
  .tag.outline {
    border-color: var(--tag-border-color, var(--tag-fill));
    background: var(--tag-bg, transparent);
  }
  .tag.solid {
    --tag-painted: var(--tag-bg, var(--tag-fill));
  }
  .tag.active {
    --tag-painted: var(--tag-active-bg, var(--tag-fill));
  }
  .tag:is(.solid, .active) {
    background: var(--tag-painted);
    /* until hydration measures the background: white below the luminance (y) where black and
       white contrast equally, at 4.6:1, else black. The upper bounds are white's x, y and z.
       A translucent fill gets white only if it needs it even over a white page, black only if
       over a black one (0.4575 is 0.179 as a gray level), else the inherited color, which suits
       the page: black or white turns transparent, leaving the trace of currentColor. */
    color: var(
      --tag-text-color,
      var(
        --tag-contrast-color,
        rgb(
          from
            color-mix(
              in srgb,
              currentColor 0.01%,
              color(
                from var(--tag-painted) xyz-d65 clamp(0, (0.179 - y) * 1e9, 0.9505)
                  clamp(0, (0.179 - y) * 1e9, 1) clamp(0, (0.179 - y) * 1e9, 1.0891) /
                  clamp(
                    0,
                    (
                        max(
                            alpha * (1 - pow(max(y, 0), 0.4545)) - 0.5425,
                            alpha * pow(max(y, 0), 0.4545) - 0.4575
                          ) +
                          1e-6
                      ) *
                      1e9,
                    1
                  )
              )
            )
            r g b / 1
        )
      )
    );
  }
  .tag.disabled {
    opacity: var(--tag-disabled-opacity, 0.5);
  }
  .content,
  .remove {
    display: inline-flex;
    align-items: center;
    border: none;
    border-radius: inherit;
    background: none;
    color: inherit;
    font: inherit;
    &:focus-visible {
      outline: 2px solid var(--tag-focus-color, var(--tag-fill));
      outline-offset: 1px;
    }
  }
  .content {
    gap: var(--tag-gap, 0.35em);
    min-width: 0;
    padding: var(--tag-padding, 0.15em 0.65em);
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    &:not(:last-child) {
      padding-inline-end: 0.3em; /* closer to the remove button */
    }
    &:is(a[href], button:enabled):hover {
      background: var(--tag-hover-bg, color-mix(in srgb, currentColor 12%, transparent));
    }
  }
  :is(.content[href], button:enabled) {
    cursor: pointer;
  }
  .count {
    padding: 0 0.45em;
    border-radius: 1em;
    background: var(--tag-count-bg, color-mix(in srgb, currentColor 15%, transparent));
    font-size: 0.85em;
    font-variant-numeric: tabular-nums;
  }
  .remove {
    align-self: stretch;
    padding: var(--tag-remove-padding, 0 0.5em 0 0.2em);
    opacity: 0.7;
    &:is(:enabled:hover, :focus-visible) {
      opacity: 1;
    }
  }
</style>
