import type { Section } from '@shared/types'

import { GROUP_SEP } from '@shared/notes'

export interface TocGroup {
  /** Full path of the group, used as its identity */
  key: string
  title: string
  /** A section with the same title sitting beside the group (an outline parent that has its own page) */
  own: Section | null
  entries: TocEntry[]
  /** Sections inside at any depth, not counting `own` */
  count: number
}

export type TocEntry = { type: 'group'; group: TocGroup } | { type: 'item'; section: Section }

export function groupPath(groupName: string): string[] {
  return groupName
    .split(GROUP_SEP)
    .map((p) => p.trim())
    .filter(Boolean)
}

/** Every group above this section, outermost first, as keys */
export function ancestorKeys(s: Section): string[] {
  const keys: string[] = []
  let key = ''
  for (const title of groupPath(s.groupName)) {
    key = key ? key + GROUP_SEP + title : title
    keys.push(key)
  }
  return keys
}

/**
 * Builds the collapsible tree. Order follows the contents order: a group sits where its first entry was.
 * A section that has the same title as a group next to it becomes that group's own jump target
 * instead of appearing twice.
 */
export function buildTree(sections: Section[]): TocEntry[] {
  const root: TocEntry[] = []
  const groups = new Map<string, TocGroup>()

  const entriesFor = (path: string[]): TocEntry[] => {
    let entries = root
    let key = ''
    for (const title of path) {
      key = key ? key + GROUP_SEP + title : title
      let g = groups.get(key)
      if (!g) {
        g = { key, title, own: null, entries: [], count: 0 }
        groups.set(key, g)
        entries.push({ type: 'group', group: g })
      }
      entries = g.entries
    }
    return entries
  }

  for (const s of sections) entriesFor(groupPath(s.groupName)).push({ type: 'item', section: s })

  for (const g of groups.values()) {
    const cut = g.key.lastIndexOf(GROUP_SEP)
    const siblings = cut >= 0 ? (groups.get(g.key.slice(0, cut))?.entries ?? root) : root
    const i = siblings.findIndex((e) => e.type === 'item' && e.section.title === g.title)
    if (i >= 0) {
      g.own = (siblings[i] as { type: 'item'; section: Section }).section
      siblings.splice(i, 1)
    }
  }

  const countIn = (entries: TocEntry[]): number =>
    entries.reduce((n, e) => n + (e.type === 'item' ? 1 : countIn(e.group.entries)), 0)
  for (const g of groups.values()) g.count = countIn(g.entries)

  return root
}

export function allGroupKeys(entries: TocEntry[]): string[] {
  const keys: string[] = []
  for (const e of entries) {
    if (e.type === 'group') {
      keys.push(e.group.key, ...allGroupKeys(e.group.entries))
    }
  }
  return keys
}

// ---------- search ----------

export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function tokens(query: string): string[] {
  return normalize(query).split(/\s+/).filter(Boolean)
}

/** Every word typed must appear; a typed number also matches the printed page number exactly. */
export function sectionMatches(s: Section, toks: string[]): boolean {
  if (toks.length === 0) return true
  const hay = normalize(`${s.groupName} ${s.title}`)
  return toks.every((t) => hay.includes(t) || (/^\d+$/.test(t) && String(s.printedPage) === t))
}

export function textMatches(text: string, toks: string[]): boolean {
  if (toks.length === 0) return true
  const hay = normalize(text)
  return toks.every((t) => hay.includes(t))
}

export function filterSections(sections: Section[], toks: string[]): Section[] {
  return toks.length === 0 ? sections : sections.filter((s) => sectionMatches(s, toks))
}
