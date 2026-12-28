<script lang="ts">
  import type { Snippet } from 'svelte'
  import { copy_text, FileExportState } from './browser/index.ts'
  import {
    export_sink,
    type ExportItem,
    type ExportProps,
    type ExportSection,
  } from './export.ts'
  import ExportDestination from './ExportDestination.svelte'
  import { DEFAULT_PNG_DPI } from './figure-export/raster.ts'
  import Icon from './Icon.svelte'
  import { Copy, Download } from './icons.ts'
  import {
    EXPORT_PANEL_LABELS,
    merge_defaults,
    type ExportPanelLabels,
  } from './labels.ts'
  import Popover from './Popover.svelte'
  import { clamp, escape_html, to_error } from './utils.ts'

  // The content of an export pane or menu: where files go, a download and copy button per
  // format (see export_sections) and the image options of the sections holding images
  let {
    sections,
    filename = `export`,
    state = new FileExportState(() => filename),
    busy = false,
    on_export,
    png_dpi = $bindable(DEFAULT_PNG_DPI),
    opaque = $bindable(false),
    render_html = escape_html,
    labels,
    header,
    children,
  }: {
    sections: ExportSection[]
    // Default base name of exported files; each format appends its extension. Unused when
    // `state` is given, which carries its own.
    filename?: string
    state?: FileExportState
    // Disables every button, e.g. while the host runs an export of its own
    busy?: boolean
    // Takes each downloaded file of an item with a `format` instead of saving it
    on_export?: ExportProps[`on_export`]
    png_dpi?: number
    // Paint the page's background behind image exports (default: transparent)
    opaque?: boolean
    // Turns hints and tooltips into markup for {@html}. Defaults to escaped plain text: pass
    // a sanitizer to render formatting (never the raw string).
    render_html?: (html: string) => string
    // Overrides of the panel's English text; hand export_sections the same ones, which names
    // the standard sections and formats
    labels?: Partial<ExportPanelLabels>
    // Host controls rendered above the sections (e.g. a frame range shared by them)
    header?: Snippet
    // Host extras rendered below the sections (e.g. video export controls)
    children?: Snippet
  } = $props()

  const panel_id = $props.id()
  const msg = $derived(merge_defaults(EXPORT_PANEL_LABELS, labels))
  const [min_dpi, max_dpi] = [50, 600]

  // Clamp DPI into [min_dpi, max_dpi] on input change (fires on blur, before any download click)
  function clamp_dpi(): void {
    if (!Number.isFinite(png_dpi)) png_dpi = DEFAULT_PNG_DPI
    else png_dpi = Math.round(clamp(png_dpi, min_dpi, max_dpi))
  }

  // A copy takes its turn like a download (a GPU figure renders one export at a time) but
  // needs no file name. A toast beside `anchor` confirms it; a serializer that throws shows
  // where a failed download does, a cancelled one (AbortError) stays silent.
  const handle_copy = async (item: ExportItem, anchor: Element) => {
    if (state.busy) return
    state.error = ``
    state.busy = true
    try {
      const text = await item.copy_text?.({ png_dpi, opaque })
      const toast = { success: msg.copied, error: msg.copy_failed }
      if (text) await copy_text(text, { anchor, labels: toast })
    } catch (error) {
      if (error instanceof DOMException && error.name === `AbortError`) return
      state.error = to_error(error).message
      console.error(`Failed to copy ${item.label} to clipboard`, error)
    } finally {
      state.busy = false
    }
  }
</script>

{#snippet export_label(
  label: string,
  hint: string | undefined,
  aria_label: string,
  why?: string,
)}
  {#if hint}
    <!-- title="": a disabled item's own title would show over its hint, which says why too -->
    <Popover
      trigger_mode="hover"
      trap_focus={false}
      aria-label={aria_label}
      class="hint"
      fit_text
      title="">
      {#snippet trigger(trigger_props)}
        <span {...trigger_props} title="">
          {label}
        </span>
      {/snippet}
      {@html render_html(hint)}
      {#if why}<em style="display: block">{why}</em>{/if}
    </Popover>
  {:else}
    {label}
  {/if}
{/snippet}

<ExportDestination {state} disabled={busy} {labels} />
{@render header?.()}
<div class="export-sections">
  {#each sections as section, sec_idx}
    <!-- the image options sit under the images they apply to -->
    {const image_kinds = $derived(section.items.map((item) => item.image))}
    <section>
      {#if section.title}
        <h4>
          {@render export_label(section.title, section.tooltip, msg.section_details)}
        </h4>
      {/if}
      <div class="export-grid">
        {#each section.items as item, item_idx}
          {const save_as_blocked = $derived(
            Boolean(item.save_as_reason) && state.destination === `save-as`,
          )}
          {const disabled = $derived(item.disabled || Boolean(item.disabled_reason))}
          {const why = $derived(
            disabled
              ? item.disabled_reason
              : save_as_blocked
                ? item.save_as_reason
                : undefined,
          )}
          {const hint_id = $derived(
            why ? `${panel_id}-${sec_idx}-${item_idx}-hint` : undefined,
          )}
          {const why_suffix = $derived(why ? ` — ${why}` : ``)}
          <!-- not a <label>: it would forward label-text clicks to the first (download) button -->
          <span class={[`export-item`, { disabled }]} title={why}>
            {@render export_label(item.label, item.hint, msg.format_details, why)}
            {#if item.on_download}
              <button
                type="button"
                onclick={() =>
                  state.run(
                    (context) => item.on_download?.({ ...context, png_dpi, opaque }),
                    export_sink(item.format, on_export, { png_dpi, opaque }),
                  )
                }
                disabled={busy || state.disabled || disabled || save_as_blocked}
                aria-label={msg.download(item.label)}
                aria-describedby={hint_id}
                title={`${msg.download(item.label)}${
                  item.image === `raster` ? ` ${msg.at_dpi(png_dpi)}` : ``
                }${why_suffix}`}>
                <Icon icon={Download} />
              </button>
            {/if}
            {#if item.copy_text}
              <button
                type="button"
                onclick={(event) => handle_copy(item, event.currentTarget)}
                disabled={busy || state.busy || disabled}
                aria-label={msg.copy(item.label)}
                aria-describedby={hint_id}
                title={`${msg.copy(item.label)}${why_suffix}`}>
                <Icon icon={Copy} />
              </button>
            {/if}
            {#if why}<small id={hint_id} class="disabled-reason">{why}</small>{/if}
          </span>
        {/each}
        {#if image_kinds.includes(`raster`)}
          <label title={msg.dpi_title}>
            {msg.dpi}
            <input
              type="number"
              min={min_dpi}
              max={max_dpi}
              bind:value={png_dpi}
              onchange={clamp_dpi} />
          </label>
        {/if}
        {#if image_kinds.some(Boolean)}
          <label title={msg.background_title}>
            <input type="checkbox" bind:checked={opaque} />
            {msg.background}
          </label>
        {/if}
      </div>
    </section>
  {/each}
</div>
{@render children?.()}

<style>
  /* sections share a row where they fit; one too wide for it wraps inside */
  .export-sections {
    display: flex;
    flex-wrap: wrap;
    gap: var(--export-panel-section-gap, 8pt) var(--export-panel-column-gap, 14pt);
    margin-top: var(--export-panel-section-gap, 8pt);
    overflow-x: clip; /* the rule overhang of a row's last section */
  }
  /* each section starts under a rule, set apart from what precedes it. The rule runs on
  through the column gap after it, so a row's rules read as one line. */
  section {
    flex: 1 1 auto;
    min-width: 0;
    margin-inline-end: calc(-1 * var(--export-panel-column-gap, 14pt));
    padding-block-start: var(--export-panel-section-gap, 8pt);
    padding-inline-end: var(--export-panel-column-gap, 14pt);
    border-top: var(
      --export-panel-rule,
      1px solid var(--border-color, color-mix(in srgb, currentColor 18%, transparent))
    );
  }
  h4 {
    display: flex;
    align-items: center;
    margin: 0;
  }
  .export-grid {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--export-panel-gap, 8pt 14pt);
    margin-top: 3pt;
  }
  .export-item {
    display: flex;
    align-items: center;
    gap: 4pt;
    white-space: nowrap;
    &.disabled {
      opacity: 0.6;
    }
    /* the download and copy icons, told apart from the format names beside them */
    button {
      color: var(
        --export-panel-icon-color,
        color-mix(
          in srgb,
          var(--accent-color, light-dark(#3f6db3, cornflowerblue)) 55%,
          currentColor
        )
      );
    }
  }
  /* a hint reads as a tooltip: small, tight and wrapped, whatever the text it hangs off sets */
  .export-sections :global(.popover.hint) {
    max-width: min(90vw, 22rem);
    padding: 2pt 5pt;
    font-size: 0.92em;
    font-weight: normal;
    line-height: 1.35;
    white-space: normal;
    text-wrap: balance;
  }
  /* why an item is unavailable: its tooltip where a pointer can hover (still read out, as
     the buttons' description), spelled out beside it on touch screens */
  .disabled-reason {
    font-size: 0.85em;
    opacity: 0.8;
    white-space: normal;
    @media (hover: hover) {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  /* the file name field's font, so the two boxes read alike */
  .export-grid input[type='number'] {
    width: 3.5em;
    font-family: inherit;
    font-size: var(--pane-field-size, 1em);
  }
  .export-grid label {
    display: inline-flex;
    align-items: center;
    gap: 2pt;
    white-space: nowrap;
  }
</style>
