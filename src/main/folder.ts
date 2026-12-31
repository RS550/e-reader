/** The books folder: new PDFs, EPUBs and pictures put there appear in the library. Files are only ever read. */
import { BrowserWindow, app, dialog } from 'electron'
import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, extname, join, resolve, sep } from 'node:path'
import type { ReaderDb } from './db/database'
import { addFile, addImages, byPageNumber, replaceImages } from './library'
import type { ImportSummary } from '../shared/types'

const SETTING = 'booksFolder'
const MAX_DEPTH = 4
const MAX_ITEMS = 2000
/** A file changed this recently may still be arriving */
const SETTLE_MS = 4000

export const booksFolder = (db: ReaderDb): string | null => db.getSetting(SETTING)

export async function chooseBooksFolder(db: ReaderDb, parent: BrowserWindow | null): Promise<string | null> {
  const options = { title: 'Choose your books folder', properties: ['openDirectory' as const, 'createDirectory' as const] }
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || !picked.filePaths[0]) return booksFolder(db)
  db.setSetting(SETTING, picked.filePaths[0])
  db.forgetFolderFiles() // choosing a folder again brings back anything removed from it
  return picked.filePaths[0]
}

export function stopBooksFolder(db: ReaderDb): void {
  db.setSetting(SETTING, null)
  db.forgetFolderFiles()
}

/** One book to be: a single file, or a subfolder of pictures */
interface Item {
  path: string
  files: string[]
  isFolder: boolean
}

async function find(dir: string, depth: number, items: Item[]): Promise<void> {
  if (depth > MAX_DEPTH || items.length >= MAX_ITEMS) return
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const files = entries.filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => join(dir, e.name))
  const books = files.filter((f) => ['.pdf', '.epub'].includes(extname(f).toLowerCase()))
  const pictures = files.filter((f) => ['.jpg', '.jpeg'].includes(extname(f).toLowerCase())).sort(byPageNumber)

  for (const f of books) items.push({ path: f, files: [f], isFolder: false })
  if (depth > 0 && books.length === 0 && pictures.length > 1) {
    items.push({ path: dir, files: pictures, isFolder: true })
  } else if (depth === 0 || books.length === 0) {
    // (a picture beside a book is its cover, not another book)
    for (const f of pictures) items.push({ path: f, files: [f], isFolder: false })
  }
  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith('.')) await find(join(dir, e.name), depth + 1, items)
  }
}

let running: Promise<ImportSummary> | null = null

export function scanBooksFolder(db: ReaderDb): Promise<ImportSummary> {
  running ??= scan(db).finally(() => (running = null))
  return running
}

async function scan(db: ReaderDb): Promise<ImportSummary> {
  const summary: ImportSummary = { added: 0, duplicates: 0, failed: [], openId: null }
  const root = booksFolder(db)
  if (!root || !existsSync(root)) return summary
  const items: Item[] = []
  await find(root, 0, items)
  const own = resolve(app.getPath('userData')) + sep

  for (const item of items) {
    if ((resolve(item.path) + sep).startsWith(own)) continue // never the app's own copies
    try {
      let size = 0
      let newest = 0
      for (const f of item.files) {
        const s = await stat(f)
        size += s.size
        newest = Math.max(newest, s.mtimeMs)
      }
      const signature = `${item.files.length}:${size}:${Math.round(newest)}`
      const seen = db.getFolderFile(item.path)
      if (seen?.signature === signature || Date.now() - newest < SETTLE_MS) continue
      let documentId: number | null = null
      try {
        // more pages scanned into a folder update that book, keeping its notes
        const outcome =
          item.isFolder && seen?.documentId
            ? await replaceImages(db, seen.documentId, item.files)
            : item.isFolder
              ? await addImages(db, item.files, basename(item.path))
              : await addFile(db, item.path)
        documentId = outcome.id
        if (!outcome.duplicate) summary.added++
      } catch (e) {
        summary.failed.push({ fileName: basename(item.path), reason: e instanceof Error ? e.message : String(e) })
      }
      db.setFolderFile(item.path, signature, documentId)
    } catch {
      // vanished or locked while we looked; it will be tried again
    }
  }
  return summary
}
