import { expect, test, type Page } from '@playwright/test'
import { axe } from './helpers'

async function signIn(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-28T15:00:00+01:00'))
  await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-rathaus'))
  await page.goto('/staff/sales/new')
  await page.getByLabel('Email', { exact: true }).fill('gaby@artwithgab.com')
  await page.getByLabel('Password', { exact: true }).fill('gaby')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

async function pick(page: Page, n: number, id: string) {
  await page.getByRole('button', { name: /Add finished/ }).click()
  const picker = page.getByRole('heading', { name: new RegExp(`^Finished ${n}`) }).locator('xpath=ancestor::article[1]')
  await picker.getByRole('searchbox', { name: 'Search inventory ID' }).fill(id)
  await picker.getByRole('button', { name: new RegExp(`^${id} ·`) }).click()
}

test('staff sells three ready pieces for a discounted total', async ({ page }) => {
  await signIn(page)
  await pick(page, 1, 'RM01')
  await pick(page, 2, 'RM02')
  await pick(page, 3, 'RM03')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()

  await expect(page.getByText(/List price/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Give a discount', exact: true }).click()
  const price = page.getByLabel('Sale price for the whole order (€)')
  await expect(price).toBeFocused()
  await price.fill('500')
  await expect(page.getByText(/Enter less than the list price/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeDisabled()
  await price.fill('90')
  await expect(page.getByText(/discount/).first()).toBeVisible()
  await expect(page.locator('[data-staff-actions]')).toContainText('Total · discounted')
  await expect(page.locator('[data-staff-actions]')).toContainText('90')
  // The order summary adds up to the same charged total: list price, discount, total (never the list total alone).
  const summary = page.getByRole('complementary').filter({ hasText: 'Order summary' })
  await expect(summary).toContainText('List price')
  await expect(summary).toContainText(/Discount\s*−€/)
  if (page.viewportSize()!.width >= 1024) await expect(summary.getByText('€90.00', { exact: true })).toBeVisible()
  if (process.env.PW_DISCOUNT_SHOTS) await page.screenshot({ path: `${process.env.PW_DISCOUNT_SHOTS}/discount-${test.info().project.name}.png`, animations: 'disabled' })
  await axe(page)

  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  const done = page.getByRole('status').filter({ hasText: /AWG/ })
  await expect(done).toContainText('€90.00')
  await expect(done).toContainText('received · Cash')
  if (process.env.PW_DISCOUNT_SHOTS) await page.screenshot({ path: `${process.env.PW_DISCOUNT_SHOTS}/discount-done-${test.info().project.name}.png`, animations: 'disabled' })

  // The customer's Track page lists the pieces at list price, so the discount is its own line and the receipt adds up.
  const code = (await done.textContent())!.match(/AWG[0-9A-Z]+/)![0]
  await page.addInitScript(() => localStorage.setItem('awg-locale', 'de'))
  await page.goto(`/track/${code}`)
  const discount = page.locator('[data-receipt-discount]')
  await expect(discount).toContainText('Rabatt')
  await expect(discount).toContainText('−')
  await expect(page.getByLabel('Diese Bestellung enthält')).toContainText('90,00')
  if (process.env.PW_DISCOUNT_SHOTS) await page.getByLabel('Diese Bestellung enthält').screenshot({ path: `${process.env.PW_DISCOUNT_SHOTS}/discount-track-${test.info().project.name}.png`, animations: 'disabled' })
})

test('a discount never carries over silently when the order changes', async ({ page }) => {
  await signIn(page)
  await pick(page, 1, 'RM01')
  await pick(page, 2, 'RM02')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Give a discount', exact: true }).click()
  const price = page.getByLabel('Sale price for the whole order (€)')
  // A typo keeps Done disabled.
  await price.fill('6O')
  await expect(page.getByText('Enter a price in euros.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeDisabled()
  await price.fill('60')
  await expect(page.locator('[data-staff-actions]')).toContainText('Total · discounted')

  // Adding a piece changes the list price: the old sale price must be entered again.
  await page.getByRole('button', { name: 'Back to items', exact: true }).click()
  await pick(page, 3, 'RM03')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByText(/The order changed: the list price is now/)).toBeVisible()
  await expect(page.locator('[data-staff-actions]')).not.toContainText('discounted')
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeDisabled()
  await page.getByLabel('Sale price for the whole order (€)').fill('90')
  await expect(page.locator('[data-staff-actions]')).toContainText('Total · discounted')
})

test('staff changes the price of a past sale after confirming', async ({ page }) => {
  await signIn(page)
  await pick(page, 1, 'RM01')
  await pick(page, 2, 'RM02')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByRole('link', { name: 'Open order', exact: true }).click()

  const payment = page.getByRole('region', { name: 'Payment' })
  // «Change» sits beside the total in the summary; the Payment panel does not repeat it.
  await expect(payment.getByRole('button', { name: /Change price/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Change price', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Change price?' })
  await expect(dialog.getByRole('button', { name: 'Change price', exact: true })).toBeDisabled()
  await dialog.getByLabel('New total (€)').fill('60')
  await expect(dialog).toContainText('€70.00')
  await expect(dialog).toContainText('€60.00')
  if (process.env.PW_DISCOUNT_SHOTS) await page.screenshot({ path: `${process.env.PW_DISCOUNT_SHOTS}/change-price-${test.info().project.name}.png`, animations: 'disabled' })
  await dialog.getByRole('button', { name: 'Change price', exact: true }).click()
  await expect(payment).toContainText('List price')
  await expect(payment).toContainText('−€10.00')
  await expect(payment.locator('dl')).toContainText('€60.00')
  if (process.env.PW_DISCOUNT_SHOTS) await page.screenshot({ path: `${process.env.PW_DISCOUNT_SHOTS}/changed-price-${test.info().project.name}.png`, animations: 'disabled', fullPage: true })
})

test('a ready-made sale shows no painting controls and can move to another market', async ({ page }) => {
  await signIn(page)
  await pick(page, 1, 'RM01')
  await pick(page, 2, 'RM02')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByRole('link', { name: 'Open order', exact: true }).click()

  // Ready-made pieces: no Production section and no per-piece handover; the Pickup panel owns the one button.
  await expect(page.getByRole('region', { name: 'Production' })).toHaveCount(0)
  await expect(page.getByText('No reference photo')).toHaveCount(0)
  await expect(page.getByRole('article', { name: /RM01/ }).getByRole('button')).toHaveCount(0)
  // Handed over at the sale: one undo, at the bottom.
  await expect(page.getByRole('button', { name: 'Undo handover', exact: true })).toHaveCount(1)

  // The top summary says it at a glance: picked up, and the market the sale counts for, each in its own cell.
  await expect(page.getByText('Picked up', { exact: true })).toBeVisible()
  // The handover shows its real day and time, never the market's opening hours.
  await expect(page.getByText(/^Rathausplatz · \w{3},? \d{1,2} \w{3} · \d{2}:\d{2}$/)).toBeVisible()
  await expect(page.getByText('Sold at', { exact: true })).toHaveCount(1)
  // How it was paid sits with the payment state; no «Stall order» line (the Sold at cell already says where).
  await expect(page.getByRole('region', { name: 'Payment' })).toContainText('Paid · Cash')
  await expect(page.getByText(/Stall order/)).toHaveCount(0)
  // Taken away on the spot: nothing for the customer to track, and no contact panel without contact data.
  await expect(page.getByRole('link', { name: /View customer tracking/ })).toHaveCount(0)
  await expect(page.getByText('Customer contact', { exact: true })).toHaveCount(0)
  await expect(page.locator('summary', { hasText: 'Sold at' })).toHaveCount(0)
  // Sold at: move the sale to the other stall open that day.
  await page.getByRole('button', { name: 'Change market', exact: true }).click()
  const soldAt = page.getByRole('dialog', { name: 'Sold at', exact: true })
  await soldAt.getByLabel(/Market open on/).selectOption({ label: 'Christkindlmarkt Spittelberg' })
  await soldAt.getByRole('button', { name: 'Save market', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Market changed.' })).toBeVisible()
  await expect(soldAt).toHaveCount(0)
  await expect(page.getByText('Christkindlmarkt Spittelberg', { exact: true })).toBeVisible()
})
