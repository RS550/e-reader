/** How a note is structured and which keys format it. The editor and the read-only previews share this. */
import { Extension, Mark, generateHTML } from '@tiptap/core'
import type { Editor, Extensions, JSONContent } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import StarterKit from '@tiptap/starter-kit'
import { isHex } from '@shared/colors'
import { BLOCK_TYPES, MAX_INDENT } from '@shared/notes'
import type { NoteNode } from '@shared/types'

/** The list item type the cursor is in, if any */
const listItem = (editor: Editor): 'taskItem' | 'listItem' | null =>
  editor.isActive('taskItem') ? 'taskItem' : editor.isActive('listItem') ? 'listItem' : null

/** Indents a list item one level, or an ordinary line by one step */
export function indent(editor: Editor, direction: 1 | -1): void {
  const item = listItem(editor)
  if (item) {
    const chain = editor.chain().focus()
    if (direction > 0) chain.sinkListItem(item).run()
    else chain.liftListItem(item).run()
    return
  }
  const type = editor.isActive('heading') ? 'heading' : 'paragraph'
  const now = Number(editor.getAttributes(type).indent ?? 0)
  const next = Math.min(MAX_INDENT, Math.max(0, now + direction))
  editor.chain().focus().updateAttributes(type, { indent: next }).run()
}

const Indent = Extension.create({
  name: 'indent',
  priority: 50, // lists get Tab first
  addGlobalAttributes() {
    return [
      {
        types: BLOCK_TYPES,
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el) => Math.min(MAX_INDENT, Number(el.getAttribute('data-indent')) || 0),
            renderHTML: (attrs) => (attrs.indent ? { 'data-indent': String(attrs.indent) } : {})
          }
        }
      }
    ]
  },
  addKeyboardShortcuts() {
    const key = (direction: 1 | -1) => () => {
      // in a list, Tab has already been tried by the list itself; never let it leave the note
      if (!listItem(this.editor)) indent(this.editor, direction)
      return true
    }
    return { Tab: key(1), 'Shift-Tab': key(-1) }
  }
})

/** Coloured text. Only plain #rrggbb values are ever written into the page. */
const TextColor = Mark.create({
  name: 'textColor',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-color'),
        renderHTML: (attrs) =>
          isHex(attrs.color) ? { 'data-color': attrs.color, style: `color: ${attrs.color}` } : {}
      }
    }
  },
  parseHTML: () => [{ tag: 'span[data-color]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0]
})

export const extensions: Extensions = [
  TextColor,
  StarterKit.configure({ heading: { levels: [1, 2] }, link: false, trailingNode: false }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Indent
]

export const toHtml = (content: NoteNode): string => generateHTML(content as JSONContent, extensions)

/** A copy of the note with its `n`th checkbox (in reading order) flipped */
export function toggleTask(content: NoteNode, n: number): NoteNode {
  let seen = 0
  const walk = (node: NoteNode): NoteNode => {
    let next = node
    if (node.type === 'taskItem' && seen++ === n) {
      next = { ...node, attrs: { ...node.attrs, checked: node.attrs?.checked !== true } }
    }
    return next.content ? { ...next, content: next.content.map(walk) } : next
  }
  return walk(content)
}
