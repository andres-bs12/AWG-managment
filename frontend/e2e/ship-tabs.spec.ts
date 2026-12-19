import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { axe } from './helpers'
import { httpFixture, signedIn, today } from './staff-fixture'

// Deliveries → Post: To ship / Sent / Delivered, one card per person with the post.at state (owner, 2026-12-18/19).
const row = (over: Record<string, unknown>) => ({
  orderId: 'order-review', code: 'AWGREVIEW', customerName: 'Alex Review', phone: '0676 123 45 67', address: 'Musterstraße 12/4 · 1210 Wien',
  ornaments: 1, city: '1210 Wien', sentOn: today,
  trackingNumber: '1801213003485420122010', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420122010',
  statusKey: null, status: null, statusDetail: null, statusPlace: null, statusAt: null, checkedAt: null, deliveredAt: null, delivery: null,
  attention: false, reason: null, mail: null, mailAt: null, note: null, ...over,
})

// PW_SHOTS=1 writes review captures; a normal run leaves the repository untouched.
const shotsDir = process.env.PW_SHOTS_DIR ?? path.resolve(process.cwd(), '../tasks/audit-results/post-tracking-shots')
async function shot(page: Page, name: string, project: string) {
  if (!process.env.PW_SHOTS) return
  fs.mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}-${project}.png`), fullPage: true })
}

const card = (page: Page, name: string) => page.getByRole('listitem').filter({ has: page.getByRole('button', { name: new RegExp(`^${name},`) }) })

test('Sent shows who needs staff with one next step each, and Delivered says how each parcel arrived', async ({ page }, info) => {
  await httpFixture(page)
  let checks = 0
  const notes: Record<string, string> = {}
  const numbers: Record<string, string> = {}
  const body = () => ({
    today,
    lateToShip: 2,
    checkedAt: checks ? `${today}T12:00:00Z` : null,
    postDown: false,
    sent: [
      row({ orderId: 'o-1', code: 'AWGWAITS', customerName: 'Petra Novak', statusKey: 'readyForPickUp', status: 'At post office', statusPlace: 'PLZ 1210', statusAt: '2026-11-01T16:55:00Z', attention: true, reason: 'uncollected', mail: 'pickup', mailAt: '2026-11-01T17:00:00Z' }),
      row({ orderId: 'o-2', code: 'AWGNONUM', customerName: 'Elena Gruber', address: 'Lindengasse 7 · 4020 Linz', trackingNumber: null, trackingUrl: null, attention: true, reason: 'noNumber' }),
      row({ orderId: 'o-3', code: 'AWGMOVING', customerName: 'Maria Huber', address: 'Hauptplatz 5/2 · 8010 Graz', statusKey: 'inDistribution', status: 'On the way', statusPlace: 'Logistikzentrum Wien', statusAt: `${today}T07:53:00Z` }),
      row({ orderId: 'o-5', code: 'AWGSTUCK', customerName: 'Ida Koller', statusKey: 'inDistribution', status: 'On the way', statusPlace: 'Logistikzentrum Wien', statusAt: '2026-11-01T08:00:00Z', attention: true, reason: 'stalled' }),
      row({ orderId: 'o-6', code: 'AWGTOLD', customerName: 'Jonas Bauer', statusKey: 'readyForPickUp', status: 'At post office', statusPlace: 'PLZ 1180', statusAt: `${today}T08:10:00Z`, mail: 'pickup', mailAt: `${today}T09:00:00Z` }),
    ].map(r => ({ ...r, note: notes[r.orderId as string] ?? null, ...(numbers[r.orderId as string] ? { trackingNumber: numbers[r.orderId as string], attention: false, reason: null } : {}) })),
    delivered: [
      row({ orderId: 'o-4', code: 'AWGDONE', customerName: 'Jakob Steiner', statusKey: 'delivered', status: 'Delivered', statusPlace: 'PLZ 1130', deliveredAt: `${today}T14:17:00Z`, delivery: 'hand', mail: 'delivery', mailAt: `${today}T17:17:00Z` }),
      row({ orderId: 'o-7', code: 'AWGBOX', customerName: 'Eva Pichler', statusKey: 'delivered', status: 'Delivered', deliveredAt: `${today}T10:02:00Z`, delivery: 'mailbox' }),
    ],
  })
  await page.route('**/api/shipments', route => route.fulfill({ json: body() }))
  await page.route('**/api/shipments/check', route => { checks++; return route.fulfill({ json: body() }) })
  await page.route('**/api/shipments/*/note', route => {
    expect(route.request().method()).toBe('PUT')
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!
    const note = String((route.request().postDataJSON() as { note: string }).note)
    if (note) notes[id] = note
    else delete notes[id]
    return route.fulfill({ status: 204 })
  })
  await page.route('**/api/shipments/*/tracking-number', route => {
    expect(route.request().method()).toBe('PUT')
    numbers[new URL(route.request().url()).pathname.split('/').at(-2)!] = String((route.request().postDataJSON() as { trackingNumber: string }).trackingNumber)
    return route.fulfill({ status: 204 })
  })

  await signedIn(page, '/staff/deliveries?kind=post&ship=sent')
  await expect(page.getByRole('radio', { name: /^Sent/ })).toBeChecked()
  await expect(page.getByText('Not checked yet', { exact: true })).toBeVisible()

  // The ones to act on first, each with its one next step; the rest need nobody.
  await expect(page.getByRole('heading', { name: 'Action needed · 3' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'On track · 2' })).toBeVisible()
  const waits = card(page, 'Petra Novak')
  await expect(waits).toContainText('At post office')
  await expect(waits).toContainText('Musterstraße 12/4 · 1210 Wien')
  await expect(waits).toContainText('PLZ 1210 · since Sun 1 Nov')
  await expect(waits).toContainText('E-mailed Sun 1 Nov')
  await expect(waits.getByRole('link', { name: 'Call 0676 123 45 67, Petra Novak' })).toHaveAttribute('href', 'tel:06761234567')
  await expect(card(page, 'Ida Koller')).toContainText('No movement')
  await expect(card(page, 'Ida Koller').getByRole('link', { name: 'post.at, Ida Koller' })).toHaveAttribute('href', /snr=1801213003485420122010/)
  await expect(card(page, 'Elena Gruber')).toContainText('No number')
  // At the post office with the customer e-mailed today: not red, no button.
  const told = card(page, 'Jonas Bauer')
  await expect(told).toHaveAttribute('data-tone', 'moving')
  await expect(told.getByRole('link')).toHaveCount(0)
  await expect(told).toContainText('E-mailed 10:00')
  await expect(card(page, 'Maria Huber')).toContainText('Logistikzentrum Wien · 08:53')
  // No paint, colour or ornament details on this screen.
  await expect(page.getByText(/ornament/)).toHaveCount(0)
  await axe(page)
  await shot(page, 'sent', info.project.name)

  // The tag filter lives in the URL and never shows an empty list.
  const phone = (page.viewportSize()?.width ?? 0) < 768
  const pick = async (tag: string) => {
    if (phone) await page.getByLabel('Parcel status').selectOption(tag)
    else await page.getByRole('group', { name: 'Status' }).getByRole('radio', { name: new RegExp(`^${tag}`) }).locator('..').click()
  }
  await pick('At post office')
  await expect(page).toHaveURL(/status=At\+post\+office/)
  await expect(page.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('heading', { name: /Action needed/ })).toHaveCount(0)
  await pick('No number')
  await expect(page.getByRole('listitem')).toHaveCount(1)

  // No number means by hand (owner, 2026-12-19); a parcel that did go by Post gets its number from the same dialog.
  await page.getByRole('button', { name: 'Delivered by hand, Elena Gruber' }).click()
  await page.getByRole('dialog', { name: 'By hand · Elena Gruber' }).getByRole('button', { name: 'It went by Post: add number' }).click()
  const number = page.getByRole('dialog', { name: 'Add number · Elena Gruber' })
  await number.getByLabel('Tracking number').fill('12&3')
  await expect(number.getByText('Enter 8–40 letters or digits.')).toBeVisible()
  await expect(number.getByRole('button', { name: 'Save number' })).toBeDisabled()
  await number.getByLabel('Tracking number').fill('1801 2130 0348 5430 121034')
  await number.getByRole('button', { name: 'Save number' }).click()
  await expect(number).toBeHidden()
  await expect(page.getByText('Tracking number saved.', { exact: true })).toBeVisible()
  expect(numbers['o-2']).toBe('1801213003485430121034')
  // Its tag left the list: the filter falls back to all instead of showing nothing.
  await expect(page.getByRole('listitem')).toHaveCount(5)
  await expect(card(page, 'Elena Gruber')).toContainText('Not scanned yet')

  // The card opens the parcel: what the row does not show, and the note for anything special.
  await page.getByRole('button', { name: /^Maria Huber,/ }).click()
  const parcel = page.getByRole('dialog', { name: 'Maria Huber' })
  await expect(parcel.getByRole('link', { name: 'Call 0676 123 45 67' })).toBeVisible()
  await expect(parcel.getByRole('link', { name: /post\.at/ })).toHaveAttribute('href', /snr=1801213003485420122010/)
  await expect(parcel.getByRole('link', { name: 'Order AWGMOVING' })).toHaveAttribute('href', '/staff/orders/o-3')
  await expect(parcel.getByRole('button', { name: 'Save note' })).toBeDisabled()
  await parcel.getByLabel('Note').fill('Neighbour at door 4 took it')
  await shot(page, 'parcel-dialog', info.project.name)
  await parcel.getByRole('button', { name: 'Save note' }).click()
  await expect(parcel).toBeHidden()
  await expect(card(page, 'Maria Huber')).toContainText('Neighbour at door 4 took it')
  expect(notes['o-3']).toBe('Neighbour at door 4 took it')
  await axe(page)
  // An empty note removes it.
  await page.getByRole('button', { name: /^Maria Huber,/ }).click()
  await page.getByRole('dialog', { name: 'Maria Huber' }).getByLabel('Note').fill('')
  await page.getByRole('dialog', { name: 'Maria Huber' }).getByRole('button', { name: 'Save note' }).click()
  await expect(card(page, 'Maria Huber')).not.toContainText('Neighbour')
  expect(notes['o-3']).toBeUndefined()

  await page.getByRole('button', { name: 'Check now', exact: true }).click()
  await expect(page.getByText('Checked 13:00', { exact: true })).toBeVisible()
  expect(checks).toBe(1)

  // Delivered: grouped by day, each parcel says how it arrived, nothing to do.
  await page.getByRole('radio', { name: /^Delivered/ }).locator('..').click()
  await expect(page).toHaveURL(/ship=delivered/)
  await expect(page).not.toHaveURL(/status=/)
  await expect(page.getByRole('heading', { name: 'Today · 2' })).toBeVisible()
  await expect(card(page, 'Jakob Steiner')).toContainText('In hand')
  await expect(card(page, 'Jakob Steiner')).toContainText('15:17 · E-mailed 18:17')
  await expect(card(page, 'Eva Pichler')).toContainText('In letterbox')
  await expect(page.getByRole('listitem').getByRole('link')).toHaveCount(0)
  await shot(page, 'delivered', info.project.name)
  // The other tabs point at the parcels that need staff.
  await page.getByRole('button', { name: '2 sent parcels need action' }).click()
  await expect(page).toHaveURL(/ship=sent/)
  await expect(page.getByRole('heading', { name: 'Action needed · 2' })).toBeVisible()

  // The late note clears the day filter and goes back to the parcels still at home.
  await page.goto('/staff/deliveries?kind=post&ship=sent&day=2026-12-31')
  await page.getByRole('button', { name: '2 orders are late to hand to Post' }).click()
  await expect(page).toHaveURL(/kind=post/)
  await expect(page).not.toHaveURL(/day=|ship=/)
  await expect(page.getByRole('radio', { name: /^To ship/ })).toBeChecked()
})

test('a parcel without a number is marked delivered by hand and moves to Delivered', async ({ page }) => {
  await httpFixture(page)
  let byHand = false
  const body = () => ({
    today, lateToShip: 0, checkedAt: null, postDown: false,
    sent: byHand ? [] : [row({ orderId: 'o-2', code: 'AWGNONUM', customerName: 'Elena Gruber', trackingNumber: null, trackingUrl: null, attention: true, reason: 'noNumber' })],
    delivered: byHand ? [row({ orderId: 'o-2', code: 'AWGNONUM', customerName: 'Elena Gruber', trackingNumber: null, trackingUrl: null,
      statusKey: 'byHand', status: 'By hand', deliveredAt: `${today}T10:00:00Z`, delivery: 'by_hand', mail: 'delivery', mailAt: `${today}T10:00:00Z` })] : [],
  })
  await page.route('**/api/shipments', route => route.fulfill({ json: body() }))
  await page.route('**/api/shipments/*/by-hand', route => {
    expect(route.request().method()).toBe('POST')
    expect(new URL(route.request().url()).pathname).toBe('/api/shipments/o-2/by-hand')
    byHand = true
    return route.fulfill({ status: 204 })
  })
  await signedIn(page, '/staff/deliveries?kind=post&ship=sent')
  await page.getByRole('button', { name: 'Delivered by hand, Elena Gruber' }).click()
  const dialog = page.getByRole('dialog', { name: 'By hand · Elena Gruber' })
  await dialog.getByRole('button', { name: 'Delivered by hand' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Delivered by hand.', { exact: true })).toBeVisible()
  expect(byHand).toBe(true)
  await page.getByRole('radio', { name: /^Delivered/ }).locator('..').click()
  await expect(card(page, 'Elena Gruber')).toContainText('By hand')
})

test('a note the server refuses stays in the dialog with the reason', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/shipments', route => route.fulfill({ json: { today, lateToShip: 0, checkedAt: null, postDown: true, sent: [row({ orderId: 'o-1', code: 'AWGONE', customerName: 'Petra Novak', statusKey: 'inDelivery' })], delivered: [] } }))
  await page.route('**/api/shipments/*/note', route => route.fulfill({ status: 409, json: { message: 'This order is cancelled.' } }))
  await signedIn(page, '/staff/deliveries?kind=post&ship=sent')
  // post.at is not answering: said in the head, and one tag means no filter and no group headers.
  await expect(page.getByText('post.at not answering', { exact: true })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Status' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /Action needed|On track/ })).toHaveCount(0)
  await page.getByRole('button', { name: /^Petra Novak,/ }).click()
  const parcel = page.getByRole('dialog', { name: 'Petra Novak' })
  await parcel.getByLabel('Note').fill('Called her')
  await parcel.getByRole('button', { name: 'Save note' }).click()
  await expect(parcel.getByRole('alert')).toContainText('This order is cancelled.')
  await expect(parcel.getByLabel('Note')).toHaveValue('Called her')
})

test('a failed load says so instead of loading for ever', async ({ page }) => {
  await httpFixture(page)
  await page.route('**/api/shipments', route => route.fulfill({ status: 500, json: { message: 'Could not load the parcels.' } }))
  await signedIn(page, '/staff/deliveries?kind=post&ship=sent')
  await expect(page.getByRole('alert')).toContainText('Could not load the parcels.')
  await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0)
})
