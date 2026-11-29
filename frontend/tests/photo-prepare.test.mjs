import test from 'node:test'
import assert from 'node:assert/strict'
import { fitWithin, jpegName, normalizePhoto, PHOTO_MAX_EDGE } from '../src/lib/photoPrepare.ts'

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
