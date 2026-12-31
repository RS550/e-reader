/** Marks over a fixed page (PDF or JPG): text highlights, drawings and cover boxes, and the tools that make them */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CoverBox, PageMarks, Stroke, TextMark } from '@shared/types'
import {
  ERASER_PX,
  LINE_WIDTH,
  PEN_WIDTH,
  addRange,
  eraseStroke,
  eraseText,
  newId,
  rangeAt,
  selectedOffsets,
  shapePoints
} from './marks'
import type { Tool } from './marks'
import { highlightValue } from '@shared/colors'
import { matchRanges } from './search'

export interface PageSurface {
  width: number
  height: number
  /** The selectable text over the page, or null when the page is only a picture */
  textRoot: HTMLElement | null
}

export interface MarkProps {
  marks: PageMarks
  tool: Tool
  color: string
  coversHidden: boolean
  peeked: ReadonlySet<string>
  onPeek: (id: string) => void
  onPreview: (marks: PageMarks) => void
  onCommit: (before: PageMarks, after: PageMarks) => void
  /** Words being searched for: every match is shaded, and the one being looked at more strongly */
  find?: {
    query: string
    /** Which match on this page is being looked at, or -1 */
    current: number
    tick: number
    /** Scroll to it from here (one page at a time; continuous scrolling does that itself) */
    reveal: boolean
  }
}

type Point = [number, number]
type Box = { x: number; y: number; w: number; h: number }

const boxFrom = (a: Point, b: Point): Box => ({
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
  w: Math.abs(a[0] - b[0]),
  h: Math.abs(a[1] - b[1])
})

export default function PageLayer(props: PageSurface & MarkProps): React.JSX.Element {
  const { width, height, textRoot, marks, tool, color, coversHidden, peeked } = props
  const svg = useRef<SVGSVGElement>(null)
  const latest = useRef(props)
  latest.current = props
  const [draft, setDraft] = useState<{ points: Point[]; width: number } | { box: Box } | null>(null)
  const [textRects, setTextRects] = useState<{ mark: TextMark; rects: Box[] }[]>([])

  // where the marked text sits on this page at this size
  useLayoutEffect(() => {
    if (!textRoot || !svg.current) return setTextRects([])
    const origin = svg.current.getBoundingClientRect()
    setTextRects(
      marks.text.map((mark) => ({
        mark,
        rects: Array.from(rangeAt(textRoot, mark.start, mark.end)?.getClientRects() ?? [])
          .filter((r) => r.width > 0.5 && r.height > 0.5)
          .map((r) => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }))
      }))
    )
  }, [marks.text, textRoot, width, height])

  const [found, setFound] = useState<Box[][]>([])
  const query = props.find?.query
  useLayoutEffect(() => {
    if (!textRoot || !svg.current || !query) return setFound([])
    const origin = svg.current.getBoundingClientRect()
    setFound(
      matchRanges(textRoot, query).map((range) =>
        Array.from(range.getClientRects())
          .filter((r) => r.width > 0.5 && r.height > 0.5)
          .map((r) => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }))
      )
    )
  }, [query, textRoot, width, height])

  const revealed = useRef(-1)
  useEffect(() => {
    const find = latest.current.find
    if (!find?.reveal || find.current < 0 || revealed.current === find.tick || !found[find.current]) return
    revealed.current = find.tick
    svg.current?.querySelector('.find-hit.current')?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [found, props.find?.current, props.find?.tick])

  // selecting text with the highlighter marks it
  useEffect(() => {
    if (!textRoot || tool !== 'highlight') return
    const up = (): void => {
      const { marks: now, color: c, onCommit } = latest.current
      const selection = window.getSelection()
      const at = selectedOffsets(textRoot, selection)
      if (!at) return
      onCommit(now, { ...now, text: addRange(now.text, 'highlight', c, at[0], at[1]) })
      setTimeout(() => selection?.removeAllRanges())
    }
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [textRoot, tool])

  const drawing = tool !== 'none' && !(tool === 'highlight' && textRoot)

  function start(e: React.PointerEvent<SVGSVGElement>): void {
    if (!drawing || e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const origin = el.getBoundingClientRect()
    const local = (m: { clientX: number; clientY: number }): Point => [
      Math.min(Math.max(m.clientX - origin.left, 0), width),
      Math.min(Math.max(m.clientY - origin.top, 0), height)
    ]
    const fraction = ([x, y]: Point): Point => [x / width, y / height]
    const before = latest.current.marks
    const first = local(e)
    const freehand = tool === 'pen' || tool === 'highlight'
    const trail: Point[] = [fraction(first)]
    let working = before
    let last = first

    const erase = (clientX: number, clientY: number): void => {
      const [x, y] = local({ clientX, clientY })
      const covers = working.covers.filter((c) => {
        const [dx, dy] = [Math.max(c.x * width - x, 0, x - (c.x + c.w) * width), Math.max(c.y * height - y, 0, y - (c.y + c.h) * height)]
        return latest.current.coversHidden || Math.hypot(dx, dy) > ERASER_PX
      })
      working = {
        strokes: working.strokes.flatMap((s) => eraseStroke(s, x, y, ERASER_PX, width, height)),
        covers,
        text: textRoot ? eraseText(textRoot, working.text, clientX, clientY, ERASER_PX) : working.text
      }
      latest.current.onPreview(working)
    }
    if (tool === 'erase') erase(e.clientX, e.clientY)

    const move = (m: PointerEvent): void => {
      const p = local(m)
      if (tool === 'erase') {
        // fill in the gaps of a fast drag
        const steps = Math.max(1, Math.ceil(Math.hypot(p[0] - last[0], p[1] - last[1]) / ERASER_PX))
        for (let i = 1; i <= steps; i++) {
          erase(origin.left + last[0] + ((p[0] - last[0]) * i) / steps, origin.top + last[1] + ((p[1] - last[1]) * i) / steps)
        }
      } else if (freehand) {
        trail.push(fraction(p))
        setDraft({ points: [...trail], width: PEN_WIDTH })
      } else if (tool === 'cover') setDraft({ box: boxFrom(fraction(first), fraction(p)) })
      else setDraft({ points: shapePoints(tool as 'line', fraction(first), fraction(p)), width: LINE_WIDTH })
      last = p
    }
    const stop = (): void => {
      el.removeEventListener('pointermove', move)
      setDraft(null)
      const { onCommit, color: c } = latest.current
      const moved = Math.hypot(last[0] - first[0], last[1] - first[1]) > 3
      if (tool === 'erase') onCommit(before, working)
      else if (!moved) return
      else if (tool === 'cover') {
        onCommit(before, { ...before, covers: [...before.covers, { id: newId(), ...boxFrom(fraction(first), fraction(last)) }] })
      } else {
        const stroke: Stroke = {
          id: newId(),
          color: c,
          width: freehand ? PEN_WIDTH : LINE_WIDTH,
          points: freehand ? trail : shapePoints(tool as 'line', fraction(first), fraction(last))
        }
        onCommit(before, { ...before, strokes: [...before.strokes, stroke] })
      }
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('lostpointercapture', stop, { once: true })
  }

  const line = (points: Point[]): string => points.map(([x, y]) => `${x * width},${y * height}`).join(' ')
  // a click peeks under a cover, unless a tool is using the pointer
  const peek = (id: string): React.SVGProps<SVGRectElement> =>
    tool === 'none' ? { className: `cover-box clickable${peeked.has(id) ? ' peeked' : ''}`, onClick: () => props.onPeek(id) } : { className: `cover-box${peeked.has(id) ? ' peeked' : ''}` }

  return (
    <svg
      ref={svg}
      className={`mark-layer${drawing ? ` drawing ${tool}` : ''}`}
      width={width}
      height={height}
      onPointerDown={start}
    >
      {textRects
        .filter((t) => t.mark.kind === 'highlight')
        .map((t) => t.rects.map((r, i) => <rect key={`${t.mark.id}-${i}`} className="text-highlight" x={r.x} y={r.y} width={r.w} height={r.h} fill={highlightValue(t.mark.color)} />))}
      {found.map((rects, i) =>
        rects.map((r, j) => (
          <rect key={`find-${i}-${j}`} className={`find-hit${i === props.find?.current ? ' current' : ''}`} x={r.x} y={r.y} width={r.w} height={r.h} />
        ))
      )}
      {marks.strokes.map((s) => (
        <polyline key={s.id} className="stroke" points={line(s.points)} stroke={highlightValue(s.color)} strokeWidth={s.width * width} />
      ))}
      {draft && 'points' in draft && (
        <polyline className="stroke" points={line(draft.points)} stroke={highlightValue(color)} strokeWidth={draft.width * width} />
      )}
      {!coversHidden &&
        marks.covers.map((c: CoverBox) => (
          <rect key={c.id} x={c.x * width} y={c.y * height} width={c.w * width} height={c.h * height} rx={3} {...peek(c.id)} />
        ))}
      {!coversHidden &&
        textRects
          .filter((t) => t.mark.kind === 'cover')
          .map((t) => t.rects.map((r, i) => <rect key={`${t.mark.id}-${i}`} x={r.x - 1} y={r.y - 1} width={r.w + 2} height={r.h + 2} {...peek(t.mark.id)} />))}
      {draft && 'box' in draft && (
        <rect className="cover-box draft" x={draft.box.x * width} y={draft.box.y * height} width={draft.box.w * width} height={draft.box.h * height} />
      )}
    </svg>
  )
}
