## FileInput

A native file picker and drop zone with shared type, size and count validation. Parsing and uploading stay caller-owned; the component wraps your `on_files` callback with processing state, cancellation, rejection messages and retry.

### Minimal example

Choose or drop up to three text files. A new accepted selection replaces the previous files rather than appending. If no incoming file passes validation, the current selection stays.

```svelte example id="file-input-basic"
<script lang="ts">
  import { FileInput } from 'svelte-widgets'

  let files = $state<File[]>([])
</script>

<FileInput
  bind:files
  accept=".txt,.csv,text/plain,text/csv"
  multiple
  max_files={3}
  max_size={1000000}
  labels={{ choose: `Choose text files` }}
/>
<p>{files.length ? `${files.length} files selected` : `No files selected yet.`}</p>
```

### Parse JSON with cancellation and retry

Select a valid JSON file to preview it, or a malformed one to see the error state. Throwing from `on_files` shows the error with a Retry button. The signal aborts when accepted files replace the selection, the operation is cancelled, the last file is removed, the input becomes disabled or the component unmounts. `File.text()` cannot be cancelled, so check the signal before publishing its result.

```svelte example id="file-input-json"
<script lang="ts">
  import { FileInput, JsonTree } from 'svelte-widgets'

  let preview = $state<{ value: unknown }>()

  async function read_json(files: File[], signal: AbortSignal): Promise<void> {
    preview = undefined
    const text = await files[0].text()
    signal.throwIfAborted()
    preview = { value: JSON.parse(text) }
  }
</script>

<FileInput
  accept=".json,application/json"
  max_size={1000000}
  labels={{ choose: `Choose a JSON file` }}
  on_files={read_json}
  on_remove={() => (preview = undefined)}
/>
{#if preview}
  <JsonTree value={preview.value} />
{:else}
  <p>No JSON preview available.</p>
{/if}
```

For uploads, build a `FormData`, pass the signal to `fetch` and throw when `response.ok` is false. Retry calls `on_files` again with the current files. Cancellation only ends the component's processing state; your callback must respect the signal to avoid stale results. Removing one of several files leaves the run going so the others still finish: drop the removed file's result in `on_remove`.

### Main API

| Prop                                        | Purpose                                                                                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bind:files`                                | Current accepted `File[]`, initially empty.                                                                                                                                                        |
| `accept`                                    | Comma-separated extensions, MIME types or MIME wildcards. Checked for both picker and drops.                                                                                                       |
| `multiple={false}`, `max_files`, `max_size` | Per-selection count and per-file byte limits, default unlimited. Without `multiple`, one file is accepted.                                                                                         |
| `on_files(files, signal)`                   | Parse or upload accepted files, synchronously or asynchronously.                                                                                                                                   |
| `on_reject(rejections)`                     | Called only when files are rejected, with `{ file, reason }` entries (reason `type`, `size` or `count`).                                                                                           |
| `on_remove(file)`                           | Observe removal from the default file list.                                                                                                                                                        |
| `children(files)`                           | Replace the default list with a custom preview; provide your own removal controls if needed.                                                                                                       |
| `labels`                                    | Overrides `FILE_INPUT_LABELS`: picker label (`choose`), removal button text, rejection messages (`rejected_type`, `rejected_size`, `rejected_count`), status message and cancel/retry button text. |
| `disabled`                                  | Disables the picker, drops and removal, and aborts in-flight work.                                                                                                                                 |

### Keyboard and feedback

Tab reaches the native file picker and the remove, cancel and retry buttons, so drag and drop is optional. Validation failures are announced through a status region, and asynchronous errors use TaskStatus. Client-side `accept` checks are user feedback only; validate content and limits again at your upload endpoint.

## ExportDestination

The save-side counterpart: a file name field plus, where the File System Access API is usable (not in frames cross-origin to the top page), a destination choice: browser downloads (default), a picked folder, or a native Save As dialog per file. `FileExportState` from `svelte-widgets/browser` holds the destination and validates the name. Its `run(task)` passes the task `{ filename, destination, open }`, so an export writing several files can refuse Save As (one dialog per click) before asking. `open(filename, mime, signal?)` checks the name before anything is encoded (a folder refuses existing names, best effort since the API has no exclusive create; Save As confirms overwrites in its own dialog) and resolves to a writer the task calls with the finished data. A dismissed Save As dialog (`open` rejects with `ExportCancelledError`) or the abort of a signal passed to `open` ends the export without an error message, and a picked file the export never wrote is removed while still empty.

```svelte example id="export-destination"
<script lang="ts">
  import { ExportDestination } from 'svelte-widgets'
  import { FileExportState } from 'svelte-widgets/browser'

  const export_state = new FileExportState(() => `notes`)
  const save_notes = () =>
    export_state.run(async ({ filename, open }) => {
      const write = await open(`${filename}.txt`, `text/plain`)
      await write(`Hello`)
    })
</script>

<ExportDestination state={export_state} />
<button onclick={save_notes} disabled={export_state.disabled}>Save as .txt</button>
```

## ExportPanel

The destination above plus a download and a copy button per export format, built from the `svelte-widgets/export` model: a component lists the serializers it supports as `ExportSources`, `figure_sources` adds PNG, WebP, JPEG and SVG images of a live element, and `export_sections` turns both into the panel's sections. The DPI and background options show for the image formats they apply to. `DataTable` puts this panel in its toolbar.

```svelte example id="export-panel"
<script lang="ts">
  import { ExportPanel } from 'svelte-widgets'
  import { export_sections, figure_sources } from 'svelte-widgets/export'

  const rows = [
    [`Fe`, 26],
    [`Cu`, 29],
  ]
  let figure = $state<HTMLElement>()
  const sections = export_sections({
    ...figure_sources(() => figure),
    csv: () => rows.map((row) => row.join(`,`)).join(`\n`),
    json: () => JSON.stringify(rows),
  })
</script>

<p
  bind:this={figure}
  style="padding: 1em; background: teal; color: white; width: max-content"
>
  {rows.map(([symbol, number]) => `${symbol} (${number})`).join(`, `)}
</p>
<ExportPanel {sections} filename="elements" />
```
