import type { FileSystemCallbacks, serverFS } from 'tsrs/fs'

// The file system callbacks shared by every tsrs process: reads go to disk, writes fail.
// Callers add `fileExists` and `readFile` to serve their virtual files. Takes `serverFS`
// since markdown/check.ts loads the optional tsrs from the project it checks.
export const read_only_fs = (
  server_fs: typeof serverFS,
): Omit<FileSystemCallbacks, `fileExists` | `readFile`> => ({
  directoryExists: server_fs.useOS,
  getAccessibleEntries: server_fs.useOS,
  realpath: server_fs.useOS,
  stat: server_fs.useOS,
  writeFile: server_fs.error,
  removeFile: server_fs.error,
})
