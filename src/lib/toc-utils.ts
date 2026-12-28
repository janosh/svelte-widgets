const flash_timeouts = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

export function flash_toc_target(node: HTMLElement, duration = 1500): void {
  clearTimeout(flash_timeouts.get(node))
  node.classList.remove(`toc-clicked`)
  node.style.setProperty(`--toc-flash-duration`, `${duration}ms`)
  // Restart the same animation when a reader clicks the target again before it finishes.
  void node.offsetWidth
  node.classList.add(`toc-clicked`)
  flash_timeouts.set(
    node,
    setTimeout(() => {
      node.classList.remove(`toc-clicked`)
      node.style.removeProperty(`--toc-flash-duration`)
      flash_timeouts.delete(node)
    }, duration),
  )
}

export function get_heading_visibility(
  levels: readonly number[],
  active_idx: number | null,
  collapse_threshold: number,
): boolean[] {
  if (active_idx === null) return levels.map(() => true)

  const min_level = levels.reduce((minimum, level) => Math.min(minimum, level), Infinity)
  const expanded = new Set([active_idx])

  let need = levels[active_idx]
  if (need !== undefined) {
    for (let idx = active_idx - 1; idx >= 0 && need > min_level; idx--) {
      const level = levels[idx]
      if (level !== undefined && level < need) {
        expanded.add(idx)
        need = level
      }
    }
  }

  const visible: boolean[] = []
  const ancestors: { idx: number; level: number }[] = []
  let threshold_ancestor: { level: number; is_visible: boolean } | undefined
  for (const [idx, level] of levels.entries()) {
    let parent = ancestors.at(-1)
    while (parent && parent.level >= level) {
      ancestors.pop()
      parent = ancestors.at(-1)
    }

    let is_visible = true
    if (level !== min_level) {
      is_visible =
        level <= collapse_threshold
          ? !parent || expanded.has(parent.idx)
          : !threshold_ancestor ||
            threshold_ancestor.level < collapse_threshold ||
            threshold_ancestor.is_visible
    }
    visible.push(is_visible)
    ancestors.push({ idx, level })
    if (level <= collapse_threshold) threshold_ancestor = { level, is_visible }
  }

  return visible
}
