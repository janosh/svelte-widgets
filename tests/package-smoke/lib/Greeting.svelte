<script lang="ts">
  let {
    name = `world`, // who to greet
    excited = false,
  }: { name?: string; excited?: boolean } = $props()
</script>

<p style:color="var(--greeting-color, teal)">Hello {name}{excited ? `!` : `.`}</p>
