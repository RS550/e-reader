import { useCallback, useEffect, useRef, useState } from 'react'
import type { PageMarks } from '@shared/types'
import { emptyMarks, sameMarks } from './marks'

interface History {
  undo: PageMarks[]
  redo: PageMarks[]
}

/** A book's highlights, drawings and covers. Each finished gesture is saved at once and can be undone. */
export function useMarks(docId: number, onError: (message: string) => void) {
  const [pages, setPages] = useState<Map<number, PageMarks>>(new Map())
  const latest = useRef(pages)
  const history = useRef(new Map<number, History>())
  /** The pages changed, oldest first, so undo can follow you across a scrolling book */
  const order = useRef<{ undo: number[]; redo: number[] }>({ undo: [], redo: [] })

  useEffect(() => {
    void window.reader.listMarks(docId).then((list) => {
      latest.current = new Map(list.map((l) => [l.page, l.marks]))
      setPages(latest.current)
    })
  }, [docId])

  const get = useCallback((page: number): PageMarks => latest.current.get(page) ?? emptyMarks, [])

  /** Shows a change without saving it: used while the eraser is still moving */
  const preview = useCallback((page: number, marks: PageMarks) => {
    latest.current = new Map(latest.current).set(page, marks)
    setPages(latest.current)
  }, [])

  const save = useCallback(
    (page: number, marks: PageMarks) => {
      preview(page, marks)
      window.reader.saveMarks(docId, page, marks).catch(() => onError('Could not save your marks on this page.'))
    },
    [docId, preview, onError]
  )

  const historyOf = (page: number): History => {
    let h = history.current.get(page)
    if (!h) history.current.set(page, (h = { undo: [], redo: [] }))
    return h
  }

  /** `before` is how the page looked when the gesture began */
  const commit = useCallback(
    (page: number, before: PageMarks, after: PageMarks) => {
      if (sameMarks(before, after)) return
      const h = historyOf(page)
      h.undo = [...h.undo.slice(-99), before]
      h.redo = []
      order.current.undo.push(page)
      order.current.redo = order.current.redo.filter((p) => p !== page)
      save(page, after)
    },
    [save]
  )

  const step = useCallback(
    (page: number, from: keyof History) => {
      const h = historyOf(page)
      const next = h[from].pop()
      if (!next) return
      const to = from === 'undo' ? 'redo' : 'undo'
      h[to].push(get(page))
      const at = order.current[from].lastIndexOf(page)
      if (at >= 0) order.current[from].splice(at, 1)
      order.current[to].push(page)
      save(page, next)
    },
    [get, save]
  )

  return {
    get,
    preview,
    commit,
    undo: (page: number) => step(page, 'undo'),
    redo: (page: number) => step(page, 'redo'),
    /** The page changed most recently, or undone most recently */
    lastChanged: () => order.current.undo.at(-1),
    lastUndone: () => order.current.redo.at(-1),
    canUndo: (page: number) => (history.current.get(page)?.undo.length ?? 0) > 0,
    canRedo: (page: number) => (history.current.get(page)?.redo.length ?? 0) > 0,
    /** Changes whenever any mark does */
    version: pages
  }
}
