/**
 * "Tidy layout" for EPUBs made by character recognition, where a whole page is one unbroken paragraph.
 * It guesses where breaks belong and marks them with empty elements. No text is added, removed or changed,
 * so highlights, covers and notes stay where they are.
 */

export interface Break {
  /** Character position the break goes in front of */
  at: number
  kind: 'line' | 'paragraph'
}

const LONG = 500 // shorter blocks are left alone
const TARGET = 320 // start a new paragraph at the first sentence end after this many characters
const ABBREVIATION = /(?:\b(?:e\.g|i\.e|etc|vs|cf|Mr|Mrs|Ms|Dr|Prof|St|Fig|Eq|Sec|Ch|No|pp?)|\b[A-Z])\.["”')]*\s*$/

export function findBreaks(text: string): Break[] {
  const found = new Map<number, Break['kind']>()
  const add = (at: number, kind: Break['kind']): void => {
    if (at > 0 && found.get(at) !== 'paragraph') found.set(at, kind)
  }

  // interactive prompts, as printed in programming books
  for (const m of text.matchAll(/(?<=\s)(?:ghci>|>>> |Prelude>)/g)) add(m.index, 'line')

  // lettered parts, only when they run in order: (a) then (b) then (c)
  let next = 'a'
  for (const m of text.matchAll(/(?<=\s)\(([a-h])\)(?=\s)/g)) {
    if (/\b(?:in|and|or|of|part|parts)\s+$/i.test(text.slice(0, m.index))) continue
    if (m[1] !== next && m[1] !== 'a') continue
    add(m.index, 'line')
    next = String.fromCharCode(m[1].charCodeAt(0) + 1)
  }

  // numbered items that follow the end of a sentence
  for (const m of text.matchAll(/(?<=[.?!:]\s)\d{1,2}[.)]?\s(?=[A-Z])/g)) {
    if (!ABBREVIATION.test(text.slice(0, m.index))) add(m.index, 'line')
  }

  // long runs of prose
  let last = 0
  for (const m of text.matchAll(/[.?!]["”’')]*\s+(?=["“‘]?[A-Z])/g)) {
    const at = m.index + m[0].length
    if (/[.?!:)]\s+\d{1,2}\.\s*$/.test(text.slice(0, at))) continue // that was a list number, not a sentence
    if (at - last < TARGET || text.length - at < 120 || ABBREVIATION.test(text.slice(0, m.index + 1))) continue
    add(at, 'paragraph')
    last = at
  }

  return [...found].map(([at, kind]) => ({ at, kind })).sort((a, b) => a.at - b.at)
}

/** Blocks that already have a layout of their own are not touched */
function needsTidying(el: Element): boolean {
  if ((el.textContent ?? '').length < LONG) return false
  if (el.querySelector('p,div,li,ul,ol,table,pre,br,blockquote,math,h1,h2,h3,h4,h5,h6')) return false
  if (el.closest('pre,table')) return false
  return !el.ownerDocument.defaultView?.getComputedStyle(el).whiteSpace.startsWith('pre')
}

export function removeTidy(doc: Document): void {
  const added = doc.querySelectorAll('[data-tidy]')
  added.forEach((el) => el.remove())
  if (added.length) doc.body.normalize()
}

export function applyTidy(doc: Document): void {
  removeTidy(doc)
  for (const block of Array.from(doc.body.querySelectorAll('p,div,li'))) {
    if (!needsTidying(block)) continue
    const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    const nodes: { node: Text; at: number }[] = []
    let length = 0
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      nodes.push({ node: n as Text, at: length })
      length += (n as Text).length
    }
    // from the end, so splitting a node does not move the positions still to come
    for (const b of findBreaks(block.textContent ?? '').reverse()) {
      const hit = [...nodes].reverse().find((n) => n.at <= b.at)
      if (!hit) continue
      const rest = hit.node.splitText(b.at - hit.at)
      const gap = doc.createElement('span')
      gap.setAttribute('data-tidy', b.kind)
      rest.before(gap)
    }
  }
}
