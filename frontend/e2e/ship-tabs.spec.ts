import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page, type Route } from '@playwright/test'
import { axe } from './helpers'
import { httpFixture, signedIn, today } from './staff-fixture'
import type { ShipmentRow, Shipments, ToShipRow } from '../src/domain/types'

// Deliveries (owner, 2026-12-19): Post parcels and the ones the owner brings himself, in three tabs: To ship,
// In progress (with Austrian Post and a number) and Delivered (how each one ended). Market pickups have their own page.
// Fixture today is Fri 6 Nov 2026, 10:00 in Vienna. Every name here is fictional.

const toShip = (over: Partial<ToShipRow>): ToShipRow => ({
  orderId: 'o-x', code: 'AWGX', customerName: 'X', phone: '+43 676 100 2000', itemIds: ['i-x'], ornaments: 1, petNames: ['Lola'], photoUrl: null,
  createdAt: '2026-11-01T10:00:00Z', postDay: '2026-11-10', late: false, ready: true, preorder: false, waitingForPhotos: false, waitingForName: false,
  addressMissing: false, address: 'Ferrogasse 8/3 · 1180 Wien', city: '1180 Wien', arrivalFrom: '2026-11-12', arrivalTo: '2026-11-13', due: null,
  paymentPending: false, ...over,
})

const sent = (over: Partial<ShipmentRow>): ShipmentRow => ({
  orderId: 'o-y', code: 'AWGY', customerName: 'Y', phone: '+43 676 100 3000', address: 'Hauptplatz 5/2 · 8010 Graz', ornaments: 1, city: '8010 Graz',
  sentOn: '2026-11-03', trackingNumber: 'AT0000111122223333', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=AT0000111122223333',
  statusKey: null, status: null, statusDetail: null, statusPlace: null, statusAt: null, checkedAt: `${today}T08:00:00Z`, deliveredAt: null, delivery: null,
  attention: false, reason: null, mail: null, mailAt: null, note: null, arrivalFrom: '2026-11-05', arrivalTo: '2026-11-06', numberTold: true,
  pickupMailedAt: null, noMailReason: null, petNames: ['Milo'], photoUrl: null, createdAt: '2026-10-28T10:00:00Z', due: null, ...over,
})

function parcels(): Shipments {
  return {
    today, lateToShip: 1, checkedAt: `${today}T08:00:00Z`, postDown: false,
    toShipRows: [
      toShip({ orderId: 'o-late', code: 'AWGLATE1', customerName: 'Petra Novak', postDay: '2026-11-03', late: true }),
      toShip({ orderId: 'o-due', code: 'AWGDUE02', customerName: 'Jonas Bauer', postDay: today, due: 37, petNames: ['Milo', 'Bruno'], ornaments: 2, itemIds: ['i-due-1', 'i-due-2'], address: 'Hauptplatz 5/2 · 8010 Graz', city: '8010 Graz' }),
      toShip({ orderId: 'o-later', code: 'AWGLATER', customerName: 'Lena Hofer' }),
      toShip({ orderId: 'o-noaddr', code: 'AWGNOADR', customerName: 'Eva Pichler', addressMissing: true, address: null, city: null }),
      toShip({ orderId: 'o-paint', code: 'AWGPAINT', customerName: 'Karl Brandt', ready: false }),
      toShip({ orderId: 'o-photo', code: 'AWGPHOTO', customerName: 'Ida Koller', ready: false, waitingForPhotos: true }),
    ],
    sent: [
      sent({ orderId: 'o-wait', code: 'AWGWAIT01', customerName: 'Tom Leitner', trackingNumber: '1801213003485420122010', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420122010',
        statusKey: 'readyForPickUp', status: 'At post office', statusPlace: 'PLZ 1210', statusAt: '2026-10-30T16:55:00Z', attention: true, reason: 'uncollected',
        mail: 'pickup', mailAt: '2026-10-30T17:00:00Z', pickupMailedAt: '2026-10-30T17:00:00Z' }),
      sent({ orderId: 'o-move', code: 'AWGMOVE02', customerName: 'Sofia Wagner', statusKey: 'inDistribution', status: 'On the way', statusPlace: 'Logistikzentrum NÖ', statusAt: `${today}T06:51:00Z` }),
      sent({ orderId: 'o-office', code: 'AWGWAIT03', customerName: 'Nina Roth', trackingNumber: 'AT0000444455556666', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=AT0000444455556666',
        statusKey: 'readyForPickUp', status: 'At post office', statusPlace: 'PLZ 7000', statusAt: '2026-11-05T15:00:00Z', mail: 'pickup', mailAt: '2026-11-05T15:05:00Z', pickupMailedAt: '2026-11-05T15:05:00Z' }),
    ],
    delivered: [
      sent({ orderId: 'o-door', code: 'AWGDOOR', customerName: 'Klara Bauer', delivery: 'hand', deliveredAt: `${today}T08:10:00Z`, mail: 'delivery', mailAt: `${today}T08:12:00Z` }),
      sent({ orderId: 'o-po', code: 'AWGPOFF', customerName: 'Felix Huber', trackingNumber: 'AT0000777788889999', delivery: 'post_office', deliveredAt: '2026-11-05T11:00:00Z', mail: 'delivery', mailAt: '2026-11-05T11:05:00Z' }),
      sent({ orderId: 'o-you', code: 'AWGYOU', customerName: 'Lisa Wolf', trackingNumber: null, trackingUrl: null, statusKey: 'byHand', status: 'By hand', delivery: 'by_hand', deliveredAt: '2026-11-04T16:20:00Z', mail: 'delivery', mailAt: '2026-11-04T16:20:00Z' }),
      // Left without a number before 2026-12-19, closed as delivered by V30: neutral, silent, no time.
      sent({ orderId: 'o-closed', code: 'AWGCLOSED', customerName: 'Rosa Klein', sentOn: '2026-11-02', trackingNumber: null, trackingUrl: null, statusKey: 'closed', status: 'Delivered',
        delivery: 'other', deliveredAt: '2026-11-02T15:00:00Z', checkedAt: null }),
    ],
  }
}

type Call = { orderId: string; body: Record<string, unknown> }

/** Serves the parcels above; handed-over and by-hand calls change them the way the server does. */
async function parcelServer(page: Page, failOnce: string[] = []) {
  await httpFixture(page)
  const data = parcels()
  const calls: Call[] = []
  const byHand: string[] = []
  const failing = new Set(failOnce)
  await page.route('**/api/shipments', route => route.fulfill({ json: data }))
  await page.route('**/api/orders/*/handed-over', async (route: Route) => {
    const orderId = new URL(route.request().url()).pathname.split('/')[3]
    const body = route.request().postDataJSON() as Record<string, unknown>
    calls.push({ orderId, body })
    if (failing.delete(orderId)) return route.fulfill({ status: 503, json: { message: 'Could not reach the server.' } })
    const row = data.toShipRows.find(entry => entry.orderId === orderId)!
    data.toShipRows = data.toShipRows.filter(entry => entry !== row)
    const base = sent({ orderId, code: row.code, customerName: row.customerName, sentOn: today, statusAt: null, checkedAt: null, numberTold: true })
    if (body.byHand) data.delivered.unshift({ ...base, trackingNumber: null, trackingUrl: null, statusKey: 'byHand', status: 'By hand', delivery: 'by_hand', deliveredAt: `${today}T09:00:00Z`, mail: 'delivery', mailAt: `${today}T09:00:00Z` })
    else data.sent.unshift({ ...base, trackingNumber: String(body.trackingNumber), trackingUrl: `https://www.post.at/s/sendungsdetails?snr=${body.trackingNumber}` })
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/shipments/*/by-hand', route => {
    const orderId = new URL(route.request().url()).pathname.split('/')[3]
    byHand.push(orderId)
    const row = data.toShipRows.find(entry => entry.orderId === orderId)!
    data.toShipRows = data.toShipRows.filter(entry => entry !== row)
    data.sent = data.sent.filter(entry => entry.orderId !== orderId)
    data.delivered.unshift(sent({ orderId, code: row.code, customerName: row.customerName, trackingNumber: null, trackingUrl: null, delivery: 'by_hand', deliveredAt: `${today}T09:00:00Z`, mail: 'delivery', mailAt: `${today}T09:00:00Z` }))
    return route.fulfill({ status: 204 })
  })
  return { data, calls, byHand }
}

// PW_SHOTS=1 writes review captures; a normal run leaves the repository untouched.
const shotsDir = process.env.PW_SHOTS_DIR ?? path.resolve(process.cwd(), '../tasks/audit-results/post-tracking-shots')
async function shot(page: Page, name: string, project: string) {
  if (!process.env.PW_SHOTS) return
  fs.mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}-${project}.png`), fullPage: true })
}

const row = (page: Page, code: string) => page.getByRole('listitem').filter({ hasText: code })
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

test('To ship groups ready parcels by Post day and only offers selection where a parcel can leave', async ({ page }, info) => {
  await parcelServer(page)
  await signedIn(page, '/staff/deliveries')
  await expect(tab(page, 'To ship · 6')).toHaveAttribute('aria-selected', 'true')
  await expect(tab(page, 'In progress · 3')).toHaveAttribute('aria-label', 'In progress · 3, 1 problem')
  await expect(page.getByText('Include past days')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Ready to send · 4', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const groups = await page.getByRole('region').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')).filter(Boolean))
  expect(groups.map(label => label!.replace(',', ''))).toEqual(['Late', 'Post today · Fri 6 Nov', 'Post Tue 10 Nov'])
  // Owner, 2026-12-19: nothing is ever "Sent without number", and To ship never lists a parcel that left.
  await expect(page.getByText(/without number/i)).toHaveCount(0)
  // The Post days come from the Post settings (Stock), never from the page.
  await expect(page.getByText('Post days: Tue · Fri', { exact: true })).toBeVisible()
  // One line per parcel where there is room (from 900 px): no purchase day, no arrival, the row as tall as its checkbox.
  await expect(row(page, 'AWGLATER')).not.toContainText('bought')
  await expect(row(page, 'AWGLATER')).not.toContainText(' – ')
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    for (const each of await page.getByRole('listitem').all()) expect((await each.boundingBox())!.height).toBeLessThanOrEqual(56)
  }
  // No address: "Add address" leads to the order page instead of a checkbox.
  const noAddress = row(page, 'AWGNOADR')
  await expect(noAddress.getByRole('checkbox')).toHaveCount(0)
  await expect(noAddress.getByRole('link', { name: 'Add address, Eva Pichler', exact: true })).toHaveAttribute('href', '/staff/orders/o-noaddr')
  await expect(row(page, 'AWGDUE02')).toContainText('Due €37.00')
  // Only the three ready parcels with an address can be chosen, each with a 44px target.
  const boxes = page.getByRole('checkbox')
  await expect(boxes).toHaveCount(3)
  for (const box of await boxes.all()) {
    const target = (await box.locator('xpath=..').boundingBox())!
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44)
  }
  await noOverflow(page)
  await axe(page)
  await shot(page, 'to-ship', info.project.name)

  // Still to paint: what keeps a parcel at home, photos and painting apart.
  await page.getByRole('button', { name: 'Still to paint · 2', exact: true }).click()
  await expect(page).toHaveURL(/show=paint/)
  await expect(row(page, 'AWGPHOTO')).toContainText('Waiting for photos')
  await expect(row(page, 'AWGPAINT')).toContainText('To paint')
  await expect(page.getByRole('checkbox')).toHaveCount(0)
})

test('To ship keeps no empty step column when no row on screen needs a step', async ({ page }) => {
  const server = await parcelServer(page)
  server.data.toShipRows = server.data.toShipRows.filter(entry => entry.orderId !== 'o-noaddr')
  await signedIn(page, '/staff/deliveries')
  await expect(page.getByRole('checkbox')).toHaveCount(3)
  // The last column is Payment: the rows end with it, no reserved space after it (name, state, Post day, money).
  const cells = await row(page, 'AWGLATER').evaluate(node => node.querySelector('[class*="_shipMain_"]')!.children.length)
  await expect(row(page, 'AWGLATER').getByRole('link')).toHaveCount(1)
  expect(cells).toBe(4)
})

test('At the Post asks a number for every parcel and how the money due was paid, and retries only what failed', async ({ page }, info) => {
  const server = await parcelServer(page, ['o-late'])
  await signedIn(page, '/staff/deliveries')
  for (const code of ['AWGLATE1', 'AWGDUE02', 'AWGLATER']) await page.getByRole('checkbox', { name: new RegExp(`, ${code}$`) }).check()
  const bar = page.getByRole('group', { name: 'Selected parcels', exact: true })
  await expect(bar).toContainText('3 selected')
  await bar.getByRole('button', { name: 'At the Post', exact: true }).click()

  const panel = page.getByRole('region', { name: 'At the Post · 3', exact: true })
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('listitem', { name: 'Jonas Bauer', exact: true })).toContainText('Hauptplatz 5/2')
  // Not today: the row leaves, the parcel stays in To ship.
  await panel.getByRole('listitem', { name: 'Lena Hofer', exact: true }).getByRole('button', { name: 'Not today, Lena Hofer', exact: true }).click()
  const post = page.getByRole('region', { name: 'At the Post · 2', exact: true })
  await expect(post.getByRole('listitem')).toHaveCount(2)

  const petra = post.getByRole('listitem', { name: 'Petra Novak', exact: true })
  const jonas = post.getByRole('listitem', { name: 'Jonas Bauer', exact: true })
  const save = post.getByRole('button', { name: 'Handed to Post · 2', exact: true })
  // One address line, and a field wide enough for a whole Austrian Post number.
  await expect(jonas).toContainText('Hauptplatz 5/2, 8010 Graz')
  const field = petra.getByLabel('Tracking number', { exact: true })
  await field.fill('1801213003485420111800')
  expect(await field.evaluate(node => (node as HTMLInputElement).scrollWidth <= (node as HTMLInputElement).clientWidth)).toBe(true)
  // Handed to Post waits for every number; the money question only where money is due.
  await expect(post).toContainText('1 of 2 numbers in')
  await expect(save).toBeDisabled()
  await expect(petra.getByRole('group', { name: /paid by/ })).toHaveCount(0)
  await field.fill('AT 1111 2222 3333')
  await jonas.getByLabel('Tracking number', { exact: true }).fill('at111122223333')
  await expect(post).toContainText('2 of 2 numbers in')
  await save.click()
  await expect(jonas).toContainText('Same number as AWGLATE1.')
  await expect(petra).toContainText('Same number as AWGDUE02.')
  await jonas.getByLabel('Tracking number', { exact: true }).fill('AT4444 5555 6666')
  await save.click()
  // €37 due: it asks how it was paid before anything is sent.
  await expect(jonas.getByRole('alert')).toHaveText('Choose how it was paid.')
  expect(server.calls).toHaveLength(0)
  await jonas.getByRole('group', { name: '€37.00 due · paid by', exact: true }).getByRole('radio', { name: 'Card', exact: true }).locator('..').click()
  await shot(page, 'at-post', info.project.name)
  await noOverflow(page)

  // Petra's call fails once: Jonas is saved, Petra stays with the reason, and the retry sends only her.
  await save.click()
  await expect(page.getByRole('region', { name: 'At the Post · 1', exact: true }).getByRole('listitem', { name: 'Petra Novak', exact: true })).toContainText('Could not reach the server.')
  await expect(page.getByRole('status').filter({ hasText: 'Handed to Post · 1 parcel' })).toBeVisible()
  expect(server.calls.map(call => [call.orderId, call.body])).toEqual([
    ['o-late', { handedOver: true, itemIds: ['i-x'], trackingNumber: 'AT111122223333' }],
    ['o-due', { handedOver: true, itemIds: ['i-due-1', 'i-due-2'], trackingNumber: 'AT444455556666', collectMethod: 'card' }],
  ])
  await page.getByRole('button', { name: 'Handed to Post · 1', exact: true }).click()
  await expect(page.getByRole('region', { name: /^At the Post/ })).toHaveCount(0)
  expect(server.calls.map(call => call.orderId)).toEqual(['o-late', 'o-due', 'o-late'])
  await expect(tab(page, 'To ship · 4')).toBeVisible()
  await expect(tab(page, 'In progress · 5')).toBeVisible()
  await expect(row(page, 'AWGLATER').getByRole('checkbox')).not.toBeChecked()
})

test('I delivered them hands the parcels over by hand, asking how the money due was paid', async ({ page }) => {
  const server = await parcelServer(page)
  await signedIn(page, '/staff/deliveries')
  for (const code of ['AWGDUE02', 'AWGLATER']) await page.getByRole('checkbox', { name: new RegExp(`, ${code}$`) }).check()
  await page.getByRole('group', { name: 'Selected parcels', exact: true }).getByRole('button', { name: 'I delivered them', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'I delivered them · 2', exact: true })
  const confirm = dialog.getByRole('button', { name: 'I delivered them · 2', exact: true })
  await expect(confirm).toBeDisabled()
  await dialog.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await confirm.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Delivered by you · 2 parcels' })).toBeVisible()
  expect(server.calls.map(call => [call.orderId, call.body])).toEqual([
    ['o-due', { handedOver: true, itemIds: ['i-due-1', 'i-due-2'], collectMethod: 'cash', byHand: true }],
    ['o-later', { handedOver: true, itemIds: ['i-x'], byHand: true }],
  ])
  await tab(page, 'Delivered · 6').click()
  await expect(row(page, 'AWGDUE02')).toContainText('Handed over by you')
})

test('In progress lists only numbered Post parcels, with Problems apart and no by-hand action', async ({ page }, info) => {
  await parcelServer(page)
  await signedIn(page, '/staff/deliveries?ship=progress')
  await expect(tab(page, 'In progress · 3')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: /I delivered/ })).toHaveCount(0)
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  // Waiting at the post office, e-mail sent and under 5 days: still on the way.
  const nina = row(page, 'AWGWAIT03')
  await expect(nina).toContainText('At post office')
  await expect(nina).toContainText(/Pickup e-mail sent/)
  await page.getByRole('button', { name: 'Problems · 1', exact: true }).click()
  await expect(page).toHaveURL(/show=help/)
  await expect(page.getByRole('listitem')).toHaveCount(1)
  const tom = row(page, 'AWGWAIT01')
  await expect(tom).toContainText('At post office')
  await expect(tom).toContainText(/\d+ days/)
  await expect(tom.getByRole('link', { name: 'Call +43 676 100 3000, Tom Leitner', exact: true })).toHaveAttribute('href', /^tel:/)
  await expect(tom.getByRole('link', { name: 'post.at …0122010, Tom Leitner', exact: true })).toHaveAttribute('href', /snr=1801213003485420122010$/)
  await page.getByRole('button', { name: 'On the way · 2', exact: true }).click()
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await noOverflow(page)
  await axe(page)
  await shot(page, 'in-progress', info.project.name)
})

test('Delivered says how each parcel ended and filters by it', async ({ page }) => {
  await parcelServer(page)
  await signedIn(page, '/staff/deliveries?ship=delivered')
  await expect(tab(page, 'Delivered · 4')).toHaveAttribute('aria-selected', 'true')
  await expect(row(page, 'AWGDOOR')).toContainText('At the door')
  await expect(row(page, 'AWGPOFF')).toContainText('Picked up at post office')
  await expect(row(page, 'AWGYOU')).toContainText('Handed over by you')
  await expect(row(page, 'AWGDOOR')).toContainText('Thank-you sent')
  // The parcel that left without a number: a neutral "Delivered", no time, no link, no e-mail line, no action.
  const closed = row(page, 'AWGCLOSED')
  await expect(closed.getByText('Delivered', { exact: true }).first()).toBeVisible()
  await expect(closed).not.toContainText(/by you|without number|Thank-you|No e-mail|post\.at/)
  await expect(closed.getByRole('link')).toHaveCount(1)
  await expect(closed.getByRole('button')).toHaveCount(0)
  for (const [chip, codes] of [['At home · 1', ['AWGDOOR']], ['Post office · 1', ['AWGPOFF']], ['By you · 1', ['AWGYOU']]] as const) {
    await page.getByRole('button', { name: chip, exact: true }).click()
    await expect(page.getByRole('listitem')).toHaveCount(codes.length)
    await expect(row(page, codes[0])).toBeVisible()
  }
  await noOverflow(page)
  await axe(page)
})

test('the search finds a parcel by order code or tracking number in every tab', async ({ page }) => {
  await parcelServer(page)
  await signedIn(page, '/staff/deliveries')
  const search = page.getByPlaceholder('Order code, tracking number or name')
  await search.fill('awg due 02')
  await expect(tab(page, 'To ship · 1')).toBeVisible()
  await expect(tab(page, 'In progress · 0')).toBeVisible()
  await expect(tab(page, 'Delivered · 0')).toBeVisible()
  await expect(row(page, 'AWGDUE02')).toBeVisible()
  // A tracking number typed with spaces, as printed on the receipt.
  await search.fill('1801 2130 0348 5420')
  await expect(tab(page, 'To ship · 0')).toBeVisible()
  await expect(tab(page, 'In progress · 1')).toBeVisible()
  await tab(page, 'In progress').click()
  await expect(page).toHaveURL(/ship=progress/)
  await expect(page).toHaveURL(/q=1801/)
  await expect(page.getByRole('listitem')).toHaveCount(1)
  await expect(row(page, 'AWGWAIT01')).toBeVisible()
  await search.fill('nobody here')
  await expect(page.getByText('Nothing here for «nobody here».', { exact: true })).toBeVisible()
})

test('old Deliveries links still open the right tab and ignore the old filters', async ({ page }) => {
  await parcelServer(page)
  await signedIn(page, '/staff/deliveries?kind=post&ship=sent&day=2026-12-31&status=attention&mode=route')
  await expect(tab(page, 'In progress')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('listitem')).toHaveCount(3)
  await page.goto('/staff/deliveries?kind=post&ship=delivered')
  await expect(page.getByRole('listitem')).toHaveCount(4)
  await expect(tab(page, 'Delivered')).toHaveAttribute('aria-selected', 'true')
  await page.goto('/staff/deliveries?day=2026-11-06&kind=post')
  await expect(tab(page, 'To ship')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('checkbox')).toHaveCount(3)
  // Choosing a tab drops the old parameters from the address.
  await tab(page, 'Delivered').click()
  await expect(page).toHaveURL(/\/staff\/deliveries\?ship=delivered$/)
})

test('a failed load says so instead of loading for ever', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/shipments', route => route.fulfill({ status: 500, json: { message: 'Could not load the parcels.' } }))
  await signedIn(page, '/staff/deliveries')
  await expect(page.getByRole('alert')).toContainText('Could not load the parcels.')
  await expect(page.getByText('Loading deliveries…', { exact: true })).toHaveCount(0)
})

test('the order page Parcel cell says how a by-hand parcel ended and offers no tracking number', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true })
  const item = fixture.items.get(fixture.original.id)!
  item.delivery = { kind: 'post', deliveryDate: '2026-11-06', arrivalFrom: '2026-11-09', arrivalTo: '2026-11-10', address: { line1: 'Ferrogasse 8/3', postalCode: '1180', city: 'Wien' } }
  Object.assign(fixture.original, { paymentState: 'paid', amountPaid: fixture.original.total })
  await signedIn(page, '/staff/orders/order-review')
  // Before it leaves: "Ready · Post day …", the address to copy, and Handed to Post in the Parcel cell: no second panel.
  await expect(page.getByText(/^Post day Fri,? 6 Nov$/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy address', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Post shipping', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Post tracking number', { exact: true })).toHaveCount(0)
  // Handed to Post asks the number: without it only By hand can save.
  await page.getByRole('button', { name: 'Handed to Post', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Handed to Post', exact: true })
  await expect(dialog.getByLabel('Post tracking number', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Handed to Post', exact: true })).toBeDisabled()
  await dialog.getByRole('radio', { name: 'By hand', exact: true }).locator('..').click()
  await expect(page.getByRole('dialog', { name: 'Delivered by hand', exact: true }).getByRole('button', { name: 'Delivered by hand', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  // Brought by the owner (as Deliveries does it): "Handed over by you", no number to type.
  await page.evaluate(async () => {
    await fetch('/api/orders/order-review/handed-over', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('awg-staff-token')}` }, body: JSON.stringify({ handedOver: true, itemIds: ['item-order-review'], byHand: true }) })
  })
  await page.reload()
  await expect(page.getByText('Handed over by you', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Post tracking number', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Handed to Austrian Post.')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /^Track parcel/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Edit number', exact: true })).toHaveCount(0)
})

test('the order page Parcel cell still hands over a parcel with an open payment link, but not one in Stripe review', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true })
  const item = fixture.items.get(fixture.original.id)!
  item.delivery = { kind: 'post', deliveryDate: '2026-11-10', arrivalFrom: '2026-11-12', arrivalTo: '2026-11-13', address: { line1: 'Ferrogasse 8/3', postalCode: '1180', city: 'Wien' } }
  // A stall sale with a Send-link request still open: the money is taken at the counter and the link closes.
  Object.assign(fixture.original, { paymentState: 'unpaid', amountPaid: 0,
    onlinePayment: { mode: 'full', amountDue: fixture.original.total, deposit: null, requestedAt: '2026-11-05T10:00:00Z', overdue: false, depositValid: true } })
  await signedIn(page, '/staff/orders/order-review')
  await expect(page.getByText('Awaiting payment', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Handed to Post', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change Post day', exact: true })).toBeVisible()
  // A payment Stripe asks to check holds the parcel: neither step.
  Object.assign(fixture.original, { onlinePaymentReview: true })
  await page.reload()
  await expect(page.getByText('An online payment for this order needs to be checked in Stripe.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Handed to Post', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Change Post day', exact: true })).toHaveCount(0)
})

test('the order page corrects a tracking number from the Parcel cell, and the link stays on one line', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true, handedOver: true })
  const item = fixture.items.get(fixture.original.id)!
  item.delivery = { kind: 'post', deliveryDate: '2026-11-03', arrivalFrom: '2026-11-05', arrivalTo: '2026-11-06', address: { line1: 'Ferrogasse 8/3', postalCode: '1180', city: 'Wien' } }
  Object.assign(fixture.original, { paymentState: 'paid', amountPaid: fixture.original.total, trackingNumber: '1801213003485420111800', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420111800', handedOverAt: '2026-11-03T15:00:00Z' })
  await signedIn(page, '/staff/orders/order-review')
  const link = page.getByRole('link', { name: 'Track parcel …0111800', exact: true })
  await expect(link).toHaveText('…0111800 ↗')
  const box = (await link.boundingBox())!
  expect(box.height).toBeLessThanOrEqual(48)
  expect(await link.evaluate(node => getComputedStyle(node).whiteSpace)).toBe('nowrap')
  // No second Post panel under the ornaments.
  await expect(page.getByRole('heading', { name: 'Post shipping', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Post tracking number', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit number', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit number · Alex Review', exact: true })
  const save = dialog.getByRole('button', { name: 'Save number', exact: true })
  await expect(dialog.getByLabel('Tracking number', { exact: true })).toHaveValue('1801213003485420111800')
  await expect(save).toBeDisabled()
  await dialog.getByLabel('Tracking number', { exact: true }).fill('1801 2130 0348 5420 1118 99')
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'Tracking number saved.' })).toBeVisible()
  expect(fixture.mutations.filter(m => m.path.endsWith('/tracking-number')).map(m => m.body)).toEqual([{ trackingNumber: '1801213003485420111899' }])
  await expect(page.getByRole('link', { name: 'Track parcel …0111899', exact: true })).toBeVisible()
  await axe(page)
})

test('undoing a numbered Post handover drops the number, so the parcel can then go by hand', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true, handedOver: true })
  const item = fixture.items.get(fixture.original.id)!
  item.delivery = { kind: 'post', deliveryDate: '2026-11-03', arrivalFrom: '2026-11-05', arrivalTo: '2026-11-06', address: { line1: 'Ferrogasse 8/3', postalCode: '1180', city: 'Wien' } }
  Object.assign(fixture.original, { paymentState: 'paid', amountPaid: fixture.original.total, trackingNumber: '1801213003485420111800', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420111800', handedOverAt: '2026-11-03T15:00:00Z' })
  await signedIn(page, '/staff/orders/order-review')
  await page.getByRole('button', { name: 'Undo handover', exact: true }).click()
  await page.getByRole('dialog', { name: 'Undo handover', exact: true }).getByRole('button', { name: 'Undo handover', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Undo handover', exact: true })).toHaveCount(0)
  expect(fixture.mutations.filter(m => m.path.endsWith('/handed-over')).map(m => m.body)).toEqual([{ handedOver: false, itemIds: ['item-order-review'], trackingNumber: '' }])
  expect(fixture.original.trackingNumber).toBeNull()
  // Back to ship: Handed to Post asks a fresh number, and By hand is open again.
  await page.getByRole('button', { name: 'Handed to Post', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Handed to Post', exact: true }).getByLabel('Post tracking number', { exact: true })).toHaveValue('')
})

test('Market pickups keep the market carts and sit next to Deliveries in More', async ({ page }) => {
  await httpFixture(page, { finished: true })
  await signedIn(page, '/staff/deliveries')
  await page.getByRole('button', { name: /^More/ }).click()
  await page.getByRole('link', { name: 'Market pickups', exact: true }).click()
  await expect(page).toHaveURL(/\/staff\/pickups$/)
  await expect(page.getByRole('heading', { name: 'Market pickups', exact: true, level: 1 })).toBeVisible()
  await expect(page.getByRole('article', { name: 'Order AWGREVIEW', exact: true })).toContainText(/Market pickup · Fri,? 6 Nov · 17:00/)
  await axe(page)
})

test('At the Post stays open behind another tab, and money that became due meanwhile is asked before the retry', async ({ page }) => {
  const server = await parcelServer(page)
  // Another device changed the payment of AWGLATER: the server refuses, and the reloaded list shows the balance.
  await page.route('**/api/orders/o-later/handed-over', route => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    if (body.collectMethod) return route.fallback()
    server.calls.push({ orderId: 'o-later', body })
    server.data.toShipRows.find(entry => entry.orderId === 'o-later')!.due = 25
    return route.fulfill({ status: 409, json: { code: 'POST_BALANCE_DUE', message: 'Collect the remaining balance before handing the parcel to Post.' } })
  })
  await signedIn(page, '/staff/deliveries')
  const search = page.getByPlaceholder('Order code, tracking number or name')
  await page.getByRole('checkbox', { name: /, AWGLATER$/ }).check()
  await page.getByRole('group', { name: 'Selected parcels', exact: true }).getByRole('button', { name: 'At the Post', exact: true }).click()
  const panel = page.getByRole('region', { name: 'At the Post · 1', exact: true })
  await panel.getByLabel('Tracking number', { exact: true }).fill('AT1111 2222 3333')
  await expect(search).toBeDisabled()

  // Another tab shows its own list, never the panel; back in To ship the panel and the typed number are still there.
  await tab(page, 'In progress').click()
  await expect(tab(page, 'In progress')).toHaveAttribute('aria-selected', 'true')
  await expect(panel).toBeHidden()
  await expect(row(page, 'AWGWAIT01')).toBeVisible()
  await expect(search).toBeEnabled()
  await tab(page, 'To ship').click()
  await expect(panel).toBeVisible()
  await expect(panel.getByLabel('Tracking number', { exact: true })).toHaveValue('AT1111 2222 3333')

  await panel.getByRole('button', { name: 'Handed to Post · 1', exact: true }).click()
  const paidBy = panel.getByRole('group', { name: '€25.00 due · paid by', exact: true })
  await expect(paidBy).toBeVisible()
  await paidBy.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await panel.getByRole('button', { name: 'Handed to Post · 1', exact: true }).click()
  await expect(page.getByRole('region', { name: /^At the Post/ })).toHaveCount(0)
  expect(server.calls.map(call => [call.orderId, call.body])).toEqual([
    ['o-later', { handedOver: true, itemIds: ['i-x'], trackingNumber: 'AT111122223333' }],
    ['o-later', { handedOver: true, itemIds: ['i-x'], trackingNumber: 'AT111122223333', collectMethod: 'cash' }],
  ])
})

test('I delivered them keeps only the parcel that failed and retries just that one', async ({ page }) => {
  const server = await parcelServer(page, ['o-later'])
  await signedIn(page, '/staff/deliveries')
  for (const code of ['AWGDUE02', 'AWGLATER']) await page.getByRole('checkbox', { name: new RegExp(`, ${code}$`) }).check()
  await page.getByRole('group', { name: 'Selected parcels', exact: true }).getByRole('button', { name: 'I delivered them', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'I delivered them · 2', exact: true })
  await dialog.getByRole('radio', { name: 'Cash', exact: true }).locator('..').click()
  await dialog.getByRole('button', { name: 'I delivered them · 2', exact: true }).click()
  const left = page.getByRole('dialog', { name: 'I delivered it', exact: true })
  await expect(left).toContainText('Lena Hofer')
  await expect(left.getByRole('alert')).toHaveText('Could not reach the server.')
  await expect(page.getByRole('status').filter({ hasText: 'Delivered by you · 1 parcel' })).toBeVisible()
  await left.getByRole('button', { name: 'I delivered it', exact: true }).click()
  await expect(left).toHaveCount(0)
  expect(server.calls.map(call => call.orderId)).toEqual(['o-due', 'o-later', 'o-later'])
})

test('rows that cannot leave yet say why: an online payment to settle, a back name to come', async ({ page }) => {
  const server = await parcelServer(page)
  server.data.toShipRows.push(
    toShip({ orderId: 'o-pay', code: 'AWGPAYING', customerName: 'Mia Gruber', paymentPending: true }),
    toShip({ orderId: 'o-name', code: 'AWGNAME', customerName: 'Paul Steiner', ready: false, waitingForName: true }),
  )
  await signedIn(page, '/staff/deliveries')
  await expect(row(page, 'AWGPAYING')).toContainText('Awaiting payment')
  await expect(row(page, 'AWGPAYING').getByRole('checkbox')).toHaveCount(0)
  await page.getByRole('button', { name: 'Still to paint · 3', exact: true }).click()
  await expect(row(page, 'AWGNAME')).toContainText('Waiting for back name')
  await expect(row(page, 'AWGNAME').getByRole('link', { name: 'Form link, Paul Steiner', exact: true })).toHaveAttribute('href', '/staff/orders/o-name')
})

/**
 * Every row keeps its cells inside itself and apart: `.table` hides overflow, so a clipped button or a tag running
 * into the next column would never widen the page. Checks the grid items of each row (and the children of a
 * display: contents wrapper), each descendant inside its grid item, and no two grid items overlapping.
 */
async function rowsFit(page: Page) {
  const problems = await page.locator('li').evaluateAll(rows => {
    const out: string[] = []
    const box = (el: Element) => el.getBoundingClientRect()
    // What is drawn, without padding: the name link pads itself to a 44 px target over the lines next to it.
    const content = (el: Element) => {
      const r = el.getBoundingClientRect(); const css = getComputedStyle(el)
      const top = parseFloat(css.paddingTop) + parseFloat(css.borderTopWidth); const bottom = parseFloat(css.paddingBottom) + parseFloat(css.borderBottomWidth)
      return { left: r.left, right: r.right, top: r.top + top, bottom: r.bottom - bottom }
    }
    const shown = (r: DOMRect) => r.width > 0.5 && r.height > 0.5
    for (const li of rows) {
      const outer = box(li)
      const label = `${innerWidth}px ${(li.textContent ?? '').slice(0, 30)}`
      if (li.scrollWidth > li.clientWidth + 1) out.push(`${label}: row scrolls by ${li.scrollWidth - li.clientWidth}px`)
      const items = [...li.children].flatMap(child => getComputedStyle(child).display === 'contents' ? [...child.children] : [child])
        .filter(el => shown(box(el)))
      for (const item of items) {
        const r = box(item)
        if (r.left < outer.left - 1 || r.right > outer.right + 1) out.push(`${label}: ${item.className} leaves the row`)
        // A cell whose content runs past it (the photo's "+N" badge sits on its corner on purpose).
        if (!item.querySelector('[class*="_more_"]') && item.scrollWidth > item.clientWidth + 1 && getComputedStyle(item).textOverflow !== 'ellipsis') out.push(`${label}: ${item.className} is clipped`)
        for (const inner of item.querySelectorAll('*')) {
          if (/_more_/.test(String(inner.className))) continue
          // Text cut with an ellipsis on purpose: what runs past the cut is clipped, not drawn.
          let clip = inner.parentElement
          while (clip && clip !== item && getComputedStyle(clip).textOverflow !== 'ellipsis') clip = clip.parentElement
          if (clip && clip !== item) continue
          const ir = box(inner)
          if (!shown(ir)) continue
          if (ir.left < r.left - 1 || ir.right > r.right + 1) out.push(`${label}: ${inner.className || inner.tagName} leaves ${item.className}`)
        }
      }
      for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
        const ra = content(items[a]); const rb = content(items[b])
        const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left)
        const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top)
        if (x > 1 && y > 1) out.push(`${label}: ${items[a].className} overlaps ${items[b].className}`)
      }
    }
    return out
  })
  expect(problems).toEqual([])
  await noOverflow(page)
}

test('To ship rows keep every cell inside the row from a 360 px phone to the iPad', async ({ page }) => {
  const server = await parcelServer(page)
  server.data.toShipRows.push(
    toShip({ orderId: 'o-name', code: 'AWGNAME01', customerName: 'Maximilian Oberhuber-Steinbach', ready: false, waitingForName: true, due: 137, petNames: ['Bruno', 'Kira', 'Lola'], ornaments: 3, itemIds: ['i-n1', 'i-n2', 'i-n3'] }),
    toShip({ orderId: 'o-noaddr-late', code: 'AWGNOADR2', customerName: 'Johanna Leitgeb', addressMissing: true, address: null, city: null, postDay: '2026-11-03', late: true, due: 37 }),
    toShip({ orderId: 'o-pay', code: 'AWGPAYING', customerName: 'Mia Gruber', paymentPending: true, due: 64.5 }),
  )
  for (const [width, height] of [[360, 740], [390, 844], [600, 900], [768, 1024], [820, 1180], [1180, 820]]) {
    await page.setViewportSize({ width, height })
    await signedIn(page, '/staff/deliveries')
    await expect(row(page, 'AWGNOADR2')).toBeVisible()
    await rowsFit(page)
    // The chips stay on one line (they scroll on a phone) and the tabs keep their count inside.
    const chipTops = await page.getByRole('button', { name: /^(Ready to send|Still to paint) · \d+$/ }).evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top)))
    expect(new Set(chipTops).size).toBe(1)
    for (const each of await page.getByRole('tab').all()) expect(await each.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
    await page.getByRole('button', { name: 'Still to paint · 3', exact: true }).click()
    await expect(row(page, 'AWGNAME01')).toContainText('Waiting for back name')
    await rowsFit(page)
    await tab(page, 'In progress').click()
    await rowsFit(page)
    await tab(page, 'Delivered').click()
    await rowsFit(page)
  }
})

test('At the Post keeps the name readable beside the number and "paid by" from a phone to the iPad', async ({ page }) => {
  await parcelServer(page)
  for (const [width, height] of [[360, 740], [390, 844], [820, 1180], [960, 1180], [1180, 820]]) {
    await page.setViewportSize({ width, height })
    await signedIn(page, '/staff/deliveries')
    for (const code of ['AWGLATE1', 'AWGDUE02']) await page.getByRole('checkbox', { name: new RegExp(`, ${code}$`) }).check()
    await page.getByRole('group', { name: 'Selected parcels', exact: true }).getByRole('button', { name: 'At the Post', exact: true }).click()
    const post = page.getByRole('region', { name: 'At the Post · 2', exact: true })
    await expect(post.getByRole('group', { name: '€37.00 due · paid by', exact: true })).toBeVisible()
    await rowsFit(page)
    // From the iPad up the name column never shrinks to a few letters (portrait once left it 58 px); a phone wraps it.
    if (width >= 760) for (const who of await post.locator('[class*="_postWho_"]').all()) expect((await who.boundingBox())!.width, `${width}px`).toBeGreaterThanOrEqual(140)
  }
})

test('two-digit counts keep every tab inside its third of a phone screen', async ({ page }) => {
  const server = await parcelServer(page)
  for (let i = 10; i < 22; i++) {
    server.data.sent.push(sent({ orderId: `o-many-${i}`, code: `AWGMANY${i}`, customerName: `Test ${i}`, trackingNumber: `AT000011112222${i}`, statusKey: 'inDistribution', statusAt: `${today}T06:00:00Z` }))
  }
  for (const width of [360, 390, 720, 768, 820]) {
    await page.setViewportSize({ width, height: 740 })
    await signedIn(page, '/staff/deliveries')
    await expect(tab(page, 'In progress · 15')).toBeVisible()
    for (const each of await page.getByRole('tab').all()) expect(await each.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0)
    await noOverflow(page)
  }
})

test('the order page Parcel cell of a problem parcel offers a readable Call and says when post.at was read', async ({ page }) => {
  const fixture = await httpFixture(page, { finished: true, handedOver: true })
  const item = fixture.items.get(fixture.original.id)!
  item.delivery = { kind: 'post', deliveryDate: '2026-11-03', arrivalFrom: '2026-11-05', arrivalTo: '2026-11-06', address: { line1: 'Ferrogasse 8/3', postalCode: '1180', city: 'Wien' } }
  Object.assign(fixture.original, { paymentState: 'paid', amountPaid: fixture.original.total })
  fixture.setParcel(fixture.original.id, {
    stage: 'inProgress', toShip: null,
    shipped: sent({ orderId: fixture.original.id, code: 'AWGREVIEW', customerName: 'Alex Review', statusKey: 'readyForPickUp', status: 'At post office', statusPlace: 'PLZ 1210',
      statusAt: '2026-10-30T16:55:00Z', attention: true, reason: 'uncollected', mail: 'pickup', mailAt: '2026-10-30T17:00:00Z', pickupMailedAt: '2026-10-30T17:00:00Z', note: 'Neighbour has the slip' }),
  })
  await signedIn(page, '/staff/orders/order-review')
  await expect(page.getByText('At post office', { exact: true })).toBeVisible()
  await expect(page.getByText(/checked 09:00/)).toBeVisible()
  await expect(page.getByText('Neighbour has the slip', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit note', exact: true })).toBeVisible()
  const call = page.getByRole('link', { name: 'Call +43 676 100 3000', exact: true })
  await expect(call).toHaveAttribute('href', 'tel:+436761003000')
  // Light text on the green button, not the order page's dark link colour.
  const [ink, fill] = await call.evaluate(node => [getComputedStyle(node).color, getComputedStyle(node).backgroundColor])
  expect(ink).not.toBe('rgb(21, 32, 51)')
  expect(ink).not.toBe(fill)
  await axe(page)
})
