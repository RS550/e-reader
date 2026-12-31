/**
 * Finding words in a book. Text is evened out first (case, spacing, ligatures, curly quotes, words split at the
 * end of a line) while remembering where each character came from, so a match can be pointed at on the page.
 */

export interface Flat {
  /** The text as a reader sees it */
  text: string
  /** The same, lower-cased, character for character */
  lower: string
  /** Where each character starts and ends in the original `textContent` */
  from: number[]
  to: number[]
}

const QUOTES: Record<string, string> = { '‘': "'", '’': "'", '“': '"', '”': '"' }

function builder() {
  const chars: string[] = []
  const from: number[] = []
  const to: number[] = []
  let gap: '' | 'space' | 'break' = ''

  const put = (c: string, a: number, b: number): void => {
    chars.push(c)
    from.push(a)
    to.push(b)
  }

  return {
    add(raw: string, at: number): void {
      let i = at
      for (const c of raw) {
        const end = i + c.length
        if (/\s/.test(c)) gap ||= 'space'
        else if (c !== '\u00ad') {
          const plain = QUOTES[c] ?? c.normalize('NFKC')
          if (gap && chars.length) {
            // a word split by a hyphen at the end of a line reads as one word
            if (gap === 'break' && chars.at(-1) === '-' && /^\p{Ll}/u.test(plain)) {
              chars.pop()
              from.pop()
              to.pop()
            } else put(' ', to.at(-1)!, to.at(-1)!)
          }
          gap = ''
          for (let k = 0; k < plain.length; k++) put(plain[k], i, end)
        }
        i = end
      }
    },
    /** A new line or paragraph starts here */
    newLine(): void {
      gap = 'break'
    },
    done(): Flat {
      const text = chars.join('')
      return { text, lower: chars.map((c) => c.toLowerCase()[0]).join(''), from, to }
    }
  }
}

const BLOCK = 'p,div,h1,h2,h3,h4,h5,h6,li,pre,blockquote,td,th,tr,figcaption,caption,section,article,dt,dd,body'

/** The text of a page as it sits in the document: a PDF's text layer, or a book section's body */
export function flatten(root: Element): Flat {
  const b = builder()
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let at = 0
  let block: Element | null = null
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE) {
      if ((n as Element).localName === 'br') b.newLine()
      continue
    }
    const node = n as Text
    const parent = node.parentElement
    if (!parent?.closest('style,script,annotation,annotation-xml')) {
      const inside = parent?.closest(BLOCK) ?? null
      if (inside !== block) b.newLine()
      block = inside
      b.add(node.data, at)
    }
    at += node.length
  }
  return b.done()
}

/** The same from a PDF's text before it is drawn; offsets agree with the text layer it will become */
export function flattenItems(items: readonly object[]): Flat {
  const b = builder()
  let at = 0
  for (const item of items as { str?: string; hasEOL?: boolean }[]) {
    if (typeof item.str !== 'string') continue
    b.add(item.str, at)
    at += item.str.length
    if (item.hasEOL) b.newLine()
  }
  return b.done()
}

export function normaliseQuery(query: string): string {
  const b = builder()
  b.add(query, 0)
  return b.done().lower
}

/** Where `query` (already normalised) starts in the page, not overlapping */
export function findIn(flat: Flat, query: string): number[] {
  const found: number[] = []
  if (!query) return found
  for (let i = flat.lower.indexOf(query); i >= 0; i = flat.lower.indexOf(query, i + query.length)) found.push(i)
  return found
}

/** Every match on a drawn page, in reading order */
export function matchRanges(root: Element, query: string): Range[] {
  const flat = flatten(root)
  const nodes: { node: Text; at: number }[] = []
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(), at = 0; n; at += (n as Text).length, n = walker.nextNode()) nodes.push({ node: n as Text, at })

  return findIn(flat, query).flatMap((i) => {
    const start = flat.from[i]
    const end = flat.to[i + query.length - 1]
    const a = nodes.find((n) => start < n.at + n.node.length)
    const z = nodes.find((n) => end <= n.at + n.node.length)
    if (!a || !z) return []
    const range = root.ownerDocument.createRange()
    range.setStart(a.node, start - a.at)
    range.setEnd(z.node, end - z.at)
    return [range]
  })
}
