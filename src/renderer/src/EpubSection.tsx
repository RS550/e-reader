/** One EPUB section in the continuous column: a frame as tall as its contents */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { EpubBook } from './epub'
import { offsetOf } from '@shared/place'
import { BLOCKS, paintMarks, peekAt, readerCss, watchPointer } from './epubDom'
import type { PageProbe, PageSlot } from './Flow'
import type { MarkProps } from './PageLayer'
import { matchRanges } from './search'
import { applyTidy, removeTidy } from './tidy'

interface Props {
  book: EpubBook
  index: number
  fontScale: number
  anchors: string[]
  marking: MarkProps
  tidy: boolean
  slot: PageSlot
  onGo: (page: number, anchor: string, fraction: number) => void
  onKey: (e: KeyboardEvent) => void
}

export default function EpubSection(props: Props): React.JSX.Element {
  const { book, index, fontScale, tidy, marking } = props
  const frame = useRef<HTMLIFrameElement>(null)
  const latest = useRef(props)
  latest.current = props
  const html = useMemo(() => book.render(index), [book, index])
  const [height, setHeight] = useState(600)
  const loaded = useRef(false)
  const sizes = useRef<ResizeObserver | null>(null)
  const growth = useRef(0)

  function measure(): void {
    const root = frame.current?.contentDocument?.documentElement
    if (!root) return
    const next = Math.max(40, Math.ceil(root.getBoundingClientRect().height))
    setHeight((now) => {
      if (Math.abs(next - now) < 2) return now
      // a book style that grows with the frame would otherwise do so for ever
      growth.current = next > now ? growth.current + 1 : 0
      return growth.current > 25 ? now : next
    })
  }

  const probe: PageProbe = {
    locate(target) {
      const doc = frame.current?.contentDocument
      if (!doc) return null
      const { anchor, fraction, block = -1, find } = target
      const view = frame.current?.closest('.viewer')?.clientHeight ?? window.innerHeight
      const match = find && matchRanges(doc.body, find.query)[find.ordinal]
      if (match) return Math.max(0, match.getBoundingClientRect().top - view * 0.3)
      const node = anchor
        ? (doc.getElementById(anchor) ?? doc.getElementsByName(anchor)[0])
        : doc.querySelectorAll(BLOCKS)[block]
      if (!node) return null
      const { top, height: tall } = node.getBoundingClientRect()
      const saved = offsetOf(fraction, doc.documentElement.getBoundingClientRect().height, view)
      return !anchor && saved > top - 60 && saved < top + tall ? saved : top
    },
    info(offset) {
      const doc = frame.current?.contentDocument
      if (!doc) return { passed: [], block: -1 }
      const passed = latest.current.anchors.filter((a) => {
        const node = doc.getElementById(a) ?? doc.getElementsByName(a)[0]
        return !node || node.getBoundingClientRect().top <= offset + window.innerHeight * 0.25
      })
      const block = Array.from(doc.querySelectorAll(BLOCKS)).findIndex((b) => b.getBoundingClientRect().bottom > offset + 8)
      return { passed, block }
    }
  }

  function onLoad(): void {
    const doc = frame.current?.contentDocument
    if (!doc?.head) return
    loaded.current = true
    const style = doc.createElement('style')
    style.id = 'reader-style'
    style.textContent = readerCss(latest.current.fontScale, true)
    doc.head.appendChild(style)
    doc.addEventListener('keydown', (e) => latest.current.onKey(e))
    for (const n of ['wheel', 'pointerdown'] as const) doc.addEventListener(n, () => latest.current.slot.touched(), { passive: true })
    watchPointer(doc, () => latest.current.marking)
    doc.addEventListener('click', (e) => {
      if (peekAt(doc, latest.current.marking, e.clientX, e.clientY)) return e.preventDefault()
      const link = (e.target as Element).closest('a')
      if (!link) return
      e.preventDefault()
      if (latest.current.marking.tool !== 'none') return
      const section = Number(link.getAttribute('data-section'))
      if (section) latest.current.onGo(section, link.getAttribute('data-anchor') ?? '', 0)
    })
    if (latest.current.tidy) applyTidy(doc)
    paintMarks(frame.current, latest.current.marking)
    sizes.current?.disconnect()
    sizes.current = new ResizeObserver(measure)
    sizes.current.observe(doc.body)
    measure()
    requestAnimationFrame(() => latest.current.slot.ready(probe))
  }

  useEffect(() => () => sizes.current?.disconnect(), [])

  useEffect(() => {
    if (loaded.current) paintMarks(frame.current, latest.current.marking)
  }, [marking.marks, marking.tool, marking.coversHidden, marking.peeked, marking.find?.query, marking.find?.current])

  useEffect(() => {
    const doc = frame.current?.contentDocument
    const style = doc?.getElementById('reader-style')
    if (!doc || !style) return
    growth.current = 0
    style.textContent = readerCss(fontScale, true)
    if (tidy) applyTidy(doc)
    else removeTidy(doc)
    paintMarks(frame.current, latest.current.marking)
    measure()
  }, [fontScale, tidy])

  return (
    <iframe
      ref={frame}
      className="epub-section"
      title={`Section ${index + 1}`}
      sandbox="allow-same-origin"
      scrolling="no"
      style={{ height }}
      srcDoc={html}
      onLoad={onLoad}
    />
  )
}
