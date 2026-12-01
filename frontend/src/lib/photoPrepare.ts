/** Longest edge kept for a reference photo: plenty to paint from, a fraction of a camera file. */
export const PHOTO_MAX_EDGE = 2400

export function fitWithin(width: number, height: number, max = PHOTO_MAX_EDGE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Redraws a photo the browser can show as a plain JPEG no larger than PHOTO_MAX_EDGE.
 * Phone cameras write large files and markers a strict decoder refuses; the redrawn copy uploads fast
 * on a weak signal and is always readable. Returns null when the browser cannot draw it.
 */
export async function normalizePhoto(file: Blob): Promise<Blob | null> {
  if (typeof document === 'undefined') return null
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not decode photo'))
      image.src = url
    })
    if (!image.naturalWidth || !image.naturalHeight) return null
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return null
    // JPEG has no transparency: a see-through PNG gets a white ground instead of black.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    return blob && blob.size > 0 ? blob : null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The file name the redrawn copy travels under. */
export function jpegName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, '')
  return `${base || 'photo'}.jpg`
}
