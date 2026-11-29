<script lang="ts">
  import MarkdownSmoke from './MarkdownSmoke.md'
  import yaml_data from './data.yaml'
  import yml_data from './data.yml'
  import citation_data from './citation.cff'
  import {
    Accordion,
    CodeBlock,
    StatGrid,
    Spinner,
    StatusMessage,
    DragOverlay,
    ActionMenu,
    CodeEditor,
    ColorInput,
    CommandMenu,
    type CmdAction,
    create_editor_model,
    Dialog,
    DiffView,
    FindBar,
    FileInput,
    Heading,
    JsonTree,
    DockedSidebar,
    SequenceControls,
    SplitPane,
    TreeView,
    VirtualList,
    TaskStatus,
    Progress,
    RangeSlider,
    MultiSelect,
    type Option,
    PageSearch,
    Sheet,
    Tabs,
  } from 'svelte-widgets'
  import DirectActionMenu from 'svelte-widgets/ActionMenu.svelte'
  import DirectCodeEditor from 'svelte-widgets/CodeEditor.svelte'
  import DirectColorInput from 'svelte-widgets/ColorInput.svelte'
  import DirectCommandMenu from 'svelte-widgets/CommandMenu.svelte'
  import DirectDialog from 'svelte-widgets/Dialog.svelte'
  import DirectDiffView from 'svelte-widgets/DiffView.svelte'
  import DirectJsonTree from 'svelte-widgets/JsonTree.svelte'
  import { virtual_window } from 'svelte-widgets/virtual'
  import DirectFindBar from 'svelte-widgets/FindBar.svelte'
  import DirectHeading from 'svelte-widgets/Heading.svelte'
  import DirectMultiSelect from 'svelte-widgets/MultiSelect.svelte'
  import DirectPageSearch from 'svelte-widgets/PageSearch.svelte'
  import DirectRangeSlider from 'svelte-widgets/RangeSlider.svelte'
  import {
    auto_update_position,
    click_outside,
    file_drop,
    escape_layer,
  } from 'svelte-widgets/attachments'
  import { split_text_lines } from 'svelte-widgets/code-editor'
  // oxlint-disable-next-line import/no-unassigned-import -- verifies the CSS export bundles
  import 'svelte-widgets/code-editor/editor.css'
  // oxlint-disable-next-line import/no-unassigned-import -- verifies the CSS export bundles
  import 'svelte-widgets/heading-anchors.css'
  // oxlint-disable-next-line import/no-unassigned-import -- verifies the CSS export bundles
  import 'svelte-widgets/markdown.css'
  import { ask_prompt } from 'svelte-widgets/dialogs'
  import { create_find_state } from 'svelte-widgets/find-in-page'
  import { Claude as direct_claude } from 'svelte-widgets/icons'
  import { heading_anchor_html } from 'svelte-widgets/heading-anchors'
  import type { TemmlOptions } from 'svelte-widgets/markdown'
  import { storage_get } from 'svelte-widgets/browser'
  import { apply_theme_mode as apply_theme_from_subpath } from 'svelte-widgets/theme'
  import { fuzzy_match } from 'svelte-widgets/match'
  import { get_label } from 'svelte-widgets/utils'
  import { parse_yaml, stringify_yaml } from 'svelte-widgets/yaml'

  const options: Option[] = [`One`, { label: `Two`, value: 2 }]
  const actions: CmdAction[] = [{ id: `Open`, label: `Open`, action: () => undefined }]
  const math_options: TemmlOptions = { throwOnError: true }
  const editor_model = create_editor_model({ uri: `memory:smoke`, text: `a\r\nb` })
  const package_api_works =
    parse_yaml(stringify_yaml(`2026-09-07`)) === `2026-09-07` &&
    [yaml_data, yml_data, citation_data].every(
      (data) =>
        data !== null &&
        typeof data === `object` &&
        `title` in data &&
        `date` in data &&
        data.title === `YAML package smoke` &&
        data.date === `2026-09-07`,
    ) &&
    DirectActionMenu === ActionMenu &&
    DirectCodeEditor === CodeEditor &&
    DirectColorInput === ColorInput &&
    DirectCommandMenu === CommandMenu &&
    DirectDialog === Dialog &&
    DirectDiffView === DiffView &&
    DirectFindBar === FindBar &&
    DirectHeading === Heading &&
    DirectJsonTree === JsonTree &&
    DirectRangeSlider === RangeSlider &&
    [
      FileInput,
      DockedSidebar,
      SequenceControls,
      SplitPane,
      TreeView,
      VirtualList,
      TaskStatus,
      Progress,
    ].every((component) => typeof component === `function`) &&
    virtual_window({ scroll: 0, viewport: 100, count: 1000, item_size: 20 }).end === 5 &&
    DirectMultiSelect === MultiSelect &&
    DirectPageSearch === PageSearch &&
    typeof Accordion === `function` &&
    typeof CodeEditor === `function` &&
    typeof Dialog === `function` &&
    typeof DiffView === `function` &&
    typeof FindBar === `function` &&
    typeof Sheet === `function` &&
    typeof Tabs === `function` &&
    typeof ask_prompt === `function` &&
    typeof auto_update_position === `function` &&
    typeof file_drop === `function` &&
    typeof escape_layer === `function` &&
    typeof create_find_state === `function` &&
    split_text_lines(`one\ntwo`).length === 2 &&
    editor_model.text() === `a\nb` &&
    editor_model.line_count === 2 &&
    storage_get(`package-smoke-missing`) === null &&
    typeof apply_theme_from_subpath === `function` &&
    typeof heading_anchor_html === `function` &&
    Boolean(direct_claude.d) &&
    math_options.throwOnError === true &&
    fuzzy_match(`tw`, String(get_label(options[1])))
  let selected = $state<Option[]>([])
</script>

<main {@attach click_outside({ callback: () => undefined })}>
  <DirectHeading id="package-heading">Package heading</DirectHeading>
  <DirectColorInput label="Color input" />
  <MultiSelect bind:value={selected} {options} name="choices" />
  <DirectMultiSelect {options} />
  <DirectCommandMenu {actions} />
  <DirectPageSearch fallback_actions={actions} />
  <p>{package_api_works ? `package ok` : `package failed`}</p>
  <MarkdownSmoke />
  <a href="./data.yaml?download=1#file" download>Download YAML fixture</a>
</main>

<CodeBlock code="let value = 1" />
<StatGrid items={[{ label: 'Count', value: 1 }]} />
<Spinner text="Loading" />
<StatusMessage message="Ready" type="success" />
<DragOverlay visible={false} />
