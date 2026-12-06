import type { Photo } from '../domain/types'
import { ORIGINAL_MAX_BYTES, photoType } from './photoValidation.ts'

/** Longest edge kept for a reference photo: plenty to paint from, a fraction of a camera file. */
export const PHOTO_MAX_EDGE = 2400

/**
 * Most a redrawn photo weighs. The fullest order (60 photos) then weighs 54 MB and passes the smallest limit
 * on the way to the server (the host proxy's 60 MB), and a photo uploads in seconds on a market's mobile signal.
 */
export const PHOTO_TARGET_BYTES = 900_000

/** Longest file name sent. The server keeps 120 characters and refuses the whole form for a name over 200. */
export const PHOTO_NAME_MAX = 120

/** Tried in order until the JPEG fits PHOTO_TARGET_BYTES. Nearly every photo fits at the first or second step. */
const STEPS: readonly (readonly [edge: number, quality: number])[] = [[PHOTO_MAX_EDGE, 0.9], [PHOTO_MAX_EDGE, 0.8], [PHOTO_MAX_EDGE, 0.7], [1800, 0.7], [1200, 0.7], [800, 0.6]]

export function fitWithin(width: number, height: number, max = PHOTO_MAX_EDGE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * Redraws a photo the browser can show as a plain JPEG no larger than PHOTO_MAX_EDGE and PHOTO_TARGET_BYTES.
 * Phone cameras write large files and markers a strict decoder refuses, and a screenshot is a PNG of 12 MB and more;
 * the redrawn copy uploads fast on a weak signal and is always readable. Returns null when the browser cannot draw it.
 */
export async function normalizePhoto(file: Blob): Promise<Blob | null> {
  if (typeof document === 'undefined') return null
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  const image = new Image()
  try {
    image.decoding = 'async'
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not decode photo'))
      image.src = url
    })
    if (!image.naturalWidth || !image.naturalHeight) return null
    const context = canvas.getContext('2d')
    if (!context) return null
    let drawnEdge = 0
    let smallest: Blob | null = null
    for (const [edge, quality] of STEPS) {
      if (edge !== drawnEdge) {
        const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, edge)
        canvas.width = width
        canvas.height = height
        // JPEG has no transparency: a see-through PNG gets a white ground instead of black.
        context.fillStyle = '#fff'
        context.fillRect(0, 0, width, height)
        context.drawImage(image, 0, 0, width, height)
        drawnEdge = edge
      }
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      // A phone short of memory may fail to encode the large canvas: the next, smaller step still can.
      if (!blob || !blob.size) continue
      // A browser that cannot write JPEG answers with a PNG, which would be larger than the original.
      if (blob.type !== 'image/jpeg') break
      smallest = blob
      if (blob.size <= PHOTO_TARGET_BYTES) break
    }
    return smallest
  } catch {
    return null
  } finally {
    // Frees the decoded photo and the canvas now: a phone keeps little memory and the next photo needs it.
    image.onload = null
    image.onerror = null
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
    canvas.width = 0
    canvas.height = 0
  }
}

/** The file name the redrawn copy travels under. */
export function jpegName(name: string): string {
  // By character, not by code unit: half of an emoji is not a valid name.
  const base = Array.from(name.replace(/\.[^./\\]+$/, '')).slice(0, PHOTO_NAME_MAX - 4).join('')
  return `${base || 'photo'}.jpg`
}

/** A name the server takes, with its extension: a file saved from a web page can carry a name of 250 characters. */
export function shortName(name: string): string {
  const characters = Array.from(name)
  if (characters.length <= PHOTO_NAME_MAX) return name
  const extension = Array.from(/\.[^./\\]{1,8}$/.exec(name)?.[0] ?? '')
  return [...characters.slice(0, PHOTO_NAME_MAX - extension.length), ...extension].join('')
}

/**
 * What travels for a chosen file. Whenever the browser can draw it, the redrawn JPEG, whatever the original
 * weighs or is called: a phone screenshot of a photo is a PNG of 12 to 17 MB that redraws to a fraction of that.
 * Only a file the browser cannot draw travels as it is, and only then do its type and size matter.
 */
export async function preparePhoto(file: File, redraw: (file: Blob) => Promise<Blob | null> = normalizePhoto): Promise<{ blob: Blob; name: string }> {
  const type = photoType(new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  const source = type ? file.slice(0, file.size, type) : file
  const drawn = await redraw(source)
  if (drawn) return { blob: drawn, name: jpegName(file.name) }
  if (!type) throw new Error('PHOTO_INVALID')
  if (file.size > ORIGINAL_MAX_BYTES) throw new Error('PHOTO_TOO_LARGE')
  return { blob: source, name: shortName(file.name) }
}

/** Reads a chosen file into the photo a form keeps until it is sent. */
export async function photoFromFile(file: File): Promise<Photo> {
  const { blob, name } = await preparePhoto(file)
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('PHOTO_INVALID'))
    reader.readAsDataURL(blob)
  })
  return { id: `pho-${Math.random().toString(36).slice(2, 9)}`, name, dataUrl }
}

/** The reads still to finish, of every ornament on the page. */
let reading: Promise<unknown> = Promise.resolve()

/**
 * Reads the chosen files one after another, also when two ornaments ask at the same time. Several camera
 * photos decoded at once can use up a phone's memory, and then the browser reloads the page and the customer
 * loses what they typed.
 */
export function readPhotos(files: readonly File[], toPhoto: (file: File) => Promise<Photo>): Promise<PromiseSettledResult<Photo>[]> {
  const run = reading.then(() => readInOrder(files, toPhoto))
  reading = run.catch(() => {})
  return run
}

async function readInOrder(files: readonly File[], toPhoto: (file: File) => Promise<Photo>): Promise<PromiseSettledResult<Photo>[]> {
  const results: PromiseSettledResult<Photo>[] = []
  for (const file of files) {
    try {
      results.push({ status: 'fulfilled', value: await toPhoto(file) })
    } catch (reason) {
      results.push({ status: 'rejected', reason })
    }
  }
  return results
}
