<script lang="ts">
  import type { TooltipCloseDetail } from '#lib/attachments/index.ts'
  import { tooltip } from '#lib/attachments/index.ts'

  let { on_close }: { on_close: (detail: TooltipCloseDetail) => void } = $props()
  let content = $state(`One`)
</script>

<button
  {@attach tooltip({
    content,
    open_delay_ms: 0,
    close_delay_ms: 0,
    strategy: `absolute`,
    on_close,
  })}
>
  trigger
</button>
<button onclick={() => (content = `Two`)}>change</button>
