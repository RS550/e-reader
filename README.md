# E-Reader

A personal, fully offline desktop e-reader for **PDF, EPUB and JPG**. Electron + React + TypeScript + SQLite.
No server, no network: the app blocks every non-local request.

## Features
- Library of books. Each one remembers where you were.
- Table of contents: read from the PDF or EPUB, or typed/pasted in by you. Collapsible and searchable.
- Notes linked to the page you wrote them on, grouped by chapter and searchable, with headings, bold, italic,
  underline, bullet, numbered and check lists, and indents. Export to Word or plain text.
- Select several JPGs together to make one book (ordered by file name: 2 comes before 10).
- Page zoom for PDF and JPG, text size for EPUB, light and dark mode.
- Page-number offset (Settings menu) for books whose printed numbers don't match the file's.

## Keys
Arrows / Page Up / Page Down turn pages (Space too in EPUB). Ctrl+O add books, Ctrl+L library,
Ctrl+B side panel (bold while writing a note), Ctrl+F search contents. In a note: Tab / Shift+Tab indent,
Ctrl+B / I / U format.

## Run it on Windows
1. Install Node.js LTS (https://nodejs.org).
2. In this folder:
   ```
   npm install
   npm run dev
   ```
3. Build an installer: `npm run dist:win`. It appears in `release/` as `E-Reader-Setup-<version>.exe`.

The installer is not code-signed, so Windows SmartScreen will warn the first time: choose **More info**, then
**Run anyway**.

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
- Text can be selected in EPUBs but not in PDFs.
- No highlighting or full-text search (search covers the table of contents).

## Spell check
English dictionaries (US/UK/CA/AU) are bundled, so spell check in notes works offline.
