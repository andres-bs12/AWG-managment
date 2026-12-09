/** The image types the server stores as they are, told apart by their first bytes (never by file name). */
export function photoType(bytes: Uint8Array): string | null {
  const text = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end))
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 4 && bytes[0] === 0x89 && text(1, 4) === 'PNG') return 'image/png'
  if (bytes.length >= 12 && text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'image/webp'
  if (bytes.length >= 12 && text(4, 8) === 'ftyp') {
    // The same HEIC/HEIF brands the server accepts.
    const brand = text(8, 12)
    if (brand.startsWith('hei') || brand.startsWith('hev') || brand === 'mif1' || brand === 'msf1') return 'image/heic'
  }
  return null
}

/**
 * Largest file the server stores as it is. It only matters for a photo the browser cannot redraw:
 * every other photo travels as a small JPEG, whatever the original weighs.
 */
export const ORIGINAL_MAX_BYTES = 32 * 1024 * 1024

type PhotoErrorKey = 'photoTooLarge' | 'photoInvalid' | 'photoRetry' | 'photoRetryMany' | ''

/** The message for a batch of chosen files, from why each one failed (never from the size of the original). */
export function photoErrorKey(results: readonly PromiseSettledResult<unknown>[]): PhotoErrorKey {
  const reasons = results.flatMap(result => result.status === 'rejected' ? [result.reason instanceof Error ? result.reason.message : ''] : [])
  if (!reasons.length) return ''
  if (reasons.includes('PHOTO_TOO_LARGE')) return 'photoTooLarge'
  if (!reasons.every(reason => reason === 'PHOTO_TIMEOUT')) return 'photoInvalid'
  // The phone gave no answer: the same photos are fine on a second try. One photo, or the rest of a choice of several.
  return reasons.length > 1 ? 'photoRetryMany' : 'photoRetry'
}

/** What a photo still to be sent weighs; nothing for one the server already keeps. */
export function pendingBytes(photo: { dataUrl: string }): number {
  if (!photo.dataUrl.startsWith('data:')) return 0
  const comma = photo.dataUrl.indexOf(',')
  const length = photo.dataUrl.length - comma - 1
  return photo.dataUrl.slice(0, comma).endsWith(';base64') ? Math.floor(length * 3 / 4) : length
}

/**
 * Most the photos of one send weigh together: under the smallest limit on the way to the server (the host
 * proxy's 60 MB), with room for the form itself. Redrawn photos never reach it (60 photos weigh 54 MB at most);
 * only photos the browser could not redraw, which travel as they are, can.
 */
export const SEND_MAX_BYTES = 56_000_000

/**
 * The new photos that fit in one send next to the ones already chosen, in the order they were picked.
 * A photo that does not fit is refused when it is added, next to its ornament, instead of at the end as a
 * failed send that no retry can fix.
 */
export function fitSend<T extends { dataUrl: string }>(chosen: readonly T[], added: readonly T[], max = SEND_MAX_BYTES): { kept: T[]; refused: number } {
  let total = chosen.reduce((sum, photo) => sum + pendingBytes(photo), 0)
  const kept: T[] = []
  for (const photo of added) {
    const bytes = pendingBytes(photo)
    if (total + bytes > max) continue
    total += bytes
    kept.push(photo)
  }
  return { kept, refused: added.length - kept.length }
}
