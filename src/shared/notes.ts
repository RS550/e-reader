/** Notes logic shared by the app and the exporter, so both group and order notes the same way */
import { percentOf } from './place'
import type { DocumentFormat, Note, NoteNode, Section } from './types'

/** Nested groups are stored in a section's groupName joined with this */
export const GROUP_SEP = ' › '
export const MAX_INDENT = 6
export const BLOCK_TYPES = ['paragraph', 'heading']

export const emptyContent = (): NoteNode => ({ type: 'doc', content: [{ type: 'paragraph' }] })

export function plainText(node: NoteNode): string {
  if (node.text !== undefined) return node.text
  if (node.type === 'hardBreak') return '\n'
  const inline = BLOCK_TYPES.includes(node.type)
  return (node.content ?? []).map(plainText).join(inline ? '' : '\n')
}

export const isEmptyContent = (node: NoteNode): boolean => plainText(node).trim() === ''

/** Turns old plain-text notes into the editor's format, one paragraph per line */
export function fromPlainText(text: string): NoteNode {
  return {
    type: 'doc',
    content: text.split(/\r?\n/).map((line) =>
      line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }
    )
  }
}

/**
 * The contents entry you are inside: the last one at or before this place. Within an EPUB section, an entry
 * further down only counts once it has been reached (`passed` lists those anchors).
 */
export function sectionAt(
  sections: Section[],
  page: number,
  passed: readonly string[],
  pageOffset: number,
  isEpub: boolean
): Section | null {
  let best: Section | null = null
  for (const s of sections) {
    const at = s.printedPage + pageOffset
    if (at > page || (isEpub && at === page && s.anchor && !passed.includes(s.anchor))) continue
    if (!best || at >= best.printedPage + pageOffset) best = s
  }
  return best
}

/** A contents entry with the groups above it, as one string */
export function sectionPath(s: Pick<Section, 'title' | 'groupName'>): string {
  const path = s.groupName ? s.groupName.split(GROUP_SEP) : []
  if (path[path.length - 1] !== s.title) path.push(s.title)
  return path.join(GROUP_SEP)
}

/** Whether `path` is the chosen chapter or something inside it */
export const inScope = (path: string, scope: string): boolean => path === scope || path.startsWith(scope + GROUP_SEP)

/** How a chapter's reading progress is filed: by name, so it survives the contents being edited */
export const chapterKey = (s: Pick<Section, 'title' | 'groupName'>): string => JSON.stringify([s.groupName, s.title])

export interface NoteGroup {
  key: string
  title: string
  notes: Note[]
}

/** Notes in reading order under the chapter each one was written in */
export function groupNotes(notes: Note[], sections: Section[], pageOffset: number, format: DocumentFormat): NoteGroup[] {
  const ordered = [...notes].sort(
    (a, b) => (a.page ?? 0) - (b.page ?? 0) || a.fraction - b.fraction || a.block - b.block || a.id - b.id
  )
  const groups = new Map<string, NoteGroup>()
  for (const note of ordered) {
    let key = 'general'
    let title = 'General'
    if (note.page !== null && sections.length > 0) {
      const s = sectionAt(sections, note.page, note.anchors, pageOffset, format === 'epub')
      key = s ? `s${s.id}` : 'before'
      if (!s) title = 'Before the first chapter'
      else {
        title = sectionPath(s)
      }
    } else if (note.page !== null) {
      key = 'all'
      title = 'Notes'
    }
    const group = groups.get(key) ?? { key, title, notes: [] }
    group.notes.push(note)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Where a note points, in the reader's words */
export function placeLabel(note: Note, format: DocumentFormat, pageOffset: number): string {
  if (note.page === null) return 'Whole book'
  if (format === 'epub') return `Section ${note.page} · ${percentOf(note.fraction)}%`
  const printed = note.page - pageOffset
  return printed >= 1 ? `p. ${printed}` : `file p. ${note.page}`
}
