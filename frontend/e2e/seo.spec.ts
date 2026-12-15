import { test, expect } from '@playwright/test'

// Search engines get one clean address per page (tracking tags dropped), a description per page,
// and never list order, form or payment pages.
test('the shop names its clean address and describes itself, whatever tags the link had', async ({ page }) => {
  await page.goto('/buy?utm_source=instagram&utm_campaign=e2e')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://artwithgab.com/buy')
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Weihnachtskugel/)
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0)
})

test('home is the canonical root and carries the business data', async ({ page }) => {
  await page.goto('/?utm_source=google')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://artwithgab.com/')
  const data = JSON.parse(await page.locator('script[type="application/ld+json"]').first().textContent() ?? '{}')
  expect(data['@graph'].map((node: { '@type': string }) => node['@type'])).toEqual(['Organization', 'WebSite'])
})

test('an order page is never listed', async ({ page }) => {
  await page.goto('/track/AWGNOPE1')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex')
  await page.goto('/buy')
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0)
})
