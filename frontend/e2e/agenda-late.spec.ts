import { test, expect } from '@playwright/test'
import type { AgendaDay } from '../src/domain/types'
import { httpFixture, signedIn, today, market, order, item } from './staff-fixture'

// The fixture's today is Friday 6 Nov 2026, 10:00 in Vienna. A session was left unpainted on Thursday 5 Nov.
function lateDay(): AgendaDay {
  const parent = order('late', { paymentState: 'paid', amountPaid: 57 })
  const ornament = item(parent, { petName: 'Nala', delivery: { kind: 'post', pickupHour: null, deliveryDate: today, arrivalFrom: '2026-11-10', arrivalTo: '2026-11-11' } })
  return {
    marketDay: { id: 'day-past', marketId: market.id, date: '2026-11-05', openHour: 10, closeHour: 20, isToday: false },
    market,
    slots: [{
      block: { id: 'block-late', marketDayId: 'day-past', orderItemId: ornament.id, startHour: 9, endHour: 10, status: 'not_started' },
      order: parent, item: ornament, customer: { id: 'customer-late', name: 'Test Customer', phone: '' }, held: false, photoUrl: null,
    }],
    deliveries: [],
  } as AgendaDay
}

test('a session left unpainted is red, its day carries a dot and the notice leads to it', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await httpFixture(page, { extraAgendaDays: [lateDay()] })
  await signedIn(page, `/staff/agenda?date=${today}`)

  const notice = page.locator('[data-late-notice="true"]')
  await expect(notice).toContainText('1 session not painted on time.')
  // Only the day with the forgotten session carries the dot; today's session (12:00) is still ahead.
  const strip = page.getByRole('group', { name: 'Agenda day', exact: true })
  await expect(strip.locator('[data-late="true"]')).toHaveCount(1)
  await expect(strip.locator('[data-late="true"]')).toHaveAccessibleName(/Thu,? 5 Nov.*1 not painted/)
  await expect(page.locator('[data-slot-id="block-review"]')).not.toHaveAttribute('data-late', 'true')
  await expect(page.locator('[data-slot-id="block-review"]')).toContainText('To paint')

  await notice.getByRole('button', { name: /Thu,? 5 Nov · 1/ }).click()
  await expect(page).toHaveURL(/date=2026-11-05/)
  const card = page.locator('[data-slot-id="block-late"]')
  await expect(card).toHaveAttribute('data-late', 'true')
  await expect(card).toContainText('Not painted')
  await expect(card).toHaveAccessibleName(/AWGLATE.*Not painted/)

  // Its move starts on today, at the next free quarter hour (the 09:00 start has passed), and asks about the delivery.
  await page.getByRole('button', { name: 'Move AWGLATE', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
  await expect(dialog.getByLabel('Day', { exact: true })).toHaveValue(today)
  await expect(dialog.getByLabel('New start time', { exact: true })).toHaveValue('10:00')
  await expect(dialog.getByLabel('End time', { exact: true })).toHaveValue('11:00')
  await expect(dialog.getByRole('status')).toHaveText(/Post day stays Fri,? 6 Nov\. Change it too\?/)
  // A past day is never offered.
  const options = await dialog.getByLabel('Day', { exact: true }).locator('option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value))
  expect(options).not.toContain('2026-11-05')
  expect(options[0]).toBe(today)

  const moves: unknown[] = []
  await page.route(url => url.pathname === '/api/agenda/blocks/block-late', async route => {
    moves.push(route.request().postDataJSON())
    await route.fulfill({ status: 204 })
  })
  await dialog.getByRole('button', { name: 'Save move', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(moves).toEqual([{ date: today, startHour: 10 }])
})

test('a day without forgotten sessions shows no notice, dot or red card', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await httpFixture(page)
  await signedIn(page, `/staff/agenda?date=${today}`)
  await expect(page.locator('[data-slot-id="block-review"]')).toBeVisible()
  await expect(page.locator('[data-late-notice="true"]')).toHaveCount(0)
  await expect(page.locator('[data-late="true"]')).toHaveCount(0)
})
