import type { NewSection } from '@shared/types'

/** The small slice of pdf.js we use, so this can be tested without a browser. */
interface OutlineNode {
  title: string
  dest: string | unknown[] | null
  items?: OutlineNode[]
}
interface PdfLike {
  getOutline(): Promise<OutlineNode[] | null>
  getDestination(id: string): Promise<unknown[] | null>
  getPageIndex(ref: never): Promise<number>
}

export interface OutlineResult {
  sections: NewSection[]
  /** Entries with no usable destination */
  dropped: number
}

async function resolvePage(pdf: PdfLike, dest: OutlineNode['dest']): Promise<number | null> {
  try {
    const arr = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
    if (!Array.isArray(arr) || arr.length === 0) return null
    const target = arr[0]
    if (typeof target === 'number') return target + 1
    if (target && typeof target === 'object') return (await pdf.getPageIndex(target as never)) + 1
    return null
  } catch {
    return null
  }
}

/**
 * Reads the PDF's built-in outline. Nested entries get a group name made of their
 * ancestors' titles, e.g. "Distress Tolerance › Crisis Survival".
 * Returns null if the PDF has no outline.
 * printedPage = pdfPage - pageOffset, matching how the reader jumps (target = printed + offset).
 */
export async function readOutline(pdf: PdfLike, pageOffset: number): Promise<OutlineResult | null> {
  const outline = await pdf.getOutline()
  if (!outline || outline.length === 0) return null

  const sections: NewSection[] = []
  let dropped = 0

  async function walk(nodes: OutlineNode[], ancestors: string[]): Promise<void> {
    for (const node of nodes) {
      const title = node.title.replace(/\s+/g, ' ').trim()
      const groupName = ancestors.join(' › ')
      if (title) {
        const pdfPage = await resolvePage(pdf, node.dest)
        const printed = pdfPage === null ? null : pdfPage - pageOffset
        if (printed === null) dropped++
        else sections.push({ title: title.slice(0, 300), groupName: groupName.slice(0, 1000), printedPage: printed, anchor: '' })
      }
      if (node.items && node.items.length > 0) await walk(node.items, title ? [...ancestors, title] : ancestors)
    }
  }
  await walk(outline, [])
  return { sections, dropped }
}
