## Allow Custom User Input

With `allow_user_options`, users create custom options by typing text and pressing Enter.

```svelte example id="foods"
<script lang="ts">
  import { MultiSelect, Toggle } from 'svelte-widgets'
  const foods =
    `🍇 Grapes, 🍈 Melon, 🍉 Watermelon, 🍊 Tangerine, 🍋 Lemon, 🍌 Banana, 🍍 Pineapple, 🥭 Mango, 🍎 Red Apple, 🍏 Green Apple, 🍐 Pear, 🍑 Peach, 🍒 Cherries, 🍓 Strawberry, 🫐 Blueberries, 🥝 Kiwi, 🍅 Tomato, 🫒 Olive, 🥥 Coconut, 🥑 Avocado, 🍆 Eggplant, 🥔 Potato, 🥕 Carrot, 🌽 Ear of Corn, 🌶️ Hot Pepper, 🫑 Bell Pepper, 🥒 Cucumber, 🥬 Leafy Green, 🥦 Broccoli, 🧄 Garlic, 🧅 Onion, 🍄 Mushroom, 🥜 Peanuts`.split(
      `, `,
    )

  let selected: string[] = $state(
    '🍇 Grapes, 🍈 Melon, 🍉 Watermelon, 🍊 Tangerine'.split(', '),
  )
  let duplicates = $state(false)
  let last_created: string | null = $state(null)
</script>

<MultiSelect
  aria-label="Foods"
  options={foods}
  allow_user_options
  {duplicates}
  bind:value={selected}
  create_option_msg={({ search_text }) => `Add '${search_text}' as custom food`}
  on_create={({ option }) => (last_created = String(option))}
/>

{#if last_created}
  <p style="color: mediumseagreen; margin-top: 0.5em">
    ✓ Created custom option: {last_created}
  </p>
{/if}

<Toggle bind:checked={duplicates} style="display: block; margin-top: 1em">
  Allow duplicates
</Toggle>

<p style="margin-top: 0.5em">
  Selected ({selected.length}): {selected.join(', ') || 'none'}
</p>
```

## Append User Input

`allow_user_options="append"` also adds custom options to the dropdown, so they stay available for re-selection after being removed.

```svelte example id="languages"
<script lang="ts">
  import { MultiSelect } from 'svelte-widgets'
  const languages =
    `JavaScript TypeScript CoffeeScript Python Ruby C C# C++ Go Swift Java Rust Kotlin Haskell Scala Clojure Erlang Elixir F# Dart Elm Julia Lua R OCaml Perl PHP`
      .split(` `)
      .toSorted()

  let selected_append: string[] = $state(['Haskell', 'TypeScript'])
</script>

<MultiSelect
  aria-label="Languages"
  options={languages}
  allow_user_options="append"
  bind:value={selected_append}
  create_option_msg={({ search_text, options }) =>
    `Add '${search_text}' (${options.length} languages available)`}
>
  {#snippet children({ option })}
    {const language = $derived(
      option.toLowerCase().replaceAll(`+`, `plus`).replace(`#`, `sharp`),
    )}
    <span style="display: inline-flex; align-items: center; gap: 5pt">
      <img
        src={`https://cdn.jsdelivr.net/gh/devicons/devicon/icons/${language}/${language}-original.svg`}
        alt={option}
        style={`height: 20px; ${option === `Rust` ? `filter: invert(1)` : ``}`}
        onerror={(event) => (event.currentTarget.hidden = true)}
      />
      {option}
    </span>
  {/snippet}
</MultiSelect>

<p style="margin-top: 0.5em">Selected: {selected_append.join(', ')}</p>
```

## Start empty

Without `options`, users populate MultiSelect from scratch, like a tagging input.

```svelte example id="no-default-options"
<script lang="ts">
  import { MultiSelect } from 'svelte-widgets'

  let selected: string[] = $state([])
</script>

{#if selected.length > 0}
  <pre><code>selected = {JSON.stringify(selected)}</code></pre>
{/if}

<MultiSelect
  aria-label="Tags"
  allow_user_options="append"
  bind:value={selected}
  labels={{ no_matches: `` }}
  create_option_msg={null}
/>
```

## Paste Multiple Values

`parse_paste` splits pasted text (here on commas and newlines) into multiple options at once, e.g. for email lists or tags. `on_create` still vets each one. Copy a snippet below, then paste it into the input.

```svelte example id="parse-paste"
<script lang="ts">
  import { MultiSelect, CopyButton } from 'svelte-widgets'

  let selected: string[] = $state([])
  let log: string[] = $state([])

  const snippets = [
    {
      label: `Comma-separated emails`,
      text: `alice@example.com, bob@test.org, carol@mail.net`,
    },
    { label: `Multi-word values`, text: `New York, Los Angeles, San Francisco` },
    { label: `Newline-separated`, text: `Red\nGreen\nBlue\nYellow` },
    { label: `Mixed commas & newlines`, text: `one, two\nthree, four` },
  ]
</script>

<div style="display: flex; flex-direction: column; gap: 0.4em; margin-bottom: 1em">
  {#each snippets as { label, text }}
    <div style="display: flex; align-items: center; gap: 0.5em">
      <CopyButton
        content={text}
        style="padding: 0.3em 0.7em; border-radius: 4px; border: 1px solid var(--sms-border, light-dark(lightgray, #555)); background: var(--sms-options-bg, light-dark(white, #333)); cursor: pointer; font-size: 0.85em; white-space: nowrap"
        labels={{ ready: label, success: `Copied!`, error: `Failed` }}
      />
      <code style="font-size: 0.85em; opacity: 0.7">{text}</code>
    </div>
  {/each}
</div>

<MultiSelect
  aria-label="Pasted tags"
  allow_user_options="append"
  bind:value={selected}
  labels={{ no_matches: `` }}
  create_option_msg={null}
  parse_paste={(text) =>
    text
      .split(/[,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)}
  on_create={({ option }) => {
    if (String(option).length < 3) {
      log = [...log, `✗ rejected "${option}" (too short)`]
      return false
    }
    log = [...log, `+ ${option}`]
  }}
  on_remove={({ option }) => (log = [...log, `- ${option}`])}
/>

<p style="margin-top: 0.5em">
  Selected ({selected.length}): {selected.join(', ') || 'none'}
</p>

{#if log.length > 0}
  <details open style="margin-top: 0.5em">
    <summary>Event log ({log.length})</summary>
    <pre style="max-height: 8em; overflow: auto; font-size: 0.85em"><code
        >{log.join('\n')}</code
      ></pre>
  </details>
{/if}
```
