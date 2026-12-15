import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { axe, choose, next, pet } from './helpers'

/**
 * Pre-orders (owner, 2026-12-14): staff set the day painting starts again on the Stock screen. Once the season is
 * full, or staff press "Start now", the public site says the season is sold out, takes orders by Post only and
 * names the month they ship, never a date. The home page hangs a sold-out board on the stall and greets each
 * visitor once with a thank-you pop-up. Painting from Mon 1 Mar 2027: the first parcels leave on Tue 2 Mar.
 */
const copy = {
  de: {
    sign: 'Ausverkauft', cta: 'Für 2027 vorbestellen', seasonCta: 'Online bestellen', close: 'Schließen', track: 'Bestellung verfolgen',
    thanks: 'Sichere dir deine Kugel für 2027',
    body: 'Vielen Dank für alle Bestellungen! Weihnachten 2026 ist ausverkauft. Vorbestellungen verschicke ich ab März 2027.',
    lead: 'Weihnachten 2026 ist ausverkauft. Vorbestellungen verschicke ich ab März 2027.',
    ships: 'ab März 2027', full: 'Vorbestellungen sind derzeit ausgebucht.', christmas: 'Vor Weihnachten', estimate: 'Voraussichtliche Zustellung',
  },
  en: {
    sign: 'Sold out', cta: 'Pre-order for 2027', seasonCta: 'Order online', close: 'Close', track: 'Track my order',
    thanks: "Don't miss yours for 2027",
    body: 'Thank you for all your orders! Christmas 2026 is sold out. Pre-orders ship from March 2027.',
    lead: 'Christmas 2026 is sold out. Pre-orders ship from March 2027.',
    ships: 'from March 2027', full: 'Pre-orders are fully booked right now.', christmas: 'before Christmas', estimate: 'Estimated delivery',
  },
} as const

/** Sets the pre-order day in the demo data, as the Stock screen does, before the page under test loads. */
async function preorderOn(page: Page, locale: 'de' | 'en', now = true) {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
  await page.goto('/impressum')
  await page.evaluate(async startNow => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    await api.prices.setPreorder('2027-03-01', startNow)
  }, now)
}

/** The Post plan the server gives for a pre-order; `available: false` is a fully booked calendar. */
async function quote(page: Page, available: boolean) {
  await page.evaluate(async isAvailable => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    api.shop.shippingQuote = async () => isAvailable
      ? { available: true, collectionDate: '2027-03-02', arrivalFrom: '2027-03-04', arrivalTo: '2027-03-05', preorder: true }
      : { available: false, collectionDate: null, arrivalFrom: null, arrivalTo: null }
  }, available)
}

async function toDelivery(page: Page, available: boolean) {
  await page.goto('/buy')
  await expect(page.locator('fieldset[id^="color-"]')).toBeVisible()
  await quote(page, available)
  await choose(page); await pet(page); await next(page).click()
  await expect(page.locator('#buy-date')).toBeVisible()
}

for (const locale of ['de', 'en'] as const) {
  test(`the home page hangs a sold-out sign on the stall and offers the pre-order (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await page.goto('/')
    await page.getByRole('dialog').getByRole('button', { name: copy[locale].close, exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const sign = page.locator('[data-sold-out-sign]')
    await expect(sign).toBeVisible()
    await expect(sign).toContainText(copy[locale].sign)
    const cta = page.getByRole('link', { name: copy[locale].cta, exact: true })
    await expect(cta).toBeVisible()
    await expect(cta).toHaveAttribute('href', '/buy')
    await expect(page.getByRole('link', { name: copy[locale].seasonCta, exact: true })).toHaveCount(0)
    // The board stays on the stall, and the button keeps its place and size.
    const board = (await sign.boundingBox())!
    const stall = (await page.getByRole('img', { name: new RegExp(copy[locale].sign) }).boundingBox())!
    expect(board.x).toBeGreaterThanOrEqual(stall.x)
    expect(board.x + board.width).toBeLessThanOrEqual(stall.x + stall.width)
    const box = (await cta.boundingBox())!
    const viewport = page.viewportSize()!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
    expect(await cta.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test(`a visitor is greeted once with the thank-you pop-up (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await page.goto('/')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: copy[locale].thanks, exact: true })).toBeVisible()
    await expect(dialog.getByText(copy[locale].body, { exact: true })).toBeVisible()
    // Inside the screen, with both ways on.
    const card = (await dialog.boundingBox())!
    const viewport = page.viewportSize()!
    expect(card.x).toBeGreaterThanOrEqual(0)
    expect(card.x + card.width).toBeLessThanOrEqual(viewport.width)
    expect(card.y + card.height).toBeLessThanOrEqual(viewport.height)
    await expect(dialog.getByRole('button', { name: copy[locale].track, exact: true })).toBeVisible()
    // The pop-up itself: the page behind it is still fading in and is checked by the home page tests.
    const results = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
    expect(results.violations).toEqual([])
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    // Answered: the next visit goes straight to the page.
    await page.goto('/')
    await expect(page.locator('[data-sold-out-sign]')).toBeVisible()
    await expect(dialog).toHaveCount(0)
  })

  test(`the pop-up leads to the pre-order (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await page.goto('/')
    await page.getByRole('dialog').getByRole('link', { name: copy[locale].cta, exact: true }).click()
    await expect(page).toHaveURL(/\/buy$/)
    await expect(page.getByText(copy[locale].lead, { exact: true })).toBeVisible()
  })

  test(`the shop names the month pre-orders ship, no date, and sends them by Post only (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await toDelivery(page, true)
    const postRadio = page.locator('input[name="delivery-kind"][value="post"]')
    await expect(postRadio).toBeChecked()
    await expect(page.locator('input[name="delivery-kind"][value="market"]')).toHaveCount(0)
    await expect(page.locator('#buy-date')).toHaveAttribute('data-selected', 'true')
    await expect(page.locator('#buy-date')).toContainText(copy[locale].ships)
    // The shop collects orders: it promises no arrival dates.
    await expect(page.locator('#buy-date')).not.toContainText(copy[locale].estimate)
    await expect(page.locator('#buy-date')).not.toContainText(/\b[45]\b/)
    await expect(page.locator('#buy-line1')).toBeVisible()
    await axe(page)
  })

  test(`the shop lead says the month pre-orders ship (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await page.goto('/buy')
    await expect(page.getByText(copy[locale].lead, { exact: true })).toBeVisible()
  })

  test(`a fully booked pre-order calendar says so and offers no market pickup (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await toDelivery(page, false)
    const postRadio = page.locator('input[name="delivery-kind"][value="post"]')
    await expect(postRadio).toBeDisabled()
    await expect(postRadio.locator('..')).toContainText(copy[locale].full)
    await expect(page.locator('input[name="delivery-kind"][value="market"]')).toHaveCount(0)
    await expect(page.getByText(copy[locale].christmas, { exact: false })).toHaveCount(0)
  })
}

test('with a pre-order day saved but the season not full, the home page is still the season page', async ({ page }) => {
  await preorderOn(page, 'de', false)
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Online bestellen', exact: true })).toBeVisible()
  await expect(page.locator('[data-sold-out-sign]')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('with pre-order off the home page is the season page', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.goto('/')
  await expect(page.getByText('Christkindlmarkt-Edition 2026', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Online bestellen', exact: true })).toBeVisible()
})

test('staff see pre-orders in their own list, with payment and parcel filters', async ({ page }) => {
  await preorderOn(page, 'en')
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    const photos = (await api.forms.getForm('frm-abs103')).item.photos
    const items = [{ kind: 'custom' as const, withName: false }]
    const shown = await api.shop.shippingQuote(items)
    await api.shop.checkout({ customerName: 'Paula Preorder', email: 'paula@example.com', phone: '+43 660 7654321', deliveryKind: 'post',
      address: { line1: 'Street 1', postalCode: '1010', city: 'Wien' }, preorder: true, expectedShipMonth: shown.collectionDate.slice(0, 7), acceptTerms: true,
      items: [{ ...items[0], size: 'big', color: 'red', finish: 'shiny', petName: 'Luna', photos }] })
    localStorage.setItem('awg-staff-token', 'mock.staff-gaby.preorders-e2e')
    localStorage.setItem('awg-active-market-id', 'mkt-rathaus')
  })
  await page.goto('/staff/preorders')
  await expect(page.getByRole('heading', { name: 'Pre-orders', level: 1 })).toBeVisible()
  const list = page.getByRole('list', { name: 'Pre-orders', exact: true })
  await expect(list.getByRole('link')).toHaveCount(1)
  await expect(list).toContainText('Paula Preorder')
  await expect(list).toContainText('Ships March 2027')
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/preorders-${test.info().project.name}.png` })
  // The season's sales are not pre-orders; in Sales the pre-order is named as one.
  await page.goto('/staff/sales?q=Paula')
  await expect(page.getByRole('list', { name: 'Sales results' })).toContainText('Web shop · Pre-order')
  await page.goto('/staff/preorders?handover=sent')
  await expect(page.getByRole('status').filter({ hasText: 'No pre-orders match these filters.' })).toBeVisible()
  await page.goto('/staff/preorders?handover=open')
  await expect(list.getByRole('link')).toHaveCount(1)
  if (!await page.getByLabel('Parcel', { exact: true }).isVisible()) await page.getByRole('button', { name: /^Filters/ }).click()
  await expect(page.getByLabel('Parcel', { exact: true })).toHaveValue('open')
  await expect(page.getByLabel('Source', { exact: true })).toHaveCount(0)
  await list.getByRole('link').click()
  await expect(page.getByText('Pre-order', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Pre-orders' })).toBeVisible()
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/preorder-order-${test.info().project.name}.png` })
  await axe(page)
})
