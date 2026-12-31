/** Add, move and remove the pages of a PDF or picture book. Nothing changes until Save. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LibraryDocument, PageSource, PickedFile } from '@shared/types'
import { openPdf } from './pdf'
import type { PDFDocumentProxy } from './pdf'
import { useEscape } from './useEscape'
import { friendlyError } from './util'

interface Item {
  key: string
  source: PageSource
  label: string
}

interface Props {
  doc: LibraryDocument
  pdf: PDFDocumentProxy | null
  pageCount: number
  /** Save the changes; the book is reopened afterwards */
  onApply: (plan: PageSource[], removed: number[]) => Promise<boolean>
  onClose: () => void
}

type Added = Map<string, { file: PickedFile; pdf?: PDFDocumentProxy; url?: string }>

/** A small picture of one page, drawn when it scrolls into view */
function Thumb({ doc, pdf, added, source }: { doc: LibraryDocument; pdf: PDFDocumentProxy | null; added: Added; source: PageSource }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let cancelled = false
    const draw = async (): Promise<void> => {
      const target = canvas.current
      if (!target) return
      const extra = source.file === undefined ? null : added.get(source.file)!
      const from = extra ? extra.pdf : pdf
      if (from) {
        const page = await from.getPage(source.page)
        const base = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: 220 / Math.max(base.width, base.height) })
        if (cancelled) return
        target.width = viewport.width
        target.height = viewport.height
        await page.render({ canvas: target, viewport }).promise
      } else {
        const bytes = extra ? extra.file.bytes : await window.reader.getDocumentData(doc.id, source.page)
        const image = await createImageBitmap(new Blob([bytes.slice()], { type: 'image/jpeg' }))
        const scale = 220 / Math.max(image.width, image.height)
        if (cancelled) return
        target.width = image.width * scale
        target.height = image.height * scale
        target.getContext('2d')!.drawImage(image, 0, 0, target.width, target.height)
        image.close()
      }
    }
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      seen.disconnect()
      void draw().catch(() => undefined)
    })
    seen.observe(box.current!)
    return () => {
      cancelled = true
      seen.disconnect()
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="thumb-box" ref={box}>
      <canvas ref={canvas} />
    </div>
  )
}

export default function PagesDialog({ doc, pdf, pageCount, onApply, onClose }: Props): React.JSX.Element {
  const [items, setItems] = useState<Item[]>(() =>
    Array.from({ length: pageCount }, (_v, i) => ({ key: `p${i + 1}`, source: { page: i + 1 }, label: `Page ${i + 1}` }))
  )
  const added = useRef<Added>(new Map())
  const [dragging, setDragging] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const changed = items.length !== pageCount || items.some((it, i) => it.source.file !== undefined || it.source.page !== i + 1)

  const close = useCallback(() => {
    if (busy) return
    if (changed && !window.confirm('Close without saving your page changes?')) return
    onClose()
  }, [busy, changed, onClose])
  useEscape(close)

  useEffect(
    () => () => {
      for (const a of added.current.values()) void a.pdf?.loadingTask.destroy()
      void window.reader.forgetPicked()
    },
    []
  )

  async function add(): Promise<void> {
    setError(null)
    setBusy(true)
    try {
      const fresh: Item[] = []
      for (const file of await window.reader.pickPages()) {
        added.current.set(file.id, { file, pdf: file.kind === 'pdf' ? await openPdf(file.bytes) : undefined })
        for (let page = 1; page <= file.pages; page++) {
          fresh.push({
            key: `${file.id}-${page}`,
            source: { file: file.id, page },
            label: file.pages > 1 ? `${file.name}, p. ${page}` : file.name
          })
        }
      }
      setItems((now) => [...now, ...fresh])
      if (fresh.length) setTimeout(() => list.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }))
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const move = (from: number, to: number): void => {
    if (to < 0 || to >= items.length || from === to) return
    setItems((now) => {
      const next = [...now]
      next.splice(to, 0, ...next.splice(from, 1))
      return next
    })
  }

  async function save(): Promise<void> {
    setError(null)
    setBusy(true)
    const kept = new Set(items.flatMap((it) => (it.source.file === undefined ? [it.source.page] : [])))
    const removed = Array.from({ length: pageCount }, (_v, i) => i + 1).filter((p) => !kept.has(p))
    try {
      if (!(await onApply(items.map((it) => it.source), removed))) setBusy(false)
    } catch (e) {
      setError(friendlyError(e))
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal pages-modal" role="dialog" aria-label="Add or arrange pages">
        <h2>Add or arrange pages</h2>
        <p className="muted">
          Drag a page to move it, or use the arrows. Notes, highlights and bookmarks move with their pages. The files you added
          to the library are never changed.
          {doc.format === 'images' && ' Adding a PDF turns this picture book into a PDF book.'}
        </p>
        <ol className="page-grid" ref={list}>
          {items.map((it, i) => (
            <li
              key={it.key}
              draggable={!busy}
              className={dragging === i ? 'dragging' : it.source.file !== undefined ? 'new' : ''}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', it.key)
                setDragging(i)
              }}
              onDragEnd={() => setDragging(null)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (dragging !== null) move(dragging, i)
                setDragging(null)
              }}
            >
              <Thumb doc={doc} pdf={pdf} added={added.current} source={it.source} />
              <span className="thumb-label" title={it.label}>
                {i + 1}
                {it.source.file !== undefined ? ' · new' : it.source.page !== i + 1 ? ` · was ${it.source.page}` : ''}
              </span>
              <span className="thumb-tools">
                <button className="secondary small" onClick={() => move(i, i - 1)} disabled={busy || i === 0} aria-label={`Move page ${i + 1} earlier`}>
                  ‹
                </button>
                <button className="secondary small" onClick={() => move(i, i + 1)} disabled={busy || i === items.length - 1} aria-label={`Move page ${i + 1} later`}>
                  ›
                </button>
                <button
                  className="secondary small"
                  onClick={() => setItems((now) => now.filter((o) => o.key !== it.key))}
                  disabled={busy || items.length === 1}
                  aria-label={`Remove page ${i + 1}`}
                  title="Remove page"
                >
                  ×
                </button>
              </span>
            </li>
          ))}
        </ol>
        {error && <p className="error">{error}</p>}
        <div className="row end">
          <button className="secondary pages-add" onClick={() => void add()} disabled={busy}>
            Add pages…
          </button>
          <span className="spacer" />
          <button className="secondary" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button onClick={() => void save()} disabled={busy || !changed}>
            {busy && changed ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  )
}
