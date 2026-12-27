export type FrameId = 'a' | 'b'

export const FRAME_FOLDER: Record<FrameId, string> = { a: 'frame-a', b: 'frame' }

/** undefined or blank means 'b'; spaces and case are ignored; anything else throws. */
export function chosenFrame(env: string | undefined): FrameId {
  const value = (env ?? '').trim().toLowerCase()
  if (value === '') return 'b'
  if (value === 'a' || value === 'b') return value
  throw new Error(`DASHBOARD_FRAME must be "a" or "b", got "${env}"`)
}

/** The Frame entry to use in place of frame b's, or null when nothing is swapped. */
export function frameSwap(resolvedId: string, srcDir: string, frame: FrameId): string | null {
  if (frame === 'b') return null
  const queryAt = resolvedId.indexOf('?')
  const file = queryAt === -1 ? resolvedId : resolvedId.slice(0, queryAt)
  const query = queryAt === -1 ? '' : resolvedId.slice(queryAt)
  if (file !== `${srcDir}/${FRAME_FOLDER.b}/Frame.tsx`) return null
  return `${srcDir}/${FRAME_FOLDER[frame]}/Frame.tsx${query}`
}
