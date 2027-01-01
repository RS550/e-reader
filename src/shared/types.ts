export type DocumentFormat = 'pdf' | 'epub' | 'images'

export interface LibraryDocument {
  id: number
  title: string
  format: DocumentFormat
  fileName: string
  /** PDF pages, EPUB sections or images */
  pageCount: number
  /** For PDF and image books: page = printed page + pageOffset */
  pageOffset: number
  lastPage: number
  /** How far down the last page you were (0..1). Used by EPUB, where a section is a long scroll. */
  lastFraction: number
  /** False until the book's own table of contents has been read once */
  tocImported: boolean
  /** The contents' page numbers came from the book itself */
  tocFromBook: boolean
  importedAt: string
  /** The record is here (restored from a backup) but the book's file is not */
  missing?: boolean
}

export interface NewSection {
  title: string
  groupName: string
  /** Page number as shown in the contents; add the document's pageOffset for the real page */
  printedPage: number
  /** EPUB only: the element id inside the section to jump to */
  anchor: string
}

export interface Section extends NewSection {
  id: number
  documentId: number
  sortOrder: number
}

export interface DocumentPatch {
  title?: string
  pageCount?: number
  pageOffset?: number
  lastPage?: number
  lastFraction?: number
  tocImported?: boolean
}

/** A piece of formatted text, in the editor's own tree format */
export interface NoteNode {
  type: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  content?: NoteNode[]
}

/** Where in a book a note was written */
export interface NotePlace {
  /** Page or EPUB section (1-based); null for notes that belong to the whole book */
  page: number | null
  /** EPUB: how far down the section (0..1) */
  fraction: number
  /** EPUB: which paragraph was at the top, which survives text size changes; -1 if unknown */
  block: number
  /** EPUB: contents anchors already reached, used to pick the chapter */
  anchors: string[]
}

export interface NewNote extends NotePlace {
  content: NoteNode
}

export interface Note extends NewNote {
  id: number
  documentId: number
  createdAt: string
  updatedAt: string
}

export type ExportKind = 'docx' | 'txt'

/** A saved place in a book */
export interface NewBookmark extends Omit<NotePlace, 'page'> {
  page: number
}

export interface Bookmark extends NewBookmark {
  id: number
  documentId: number
  /** A name you gave it; empty to show the chapter */
  label: string
}

export type BackupKind = 'full' | 'study'

export interface RestoreResult {
  message: string
  /** Display preferences held in the backup */
  settings: Record<string, string>
}

/** How far you have got with a chapter. A chapter with no status is still to be read. */
export type ChapterStatus = 'read' | 'reviewed'

/** A drawn mark. Points are fractions of the page's width and height, so they survive zooming. */
export interface Stroke {
  id: string
  color: string
  /** Line thickness as a fraction of the page width */
  width: number
  points: [number, number][]
}

/** A cover box dragged over a PDF or JPG page, in the same fractions */
export interface CoverBox {
  id: string
  x: number
  y: number
  w: number
  h: number
}

/** A highlight or cover attached to text, as character positions in the page or EPUB section */
export interface TextMark {
  id: string
  kind: 'highlight' | 'cover'
  color: string
  start: number
  end: number
}

export interface PageMarks {
  strokes: Stroke[]
  covers: CoverBox[]
  text: TextMark[]
}

export interface ImportSummary {
  added: number
  /** Files that were already in the library */
  duplicates: number
  failed: { fileName: string; reason: string }[]
  /** The book to open straight away, when exactly one file was chosen */
  openId: number | null
}

/** Commands the native menu bar sends to the page */
export type MenuCommand =
  | 'add-books'
  | 'show-library'
  | 'toggle-sidebar'
  | 'focus-search'
  | 'export-book'
  | 'arrange-pages'
  | 'find-in-book'
  | 'open-settings'
  | 'edit-contents'
  | 'toggle-tidy'
  | 'toggle-continuous'
  | 'toggle-bookmark'
  | 'review-sheet'
  | 'books-folder'
  | 'backup-full'
  | 'backup-study'
  | 'restore-backup'
  | 'export-docx'
  | 'export-txt'
  | 'remove-book'

/** What the page tells the menu bar, so items can be greyed out */
export interface MenuState {
  /** A book is open */
  hasBook: boolean
  /** The open book has page numbers that can be offset (PDF and images) */
  hasPageNumbers: boolean
  /** An EPUB is open, so Tidy Layout applies */
  isEpub: boolean
  /** Tidy Layout is on for the open book */
  tidy: boolean
  continuous: boolean
}

/** The only calls the renderer is allowed to make. Implemented in main, exposed via preload. */
export interface ReaderApi {
  /** Adds and reports the file the app was asked to open, if there is one */
  openPending(): Promise<ImportSummary | null>
  onOpenRequest(handler: () => void): () => void
  pickPages(): Promise<PickedFile[]>
  forgetPicked(): Promise<void>
  applyPages(documentId: number, plan: PageSource[]): Promise<void>
  exportPdf(documentId: number, marks: ExportPage[]): Promise<string | null>
  exportEpubPdf(documentId: number, html: string): Promise<string | null>
  startPictures(documentId: number): Promise<string | null>
  writePicture(page: number, bytes: Uint8Array): Promise<void>
  setMenuState(state: MenuState): void
  /** Returns a function that stops listening */
  onMenuCommand(callback: (command: MenuCommand) => void): () => void

  /** Opens a file picker in the main process. Resolves to null if the user cancels. */
  addBooks(): Promise<ImportSummary | null>
  listDocuments(): Promise<LibraryDocument[]>
  /** The file's bytes. For image books, `page` picks which image (1-based). */
  getDocumentData(id: number, page?: number): Promise<Uint8Array>
  updateDocument(id: number, patch: DocumentPatch): Promise<LibraryDocument>
  deleteDocument(id: number): Promise<void>

  listSections(documentId: number): Promise<Section[]>
  /**
   * Replaces all sections of a document in one step. `fromBook` says the page numbers came from the book itself,
   * so they must keep pointing at the same pages if the page offset is changed.
   */
  replaceSections(documentId: number, sections: NewSection[], fromBook: boolean): Promise<Section[]>

  listNotes(documentId: number): Promise<Note[]>
  addNote(documentId: number, note: NewNote): Promise<Note>
  updateNote(id: number, content: NoteNode): Promise<void>
  deleteNote(id: number): Promise<void>
  /** Asks where to save, then writes all of a book's notes. Resolves to the path, or null if cancelled. */
  exportNotes(documentId: number, kind: ExportKind, scope?: string): Promise<string | null>

  listBookmarks(documentId: number): Promise<Bookmark[]>
  addBookmark(documentId: number, place: NewBookmark): Promise<Bookmark>
  deleteBookmark(id: number): Promise<void>
  renameBookmark(id: number, label: string): Promise<void>

  getBooksFolder(): Promise<string | null>
  /** Opens a folder picker; resolves to the folder now in use */
  chooseBooksFolder(): Promise<string | null>
  stopBooksFolder(): Promise<void>
  /** Adds whatever is new in the books folder */
  scanBooksFolder(): Promise<ImportSummary>

  /** Resolves to a message, or null if cancelled */
  createBackup(kind: BackupKind, settings: Record<string, string>): Promise<string | null>
  restoreBackup(): Promise<RestoreResult | null>
  /** Chapter keys (see chapterKey) and their status */
  listProgress(documentId: number): Promise<Record<string, ChapterStatus>>
  setProgress(documentId: number, keys: string[], status: ChapterStatus | null): Promise<void>

  listMarks(documentId: number): Promise<{ page: number; marks: PageMarks }[]>
  /** Replaces everything marked on one page */
  saveMarks(documentId: number, page: number, marks: PageMarks): Promise<void>
}

/** The marks to draw on one exported page, as fractions of the page */
export interface ExportPage {
  page: number
  boxes: { x: number; y: number; w: number; h: number; color: string; kind: 'highlight' | 'cover' }[]
  strokes: { points: [number, number][]; color: string; width: number }[]
}

/** One page of a rearranged book: an existing page, or a page of a file being added */
export type PageSource = { file?: undefined; page: number } | { file: string; page: number }

/** A file chosen for adding pages */
export interface PickedFile {
  id: string
  name: string
  kind: 'pdf' | 'jpg'
  pages: number
  bytes: Uint8Array
}

export const IPC = {
  openPending: 'open:pending',
  openRequested: 'open:requested',
  menuState: 'menu:state',
  menuCommand: 'menu:command',
  addBooks: 'documents:add',
  listDocuments: 'documents:list',
  getDocumentData: 'documents:data',
  updateDocument: 'documents:update',
  deleteDocument: 'documents:delete',
  listSections: 'sections:list',
  replaceSections: 'sections:replace',
  listNotes: 'notes:list',
  addNote: 'notes:add',
  updateNote: 'notes:update',
  deleteNote: 'notes:delete',
  exportNotes: 'notes:export',
  listMarks: 'marks:list',
  saveMarks: 'marks:save',
  listBookmarks: 'bookmarks:list',
  addBookmark: 'bookmarks:add',
  deleteBookmark: 'bookmarks:delete',
  renameBookmark: 'bookmarks:rename',
  getBooksFolder: 'folder:get',
  chooseBooksFolder: 'folder:choose',
  stopBooksFolder: 'folder:stop',
  scanBooksFolder: 'folder:scan',
  createBackup: 'backup:create',
  restoreBackup: 'backup:restore',
  listProgress: 'progress:list',
  setProgress: 'progress:set',
  pickPages: 'pages:pick',
  forgetPicked: 'pages:forget',
  applyPages: 'pages:apply',
  exportPdf: 'export:pdf',
  exportEpubPdf: 'export:epub-pdf',
  startPictures: 'export:pictures-start',
  writePicture: 'export:pictures-write'
} as const
