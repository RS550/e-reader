/** Building PDFs: pages from pictures, and highlights, drawings and cover boxes drawn onto pages */
import {
  LineCapStyle,
  LineJoinStyle,
  PDFDocument,
  PDFName,
  closePath,
  degrees,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  stroke
} from 'pdf-lib'
import type { PDFImage, PDFPage } from 'pdf-lib'
import type { ExportPage } from '../shared/types'

/** Opens a PDF to copy or change its pages */
export async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (e) {
    if (e instanceof Error && /encrypted/i.test(e.message)) {
      throw new Error('That PDF is protected against changes, so its pages cannot be copied.')
    }
    throw new Error('That PDF could not be read well enough to copy its pages.')
  }
}

/** Which way up a camera or scanner says a JPG goes (EXIF), 1 when it does not say */
function orientation(b: Buffer): number {
  for (let at = 2; at + 4 < b.length && b[at] === 0xff; ) {
    const marker = b[at + 1]
    const length = b.readUInt16BE(at + 2)
    if (marker === 0xe1 && b.toString('latin1', at + 4, at + 10) === 'Exif\0\0') {
      const tiff = at + 10
      const little = b.toString('latin1', tiff, tiff + 2) === 'II'
      const u16 = (o: number): number => (little ? b.readUInt16LE(o) : b.readUInt16BE(o))
      const u32 = (o: number): number => (little ? b.readUInt32LE(o) : b.readUInt32BE(o))
      const directory = tiff + u32(tiff + 4)
      for (let i = 0; i < u16(directory); i++) {
        const entry = directory + 2 + i * 12
        if (u16(entry) === 0x0112) return u16(entry + 8)
      }
      return 1
    }
    if (marker === 0xda) break
    at += 2 + length
  }
  return 1
}

/** Adds a page holding one picture, the right way up. `width` defaults to a paper-sized page. */
export async function addPicturePage(doc: PDFDocument, bytes: Buffer, width?: number): Promise<void> {
  let image: PDFImage
  let turn = 1
  try {
    image = await doc.embedJpg(bytes)
    turn = orientation(bytes)
  } catch {
    throw new Error('One of the pictures could not be read.')
  }
  const sideways = turn >= 5 && turn <= 8
  const [w, h] = sideways ? [image.height, image.width] : [image.width, image.height]
  const pw = width ?? (w > h ? 792 : 612)
  const ph = (pw * h) / w
  const page = doc.addPage([pw, ph])
  if (turn === 3 || turn === 4) page.drawImage(image, { x: pw, y: ph, width: pw, height: ph, rotate: degrees(180) })
  else if (turn === 5 || turn === 6) page.drawImage(image, { x: 0, y: ph, width: ph, height: pw, rotate: degrees(-90) })
  else if (turn === 7 || turn === 8) page.drawImage(image, { x: pw, y: 0, width: ph, height: pw, rotate: degrees(90) })
  else page.drawImage(image, { x: 0, y: 0, width: pw, height: ph })
}

const colorOf = (hex: string): ReturnType<typeof rgb> => {
  const n = parseInt(hex.slice(1), 16)
  return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

/**
 * Draws marks onto a page. They are given as fractions of the page as it is seen, so the page's own
 * cropping and rotation are undone here.
 */
export function drawMarks(doc: PDFDocument, page: PDFPage, marks: ExportPage): void {
  const box = page.getCropBox()
  const turn = ((page.getRotation().angle % 360) + 360) % 360
  const point = (fx: number, fy: number): [number, number] => {
    if (turn === 90) return [box.x + fy * box.width, box.y + fx * box.height]
    if (turn === 180) return [box.x + (1 - fx) * box.width, box.y + fy * box.height]
    if (turn === 270) return [box.x + (1 - fy) * box.width, box.y + (1 - fx) * box.height]
    return [box.x + fx * box.width, box.y + (1 - fy) * box.height]
  }
  const seenWidth = turn % 180 ? box.height : box.width

  // highlights are see-through, so the words under them stay sharp; covers are solid
  const state = (alpha: number, blend: string): PDFName =>
    page.node.newExtGState('GS', doc.context.obj({ Type: 'ExtGState', ca: alpha, CA: alpha, BM: blend }))
  const marker = state(0.45, 'Multiply')
  const solid = state(1, 'Normal')

  const shapes = (kind: 'highlight' | 'cover'): void => {
    for (const b of marks.boxes.filter((m) => m.kind === kind)) {
      const color = colorOf(b.color)
      const corners = [point(b.x, b.y), point(b.x + b.w, b.y), point(b.x + b.w, b.y + b.h), point(b.x, b.y + b.h)]
      page.pushOperators(
        pushGraphicsState(),
        setGraphicsState(kind === 'highlight' ? marker : solid),
        setFillingColor(color),
        moveTo(...corners[0]),
        ...corners.slice(1).map((c) => lineTo(...c)),
        closePath(),
        fill(),
        popGraphicsState()
      )
    }
  }

  shapes('highlight')
  for (const s of marks.strokes) {
    if (s.points.length < 2) continue
    const [first, ...rest] = s.points.map(([x, y]) => point(x, y))
    page.pushOperators(
      pushGraphicsState(),
      setGraphicsState(marker),
      setStrokingColor(colorOf(s.color)),
      setLineWidth(s.width * seenWidth),
      setLineCap(LineCapStyle.Round),
      setLineJoin(LineJoinStyle.Round),
      moveTo(...first),
      ...rest.map((p) => lineTo(...p)),
      stroke(),
      popGraphicsState()
    )
  }
  shapes('cover')
}
