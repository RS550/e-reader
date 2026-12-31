import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from './migrations'
import type {
  Bookmark,
  ChapterStatus,
  NewBookmark,
  DocumentFormat,
  DocumentPatch,
  LibraryDocument,
  NewNote,
  NewSection,
  Note,
  NoteNode,
  PageMarks,
  Section
} from '../../shared/types'

interface DocumentRow {
  id: number
  title: string
  format: DocumentFormat
  file_name: string
  checksum: string
  page_count: number
  page_offset: number
  last_page: number
  last_fraction: number
  toc_imported: number
  toc_from_book: number
  imported_at: string
}

interface SectionRow {
  id: number
  document_id: number
  title: string
  group_name: string
  printed_page: number
  anchor: string
  sort_order: number
}

interface NoteRow {
  id: number
  document_id: number
  page: number | null
  fraction: number
  block: number
  anchors: string
  content: string
  created_at: string
  updated_at: string
}

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    documentId: row.document_id,
    page: row.page,
    fraction: row.fraction,
    block: row.block,
    anchors: JSON.parse(row.anchors) as string[],
    content: JSON.parse(row.content) as NoteNode,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function toDocument(row: DocumentRow): LibraryDocument {
  return {
    id: row.id,
    title: row.title,
    format: row.format,
    fileName: row.file_name,
    pageCount: row.page_count,
    pageOffset: row.page_offset,
    lastPage: row.last_page,
    lastFraction: row.last_fraction,
    tocImported: row.toc_imported === 1,
    tocFromBook: row.toc_from_book === 1,
    importedAt: row.imported_at
  }
}

function toSection(row: SectionRow): Section {
  return {
    id: row.id,
    documentId: row.document_id,
    title: row.title,
    groupName: row.group_name,
    printedPage: row.printed_page,
    anchor: row.anchor,
    sortOrder: row.sort_order
  }
}

/** Where each patchable property is stored */
const COLUMNS: Record<keyof DocumentPatch, string> = {
  title: 'title',
  pageCount: 'page_count',
  pageOffset: 'page_offset',
  lastPage: 'last_page',
  lastFraction: 'last_fraction',
  tocImported: 'toc_imported'
}

/** All database access goes through this class. Uses the SQLite that ships inside Node/Electron. */
export class ReaderDb {
  private db: DatabaseSync

  constructor(filePath: string) {
    this.db = new DatabaseSync(filePath)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
    this.migrate()
  }

  private migrate(): void {
    const { user_version: current } = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (current > MIGRATIONS.length) {
      throw new Error(
        `Database schema v${current} is newer than this app supports (v${MIGRATIONS.length}). Update the app.`
      )
    }
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.transaction(() => {
        const step = MIGRATIONS[v]
        if (typeof step === 'string') this.db.exec(step)
        else step(this.db)
        this.db.exec(`PRAGMA user_version = ${v + 1}`)
      })
    }
  }

  /** Runs several changes as one: either all happen or none do */
  private transaction(fn: () => void): void {
    this.db.exec('BEGIN')
    try {
      fn()
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  findDocumentByChecksum(checksum: string): LibraryDocument | null {
    const row = this.db.prepare('SELECT * FROM documents WHERE checksum = ?').get(checksum) as unknown as
      | DocumentRow
      | undefined
    return row ? toDocument(row) : null
  }

  addDocument(d: {
    title: string
    format: DocumentFormat
    fileName: string
    checksum: string
    pageCount: number
  }): LibraryDocument {
    const info = this.db
      .prepare('INSERT INTO documents (title, format, file_name, checksum, page_count) VALUES (?, ?, ?, ?, ?)')
      .run(d.title, d.format, d.fileName, d.checksum, d.pageCount)
    return this.mustGetDocument(Number(info.lastInsertRowid))
  }

  listDocuments(): LibraryDocument[] {
    const rows = this.db.prepare('SELECT * FROM documents ORDER BY title COLLATE NOCASE, id').all()
    return (rows as unknown as DocumentRow[]).map(toDocument)
  }

  /** What library.ts needs to find a book's files. The checksum doubles as the stored file name. */
  getStoredFile(id: number): { checksum: string; format: DocumentFormat } | null {
    const row = this.db.prepare('SELECT checksum, format FROM documents WHERE id = ?').get(id) as
      | { checksum: string; format: DocumentFormat }
      | undefined
    return row ?? null
  }

  updateDocument(id: number, patch: DocumentPatch): LibraryDocument {
    const keys = (Object.keys(COLUMNS) as (keyof DocumentPatch)[]).filter((k) => patch[k] !== undefined)
    if (keys.length === 0) return this.mustGetDocument(id)
    this.transaction(() => {
      // contents that came from the book must keep pointing at the same pages when the offset changes
      if (patch.pageOffset !== undefined) {
        this.db
          .prepare(
            `UPDATE sections SET printed_page = printed_page -
               (? - (SELECT page_offset FROM documents WHERE id = ?))
              WHERE document_id = (SELECT id FROM documents WHERE id = ? AND toc_from_book = 1)`
          )
          .run(patch.pageOffset, id, id)
      }
      const values = keys.map((k) => {
        const v = patch[k]!
        return typeof v === 'boolean' ? Number(v) : v
      })
      this.db
        .prepare(`UPDATE documents SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`)
        .run(...values, id)
    })
    return this.mustGetDocument(id)
  }

  deleteDocument(id: number): void {
    // ids can be reused, so the books folder must forget this one
    this.db.prepare('UPDATE folder_files SET document_id = NULL WHERE document_id = ?').run(id)
    this.db.prepare('DELETE FROM documents WHERE id = ?').run(id)
  }

  listSections(documentId: number): Section[] {
    const rows = this.db.prepare('SELECT * FROM sections WHERE document_id = ? ORDER BY sort_order, id').all(documentId)
    return (rows as unknown as SectionRow[]).map(toSection)
  }

  replaceSections(documentId: number, sections: NewSection[], fromBook: boolean): Section[] {
    this.transaction(() => {
      this.db.prepare('DELETE FROM sections WHERE document_id = ?').run(documentId)
      const insert = this.db.prepare(
        `INSERT INTO sections (document_id, title, group_name, printed_page, anchor, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      sections.forEach((s, i) => insert.run(documentId, s.title, s.groupName, s.printedPage, s.anchor, i))
      this.db.prepare('UPDATE documents SET toc_from_book = ? WHERE id = ?').run(Number(fromBook), documentId)
    })
    return this.listSections(documentId)
  }

  listNotes(documentId: number): Note[] {
    const rows = this.db.prepare('SELECT * FROM notes WHERE document_id = ? ORDER BY page, fraction, id').all(documentId)
    return (rows as unknown as NoteRow[]).map(toNote)
  }

  addNote(documentId: number, n: NewNote): Note {
    const info = this.db
      .prepare('INSERT INTO notes (document_id, page, fraction, block, anchors, content) VALUES (?, ?, ?, ?, ?, ?)')
      .run(documentId, n.page, n.fraction, n.block, JSON.stringify(n.anchors), JSON.stringify(n.content))
    const row = this.db.prepare('SELECT * FROM notes WHERE id = ?').get(Number(info.lastInsertRowid))
    return toNote(row as unknown as NoteRow)
  }

  updateNote(id: number, content: NoteNode): void {
    this.db
      .prepare("UPDATE notes SET content = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .run(JSON.stringify(content), id)
  }

  deleteNote(id: number): void {
    this.db.prepare('DELETE FROM notes WHERE id = ?').run(id)
  }

  listMarks(documentId: number): { page: number; marks: PageMarks }[] {
    const rows = this.db.prepare('SELECT page, data FROM marks WHERE document_id = ?').all(documentId)
    return (rows as unknown as { page: number; data: string }[]).map((r) => ({
      page: r.page,
      marks: JSON.parse(r.data) as PageMarks
    }))
  }

  saveMarks(documentId: number, page: number, marks: PageMarks): void {
    if (marks.strokes.length + marks.covers.length + marks.text.length === 0) {
      this.db.prepare('DELETE FROM marks WHERE document_id = ? AND page = ?').run(documentId, page)
      return
    }
    this.db
      .prepare(
        `INSERT INTO marks (document_id, page, data) VALUES (?, ?, ?)
         ON CONFLICT(document_id, page) DO UPDATE SET data = excluded.data`
      )
      .run(documentId, page, JSON.stringify(marks))
  }

  listBookmarks(documentId: number): Bookmark[] {
    const rows = this.db
      .prepare('SELECT * FROM bookmarks WHERE document_id = ? ORDER BY page, fraction, id')
      .all(documentId) as unknown as (Omit<Bookmark, 'documentId' | 'anchors'> & { document_id: number; anchors: string })[]
    return rows.map((r) => ({
      id: r.id,
      documentId: r.document_id,
      page: r.page,
      fraction: r.fraction,
      block: r.block,
      label: r.label,
      anchors: JSON.parse(r.anchors) as string[]
    }))
  }

  addBookmark(documentId: number, b: NewBookmark): Bookmark {
    const info = this.db
      .prepare('INSERT INTO bookmarks (document_id, page, fraction, block, anchors) VALUES (?, ?, ?, ?, ?)')
      .run(documentId, b.page, b.fraction, b.block, JSON.stringify(b.anchors))
    return { ...b, id: Number(info.lastInsertRowid), documentId, label: '' }
  }

  deleteBookmark(id: number): void {
    this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id)
  }

  renameBookmark(id: number, label: string): void {
    this.db.prepare('UPDATE bookmarks SET label = ? WHERE id = ?').run(label, id)
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
    return row?.value ?? null
  }

  setSetting(key: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key)
    else this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value)
  }

  getFolderFile(path: string): { signature: string; documentId: number | null } | null {
    const row = this.db.prepare('SELECT signature, document_id FROM folder_files WHERE path = ?').get(path) as
      | { signature: string; document_id: number | null }
      | undefined
    return row ? { signature: row.signature, documentId: row.document_id } : null
  }

  setFolderFile(path: string, signature: string, documentId: number | null): void {
    this.db
      .prepare('INSERT OR REPLACE INTO folder_files (path, signature, document_id) VALUES (?, ?, ?)')
      .run(path, signature, documentId)
  }

  forgetFolderFiles(): void {
    this.db.exec('DELETE FROM folder_files')
  }

  /** A book's pages were added, moved or removed: everything tied to a page follows it */
  rearrangePages(
    id: number,
    change: { checksum: string; format: DocumentFormat; pageCount: number; oldCount: number; moved: Map<number, number> }
  ): void {
    const { moved } = change
    /** For things that must land somewhere: the next page that survived, or the last one */
    const near = (page: number): number => {
      for (let p = Math.max(page, 1); p <= change.oldCount; p++) if (moved.has(p)) return moved.get(p)!
      return change.pageCount
    }
    this.transaction(() => {
      const marks = this.db.prepare('SELECT page, data FROM marks WHERE document_id = ?').all(id) as unknown as {
        page: number
        data: string
      }[]
      this.db.prepare('DELETE FROM marks WHERE document_id = ?').run(id)
      const insert = this.db.prepare('INSERT INTO marks (document_id, page, data) VALUES (?, ?, ?)')
      for (const m of marks) if (moved.has(m.page)) insert.run(id, moved.get(m.page)!, m.data)

      // a note on a removed page is kept, as a note on the whole book
      const notes = this.db.prepare('SELECT id, page FROM notes WHERE document_id = ? AND page IS NOT NULL').all(id)
      for (const n of notes as unknown as { id: number; page: number }[]) {
        this.db.prepare('UPDATE notes SET page = ? WHERE id = ?').run(moved.get(n.page) ?? null, n.id)
      }
      const bookmarks = this.db.prepare('SELECT id, page FROM bookmarks WHERE document_id = ?').all(id)
      for (const b of bookmarks as unknown as { id: number; page: number }[]) {
        const to = moved.get(b.page)
        if (to === undefined) this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(b.id)
        else this.db.prepare('UPDATE bookmarks SET page = ? WHERE id = ?').run(to, b.id)
      }

      const doc = this.mustGetDocument(id)
      const sections = this.listSections(id)
        .map((s) => ({ id: s.id, page: near(s.printedPage + doc.pageOffset) }))
        .map((s, order) => ({ ...s, order }))
        .sort((a, b) => a.page - b.page || a.order - b.order)
      sections.forEach((s, i) =>
        this.db
          .prepare('UPDATE sections SET printed_page = ?, sort_order = ? WHERE id = ?')
          .run(s.page - doc.pageOffset, i, s.id)
      )

      this.db
        .prepare(
          'UPDATE documents SET checksum = ?, format = ?, page_count = ?, last_page = ?, last_fraction = 0 WHERE id = ?'
        )
        .run(change.checksum, change.format, change.pageCount, near(doc.lastPage), id)
      // the books folder must not put the old pages back over these
      this.db.prepare('UPDATE folder_files SET document_id = NULL WHERE document_id = ?').run(id)
    })
  }

  replaceContent(id: number, checksum: string, pageCount: number): void {
    this.db.prepare('UPDATE documents SET checksum = ?, page_count = ? WHERE id = ?').run(checksum, pageCount, id)
  }

  /** A consistent copy of the whole database, for backups */
  copyTo(path: string): void {
    this.db.prepare('VACUUM INTO ?').run(path)
  }

  /**
   * Adds what a backup's database holds. Books are matched by their contents (checksum). Nothing is removed;
   * where both have the same note, the more recently edited one wins.
   */
  mergeFrom(saved: ReaderDb): { ids: Map<number, number>; books: number; notes: number } {
    const ids = new Map<number, number>()
    let books = 0
    let notes = 0
    const all = (sql: string, ...values: number[]): Record<string, never>[] =>
      saved.db.prepare(sql).all(...values) as Record<string, never>[]

    this.transaction(() => {
      for (const d of all('SELECT * FROM documents') as unknown as DocumentRow[]) {
        if (!/^[0-9a-f]{64}$/.test(d.checksum)) throw new Error('That backup is damaged.')
        let here = this.db.prepare('SELECT * FROM documents WHERE checksum = ?').get(d.checksum) as unknown as
          | DocumentRow
          | undefined
        if (!here) {
          const info = this.db
            .prepare(
              `INSERT INTO documents (title, format, file_name, checksum, page_count, page_offset, last_page,
                 last_fraction, toc_imported, toc_from_book, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
            )
            .run(d.title, d.format, d.file_name, d.checksum, d.page_count, d.page_offset, d.last_page, d.last_fraction, d.imported_at)
          here = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as DocumentRow
          books++
        }
        const id = here.id
        ids.set(d.id, id)

        // contents: take the backup's if there are none here, or if it holds your edits and these are untouched
        const count = this.db.prepare('SELECT COUNT(*) AS n FROM sections WHERE document_id = ?').get(id) as { n: number }
        const theirs = all('SELECT * FROM sections WHERE document_id = ? ORDER BY sort_order, id', d.id) as unknown as SectionRow[]
        if (theirs.length > 0 && (count.n === 0 || (here.toc_from_book === 1 && d.toc_from_book === 0))) {
          this.db.prepare('DELETE FROM sections WHERE document_id = ?').run(id)
          const insert = this.db.prepare(
            'INSERT INTO sections (document_id, title, group_name, printed_page, anchor, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
          )
          for (const s of theirs) insert.run(id, s.title, s.group_name, s.printed_page, s.anchor, s.sort_order)
          this.db
            .prepare('UPDATE documents SET toc_imported = 1, toc_from_book = ?, page_offset = ? WHERE id = ?')
            .run(d.toc_from_book, d.page_offset, id)
        }

        for (const n of all('SELECT * FROM notes WHERE document_id = ?', d.id) as unknown as NoteRow[]) {
          const same = this.db
            .prepare('SELECT id, updated_at FROM notes WHERE document_id = ? AND created_at = ? AND page IS ? AND fraction = ?')
            .get(id, n.created_at, n.page, n.fraction) as { id: number; updated_at: string } | undefined
          if (!same) {
            this.db
              .prepare(
                `INSERT INTO notes (document_id, page, fraction, block, anchors, content, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(id, n.page, n.fraction, n.block, n.anchors, n.content, n.created_at, n.updated_at)
            notes++
          } else if (n.updated_at > same.updated_at) {
            this.db.prepare('UPDATE notes SET content = ?, updated_at = ? WHERE id = ?').run(n.content, n.updated_at, same.id)
          }
        }

        for (const b of saved.listBookmarks(d.id)) {
          const same = this.listBookmarks(id).some(
            (o) => o.page === b.page && o.block === b.block && Math.abs(o.fraction - b.fraction) < 0.001
          )
          if (!same) this.renameBookmark(this.addBookmark(id, b).id, b.label)
        }

        const progress = this.db.prepare('INSERT OR IGNORE INTO progress (document_id, chapter, status) VALUES (?, ?, ?)')
        for (const [chapter, status] of Object.entries(saved.listProgress(d.id))) progress.run(id, chapter, status)

        const current = new Map(this.listMarks(id).map((m) => [m.page, m.marks]))
        for (const { page, marks } of saved.listMarks(d.id)) {
          const mine = current.get(page)
          const union = <T extends { id: string }>(a: T[], b: T[]): T[] => [
            ...a,
            ...b.filter((x) => !a.some((y) => y.id === x.id))
          ]
          this.saveMarks(id, page, {
            strokes: union(mine?.strokes ?? [], marks.strokes),
            covers: union(mine?.covers ?? [], marks.covers),
            text: union(mine?.text ?? [], marks.text)
          })
        }
      }
    })
    return { ids, books, notes }
  }

  listProgress(documentId: number): Record<string, ChapterStatus> {
    const rows = this.db.prepare('SELECT chapter, status FROM progress WHERE document_id = ?').all(documentId)
    return Object.fromEntries(
      (rows as unknown as { chapter: string; status: ChapterStatus }[]).map((r) => [r.chapter, r.status])
    )
  }

  setProgress(documentId: number, chapters: string[], status: ChapterStatus | null): void {
    this.transaction(() => {
      const remove = this.db.prepare('DELETE FROM progress WHERE document_id = ? AND chapter = ?')
      const insert = this.db.prepare('INSERT INTO progress (document_id, chapter, status) VALUES (?, ?, ?)')
      for (const chapter of new Set(chapters)) {
        remove.run(documentId, chapter)
        if (status) insert.run(documentId, chapter, status)
      }
    })
  }

  getDocument(id: number): LibraryDocument {
    return this.mustGetDocument(id)
  }

  private mustGetDocument(id: number): LibraryDocument {
    const row = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(id) as unknown as DocumentRow | undefined
    if (!row) throw new Error(`No document with id ${id}`)
    return toDocument(row)
  }

  close(): void {
    this.db.close()
  }
}
