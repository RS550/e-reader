import { useEffect, useMemo, useRef, useState } from 'react'
import { GROUP_SEP, chapterKey, groupNotes, inScope, placeLabel, sectionPath } from '@shared/notes'
import type { ExportKind, LibraryDocument, Note, Section } from '@shared/types'
import { toHtml } from './editor'

interface Props {
  doc: LibraryDocument
  notes: Note[]
  sections: Section[]
  /** The chapter to start on; empty for the whole book */
  initialScope: string
  onJump: (note: Note) => void
  onExport: (kind: ExportKind, scope: string | undefined) => void
  onReviewed: (chapterKeys: string[]) => void
  onClose: () => void
  message: string | null
}

/** Your notes, and only your notes, gathered by chapter for revising */
export default function ReviewSheet({ doc, notes, sections, initialScope, onJump, onExport, onReviewed, onClose, message }: Props): React.JSX.Element {
  const groups = useMemo(() => groupNotes(notes, sections, doc.pageOffset, doc.format), [notes, sections, doc])

  // every chapter, and every part above it, that has notes under it, in reading order
  const choices = useMemo(() => {
    const seen = new Set<string>()
    for (const g of groups) {
      const path = g.title.split(GROUP_SEP)
      path.forEach((_p, i) => seen.add(path.slice(0, i + 1).join(GROUP_SEP)))
    }
    return [...seen]
  }, [groups])

  const [chosen, setChosen] = useState(initialScope)
  const scope = choices.includes(chosen) ? chosen : ''
  const shown = scope ? groups.filter((g) => inScope(g.title, scope)) : groups
  const chapters = sections.filter((s) => inScope(sectionPath(s), scope)).map(chapterKey)
  const [marked, setMarked] = useState(false)

  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => close.current?.focus(), [])

  return (
    <div
      className="review"
      role="dialog"
      aria-modal="true"
      aria-label="Review sheet"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <header>
        <strong>Review sheet</strong>
        <select
          value={scope}
          onChange={(e) => {
            setChosen(e.target.value)
            setMarked(false)
          }}
          aria-label="Chapter to review"
        >
          <option value="">Whole book</option>
          {choices.map((c) => {
            const path = c.split(GROUP_SEP)
            return (
              <option key={c} value={c}>
                {'\u00a0\u00a0\u00a0'.repeat(path.length - 1) + path[path.length - 1]}
              </option>
            )
          })}
        </select>
        <span className="spacer" />
        {scope && chapters.length > 0 && (
          <button
            className="secondary small"
            disabled={marked}
            onClick={() => {
              onReviewed(chapters)
              setMarked(true)
            }}
          >
            {marked ? 'Marked as reviewed ★' : 'Mark as reviewed'}
          </button>
        )}
        <button className="secondary small" disabled={shown.length === 0} onClick={() => onExport('docx', scope || undefined)}>
          Export Word
        </button>
        <button className="secondary small" disabled={shown.length === 0} onClick={() => onExport('txt', scope || undefined)}>
          Export text
        </button>
        <button ref={close} className="small" onClick={onClose}>
          Close
        </button>
      </header>
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      <div className="review-body">
        <h1>{doc.title}</h1>
        {shown.length === 0 && <p className="muted">No notes yet. Notes you write in this book are gathered here.</p>}
        {shown.map((g) => (
          <section key={g.key}>
            <h2>{g.title}</h2>
            {g.notes.map((note) => (
              <article key={note.id}>
                {note.page === null ? (
                  <span className="muted">Whole book</span>
                ) : (
                  <button className="link" onClick={() => onJump(note)} title="Go to this place in the book">
                    {placeLabel(note, doc.format, doc.pageOffset)}
                  </button>
                )}
                <div className="note-body preview-note" dangerouslySetInnerHTML={{ __html: toHtml(note.content) }} />
              </article>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
