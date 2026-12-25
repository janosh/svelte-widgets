<script lang="ts" module>
  import type { ComponentDoc, ComponentDocLoaders, PropDoc } from './prop-docs/types.ts'

  type Loader = ComponentDocLoaders[string]

  // One fetch per loader for the page's lifetime, shared by the prefetch and the table
  const loads = new Map<Loader, Promise<ComponentDoc>>()
  const load_doc = (loader: Loader | undefined, name: string): Promise<ComponentDoc> => {
    if (!loader) return Promise.reject(new Error(`No props extracted for ${name}`))
    let load = loads.get(loader)
    if (!load) {
      load = loader().then((module) => module.default)
      // a failure (e.g. an extraction error mid-edit on the dev server) is not cached: the
      // next open retries
      load.catch(() => loads.delete(loader))
      loads.set(loader, load)
    }
    return load
  }

  const sort_by_name = (props: readonly PropDoc[]): PropDoc[] =>
    props.toSorted((left, right) => left.name.localeCompare(right.name, `en`))

  // Types past this many characters show their first two lines until clicked
  const LONG_TYPE = 80
</script>

<script lang="ts">
  // Collapsible prop reference for one component, from the docs prop_docs_plugin extracts out
  // of its `$props()` declaration (`svelte-widgets/prop-docs/vite-plugin`). Fetched once the
  // browser idles after mounting, so opening the table finds its props ready instead of
  // waiting on the fetch (and on a dev server, the extraction).
  import type { HTMLAttributes, HTMLDetailsAttributes } from 'svelte/elements'

  let {
    name,
    loaders,
    open = $bindable(false),
    scroll_props,
    ...rest
  }: {
    name: string // component whose props to list, a key of `loaders`
    loaders: ComponentDocLoaders // `virtual:prop-docs`'s default export
    open?: boolean
    // attributes of the element wrapping the table, which scrolls it on narrow screens
    scroll_props?: HTMLAttributes<HTMLDivElement>
  } & HTMLDetailsAttributes = $props()

  let expanded: Record<string, boolean> = $state({})

  const loader = $derived(loaders[name])

  $effect(() => {
    // read here, so a new component prefetches too; a failed prefetch surfaces when the
    // table is opened (the {:catch} below), not here
    const [pending, pending_name] = [loader, name]
    const run = () => load_doc(pending, pending_name).catch(() => {})
    if (`requestIdleCallback` in globalThis) {
      const id = requestIdleCallback(run)
      return () => cancelIdleCallback(id)
    }
    const id = setTimeout(run, 500) // Safari has no requestIdleCallback
    return () => clearTimeout(id)
  })
</script>

<details {...rest} bind:open class={[`props-table`, rest.class]}>
  <!-- the name is a span, not <code>: sites that link every <code> naming a component to its
  source would put a link in the summary, taking the click that should open the table -->
  <summary>Props of <span class="component-name">{name}</span></summary>
  {#if open}
    {#await load_doc(loader, name)}
      <p>Loading props...</p>
    {:then { props, rest_attributes, css_vars }}
      <div {...scroll_props} class={[`table-scroll`, scroll_props?.class]}>
        <table>
          <thead>
            <tr>
              <th aria-label="Number">#</th>
              <th>Prop</th>
              <th>Type</th>
              <th>Default</th>
              <th>Description</th>
            </tr>
          </thead>
          <tbody>
            {#each
              sort_by_name(props) as {
                name: prop,
                type,
                default: fallback,
                default_value,
                description,
                bindable,
                required,
              }, idx (prop)
            }
              {const key = $derived(`${name}.${prop}`)}
              <tr>
                <td>{idx + 1}</td>
                <td>
                  <code>{prop}</code>
                  {#if required}<small>required</small>{/if}
                  {#if bindable}<small>bindable</small>{/if}
                </td>
                <td>
                  {#if type && type.length > LONG_TYPE}
                    <button
                      type="button"
                      class={[`long-type`, { expanded: expanded[key] }]}
                      aria-expanded={Boolean(expanded[key])}
                      title={expanded[key] ? `Collapse type` : `Show full type`}
                      onclick={() => (expanded[key] = !expanded[key])}>
                      <code>{type}</code>
                    </button>
                  {:else if type}
                    <code>{type}</code>
                  {/if}
                </td>
                <td>
                  <!-- a constant or setting shows its value, the name beneath -->
                  {#if default_value}
                    <code>{default_value}</code><small>{fallback}</small>
                  {:else if fallback}
                    <code>{fallback}</code>
                  {/if}
                </td>
                <!-- `code` spans in the source comment render as code (odd parts of the split) -->
                <td>
                  {#each description?.split(/`([^`]+)`/) ?? [] as part, idx (idx)}
                    {#if idx % 2}
                      <code>
                        {part}
                      </code>
                    {:else}
                      {part}
                    {/if}
                  {/each}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      {#if rest_attributes}
        <p class="rest-attributes">
          Also takes any {rest_attributes} attribute (class, style, aria-*, event
          handlers, ...), passed on to its root element.
        </p>
      {/if}
      {#if css_vars?.length}
        <!-- fallbacks a variable is read with, several when its reads differ -->
        <section class="css-vars">
          <strong>CSS variables</strong>
          <ul>
            {#each css_vars as { name: css_var, defaults } (css_var)}
              <li>
                <code>{css_var}</code>
                {#each defaults as value (value)}
                  <small>
                    <code>{value}</code>
                  </small>
                {/each}
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {:catch error}
      <p>Failed to load the props of {name}: {error}</p>
    {/await}
  {/if}
</details>

<style>
  details.props-table {
    margin-block: var(--props-table-margin-block, 2em);
  }
  summary {
    cursor: pointer;
    font-weight: bold;
  }
  .component-name {
    font-family: var(--font-mono, ui-monospace, Menlo, Consolas, monospace);
  }
  .table-scroll {
    overflow-x: auto;
    container-type: inline-size;
  }
  /* reference detail, not page prose: a step below the body text. Columns are as narrow as
     their longest entry, which wraps past a share of the table so that a few long types or
     defaults can't squeeze the descriptions. display: table in case the site styles tables
     display: block. */
  table {
    display: table;
    width: 100%;
    min-width: 760px;
    font-size: 0.85em;
    th:not(:last-child) {
      width: 0; /* cells still make room for their entries */
    }
    :is(td, th):first-child {
      padding-inline: 2pt 0;
    }
    :is(td, th):nth-child(2) {
      padding-inline-start: 6pt;
    }
    td:first-child {
      opacity: 0.6;
      text-align: end;
      font-variant-numeric: tabular-nums;
    }
    td:not(:first-child, :last-child) > * {
      display: block;
      box-sizing: border-box;
      width: max-content;
      max-width: max(114px, 15cqi);
      overflow-wrap: anywhere;
    }
    td:nth-child(3) > * {
      max-width: max(160px, 21cqi);
    }
    td:nth-child(4) > * {
      max-width: max(84px, 11cqi);
    }
  }
  td small {
    display: block;
    opacity: 0.7;
  }
  .long-type {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    text-align: start;
    cursor: pointer;
    &:not(.expanded) code {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      overflow: hidden;
    }
  }
  .rest-attributes {
    font-size: 0.85em;
    opacity: 0.8;
  }
  .css-vars {
    font-size: 0.85em;
    small {
      margin-inline-start: 1ex;
      opacity: 0.7;
    }
  }
</style>
