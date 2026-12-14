<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements'
  import Icon from './Icon.svelte'
  import { Close } from './icons'
  import {
    merge_defaults,
    STATUS_MESSAGE_LABELS,
    type StatusMessageLabels,
  } from './labels'

  let {
    message = $bindable(),
    type = `info`,
    dismissible = false,
    labels,
    ...rest
  }: {
    message?: string
    type?: `info` | `error` | `warning` | `success`
    dismissible?: boolean
    labels?: Partial<StatusMessageLabels>
  } & Omit<HTMLAttributes<HTMLDivElement>, `children`> = $props()

  const msg = $derived(merge_defaults(STATUS_MESSAGE_LABELS, labels))
</script>

{#snippet status_box()}
  <div {...rest} class={[`status-message`, type, rest.class]} data-export-exclude>
    {message}
    {#if dismissible}
      <button
        type="button"
        onclick={() => (message = undefined)}
        aria-label={msg.dismiss}
        title={msg.dismiss}
      >
        <Icon icon={Close} />
      </button>
    {/if}
  </div>
{/snippet}

<!-- Both regions stay mounted and empty, as in Toast: a live region inserted together with its
content is announced by only some screen readers, and swapping aria-live mid-flight is as
unreliable -->
<div role="status" aria-live="polite">
  {#if message && type !== `error`}{@render status_box()}{/if}
</div>
<div role="alert" aria-live="assertive">
  {#if message && type === `error`}{@render status_box()}{/if}
</div>

<style>
  /* the always-mounted regions add no box, so empty ones take no flex/grid gap in a parent */
  [role='status'],
  [role='alert'] {
    display: contents;
  }
  .status-message {
    display: flex;
    align-items: center;
    gap: 1em;
    font-size: var(--status-message-font-size, inherit);
    border-radius: var(--border-radius, 3pt);
    backdrop-filter: blur(8px);
    &.info {
      border: var(--info-border, 1px solid var(--border-color, light-dark(#ccc, #555)));
      background: transparent;
      color: var(--text-color-muted, light-dark(#666, #bbb));
      padding: var(--status-message-padding, 2em);
    }
    &:is(.error, .success, .warning) {
      background: color-mix(in srgb, var(--message-color) 10%, transparent);
      color: var(--message-color);
      padding: var(--status-message-padding, 0.5em 1em);
    }
    &.error {
      --message-color: var(--error-color, light-dark(#b91c1c, #f87171));
      border: var(--error-border, 1px solid #ef4444);
    }
    &.success {
      --message-color: var(--success-color, light-dark(#2e7d32, #81c784));
      border: 1px solid var(--message-color);
    }
    &.warning {
      --message-color: var(--warning-color, light-dark(#9a4d00, #ffb74d));
      border: var(--warning-border, 1px solid #fb8c00);
    }
  }
  button {
    flex: none;
    display: grid;
    place-items: center;
    margin-left: auto;
    box-sizing: border-box;
    width: 1.6em;
    height: 1.6em;
    padding: 0;
    background: var(--btn-bg, #ddd);
    border: 1px solid var(--border-color, #bbb);
    border-radius: 50%;
    cursor: pointer;
    &:hover {
      background: var(--btn-bg-hover, #ccc);
    }
  }
</style>
