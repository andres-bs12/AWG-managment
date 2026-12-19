import { test, expect, type Page } from '@playwright/test'
import { axe } from './helpers'
import { staffUser, token, today, marketDay, spareMarket, httpFixture, navigation, signedIn, chooseSizes } from './staff-fixture'

async function addInlineFinishedPiece(page: Page, id = 'RM01') {
  await page.getByRole('button', { name: /Add finished/ }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('list', { name: 'Ready ornaments' }).getByRole('button', { name: new RegExp(`^${id} ·`) }).last().click()
}

async function newInlineFinishedSale(page: Page) {
  await addInlineFinishedPiece(page)
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('radio', { name: /^Paid/ }).locator('..').click()
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Open order', exact: true })).toBeVisible()
}

test('login retains the requested route and rejects an incorrect password', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/staff/me', route => route.fulfill({ status: 401, json: { message: 'Session expired.' } }))
  let allowed = false
  await page.route('**/api/staff/login', route => route.fulfill(allowed ? { json: { user: staffUser, token } } : { status: 401, json: { code: 'BAD_CREDENTIALS', message: 'Email or password is incorrect.' } }))
  await page.goto('/staff/inventory')
  await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible()
  await page.getByLabel('Email', { exact: true }).fill(staffUser.email)
  await page.getByLabel('Password', { exact: true }).fill('incorrect')
  await page.getByRole('button', { name: /Enter|Sign in/ }).click()
  await expect(page.getByRole('alert')).toContainText('incorrect')
  await axe(page)
  allowed = true
  await page.getByLabel('Password', { exact: true }).fill('correct-staff-password')
  await page.getByRole('button', { name: /Enter|Sign in/ }).click()
  await expect(page).toHaveURL(/\/staff\/inventory$/)
})

test('offline boot retains the token, retries, and failed logout clears the shared device', async ({ page }) => {
  const fixture = await httpFixture(page)
  fixture.setMeStatus('offline')
  await page.goto('/staff/agenda')
  await expect(page.getByText('Offline — retrying', { exact: false })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('awg-staff-token'))).toBe(token)
  fixture.setMeStatus(200)
  await page.getByRole('button', { name: 'Retry session', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()
  fixture.setLogoutOffline()
  await page.evaluate(() => {
    localStorage.setItem('awg-form-token:AWGABC123', JSON.stringify({ token: 'customer-token', savedAt: Date.now() }))
    localStorage.setItem('awg-form-token:AWGOLD12', 'legacy-token')
  })
  const logout = page.getByRole('button', { name: 'Log out', exact: true })
  if (!await logout.isVisible()) await page.getByRole('button', { name: 'More', exact: true }).click()
  await logout.click()
  await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('awg-staff-token'))).toBeNull()
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('awg-form-token:')))).toEqual([])
  await page.goBack()
  await expect(page.getByRole('navigation', { name: /^Staff(?: tabs)?$/ })).toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: 'Search orders', exact: true })).toHaveCount(0)
  await page.goto('/staff/orders/order-review')
  await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible()
})

test('401 redirects through the router, keeps the draft, and restores its route after login', async ({ page }) => {
  const fixture = await httpFixture(page)
  // New sale reads the agenda on mount; expiring it before that read lands would 401 from this page.
  const agendaLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/agenda/days')
  await signedIn(page, '/staff/sales/new')
  await agendaLoaded
  await addInlineFinishedPiece(page)
  const stored = await page.evaluate(() => sessionStorage.getItem('awg-sale-draft'))
  await page.evaluate(() => { (window as Window & { staffNavigationProbe?: string }).staffNavigationProbe = 'kept' })
  fixture.expireAgenda()
  await navigation(page, '/staff/agenda?date=2026-11-06')
  await expect(page).toHaveURL(/\/staff\/login\?.*expired=1/)
  await expect(page.getByText(/Session expired, sign in again/)).toBeVisible()
  expect(await page.evaluate(() => (window as Window & { staffNavigationProbe?: string }).staffNavigationProbe)).toBe('kept')
  expect(await page.evaluate(() => sessionStorage.getItem('awg-sale-draft'))).toBe(stored)
  await page.getByLabel('Email', { exact: true }).fill(staffUser.email)
  await page.getByLabel('Password', { exact: true }).fill('correct-staff-password')
  // Do not hit the deliberately expired agenda again after authentication.
  await page.route('**/api/agenda/days', route => route.fulfill({ json: [] }))
  await page.getByRole('button', { name: /Enter|Sign in/ }).click()
  await expect(page).toHaveURL(/\/staff\/agenda\?date=2026-11-06$/)
})

test('a fresh sale consumes the query once, survives reload, and sends a new HTTP idempotency key', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, '/staff/sales/new')
  await newInlineFinishedSale(page)
  await expect.poll(() => fixture.saleRequests.length).toBe(1)
  const first = fixture.saleRequests[0]
  expect(first.input.items[0].marketOrnamentId).toBe('RM01')
  await page.locator('a[href="/staff/sales/new?fresh=1"]:visible').first().click()
  await expect(page).toHaveURL(/\/staff\/sales\/new$/)
  await addInlineFinishedPiece(page, 'RM02')
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('awg-sale-draft')!).items.length)).toBe(1)
  const secondKey = await page.evaluate(() => JSON.parse(sessionStorage.getItem('awg-sale-draft')!).idempotencyKey)
  expect(secondKey).toBeTruthy()
  expect(secondKey).not.toBe(first.key)
  await page.reload()
  await expect(page.getByRole('heading', { name: /RM02 · Red · Matte/ })).toBeVisible()
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('radio', { name: /^Paid/ }).locator('..').click()
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect.poll(() => fixture.saleRequests.length).toBe(2)
  expect(fixture.saleRequests[1].key).toBe(secondKey)
  expect(fixture.saleRequests[1].input.items[0].marketOrnamentId).toBe('RM02')
  expect(fixture.saleRequests[1].id).not.toBe(first.id)
  await expect(page.getByRole('link', { name: 'Open order', exact: true })).toHaveAttribute('href', `/staff/orders/${fixture.saleRequests[1].id}`)
  await axe(page)
})

for (const status of ['sold', 'unpainted'] as const) {
  test(`a finished piece that becomes ${status} refreshes stock and can be replaced`, async ({ page }) => {
    const fixture = await httpFixture(page)
    await signedIn(page, '/staff/sales/new')
    await addInlineFinishedPiece(page)
    await chooseSizes(page)
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
    fixture.marketPieces[0].status = status
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(status === 'sold' ? 'has already been sold' : 'is no longer Ready')
    await expect(page.getByText('Piece no longer available.')).toBeVisible()
    await page.getByRole('button', { name: 'Change piece', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('list', { name: 'Ready ornaments' }).getByRole('button', { name: /^RM02 ·/ }).click()
    await expect(page.getByRole('heading', { name: /^RM02 · Red · Matte/ })).toBeVisible()
    await chooseSizes(page)
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(page.getByRole('link', { name: 'Open order', exact: true })).toBeVisible()
    expect(fixture.saleRequests[0].input.items[0].marketOrnamentId).toBe('RM02')
  })
}

test('custom calendar sale reaches QR, and fresh starts a second custom order with its own payment', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, `/staff/sales/new?date=${today}&start=13&end=14`)
  await expect(page.getByRole('heading', { name: /Custom 1/ })).toBeVisible()
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByText(/^Fri,? 6 Nov · 13:00–14:00$/, { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })).toBeVisible()
  await expect.poll(() => fixture.saleRequests.length).toBe(1)
  const first = fixture.saleRequests[0]
  expect(first.input.soldOnMarketDayId).toBe(marketDay.id)
  expect(first.input.items).toEqual([expect.objectContaining({ kind: 'custom', paintDate: today, paintStart: 13, paintEnd: 14, deliveryKind: 'market', pickupHour: 14 })])
  await expect(page.getByRole('complementary').filter({ has: page.getByRole('heading', { name: 'Order summary', exact: true }) })).toContainText(fixture.records.get(first.id)!.code)
  await axe(page)

  // Leave the first order at QR. This was the critical same-mounted-component
  // path that used to send the first order's idempotency key again.
  await page.locator('a[href="/staff/sales/new?fresh=1"]:visible').first().click()
  await expect(page).toHaveURL(/\/staff\/sales\/new$/)
  // The first order is never dropped silently: staff keeps it on purpose and starts the next sale.
  await page.getByRole('dialog', { name: 'Leave this sale?', exact: true }).getByRole('button', { name: 'Keep order & start new sale', exact: true }).click()
  await page.getByRole('button', { name: /Add custom ornament/ }).click()
  await chooseSizes(page)
  await page.route('**/api/agenda/capacity', route => route.fulfill({ json: { ok: true, slot: { date: today, startHour: 14, endHour: 15 }, remainingHours: 3, message: 'Available' } }))
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: '17:00', exact: true }).click()
  const create = page.getByRole('button', { name: 'Continue', exact: true })
  await expect(create).toBeEnabled()
  await create.click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })).toBeVisible()
  await expect.poll(() => fixture.saleRequests.length).toBe(2)
  const second = fixture.saleRequests[1]
  expect(second.key).not.toBe(first.key)
  expect(second.id).not.toBe(first.id)
  expect(second.input.items).toEqual([expect.objectContaining({ kind: 'custom', paintDate: today, paintStart: 14, paintEnd: 15, deliveryKind: 'market', pickupHour: 17 })])
  await page.getByRole('radio', { name: 'Deposit', exact: true }).locator('..').click()
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByLabel('Deposit received (€)', { exact: true }).fill('20')
  const markDeposit = page.getByRole('button', { name: /^Mark deposit/ })
  await expect(markDeposit).toHaveText(/Mark deposit.*20[.,]00/)
  await markDeposit.click()
  await expect(page.getByRole('link', { name: 'Open order', exact: true })).toHaveAttribute('href', `/staff/orders/${second.id}`)
  expect(fixture.records.get(second.id)?.amountPaid).toBe(20)
  expect(fixture.records.get(first.id)?.amountPaid).toBe(0)
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/payment-state')).map(entry => entry.path)).toEqual([`/api/orders/${second.id}/payment-state`])
  await axe(page)
})

test('New sale Back confirms discarding a draft and restores the start choices', async ({ page }) => {
  await httpFixture(page)
  await signedIn(page, '/staff/sales/new')
  const custom = page.getByRole('button', { name: /Add custom ornament/ })
  const finished = page.getByRole('button', { name: /Add finished product/ })
  const back = page.getByRole('button', { name: 'Back', exact: true })
  const summary = page.getByRole('heading', { name: 'Order summary', exact: true })
  const progress = page.getByRole('navigation', { name: 'Sale progress' })
  await expect(back).toHaveCount(0)
  await expect(summary).toHaveCount(0)
  await expect(progress).toHaveCount(0)
  await expect(page.getByText('€0.00', { exact: true })).toHaveCount(0)
  for (const choice of [custom, finished]) {
    await expect(choice).toBeVisible()
    await expect(choice.locator('svg')).toBeVisible()
  }
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    const customBox = (await custom.boundingBox())!
    const finishedBox = (await finished.boundingBox())!
    const workspace = (await custom.locator('xpath=../../..').boundingBox())!
    expect(customBox.height).toBeGreaterThanOrEqual(120)
    expect(finishedBox.height).toBeGreaterThanOrEqual(120)
    expect(customBox.x).toBeCloseTo(workspace.x)
    expect(finishedBox.x + finishedBox.width).toBeCloseTo(workspace.x + workspace.width)
  }
  await custom.click()
  await expect(summary).toBeVisible()
  await expect(progress.locator('li')).toHaveCount(3)
  await expect(progress.locator('[aria-current="step"]')).toContainText('Items')
  await expect(progress.locator('[aria-hidden="true"]')).toHaveText(['1', '2', '3'])
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(progress.locator('[aria-current="step"]')).toContainText('Schedule')
  await expect(progress.locator('[aria-hidden="true"]')).toHaveText(['✓', '2', '3'])
  await page.getByRole('button', { name: 'Back to items', exact: true }).click()

  const item = page.getByRole('heading', { name: /Custom 1/ })
  await expect(item).toBeVisible()
  await back.click()
  const discard = page.getByRole('dialog', { name: 'Discard this sale?', exact: true })
  await expect(discard).toContainText('The ornaments you added are removed.')
  await page.keyboard.press('Escape')
  await expect(discard).toHaveCount(0)
  await expect(item).toBeVisible()

  await back.click()
  await discard.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(custom).toBeVisible()
  await expect(finished).toBeVisible()
  await expect(back).toHaveCount(0)
  await expect(item).toHaveCount(0)
  await expect(summary).toHaveCount(0)
  await expect(progress).toHaveCount(0)
})

test('New sale counts bases per size: Medium with no bases is sold out and a medium base unlocks it', async ({ page }) => {
  await httpFixture(page)
  await signedIn(page, '/staff/sales/new')
  await page.getByRole('button', { name: /Add custom ornament/ }).click()
  const medium = page.getByRole('radio', { name: /^Medium 8 cm/ })
  // The fixture starts every medium base at 0, like production after V22.
  await expect(medium).toBeDisabled()
  await expect(medium.locator('..')).toContainText('Sold out')
  await expect(page.getByRole('radio', { name: /^Big 10 cm/ })).toBeEnabled()
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'
    const { api } = await import(path)
    const row = (await api.inventory.list()).find((r: { color?: string; finish?: string; size?: string }) => r.color === 'beige' && r.finish === 'matte' && r.size === 'medium')!
    await api.inventory.update(row.id, 1, row.quantity)
  })
  // The draft survives the reload and the new count unlocks Medium.
  await page.reload()
  await expect(page.getByRole('radio', { name: /^Medium 8 cm/ })).toBeEnabled()
  await page.getByRole('radio', { name: /^Medium 8 cm/ }).locator('..').click()
  // Choosing Medium moves the ornament to the only combination that has a medium base.
  await expect(page.getByRole('radio', { name: /^Beige/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /^Matte/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /^Red/ })).toBeDisabled()
})

test('staff totals use server prices, stock is explicit, and deposit records the displayed amount', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, '/staff/sales/new')
  // Explicitly prepare a sold-out combination through the API, never the seed.
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'
    const { api } = await import(path)
    const rows = await api.inventory.list()
    const matteGreen = rows.find((row: { color?: string; finish?: string }) => row.color === 'green' && row.finish === 'matte')!
    await api.inventory.update(matteGreen.id, 0, matteGreen.quantity)
    // Bases are counted per size; the fixture starts medium at 0, so stock one medium base to choose Medium.
    const mediumRed = rows.find((row: { color?: string; finish?: string; size?: string }) => row.color === 'red' && row.finish === 'shiny' && row.size === 'medium')!
    await api.inventory.update(mediumRed.id, 1, mediumRed.quantity)
  })
  await page.getByRole('button', { name: /Add custom ornament/ }).click()
  // No size yet: the price waits for the choice, and each size shows its own server price.
  await expect(page.getByRole('heading', { name: /Custom 1/ })).toContainText('Choose size')
  await expect(page.getByRole('radio', { name: /^Medium 8 cm/ }).locator('..')).toContainText('€52.00')
  await page.getByRole('radio', { name: /^Medium 8 cm/ }).locator('..').click()
  await expect(page.getByRole('heading', { name: /Custom 1/ })).toContainText('52')
  await chooseSizes(page)
  await expect(page.getByRole('heading', { name: /Custom 1/ })).toContainText('57')
  await expect(page.getByRole('radio', { name: /^Green/ }).locator('..')).toContainText('3 left')
  await page.getByRole('radio', { name: /^Green/ }).locator('..').click()
  const matte = page.getByRole('radio', { name: /^Matte/ })
  await expect(matte).toBeDisabled()
  await expect(matte.locator('..')).toContainText(/Sold out|0 left/)
  await expect(page.getByRole('radio', { name: /^Shiny/ }).locator('..')).toContainText('3 left')
  await page.getByRole('checkbox', { name: /Name on the back/ }).check()
  await expect(page.getByRole('heading', { name: /Custom 1/ })).toContainText('71')
  await expect(page.getByRole('radio', { name: '1 h 15', exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('dialog', { name: 'Discard this sale?', exact: true }).getByRole('button', { name: 'Discard', exact: true }).click()
  await addInlineFinishedPiece(page)
  await expect(page.getByRole('heading', { name: /RM01 · Red · Matte/ })).toContainText('41')
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByLabel(/Deposit received/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeDisabled()
  await page.getByRole('radio', { name: 'Deposit', exact: true }).locator('..').click()
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByLabel(/Deposit received/).fill('17.50')
  await page.getByRole('button', { name: /Done|Mark deposit/ }).filter({ hasText: /Done|17[.,]50/ }).click()
  const balance = page.getByRole('dialog', { name: 'Balance at pickup', exact: true })
  await expect(balance).toBeVisible()
  await expect(balance).toContainText(/23[.,]50/)
  await balance.getByRole('button', { name: 'Save without handover', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Open order', exact: true })).toBeVisible()
  expect(fixture.mutations.some(entry => entry.path.endsWith('/handed-over'))).toBe(false)
  await expect.poll(() => fixture.mutations.some(entry => entry.path.endsWith('/payment-state') && (entry.body as { amountPaid: number }).amountPaid === 17.5)).toBe(true)
})

test.describe('Vienna live clock and HTTP refresh', () => {
  test.use({ timezoneId: 'Pacific/Honolulu' })
  test('ticks each minute in Vienna and refetches on interval and window focus', async ({ page }) => {
    const fixture = await httpFixture(page, { controlledClock: true })
    await signedIn(page, `/staff/agenda?date=${today}&view=calendar`)
    const marker = page.locator('[data-now]')
    await expect(marker).toHaveAttribute('data-now', '10:00')
    await expect(marker).toHaveAccessibleName('Current time 10:00 in Vienna')
    const beforeMinute = fixture.dayReads
    await page.clock.fastForward(60_000)
    await expect(marker).toHaveAttribute('data-now', '10:01')
    await expect.poll(() => fixture.dayReads).toBeGreaterThan(beforeMinute)
    const beforeFocus = fixture.dayReads
    fixture.items.get(fixture.original.id)!.delivery.pickupHour = 18
    await page.evaluate(() => dispatchEvent(new Event('focus')))
    await expect.poll(() => fixture.dayReads).toBeGreaterThan(beforeFocus)
    const block = page.locator('[data-slot-id="block-review"]')
    await expect(block).toHaveAccessibleName(/^AWGREVIEW, Alex Review, Pickup Fri 18:00,/)
    await expect(marker).toHaveCSS('pointer-events', 'none')
    const markerLayer = await marker.evaluate(node => Number(getComputedStyle(node).zIndex))
    const selectedBlockLayer = await block.evaluate(node => {
      node.focus({ preventScroll: true })
      return Number(getComputedStyle(node).zIndex)
    })
    expect(markerLayer).toBeGreaterThan(selectedBlockLayer)
    const grid = await block.locator('..').boundingBox()
    expect(grid).not.toBeNull()
    const hourHeight = grid!.height / (marketDay.closeHour - marketDay.openHour)
    await page.mouse.click(grid!.x + grid!.width / 2, grid!.y + hourHeight + 2)
    const proposal = page.getByRole('dialog', { name: 'New paint session', exact: true })
    await expect(proposal).toBeVisible()
    await expect(proposal.getByLabel('Paint start', { exact: true })).toHaveValue('11:00')
    await expect(page.getByText('That time has already passed.', { exact: true })).toHaveCount(0)
  })
})

async function dragCalendar(page: Page, x: number, y: number, distance: number, touch: boolean) {
  if (touch) {
    const input = await page.context().newCDPSession(page)
    try {
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await expect(page.locator('[data-calendar]')).toHaveAttribute('data-dragging', 'true')
      await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + distance }] })
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } finally {
      await input.detach()
    }
  } else {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y + distance, { steps: 8 })
    await page.mouse.up()
  }
}

test('a held drag on free calendar time proposes a quarter-hour range', async ({ page }, testInfo) => {
  await httpFixture(page)
  await signedIn(page, `/staff/agenda?date=${today}&view=list`)
  await expect(page.getByRole('group', { name: 'Agenda view' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add paint session' })).toHaveCount(0)
  const grid = page.locator('[data-calendar]')
  await expect(grid).toBeVisible()
  const bounds = (await grid.boundingBox())!
  const hour = bounds.height / (marketDay.closeHour - marketDay.openHour)
  await dragCalendar(page, bounds.x + bounds.width / 2, bounds.y + hour / 4 + 2, hour * 1.05, Boolean(testInfo.project.use.hasTouch))
  const proposal = page.getByRole('dialog', { name: 'New paint session' })
  await expect(proposal.getByLabel('Paint start')).toHaveValue('10:15')
  await expect(proposal.getByLabel('Paint end')).toHaveValue('11:15')
  await proposal.getByRole('button', { name: 'Start sale', exact: true }).click()
  await expect(page.getByRole('heading', { name: /Custom 1/ })).toBeVisible()
})

test('dragging a block shows a refused move and saves after retry', async ({ page }, testInfo) => {
  const fixture = await httpFixture(page)
  await signedIn(page, `/staff/agenda?date=${today}&view=calendar`)
  const block = page.locator('[data-slot-id="block-review"]')
  await expect(block).toHaveAccessibleName(/12:00–13:00/)
  const bounds = await block.boundingBox()
  expect(bounds).not.toBeNull()
  const grid = block.locator('..')
  const gridBounds = await grid.boundingBox()
  expect(gridBounds).not.toBeNull()
  const hourHeight = gridBounds!.height / (marketDay.closeHour - marketDay.openHour)
  await page.route('**/api/agenda/blocks/block-review', route => route.fulfill({ status: 409, json: { message: 'Daily painting limit reached.' } }), { times: 1 })
  await dragCalendar(page, bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2, 2.18 * hourHeight, Boolean(testInfo.project.use.hasTouch))
  const dialog = page.getByRole('dialog', { name: 'Confirm schedule change' })
  const save = dialog.getByRole('button', { name: 'Save move', exact: true })
  await expect(dialog).toContainText('14:15–15:15')
  await save.click()
  await expect(dialog.getByRole('alert')).toHaveText('Daily painting limit reached.')
  await expect(block).toHaveAttribute('aria-label', /12:00–13:00/)
  const reads = fixture.dayReads
  await save.click()
  await expect.poll(() => fixture.dayReads).toBeGreaterThan(reads)
  await expect(block).toHaveAccessibleName(/14:15–15:15/)
  await expect(dialog).toHaveCount(0)
  expect(fixture.mutations.filter(entry => entry.path === '/api/agenda/blocks/block-review')).toEqual([{ path: '/api/agenda/blocks/block-review', body: { date: today, startHour: 14.25 } }])
  await axe(page)
})

test('search encodes code, customer name and phone and opens the returned order', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page)
  await expect(page.getByRole('search').getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: 'Search orders', exact: true })).toHaveAttribute('enterkeyhint', 'search')
  await page.getByRole('searchbox', { name: 'Search orders', exact: true }).fill('Alex & +43')
  await page.getByRole('searchbox', { name: 'Search orders', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Search orders', exact: true })).toBeVisible()
  await expect.poll(() => fixture.searches).toContain('Alex & +43')
  await page.getByRole('link', { name: /AWGREVIEW/ }).click()
  await expect(page.getByRole('heading', { name: 'AWGREVIEW', exact: true })).toBeVisible()
})

test('attention badge opens REVIEW orders and PENDING holds stay visible without customer data', async ({ page }) => {
  await httpFixture(page, { held: true, attention: true })
  await signedIn(page, `/staff/agenda?date=${today}&view=calendar`)
  const hold = page.locator('[data-held="true"]')
  await expect(hold).toBeVisible()
  await expect(hold).toContainText(/Held.*web checkout/i)
  await expect(hold).not.toContainText('Alex')
  await expect(hold).not.toContainText('Luna')
  await expect.poll(() => hold.evaluate(node => getComputedStyle(node).backgroundImage)).toMatch(/gradient/)
  await expect(hold.locator('img')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /^Needs attention/ })).toHaveCount(0)
  const more = page.getByRole('button', { name: 'More, 1 order needs attention', exact: true })
  await expect(more.locator('[data-attention-dot]')).toBeVisible()
  await more.click()
  const menu = page.getByRole('navigation', { name: 'More staff tools', exact: true })
  const attention = menu.getByRole('link', { name: 'Needs attention (1)', exact: true })
  await expect(menu.locator(':scope > *').first()).toHaveText('Needs attention (1)')
  await attention.click()
  await expect(page.getByRole('heading', { name: 'Needs attention', exact: true })).toBeVisible()
  await expect(more).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('link', { name: /AWGREVIEW/ })).toContainText(/review/i)
  await axe(page)
})

test('handover with balance due requires confirmation and can mark paid before handing over', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true })
  await signedIn(page, `/staff/orders/${fixture.original.id}`)
  await page.getByRole('button', { name: 'Mark picked up', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Hand over', exact: true })
  await expect(dialog).toBeVisible()
  // One ornament: a question, not a checklist.
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await expect(dialog).toContainText('Hand Luna to the customer?')
  await expect(dialog).toContainText(/Still to pay: €37[.,]00/)
  // The recorded payment method is preselected, so the safe action is ready; the risky one is secondary.
  await expect(dialog.getByRole('group', { name: 'Paid with', exact: true }).getByRole('radio', { name: 'Cash', exact: true })).toBeChecked()
  const collect = dialog.getByRole('button', { name: /^Collect €37[.,]00 & hand over$/ })
  await expect(collect).toBeEnabled()
  const later = dialog.getByRole('button', { name: 'Hand over, collect later', exact: true })
  await expect(later).toBeEnabled()
  const backgrounds = await Promise.all([later, collect].map(button => button.evaluate(node => getComputedStyle(node).backgroundColor)))
  expect(backgrounds[0]).not.toBe(backgrounds[1])
  for (const removed of ['Only this one', 'Save', 'Hand over with balance due', 'Not yet']) await expect(dialog.getByRole('button', { name: removed, exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /Mark paid.*hand over/i })).toHaveCount(0)
  expect(fixture.mutations.some(entry => entry.path.endsWith('/handed-over'))).toBe(false)
  await axe(page)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Mark picked up', exact: true })).toBeFocused()
  expect(fixture.original.handedOver).toBe(false)
  await page.getByRole('button', { name: 'Mark picked up', exact: true }).click()
  await dialog.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await collect.click()
  // Finished order: the top summary says it was picked up, and one quiet undo sits at the bottom.
  await expect(page.getByText('Picked up', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Pickup' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Undo handover', exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Undo pickup', exact: true })).toHaveCount(0)
  // One call records the payment and the handover together, so the customer gets a single e-mail.
  expect(fixture.mutations.some(entry => entry.path.endsWith('/payment-state'))).toBe(false)
  const handover = fixture.mutations.filter(entry => entry.path.endsWith('/handed-over'))
  expect(handover).toHaveLength(1)
  expect(handover[0].body).toMatchObject({ handedOver: true, collectMethod: 'cash' })
  // A handed-over order shows no dead Cancel button; the undo disclosure is the way back.
  await expect(page.getByRole('button', { name: 'Cancel order', exact: true })).toHaveCount(0)
})

test('order handover lets staff choose ornaments and leave the rest pending', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true, multi: true })
  fixture.original.paymentState = 'paid'; fixture.original.amountPaid = fixture.original.total
  await signedIn(page, `/staff/orders/${fixture.original.id}`)
  await page.getByRole('button', { name: 'Mark picked up', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Hand over', exact: true })
  await expect(dialog.getByRole('checkbox', { name: 'Luna' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: 'Milo' })).toBeChecked()
  await expect(dialog.getByRole('button', { name: 'Hand over 2 ornaments', exact: true })).toBeVisible()
  await dialog.getByRole('checkbox', { name: 'Milo' }).uncheck()
  await dialog.getByRole('button', { name: 'Hand over 1 ornament', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.original.handedOver).toBe(false)
  await expect(page.getByRole('article', { name: 'Luna' }).getByRole('button', { name: 'Undo handover' })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Milo' }).getByRole('button', { name: 'Hand over this one' })).toBeVisible()
})

test('item handover and undo allow selecting other ornaments', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true, multi: true })
  fixture.original.paymentState = 'paid'; fixture.original.amountPaid = fixture.original.total
  await signedIn(page, `/staff/orders/${fixture.original.id}`)
  // In progress: the status is three plain buttons, the shared pickup is said once (in the summary), and a
  // finished ornament no longer waits for photos.
  const luna = page.getByRole('article', { name: 'Luna' })
  await expect(luna.getByRole('group', { name: 'Production status' }).getByRole('button', { name: 'Ready', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(luna.getByText('Adjust production status')).toHaveCount(0)
  await expect(luna.getByText('Waiting for reference photos')).toHaveCount(0)
  await expect(luna.getByRole('heading', { name: 'Handover', exact: true })).toHaveCount(0)
  await expect(page.getByText('Ready for pickup.', { exact: true })).toHaveCount(0)
  await page.getByRole('article', { name: 'Luna' }).getByRole('button', { name: 'Hand over this one', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Hand over', exact: true })
  await expect(dialog.getByRole('checkbox', { name: 'Luna' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: 'Milo' })).not.toBeChecked()
  // Like every staff dialog, Escape closes it without handing anything over.
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.getByRole('article', { name: 'Luna' }).getByRole('button', { name: 'Hand over this one', exact: true }).click()
  await dialog.getByRole('button', { name: 'Hand over 1 ornament', exact: true }).click()
  await expect(page.getByRole('article', { name: 'Luna' }).getByRole('button', { name: 'Undo handover' })).toBeVisible()
  expect(fixture.original.handedOver).toBe(false)
  await page.getByRole('article', { name: 'Milo' }).getByRole('button', { name: 'Hand over this one', exact: true }).click()
  await page.getByRole('dialog', { name: 'Hand over', exact: true }).getByRole('button', { name: 'Hand over 1 ornament', exact: true }).click()
  await expect.poll(() => fixture.original.handedOver).toBe(true)
  // Finished order: no per-ornament undo, no production controls, one undo in the Pickup panel.
  for (const name of ['Luna', 'Milo']) {
    const card = page.getByRole('article', { name })
    await expect(card.getByRole('button', { name: 'Undo handover' })).toHaveCount(0)
    await expect(card.getByRole('group', { name: 'Production status' })).toHaveCount(0)
    await expect(card.getByRole('region', { name: 'Production' })).toHaveCount(0)
    await expect(card.getByText('Handed over', { exact: true })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'Undo handover', exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: 'Undo handover', exact: true }).click()
  const undo = page.getByRole('dialog', { name: 'Undo handover', exact: true })
  await expect(undo.getByRole('checkbox', { name: 'Luna' })).toBeChecked()
  await expect(undo.getByRole('checkbox', { name: 'Milo' })).toBeChecked()
  await undo.getByRole('checkbox', { name: 'Milo' }).uncheck()
  await undo.getByRole('button', { name: 'Undo 1 ornament', exact: true }).click()
  await expect.poll(() => fixture.original.handedOver).toBe(false)
})

test('market pickup rows show the amount to collect before handover', async ({ page }) => {
  await httpFixture(page, { finished: true })
  await signedIn(page, `/staff/pickups?day=${today}`)
  const cart = page.getByRole('article', { name: 'Order AWGREVIEW', exact: true })
  await expect(cart.getByText(/^Collect €37[.,]00 · deposit paid$/)).toBeVisible()
  const action = cart.getByRole('button', { name: 'Hand over Luna', exact: true })
  await expect(action.locator('xpath=ancestor::li')).toContainText('Luna')
  await expect(cart).toContainText(/Market pickup · Fri,? 6 Nov · 17:00/)
  await action.click()
  const dialog = page.getByRole('dialog', { name: 'Hand over', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: /^Collect €37[.,]00 & hand over$/ }).click()
  // The handed-over order keeps its place and the change is announced.
  await expect(page.getByRole('status').filter({ hasText: 'AWGREVIEW · 1 ornament handed over.' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo handover Luna', exact: true })).toBeVisible()
})

test('payment corrections are disclosed explicitly and retain a precise server error', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true })
  await signedIn(page, `/staff/orders/${fixture.original.id}`)
  await expect(page.getByRole('button', { name: /^Correct to/ })).toBeHidden()
  await page.getByRole('button', { name: 'Correct payment', exact: true }).click()
  await page.getByRole('group', { name: 'Corrected payment state', exact: true }).getByRole('radio', { name: 'Unpaid', exact: true }).locator('..').click()
  const unpaid = page.getByRole('button', { name: 'Correct to unpaid', exact: true })
  await expect(unpaid).toBeVisible()
  fixture.rejectMutations('PAYMENT_PENDING', 'Check this payment in Stripe first: checkout is still open.')
  await unpaid.click()
  const confirmDialog = page.getByRole('dialog', { name: 'Correct payment?', exact: true })
  await expect(confirmDialog).toContainText('to unpaid')
  await axe(page)
  await confirmDialog.getByRole('button', { name: 'Correct to unpaid', exact: true }).click()
  await expect(confirmDialog).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveText('Check this payment in Stripe first: checkout is still open.')
  await expect(page.getByRole('alert')).toHaveCount(1)
})

test('pending web payments cannot be manually collected or painted from the order page', async ({ page }) => {
  const fixture = await httpFixture(page, { checkoutStatus: 'pending' })
  await signedIn(page, `/staff/orders/${fixture.original.id}`)
  await expect(page.getByText(/Waiting for online payment/).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Mark paid/ })).toHaveCount(0)
  // Not ready for handoff or painting until Stripe confirms; Cancel is quiet, never the biggest action.
  await expect(page.getByText(/^(Ready for pickup|Ready for delivery)$/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Mark picked up', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Open delivery run', exact: true })).toHaveCount(0)
  const cancel = page.getByRole('button', { name: 'Cancel order', exact: true })
  expect(await cancel.evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  const start = page.getByRole('button', { name: 'Start painting', exact: true })
  if (await start.count()) await expect(start).toBeDisabled()
  expect(fixture.mutations).toHaveLength(0)
  await axe(page)
})

test('cancel explains received money and started painting, and changes nothing until confirmed', async ({ page }) => {
  const fixture = await httpFixture(page)
  fixture.items.get(fixture.original.id)!.productionStatus = 'in_progress'
  await signedIn(page, `/staff/orders/${fixture.original.id}`)
  await page.getByRole('button', { name: 'Cancel order', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Cancel order?', exact: true })
  await expect(dialog).toContainText(/20[.,]00/)
  await expect(dialog).toContainText(/painting|in progress/i)
  expect(fixture.records.has(fixture.original.id)).toBe(true)
  await axe(page)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  expect(fixture.mutations).toHaveLength(0)
  await page.getByRole('button', { name: 'Cancel order', exact: true }).click()
  await dialog.getByLabel('Reason (optional)').fill('Customer request')
  await dialog.getByRole('button', { name: 'Cancel order', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Cancelled order' })).toBeVisible()
  await expect(page.getByText('Reason: Customer request')).toBeVisible()
  expect(fixture.records.get(fixture.original.id)?.status).toBe('CANCELLED')
})

test('last ornament completion uses the same confirmation in the paint workspace', async ({ page }) => {
  const fixture = await httpFixture(page, { missingForm: true })
  await signedIn(page, `/staff/orders/${fixture.original.id}/paint/${fixture.original.itemIds[0]}`)
  await expect(page.getByText(/matte/i)).toBeVisible()
  let confirmationMessage = ''
  page.once('dialog', async dialog => { confirmationMessage = dialog.message(); await dialog.accept() })
  await page.getByRole('button', { name: 'Mark finished', exact: true }).click()
  expect(confirmationMessage).toMatch(/missing.*form details or photos/i)
  const dialog = page.getByRole('dialog', { name: /Complete order/ })
  await expect(dialog).toBeVisible()
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/status'))).toHaveLength(0)
  await axe(page)
})

test('the reference photo and its zoom survive the background refresh while painting', async ({ page }) => {
  const fixture = await httpFixture(page)
  const ornament = fixture.items.get(fixture.original.id)!
  ornament.photos = [{ id: 'ref', name: 'ref.svg', dataUrl: '/api/photos/ref' }]
  await page.route('**/api/photos/ref', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><rect width="1600" height="1200" fill="#a33"/></svg>',
  }))
  await signedIn(page, `/staff/orders/${fixture.original.id}/paint/${fixture.original.itemIds[0]}`)
  const studio = page.getByRole('region', { name: 'Painting reference photo', exact: true })
  const picture = studio.getByRole('img')
  await expect(picture).toBeVisible()
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  const zoomButton = page.getByRole('button', { name: /^Zoom, \d+%$/ })
  const zoom = await zoomButton.getAttribute('aria-label')
  expect(zoom).not.toBe('Zoom, 100%')

  // Every refresh answers with new objects for the same photo: the picture must stay mounted and keep its zoom.
  await picture.evaluate(node => { (node as HTMLElement).dataset.kept = 'yes' })
  for (let round = 0; round < 2; round += 1) {
    const refreshed = page.waitForResponse(response => response.url().includes(`/api/orders/${fixture.original.id}/bundle`))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await refreshed
    await page.waitForTimeout(300)
  }
  await expect(studio.getByRole('status')).toHaveCount(0)
  await expect(picture).toHaveAttribute('data-kept', 'yes')
  await expect(zoomButton).toHaveAttribute('aria-label', zoom!)
})

test('customer details on Order detail open the staff form without signing out and offer QR and link actions', async ({ page }) => {
  const fixture = await httpFixture(page, { missingForm: true })
  await signedIn(page, `/staff/orders/${fixture.original.id}`)
  await expect(page.getByRole('heading', { name: 'Customer fills the rest', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Show QR', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /Add details and photos|Edit details and photos/ }).click()
  await expect(page).toHaveURL(new RegExp(`/staff/orders/${fixture.original.id}/details$`))
  expect(await page.evaluate(() => localStorage.getItem('awg-staff-token'))).toBe(token)
  await axe(page)
})

test('deleting a market requires confirmation; day deletion is staged until Save', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, `/staff/markets/${spareMarket.id}`)
  await page.getByRole('button', { name: /^Remove / }).first().click()
  const dayDialog = page.getByRole('dialog', { name: 'Remove day?', exact: true })
  await expect(dayDialog).toBeVisible()
  await dayDialog.getByRole('button', { name: /Delete day|Remove day/ }).click()
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(2)
  expect(fixture.mutations).toHaveLength(0)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Market updated', exact: true })).toBeVisible()
  expect(fixture.mutations.find(entry => entry.path === '/api/markets')?.body).toMatchObject({ id: spareMarket.id, days: expect.arrayContaining([expect.objectContaining({ date: '2026-12-05' }), expect.objectContaining({ date: '2026-12-06' })]) })
  await page.getByRole('button', { name: 'Delete market', exact: true }).click()
  const marketDialog = page.getByRole('dialog', { name: 'Delete market?', exact: true })
  await expect(marketDialog).toBeVisible()
  expect(fixture.mutations.some(entry => entry.path === `/api/markets/${spareMarket.id}`)).toBe(false)
  await axe(page)
  await marketDialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('heading', { name: spareMarket.name, exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Delete market', exact: true }).click()
  await marketDialog.getByRole('button', { name: 'Delete market', exact: true }).click()
  await expect(page).toHaveURL(/\/staff\/markets$/)
  expect(fixture.mutations.some(entry => entry.path === `/api/markets/${spareMarket.id}`)).toBe(true)
})

const staffPages = [
  { path: '/staff/login', heading: 'Staff sign in', anonymous: true },
  { path: '/staff/agenda', heading: 'Agenda' },
  { path: '/staff/deliveries', heading: 'Deliveries' },
  { path: '/staff/pickups', heading: 'Market pickups' },
  { path: '/staff/sales/new', heading: 'New sale' },
  { path: '/staff/orders/order-review', heading: 'AWGREVIEW' },
  { path: '/staff/orders/order-review/paint/item-order-review', heading: 'Luna' },
  { path: '/staff/inventory', heading: /Stock/ },
  { path: '/staff/painting-days', heading: 'Painting days' },
  { path: '/staff/markets', heading: 'Markets' },
  { path: '/staff/markets/new', heading: 'New market' },
  { path: `/staff/markets/${spareMarket.id}`, heading: spareMarket.name },
  { path: '/staff/password', heading: 'Change password' },
  { path: '/staff/search?q=Alex', heading: 'Search orders' },
  { path: '/staff/attention', heading: 'Needs attention' },
]
for (const view of staffPages) {
  test(`zero axe violations and no horizontal overflow: ${view.path}`, async ({ page }) => {
    await httpFixture(page, { attention: true })
    if (view.anonymous) await page.route('**/api/staff/me', route => route.fulfill({ status: 401, json: { message: 'Session expired.' } }))
    await page.goto(view.path)
    await expect(page.getByRole('heading', { name: view.heading, exact: true })).toBeVisible()
    // Wait for data-backed page state before measuring it.
    await expect(page.getByText(/^(Loading|Searching orders)/)).toHaveCount(0)
    await page.evaluate(() => document.fonts.ready)
    await axe(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('staff navigation prioritises New sale and keeps Deliveries selected in More', async ({ page }) => {
  await httpFixture(page)
  await signedIn(page)
  const nav = page.getByRole('navigation', { name: page.viewportSize()!.width >= 1101 ? 'Staff' : 'Staff tabs', exact: true })
  await expect(nav.locator(':scope > *')).toHaveCount(2)
  await expect(nav.locator(':scope > *').first()).toHaveText('New sale')
  await expect(nav.getByRole('link', { name: 'Agenda', exact: true })).toHaveCount(0)
  const sale = nav.getByRole('link', { name: 'New sale', exact: true })
  expect((await sale.boundingBox())!.height).toBeGreaterThanOrEqual(56)
  const more = nav.getByRole('button', { name: 'More', exact: true })
  const moreBounds = (await more.boundingBox())!
  expect(moreBounds.width).toBeGreaterThanOrEqual(44)
  expect(moreBounds.height).toBeGreaterThanOrEqual(44)
  await expect(more.locator('svg')).toBeVisible()
  await expect(more.locator('[data-attention-dot]')).toHaveCount(0)
  const home = page.getByRole('banner').getByRole('link', { name: 'AWG · Agenda', exact: true })
  const homeBounds = (await home.boundingBox())!
  expect(homeBounds.width).toBeGreaterThanOrEqual(44)
  expect(homeBounds.height).toBeGreaterThanOrEqual(44)
  await expect(page.getByRole('searchbox', { name: 'Search orders', exact: true })).toBeVisible()
  await more.click()
  const menu = page.getByRole('navigation', { name: 'More staff tools', exact: true })
  await expect(menu.getByRole('link', { name: 'Painting days', exact: true })).toBeVisible()
  await expect(menu.locator(':scope > *').first()).toHaveText('Needs attention (0)')
  // Market pickups sit right after Deliveries.
  const links = await menu.getByRole('link').allTextContents()
  expect(links.indexOf('Market pickups')).toBe(links.indexOf('Deliveries') + 1)
  const deliveries = menu.getByRole('link', { name: 'Deliveries', exact: true })
  await deliveries.click()
  await expect(page.getByRole('heading', { name: 'Deliveries', exact: true })).toBeVisible()
  await expect(more).toHaveAttribute('aria-current', 'page')
  await more.click()
  await expect(deliveries).toHaveAttribute('aria-current', 'page')
  await axe(page)
})

test('More clears its attention badge and surfaces the error in the header when the count fails to load', async ({ page }) => {
  await httpFixture(page, { attention: true })
  await signedIn(page)
  await expect(page.getByRole('button', { name: /^More, 1 order/ })).toBeVisible()
  await page.route('**/api/orders/attention', route => route.fulfill({ status: 503, json: { message: 'Could not load attention count.' } }))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const more = page.getByRole('button', { name: 'More', exact: true })
  await expect(more).toBeVisible()
  await expect(more.locator('[data-attention-dot]')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveText('Could not load attention count.')
})

test('the agenda loads the first pet photo in a large thumbnail and falls back to the swatch', async ({ page }) => {
  const fixture = await httpFixture(page)
  const ornament = fixture.items.get(fixture.original.id)!
  ornament.photos = [
    { id: 'first', name: 'first.gif', dataUrl: '/api/photos/first' },
    { id: 'second', name: 'second.gif', dataUrl: '/api/photos/second' },
  ]
  await page.route('**/api/photos/first', route => route.fulfill({
    contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
  }))
  await signedIn(page)
  const block = page.locator('[data-slot-id="block-review"]')
  const photo = block.getByAltText('Pet photo', { exact: true })
  await expect(photo).toHaveAttribute('src', /\/api\/photos\/first$/)
  await expect(photo).toHaveAttribute('loading', 'lazy')
  await expect(photo).toHaveJSProperty('naturalWidth', 1)
  const bounds = (await photo.boundingBox())!
  expect(bounds.width).toBeGreaterThanOrEqual(56)
  expect(bounds.height).toBeGreaterThanOrEqual(56)

  ornament.photos[0].dataUrl = '/api/photos/missing'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(block.getByRole('img', { name: 'red ornament' })).toBeVisible()
  await expect(block.getByAltText('Pet photo')).toHaveCount(0)
})

test.describe('390px phone staff layout', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('core staff pages reflow without horizontal clipping and keep bottom navigation reachable', async ({ page }) => {
    test.slow()
    await httpFixture(page, { attention: true })
    const views = [
      { path: `/staff/agenda?date=${today}&view=calendar`, heading: 'Agenda' },
      { path: '/staff/sales/new', heading: 'New sale' },
      { path: '/staff/orders/order-review', heading: 'AWGREVIEW' },
      { path: '/staff/inventory', heading: 'Stock' },
      { path: `/staff/markets/${spareMarket.id}`, heading: spareMarket.name },
      { path: '/staff/search?q=Alex', heading: 'Search orders' },
      { path: '/staff/orders/order-review/paint/item-order-review', heading: 'Luna' },
    ]
    for (const view of views) {
      await page.goto(view.path)
      await expect(page.getByRole('heading', { name: view.heading, exact: true })).toBeVisible()
      await expect(page.getByText(/^(Loading|Searching orders)/)).toHaveCount(0)
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (!view.path.includes('/paint/')) {
        const tabs = page.getByRole('navigation', { name: 'Staff tabs', exact: true })
        await expect(tabs).toBeVisible()
        const bounds = await tabs.boundingBox()
        expect(bounds!.x).toBeGreaterThanOrEqual(0)
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
        await expect(tabs.getByRole('link', { name: 'New sale', exact: true })).toBeInViewport({ ratio: 1 })
      }
      await axe(page)
    }
  })
})

test('leaving a created sale is explicit, the QR stays reachable from payment, and large actions are 56px', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, `/staff/sales/new?date=${today}&start=13&end=14`)
  const proceed = page.getByRole('button', { name: 'Continue', exact: true })
  expect((await proceed.boundingBox())!.height).toBeGreaterThanOrEqual(56)
  await chooseSizes(page)
  await proceed.click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })).toBeVisible()
  const progress = page.getByRole('navigation', { name: 'Sale progress' })
  await expect(progress.locator('[aria-current="step"]')).toContainText('Customer & pay')
  await expect(progress.locator('[aria-hidden="true"]')).toHaveText(['✓', '✓', '3'])
  await expect.poll(() => fixture.saleRequests.length).toBe(1)
  const code = fixture.records.get(fixture.saleRequests[0].id)!.code
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  const leave = page.getByRole('dialog', { name: 'Leave this sale?', exact: true })
  await expect(leave).toContainText(`${code} stays saved and unpaid, with its paint time reserved and its QR code active.`)
  // Changing the sale comes first: "Start new sale" used to leave the first order alive without saying so.
  await expect(leave.getByRole('button', { name: /sale|order/i })).toHaveText(['Change this sale', 'Keep order & start new sale', 'Open order'])
  await axe(page)
  await leave.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(leave).toHaveCount(0)
  const markPaid = page.getByRole('button', { name: /^Mark paid/ })
  expect((await markPaid.boundingBox())!.height).toBeGreaterThanOrEqual(56)
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })).toBeVisible()
  expect(fixture.saleRequests).toHaveLength(1)
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/payment-state'))).toHaveLength(0)
})

test('after the QR, Back offers Change this sale: the order is cancelled, the items reopen and the old QR form says so', async ({ page }) => {
  const fixture = await httpFixture(page)
  // Each ornament of the new sale gets its own hour.
  await page.route('**/api/agenda/capacity', async route => {
    const body = route.request().postDataJSON() as { date: string; extraBusy?: unknown[] }
    const start = 13 + (body.extraBusy?.length ?? 0)
    return route.fulfill({ json: { ok: true, slot: { date: body.date, startHour: start, endHour: start + 1 }, remainingHours: 3, message: 'Available' } })
  })
  await signedIn(page, `/staff/sales/new?date=${today}&start=13&end=14`)
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  const qr = page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })
  await expect(qr).toBeVisible()
  await expect.poll(() => fixture.saleRequests.length).toBe(1)
  const first = fixture.records.get(fixture.saleRequests[0].id)!

  await page.getByRole('button', { name: 'Back', exact: true }).click()
  const leave = page.getByRole('dialog', { name: 'Leave this sale?', exact: true })
  await leave.getByRole('button', { name: 'Change this sale', exact: true }).click()
  await expect(leave).toHaveCount(0)
  const change = page.getByRole('dialog', { name: 'Change this sale?', exact: true })
  await expect(change).toContainText(`Order ${first.code} will be cancelled: its paint time and stock are released and its QR code stops working.`)
  await expect(change).toContainText('The customer already sent the form')
  await axe(page)
  // Nothing is cancelled until staff confirms.
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/cancel'))).toHaveLength(0)
  await change.getByRole('button', { name: 'Cancel order & change the sale', exact: true }).click()

  // The items step is back with the ornament kept; the cancelled order and its QR are gone from the screen.
  await expect(page.getByRole('heading', { name: /^Custom 1 · €/ })).toBeVisible()
  await expect(qr).toHaveCount(0)
  await expect(change).toHaveCount(0)
  expect(fixture.mutations.map(entry => entry.path)).toContain(`/api/orders/${first.id}/cancel`)
  expect(fixture.records.get(first.id)!.status).toBe('CANCELLED')
  await expect(page.getByRole('navigation', { name: 'Sale progress' }).locator('[aria-current="step"]')).toContainText('Items')

  await page.getByRole('button', { name: '+ Add custom', exact: true }).click()
  await expect(page.getByRole('heading', { name: /^Custom 2 · / })).toBeVisible()
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  // Today has room for one painting only: two ornaments push ready past today, so the next market day is preselected.
  await expect(page.getByRole('button', { name: /Unused market · Fri,? 4 Dec/ })).toBeVisible()
  await page.getByRole('button', { name: '17:00', exact: true }).click()
  const create = page.getByRole('button', { name: 'Continue', exact: true })
  await expect(create).toBeEnabled()
  await create.click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(qr).toBeVisible()
  await expect.poll(() => fixture.saleRequests.length).toBe(2)
  const second = fixture.records.get(fixture.saleRequests[1].id)!
  expect(second.code).not.toBe(first.code)
  expect(second.formToken).not.toBe(first.formToken)
  expect(fixture.saleRequests[1].key).not.toBe(fixture.saleRequests[0].key)
  expect(fixture.saleRequests[1].input.items).toHaveLength(2)
  expect(fixture.saleRequests[1].input.items.every(row => row.marketDayId === 'spare-0' && row.pickupHour === 17)).toBe(true)

  // The customer who still has the first form open is told to scan the new code.
  await page.route('**/api/forms/*', route => route.fulfill({ status: 404, json: { code: 'FORM_CANCELLED', message: 'This order was cancelled.' } }))
  await page.goto(`/form/${first.formToken}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Bestellung storniert', exact: true })).toBeVisible()
  await expect(page.getByText('Diese Bestellung wurde storniert. Wenn du gerade am Stand bist, scanne bitte den neuen QR-Code.', { exact: true })).toBeVisible()
  await axe(page)
})

test('nav New sale never drops a created order silently: it asks, and starts fresh once the order is settled', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, `/staff/sales/new?date=${today}&start=13&end=14`)
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  const qr = page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })
  await expect(qr).toBeVisible()
  await expect.poll(() => fixture.saleRequests.length).toBe(1)
  const first = fixture.records.get(fixture.saleRequests[0].id)!
  const nav = page.getByRole('navigation', { name: /^Staff(?: tabs)?$/ })
  const newSale = nav.getByRole('link', { name: 'New sale', exact: true })
  const leave = page.getByRole('dialog', { name: 'Leave this sale?', exact: true })

  // On the sale screen itself: the order and its QR stay, and staff is asked what to do with it.
  await newSale.click()
  await expect(leave).toContainText(`${first.code} stays saved and unpaid`)
  await expect(page).toHaveURL(/\/staff\/sales\/new$/)
  await leave.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(qr).toBeVisible()

  // Coming back from another page: the same order returns with the same question.
  await navigation(page, '/staff/agenda')
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()
  await newSale.click()
  await expect(leave).toContainText(`${first.code} stays saved and unpaid`)
  await leave.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(qr).toBeVisible()
  expect(fixture.saleRequests).toHaveLength(1)
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/cancel'))).toHaveLength(0)

  // Paid from its own page meanwhile: nothing is left to decide, New sale starts empty.
  Object.assign(first, { paymentState: 'paid', paymentMethod: 'cash', amountPaid: first.total })
  await newSale.click()
  await expect(page.getByRole('button', { name: /Add custom ornament/ })).toBeVisible()
  await expect(qr).toHaveCount(0)
  await expect(leave).toHaveCount(0)
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/cancel'))).toHaveLength(0)
})

test('mock: the form link of a cancelled sale tells the customer to scan the new QR code', async ({ page }) => {
  await page.goto('/')
  const formToken = await page.evaluate(async () => {
    const entry = '/src/api/client.ts'
    const { api } = await import(entry)
    const order = await api.orders.getOrderByCode('AWG0106')
    await api.orders.cancelOrder(order.id)
    return order.formToken as string
  })
  await page.goto(`/form/${formToken}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Bestellung storniert', exact: true })).toBeVisible()
  await expect(page.getByText('Diese Bestellung wurde storniert. Wenn du gerade am Stand bist, scanne bitte den neuen QR-Code.', { exact: true })).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveCount(0)
})

test('after the QR, Change date asks first, cancels the order and offers only pickup hours with paint time', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, `/staff/sales/new?date=${today}&start=13&end=14`)
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })).toBeVisible()
  await expect.poll(() => fixture.saleRequests.length).toBe(1)
  const firstId = fixture.saleRequests[0].id

  // Painting moves to 16:00-17:00, so pickup cannot start before 17:00 (earlier hours are hidden and 14:00 moves to 17:00).
  await page.route('**/api/agenda/capacity', async route => {
    return route.fulfill({ json: { ok: true, slot: { date: today, startHour: 16, endHour: 17 }, remainingHours: 3, message: 'Available' } })
  })

  await page.getByRole('button', { name: 'Change date', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Change the date?', exact: true })
  await expect(dialog).toContainText('will be cancelled')
  await expect(dialog).toContainText('The customer already sent the form')
  await axe(page)
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/cancel'))).toHaveLength(0)

  await page.getByRole('button', { name: 'Change date', exact: true }).click()
  await dialog.getByRole('button', { name: 'Cancel order & choose new date', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Painting', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Pickup', exact: true })).toBeVisible()
  expect(fixture.mutations.map(entry => entry.path)).toContain(`/api/orders/${firstId}/cancel`)

  await expect(page.getByText(/^Fri,? 6 Nov · 16:00–17:00$/).first()).toBeVisible()
  await expect(page.getByText(/^Ready Fri,? 6 Nov · from 17:00$/)).toBeVisible()
  await expect(page.getByText(/^Pickup moved to Fri,? 6 Nov · 17:00$/)).toBeVisible()
  for (const early of ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00']) {
    await expect(page.getByRole('button', { name: early, exact: true })).toHaveCount(0)
  }
  const late = page.getByRole('button', { name: '17:00', exact: true })
  await expect(late).toHaveAttribute('aria-pressed', 'true')
  const create = page.getByRole('button', { name: 'Continue', exact: true })
  await expect(create).toBeEnabled()
  await create.click()
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code', exact: true })).toBeVisible()
  await expect.poll(() => fixture.saleRequests.length).toBe(2)
  expect(fixture.saleRequests[1].key).not.toBe(fixture.saleRequests[0].key)
  expect(fixture.saleRequests[1].input.items).toEqual([expect.objectContaining({ pickupHour: 17, paintStart: 16, paintEnd: 17 })])
})

test('Change date refuses to cancel an order that already has a payment', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, `/staff/sales/new?date=${today}&start=13&end=14`)
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect.poll(() => fixture.saleRequests.length).toBe(1)
  const id = fixture.saleRequests[0].id
  // A payment committed elsewhere (or with a lost response) shows up when the order is re-read.
  Object.assign(fixture.records.get(id)!, { paymentState: 'paid', paymentMethod: 'cash', amountPaid: fixture.records.get(id)!.total })
  await page.getByRole('button', { name: 'Change date', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Change the date?', exact: true })
  await expect(dialog).toContainText('already has a payment recorded')
  await expect(dialog.getByRole('button', { name: 'Cancel order & choose new date', exact: true })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Open order', exact: true })).toBeVisible()
  expect(fixture.mutations.filter(entry => entry.path.endsWith('/cancel'))).toHaveLength(0)
})

test('mock: one finished ornament, Deliver now, Paid in cash completes the sale', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-rathaus'))
  await page.goto('/staff/login')
  // The demo email is prefilled, so the password has focus.
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused()
  await page.getByLabel('Password', { exact: true }).fill('gaby')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.locator('div[data-staff-page]')).toBeVisible()
  await navigation(page, '/staff/sales/new')
  await addInlineFinishedPiece(page)
  await expect(page.getByRole('heading', { name: /RM01 · Red · Matte/ })).toContainText('€')
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('radio', { name: 'Deliver now', exact: true }).locator('..').click()
  await page.getByRole('radio', { name: /^Paid/ }).locator('..').click()
  await page.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Open order', exact: true })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Retry checks', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'Open order', exact: true }).click()
  await expect(page.getByText(/^Handed over$/).first()).toBeVisible()
})

test('painting days pick a day in the calendar, flag over-limit days and save each change without a Save button', async ({ page }) => {
  const fixture = await httpFixture(page)
  // Real backend derives max from hours: give 7 Nov a 2h window (10–12) with 3 bookings so it is over limit.
  await page.route(url => url.pathname === '/api/painting-days', async route => {
    await route.fulfill({ json: [
      { date: '2026-11-05', open: true, maxPaintings: 10, booked: 0, openHour: 10, closeHour: 20 },
      { date: today, open: true, maxPaintings: 10, booked: 1, openHour: 10, closeHour: 20 },
      { date: '2026-11-07', open: true, maxPaintings: 2, booked: 3, openHour: 10, closeHour: 12 },
    ] })
  })
  await signedIn(page, '/staff/painting-days')
  // Past days cannot be picked; today is selected and edited below the calendar.
  await expect(page.getByRole('button', { name: /^\w+,? 5 November 2026/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^\w+,? 6 November 2026/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: /^\w+,? 7 November 2026/ }).click()
  await expect(page.getByText('10:00–12:00 · 3 of 2 booked · Over limit; existing bookings remain')).toBeVisible()
  await page.getByRole('button', { name: /^\w+,? 6 November 2026/ }).click()
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
  await expect(page.getByRole('spinbutton')).toHaveCount(0)
  const toggle = page.getByRole('switch', { name: /^Open\b/ }).first()
  const box = await toggle.boundingBox()
  expect(box!.width).toBeGreaterThanOrEqual(24)
  await page.getByLabel(/^Painting ends Fri,? 6 Nov$/, { exact: true }).fill('13:00')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await expect(page.getByText('10:00–13:00 · 1 of 3 booked', { exact: true })).toBeVisible()
  await toggle.uncheck()
  await expect.poll(() => fixture.mutations.filter(entry => entry.path.startsWith('/api/painting-days/')).map(entry => entry.body)).toEqual([{ open: true, openHour: 10, closeHour: 13 }, { open: false, openHour: 10, closeHour: 13 }])
  await axe(page)
})

test('agenda hours and blocks scale together at 200% text without clipped lines', async ({ page }) => {
  await httpFixture(page)
  await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%' }) })
  await signedIn(page, `/staff/agenda?date=${today}&view=calendar`)
  const slot = page.locator('[data-slot]').first()
  await expect(slot).toBeVisible()
  const geometry = await slot.evaluate(node => {
    const box = node.getBoundingClientRect()
    return { height: box.height, clipped: [...node.children].some(child => { const r = child.getBoundingClientRect(); return r.top < box.top - 1 || r.bottom > box.bottom + 1 }) }
  })
  // A 60-minute block at 32px text: one hour is 5rem (160px) minus the 4px gap.
  expect(geometry.height).toBe(156)
  expect(geometry.clipped).toBe(false)
})

test('a market day conflict is shown next to Save with focus and marks its day row', async ({ page }) => {
  await httpFixture(page)
  await page.route(url => url.pathname === '/api/markets', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 400, json: { status: 400, code: 'DAY_HAS_DELIVERIES', field: 'days', message: 'Sat 5 Dec: Vienna deliveries are booked that day; move them before adding a stall day' } })
    : route.fallback())
  await signedIn(page, `/staff/markets/${spareMarket.id}`)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const alert = page.getByRole('alert').filter({ hasText: 'Vienna deliveries are booked' })
  await expect(alert).toBeFocused()
  await expect(alert).toBeInViewport()
  const row = page.locator('li[data-invalid]')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('5 Dec')
  await expect(row).toContainText('Has Vienna deliveries')
  await axe(page)
})

test('stock rows save only when changed and a conflict keeps the server value by default', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, '/staff/inventory')
  const row = page.getByRole('group', { name: 'Custom · red · shiny · Big 10 cm', exact: true })
  const save = row.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeDisabled()
  await row.getByRole('button', { name: /^Increase/ }).click()
  await expect(save).toBeEnabled()
  // Another device sells one meanwhile: the server answers STOCK_CHANGED.
  await page.route(url => url.pathname === '/api/inventory', route => route.fulfill({ json: [{ id: 'stock-0', kind: 'custom', color: 'red', finish: 'shiny', size: 'big', quantity: 2 }] }))
  await page.route(url => url.pathname === '/api/inventory/stock-0', route => route.fulfill({ status: 409, json: { code: 'STOCK_CHANGED', message: 'Stock changed.' } }))
  await save.click()
  await expect(row.getByRole('alert')).toContainText('Server now has 2')
  const keep = row.getByRole('button', { name: 'Keep 2', exact: true })
  const overwrite = row.getByRole('button', { name: 'Save 4', exact: true })
  await expect(overwrite).toBeVisible()
  expect(await keep.evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe(await overwrite.evaluate(node => getComputedStyle(node).backgroundColor))
  await keep.click()
  await expect(row.getByRole('spinbutton')).toHaveValue('2')
  expect(fixture.mutations.filter(entry => entry.path.startsWith('/api/inventory/'))).toHaveLength(0)
  await axe(page)
})

async function mockSignIn(page: Page, to: string) {
  await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-rathaus'))
  await page.goto('/staff/login')
  await page.getByLabel('Password', { exact: true }).fill('gaby')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.locator('div[data-staff-page]')).toBeVisible()
  await navigation(page, to)
}

test('mock: a multi-ornament order is grouped before production filters and rows keep their place', async ({ page }) => {
  await mockSignIn(page, '/staff/pickups')
  const group = page.getByRole('article', { name: 'Order AWG0107', exact: true })
  await expect(group).toBeVisible()
  await expect(group.locator('li')).toHaveCount(2)
  await expect(group.getByRole('button', { name: 'Hand over PIP', exact: true })).toBeDisabled()
  await expect(group.getByRole('button', { name: 'Hand over Personalised · no name', exact: true })).toBeEnabled()
  // Under "Finished" the half-finished order stays one cart: its finished ornament can be handed
  // over, the unfinished one stays visible but disabled.
  const filters = page.getByRole('button', { name: /^Filters/ })
  if (await filters.isVisible()) await filters.click()
  await page.getByRole('radio', { name: 'Finished', exact: true }).locator('..').click()
  await expect(group.locator('li')).toHaveCount(2)
  await expect(group.getByRole('button', { name: 'Hand over Personalised · no name', exact: true })).toBeEnabled()
  await expect(group.getByRole('button', { name: 'Hand over PIP', exact: true })).toBeDisabled()
  await page.getByRole('group', { name: 'Production', exact: true }).getByRole('radio', { name: 'All', exact: true }).locator('..').click()
  const carts = page.getByRole('article', { name: /^Order AWG/ })
  const codes = () => carts.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))
  const before = await codes()
  const ready = carts.filter({ has: page.locator('li').getByRole('button', { name: /^Hand over /, disabled: false }) }).first()
  const code = (await ready.getAttribute('aria-label'))!.replace('Order ', '')
  await ready.locator('li').getByRole('button', { name: /^Hand over /, disabled: false }).first().click()
  const balance = page.getByRole('dialog', { name: 'Hand over', exact: true })
  await expect(balance).toBeVisible()
  // Paid orders show one Hand over action; with a balance the safe action collects it first.
  const collect = balance.getByRole('button', { name: /^Collect €.* & hand over$/ })
  if (await collect.isVisible()) {
    if (await collect.isDisabled()) await balance.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
    await collect.click()
  } else await balance.getByRole('button', { name: /^Hand over( 1 ornament)?$/ }).click()
  await expect(page.getByRole('status').filter({ hasText: `${code} · 1 ornament handed over.` })).toBeVisible()
  expect(await codes()).toEqual(before)
  await page.getByRole('article', { name: `Order ${code}`, exact: true }).getByRole('button', { name: /^Undo handover / }).first().click()
  await page.getByRole('dialog', { name: 'Undo handover', exact: true }).getByRole('button', { name: /^Undo (handover|1 ornament)$/ }).click()
  await expect(page.getByRole('status').filter({ hasText: `${code} · 1 ornament handover undone.` })).toBeVisible()
  expect(await codes()).toEqual(before)
})

test('mock: a full Today cannot be chosen and the market-day choice opens instead', async ({ page }) => {
  await mockSignIn(page, '/staff/sales/new')
  await page.evaluate(async () => {
    const storePath = '/src/api/mock/store.ts'
    const store = await import(storePath)
    store.updatePaintingDay('2026-11-28', true, { openHour: 15, closeHour: 18 })
  })
  await page.getByRole('button', { name: /Add custom ornament/ }).click()
  await expect(page.getByRole('heading', { name: /Custom 1 · (€|Choose size)/ })).toBeVisible()
  await chooseSizes(page)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: /Today is full/ })).toBeVisible()
  const nextDay = page.getByRole('button', { name: /Sun,? 29 Nov/ })
  await expect(nextDay).toBeVisible()
  await nextDay.click()
  await expect(page.getByText('Choose market day', { exact: true })).toBeVisible()
  await expect(page.locator('input[name^="day-"][value="md-28"]')).toHaveCount(0)
  await expect(page.locator('input[name^="day-"][value="md-29"]')).toBeChecked()
  await axe(page)
})

test('painting-day edits typed quickly are all sent, even when leaving during the pause', async ({ page }) => {
  const fixture = await httpFixture(page)
  await page.route(url => url.pathname.startsWith('/api/painting-days/'), async route => { await new Promise(resolve => setTimeout(resolve, 300)); await route.fallback() })
  await signedIn(page, '/staff/painting-days')
  const endInput = page.getByLabel(/^Painting ends Fri,? 6 Nov$/, { exact: true })
  await endInput.fill('15:00')
  await endInput.fill('14:00')
  await endInput.fill('13:00')
  await expect(endInput).toHaveValue('13:00')
  // Leave before the 400ms pause ends: the last value is still saved.
  await navigation(page, '/staff/agenda')
  await expect.poll(() => fixture.mutations.filter(entry => entry.path.startsWith('/api/painting-days/')).map(entry => entry.body)).toEqual([{ open: true, openHour: 10, closeHour: 13 }])
})

test('a painting-day save that fails after leaving is shown on return and can be retried', async ({ page }) => {
  const fixture = await httpFixture(page)
  let fail = true
  await page.route(url => url.pathname.startsWith('/api/painting-days/'), route => fail ? route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: 'Server is busy, try again.' } }) : route.fallback())
  await signedIn(page, '/staff/painting-days')
  await page.getByLabel(/^Painting ends Fri,? 6 Nov$/, { exact: true }).fill('13:00')
  await navigation(page, '/staff/agenda')
  await expect(page.getByRole('heading', { name: 'Agenda', exact: true })).toBeVisible()
  await navigation(page, '/staff/painting-days')
  const lost = page.getByRole('alert').filter({ hasText: /^Not saved:/ })
  await expect(lost).toContainText('10:00–13:00')
  await axe(page)
  fail = false
  await lost.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(lost).toHaveCount(0)
  // The visible row shows the value that was finally saved.
  await expect(page.getByLabel(/^Painting ends Fri,? 6 Nov$/, { exact: true })).toHaveValue('13:00')
  await expect.poll(() => fixture.mutations.filter(entry => entry.path.startsWith('/api/painting-days/')).map(entry => entry.body)).toEqual([{ open: true, openHour: 10, closeHour: 13 }])
})


test('agenda painting capacity saves changes and warns without removing bookings', async ({ page }) => {
  const fixture = await httpFixture(page)
  await signedIn(page, '/staff/agenda')
  await page.getByRole('button', { name: /^Painting hours for Fri,? 6 Nov$/, exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /^Painting hours · Fri,? 6 Nov$/, exact: true })
  await expect(dialog.getByRole('spinbutton')).toHaveCount(0)
  await expect(dialog.getByText('1 booked · room for 10', { exact: true })).toBeVisible()
  await dialog.getByLabel(/^Painting ends Fri,? 6 Nov$/, { exact: true }).fill('10:30')
  await expect(dialog.getByText('1 booked · room for 0 · Over limit; existing bookings remain')).toBeVisible()
  await expect.poll(() => fixture.mutations.filter(entry => entry.path === `/api/painting-days/${today}`).at(-1)?.body).toEqual({ open: true, openHour: 10, closeHour: 10.5 })
  await dialog.getByRole('switch').uncheck()
  await expect.poll(() => fixture.mutations.filter(entry => entry.path === `/api/painting-days/${today}`).at(-1)?.body).toEqual({ open: false, openHour: 10, closeHour: 10.5 })
})
