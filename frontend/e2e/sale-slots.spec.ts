import { test, expect, type Locator, type Page } from '@playwright/test'

// Demo data: Saturday 28 Nov 2026, 15:10 in Vienna, at the Rathausplatz stall. Today holds AWG0100 and AWG0107
// (being painted) and AWG0106 (not started, picked up today 16:15); AWG0103 (Vienna delivery Wed 2 Dec) is painted
// on Mon 30 Nov.
async function toFreeSlots(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-28T14:10:00Z'))
  await page.addInitScript(() => {
    localStorage.setItem('awg-staff-token', 'mock.staff-gaby.sale-slots')
    localStorage.setItem('awg-active-market-id', 'mkt-rathaus')
  })
  await page.goto('/staff/sales/new?fresh=1')
  await page.getByRole('button', { name: /\+ Add custom ornament/i }).click()
  await page.locator('article').nth(0).locator('label', { hasText: /Big 10 cm · €/ }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.locator('label', { hasText: 'Free slots' }).click()
  await expect(list(page)).toBeVisible()
}

const list = (page: Page) => page.getByRole('list', { name: 'Free slots' })
const dayRow = (page: Page, title: string) => list(page).getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) })
const freeIn = (row: Locator) => row.getByRole('button', { name: /^Free slot on/ })
const booked = (page: Page, code: string) => list(page).getByRole('button', { name: new RegExp(`, ${code}`) })
const dialog = (page: Page) => page.getByRole('dialog')

test('slots show by count: three days, photo tiles with the handoff, free tiles without hours', async ({ page }) => {
  await toFreeSlots(page)
  await expect(list(page).getByRole('listitem')).toHaveCount(3)
  // No hours and no "2 of 4 free" counter: a free slot is just "Free"; a full day says "Full".
  await expect(freeIn(dayRow(page, 'Sun 29 Nov')).first()).toHaveText('Free')
  await expect(list(page)).not.toContainText(/\d+ of \d+|\d+ free/)
  await expect(list(page).getByText(/^Free · /)).toHaveCount(0)
  await expect(dayRow(page, 'Sat 28 Nov')).toContainText('Today')
  // A booked ornament is its photo, how it leaves and, small, its code.
  await expect(booked(page, 'AWG0106')).toHaveAccessibleName(/^Pickup today 16:15, AWG0106/)
  await expect(booked(page, 'AWG0106').locator('img')).toBeVisible()
  await expect(booked(page, 'AWG0103')).toHaveAccessibleName(/^Vienna Wed 2, AWG0103/)
  // More days come three at a time, by a button.
  const more = page.getByRole('button', { name: /^Show \d more days?$/ })
  await more.click()
  await expect(list(page).getByRole('listitem')).toHaveCount(6)
  // Nothing spills sideways at any size.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  const tiles = await list(page).locator('button, [role="img"]').evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return [r.width, r.height] }))
  for (const [width, height] of tiles) { expect(width).toBeGreaterThanOrEqual(44); expect(height).toBeGreaterThanOrEqual(44) }
})

test('the tapped slot keeps its place and the pickup hour is asked at once', async ({ page }) => {
  await toFreeSlots(page)
  const sunday = dayRow(page, 'Sun 29 Nov')
  const before = await freeIn(sunday).count()
  expect(before).toBeGreaterThan(2)
  await freeIn(sunday).nth(2).click()
  // The hour pops up: hours before it is painted are blocked, the first possible one is suggested and chosen.
  // The title names the day once; nothing repeats it.
  await expect(dialog(page).getByRole('heading', { name: /^Pickup Sun 29 Nov/ })).toBeVisible()
  await expect(dialog(page)).not.toContainText(/Ready|moved/)
  const hours = dialog(page).getByRole('group', { name: 'Pickup hour' }).getByRole('button')
  await expect(hours.filter({ hasText: 'not painted yet' }).first()).toBeDisabled()
  const suggested = hours.filter({ hasText: 'suggested' })
  await expect(suggested).toHaveAttribute('aria-pressed', 'true')
  // One tap sets another hour and closes.
  const later = hours.and(page.locator(':not([disabled])')).nth(2)
  const hour = (await later.textContent())!.slice(0, 5)
  await later.click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: hour, exact: true })).toHaveAttribute('aria-pressed', 'true')
  // The tile sits where it was tapped: third of the day's slots, the others still free.
  const kinds = await sunday.locator('button[aria-label^="Free slot on"], [data-ours="true"]').evaluateAll(els => els.map(el => el.getAttribute('data-ours') ? 'ours' : 'free'))
  expect(kinds.slice(0, 3)).toEqual(['free', 'free', 'ours'])
  expect(kinds.length).toBe(before)
  // Tapping another slot moves it there, and the hour is asked again.
  await freeIn(sunday).first().click()
  await expect(dialog(page).getByRole('heading', { name: /^Pickup Sun 29 Nov/ })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  const after = await sunday.locator('button[aria-label^="Free slot on"], [data-ours="true"]').evaluateAll(els => els.map(el => el.getAttribute('data-ours') ? 'ours' : 'free'))
  expect(after[0]).toBe('ours')
  expect(after.filter(kind => kind === 'ours')).toHaveLength(1)
})

test('a tap on a booked ornament shows what it is; being painted it stays', async ({ page }) => {
  await toFreeSlots(page)
  await booked(page, 'AWG0100').click()
  // Short words: today's date is already on the screen.
  await expect(dialog(page).getByRole('heading', { name: 'Pickup today 14:00', exact: true })).toBeVisible()
  await expect(dialog(page)).toContainText('AWG0100')
  await expect(dialog(page)).toContainText('Being painted')
  await expect(dialog(page).getByRole('button', { name: 'Move to another slot' })).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Close' }).last().click()
  await expect(dialog(page)).toHaveCount(0)
})

test('a booked ornament moves to a free slot of another day, with a question and an undo', async ({ page }) => {
  await toFreeSlots(page)
  await booked(page, 'AWG0103').click()
  await dialog(page).getByRole('button', { name: 'Move to another slot' }).click()
  await expect(page.getByText('Move this ornament')).toBeVisible()
  await expect(page.getByText('Vienna Wed 2 · tap its new slot')).toBeVisible()
  // Its own day is not a place to move to: by count nothing would change.
  await expect(dayRow(page, 'Mon 30 Nov').getByRole('button', { name: /^Move here/ })).toHaveCount(0)
  await dayRow(page, 'Sun 29 Nov').getByRole('button', { name: /^Move here/ }).first().click()
  await expect(dialog(page).getByRole('heading', { name: 'Move to Sun 29 Nov?' })).toBeVisible()
  await expect(dialog(page)).toContainText('Vienna Wed 2 stays.')
  await dialog(page).getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page.getByText('Moved to Sun 29 Nov.')).toBeVisible()
  await expect(dayRow(page, 'Sun 29 Nov').getByRole('button', { name: /, AWG0103/ })).toBeVisible()
  await expect(page.getByText('Move this ornament')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Back on Mon 30 Nov.')).toBeVisible()
  await expect(dayRow(page, 'Mon 30 Nov').getByRole('button', { name: /, AWG0103/ })).toBeVisible()
})

test('an ornament picked up today cannot move to a later day', async ({ page }) => {
  await toFreeSlots(page)
  await booked(page, 'AWG0106').click()
  await dialog(page).getByRole('button', { name: 'Move to another slot' }).click()
  await dayRow(page, 'Sun 29 Nov').getByRole('button', { name: /^Move here/ }).first().click()
  await expect(dialog(page).getByRole('heading', { name: 'Not possible' })).toBeVisible()
  await expect(dialog(page)).toContainText('Pickup today 16:15. Paint it before.')
  await dialog(page).getByRole('button', { name: 'OK' }).click()
  // Still moving: another slot can be tried, or the move cancelled.
  await page.getByRole('button', { name: 'Cancel move' }).click()
  await expect(page.getByText('Move this ornament')).toHaveCount(0)
  await expect(booked(page, 'AWG0106')).toHaveAccessibleName(/^Pickup today 16:15/)
})

test('moved to the day it is picked up, the question says so and never promises an hour it misses', async ({ page }) => {
  // A first sale: painted Mon 30 Nov, picked up on the next market day.
  await toFreeSlots(page)
  await freeIn(dayRow(page, 'Mon 30 Nov')).first().click()
  await expect(dialog(page).getByRole('heading', { name: /^Pickup / })).toBeVisible()
  const pickupDay = ((await dialog(page).getByRole('heading').textContent()) ?? '').split(' · ')[0].replace(/^Pickup /, '')
  await dialog(page).getByRole('group', { name: 'Pickup hour' }).getByRole('button', { pressed: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByText('How does the customer pay?')).toBeVisible()

  // A second sale sees it on Monday; it moves to its pickup day.
  await page.goto('/staff/sales/new?fresh=1')
  await page.getByRole('button', { name: 'Keep order & start new sale' }).click()
  await page.getByRole('button', { name: /\+ Add custom ornament/i }).click()
  await page.locator('article').nth(0).locator('label', { hasText: /Big 10 cm · €/ }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.locator('label', { hasText: 'Free slots' }).click()
  const mine = dayRow(page, 'Mon 30 Nov').getByRole('button', { name: /^Pickup / })
  await expect(mine).toHaveCount(1)
  const agreed = ((await mine.getAttribute('aria-label')) ?? '').match(/· (\d{2}:\d{2})/)![1]
  await mine.click()
  await dialog(page).getByRole('button', { name: 'Move to another slot' }).click()
  for (let i = 0; i < 4 && !(await dayRow(page, pickupDay).count()); i++) await page.getByRole('button', { name: /^Show \d more days?$/ }).click()
  await dayRow(page, pickupDay).getByRole('button', { name: /^Move here/ }).first().click()
  const title = dialog(page).getByRole('heading')
  await expect(title).toHaveText(new RegExp(`^Pickup ${agreed} that day\\. (Move it\\?|Not ready in time\\.)$`))
  const text = (await dialog(page).textContent()) ?? ''
  const end = text.match(/Painted \d{2}:\d{2}–(\d{2}:\d{2})/)![1]
  if ((await title.textContent())!.endsWith('Move it?')) {
    // Ready by the agreed hour: a plain yes.
    expect(end <= agreed).toBe(true)
    await dialog(page).getByRole('button', { name: 'Move', exact: true }).click()
    await expect(page.getByText(`Moved to ${pickupDay}.`)).toBeVisible()
  } else {
    // Ready later: it only moves together with a later hour, or not at all once the stall is closed.
    expect(end > agreed).toBe(true)
    const withHour = dialog(page).getByRole('button', { name: /^Move, pickup \d{2}:00$/ })
    if (await withHour.count()) {
      const hour = ((await withHour.textContent()) ?? '').slice(-5)
      expect(hour >= end).toBe(true)
      await withHour.click()
      await expect(page.getByText(`Moved to ${pickupDay} · pickup ${hour}.`)).toBeVisible()
      await expect(dayRow(page, pickupDay).getByRole('button', { name: new RegExp(`^Pickup .* · ${hour}`) })).toBeVisible()
      await page.getByRole('button', { name: 'Undo' }).click()
      await expect(page.getByText('Back on Mon 30 Nov.')).toBeVisible()
      await expect(dayRow(page, 'Mon 30 Nov').getByRole('button', { name: new RegExp(`^Pickup .* · ${agreed}`) })).toBeVisible()
    } else {
      await expect(dialog(page)).toContainText('after closing')
      await dialog(page).getByRole('button', { name: 'OK' }).click()
    }
  }
})

test('a slot can be added on a day and taken back while it is free', async ({ page }) => {
  await toFreeSlots(page)
  const monday = dayRow(page, 'Mon 30 Nov')
  const before = await freeIn(monday).count()
  await monday.getByRole('button', { name: 'Add a slot on Mon 30 Nov' }).click()
  await expect(freeIn(monday)).toHaveCount(before + 1)
  await monday.getByRole('button', { name: 'Remove the added slot on Mon 30 Nov' }).click()
  await expect(freeIn(monday)).toHaveCount(before)
  await expect(monday.getByRole('button', { name: /^Remove the added slot/ })).toHaveCount(0)
  // Two taps that land before the screen has locked add one slot, not two half-recorded ones.
  await monday.getByRole('button', { name: 'Add a slot on Mon 30 Nov' }).evaluate((el: HTMLElement) => { el.click(); el.click() })
  await expect(freeIn(monday)).toHaveCount(before + 1)
  await monday.getByRole('button', { name: 'Remove the added slot on Mon 30 Nov' }).evaluate((el: HTMLElement) => { el.click(); el.click() })
  await expect(freeIn(monday)).toHaveCount(before)
  await expect(monday.getByRole('button', { name: /^Remove the added slot/ })).toHaveCount(0)
  // Two added slots go back one at a time, never both with one tap.
  await monday.getByRole('button', { name: 'Add a slot on Mon 30 Nov' }).click()
  await expect(freeIn(monday)).toHaveCount(before + 1)
  await monday.getByRole('button', { name: 'Add a slot on Mon 30 Nov' }).click()
  await expect(freeIn(monday)).toHaveCount(before + 2)
  await monday.getByRole('button', { name: 'Remove the added slot on Mon 30 Nov' }).click()
  await expect(freeIn(monday)).toHaveCount(before + 1)
  await monday.getByRole('button', { name: 'Remove the added slot on Mon 30 Nov' }).click()
  await expect(freeIn(monday)).toHaveCount(before)
})

test('resting the pointer on an ornament shows its handoff; passing over does not', async ({ page, hasTouch }) => {
  test.skip(Boolean(hasTouch), 'Touch devices have no hover: a tap opens the card.')
  await toFreeSlots(page)
  const card = page.locator('[class*="hover"][aria-hidden="true"]')
  await booked(page, 'AWG0103').hover()
  await page.waitForTimeout(200)
  await expect(card).toHaveCount(0)
  await page.mouse.move(2, 2)
  await page.waitForTimeout(700)
  await expect(card).toHaveCount(0)
  await booked(page, 'AWG0103').hover()
  await expect(card).toContainText('Vienna Wed 2')
  await expect(card).toContainText('AWG0103')
  await page.mouse.move(2, 2)
  await expect(card).toHaveCount(0)
})

// Drags with the mouse, or with a finger after a short hold (synthetic pointer events: the hold is the rule under test).
async function centre(target: Locator) {
  const box = (await target.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
async function drag(page: Page, from: Locator, to: Locator | null, touch: boolean) {
  await from.scrollIntoViewIfNeeded()
  // Both ends in the clear part of the screen, above the sale's bottom bar (the staff page scrolls inside itself).
  if (to) await to.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const a = await centre(from)
  const b = to ? await centre(to) : { x: a.x, y: a.y - 70 }
  if (!touch) {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(a.x + 12, a.y + 4, { steps: 2 })
    await page.mouse.move(b.x, b.y, { steps: 6 })
    await page.mouse.up()
    return
  }
  const fire = (type: string, at: { x: number; y: number }) =>
    from.dispatchEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: at.x, clientY: at.y, bubbles: true })
  await fire('pointerdown', a)
  await page.waitForTimeout(450)
  await fire('pointermove', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  await fire('pointermove', b)
  await fire('pointerup', b)
}

for (const touch of [false, true]) {
  test(`a booked ornament is dragged to a free slot (${touch ? 'finger, after a hold' : 'mouse'})`, async ({ page, isMobile }) => {
    test.skip(!touch && Boolean(isMobile), 'The mouse is for desktop sizes.')
    await toFreeSlots(page)
    const target = freeIn(dayRow(page, 'Sun 29 Nov')).nth(1)
    await drag(page, booked(page, 'AWG0103'), target, touch)
    // The same question as the tap: nothing moves before the yes, and no card opens.
    // (The list never shifts when a drag starts: the drop lands where the finger aimed.)
    await expect(dialog(page).getByRole('heading', { name: 'Move to Sun 29 Nov?' })).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Move', exact: true }).click()
    await expect(page.getByText('Moved to Sun 29 Nov.')).toBeVisible()
    await expect(dayRow(page, 'Sun 29 Nov').getByRole('button', { name: /, AWG0103/ })).toBeVisible()
    // Dropped anywhere else it stays, and it is not left "moving".
    await drag(page, booked(page, 'AWG0103'), null, touch)
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.getByText('Move this ornament')).toHaveCount(0)
    await expect(dayRow(page, 'Sun 29 Nov').getByRole('button', { name: /, AWG0103/ })).toBeVisible()
    // Saying no after a drop leaves nothing half done either.
    await drag(page, booked(page, 'AWG0103'), freeIn(dayRow(page, 'Mon 30 Nov')).first(), touch)
    await dialog(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByText('Move this ornament')).toHaveCount(0)
  })
}

test('a finger that swipes over an ornament scrolls: only a hold drags it', async ({ page }) => {
  await toFreeSlots(page)
  const from = booked(page, 'AWG0103')
  const a = await centre(from)
  const b = await centre(freeIn(dayRow(page, 'Sun 29 Nov')).first())
  const fire = (type: string, at: { x: number; y: number }) =>
    from.dispatchEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, clientX: at.x, clientY: at.y, bubbles: true })
  await fire('pointerdown', a)
  await fire('pointermove', b)
  await page.waitForTimeout(450)
  await fire('pointerup', b)
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByText('Move this ornament')).toHaveCount(0)
})

test('a finger that leaves the tile before the hold starts no drag, and nothing stays stuck', async ({ page }) => {
  await toFreeSlots(page)
  const from = booked(page, 'AWG0103')
  const a = await centre(from)
  const touch = { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, bubbles: true }
  await from.dispatchEvent('pointerdown', { ...touch, clientX: a.x, clientY: a.y })
  // It slides a few pixels, off the tile, and lifts there: the tile itself never hears of it.
  await page.locator('body').dispatchEvent('pointerup', { ...touch, clientX: a.x + 5, clientY: a.y + 5 })
  await page.waitForTimeout(450)
  await expect(page.locator('[data-dragging="true"]')).toHaveCount(0)
  // The next tap still opens the ornament.
  await from.click()
  await expect(dialog(page).getByRole('button', { name: 'Move to another slot' })).toBeVisible()
})

test('nothing above the list goes away when a drag starts: the slots stay under the finger', async ({ page }) => {
  await toFreeSlots(page)
  await booked(page, 'AWG0103').click()
  await dialog(page).getByRole('button', { name: 'Move to another slot' }).click()
  await dayRow(page, 'Sun 29 Nov').getByRole('button', { name: /^Move here/ }).first().click()
  await dialog(page).getByRole('button', { name: 'Move', exact: true }).click()
  await expect(page.getByText('Moved to Sun 29 Nov.')).toBeVisible()
  const from = booked(page, 'AWG0103')
  await expect(dayRow(page, 'Sun 29 Nov').getByRole('button', { name: /, AWG0103/ })).toBeVisible()
  // In the clear part of the screen and at rest (the staff page scrolls inside itself, smoothly by default).
  await from.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const a = await centre(from)
  const touch = { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, bubbles: true }
  await from.dispatchEvent('pointerdown', { ...touch, clientX: a.x, clientY: a.y })
  await page.waitForTimeout(450)
  await expect(page.locator('[data-dragging="true"]')).toHaveCount(1)
  // The "Moved" line is still there and the tile has not moved a pixel.
  await expect(page.getByText('Moved to Sun 29 Nov.')).toBeVisible()
  expect(await centre(from)).toEqual(a)
  await page.locator('body').dispatchEvent('pointercancel', { ...touch, clientX: a.x, clientY: a.y })
  await expect(page.locator('[data-dragging="true"]')).toHaveCount(0)
})

test('while an ornament chosen by a tap waits for its slot, nothing can be dragged', async ({ page }) => {
  await toFreeSlots(page)
  await booked(page, 'AWG0103').click()
  await dialog(page).getByRole('button', { name: 'Move to another slot' }).click()
  await expect(page.getByText('Move this ornament')).toBeVisible()
  const from = booked(page, 'AWG0103')
  const a = await centre(from)
  await from.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, bubbles: true, clientX: a.x, clientY: a.y })
  await page.waitForTimeout(450)
  await expect(page.locator('[data-dragging="true"]')).toHaveCount(0)
  await expect(page.getByText('Move this ornament')).toBeVisible()
})

test('the ornament of this sale is dragged to another free slot', async ({ page, isMobile }) => {
  await toFreeSlots(page)
  const sunday = dayRow(page, 'Sun 29 Nov')
  await freeIn(sunday).first().click()
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  const ours = list(page).locator('[data-ours="true"]')
  await expect(sunday.locator('[data-ours="true"]')).toHaveCount(1)
  await drag(page, ours, freeIn(dayRow(page, 'Mon 30 Nov')).first(), Boolean(isMobile))
  await expect(dayRow(page, 'Mon 30 Nov').locator('[data-ours="true"]')).toHaveCount(1)
  await expect(sunday.locator('[data-ours="true"]')).toHaveCount(0)
})
