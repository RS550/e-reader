import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Bookmark,
  ChapterStatus,
  ExportKind,
  LibraryDocument,
  MenuCommand,
  NewSection,
  Note,
  PageSource,
  Section
} from '@shared/types'
import { openPdf } from './pdf'
import type { PDFDocumentProxy } from './pdf'
import { openEpub } from './epub'
import type { EpubBook } from './epub'
import EpubView from './EpubView'
import EpubSection from './EpubSection'
import Flow from './Flow'
import type { FlowHandle } from './Flow'
import FlowPages from './FlowPages'
import { percentOf } from '@shared/place'
import type { EpubHandle, Target } from './EpubView'
import { ImagePage, PdfPage } from './PagedView'
import type { Zoom } from './PagedView'
import ContentsEditor from './ContentsEditor'
import SettingsDialog from './SettingsDialog'
import NotesPanel from './NotesPanel'
import MarkTools from './MarkTools'
import type { MarkProps } from './PageLayer'
import { useMarks } from './useMarks'
import type { Tool } from './marks'
import { chapterKey, placeLabel, sectionAt, sectionPath } from '@shared/notes'
import ReviewSheet from './ReviewSheet'
import { useNotes } from './useNotes'
import Toc from './Toc'
import SearchPanel from './SearchPanel'
import ExportDialog from './ExportDialog'
import PagesDialog from './PagesDialog'
import { useSearch } from './useSearch'
import { readOutline } from './outline'
import { allGroupKeys, ancestorKeys, buildTree, filterSections, tokens } from './tocTree'
import { friendlyError } from './util'

interface Props {
  doc: LibraryDocument
  onDocumentChanged: () => Promise<void>
  onClose: () => void
  /** The book's pages were rearranged: open it afresh */
  onReload: () => Promise<void>
}

const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3]
const FONT_STEPS = [80, 90, 100, 115, 130, 150, 175, 200]

/** A convenience remembered on this computer; never worth failing over */
function remembered(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function remember(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}

export default function Reader({ doc, onDocumentChanged, onClose, onReload }: Props): React.JSX.Element {
  const isEpub = doc.format === 'epub'
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [book, setBook] = useState<EpubBook | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [target, setTarget] = useState<Target>({
    page: Math.max(doc.lastPage, 1),
    anchor: '',
    fraction: doc.lastFraction,
    tick: 0
  })
  // continuous scrolling is the normal way to read; the page you are on then follows the scrolling
  const [continuous, setContinuous] = useState(() => remembered('continuous', 'on') === 'on')
  const [at, setAt] = useState(target.page)
  const page = continuous ? at : target.page
  const flowRef = useRef<FlowHandle>(null)
  const [pageInput, setPageInput] = useState(String(page))
  const [position, setPosition] = useState<{ fraction: number; passed: string[] }>({
    fraction: doc.lastFraction,
    passed: []
  })
  const [zoom, setZoom] = useState<Zoom>('fit')
  const [fontScale, setFontScale] = useState(() => Number(remembered('fontScale', '100')) || 100)
  const [sections, setSections] = useState<Section[]>([])
  const [editing, setEditing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [arranging, setArranging] = useState(false)
  const rearranged = useRef(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const notes = useNotes(doc.id)
  const [sidebarTab, setSidebarTab] = useState<'contents' | 'notes' | 'search'>('notes')
  const [findText, setFindText] = useState('')
  const [findAt, setFindAt] = useState(-1)
  const findRef = useRef<HTMLInputElement>(null)
  const tabBeforeSearch = useRef<'contents' | 'notes'>('notes')
  const [sidebarOpen, setSidebarOpen] = useState(() => remembered('sidebarOpen', 'true') !== 'false')
  const [query, setQuery] = useState('')
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set())
  const [revealTick, setRevealTick] = useState(0)
  const searchRef = useRef<HTMLInputElement>(null)
  // remembered for each book, since only some books need it
  const [tidy, setTidy] = useState(() => remembered(`tidy:${doc.id}`, 'off') === 'on')
  const [notice, setNotice] = useState<string | null>(null)
  const marks = useMarks(doc.id, setNotice)
  const [tool, setTool] = useState<Tool>('none')
  const [color, setColor] = useState(() => remembered('markColor', 'yellow'))
  const [coversHidden, setCoversHidden] = useState(false)
  const [peeked, setPeeked] = useState<Set<string>>(() => new Set())
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [progress, setProgress] = useState<Record<string, ChapterStatus>>({})
  const [naming, setNaming] = useState<{ id: number; label: string } | null>(null)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const viewerRef = useRef<HTMLDivElement>(null)
  const epubRef = useRef<EpubHandle>(null)
  const [viewerWidth, setViewerWidth] = useState(800)

  const pageCount = pdf?.numPages ?? book?.chapters.length ?? doc.pageCount

  function setSidebar(open: boolean): void {
    setSidebarOpen(open)
    remember('sidebarOpen', String(open))
  }

  // ---- open the book, and read its own contents the first time ----
  useEffect(() => {
    let cancelled = false
    let loadedPdf: PDFDocumentProxy | null = null

    async function load(): Promise<void> {
      let count = doc.pageCount
      let own: NewSection[] = []
      if (doc.format === 'pdf') {
        const p = await openPdf(await window.reader.getDocumentData(doc.id))
        if (cancelled) return void p.loadingTask.destroy()
        loadedPdf = p
        setPdf(p)
        count = p.numPages
        if (!doc.tocImported) own = (await readOutline(p, doc.pageOffset).catch(() => null))?.sections ?? []
      } else if (doc.format === 'epub') {
        const b = openEpub(await window.reader.getDocumentData(doc.id))
        if (cancelled) return
        setBook(b)
        count = b.chapters.length
        own = b.contents
      }
      if (cancelled) return
      if (!doc.tocImported) {
        if (own.length > 0) setSections(await window.reader.replaceSections(doc.id, own.slice(0, 10000), true))
        await window.reader.updateDocument(doc.id, { pageCount: count, tocImported: true })
        await onDocumentChanged()
      }
    }

    load().catch((e: unknown) => {
      if (cancelled) return
      if (e instanceof Error && e.name === 'PasswordException') {
        setLoadError('This PDF is password protected, which is not supported.')
      } else setLoadError(friendlyError(e))
    })
    return () => {
      cancelled = true
      if (loadedPdf) void loadedPdf.loadingTask.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id])

  useEffect(() => {
    void window.reader.listSections(doc.id).then((list) => setSections((now) => (now.length > 0 ? now : list)))
  }, [doc.id])

  // ---- track viewer width for fit-to-width ----
  useEffect(() => {
    const el = viewerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewerWidth(el.clientWidth))
    ro.observe(el)
    setViewerWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  // ---- remember where we were ----
  const place = useRef({ lastPage: page, lastFraction: position.fraction })
  place.current = { lastPage: page, lastFraction: isEpub || continuous ? position.fraction : 0 }
  const savePlace = useCallback(() => {
    // a removed book has nothing left to save to, and a rearranged one already knows the new page
    if (rearranged.current) return
    void window.reader.updateDocument(doc.id, place.current).catch(() => undefined)
  }, [doc.id])
  useEffect(() => {
    const t = setTimeout(savePlace, 400)
    return () => clearTimeout(t)
  }, [page, position.fraction, savePlace])
  useEffect(() => {
    window.addEventListener('beforeunload', savePlace)
    return () => {
      window.removeEventListener('beforeunload', savePlace)
      savePlace()
    }
  }, [savePlace])

  useEffect(() => {
    setPageInput(String(page))
    if (!continuous) viewerRef.current?.scrollTo({ top: 0 })
  }, [page]) // eslint-disable-line react-hooks/exhaustive-deps

  const goTo = useCallback(
    (n: number, anchor = '', fraction = 0, block = -1, find?: Target['find']) => {
      if (!Number.isFinite(n)) return
      const max = pageCount > 0 ? pageCount : n
      const next = Math.min(Math.max(Math.round(n), 1), max)
      setTarget((t) => ({ page: next, anchor, fraction, block, find, tick: t.tick + 1 }))
      setAt(next)
      setPosition({ fraction, passed: [] })
    },
    [pageCount]
  )

  const turn = (direction: 1 | -1): void => {
    if (isEpub && !continuous) epubRef.current?.turn(direction)
    else if (page + direction >= 1 && page + direction <= pageCount) goTo(page + direction)
  }

  // ---- side panel ----
  function toggleNotes(): void {
    if (!sidebarOpen) setSidebar(true)
    setSidebarTab(sidebarTab === 'notes' ? 'contents' : 'notes')
  }

  function focusSearch(): void {
    if (!sidebarOpen) setSidebar(true)
    setSidebarTab('contents')
    setTimeout(() => {
      searchRef.current?.focus()
      searchRef.current?.select()
    }, 30)
  }

  // ---- find in the book ----
  const results = useSearch(findText, pdf, book)
  const findOpen = sidebarOpen && sidebarTab === 'search'
  useEffect(() => setFindAt(-1), [results.query])

  function openFind(): void {
    if (sidebarTab !== 'search') tabBeforeSearch.current = sidebarTab
    if (!sidebarOpen) setSidebar(true)
    setSidebarTab('search')
    setTimeout(() => {
      findRef.current?.focus()
      findRef.current?.select()
    }, 30)
  }

  const closeFind = (): void => setSidebarTab(tabBeforeSearch.current)

  function goToHit(index: number): void {
    const hit = results.hits[index]
    if (!hit) return
    setFindAt(index)
    goTo(hit.page, '', 0, -1, { query: results.query, ordinal: hit.ordinal })
  }

  /** The next or previous match; the first one starts from the page you are on */
  function stepHit(direction: 1 | -1): void {
    const { hits } = results
    if (!hits.length) return
    if (findAt >= 0) return goToHit((findAt + direction + hits.length) % hits.length)
    const ahead = hits.findIndex((h) => h.page >= page)
    const behind = hits.map((h) => h.page <= page).lastIndexOf(true)
    goToHit(direction > 0 ? Math.max(ahead, 0) : behind >= 0 ? behind : hits.length - 1)
  }

  const topBlock = (): number => (continuous ? flowRef.current?.topBlock() : epubRef.current?.topBlock()) ?? -1

  // ---- notes ----
  function newNote(): void {
    void notes.add({
      page,
      fraction: isEpub ? position.fraction : 0,
      block: isEpub ? topBlock() : -1,
      anchors: isEpub ? position.passed : []
    })
  }

  function jumpToNote(note: Note): void {
    if (note.page !== null) goTo(note.page, '', note.fraction, note.block)
  }

  // ---- bookmarks and chapter progress ----
  useEffect(() => {
    void window.reader.listBookmarks(doc.id).then(setBookmarks)
    void window.reader.listProgress(doc.id).then(setProgress)
  }, [doc.id])

  async function saveName(): Promise<void> {
    if (!naming) return
    setNaming(null)
    await window.reader.renameBookmark(naming.id, naming.label)
    setBookmarks(await window.reader.listBookmarks(doc.id))
  }

  // an EPUB section scrolls, so a bookmark there also has to be near where you are
  const bookmarkHere = bookmarks.find(
    (b) => b.page === page && (!isEpub || Math.abs(b.fraction - position.fraction) < 0.02)
  )

  async function toggleBookmark(): Promise<void> {
    try {
      if (bookmarkHere) await window.reader.deleteBookmark(bookmarkHere.id)
      else {
        await window.reader.addBookmark(doc.id, {
          page,
          fraction: isEpub ? position.fraction : 0,
          block: isEpub ? topBlock() : -1,
          anchors: isEpub ? position.passed : []
        })
      }
      setBookmarks(await window.reader.listBookmarks(doc.id))
    } catch {
      setNotice('Could not save the bookmark.')
    }
  }

  function bookmarkLabel(b: Bookmark): { chapter: string; place: string } {
    const s = sectionAt(sections, b.page, b.anchors, doc.pageOffset, isEpub)
    const place = placeLabel({ ...b, content: { type: 'doc' }, createdAt: '', updatedAt: '' }, doc.format, doc.pageOffset)
    return { chapter: s?.title ?? '', place }
  }

  async function setStatus(keys: string[], status: ChapterStatus | null): Promise<void> {
    try {
      await window.reader.setProgress(doc.id, keys, status)
      setProgress(await window.reader.listProgress(doc.id))
    } catch {
      setNotice('Could not save your progress.')
    }
  }

  const readCount = sections.filter((s) => progress[chapterKey(s)]).length
  const reviewedCount = sections.filter((s) => progress[chapterKey(s)] === 'reviewed').length

  function openReview(): void {
    void notes.flush()
    setTool('none')
    // start on the chapter being read; the sheet falls back to the whole book if it has no notes
    setReviewing(currentSection ? sectionPath(currentSection) : '')
  }

  // ---- size the side panel: notes want more room than contents ----
  const [widths, setWidths] = useState(() => ({
    contents: Number(remembered('contentsWidth', '300')) || 300,
    notes: Number(remembered('notesWidth', '380')) || 380
  }))
  const widthOf = sidebarTab === 'contents' ? 'contents' : 'notes' // search shares the notes width
  function startResize(e: React.PointerEvent<HTMLDivElement>): void {
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    let width = widths[widthOf]
    const move = (m: PointerEvent): void => {
      width = Math.round(Math.min(Math.max(m.clientX, 240), Math.min(700, window.innerWidth - 360)))
      setWidths((w) => ({ ...w, [widthOf]: width }))
    }
    const stop = (): void => {
      handle.removeEventListener('pointermove', move)
      remember(`${widthOf}Width`, String(width))
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('lostpointercapture', stop, { once: true })
  }

  // ---- keyboard (the handler is replaced every render; EPUB pages forward their keys to it too) ----
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyHandler.current = (e) => {
    if (settingsOpen || editing || exporting || arranging) return // dialogs handle their own keys
    if (reviewing !== null) {
      if (e.key === 'Escape') setReviewing(null)
      return
    }
    const t = e.target as HTMLElement | null
    const typing = !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
    if (t?.isContentEditable && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() !== 'f') return // Ctrl+B is bold while writing
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      return e.shiftKey ? focusSearch() : openFind()
    }
    if (e.key === 'F3' && findOpen) {
      e.preventDefault()
      return stepHit(e.shiftKey ? -1 : 1)
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault()
      return setSidebar(!sidebarOpen)
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault()
      return void toggleBookmark()
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
      e.preventDefault()
      return openReview()
    }
    if (typing) return
    const key = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y') && toolsVisible) {
      e.preventDefault()
      if (key === 'y' || e.shiftKey) redoMark()
      else undoMark()
      return
    }
    if (e.key === 'Escape') return findOpen ? closeFind() : setTool('none')
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (t?.tagName === 'BUTTON' && e.key === ' ') return
    if (continuous) {
      // up and down scroll; left and right go from page to page
      const flow = flowRef.current
      if (e.key === 'ArrowDown') flow?.scrollBy(60)
      else if (e.key === 'ArrowUp') flow?.scrollBy(-60)
      else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) flow?.scrollByScreen(1)
      else if (e.key === 'PageUp' || e.key === ' ') flow?.scrollByScreen(-1)
      else if (e.key === 'ArrowRight') goTo(page + 1)
      else if (e.key === 'ArrowLeft') goTo(page - 1)
      else if (e.key === 'Home') goTo(1)
      else if (e.key === 'End') goTo(pageCount, '', 1)
      else return
      e.preventDefault()
      return
    }
    const forward = e.key === 'ArrowRight' || e.key === 'PageDown' || (isEpub && e.key === ' ' && !e.shiftKey)
    const back = e.key === 'ArrowLeft' || e.key === 'PageUp' || (isEpub && e.key === ' ' && e.shiftKey)
    if (forward || back) {
      e.preventDefault()
      turn(forward ? 1 : -1)
    } else if (e.key === 'Home') goTo(1)
    else if (e.key === 'End') goTo(pageCount)
  }
  const onKey = useCallback((e: KeyboardEvent) => keyHandler.current(e), [])
  useEffect(() => {
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onKey])

  // ---- highlighter, drawing and covers ----
  // the tools live in the notes panel, so none stays switched on while that is out of sight
  const toolsVisible = sidebarOpen && sidebarTab === 'notes'
  useEffect(() => {
    if (!toolsVisible) setTool('none')
  }, [toolsVisible])
  // covers go back on when you leave a page
  useEffect(() => {
    if (!continuous) setPeeked(new Set()) // when scrolling, both pages can be in view
  }, [page]) // eslint-disable-line react-hooks/exhaustive-deps

  const hit = results.hits[findAt]
  const markingFor = (page: number): MarkProps => ({
    marks: marks.get(page),
    find:
      findOpen && results.query
        ? { query: results.query, current: hit?.page === page ? hit.ordinal : -1, tick: target.tick, reveal: !continuous }
        : undefined,
    tool,
    color,
    coversHidden,
    peeked,
    onPeek: (id) =>
      setPeeked((now) => {
        const next = new Set(now)
        if (!next.delete(id)) next.add(id)
        return next
      }),
    onPreview: (m) => marks.preview(page, m),
    onCommit: (before, after) => {
      marks.commit(page, before, after)
      // a cover just made should be seen working
      if (after.covers.length > before.covers.length || after.text.filter((t) => t.kind === 'cover').length > before.text.filter((t) => t.kind === 'cover').length) {
        setCoversHidden(false)
      }
    }
  })
  const marking = markingFor(page)

  // while scrolling, undo takes back your latest mark wherever it is
  const undoPage = continuous ? marks.lastChanged() : page
  const redoPage = continuous ? marks.lastUndone() : page
  function undoMark(): void {
    if (undoPage) marks.undo(undoPage)
  }
  function redoMark(): void {
    if (redoPage) marks.redo(redoPage)
  }

  async function exportNotes(kind: ExportKind, scope?: string): Promise<void> {
    setNotice(null)
    try {
      await notes.flush()
      const path = await window.reader.exportNotes(doc.id, kind, scope)
      if (path) setNotice(`Notes saved to ${path}`)
    } catch (e) {
      setNotice(`Could not export: ${friendlyError(e)}`)
    }
  }

  // ---- contents: collapsible tree and search ----
  const toks = useMemo(() => tokens(query), [query])
  const searching = toks.length > 0
  const filteredSections = useMemo(() => filterSections(sections, toks), [sections, toks])
  const tree = useMemo(() => buildTree(filteredSections), [filteredSections])
  const fullTree = useMemo(() => buildTree(sections), [sections])
  const hasGroups = useMemo(() => allGroupKeys(fullTree).length > 0, [fullTree])

  const pageOf = useCallback((s: Section) => s.printedPage + doc.pageOffset, [doc.pageOffset])
  const currentSection = useMemo(
    () => sectionAt(sections, page, position.passed, doc.pageOffset, isEpub),
    [sections, page, position.passed, doc.pageOffset, isEpub]
  )

  const anchorsFor = (n: number): string[] => sections.filter((s) => s.anchor && pageOf(s) === n).map((s) => s.anchor)

  // open the groups around the current entry as the page changes, and scroll it into view
  useEffect(() => {
    if (!currentSection) return
    const keys = ancestorKeys(currentSection)
    setOpenGroups((prev) => (keys.every((k) => prev.has(k)) ? prev : new Set([...prev, ...keys])))
    setRevealTick((t) => t + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSection?.id])

  function toggleGroup(key: string): void {
    setOpenGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function saveSections(list: NewSection[], fromBook: boolean): Promise<void> {
    setSections(await window.reader.replaceSections(doc.id, list, fromBook))
    await onDocumentChanged()
  }

  async function applyOffset(printed: number): Promise<void> {
    await window.reader.updateDocument(doc.id, { pageOffset: page - printed })
    setSections(await window.reader.listSections(doc.id))
    await onDocumentChanged()
  }

  async function removeBook(): Promise<void> {
    const ok = window.confirm(
      `Remove “${doc.title}” from the library, along with its notes and contents? Your original file is not touched.`
    )
    if (!ok) return
    await window.reader.deleteDocument(doc.id)
    onClose()
  }

  /** Saves a new arrangement of pages. False if the reader thought better of it. */
  async function applyPages(plan: PageSource[], removed: number[]): Promise<boolean> {
    await notes.flush()
    const marked = new Set((await window.reader.listMarks(doc.id)).map((m) => m.page))
    const lost = removed.filter(
      (p) => marked.has(p) || bookmarks.some((b) => b.page === p) || notes.notes.some((n) => n.page === p)
    )
    if (
      lost.length &&
      !window.confirm(
        `${lost.length === 1 ? `Page ${lost[0]} has` : `Pages ${lost.join(', ')} have`} notes, marks or bookmarks. Remove anyway? Highlights, drawings and bookmarks there are deleted. Notes are kept as notes on the whole book.`
      )
    ) {
      return false
    }
    await window.reader.applyPages(doc.id, plan)
    rearranged.current = true
    await onReload()
    return true
  }

  // ---- menu bar ----
  useEffect(() => {
    window.reader.setMenuState({ hasBook: true, hasPageNumbers: !isEpub, isEpub, tidy, continuous })
  }, [isEpub, tidy, continuous])
  useEffect(
    () => () => window.reader.setMenuState({ hasBook: false, hasPageNumbers: false, isEpub: false, tidy: false, continuous: true }),
    []
  )

  const menuHandler = useRef<(c: MenuCommand) => void>(() => undefined)
  menuHandler.current = (command) => {
    if (command === 'toggle-sidebar') setSidebar(!sidebarOpen)
    else if (command === 'open-settings') setSettingsOpen(true)
    else if (command === 'edit-contents') setEditing(true)
    else if (command === 'export-book') {
      void notes.flush()
      setExporting(true)
    } else if (command === 'arrange-pages') {
      if (!isEpub && !loadError && pageCount > 0 && (doc.format === 'images' || pdf)) setArranging(true)
    }
    else if (command === 'remove-book') void removeBook()
    else if (command === 'toggle-continuous') {
      remember('continuous', continuous ? 'off' : 'on')
      setContinuous(!continuous)
      goTo(page, '', position.fraction) // stay where you are
    } else if (command === 'toggle-tidy') {
      remember(`tidy:${doc.id}`, tidy ? 'off' : 'on')
      setTidy(!tidy)
    } else if (command === 'export-docx') void exportNotes('docx')
    else if (command === 'export-txt') void exportNotes('txt')
    else if (command === 'focus-search') focusSearch()
    else if (command === 'find-in-book') openFind()
    else if (command === 'toggle-bookmark') void toggleBookmark()
    else if (command === 'review-sheet') openReview()
  }
  useEffect(() => window.reader.onMenuCommand((c) => menuHandler.current(c)), [])

  // ---- size: page zoom, or text size for EPUB ----
  function resize(direction: 1 | -1): void {
    if (isEpub) {
      const next =
        direction > 0
          ? (FONT_STEPS.find((s) => s > fontScale) ?? fontScale)
          : ([...FONT_STEPS].reverse().find((s) => s < fontScale) ?? fontScale)
      setFontScale(next)
      remember('fontScale', String(next))
      return
    }
    const cur = zoom === 'fit' ? 1 : zoom
    setZoom(
      direction > 0
        ? (ZOOM_STEPS.find((z) => z > cur + 0.01) ?? cur)
        : ([...ZOOM_STEPS].reverse().find((z) => z < cur - 0.01) ?? cur)
    )
  }
  const resetSize = (): void => {
    if (!isEpub) return setZoom('fit')
    setFontScale(100)
    remember('fontScale', '100')
  }

  const atStart = page <= 1 && (!isEpub || continuous || position.fraction <= 0.001)
  const atEnd = pageCount > 0 && page >= pageCount && (!isEpub || continuous || position.fraction >= 0.999)
  const printedPage = page - doc.pageOffset

  return (
    <div className="reader">
      <aside
        className={`sidebar${sidebarOpen ? '' : ' collapsed'}`}
        aria-hidden={!sidebarOpen}
        style={{ width: widths[widthOf] }}
      >
        <div className="sidebar-head">
          <strong title={doc.title}>{sidebarTab === 'notes' ? 'Notes' : sidebarTab === 'search' ? 'Search' : doc.title}</strong>
          {sidebarTab === 'search' && (
            <button className="icon-btn" onClick={closeFind} aria-label="Close search" title="Close search (Esc)">
              ×
            </button>
          )}
          <button
            hidden={sidebarTab === 'search'}
            className={`icon-btn${sidebarTab === 'notes' ? ' on' : ''}`}
            onClick={toggleNotes}
            aria-pressed={sidebarTab === 'notes'}
            aria-label="Notes"
            title={sidebarTab === 'notes' ? 'Show contents' : 'Show notes'}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25zM20.7 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
                fill="currentColor"
              />
            </svg>
          </button>
        </div>

        {sidebarTab === 'search' ? (
          <SearchPanel
            inputRef={findRef}
            typed={findText}
            onType={setFindText}
            result={results}
            current={findAt}
            pageCount={pageCount}
            picturesOnly={doc.format === 'images'}
            isEpub={isEpub}
            placeOf={(n) => ({
              chapter: sectionAt(sections, n, [], doc.pageOffset, isEpub)?.title ?? '',
              place: isEpub ? `Section ${n}` : n - doc.pageOffset >= 1 ? `p. ${n - doc.pageOffset}` : `file p. ${n}`
            })}
            onGo={goToHit}
            onStep={stepHit}
            onClose={closeFind}
          />
        ) : sidebarTab === 'notes' ? (
          <NotesPanel
            doc={doc}
            sections={sections}
            store={notes}
            onNew={newNote}
            onReview={openReview}
            onJump={jumpToNote}
            tools={
              <MarkTools
                canDraw={!isEpub}
                tool={tool}
                color={color}
                coversHidden={coversHidden}
                canUndo={!!undoPage && marks.canUndo(undoPage)}
                canRedo={!!redoPage && marks.canRedo(redoPage)}
                onTool={setTool}
                onColor={(c) => {
                  setColor(c)
                  remember('markColor', c)
                }}
                onToggleCovers={() => {
                  setCoversHidden((h) => !h)
                  setPeeked(new Set())
                }}
                onUndo={undoMark}
                onRedo={redoMark}
              />
            }
          />
        ) : (
          <>
            <div className="search">
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuery('')
                }}
                placeholder="Search contents"
                aria-label="Search contents"
                spellCheck
              />
            </div>
            <nav className="toc" aria-label="Contents">
              {bookmarks.length > 0 && !searching && (
                <details className="bookmarks" open>
                  <summary>Bookmarks ({bookmarks.length})</summary>
                  {bookmarks.map((b) => {
                    const { chapter, place } = bookmarkLabel(b)
                    const name = b.label || chapter || place
                    return (
                      <div key={b.id} className="bookmark">
                        {naming?.id === b.id ? (
                          <input
                            autoFocus
                            value={naming.label}
                            placeholder={chapter || place}
                            maxLength={200}
                            aria-label="Bookmark name"
                            onChange={(e) => setNaming({ id: b.id, label: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void saveName()
                              if (e.key === 'Escape') setNaming(null)
                            }}
                            onBlur={() => void saveName()}
                          />
                        ) : (
                          <button className="bookmark-go" onClick={() => goTo(b.page, '', b.fraction, b.block)}>
                            <span>{name}</span>
                            {name !== place && <span className="muted">{place}</span>}
                          </button>
                        )}
                        <button
                          className="link"
                          aria-label={`Rename bookmark at ${place}`}
                          title="Name this bookmark"
                          onClick={() => setNaming({ id: b.id, label: b.label })}
                        >
                          ✎
                        </button>
                        <button
                          className="link"
                          aria-label={`Remove bookmark at ${place}`}
                          title="Remove bookmark"
                          onClick={() => void window.reader.deleteBookmark(b.id).then(() => window.reader.listBookmarks(doc.id)).then(setBookmarks)}
                        >
                          ×
                        </button>
                      </div>
                    )
                  })}
                </details>
              )}
              {sections.length > 0 && !searching && (
                <div className="progress">
                  <progress max={sections.length} value={readCount} aria-label="Chapters read" />
                  <span className="muted">
                    {readCount} of {sections.length} read · {reviewedCount} reviewed
                  </span>
                </div>
              )}
              {sections.length === 0 && (
                <p className="muted pad">
                  This book has no built-in table of contents. You can add one from the Edit menu.
                </p>
              )}
              {hasGroups && !searching && (
                <div className="toc-tools">
                  <button className="link" onClick={() => setOpenGroups(new Set(allGroupKeys(fullTree)))}>
                    Expand all
                  </button>
                  <button className="link" onClick={() => setOpenGroups(new Set())}>
                    Collapse all
                  </button>
                </div>
              )}
              {searching && filteredSections.length === 0 && sections.length > 0 && (
                <p className="muted pad">No contents match “{query.trim()}”.</p>
              )}
              <Toc
                entries={tree}
                open={openGroups}
                forceOpen={searching}
                onToggle={toggleGroup}
                currentSectionId={currentSection?.id ?? null}
                revealTick={revealTick}
                onJump={(s) => goTo(pageOf(s), s.anchor)}
                showPages={!isEpub}
                progress={progress}
                onStatus={(s, status) => void setStatus([chapterKey(s)], status)}
              />
            </nav>
          </>
        )}
      </aside>
      {sidebarOpen && <div className="resizer" onPointerDown={startResize} title="Drag to resize the panel" />}

      <section className="main">
        <div className="toolbar">
          <button className="secondary small" onClick={onClose} title="Back to the library (Ctrl+L)">
            Library
          </button>
          <button
            className="secondary small"
            onClick={() => setSidebar(!sidebarOpen)}
            aria-expanded={sidebarOpen}
            aria-label={sidebarOpen ? 'Hide side panel' : 'Show side panel'}
            title={`${sidebarOpen ? 'Hide' : 'Show'} side panel (Ctrl+B)`}
          >
            ☰
          </button>
          <button className="secondary small" onClick={() => turn(-1)} disabled={atStart} aria-label="Previous page">
            ‹ Prev
          </button>
          <form
            className="page-form"
            onSubmit={(e) => {
              e.preventDefault()
              goTo(parseInt(pageInput, 10))
            }}
          >
            {isEpub && <span className="muted">Section&nbsp;</span>}
            <input
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
              onBlur={() => setPageInput(String(page))}
              aria-label={isEpub ? 'Section number' : 'Page number'}
              className="page-input"
            />
            <span className="muted">&nbsp;/ {pageCount || '…'}</span>
          </form>
          <button className="secondary small" onClick={() => turn(1)} disabled={atEnd} aria-label="Next page">
            Next ›
          </button>
          {isEpub && <span className="muted">{percentOf(position.fraction)}%</span>}
          {!isEpub && doc.pageOffset !== 0 && printedPage >= 1 && <span className="muted">(book p. {printedPage})</span>}
          <span className="spacer" />
          <button
            className="secondary small bookmark-toggle"
            onClick={() => (findOpen ? closeFind() : openFind())}
            aria-pressed={findOpen}
            aria-label="Find in book"
            title="Find in this book (Ctrl+F)"
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
              <path d="M15 15l6 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
          <button
            className={`secondary small bookmark-toggle${bookmarkHere ? ' on' : ''}`}
            onClick={() => void toggleBookmark()}
            aria-pressed={!!bookmarkHere}
            aria-label="Bookmark"
            title={`${bookmarkHere ? 'Remove bookmark' : 'Bookmark this page'} (Ctrl+D)`}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path d="M6 3h12v18l-6-4.500L6 21z" fill={bookmarkHere ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            </svg>
          </button>
          <button className="secondary small" onClick={() => resize(-1)} aria-label={isEpub ? 'Smaller text' : 'Zoom out'}>
            {isEpub ? 'A−' : '−'}
          </button>
          <button className="secondary small" onClick={resetSize} title="Reset size">
            {isEpub ? `${fontScale}%` : zoom === 'fit' ? 'Fit' : `${Math.round(zoom * 100)}%`}
          </button>
          <button className="secondary small" onClick={() => resize(1)} aria-label={isEpub ? 'Larger text' : 'Zoom in'}>
            {isEpub ? 'A+' : '+'}
          </button>
        </div>

        {notice && (
          <div className="notice" role="status">
            <span>{notice}</span>
            <button className="link" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        <div className={`viewer${isEpub ? (continuous ? ' epub-flow' : ' epub') : ''}`} ref={viewerRef}>
          {loadError && <p className="error pad">Could not open this book: {loadError}</p>}
          {!loadError && ((doc.format === 'pdf' && !pdf) || (isEpub && !book)) && <p className="muted pad">Opening…</p>}
          {continuous && !isEpub && pageCount > 0 && (doc.format === 'images' || pdf) && (
            <FlowPages
              ref={flowRef}
              pdf={pdf}
              docId={doc.id}
              count={pageCount}
              zoom={zoom}
              viewerWidth={viewerWidth}
              viewer={viewerRef}
              target={target}
              onError={setLoadError}
              markingFor={markingFor}
              onPosition={(n, fraction) => {
                setAt(n)
                setPosition((p) => (p.fraction === fraction && p.passed.length === 0 ? p : { fraction, passed: [] }))
              }}
            />
          )}
          {!continuous && pdf && <PdfPage pdf={pdf} page={page} zoom={zoom} viewerWidth={viewerWidth} onError={setLoadError} marking={marking} />}
          {!continuous && doc.format === 'images' && (
            <ImagePage docId={doc.id} page={page} zoom={zoom} viewerWidth={viewerWidth} onError={setLoadError} marking={marking} />
          )}
          {continuous && book && (
            <Flow
              ref={flowRef}
              count={book.chapters.length}
              viewer={viewerRef}
              target={target}
              layoutKey={`${fontScale}:${tidy}:${viewerWidth}`}
              estimate={() => 700}
              onPosition={(n, fraction, passed) => {
                setAt(n)
                setPosition((p) =>
                  p.fraction === fraction && p.passed.join('\n') === passed.join('\n') ? p : { fraction, passed }
                )
              }}
            >
              {(n, slot) => (
                <EpubSection
                  book={book}
                  index={n - 1}
                  fontScale={fontScale}
                  anchors={anchorsFor(n)}
                  marking={markingFor(n)}
                  tidy={tidy}
                  slot={slot}
                  onGo={goTo}
                  onKey={onKey}
                />
              )}
            </Flow>
          )}
          {!continuous && book && (
            <EpubView
              ref={epubRef}
              book={book}
              target={target}
              fontScale={fontScale}
              anchors={anchorsFor(page)}
              onPosition={(fraction, passed) =>
                setPosition((p) =>
                  p.fraction === fraction && p.passed.join('\n') === passed.join('\n') ? p : { fraction, passed }
                )
              }
              onGo={goTo}
              onKey={onKey}
              marking={marking}
              tidy={tidy}
            />
          )}
        </div>
      </section>

      {reviewing !== null && (
        <ReviewSheet
          doc={doc}
          notes={notes.notes}
          sections={sections}
          initialScope={reviewing}
          message={notice}
          onJump={(note) => {
            setReviewing(null)
            jumpToNote(note)
          }}
          onExport={(kind, scope) => void exportNotes(kind, scope)}
          onReviewed={(keys) => void setStatus(keys, 'reviewed')}
          onClose={() => setReviewing(null)}
        />
      )}

      {exporting && (
        <ExportDialog doc={doc} pdf={pdf} book={book} pageCount={pageCount} tidy={tidy} onClose={() => setExporting(false)} />
      )}
      {arranging && (
        <PagesDialog doc={doc} pdf={pdf} pageCount={pageCount} onApply={applyPages} onClose={() => setArranging(false)} />
      )}
      {editing && (
        <ContentsEditor
          format={doc.format}
          sections={sections}
          sectionsFromBook={doc.tocFromBook}
          onSave={saveSections}
          onClose={() => setEditing(false)}
          onLoadOutline={async () => {
            if (book) return { sections: book.contents, dropped: 0 }
            return pdf ? readOutline(pdf, doc.pageOffset) : null
          }}
        />
      )}

      {settingsOpen && !isEpub && (
        <SettingsDialog doc={doc} page={page} onSetPrinted={applyOffset} onClose={() => setSettingsOpen(false)} />
      )}
    </div>
  )
}
