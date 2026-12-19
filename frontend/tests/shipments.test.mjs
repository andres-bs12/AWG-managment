import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const {
  canSelect, toShipChip, toShipView, toShipGroups, inProgressRows, inProgressView, isProblem, deliveredView, deliveredHow,
  deliveredLabel, matchesQuery, parcelLists, postCardErrors, dueRows, checkedLabel, shipmentMoment, dialable, cleanNumber, trackingTail,
} = await server.ssrLoadModule('/src/lib/shipments.ts')

const TODAY = '2026-12-18'
let n = 0
const row = (over = {}) => ({
  orderId: `o${++n}`, code: 'AWG1', customerName: 'Ana Test', phone: '0676 1234567', address: 'Gasse 1 · 4020 Linz', ornaments: 1, city: '4020 Linz',
  sentOn: '2026-12-17', trackingNumber: '1801213003485420122010', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420122010',
  statusKey: null, status: null, statusDetail: null, statusPlace: null, statusAt: null, checkedAt: null, deliveredAt: null, delivery: null,
  attention: false, reason: null, mail: null, mailAt: null, note: null,
  arrivalFrom: '2026-12-19', arrivalTo: '2026-12-21', numberTold: false, pickupMailedAt: null, noMailReason: null,
  petNames: ['Luna'], photoUrl: null, createdAt: '2026-12-12T09:00:00Z', due: null, ...over,
})
const ship = (over = {}) => ({
  orderId: `s${++n}`, code: 'AWG2', customerName: 'Ben Test', phone: null, itemIds: ['i1'], ornaments: 1, petNames: ['Milo'], photoUrl: null,
  createdAt: '2026-12-14T09:00:00Z', postDay: '2026-12-22', late: false, ready: true, preorder: false, waitingForPhotos: false,
  waitingForName: false, addressMissing: false, address: 'Hauptplatz 5/2 · 8010 Graz', city: '8010 Graz', arrivalFrom: '2026-12-23',
  arrivalTo: '2026-12-24', due: null, paymentPending: false, ...over,
})

test('To ship: status, what blocks selection, and the next step each row offers', () => {
  const ready = toShipView(ship(), TODAY)
  // One line per parcel: no purchase day under the Post day (owner, 2026-12-19).
  assert.deepEqual([ready.status, ready.tone, ready.detail, ready.date, ready.dateSub, ready.pay.text, ready.action],
    ['Ready', 'green', '8010 Graz', 'Tue 22 Dec', null, 'Paid', null])
  assert.equal(canSelect(ship()), true)
  const late = toShipView(ship({ postDay: '2026-12-16', late: true }), TODAY)
  assert.deepEqual([late.status, late.tone, late.dateLate], ['Late', 'red', true])
  const noAddress = ship({ addressMissing: true, address: null, city: null })
  assert.deepEqual([toShipView(noAddress, TODAY).status, toShipView(noAddress, TODAY).action], ['No address', { kind: 'addAddress' }])
  assert.equal(canSelect(noAddress), false)
  assert.equal(canSelect(ship({ paymentPending: true })), false)
  assert.equal(toShipView(ship({ paymentPending: true }), TODAY).status, 'Awaiting payment')
  // Photos and back name are told apart (both used to read "Waiting for photos").
  assert.equal(toShipView(ship({ ready: false, waitingForPhotos: true }), TODAY).status, 'Waiting for photos')
  assert.equal(toShipView(ship({ ready: false, waitingForName: true }), TODAY).status, 'Waiting for back name')
  assert.deepEqual(toShipView(ship({ ready: false, waitingForName: true }), TODAY).action, { kind: 'formLink' })
  assert.equal(toShipView(ship({ ready: false }), TODAY).status, 'To paint')
  assert.equal(toShipView(ship({ ready: false, preorder: true }), TODAY).status, 'Pre-order')
  assert.equal(canSelect(ship({ ready: false })), false)
  assert.equal(toShipChip(ship({ ready: false })), 'paint')
  // Due money stays selectable: At the Post asks how it was paid.
  assert.equal(canSelect(ship({ due: 37 })), true)
  assert.equal(toShipView(ship({ due: 37 }), TODAY).pay.text, 'Due €37.00')
  // Several ornaments: the pets' names and "+N" on the photo.
  const multi = toShipView(ship({ ornaments: 3, petNames: ['Oscar', 'Lily'] }), TODAY)
  assert.deepEqual([multi.pets, multi.more], ['Oscar, Lily', 2])
  assert.equal(toShipView(ship({ petNames: [], ornaments: 2 }), TODAY).pets, '2 ornaments')
})

test('To ship groups: late, Post today, then each later Post day; never a group for parcels that left', () => {
  const rows = [
    ship({ code: 'A', postDay: '2026-12-22' }), ship({ code: 'B', postDay: TODAY }), ship({ code: 'C', postDay: '2026-12-15', late: true }),
    ship({ code: 'D', postDay: '2026-12-11', late: true }), ship({ code: 'E', postDay: '2026-12-22' }),
  ]
  assert.deepEqual(toShipGroups(rows, TODAY).map(group => [group.label, group.late, group.rows.map(r => r.code).join('')]), [
    ['Late', true, 'CD'], ['Post today · Fri 18 Dec', false, 'B'], ['Post Tue 22 Dec', false, 'AE'],
  ])
  assert.equal(toShipGroups(rows, TODAY).some(group => /without number/i.test(group.label)), false)
})

test('In progress: only parcels with Post and their number', () => {
  const moving = row({ statusKey: 'inDistribution' })
  const listed = inProgressRows({ sent: [moving, row({ trackingNumber: null, trackingUrl: null })] })
  assert.deepEqual(listed.map(r => r.orderId), [moving.orderId])
  // One without a number that the server flags (coming back) never vanishes from every tab.
  const back = row({ orderId: 'o-back', trackingNumber: null, trackingUrl: null, reason: 'returned' })
  assert.deepEqual(inProgressRows({ sent: [back] }).map(r => r.orderId), ['o-back'])
})

test('In progress: one status per post.at state, red only for problems, with since when and where', () => {
  const view = over => inProgressView(row(over), TODAY)
  const out = view({ statusKey: 'inDelivery', statusAt: '2026-12-18T07:29:00Z', statusPlace: 'Zustellbasis Wien', numberTold: true })
  assert.deepEqual([out.status, out.tone, out.detail, out.last], ['Out for delivery', 'yellow', 'since 08:29 · Zustellbasis Wien', { text: 'Number e-mailed', warn: false }])
  assert.equal(view({ statusKey: 'inDistribution', statusAt: '2026-12-17T06:51:00Z', statusPlace: 'Logistikzentrum NÖ' }).detail, 'since Thu 17 Dec, 07:51 · Logistikzentrum NÖ')
  assert.equal(view({}).status, 'Not scanned yet')
  assert.equal(view({}).tone, 'grey')
  assert.equal(view({ statusKey: 'aviso' }).status, 'Announced')
  assert.equal(view({ statusKey: 'notReachable' }).status, 'Not reached')
  assert.equal(view({ statusKey: 'deliveryHandOver' }).status, 'Handed to Post')
  // Waiting at the post office with the pickup e-mail out and under five days: on the way, not a problem.
  const waits = view({ statusKey: 'readyForPickUp', statusAt: '2026-12-16T15:55:00Z', statusPlace: 'PLZ 1210', pickupMailedAt: '2026-12-16T17:00:00Z', numberTold: true })
  assert.deepEqual([waits.status, waits.tone, waits.detail, waits.action, waits.last.text],
    ['At post office', 'yellow', 'since Wed 16 Dec · PLZ 1210 · 2 days', null, 'Pickup e-mail sent Wed 16 Dec'])
  // Not e-mailed, or uncollected for five days: a problem with Call.
  const uncollected = view({ statusKey: 'readyForPickUp', reason: 'uncollected', attention: true, statusAt: '2026-12-11T10:00:00Z', statusPlace: 'PLZ 1210' })
  assert.deepEqual([uncollected.status, uncollected.tone, uncollected.action], ['At post office', 'red', { kind: 'call', phone: '0676 1234567', tel: '06761234567' }])
  assert.equal(uncollected.detail, 'since Fri 11 Dec · PLZ 1210 · 7 days')
  const stuck = view({ statusKey: 'inDistribution', reason: 'stalled', statusAt: '2026-12-12T10:00:00Z', statusPlace: 'Logistikzentrum Wien', noMailReason: 'noEmail' })
  assert.deepEqual([stuck.status, stuck.detail, stuck.action.kind, stuck.last], ['Stuck', 'no scan since Sat 12 Dec · Logistikzentrum Wien', 'postAt', { text: 'No e-mail: none on file', warn: true }])
  assert.equal(view({ reason: 'returned', statusDetail: 'Rücksendung' }).status, 'Returned')
  assert.equal(view({ reason: 'unknown', statusKey: 'customs', status: 'Zollabfertigung' }).detail, 'Zollabfertigung')
  // Without a phone, a pickup problem still has post.at.
  assert.equal(view({ reason: 'pickup', phone: null }).action.kind, 'postAt')
  // The e-mail line says why a pickup is a problem: an address removed after the number went out, or no pickup e-mail.
  assert.deepEqual(view({ statusKey: 'readyForPickUp', reason: 'pickup', numberTold: true, noMailReason: 'noEmail' }).last, { text: 'No e-mail: none on file', warn: true })
  assert.deepEqual(view({ statusKey: 'readyForPickUp', reason: 'pickup', numberTold: true }).last, { text: 'No e-mail: pickup not sent yet', warn: true })
  assert.equal(isProblem(row({ reason: 'stalled' })), true)
  assert.equal(isProblem(row({ statusKey: 'readyForPickUp' })), false)
  // Sent, bought, tracking tail; arrival "was" once it passed; Due only above zero.
  assert.deepEqual([out.date, out.dateSub, out.track.label], ['Thu 17 Dec', 'bought Sat 12 Dec', '…0122010'])
  assert.equal(view({ arrivalFrom: '2026-12-15', arrivalTo: '2026-12-16' }).arrives, 'was Tue 15 – Wed 16 Dec')
  assert.equal(view({ arrivalFrom: TODAY, arrivalTo: TODAY }).arrives, 'today')
  assert.equal(view({ due: 20 }).pay.text, 'Due €20.00')
  assert.equal(view({ due: null }).pay.text, 'Paid')
})

test('Delivered says how it ended, and whether the thank-you went', () => {
  const at = '2026-12-18T09:40:00Z'
  const labels = ['hand', 'mailbox', 'parcel_box', 'post_office', 'by_hand', 'other'].map(delivery => deliveredLabel({ delivery }))
  assert.deepEqual(labels, ['At the door', 'In letterbox', 'In parcel box', 'Picked up at post office', 'Handed over by you', 'Delivered'])
  assert.deepEqual(['hand', 'mailbox', 'parcel_box', 'post_office', 'by_hand', 'other'].map(delivery => deliveredHow({ delivery })),
    ['home', 'home', 'home', 'office', 'you', null])
  const door = deliveredView(row({ deliveredAt: at, delivery: 'hand', statusPlace: 'PLZ 2380', mail: 'delivery', mailAt: '2026-12-18T12:40:00Z' }), TODAY)
  assert.deepEqual([door.status, door.detail, door.arrives, door.last.text], ['At the door', 'PLZ 2380', 'today 10:40', 'Thank-you sent 13:40'])
  const mine = deliveredView(row({ deliveredAt: '2026-12-17T15:20:00Z', delivery: 'by_hand', trackingNumber: null, trackingUrl: null, mail: 'delivery', mailAt: '2026-12-17T15:20:00Z' }), TODAY)
  assert.deepEqual([mine.status, mine.track, mine.arrives, mine.last.text], ['Handed over by you', null, 'Thu 17 Dec 16:20', 'Thank-you sent Thu 17 Dec'])
  assert.deepEqual(deliveredView(row({ deliveredAt: at, delivery: 'mailbox', noMailReason: 'noEmail' }), TODAY).last, { text: 'No e-mail: none on file', warn: true })
  assert.equal(deliveredView(row({ deliveredAt: at, delivery: 'mailbox', noMailReason: 'later' }), TODAY).last.text, 'Thank-you goes later')
  assert.equal(deliveredView(row({ deliveredAt: at, delivery: 'mailbox', noMailReason: 'undated' }), TODAY).last.text, 'No thank-you: no delivery time')
  assert.equal(deliveredView(row({ deliveredAt: at, delivery: 'mailbox', noMailReason: 'tooOld' }), TODAY).last.text, 'No thank-you: learnt too late')
  // Left without a number before 2026-12-19 and closed by V30: a neutral "Delivered", no time, no link, no e-mail line,
  // and only under All.
  const closed = deliveredView(row({ trackingNumber: null, trackingUrl: null, statusKey: 'closed', status: 'Delivered', delivery: 'other', deliveredAt: '2026-12-04T08:00:00Z', sentOn: '2026-12-04' }), TODAY)
  assert.deepEqual([closed.status, closed.tone, closed.arrives, closed.track, closed.last, closed.detail], ['Delivered', 'green', '—', null, null, null])
  assert.equal(deliveredHow({ delivery: 'other' }), null)
})

test('search: order code, tracking number or name, spaces ignored, across the three tabs', () => {
  assert.equal(matchesQuery('awg 1', { code: 'AWG1', customerName: 'x' }), true)
  assert.equal(matchesQuery('1801 2130 0348', { code: 'AWG1', customerName: 'x', trackingNumber: '1801213003485420122010' }), true)
  assert.equal(matchesQuery('anatest', { code: 'AWG1', customerName: 'Ana Test' }), true)
  assert.equal(matchesQuery('nobody', { code: 'AWG1', customerName: 'Ana Test' }), false)
  const lists = parcelLists({ today: TODAY, lateToShip: 0, checkedAt: null, postDown: false,
    toShipRows: [ship({ code: 'AWGSHIP' })], sent: [row({ code: 'AWGWAY' })], delivered: [row({ code: 'AWGDONE', deliveredAt: '2026-12-18T09:00:00Z', delivery: 'hand' })] }, 'awgway')
  assert.deepEqual([lists.ship.length, lists.progress.length, lists.done.length], [0, 1, 0])
})

test('At the Post: a number per parcel, no repeated number, and how due money was paid', () => {
  const card = (over) => ({ orderId: `c${++n}`, code: 'AWGA', number: '', due: null, method: null, ...over })
  const a = card({ code: 'AWGA', number: '1801 2130 0348 5420' })
  const b = card({ code: 'AWGB', number: '18012130 03485420' })
  const c = card({ code: 'AWGC', number: '12&3' })
  const d = card({ code: 'AWGD', number: '' })
  const e = card({ code: 'AWGE', number: '1801213003485499', due: 37 })
  const f = card({ code: 'AWGF', number: '1801213003485488', due: 12, method: 'cash' })
  // A card with money due that repeats a later card's number shows the repeat, not the payment question.
  const g = card({ code: 'AWGG', number: 'AT0001112223', due: 20 })
  const h = card({ code: 'AWGH', number: 'at 0001112223' })
  const errors = postCardErrors([a, b, c, d, e, f, g, h])
  assert.equal(errors[a.orderId], 'Same number as AWGB.')
  assert.equal(errors[b.orderId], 'Same number as AWGA.')
  assert.equal(errors[c.orderId], 'Enter 8–40 letters or digits.')
  assert.equal(errors[d.orderId], 'Enter the tracking number.')
  assert.equal(errors[e.orderId], 'Choose how it was paid.')
  assert.equal(errors[f.orderId], undefined)
  assert.equal(errors[g.orderId], 'Same number as AWGH.')
  assert.equal(errors[h.orderId], 'Same number as AWGG.')
  assert.deepEqual(dueRows([{ due: 0 }, { due: null }, { due: 5 }]), [{ due: 5 }])
  assert.equal(cleanNumber(' 1801 2130 '), '18012130')
  assert.equal(trackingTail('1801213003485420111800'), '…0111800')
})

test('checked label, moments and dialable phone numbers', () => {
  assert.equal(checkedLabel(null, TODAY), null)
  assert.equal(checkedLabel(null, TODAY, true), 'post.at not answering')
  assert.equal(checkedLabel('2026-12-18T13:00:00Z', TODAY), 'post.at checked 14:00')
  assert.equal(checkedLabel('2026-12-17T17:00:00Z', TODAY, true), 'post.at not answering · checked Thu 17 Dec, 18:00')
  assert.equal(shipmentMoment('2026-12-18T07:53:00Z', TODAY), '08:53')
  assert.equal(dialable('+43 676 123'), '+43676123')
  assert.equal(dialable('—'), null)
})
