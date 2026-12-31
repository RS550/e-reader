import { useEffect, useRef } from 'react'
import { chapterKey } from '@shared/notes'
import type { ChapterStatus, Section } from '@shared/types'
import type { TocEntry } from './tocTree'

interface Props {
  entries: TocEntry[]
  open: ReadonlySet<string>
  /** Search results: show every group expanded */
  forceOpen: boolean
  onToggle: (key: string) => void
  currentSectionId: number | null
  /** Changes when the list should scroll the current section into view */
  revealTick: number
  onJump: (s: Section) => void
  /** EPUBs have no page numbers worth showing */
  showPages: boolean
  progress: Record<string, ChapterStatus>
  onStatus: (s: Section, status: ChapterStatus | null) => void
}

const STATUS = {
  none: { mark: '○', name: 'To read', next: 'read' as const },
  read: { mark: '✓', name: 'Read', next: 'reviewed' as const },
  reviewed: { mark: '★', name: 'Reviewed', next: null }
}

export default function Toc({ entries, open, forceOpen, onToggle, currentSectionId, revealTick, onJump, showPages, progress, onStatus }: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    ref.current?.querySelector('.toc-item.active, .toc-group-row.active')?.scrollIntoView({ block: 'nearest' })
  }, [revealTick])

  function status(s: Section): React.JSX.Element {
    const state = progress[chapterKey(s)] ?? 'none'
    const { mark, name, next } = STATUS[state]
    return (
      <button
        className={`toc-status ${state}`}
        onClick={() => onStatus(s, next)}
        title={`${name}. Click to change.`}
        aria-label={`${s.title}: ${name}`}
      >
        {mark}
      </button>
    )
  }

  function level(list: TocEntry[], depth: number): React.JSX.Element[] {
    return list.map((e) => {
      if (e.type === 'item') {
        const s = e.section
        return (
          <div key={`s${s.id}`} className="toc-line" style={{ paddingLeft: depth * 14 }}>
            {status(s)}
            <button className={`toc-item${s.id === currentSectionId ? ' active' : ''}`} onClick={() => onJump(s)}>
              <span>{s.title}</span>
              {showPages && <span className="muted">{s.printedPage}</span>}
            </button>
          </div>
        )
      }
      const g = e.group
      const isOpen = forceOpen || open.has(g.key)
      const ownActive = g.own !== null && g.own.id === currentSectionId
      return (
        <div key={`g${g.key}`}>
          <div className={`toc-group-row${ownActive ? ' active' : ''}`} style={{ paddingLeft: 6 + depth * 14 }}>
            <button className="toc-group-toggle" aria-expanded={isOpen} onClick={() => onToggle(g.key)}>
              <span className="chev" aria-hidden="true">
                {isOpen ? '▾' : '▸'}
              </span>
              <span className="toc-group-title">{g.title}</span>
              <span className="toc-count">{g.count}</span>
            </button>
            {g.own && status(g.own)}
            {g.own && (
              <button className="toc-own" onClick={() => onJump(g.own as Section)} title={`Go to ${g.title}`}>
                {showPages ? g.own.printedPage : '→'}
              </button>
            )}
          </div>
          {isOpen && <div role="group">{level(g.entries, depth + 1)}</div>}
        </div>
      )
    })
  }

  return <div ref={ref}>{level(entries, 0)}</div>
}
