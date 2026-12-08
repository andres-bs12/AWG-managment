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

/**
 * Longest one step of reading a photo may take (opening it, drawing it, writing it), and the whole photo.
 * A phone can freeze or drop that work and never answer: the customer leaves the browser right after choosing,
 * or the page comes back from the back/forward cache. Without a limit the form waited for ever, and while it
 * waited no photo could be added and nothing could be sent (stall, 2026-12-06).
 */
export const PHOTO_STEP_MS = 15_000
export const PHOTO_READ_MS = 40_000
const TICK_MS = 250
/** Most one tick counts. A phone saving power wakes the timer late, and a page it froze wakes it once, much later. */
const TICK_MAX_MS = 1000

export const PHOTO_TIMEOUT = 'PHOTO_TIMEOUT'
const timedOut = (reason: unknown) => reason instanceof Error && reason.message === PHOTO_TIMEOUT

/**
 * `work`, or a PHOTO_TIMEOUT error once `ms` pass with the page on screen. Time with the page hidden does not
 * count: a page the phone froze in the background is not a failed photo, and its work goes on when it returns.
 * The time is the clock's, not a count of ticks: a phone saving power runs timers a few times slower.
 * `signal` gives the work up at once: the photo it belongs to was already given up as a whole.
 */
export function within<T>(work: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let left = ms
    let last = Date.now()
    const stop = () => { clearInterval(timer); signal?.removeEventListener('abort', giveUp) }
    const giveUp = () => { stop(); reject(new Error(PHOTO_TIMEOUT)) }
    const timer = setInterval(() => {
      const now = Date.now()
      const passed = Math.min(Math.max(now - last, 0), TICK_MAX_MS)
      last = now
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      left -= passed
      if (left <= 0) giveUp()
    }, TICK_MS)
    work.then(value => { stop(); resolve(value) }, reason => { stop(); reject(reason) })
    if (signal?.aborted) giveUp()
    else signal?.addEventListener('abort', giveUp, { once: true })
  })
}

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
 * A browser that stops answering is an error (PHOTO_TIMEOUT), never a reason to send the heavy original.
 * `signal` stops the work between steps and frees the decoded photo: a photo given up must not keep drawing
 * while the customer's next try decodes another one (two camera photos in memory can reload the page).
 */
export async function normalizePhoto(file: Blob, signal?: AbortSignal): Promise<Blob | null> {
  if (typeof document === 'undefined') return null
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  const image = new Image()
  try {
    image.decoding = 'async'
    await within(new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not decode photo'))
      image.src = url
    }), PHOTO_STEP_MS, signal)
    if (!image.naturalWidth || !image.naturalHeight) return null
    const context = canvas.getContext('2d')
    if (!context) return null
    let drawnEdge = 0
    let smallest: Blob | null = null
    for (const [edge, quality] of STEPS) {
      if (signal?.aborted) throw new Error(PHOTO_TIMEOUT)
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
      const blob = await within(new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality)), PHOTO_STEP_MS, signal)
      // A phone short of memory may fail to encode the large canvas: the next, smaller step still can.
      if (!blob || !blob.size) continue
      // A browser that cannot write JPEG answers with a PNG, which would be larger than the original.
      if (blob.type !== 'image/jpeg') break
      smallest = blob
      if (blob.size <= PHOTO_TARGET_BYTES) break
    }
    return smallest
  } catch (reason) {
    if (timedOut(reason)) throw reason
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
export async function preparePhoto(file: File, redraw: (file: Blob, signal?: AbortSignal) => Promise<Blob | null> = normalizePhoto, signal?: AbortSignal): Promise<{ blob: Blob; name: string }> {
  const type = photoType(new Uint8Array(await within(file.slice(0, 12).arrayBuffer(), PHOTO_STEP_MS, signal)))
  const source = type ? file.slice(0, file.size, type) : file
  const drawn = await redraw(source, signal)
  if (signal?.aborted) throw new Error(PHOTO_TIMEOUT)
  if (drawn) return { blob: drawn, name: jpegName(file.name) }
  if (!type) throw new Error('PHOTO_INVALID')
  if (file.size > ORIGINAL_MAX_BYTES) throw new Error('PHOTO_TOO_LARGE')
  return { blob: source, name: shortName(file.name) }
}

/** Reads a chosen file into the photo a form keeps until it is sent. */
export async function photoFromFile(file: File, signal?: AbortSignal): Promise<Photo> {
  const { blob, name } = await preparePhoto(file, normalizePhoto, signal)
  const reader = new FileReader()
  try {
    const dataUrl = await within(new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('PHOTO_INVALID'))
      reader.readAsDataURL(blob)
    }), PHOTO_STEP_MS, signal)
    return { id: `pho-${Math.random().toString(36).slice(2, 9)}`, name, dataUrl }
  } finally {
    reader.onload = null
    reader.onerror = null
    // Given up while still reading: the reader lets go of the photo now, not when the phone gets round to it.
    if (reader.readyState === 1) reader.abort()
  }
}

/** The reads still to finish, of every ornament on the page. */
let reading: Promise<unknown> = Promise.resolve()

/**
 * Reads the chosen files one after another, also when two ornaments ask at the same time. Several camera
 * photos decoded at once can use up a phone's memory, and then the browser reloads the page and the customer
 * loses what they typed. Every read ends: a photo the phone never answers for is given up after `limit`, so the
 * picker and the send button always come back.
 */
export function readPhotos(files: readonly File[], toPhoto: (file: File, signal?: AbortSignal) => Promise<Photo>, limit = PHOTO_READ_MS): Promise<PromiseSettledResult<Photo>[]> {
  const run = reading.then(() => readInOrder(files, toPhoto, limit))
  reading = run.catch(() => {})
  return run
}

async function readInOrder(files: readonly File[], toPhoto: (file: File, signal?: AbortSignal) => Promise<Photo>, limit: number): Promise<PromiseSettledResult<Photo>[]> {
  const results: PromiseSettledResult<Photo>[] = []
  let stalled = false
  for (const file of files) {
    // The phone stopped answering for one photo of this choice: the rest would wait just as long, one by one.
    if (stalled) { results.push({ status: 'rejected', reason: new Error(PHOTO_TIMEOUT) }); continue }
    const attempt = new AbortController()
    const work = toPhoto(file, attempt.signal)
    try {
      results.push({ status: 'fulfilled', value: await within(work, limit) })
    } catch (reason) {
      stalled = timedOut(reason)
      results.push({ status: 'rejected', reason })
      if (stalled) {
        // The photo is given up as a whole: its work stops and frees its memory before the next one is read.
        attempt.abort()
        work.catch(() => {})
        await Promise.resolve()
      }
    }
  }
  return results
}
