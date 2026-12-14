import { test, expect, type Page } from '@playwright/test'
import { axe, choose, next, pet } from './helpers'

/**
 * Pre-orders (owner, 2026-12-14): staff set the day painting starts again on the Stock screen. Once the season is
 * full, or staff press "Start now", the public site says the season is sold out, takes orders by Post only and
 * names the month they ship, never a date. Painting from Mon 1 Mar 2027: the first parcels leave on Tue 2 Mar.
 */
const copy = {
  de: {
    soldOut: 'Weihnachten 2026 ausverkauft', cta: 'Jetzt vorbestellen', seasonCta: 'Online bestellen',
    thanks: 'Vielen Dank für alle Bestellungen! Vorbestellungen verschicke ich ab März 2027.',
    lead: 'Weihnachten 2026 ist ausverkauft. Vorbestellungen verschicke ich ab März 2027.',
    ships: 'ab März 2027', full: 'Vorbestellungen sind derzeit ausgebucht.', christmas: 'Vor Weihnachten', estimate: 'Voraussichtliche Zustellung',
  },
  en: {
    soldOut: 'Christmas 2026 sold out', cta: 'Pre-order now', seasonCta: 'Order online',
    thanks: 'Thank you for all your orders! Pre-orders ship from March 2027.',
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
  test(`the home page says sold out and offers the pre-order (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await page.goto('/')
    await expect(page.getByText(copy[locale].soldOut, { exact: true })).toBeVisible()
    const cta = page.getByRole('link', { name: copy[locale].cta, exact: true })
    await expect(cta).toBeVisible()
    await expect(cta).toHaveAttribute('href', '/buy')
    await expect(page.getByRole('link', { name: copy[locale].seasonCta, exact: true })).toHaveCount(0)
    // The thank-you stands in the countdown's place and stays inside the screen.
    const thanks = page.getByText(copy[locale].thanks, { exact: true })
    await expect(thanks).toBeVisible()
    await expect(page.getByRole('timer')).toHaveCount(0)
    const note = (await thanks.boundingBox())!
    expect(note.x).toBeGreaterThanOrEqual(0)
    expect(note.x + note.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    // The order button is fully on screen without scrolling, as in the season.
    expect((await page.getByRole('link', { name: copy[locale].cta, exact: true }).boundingBox())!.y).toBeGreaterThan(note.y + note.height)
    // The button keeps its place and size: nothing is cut off or pushed sideways.
    const box = (await cta.boundingBox())!
    const viewport = page.viewportSize()!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
    expect(await cta.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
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
  await expect(page.getByText(copy.de.soldOut, { exact: true })).toHaveCount(0)
})

test('with pre-order off the home page is the season page', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.goto('/')
  await expect(page.getByText('Christkindlmarkt-Edition 2026', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Online bestellen', exact: true })).toBeVisible()
})
