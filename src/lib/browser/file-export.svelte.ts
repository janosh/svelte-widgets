import { download, type DownloadData } from './download.ts'
import { file_pickers, PICKER_ID } from '../internal/file-pickers.ts'
import { to_error } from '../utils.ts'

// Where an export UI saves its files: a base name plus a destination, by default browser
// downloads via `download`. Where the File System Access API allows, the user may instead pick
// a folder, whose writes refuse names that already exist (best effort only: the API has no
// exclusive create, so another program creating the same name between the last check and
// the write can still be overwritten), or have a native Save As dialog ask for each file,
// which confirms overwrites itself.

// File destinations stream bytes directly to disk. Browser downloads and host sinks
// require a complete file, so only those buffer streams into a Blob.
export type FileData = DownloadData | ReadableStream<Uint8Array<ArrayBuffer>>
export type FileWriter = (data: FileData) => Promise<void>

const is_stream = (data: FileData): data is ReadableStream<Uint8Array<ArrayBuffer>> =>
  typeof data === `object` && `pipeTo` in data

const buffered_writer =
  (
    save: (data: DownloadData) => unknown,
    mime: string,
    signal?: AbortSignal,
  ): FileWriter =>
  async (data) => {
    if (is_stream(data)) {
      // A producer may reuse its buffer as soon as the write completes.
      const chunks: Blob[] = []
      await data.pipeTo(
        new WritableStream({ write: (chunk) => void chunks.push(new Blob([chunk])) }),
        { signal },
      )
      data = new Blob(chunks, { type: mime })
    }
    signal?.throwIfAborted()
    await save(data)
  }

// A stream can already be producing bytes while the browser checks a filename or
// opens the destination. Until pipeTo takes over, cancel it ourselves on failure.
const native_writer =
  (
    signal: AbortSignal | undefined,
    save: (write: (handle: FileSystemFileHandle) => Promise<void>) => Promise<void>,
  ): FileWriter =>
  async (data) => {
    const stream = is_stream(data) ? data : new Blob([data]).stream()
    let piping = false
    try {
      signal?.throwIfAborted()
      if (stream.locked) throw new TypeError(`Export stream is locked`)
      await save(async (handle) => {
        signal?.throwIfAborted()
        const target = await handle.createWritable()
        if (stream.locked) {
          const error = new TypeError(`Export stream is locked`)
          await target.abort(error)
          throw error
        }
        piping = true
        await stream.pipeTo(target, { signal })
      })
    } catch (error) {
      if (!piping && !stream.locked)
        await stream.cancel(error).catch((reason: unknown) => {
          if (reason !== error) console.error(`Cannot cancel export stream:`, reason)
        })
      throw error
    }
  }

export interface FileExportContext {
  filename: string
  // Where `open` writes, so an export of several files can refuse Save As (one dialog per
  // click: a second has no user activation left) before showing any dialog
  destination: ExportTarget
  // Checks `filename` against the destination now, so a long export fails (or the user picks
  // where it goes) before anything is encoded, and returns the writer to call once it is
  open: (filename: string, mime: string, signal?: AbortSignal) => Promise<FileWriter>
}

export type ExportTarget = `downloads` | `save-as` | FileSystemDirectoryHandle

// One file of an export, and the sink `run` hands each to in place of the destination (a
// host taking over saving). Its context still opens the destination itself.
export interface ExportedFile {
  filename: string
  mime: string
  data: DownloadData
}
export type ExportSink = (file: ExportedFile, context: FileExportContext) => unknown

// Where an export writes its files: an export pane's FileExportContext, or BROWSER_DOWNLOADS
// for exports run outside one
export type FileDestination = Omit<FileExportContext, `filename`>
export const BROWSER_DOWNLOADS: FileDestination = {
  destination: `downloads`,
  open: async (filename, mime, signal) => {
    signal?.throwIfAborted()
    return buffered_writer((data) => download(data, filename, mime), mime, signal)
  },
}

// Folder writes in progress, claimed page-wide so same-name exports can't clobber each other
const writing = new Set<string>()

const assert_free = async (directory: FileSystemDirectoryHandle, filename: string) => {
  try {
    await directory.getFileHandle(filename)
  } catch (error) {
    if (error instanceof DOMException && error.name === `NotFoundError`) return
    throw error
  }
  throw new Error(`${directory.name}/${filename} already exists. Choose another name.`)
}

// One destination per export UI, shared by all its formats. Native handles stay in memory.
// `run` hands the task `open`, unless the name is unusable (`disabled`).
export class FileExportState {
  // follows the default until the user types a name, which then sticks (a default derived from
  // e.g. the current trajectory frame changes during playback)
  #typed_filename = $state<string | null>(null)
  get filename(): string {
    return this.#typed_filename ?? this.default_filename()
  }
  set filename(name: string) {
    this.#typed_filename = name
  }
  destination = $state.raw<ExportTarget>(`downloads`)
  // The last chosen folder, kept so an export UI can offer it again after another destination
  // was picked or the UI was closed and reopened
  folder = $state.raw<FileSystemDirectoryHandle | null>(null)
  busy = $state(false)
  error = $state(``)
  // What makes the name unusable, checked on the trimmed name `run` passes on, so ` .` can't
  // slip through as a dotfile. Export UIs show their own text for it (see ExportDestination).
  filename_problem = $derived.by((): `empty` | `separator` | null => {
    const name = this.filename.trim()
    if (!name || /^[.]+$/.test(name)) return `empty`
    return /[/\\\p{Cc}]/u.test(name) ? `separator` : null
  })
  disabled = $derived(this.busy || this.filename_problem !== null)

  private readonly default_filename: () => string
  constructor(default_filename: () => string) {
    this.default_filename = default_filename
  }

  // A dismissed Save As dialog (ExportCancelledError) or the abort reason of a signal the task
  // passed to `open` ends the task without an error message; any other error shows, even an
  // AbortError from elsewhere. With a `sink`, the task's files go to it and nothing is saved.
  async run(task: (context: FileExportContext) => unknown, sink?: ExportSink) {
    if (this.disabled) return
    this.error = ``
    this.busy = true
    const signals: AbortSignal[] = []
    // Save As files picked but not (fully) written yet, removed again while still empty
    const unwritten = new Set<FileSystemFileHandle>()
    try {
      const { destination } = this
      const open = async (filename: string, mime: string, signal?: AbortSignal) => {
        if (signal) signals.push(signal)
        if (destination === `downloads`)
          return BROWSER_DOWNLOADS.open(filename, mime, signal)
        signal?.throwIfAborted()
        if (destination === `save-as`) {
          const handle = await save_file_dialog(filename, mime)
          unwritten.add(handle)
          signal?.throwIfAborted()
          return native_writer(signal, async (write) => {
            // writes go to a swap file until close, so a failed one leaves any old file intact
            await write(handle)
            unwritten.delete(handle)
          })
        }
        return open_in_folder(destination, filename, signal)
      }
      const context = { filename: this.filename.trim(), destination, open }
      const to_sink: FileExportContext[`open`] = async (filename, mime, signal) => {
        if (signal) signals.push(signal)
        signal?.throwIfAborted()
        return buffered_writer(
          (data) => sink?.({ filename, mime, data }, context),
          mime,
          signal,
        )
      }
      await task(sink ? { ...context, open: to_sink } : context)
    } catch (error) {
      if (
        error instanceof ExportCancelledError ||
        signals.some(({ aborted, reason }) => aborted && error === reason)
      )
        return
      this.error = to_error(error).message
      console.error(`Export ${this.filename} failed:`, error)
    } finally {
      // only awaited when needed: callers watching `busy` see it clear as soon as the task does
      if (unwritten.size > 0) await Promise.all([...unwritten].map(remove_if_empty))
      this.busy = false
    }
  }
}

// Thrown by `open` when the user dismisses its Save As dialog
export class ExportCancelledError extends Error {
  constructor(filename: string) {
    super(`Export of ${filename} cancelled`)
    this.name = 'ExportCancelledError'
  }
}

// Chromium creates a picked file when its dialog closes, so an export that fails or stops
// before writing would leave it empty. Only an empty one goes: a confirmed overwrite of an
// existing file keeps its old content until a write completes.
async function remove_if_empty(
  handle: FileSystemFileHandle & { remove?: () => Promise<void> },
) {
  try {
    if ((await handle.getFile()).size === 0) await handle.remove?.()
  } catch (error) {
    console.error(`Cannot remove empty ${handle.name}:`, error)
  }
}

// The file a native Save As dialog picks for `filename`, filtered to its extension and mime
async function save_file_dialog(
  filename: string,
  mime: string,
): Promise<FileSystemFileHandle> {
  const picker = file_pickers().save
  if (!picker) throw new Error(`This page cannot open a Save As dialog.`)
  const extension = /\.(?<ext>[\da-z]{1,15})$/i.exec(filename)?.groups?.ext
  const base_mime = mime.replace(/;.*/s, ``).trim()
  try {
    return await picker({
      id: PICKER_ID,
      suggestedName: filename,
      ...(extension &&
        base_mime && { types: [{ accept: { [base_mime]: [`.${extension}`] } }] }),
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === `AbortError`)
      throw new ExportCancelledError(filename)
    throw error
  }
}

async function open_in_folder(
  directory: FileSystemDirectoryHandle,
  filename: string,
  signal?: AbortSignal,
): Promise<FileWriter> {
  await assert_free(directory, filename)
  signal?.throwIfAborted()
  return native_writer(signal, async (write) => {
    // keyed by folder name, not identity: two pickers on one folder give distinct handles
    const key = `${directory.name}/${filename}`
    if (writing.has(key)) throw new Error(`${key} is already being exported.`)
    writing.add(key)
    try {
      await assert_free(directory, filename)
      const handle = await directory.getFileHandle(filename, { create: true })
      try {
        await write(handle)
      } catch (error) {
        // writes land on disk only on close, so a failed one leaves the empty file the
        // create made, which would block a retry. Remove it only while still empty: if
        // it has content, another program wrote it after our check.
        try {
          if ((await handle.getFile()).size === 0) await directory.removeEntry(filename)
          else console.error(`Kept ${key}: another program wrote it after our check`)
        } catch (cleanup_error) {
          console.error(`Cannot remove partial ${key}:`, cleanup_error)
        }
        throw error
      }
    } finally {
      writing.delete(key)
    }
  })
}
