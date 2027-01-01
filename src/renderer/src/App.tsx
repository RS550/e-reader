import { useCallback, useEffect, useRef, useState } from 'react'
import type { BackupKind, ImportSummary, LibraryDocument, MenuCommand } from '@shared/types'
import Library from './Library'
import Reader from './Reader'
import { readPresets } from './ColorChoices'
import { friendlyError } from './util'

function describe(s: ImportSummary): string | null {
  const parts: string[] = []
  if (s.added > 1) parts.push(`Added ${s.added} books.`)
  if (s.duplicates > 0) parts.push(`${s.duplicates} already in the library.`)
  for (const f of s.failed) parts.push(`${f.fileName}: ${f.reason}`)
  return parts.join(' ') || null
}

export default function App(): React.JSX.Element {
  const [docs, setDocs] = useState<LibraryDocument[] | null>(null)
  const [openId, setOpenId] = useState<number | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0) // bumped to open a book afresh

  const refresh = useCallback(async () => {
    try {
      setDocs(await window.reader.listDocuments())
    } catch (e) {
      setMessage(friendlyError(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // returning to the library reloads it, so it shows where each book is now up to
  async function show(id: number | null): Promise<void> {
    await refresh()
    setOpenId(id)
  }

  async function add(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      const summary = await window.reader.addBooks()
      if (!summary) return
      setMessage(describe(summary))
      await show(summary.openId)
    } catch (e) {
      setMessage(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  // ---- files opened from Explorer ----
  async function openRequested(): Promise<void> {
    try {
      const summary = await window.reader.openPending()
      if (!summary) return
      setMessage(summary.failed.length ? describe(summary) : null)
      await show(summary.openId)
    } catch (e) {
      setMessage(friendlyError(e))
    }
  }
  useEffect(() => {
    void openRequested()
    return window.reader.onOpenRequest(() => void openRequested())
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- books folder ----
  const [folder, setFolder] = useState<string | null>(null)
  useEffect(() => void window.reader.getBooksFolder().then(setFolder), [])

  const scan = useCallback(async () => {
    try {
      const found = await window.reader.scanBooksFolder()
      if (found.added === 0 && found.failed.length === 0) return
      await refresh()
      const parts = found.added ? [`Added ${found.added} from your books folder.`] : []
      for (const f of found.failed) parts.push(`${f.fileName}: ${f.reason}`)
      setMessage(parts.join(' '))
    } catch (e) {
      setMessage(friendlyError(e))
    }
  }, [refresh])

  // while the library is showing, look for new files now and then
  useEffect(() => {
    if (openId !== null || !folder) return
    void scan()
    const timer = setInterval(() => void scan(), 10000)
    window.addEventListener('focus', scan)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', scan)
    }
  }, [openId, folder, scan])

  async function chooseFolder(): Promise<void> {
    await show(null)
    setFolder(await window.reader.chooseBooksFolder())
    await scan()
  }

  async function stopFolder(): Promise<void> {
    await window.reader.stopBooksFolder()
    setFolder(null)
  }

  // ---- backup and restore ----
  /** Closes any open book first, which saves whatever is being written */
  async function withLibrary(working: string, task: () => Promise<string | null>): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      await show(null)
      setMessage(working)
      // let the closing book send off its last changes
      await new Promise((done) => setTimeout(done, 200))
      setMessage(await task())
      await refresh()
    } catch (e) {
      setMessage(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const backup = (kind: BackupKind): Promise<void> =>
    withLibrary('Backing up…', () => window.reader.createBackup(kind, { ...window.localStorage }))

  const restore = (): Promise<void> =>
    withLibrary('Restoring…', async () => {
      const result = await window.reader.restoreBackup()
      if (!result) return null
      // preferences already chosen on this computer are kept
      for (const [key, value] of Object.entries(result.settings)) {
        if (key === 'markPresets' || key === 'textPresets') {
          // saved colours are combined rather than one list replacing the other
          const both = [...readPresets(key), ...(JSON.parse(value) as string[])]
          window.localStorage.setItem(key, JSON.stringify([...new Set(both)]))
        } else if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, value)
      }
      return result.message
    })

  const menuHandler = useRef<(c: MenuCommand) => void>(() => undefined)
  menuHandler.current = (command) => {
    if (command === 'add-books' && !busy) void add()
    else if (command === 'show-library') void show(null)
    else if (command === 'books-folder') void chooseFolder()
    else if (command === 'backup-full') void backup('full')
    else if (command === 'backup-study') void backup('study')
    else if (command === 'restore-backup') void restore()
  }
  useEffect(() => window.reader.onMenuCommand((c) => menuHandler.current(c)), [])

  if (docs === null) return <main className="library">{message ? <p className="error">{message}</p> : <p className="muted">Loading…</p>}</main>

  const open = docs.find((d) => d.id === openId)
  if (open) {
    return (
      <Reader
        key={`${open.id}:${version}`}
        doc={open}
        onDocumentChanged={refresh}
        onClose={() => void show(null)}
        onReload={async () => {
          await refresh()
          setVersion((v) => v + 1)
        }}
      />
    )
  }

  return (
    <Library
      docs={docs}
      busy={busy}
      message={message}
      onAdd={() => void add()}
      folder={folder}
      onChooseFolder={() => void chooseFolder()}
      onStopFolder={() => void stopFolder()}
      onBackup={(kind) => void backup(kind)}
      onRestore={() => void restore()}
      onOpen={(id) => void show(id)}
      onRename={async (id, title) => {
        await window.reader.updateDocument(id, { title })
        await refresh()
      }}
      onRemove={async (d) => {
        if (!window.confirm(`Remove “${d.title}” from the library, along with its notes and contents? Your original file is not touched.`)) return
        await window.reader.deleteDocument(d.id)
        await refresh()
      }}
    />
  )
}
