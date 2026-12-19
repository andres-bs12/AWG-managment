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
  shipmentTone, shipmentTag, shipmentTags, shipmentAction, sentLines, deliveredLines, sentGroups, deliveredGroups, recentGroups,
  actionCount, checkedLabel, shipmentMoment, dialable,
} = await server.ssrLoadModule('/src/lib/shipments.ts')

const TODAY = '2026-12-18'
let n = 0
const row = (over = {}) => ({
  orderId: `o${++n}`, code: 'AWG1', customerName: 'Ana', phone: '0676 1234567', address: 'Gasse 1 · 4020 Linz', ornaments: 1, city: '4020 Linz',
  sentOn: '2026-12-17', trackingNumber: '1801213003485420122010', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420122010',
  statusKey: null, status: null, statusDetail: null, statusPlace: null, statusAt: null, checkedAt: null, deliveredAt: null, delivery: null,
  attention: false, reason: null, mail: null, mailAt: null, note: null, ...over,
})

test('one tag per parcel, from a closed set, never post.at\'s own label', () => {
  assert.equal(shipmentTag(row()), 'Not scanned yet')
  assert.equal(shipmentTag(row({ statusKey: 'aviso' })), 'Announced')
  assert.equal(shipmentTag(row({ statusKey: 'inDistribution' })), 'On the way')
  assert.equal(shipmentTag(row({ statusKey: 'notReachable' })), 'Not reached')
  assert.equal(shipmentTag(row({ statusKey: 'readyForPickUp' })), 'At post office')
  assert.equal(shipmentTag(row({ statusKey: 'readyForPickUp', reason: 'uncollected' })), 'At post office')
  assert.equal(shipmentTag(row({ trackingNumber: null, reason: 'noNumber' })), 'No number')
  assert.equal(shipmentTag(row({ statusKey: 'customs', status: 'Zollabfertigung', reason: 'unknown' })), 'Unknown state')
  assert.equal(shipmentTag(row({ statusKey: 'inDistribution', reason: 'returned' })), 'Returned')
  assert.equal(shipmentTag(row({ statusKey: 'inDistribution', reason: 'stalled' })), 'No movement')
})

test('a delivered parcel says how it arrived: in hand, in the letterbox or at the Post', () => {
  const at = '2026-12-18T13:31:00Z'
  assert.equal(shipmentTag(row({ deliveredAt: at, delivery: 'hand' })), 'In hand')
  assert.equal(shipmentTag(row({ deliveredAt: at, delivery: 'mailbox' })), 'In letterbox')
  assert.equal(shipmentTag(row({ deliveredAt: at, delivery: 'parcel_box' })), 'In parcel box')
  assert.equal(shipmentTag(row({ deliveredAt: at, delivery: 'post_office' })), 'Collected at Post')
  assert.equal(shipmentTag(row({ deliveredAt: at, delivery: 'other' })), 'Delivered')
  assert.equal(shipmentTag(row({ deliveredAt: at, delivery: 'by_hand' })), 'By hand')
  assert.equal(shipmentTone(row({ deliveredAt: at, delivery: 'by_hand' })), 'delivered')
  assert.equal(shipmentTone(row({ deliveredAt: at, delivery: 'mailbox' })), 'delivered')
})

test('red is a reason to act, and each reason has one next step', () => {
  assert.equal(shipmentTone(row()), 'unknown')
  assert.equal(shipmentTone(row({ statusKey: 'aviso' })), 'unknown')
  assert.equal(shipmentTone(row({ statusKey: 'inDistribution' })), 'moving')
  // At the post office with the customer e-mailed: nobody has to act, so it is not red.
  assert.equal(shipmentTone(row({ statusKey: 'readyForPickUp', mail: 'pickup' })), 'moving')
  assert.equal(shipmentTone(row({ statusKey: 'readyForPickUp', reason: 'pickup' })), 'attention')
  assert.equal(shipmentAction(row({ reason: 'pickup' })), 'call')
  assert.equal(shipmentAction(row({ reason: 'uncollected' })), 'call')
  assert.equal(shipmentAction(row({ reason: 'returned' })), 'call')
  assert.equal(shipmentAction(row({ reason: 'stalled' })), 'postAt')
  assert.equal(shipmentAction(row({ reason: 'unknown' })), 'postAt')
  // Owner, 2026-12-19: no number means he brings it himself.
  assert.equal(shipmentAction(row({ reason: 'noNumber' })), 'byHand')
  assert.equal(shipmentAction(row({ statusKey: 'inDistribution' })), null)
  assert.equal(actionCount({ sent: [row({ reason: 'stalled' }), row(), row({ reason: 'noNumber' })] }), 2)
  assert.equal(actionCount(null), 0)
})

test('one date rule: the clock today, day and clock otherwise, "since" for a parcel that waits', () => {
  assert.equal(shipmentMoment('2026-12-18T07:53:00Z', TODAY), '08:53')
  assert.equal(shipmentMoment('2026-12-17T08:12:00Z', TODAY), 'Thu 17 Dec, 09:12')
  assert.deepEqual(sentLines(row({ statusKey: 'inDistribution', statusAt: '2026-12-18T07:53:00Z', statusPlace: 'Logistikzentrum Wien' }), TODAY),
    { detail: null, fact: 'Logistikzentrum Wien · 08:53', customer: null })
  assert.deepEqual(sentLines(row({ statusKey: 'readyForPickUp', statusAt: '2026-12-16T16:55:00Z', statusPlace: 'PLZ 1210', mail: 'pickup', mailAt: '2026-12-16T17:00:00Z' }), TODAY),
    { detail: null, fact: 'PLZ 1210 · since Wed 16 Dec', customer: { text: 'E-mailed Wed 16 Dec', plain: false } })
  // Nobody could e-mail the customer: staff must see it.
  assert.deepEqual(sentLines(row({ statusKey: 'readyForPickUp', reason: 'pickup', statusAt: '2026-12-18T07:00:00Z', statusPlace: 'PLZ 1210' }), TODAY).customer,
    { text: 'Not e-mailed', plain: true })
  // Still nobody told the customer after five days: it keeps saying so.
  assert.deepEqual(sentLines(row({ statusKey: 'readyForPickUp', reason: 'uncollected', statusAt: '2026-12-10T07:00:00Z' }), TODAY).customer,
    { text: 'Not e-mailed', plain: true })
  assert.deepEqual(sentLines(row({ statusKey: 'readyForPickUp', reason: 'uncollected', statusAt: '2026-12-10T07:00:00Z', mail: 'pickup', mailAt: '2026-12-10T08:00:00Z' }), TODAY).customer,
    { text: 'E-mailed Thu 10 Dec', plain: false })
  // Never scanned: the day it was sent is the newest fact.
  assert.equal(sentLines(row({ trackingNumber: null, reason: 'noNumber' }), TODAY).fact, 'Sent Thu 17 Dec')
  // post.at's own sentence only where the tag cannot say it.
  assert.equal(sentLines(row({ reason: 'unknown', statusDetail: 'Sendung in Zollabfertigung', statusAt: '2026-12-18T07:00:00Z' }), TODAY).detail, 'Sendung in Zollabfertigung')
  assert.equal(sentLines(row({ statusKey: 'inDelivery', statusDetail: 'Sendung in Zustellung', statusAt: '2026-12-18T07:00:00Z' }), TODAY).detail, null)
})

test('a delivered row shows the clock of the delivery and the delivery e-mail once it went out', () => {
  assert.equal(deliveredLines(row({ deliveredAt: '2026-12-18T14:17:00Z', delivery: 'hand' })).fact, '15:17')
  assert.equal(deliveredLines(row({ deliveredAt: '2026-12-18T14:17:00Z', delivery: 'hand', mail: 'delivery', mailAt: '2026-12-18T17:17:00Z' })).fact, '15:17 · E-mailed 18:17')
  assert.equal(deliveredLines(row({ deliveredAt: '2026-12-17T19:40:00Z', delivery: 'hand', mail: 'delivery', mailAt: '2026-12-18T07:00:00Z' })).fact, '20:40 · E-mailed Fri 18 Dec')
  // An earlier pick-up notice is not shown as if the delivery e-mail had gone out.
  assert.equal(deliveredLines(row({ deliveredAt: '2026-12-18T14:17:00Z', delivery: 'post_office', mail: 'pickup', mailAt: '2026-12-16T17:00:00Z' })).fact, '15:17')
  assert.equal(deliveredLines(row({ deliveredAt: '2026-12-18T14:17:00Z', delivery: 'other', statusDetail: 'Sendung wurde zugestellt' })).detail, 'Sendung wurde zugestellt')
})

test('Sent: the ones to act on first, headers only when both groups exist', () => {
  const stuck = row({ statusKey: 'inDistribution', reason: 'stalled', statusAt: '2026-12-13T08:00:00Z' })
  const back = row({ statusKey: 'returnToSender', reason: 'returned', statusAt: '2026-12-17T08:00:00Z' })
  const waitsLong = row({ statusKey: 'readyForPickUp', reason: 'uncollected', statusAt: '2026-12-10T08:00:00Z' })
  const waits = row({ statusKey: 'readyForPickUp', reason: 'pickup', statusAt: '2026-12-17T08:00:00Z' })
  const out = row({ statusKey: 'inDelivery' })
  const way = row({ statusKey: 'inDistribution', sentOn: '2026-12-16' })
  const wayOlder = row({ statusKey: 'inDistribution', sentOn: '2026-12-15' })
  const groups = sentGroups([way, stuck, out, waits, back, wayOlder, waitsLong])
  assert.deepEqual(groups.map(g => g.title), ['Action needed · 4', 'On track · 3'])
  assert.equal(groups[0].danger, true)
  assert.deepEqual(groups[0].rows, [back, waitsLong, waits, stuck])
  assert.deepEqual(groups[1].rows, [out, wayOlder, way])
  assert.deepEqual(sentGroups([way, out]).map(g => g.title), [''])
  assert.deepEqual(sentGroups([stuck]).map(g => g.title), [''])
  assert.deepEqual(shipmentTags([way, stuck, out, waits, back]).map(t => `${t.tag} ${t.count}`),
    ['Returned 1', 'At post office 1', 'No movement 1', 'Out for delivery 1', 'On the way 1'])
})

test('Delivered: by day, newest first, whole days until twelve parcels show', () => {
  const day = (date, count) => Array.from({ length: count }, (_, i) => row({ deliveredAt: `${date}T${String(8 + i).padStart(2, '0')}:00:00Z`, delivery: 'hand' }))
  const groups = deliveredGroups([...day('2026-12-16', 5), ...day('2026-12-18', 4), ...day('2026-12-17', 6), ...day('2026-12-15', 3)], TODAY)
  assert.deepEqual(groups.map(g => g.title), ['Today · 4', 'Thu 17 Dec · 6', 'Wed 16 Dec · 5', 'Tue 15 Dec · 3'])
  assert.ok(groups[0].rows[0].deliveredAt > groups[0].rows[1].deliveredAt)
  const recent = recentGroups(groups)
  assert.deepEqual(recent.shown.map(g => g.title), ['Today · 4', 'Thu 17 Dec · 6', 'Wed 16 Dec · 5'])
  assert.equal(recent.older, 3)
  assert.equal(recentGroups(groups.slice(0, 2)).older, 0)
})

test('the head says when post.at was last read, and when it is not answering', () => {
  assert.equal(checkedLabel(null, TODAY), null)
  assert.equal(checkedLabel('2026-12-18T12:00:00Z', TODAY), 'Checked 13:00')
  assert.equal(checkedLabel('2026-12-17T17:00:00Z', TODAY), 'Checked Thu 17 Dec, 18:00')
  assert.equal(checkedLabel('2026-12-18T08:00:00Z', TODAY, true), 'post.at not answering · checked 09:00')
  assert.equal(checkedLabel(null, TODAY, true), 'post.at not answering')
})

test('a phone is dialled by its digits, and a phone without digits is no phone', () => {
  assert.equal(dialable('+43 676 123-45 67'), '+436761234567')
  assert.equal(dialable('0676/123 45 67'), '06761234567')
  assert.equal(dialable('-'), null)
  assert.equal(dialable(null), null)
})
