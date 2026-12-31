import type { DatabaseSync } from 'node:sqlite'
import { fromPlainText } from '../../shared/notes'

/**
 * Schema migrations, tracked with SQLite's built-in PRAGMA user_version.
 * Append new entries to the end; never edit one that has shipped. An entry is SQL, or code when data has to be reshaped.
 * Index + 1 is the schema version after that migration runs.
 */
export type Migration = string | ((db: DatabaseSync) => void)

export const MIGRATIONS: Migration[] = [
  // v1: the library and each book's contents
  `
  CREATE TABLE documents (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    title         TEXT    NOT NULL,
    format        TEXT    NOT NULL CHECK (format IN ('pdf', 'epub', 'images')),
    file_name     TEXT    NOT NULL,
    checksum      TEXT    NOT NULL UNIQUE,
    page_count    INTEGER NOT NULL DEFAULT 0,
    page_offset   INTEGER NOT NULL DEFAULT 0,
    last_page     INTEGER NOT NULL DEFAULT 1,
    last_fraction REAL    NOT NULL DEFAULT 0,
    notes         TEXT    NOT NULL DEFAULT '',
    toc_imported  INTEGER NOT NULL DEFAULT 0,
    toc_from_book INTEGER NOT NULL DEFAULT 0,
    imported_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE sections (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id  INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    title        TEXT    NOT NULL,
    group_name   TEXT    NOT NULL DEFAULT '',
    printed_page INTEGER NOT NULL,
    anchor       TEXT    NOT NULL DEFAULT '',
    sort_order   INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_sections_doc ON sections (document_id, sort_order);
  `,

  // v2: many page-linked notes per book. The old single note becomes the first one.
  (db) => {
    db.exec(`
      CREATE TABLE notes (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
        page        INTEGER,
        fraction    REAL    NOT NULL DEFAULT 0,
        block       INTEGER NOT NULL DEFAULT -1,
        anchors     TEXT    NOT NULL DEFAULT '[]',
        content     TEXT    NOT NULL,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX idx_notes_doc ON notes (document_id, page);
    `)
    const insert = db.prepare('INSERT INTO notes (document_id, content) VALUES (?, ?)')
    const old = db.prepare("SELECT id, notes FROM documents WHERE trim(notes) <> ''").all() as unknown as {
      id: number
      notes: string
    }[]
    for (const d of old) insert.run(d.id, JSON.stringify(fromPlainText(d.notes)))
    // the old column is left as it was, as a backup
  },

  // v3: highlights, drawings and cover boxes, one row per marked page
  `
  CREATE TABLE marks (
    document_id INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    page        INTEGER NOT NULL,
    data        TEXT    NOT NULL,
    PRIMARY KEY (document_id, page)
  );
  `,

  // v4: bookmarks, and how far you have got with each chapter. Chapters are known by name, not row id,
  // so progress survives the contents being edited.
  `
  CREATE TABLE bookmarks (
    id          INTEGER PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    page        INTEGER NOT NULL,
    fraction    REAL    NOT NULL DEFAULT 0,
    block       INTEGER NOT NULL DEFAULT -1,
    anchors     TEXT    NOT NULL DEFAULT '[]'
  );
  CREATE TABLE progress (
    document_id INTEGER NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    chapter     TEXT    NOT NULL,
    status      TEXT    NOT NULL CHECK (status IN ('read', 'reviewed')),
    PRIMARY KEY (document_id, chapter)
  );
  `,

  // v5: bookmark names, app settings, and which files of the books folder have been dealt with
  `
  ALTER TABLE bookmarks ADD COLUMN label TEXT NOT NULL DEFAULT '';
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE folder_files (path TEXT PRIMARY KEY, signature TEXT NOT NULL, document_id INTEGER);
  `
]
