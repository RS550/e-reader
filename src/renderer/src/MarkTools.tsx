import { COLORS } from './marks'
import type { Tool } from './marks'

interface Props {
  /** EPUB text re-wraps, so it has no drawing tools */
  canDraw: boolean
  tool: Tool
  color: string
  coversHidden: boolean
  canUndo: boolean
  canRedo: boolean
  onTool: (tool: Tool) => void
  onColor: (color: string) => void
  onToggleCovers: () => void
  onUndo: () => void
  onRedo: () => void
}

const icon = (path: React.ReactNode): React.JSX.Element => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
)

export default function MarkTools(p: Props): React.JSX.Element {
  const button = (tool: Tool, label: string, hint: string, content: React.ReactNode): React.JSX.Element => (
    <button
      className={p.tool === tool ? 'on' : ''}
      aria-pressed={p.tool === tool}
      aria-label={label}
      title={`${label}: ${hint}`}
      onClick={() => p.onTool(p.tool === tool ? 'none' : tool)}
    >
      {content}
    </button>
  )

  return (
    <div className="mark-tools" role="toolbar" aria-label="Marking tools">
      <div className="mark-row">
        {button('highlight', 'Highlighter', p.canDraw ? 'drag over text, or draw where there is none' : 'drag over text', icon(<path d="M9 11l-4 4v4h4l4-4m-4-4l7-7 4 4-7 7m-4-4l4 4M13 21h8" />))}
        {p.canDraw && button('pen', 'Freehand', 'draw a highlight anywhere', icon(<path d="M3 17c3-8 6-8 7-3s4 4 5-1 3-6 6-5" />))}
        {p.canDraw && button('line', 'Line', 'drag to draw a straight line', icon(<path d="M5 19L19 5" />))}
        {p.canDraw && button('rect', 'Rectangle', 'drag from corner to corner', icon(<rect x="4" y="6" width="16" height="12" rx="1" />))}
        {p.canDraw && button('ellipse', 'Ellipse', 'drag from corner to corner', icon(<ellipse cx="12" cy="12" rx="9" ry="7" />))}
        {button('erase', 'Eraser', 'rub out any part of a mark', icon(<path d="M16 4l5 5-10 10H7l-4-4L13 5a2 2 0 013-1zM8 10l6 6M11 19h10" />))}
        {button('cover', 'Cover', p.canDraw ? 'drag a box to hide part of the page' : 'drag over text to hide it', icon(<path d="M4 7h16v10H4z" fill="currentColor" />))}
      </div>
      <div className="mark-row">
        {Object.entries(COLORS).map(([name, value]) => (
          <button
            key={name}
            className={`swatch${p.color === name ? ' on' : ''}`}
            style={{ background: value }}
            aria-label={`${name} colour`}
            aria-pressed={p.color === name}
            title={name}
            onClick={() => p.onColor(name)}
          />
        ))}
        <span className="spacer" />
        <button onClick={p.onUndo} disabled={!p.canUndo} aria-label="Undo mark" title="Undo (Ctrl+Z)">
          {icon(<path d="M9 7L4 12l5 5M4 12h10a6 6 0 016 6" />)}
        </button>
        <button onClick={p.onRedo} disabled={!p.canRedo} aria-label="Redo mark" title="Redo (Ctrl+Y)">
          {icon(<path d="M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6" />)}
        </button>
        <button
          className={p.coversHidden ? 'on' : ''}
          onClick={p.onToggleCovers}
          aria-pressed={p.coversHidden}
          title={p.coversHidden ? 'Covers are off. Click to put them back.' : 'Covers are on. Click to show everything.'}
        >
          {p.coversHidden ? 'Show covers' : 'Hide covers'}
        </button>
      </div>
    </div>
  )
}
