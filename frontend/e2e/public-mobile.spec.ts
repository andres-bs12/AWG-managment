import { test, expect, type Locator, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { choose, chooseFirstDate, next, open, photo, screenshotPng } from './helpers'
import { DEFAULT_BACK_NAME_MAX } from '../src/lib/paintedName'

// Scroll-geometry checks are timing-sensitive: this file runs its tests in order even with
// fullyParallel, so sibling pages do not compete for the CPU while scroll positions settle.
test.describe.configure({ mode: 'default' })

// Linux WebKit's isMobile emulation (CI, not macOS WebKit or iOS Safari) loses track of the
// scroll offset when the document shrinks below the current scroll position (step change,
// added or removed ornament): the page renders at scrollY, but scrollTo, scrollIntoView and
// Playwright's own click scrolling act on a hidden offset that is off by up to the old
// position, so taps miss and the action row is never scrolled into view. The offset only
// resyncs when the hidden position hits 0, so do exactly that on every shrink and return to
// the rendered position: the user sees the same frame, and later scrolls land where asked.
test.beforeEach(async ({ page, browserName, isMobile }) => {
  if (browserName !== 'webkit' || !isMobile || process.platform !== 'linux') return
  await page.addInitScript(() => {
    let height = 0
    const watch = () => new ResizeObserver(() => {
      const next = document.documentElement.scrollHeight
      if (next < height) {
        const y = window.scrollY
        window.scrollTo(0, next)
        window.scrollTo(0, 0)
        window.scrollTo(0, y)
      }
      height = next
    }).observe(document.documentElement)
    if (document.documentElement) watch()
    else document.addEventListener('DOMContentLoaded', watch, { once: true })
  })
})

/** Check actual geometry, including overflow ancestors; visibility alone misses clipped buttons. */
async function insideViewport(target: Locator) {
  await expect(target).toBeVisible()
  await expect.poll(() => target.evaluate(node => {
    const box = node.getBoundingClientRect()
    if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) return false
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent), bounds = parent.getBoundingClientRect()
      if (/(hidden|clip|auto|scroll)/.test(css.overflowX) && (box.left < bounds.left || box.right > bounds.right)) return false
      if (/(hidden|clip|auto|scroll)/.test(css.overflowY) && (box.top < bounds.top || box.bottom > bounds.bottom)) return false
    }
    return true
  })).toBe(true)
}
async function documentLayout(page: Page) {
  expect(await page.evaluate(() => {
    const shell = document.querySelector('[data-public-shell]')!
    return document.scrollingElement === document.documentElement
      && document.documentElement.scrollWidth <= innerWidth
      && !/(auto|scroll|hidden)/.test(getComputedStyle(shell).overflowY)
  })).toBe(true)
  const clipped = await page.locator('main button, main a, main input:not([type=file]), main select, main textarea').evaluateAll(nodes => nodes.flatMap(node => {
    if (!node.getClientRects().length) return []
    const box = node.getBoundingClientRect()
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent), bounds = parent.getBoundingClientRect()
      if ((/(hidden|clip)/.test(css.overflowX) && (box.left < bounds.left || box.right > bounds.right))
        || (/(hidden|clip)/.test(css.overflowY) && (box.top < bounds.top || box.bottom > bounds.bottom))) return [node.id || node.textContent?.trim()]
    }
    return []
  }))
  expect(clipped).toEqual([])
}
/** The action row is never sticky: it is the card's last row, reached by scrolling, never clipped. */
async function actions(page: Page) {
  const bar = page.locator('[data-public-actions]')
  await expect(bar).toHaveCSS('position', 'static')
  // scrollIntoViewIfNeeded accepts a fractional overhang (Chromium at 412 px left the bar's
  // bottom 0.4 px below the viewport); centring scrolls by whole pixels with room to spare.
  await bar.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await insideViewport(bar)
  await insideViewport(page.locator('form button[type=submit]'))
  expect(await bar.evaluate(node => node.getBoundingClientRect().bottom <= node.closest('[data-public-page]')!.getBoundingClientRect().bottom + 0.5)).toBe(true)
  await documentLayout(page)
}
async function scrollCard(page: Page) {
  // Geometry must hold during ordinary finger scrolling, with no focused control to repair it.
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur())
  for (const fraction of [0, 0.35, 0.7, 1]) {
    const start = await page.evaluate(fraction => {
      const card = document.querySelector('[data-public-page]')!
      window.scrollTo(0, Math.max(0, card.getBoundingClientRect().top + scrollY + card.clientHeight * fraction - innerHeight))
      return document.querySelector('[data-public-actions]')!.getBoundingClientRect().top + scrollY
    }, fraction)
    // The bar keeps its document position however far the page is scrolled.
    expect(await page.evaluate(() => document.querySelector('[data-public-actions]')!.getBoundingClientRect().top + scrollY)).toBeCloseTo(start, 0)
    await expect(page.locator('[data-public-actions]')).toHaveCSS('position', 'static')
    await documentLayout(page)
  }
  await actions(page)
}
/** Record the scroll position and the field's top for every typed letter, after the focus scroll settled. */
async function typeAndTrack(page: Page, field: Locator, letters: string) {
  // Start with the field low on the screen, where a keyboard would cover it.
  await field.evaluate(node => window.scrollTo(0, Math.max(0, node.getBoundingClientRect().top + scrollY - innerHeight + node.getBoundingClientRect().height + 8)))
  await field.tap()
  await expect(field).toBeFocused()
  const sample = () => field.evaluate(node => new Promise<[number, number]>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve([window.scrollY, node.getBoundingClientRect().top])))))
  let settled = await sample()
  await expect.poll(async () => { const previous = settled; settled = await sample(); return previous[0] === settled[0] && previous[1] === settled[1] }).toBe(true)
  const positions: [number, number][] = []
  for (const letter of letters) {
    await page.keyboard.type(letter)
    positions.push(await sample())
  }
  await expect(field).toHaveValue(new RegExp(`^${letters}$`, 'i'))
  for (const [scroll, top] of positions) {
    expect(Math.abs(scroll - settled[0])).toBeLessThanOrEqual(1)
    expect(Math.abs(top - settled[1])).toBeLessThanOrEqual(1)
  }
}
async function fillContact(page: Page) {
  for (const [id, value] of Object.entries({ 'buy-name': 'Alex Example', 'buy-email': 'alex@example.com', 'buy-phone': '123456789', 'buy-line1': 'Street 1', 'buy-postal': '1010', 'buy-city': 'Wien' })) {
    const field = page.locator(`#${id}`)
    if (await field.count()) await field.fill(value)
  }
}
const nameOption = (page: Page, withName = true) => page.getByRole('radio', { name: withName ? /^(Ja|Yes),/ : /^(Nein|No)$/ })
const back = (page: Page) => page.locator('form').getByRole('button', { name: /^(Zurück|Back)$/ })
const tile = (page: Page, name: string) => page.locator('[data-ornament] > button[aria-current], [data-ornament] > button[data-selected]').filter({ hasText: name })
const total = (page: Page) => page.locator('form [data-buy-total]:visible .visually-hidden')

async function namedDesign(page: Page, name = 'Luna') {
  await choose(page)
  await nameOption(page).check()
  await page.locator('input[id^="back-"]').fill(name)
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.getByRole('img', { name: new RegExp(`^(Foto|Photo) 1 (von|of) ${name}$`) })).toBeVisible()
}

for (const locale of ['de', 'en'] as const) {
  test(`Home shows both complete CTAs before scrolling (${locale})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
    await page.goto('/')
    const curtain = page.locator('[class*="curtain"]')
    if (await curtain.count()) await page.keyboard.press('Escape')
    await expect(curtain).toHaveCount(0)
    await insideViewport(page.getByRole('button', { name: locale === 'de' ? /Bestellung verfolgen/ : /Track my order/ }))
    await insideViewport(page.locator('a[href="/buy"]'))
    await documentLayout(page)
  })

  for (const pickup of [false, true]) test(`all three buy screens stay usable (${locale}, ${pickup ? 'pickup' : 'Vienna'})`, async ({ page }) => {
    await open(page, locale)
    await actions(page)
    await expect(page.locator('form nav ol > li')).toHaveCount(3)
    await choose(page)
    // Colour, finish, optional name and photos share one page on every viewport.
    await expect(page.locator('input[type=file]')).toHaveCount(1)
    await expect(page.locator('input[id^="pet-"]')).toHaveCount(0)
    await nameOption(page).check()
    const name = page.locator('input[id^="back-"]')
    await expect(name).toHaveAttribute('maxlength', String(DEFAULT_BACK_NAME_MAX))
    await name.fill('L')
    await name.press('Backspace')
    await expect(name).toHaveValue('')
    await next(page).click()
    await expect(name).toBeFocused()
    await expect(page.locator('[id^="back-"][id$="-error"]')).toBeVisible()
    await expect(page.locator('[id^="pet-"][id$="-error"]')).toHaveCount(0)
    await name.fill('Luna')
    await page.locator('input[type=file]').setInputFiles(photo)
    await expect(page.getByRole('img', { name: /^(Foto|Photo) 1 (von|of) Luna$/ })).toBeVisible()
    await next(page).click()
    await expect(page.locator('#buy-date')).toBeVisible()
    await expect(page.locator('#buy-name')).toBeVisible()
    await scrollCard(page)
    if (pickup) {
      await page.locator('input[name="delivery-kind"][value="market"]').check()
      await page.locator('input[name="pickup-day"]').first().check()
      await page.locator('input[name="pickup-time"]').first().check()
    } else await chooseFirstDate(page)
    await expect(page.locator('#buy-line1')).toHaveCount(pickup ? 0 : 1)
    await fillContact(page)
    await next(page).click()
    await expect(page.locator('#buy-terms')).toBeVisible()
    await scrollCard(page)
    // Browser history has one delivery/contact screen between design and review.
    await page.goBack()
    await expect(page.locator('#buy-name')).toHaveValue('Alex Example')
    await expect(page.locator('#buy-date')).toBeVisible()
    await page.goBack()
    await expect(page.locator('fieldset[id^="color-"]')).toBeVisible()
    await expect(name).toHaveValue('Luna')
    await page.goForward()
    await expect(page.locator('#buy-name')).toHaveValue('Alex Example')
    await page.goForward()
    await expect(page.locator('#buy-terms')).toBeVisible()
    await actions(page)
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('awg-buy-draft')!).items[0])).toMatchObject({ petName: 'Luna', backName: 'Luna' })
    await page.getByRole('button', { name: locale === 'de' ? 'Kontakt ändern' : 'Change contact', exact: true }).click()
    await expect(page.locator('#buy-name')).toBeFocused()
    await next(page).click()
    await expect(page.locator('#buy-terms')).toBeVisible()
    await page.getByRole('button', { name: locale === 'de' ? 'Lieferung ändern' : 'Change delivery', exact: true }).click()
    // Back abandons the direct return to review: design → delivery/contact → review.
    await back(page).click()
    await expect(page.locator('fieldset[id^="color-"]')).toBeVisible()
    await next(page).click()
    await expect(page.locator('#buy-date')).toBeVisible()
    await expect(page.locator('#buy-name')).toHaveValue('Alex Example')
    await next(page).click()
    await expect(page.locator('#buy-terms')).toBeVisible()
  })

  test(`QR form is one screen with the paid back name and its single send button reachable (${locale})`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-05T12:00:00Z'))
    await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
    await page.goto('/form/frm-wait')
    await expect(page.locator('#form-heading')).toBeVisible()
    await expect(page.locator('form button[type=submit]')).toBeVisible()
    await scrollCard(page)
    await expect(page.locator('[data-preview="static"]')).toBeVisible()
    await expect(page.locator('form button[type=submit]')).toHaveCount(1)
    await expect(next(page)).toHaveCount(0)
    await expect(page.locator('input[id^="pet-"]')).toHaveCount(0)
    await expect(page.locator('input[id^="back-"]')).toHaveCount(1)
    await page.locator('input[type=file]').setInputFiles(photo)
    await page.locator('input[id^="back-"]').fill('Luna')
    await expect(page.getByRole('img', { name: /^(Foto|Photo) 1 (von|of) Luna$/ })).toBeVisible()
    await page.locator('#form-name').fill('Test Customer')
    await page.locator('#form-email').fill('test@example.com')
    await page.locator('#form-phone').fill('123456789')
    await expect(page.locator('input[id^="pet-"]')).toHaveCount(0)
    await scrollCard(page)
    await page.locator('form button[type=submit]').click()
    await expect(page).toHaveURL(/\/track\/AWG0000$/)
    await documentLayout(page)
  })

  test(`public route sweep has document scrolling and reachable footer (${locale})`, async ({ page }) => {
    await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
    for (const route of ['/buy/thanks', '/track', '/track/AWG0000', '/track/AWG0103', '/form/invalid', '/impressum', '/agb', '/datenschutz', '/waitlist/confirm', '/waitlist/unsubscribe']) {
      await page.goto(route)
      // A bare /track opens the code dialog first; the page card appears once it is dismissed.
      if (route === '/track') {
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.getByRole('dialog').getByRole('textbox').press('Escape')
      }
      await expect(page.locator('main h1').first()).toBeVisible()
      await documentLayout(page)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await insideViewport(page.locator('footer a[href="/datenschutz"]'))
    }
  })
}

test('five ornaments keep named tiles, active preview, totals, removal and cross-item validation', async ({ page }) => {
  await open(page, 'en')
  // Provide five of each variant independently of demo stock distribution.
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    for (const row of await api.inventory.list()) if (row.kind === 'custom') await api.inventory.update(row.id, 5, row.quantity)
  })
  await page.reload()
  const config = await page.evaluate(async () => { const path = '/src/api/client.ts'; const { api } = await import(path); return api.shop.getConfig() })
  const money = (value: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(value)
  for (const [index, name] of ['Luna', 'Milo', 'Otto', 'Nala', 'Pip'].entries()) {
    if (index) await page.locator('#buy-add').click()
    await namedDesign(page, name)
    if (index) await expect(tile(page, name)).toHaveAttribute('aria-current', 'true')
    else await expect(page.locator('[data-ornament]')).toHaveCount(0)
    await actions(page)
    await expect(total(page)).toHaveText(money((index + 1) * (config.customPrice + config.nameExtra)))
  }
  await expect(page.locator('[data-ornament]')).toHaveCount(5)
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(page.locator('#buy-add')).toBeEnabled()
  await expect(page.locator('#buy-add')).toHaveAccessibleName('Add another ornament')
  for (const name of ['Luna', 'Milo', 'Otto', 'Nala', 'Pip']) {
    await tile(page, name).click()
    await expect(tile(page, name)).toHaveAttribute('aria-current', 'true')
    await expect(page.locator('[data-public-preview] [role="img"]')).toHaveAttribute('aria-label', new RegExp(name))
    await expect(page.locator('input[id^="back-"]')).toHaveValue(name)
    await documentLayout(page)
  }
  // Validate all ornaments from the final editor and focus the first incomplete one.
  await tile(page, 'Milo').click()
  await page.getByRole('button', { name: /Remove photo/ }).click()
  await tile(page, 'Pip').click()
  await next(page).click()
  await expect(tile(page, 'Milo')).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('button[id^="photos-"]')).toBeFocused()
  await page.locator('input[type=file]').setInputFiles(photo)
  await next(page).click()
  await chooseFirstDate(page)
  await fillContact(page)
  await next(page).click()
  await expect(page.locator('[data-preview="static"]')).toHaveCount(5)
  await scrollCard(page)
  await page.getByRole('button', { name: 'Change ornament Pip', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Ornament 5 – Pip', exact: true }).click()
  await expect(page.locator('[data-ornament]')).toHaveCount(4)
  await expect(total(page)).toHaveText(money(4 * (config.customPrice + config.nameExtra)))
  await actions(page)
})

test('an ornament without a paid name reaches review without a pet-name field', async ({ page }) => {
  await open(page, 'en')
  await choose(page)
  await nameOption(page).check()
  await page.locator('input[id^="back-"]').fill('Luna')
  await nameOption(page, false).check()
  await expect(page.locator('input[id^="back-"], input[id^="pet-"]')).toHaveCount(0)
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.getByRole('img', { name: /^Photo 1 of / })).toBeVisible()
  await next(page).click()
  await chooseFirstDate(page)
  await fillContact(page)
  await next(page).click()
  await expect(page.locator('#buy-terms')).toBeVisible()
  const item = await page.evaluate(() => JSON.parse(sessionStorage.getItem('awg-buy-draft')!).items[0])
  expect(item).toMatchObject({ withName: false, petName: '' })
  await scrollCard(page)
})

test('server field rejections reopen the shared delivery/contact screen and focus the field', async ({ page }) => {
  await open(page, 'en')
  await namedDesign(page)
  await next(page).click()
  await chooseFirstDate(page)
  await fillContact(page)
  await next(page).click()
  await page.locator('#buy-terms').check()
  for (const field of ['address.postalCode', 'delivery']) {
    await page.evaluate(async field => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      api.shop.checkout = async () => { throw { status: 400, code: field === 'delivery' ? 'SHIPPING_WINDOW_CHANGED' : 'POSTAL_INVALID', field } }
    }, field)
    await page.locator('form button[type=submit]').click()
    const id = field === 'delivery' ? '#buy-date' : '#buy-postal'
    await expect(page.locator(id)).toBeFocused()
    await expect(page.locator(`${id}-error`)).toBeVisible()
    await expect(page.locator('#buy-name')).toHaveValue('Alex Example')
    if (field !== 'delivery') await page.locator(id).fill('1010')
    await next(page).click()
    await expect(page.locator('#buy-terms')).toBeChecked()
  }
})

test('short landscape keeps the in-flow actions reachable while focus moves through the design', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await open(page, 'en')
  const bar = page.locator('[data-public-actions]')
  await expect(bar).toHaveCSS('position', 'static')
  await page.getByRole('radio', { name: 'Red', exact: true }).focus()
  await expect(bar).toHaveCSS('position', 'static')
  await choose(page)
  await nameOption(page).focus()
  await expect(bar).toHaveCSS('position', 'static')
  await nameOption(page).check()
  await expect(page.locator('input[id^="back-"]')).toBeVisible()
  await actions(page)
})

test('typing the back name keeps the page still (/buy, one and two ornaments, and /form)', async ({ page }) => {
  await open(page, 'en')
  await choose(page)
  await nameOption(page).check()
  await typeAndTrack(page, page.locator('input[id^="back-"]'), 'luna')
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.getByRole('img', { name: /^Photo 1 of Luna$/ })).toBeVisible()
  // With two ornaments the picker tiles and the sticky editor strip show the name as it is typed.
  await page.locator('#buy-add').click()
  await choose(page)
  await nameOption(page).check()
  await typeAndTrack(page, page.locator('input[id^="back-"]'), 'milo')
  await page.goto('/form/frm-wait')
  await expect(page.locator('#form-heading')).toBeVisible()
  await page.locator('input[id^="back-"]').first().fill('')
  await typeAndTrack(page, page.locator('input[id^="back-"]').first(), 'otto')
})

// Incident of 2026-12-05, on an iPhone: this runs in WebKit, the engine the customer had.
// PW_REAL_PHOTO=/path/to/IMG_0000.PNG checks a real phone file locally (a customer's photo is never committed).
test('a phone screenshot of a photo is taken by the QR form, whatever it weighs', async ({ page }, testInfo) => {
  // The picture pipeline does not depend on the screen size: one WebKit phone and the Chromium one are enough.
  test.skip(!['phone-393x852', 'phone-412x780'].includes(testInfo.project.name), 'one WebKit and one Chromium phone')
  // Building and redrawing a 20 MB picture takes seconds; several at once on a cold server pass the usual 30 s.
  test.slow()
  const file = process.env.PW_REAL_PHOTO ? await readFile(process.env.PW_REAL_PHOTO) : screenshotPng()
  expect(file.length).toBeGreaterThan(10 * 1024 * 1024)
  await open(page)
  await page.goto('/form/frm-wait')
  await expect(page.locator('#form-heading')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles({ name: 'IMG_7979.PNG', mimeType: 'image/png', buffer: file })
  const tile = page.getByRole('img', { name: /^Foto 1 von/ })
  await expect(tile).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  const kept = await tile.evaluate((img: HTMLImageElement) => ({ type: img.src.slice(0, 23), bytes: Math.round((img.src.length - 23) * 3 / 4), edge: Math.max(img.naturalWidth, img.naturalHeight) }))
  expect(kept.type).toBe('data:image/jpeg;base64,')
  expect(kept.bytes).toBeLessThanOrEqual(1_000_000)
  expect(kept.edge).toBe(2400)
  testInfo.annotations.push({ type: 'photo', description: `${file.length} bytes in, ${kept.bytes} bytes sent` })
})
