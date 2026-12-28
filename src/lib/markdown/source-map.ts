import { lower_bound } from '../utils.ts'
import { line_index } from './diagnostics.ts'

export type SourceMap = {
  version: 3
  sources: string[]
  sourcesContent: string[]
  names: string[]
  mappings: string
}

const BASE64 = `ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/`
const encode_vlq = (value: number): string => {
  let encoded = ``
  let remaining = value < 0 ? -value * 2 + 1 : value * 2
  do {
    const digit = remaining % 32
    remaining = Math.floor(remaining / 32)
    encoded += BASE64[digit + (remaining ? 32 : 0)]
  } while (remaining)
  return encoded
}

export type SourceSpan = { generated: number; original: number; length: number }
export type MappedSource = { code: string; spans: SourceSpan[] }
export type SourceEdit = { start: number; end: number; text: string }

// Runs of consecutive source offsets, given one per generated character
export function offset_spans(offsets: readonly number[]): SourceSpan[] {
  const spans: SourceSpan[] = []
  let last: SourceSpan | undefined
  for (const [generated, original] of offsets.entries())
    if (last && last.original + last.length === original) last.length++
    else spans.push((last = { generated, original, length: 1 }))
  return spans
}

// Numeric spans survive repeated text. Inserted markup is deliberately unmapped.
export function edit_source(source: MappedSource, edits: SourceEdit[]): MappedSource {
  if (!edits.length) return source
  let code = ``
  const spans: SourceSpan[] = []
  let cursor = 0
  const copy = (end: number) => {
    for (const span of source.spans) {
      const start = Math.max(cursor, span.generated)
      const stop = Math.min(end, span.generated + span.length)
      if (start < stop)
        spans.push({
          generated: code.length + start - cursor,
          original: span.original + start - span.generated,
          length: stop - start,
        })
    }
    code += source.code.slice(cursor, end)
    cursor = end
  }
  for (const edit of edits.toSorted((left, right) => left.start - right.start)) {
    if (edit.start < cursor || edit.end < edit.start || edit.end > source.code.length)
      throw new Error(`Invalid source edit ${edit.start}..${edit.end}`)
    copy(edit.start)
    code += edit.text
    cursor = edit.end
  }
  copy(source.code.length)
  return { code, spans }
}

export function source_map(
  source: string,
  code: string,
  filename: string,
  spans: SourceSpan[],
): SourceMap {
  const locate = line_index(source)
  const ordered_spans = spans.toSorted((left, right) => left.generated - right.generated)
  let span_idx = 0
  let span = ordered_spans[span_idx]
  const line_end = (start: number) => code.indexOf(`\n`, start) + 1 || code.length
  let generated = { start: 0, end: line_end(0) } // line `idx` is in
  let segment_start: number | undefined // of the last segment on that line
  let mapped = false // whether the previous character on that line is
  let previous = { line: 0, column: 0 }
  let mappings = ``
  for (let idx = 0; idx < code.length;) {
    while (span && idx >= span.generated + span.length) span = ordered_spans[++span_idx]
    const in_span = span !== undefined && idx >= span.generated
    if (in_span || mapped) {
      if (segment_start !== undefined) mappings += `,`
      mappings += encode_vlq(idx - (segment_start ?? generated.start))
      segment_start = idx
    }
    if (span && in_span) {
      let offset = span.original + idx - span.generated
      const { line, column } = locate(offset)
      mappings += `A${encode_vlq(line - previous.line)}${encode_vlq(column - previous.column)}`
      // every later character up to a line break on either side advances both by one column
      const first = idx
      const end = Math.min(span.generated + span.length, generated.end)
      do idx++
      while (idx < end && source[offset++] !== `\n`)
      segment_start = idx - 1
      mappings += `,CAAC`.repeat(segment_start - first)
      previous = { line, column: column + segment_start - first }
    } else idx = Math.min(span?.generated ?? code.length, generated.end)
    mapped = in_span
    if (code[idx - 1] === `\n`) {
      mappings += `;`
      generated = { start: idx, end: line_end(idx) }
      segment_start = undefined
      mapped = false
    }
  }
  return {
    version: 3,
    sources: [filename],
    sourcesContent: [source],
    names: [],
    mappings,
  }
}

export type DecodedSourceMap = {
  column: number
  original?: { line: number; column: number }
}[][]

// Decode once per transform. Unmapped segments terminate the preceding mapping;
// original source/line/column deltas carry across generated lines.
export function decode_source_map(mappings: string): DecodedSourceMap {
  let source_idx = 0
  let original_line = 0
  let original_column = 0
  return mappings.split(`;`).map((line) => {
    let column = 0
    return line
      .split(`,`)
      .filter(Boolean)
      .map((segment) => {
        const values: number[] = []
        let value = 0
        let shift = 0
        for (const char of segment) {
          const digit = BASE64.indexOf(char)
          if (digit === -1) throw new Error(`Invalid source-map digit: ${char}`)
          value += (digit & 31) * 2 ** shift
          if (digit & 32) shift += 5
          else {
            values.push(value & 1 ? -Math.floor(value / 2) : Math.floor(value / 2))
            value = 0
            shift = 0
          }
        }
        const [column_delta, source_delta, line_delta, original_delta] = values
        if (shift || column_delta === undefined || ![1, 4, 5].includes(values.length))
          throw new Error(`Invalid source-map segment: ${segment}`)
        if (column_delta < 0) throw new Error(`Unsorted source-map segment: ${segment}`)
        column += column_delta
        if (
          source_delta === undefined ||
          line_delta === undefined ||
          original_delta === undefined
        )
          return { column, original: undefined }
        source_idx += source_delta
        original_line += line_delta
        original_column += original_delta
        return {
          column,
          original:
            source_idx === 0
              ? { line: original_line, column: original_column }
              : undefined,
        }
      })
  })
}

export function original_position(map: DecodedSourceMap, line: number, column: number) {
  const segments = map[line]
  if (!segments) return undefined
  const after = lower_bound(
    segments.length,
    (idx) => (segments[idx]?.column ?? Infinity) > column,
  )
  return segments[after - 1]?.original
}
