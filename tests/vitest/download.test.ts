import {
  blob_to_data_url,
  download,
  set_download_handler,
  type DownloadData,
} from '#lib/browser/index.ts'
import { expect, onTestFinished, test, vi } from 'vite-plus/test'

// fake timers hold the deferred revoke until the test advances them; the click may throw
const stub = (click = () => {}) => {
  vi.useFakeTimers()
  return {
    create: vi.spyOn(URL, `createObjectURL`).mockReturnValue(`blob:file`),
    revoke: vi.spyOn(URL, `revokeObjectURL`).mockImplementation(() => {}),
    click: vi.spyOn(HTMLAnchorElement.prototype, `click`).mockImplementation(click),
  }
}

test.each([
  [`text`, `a,b`, `a,b`],
  [`ArrayBuffer`, new TextEncoder().encode(`buf`).buffer, `buf`],
  [`Uint8Array`, new TextEncoder().encode(`bytes`), `bytes`],
  [`Blob`, new Blob([`blob`]), `blob`],
] as [string, DownloadData, string][])(
  `download saves %s through a detached anchor and revokes the URL after the click`,
  async (_kind, data, text) => {
    const { create, revoke, click } = stub()
    download(data, `out.csv`, `text/csv`)
    const blob = create.mock.calls[0][0] as Blob
    expect([await blob.text(), blob.type]).toEqual([text, `text/csv`])
    const { download: name, isConnected } = click.mock.instances[0] as HTMLAnchorElement
    expect([name, isConnected, revoke.mock.calls.length]).toEqual([`out.csv`, false, 0])
    await vi.advanceTimersByTimeAsync(0)
    expect(revoke).toHaveBeenCalledWith(`blob:file`)
  },
)

test(`download still revokes the URL when the click throws`, async () => {
  const { revoke } = stub(() => {
    throw new Error(`click failed`)
  })
  expect(() => download(`content`, `test.txt`, `text/plain`)).toThrow(`click failed`)
  await vi.advanceTimersByTimeAsync(0)
  expect(revoke).toHaveBeenCalledExactlyOnceWith(`blob:file`)
})

test(`download goes through the host's download handler until it is disposed`, () => {
  const [first, second] = [vi.fn(), vi.fn()]
  const dispose_first = set_download_handler(first)
  onTestFinished(dispose_first) // a failed assertion must not leak the handler into other files
  const { create } = stub()
  download(`{}`, `data.json`, `application/json`)
  expect(first).toHaveBeenCalledExactlyOnceWith(`{}`, `data.json`, `application/json`)
  expect(create).not.toHaveBeenCalled()
  // a stale disposer leaves the handler that replaced it
  const dispose_second = set_download_handler(second)
  onTestFinished(dispose_second)
  dispose_first()
  download(`{}`, `data.json`, `application/json`)
  expect(second).toHaveBeenCalledOnce()
  dispose_second()
  download(`{}`, `data.json`, `application/json`)
  expect([first, second, create].map((fn) => fn.mock.calls.length)).toEqual([1, 1, 1])
})

test(`blob_to_data_url encodes the blob as base64 with its type`, async () => {
  const url = await blob_to_data_url(new Blob([`hi`], { type: `text/plain` }))
  expect(url).toBe(`data:text/plain;base64,${btoa(`hi`)}`)
})
