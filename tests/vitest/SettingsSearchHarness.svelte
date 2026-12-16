<script lang="ts">
  import { SettingsGroup, SettingsSearch, SettingsSection } from '#lib'

  // `query` seeds the field like a restored session or deep link would
  let {
    trigger = `inline`,
    query = $bindable(``),
    zoom_speed_hidden = false,
  }: {
    trigger?: `inline` | `icon`
    query?: string
    zoom_speed_hidden?: boolean
  } = $props()
  let [appearance_open, camera_open] = $state([true, false])
</script>

<SettingsSearch {trigger} bind:query>
  <!-- Keyed content outside settings sections must remain visible while filtering. -->
  <div data-key="chart-legend">Unrelated chart legend</div>
  <SettingsGroup title="Appearance" bind:open={appearance_open}>
    <SettingsSection title="Atoms" layout="grid">
      <label
        data-key="atom_radius"
        data-description="Radius multiplier for rendered atoms"
      >
        <span>Atom radius</span><input type="range" />
      </label>
      <label data-key="color_scheme" data-description="Element color palette" hidden>
        <span>Color scheme</span><select></select>
      </label>
      <!-- no data-key: nothing resets it individually, but search must still find it -->
      <label><span>Sphere segments</span><input type="number" /></label>
      <!-- a keyed wrapper whose own rows are keyed too, so the two nest -->
      <div class="setting" data-key="rotation" data-label="Rotation axes">
        <label data-key="rotation_x"><span>X</span><input type="number" /></label>
        <label data-key="rotation_y"><span>Y</span><input type="number" /></label>
      </div>
      <div class="setting"><span>Surface quality</span><select></select></div>
    </SettingsSection>
  </SettingsGroup>
  <SettingsGroup title="Camera" subtitle="Navigation" bind:open={camera_open}>
    <SettingsSection title="Pointer sensitivity">
      <label
        data-key="rotation_damping"
        data-description="Motion inertia after releasing the pointer"
      >
        <span>Damping</span><input type="range" />
      </label>
      <label
        data-key="zoom_speed"
        data-description="Pointer wheel zoom sensitivity"
        hidden={zoom_speed_hidden}
      >
        <span>Zoom speed</span><input type="range" />
      </label>
    </SettingsSection>
  </SettingsGroup>
  <SettingsGroup title="Units" collapsible={false}>
    <SettingsSection title="Lengths">
      <label data-key="length_unit"><span>Length</span><select></select></label>
    </SettingsSection>
  </SettingsGroup>
</SettingsSearch>
