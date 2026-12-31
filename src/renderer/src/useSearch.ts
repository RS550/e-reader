import { useEffect, useRef, useState } from 'react'
import type { EpubBook } from './epub'
import type { PDFDocumentProxy } from './pdf'
import { findIn, flatten, flattenItems, normaliseQuery } from './search'
import type { Flat } from './search'

export interface Hit {
  page: number
  /** Which match on that page this is, counting from 0 */
  ordinal: number
  before: string
  match: string
  after: string
}

export interface SearchState {
  /** The normalised words these results are for; empty when there is nothing to look for yet */
  query: string
  hits: Hit[]
  searching: boolean
  /** How far a search has got, in pages */
  done: number
  /** Pages with no text to search (pictures of pages) */
  blank: number
  /** There were more matches than are listed */
  more: boolean
}

export const MIN_QUERY = 2
const MAX_HITS = 1000
const idle: SearchState = { query: '', hits: [], searching: false, done: 0, blank: 0, more: false }

/** Searches the open book page by page, showing matches as they are found */
export function useSearch(typed: string, pdf: PDFDocumentProxy | null, book: EpubBook | null): SearchState {
  const [state, setState] = useState<SearchState>(idle)
  const cache = useRef(new Map<number, Flat>()) // each page's text is read once

  useEffect(() => {
    const query = normaliseQuery(typed)
    const count = pdf?.numPages ?? book?.chapters.length ?? 0
    if (query.length < MIN_QUERY || !count) return setState(idle)
    let cancelled = false
    setState({ ...idle, query, searching: true })

    const read = async (page: number): Promise<Flat> => {
      let flat = cache.current.get(page)
      if (!flat) {
        flat = pdf
          ? flattenItems((await (await pdf.getPage(page)).getTextContent()).items)
          : flatten(new DOMParser().parseFromString(book!.render(page - 1), 'text/html').body)
        cache.current.set(page, flat)
      }
      return flat
    }

    const run = async (): Promise<void> => {
      const hits: Hit[] = []
      let blank = 0
      let shown = performance.now()
      for (let page = 1; page <= count; page++) {
        const flat = await read(page)
        if (cancelled) return
        if (!flat.text) blank++
        for (const [ordinal, i] of findIn(flat, query).entries()) {
          if (hits.length === MAX_HITS) return setState({ query, hits, searching: false, done: page, blank, more: true })
          const end = i + query.length
          hits.push({
            page,
            ordinal,
            before: (i > 40 ? '…' : '') + flat.text.slice(Math.max(0, i - 40), i),
            match: flat.text.slice(i, end),
            after: flat.text.slice(end, end + 60)
          })
        }
        if (performance.now() - shown > 80) {
          // let the window breathe
          setState({ query, hits: [...hits], searching: true, done: page, blank, more: false })
          await new Promise((r) => setTimeout(r))
          if (cancelled) return
          shown = performance.now()
        }
      }
      setState({ query, hits, searching: false, done: count, blank, more: false })
    }

    const start = setTimeout(() => void run().catch(() => setState(idle)), 250)
    return () => {
      cancelled = true
      clearTimeout(start)
    }
  }, [typed, pdf, book])

  return state
}
