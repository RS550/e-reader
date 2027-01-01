import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/types'
import type { MenuCommand, ReaderApi } from '../shared/types'

const api: ReaderApi = {
  openPending: () => ipcRenderer.invoke(IPC.openPending),
  onOpenRequest: (handler) => {
    const listener = (): void => handler()
    ipcRenderer.on(IPC.openRequested, listener)
    return () => ipcRenderer.removeListener(IPC.openRequested, listener)
  },
  pickPages: () => ipcRenderer.invoke(IPC.pickPages),
  forgetPicked: () => ipcRenderer.invoke(IPC.forgetPicked),
  applyPages: (documentId, plan) => ipcRenderer.invoke(IPC.applyPages, documentId, plan),
  exportPdf: (documentId, marks) => ipcRenderer.invoke(IPC.exportPdf, documentId, marks),
  exportEpubPdf: (documentId, html) => ipcRenderer.invoke(IPC.exportEpubPdf, documentId, html),
  startPictures: (documentId) => ipcRenderer.invoke(IPC.startPictures, documentId),
  writePicture: (page, bytes) => ipcRenderer.invoke(IPC.writePicture, page, bytes),
  setMenuState: (state) => ipcRenderer.send(IPC.menuState, state),
  onMenuCommand: (callback) => {
    const handler = (_e: unknown, command: MenuCommand): void => callback(command)
    ipcRenderer.on(IPC.menuCommand, handler)
    return () => {
      ipcRenderer.removeListener(IPC.menuCommand, handler)
    }
  },
  addBooks: () => ipcRenderer.invoke(IPC.addBooks),
  listDocuments: () => ipcRenderer.invoke(IPC.listDocuments),
  getDocumentData: (id, page) => ipcRenderer.invoke(IPC.getDocumentData, id, page),
  updateDocument: (id, patch) => ipcRenderer.invoke(IPC.updateDocument, id, patch),
  deleteDocument: (id) => ipcRenderer.invoke(IPC.deleteDocument, id),
  listSections: (documentId) => ipcRenderer.invoke(IPC.listSections, documentId),
  replaceSections: (documentId, sections, fromBook) =>
    ipcRenderer.invoke(IPC.replaceSections, documentId, sections, fromBook),
  listNotes: (documentId) => ipcRenderer.invoke(IPC.listNotes, documentId),
  addNote: (documentId, note) => ipcRenderer.invoke(IPC.addNote, documentId, note),
  updateNote: (id, content) => ipcRenderer.invoke(IPC.updateNote, id, content),
  deleteNote: (id) => ipcRenderer.invoke(IPC.deleteNote, id),
  exportNotes: (documentId, kind, scope) => ipcRenderer.invoke(IPC.exportNotes, documentId, kind, scope),
  listBookmarks: (documentId) => ipcRenderer.invoke(IPC.listBookmarks, documentId),
  addBookmark: (documentId, place) => ipcRenderer.invoke(IPC.addBookmark, documentId, place),
  deleteBookmark: (id) => ipcRenderer.invoke(IPC.deleteBookmark, id),
  renameBookmark: (id, label) => ipcRenderer.invoke(IPC.renameBookmark, id, label),
  getBooksFolder: () => ipcRenderer.invoke(IPC.getBooksFolder),
  chooseBooksFolder: () => ipcRenderer.invoke(IPC.chooseBooksFolder),
  stopBooksFolder: () => ipcRenderer.invoke(IPC.stopBooksFolder),
  scanBooksFolder: () => ipcRenderer.invoke(IPC.scanBooksFolder),
  createBackup: (kind, settings) => ipcRenderer.invoke(IPC.createBackup, kind, settings),
  restoreBackup: () => ipcRenderer.invoke(IPC.restoreBackup),
  listProgress: (documentId) => ipcRenderer.invoke(IPC.listProgress, documentId),
  setProgress: (documentId, keys, status) => ipcRenderer.invoke(IPC.setProgress, documentId, keys, status),
  listMarks: (documentId) => ipcRenderer.invoke(IPC.listMarks, documentId),
  saveMarks: (documentId, page, marks) => ipcRenderer.invoke(IPC.saveMarks, documentId, page, marks)
}

contextBridge.exposeInMainWorld('reader', api)
