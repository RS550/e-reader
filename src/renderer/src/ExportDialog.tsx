import { useCallback, useState } from 'react'
import type { LibraryDocument } from '@shared/types'
import type { EpubBook } from './epub'
import { collectMarks, epubHtml, writePictures } from './exportBook'
import type { PDFDocumentProxy } from './pdf'
import { useEscape } from './useEscape'
import { friendlyError } from './util'

interface Props {
  doc: LibraryDocument
  pdf: PDFDocumentProxy | null
  book: EpubBook | null
  pageCount: number
  tidy: boolean
  onClose: () => void
}

export default function ExportDialog({ doc, pdf, book, pageCount, tidy, onClose }: Props): React.JSX.Element {
  const isEpub = doc.format === 'epub'
  const [kind, setKind] = useState<'pdf' | 'jpg'>('pdf')
  const [marks, setMarks] = useState(true)
  const [covers, setCovers] = useState(false)
  const [working, setWorking] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const close = useCallback(() => {
    if (!working) onClose()
  }, [working, onClose])
  useEscape(close)

  const ready = isEpub ? !!book : doc.format === 'images' || !!pdf

  async function run(): Promise<void> {
    setMessage(null)
    setError(null)
    setWorking('Working…')
    try {
      const choices = { marks, covers }
      let path: string | null
      if (isEpub) path = await window.reader.exportEpubPdf(doc.id, await epubHtml(book!, doc.id, choices, tidy))
      else if (kind === 'pdf') path = await window.reader.exportPdf(doc.id, await collectMarks(pdf, doc.id, choices))
      else path = await writePictures(pdf, doc.id, pageCount, choices, (n) => setWorking(`Page ${n} of ${pageCount}…`))
      if (path) setMessage(`Saved to ${path}`)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setWorking(null)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal small-modal" role="dialog" aria-label="Export book">
        <h2>Export a copy</h2>
        <p className="muted">Your book in the library is not changed.</p>
        {!isEpub && (
          <fieldset className="choices">
            <label>
              <input type="radio" name="kind" checked={kind === 'pdf'} onChange={() => setKind('pdf')} /> PDF
            </label>
            <label>
              <input type="radio" name="kind" checked={kind === 'jpg'} onChange={() => setKind('jpg')} /> JPG pictures, one for
              each page
            </label>
          </fieldset>
        )}
        {isEpub && <p>This EPUB will be laid out as a PDF. Page breaks will differ from what you see on screen.</p>}
        <fieldset className="choices">
          <label>
            <input type="checkbox" checked={marks} onChange={(e) => setMarks(e.target.checked)} /> Include my highlights
            {isEpub ? '' : ' and drawings'}
          </label>
          <label>
            <input type="checkbox" checked={covers} onChange={(e) => setCovers(e.target.checked)} /> Include cover boxes (for a
            practice sheet)
          </label>
        </fieldset>
        {working && <p className="muted" role="status">{working}</p>}
        {message && <p className="muted" role="status">{message}</p>}
        {error && <p className="error">{error}</p>}
        <div className="row end">
          <button className="secondary" onClick={close} disabled={!!working}>
            Close
          </button>
          <button onClick={() => void run()} disabled={!!working || !ready}>
            Export…
          </button>
        </div>
      </div>
    </div>
  )
}
