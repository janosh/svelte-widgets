import { clamp } from '../utils.ts'

export type DeepReadonly<Value> = Value extends object
  ? { readonly [Key in keyof Value]: DeepReadonly<Value[Key]> }
  : Value

// Compiler-owned data is frozen before publication; frozen descendants can be shared.
export function freeze_data<Value>(value: Value): Value {
  if (value !== null && typeof value === `object` && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze_data(child)
  }
  return value
}

export type SourcePosition = DeepReadonly<{
  filename: string
  // One-based lines/columns; UTF-16 offsets. Range ends are exclusive.
  line: number
  column: number
  offset: number
}>
export type SourceRange = { readonly start: SourcePosition; readonly end: SourcePosition }
export type Diagnostic = {
  code: string
  severity: 'error' | 'warning'
  message: string
  range: SourceRange
  related?: { message: string; range: SourceRange }[]
}
export type DiagnosticResult<Value> =
  | { ok: true; value: Value; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] }

export class DiagnosticError extends Error {
  readonly diagnostics: Diagnostic[]
  constructor(diagnostics: Diagnostic[]) {
    super(
      diagnostics
        .map(
          ({ code, message, range: { start } }) =>
            `${start.filename}:${start.line}:${start.column} [${code}] ${message}`,
        )
        .join(`\n`),
    )
    this.name = 'DiagnosticError'
    this.diagnostics = diagnostics
  }
}

export function assert_ok<Value>(result: DiagnosticResult<Value>): Value {
  if (!result.ok) throw new DiagnosticError(result.diagnostics)
  return result.value
}
export const diagnostic_result = <Value>(
  value: Value,
  diagnostics: Diagnostic[],
): DiagnosticResult<Value> =>
  diagnostics.some(({ severity }) => severity === `error`)
    ? { ok: false, diagnostics }
    : { ok: true, value, diagnostics }

export const line_starts = (source: string) => {
  const starts = [0]
  for (let end = source.indexOf(`\n`); end !== -1; end = source.indexOf(`\n`, end + 1))
    starts.push(end + 1)
  return starts
}

// Zero-based line and column of an offset in source
export const line_index = (source: string) => {
  const starts = line_starts(source)
  return (offset: number): { line: number; column: number } => {
    // inlined binary search: utils' lower_bound is 3x slower here, on the path of every position
    let line = 0
    let line_start = 0
    let high = starts.length
    while (line + 1 < high) {
      const middle = (line + high) >>> 1
      const start = starts[middle]
      if (start !== undefined && start <= offset) {
        line = middle
        line_start = start
      } else high = middle
    }
    return { line, column: offset - line_start }
  }
}

export const position_locator = (source: string, filename: string) => {
  const locate = line_index(source)
  return (source_offset: number): SourcePosition => {
    const offset = clamp(source_offset, 0, source.length)
    const { line, column } = locate(offset)
    return { filename, offset, line: line + 1, column: column + 1 }
  }
}
export const source_locator = (source: string, filename: string) => {
  const position = position_locator(source, filename)
  return (start: number, end = start): SourceRange => ({
    start: position(start),
    end: position(end),
  })
}

export const make_diagnostic = (
  code: string,
  message: string,
  range: SourceRange,
  related?: Diagnostic['related'],
): Diagnostic => ({
  code,
  severity: `error`,
  message,
  range,
  ...(related && { related }),
})

export const error_message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function error_diagnostics(
  error: unknown,
  code: string,
  range: SourceRange,
): Diagnostic[] {
  if (error instanceof DiagnosticError) return error.diagnostics
  return [make_diagnostic(code, error_message(error), range)]
}
