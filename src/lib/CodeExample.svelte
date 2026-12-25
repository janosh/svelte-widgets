<script lang="ts">
  // see vite.config.ts where this component is set as the live-example wrapper
  import type { Snippet } from 'svelte'
  import type {
    HTMLAnchorAttributes,
    HTMLAttributes,
    HTMLButtonAttributes,
  } from 'svelte/elements'
  import Icon from './Icon.svelte'
  import LazyMount from './LazyMount.svelte'
  import { ChevronCollapse, ChevronExpand, GitHub, Svelte } from './icons.ts'
  import { language_label_html } from './internal/language-label.ts'
  import {
    merge_defaults,
    CODE_EXAMPLE_LABELS,
    type CodeExampleLabels,
  } from './labels.ts'
  import { chain_handlers } from './utils.ts'

  let {
    src = ``,
    meta = {},
    open = $bindable(!meta.collapsible),
    title,
    example,
    code,
    // applied after the computed `title` and `target`/`rel`, so those stay overridable
    link_props,
    button_props,
    labels,
    ...rest
  }: {
    // src+meta are passed in by Markdown preprocessor
    src?: string // code fence content, dedented by the Markdown parser
    meta?: {
      // code fence metadata
      collapsible?: boolean // show an expand/collapse button
      code_above?: boolean // code above the example (default: `collapsible`)
      lazy?: boolean // mount the example once it nears the viewport
      id?: string // id of the wrapping <div>, e.g. for precise test selectors
      repl?: string // Svelte REPL URL
      github?: string // Resolved source URL
      example?: boolean
      lang?: string
      title?: string // names a `lazy` example's region
    }
    open?: boolean
    title?: Snippet<[]>
    example?: Snippet<[]>
    code?: Snippet<[]>
    // Shared attributes cannot override the distinct link URLs.
    link_props?: Omit<HTMLAnchorAttributes, `href`>
    button_props?: Omit<HTMLButtonAttributes, `type`>
    labels?: Partial<CodeExampleLabels>
  } & Omit<HTMLAttributes<HTMLDivElement>, `title`> = $props()

  const msg = $derived(merge_defaults(CODE_EXAMPLE_LABELS, labels))

  const { id: meta_id, collapsible, repl, github, lang } = $derived(meta)
  const code_above = $derived(meta.code_above ?? collapsible)
  const external_links = $derived(
    [
      { href: repl, icon: Svelte, title: `Svelte` },
      { href: github, icon: GitHub, title: `GitHub` },
    ].filter(({ href }) => href),
  )
</script>

{#if collapsible || external_links.length}
  <nav>
    {#each external_links as { href, icon, title } (title)}
      <a target="_blank" rel="noreferrer" {title} {...link_props} {href}>
        <Icon {icon} />
      </a>
    {/each}
    {#if collapsible}
      {@render title?.()}
      <button
        {...button_props}
        aria-expanded={open}
        type="button"
        onclick={chain_handlers(() => (open = !open), button_props?.onclick)}>
        <Icon icon={open ? ChevronCollapse : ChevronExpand} />
        {open ? msg.hide_code : msg.show_code}
      </button>
    {/if}
  </nav>
{/if}
<!-- wrap in div with id for precise CSS selectors in playwright E2E tests -->
<div
  {...rest}
  id={meta_id ?? rest.id}
  class={[`code-example`, rest.class, { 'code-above': code_above }]}>
  {#if meta.lazy && example}
    <LazyMount
      label={meta.title ?? msg.example}
      height="var(--code-example-lazy-height, 350px)">
      {@render example()}
    </LazyMount>
  {:else}
    {@render example?.()}
  {/if}
  <pre class={{ open }}>{#if lang}{@html language_label_html(lang)}{/if}<code
      >{#if code}{@render code()}{:else}{src}{/if}</code></pre>
</div>

<style>
  div.code-example {
    display: flex;
    flex-direction: column;
    margin: var(--code-example-margin, 1em auto);
    position: relative;
    /* Deliberately not `contain: layout`: it makes this a stacking context, trapping
       portalled/absolute dropdowns in the example box. Demos with viewport-fixed chrome
       pass breakpoint={0} (or position: static) instead. */
    /* a wide example scrolls inside its own pre/preview instead of widening the page */
    min-width: 0;
  }
  div.code-example.code-above > pre {
    order: -1;
  }
  /* Standalone actions hug their labels; preview surfaces and code still stretch. */
  :where(div.code-example) > :global(button) {
    align-self: flex-start;
  }
  nav {
    display: flex;
    justify-content: end;
    align-items: center;
    margin: var(--code-example-nav-margin, initial);
    gap: var(--code-example-nav-gap, 1ex);
  }
  nav > button {
    white-space: nowrap;
  }
  pre code {
    background-color: transparent;
    /* scrolls in place of the pre, which would carry the copy button along */
    display: block;
    overflow: auto;
  }
  pre {
    position: relative;
    overflow: hidden;
    max-height: 0;
    opacity: 0;
    padding: 0 1em;
    margin: 0;
    transition-property: max-height, opacity, padding, margin;
    transition-duration: var(--code-example-pre-transition-duration, 0.3s);
    transition-timing-function: ease;
    border-radius: var(--code-example-pre-radius, 4pt);
    background-color: var(--code-example-pre-bg, var(--pre-bg));
  }
  pre.open {
    opacity: 1;
    max-height: var(--code-example-pre-max-height, 80vh);
    display: flex; /* fits the code into the max-height */
    flex-direction: column;
    padding: var(--code-example-pre-padding, 1ex 1em);
    margin: var(--code-example-pre-margin, 1em 0 0 0);
  }
  .code-above > pre.open {
    margin: var(--code-example-pre-margin, 0 0 1em 0);
  }
</style>
