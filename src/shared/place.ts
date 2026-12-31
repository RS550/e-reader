/**
 * A spot inside a page or section, saved as one number. Up to 1 it is how far through the scrolling the top of
 * the window was. A section shorter than the window, or its last screenful, cannot be said that way, so continuous
 * scrolling saves 1 + the share of the whole height that was above the window.
 */
export const MAX_PLACE = 2

export function placeOf(offset: number, height: number, view: number): number {
  if (offset <= 2 || height <= 0) return 0
  return offset <= height - view ? offset / (height - view) : 1 + Math.min(1, offset / height)
}

/** The number to show a reader, 0 to 100 */
export const percentOf = (place: number): number => Math.round((place <= 1 ? place : place - 1) * 100)

export function offsetOf(place: number, height: number, view: number): number {
  return place <= 1 ? place * Math.max(0, height - view) : (place - 1) * height
}
