// Decode backend SpanList (types.ts). UTF-16 offsets index JS strings directly; the backend
// never emits a boundary inside a surrogate pair. Malformed spans are a backend bug, but
// throwing would blank the editor, so they fall back to unstyled text.

import { clamp_integer } from '../utils.ts'
import { CLASS_MASK, EMPHASIS_BIT, TOKEN_CLASS_NAMES } from './types.ts'
import type { SpanList, TokenClassName } from './types.ts'

export interface DecodedSpan {
  start: number // inclusive, UTF-16 code units
  end: number // exclusive, UTF-16 code units
  class_name: TokenClassName
  emphasized: boolean
}

// A plain prefix and each complete [start, class] pair cover the line. Emit
// directly into the caller's format so rendering allocates no intermediate spans.
function map_spans<Result>(
  spans: SpanList,
  length: number,
  make: (start: number, end: number, name: TokenClassName, emphasis: boolean) => Result,
): Result[] {
  const result: Result[] = []
  const size = Array.isArray(spans) ? spans.length : 0
  let start = 0
  for (let idx = 0; start < length; idx += 2) {
    const end = idx + 1 < size ? clamp_integer(spans[idx] ?? NaN, start, length) : length
    if (end === start) continue
    const raw = idx ? (spans[idx - 1] ?? 0) : 0
    const packed = Number.isFinite(raw) ? Math.floor(raw) : 0
    const name = TOKEN_CLASS_NAMES[packed & CLASS_MASK] ?? `plain`
    result.push(make(start, end, name, (packed & EMPHASIS_BIT) !== 0))
    start = end
  }
  return result
}

export const decode_spans = (spans: SpanList, line_length: number): DecodedSpan[] =>
  map_spans(
    spans,
    clamp_integer(line_length, 0),
    (start, end, class_name, emphasized) => ({ start, end, class_name, emphasized }),
  )

export interface RenderedToken {
  start: number // doubles as the keyed-each identity
  text: string
  css: string
}

// shared editor/diff tokenization, keeping UTF-16 slicing in one place
export const render_tokens = (text: string, spans: SpanList): RenderedToken[] =>
  map_spans(spans, text.length, (start, end, name, emphasis) => ({
    start,
    text: text.slice(start, end),
    css: css_class_for(name, emphasis),
  }))

// tok-<name> maps to --tok-<name> in editor.css; tok-emph gets intra-line diff color
// from its row. code-editor-tokens.test.ts guards CSS class drift.
const css_class_for = (class_name: TokenClassName, emphasized: boolean): string =>
  emphasized ? `tok-${class_name} tok-emph` : `tok-${class_name}`
