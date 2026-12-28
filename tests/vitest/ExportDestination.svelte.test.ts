import {
  BROWSER_DOWNLOADS,
  FileExportState,
  set_download_handler,
  type DownloadHandler,
} from '#lib/browser/index.ts'
import ExportDestination from '#lib/ExportDestination.svelte'
import destination_source from '#lib/ExportDestination.svelte?raw'
import { tick } from 'svelte'
import { afterEach, assert, beforeEach, expect, test, vi } from 'vite-plus/test'
import { click, doc_query, fire_input, next_task, render } from './index.ts'

// a download handler observes downloads-destination saves without a module mock
const download = vi.fn<DownloadHandler>()
beforeEach(() => set_download_handler(download))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
const mount_pane = (state: FileExportState) => render(ExportDestination, { state })
// The folder button, whose accessible name must be its visible text (WCAG 2.5.3)
const folder_button = (): HTMLButtonElement | null => {
  const button = document.querySelector(`button`)
  if (!button) return null
  expect(button.textContent?.trim()).toBe(`Choose folder…`)
  expect(button.hasAttribute(`aria-label`)).toBe(false)
  return button
}
const radios = () => [
  ...document.querySelectorAll<HTMLInputElement>(`input[type="radio"]`),
]
const label_of = (input: HTMLInputElement) => input.parentElement?.textContent?.trim()
const radio = (label: string) => radios().find((input) => label_of(input) === label)
const checked = () =>
  radios()
    .filter((input) => input.checked)
    .map(label_of)

// A picked file or folder entry whose writes land in `chunks`
type Chunk = Uint8Array<ArrayBuffer>
const mock_file = (write_chunk: () => void = () => {}) => {
  const chunks: Chunk[] = []
  const [close, abort] = [vi.fn(), vi.fn()]
  const write = (chunk: Chunk) => {
    write_chunk()
    chunks.push(chunk)
  }
  const createWritable = vi.fn(
    async () => new WritableStream<Chunk>({ write, close, abort }),
  )
  return { chunks, close, abort, createWritable }
}

// happy-dom ignores nested CSS, so this reads the rules: the file name takes the pane field
// size (as ExportPanel's DPI box does) and "Save to" starts where "File name" does
test(`file name field shares the pane field size; the legend is not indented`, () => {
  expect(destination_source).toMatch(
    /input \{[^}]*font: inherit;\s*font-size: var\(--pane-field-size, 1em\);/,
  )
  expect(destination_source).toMatch(/legend \{\s*float: left;\s*padding: 0;/)
})

// exports run outside a pane write as a pane's downloads destination does, abort included
test.each([
  [`never`, [`hello`]],
  [`before open`, []],
  [`before write`, []],
])(`BROWSER_DOWNLOADS aborted %s saves %j`, async (abort_at, saved) => {
  const controller = new AbortController()
  const reason = new Error(`stopped`)
  const save = async () => {
    if (abort_at === `before open`) controller.abort(reason)
    const write = await BROWSER_DOWNLOADS.open(
      `notes.txt`,
      `text/plain`,
      controller.signal,
    )
    if (abort_at === `before write`) controller.abort(reason)
    await write(`hello`)
  }
  if (saved.length) await save()
  else await expect(save()).rejects.toBe(reason)
  expect(download.mock.calls.map(([data]) => data)).toEqual(saved)
})

test.each([`downloads`, `sink`] as const)(
  `%s receives a complete streamed file`,
  async (mode) => {
    const state = new FileExportState(() => `run`)
    await state.run(
      async ({ open }) => {
        const write = await open(`run.xyz`, `chemical/x-xyz`)
        const bytes = new TextEncoder().encode(`atom data`)
        const scratch = new Uint8Array(1)
        let idx = 0
        const stream = new ReadableStream<Chunk>(
          {
            pull(controller) {
              if (idx === bytes.length) return controller.close()
              scratch[0] = bytes[idx++]
              controller.enqueue(scratch)
            },
          },
          { highWaterMark: 0 },
        )
        // A stream from another realm has a different constructor.
        if (mode === `sink`) vi.stubGlobal(`ReadableStream`, vi.fn())
        await write(stream)
      },
      mode === `sink`
        ? ({ data, filename, mime }) => download(data, filename, mime)
        : undefined,
    )
    const [[file]] = download.mock.calls
    assert(file instanceof Blob)
    expect(file.type).toBe(`chemical/x-xyz`)
    expect(await file.text()).toBe(`atom data`)
  },
)

test(`filename follows the source until edited, then keeps the typed name`, async () => {
  let source = $state(`initial`)
  const export_state = new FileExportState(() => source)
  mount_pane(export_state)
  const input = doc_query<HTMLInputElement>(`input`)
  expect(input.value).toBe(`initial`)
  source = `changed`
  await tick()
  expect(input.value).toBe(`changed`)
  await fire_input(input, `My movie`, `input`)
  source = `frame 2`
  await tick()
  expect(input.value).toBe(`My movie`)
  await export_state.run(async ({ filename, open }) => {
    expect(export_state.disabled).toBe(true)
    return (await open(`${filename}.csv`, `text/csv`))(`contents`)
  })
  expect(export_state.disabled).toBe(false)
  expect(download).toHaveBeenCalledExactlyOnceWith(`contents`, `My movie.csv`, `text/csv`)
})

test.each([``, `..`, ` .`, ` .. `, `folder/file`, `folder\\file`, `bad\0name`])(
  `the file name %j shows its own alert and never starts an export`,
  async (invalid) => {
    const export_state = new FileExportState(() => `initial`)
    mount_pane(export_state)
    export_state.filename = invalid
    const task = vi.fn()
    await export_state.run(task)
    await tick()
    expect(doc_query(`[role="alert"]`).textContent).toMatch(/^Enter a/)
    expect(export_state.disabled).toBe(true)
    expect(task).not.toHaveBeenCalled()
  },
)

// Without a usable picker there is no destination row: its button could never work and its
// label could name the wrong place under a host's download handler. A frame cross-origin to
// the top page (a VS Code webview) has the pickers but may not use them.
test.each([`no pickers`, `a cross-origin frame`])(`%s offers no destination`, (page) => {
  if (page !== `no pickers`) {
    vi.stubGlobal(`showDirectoryPicker`, vi.fn())
    vi.stubGlobal(`showSaveFilePicker`, vi.fn())
    vi.stubGlobal(`top`, {
      get location() {
        throw new DOMException(`Blocked`, `SecurityError`)
      },
    })
  }
  mount_pane(new FileExportState(() => `initial`))
  expect([folder_button(), radios()]).toEqual([null, []])
  expect(document.body.textContent).not.toContain(`Browser downloads`)
})

test(`the Save As radio picks its destination, without a folder button`, async () => {
  vi.stubGlobal(`showSaveFilePicker`, vi.fn())
  const export_state = new FileExportState(() => `chart`)
  mount_pane(export_state)
  expect([folder_button(), checked()]).toEqual([null, [`Downloads`]])
  for (const [label, destination] of [
    [`Ask each time`, `save-as`],
    [`Downloads`, `downloads`],
  ]) {
    await click(radio(label))
    expect([export_state.destination, checked()]).toEqual([destination, [label]])
  }
})

test(`a chosen folder survives a cancelled picker, other destinations and a closed pane`, async () => {
  const directory = { name: `Movies` }
  const picker = vi.fn().mockResolvedValue(directory)
  vi.stubGlobal(`showDirectoryPicker`, picker)
  const export_state = new FileExportState(() => `My movie`)
  const unmount_pane = mount_pane(export_state)
  await click(folder_button())
  await next_task()
  expect([export_state.destination, checked()]).toEqual([directory, [`Movies/`]])
  expect(picker).toHaveBeenCalledExactlyOnceWith({
    id: `file-export`,
    mode: `readwrite`,
    startIn: `downloads`,
  })
  picker.mockRejectedValueOnce(new DOMException(`Cancelled`, `AbortError`))
  await click(folder_button())
  await next_task()
  expect(picker).toHaveBeenCalledTimes(2)
  expect([export_state.destination, export_state.error]).toEqual([directory, ``])

  await click(radio(`Downloads`))
  expect([export_state.destination, checked()]).toEqual([`downloads`, [`Downloads`]])
  await click(radio(`Movies/`))
  expect(export_state.destination).toBe(directory)

  // reopened on the same state, the folder is still checked, or one radio away
  await unmount_pane()
  const unmount_reopened = mount_pane(export_state)
  expect(checked()).toEqual([`Movies/`])
  await click(radio(`Downloads`))
  await unmount_reopened()
  mount_pane(export_state)
  expect(checked()).toEqual([`Downloads`])
  await click(radio(`Movies/`))
  expect(export_state.destination).toBe(directory)
})

const folder_file = `My movie.mp4`
test.each([
  [`success`, ``, 1, true, 1, [], 0],
  [`exists`, `already exists`, 0, false, 0, [], 1],
  [`denied`, `permission denied`, 0, false, 0, [], 1],
  // a failed write removes the empty file it created, so retrying under the same name works
  [`write-error`, `Disk full`, 1, true, 0, [[folder_file]], 1],
  [`cancel-write`, ``, 1, true, 0, [[folder_file]], 0], // the task's own abort: quiet
  // another program creates the name after prepare's check, or fills the empty file we
  // created: that file is kept, which is logged on top of the export error
  [`created-meanwhile`, `already exists`, 1, false, 0, [], 1],
  [`written-meanwhile`, `Disk full`, 1, true, 0, [], 2],
  [`concurrent`, `already being exported`, 1, true, 1, [], 1],
] as const)(
  `folder export, %s: error %j, %i encoded, created=%s, %i completed, removes %j, logs %i`,
  async (outcome, error_message, encoded, created, completed, removed, logged) => {
    const error_spy = vi.spyOn(console, `error`).mockImplementation(() => {})
    const controller = new AbortController()
    const file = mock_file(() => {
      if (outcome === `write-error` || outcome === `written-meanwhile`)
        throw new Error(`Disk full`)
      if (outcome === `cancel-write`) controller.abort(new Error(`Cancelled`))
    })
    let lookups = 0
    const get_file = vi.fn(async (_name: string, options?: { create?: boolean }) => {
      if (outcome === `denied`)
        throw new DOMException(`Folder permission denied`, `NotAllowedError`)
      const exists =
        outcome === `exists` || (outcome === `created-meanwhile` && lookups++ > 0)
      if (!options?.create && !exists) throw new DOMException(`Missing`, `NotFoundError`)
      const content = outcome === `written-meanwhile` ? [`other`] : []
      return { ...file, getFile: async () => new File(content, ``) }
    })
    const remove_entry = vi.fn(async () => {})
    const export_state = new FileExportState(() => `My movie`)
    const directory = {
      name: `Movies`,
      getFileHandle: get_file,
      removeEntry: remove_entry,
    } as unknown as FileSystemDirectoryHandle
    Object.assign(export_state, { destination: directory, folder: directory })

    const cancel = vi.fn()
    const encode = vi.fn(() => new Blob([`encoded video`], { type: `video/mp4` }))
    await export_state.run(async ({ filename, open }) => {
      const write = await open(`${filename}.mp4`, `video/mp4`, controller.signal)
      const blob = encode()
      // same-name writes started together: the second must not reopen the first's file
      const writes = outcome === `concurrent` ? [write(blob)] : []
      writes.push(
        write(
          outcome === `created-meanwhile` ? new ReadableStream<Chunk>({ cancel }) : blob,
        ),
      )
      for (const result of await Promise.allSettled(writes))
        if (result.status === `rejected`) throw result.reason
    })
    expect(download).not.toHaveBeenCalled()
    expect(export_state.busy).toBe(false)
    if (error_message) expect(export_state.error).toContain(error_message)
    else expect(export_state.error).toBe(``)
    expect(error_spy).toHaveBeenCalledTimes(logged)
    expect(encode).toHaveBeenCalledTimes(encoded)
    const create_calls = get_file.mock.calls.filter(([, options]) => options?.create)
    expect(create_calls).toEqual(created ? [[folder_file, { create: true }]] : [])
    expect(cancel).toHaveBeenCalledTimes(outcome === `created-meanwhile` ? 1 : 0)
    expect(file.close).toHaveBeenCalledTimes(completed)
    expect(file.abort).toHaveBeenCalledTimes(outcome === `cancel-write` ? 1 : 0)
    if (completed) expect(await new Blob(file.chunks).text()).toBe(`encoded video`)
    expect(remove_entry.mock.calls).toEqual(removed)
    // a failure neither redirects the next export nor forgets the folder
    expect(export_state.destination).toBe(directory)
    expect(export_state.folder).toBe(directory)
  },
)

// Save As asks for every file before it is encoded: the browser confirms overwrites, and a
// dismissed dialog or an aborted export ends it quietly. A picked file left empty by a failed
// or stopped export is removed, a written one kept.
test.each([
  [`success`, `chart.csv`, `text/csv;charset=utf-8`, ``, 1, 1, 0],
  [`no extension`, `README`, `text/plain`, ``, 1, 1, 0],
  [`dialog dismissed`, `chart.csv`, `text/csv`, ``, 0, 0, 0],
  [`aborted`, `chart.csv`, `text/csv`, ``, 1, 0, 1],
  [`write error`, `chart.csv`, `text/csv`, `Disk full`, 1, 1, 1],
  [`permission lost`, `chart.csv`, `text/csv`, `Permission lost`, 1, 1, 1],
  [`locked during setup`, `chart.csv`, `text/csv`, `Export stream is locked`, 1, 1, 1],
  [`locked stream`, `chart.csv`, `text/csv`, `Export stream is locked`, 1, 0, 1],
  [`stream error`, `chart.csv`, `text/csv`, `Read failed`, 1, 1, 1],
  // an AbortError that is neither the dialog's nor the task's signal is a real failure
  [`encoder abort`, `chart.csv`, `text/csv`, `Encoder gave up`, 1, 0, 1],
] as const)(
  `Save As export, %s of %s as %s: error %j, %i encoded, %i opened, %i removed`,
  async (outcome, filename, mime, error_message, encoded, opened, removed) => {
    const error_spy = vi.spyOn(console, `error`).mockImplementation(() => {})
    const file = mock_file(() => {
      if (outcome === `write error`) throw new Error(`Disk full`)
    })
    const cancel = vi.fn()
    const stream = new ReadableStream<Chunk>({ cancel })
    const failure = new Error(`Permission lost`)
    if (outcome === `permission lost`) file.createWritable.mockRejectedValueOnce(failure)
    if (outcome === `locked during setup`)
      file.createWritable.mockImplementationOnce(async () => {
        stream.getReader()
        return new WritableStream<Chunk>({ abort: file.abort })
      })
    const handle = {
      ...file,
      name: filename,
      // a picked file exists, empty, until a write completes
      getFile: vi.fn(async () => new File(file.chunks, filename)),
      remove: vi.fn(async () => {}),
    }
    const picker = vi.fn(async () => {
      if (outcome === `dialog dismissed`)
        throw new DOMException(`The user aborted a request.`, `AbortError`)
      return handle
    })
    vi.stubGlobal(`showSaveFilePicker`, picker)
    const export_state = new FileExportState(() => `chart`)
    export_state.destination = `save-as`
    const controller = new AbortController()
    const encode = vi.fn(() => {
      if (outcome === `encoder abort`)
        throw new DOMException(`Encoder gave up`, `AbortError`)
      if (outcome === `locked stream`) stream.getReader()
      if (
        [`permission lost`, `aborted`, `locked during setup`, `locked stream`].includes(
          outcome,
        )
      )
        return stream
      if (outcome === `stream error`)
        return new ReadableStream<Chunk>({
          pull() {
            throw new Error(`Read failed`)
          },
        })
      return `a,b`
    })
    await export_state.run(async ({ open }) => {
      const write = await open(filename, mime, controller.signal)
      if (outcome === `aborted`) controller.abort()
      await write(encode())
    })
    const extension = filename.split(`.`)[1]
    expect(picker).toHaveBeenCalledExactlyOnceWith({
      id: `file-export`,
      suggestedName: filename,
      ...(extension && {
        types: [{ accept: { [mime.split(`;`)[0]]: [`.${extension}`] } }],
      }),
    })
    expect(export_state.error).toBe(error_message)
    expect(error_spy).toHaveBeenCalledTimes(error_message ? 1 : 0)
    expect(encode).toHaveBeenCalledTimes(encoded)
    expect(handle.createWritable).toHaveBeenCalledTimes(opened)
    if (opened && !error_message) expect(await new Blob(file.chunks).text()).toBe(`a,b`)
    expect(handle.remove).toHaveBeenCalledTimes(removed)
    expect(handle.abort).toHaveBeenCalledTimes(
      outcome === `stream error` || outcome === `locked during setup` ? 1 : 0,
    )
    if (outcome === `permission lost`)
      expect(cancel).toHaveBeenCalledExactlyOnceWith(failure)
    else if (outcome === `aborted`)
      expect(cancel).toHaveBeenCalledExactlyOnceWith(controller.signal.reason)
    else expect(cancel).not.toHaveBeenCalled()
    expect(download).not.toHaveBeenCalled()
  },
)

// no dialog opens, and an abort through the signal handed to `open` stays as silent as with a
// real destination
test(`a sink takes the files in place of the destination`, async () => {
  const picker = vi.fn()
  vi.stubGlobal(`showSaveFilePicker`, picker)
  const export_state = new FileExportState(() => `figure`)
  export_state.destination = `save-as`
  const sink = vi.fn()
  const controller = new AbortController()
  await export_state.run(async ({ open }) => {
    const write = await open(`figure.cif`, `chemical/x-cif`, controller.signal)
    await write(`data`)
    controller.abort()
    await open(`second.cif`, `chemical/x-cif`, controller.signal)
  }, sink)
  expect(sink).toHaveBeenCalledExactlyOnceWith(
    { filename: `figure.cif`, mime: `chemical/x-cif`, data: `data` },
    expect.objectContaining({ filename: `figure`, destination: `save-as` }),
  )
  expect([export_state.error, picker.mock.calls]).toEqual([``, []])
})
