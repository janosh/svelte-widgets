<script lang="ts">
  // A popover inside the open nav menu: its Escape must not close the menu too.
  import Nav from '#lib/Nav.svelte'
  import Popover from '#lib/Popover.svelte'
  import type { ComponentProps } from 'svelte'

  let { dismiss_on }: { dismiss_on: ComponentProps<typeof Popover>[`dismiss_on`] } =
    $props()
</script>

<Nav routes={[{ href: `/`, label: `Home` }]} open>
  <Popover {dismiss_on}>
    {#snippet trigger(trigger_props)}
      <button data-testid="popover-trigger" {...trigger_props}>popover</button>
    {/snippet}
    <button>inside</button>
  </Popover>
</Nav>
