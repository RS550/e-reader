import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react'
import type { EpubBook } from './epub'
import { ERASER_PX, addRange, eraseText, rangeAt, selectedOffsets } from './marks'
import { highlightValue } from '@shared/colors'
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
  marking: MarkProps
  /** Break up unbroken text */
  tidy: boolean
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
    ::highlight(cover) { background-color: #6b6f76; color: transparent; }
    ::highlight(peeked) { text-decoration: underline dashed #6b6f76; }
    [data-tidy] { display: block; }
    [data-tidy='paragraph'] { height: 0.85em; }
    body.tool-erase { cursor: cell; user-select: none; }
    body.tool-highlight, body.tool-cover { cursor: text; }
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
    const saved = fraction * (el.scrollHeight - el.clientHeight)
    if (node) {
      node.scrollIntoView()
      // go to the exact spot when it is still inside that paragraph; after a text size change it may not be
      const { height } = node.getBoundingClientRect()
      if (!anchor && saved > el.scrollTop - 60 && saved < el.scrollTop + height) el.scrollTop = saved // 60: the gap above
    } else el.scrollTop = saved
    report()
  }

  /** Paints highlights and covers without touching the book's own page structure */
  function paint(): void {
    const doc = frame.current?.contentDocument
    const win = frame.current?.contentWindow as (Window & typeof globalThis) | null
    if (!doc?.body || !win) return
    const { marks, coversHidden, peeked, tool } = latest.current.marking
    doc.body.classList.remove('tool-erase', 'tool-highlight', 'tool-cover')
    if (tool !== 'none') doc.body.classList.add(`tool-${tool}`)

    const groups = new Map<string, Range[]>()
    for (const m of marks.text) {
      if (m.kind === 'cover' && coversHidden) continue
      const name = m.kind === 'highlight' ? `hl-${highlightValue(m.color).slice(1)}` : peeked.has(m.id) ? 'peeked' : 'cover'
      const range = rangeAt(doc.body, m.start, m.end)
      if (range) groups.set(name, [...(groups.get(name) ?? []), range])
    }
    // one style rule for each colour in use
    let style = doc.getElementById('mark-colors')
    if (!style) {
      style = doc.createElement('style')
      style.id = 'mark-colors'
      doc.head.appendChild(style)
    }
    const alpha = window.matchMedia('(prefers-color-scheme: dark)').matches ? '55' : '80'
    style.textContent = [...groups.keys()]
      .filter((name) => name.startsWith('hl-'))
      .map((name) => `::highlight(${name}) { background-color: #${name.slice(3)}${alpha}; }`)
      .join(' ')
    win.CSS.highlights.clear()
    for (const [name, ranges] of groups) {
      const highlight = new win.Highlight(...ranges)
      if (name === 'cover') highlight.priority = 1 // hides text even where it is also highlighted
      win.CSS.highlights.set(name, highlight)
    }
  }

  /** The highlighter and cover tools act on a finished selection; the eraser acts as it moves */
  function watchPointer(doc: Document): void {
    doc.addEventListener('mouseup', () => {
      const { tool, marks, color, onCommit } = latest.current.marking
      if (tool !== 'highlight' && tool !== 'cover') return
      const selection = doc.getSelection()
      const at = selectedOffsets(doc.body, selection)
      if (!at) return
      onCommit(marks, { ...marks, text: addRange(marks.text, tool, color, at[0], at[1]) })
      selection?.removeAllRanges()
    })
    doc.addEventListener('pointerdown', (e) => {
      if (latest.current.marking.tool !== 'erase' || e.button !== 0) return
      e.preventDefault()
      const before = latest.current.marking.marks
      let working = before
      let [x, y] = [e.clientX, e.clientY]
      const erase = (toX: number, toY: number): void => {
        const steps = Math.max(1, Math.ceil(Math.hypot(toX - x, toY - y) / ERASER_PX))
        let text = working.text
        for (let i = 1; i <= steps; i++) {
          text = eraseText(doc.body, text, x + ((toX - x) * i) / steps, y + ((toY - y) * i) / steps, ERASER_PX)
        }
        ;[x, y] = [toX, toY]
        if (text !== working.text) {
          working = { ...working, text }
          latest.current.marking.onPreview(working)
        }
      }
      erase(x, y)
      const move = (m: PointerEvent): void => erase(m.clientX, m.clientY)
      const up = (): void => {
        doc.removeEventListener('pointermove', move)
        latest.current.marking.onCommit(before, working)
      }
      doc.addEventListener('pointermove', move)
      doc.addEventListener('pointerup', up, { once: true })
    })
  }

  /** A plain click on covered text lifts that cover, and another puts it back */
  function peekAt(doc: Document, x: number, y: number): boolean {
    const { tool, marks, coversHidden, onPeek } = latest.current.marking
    if (tool !== 'none' || coversHidden) return false
    const hit = marks.text.find(
      (m) =>
        m.kind === 'cover' &&
        Array.from(rangeAt(doc.body, m.start, m.end)?.getClientRects() ?? []).some(
          (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
        )
    )
    if (hit) onPeek(hit.id)
    return !!hit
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
    watchPointer(doc)
    doc.addEventListener('click', (e) => {
      if (peekAt(doc, e.clientX, e.clientY)) return e.preventDefault()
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
  }, [props.marking.marks, props.marking.tool, props.marking.coversHidden, props.marking.peeked]) // eslint-disable-line react-hooks/exhaustive-deps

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
