import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { axe } from './helpers'
import { httpFixture, signedIn, today, marketDay } from './staff-fixture'

const PET_SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" rx="12" fill="#e9d8c3"/><circle cx="48" cy="52" r="24" fill="#8b5a3c"/><circle cx="38" cy="48" r="4" fill="#152033"/><circle cx="58" cy="48" r="4" fill="#152033"/><ellipse cx="48" cy="57" rx="5" ry="3.5" fill="#152033"/></svg>')
const PET_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const shotsDir = path.resolve(process.cwd(), '../tasks/audit-results/agenda-gaby-away-shots')
const postShotsDir = path.resolve(process.cwd(), '../tasks/audit-results/post-shipping-staff-shots')

test.describe('Agenda iPad', () => {
  test('clean header, matching paint and pickup cards, and hours-derived capacity', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 })
    const fixture = await httpFixture(page, { mixedHandoff: true })
    const item = fixture.items.get(fixture.original.id)!
    item.photos = [{ id: 'pet-1', name: 'pet.gif', dataUrl: '/api/photos/pet-1' }]
    await page.route('**/api/photos/pet-1', route => route.fulfill({ contentType: 'image/gif', body: PET_GIF }))
    await signedIn(page, `/staff/agenda?date=${today}`)

    const heading = page.getByRole('heading', { name: 'Agenda', exact: true })
    const gear = page.getByRole('button', { name: /^Painting hours for Fri,? 6 Nov$/, exact: true })
    await expect(heading.locator('..').getByRole('button')).toHaveCount(1)
    // The header carries the title, the ways to everything left to paint and to the free slots, and the gear: nothing else.
    await expect(heading.locator('..')).toHaveText(/^AgendaLeft to paint · 0Free slots · \d+$/)
    await expect(heading.locator('..').getByRole('link')).toHaveCount(2)
    await expect(page.locator('#staff-main').getByRole('button', { name: 'Today', exact: true })).toHaveCount(0)

    const paintHeading = page.getByRole('heading', { name: 'Paint sessions', exact: true, level: 2 })
    const pickupsHeading = page.getByRole('heading', { name: 'Pickups and deliveries', exact: true, level: 2 })
    await expect(paintHeading).toBeVisible()
    await expect(pickupsHeading).toBeVisible()
    const [paintBox, pickupsBox] = await Promise.all([paintHeading.boundingBox(), pickupsHeading.boundingBox()])
    expect(paintBox!.x).toBeLessThan(pickupsBox!.x)

    const pickups = page.locator('#agenda-pickups')
    await expect(pickups.getByText('All deliveries', { exact: true })).toHaveCount(0)
    const pickupCard = pickups.getByRole('button', { name: /AWGREVIEW/ })
    await expect(pickupCard).toContainText('AWGREVIEW')
    await expect(pickupCard).toContainText('17:00')
    await expect(pickupCard).toContainText('Pickup at Review Christmas Market')
    await expect(pickupCard.locator('[data-status="not_started"]')).toHaveText('To paint')
    await expect(pickupCard).not.toContainText('Luna')
    await expect(pickupCard).toContainText('Alex Review')
    await expect(pickupCard).not.toContainText('red matte')

    // Feedback 2 & Gear dialog grid: two equal columns with 16px gap inside card padding.
    await expect(page.getByText('1 booked · room for 10', { exact: true })).toBeVisible()
    await gear.click()
    const gearDialog = page.getByRole('dialog', { name: /^Painting hours · Fri,? 6 Nov$/, exact: true })
    await expect(gearDialog.getByRole('spinbutton')).toHaveCount(0)
    await expect(gearDialog.getByText('1 booked · room for 10', { exact: true })).toBeVisible()
    const startInput = gearDialog.getByLabel(/^Painting starts Fri,? 6 Nov$/, { exact: true })
    const endInput = gearDialog.getByLabel(/^Painting ends Fri,? 6 Nov$/, { exact: true })
    const dayCard = gearDialog.locator('article').first()
    const [startBox, endBox, cardBox] = await Promise.all([
      startInput.boundingBox(),
      endInput.boundingBox(),
      dayCard.boundingBox(),
    ])
    expect(Math.abs(startBox!.width - endBox!.width)).toBeLessThanOrEqual(1)
    expect(Math.round(endBox!.x - (startBox!.x + startBox!.width))).toBe(16)
    // 1px border + 16px card padding on both left and right edges.
    expect(Math.round(startBox!.x - cardBox!.x)).toBe(17)
    expect(Math.round((cardBox!.x + cardBox!.width) - (endBox!.x + endBox!.width))).toBe(17)
    await endInput.fill('13:00')
    await expect(gearDialog.getByText('1 booked · room for 3', { exact: true })).toBeVisible()
    await expect.poll(() => fixture.mutations.filter(m => m.path === `/api/painting-days/${today}`).at(-1)?.body)
      .toEqual({ open: true, openHour: 10, closeHour: 13 })
    await gearDialog.getByRole('button', { name: 'Close', exact: true }).click()

    const block = page.locator('[data-slot-id="block-review"]')
    await expect(block).toContainText('AWGREVIEW')
    await expect(block).toContainText('Alex Review')
    await expect(block).toContainText('Pickup Fri 17:00')
    await expect(block.locator('[data-status="not_started"]')).toHaveText('To paint')
    await expect(block).toHaveCSS('background-color', await pickupCard.evaluate(node => getComputedStyle(node).backgroundColor))
    await expect(block).not.toContainText('Luna')
    await expect(block).not.toContainText('12:00–13:00')

    // Feedback 6: larger pet photo using block height.
    const photo = block.getByAltText('Pet photo', { exact: true })
    await expect(photo).toBeVisible()
    const photoBox = (await photo.boundingBox())!
    expect(photoBox.width).toBeGreaterThanOrEqual(60)
    expect(photoBox.height).toBeGreaterThanOrEqual(60)

    // Audit 2: movable slot keeps touch-action: none so Safari does not hijack hold-to-move into scroll.
    expect(await block.evaluate(node => getComputedStyle(node).touchAction)).toBe('none')

    await axe(page)
  })

  test('short 15-minute move drag opens Confirm schedule change without navigating away (Audit 1)', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 })
    const fixture = await httpFixture(page)
    await signedIn(page, `/staff/agenda?date=${today}`)

    const block = page.locator('[data-slot-id="block-review"]')
    const bounds = (await block.boundingBox())!
    const gridBounds = (await block.locator('..').boundingBox())!
    const hourHeight = gridBounds.height / (marketDay.closeHour - marketDay.openHour)

    // Drag down by 15 minutes (pointer release stays inside the original 1h block!).
    const startX = bounds.x + bounds.width / 2
    const startY = bounds.y + bounds.height / 2
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    await page.mouse.move(startX, startY + 0.25 * hourHeight, { steps: 6 })
    await page.mouse.up()

    // Must stay on Agenda and show Confirm schedule change for 12:15–13:15.
    await expect(page).toHaveURL(/\/staff\/agenda/)
    const dialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('Move AWGREVIEW?')
    await expect(dialog).toContainText('12:15–13:15')
    await dialog.getByRole('button', { name: 'Save move', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(fixture.mutations.filter(m => m.path === '/api/agenda/blocks/block-review')).toEqual([
      { path: '/api/agenda/blocks/block-review', body: { date: today, startHour: 12.25 } },
    ])

    // Subsequent normal click still opens the order.
    await block.click()
    await expect(page).toHaveURL(/\/staff\/orders\/order-review$/)
  })

  test('keyboard and VoiceOver users can move a block and activate the calendar target (Audit 3)', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    const fixture = await httpFixture(page)
    await signedIn(page, `/staff/agenda?date=${today}`)

    // VoiceOver double-tap can dispatch detail=1 on .calendarTarget: must still propose a free time.
    await page.getByRole('button', { name: 'Choose a painting time', exact: true }).evaluate(node => {
      node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    })
    const newDialog = page.getByRole('dialog', { name: 'New paint session', exact: true })
    await expect(newDialog).toBeVisible()
    await newDialog.getByRole('button', { name: 'Close', exact: true }).click()

    // Keyboard-focusable Move control right after the movable slot opens the time picker.
    const moveButton = page.getByRole('button', { name: 'Move AWGREVIEW', exact: true })
    await moveButton.focus()
    await expect(moveButton).toBeFocused()
    await page.keyboard.press('Enter')

    const dialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('New start time', { exact: true }).fill('14:00')
    await expect(dialog).toContainText('14:00–15:00')
    await dialog.getByRole('button', { name: 'Save move', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(fixture.mutations.filter(m => m.path === '/api/agenda/blocks/block-review')).toEqual([
      { path: '/api/agenda/blocks/block-review', body: { date: today, startHour: 14 } },
    ])
    await axe(page)
  })

  test('a session can be made longer or shorter from the Move dialog', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    const fixture = await httpFixture(page)
    await signedIn(page, `/staff/agenda?date=${today}`)
    await page.getByRole('button', { name: 'Move AWGREVIEW', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
    const start = dialog.getByLabel('New start time', { exact: true })
    const end = dialog.getByLabel('End time', { exact: true })
    await expect(start).toHaveValue('12:00')
    await expect(end).toHaveValue('13:00')
    // Nothing changed yet: saving asks for a different time.
    await dialog.getByRole('button', { name: 'Save move', exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText('Choose a different time.')
    // Under 15 minutes is refused before anything is sent.
    await end.fill('12:05')
    await dialog.getByRole('button', { name: 'Save move', exact: true }).click()
    await expect(dialog.getByRole('alert')).toHaveText('A session lasts at least 15 minutes.')
    // Same start, half an hour longer.
    await end.fill('13:30')
    await expect(dialog).toContainText('12:00–13:30')
    await dialog.getByRole('button', { name: 'Save move', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    expect(fixture.mutations.filter(m => m.path === '/api/agenda/blocks/block-review')).toEqual([
      { path: '/api/agenda/blocks/block-review', body: { date: today, startHour: 12, endHour: 13.5 } },
    ])
  })

  test('Vienna delivery block displays Vienna weekday 18–20 in the calendar (Feedback 7)', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    const fixture = await httpFixture(page, { mixedHandoff: true })
    const ornament = fixture.items.get(fixture.original.id)!
    ornament.delivery = {
      kind: 'vienna',
      marketId: 'market-home',
      marketDayId: 'day-vienna',
      deliveryDate: '2026-12-02',
      pickupHour: null,
      address: { line1: 'Examplegasse 2', postalCode: '1010', city: 'Vienna' },
    }
    await signedIn(page, `/staff/agenda?date=${today}`)
    const block = page.locator('[data-slot-id="block-review"]')
    await expect(block).toContainText('AWGREVIEW')
    await expect(block).toContainText('Vienna Wed 18–20')
    await expect(block).not.toContainText('12:00–13:00')
  })

  test('a painted session leaves Paint sessions and frees its time', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 })
    await httpFixture(page, { finished: true })
    await signedIn(page, `/staff/agenda?date=${today}`)
    const calendar = page.locator('[data-calendar]')
    await expect(calendar).toBeVisible()
    // Painted means done here: no card on the board and no marker above it. Its handover lives in the pickups.
    await expect(calendar.locator('[data-slot-id="block-review"]')).toHaveCount(0)
    await expect(page.getByRole('list', { name: 'Painted sessions' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /AWGREVIEW painted/ })).toHaveCount(0)
    const grid = (await calendar.boundingBox())!
    const hourHeight = grid.height / (marketDay.closeHour - marketDay.openHour)
    await page.mouse.click(grid.x + grid.width / 2, grid.y + 2 * hourHeight + 2)
    const proposal = page.getByRole('dialog', { name: 'New paint session' })
    await expect(proposal.getByLabel('Paint start', { exact: true })).toHaveValue('12:00')
    await expect(proposal.getByLabel('Paint end', { exact: true })).toHaveValue('13:00')
  })

  test('Gaby away card replaces calendar at other stall, expands read-only, and restores normal calendar at Gaby stall', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-11-28T14:10:00Z'))
    await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-spittelberg'))
    await page.goto('/staff/agenda')
    await page.getByLabel('Email', { exact: true }).fill('gaby@artwithgab.com')
    await page.getByLabel('Password', { exact: true }).fill('gaby')
    await page.getByRole('button', { name: /Enter|Sign in/ }).click()

    await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()
    const day = page.getByRole('group', { name: 'Agenda day' }).getByRole('button', { name: /Sat 28 Nov.*(Rathausplatz|Spittelberg)/ })
    await expect(day).toHaveAccessibleName(/Sat 28 Nov.*(?:Rathausplatz.*Spittelberg|Spittelberg.*Rathausplatz)/)
    await expect(day).toHaveAttribute('title', /Rathausplatz.*Spittelberg|Spittelberg.*Rathausplatz/)
    await expect(day.locator('svg[data-icon="stall"]')).toBeVisible()

    // Hold reveals the names while leaving the selected day alone.
    const nextDay = page.getByRole('group', { name: 'Agenda day' }).getByRole('button', { name: /Sun 29 Nov/ })
    const marketNames = (await nextDay.getAttribute('title'))!
    await nextDay.dispatchEvent('pointerdown', { pointerType: 'touch', pointerId: 2, isPrimary: true })
    await expect(page.getByText(marketNames, { exact: true })).toBeVisible()
    await nextDay.dispatchEvent('pointerup', { pointerType: 'touch', pointerId: 2, isPrimary: true })
    await nextDay.dispatchEvent('click', { detail: 1 })
    await expect(day).toHaveAttribute('aria-pressed', 'true')

    // Gaby away compact card replaces the calendar by default.
    await expect(page.getByText('Gaby is painting at Rathausplatz this day.', { exact: true })).toBeVisible()
    await expect(page.getByText('3 booked · room for 6', { exact: true })).toBeVisible()
    await expect(page.locator('[data-calendar="true"]')).toHaveCount(0)

    const isIpad = testInfo.project.name === 'ipadPortrait' || testInfo.project.name === 'ipadLandscape'
    if (isIpad) {
      fs.mkdirSync(shotsDir, { recursive: true })
      await page.screenshot({ path: path.join(shotsDir, `agenda-gaby-away-${testInfo.project.name}.png`), fullPage: true })
    }

    // Show sessions expands the calendar read-only (no hold-to-move, no hold-for-new-sale).
    await page.getByRole('button', { name: 'Show sessions', exact: true }).click()
    const calendar = page.locator('[data-calendar="true"]')
    await expect(calendar).toBeVisible()
    await expect(calendar).toHaveAttribute('data-readonly', 'true')
    await expect(page.getByRole('button', { name: 'Choose a painting time' })).toHaveCount(0)
    await expect(page.locator('[data-slot-move]')).toHaveCount(0)
    await expect(page.locator('[data-movable="true"]')).toHaveCount(0)
    // Painted sessions are gone from the board; only what is still to paint remains.
    await expect(page.getByRole('list', { name: 'Painted sessions' })).toHaveCount(0)
    await expect(calendar.locator('[data-slot-id="blk-102"]')).toHaveCount(0)
    await expect(calendar.locator('[data-slot-id="blk-101"]')).toHaveCount(0)
    await expect(calendar.locator('[data-slot-id="blk-106"]')).toBeVisible()

    // Attempting a drag on a movable-looking slot or free time does not open move or new-sale dialog.
    const slot = page.locator('[data-slot-id="blk-106"]')
    await slot.scrollIntoViewIfNeeded()
    const slotBox = (await slot.boundingBox())!
    await page.mouse.move(slotBox.x + slotBox.width / 2, slotBox.y + slotBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(slotBox.x + slotBox.width / 2, slotBox.y + slotBox.height / 2 + 40, { steps: 5 })
    await page.mouse.up()
    await expect(page.getByRole('dialog', { name: 'Confirm schedule change' })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'New paint session' })).toHaveCount(0)

    // Gear dialog check & screenshot at both iPad sizes.
    await page.getByRole('button', { name: /^Painting hours for Sat,? 28 Nov$/, exact: true }).click()
    const gearDialog = page.getByRole('dialog', { name: /^Painting hours · Sat,? 28 Nov$/, exact: true })
    await expect(gearDialog).toBeVisible()
    const market = gearDialog.getByLabel('Gaby paints at')
    await expect(market).toHaveValue('')
    await expect(market.locator('option:checked')).toHaveText('Automatic · Rathausplatz')
    await expect(gearDialog.getByText('3 booked · room for 6', { exact: true })).toBeVisible()
    if (isIpad) {
      await page.screenshot({ path: path.join(shotsDir, `agenda-gear-${testInfo.project.name}.png`) })
    }
    await gearDialog.getByRole('button', { name: 'Close', exact: true }).click()

    // Switch active stall to Rathausplatz (where Gaby is painting): normal interactive calendar returns.
    const changeBtn = page.getByRole('button', { name: 'Change market, currently at Christkindlmarkt Spittelberg' })
    await changeBtn.click()
    const picker = page.getByRole('dialog', { name: 'I’m at' })
    await picker.getByRole('button', { name: 'Rathausplatz', exact: true }).click()
    await expect(page.getByText('Gaby is painting at Rathausplatz this day.')).toHaveCount(0)
    await expect(page.locator('[data-calendar="true"]')).toBeVisible()
    await expect(page.getByText('3 booked · room for 6', { exact: true })).toBeVisible()
    await expect(page.locator('[data-movable="true"]')).toHaveCount(1)

    if (isIpad) {
      await page.screenshot({ path: path.join(shotsDir, `agenda-gaby-here-${testInfo.project.name}.png`), fullPage: true })
    }

    await axe(page)
  })

  test('Agenda Post card, Deliveries At the Post with numbers, Order page Parcel cell & Stock Post settings', async ({ page }, testInfo) => {
    const postDay: import('../src/domain/types').AgendaDay = {
      marketDay: { id: 'day-post-01', marketId: 'market-home', date: '2026-12-01', openHour: 10, closeHour: 13, isToday: false },
      market: { id: 'market-home', name: 'Casa', kind: 'home', totalCost: 0, startDate: null, finishDate: null, stall: null },
      slots: [],
      deliveries: [
        {
          orderId: 'order-review', orderCode: 'AWGREVIEW', itemId: 'item-order-review',
          title: 'Luna', customerName: 'Alex Review', color: 'red', finish: 'matte', backName: 'LUNA',
          productionStatus: 'finished', handedOver: false, deliveryKind: 'post',
          pickupHour: null, methodLabel: 'Post · Tue 1 Dec', timeLabel: null, phone: '+43 660 1234567',
          addressLabel: 'Herrengasse 14, Top 3 · 8010 Graz', photoUrl: '/api/photos/pet-1',
          remaining: 37, paymentState: 'deposit', kind: 'custom', postalCode: '8010',
        },
        {
          orderId: 'order-post-2', orderCode: 'AWGPOST2', itemId: 'item-post-2',
          title: 'Milo', customerName: 'Julia Graz', color: 'green', finish: 'shiny', backName: 'MILO',
          productionStatus: 'finished', handedOver: false, deliveryKind: 'post',
          pickupHour: null, methodLabel: 'Post · Tue 1 Dec', timeLabel: null, phone: '+43 660 9999999',
          addressLabel: 'Sackstraße 2 · 8010 Graz', photoUrl: '/api/photos/pet-1',
          remaining: 0, paymentState: 'paid', kind: 'custom', postalCode: '8010',
        },
      ],
    }
    const fixture = await httpFixture(page, { finished: true, extraAgendaDays: [postDay] })
    await page.route('**/api/photos/pet-1', route => route.fulfill({ contentType: 'image/svg+xml', body: PET_SVG }))
    const postItem = fixture.items.get(fixture.original.id)!
    postItem.photos = [{ id: 'pet-1', name: 'pet.gif', dataUrl: '/api/photos/pet-1' }]
    postItem.backName = 'LUNA'
    postItem.delivery = {
      kind: 'post',
      deliveryDate: '2026-12-01',
      arrivalFrom: '2026-12-03',
      arrivalTo: '2026-12-04',
      address: { line1: 'Herrengasse 14', line2: 'Top 3', postalCode: '8010', city: 'Graz' },
    }
    const postOrder2 = {
      ...fixture.original,
      id: 'order-post-2',
      code: 'AWGPOST2',
      paymentState: 'paid' as const,
      paymentMethod: 'card' as const,
      amountPaid: 57,
      itemIds: ['item-post-2'],
    }
    fixture.records.set(postOrder2.id, postOrder2)
    fixture.items.set(postOrder2.id, {
      ...postItem,
      id: 'item-post-2',
      orderId: postOrder2.id,
      petName: 'Milo',
      backName: 'MILO',
      color: 'green',
      finish: 'shiny',
    })

    // Keep postDay delivery handedOver state in sync after Handed to Post mutates fixture.items.
    await page.route('**/api/orders/order-post-2/handed-over', async route => {
      const body = route.request().postDataJSON() as { handedOver: boolean }
      postDay.deliveries[1].handedOver = body.handedOver
      await route.fallback()
    })

    // 1. Agenda Pickups and deliveries card shows "Post · Tue 1 Dec" with parcel count.
    await signedIn(page, '/staff/agenda?date=2026-12-01')
    const postCard = page.locator('#agenda-pickups').getByRole('button', { name: /Post · Tue 1 Dec/ })
    await expect(postCard).toContainText('2 parcels')
    await postCard.click()

    // 2. Deliveries · To ship (the old ?day=…&kind=post link lands there): both parcels under their Post day.
    await expect(page).toHaveURL(/\/staff\/deliveries\?day=2026-12-01&kind=post/)
    await expect(page.getByRole('heading', { name: 'Deliveries', exact: true, level: 1 })).toBeVisible()
    await expect(page.getByRole('tab', { name: /^To ship · 2/ })).toHaveAttribute('aria-selected', 'true')
    const postGroup = page.getByRole('region', { name: /^Post Tue,? 1 Dec$/ })
    const dueRow = postGroup.getByRole('listitem').filter({ hasText: 'AWGREVIEW' })
    const paidRow = postGroup.getByRole('listitem').filter({ hasText: 'AWGPOST2' })
    await expect(dueRow).toContainText('Due €37.00')
    await expect(paidRow).toContainText('Paid')
    await expect(paidRow).toContainText('Ready')
    await expect(paidRow).toContainText('8010 Graz')
    // One line per parcel: the arrival waits for In progress.
    await expect(paidRow).not.toContainText('Thu 3 – Fri 4 Dec')

    // Select both: the bar offers "I delivered them" and "At the Post".
    for (const code of ['AWGREVIEW', 'AWGPOST2']) await page.getByRole('checkbox', { name: new RegExp(`^Select .*, ${code}$`) }).check()
    const bar = page.getByRole('group', { name: 'Selected parcels', exact: true })
    await expect(bar).toContainText('2 selected')
    await expect(bar.getByRole('button', { name: 'I delivered them', exact: true })).toBeVisible()
    for (const button of await bar.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await bar.getByRole('button', { name: 'At the Post', exact: true }).click()

    // At the Post: one row per parcel; a number each is required, the money due asks how it was paid.
    const panel = page.getByRole('region', { name: 'At the Post · 2', exact: true })
    const dueCard = panel.getByRole('listitem').filter({ hasText: 'AWGREVIEW' }).first()
    const paidCard = panel.getByRole('listitem').filter({ hasText: 'AWGPOST2' }).first()
    await expect(dueCard).toContainText('Herrengasse 14, Top 3')
    await expect(dueCard.getByRole('group', { name: '€37.00 due · paid by', exact: true })).toBeVisible()
    await expect(paidCard.getByRole('group', { name: /due · paid by/ })).toHaveCount(0)
    const save = panel.getByRole('button', { name: 'Handed to Post · 2', exact: true })
    expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(56)
    // Handed to Post waits for every number.
    await expect(panel).toContainText('0 of 2 numbers in')
    await expect(save).toBeDisabled()
    await paidCard.getByLabel('Tracking number', { exact: true }).fill('1004 5678 9012')
    await expect(save).toBeDisabled()
    await dueCard.getByLabel('Tracking number', { exact: true }).fill('100456789012')
    await save.click()
    await expect(dueCard).toContainText('Same number as AWGPOST2.')
    await dueCard.getByLabel('Tracking number', { exact: true }).fill('100456789099')
    await save.click()
    await expect(dueCard.getByRole('alert')).toHaveText('Choose how it was paid.')
    expect(fixture.mutations.filter(m => m.path.endsWith('/handed-over'))).toHaveLength(0)

    if (testInfo.project.name === 'ipadLandscape' || testInfo.project.name === 'staff-phone-360x640') {
      fs.mkdirSync(postShotsDir, { recursive: true })
      const tag = testInfo.project.name === 'ipadLandscape' ? 'ipad-1180' : 'phone-360'
      await page.screenshot({ path: path.join(postShotsDir, `ship-list-${tag}.png`), fullPage: true })
    }

    await dueCard.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
    await save.click()
    await expect(page.getByRole('status').filter({ hasText: 'Handed to Post · 2 parcels' })).toBeVisible()
    expect(fixture.mutations.filter(m => m.path.endsWith('/handed-over')).map(m => [m.path, m.body])).toEqual([
      ['/api/orders/order-review/handed-over', { handedOver: true, itemIds: ['item-order-review'], trackingNumber: '100456789099', collectMethod: 'cash' }],
      ['/api/orders/order-post-2/handed-over', { handedOver: true, itemIds: ['item-post-2'], trackingNumber: '100456789012' }],
    ])
    await expect(page.getByRole('tab', { name: /^In progress · 2/ })).toBeVisible()
    await page.getByRole('tab', { name: /^In progress/ }).click()
    await expect(page).toHaveURL(/ship=progress/)
    await expect(page.getByRole('listitem').filter({ hasText: 'AWGPOST2' })).toContainText('Not scanned yet')

    // 3. Order detail: the Parcel cell says what Deliveries says, and the number can still be corrected there
    //    ("Edit number"); there is no second Post panel under the ornaments.
    await page.getByRole('listitem').filter({ hasText: 'AWGPOST2' }).getByRole('link', { name: 'Alex Review', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'AWGPOST2', exact: true })).toBeVisible()
    await expect(page.getByText('Not scanned yet', { exact: true })).toBeVisible()
    await expect(page.getByText('Handed to Austrian Post.')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Post shipping', exact: true })).toHaveCount(0)
    const trackLink = page.getByRole('link', { name: 'Track parcel …6789012', exact: true })
    await expect(trackLink).toHaveAttribute('href', 'https://www.post.at/s/sendungsdetails?snr=100456789012')
    await page.getByRole('button', { name: 'Edit number', exact: true }).click()
    const edit = page.getByRole('dialog', { name: 'Edit number · Alex Review', exact: true })
    await edit.getByLabel('Tracking number', { exact: true }).fill('AT9876543210')
    await edit.getByRole('button', { name: 'Save number', exact: true }).click()
    await expect(page.getByRole('link', { name: 'Track parcel …6543210', exact: true })).toHaveAttribute('href', 'https://www.post.at/s/sendungsdetails?snr=AT9876543210')

    // AWGREVIEW unshipped again: the Parcel cell names its Post day and arrival, and Handed to Post asks the number.
    const review = fixture.records.get('order-review')!
    Object.assign(review, { handedOver: false, trackingNumber: null, trackingUrl: null, paymentState: 'paid', amountPaid: review.total })
    fixture.items.get('order-review')!.handedOver = false
    await page.goto('/staff/orders/order-review')
    await expect(page.getByText(/^Post day Tue,? 1 Dec$/)).toBeVisible()
    await expect(page.getByText(/^Arrives Thu,? 3 – Fri,? 4 Dec$/)).toBeVisible()
    await page.getByRole('button', { name: 'Handed to Post', exact: true }).click()
    const handOver = page.getByRole('dialog', { name: 'Handed to Post', exact: true })
    const confirm = handOver.getByRole('button', { name: 'Handed to Post', exact: true })
    await expect(confirm).toBeDisabled()
    await handOver.getByLabel('Post tracking number', { exact: true }).fill('AT1122 3344 55')
    await confirm.click()
    await expect(page.getByRole('link', { name: 'Track parcel …2334455', exact: true })).toBeVisible()
    await expect(page.getByText('Shipped', { exact: true })).toBeVisible()
    expect(fixture.mutations.filter(m => m.path === '/api/orders/order-review/handed-over').at(-1)?.body).toEqual({
      handedOver: true,
      itemIds: ['item-order-review'],
      trackingNumber: 'AT1122334455',
    })
    await axe(page)

    // 4. Stock: shipping fee and Post collection weekdays (1–5) autosave with PRICES_CHANGED handling, plus overrides.
    await page.goto('/staff/inventory')
    await expect(page.getByRole('button', { name: 'Save prices' })).toHaveCount(0)
    await expect(page.getByLabel('Post shipping', { exact: true })).toHaveValue('5.00')
    await page.getByLabel('Post shipping', { exact: true }).fill('6.50')
    await page.getByLabel('Post shipping', { exact: true }).blur()
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
    await page.getByRole('checkbox', { name: 'Monday', exact: true }).locator('..').click()
    await expect.poll(() => fixture.mutations.filter(m => m.path === '/api/prices').length).toBe(2)
    expect(fixture.mutations.filter(m => m.path === '/api/prices').at(-1)?.body).toMatchObject({
      shippingFee: 6.5,
      postCollectionDays: ['monday', 'tuesday', 'friday'],
    })
    // The back-name letter limit sits with the prices and autosaves as a whole number from 1 to 20.
    const nameMax = page.getByLabel('Name on the back (max. letters)', { exact: true })
    await expect(nameMax).toHaveValue('5')
    await nameMax.fill('0')
    await expect(page.getByText('Enter a whole number from 1 to 20.')).toBeVisible()
    await nameMax.fill('6')
    await nameMax.blur()
    await expect.poll(() => fixture.mutations.filter(m => m.path === '/api/prices').length).toBe(3)
    expect(fixture.mutations.filter(m => m.path === '/api/prices').at(-1)?.body).toMatchObject({ backNameMax: 6 })

    // Simulate PRICES_CHANGED from another device on a subsequent weekday toggle -> reloads fresh values and alerts.
    let conflictOnce = true
    await page.route('**/api/prices', async route => {
      if (route.request().method() === 'PUT' && conflictOnce) {
        conflictOnce = false
        return route.fulfill({ status: 409, json: { code: 'PRICES_CHANGED', message: 'Someone changed the prices meanwhile.' } })
      }
      await route.fallback()
    })
    await page.getByRole('checkbox', { name: 'Wednesday', exact: true }).locator('..').click()
    await expect(page.getByRole('alert')).toContainText('Someone else changed the prices or collection days.')
    await expect(page.getByRole('checkbox', { name: 'Wednesday', exact: true })).not.toBeChecked()

    await page.getByLabel('Date', { exact: true }).fill('2026-12-09')
    await page.getByRole('button', { name: 'Add extra date', exact: true }).click()
    await expect(page.getByRole('list', { name: 'Post collection date overrides' })).toContainText('Wed 9 Dec')
    await expect(page.getByRole('list', { name: 'Post collection date overrides' })).toContainText('Extra collection')

    if (testInfo.project.name === 'ipadLandscape' || testInfo.project.name === 'staff-phone-360x640') {
      fs.mkdirSync(postShotsDir, { recursive: true })
      const tag = testInfo.project.name === 'ipadLandscape' ? 'ipad-1180' : 'phone-360'
      await page.screenshot({ path: path.join(postShotsDir, `stock-prices-${tag}.png`), fullPage: true })
    }

    await page.getByRole('button', { name: 'Remove override for Wed 9 Dec', exact: true }).click()
    await expect(page.getByText('No date overrides set.')).toBeVisible()
    await axe(page)
  })

  test('Deliveries keeps a multi-item Post parcel under Still to paint until every ornament is painted', async ({ page }) => {
    const fixture = await httpFixture(page, { multi: true, finished: false })
    for (const row of [fixture.items.get(fixture.original.id)!, fixture.extraItem!]) {
      row.delivery = { kind: 'post', deliveryDate: '2026-12-01', arrivalFrom: '2026-12-03', arrivalTo: '2026-12-04', address: { line1: 'Herrengasse 14', postalCode: '8010', city: 'Graz' } }
      row.photos = [{ id: 'pet-1', name: 'pet.gif', dataUrl: '/api/photos/pet-1' }]
    }
    await page.route('**/api/photos/pet-1', route => route.fulfill({ contentType: 'image/svg+xml', body: PET_SVG }))
    await signedIn(page, '/staff/deliveries?day=2026-12-01&kind=post')
    await expect(page.getByRole('button', { name: 'Ready to send · 0', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('Nothing ready to send.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Still to paint · 1', exact: true }).click()
    const row = page.getByRole('listitem').filter({ hasText: 'AWGREVIEW' })
    await expect(row).toContainText('To paint')
    await expect(row).toContainText('Luna, Milo')
    // Not selectable: nothing can be handed to Post while an ornament is unpainted.
    await expect(page.getByRole('checkbox')).toHaveCount(0)
  })

  test('Agenda per-block Make room moves movable block with popup and shows plain 409 errors', async ({ page }) => {
    const fixture = await httpFixture(page)
    const item = fixture.items.get(fixture.original.id)!
    item.photos = [{ id: 'pet-1', name: 'pet.gif', dataUrl: '/api/photos/pet-1' }]
    item.delivery = {
      kind: 'post',
      deliveryDate: '2026-12-01',
      arrivalFrom: '2026-12-03',
      arrivalTo: '2026-12-04',
      address: { line1: 'Herrengasse 14', postalCode: '8010', city: 'Graz' },
    }
    await page.route('**/api/photos/pet-1', route => route.fulfill({ contentType: 'image/gif', body: PET_GIF }))

    let mode: 'no_slot' | 'not_movable' | 'ok' = 'no_slot'
    const calls: string[] = []
    await page.route('**/api/agenda/blocks/*/make-room*', route => {
      calls.push(new URL(route.request().url()).search)
      if (mode === 'no_slot') {
        return route.fulfill({ status: 409, json: { code: 'NO_SLOT_KEEPS_PROMISE', message: 'No free slot before the handoff day. Move the session by hand.' } })
      }
      if (mode === 'not_movable') {
        return route.fulfill({ status: 409, json: { code: 'SESSION_NOT_MOVABLE', message: 'This session cannot be moved: it is handed over the day it is painted.' } })
      }
      return route.fulfill({
        status: 200,
        json: {
          moved: [{
            itemId: item.id,
            orderCode: fixture.original.code,
            from: { date: today, startHour: 12, endHour: 13 },
            to: { date: '2026-11-09', startHour: 10, endHour: 11 },
          }],
        },
      })
    })

    await signedIn(page, `/staff/agenda?date=${today}`)
    // The card has one visible button, Move; Make room lives inside its dialog, so a stray tap moves nothing.
    await expect(page.getByRole('button', { name: /^Make room/ })).toHaveCount(0)
    const moveBtn = page.getByRole('button', { name: 'Move AWGREVIEW', exact: true })
    await expect(moveBtn).toBeVisible()
    const box = (await moveBtn.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    await moveBtn.click()
    const moveDialog = page.getByRole('dialog', { name: 'Confirm schedule change', exact: true })
    const makeRoomBtn = moveDialog.getByRole('button', { name: 'Make room', exact: true })
    await expect(makeRoomBtn).toBeVisible()

    // 409 NO_SLOT_KEEPS_PROMISE
    await makeRoomBtn.click()
    await expect(moveDialog.getByRole('alert')).toContainText('No free slot before the handoff day')

    // 409 SESSION_NOT_MOVABLE
    mode = 'not_movable'
    await makeRoomBtn.click()
    await expect(moveDialog.getByRole('alert')).toContainText('cannot be moved')

    // The first tap only asks: it shows where the session would go and moves nothing.
    mode = 'ok'
    calls.length = 0
    await makeRoomBtn.click()
    const popup = page.getByRole('dialog', { name: 'Move this session?', exact: true })
    await expect(popup).toBeVisible()
    await expect(popup).toContainText('AWGREVIEW')
    await expect(popup).toContainText('Fri 12:00')
    await expect(popup).toContainText('Mon 10:00')
    expect(calls).toEqual(['?preview=true'])
    await axe(page)
    // Closing it leaves the session where it was.
    await popup.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(popup).toHaveCount(0)
    expect(calls).toEqual(['?preview=true'])

    // Only "Move session" makes the move.
    await moveBtn.click()
    await makeRoomBtn.click()
    await popup.getByRole('button', { name: 'Move session', exact: true }).click()
    await expect(popup).toHaveCount(0)
    expect(calls).toEqual(['?preview=true', '?preview=true', ''])
    await expect(page.getByRole('dialog', { name: 'Session moved' })).toHaveCount(0)
  })
})
