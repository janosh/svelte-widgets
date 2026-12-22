import { to_error } from '../utils.ts'
import type {
  EditorBackend,
  EditorModel,
  EditorTransaction,
  OpenDocResult,
  SpanList,
} from './types.ts'

export interface HighlightSpansEvent {
  start_line: number
  revision: number
  spans: SpanList[]
}
export interface HighlightClientOptions {
  doc_id: string
  model: EditorModel
  backend: EditorBackend
  on_spans?: (event: HighlightSpansEvent) => void
  on_error?: (message: string) => void
  // Debounce for viewport requests, so scrolling sends one highlight call per pause.
  highlight_interval_ms?: number
}
// `abort` marks an open: a close rejects it, while edits and resyncs just drop, as they do
// when a newer snapshot supersedes them
interface QueuedTask {
  run: () => Promise<void>
  abort?: (error: Error) => void
}
export const create_highlight_client = (options: HighlightClientOptions) => {
  const {
    backend,
    doc_id,
    model,
    on_spans,
    on_error,
    highlight_interval_ms = 30,
  } = options
  let disposed = false
  let queue: QueuedTask[] = []
  let pump_promise: Promise<void> | null = null
  let close_promise: Promise<void> | null = null
  let highlight_timer: ReturnType<typeof setTimeout> | undefined
  let pending_window: { start_line: number; end_line: number } | null = null
  let backend_synced = true
  let active_request: number | null = null
  let cancellation: Promise<unknown> = Promise.resolve()
  let next_request_id = 0
  const report = (error: unknown): void => {
    if (disposed) return
    try {
      on_error?.(to_error(error).message)
    } catch (callback_error) {
      console.error(`Editor error callback failed for ${doc_id}`, callback_error)
    }
  }
  const drain = async (): Promise<void> => {
    for (let task = queue.shift(); task; task = queue.shift()) await task.run()
  }
  const pump = (): Promise<void> => {
    pump_promise ??= drain().finally(() => {
      pump_promise = null
      if (queue.length > 0) void pump()
    })
    return pump_promise
  }
  const check_revision = (kind: string, expected: number, applied: number): void => {
    if (applied !== expected)
      throw new Error(
        `Backend ${kind} revision mismatch: expected ${expected}, received ${applied}`,
      )
  }
  const closed_error = (): Error =>
    new Error(`Editor document ${doc_id} was closed before the request ran`)
  const enqueue = (task: QueuedTask): void => {
    if (disposed) task.abort?.(closed_error())
    else {
      queue.push(task)
      void pump()
    }
  }
  const settled = async (): Promise<void> => {
    for (let running = pump_promise; running; running = pump_promise) await running
  }
  const cancel_highlight = (): void => {
    const request_id = active_request
    active_request = null
    if (request_id === null) return
    // Best-effort: revision checks still reject the result of a failed cancellation
    const cancel = async () => backend.cancel_highlight({ doc_id, request_id })
    // dropping the results: each would otherwise hold the one before it
    cancellation = Promise.allSettled([cancellation, cancel()]).then(() => undefined)
  }
  const enqueue_resync = (): Promise<void> => {
    if (disposed) return Promise.resolve()
    backend_synced = false
    // Snapshot now: edits queued behind this task expect the backend at this revision.
    const args = { doc_id, revision: model.revision, text: model.text() }
    const task: QueuedTask = {
      run: async () => {
        try {
          check_revision(`resync`, args.revision, await backend.set_text(args))
          backend_synced = true
        } catch (error) {
          report(error)
        }
      },
    }
    queue = [task, ...queue.filter(({ abort }) => abort)]
    return pump()
  }
  const apply_transaction = (transaction: EditorTransaction): void => {
    cancel_highlight()
    const args = {
      doc_id,
      base_revision: transaction.base_revision,
      revision: transaction.revision,
      edits: transaction.edits,
      expected_line_count: model.line_count,
      expected_length: model.length,
    }
    enqueue({
      run: async () => {
        try {
          check_revision(`edit`, transaction.revision, await backend.apply_edits(args))
        } catch {
          void enqueue_resync()
        }
      },
    })
  }
  const run_highlight = async (): Promise<void> => {
    await settled()
    if (!backend_synced) await enqueue_resync()
    if (disposed || !backend_synced) return
    const window = pending_window
    pending_window = null
    if (!window) return
    const request_id = ++next_request_id
    const revision = model.revision
    active_request = request_id
    try {
      const spans = await backend.highlight_lines({
        doc_id,
        request_id,
        revision,
        start_line: window.start_line,
        end_line: window.end_line,
      })
      if (!disposed && active_request === request_id && revision === model.revision)
        on_spans?.({ start_line: window.start_line, revision, spans })
    } catch (error) {
      if (active_request === request_id) report(error)
    } finally {
      if (active_request === request_id) active_request = null
    }
  }
  const request_highlight = (start_line: number, end_line: number): void => {
    if (disposed) return
    pending_window = { start_line, end_line }
    cancel_highlight()
    clearTimeout(highlight_timer)
    highlight_timer = setTimeout(() => void run_highlight(), highlight_interval_ms)
  }
  const open = (): Promise<OpenDocResult> =>
    new Promise((resolve, reject) => {
      enqueue({
        abort: reject,
        run: async () => {
          try {
            resolve(
              await backend.open_doc({
                doc_id,
                uri: model.uri,
                revision: model.revision,
                text: model.text(),
              }),
            )
          } catch (error) {
            reject(to_error(error))
          }
        },
      })
    })
  const close = (): Promise<void> =>
    (close_promise ??= (async () => {
      disposed = true
      clearTimeout(highlight_timer)
      pending_window = null
      cancel_highlight()
      for (const task of queue.splice(0)) task.abort?.(closed_error())
      await settled()
      await cancellation
      await backend.close_doc({ doc_id })
    })())
  return { open, apply_transaction, request_highlight, close, settled }
}
