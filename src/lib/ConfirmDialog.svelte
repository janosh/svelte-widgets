<script module lang="ts">
  let mounted_hosts = 0
</script>

<script lang="ts">
  // Mount once high in the app tree; it renders the head of the shared dialog queue.
  import { onMount } from 'svelte'
  import type { HTMLDialogAttributes, HTMLInputAttributes } from 'svelte/elements'
  import {
    answer_dialog,
    dialog_queue,
    dismiss_all_dialogs,
    dismiss_dialog,
    submit_prompt,
  } from './dialogs.svelte.ts'
  import { deep_active_element, focusable } from './attachments/shared.ts'
  import { restore_dialog_focus, show_modal, track_backdrop_dismiss } from './dialog.ts'
  import { chain_handlers } from './utils.ts'

  // An app mounting this alongside its own dialogs needs its card class on the element
  let {
    backdrop_dim = true,
    backdrop_blur = false,
    input_props,
    ...rest
  }: Omit<HTMLDialogAttributes, `children`> & {
    backdrop_dim?: boolean
    backdrop_blur?: boolean
    // prompt <input> only; choice dialogs ignore this
    input_props?: Omit<HTMLInputAttributes, `aria-invalid` | `type` | `value`>
  } = $props()

  const request = $derived(dialog_queue[0])
  const unique_id = $props.id()
  const title_id = `confirm-dialog-${unique_id}-title`
  const error_id = `confirm-dialog-${unique_id}-error`
  const body_id = `confirm-dialog-${unique_id}-body`
  let dialog = $state<HTMLDialogElement | null>(null)
  let focus_origin: HTMLElement | SVGElement | null = null
  let programmatic_close_pending = false
  // the close event below dismisses; browsers with `closedby` already closed it
  const backdrop = track_backdrop_dismiss(
    () => dialog,
    () => {
      if ((rest.closedby ?? `any`) === `any` && dialog?.open) dialog.close()
    },
  )
  let prompt_value = $derived(request?.kind === `prompt` ? request.initial_value : ``)
  // Writable derived on `request`: submitting an invalid value assigns the error, and
  // advancing the queue re-runs this and clears it, so no stale error survives a request.
  let validation_message = $derived.by(() => {
    void request
    return ``
  })
  const input_described_by = $derived(
    [input_props?.[`aria-describedby`], validation_message && error_id]
      .filter(Boolean)
      .join(` `) || undefined,
  )

  // submit_prompt no-ops unless a prompt is at the head of the queue, so the form needs
  // no guard of its own.
  const submit_current_prompt = (event: SubmitEvent) => {
    event.preventDefault()
    const prompt_result = submit_prompt(prompt_value)
    if (prompt_result.status === `invalid`) validation_message = prompt_result.message
  }

  // showModal() supplies top-layer containment and native Escape handling. The queue can
  // replace the focused controls without closing, so each request gets a known entry point.
  $effect(() => {
    if (!dialog) return
    if (!request) {
      if (dialog.open) {
        programmatic_close_pending = true
        dialog.close()
      }
      restore_dialog_focus(dialog, focus_origin)
      focus_origin = null
      return
    }
    if (!dialog.open) {
      focus_origin = focusable(deep_active_element()) ?? focus_origin
      show_modal(dialog)
    }
    const selector = request.kind === `prompt` ? `input` : `.actions button`
    dialog.querySelector<HTMLElement>(selector)?.focus()
  })

  // Register only in the browser: SSR must not mutate this process-global queue.
  onMount(() => {
    mounted_hosts += 1
    return () => {
      if (--mounted_hosts > 0) return
      dismiss_all_dialogs()
      restore_dialog_focus(dialog, focus_origin)
    }
  })
</script>

<dialog
  bind:this={dialog}
  closedby="any"
  aria-describedby={request && body_id}
  {...rest}
  class={[`confirm-dialog`, rest.class]}
  data-backdrop-dim={backdrop_dim || undefined}
  data-backdrop-blur={backdrop_blur || undefined}
  aria-labelledby={title_id}
  onpointerdown={chain_handlers(backdrop.onpointerdown, rest.onpointerdown)}
  onpointercancel={chain_handlers(backdrop.onpointercancel, rest.onpointercancel)}
  onclick={chain_handlers(backdrop.onclick, rest.onclick)}
  onclose={chain_handlers(() => {
    // a native light dismiss fires no click, so its press must not outlive this close
    backdrop.reset()
    // Don't let a delayed programmatic close dismiss a newly queued request.
    if (programmatic_close_pending) programmatic_close_pending = false
    else if (!dialog?.open && request) dismiss_dialog()
  }, rest.onclose)}>
  {#if request}
    <h2 id={title_id} data-heading-anchor="false">{request.title}</h2>
    <!-- the question describes the dialog: focus lands on a control, not on this text -->
    <div id={body_id}>
      {#if request.body.kind === `text`}
        <p class="message">{request.body.text}</p>
      {:else}
        {@render request.body.snippet()}
      {/if}
    </div>
    <!-- Rebuilds the controls between questions: keyed on choice id alone, Svelte reused the
    nodes, so a double-click's second half answered the NEXT question -->
    {#key request}
      {#if request.kind === `choice`}
        <div class="actions">
          {#each request.choices as choice (choice.id)}
            <button
              type="button"
              class={choice.tone}
              onclick={() => answer_dialog(choice.id)}>
              {choice.label}
            </button>
          {/each}
        </div>
      {:else}
        <form class="prompt" onsubmit={submit_current_prompt}>
          <label>
            <span>{request.input_label}</span>
            <input
              {...input_props}
              type="text"
              placeholder={request.placeholder || input_props?.placeholder}
              bind:value={prompt_value}
              oninput={chain_handlers(
                () => (validation_message = ``),
                input_props?.oninput,
              )}
              aria-invalid={validation_message ? `true` : undefined}
              aria-describedby={input_described_by} />
          </label>
          {#if validation_message}
            <p id={error_id} class="validation-error" role="alert">
              {validation_message}
            </p>
          {/if}
          <div class="actions">
            <button type="button" onclick={dismiss_dialog}>{request.cancel_label}</button>
            <button type="submit" class="accent">{request.confirm_label}</button>
          </div>
        </form>
      {/if}
    {/key}
  {/if}
</dialog>

<style>
  /* the surface and backdrop are themed by Dialog's variables */
  .confirm-dialog {
    /* zero margins are what center a modal dialog in the top layer */
    margin: auto;
    inline-size: var(--confirm-dialog-width, min(30rem, calc(100vw - 2rem)));
    padding: var(--confirm-dialog-padding, 0.75rem);
    border: var(
      --dialog-border,
      1px solid var(--border-color, light-dark(lightgray, #555))
    );
    border-radius: var(--dialog-radius, 5pt);
    background: var(--dialog-bg, light-dark(#fff, #2a2a2e));
    color: var(--dialog-color, light-dark(#222, #eee));
    box-shadow: var(--dialog-shadow, 0 3px 12px rgba(0, 0, 0, 0.3));
    /* paths and directory lists are long and must not be clipped */
    overflow-wrap: anywhere;
    &::backdrop {
      background: transparent;
      backdrop-filter: none;
    }
    &[data-backdrop-dim]::backdrop {
      background: var(--dialog-backdrop, rgba(0, 0, 0, 0.42));
    }
    &[data-backdrop-blur]::backdrop {
      backdrop-filter: var(--dialog-backdrop-filter, blur(4px));
    }
  }
  h2 {
    margin: 0 0 0.4rem;
    font-size: 1em;
  }
  .message {
    margin: 0;
    opacity: 0.8;
    font-size: 0.9em;
    line-height: 1.45;
  }
  .prompt {
    margin-block-start: 1rem;
    label {
      display: grid;
      gap: 0.25rem;
      font-size: 0.9em;
    }
    input {
      box-sizing: border-box;
      inline-size: 100%;
      padding: 0.45rem 0.55rem;
      border: 1px solid var(--border-color, light-dark(lightgray, #555));
      border-radius: 3pt;
      background: inherit;
      color: inherit;
      font: inherit;
    }
    .validation-error {
      margin: 0.35rem 0 0;
      color: var(--confirm-dialog-error-color, crimson);
      font-size: 0.85em;
    }
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    justify-content: flex-end;
    margin-block-start: 0.75rem;
    button {
      padding: var(--confirm-dialog-button-padding, 2pt 6pt);
      border: 1px solid transparent;
      border-radius: 3pt;
      background: var(--confirm-dialog-button-bg, rgba(125, 125, 125, 0.2));
      color: inherit;
      font: inherit;
      font-size: var(--confirm-dialog-button-font-size, 0.9em);
      line-height: 1.3;
      cursor: pointer;
    }
    button.accent {
      background: var(--confirm-dialog-accent-bg, cornflowerblue);
      color: var(--confirm-dialog-accent-color, white);
    }
    button.danger {
      background: var(--confirm-dialog-danger-bg, darkred);
      color: var(--confirm-dialog-danger-color, white);
    }
    button:hover {
      border-color: currentColor;
    }
  }
</style>
