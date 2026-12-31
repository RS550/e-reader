import { useEffect, useRef, useState } from 'react'
import { isRenderCancelled } from './pdf'
import type { PDFDocumentProxy } from './pdf'

export type Zoom = number | 'fit'

interface Common {
  page: number
  zoom: Zoom
  viewerWidth: number
  onError: (message: string) => void
}

const fitScale = (viewerWidth: number, pageWidth: number): number => Math.max(0.05, (viewerWidth - 40) / pageWidth)

export function PdfPage({ pdf, page, zoom, viewerWidth, onError }: Common & { pdf: PDFDocumentProxy }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null
    let cancelled = false

    void (async () => {
      try {
        const pg = await pdf.getPage(Math.min(Math.max(page, 1), pdf.numPages))
        if (cancelled) return
        const base = pg.getViewport({ scale: 1 })
        const viewport = pg.getViewport({ scale: zoom === 'fit' ? fitScale(viewerWidth, base.width) : zoom })
        const ratio = window.devicePixelRatio || 1
        canvas.width = Math.floor(viewport.width * ratio)
        canvas.height = Math.floor(viewport.height * ratio)
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`
        task = pg.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] })
        await task.promise
      } catch (e) {
        if (!isRenderCancelled(e)) onError(e instanceof Error ? e.message : String(e))
      }
    })()

    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, page, zoom, viewerWidth, onError])

  return (
    <div className="page-wrap">
      <canvas ref={canvasRef} className="page-canvas" />
    </div>
  )
}

export function ImagePage({ docId, page, zoom, viewerWidth, onError }: Common & { docId: number }): React.JSX.Element {
  const [image, setImage] = useState<{ url: string; width: number } | null>(null)

  useEffect(() => {
    let cancelled = false
    let url = ''
    window.reader
      .getDocumentData(docId, page)
      .then(async (bytes) => {
        const blob = new Blob([bytes.slice()], { type: 'image/jpeg' })
        const bitmap = await createImageBitmap(blob) // measures it, and fails early if the file is damaged
        const width = bitmap.width
        bitmap.close()
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setImage({ url, width })
      })
      .catch((e: unknown) => {
        if (!cancelled) onError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [docId, page, onError])

  if (!image) return <p className="muted pad">Opening…</p>
  const scale = zoom === 'fit' ? fitScale(viewerWidth, image.width) : zoom
  return (
    <div className="page-wrap">
      <img className="page-canvas" src={image.url} style={{ width: Math.floor(image.width * scale) }} alt={`Page ${page}`} />
    </div>
  )
}
