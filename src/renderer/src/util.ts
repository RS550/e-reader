/** Electron wraps errors from the main process as "Error invoking remote method 'x': Error: message". */
export function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')
}
