import { useCallback, useEffect, useRef, useState } from 'react'
import type { ImportSummary, LibraryDocument, MenuCommand } from '@shared/types'
import Library from './Library'
import Reader from './Reader'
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

  const menuHandler = useRef<(c: MenuCommand) => void>(() => undefined)
  menuHandler.current = (command) => {
    if (command === 'add-books' && !busy) void add()
    else if (command === 'show-library') void show(null)
  }
  useEffect(() => window.reader.onMenuCommand((c) => menuHandler.current(c)), [])

  if (docs === null) return <main className="library">{message ? <p className="error">{message}</p> : <p className="muted">Loading…</p>}</main>

  const open = docs.find((d) => d.id === openId)
  if (open) return <Reader key={open.id} doc={open} onDocumentChanged={refresh} onClose={() => void show(null)} />

  return (
    <Library
      docs={docs}
      busy={busy}
      message={message}
      onAdd={() => void add()}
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
