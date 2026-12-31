/** Gathering what an export needs from the screen side: where marks fall, page pictures, and EPUB layout */
import { TextLayer } from 'pdfjs-dist'
import type { ExportPage, PageMarks } from '@shared/types'
import { highlightValue } from '@shared/colors'
import type { EpubBook } from './epub'
import { rangeAt } from './marks'
import type { PDFDocumentProxy } from './pdf'
import { applyTidy } from './tidy'

export interface ExportChoices {
  /** Highlights and drawings */
  marks: boolean
  /** Cover boxes, for making practice sheets */
  covers: boolean
}

const COVER = '#6b6f76'
/** Pictures are made at about 150 dots per inch */
const PICTURE_SCALE = 150 / 72

const wanted = (m: PageMarks, c: ExportChoices): boolean =>
  (c.marks && m.strokes.length + m.text.filter((t) => t.kind === 'highlight').length > 0) ||
  (c.covers && m.covers.length + m.text.filter((t) => t.kind === 'cover').length > 0)

/** Lays out a page's text out of sight to find where its highlighted and covered words are */
async function textBoxes(pdf: PDFDocumentProxy, page: number, marks: PageMarks['text']): Promise<ExportPage['boxes']> {
  if (!marks.length) return []
  const pg = await pdf.getPage(page)
  const viewport = pg.getViewport({ scale: 1.5 })
  const wrap = document.createElement('div')
  wrap.style.cssText = `position:fixed;left:-20000px;top:0;width:${viewport.width}px;height:${viewport.height}px`
  const container = document.createElement('div')
  container.className = 'textLayer'
  container.style.setProperty('--total-scale-factor', String(viewport.scale))
  wrap.appendChild(container)
  document.body.appendChild(wrap)
  try {
    await new TextLayer({ textContentSource: await pg.getTextContent(), container, viewport }).render()
    const origin = wrap.getBoundingClientRect()
    return marks.flatMap((m) =>
      Array.from(rangeAt(container, m.start, m.end)?.getClientRects() ?? [])
        .filter((r) => r.width > 0.5 && r.height > 0.5)
        .map((r) => ({
          x: (r.left - origin.left) / viewport.width,
          y: (r.top - origin.top) / viewport.height,
          w: r.width / viewport.width,
          h: r.height / viewport.height,
          color: m.kind === 'cover' ? COVER : highlightValue(m.color),
          kind: m.kind
        }))
    )
  } finally {
    wrap.remove()
  }
}

async function marksFor(pdf: PDFDocumentProxy | null, page: number, m: PageMarks, c: ExportChoices): Promise<ExportPage> {
  const text = m.text.filter((t) => (t.kind === 'highlight' ? c.marks : c.covers))
  const boxes = pdf ? await textBoxes(pdf, page, text) : []
  if (c.covers) boxes.push(...m.covers.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, color: COVER, kind: 'cover' as const })))
  const strokes = c.marks ? m.strokes.map((s) => ({ points: s.points, color: highlightValue(s.color), width: s.width })) : []
  return { page, boxes, strokes }
}

export async function collectMarks(pdf: PDFDocumentProxy | null, docId: number, c: ExportChoices): Promise<ExportPage[]> {
  const out: ExportPage[] = []
  for (const { page, marks } of await window.reader.listMarks(docId)) {
    if (wanted(marks, c)) out.push(await marksFor(pdf, page, marks, c))
  }
  return out
}

function draw(ctx: CanvasRenderingContext2D, m: ExportPage): void {
  const { width: w, height: h } = ctx.canvas
  const boxes = (kind: 'highlight' | 'cover'): void => {
    for (const b of m.boxes.filter((x) => x.kind === kind)) {
      ctx.fillStyle = b.color
      ctx.fillRect(b.x * w, b.y * h, b.w * w, b.h * h)
    }
  }
  ctx.save()
  ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = 0.45
  boxes('highlight')
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const s of m.strokes) {
    ctx.strokeStyle = s.color
    ctx.lineWidth = s.width * w
    ctx.beginPath()
    s.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)))
    ctx.stroke()
  }
  ctx.restore()
  boxes('cover')
}

const toJpg = (canvas: HTMLCanvasElement): Promise<Uint8Array> =>
  new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject) : reject(new Error('Could not make a picture of a page.'))),
      'image/jpeg',
      0.92
    )
  )

/** One JPG for each page. An unmarked page of a picture book is copied exactly as it is. */
export async function writePictures(
  pdf: PDFDocumentProxy | null,
  docId: number,
  count: number,
  choices: ExportChoices,
  progress: (page: number) => void
): Promise<string | null> {
  const folder = await window.reader.startPictures(docId)
  if (!folder) return null
  const all = new Map((await window.reader.listMarks(docId)).map((m) => [m.page, m.marks]))
  for (let page = 1; page <= count; page++) {
    progress(page)
    const marks = all.get(page)
    const marked = marks && wanted(marks, choices) ? await marksFor(pdf, page, marks, choices) : null
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    if (pdf) {
      const pg = await pdf.getPage(page)
      const viewport = pg.getViewport({ scale: PICTURE_SCALE })
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      await pg.render({ canvas, viewport, intent: 'print' }).promise
    } else {
      const bytes = await window.reader.getDocumentData(docId, page)
      if (!marked) {
        await window.reader.writePicture(page, bytes)
        continue
      }
      const image = await createImageBitmap(new Blob([bytes.slice()], { type: 'image/jpeg' }))
      canvas.width = image.width
      canvas.height = image.height
      ctx.drawImage(image, 0, 0)
      image.close()
    }
    if (marked) draw(ctx, marked)
    await window.reader.writePicture(page, await toJpg(canvas))
  }
  return folder
}

/** Wraps the marked characters in spans; the character positions of everything else stay the same */
function markText(body: HTMLElement, marks: PageMarks['text']): void {
  const doc = body.ownerDocument
  for (const m of marks) {
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    const hits: { node: Text; from: number; to: number }[] = []
    let at = 0
    for (let n = walker.nextNode(); n && at < m.end; n = walker.nextNode()) {
      const node = n as Text
      if (at + node.length > m.start) hits.push({ node, from: Math.max(0, m.start - at), to: Math.min(node.length, m.end - at) })
      at += node.length
    }
    for (const { node, from, to } of hits) {
      const piece = from ? node.splitText(from) : node
      if (to - from < piece.length) piece.splitText(to - from)
      const span = doc.createElement('span')
      span.setAttribute('style', m.kind === 'cover' ? `background:${COVER} !important;color:transparent !important` : `background-color:${highlightValue(m.color)}80 !important`)
      piece.replaceWith(span)
      span.appendChild(piece)
    }
  }
}

/** The whole book as one page of HTML, each section starting on a new sheet */
export async function epubHtml(book: EpubBook, docId: number, choices: ExportChoices, tidy: boolean): Promise<string> {
  const all = new Map((await window.reader.listMarks(docId)).map((m) => [m.page, m.marks]))
  const styles = new Set<string>()
  const sections: string[] = []
  for (let i = 0; i < book.chapters.length; i++) {
    const doc = new DOMParser().parseFromString(book.render(i), 'text/html')
    doc.querySelectorAll('style').forEach((s) => styles.add(s.textContent ?? ''))
    const text = (all.get(i + 1)?.text ?? []).filter((t) => (t.kind === 'highlight' ? choices.marks : choices.covers))
    // covers last, so they hide highlighted words too
    markText(doc.body, [...text].sort((a, b) => Number(a.kind === 'cover') - Number(b.kind === 'cover')))
    if (tidy) applyTidy(doc)
    const wrap = doc.createElement('div')
    wrap.className = `${doc.body.className} print-section`.trim()
    for (const name of ['id', 'dir', 'lang']) {
      const value = doc.body.getAttribute(name)
      if (value) wrap.setAttribute(name, value)
    }
    wrap.append(...Array.from(doc.body.childNodes))
    sections.push(wrap.outerHTML)
    if (i % 20 === 19) await new Promise((r) => setTimeout(r))
  }
  const layout = `
    @page { margin: 18mm 16mm; }
    html { font-size: 11pt !important; background: #fff !important; }
    body { margin: 0 !important; padding: 0 !important; line-height: 1.5; color: #000; overflow-wrap: break-word; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    img, svg { max-width: 100% !important; max-height: 230mm; height: auto; }
    pre { white-space: pre-wrap; }
    [data-tidy] { display: block; }
    [data-tidy='paragraph'] { height: 0.85em; }
    .print-section { break-before: page; }
    .print-section:first-child { break-before: auto; }`
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`,
    ...[...styles].map((s) => `<style>${s}</style>`),
    `<style>${layout}</style></head><body>`,
    ...sections,
    '</body></html>'
  ].join('')
}
