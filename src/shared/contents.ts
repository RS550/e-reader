import type { NewSection } from './types'

export interface ParsedContents {
  sections: NewSection[]
  /** Lines that were neither a heading nor an entry (blank lines are not reported) */
  skipped: string[]
}

/** Heading text that switches back to "no group" (written by the editor when needed) */
export const UNGROUPED = '(ungrouped)'

const ENTRY = /^(.*?)[\s.·…_\u2026\-–—]*?(\d{1,4})(?:\s*[-–—]\s*\d{1,4})?\s*$/

/** "Cover ..... -3": exactly the form the editor writes for pages before printed page 1 */
const FRONT_MATTER = /^(.+?) \.{5} (0|-\d{1,4})$/

/**
 * Turns pasted/typed table-of-contents text into sections.
 *
 *   Distress Tolerance          <- no trailing number: becomes a group heading
 *   Wise Mind ............ 12   <- title + printed page number
 *   STOP Skill, 15
 *
 * A trailing page range like "12-14" uses the first number.
 */
export function parseContents(text: string): ParsedContents {
  const sections: NewSection[] = []
  const skipped: string[] = []
  let group = ''

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^[\s•*\-–—]+/, '').trim()
    if (!line) continue

    // zero or negative numbers only come from a book's own contents (front matter before printed page 1)
    const front = FRONT_MATTER.exec(line)
    if (front) {
      sections.push({ title: front[1].trim(), groupName: group, printedPage: Number(front[2]), anchor: '' })
      continue
    }

    const m = ENTRY.exec(line)
    if (m) {
      const title = m[1].replace(/[\s.·…_\u2026,:;]+$/, '').trim()
      const page = parseInt(m[2], 10)
      if (title && page > 0) {
        sections.push({ title, groupName: group, printedPage: page, anchor: '' })
        continue
      }
      if (!title) {
        skipped.push(raw) // a bare number with no title
        continue
      }
    }
    // no trailing page number: treat as a group heading
    const heading = line.replace(/[\s:]+$/, '')
    group = heading.toLowerCase() === UNGROUPED ? '' : heading
  }
  return { sections, skipped }
}
