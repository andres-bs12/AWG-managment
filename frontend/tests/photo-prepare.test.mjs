import test from 'node:test'
import assert from 'node:assert/strict'
import { fitWithin, jpegName, normalizePhoto, preparePhoto, readPhotos, shortName, PHOTO_MAX_EDGE, PHOTO_NAME_MAX, PHOTO_TARGET_BYTES } from '../src/lib/photoPrepare.ts'
import { ORIGINAL_MAX_BYTES, SEND_MAX_BYTES, fitSend, pendingBytes, photoErrorKey, photoType } from '../src/lib/photoValidation.ts'

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]
/** A file with a real signature and the weight of a phone file (the rest is padding: nothing here decodes it). */
const fileOf = (head, bytes, name) => new File([new Uint8Array(head), new Uint8Array(Math.max(0, bytes - head.length))], name)
const redrawn = async () => new Blob(['small jpeg'], { type: 'image/jpeg' })
const cannotDraw = async () => null

test('a camera photo is scaled to the longest edge and keeps its shape', () => {
  assert.deepEqual(fitWithin(8000, 6000), { width: PHOTO_MAX_EDGE, height: 1800 })
  assert.deepEqual(fitWithin(3000, 4000), { width: 1800, height: PHOTO_MAX_EDGE })
})

test('a small photo is never enlarged and a sliver keeps at least one pixel', () => {
  assert.deepEqual(fitWithin(1200, 900), { width: 1200, height: 900 })
  assert.deepEqual(fitWithin(24000, 4), { width: PHOTO_MAX_EDGE, height: 1 })
})

test('the redrawn copy is named as a JPEG whatever the camera called it', () => {
  assert.equal(jpegName('IMG_0042.HEIC'), 'IMG_0042.jpg')
  assert.equal(jpegName('20261129_141500.jpg'), '20261129_141500.jpg')
  assert.equal(jpegName('.png'), 'photo.jpg')
  assert.equal(jpegName('noextension'), 'noextension.jpg')
})

test('without a browser the original file is kept', async () => {
  assert.equal(await normalizePhoto(new Blob(['x'])), null)
})

// Incident of 2026-12-05: IMG_7979.PNG, an iPhone screenshot of a photo, 13 116 862 bytes. The form refused it as
// too large before shrinking it.
test('a 12.5 MB phone screenshot is redrawn, never refused for its weight', async () => {
  const screenshot = fileOf(PNG, 13_116_862, 'IMG_7979.PNG')
  const sent = await preparePhoto(screenshot, redrawn)
  assert.equal(sent.name, 'IMG_7979.jpg')
  assert.equal(sent.blob.type, 'image/jpeg')
  assert.equal(await sent.blob.text(), 'small jpeg')
})

test('the weight of the original never matters when the browser can draw it', async () => {
  const sent = await preparePhoto(fileOf(JPEG, ORIGINAL_MAX_BYTES + 1, 'pro-raw-export.jpg'), redrawn)
  assert.equal(sent.name, 'pro-raw-export.jpg')
  assert.equal(await sent.blob.text(), 'small jpeg')
})

test('a picture in a format the server does not store is taken once the browser has redrawn it', async () => {
  const gif = new File(['GIF89a and the rest of an animation'], 'cat.gif', { type: 'image/gif' })
  const sent = await preparePhoto(gif, redrawn)
  assert.equal(sent.name, 'cat.jpg')
  assert.equal(sent.blob.type, 'image/jpeg')
})

test('the browser is handed the file with the type its first bytes show', async () => {
  let seen
  await preparePhoto(new File([new Uint8Array(PNG)], 'no-extension', { type: '' }), async blob => { seen = blob.type; return null })
  assert.equal(seen, 'image/png')
})

test('a photo the browser cannot draw travels as it is, with its own name and real type', async () => {
  const original = fileOf(PNG, 13_116_862, 'IMG_7979.PNG')
  const sent = await preparePhoto(original, cannotDraw)
  assert.equal(sent.name, 'IMG_7979.PNG')
  assert.equal(sent.blob.type, 'image/png')
  assert.equal(sent.blob.size, 13_116_862)
})

test('only a photo the browser cannot draw is ever too large, and only beyond what the server stores', async () => {
  await preparePhoto(fileOf(JPEG, ORIGINAL_MAX_BYTES, 'limit.jpg'), cannotDraw)
  await assert.rejects(preparePhoto(fileOf(JPEG, ORIGINAL_MAX_BYTES + 1, 'beyond.jpg'), cannotDraw), { message: 'PHOTO_TOO_LARGE' })
})

test('a file that is no picture at all is unreadable, whatever it weighs', async () => {
  await assert.rejects(preparePhoto(new File(['not an image'], 'notes.txt'), cannotDraw), { message: 'PHOTO_INVALID' })
  await assert.rejects(preparePhoto(new File([], 'empty.png'), cannotDraw), { message: 'PHOTO_INVALID' })
  await assert.rejects(preparePhoto(new File([new Uint8Array(ORIGINAL_MAX_BYTES + 1)], 'video.mov'), cannotDraw), { message: 'PHOTO_INVALID' })
})

test('the same HEIC brands the server stores are recognised', () => {
  const heic = brand => photoType(new Uint8Array([0, 0, 0, 0x18, ...'ftyp'.split('').map(c => c.charCodeAt(0)), ...brand.split('').map(c => c.charCodeAt(0))]))
  for (const brand of ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']) assert.equal(heic(brand), 'image/heic', brand)
  assert.equal(heic('avif'), null)
  assert.equal(heic('qt  '), null)
})

test('the message comes from why a file failed, never from the weight of the files chosen', () => {
  const ok = { status: 'fulfilled', value: {} }
  const failed = message => ({ status: 'rejected', reason: new Error(message) })
  assert.equal(photoErrorKey([ok, ok]), '')
  assert.equal(photoErrorKey([]), '')
  assert.equal(photoErrorKey([ok, failed('PHOTO_INVALID')]), 'photoInvalid')
  assert.equal(photoErrorKey([failed('PHOTO_INVALID'), failed('PHOTO_TOO_LARGE')]), 'photoTooLarge')
  assert.equal(photoErrorKey([{ status: 'rejected', reason: 'anything else' }]), 'photoInvalid')
})

test('chosen photos are read one at a time, in order, and one failure does not lose the others', async () => {
  let reading = 0, most = 0
  const toPhoto = async file => {
    reading += 1; most = Math.max(most, reading)
    await new Promise(resolve => setTimeout(resolve, 5))
    reading -= 1
    if (file.name === 'broken.jpg') throw new Error('PHOTO_INVALID')
    return { id: file.name, name: file.name, dataUrl: 'data:,' }
  }
  const results = await readPhotos(['a.jpg', 'broken.jpg', 'c.jpg'].map(name => new File(['x'], name)), toPhoto)
  assert.equal(most, 1)
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected', 'fulfilled'])
  assert.deepEqual(results.filter(result => result.status === 'fulfilled').map(result => result.value.id), ['a.jpg', 'c.jpg'])
})

// Second review (Gemini Argon, 2026-12-06): the server refuses the whole form for a file name over 200 characters,
// and the customer only saw "please check this value" at the photos.
test('a very long file name is cut to what the server takes, with its extension', async () => {
  const long = `${'screenshot-of-my-dog-'.repeat(12)}.PNG`
  assert.equal(long.length, 256)
  const redrawnName = jpegName(long)
  assert.equal(redrawnName.length, PHOTO_NAME_MAX)
  assert.ok(redrawnName.endsWith('.jpg'))
  const kept = shortName(long)
  assert.equal(kept.length, PHOTO_NAME_MAX)
  assert.ok(kept.endsWith('.PNG'))
  assert.equal(shortName('IMG_7979.PNG'), 'IMG_7979.PNG')
  // An emoji is one character: it is never cut in half.
  const emoji = shortName(`${'🐶'.repeat(200)}.heic`)
  assert.equal(Array.from(emoji).length, PHOTO_NAME_MAX)
  assert.ok(emoji.endsWith('.heic'))
  assert.ok(!/[\uD800-\uDBFF]$/.test(Array.from(jpegName('🐶'.repeat(200))).slice(0, -4).join('')))
  // The original that travels as it is carries the short name too.
  assert.equal((await preparePhoto(fileOf(PNG, 64, long), cannotDraw)).name, kept)
  assert.equal((await preparePhoto(fileOf(PNG, 64, long), redrawn)).name, redrawnName)
})

test('two ornaments reading at the same time still decode one photo at a time', async () => {
  let reading = 0, most = 0
  const order = []
  const toPhoto = async file => {
    reading += 1; most = Math.max(most, reading)
    await new Promise(resolve => setTimeout(resolve, 5))
    reading -= 1
    order.push(file.name)
    return { id: file.name, name: file.name, dataUrl: 'data:,' }
  }
  const files = names => names.map(name => new File(['x'], name))
  const [first, second] = await Promise.all([readPhotos(files(['a1.jpg', 'a2.jpg']), toPhoto), readPhotos(files(['b1.jpg']), toPhoto)])
  assert.equal(most, 1)
  assert.deepEqual(order, ['a1.jpg', 'a2.jpg', 'b1.jpg'])
  assert.deepEqual(first.map(result => result.value.id), ['a1.jpg', 'a2.jpg'])
  assert.deepEqual(second.map(result => result.value.id), ['b1.jpg'])
})

test('the fullest order of redrawn photos fits in one send, under the smallest limit on the way', () => {
  // Host proxy: 60 MB (decimal). Six photos on each of ten ornaments.
  assert.ok(60 * PHOTO_TARGET_BYTES < SEND_MAX_BYTES)
  assert.ok(SEND_MAX_BYTES + 1_000_000 < 60_000_000)
})

test('a photo that does not fit in the send is refused when it is added, the rest are kept in order', () => {
  const stored = { id: 'stored', dataUrl: '/api/photos/1' }
  const pending = (id, bytes) => ({ id, dataUrl: `data:image/png;base64,${'A'.repeat(Math.ceil(bytes * 4 / 3))}` })
  assert.equal(pendingBytes(stored), 0)
  assert.equal(pendingBytes(pending('p', 3000)), 3000)
  assert.equal(pendingBytes({ dataUrl: 'data:text/plain,hello' }), 5)
  const chosen = [stored, pending('a', 400)]
  const { kept, refused } = fitSend(chosen, [pending('b', 300), pending('huge', 900), pending('c', 300)], 1000)
  assert.deepEqual(kept.map(photo => photo.id), ['b', 'c'])
  assert.equal(refused, 1)
  // Photos the server already keeps do not count: a saved form with six photos takes new ones.
  assert.equal(fitSend(Array.from({ length: 6 }, () => stored), [pending('n', 900)], 1000).refused, 0)
})
