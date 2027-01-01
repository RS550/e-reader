import { app, BrowserWindow, ipcMain, Menu, session } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ReaderDb } from './db/database'
import { exportNotes } from './exportNotes'
import { createBackup, restoreBackup } from './backup'
import { booksFolder, chooseBooksFolder, scanBooksFolder, stopBooksFolder } from './folder'
import { addBooks, importPaths, readDocumentData, removeDocument, hasFile } from './library'
import { MAX_PLACE } from '../shared/place'
import { exportEpubPdf, exportPdf, startPictures, writePicture } from './exportBook'
import { applyPages, forgetPicked, pickPages } from './pages'
import type { ImportSummary } from '../shared/types'
import { queueFile, queueFiles, takeFiles } from './openFiles'
import { IPC } from '../shared/types'
import type { ExportPage, PageSource, DocumentPatch, MenuCommand, MenuState, NewNote, NewSection, NoteNode, PageMarks, NewBookmark } from '../shared/types'

let db: ReaderDb

const isDev = !app.isPackaged && !!process.env['ELECTRON_RENDERER_URL']

function isLocalUrl(url: string): boolean {
  if (url.startsWith('file://') || url.startsWith('devtools://')) return true
  if (isDev) {
    try {
      const u = new URL(url)
      return u.hostname === 'localhost' || u.hostname === '127.0.0.1'
    } catch {
      return false
    }
  }
  return false
}

/** Offline guarantee: refuse every request that is not to a local file (or the dev server). */
function lockDownNetwork(): void {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isLocalUrl(details.url) || details.url.startsWith('data:') || details.url.startsWith('blob:')
    callback({ cancel: !allowed })
  })

  const csp = [
    "default-src 'self'",
    "script-src 'self'" + (isDev ? " 'unsafe-inline'" : ''),
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'" + (isDev ? ' ws://localhost:* http://localhost:*' : ''),
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] }
    })
  })

  // Deny all permission prompts (camera, geolocation, notifications, ...)
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(false))
}

// ---------- spell check (fully offline) ----------

/** Dictionaries that ship with the app, see resources/dictionaries */
const BUNDLED_SPELL_LANGUAGES = ['en-US', 'en-GB', 'en-CA', 'en-AU']

/**
 * On Windows and Linux Chromium downloads spell-check dictionaries from a Google server unless the file is
 * already in <userData>/Dictionaries. We put the bundled ones there so nothing is ever downloaded.
 */
function installBundledDictionaries(): void {
  try {
    const source = app.isPackaged
      ? join(process.resourcesPath, 'dictionaries')
      : join(app.getAppPath(), 'resources', 'dictionaries')
    if (!existsSync(source)) {
      console.warn('Bundled dictionaries not found at', source)
      return
    }
    const target = join(app.getPath('userData'), 'Dictionaries')
    mkdirSync(target, { recursive: true })
    for (const name of readdirSync(source)) {
      if (!name.endsWith('.bdic')) continue
      const from = join(source, name)
      const to = join(target, name)
      if (!existsSync(to) || statSync(to).size !== statSync(from).size) copyFileSync(from, to)
    }
  } catch (e) {
    console.error('Could not install spell-check dictionaries', e)
  }
}

function setUpSpellCheck(): void {
  try {
    const locale = app.getLocale()
    const language = BUNDLED_SPELL_LANGUAGES.find((l) => l.toLowerCase() === locale.toLowerCase()) ?? 'en-US'
    session.defaultSession.setSpellCheckerLanguages([language])
    // Safety net: if a dictionary were ever missing, never reach for the internet to fetch it.
    session.defaultSession.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:9/dictionaries/')
  } catch (e) {
    console.error('Could not set up spell check', e)
  }
}

/** Right-click menu: spelling suggestions, add to dictionary, and the usual edit commands. */
function attachContextMenu(win: BrowserWindow): void {
  win.webContents.on('context-menu', (_event, params) => {
    const items: MenuItemConstructorOptions[] = []

    if (params.misspelledWord) {
      const word = params.misspelledWord
      const suggestions = params.dictionarySuggestions.slice(0, 6)
      if (suggestions.length === 0) items.push({ label: 'No spelling suggestions', enabled: false })
      for (const suggestion of suggestions) {
        items.push({ label: suggestion, click: () => win.webContents.replaceMisspelling(suggestion) })
      }
      items.push(
        { label: 'Add to dictionary', click: () => win.webContents.session.addWordToSpellCheckerDictionary(word) },
        { type: 'separator' }
      )
    }

    if (params.isEditable) {
      items.push(
        { role: 'cut', enabled: params.editFlags.canCut },
        { role: 'copy', enabled: params.editFlags.canCopy },
        { role: 'paste', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll' }
      )
    } else if (params.selectionText) {
      items.push({ role: 'copy' })
    }

    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: win })
  })
}

// ---------- application menu ----------

let menuState: MenuState = { hasBook: false, hasPageNumbers: false, isEpub: false, tidy: false, continuous: true }

function sendCommand(command: MenuCommand): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  win?.webContents.send(IPC.menuCommand, command)
}

/** Rebuilt whenever the page reports a change, so items are greyed out correctly. */
function buildMenu(): Menu {
  const isMac = process.platform === 'darwin'
  const s = menuState
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Add Books…', accelerator: 'CmdOrCtrl+O', click: () => sendCommand('add-books') },
        { label: 'Library', accelerator: 'CmdOrCtrl+L', enabled: s.hasBook, click: () => sendCommand('show-library') },
        { label: 'Books Folder…', click: () => sendCommand('books-folder') },
        { type: 'separator' },
        {
          label: 'Back Up',
          submenu: [
            { label: 'Everything, Including Books…', click: () => sendCommand('backup-full') },
            { label: 'Study Data Only…', click: () => sendCommand('backup-study') }
          ]
        },
        { label: 'Restore from Backup…', click: () => sendCommand('restore-backup') },
        { type: 'separator' },
        {
          label: 'Export Notes',
          enabled: s.hasBook,
          submenu: [
            { label: 'Word Document…', enabled: s.hasBook, click: () => sendCommand('export-docx') },
            { label: 'Text File…', enabled: s.hasBook, click: () => sendCommand('export-txt') }
          ]
        },
        { label: 'Export Book…', enabled: s.hasBook, click: () => sendCommand('export-book') },
        { type: 'separator' },
        { label: 'Remove This Book…', enabled: s.hasBook, click: () => sendCommand('remove-book') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Add or Arrange Pages…', enabled: s.hasBook && !s.isEpub, click: () => sendCommand('arrange-pages') },
        { label: 'Edit Table of Contents…', enabled: s.hasBook, click: () => sendCommand('edit-contents') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Show or Hide Side Panel (Ctrl+B)', enabled: s.hasBook, click: () => sendCommand('toggle-sidebar') },
        { label: 'Find in Book (Ctrl+F)', enabled: s.hasBook, click: () => sendCommand('find-in-book') },
        { label: 'Search Contents (Ctrl+Shift+F)', enabled: s.hasBook, click: () => sendCommand('focus-search') },
        { label: 'Bookmark This Page (Ctrl+D)', enabled: s.hasBook, click: () => sendCommand('toggle-bookmark') },
        { label: 'Review Sheet (Ctrl+E)', enabled: s.hasBook, click: () => sendCommand('review-sheet') },
        {
          label: 'Continuous Scrolling',
          type: 'checkbox',
          enabled: s.hasBook,
          checked: s.continuous,
          click: () => sendCommand('toggle-continuous')
        },
        {
          label: 'Tidy Layout (EPUB)',
          type: 'checkbox',
          enabled: s.isEpub,
          checked: s.tidy,
          click: () => sendCommand('toggle-tidy')
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(isDev
          ? ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])
          : [])
      ]
    },
    {
      label: 'Settings',
      submenu: [
        {
          label: 'Page Numbers…',
          accelerator: 'CmdOrCtrl+,',
          enabled: s.hasPageNumbers,
          click: () => sendCommand('open-settings')
        }
      ]
    },
    { role: 'windowMenu' }
  ]
  return Menu.buildFromTemplate(template)
}

function isInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v)
}

function validatePatch(input: unknown): DocumentPatch {
  const p = (input ?? {}) as Record<string, unknown>
  const out: DocumentPatch = {}
  if (p.title !== undefined) {
    if (typeof p.title !== 'string' || p.title.trim() === '' || p.title.length > 300) throw new Error('Invalid title')
    out.title = p.title.trim()
  }
  for (const key of ['pageCount', 'pageOffset', 'lastPage'] as const) {
    if (p[key] !== undefined) {
      if (!isInt(p[key]) || Math.abs(p[key] as number) > 100000) throw new Error(`Invalid ${key}`)
      out[key] = p[key] as number
    }
  }
  if (p.lastFraction !== undefined) {
    const f = p.lastFraction
    if (typeof f !== 'number' || !(f >= 0 && f <= MAX_PLACE)) throw new Error('Invalid position')
    out.lastFraction = f
  }
  if (p.tocImported !== undefined) out.tocImported = p.tocImported === true
  return out
}

function validateSections(input: unknown): NewSection[] {
  if (!Array.isArray(input) || input.length > 10000) throw new Error('Invalid sections')
  return input.map((raw) => {
    const s = raw as Partial<NewSection>
    if (
      typeof s.title !== 'string' ||
      s.title.trim() === '' ||
      s.title.length > 300 ||
      typeof s.groupName !== 'string' ||
      s.groupName.length > 1000 ||
      typeof s.anchor !== 'string' ||
      s.anchor.length > 300 ||
      !isInt(s.printedPage) ||
      Math.abs(s.printedPage) > 100000
    ) {
      throw new Error('Invalid section')
    }
    return { title: s.title.trim(), groupName: s.groupName.trim(), printedPage: s.printedPage, anchor: s.anchor }
  })
}

function validateContent(input: unknown): NoteNode {
  const c = input as Partial<NoteNode> | null
  if (!c || c.type !== 'doc' || !Array.isArray(c.content) || JSON.stringify(c).length > 500000) {
    throw new Error('That note is too large or damaged to save.')
  }
  return c as NoteNode
}

function validateNote(input: unknown): NewNote {
  const n = (input ?? {}) as Partial<NewNote>
  if (
    (n.page !== null && (!isInt(n.page) || n.page < 1 || n.page > 100000)) ||
    typeof n.fraction !== 'number' ||
    !(n.fraction >= 0 && n.fraction <= MAX_PLACE) ||
    !isInt(n.block) ||
    !Array.isArray(n.anchors) ||
    n.anchors.length > 1000 ||
    n.anchors.some((a) => typeof a !== 'string' || a.length > 300)
  ) {
    throw new Error('Invalid note')
  }
  return { page: n.page, fraction: n.fraction, block: n.block, anchors: n.anchors, content: validateContent(n.content) }
}

function validateMarks(input: unknown): PageMarks {
  const m = input as Partial<PageMarks> | null
  if (
    !m ||
    !Array.isArray(m.strokes) ||
    !Array.isArray(m.covers) ||
    !Array.isArray(m.text) ||
    JSON.stringify(m).length > 4_000_000
  ) {
    throw new Error('There is too much drawn on this page to save.')
  }
  return { strokes: m.strokes, covers: m.covers, text: m.text }
}

function registerIpc(): void {
  const parentOf = (e: Electron.IpcMainInvokeEvent): BrowserWindow | null => BrowserWindow.fromWebContents(e.sender)
  const id = (v: unknown): number => {
    if (!isInt(v)) throw new Error('Invalid id')
    return v
  }
  ipcMain.handle(IPC.pickPages, (e) => pickPages(parentOf(e)))
  ipcMain.handle(IPC.forgetPicked, () => forgetPicked())
  ipcMain.handle(IPC.applyPages, (_e, documentId: unknown, plan: unknown) => {
    const ok =
      Array.isArray(plan) &&
      plan.length <= 20000 &&
      plan.every((p: PageSource) => p && isInt(p.page) && p.page >= 1 && (p.file === undefined || typeof p.file === 'string'))
    if (!ok) throw new Error('Invalid page changes')
    return applyPages(db, id(documentId), plan as PageSource[])
  })
  ipcMain.handle(IPC.exportPdf, (e, documentId: unknown, marks: unknown) => {
    if (!Array.isArray(marks)) throw new Error('Invalid export request')
    return exportPdf(db, id(documentId), marks as ExportPage[], parentOf(e))
  })
  ipcMain.handle(IPC.exportEpubPdf, (e, documentId: unknown, html: unknown) => {
    if (typeof html !== 'string') throw new Error('Invalid export request')
    return exportEpubPdf(db, id(documentId), html, parentOf(e))
  })
  ipcMain.handle(IPC.startPictures, (e, documentId: unknown) => startPictures(db, id(documentId), parentOf(e)))
  ipcMain.handle(IPC.writePicture, (_e, page: unknown, bytes: unknown) => {
    if (!isInt(page) || page < 1 || !(bytes instanceof Uint8Array)) throw new Error('Invalid export request')
    return writePicture(page, bytes)
  })
  ipcMain.handle(IPC.listMarks, (_e, documentId: unknown) => {
    if (!isInt(documentId)) throw new Error('Invalid id')
    return db.listMarks(documentId)
  })
  ipcMain.handle(IPC.saveMarks, (_e, documentId: unknown, page: unknown, marks: unknown) => {
    if (!isInt(documentId) || !isInt(page) || page < 1) throw new Error('Invalid id')
    db.saveMarks(documentId, page, validateMarks(marks))
  })
  ipcMain.handle(IPC.listNotes, (_e, documentId: unknown) => {
    if (!isInt(documentId)) throw new Error('Invalid id')
    return db.listNotes(documentId)
  })
  ipcMain.handle(IPC.addNote, (_e, documentId: unknown, note: unknown) => {
    if (!isInt(documentId)) throw new Error('Invalid id')
    return db.addNote(documentId, validateNote(note))
  })
  ipcMain.handle(IPC.updateNote, (_e, id: unknown, content: unknown) => {
    if (!isInt(id)) throw new Error('Invalid id')
    db.updateNote(id, validateContent(content))
  })
  ipcMain.handle(IPC.deleteNote, (_e, id: unknown) => {
    if (!isInt(id)) throw new Error('Invalid id')
    db.deleteNote(id)
  })
  ipcMain.handle(IPC.exportNotes, (e, documentId: unknown, kind: unknown, scope: unknown) => {
    if (!isInt(documentId) || (kind !== 'docx' && kind !== 'txt')) throw new Error('Invalid export request')
    const only = typeof scope === 'string' ? scope : undefined
    return exportNotes(db, documentId, kind, BrowserWindow.fromWebContents(e.sender), only)
  })
  ipcMain.handle(IPC.listBookmarks, (_e, documentId: unknown) => {
    if (!isInt(documentId)) throw new Error('Invalid id')
    return db.listBookmarks(documentId)
  })
  ipcMain.handle(IPC.addBookmark, (_e, documentId: unknown, place: unknown) => {
    const b = (place ?? {}) as Partial<NewBookmark>
    if (!isInt(documentId) || !isInt(b.page) || b.page < 1) throw new Error('Invalid bookmark')
    return db.addBookmark(documentId, {
      page: b.page,
      fraction: Number(b.fraction) || 0,
      block: isInt(b.block) ? b.block : -1,
      anchors: Array.isArray(b.anchors) ? b.anchors.filter((a) => typeof a === 'string').slice(0, 1000) : []
    })
  })
  ipcMain.handle(IPC.deleteBookmark, (_e, id: unknown) => {
    if (!isInt(id)) throw new Error('Invalid id')
    db.deleteBookmark(id)
  })
  ipcMain.handle(IPC.renameBookmark, (_e, id: unknown, label: unknown) => {
    if (!isInt(id) || typeof label !== 'string') throw new Error('Invalid bookmark')
    db.renameBookmark(id, label.trim().slice(0, 200))
  })
  ipcMain.handle(IPC.getBooksFolder, () => booksFolder(db))
  ipcMain.handle(IPC.chooseBooksFolder, (e) => chooseBooksFolder(db, BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle(IPC.stopBooksFolder, () => stopBooksFolder(db))
  ipcMain.handle(IPC.scanBooksFolder, () => scanBooksFolder(db))
  ipcMain.handle(IPC.createBackup, (e, kind: unknown, settings: unknown) => {
    if (kind !== 'full' && kind !== 'study') throw new Error('Invalid backup request')
    const clean = Object.fromEntries(
      Object.entries((settings ?? {}) as object).filter(([, v]) => typeof v === 'string' && v.length < 10000)
    ) as Record<string, string>
    return createBackup(db, kind, clean, BrowserWindow.fromWebContents(e.sender))
  })
  ipcMain.handle(IPC.restoreBackup, (e) => restoreBackup(db, BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle(IPC.listProgress, (_e, documentId: unknown) => {
    if (!isInt(documentId)) throw new Error('Invalid id')
    return db.listProgress(documentId)
  })
  ipcMain.handle(IPC.setProgress, (_e, documentId: unknown, keys: unknown, status: unknown) => {
    if (!isInt(documentId) || !Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) {
      throw new Error('Invalid progress')
    }
    if (status !== null && status !== 'read' && status !== 'reviewed') throw new Error('Invalid progress')
    db.setProgress(documentId, keys.slice(0, 10000), status)
  })

  ipcMain.on(IPC.menuState, (_e, state: unknown) => {
    const m = (state ?? {}) as Partial<Record<keyof MenuState, unknown>>
    const next: MenuState = {
      hasBook: m.hasBook === true,
      hasPageNumbers: m.hasPageNumbers === true,
      isEpub: m.isEpub === true,
      tidy: m.tidy === true,
      continuous: m.continuous === true
    }
    if (JSON.stringify(next) === JSON.stringify(menuState)) return
    menuState = next
    Menu.setApplicationMenu(buildMenu())
  })
  ipcMain.handle(IPC.addBooks, (e) => addBooks(db, BrowserWindow.fromWebContents(e.sender)))
  ipcMain.handle(IPC.openPending, async (e) => {
    const paths = takeFiles()
    if (!paths.length) return null
    // each file is its own book, so double-clicking never stops to ask about combining pictures
    const total: ImportSummary = { added: 0, duplicates: 0, failed: [], openId: null }
    for (const path of paths) {
      const s = await importPaths(db, parentOf(e), [path])
      total.added += s.added
      total.duplicates += s.duplicates
      total.failed.push(...s.failed)
      total.openId = s.openId ?? total.openId
    }
    return total
  })
  ipcMain.handle(IPC.listDocuments, () => db.listDocuments().map((d) => ({ ...d, missing: !hasFile(db, d.id) })))
  ipcMain.handle(IPC.getDocumentData, (_e, id: unknown, page: unknown) => {
    if (!isInt(id) || (page !== undefined && (!isInt(page) || page < 1))) throw new Error('Invalid id')
    return readDocumentData(db, id, page ?? 1)
  })
  ipcMain.handle(IPC.updateDocument, (_e, id: unknown, patch: unknown) => {
    if (!isInt(id)) throw new Error('Invalid id')
    return db.updateDocument(id, validatePatch(patch))
  })
  ipcMain.handle(IPC.deleteDocument, (_e, id: unknown) => {
    if (!isInt(id)) throw new Error('Invalid id')
    return removeDocument(db, id)
  })
  ipcMain.handle(IPC.listSections, (_e, documentId: unknown) => {
    if (!isInt(documentId)) throw new Error('Invalid id')
    return db.listSections(documentId)
  })
  ipcMain.handle(IPC.replaceSections, (_e, documentId: unknown, sections: unknown, fromBook: unknown) => {
    if (!isInt(documentId)) throw new Error('Invalid id')
    return db.replaceSections(documentId, validateSections(sections), fromBook === true)
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'E-Reader',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })

  win.once('ready-to-show', () => win.show())
  attachContextMenu(win)

  // No popups, no navigating away from the app itself
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => {
    if (!isLocalUrl(url)) e.preventDefault()
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// Single instance: two copies of the app must never open the same database file
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  // Windows taskbar and shortcuts group the app under this
  if (process.platform === 'win32') app.setAppUserModelId('local.ereader.app')
  queueFiles(process.argv, process.cwd())
  app.on('open-file', (e, path) => {
    e.preventDefault() // macOS
    if (queueFile(path)) BrowserWindow.getAllWindows()[0]?.webContents.send(IPC.openRequested)
  })

  app.on('second-instance', (_e, argv, workingDirectory) => {
    if (queueFiles(argv, workingDirectory)) BrowserWindow.getAllWindows()[0]?.webContents.send(IPC.openRequested)
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  installBundledDictionaries() // before any window exists, so Chromium finds the files and never downloads

  app.whenReady().then(() => {
    lockDownNetwork()
    setUpSpellCheck()
    db = new ReaderDb(join(app.getPath('userData'), 'library.db'))
    registerIpc()
    Menu.setApplicationMenu(buildMenu())
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('will-quit', () => {
    db?.close()
  })
}
