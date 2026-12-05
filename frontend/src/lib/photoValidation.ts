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

type PhotoErrorKey = 'photoTooLarge' | 'photoInvalid' | ''

/** The message for a batch of chosen files, from why each one failed (never from the size of the original). */
export function photoErrorKey(results: readonly PromiseSettledResult<unknown>[]): PhotoErrorKey {
  const reasons = results.flatMap(result => result.status === 'rejected' ? [result.reason instanceof Error ? result.reason.message : ''] : [])
  if (!reasons.length) return ''
  return reasons.includes('PHOTO_TOO_LARGE') ? 'photoTooLarge' : 'photoInvalid'
}
