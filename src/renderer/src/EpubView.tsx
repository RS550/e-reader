import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { EpubBook } from './epub'

/** Where the reader has asked to go. A new `tick` means "jump again", even to the same place. */
export interface Target {
  page: number
  anchor: string
  fraction: number
  tick: number
  /** A paragraph to put at the top; more exact than `fraction` when the text size has changed */
  block?: number
}

export interface EpubHandle {
  /** Turns one screenful, moving on to the neighbouring section at either end */
  turn(direction: 1 | -1): void
  /** Which paragraph is at the top of the screen, or -1 */
  topBlock(): number
}

const BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,figure,table'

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
}

/** The reading style: comfortable defaults first, then the few things that must win over the book's own CSS */
function readerCss(fontScale: number): string {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  return `
    html { font-size: ${fontScale}% !important; background: ${dark ? '#1c1d1f' : '#fff'} !important; }
    body { max-width: 42em !important; margin: 0 auto !important; padding: 32px 36px 64px !important;
           line-height: 1.6; overflow-wrap: break-word; color: ${dark ? '#e8e6e3' : '#222'}; background: transparent !important; }
    img, svg { max-width: 100% !important; height: auto; }
    pre { white-space: pre-wrap; }
    ${dark ? 'body * { color: inherit !important; background-color: transparent !important; } a[data-section] { color: #6fb1b4 !important; }' : ''}
  `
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
    if (node) node.scrollIntoView()
    else el.scrollTop = fraction * (el.scrollHeight - el.clientHeight)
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
    doc.addEventListener('click', (e) => {
      const link = (e.target as Element).closest('a')
      if (!link) return
      e.preventDefault()
      const section = Number(link.getAttribute('data-section'))
      if (section) latest.current.onGo(section, link.getAttribute('data-anchor') ?? '', 0)
    })
    jump()
  }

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
