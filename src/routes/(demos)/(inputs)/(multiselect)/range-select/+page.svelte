<script lang="ts">
  import Heading from '#lib/Heading.svelte'
  import MultiSelect from 'svelte-widgets/MultiSelect.svelte'
  import type { SelectAllScope } from 'svelte-widgets'

  const options = [
    `Write release notes`,
    `Update examples`,
    `Verify keyboard flows`,
    `Record bundle sizes`,
    `Review migration guide`,
    `Publish prerelease`,
  ]

  let selected = $state<string[]>([])
  let select_all_scope = $state<SelectAllScope>(`visible`)
</script>

<svelte:head><title>Range and select-all scopes demo</title></svelte:head>

<section class="demo" style="max-width: 42rem; margin: 2rem auto">
  <Heading level={1} id="range-and-select-all-scopes">
    Range and select-all scopes
  </Heading>
  <p>
    Select an anchor, then Shift-click or use Shift+Arrow to add an inclusive range. The
    scope selector controls whether select-all includes rows beyond <code>
      max_options
    </code>.
  </p>

  <label style="display: grid; max-width: 18rem; gap: 0.35rem; margin: 1.5rem 0 1rem">
    Select-all scope
    <select bind:value={select_all_scope} style="padding: 0.4rem; font: inherit">
      <option value="visible">Visible rows only</option>
      <option value="matching">All local matches</option>
    </select>
  </label>

  <MultiSelect
    {options}
    bind:value={selected}
    input_props={{ [`aria-label`]: `Filter roadmap tasks` }}
    keep_selected_in_dropdown="checkboxes"
    max_options={4}
    range_select
    select_all_option="Select scope"
    {select_all_scope}
  />

  <p>Selected: {selected.join(`, `) || `none`}</p>
</section>
