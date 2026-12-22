<script lang="ts">
  import { SettingsSection } from '#lib'

  type Values = { radius: number; diameter: number }
  let {
    values = $bindable(),
    row_key,
    row_generation,
    input_generation,
    row_visible,
    dragging = false,
  }: {
    values: Values
    row_key: keyof Values
    row_generation: number
    input_generation: number
    row_visible: boolean
    dragging?: boolean
  } = $props()
  const defaults: Values = { radius: 1, diameter: 2 }
  const keys = [`radius`, `diameter`] as const
  const changed_keys = $derived(keys.filter((key) => values[key] !== defaults[key]))
</script>

<SettingsSection
  title="Atoms"
  {changed_keys}
  on_reset_key={(key) => (values = { ...values, [key]: Reflect.get(defaults, key) })}>
  {#if row_visible}
    {#key row_generation}
      <label data-key={row_key} class={{ dragging }}>
        <span>Radius</span>
        {#key input_generation}
          <input type="range" bind:value={values.radius} />
        {/key}
      </label>
    {/key}
  {/if}
</SettingsSection>
