<script lang="ts">
  import type { FileRejection } from './types.ts'
  import type { HTMLAttributes } from 'svelte/elements'
  import { untrack, type Snippet } from 'svelte'
  import { file_drop } from './attachments/file-drop.ts'
  import { create_file_accept_filter } from './file-drop.ts'
  import TaskStatus from './TaskStatus.svelte'
  import { FILE_INPUT_LABELS, merge_defaults, type FileInputLabels } from './labels.ts'

  let {
    files = $bindable([]),
    accept = ``,
    multiple = false,
    max_size = Infinity,
    max_files = Infinity,
    disabled = false,
    on_files,
    on_reject,
    on_remove,
    children,
    labels,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, `onerror` | `children`> & {
    files?: File[]
    accept?: string
    multiple?: boolean
    max_size?: number
    max_files?: number
    disabled?: boolean
    // Parsing/upload is caller-owned. Replacement, cancel, unmount and removing the batch's
    // last file abort this signal. Removing one of several files leaves the run going, so
    // the rest still get processed: drop the removed file's result in on_remove, which may
    // fire before on_files settles.
    on_files?: (files: File[], signal: AbortSignal) => void | Promise<void>
    on_reject?: (rejections: FileRejection[]) => void
    on_remove?: (file: File) => void
    children?: Snippet<[File[]]>
    labels?: Partial<FileInputLabels>
  } = $props()
  const msg = $derived(merge_defaults(FILE_INPUT_LABELS, labels))
  let controller = $state.raw<AbortController>()
  let error = $state(``)
  let rejected = $state<FileRejection[]>([])
  const cancel = () => {
    const previous = controller
    controller = undefined
    previous?.abort()
  }
  $effect(() => () => cancel())
  $effect(() => {
    if (disabled) untrack(cancel)
  })
  $effect(() => {
    if (
      !(max_size >= 0) ||
      !(max_files >= 1) ||
      (Number.isFinite(max_files) && !Number.isInteger(max_files))
    ) {
      throw new Error(
        `FileInput requires max_size >= 0 and max_files >= 1, got ${max_size}, ${max_files}`,
      )
    }
  })
  async function receive(incoming: File[]): Promise<void> {
    if (disabled) return
    const accepted: File[] = []
    const rejections: FileRejection[] = []
    const matches_accept = create_file_accept_filter(accept)
    for (const file of incoming) {
      const reason = !matches_accept(file)
        ? `type`
        : file.size > max_size
          ? `size`
          : accepted.length >= (multiple ? max_files : 1)
            ? `count`
            : undefined
      if (reason) rejections.push({ file, reason })
      else accepted.push(file)
    }
    rejected = rejections
    if (rejections.length) on_reject?.(rejections)
    error = ``
    if (!accepted.length) return
    cancel()
    files = accepted
    const current = new AbortController()
    controller = current
    try {
      await on_files?.(accepted, current.signal)
    } catch (cause) {
      if (!current.signal.aborted) error = String(cause)
    } finally {
      if (controller === current) controller = undefined
    }
  }
</script>

<div
  {...rest}
  class={[`file-input`, rest.class]}
  aria-disabled={disabled}
  {@attach file_drop({
    multiple: true,
    disabled,
    on_files: receive,
    on_error: (cause) => (error = String(cause)),
  })}>
  <label>
    {msg.choose}<input
      type="file"
      {accept}
      {multiple}
      {disabled}
      onchange={(event) => {
        const incoming = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ``
        if (incoming.length) void receive(incoming)
      }} />
  </label>
  {#if children}
    {@render children(files)}
  {:else if files.length}
    <ul>
      {#each files as file, idx (idx)}
        <li>
          {file.name}
          <button
            type="button"
            {disabled}
            aria-label={msg.remove_file(file.name)}
            onclick={() => {
              files = files.filter((_file, file_idx) => file_idx !== idx)
              if (!files.length) cancel()
              on_remove?.(file)
            }}>
            {msg.remove}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  <div role="status">
    {#each rejected as { file, reason }, idx (idx)}
      <div>{file.name}: {msg[`rejected_${reason}`]}</div>
    {/each}
  </div>
  {#if controller || error}
    <TaskStatus
      state={error ? `error` : `running`}
      label={error || msg.processing}
      on_cancel={cancel}
      on_retry={() => receive(files)}
      labels={msg} />
  {/if}
</div>

<style>
  .file-input {
    border: 1px dashed currentColor;
    border-radius: 0.4em;
    padding: 1em;
    &[data-drag-active] {
      background: color-mix(in srgb, currentColor 10%, transparent);
    }
    label {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0.5em;
    }
    ul {
      padding-inline-start: 1.5em;
    }
    input,
    button {
      font: inherit;
    }
  }
</style>
