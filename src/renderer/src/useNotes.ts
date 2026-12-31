import { useCallback, useEffect, useRef, useState } from 'react'
import { emptyContent, isEmptyContent } from '@shared/notes'
import type { Note, NoteNode, NotePlace } from '@shared/types'

export type NotesSaveState = 'idle' | 'saving' | 'saved' | 'error'

/**
 * A book's notes: held here (not in the panel) so they survive switching tabs or hiding the side panel,
 * and saved automatically shortly after you stop typing.
 */
export function useNotes(docId: number) {
  const [notes, setNotes] = useState<Note[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [state, setState] = useState<NotesSaveState>('idle')
  const pending = useRef(new Map<number, NoteNode>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef({ notes, activeId })
  latest.current = { notes, activeId }

  useEffect(() => {
    void window.reader.listNotes(docId).then(setNotes)
  }, [docId])

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (pending.current.size === 0) return
    const batch = [...pending.current]
    pending.current.clear()
    setState('saving')
    // started together, so they are all on their way even if the window is closing
    const results = await Promise.allSettled(batch.map(([id, content]) => window.reader.updateNote(id, content)))
    results.forEach((r, i) => {
      const [id, content] = batch[i]
      if (r.status === 'rejected' && !pending.current.has(id)) pending.current.set(id, content) // try again later
    })
    if (results.some((r) => r.status === 'rejected')) setState('error')
    else if (pending.current.size === 0) setState('saved')
  }, [])

  const change = useCallback(
    (id: number, content: NoteNode) => {
      pending.current.set(id, content)
      setNotes((list) => list.map((n) => (n.id === id ? { ...n, content } : n)))
      setState('saving')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), 500)
    },
    [flush]
  )

  const remove = useCallback(async (id: number) => {
    pending.current.delete(id)
    setNotes((list) => list.filter((n) => n.id !== id))
    setActiveId((now) => (now === id ? null : now))
    await window.reader.deleteNote(id)
  }, [])

  /** Opens a note for editing. The one being left is saved, or dropped if nothing was written in it. */
  const activate = useCallback(
    (id: number | null) => {
      const { notes: list, activeId: previous } = latest.current
      if (previous !== null && previous !== id) {
        const left = list.find((n) => n.id === previous)
        if (left && isEmptyContent(left.content)) void remove(previous)
        else void flush()
      }
      setActiveId(id)
    },
    [flush, remove]
  )

  const add = useCallback(
    async (place: NotePlace) => {
      const note = await window.reader.addNote(docId, { ...place, content: emptyContent() })
      activate(note.id)
      setNotes((list) => [...list, note])
    },
    [docId, activate]
  )

  // save whatever is pending when the screen or the window goes away, and don't keep blank notes
  useEffect(() => {
    const leave = (): void => {
      void flush()
      const { notes: list, activeId: id } = latest.current
      const open = list.find((n) => n.id === id)
      if (open && isEmptyContent(open.content)) void window.reader.deleteNote(open.id).catch(() => undefined)
    }
    window.addEventListener('beforeunload', leave)
    return () => {
      window.removeEventListener('beforeunload', leave)
      leave()
    }
  }, [flush])

  return { notes, activeId, state, add, change, remove, activate, flush }
}

export type NotesStore = ReturnType<typeof useNotes>
