// Document scans own an append-only set. For mutable sets, the caller validates
// the suffix hint and retries without it if an earlier id disappeared.
export function reserve_heading_id(
  base_id: string,
  used_ids: Set<string>,
  next_suffixes?: Map<string, number>,
): string {
  const base = base_id || `section`
  let id = base
  if (used_ids.has(id)) {
    let suffix = next_suffixes?.get(base) ?? 1
    do id = `${base}-${suffix++}`
    while (used_ids.has(id))
    next_suffixes?.set(base, suffix)
  }
  used_ids.add(id)
  return id
}
