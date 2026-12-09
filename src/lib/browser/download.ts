// Save data as a file from the browser, plus a blob-to-data-URL reader for inlining assets.

export type DownloadData = string | Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>

export type DownloadHandler = (data: DownloadData, filename: string, type: string) => void

let download_handler: DownloadHandler | undefined
// Route download() and every downloads export to a host that saves files itself (e.g. a VS Code
// webview). The disposer restores browser downloads unless another handler replaced this one.
export const set_download_handler = (handler: DownloadHandler): (() => void) => {
  download_handler = handler
  return () => {
    if (download_handler === handler) download_handler = undefined
  }
}

// Download data to a file through the host's handler if one is set, else a browser download
export const download = (data: DownloadData, filename: string, type: string): void => {
  if (download_handler) return download_handler(data, filename, type)
  const link = document.createElement(`a`)
  const url = URL.createObjectURL(new Blob([data], { type }))
  link.href = url
  link.download = filename
  // A detached anchor keeps its synthetic click away from document-level dismissal handlers.
  try {
    link.click()
  } finally {
    // deferred: some browsers resolve the blob URL after click() returns
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

// Base64 data URL of a blob (FileReader streams it; a fromCharCode spread overflows on big ones)
export const blob_to_data_url = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener(`load`, () => resolve(reader.result as string))
    reader.addEventListener(`error`, () =>
      reject(new Error(`Failed to read blob`, { cause: reader.error })),
    )
    reader.readAsDataURL(blob)
  })
