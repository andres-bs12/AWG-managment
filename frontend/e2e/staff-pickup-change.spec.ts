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

test('a session moves to any day from today on; a day after its handoff cannot be saved', async ({ page }) => {
  await staff(page, '/staff/agenda?date=2026-11-30')
  const move = page.getByRole('button', { name: 'Move AWG0103', exact: true })
  await move.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
  const day = dialog.getByLabel('Day', { exact: true })
  const options = await day.locator('option').allTextContents()
  // Every day from today on is offered: the handoff no longer hides the later ones.
  expect(options.map(text => text.replace(',', '')).slice(0, 6)).toEqual(['Sat 28 Nov', 'Sun 29 Nov', 'Mon 30 Nov', 'Tue 1 Dec', 'Wed 2 Dec', 'Thu 3 Dec'])
  const save = dialog.getByRole('button', { name: 'Save move', exact: true })
  // The Vienna delivery is on Wed 2 Dec: that day and later ones say why and cannot be saved. Vienna has no change here.
  await day.selectOption({ index: 4 })
  await expect(dialog.getByRole('status')).toHaveText(/Vienna delivery is Wed,? 2 Dec\. Paint it before that day\./)
  await expect(save).toBeDisabled()
  await expect(dialog.getByRole('button', { name: /Change (pickup|Post day)/ })).toHaveCount(0)
  await day.selectOption({ index: 1 })
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await expect(save).toBeEnabled()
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

test('a pickup ornament goes by Post instead, on any working day, and moving its session asks about the delivery', async ({ page }) => {
  await staff(page, '/staff/orders/ord-106')
  await page.getByRole('button', { name: 'Change pickup', exact: true }).click()
  await page.getByRole('dialog', { name: 'Change pickup', exact: true }).getByRole('radio', { name: 'Post', exact: true }).locator('..').click()
  const post = page.getByRole('dialog', { name: 'Change Post day', exact: true })
  const postDay = post.getByLabel('Post day', { exact: true })
  await expect(postDay).toHaveValue('2026-11-30')
  const options = (await postDay.locator('option').allTextContents()).map(text => text.replace(',', ''))
  // Any working day from today (Saturday) on: no weekend, and the regular collection days are named.
  expect(options.slice(0, 4)).toEqual(['Mon 30 Nov', 'Tue 1 Dec · Post collection', 'Wed 2 Dec', 'Thu 3 Dec'])
  expect(options.some(text => /^(Sat|Sun) /.test(text))).toBe(false)
  await expect(post).toContainText('No e-mail is sent; Track shows the new day.')
  await postDay.selectOption({ index: 2 })
  await post.getByRole('button', { name: 'Save Post day', exact: true }).click()
  await expect(post).toHaveCount(0)
  // The order page's Parcel cell names the new Post day.
  await expect(page.getByText(/^Post day Wed,? 2 Dec$/)).toBeVisible()

  // The old pickup day no longer lists it.
  await page.goto('/staff/agenda?date=2026-11-28')
  await expect(page.locator('#agenda-pickups')).toBeVisible()
  await expect(page.locator('#agenda-pickups').getByText('AWG0106', { exact: true })).toHaveCount(0)

  // Moving its session to another day asks about the delivery; a day after the Post day cannot be saved until it changes.
  await page.getByRole('button', { name: 'Move AWG0106', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
  const day = dialog.getByLabel('Day', { exact: true })
  const save = dialog.getByRole('button', { name: 'Save move', exact: true })
  await expect(dialog.getByRole('status')).toHaveCount(0)
  await day.selectOption('2026-12-01')
  await expect(dialog.getByRole('status')).toHaveText(/Post day stays Wed,? 2 Dec\. Change it too\?/)
  await expect(save).toBeEnabled()
  await day.selectOption('2026-12-03')
  await expect(dialog.getByRole('status')).toHaveText(/Post day is Wed,? 2 Dec, before this day\. Change the Post day\?/)
  await expect(save).toBeDisabled()
  await dialog.getByRole('button', { name: 'Change Post day', exact: true }).click()
  // The Post dialog opens on the first day that fits the session's new day.
  const again = page.getByRole('dialog', { name: 'Change Post day', exact: true })
  await expect(again.getByLabel('Post day', { exact: true })).toHaveValue('2026-12-03')
  await again.getByRole('button', { name: 'Save Post day', exact: true }).click()
  await expect(again).toHaveCount(0)
  // Back in the move, with the day that was chosen.
  await expect(day).toHaveValue('2026-12-03')
  await expect(dialog.getByRole('status')).toHaveText(/Post day stays Thu,? 3 Dec\. Change it too\?/)
  await dialog.getByLabel('New start time', { exact: true }).fill('10:00')
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/date=2026-12-03/)
  await expect(page.locator('[data-slot-id="blk-106"]')).toContainText('AWG0106')
})
