import { test, expect } from '@playwright/test'
import type { AgendaDay } from '../src/domain/types'
import { httpFixture, signedIn, today, market, order, item } from './staff-fixture'

// The fixture's today is Friday 6 Nov 2026, 10:00 in Vienna. On Thursday 5 Nov one session was never started and
// another was started and never finished.
function lateDay(): AgendaDay {
  const parent = order('late', { paymentState: 'paid', amountPaid: 57 })
  const ornament = item(parent, { petName: 'Nala', delivery: { kind: 'post', pickupHour: null, deliveryDate: today, arrivalFrom: '2026-11-10', arrivalTo: '2026-11-11' } })
  const startedParent = order('started', { paymentState: 'paid', amountPaid: 57 })
  const started = item(startedParent, { petName: 'Bo', productionStatus: 'in_progress', delivery: { kind: 'post', pickupHour: null, deliveryDate: today, arrivalFrom: '2026-11-10', arrivalTo: '2026-11-11' } })
  return {
    marketDay: { id: 'day-past', marketId: market.id, date: '2026-11-05', openHour: 10, closeHour: 20, isToday: false },
    market,
    slots: [{
      block: { id: 'block-late', marketDayId: 'day-past', orderItemId: ornament.id, startHour: 9, endHour: 10, status: 'not_started' },
      order: parent, item: ornament, customer: { id: 'customer-late', name: 'Test Customer', phone: '' }, held: false, photoUrl: null,
    }, {
      // Cut to the minute when it was marked: its move lands on the quarter-hour grid.
      block: { id: 'block-started', marketDayId: 'day-past', orderItemId: started.id, startHour: 13 + 7 / 60, endHour: 14 + 7 / 60, status: 'in_progress' },
      order: startedParent, item: started, customer: { id: 'customer-started', name: 'Second Customer', phone: '' }, held: false, photoUrl: null,
    }],
    deliveries: [],
  } as AgendaDay
}

test('a session left unpainted is red, its day carries a dot and the notice leads to it', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await httpFixture(page, { extraAgendaDays: [lateDay()] })
  await signedIn(page, `/staff/agenda?date=${today}`)

  const notice = page.locator('[data-late-notice="true"]')
  await expect(notice).toContainText('2 sessions not painted on time.')
  // Only the day with the forgotten session carries the dot; today's session (12:00) is still ahead.
  const strip = page.getByRole('group', { name: 'Agenda day', exact: true })
  await expect(strip.locator('[data-late="true"]')).toHaveCount(1)
  await expect(strip.locator('[data-late="true"]')).toHaveAccessibleName(/Thu,? 5 Nov.*2 not painted/)
  await expect(page.locator('[data-slot-id="block-review"]')).not.toHaveAttribute('data-late', 'true')
  await expect(page.locator('[data-slot-id="block-review"]')).toContainText('To paint')

  await notice.getByRole('button', { name: /Thu,? 5 Nov · 2/ }).click()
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

  // Started on a past day and never finished: it says so, and it moves like any other (day and start are offered).
  await page.goto('/staff/agenda?date=2026-11-05')
  const started = page.locator('[data-slot-id="block-started"]')
  await expect(started).toHaveAttribute('data-late', 'true')
  await expect(started).toContainText('Not finished')
  await page.getByRole('button', { name: 'Move AWGSTARTED', exact: true }).click()
  await expect(dialog).not.toContainText('Painting has started')
  await expect(dialog.getByLabel('Day', { exact: true })).toHaveValue(today)
  await expect(dialog.getByLabel('New start time', { exact: true })).toHaveValue('13:15')
  await expect(dialog.getByLabel('End time', { exact: true })).toHaveValue('14:15')
})

test('a day without forgotten sessions shows no notice, dot or red card', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await httpFixture(page)
  await signedIn(page, `/staff/agenda?date=${today}`)
  await expect(page.locator('[data-slot-id="block-review"]')).toBeVisible()
  await expect(page.locator('[data-late-notice="true"]')).toHaveCount(0)
  await expect(page.locator('[data-late="true"]')).toHaveCount(0)
})
