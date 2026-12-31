import { useState } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import type { Editor, JSONContent } from '@tiptap/core'
import { extensions, indent } from './editor'
import ColorChoices from './ColorChoices'
import { TEXT_COLORS, isHex } from '@shared/colors'
import type { NoteNode } from '@shared/types'

interface Props {
  content: NoteNode
  onChange: (content: NoteNode) => void
}

interface Tool {
  label: string
  title: string
  className?: string
  active?: (e: Editor) => boolean
  run: (e: Editor) => void
}

const TOOLS: Tool[] = [
  { label: 'H', title: 'Heading', active: (e) => e.isActive('heading'), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { label: 'B', title: 'Bold (Ctrl+B)', className: 'b', active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { label: 'I', title: 'Italic (Ctrl+I)', className: 'i', active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { label: 'U', title: 'Underline (Ctrl+U)', className: 'u', active: (e) => e.isActive('underline'), run: (e) => e.chain().focus().toggleUnderline().run() },
  { label: '•', title: 'Bullet list', active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: '1.', title: 'Numbered list', active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: '☑', title: 'Check list', active: (e) => e.isActive('taskList'), run: (e) => e.chain().focus().toggleTaskList().run() },
  { label: '⇤', title: 'Indent less (Shift+Tab)', run: (e) => indent(e, -1) },
  { label: '⇥', title: 'Indent more (Tab)', run: (e) => indent(e, 1) }
]

export default function NoteEditor({ content, onChange }: Props): React.JSX.Element | null {
  const editor = useEditor({
    extensions,
    content: content as JSONContent,
    autofocus: 'end',
    editorProps: { attributes: { class: 'note-body', 'aria-label': 'Note text', spellcheck: 'true' } },
    onUpdate: ({ editor: e }) => onChange(e.getJSON() as NoteNode)
  })
  // re-draw the buttons as the cursor moves between kinds of text
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => TOOLS.map((t) => (e && t.active ? t.active(e) : false))
  })
  const [picking, setPicking] = useState(false)
  const current = useEditorState({
    editor,
    selector: ({ editor: e }) => (e?.getAttributes('textColor').color as string | undefined) ?? ''
  })
  if (!editor) return null

  // built-in colours are picked by name, but stored in the note as their value
  const named = Object.entries(TEXT_COLORS).find(([, value]) => value === current)?.[0]
  const colour = (choice: string): void => {
    const value = TEXT_COLORS[choice] ?? choice
    if (isHex(value)) editor.chain().focus().setMark('textColor', { color: value }).run()
  }

  return (
    <div className="note-editor">
      <div className="note-tools" role="toolbar" aria-label="Text formatting">
        {TOOLS.map((t, i) => (
          <button
            key={t.title}
            className={`${t.className ?? ''}${on?.[i] ? ' on' : ''}`}
            title={t.title}
            aria-label={t.title}
            aria-pressed={t.active ? !!on?.[i] : undefined}
            onMouseDown={(e) => e.preventDefault()} // keep the cursor where it is
            onClick={() => t.run(editor)}
          >
            {t.label}
          </button>
        ))}
        <button
          className={picking ? 'on' : ''}
          title="Text colour"
          aria-label="Text colour"
          aria-expanded={picking}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setPicking(!picking)}
        >
          <span className="text-colour-a" style={{ borderBottomColor: current || 'currentColor' }}>
            A
          </span>
        </button>
      </div>
      {picking && (
        <div className="mark-row text-colours" role="group" aria-label="Text colours">
          <button
            className="preset"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().unsetMark('textColor').run()}
          >
            Default
          </button>
          <ColorChoices builtIn={TEXT_COLORS} value={named ?? current} presetsKey="textPresets" onPick={colour} />
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  )
}
