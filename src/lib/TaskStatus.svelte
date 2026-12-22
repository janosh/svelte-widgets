<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte'
  import type { HTMLAttributes } from 'svelte/elements'
  import Progress from './Progress.svelte'
  import Spinner from './Spinner.svelte'
  import { TASK_STATUS_LABELS, merge_defaults, type TaskStatusLabels } from './labels.ts'

  let {
    state = `running`,
    label,
    value,
    max = 100,
    spinner = false,
    spinner_props = {},
    overlay = false,
    on_cancel,
    on_retry,
    children,
    labels,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    state?: `idle` | `running` | `success` | `error` | `cancelled`
    label: string | Snippet // a snippet allows markup such as sub/superscripts
    value?: number
    max?: number
    // show a spinner instead of an indeterminate bar while `value` is unknown (decoration
    // inside the live region, not a second region)
    spinner?: boolean
    spinner_props?: Omit<ComponentProps<typeof Spinner>, `text` | `status`>
    // centered over a positioned parent (a loading canvas, say), letting pointer events
    // through to it everywhere but the buttons
    overlay?: boolean
    on_cancel?: () => void
    on_retry?: () => void
    labels?: Partial<TaskStatusLabels>
    children?: Snippet
  } = $props()
  const msg = $derived(merge_defaults(TASK_STATUS_LABELS, labels))

  const label_id = $props.id()
  const running = $derived(state === `running`)
  const spin = $derived(spinner && running && value === undefined)
</script>

{#snippet message()}
  {#if spin}<Spinner {...spinner_props} status={false} />{/if}
  <span id={label_id}>
    {#if typeof label === `string`}{label}{:else}{@render label()}{/if}
  </span>
{/snippet}

<div
  {...rest}
  class={[`task-status`, rest.class, { overlay }]}
  data-state={state}
  data-export-exclude>
  <!-- Both regions stay mounted while this does, as in StatusMessage: a live region inserted
  together with its content is announced by only some screen readers, so keep TaskStatus
  mounted across a task's states rather than inside {#if loading}. Errors interrupt. -->
  <div class="message">
    <div role="status" aria-live="polite">
      {#if state !== `error`}{@render message()}{/if}
    </div>
    <div role="alert" aria-live="assertive">
      {#if state === `error`}{@render message()}{/if}
    </div>
  </div>
  {#if running && !spin}
    <Progress {value} {max} aria-labelledby={label_id} />
  {/if}
  {@render children?.()}
  {#if running && on_cancel}
    <button type="button" onclick={on_cancel}>{msg.cancel}</button>
  {:else if (state === `error` || state === `cancelled`) && on_retry}
    <button type="button" onclick={on_retry}>{msg.retry}</button>
  {/if}
</div>

<style>
  /* --task-status-justify (start | center | end) places the button (justify-self) and the
     spinner/label row (justify-content), which text-align can't center */
  .task-status {
    display: grid;
    gap: 0.5em;
    button {
      justify-self: var(--task-status-justify, start);
      font: inherit;
    }
    &[data-state='error'] {
      color: var(--error-color, #c33);
    }
    .message > div {
      display: flex;
      align-items: center;
      justify-content: var(--task-status-justify, start);
      gap: 0.5em;
      overflow-wrap: anywhere;
    }
    :global(.spinner) {
      margin: 0;
    }
    &.overlay {
      position: absolute;
      inset: 0;
      z-index: var(--task-status-overlay-z-index, 1);
      place-content: center;
      justify-items: center;
      grid-template-columns: min(24em, calc(100% - 2em));
      padding-block: 1em;
      box-sizing: border-box;
      text-align: center;
      pointer-events: none;
      /* spans the column (justify-items centers it at content width), so its row can align */
      .message {
        justify-self: stretch;
      }
      .message > div {
        justify-content: var(--task-status-justify, center);
      }
      button {
        justify-self: var(--task-status-justify, center);
        pointer-events: auto;
      }
    }
  }
</style>
