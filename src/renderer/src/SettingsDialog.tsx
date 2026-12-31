import { useEffect, useState } from 'react'
import type { LibraryDocument } from '@shared/types'
import { friendlyError } from './util'

interface Props {
  doc: LibraryDocument
  /** The PDF page currently showing behind this window */
  page: number
  onSetPrinted: (printedNumber: number) => Promise<void>
  onClose: () => void
}

export default function SettingsDialog({ doc, page, onSetPrinted, onClose }: Props): React.JSX.Element {
  const [printed, setPrinted] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function apply(): Promise<void> {
    const n = parseInt(printed, 10)
    if (!Number.isFinite(n)) return
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      await onSetPrinted(n)
      setMessage(`Saved. File page ${page} is now book page ${n}.`)
      setPrinted('')
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal small-modal settings-modal" role="dialog" aria-label="Page numbers">
        <h2>Page numbers</h2>
        <p className="muted">
          Use this if the page numbers printed in the book don&apos;t match the file&apos;s page numbers, for example
          because of a cover or preface. Right now: <strong>file page = book page + {doc.pageOffset}</strong>.
        </p>
        <p className="muted">
          To fix jump points that land on the wrong page: close this window, go to a page where you can see its printed
          number, open Settings again, enter that number and press Set.
        </p>
        <p>
          You are on file page <strong>{page}</strong>. What number is printed on this page?
        </p>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void apply()
          }}
        >
          <input
            value={printed}
            onChange={(e) => setPrinted(e.target.value.replace(/\D/g, ''))}
            placeholder="Printed page number"
            aria-label="Printed page number on the current page"
            inputMode="numeric"
            autoFocus
          />
          <button type="submit" disabled={busy || printed === ''}>
            Set
          </button>
        </form>
        {message && <p className="muted">{message}</p>}
        {error && <p className="error">{error}</p>}

        <div className="row end">
          <button className="secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  )
}
