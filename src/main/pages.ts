/**
 * Adding, moving and removing pages of a PDF or picture book. The app's own copy is rebuilt under its new
 * checksum, and notes, marks, bookmarks and contents move with their pages. Files you added are never changed.
 */
import { BrowserWindow, dialog } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import type { ReaderDb } from './db/database'
import { bookFiles, byPageNumber, storedPath } from './library'
import { addPicturePage, loadPdf } from './pdfDoc'
import type { PageSource, PickedFile } from '../shared/types'

const MAX_FILE = 200 * 1024 * 1024
const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex')

/** Files chosen for adding, held here so the screen code never names a path */
const staged = new Map<string, { kind: 'pdf' | 'jpg'; bytes: Buffer }>()
let counter = 0

export async function pickPages(parent: BrowserWindow | null): Promise<PickedFile[]> {
  const options = {
    title: 'Add pages',
    properties: ['openFile' as const, 'multiSelections' as const],
    filters: [{ name: 'Pages (JPG, PDF)', extensions: ['jpg', 'jpeg', 'pdf'] }]
  }
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  if (picked.canceled) return []
  const out: PickedFile[] = []
  for (const path of [...picked.filePaths].sort(byPageNumber)) {
    const name = basename(path)
    if ((await stat(path)).size > MAX_FILE) throw new Error(`${name} is too large to add.`)
    const bytes = await readFile(path)
    const isPdf = extname(path).toLowerCase() === '.pdf'
    if (isPdf ? !bytes.subarray(0, 1024).includes('%PDF-') : !(bytes[0] === 0xff && bytes[1] === 0xd8)) {
      throw new Error(`${name} does not look like a ${isPdf ? 'PDF' : 'JPG'}.`)
    }
    const pages = isPdf ? (await loadPdf(bytes)).getPageCount() : 1
    const id = `file-${++counter}`
    staged.set(id, { kind: isPdf ? 'pdf' : 'jpg', bytes })
    out.push({ id, name, kind: isPdf ? 'pdf' : 'jpg', pages, bytes })
  }
  return out
}

export const forgetPicked = (): void => staged.clear()

/** `plan` is the new book, page by page */
export async function applyPages(db: ReaderDb, id: number, plan: PageSource[]): Promise<void> {
  const file = db.getStoredFile(id)
  if (!file || file.format === 'epub') throw new Error('Pages can only be changed in PDF and picture books.')
  const current = await bookFiles(db, id)
  if (!current.length) throw new Error('This book’s file is missing.')
  const source = file.format === 'pdf' ? await loadPdf(await readFile(current[0].path)) : null
  const oldCount = source ? source.getPageCount() : current.length

  const seen = new Set<number>()
  for (const p of plan) {
    if (p.file === undefined) {
      if (p.page < 1 || p.page > oldCount || seen.has(p.page)) throw new Error('Those page changes do not make sense.')
      seen.add(p.page)
    } else if (!staged.has(p.file)) throw new Error('Choose the added files again.')
  }
  if (!plan.length) throw new Error('A book needs at least one page.')

  // a picture book stays one unless a PDF joins it
  const pictures = file.format === 'images' && plan.every((p) => p.file === undefined || staged.get(p.file)!.kind === 'jpg')
  const format = pictures ? 'images' : 'pdf'
  let checksum: string
  if (pictures) {
    const pages: Buffer[] = []
    for (const p of plan) pages.push(p.file === undefined ? await readFile(current[p.page - 1].path) : staged.get(p.file)!.bytes)
    checksum = sha256(`images:${pages.map(sha256).join(',')}`)
    checkNew(db, id, checksum)
    const folder = storedPath(checksum, format)
    if (checksum !== file.checksum) {
      mkdirSync(folder, { recursive: true })
      for (let i = 0; i < pages.length; i++) await writeFile(join(folder, `${String(i + 1).padStart(5, '0')}.jpg`), pages[i])
    }
  } else {
    const out = await PDFDocument.create()
    const added = new Map<string, PDFDocument>()
    // copy all the old pages in one go, so what they share is copied once
    const kept = source ? await out.copyPages(source, plan.flatMap((p) => (p.file === undefined ? [p.page - 1] : []))) : []
    let next = 0
    for (const p of plan) {
      const width = out.getPageCount() ? out.getPage(out.getPageCount() - 1).getWidth() : undefined
      if (p.file === undefined) {
        if (source) out.addPage(kept[next++])
        else await addPicturePage(out, await readFile(current[p.page - 1].path))
      } else {
        const extra = staged.get(p.file)!
        if (extra.kind === 'jpg') await addPicturePage(out, extra.bytes, width)
        else {
          let doc = added.get(p.file)
          if (!doc) added.set(p.file, (doc = await loadPdf(extra.bytes)))
          const [page] = await out.copyPages(doc, [p.page - 1])
          out.addPage(page)
        }
      }
    }
    const bytes = await out.save()
    checksum = sha256(bytes)
    checkNew(db, id, checksum)
    await writeFile(storedPath(checksum, format), bytes)
  }

  /** Where each old page has gone */
  const moved = new Map<number, number>()
  plan.forEach((p, i) => {
    if (p.file === undefined) moved.set(p.page, i + 1)
  })
  db.rearrangePages(id, { checksum, format, pageCount: plan.length, oldCount, moved })

  const old = storedPath(file.checksum, file.format)
  if (checksum !== file.checksum && existsSync(old)) await rm(old, { recursive: true, force: true })
  staged.clear()
}

function checkNew(db: ReaderDb, id: number, checksum: string): void {
  const other = db.findDocumentByChecksum(checksum)
  if (other && other.id !== id) throw new Error(`Your library already has exactly this book: “${other.title}”.`)
}
