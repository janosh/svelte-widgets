// Dot/bracket path codec for arbitrary JavaScript object keys.
// Special keys use JSON.stringify so quotes/backslashes/brackets round-trip.

const PATH_IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/u

export function build_path(parent_path: string, key: string | number): string {
  if (typeof key === `number`) return `${parent_path}[${key}]`
  if (!PATH_IDENTIFIER_RE.test(key)) return `${parent_path}[${JSON.stringify(key)}]`
  return parent_path ? `${parent_path}.${key}` : key
}

export const format_path = (segments: (string | number)[]): string =>
  segments.reduce<string>(build_path, ``)

export function parse_path(path: string): (string | number)[] {
  if (!path) return []

  const segments: (string | number)[] = []
  let pos = 0

  while (pos < path.length) {
    const char = path[pos]
    if (char === `.`) {
      pos++
      continue
    }

    if (char !== `[`) {
      const start = pos
      while (pos < path.length && path[pos] !== `.` && path[pos] !== `[`) pos++
      if (pos > start) segments.push(path.slice(start, pos))
      continue
    }

    pos++ // skip `[`
    if (path[pos] === `]`) {
      pos++
      continue
    }

    if (path[pos] === `"`) {
      const json_start = pos
      // Advance to the closing quote, skipping each backslash-escaped character
      for (pos++; pos < path.length && path[pos] !== `"`; pos++)
        if (path[pos] === `\\`) pos++
      if (pos >= path.length) {
        segments.push(path.slice(json_start + 1))
        break
      }
      try {
        segments.push(JSON.parse(path.slice(json_start, pos + 1)) as string)
      } catch {
        segments.push(path.slice(json_start + 1, pos))
      }
      pos++
      if (path[pos] === `]`) pos++
      continue
    }

    const start = pos
    while (pos < path.length && path[pos] !== `]`) pos++
    const token = path.slice(start, pos)
    // Only integer tokens are indices: Number() maps `[ ]` to 0 and `[0x1]` to 1
    if (token) segments.push(/^-?\d+$/.test(token) ? Number(token) : token)
    if (path[pos] === `]`) pos++
  }

  return segments
}
