import { test, expect } from '@playwright/test'
import { open, choose, pet, next, mobile, chooseFirstDate, photo, review, screenshotPng } from './helpers'

test('validation, focus and associated errors across steps', async ({ page }) => {
  await open(page); await next(page).click()
  // Size is asked first, so its error takes the focus; colour is flagged too.
  await expect(page.locator('fieldset[id^="size-"]')).toBeFocused()
  await expect(page.locator('[id^="size-"][id$="-error"]')).toHaveText('Wähle eine Größe.')
  await expect(page.locator('fieldset[id^="size-"]')).toHaveAttribute('aria-describedby', /size-.*-error/)
  await expect(page.locator('[id^="color-"][id$="-error"]')).toBeVisible()
  await choose(page)
  await next(page).click()
  await expect(page.locator('button[id^="photos-"]')).toBeFocused()
  await expect(page.locator('[id^="photos-"][id$="-error"]')).toBeVisible()
  await next(page).click(); await expect(page.locator('button[id^="photos-"]')).toBeFocused()
  await page.locator('input[type=file]').setInputFiles(photo); await expect(page.locator('img[alt^="Foto 1"]')).toBeVisible(); await next(page).click()
  await expect(page.locator('#buy-date')).toBeVisible()
  await next(page).click()
  await expect(page.locator('#buy-name')).toBeFocused()
  for (const id of ['buy-name', 'buy-email', 'buy-phone', 'buy-line1', 'buy-postal', 'buy-city']) await expect(page.locator(`#${id}-error`)).toBeVisible()
  await page.locator('#buy-email').fill('bad'); await page.locator('#buy-email').blur(); await expect(page.locator('#buy-email-error')).toBeVisible()
  await page.locator('#buy-postal').fill('0123'); await page.locator('#buy-postal').blur(); await expect(page.locator('#buy-postal-error')).toBeVisible()
})


test('contact errors are associated and reject invalid Austrian postcodes', async ({ page }) => {
  await open(page); await choose(page); await pet(page); await next(page).click()
  await chooseFirstDate(page); await next(page).click()
  await expect(page.locator('#buy-name')).toBeFocused()
  for (const id of ['buy-name', 'buy-email', 'buy-phone', 'buy-line1', 'buy-postal', 'buy-city']) {
    await expect(page.locator(`#${id}`)).toHaveAttribute('aria-describedby', new RegExp(`${id}-error`))
    await expect(page.locator(`#${id}-error`)).toBeVisible()
  }
  for (const value of ['0123', '101']) {
    await page.locator('#buy-postal').fill(value); await page.locator('#buy-postal').blur()
    await expect(page.locator('#buy-postal-error')).toBeVisible()
  }
})

test('photo upload rejects what is not a picture, takes a heavy screenshot and limits the count', async ({ page }) => {
  // Building and redrawing a 20 MB picture takes seconds; several at once on a cold server pass the usual 30 s.
  test.slow()
  await open(page); await choose(page)
  const upload = page.locator('input[type=file]')
  await upload.setInputFiles({ name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') })
  // The message says what to do; it names no formats or megabytes.
  await expect(page.getByRole('alert').filter({ hasText: 'Ein Foto konnte nicht gelesen werden. Bitte wähle ein anderes.' })).toBeVisible()
  // A phone screenshot of a photo weighs more than 10 MB (incident of 2026-12-05): it is redrawn small, never refused.
  await upload.setInputFiles({ name: 'IMG_7979.PNG', mimeType: 'image/png', buffer: screenshotPng() })
  await expect(page.locator('img[alt^="Foto 1"]')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('img[alt^="Foto 1"]')).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText(/10 MB/)).toHaveCount(0)
  await page.getByRole('button', { name: /IMG_7979\.jpg/ }).click()
  await expect(page.locator('img[alt^="Foto"]')).toHaveCount(0)
  await upload.setInputFiles(Array.from({ length: 7 }, () => photo))
  await expect(page.getByRole('alert').filter({ hasText: /6/ })).toBeVisible()
  await expect(page.locator('img[alt^="Foto"]')).toHaveCount(6)
})

test('the step waits while a photo is still being read', async ({ page }) => {
  await open(page, 'en'); await choose(page)
  // A heavy photo on a slow phone takes seconds to redraw: hold the read open to see the screen meanwhile.
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    const read = api.uploads.toPhoto
    const gate = new Promise<void>(resolve => { (window as unknown as { releasePhoto: () => void }).releasePhoto = resolve })
    api.uploads.toPhoto = async (file: File) => { await gate; return read(file) }
  })
  await page.locator('input[type=file]').setInputFiles(photo)
  const submit = page.locator('form button[type=submit]')
  // Before, Continue was live and answered "Add at least one photo" for the photo being read.
  await expect(submit).toBeDisabled()
  await expect(submit).toHaveText('Reading photos…')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { releasePhoto: () => void }).releasePhoto())
  await expect(page.locator('img[alt^="Photo 1"]')).toBeVisible()
  await expect(submit).toBeEnabled()
  await expect(submit).toHaveText('Continue')
})

// Second review (Gemini Argon, 2026-12-06). The shop shows one ornament at a time, so its photo block starts again
// when the customer comes back to it: mid-read it looked free, and a photo picked then was dropped without a word.
test('an ornament opened again while its photos are read still says so, and nothing picked is lost', async ({ page }) => {
  await open(page, 'en'); await choose(page)
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    const read = api.uploads.toPhoto
    const gate = new Promise<void>(resolve => { (window as unknown as { releasePhoto: () => void }).releasePhoto = resolve })
    api.uploads.toPhoto = async (file: File) => { await gate; return read(file) }
  })
  await page.locator('input[type=file]').setInputFiles(photo)
  const rows = page.getByRole('list', { name: 'In your order' }).locator(':scope > li[data-ornament]')
  await page.locator('#buy-add').click()
  await expect(page.locator('#ornament-editor-heading')).toContainText('Ornament 2 of 2')
  await rows.nth(0).getByRole('button', { name: /Edit/ }).click()
  await expect(page.locator('#ornament-editor-heading')).toContainText('Ornament 1 of 2')
  // Back at ornament 1, still reading: the add tile says so and does not open the picker.
  const add = page.locator('button[id^="photos-"]')
  await expect(add).toHaveText('Reading photos…')
  await expect(add).toHaveAttribute('aria-disabled', 'true')
  await page.evaluate(() => (window as unknown as { releasePhoto: () => void }).releasePhoto())
  await expect(page.locator('img[alt^="Photo 1"]')).toBeVisible()
  await expect(add).not.toHaveAttribute('aria-disabled', 'true')
  // A second pick now is taken.
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.locator('img[alt^="Photo 2"]')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

// Second review (Gemini Argon, 2026-12-06). A photo the browser cannot redraw travels as it is, up to 32 MB each;
// two of them pass the host proxy's 60 MB and the send failed with a message no retry could fix.
test('a photo that would not fit in the send is refused when it is added, at its ornament', async ({ page }) => {
  await open(page, 'en'); await choose(page)
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.locator('img[alt^="Photo 1"]')).toBeVisible()
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    // An original of 57 MB that could not be redrawn (never shown: it is refused before it reaches the page).
    api.uploads.toPhoto = async (file: File) => ({ id: 'pho-huge', name: file.name, dataUrl: `data:image/png;base64,${'A'.repeat(76_000_000)}` })
  })
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.getByRole('alert').filter({ hasText: 'This photo is too large. Please choose another one.' })).toBeVisible()
  await expect(page.locator('img[alt^="Photo"]')).toHaveCount(1)
  await expect(page.locator('form button[type=submit]')).toBeEnabled()
})

test('a photo the server refuses is reported at the photos, also when all six are there', async ({ page }) => {
  await open(page, 'en'); await choose(page)
  await page.locator('input[type=file]').setInputFiles(Array.from({ length: 6 }, () => photo))
  await expect(page.locator('img[alt^="Photo"]')).toHaveCount(6)
  // With six photos the add button is gone: the error still needs somewhere to land.
  await expect(page.locator('button[id^="photos-"]')).toHaveCount(0)
  await review(page); await page.locator('#buy-terms').check()
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    api.shop.checkout = async () => { throw { status: 400, code: 'PHOTO_TOO_LARGE', field: 'items[0].photos' } }
  })
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('[id^="photos-block-"]')).toBeFocused()
  await expect(page.locator('[id^="photos-"][id$="-error"]')).toHaveText('A photo is too large. Please choose another one.')
})

test('sold-out choices cannot be selected and explain why', async ({ page }) => {
  await open(page)
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'
    const { api } = await import(path)
    for (const item of await api.inventory.list()) {
      if (item.kind === 'custom' && item.color === 'beige') await api.inventory.update(item.id, 0, item.quantity)
    }
  })
  await page.reload()
  const soldOut = page.getByRole('radio', { name: /^Beige/, disabled: true })
  await expect(soldOut).toBeDisabled()
  await expect(soldOut.locator('..')).toContainText(/Ausverkauft|Sold out/i)
})


// v1.1 server-name errors still target the sole paid-name control in the current editor.
for (const field of ['petName', 'backName']) test(`server ${field} rejection focuses the existing paid back-name field`, async ({ page }) => {
  await open(page, 'en'); await choose(page)
  await page.getByRole('radio', { name: /^Yes,/ }).check()
  await page.locator('input[id^="back-"]').fill('Luna')
  await pet(page)
  await review(page); await page.locator('#buy-terms').check()
  await page.evaluate(async field => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    api.shop.checkout = async () => { throw { status: 400, code: 'VALIDATION', field: `items[0].${field}` } }
  }, field)
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('input[id^="back-"]')).toBeFocused()
  await expect(page.locator('[id^="back-"][id$="-error"]')).toBeVisible()
  await expect(page.locator('input[id^="pet-"]')).toHaveCount(0)
})

test('paid lettering is checked after uppercase expansion before leaving design', async ({ page }) => {
  await open(page, 'en'); await choose(page)
  await page.getByRole('radio', { name: /^Yes,/ }).check()
  // Six ß become twelve letters in upper case: over the default limit of 10.
  await page.locator('input[id^="back-"]').fill('ßßßßßß')
  await pet(page)
  await next(page).click()
  await expect(page.locator('input[id^="back-"]')).toBeFocused()
  await expect(page.locator('[id^="back-"][id$="-error"]')).toContainText('1–10')
})
