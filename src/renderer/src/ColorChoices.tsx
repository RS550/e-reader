/** Swatches: the built-in colours, the ones you saved, a picker for any other, and saving or removing presets */
import { useEffect, useState } from 'react'
import { isHex } from '@shared/colors'

const MAX_PRESETS = 12
const CHANGED = 'presets-changed'

export function readPresets(key: string): string[] {
  try {
    const list = JSON.parse(window.localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter(isHex).slice(0, MAX_PRESETS) : []
  } catch {
    return []
  }
}

/** The saved list, kept in step between every place that shows it */
function usePresets(key: string): [string[], (list: string[]) => void] {
  const [list, setList] = useState(() => readPresets(key))
  useEffect(() => {
    const reread = (): void => setList(readPresets(key))
    window.addEventListener(CHANGED, reread)
    return () => window.removeEventListener(CHANGED, reread)
  }, [key])
  const save = (next: string[]): void => {
    setList(next)
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* a convenience; never worth failing over */
    }
    window.dispatchEvent(new Event(CHANGED))
  }
  return [list, save]
}

interface Props {
  builtIn: Record<string, string>
  /** A built-in name or a #rrggbb */
  value: string
  presetsKey: string
  onPick: (color: string) => void
}

export default function ColorChoices({ builtIn, value, presetsKey, onPick }: Props): React.JSX.Element {
  const [presets, setPresets] = usePresets(presetsKey)
  const custom = isHex(value) && !Object.values(builtIn).includes(value)
  const saved = presets.includes(value)

  const swatch = (key: string, color: string, label: string): React.JSX.Element => (
    <button
      key={key}
      className={`swatch${value === key ? ' on' : ''}`}
      style={{ background: color }}
      aria-label={label}
      aria-pressed={value === key}
      title={label}
      onMouseDown={(e) => e.preventDefault()} // keep any selected text selected
      onClick={() => onPick(key)}
    />
  )

  return (
    <>
      {Object.entries(builtIn).map(([name, color]) => swatch(name, color, `${name} colour`))}
      {presets.map((color) => swatch(color, color, `Saved colour ${color}`))}
      <input
        type="color"
        className={`color-pick${custom && !saved ? ' on' : ''}`}
        value={isHex(value) ? value : (builtIn[value] ?? '#000000')}
        onChange={(e) => onPick(e.target.value)}
        aria-label="Choose another colour"
        title="Choose another colour"
      />
      {custom && !saved && presets.length < MAX_PRESETS && (
        <button className="preset" onMouseDown={(e) => e.preventDefault()} onClick={() => setPresets([...presets, value])} title="Save this colour as a preset">
          Save
        </button>
      )}
      {saved && (
        <button className="preset" onMouseDown={(e) => e.preventDefault()} onClick={() => setPresets(presets.filter((c) => c !== value))} title="Remove this preset">
          Remove
        </button>
      )}
    </>
  )
}
