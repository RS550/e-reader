# E-Reader

A personal, fully offline desktop e-reader for **PDF, EPUB and JPG**. Electron + React + TypeScript + SQLite.
No server, no network: the app blocks every non-local request.

## Features
- Library of books. Each one remembers where you were.
- Table of contents: read from the PDF or EPUB, or typed/pasted in by you. Collapsible and searchable.
- Notes linked to the page you wrote them on, grouped by chapter and searchable, with headings, bold, italic,
  underline, bullet, numbered and check lists, and indents. Export to Word or plain text (File menu).
- Continuous scrolling through every format; View > Continuous Scrolling switches to one page at a time.
- Books folder: choose a folder and new PDFs, EPUBs and JPGs in it appear in the library. A subfolder of JPGs
  becomes one book. The app never changes or deletes files there.
- Back up and restore (File menu or the library screen): everything, or only notes and marks. Restoring adds to
  what you have and removes nothing.
- Review sheet (Ctrl+E): your notes, gathered by chapter, for one chapter or the whole book; can be exported.
- File > Export Book: a copy as PDF or JPG pictures (EPUB: PDF), with or without highlights, drawings and cover boxes.
- Edit > Add or Arrange Pages (PDF and picture books): add JPGs or PDFs, move and remove pages; notes and marks follow.
- Find in book (Ctrl+F): every match listed with its page; scanned pages and photos have no text to search.
- Bookmarks (Ctrl+D) and per-chapter progress (to read, read, reviewed), shown with the table of contents.
- View > Tidy Layout breaks up EPUB text that arrived as one solid block (common in scanned books). It only
  changes how the page is shown, and is remembered per book. It cannot restore code indentation.
- Highlighter colours of your own, with saved presets, and coloured text in notes.
- Highlighter, eraser and cover boxes for studying. Text is highlighted where it can be selected; PDF and JPG
  pages also have freehand, line, rectangle and ellipse tools. EPUB covers attach to text. Click a cover to peek.
- Select several JPGs together to make one book (ordered by file name: 2 comes before 10).
- Page zoom for PDF and JPG, text size for EPUB, light and dark mode.
- Page-number offset (Settings menu) for books whose printed numbers don't match the file's.

## Keys
Arrows / Page Up / Page Down turn pages (Space too in EPUB). Ctrl+O add books, Ctrl+L library,
Ctrl+B side panel (bold while writing a note), Ctrl+F find in book, Ctrl+Shift+F search contents. In a note: Tab / Shift+Tab indent,
Ctrl+B / I / U format.

## Run it on Windows
1. Install Node.js LTS (https://nodejs.org).
2. In this folder:
   ```
   npm install
   npm run dev
   ```
## Install it
1. Close E-Reader, then in this folder: `npm run dist:win`.
2. Run `release\E-Reader-Setup-<version>.exe`. It adds desktop and Start menu shortcuts.

The installer is not code-signed, so Windows SmartScreen may warn: choose **More info**, then **Run anyway**.

The installed app uses the same library as `npm run dev`, so books and notes carry over.

### Double-click to open
Right-click a PDF, EPUB or JPG, choose **Open with** > **E-Reader**. To make it the default, use
**Choose another app** and **Always**. Opening a file adds a copy to the library; changes to marks and notes
are kept there, and the file you clicked is left alone.

To update, pull the new code and run both steps again. The library is kept.

## Where data lives
`%APPDATA%\e-reader` (Windows): `library.db` (contents, notes, reading positions) and `library\` (copies of
your books). Back up the folder. Uninstalling does not delete it.

## Layout
- `src/main`     main process: SQLite (`db/`), importing files, offline lockdown
- `src/preload`  the narrow bridge exposed to React as `window.reader`
- `src/renderer` React UI (`epub.ts` + `EpubView.tsx` for EPUB, `PagedView.tsx` for PDF and images)
- `src/shared`   types shared by all three

## Limits
- DRM-protected EPUBs and password-protected PDFs can't be opened.
- EPUB scripts, audio and video are removed; web links are shown as plain text.
- Scanned PDF pages and JPGs have no selectable text.

## Spell check
English dictionaries (US/UK/CA/AU) are bundled, so spell check in notes works offline.
