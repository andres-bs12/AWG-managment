import { test, expect, type Page } from '@playwright/test'

// Demo data: Saturday 28 Nov 2026, two stalls open. ord-106 is painted 14:30–15:30 with pickup at 16:15;
// ord-103 is painted on Monday 30 Nov for a Vienna delivery on Wednesday 2 Dec.
async function staff(page: Page, path: string) {
  await page.clock.setFixedTime(new Date('2026-11-28T14:10:00Z'))
  await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-rathaus'))
  await page.goto(path)
  await page.getByLabel('Email', { exact: true }).fill('gaby@artwithgab.com')
  await page.getByLabel('Password', { exact: true }).fill('gaby')
  await page.getByRole('button', { name: /Enter|Sign in/ }).click()
}

test('staff move one ornament to another pickup day and hour from its order', async ({ page }) => {
  await staff(page, '/staff/orders/ord-106')
  await expect(page.getByText(/Rathausplatz · Sat,? 28 Nov · 16:15/).first()).toBeVisible()
  await page.getByRole('button', { name: 'Change pickup', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Change pickup', exact: true })
  const day = dialog.getByLabel('Pickup day', { exact: true })
  // Only stall days from today on, each named with its market; a home painting day is not a pickup place.
  const options = await day.locator('option').allTextContents()
  expect(options.every(text => / · /.test(text))).toBe(true)
  expect(options.some(text => /Casa/.test(text))).toBe(false)
  expect(options[0]).toMatch(/Sat,? 28 Nov/)
  // Nothing to save until something changes.
  const save = dialog.getByRole('button', { name: 'Save pickup', exact: true })
  await day.selectOption({ label: options.find(text => /Sun,? 29 Nov · Rathausplatz/.test(text))! })
  await dialog.getByLabel('Pickup time', { exact: true }).selectOption({ label: '13:00' })
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Pickup changed.', { exact: true })).toBeVisible()
  await expect(page.getByText(/Rathausplatz · Sun,? 29 Nov · 13:00/).first()).toBeVisible()
  // The paint session stays where it was.
  await expect(page.getByRole('link', { name: /Paint Sat,? 28 Nov · 14:30–15:30/ })).toBeVisible()

  // The Agenda lists the pickup on its new day only.
  await page.goto('/staff/agenda?date=2026-11-29')
  await expect(page.locator('#agenda-pickups').getByText('AWG0106', { exact: true })).toBeVisible()
  await page.goto('/staff/agenda?date=2026-11-28')
  await expect(page.locator('#agenda-pickups')).toBeVisible()
  await expect(page.locator('#agenda-pickups').getByText('AWG0106', { exact: true })).toHaveCount(0)
})

test('a session moves to another day from the Agenda, up to its handoff', async ({ page }) => {
  await staff(page, '/staff/agenda?date=2026-11-30')
  const move = page.getByRole('button', { name: 'Move AWG0103', exact: true })
  await move.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
  const day = dialog.getByLabel('Day', { exact: true })
  const options = await day.locator('option').allTextContents()
  // From today to the day before the Vienna handoff (Wed 2 Dec): never the handoff day or later.
  expect(options.map(text => text.replace(',', ''))).toEqual(['Sat 28 Nov', 'Sun 29 Nov', 'Mon 30 Nov', 'Tue 1 Dec'])
  await day.selectOption({ index: 1 })
  await dialog.getByLabel('New start time', { exact: true }).fill('13:00')
  await dialog.getByRole('button', { name: 'Save move', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  // The Agenda follows the session to its new day.
  await expect(page).toHaveURL(/date=2026-11-29/)
  await expect(page.locator('[data-slot-id="blk-103"]')).toContainText('AWG0103')
  await page.goto('/staff/agenda?date=2026-11-30')
  await expect(page.locator('[data-calendar="true"]')).toBeVisible()
  await expect(page.locator('[data-slot-id="blk-103"]')).toHaveCount(0)
})
