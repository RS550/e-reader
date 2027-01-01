/** Books opened from outside the app: double-clicked in Explorer, or chosen with "Open with" */
import { existsSync, statSync } from 'node:fs'
import { extname, resolve } from 'node:path'

const OPENABLE = ['.pdf', '.epub', '.jpg', '.jpeg']

/** Paths waiting for the window to ask for them */
const waiting: string[] = []

/** Picks the book files out of a command line and holds on to them. True if there were any. */
export function queueFiles(argv: readonly string[], workingDirectory: string): boolean {
  const found = argv
    .slice(1)
    .filter((a) => !a.startsWith('-') && OPENABLE.includes(extname(a).toLowerCase()))
    .map((a) => resolve(workingDirectory, a))
    .filter((p) => existsSync(p) && statSync(p).isFile())
  waiting.push(...found)
  return found.length > 0
}

export const queueFile = (path: string): boolean => queueFiles(['', path], process.cwd())

/** Everything waiting, once */
export const takeFiles = (): string[] => waiting.splice(0)
