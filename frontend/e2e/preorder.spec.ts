import { test, expect, type Page } from '@playwright/test'
import { axe, choose, next, pet } from './helpers'

/**
 * Pre-order mode (owner, 2026-12-14): staff set the day painting starts again on the Stock screen. The public site
 * then says the season is sold out, takes orders by Post only and names the first delivery day.
 * Painting from Mon 18 Jan 2027: collected Tue 19 Jan, first arrival Thu 21 Jan.
 */
const copy = {
  de: {
    soldOut: 'Weihnachten 2026 ausverkauft', cta: 'Für 2027 vorbestellen', seasonCta: 'Online bestellen',
    lead: /^Weihnachten 2026 ist ausverkauft\. Vorbestellungen werden ab 21\. J[aä]n\.? 2027 geliefert\.$/,
    full: 'Vorbestellungen sind derzeit ausgebucht.', christmas: 'Vor Weihnachten',
  },
  en: {
    soldOut: 'Christmas 2026 sold out', cta: 'Pre-order for 2027', seasonCta: 'Order online',
    lead: /^Christmas 2026 is sold out\. Pre-orders are delivered from 21 Jan 2027\.$/,
    full: 'Pre-orders are fully booked right now.', christmas: 'before Christmas',
  },
} as const

/** Turns pre-order on in the demo data, as the Stock screen does, before the page under test loads. */
async function preorderOn(page: Page, locale: 'de' | 'en') {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
  await page.goto('/impressum')
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    await api.prices.setPreorder('2027-01-18')
  })
}

/** The Post estimate the server gives for a pre-order; `available: false` is a fully booked calendar. */
async function quote(page: Page, available: boolean) {
  await page.evaluate(async isAvailable => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    api.shop.shippingQuote = async () => isAvailable
      ? { available: true, collectionDate: '2027-01-19', arrivalFrom: '2027-01-21', arrivalTo: '2027-01-22' }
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
    // The button keeps its place and size: nothing is cut off or pushed sideways.
    const box = (await cta.boundingBox())!
    const viewport = page.viewportSize()!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
    expect(await cta.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test(`the shop names the first delivery day and sends pre-orders by Post only (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await toDelivery(page, true)
    const postRadio = page.locator('input[name="delivery-kind"][value="post"]')
    await expect(postRadio).toBeChecked()
    await expect(page.locator('input[name="delivery-kind"][value="market"]')).toHaveCount(0)
    await expect(page.locator('#buy-date')).toHaveAttribute('data-selected', 'true')
    await expect(page.locator('#buy-date')).toContainText('21')
    await expect(page.locator('#buy-line1')).toBeVisible()
    await axe(page)
  })

  test(`the shop lead says from when pre-orders are delivered (${locale})`, async ({ page }) => {
    await preorderOn(page, locale)
    await page.goto('/buy')
    await expect(page.getByText(copy[locale].lead)).toBeVisible()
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

test('with pre-order off the home page is the season page', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-14T12:00:00Z'))
  await page.goto('/')
  await expect(page.getByText('Christkindlmarkt-Edition 2026', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Online bestellen', exact: true })).toBeVisible()
})
