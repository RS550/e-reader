import { useMemo, useState } from 'react'
import { groupNotes, placeLabel, plainText } from '@shared/notes'
import type { ExportKind, LibraryDocument, Note, Section } from '@shared/types'
import NoteEditor from './NoteEditor'
import { toHtml, toggleTask } from './editor'
import { normalize, tokens } from './tocTree'
import { friendlyError } from './util'
import type { NotesStore } from './useNotes'

interface Props {
  doc: LibraryDocument
  sections: Section[]
  store: NotesStore
  onNew: () => void
  onJump: (note: Note) => void
}

export default function NotesPanel({ doc, sections, store, onNew, onJump }: Props): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const { notes, activeId, state } = store

  const groups = useMemo(() => {
    const toks = tokens(query)
    // a search matches what a note says, or the chapter it is under
    return groupNotes(notes, sections, doc.pageOffset, doc.format)
      .map((g) => ({
        ...g,
        notes: g.notes.filter((n) => {
          const hay = normalize(`${g.title} ${plainText(n.content)}`)
          return n.id === activeId || toks.every((t) => hay.includes(t))
        })
      }))
      .filter((g) => g.notes.length > 0)
  }, [notes, sections, doc.pageOffset, doc.format, query, activeId])

  async function exportAs(kind: ExportKind): Promise<void> {
    setMessage(null)
    try {
      await store.flush()
      const path = await window.reader.exportNotes(doc.id, kind)
      if (path) setMessage(`Saved to ${path}`)
    } catch (e) {
      setMessage(`Could not export: ${friendlyError(e)}`)
    }
  }

  return (
    <div className="notes-panel">
      <div className="notes-actions">
        <button className="small" onClick={onNew}>
          + Note on this page
        </button>
        <select
          value=""
          aria-label="Export notes"
          disabled={notes.length === 0}
          onChange={(e) => e.target.value && void exportAs(e.target.value as ExportKind)}
        >
          <option value="">Export…</option>
          <option value="docx">Word document</option>
          <option value="txt">Text file</option>
        </select>
      </div>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
        placeholder="Search notes"
        aria-label="Search notes"
        className="notes-search"
      />
      {message && <p className="muted notes-message">{message}</p>}

      <div className="notes-list">
        {notes.length === 0 && <p className="muted">No notes yet. Each note remembers the page you write it on.</p>}
        {notes.length > 0 && groups.length === 0 && <p className="muted">No notes match “{query.trim()}”.</p>}
        {groups.map((g) => (
          <section key={g.key} className="note-group">
            <h3>{g.title}</h3>
            {g.notes.map((note) => (
              <article key={note.id} className={`note${note.id === activeId ? ' active' : ''}`}>
                <header>
                  {note.page === null ? (
                    <span className="muted">Whole book</span>
                  ) : (
                    <button className="link" onClick={() => onJump(note)} title="Go to this place in the book">
                      {placeLabel(note, doc.format, doc.pageOffset)}
                    </button>
                  )}
                  {note.id === activeId && (
                    <button className="link" onClick={() => store.activate(null)}>
                      Done
                    </button>
                  )}
                  <button
                    className="link"
                    onClick={() => window.confirm('Delete this note? This cannot be undone.') && void store.remove(note.id)}
                  >
                    Delete
                  </button>
                </header>
                {note.id === activeId ? (
                  <NoteEditor key={note.id} content={note.content} onChange={(c) => store.change(note.id, c)} />
                ) : (
                  <div
                    className="note-body preview-note"
                    tabIndex={0}
                    aria-label="Edit note"
                    onKeyDown={(e) => e.key === 'Enter' && store.activate(note.id)}
                    onClick={(e) => {
                      const box = e.target as HTMLInputElement
                      if (box.type === 'checkbox') {
                        // ticking a box should not need the note opened first
                        const all = Array.from(e.currentTarget.querySelectorAll('input[type=checkbox]'))
                        store.change(note.id, toggleTask(note.content, all.indexOf(box)))
                      } else store.activate(note.id)
                    }}
                    dangerouslySetInnerHTML={{ __html: toHtml(note.content) }}
                  />
                )}
              </article>
            ))}
          </section>
        ))}
      </div>

      <div className={`muted notes-state ${state}`} aria-live="polite">
        {state === 'saving' && 'Saving…'}
        {state === 'saved' && 'Saved'}
        {state === 'error' && 'Could not save!'}
      </div>
    </div>
  )
}
