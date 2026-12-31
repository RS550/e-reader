/**
 * Backup and restore. A backup is one file holding the database, the display settings and, for a full
 * backup, the books. The layout is a marker line and then, for each entry, the length of a small JSON
 * header, the header, and the bytes. (A zip would need everything in memory or stop at 4 GB.)
 * A backup file is treated as untrusted when it is read back.
 */
import { BrowserWindow, app, dialog } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ReaderDb } from './db/database'
import { bookFiles, storedPath } from './library'
import type { BackupKind, RestoreResult } from '../shared/types'

const MARKER = Buffer.from('E-READER BACKUP 1\n')
const ENTRY = /^(data\.db|settings\.json|books\/[0-9a-f]{64}(\.pdf|\.epub|\/\d{5}\.jpg))$/
const CHUNK = 1 << 20

interface Header {
  name: string
  size: number
}

async function writeAll(out: FileHandle, data: Buffer): Promise<void> {
  for (let done = 0; done < data.length; ) done += (await out.write(data, done, data.length - done)).bytesWritten
}

async function writeHeader(out: FileHandle, header: Header | null): Promise<void> {
  const json = Buffer.from(header ? JSON.stringify(header) : '')
  const length = Buffer.alloc(4)
  length.writeUInt32LE(json.length)
  await writeAll(out, Buffer.concat([length, json]))
}

async function addEntry(out: FileHandle, name: string, path: string): Promise<void> {
  const { size } = await stat(path)
  await writeHeader(out, { name, size })
  const source = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(CHUNK)
    for (let left = size; left > 0; ) {
      const { bytesRead } = await source.read(buffer, 0, Math.min(CHUNK, left))
      if (bytesRead === 0) throw new Error('A file changed while it was being backed up. Please try again.')
      await writeAll(out, buffer.subarray(0, bytesRead))
      left -= bytesRead
    }
  } finally {
    await source.close()
  }
}

export async function createBackup(
  db: ReaderDb,
  kind: BackupKind,
  settings: Record<string, string>,
  parent: BrowserWindow | null
): Promise<string | null> {
  const day = new Date().toLocaleDateString('en-CA') // YYYY-MM-DD
  const options = {
    title: kind === 'full' ? 'Back up everything' : 'Back up study data',
    defaultPath: join(app.getPath('documents'), `E-Reader ${kind === 'full' ? 'backup' : 'study data'} ${day}.ereaderbackup`),
    filters: [{ name: 'E-Reader backup', extensions: ['ereaderbackup'] }]
  }
  const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null

  const work = await mkdtemp(join(app.getPath('temp'), 'ereader-backup-'))
  // written beside the target and renamed at the end, so a failure never damages an earlier backup
  const part = `${result.filePath}.part`
  let skipped = 0
  try {
    db.copyTo(join(work, 'data.db'))
    await writeFile(join(work, 'settings.json'), JSON.stringify(settings))
    const out = await open(part, 'w')
    try {
      await writeAll(out, MARKER)
      await addEntry(out, 'data.db', join(work, 'data.db'))
      await addEntry(out, 'settings.json', join(work, 'settings.json'))
      if (kind === 'full') {
        for (const doc of db.listDocuments()) {
          const files = await bookFiles(db, doc.id)
          if (files.length === 0) skipped++
          for (const f of files) await addEntry(out, f.name, f.path)
        }
      }
      await writeHeader(out, null) // marks a complete file
      await out.sync()
    } finally {
      await out.close()
    }
    await rename(part, result.filePath)
  } finally {
    await rm(part, { force: true })
    await rm(work, { recursive: true, force: true })
  }
  const note = skipped ? ` ${skipped} book(s) with a missing file were saved without the file.` : ''
  return `Backup saved to ${result.filePath}.${note}`
}

/** Unpacks a backup into `folder`, checking every name and length on the way */
async function unpack(file: string, folder: string): Promise<void> {
  const source = await open(file, 'r')
  const damaged = new Error('That backup is incomplete or damaged.')
  try {
    let position = 0
    const read = async (length: number): Promise<Buffer> => {
      const buffer = Buffer.alloc(length)
      for (let done = 0; done < length; ) {
        const { bytesRead } = await source.read(buffer, done, length - done, position)
        if (bytesRead === 0) throw damaged
        done += bytesRead
        position += bytesRead
      }
      return buffer
    }
    const total = (await source.stat()).size
    if (total < MARKER.length || !(await read(MARKER.length)).equals(MARKER)) {
      throw new Error('That file is not an E-Reader backup.')
    }
    for (;;) {
      const length = (await read(4)).readUInt32LE()
      if (length === 0) return
      if (length > 1000) throw damaged
      const { name, size } = JSON.parse((await read(length)).toString()) as Header
      if (!ENTRY.test(name) || !Number.isInteger(size) || size < 0 || size > total - position) throw damaged
      const target = join(folder, ...name.split('/'))
      mkdirSync(dirname(target), { recursive: true })
      const out = await open(target, 'w')
      try {
        for (let left = size; left > 0; left -= Math.min(CHUNK, left)) await writeAll(out, await read(Math.min(CHUNK, left)))
      } finally {
        await out.close()
      }
    }
  } finally {
    await source.close()
  }
}

const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

/** Moves unpacked books into the library, if they are what their names say and are not there already */
async function placeBooks(folder: string): Promise<void> {
  const books = join(folder, 'books')
  if (!existsSync(books)) return
  for (const entry of await readdir(books, { withFileTypes: true })) {
    const [checksum, extension] = entry.name.split('.')
    const format = entry.isDirectory() ? 'images' : (extension as 'pdf' | 'epub')
    const from = join(books, entry.name)
    const to = storedPath(checksum, format)
    if (existsSync(to)) continue
    let actual: string
    if (format === 'images') {
      const hashes: string[] = []
      for (const page of (await readdir(from)).sort()) hashes.push(sha256(await readFile(join(from, page))))
      actual = sha256(`images:${hashes.join(',')}`)
    } else actual = sha256(await readFile(from))
    if (actual !== checksum) throw new Error('A book inside that backup is damaged.')
    await rename(from, to)
  }
}

export async function restoreBackup(db: ReaderDb, parent: BrowserWindow | null): Promise<RestoreResult | null> {
  const options = {
    title: 'Restore from backup',
    properties: ['openFile' as const],
    filters: [{ name: 'E-Reader backup', extensions: ['ereaderbackup'] }]
  }
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || !picked.filePaths[0]) return null
  const box = {
    type: 'question' as const,
    message: 'Restore this backup?',
    detail:
      'What is in the backup is added to your library. Nothing you have now is removed. Books, notes and marks you deleted since the backup was made will come back.',
    buttons: ['Restore', 'Cancel'],
    defaultId: 0,
    cancelId: 1
  }
  const { response } = parent ? await dialog.showMessageBox(parent, box) : await dialog.showMessageBox(box)
  if (response !== 0) return null

  // inside the app's own folder, so moving books into the library is a rename
  const work = await mkdtemp(join(app.getPath('userData'), 'restore-'))
  try {
    await unpack(picked.filePaths[0], work)
    if (!existsSync(join(work, 'data.db'))) throw new Error('That backup is incomplete or damaged.')
    const saved = new ReaderDb(join(work, 'data.db')) // brings an older backup up to date
    try {
      await placeBooks(work)
      const { ids, books, notes } = db.mergeFrom(saved)
      const settings: Record<string, string> = {}
      const raw = JSON.parse(await readFile(join(work, 'settings.json'), 'utf8').catch(() => '{}')) as object
      for (const [key, value] of Object.entries(raw)) {
        if (typeof value !== 'string') continue
        const perBook = /^tidy:(\d+)$/.exec(key) // book numbers can differ on this computer
        const id = perBook ? ids.get(Number(perBook[1])) : undefined
        settings[perBook && id ? `tidy:${id}` : key] = value
      }
      const missing = db.listDocuments().filter((d) => !existsSync(storedPath(db.getStoredFile(d.id)!.checksum, d.format))).length
      db.forgetFolderFiles() // so the books folder can reconnect files that were missing
      const waiting = missing ? ` ${missing} book(s) still need their file: add the same file to reconnect it.` : ''
      return { message: `Restored ${books} new book(s) and ${notes} note(s).${waiting}`, settings }
    } finally {
      saved.close()
    }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
