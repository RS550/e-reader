/** What the app does to a book's own document, shared by the one-section view and continuous scrolling */
import { ERASER_PX, addRange, eraseText, rangeAt, selectedOffsets } from './marks'
import { highlightValue } from '@shared/colors'
import type { MarkProps } from './PageLayer'
import { matchRanges } from './search'

export const BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,figure,table'

/** The reading style: comfortable defaults first, then the few things that must win over the book's own CSS */
export function readerCss(fontScale: number, flowing = false): string {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  return `
    html { font-size: ${fontScale}% !important; background: ${dark ? '#1c1d1f' : '#fff'} !important; }
    body { max-width: 42em !important; margin: 0 auto !important; padding: 32px 36px 64px !important;
           line-height: 1.6; overflow-wrap: break-word; color: ${dark ? '#e8e6e3' : '#222'}; background: transparent !important; }
    img, svg { max-width: 100% !important; height: auto; }
    ${
      flowing
        ? // the frame is as tall as its contents, so nothing inside may size itself from the frame
          'html, body { height: auto !important; min-height: 0 !important; } html { overflow: hidden !important; } body { padding-bottom: 24px !important; } img, svg { max-height: 900px; }'
        : ''
    }
    pre { white-space: pre-wrap; }
    ::highlight(find) { background-color: ${dark ? '#8a5a00' : '#ffd8a8'}; }
    ::highlight(find-current) { background-color: #ff8c1a; color: #000; }
    ::highlight(cover) { background-color: #6b6f76; color: transparent; }
    ::highlight(peeked) { text-decoration: underline dashed #6b6f76; }
    [data-tidy] { display: block; }
    [data-tidy='paragraph'] { height: 0.85em; }
    body.tool-erase { cursor: cell; user-select: none; }
    body.tool-highlight, body.tool-cover { cursor: text; }
    ${dark ? 'body * { color: inherit !important; background-color: transparent !important; } a[data-section] { color: #6fb1b4 !important; }' : ''}
  `
}

/** Paints highlights and covers without touching the book's own page structure */
export function paintMarks(frame: HTMLIFrameElement | null, marking: MarkProps): void {
  const doc = frame?.contentDocument
  const win = frame?.contentWindow as (Window & typeof globalThis) | null
  if (!doc?.body || !win) return
  const { marks, coversHidden, peeked, tool, find } = marking
  doc.body.classList.remove('tool-erase', 'tool-highlight', 'tool-cover')
  if (tool !== 'none') doc.body.classList.add(`tool-${tool}`)

  const groups = new Map<string, Range[]>()
  for (const m of marks.text) {
    if (m.kind === 'cover' && coversHidden) continue
    const name = m.kind === 'highlight' ? `hl-${highlightValue(m.color).slice(1)}` : peeked.has(m.id) ? 'peeked' : 'cover'
    const range = rangeAt(doc.body, m.start, m.end)
    if (range) groups.set(name, [...(groups.get(name) ?? []), range])
  }
  if (find) {
    const ranges = matchRanges(doc.body, find.query)
    groups.set('find', ranges)
    if (ranges[find.current]) groups.set('find-current', [ranges[find.current]])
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
    if (name === 'find') highlight.priority = 1
    if (name === 'find-current') highlight.priority = 2
    if (name === 'cover') highlight.priority = 3 // hides text even where it is also highlighted or found
    win.CSS.highlights.set(name, highlight)
  }
}

/** The highlighter and cover tools act on a finished selection; the eraser acts as it moves */
export function watchPointer(doc: Document, current: () => MarkProps): void {
  doc.addEventListener('mouseup', () => {
    const { tool, marks, color, onCommit } = current()
    if (tool !== 'highlight' && tool !== 'cover') return
    const selection = doc.getSelection()
    const at = selectedOffsets(doc.body, selection)
    if (!at) return
    onCommit(marks, { ...marks, text: addRange(marks.text, tool, color, at[0], at[1]) })
    selection?.removeAllRanges()
  })
  doc.addEventListener('pointerdown', (e) => {
    if (current().tool !== 'erase' || e.button !== 0) return
    e.preventDefault()
    const before = current().marks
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
        current().onPreview(working)
      }
    }
    erase(x, y)
    const move = (m: PointerEvent): void => erase(m.clientX, m.clientY)
    const up = (): void => {
      doc.removeEventListener('pointermove', move)
      current().onCommit(before, working)
    }
    doc.addEventListener('pointermove', move)
    doc.addEventListener('pointerup', up, { once: true })
  })
}

/** A plain click on covered text lifts that cover, and another puts it back */
export function peekAt(doc: Document, marking: MarkProps, x: number, y: number): boolean {
  const { tool, marks, coversHidden, onPeek } = marking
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
