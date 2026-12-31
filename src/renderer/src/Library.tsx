import { useState } from 'react'
import type { BackupKind, LibraryDocument } from '@shared/types'

interface Props {
  docs: LibraryDocument[]
  busy: boolean
  message: string | null
  onAdd: () => void
  folder: string | null
  onChooseFolder: () => void
  onStopFolder: () => void
  onBackup: (kind: BackupKind) => void
  onRestore: () => void
  onOpen: (id: number) => void
  onRename: (id: number, title: string) => Promise<void>
  onRemove: (doc: LibraryDocument) => Promise<void>
}

const FORMAT_LABEL = { pdf: 'PDF', epub: 'EPUB', images: 'JPG' }

function progress(d: LibraryDocument): string {
  if (d.missing) return 'File missing: add it again'
  if (!d.pageCount) return 'Not opened yet'
  const unit = d.format === 'epub' ? 'Section' : 'Page'
  return `${unit} ${Math.min(d.lastPage, d.pageCount)} of ${d.pageCount}`
}

export default function Library({ docs, busy, message, onAdd, onOpen, onRename, onRemove, ...more }: Props): React.JSX.Element {
  const [renaming, setRenaming] = useState<{ id: number; title: string } | null>(null)

  async function finishRename(): Promise<void> {
    if (renaming?.title.trim()) await onRename(renaming.id, renaming.title.trim())
    setRenaming(null)
  }

  return (
    <main className="library">
      <header>
        <h1>Library</h1>
        <button onClick={onAdd} disabled={busy}>
          {busy ? 'Adding…' : 'Add books'}
        </button>
      </header>
      <div className="library-tools">
        {more.folder ? (
          <p>
            <span className="muted">Books folder:</span> <span className="folder-path">{more.folder}</span>{' '}
            <button className="link" onClick={more.onChooseFolder}>
              Change
            </button>{' '}
            <button className="link" onClick={more.onStopFolder}>
              Stop using
            </button>
          </p>
        ) : (
          <p>
            <button className="link" onClick={more.onChooseFolder}>
              Choose a books folder…
            </button>{' '}
            <span className="muted">New books you put there appear here.</span>
          </p>
        )}
        <p>
          <span className="muted">Back up:</span>{' '}
          <button className="link" onClick={() => more.onBackup('full')} disabled={busy}>
            Everything
          </button>{' '}
          <button className="link" onClick={() => more.onBackup('study')} disabled={busy}>
            Study data only
          </button>{' '}
          <button className="link" onClick={more.onRestore} disabled={busy}>
            Restore…
          </button>
        </p>
      </div>
      {message && (
        <p className="library-message" role="status">
          {message}
        </p>
      )}
      {docs.length === 0 ? (
        <p className="muted">
          Add PDF, EPUB or JPG files. To make one book out of scanned pages, select all the images together. Copies are
          kept in this app&apos;s private folder on this computer and never leave it.
        </p>
      ) : (
        <ul className="books">
          {docs.map((d) => (
            <li key={d.id}>
              {renaming?.id === d.id ? (
                <form
                  className="book-main"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void finishRename()
                  }}
                >
                  <input
                    autoFocus
                    value={renaming.title}
                    maxLength={300}
                    aria-label="Book title"
                    onChange={(e) => setRenaming({ id: d.id, title: e.target.value })}
                    onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                    onBlur={() => void finishRename()}
                  />
                </form>
              ) : (
                <button className="book-main" onClick={() => onOpen(d.id)} disabled={d.missing}>
                  <span className="badge">{FORMAT_LABEL[d.format]}</span>
                  <span className="book-title">{d.title}</span>
                  <span className="muted">{progress(d)}</span>
                </button>
              )}
              <button className="link" onClick={() => setRenaming({ id: d.id, title: d.title })}>
                Rename
              </button>
              <button className="link" onClick={() => void onRemove(d)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
