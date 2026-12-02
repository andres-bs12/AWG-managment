import { test, expect, type Page } from '@playwright/test'

// Demo data: Saturday 28 Nov 2026. ord-106 holds one custom ornament (orn-106) with a reference photo.
async function staff(page: Page, path: string) {
  await page.clock.setFixedTime(new Date('2026-11-28T14:10:00Z'))
  await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-rathaus'))
  await page.goto(path)
  await page.getByLabel('Email', { exact: true }).fill('gaby@artwithgab.com')
  await page.getByLabel('Password', { exact: true }).fill('gaby')
  await page.getByRole('button', { name: /Enter|Sign in/ }).click()
}

test('staff add, edit and clear a staff note on an ornament and the painter reads it', async ({ page }) => {
  await staff(page, '/staff/orders/ord-106')
  const card = page.getByRole('article', { name: 'Felix' })
  await expect(card.getByText('Staff note', { exact: true })).toHaveCount(0)
  await card.getByRole('button', { name: 'Add staff note', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Add staff note', exact: true })
  const text = dialog.getByLabel('Staff note', { exact: true })
  await expect(text).toHaveAttribute('maxlength', '1000')
  const save = dialog.getByRole('button', { name: 'Save note', exact: true })
  await expect(save).toBeDisabled()
  await text.fill('  Darker left ear  ')
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText('Staff note saved.', { exact: true })).toBeVisible()
  await expect(card.getByText('Darker left ear', { exact: true })).toBeVisible()

  // The painter sees it next to the customer's details while painting.
  await page.goto('/staff/orders/ord-106/paint/orn-106')
  await expect(page.getByText('Staff note:', { exact: true })).toBeVisible()
  await expect(page.getByText(/Darker left ear/)).toBeVisible()

  await page.goto('/staff/orders/ord-106')
  await card.getByRole('button', { name: 'Edit staff note', exact: true }).click()
  const edit = page.getByRole('dialog', { name: 'Edit staff note', exact: true })
  await expect(edit.getByLabel('Staff note', { exact: true })).toHaveValue('Darker left ear')
  await edit.getByLabel('Staff note', { exact: true }).fill('Collar in gold')
  await edit.getByRole('button', { name: 'Save note', exact: true }).click()
  await expect(edit).toHaveCount(0)
  await expect(card.getByText('Collar in gold', { exact: true })).toBeVisible()
  await expect(card.getByText('Darker left ear', { exact: true })).toHaveCount(0)

  // A blank note clears it.
  await card.getByRole('button', { name: 'Edit staff note', exact: true }).click()
  const clear = page.getByRole('dialog', { name: 'Edit staff note', exact: true })
  await clear.getByLabel('Staff note', { exact: true }).fill('')
  await clear.getByRole('button', { name: 'Save note', exact: true }).click()
  await expect(clear).toHaveCount(0)
  await expect(card.getByText('Collar in gold', { exact: true })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Add staff note', exact: true })).toBeVisible()
  await page.goto('/staff/orders/ord-106/paint/orn-106')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('Staff note:', { exact: true })).toHaveCount(0)
})

test('a staff note typed in New sale reaches the created order', async ({ page }) => {
  await staff(page, '/staff/sales/new')
  await page.getByRole('button', { name: /Add finished/ }).click()
  const picker = page.getByRole('heading', { name: /^Finished 1/ }).locator('xpath=ancestor::article[1]')
  await picker.getByRole('searchbox', { name: 'Search inventory ID' }).fill('RM01')
  await picker.getByRole('button', { name: /^RM01 ·/ }).click()

  const note = page.getByLabel('Staff note (optional)')
  await expect(note).toHaveAttribute('maxlength', '1000')
  await note.fill('Gift wrap, collected by her sister')
  // Prices arrive a moment after the page: until then Continue answers "still loading". Press it again until the
  // payment step opens (the test used to press once and time out when it was faster than the prices).
  await expect(async () => {
    await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 4000 })
    await expect(page.getByRole('radio', { name: 'Cash', exact: true })).toBeAttached({ timeout: 4000 })
  }).toPass({ timeout: 20_000 })
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: /AWG/ })).toBeVisible()

  await page.getByText('Open order', { exact: true }).click()
  await expect(page).toHaveURL(/\/staff\/orders\//)
  await expect(page.getByText('Gift wrap, collected by her sister', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit staff note', exact: true })).toBeVisible()
})
