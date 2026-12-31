import { app, dialog, BrowserWindow } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { copyFile, readFile, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { ReaderDb } from './db/database'
import type { DocumentFormat, ImportSummary } from '../shared/types'

const MAX_BOOK_BYTES = 500 * 1024 * 1024
const MAX_IMAGE_BYTES = 50 * 1024 * 1024

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg']

function libraryDir(): string {
  const dir = join(app.getPath('userData'), 'library')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Books are stored under their checksum, so the renderer can never name a path.
 * PDF and EPUB are single files; an image book is a folder of numbered images.
 */
export function storedPath(checksum: string, format: DocumentFormat): string {
  if (!/^[0-9a-f]{64}$/.test(checksum)) throw new Error('Bad checksum')
  return join(libraryDir(), format === 'images' ? checksum : `${checksum}.${format}`)
}

const imageName = (page: number): string => `${String(page).padStart(5, '0')}.jpg`

const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

async function readChecked(path: string, limit: number): Promise<Buffer> {
  if ((await stat(path)).size > limit) throw new Error('That file is too large to import.')
  return readFile(path)
}

/** Checks the file really is what its extension says */
function sniff(bytes: Buffer, ext: string): DocumentFormat {
  if (ext === '.pdf') {
    if (bytes.subarray(0, 1024).includes('%PDF-')) return 'pdf'
    throw new Error('That file does not look like a PDF.')
  }
  if (ext === '.epub') {
    if (bytes.subarray(0, 2).toString('latin1') === 'PK' && bytes.includes('META-INF/container.xml')) return 'epub'
    throw new Error('That file does not look like an EPUB.')
  }
  if (IMAGE_EXTENSIONS.includes(ext)) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'images'
    throw new Error('That file does not look like a JPG image.')
  }
  throw new Error('Only PDF, EPUB and JPG files can be added.')
}

type Outcome = { id: number; duplicate: boolean }

export async function addFile(db: ReaderDb, source: string): Promise<Outcome> {
  const bytes = await readChecked(source, MAX_BOOK_BYTES)
  const format = sniff(bytes, extname(source).toLowerCase())
  if (format === 'images') return addImages(db, [source], basename(source, extname(source)))

  const checksum = sha256(bytes)
  const existing = db.findDocumentByChecksum(checksum)
  // a restored book can be waiting for its file
  if (existing && existsSync(storedPath(checksum, format))) return { id: existing.id, duplicate: true }
  await copyFile(source, storedPath(checksum, format))
  if (existing) return { id: existing.id, duplicate: false }
  const doc = db.addDocument({
    title: basename(source, extname(source)),
    format,
    fileName: basename(source),
    checksum,
    pageCount: 0 // filled in the first time it is opened
  })
  return { id: doc.id, duplicate: false }
}

async function imagesChecksum(sources: string[]): Promise<string> {
  const hashes: string[] = []
  for (const source of sources) {
    const bytes = await readChecked(source, MAX_IMAGE_BYTES)
    if (sniff(bytes, extname(source).toLowerCase()) !== 'images') throw new Error('Only JPG files can be combined.')
    hashes.push(sha256(bytes))
  }
  return sha256(`images:${hashes.join(',')}`)
}

async function copyImages(sources: string[], checksum: string): Promise<void> {
  const folder = storedPath(checksum, 'images')
  mkdirSync(folder, { recursive: true })
  for (let i = 0; i < sources.length; i++) await copyFile(sources[i], join(folder, imageName(i + 1)))
}

/** One image book from one or more JPG files, in the order given */
export async function addImages(db: ReaderDb, sources: string[], title: string): Promise<Outcome> {
  const checksum = await imagesChecksum(sources)
  const existing = db.findDocumentByChecksum(checksum)
  if (existing && existsSync(storedPath(checksum, 'images'))) return { id: existing.id, duplicate: true }
  await copyImages(sources, checksum)
  if (existing) return { id: existing.id, duplicate: false }
  const doc = db.addDocument({
    title,
    format: 'images',
    fileName: basename(sources[0]),
    checksum,
    pageCount: sources.length
  })
  return { id: doc.id, duplicate: false }
}

/** Gives an image book a new set of pages. Its notes and marks stay with their page numbers. */
export async function replaceImages(db: ReaderDb, id: number, sources: string[]): Promise<Outcome> {
  const file = db.getStoredFile(id)
  const checksum = await imagesChecksum(sources)
  if (file?.format !== 'images' || file.checksum === checksum || db.findDocumentByChecksum(checksum)) {
    return addImages(db, sources, basename(dirname(sources[0])))
  }
  await copyImages(sources, checksum)
  db.replaceContent(id, checksum, sources.length)
  await rm(storedPath(file.checksum, 'images'), { recursive: true, force: true })
  return { id, duplicate: false }
}

/** The stored files of a book, with the names they have in a backup. Empty if the book's file is missing. */
export async function bookFiles(db: ReaderDb, id: number): Promise<{ name: string; path: string }[]> {
  const file = db.getStoredFile(id)
  if (!file) return []
  const path = storedPath(file.checksum, file.format)
  if (!existsSync(path)) return []
  if (file.format !== 'images') return [{ name: `books/${file.checksum}.${file.format}`, path }]
  const pages = (await readdir(path)).sort()
  return pages.map((p) => ({ name: `books/${file.checksum}/${p}`, path: join(path, p) }))
}

export function hasFile(db: ReaderDb, id: number): boolean {
  const file = db.getStoredFile(id)
  return !!file && existsSync(storedPath(file.checksum, file.format))
}

export const byPageNumber = (a: string, b: string): number =>
  basename(a).localeCompare(basename(b), undefined, { numeric: true, sensitivity: 'base' })

export async function addBooks(db: ReaderDb, parent: BrowserWindow | null): Promise<ImportSummary | null> {
  const options = {
    title: 'Add books',
    properties: ['openFile' as const, 'multiSelections' as const],
    filters: [{ name: 'Books and pages (PDF, EPUB, JPG)', extensions: ['pdf', 'epub', 'jpg', 'jpeg'] }]
  }
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return null
  return importPaths(db, parent, result.filePaths)
}

export async function importPaths(db: ReaderDb, parent: BrowserWindow | null, paths: string[]): Promise<ImportSummary> {
  const summary: ImportSummary = { added: 0, duplicates: 0, failed: [], openId: null }
  const ids: number[] = []
  const record = (o: Outcome): void => {
    ids.push(o.id)
    if (o.duplicate) summary.duplicates++
    else summary.added++
  }
  const attempt = async (fileName: string, run: () => Promise<Outcome>): Promise<void> => {
    try {
      record(await run())
    } catch (e) {
      summary.failed.push({ fileName, reason: e instanceof Error ? e.message : String(e) })
    }
  }

  // page files sort the way people number them: 2 before 10
  const images = paths
    .filter((p) => IMAGE_EXTENSIONS.includes(extname(p).toLowerCase()))
    .sort(byPageNumber)
  let others = paths.filter((p) => !images.includes(p))

  if (images.length > 1) {
    const box = {
      type: 'question' as const,
      message: `You chose ${images.length} images.`,
      detail: 'Should they be the pages of one book (in file name order), or separate books?',
      buttons: ['One book', 'Separate books', 'Skip the images'],
      defaultId: 0,
      cancelId: 2
    }
    const { response } = parent ? await dialog.showMessageBox(parent, box) : await dialog.showMessageBox(box)
    if (response === 0) {
      const title = basename(dirname(images[0])) || basename(images[0], extname(images[0]))
      await attempt(`${images.length} images`, () => addImages(db, images, title))
    } else if (response === 1) others = [...others, ...images]
  } else {
    others = [...others, ...images]
  }

  for (const p of others) await attempt(basename(p), () => addFile(db, p))
  if (ids.length === 1 && summary.failed.length === 0) summary.openId = ids[0]
  return summary
}

export async function readDocumentData(db: ReaderDb, id: number, page: number): Promise<Uint8Array> {
  const file = db.getStoredFile(id)
  if (!file) throw new Error(`No document with id ${id}`)
  const path = storedPath(file.checksum, file.format)
  const buf = await readFile(file.format === 'images' ? join(path, imageName(page)) : path)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

export async function removeDocument(db: ReaderDb, id: number): Promise<void> {
  const file = db.getStoredFile(id)
  if (!file) return
  db.deleteDocument(id)
  await rm(storedPath(file.checksum, file.format), { recursive: true, force: true })
}
