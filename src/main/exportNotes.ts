import { BrowserWindow, dialog } from 'electron'
import { writeFile } from 'node:fs/promises'
import { AlignmentType, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from 'docx'
import type { ReaderDb } from './db/database'
import { groupNotes, inScope, placeLabel } from '../shared/notes'
import type { NoteGroup } from '../shared/notes'
import { isHex } from '../shared/colors'
import type { ExportKind, LibraryDocument, NoteNode } from '../shared/types'

/** One line of a note, with what is needed to lay it out */
interface Line {
  node: NoteNode
  indent: number
  list?: { kind: 'bullet' | 'ordered' | 'task'; number: number; checked: boolean; instance: number; first: boolean }
}

let listCounter = 0

/** Flattens the note tree into lines, keeping each one's depth and list marker */
function lines(node: NoteNode, depth = 0, out: Line[] = []): Line[] {
  if (node.type === 'paragraph' || node.type === 'heading') {
    out.push({ node, indent: depth + Number(node.attrs?.indent ?? 0) })
  } else if (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList') {
    const kind = node.type === 'bulletList' ? 'bullet' : node.type === 'orderedList' ? 'ordered' : 'task'
    const instance = ++listCounter
    ;(node.content ?? []).forEach((item, i) => {
      const [first, ...rest] = item.content ?? []
      if (first) {
        const number = Number(node.attrs?.start ?? 1) + i
        const checked = item.attrs?.checked === true
        out.push({ node: first, indent: depth, list: { kind, number, checked, instance, first: true } })
      }
      for (const child of rest) lines(child, depth + 1, out)
    })
  } else {
    for (const child of node.content ?? []) lines(child, depth, out)
  }
  return out
}

function toText(doc: LibraryDocument, groups: NoteGroup[]): string {
  const out = [`Notes: ${doc.title}`, '']
  for (const g of groups) {
    out.push(g.title, '='.repeat(Math.min(g.title.length, 60)), '')
    for (const note of g.notes) {
      out.push(`[${placeLabel(note, doc.format, doc.pageOffset)}]`)
      for (const { node, indent, list } of lines(note.content)) {
        const marker = !list
          ? ''
          : list.kind === 'task'
            ? `[${list.checked ? 'x' : ' '}] `
            : list.kind === 'ordered'
              ? `${list.number}. `
              : '- '
        const text = (node.content ?? []).map((c) => (c.type === 'hardBreak' ? '\n' : (c.text ?? ''))).join('')
        out.push('    '.repeat(indent) + marker + text)
      }
      out.push('')
    }
  }
  return out.join('\r\n')
}

const STEP = 720 // half an inch, in Word's units

function runs(node: NoteNode): TextRun[] {
  return (node.content ?? []).map((c) => {
    if (c.type === 'hardBreak') return new TextRun({ break: 1 })
    const has = (type: string): boolean => !!c.marks?.some((m) => m.type === type)
    const color = c.marks?.find((m) => m.type === 'textColor')?.attrs?.color
    return new TextRun({
      color: isHex(color) ? color.slice(1) : undefined,
      text: c.text ?? '',
      bold: has('bold'),
      italics: has('italic'),
      underline: has('underline') ? {} : undefined,
      strike: has('strike'),
      font: has('code') ? 'Consolas' : undefined
    })
  })
}

function paragraph({ node, indent, list }: Line): Paragraph {
  const depth = Math.min(indent, 8)
  if (list?.kind === 'bullet') return new Paragraph({ children: runs(node), bullet: { level: depth } })
  if (list?.kind === 'ordered') {
    return new Paragraph({
      children: runs(node),
      numbering: { reference: 'ordered', level: depth, instance: list.instance }
    })
  }
  if (list?.kind === 'task') {
    return new Paragraph({
      children: [new TextRun({ text: list.checked ? '☒ ' : '☐ ', font: 'Segoe UI Symbol' }), ...runs(node)],
      indent: { left: STEP * depth + 360, hanging: 360 }
    })
  }
  const level = Number(node.attrs?.level ?? 1)
  return new Paragraph({
    children: runs(node),
    heading: node.type === 'heading' ? (level === 1 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_4) : undefined,
    indent: depth > 0 ? { left: STEP * depth } : undefined
  })
}

function toDocx(doc: LibraryDocument, groups: NoteGroup[]): Promise<Buffer> {
  const children: Paragraph[] = [new Paragraph({ text: `Notes: ${doc.title}`, heading: HeadingLevel.TITLE })]
  for (const g of groups) {
    children.push(new Paragraph({ text: g.title, heading: HeadingLevel.HEADING_1 }))
    for (const note of g.notes) {
      children.push(new Paragraph({ text: placeLabel(note, doc.format, doc.pageOffset), heading: HeadingLevel.HEADING_2 }))
      children.push(...lines(note.content).map(paragraph))
    }
  }
  const file = new Document({
    numbering: {
      config: [
        {
          reference: 'ordered',
          levels: Array.from({ length: 9 }, (_v, level) => ({
            level,
            format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3],
            text: `%${level + 1}.`,
            alignment: AlignmentType.LEFT,
            style: { paragraph: { indent: { left: STEP * (level + 1), hanging: 360 } } }
          }))
        }
      ]
    },
    sections: [{ children }]
  })
  return Packer.toBuffer(file)
}

export async function exportNotes(
  db: ReaderDb,
  documentId: number,
  kind: ExportKind,
  parent: BrowserWindow | null,
  scope?: string
): Promise<string | null> {
  const doc = db.getDocument(documentId)
  const groups = groupNotes(db.listNotes(documentId), db.listSections(documentId), doc.pageOffset, doc.format).filter(
    (g) => scope === undefined || inScope(g.title, scope)
  )
  const safeName = doc.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 100) || 'Book'
  const options = {
    title: 'Export notes',
    defaultPath: `${safeName} ${scope === undefined ? 'notes' : 'review'}.${kind}`,
    filters: [kind === 'docx' ? { name: 'Word document', extensions: ['docx'] } : { name: 'Text file', extensions: ['txt'] }]
  }
  const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return null
  await writeFile(result.filePath, kind === 'docx' ? await toDocx(doc, groups) : toText(doc, groups))
  return result.filePath
}
