import { useEffect, useRef, useState } from 'react'
import { TextLayer } from 'pdfjs-dist'
import { isRenderCancelled } from './pdf'
import PageLayer from './PageLayer'
import type { MarkProps, PageSurface } from './PageLayer'
import type { PDFDocumentProxy } from './pdf'

export type Zoom = number | 'fit'

interface Common {
  page: number
  zoom: Zoom
  viewerWidth: number
  onError: (message: string) => void
  marking: MarkProps
  /** Called once the page is drawn */
  onReady?: (width: number, height: number) => void
}

export const fitScale = (viewerWidth: number, pageWidth: number): number => Math.max(0.05, (viewerWidth - 40) / pageWidth)

export function PdfPage({ pdf, page, zoom, viewerWidth, onError, marking, onReady }: Common & { pdf: PDFDocumentProxy }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const [surface, setSurface] = useState<(PageSurface & { page: number }) | null>(null)
  const ready = useRef(onReady)
  ready.current = onReady

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null
    let cancelled = false
    let layer: TextLayer | null = null
    setSurface(null)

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

        const container = textRef.current
        if (cancelled || !container) return
        container.replaceChildren()
        container.style.setProperty('--total-scale-factor', String(viewport.scale))
        layer = new TextLayer({ textContentSource: await pg.getTextContent(), container, viewport })
        await layer.render()
        if (cancelled) return
        setSurface({
          page,
          width: Math.floor(viewport.width),
          height: Math.floor(viewport.height),
          textRoot: (container.textContent ?? '').trim() ? container : null
        })
        ready.current?.(viewport.width, viewport.height)
      } catch (e) {
        if (!isRenderCancelled(e)) onError(e instanceof Error ? e.message : String(e))
      }
    })()

    return () => {
      cancelled = true
      task?.cancel()
      layer?.cancel()
    }
  }, [pdf, page, zoom, viewerWidth, onError])

  return (
    <div className="page-wrap">
      <canvas ref={canvasRef} className="page-canvas" />
      <div ref={textRef} className="textLayer" />
      {surface?.page === page && <PageLayer key={page} {...surface} {...marking} />}
    </div>
  )
}

export function ImagePage({ docId, page, zoom, viewerWidth, onError, marking, onReady }: Common & { docId: number }): React.JSX.Element {
  const [image, setImage] = useState<{ url: string; width: number; height: number; page: number } | null>(null)

  const ready = useRef(onReady)
  ready.current = onReady
  useEffect(() => {
    if (image) ready.current?.(image.width, image.height)
  }, [image])

  useEffect(() => {
    let cancelled = false
    let url = ''
    window.reader
      .getDocumentData(docId, page)
      .then(async (bytes) => {
        const blob = new Blob([bytes.slice()], { type: 'image/jpeg' })
        const bitmap = await createImageBitmap(blob) // measures it, and fails early if the file is damaged
        const { width, height } = bitmap
        bitmap.close()
        if (cancelled) return
        url = URL.createObjectURL(blob)
        setImage({ url, width, height, page })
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
      <img
        className="page-canvas"
        src={image.url}
        style={{ width: Math.floor(image.width * scale), height: Math.floor(image.height * scale) }}
        alt={`Page ${page}`}
        draggable={false}
      />
      {image.page === page && (
        <PageLayer
          key={page}
          width={Math.floor(image.width * scale)}
          height={Math.floor(image.height * scale)}
          textRoot={null}
          {...marking}
        />
      )}
    </div>
  )
}
