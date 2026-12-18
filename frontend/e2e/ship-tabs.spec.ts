import { test, expect } from '@playwright/test'
import { axe } from './helpers'
import { httpFixture, signedIn, today } from './staff-fixture'

// Deliveries → Post: To ship / Sent / Delivered with post.at states (owner, 2026-12-18).
const row = (over: Record<string, unknown>) => ({
  orderId: 'order-review', code: 'AWGREVIEW', customerName: 'Alex Review', ornaments: 1, city: '8010 Graz', sentOn: today,
  trackingNumber: '1801213003485420122010', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420122010',
  statusKey: null, status: null, statusPlace: null, statusAt: null, checkedAt: null, deliveredAt: null, attention: false, ...over,
})

test('Sent and Delivered list parcels with their post.at state, and Check now asks post.at', async ({ page }) => {
  await httpFixture(page)
  let checks = 0
  const body = () => ({
    today,
    lateToShip: 2,
    checkedAt: checks ? `${today}T12:00:00Z` : null,
    sent: [
      row({ orderId: 'o-1', code: 'AWGPICKUP', customerName: 'Petra', statusKey: 'readyForPickUp', status: 'At the post office', statusPlace: 'PLZ 1210', statusAt: '2026-12-16T16:55:00Z', attention: true }),
      row({ orderId: 'o-2', code: 'AWGNONUM', customerName: 'Elena', trackingNumber: null, trackingUrl: null, attention: true }),
      row({ orderId: 'o-3', code: 'AWGMOVING', customerName: 'Maria', statusKey: 'inDistribution', status: 'On the way', statusPlace: 'Logistikzentrum Wien', statusAt: '2026-12-18T07:53:00Z' }),
    ],
    delivered: [row({ orderId: 'o-4', code: 'AWGDONE', customerName: 'Jakob', statusKey: 'delivered', status: 'Delivered', statusPlace: 'PLZ 1130', deliveredAt: '2026-12-16T15:17:00Z' })],
  })
  await page.route('**/api/shipments', route => route.fulfill({ json: body() }))
  await page.route('**/api/shipments/check', route => { checks++; return route.fulfill({ json: body() }) })

  await signedIn(page, '/staff/deliveries?kind=post&ship=sent')
  await expect(page.getByRole('radio', { name: /^Sent/ })).toBeChecked()
  await expect(page.getByText('Not checked yet', { exact: true })).toBeVisible()

  const pickup = page.getByRole('listitem').filter({ hasText: 'AWGPICKUP' })
  await expect(pickup).toContainText('At the post office')
  await expect(pickup).toContainText('PLZ 1210')
  await expect(pickup.getByRole('link', { name: /post\.at/ })).toHaveAttribute('href', /snr=1801213003485420122010/)
  await expect(page.getByRole('listitem').filter({ hasText: 'AWGNONUM' })).toContainText('No tracking number')
  await expect(page.getByRole('listitem').filter({ hasText: 'AWGMOVING' })).toContainText('On the way')
  await axe(page)

  await page.getByRole('button', { name: 'Check now', exact: true }).click()
  await expect(page.getByText('Checked 13:00', { exact: true })).toBeVisible()
  expect(checks).toBe(1)

  await page.getByRole('radio', { name: /^Delivered/ }).locator('..').click()
  await expect(page).toHaveURL(/ship=delivered/)
  await expect(page.getByRole('listitem').filter({ hasText: 'AWGDONE' })).toContainText('Delivered')

  // The late note clears the day filter and goes back to the parcels still at home.
  await page.goto('/staff/deliveries?kind=post&ship=sent&day=2026-12-31')
  await page.getByRole('button', { name: '2 orders are late to hand to Post' }).click()
  await expect(page).toHaveURL(/kind=post/)
  await expect(page).not.toHaveURL(/day=|ship=/)
  await expect(page.getByRole('radio', { name: /^To ship/ })).toBeChecked()
})

test('a failed load says so instead of loading for ever', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/shipments', route => route.fulfill({ status: 500, json: { message: 'Could not load the parcels.' } }))
  await signedIn(page, '/staff/deliveries?kind=post&ship=sent')
  await expect(page.getByRole('alert')).toContainText('Could not load the parcels.')
  await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0)
})
