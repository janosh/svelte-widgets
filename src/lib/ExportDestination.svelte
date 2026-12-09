<script lang="ts">
  import type { ExportTarget, FileExportState } from './browser/file-export.svelte.ts'
  import { file_pickers, PICKER_ID } from './internal/file-pickers'
  import {
    EXPORT_DESTINATION_LABELS,
    merge_defaults,
    type ExportDestinationLabels,
  } from './labels'
  import { to_error } from './utils'

  let {
    state: export_state,
    disabled = false,
    labels,
  }: {
    state: FileExportState
    disabled?: boolean
    labels?: Partial<ExportDestinationLabels>
  } = $props()
  const msg = $derived(merge_defaults(EXPORT_DESTINATION_LABELS, labels))
  let choosing = $state(false)
  // kept on the state, so its radio outlives this component (a pane that closes and reopens)
  const folder = $derived(export_state.folder)
  const pickers = file_pickers()
  const name = $props.id()
  const problem = $derived(export_state.filename_problem)
  const options = $derived<[ExportTarget, string][]>([
    [`downloads`, msg.downloads],
    ...(pickers.save ? [[`save-as`, msg.save_as] satisfies [ExportTarget, string]] : []),
    ...(folder ? [[folder, `${folder.name}/`] satisfies [ExportTarget, string]] : []),
  ])
  async function choose_folder() {
    if (!pickers.directory || choosing) return
    choosing = true
    export_state.error = ``
    try {
      export_state.folder = await pickers.directory({
        id: PICKER_ID,
        mode: `readwrite`,
        startIn: folder ?? `downloads`,
      })
      export_state.destination = export_state.folder
    } catch (error) {
      if (!(error instanceof DOMException && error.name === `AbortError`)) {
        export_state.error = to_error(error).message
        console.error(`Cannot choose export folder:`, error)
      }
    } finally {
      choosing = false
    }
  }
</script>

<fieldset class="export-destination" disabled={disabled || export_state.busy || choosing}>
  <label>
    {msg.file_name}
    <input
      type="text"
      bind:value={export_state.filename}
      aria-invalid={Boolean(problem)}
      title={msg.file_name_title}
    />
  </label>
  <!-- Only a browser with a file picker has a destination to choose; elsewhere exports go
    where the browser or the host app's download handler sends them, which this group cannot name -->
  {#if pickers.directory || pickers.save}
    <fieldset class="destination">
      <legend>{msg.save_to}</legend>
      {#each options as [value, label] (label)}
        <label
          ><input
            type="radio"
            {name}
            checked={export_state.destination === value}
            onchange={() => (export_state.destination = value)}
          />{label}</label
        >
      {/each}
      {#if pickers.directory}
        <button type="button" onclick={choose_folder}>{msg.choose_folder}</button>
      {/if}
    </fieldset>
  {/if}
</fieldset>
{#if problem || export_state.error}
  <div role="alert">{problem ? msg[`filename_${problem}`] : export_state.error}</div>
{/if}

<style>
  .export-destination {
    display: grid;
    gap: 0.5em;
    border: 0;
    padding: 0;
    margin: 0;
    min-width: 0;
    width: 100%;
    label,
    .destination {
      display: flex;
      align-items: center;
      gap: 0.5em;
      flex-wrap: wrap;
    }
    .destination {
      border: 0;
      padding: 0;
      margin: 0;
      legend {
        float: left;
        padding: 0; /* the UA's 2px would indent "Save to" past "File name" */
      }
    }
    input {
      flex: 1;
      min-width: 0;
      font: inherit;
      font-size: var(--pane-field-size, 1em);
      line-height: normal; /* the shorthand above resets it to the pane's taller 1.5 */
    }
  }
</style>
