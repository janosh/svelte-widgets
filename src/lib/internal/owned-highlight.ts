type OwnedHighlight = {
  owners: Map<symbol, readonly StaticRange[]>
  previous?: Highlight
  installed?: Highlight
}

// Unions package-owned ranges by registry and name; releasing the last owner restores the
// previous highlight, and outside writers keep ownership.
const owned_highlights = new WeakMap<HighlightRegistry, Map<string, OwnedHighlight>>()

// Stores StaticRanges: browsers update every live Range on each DOM mutation, which made
// large lists crawl. Callers handle feature detection; a missing Highlight constructor throws.
export const sync_owned_highlight = (
  registry: HighlightRegistry,
  css_class: string,
  owner: symbol,
  ranges?: readonly StaticRangeInit[],
): void => {
  const classes = owned_highlights.get(registry) ?? new Map<string, OwnedHighlight>()
  let highlight_entry = classes.get(css_class)
  if (!highlight_entry) {
    if (!ranges) return
    highlight_entry = { owners: new Map(), previous: registry.get(css_class) }
    classes.set(css_class, highlight_entry)
    owned_highlights.set(registry, classes)
  }
  if (ranges)
    highlight_entry.owners.set(
      owner,
      ranges.map((init) => new StaticRange(init)),
    )
  else highlight_entry.owners.delete(owner)
  const current = registry.get(css_class)
  if (highlight_entry.owners.size === 0) {
    classes.delete(css_class)
    if (current !== highlight_entry.installed) return
    if (highlight_entry.previous) registry.set(css_class, highlight_entry.previous)
    else registry.delete(css_class)
    return
  }
  // yield to another writer, but reclaim a name merely cleared from the registry
  if (highlight_entry.installed && current && current !== highlight_entry.installed)
    return
  // Spreading all hits into the constructor exceeds the engine argument limit on large pages.
  highlight_entry.installed = new Highlight()
  for (const owned of highlight_entry.owners.values())
    for (const range of owned) highlight_entry.installed.add(range)
  registry.set(css_class, highlight_entry.installed)
}
