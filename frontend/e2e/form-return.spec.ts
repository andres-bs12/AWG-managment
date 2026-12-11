import { test, expect, type Page } from '@playwright/test'
import { axe, photo } from './helpers'

// Stall, 2026-12-06: a customer scanned the QR code, left the form before sending it and could not get back:
// the site showed the home page, and the QR code was at the stall. The phone now keeps its form from the first
// opening, the site takes it back there, and Track offers the way to the form.
// Seed: frm-wait is the form of AWG0000 (nothing sent yet).
const token = 'frm-wait'
const code = 'AWG0000'
const stored = (page: Page) => page.evaluate(key => localStorage.getItem(key), `awg-form-token:${code}`)
const send = (page: Page) => page.locator('form button[type="submit"]')

async function start(page: Page, locale: 'de' | 'en' = 'de') {
  await page.clock.setFixedTime(new Date('2026-11-05T12:00:00Z'))
  await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
}
async function formLoaded(page: Page) {
  await expect(page.locator('#form-heading')).toBeVisible()
  await expect(send(page)).toBeVisible()
}
async function atHome(page: Page) {
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('button', { name: /^(Bestellung verfolgen|Track my order)$/ })).toBeVisible()
}
async function fillAndSend(page: Page) {
  await page.locator('input[type="file"]').setInputFiles(photo)
  await expect(page.getByRole('img', { name: /(?:Foto|Photo) 1 (?:von|of)/ })).toBeVisible()
  await page.locator('input[id^="back-"]').fill('Luna')
  await page.locator('#form-name').fill('Test Customer')
  await page.locator('#form-email').fill('test@example.com')
  await page.locator('#form-phone').fill('+43 660 1234567')
  await send(page).click()
  await expect(page).toHaveURL(new RegExp(`/track/${code}$`))
}
/** What a phone holds for an order, written the way the app writes it. */
async function hold(page: Page, orderCode: string, formToken: string, sent: boolean, minutesAgo: number) {
  await page.evaluate(([key, value, ago, isSent]) => {
    const at = Date.now() - Number(ago) * 60_000
    localStorage.setItem(String(key), JSON.stringify({ token: value, savedAt: at, sent: isSent, seenAt: at }))
  }, [`awg-form-token:${orderCode}`, formToken, minutesAgo, sent] as const)
}
const held = (page: Page, orderCode: string) => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null') as { token: string; sent: boolean } | null, `awg-form-token:${orderCode}`)
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

test('a phone that left its form unsent is taken back to it by the home page, once per tab, with what was typed', async ({ page, context }) => {
  await start(page)
  await page.goto(`/form/${token}`); await formLoaded(page)
  expect(JSON.parse((await stored(page))!)).toEqual({ token, savedAt: Date.parse('2026-11-05T12:00:00Z'), sent: false, seenAt: Date.parse('2026-11-05T12:00:00Z') })
  await page.locator('#form-name').fill('Test Customer')
  // The logo on the form leads home and stays there: a link inside the site never bounces back to the form.
  await page.getByRole('banner').getByRole('link', { name: 'ArtWithGab' }).click()
  await atHome(page)
  await page.goBack(); await formLoaded(page)
  await expect(page.locator('#form-name')).toHaveValue('Test Customer')
  // The customer opens the site again instead of the QR code.
  await page.goto('/')
  await expect(page).toHaveURL(new RegExp(`/form/${token}$`))
  await formLoaded(page)
  // No opening curtain over the form.
  expect(await page.evaluate(() => document.documentElement.dataset.intro)).toBeUndefined()
  await expect(page.locator('#form-name')).toHaveValue('Test Customer')
  // The same tab can still reach the home page: the site never traps anyone in the form.
  await page.goto('/')
  await atHome(page)
  // Back does not bounce either: the form is one step back, not the home page again.
  await page.goBack(); await formLoaded(page)
  // Another tab on the same phone (the customer closed the first one).
  const second = await context.newPage()
  await start(second)
  await second.goto('/')
  await expect(second).toHaveURL(new RegExp(`/form/${token}$`))
  await formLoaded(second)
})

test('after sending, the home page stays the home page and its track button opens this phone\'s order', async ({ page }) => {
  await start(page)
  await page.goto(`/form/${token}`); await formLoaded(page)
  await fillAndSend(page)
  expect(JSON.parse((await stored(page))!)).toMatchObject({ token, sent: true })
  await page.goto('/')
  await atHome(page)
  await page.getByRole('button', { name: 'Bestellung verfolgen' }).click()
  await expect(page).toHaveURL(new RegExp(`/track/${code}$`))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Another code can still be looked up from there.
  await expect(page.getByRole('button', { name: 'Anderen Code verfolgen' })).toBeVisible()
})

test('an older link left unsent never takes over once a newer order was sent (sale cancelled and made again)', async ({ page, context }) => {
  await start(page)
  await page.goto('/agb')
  // Stall, 2026-12-06: the first sale was cancelled and made again; the phone opened both forms and sent the second.
  await hold(page, code, token, false, 120)
  await hold(page, 'AWG0103', 'frm-abs103', true, 60)
  const second = await context.newPage()
  await start(second)
  await second.goto('/')
  await atHome(second)
  await second.getByRole('button', { name: 'Bestellung verfolgen' }).click()
  await expect(second).toHaveURL(/\/track\/AWG0103$/)
})

test('a form sent from another device is no longer waiting on this phone once Track has asked', async ({ page, context }) => {
  await start(page)
  await page.goto('/agb')
  // This phone opened the form of AWG0103 and left; the form was then sent from somewhere else.
  await hold(page, 'AWG0103', 'frm-abs103', false, 30)
  await page.goto('/track/AWG0103')
  await expect(page.getByRole('link', { name: 'Fotos oder Angaben ändern' })).toBeVisible()
  await expect(page.getByText('Deine Fotos und Angaben fehlen noch.')).toHaveCount(0)
  expect(await held(page, 'AWG0103')).toMatchObject({ token: 'frm-abs103', sent: true })
  const second = await context.newPage()
  await start(second)
  await second.goto('/')
  await atHome(second)
})

test('a phone without an order still gets the code dialog from the track button', async ({ page }) => {
  await start(page)
  await page.goto('/')
  await atHome(page)
  await page.getByRole('button', { name: 'Bestellung verfolgen' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})

for (const locale of ['de', 'en'] as const) {
  test(`Track leads the phone that holds the link to its form: missing first, change afterwards (${locale})`, async ({ page }) => {
    const copy = { de: { missing: 'Deine Fotos und Angaben fehlen noch.', open: 'Jetzt ausfüllen', change: 'Fotos oder Angaben ändern' }, en: { missing: 'Your photos and details are still missing.', open: 'Fill in now', change: 'Change photos or details' } }[locale]
    await start(page, locale)
    // A phone that never opened the form sees neither.
    await page.goto(`/track/${code}`)
    await expect(page.getByText(code, { exact: true })).toBeVisible()
    await expect(page.getByText(copy.missing)).toHaveCount(0)
    await expect(page.getByRole('link', { name: copy.open })).toHaveCount(0)
    await expect(page.getByRole('link', { name: copy.change })).toHaveCount(0)
    // It opens the form and leaves.
    await page.goto(`/form/${token}`); await formLoaded(page)
    await page.goto(`/track/${code}`)
    await expect(page.getByText(copy.missing)).toBeVisible()
    await expect(page.getByRole('link', { name: copy.change })).toHaveCount(0)
    await page.locator('section[aria-live]').evaluate(card => Promise.all(card.getAnimations().map(animation => animation.finished)))
    await axe(page); await noOverflow(page)
    const open = page.getByRole('link', { name: copy.open })
    expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await open.click()
    await expect(page).toHaveURL(new RegExp(`/form/${token}$`)); await formLoaded(page)
    await fillAndSend(page)
    // Sent: the note is gone and a quiet link changes photos or details while the form still takes them.
    await expect(page.getByText(copy.missing)).toHaveCount(0)
    const change = page.getByRole('link', { name: copy.change })
    await expect(change).toBeVisible()
    await page.locator('section[aria-live]').evaluate(card => Promise.all(card.getAnimations().map(animation => animation.finished)))
    // Rounded: at a fractional page offset the browser reports 43.9999 for a 44px box.
    expect(Math.round((await change.boundingBox())!.height)).toBeGreaterThanOrEqual(44)
    await axe(page); await noOverflow(page)
    // Three actions now share the row: each label stays on one line and inside the column, on desktop too
    // (owner, 2026-12-11: side by side in the 384px column every label broke in two).
    const actions = await change.evaluate(node => {
      let row = node.parentElement!
      while (!row.querySelector('a[href="/"]')) row = row.parentElement!
      const column = row.parentElement!.getBoundingClientRect()
      return [...row.querySelectorAll('a, button')].map(action => {
        const text = document.createRange(); text.selectNodeContents(action)
        const own = action.getBoundingClientRect()
        return { lines: new Set([...text.getClientRects()].map(rect => Math.round(rect.top))).size, inside: own.left >= column.left && own.right <= column.right, tall: Math.round(own.height) >= 44 }
      })
    })
    expect(actions).toEqual(Array(3).fill({ lines: 1, inside: true, tall: true }))
    await change.click()
    await expect(page).toHaveURL(new RegExp(`/form/${token}$`)); await formLoaded(page)
    await expect(page.locator('#form-name')).toHaveValue('Test Customer')
  })
}

test('the stall iPad and a signed-in browser keep no form and are never sent to one', async ({ page }) => {
  await start(page)
  await page.goto(`/form/${token}?staff=1`); await formLoaded(page)
  expect(await stored(page)).toBeNull()
  await page.goto('/')
  await atHome(page)
  // A browser with a staff session (the stall phone) opens a customer's form link.
  await page.evaluate(() => localStorage.setItem('awg-staff-token', 'mock.staff-gaby.form-return'))
  await page.goto(`/form/${token}`); await formLoaded(page)
  expect(await stored(page)).toBeNull()
  await page.goto('/')
  await atHome(page)
  // A link left in that browser by whoever used it before signing in is not used either: Track offers no form.
  await hold(page, code, token, false, 5)
  await page.goto(`/track/${code}`)
  await expect(page.getByText(code, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Anderen Code verfolgen' })).toBeVisible()
  await expect(page.getByText('Deine Fotos und Angaben fehlen noch.')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Jetzt ausfüllen' })).toHaveCount(0)
  await page.goto('/')
  await atHome(page)
})

test('a link that no longer works is forgotten: one visit to its message, then the home page again', async ({ page, context }) => {
  await start(page)
  await page.goto('/')
  await atHome(page)
  await page.evaluate(() => localStorage.setItem('awg-form-token:AWGGONE1', JSON.stringify({ token: 'not-a-valid-token', savedAt: Date.now() - 1000, sent: false })))
  const second = await context.newPage()
  await start(second)
  await second.goto('/')
  await expect(second.getByRole('heading', { level: 1, name: 'Dieser Link ist nicht gültig' })).toBeVisible()
  expect(await second.evaluate(() => localStorage.getItem('awg-form-token:AWGGONE1'))).toBeNull()
  await second.getByRole('link', { name: 'Zur Startseite' }).click()
  await atHome(second)
  const third = await context.newPage()
  await start(third)
  await third.goto('/')
  await atHome(third)
})

test('a form that takes no more changes is not something to come back to', async ({ page, context }) => {
  await start(page)
  // AWG0100 is already being painted: its form is closed.
  await page.goto('/form/frm-abs100')
  await expect(page.getByRole('heading', { level: 1, name: 'Angaben können nicht mehr geändert werden' })).toBeVisible()
  // A phone that never held the link does not start holding it now.
  expect(await held(page, 'AWG0100')).toBeNull()
  const second = await context.newPage()
  await start(second)
  await second.goto('/')
  await atHome(second)
  // A phone that opened the form while it was open, and never sent it: one visit to the closed form, then home.
  await hold(second, 'AWG0100', 'frm-abs100', false, 30)
  const third = await context.newPage()
  await start(third)
  await third.goto('/')
  await expect(third).toHaveURL(/\/form\/frm-abs100$/)
  await expect(third.getByRole('heading', { level: 1, name: 'Angaben können nicht mehr geändert werden' })).toBeVisible()
  expect(await held(third, 'AWG0100')).toMatchObject({ token: 'frm-abs100', sent: true })
  const fourth = await context.newPage()
  await start(fourth)
  await fourth.goto('/')
  await atHome(fourth)
})

test('a photo the phone never finishes reading frees the picker and the send button, and says to add it again', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-05T12:00:00Z') })
  await page.addInitScript(() => localStorage.setItem('awg-locale', 'de'))
  await page.goto(`/form/${token}`); await formLoaded(page)
  await page.locator('input[id^="back-"]').fill('Luna')
  // The phone drops the work: the read never answers.
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    const store = window as unknown as { realToPhoto?: typeof api.uploads.toPhoto }
    store.realToPhoto = api.uploads.toPhoto
    // The page reads through the real reader, which takes the signal that stops a photo given up.
    if (api.uploads.toPhoto.length !== 2) throw new Error('toPhoto no longer takes the stop signal')
    api.uploads.toPhoto = (_file: File, signal?: AbortSignal) => { (window as unknown as { photoSignal?: AbortSignal }).photoSignal = signal; return new Promise(() => {}) }
  })
  const add = page.locator('button[id^="photos-"]')
  await page.locator('input[type="file"]').setInputFiles(photo)
  await expect(add).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('input[type="file"]')).toBeDisabled()
  await expect(send(page)).toBeDisabled()
  await page.clock.runFor(41_000)
  await expect(page.getByRole('alert').filter({ hasText: 'Das Foto wurde nicht hinzugefügt. Bitte füge es noch einmal hinzu.' })).toBeVisible()
  await expect(add).toHaveAttribute('aria-disabled', 'false')
  await expect(page.locator('input[type="file"]')).toBeEnabled()
  await expect(send(page)).toBeEnabled()
  // The photo given up was told to stop: it does not go on decoding behind the next try.
  expect(await page.evaluate(() => (window as unknown as { photoSignal?: AbortSignal }).photoSignal?.aborted)).toBe(true)
  // The same photo again, with the phone answering.
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    api.uploads.toPhoto = (window as unknown as { realToPhoto: typeof api.uploads.toPhoto }).realToPhoto
  })
  await page.locator('input[type="file"]').setInputFiles(photo)
  await expect(page.getByRole('img', { name: 'Foto 1 von Luna' })).toBeVisible()
  await expect(page.getByText('Das Foto wurde nicht hinzugefügt.')).toHaveCount(0)
})

test('a tap on "add photo" lands on the file input itself, and closing the picker leaves the focus on the visible button', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('awg-locale', 'de'))
  await page.goto(`/form/${token}`); await formLoaded(page)
  const add = page.locator('button[id^="photos-"]')
  const picker = page.locator('input[type="file"]')
  // The file input lies exactly over the tile: the browser opens the picker, no script does.
  const [tile, over] = [await add.boundingBox(), await picker.boundingBox()]
  expect(over).toEqual(tile)
  expect(await add.evaluate(node => { const box = node.getBoundingClientRect(); return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.matches('input[type="file"]') })).toBe(true)
  // The picker opens again after every cancel, however often.
  for (let round = 0; round < 3; round++) {
    const chooser = page.waitForEvent('filechooser')
    await picker.click(); await chooser
    await picker.dispatchEvent('cancel')
  }
  // Closing the picker leaves the focus on the visible button, not on the input assistive technology cannot see.
  await picker.focus()
  await picker.dispatchEvent('cancel')
  await expect(add).toBeFocused()
  await picker.setInputFiles(photo)
  await expect(page.getByRole('img', { name: /Foto 1 von/ })).toBeVisible()
  await axe(page); await noOverflow(page)
})
