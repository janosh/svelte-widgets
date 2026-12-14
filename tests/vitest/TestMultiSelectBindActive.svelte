<script lang="ts">
  import { MultiSelect } from '#lib'
  import type { MultiSelectProps } from '#lib/types.ts'

  // an unbound $bindable proxies what the child writes, like a consumer's $state
  let { active_option = $bindable(null), ...rest }: MultiSelectProps = $props()
</script>

<MultiSelect {...rest} bind:active_option />
