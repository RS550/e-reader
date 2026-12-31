/**
 * Continuous scrolling: every page (or EPUB section) in one column, with only those near the window actually
 * drawn. It keeps track of where you are, and holds a jump in place while pages above are still sizing.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { Target } from './EpubView'
import { offsetOf, placeOf } from '@shared/place'

/** What a drawn page can tell us about itself */
export interface PageProbe {
  /** How far down the page a jump should land, or null to go by the fraction */
  locate(target: Target): number | null
  info(offset: number): { passed: string[]; block: number }
}

export interface PageSlot {
  /** The page has been drawn and has its real size */
  ready(probe?: PageProbe): void
  /** You scrolled or clicked, so stop holding the last jump in place */
  touched(): void
}

export interface FlowHandle {
  topBlock(): number
  scrollByScreen(direction: 1 | -1): void
  scrollBy(pixels: number): void
}

interface Props {
  count: number
  viewer: React.RefObject<HTMLDivElement | null>
  target: Target
  /** Changes when every page changes size: zoom, text size, width */
  layoutKey: string
  /** The height to hold open for a page that is not drawn */
  estimate: (page: number) => number
  onPosition: (page: number, fraction: number, passed: string[]) => void
  children: (page: number, slot: PageSlot) => React.ReactNode
}

const HOLD_MS = 1500
/** A tick marking a "jump" that only restores your place after a change of size */
const RESIZED = -1

const Flow = forwardRef<FlowHandle, Props>(function Flow(props, ref) {
  const { count, viewer, target, layoutKey } = props
  const latest = useRef(props)
  latest.current = props
  const items = useRef<(HTMLDivElement | null)[]>([])
  const [near, setNear] = useState<Set<number>>(() => new Set([target.page]))
  const [ready, setReady] = useState<Set<number>>(() => new Set())
  const heights = useRef(new Map<number, number>())
  const probes = useRef(new Map<number, PageProbe>())
  const pending = useRef<Target | null>(null)
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** `ratio` is the share of the page above the window, which survives a change of page size */
  const where = useRef({ page: target.page, ratio: 0 })

  /** How far down the scrolling area a page starts */
  const topOf = useCallback(
    (el: HTMLElement): number => {
      const v = viewer.current!
      return el.getBoundingClientRect().top - v.getBoundingClientRect().top + v.scrollTop
    },
    [viewer]
  )

  /** Where you are: the page at the top of the window, and how far through it */
  const report = useCallback(() => {
    const v = viewer.current
    if (!v || pending.current || !items.current[count - 1]) return // not there yet, or being taken down
    const top = v.scrollTop
    let low = 0
    let high = count - 1
    while (low < high) {
      const mid = (low + high) >> 1
      const el = items.current[mid]!
      if (topOf(el) + el.offsetHeight > top + 40) high = mid
      else low = mid + 1
    }
    if (top > 0 && top + v.clientHeight >= v.scrollHeight - 2) low = count - 1
    const el = items.current[low]
    if (!el) return
    const offset = Math.max(0, top - topOf(el))
    const fraction = placeOf(offset, el.offsetHeight, v.clientHeight)
    where.current = { page: low + 1, ratio: offset / el.offsetHeight }
    latest.current.onPosition(low + 1, fraction, probes.current.get(low + 1)?.info(offset).passed ?? [])
  }, [count, viewer, topOf])

  const release = useCallback(() => {
    if (expiry.current) clearTimeout(expiry.current)
    pending.current = null
  }, [])

  const apply = useCallback(() => {
    const t = pending.current
    const v = viewer.current
    const el = t && items.current[t.page - 1]
    if (!t || !v || !el) return
    const offset =
      t.tick === RESIZED
        ? t.fraction * el.offsetHeight
        : (probes.current.get(t.page)?.locate(t) ?? offsetOf(t.fraction, el.offsetHeight, v.clientHeight))
    v.scrollTop = topOf(el) + offset
  }, [viewer, topOf])

  const hold = useCallback(
    (t: Target) => {
      release()
      pending.current = t
      setNear((now) => new Set(now).add(t.page))
      apply()
      expiry.current = setTimeout(() => {
        pending.current = null
        report()
      }, HOLD_MS)
    },
    [apply, release, report]
  )

  useLayoutEffect(() => {
    where.current = { page: target.page, ratio: 0 }
    hold(target)
  }, [target.tick]) // eslint-disable-line react-hooks/exhaustive-deps

  // pages change size: stay with what you were reading
  const firstLayout = useRef(true)
  useLayoutEffect(() => {
    if (firstLayout.current) {
      firstLayout.current = false
      return
    }
    heights.current.clear()
    const { page, ratio } = where.current
    hold(pending.current ?? { page, fraction: ratio, anchor: '', tick: RESIZED })
  }, [layoutKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => release, [release])

  // draw what is within a screen and a half of the window
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) =>
        setNear((now) => {
          const next = new Set(now)
          for (const e of entries) {
            const page = Number((e.target as HTMLElement).dataset.page)
            if (e.isIntersecting) next.add(page)
            else next.delete(page)
          }
          return next
        }),
      { root: viewer.current, rootMargin: '150% 0px' }
    )
    items.current.slice(0, count).forEach((el) => el && seen.observe(el))
    return () => seen.disconnect()
  }, [count, viewer])

  // a page that goes is drawn afresh next time
  useEffect(() => {
    setReady((now) => {
      const kept = [...now].filter((p) => near.has(p))
      return kept.length === now.size ? now : new Set(kept)
    })
    for (const page of [...probes.current.keys()]) if (!near.has(page)) probes.current.delete(page)
  }, [near])

  const drawn = useRef({ near, ready })
  drawn.current = { near, ready }
  useEffect(() => {
    const sizes = new ResizeObserver((entries) => {
      for (const e of entries) {
        const page = Number((e.target as HTMLElement).dataset.page)
        if (drawn.current.ready.has(page)) heights.current.set(page, (e.target as HTMLElement).offsetHeight)
      }
      if (pending.current) apply()
      else report()
    })
    items.current.slice(0, count).forEach((el) => el && sizes.observe(el))
    return () => sizes.disconnect()
  }, [count, apply, report])

  useEffect(() => {
    const v = viewer.current
    if (!v) return
    const inputs = ['wheel', 'pointerdown', 'touchstart'] as const
    inputs.forEach((n) => v.addEventListener(n, release, { passive: true }))
    v.addEventListener('scroll', report, { passive: true })
    return () => {
      inputs.forEach((n) => v.removeEventListener(n, release))
      v.removeEventListener('scroll', report)
    }
  }, [viewer, release, report])

  useImperativeHandle(ref, () => ({
    topBlock() {
      const v = viewer.current
      const el = items.current[where.current.page - 1]
      const offset = v && el ? v.scrollTop - topOf(el) : 0
      if (offset <= 2) return -1
      return probes.current.get(where.current.page)?.info(offset).block ?? -1
    },
    scrollByScreen(direction) {
      release()
      viewer.current?.scrollBy({ top: direction * (viewer.current.clientHeight - 40) })
    },
    scrollBy(pixels) {
      release()
      viewer.current?.scrollBy({ top: pixels })
    }
  }))

  return (
    <div className="flow">
      {Array.from({ length: count }, (_v, i) => {
        const page = i + 1
        const shown = near.has(page)
        const slot: PageSlot = {
          ready(probe) {
            if (probe) probes.current.set(page, probe)
            setReady((now) => (now.has(page) ? now : new Set(now).add(page)))
            if (pending.current) requestAnimationFrame(apply)
            else requestAnimationFrame(report)
          },
          touched: release
        }
        return (
          <div
            key={page}
            ref={(el) => {
              items.current[i] = el
            }}
            data-page={page}
            className="flow-page"
            style={{ minHeight: shown && ready.has(page) ? undefined : (heights.current.get(page) ?? props.estimate(page)) }}
          >
            {shown && props.children(page, slot)}
          </div>
        )
      })}
    </div>
  )
})

export default Flow
