/** PDF and JPG pages in the continuous column */
import { useEffect, useRef, useState } from 'react'
import { forwardRef } from 'react'
import Flow from './Flow'
import type { FlowHandle } from './Flow'
import type { Target } from './EpubView'
import type { MarkProps } from './PageLayer'
import { ImagePage, PdfPage, fitScale } from './PagedView'
import type { Zoom } from './PagedView'
import type { PDFDocumentProxy } from './pdf'

interface Props {
  pdf: PDFDocumentProxy | null
  docId: number
  count: number
  zoom: Zoom
  viewerWidth: number
  viewer: React.RefObject<HTMLDivElement | null>
  target: Target
  onError: (message: string) => void
  markingFor: (page: number) => MarkProps
  onPosition: (page: number, fraction: number) => void
}

/** Page sizes at 100%: all of a PDF's are read up front; pictures are measured as they are drawn */
function usePageSizes(pdf: PDFDocumentProxy | null): [Map<number, [number, number]>, number] {
  const sizes = useRef(new Map<number, [number, number]>())
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!pdf) return
    let cancelled = false
    void (async () => {
      for (let p = 1; p <= pdf.numPages && !cancelled; p++) {
        const { width, height } = (await pdf.getPage(p)).getViewport({ scale: 1 })
        sizes.current.set(p, [width, height])
        if (p === 1 || p % 50 === 0 || p === pdf.numPages) setVersion(p)
      }
    })().catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [pdf])
  return [sizes.current, version]
}

const FlowPages = forwardRef<FlowHandle, Props>(function FlowPages(props, ref) {
  const { pdf, docId, count, zoom, viewerWidth, viewer, target, onError, markingFor } = props
  const [sizes, version] = usePageSizes(pdf)

  function estimate(page: number): number {
    const [width, height] = sizes.get(page) ?? sizes.values().next().value ?? [800, 1100]
    return Math.floor(height * (zoom === 'fit' ? fitScale(viewerWidth, width) : zoom))
  }

  return (
    <Flow
      ref={ref}
      count={count}
      viewer={viewer}
      target={target}
      layoutKey={`${zoom}:${zoom === 'fit' ? viewerWidth : ''}:${version > 0}`}
      estimate={estimate}
      onPosition={(page, fraction) => props.onPosition(page, fraction)}
    >
      {(page, slot) => {
        const common = { page, zoom, viewerWidth, onError, marking: markingFor(page) }
        return pdf ? (
          <PdfPage pdf={pdf} {...common} onReady={() => slot.ready()} />
        ) : (
          <ImagePage
            docId={docId}
            {...common}
            onReady={(w, h) => {
              sizes.set(page, [w, h])
              slot.ready()
            }}
          />
        )
      }}
    </Flow>
  )
})

export default FlowPages
