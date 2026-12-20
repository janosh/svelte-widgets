## ExportPanel

The content of an export pane or menu: a file name and destination (see [ExportDestination](file-input#exportdestination)), a download and a copy button per format, grouped in sections, and DPI and background options under the image formats. Put it in a [DraggablePane](draggable-pane), a popover or the page itself. [DataTable](table) puts one in its toolbar.

The `svelte-widgets/export` model builds its `ExportSection`s: a component lists the serializers it supports as `ExportSources` (a function per format returning a string or `Blob`), `figure_sources(() => element)` adds PNG, WebP, JPEG and SVG images of a live element, and `export_sections(sources, { export_formats, labels, sections })` groups them into an Image and a Data section followed by the component's own `sections`. Text formats also get a copy button. A raster format the browser can't encode (WebP in Safari) is left out.

A `state` (`FileExportState` from `svelte-widgets/browser`) keeps the file name and destination while the panel unmounts, e.g. in a pane that closes, and exposes `busy` and `error`. `labels` overrides the English text: pass `export_sections` the same object. `header` and `children` snippets render host controls above and below the sections.

### Figure and data

Image exports redraw the element as self-contained SVG, or rasterize it at the panel's DPI (`bind:png_dpi`, default 144; 72 DPI is one pixel per CSS px, or per viewBox unit of an SVG chart). They are transparent unless **Background** (`bind:opaque`) paints the page's background behind them, as JPEG always does. Controls and `data-export-exclude` subtrees stay out. `json_source(() => data)` serializes data as indented JSON.

```svelte example id="export-panel"
<script lang="ts">
  import { ExportPanel } from 'svelte-widgets'
  import { export_sections, figure_sources, json_source } from 'svelte-widgets/export'

  const visits = { Mon: 181, Tue: 135, Wed: 93, Thu: 194 }
  let chart = $state<SVGSVGElement>()
  const sections = export_sections({
    ...figure_sources(() => chart),
    csv: () =>
      [`day,visits`, ...Object.entries(visits).map((row) => row.join(`,`))].join(`\n`),
    json: json_source(() => visits),
  })
</script>

<svg bind:this={chart} width="200" height="100" role="img" aria-label="Visits per day">
  {#each Object.entries(visits) as [day, count], idx (day)}
    {const height = $derived(count / 2.5)}
    <rect x={12 + idx * 48} y={86 - height} width="32" {height} fill="teal" />
    <text x={28 + idx * 48} y="97" text-anchor="middle" font-size="9" fill="currentColor">
      {day}
    </text>
  {/each}
</svg>
<ExportPanel {sections} filename="visits" />
```

### Choosing formats and taking over saving

`export_formats` lists the formats to offer; `[]` leaves no sections, and `DataTable` then hides its export button. `on_export(format, { filename, mime, data })` receives each file instead of the panel saving it, e.g. to upload it. `ExportProps` types the `export_formats`, `export_filename` and `on_export` props of an exporting component, and `filename_slug(...labels)` makes a file name safe on every platform.

```svelte example id="export-panel-intercept"
<script lang="ts">
  import { ExportPanel } from 'svelte-widgets'
  import {
    export_sections,
    figure_sources,
    filename_slug,
    type ExportProps,
  } from 'svelte-widgets/export'

  let card = $state<HTMLElement>()
  let received = $state<string[]>([])
  const sections = export_sections(
    { ...figure_sources(() => card), csv: () => `build,seconds\n128,42` },
    { export_formats: [`svg`, `png`, `csv`] },
  )
  const on_export: ExportProps[`on_export`] = (format, { filename, data }) => {
    received = [`${format}: ${filename}, ${new Blob([data]).size} bytes`, ...received]
  }
</script>

<div
  bind:this={card}
  style="width: max-content; padding: 1em; background: teal; color: white"
>
  <strong>Build 128</strong> passed in 42 s
  <small data-export-exclude>(left out of the image)</small>
</div>
<ExportPanel {sections} filename={filename_slug(`Build 128 (main)`)} {on_export} />
<ol>
  {#each received as line, idx (idx)}<li>{line}</li>{/each}
</ol>
```

### Component-specific formats

Formats beyond the standard ones are `ExportItem`s in your own `sections`, with a `format` id that `export_formats` and `on_export` know them by. `on_download(context)` writes the file through `context.open(name, mime)`, which checks the name against the destination (or asks where to save) before you encode anything and resolves to a writer. `copy_text` fills the clipboard, `hint` adds a tooltip to the label, and `disabled_reason` disables an item and explains why in its tooltip (spelled out beside the item on touch screens).

```svelte example id="export-panel-custom"
<script lang="ts">
  import { ExportPanel } from 'svelte-widgets'
  import { export_sections, json_source, type ExportItem } from 'svelte-widgets/export'

  const tasks = [
    { title: `Write the report`, done: true },
    { title: `Review the figures`, done: false },
  ]
  const markdown = () =>
    tasks.map(({ title, done }) => `- [${done ? `x` : ` `}] ${title}`).join(`\n`)
  const checklist: ExportItem[] = [
    {
      label: `Markdown`,
      format: `markdown`,
      hint: `One checklist line per task, ticked when done, ready to paste into an issue`,
      on_download: async ({ filename, open }) => {
        const write = await open(`${filename}.md`, `text/markdown`)
        await write(markdown())
      },
      copy_text: markdown,
    },
    { label: `Calendar`, format: `ics`, disabled_reason: `needs a due date` },
  ]
  const sections = export_sections(
    { json: json_source(() => tasks) },
    { sections: [{ title: `Checklist`, items: checklist }] },
  )
</script>

<ExportPanel {sections} filename="tasks" />
```

### Styling

Sections share a row where they fit. CSS custom properties, set on any ancestor:

- `--export-panel-section-gap` (default `8pt`): space above and below the rule that starts each section
- `--export-panel-column-gap` (default `14pt`): gap between sections sharing a row
- `--export-panel-gap` (default `8pt 14pt`): row and column gap between the formats in a section
- `--export-panel-rule` (default `1px solid var(--border-color, color-mix(in srgb, currentColor 18%, transparent))`): the rule
- `--export-panel-icon-color` (default `--accent-color`, or `light-dark(#4a7abf, cornflowerblue)`, toned down towards the text color): download and copy icons

```svelte example id="export-panel-styled"
<script lang="ts">
  import { ExportPanel } from 'svelte-widgets'
  import { export_sections, json_source } from 'svelte-widgets/export'

  const sections = export_sections({
    csv: () => `a,b\n1,2`,
    json: json_source(() => [1, 2]),
  })
</script>

<div
  style="--export-panel-section-gap: 14pt; --export-panel-gap: 6pt 28pt; --export-panel-rule: 2px dashed coral; --export-panel-icon-color: coral"
>
  <ExportPanel {sections} />
</div>
```
