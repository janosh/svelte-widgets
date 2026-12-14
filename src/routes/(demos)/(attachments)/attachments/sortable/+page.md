## `sortable`

Click a header to sort its column, again to flip the direction. The sorted header gets `aria-sort`, so style its direction with `th[aria-sort='ascending']` and `th[aria-sort='descending']`, and its background with `--sortable-sorted-bg`. Cells sort as in `DataTable`: by a `data-sort-value` (the cell's own, else its first descendant's) or else their text. Numbers read as `DataTable` reads them (`1.5 eV`, `1.23 ± 0.05`, `−3`, `inf`), ISO dates sort by instant, and other text sorts in natural order. Numbers come before text, and missing cells (blank, `n/a`, `—`, `NaN`) go last, in both directions. Pass `arrows: { asc: '▲', desc: '▼' }` to change the direction glyphs.

```svelte example id="attachments-sortable"
<script lang="ts">
  import { sortable } from 'svelte-widgets/attachments'

  const columns = [`Planet`, `Moons`, `Discovery`, `Notes`]
  const planets = [
    { planet: `Mercury`, moons: 0, discovery: `ancient`, notes: `` },
    { planet: `Venus`, moons: 0, discovery: `ancient`, notes: `Very bright` },
    { planet: `Earth`, moons: 1, discovery: `ancient`, notes: `Leads with zeros` },
    { planet: `Mars`, moons: 2, discovery: `1610`, notes: `Phobos/Deimos` },
    { planet: `Jupiter`, moons: 95, discovery: `1610`, notes: `Gas giant` },
  ]
</script>

<!-- four columns do not fit a phone; scroll the table in its own box rather than the page -->
<div style="overflow-x: auto">
  <table {@attach sortable()} class="demo-table">
    <thead>
      <tr>
        {#each columns as column (column)}<th>{column}</th>{/each}
      </tr>
    </thead>
    <tbody>
      {#each planets as row (row.planet)}
        <tr>
          {#each Object.values(row) as cell, idx (idx)}<td>{cell}</td>{/each}
        </tr>
      {/each}
    </tbody>
    <caption style="caption-side: bottom; padding-top: 0.5em">
      Click headers to sort; click again to reverse
    </caption>
  </table>
</div>

<style>
  .demo-table {
    width: 100%;
  }
  .demo-table :is(th, td) {
    padding: 0.4em 0.6em;
    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  }
  thead th:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  tbody tr:nth-child(odd) {
    background: rgba(255, 255, 255, 0.04);
  }
  tbody tr:hover {
    background: rgba(255, 255, 255, 0.08);
  }
</style>
```
