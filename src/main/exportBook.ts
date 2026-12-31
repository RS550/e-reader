/** Saving a copy of a book as a PDF or as pictures. The book itself is only read. */
import { BrowserWindow, app, dialog } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PDFDocument } from 'pdf-lib'
import type { ReaderDb } from './db/database'
import { bookFiles } from './library'
import { addPicturePage, drawMarks, loadPdf } from './pdfDoc'
import type { ExportPage } from '../shared/types'

const safeName = (title: string): string => title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 120) || 'book'

function bookOf(db: ReaderDb, id: number): { title: string; format: string } {
  const doc = db.listDocuments().find((d) => d.id === id)
  if (!doc) throw new Error('That book is no longer in the library.')
  return doc
}

async function askWhere(parent: BrowserWindow | null, title: string): Promise<string | null> {
  const options = {
    title: 'Export as PDF',
    defaultPath: join(app.getPath('documents'), `${safeName(title)} (copy).pdf`),
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  }
  const picked = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  return picked.canceled || !picked.filePath ? null : picked.filePath
}

/** Never write over the app's own copy of a book */
async function save(path: string, bytes: Uint8Array): Promise<string> {
  if (path.startsWith(app.getPath('userData'))) throw new Error('Choose a place outside the app’s own folder.')
  await writeFile(path, bytes)
  return path
}

/** A PDF book, or a book of pictures, with the given marks drawn on it */
export async function exportPdf(db: ReaderDb, id: number, marks: ExportPage[], parent: BrowserWindow | null): Promise<string | null> {
  const book = bookOf(db, id)
  const files = await bookFiles(db, id)
  if (!files.length) throw new Error('This book’s file is missing.')
  const path = await askWhere(parent, book.title)
  if (!path) return null

  let out: PDFDocument
  if (book.format === 'pdf') out = await loadPdf(await readFile(files[0].path))
  else {
    out = await PDFDocument.create()
    for (const f of files) await addPicturePage(out, await readFile(f.path))
  }
  const pages = out.getPages()
  for (const m of marks) if (pages[m.page - 1]) drawMarks(out, pages[m.page - 1], m)
  return save(path, await out.save())
}

/** An EPUB, already laid out as one web page, printed to PDF by a hidden window that cannot run scripts */
export async function exportEpubPdf(db: ReaderDb, id: number, html: string, parent: BrowserWindow | null): Promise<string | null> {
  const book = bookOf(db, id)
  const path = await askWhere(parent, book.title)
  if (!path) return null
  const work = await mkdtemp(join(app.getPath('userData'), 'print-'))
  const printer = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    const page = join(work, 'book.html')
    await writeFile(page, html)
    await printer.loadURL(pathToFileURL(page).href)
    const letter = ['US', 'CA', 'MX'].includes(app.getLocaleCountryCode())
    const pdf = await printer.webContents.printToPDF({ printBackground: true, pageSize: letter ? 'Letter' : 'A4' })
    return await save(path, pdf)
  } finally {
    printer.destroy()
    await rm(work, { recursive: true, force: true })
  }
}

// ---------- one picture per page ----------

let pictures: { folder: string } | null = null

/** Asks where, and makes a new folder there for the pictures */
export async function startPictures(db: ReaderDb, id: number, parent: BrowserWindow | null): Promise<string | null> {
  const book = bookOf(db, id)
  const options = {
    title: 'Choose where to put the folder of pictures',
    defaultPath: app.getPath('documents'),
    properties: ['openDirectory' as const, 'createDirectory' as const]
  }
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled || !picked.filePaths[0]) return null
  const base = join(picked.filePaths[0], `${safeName(book.title)} pages`)
  let folder = base
  for (let n = 2; existsSync(folder); n++) folder = `${base} ${n}`
  if (folder.startsWith(app.getPath('userData'))) throw new Error('Choose a place outside the app’s own folder.')
  mkdirSync(folder)
  pictures = { folder }
  return folder
}

export async function writePicture(page: number, bytes: Uint8Array): Promise<void> {
  if (!pictures) throw new Error('No export is in progress.')
  await writeFile(join(pictures.folder, `page-${String(page).padStart(4, '0')}.jpg`), bytes)
}
