import { useMemo, useState } from 'react'
import type { DocumentFormat, NewSection, Section } from '@shared/types'
import { UNGROUPED, parseContents } from '@shared/contents'

function serialize(sections: NewSection[]): string {
  const lines: string[] = []
  let group: string | null = null
  for (const s of sections) {
    if (s.groupName !== group) {
      if (lines.length > 0) lines.push('')
      // trailing colon stops a heading like "Chapter 3" being read as an entry with page 3
      if (s.groupName) lines.push(`${s.groupName}:`)
      else if (group !== null) lines.push(`${UNGROUPED}:`)
      group = s.groupName
    }
    lines.push(`${s.title} ..... ${s.printedPage}`)
  }
  return lines.join('\n')
}

/**
 * The text box only holds titles and numbers, so hidden jump targets (EPUB anchors) are carried over
 * by matching each line to the entry it came from.
 */
function withAnchors(edited: NewSection[], source: NewSection[]): NewSection[] {
  return edited.map((s) => {
    const samePage = source.filter((o) => o.printedPage === s.printedPage)
    const match = samePage.find((o) => o.title === s.title) ?? (samePage.length === 1 ? samePage[0] : undefined)
    return { ...s, anchor: match?.anchor ?? '' }
  })
}

interface Props {
  format: DocumentFormat
  sections: Section[]
  sectionsFromBook: boolean
  onSave: (sections: NewSection[], fromBook: boolean) => Promise<void>
  onClose: () => void
  /** Reads the book's own contents. Resolves to null if it has none. */
  onLoadOutline: () => Promise<{ sections: NewSection[]; dropped: number } | null>
}

export default function ContentsEditor({
  format,
  sections,
  sectionsFromBook,
  onSave,
  onClose,
  onLoadOutline
}: Props): React.JSX.Element {
  const [loaded, setLoaded] = useState<NewSection[] | null>(null)
  const [text, setText] = useState(() => serialize(sections))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const parsed = useMemo(() => parseContents(text), [text])

  async function importOutline(): Promise<void> {
    setError(null)
    setNotice(null)
    try {
      const result = await onLoadOutline()
      if (!result || result.sections.length === 0) {
        setNotice('This book has no built-in contents to import. You can type them in instead.')
        return
      }
      if (text.trim() !== '' && !window.confirm('Replace what is in the box with the contents from the book?')) return
      setLoaded(result.sections)
      setText(serialize(result.sections))
      setNotice(
        `Found ${result.sections.length} entries.` +
          (result.dropped > 0 ? ` ${result.dropped} were skipped (nowhere to jump to).` : '') +
          ' Review and edit below, then save.'
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function save(): Promise<void> {
    setSaving(true)
    setError(null)
    try {
      const source: NewSection[] = loaded ?? sections
      const pages = new Set(source.map((s) => s.printedPage))
      const fromBook = (loaded !== null || sectionsFromBook) && parsed.sections.every((s) => pages.has(s.printedPage))
      await onSave(withAnchors(parsed.sections, source), fromBook)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-label="Edit contents">
        <h2>Table of contents</h2>
        <p className="muted">
          One entry per line, ending with {format === 'epub' ? 'the section number shown in the toolbar' : 'the page number'}{' '}
          (dots between are fine). A line with no number becomes a group heading for the entries below it.
        </p>
        {format !== 'images' && (
          <div className="row">
            <button className="secondary small" onClick={() => void importOutline()}>
              Reload the book&apos;s own contents
            </button>
          </div>
        )}
        {notice && <p className="muted">{notice}</p>}
        <div className="editor-grid">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck
            placeholder={'Part name\nChapter title ..... 12\nAnother chapter ..... 18'}
          />
          <div className="preview">
            <strong>
              {parsed.sections.length} {parsed.sections.length === 1 ? 'entry' : 'entries'}
            </strong>
            {parsed.sections.map((s, i) => (
              <div key={i} className="preview-row">
                <span>
                  {s.groupName && <span className="muted">{s.groupName} › </span>}
                  {s.title}
                </span>
                <span className="muted">{format === 'epub' ? '§' : 'p.'} {s.printedPage}</span>
              </div>
            ))}
            {parsed.skipped.length > 0 && (
              <p className="error">Skipped {parsed.skipped.length} line(s) with a number but no title.</p>
            )}
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button onClick={() => void save()} disabled={saving}>
            Save contents
          </button>
          <button className="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
