/** Colours are either a built-in highlighter name (as older marks are stored) or a #rrggbb value of your own */
export const HIGHLIGHTS: Record<string, string> = {
  yellow: '#ffd60a',
  green: '#4cd964',
  blue: '#5ac8fa',
  pink: '#ff6b9d'
}

/** Text colours for notes: readable on both light and dark backgrounds */
export const TEXT_COLORS: Record<string, string> = {
  red: '#d93025',
  orange: '#c65f00',
  green: '#188038',
  blue: '#1a73e8',
  purple: '#9334e6'
}

export const isHex = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)

/** The #rrggbb to paint a highlight with; anything unrecognised falls back to yellow */
export const highlightValue = (color: string): string =>
  HIGHLIGHTS[color] ?? (isHex(color) ? color.toLowerCase() : HIGHLIGHTS.yellow)
