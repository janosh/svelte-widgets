<script lang="ts">
  // runs a function during component init, e.g. to register lifecycle hooks
  let { setup }: { setup: () => void } = $props()
  // svelte-ignore state_referenced_locally
  setup()
</script>
