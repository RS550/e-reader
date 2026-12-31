/** The rules for adding and erasing marks. No screen code except where text positions have to be measured. */
import type { PageMarks, Stroke, TextMark } from '@shared/types'

export type Tool = 'none' | 'highlight' | 'pen' | 'line' | 'rect' | 'ellipse' | 'erase' | 'cover'

export const COLORS: Record<string, string> = {
  yellow: '#ffd60a',
  green: '#4cd964',
  blue: '#5ac8fa',
  pink: '#ff6b9d'
}

/** Thickness of a freehand highlight and of lines and shapes, as fractions of the page width */
export const PEN_WIDTH = 0.022
export const LINE_WIDTH = 0.006
export const ERASER_PX = 9

export const emptyMarks: PageMarks = { strokes: [], covers: [], text: [] }

export const newId = (): string => Math.random().toString(36).slice(2, 10)

type Point = [number, number]

/** The outline of a straight line, rectangle or ellipse dragged from a to b, as points */
export function shapePoints(tool: 'line' | 'rect' | 'ellipse', a: Point, b: Point): Point[] {
  if (tool === 'line') return [a, b]
  if (tool === 'rect') return [a, [b[0], a[1]], b, [a[0], b[1]], a]
  const [cx, cy, rx, ry] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2]
  return Array.from({ length: 65 }, (_v, i): Point => {
    const t = (i / 64) * Math.PI * 2
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)]
  })
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const [dx, dy] = [bx - ax, by - ay]
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len))
  return Math.hypot(px - ax - t * dx, py - ay - t * dy)
}

/**
 * Rubs a circle out of a stroke, returning the pieces that are left. `x`, `y` and `radius` are in screen
 * pixels on a page `w` by `h`.
 */
export function eraseStroke(s: Stroke, x: number, y: number, radius: number, w: number, h: number): Stroke[] {
  const reach = radius + (s.width * w) / 2
  const touched = s.points.some((p, i) => {
    const q = s.points[i + 1] ?? p
    return distanceToSegment(x, y, p[0] * w, p[1] * h, q[0] * w, q[1] * h) <= reach
  })
  if (!touched) return [s]

  // add points along long segments, so only the part under the eraser goes
  const dense: Point[] = []
  s.points.forEach((p, i) => {
    dense.push(p)
    const q = s.points[i + 1]
    if (!q) return
    const steps = Math.ceil(Math.hypot((q[0] - p[0]) * w, (q[1] - p[1]) * h) / 3)
    for (let k = 1; k < steps; k++) dense.push([p[0] + ((q[0] - p[0]) * k) / steps, p[1] + ((q[1] - p[1]) * k) / steps])
  })

  const pieces: Point[][] = [[]]
  for (const p of dense) {
    if (Math.hypot(p[0] * w - x, p[1] * h - y) <= reach) pieces.push([])
    else pieces[pieces.length - 1].push(p)
  }
  return pieces.filter((p) => p.length > 1).map((points) => ({ ...s, id: newId(), points }))
}

// ---------- marks on text ----------

/** Removes start..end from the marks of one kind. Highlights are trimmed; a cover goes as a whole. */
export function removeRange(marks: TextMark[], start: number, end: number, kind?: TextMark['kind']): TextMark[] {
  return marks.flatMap((m) => {
    if ((kind && m.kind !== kind) || m.end <= start || m.start >= end) return [m]
    if (m.kind === 'cover') return []
    const left = m.start < start ? [{ ...m, id: newId(), end: start }] : []
    const right = m.end > end ? [{ ...m, id: newId(), start: end }] : []
    return [...left, ...right]
  })
}

/** Highlights or covers start..end, replacing what was there of the same kind */
export function addRange(marks: TextMark[], kind: TextMark['kind'], color: string, start: number, end: number): TextMark[] {
  return [...removeRange(marks, start, end, kind), { id: newId(), kind, color, start, end }]
}

/** The text nodes under `root`, each with the position its first character has in the whole text */
function textNodes(root: Node): { node: Text; at: number }[] {
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const out: { node: Text; at: number }[] = []
  let at = 0
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    out.push({ node: n as Text, at })
    at += (n as Text).length
  }
  return out
}

export function rangeAt(root: Node, start: number, end: number): Range | null {
  const nodes = textNodes(root)
  const from = nodes.find((n) => start < n.at + n.node.length)
  const to = nodes.find((n) => end <= n.at + n.node.length)
  if (!from || !to) return null
  const range = root.ownerDocument!.createRange()
  range.setStart(from.node, Math.max(0, start - from.at))
  range.setEnd(to.node, Math.max(0, end - to.at))
  return range
}

/** Where a selection falls in the text of `root`, or null if it selects none of it */
export function selectedOffsets(root: Element, selection: Selection | null): [number, number] | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0).cloneRange()
  const all = root.ownerDocument.createRange()
  all.selectNodeContents(root)
  if (range.compareBoundaryPoints(Range.END_TO_START, all) >= 0 || range.compareBoundaryPoints(Range.START_TO_END, all) <= 0) return null
  if (range.compareBoundaryPoints(Range.START_TO_START, all) < 0) range.setStart(all.startContainer, all.startOffset)
  if (range.compareBoundaryPoints(Range.END_TO_END, all) > 0) range.setEnd(all.endContainer, all.endOffset)
  const before = all.cloneRange()
  before.setEnd(range.startContainer, range.startOffset)
  const start = before.toString().length
  const length = range.toString().length
  return length > 0 ? [start, start + length] : null
}

/** Rubs out whatever marked text is under a circle at x, y (viewport pixels) */
export function eraseText(root: Node, marks: TextMark[], x: number, y: number, radius: number): TextMark[] {
  const near = (r: DOMRect): boolean =>
    Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)) <= radius
  let out = marks
  for (const m of marks) {
    const whole = rangeAt(root, m.start, m.end)
    if (!whole || !Array.from(whole.getClientRects()).some(near)) continue
    if (m.kind === 'cover') {
      out = out.filter((o) => o.id !== m.id)
      continue
    }
    let from = -1
    for (let i = m.start; i <= m.end; i++) {
      const hit = i < m.end && Array.from(rangeAt(root, i, i + 1)?.getClientRects() ?? []).some(near)
      if (hit && from < 0) from = i
      if (!hit && from >= 0) {
        out = removeRange(out, from, i, 'highlight')
        from = -1
      }
    }
  }
  return out
}

export const sameMarks = (a: PageMarks, b: PageMarks): boolean => JSON.stringify(a) === JSON.stringify(b)
