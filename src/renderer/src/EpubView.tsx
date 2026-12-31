import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { EpubBook } from './epub'
import { offsetOf } from '@shared/place'
import { rangeAt } from './marks'
import { matchRanges } from './search'
import { BLOCKS, paintMarks, peekAt, readerCss, watchPointer } from './epubDom'
import type { MarkProps } from './PageLayer'
import { applyTidy, removeTidy } from './tidy'

/** Where the reader has asked to go. A new `tick` means "jump again", even to the same place. */
export interface Target {
  page: number
  anchor: string
  fraction: number
  tick: number
  /** A paragraph to put at the top; more exact than `fraction` when the text size has changed */
  block?: number
  /** A search match to bring into view */
  find?: { query: string; ordinal: number }
}

export interface EpubHandle {
  /** Turns one screenful, moving on to the neighbouring section at either end */
  turn(direction: 1 | -1): void
  /** Which paragraph is at the top of the screen, or -1 */
  topBlock(): number
}

interface Props {
  book: EpubBook
  target: Target
  fontScale: number
  /** How far down the section we are, and which of its anchors have been reached */
  onPosition: (fraction: number, passed: string[]) => void
  onGo: (page: number, anchor: string, fraction: number) => void
  onKey: (e: KeyboardEvent) => void
  /** Anchors the table of contents points at in this section */
  anchors: string[]
  marking: MarkProps
  /** Break up unbroken text */
  tidy: boolean
}

const EpubView = forwardRef<EpubHandle, Props>(function EpubView(props, ref) {
  const { book, target, fontScale } = props
  const frame = useRef<HTMLIFrameElement>(null)
  const latest = useRef(props)
  latest.current = props

  const index = Math.min(Math.max(target.page, 1), book.chapters.length) - 1
  const html = useMemo(() => book.render(index), [book, index])
  const loadedIndex = useRef(-1)

  const scroller = (): Element | null => frame.current?.contentDocument?.scrollingElement ?? null

  const paint = (): void => paintMarks(frame.current, latest.current.marking)

  function report(): void {
    const el = scroller()
    const doc = frame.current?.contentDocument
    if (!el || !doc) return
    const max = el.scrollHeight - el.clientHeight
    const passed = latest.current.anchors.filter((a) => {
      const node = doc.getElementById(a) ?? doc.getElementsByName(a)[0]
      return !node || node.getBoundingClientRect().top <= el.clientHeight * 0.25
    })
    latest.current.onPosition(max > 0 ? Math.min(1, Math.max(0, el.scrollTop / max)) : 0, passed)
  }

  function jump(): void {
    const el = scroller()
    const doc = frame.current?.contentDocument
    if (!el || !doc) return
    const { anchor, fraction, block = -1 } = latest.current.target
    const node = anchor
      ? (doc.getElementById(anchor) ?? doc.getElementsByName(anchor)[0])
      : doc.querySelectorAll(BLOCKS)[block]
    const saved = offsetOf(fraction, el.scrollHeight, el.clientHeight)
    const { find } = latest.current.target
    const match = find && matchRanges(doc.body, find.query)[find.ordinal]
    if (match) {
      el.scrollTop += match.getBoundingClientRect().top - el.clientHeight * 0.3
      return report()
    }
    if (node) {
      node.scrollIntoView()
      // go to the exact spot when it is still inside that paragraph; after a text size change it may not be
      const { height } = node.getBoundingClientRect()
      if (!anchor && saved > el.scrollTop - 60 && saved < el.scrollTop + height) el.scrollTop = saved // 60: the gap above
    } else el.scrollTop = saved
    report()
  }

  function onLoad(): void {
    const doc = frame.current?.contentDocument
    if (!doc?.head) return
    loadedIndex.current = index
    const style = doc.createElement('style')
    style.id = 'reader-style'
    style.textContent = readerCss(latest.current.fontScale)
    doc.head.appendChild(style)
    doc.addEventListener('scroll', report, { passive: true })
    doc.addEventListener('keydown', (e) => latest.current.onKey(e))
    watchPointer(doc, () => latest.current.marking)
    doc.addEventListener('click', (e) => {
      if (peekAt(doc, latest.current.marking, e.clientX, e.clientY)) return e.preventDefault()
      const link = (e.target as Element).closest('a')
      if (!link) return
      e.preventDefault()
      if (latest.current.marking.tool !== 'none') return // selecting across a link should not follow it
      const section = Number(link.getAttribute('data-section'))
      if (section) latest.current.onGo(section, link.getAttribute('data-anchor') ?? '', 0)
    })
    if (latest.current.tidy) applyTidy(doc)
    jump()
    paint()
  }

  // switching the layout keeps the same words at the top of the window
  useEffect(() => {
    const doc = frame.current?.contentDocument
    if (!doc?.body || loadedIndex.current !== index) return
    const top = doc.caretRangeFromPoint(doc.body.getBoundingClientRect().left + 40, 40)
    let offset = 0
    if (top && (scroller()?.scrollTop ?? 0) > 0) {
      const before = doc.createRange()
      before.selectNodeContents(doc.body)
      before.setEnd(top.startContainer, top.startOffset)
      offset = before.toString().length
    }
    if (props.tidy) applyTidy(doc)
    else removeTidy(doc)
    paint()
    const at = offset ? rangeAt(doc.body, offset, offset + 1) : null
    const el = scroller()
    if (at && el) el.scrollTop += at.getBoundingClientRect().top - 40
  }, [props.tidy]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loadedIndex.current === index) paint()
  }, [props.marking.marks, props.marking.tool, props.marking.coversHidden, props.marking.peeked, props.marking.find?.query, props.marking.find?.current]) // eslint-disable-line react-hooks/exhaustive-deps

  // a jump within the section that is already showing
  useEffect(() => {
    if (loadedIndex.current === index) jump()
  }, [target.tick]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const style = frame.current?.contentDocument?.getElementById('reader-style')
    if (style) style.textContent = readerCss(fontScale)
    report()
  }, [fontScale]) // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    topBlock() {
      const doc = frame.current?.contentDocument
      if (!doc || (scroller()?.scrollTop ?? 0) <= 2) return -1
      return Array.from(doc.querySelectorAll(BLOCKS)).findIndex((b) => b.getBoundingClientRect().bottom > 8)
    },
    turn(direction) {
      const el = scroller()
      if (!el) return
      const max = el.scrollHeight - el.clientHeight
      if (direction > 0 && el.scrollTop >= max - 2) {
        if (index + 1 < book.chapters.length) latest.current.onGo(index + 2, '', 0)
      } else if (direction < 0 && el.scrollTop <= 2) {
        if (index > 0) latest.current.onGo(index, '', 1)
      } else el.scrollBy({ top: direction * (el.clientHeight - 40) })
    }
  }))

  // allow-same-origin lets the app scroll the page; without allow-scripts the book cannot run anything
  return <iframe ref={frame} className="epub-frame" title="Book page" sandbox="allow-same-origin" srcDoc={html} onLoad={onLoad} />
})

export default EpubView
