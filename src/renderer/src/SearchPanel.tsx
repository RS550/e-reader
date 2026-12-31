import { useEffect, useRef } from 'react'
import { MIN_QUERY } from './useSearch'
import type { SearchState } from './useSearch'

interface Props {
  inputRef: React.RefObject<HTMLInputElement | null>
  typed: string
  onType: (text: string) => void
  result: SearchState
  /** Which match is being looked at, or -1 */
  current: number
  pageCount: number
  /** The book is photographs, so it has no words to search */
  picturesOnly: boolean
  isEpub: boolean
  placeOf: (page: number) => { chapter: string; place: string }
  onGo: (index: number) => void
  onStep: (direction: 1 | -1) => void
  onClose: () => void
}

export default function SearchPanel(props: Props): React.JSX.Element {
  const { typed, result, current, pageCount, isEpub } = props
  const list = useRef<HTMLOListElement>(null)

  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current])

  if (props.picturesOnly) {
    return <p className="muted pad">This book is pictures of pages, so there is no text to search.</p>
  }

  const { hits, searching, blank } = result
  const allBlank = !searching && !!result.query && !isEpub && blank === pageCount
  let status = ''
  if (typed.trim().length < MIN_QUERY) status = 'Type at least two letters.'
  else if (searching) status = `Searching… ${hits.length} found so far (${result.done} of ${pageCount})`
  else if (allBlank) status = 'This book is scanned pictures, so there is no text to search.'
  else if (result.query && hits.length === 0) status = 'No matches.'
  else if (result.more) status = `${current >= 0 ? `${current + 1} of ` : ''}first ${hits.length} matches. Type more to narrow them down.`
  else if (hits.length) status = current >= 0 ? `${current + 1} of ${hits.length}` : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`

  return (
    <div className="find-panel">
      <div className="search">
        <input
          ref={props.inputRef}
          type="search"
          value={typed}
          onChange={(e) => props.onType(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') props.onStep(e.shiftKey ? -1 : 1)
            if (e.key === 'Escape') props.onClose()
          }}
          placeholder="Find in this book"
          aria-label="Find in this book"
          spellCheck={false}
        />
      </div>
      <div className="find-status">
        <span className="muted" role="status">
          {status}
        </span>
        <button className="secondary small" disabled={!hits.length} onClick={() => props.onStep(-1)} aria-label="Previous match" title="Previous match (Shift+Enter)">
          ‹
        </button>
        <button className="secondary small" disabled={!hits.length} onClick={() => props.onStep(1)} aria-label="Next match" title="Next match (Enter)">
          ›
        </button>
      </div>
      {!searching && blank > 0 && !allBlank && !isEpub && (
        <p className="muted find-note">
          {blank} {blank === 1 ? 'page is a picture and was' : 'pages are pictures and were'} not searched.
        </p>
      )}
      <ol className="find-results" ref={list}>
        {hits.map((hit, i) => {
          const { chapter, place } = props.placeOf(hit.page)
          return (
            <li key={`${hit.page}-${hit.ordinal}`}>
              <button aria-current={i === current} onClick={() => props.onGo(i)}>
                <span className="find-place muted">{chapter ? `${place} · ${chapter}` : place}</span>
                <span>
                  {hit.before}
                  <mark>{hit.match}</mark>
                  {hit.after}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
