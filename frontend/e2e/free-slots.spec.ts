import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { axe } from './helpers'
import { httpFixture, signedIn } from './staff-fixture'

// Demo data: Saturday 28 Nov 2026, 15:10 in Vienna, at the Rathausplatz stall. Painting today is over for new work
// (its sessions fill what is left of the day); AWG0103 (Vienna delivery Wed 2 Dec) is painted on Mon 30 Nov;
// AWG0000 has no painting time and waits for the customer's form. The demo calendar ends on Sun 6 Dec.
async function staff(page: Page, to: string) {
  await page.clock.setFixedTime(new Date('2026-11-28T14:10:00Z'))
  await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-rathaus'))
  await page.goto(to)
  await page.getByLabel('Email', { exact: true }).fill('gaby@artwithgab.com')
  await page.getByLabel('Password', { exact: true }).fill('gaby')
  await page.getByRole('button', { name: /Enter|Sign in/ }).click()
  await expect(page.locator('div[data-staff-page]')).toBeVisible()
}

// PW_SHOTS=1 writes review captures; a normal run leaves the repository untouched.
const shotsDir = path.resolve(process.cwd(), '../tasks/audit-results/free-slots-shots')
async function shot(page: Page, name: string) {
  if (!process.env.PW_SHOTS) return
  fs.mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`), fullPage: true })
}

const main = (page: Page) => page.locator('#staff-main')
const dayRow = (page: Page, title: string) => main(page).getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
const freeIn = (page: Page, title: string) => dayRow(page, title).getByRole('button', { name: /^Free slot on/ })
const freeNumber = (page: Page) => main(page).locator('strong[data-kind="free"]')

test('the Agenda button and the screen show the same free slots, day by day', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await staff(page, '/staff/agenda')
  const entry = main(page).getByRole('link', { name: /^Free slots · \d+$/ })
  await expect(entry).toBeVisible()
  expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const count = Number((await entry.textContent())!.replace(/\D+/g, ''))
  await entry.click()

  await expect(page).toHaveURL(/\/staff\/free-slots$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Free slots', exact: true })).toBeVisible()
  // The number equals what the screen lists: one green slot per free slot.
  await expect(freeNumber(page)).toHaveText(String(count))
  await expect(main(page).getByRole('button', { name: /^Free slot on/ })).toHaveCount(count)
  await expect(main(page).getByText('Free until Sun 6 Dec', { exact: true })).toBeVisible()
  await expect(main(page).locator('strong[data-kind="waiting"]')).toHaveText('1')
  // What has no painting time is listed apart, in the waiting colour.
  const apart = page.getByRole('region', { name: 'Late or without a painting time · 1' })
  await expect(apart.getByRole('button', { name: /^AWG0000/ })).toHaveAttribute('data-waiting', 'true')
  // Today's sessions fill what is left of the day; Monday holds AWG0103 and two free slots.
  await expect(dayRow(page, 'Sat 28 Nov').getByRole('button', { name: /^AWG01/ })).toHaveCount(3)
  await expect(freeIn(page, 'Sat 28 Nov')).toHaveCount(0)
  await expect(dayRow(page, 'Mon 30 Nov').getByRole('button', { name: /^AWG0103/ })).toBeVisible()
  await expect(freeIn(page, 'Mon 30 Nov')).toHaveCount(2)
  // Paid in green, anything still to collect in grey: the mark names it.
  await expect(dayRow(page, 'Sat 28 Nov').getByRole('img', { name: 'Paid', exact: true }).first()).toBeVisible()
  await expect(dayRow(page, 'Mon 30 Nov').getByRole('img', { name: 'Deposit paid', exact: true })).toBeVisible()
  for (const target of await main(page).locator('li button').all()) {
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await axe(page)
  await shot(page, 'free-slots-ipad-portrait')
})

test('a session moves to another day with a free slot after a preview, and opens its order', async ({ page }) => {
  await staff(page, '/staff/free-slots')
  await dayRow(page, 'Mon 30 Nov').getByRole('button', { name: /^AWG0103/ }).click()
  const card = page.getByRole('dialog', { name: 'AWG0103 · Anna Berger' })
  await expect(card).toContainText('Big 10 cm · Red · Shiny · Name ANNA')
  await expect(card).toContainText('Deposit paid · To paint')
  await expect(card.getByRole('link', { name: 'Open order', exact: true })).toBeVisible()
  const day = card.getByLabel('Move to', { exact: true })
  // Only days with a free slot before its Vienna delivery on Wed 2 Dec: not its own day, not today (full).
  await expect(day.locator('option')).toHaveText(['Choose a day', 'Sun 29 Nov · 7 free', 'Tue 1 Dec · 3 free'])
  await expect(card).toContainText('For a later day, change the delivery in the order first.')
  const move = card.getByRole('button', { name: 'Move session', exact: true })
  await expect(move).toBeDisabled()
  await day.selectOption('2026-12-01')
  await expect(card.getByRole('status')).toHaveText('Moves to Tue 1 Dec, 10:00–11:15. No e-mail is sent; Track shows the new day.')
  await shot(page, 'move-preview')
  await move.click()
  await expect(card).toHaveCount(0)
  await expect(dayRow(page, 'Tue 1 Dec').getByRole('button', { name: /^AWG0103/ })).toBeVisible()
  await expect(freeIn(page, 'Mon 30 Nov')).toHaveCount(3)
  await expect(freeIn(page, 'Tue 1 Dec')).toHaveCount(2)

  await dayRow(page, 'Tue 1 Dec').getByRole('button', { name: /^AWG0103/ }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'Open order', exact: true }).click()
  await expect(page).toHaveURL(/\/staff\/orders\//)
})

test('− and + change a day by one slot; a full day moves its last session first, after a yes', async ({ page }) => {
  await staff(page, '/staff/free-slots')
  const total = Number(await freeNumber(page).textContent())
  const less = main(page).getByRole('button', { name: 'One slot less on Mon 30 Nov', exact: true })
  const more = main(page).getByRole('button', { name: 'One slot more on Mon 30 Nov', exact: true })

  await more.click()
  await expect(dayRow(page, 'Mon 30 Nov')).toContainText('4 slots')
  await expect(freeIn(page, 'Mon 30 Nov')).toHaveCount(3)
  await expect(freeNumber(page)).toHaveText(String(total + 1))
  await less.click()
  await expect(dayRow(page, 'Mon 30 Nov')).toContainText('3 slots')
  await less.click()
  await less.click()
  await expect(dayRow(page, 'Mon 30 Nov')).toContainText('1 slot')
  await expect(freeIn(page, 'Mon 30 Nov')).toHaveCount(0)
  await expect(freeNumber(page)).toHaveText(String(total - 2))

  // The last slot holds AWG0103: it goes to the next day with room before its delivery, once confirmed.
  await less.click()
  const confirm = page.getByRole('dialog', { name: 'One slot less on Mon 30 Nov?' })
  await expect(confirm).toContainText('No painting is left on Mon 30 Nov, so this session moves first:')
  await expect(confirm).toContainText('AWG0103 10:00–11:15 → Tue 1 Dec 10:00–11:15')
  await expect(confirm).toContainText('No e-mail is sent; Track shows the new day.')
  await shot(page, 'remove-slot-confirm')
  // Closing changes nothing.
  await confirm.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dayRow(page, 'Mon 30 Nov').getByRole('button', { name: /^AWG0103/ })).toBeVisible()
  await less.click()
  await confirm.getByRole('button', { name: 'Move and remove slot', exact: true }).click()
  await expect(confirm).toHaveCount(0)
  await expect(dayRow(page, 'Mon 30 Nov')).toContainText('No painting')
  await expect(less).toBeDisabled()
  await expect(dayRow(page, 'Tue 1 Dec').getByRole('button', { name: /^AWG0103/ })).toBeVisible()
})

test('a session with nowhere to go before its handoff stays, and the day says why', async ({ page }) => {
  await staff(page, '/staff/free-slots')
  // Move AWG0103 to Tue 1 Dec, the last day before its Vienna delivery, then take Tuesday's slots away.
  await dayRow(page, 'Mon 30 Nov').getByRole('button', { name: /^AWG0103/ }).click()
  await page.getByRole('dialog').getByLabel('Move to', { exact: true }).selectOption('2026-12-01')
  await page.getByRole('dialog').getByRole('button', { name: 'Move session', exact: true }).click()
  const less = main(page).getByRole('button', { name: 'One slot less on Tue 1 Dec', exact: true })
  await less.click()
  await less.click()
  await expect(dayRow(page, 'Tue 1 Dec')).toContainText('1 slot')
  await less.click()
  await expect(dayRow(page, 'Tue 1 Dec').getByRole('alert')).toHaveText('AWG0103 has no later day with a free slot before its delivery (Wed 2 Dec). Move it or add a slot first.')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(dayRow(page, 'Tue 1 Dec')).toContainText('1 slot')
})

test('a free slot starts a sale with that day and its first free hour', async ({ page }) => {
  await staff(page, '/staff/free-slots')
  await freeIn(page, 'Tue 1 Dec').first().click()
  await expect(page).toHaveURL(/\/staff\/sales\/new$/)
  await expect(page.getByText(/^Paint Tue,? 1 Dec · 10:00–11:00$/)).toBeVisible()
})

test('on a phone the date and its − + share a line and the tiles fill the width, two a line', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await staff(page, '/staff/free-slots')
  const row = dayRow(page, 'Sun 29 Nov')
  const free = freeIn(page, 'Sun 29 Nov')
  await expect(free).toHaveCount(7)
  const [first, second, third] = await Promise.all([free.nth(0).boundingBox(), free.nth(1).boundingBox(), free.nth(2).boundingBox()])
  expect(Math.abs(first!.y - second!.y)).toBeLessThan(1)
  expect(third!.y).toBeGreaterThan(first!.y)
  const box = (await row.boundingBox())!
  for (const tile of await row.getByRole('button').all()) {
    const rect = (await tile.boundingBox())!
    expect(rect.x).toBeGreaterThanOrEqual(box.x - 1)
    expect(rect.x + rect.width).toBeLessThanOrEqual(box.x + box.width + 1)
  }
  const less = (await row.getByRole('button', { name: /^One slot less/ }).boundingBox())!
  const title = (await row.getByText('Sun 29 Nov', { exact: true }).boundingBox())!
  expect(less.y).toBeLessThan(title.y + title.height)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  await shot(page, 'free-slots-phone')

  // The Agenda header keeps the gear beside the title and both counters on the line below.
  await page.goto('/staff/agenda')
  const heading = page.getByRole('heading', { level: 1, name: 'Agenda', exact: true })
  const gear = main(page).getByRole('button', { name: /^Painting hours for/ })
  const left = main(page).getByRole('link', { name: /^Left to paint/ })
  const freeLink = main(page).getByRole('link', { name: /^Free slots/ })
  const [h, g, l, f] = await Promise.all([heading.boundingBox(), gear.boundingBox(), left.boundingBox(), freeLink.boundingBox()])
  expect(Math.abs((g!.y + g!.height / 2) - (h!.y + h!.height / 2))).toBeLessThan(12)
  expect(Math.abs(l!.y - f!.y)).toBeLessThan(1)
  expect(l!.y).toBeGreaterThan(h!.y + h!.height - 1)
  expect(f!.x + f!.width).toBeLessThanOrEqual(360)
})

test('with a mouse, hovering an ornament shows its order without leaving the list', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Hover cards are for a mouse only.')
  await staff(page, '/staff/free-slots')
  await dayRow(page, 'Sat 28 Nov').getByRole('button', { name: /^AWG0106/ }).hover()
  const hover = main(page).locator('[aria-hidden="true"]').filter({ hasText: 'AWG0106 · Felix Graf' })
  await expect(hover).toContainText('Pickup Sat 28 Nov 16:15')
  await expect(hover).toContainText('Paid · To paint')
  await main(page).getByRole('heading', { level: 1 }).hover()
  await expect(hover).toHaveCount(0)
})

// HTTP entry against routed answers: the cases the demo data cannot produce.
const partRow = {
  itemId: 'i-part', orderId: 'order-review', orderCode: 'AWGPART', customerName: 'Alex Review', petName: 'Luna', color: 'red', finish: 'matte',
  size: 'big', backName: '', productionStatus: 'not_started', waitingForCustomer: false, photoUrl: null,
  paintDate: '2026-12-04', startHour: 10, endHour: 11, late: false, deliveryKind: 'market', handoffDate: '2026-12-06', pickupHour: 17,
  marketName: 'Unused market', paymentState: 'paid',
}
const paintingDay = (date: string, maxPaintings: number, booked: number) => ({ date, open: true, maxPaintings, booked, openHour: 10, closeHour: 10 + maxPaintings })

test('when the move works but the slot is not removed, a retry never moves the session twice', async ({ page }) => {
  await httpFixture(page)
  const moves: string[] = []
  await page.route('**/api/agenda/left-to-paint', route => route.fulfill({ json: { today: '2026-11-06', rows: [partRow], postCutoff: { lastPaintDate: '2026-12-05', collectionDate: '2026-12-05', lastArrival: '2026-12-06' } } }))
  await page.route('**/api/painting-days?*', route => route.fulfill({ json: [paintingDay('2026-11-06', 0, 0), paintingDay('2026-12-04', 1, 1), paintingDay('2026-12-05', 2, 0), paintingDay('2026-12-06', 2, 0)] }))
  await page.route('**/api/agenda/capacity', route => {
    const body = route.request().postDataJSON() as { date: string }
    return route.fulfill({ json: { ok: true, slot: { date: body.date, startHour: 10, endHour: 11 }, remainingHours: 1, message: 'Available' } })
  })
  await page.route('**/api/agenda/blocks/i-part', route => { moves.push(route.request().method()); return route.fulfill({ status: 204 }) })
  await page.route('**/api/painting-days/2026-12-04', route => route.fulfill({ status: 500, json: { message: 'Saving failed.' } }))
  await signedIn(page, '/staff/free-slots')

  await main(page).getByRole('button', { name: 'One slot less on Fri 4 Dec', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'One slot less on Fri 4 Dec?' })
  await expect(confirm).toContainText('AWGPART 10:00–11:00 → Sat 5 Dec 10:00–11:00')
  await confirm.getByRole('button', { name: 'Move and remove slot', exact: true }).click()
  // The dialog closes and the day says what happened, so nothing can replay the move.
  await expect(confirm).toHaveCount(0)
  await expect(dayRow(page, 'Fri 4 Dec').getByRole('alert')).toHaveText(/^The session moved, but the slot was not removed: .+ Tap − again\.$/)
  expect(moves).toEqual(['PATCH'])
})

test('the Agenda keeps its Left to paint number when the painting days cannot be read', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/painting-days?*', route => route.fulfill({ status: 500, json: { message: 'Down.' } }))
  await signedIn(page, '/staff/agenda')
  await expect(main(page).getByRole('link', { name: 'Left to paint · 0', exact: true })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Free slots', exact: true })).toBeVisible()
})

test('while − is working out a move, no other day, slot or ornament can be tapped', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/agenda/left-to-paint', route => route.fulfill({ json: { today: '2026-11-06', rows: [partRow], postCutoff: { lastPaintDate: '2026-12-05', collectionDate: '2026-12-05', lastArrival: '2026-12-06' } } }))
  await page.route('**/api/painting-days?*', route => route.fulfill({ json: [paintingDay('2026-11-06', 0, 0), paintingDay('2026-12-04', 1, 1), paintingDay('2026-12-05', 2, 0), paintingDay('2026-12-06', 2, 0)] }))
  let answer: () => void = () => {}
  const held = new Promise<void>(resolve => { answer = resolve })
  await page.route('**/api/agenda/capacity', async route => {
    await held
    const body = route.request().postDataJSON() as { date: string }
    return route.fulfill({ json: { ok: true, slot: { date: body.date, startHour: 10, endHour: 11 }, remainingHours: 1, message: 'Available' } })
  })
  await signedIn(page, '/staff/free-slots')

  await main(page).getByRole('button', { name: 'One slot less on Fri 4 Dec', exact: true }).click()
  await expect(main(page).getByRole('button', { name: 'One slot more on Sat 5 Dec', exact: true })).toBeDisabled()
  await expect(main(page).getByRole('button', { name: 'One slot less on Sun 6 Dec', exact: true })).toBeDisabled()
  await expect(freeIn(page, 'Sat 5 Dec').first()).toBeDisabled()
  await expect(main(page).getByRole('button', { name: /^AWGPART,/ })).toBeDisabled()
  answer()
  await expect(page.getByRole('dialog', { name: 'One slot less on Fri 4 Dec?' })).toBeVisible()
})

test('on a narrow phone the Agenda gear stays beside the title and the counters get their own line', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'One phone width is enough.')
  await page.setViewportSize({ width: 320, height: 700 })
  await staff(page, '/staff/agenda')
  const title = main(page).getByRole('heading', { level: 1, name: 'Agenda' })
  const gear = title.locator('..').getByRole('button')
  const counters = title.locator('..').getByRole('link')
  await expect(counters.nth(1)).toHaveText(/^Free slots · \d+$/)
  const [t, g, first] = await Promise.all([title.boundingBox(), gear.boundingBox(), counters.first().boundingBox()])
  // Same line as the title, at the right edge, never squeezed below a touch target.
  expect(g!.y).toBeLessThan(t!.y + t!.height)
  expect(g!.x).toBeGreaterThan(t!.x + t!.width - 1)
  expect(g!.width).toBeGreaterThanOrEqual(44)
  expect(first.y).toBeGreaterThanOrEqual(g!.y + g!.height)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

test('the More menu says which version this device runs', async ({ page }) => {
  await staff(page, '/staff/agenda')
  await page.getByRole('button', { name: /^More/ }).filter({ visible: true }).first().click()
  await expect(page.getByRole('dialog', { name: 'More staff tools' }).locator('[data-app-version]')).toHaveText(/^Version ([0-9a-f]{7,}(-dirty)?|dev)( · \w{3} \d{1,2} \w{3})?$/)
})

test('choosing the same day again after a failed check asks the server again', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/agenda/left-to-paint', route => route.fulfill({ json: { today: '2026-11-06', rows: [partRow], postCutoff: { lastPaintDate: '2026-12-05', collectionDate: '2026-12-05', lastArrival: '2026-12-06' } } }))
  await page.route('**/api/painting-days?*', route => route.fulfill({ json: [paintingDay('2026-11-06', 0, 0), paintingDay('2026-12-04', 1, 1), paintingDay('2026-12-05', 2, 0), paintingDay('2026-12-06', 2, 0)] }))
  let checks = 0
  await page.route('**/api/agenda/capacity', route => {
    checks += 1
    if (checks === 1) return route.fulfill({ status: 500, json: { message: 'Checking failed.' } })
    return route.fulfill({ json: { ok: true, slot: { date: '2026-12-05', startHour: 10, endHour: 11 }, remainingHours: 1, message: 'Available' } })
  })
  await signedIn(page, '/staff/free-slots')

  await main(page).getByRole('button', { name: /^AWGPART,/ }).click()
  const card = page.getByRole('dialog', { name: /^AWGPART/ })
  const day = card.getByLabel('Move to')
  await day.selectOption('2026-12-05')
  await expect(card.getByRole('alert')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Move session', exact: true })).toBeDisabled()
  await day.selectOption('')
  await day.selectOption('2026-12-05')
  await expect(card.getByRole('status')).toHaveText('Moves to Sat 5 Dec, 10:00–11:00. No e-mail is sent; Track shows the new day.')
  await expect(card.getByRole('alert')).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Move session', exact: true })).toBeEnabled()
  expect(checks).toBe(2)
})
