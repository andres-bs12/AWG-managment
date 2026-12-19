import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const { createSeed, STORAGE_KEY } = await server.ssrLoadModule('/src/api/mock/seed.ts')
const { isCollectionOn } = await server.ssrLoadModule('/src/lib/postShipping.ts')
const values = new Map([[STORAGE_KEY, JSON.stringify(createSeed())]])
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key),
} })
const store = await server.ssrLoadModule('/src/api/mock/store.ts')

// The demo as seeded, before any test hands a parcel over.
const seeded = store.listShipments()
const sentRow = orderId => store.listShipments().sent.find(row => row.orderId === orderId)

test('mock Post numbers follow the backend: told on the first hand-over, case-insensitive, a correction not told yet', () => {
  const ready = store.listShipments().toShipRows.find(row => row.ready && !row.addressMissing && !row.paymentPending && !row.due
    && store.getOrderBundle(row.orderId).customer?.email)
  assert.ok(ready, 'the demo seed has a paid parcel ready to send to a customer with an e-mail address')
  store.setHandedOver(ready.orderId, true, ready.itemIds, 'AT111122223333')
  assert.equal(sentRow(ready.orderId).numberTold, true)
  // The same number in other letters is the same parcel: nothing starts over.
  store.setShipmentNumber(ready.orderId, 'at111122223333')
  assert.equal(sentRow(ready.orderId).numberTold, true)
  // A corrected number waits for post.at before the customer hears of it.
  store.setShipmentNumber(ready.orderId, 'AT999988887777')
  assert.equal(sentRow(ready.orderId).numberTold, false)
})

const refused = (call, code) => assert.throws(call, error => error.code === code)

test('mock mirrors the backend: a parcel never goes to Post without its number', () => {
  const { toShipRows } = store.listShipments()
  const ready = toShipRows.find(row => row.ready && !row.addressMissing && !row.paymentPending && !row.due && !sentRow(row.orderId))
  assert.ok(ready, 'the demo seed has another paid parcel ready to send')
  refused(() => store.setHandedOver(ready.orderId, true, ready.itemIds), 'POST_NUMBER_REQUIRED')
  refused(() => store.setHandedOver(ready.orderId, true, ready.itemIds, '   '), 'POST_NUMBER_REQUIRED')
  refused(() => store.setHandedOver(ready.orderId, true, ready.itemIds, null), 'POST_NUMBER_REQUIRED')
  // Refused before anything changed: still to ship.
  assert.ok(store.listShipments().toShipRows.some(row => row.orderId === ready.orderId))
  store.setHandedOver(ready.orderId, true, ready.itemIds, '1801213003485420999001')
  // A parcel with Post keeps its number: a blank one never wipes it, and a correction needs a number.
  refused(() => store.setHandedOver(ready.orderId, true, ready.itemIds, ''), 'POST_NUMBER_REQUIRED')
  refused(() => store.setShipmentNumber(ready.orderId, ' '), 'POST_NUMBER_REQUIRED')
  assert.equal(sentRow(ready.orderId).trackingNumber, '1801213003485420999001')
  assert.equal(store.listShipments().toShipRows.some(row => row.orderId === ready.orderId), false)
  // By hand needs no number.
  const other = store.listShipments().toShipRows.find(row => row.ready && !row.addressMissing && !row.paymentPending && !row.due)
  store.setHandedOver(other.orderId, true, other.itemIds, undefined, false, true)
  assert.equal(store.listShipments().delivered.find(row => row.orderId === other.orderId).delivery, 'by_hand')
})

test('mock mirrors the backend: a parcel taken back home drops its number, then goes by hand', () => {
  const ready = store.listShipments().toShipRows.find(row => row.ready && !row.addressMissing && !row.paymentPending && !row.due && !sentRow(row.orderId))
  assert.ok(ready, 'the demo seed has another paid parcel ready to send')
  // As typed, like the backend: spaces around the number are refused, not trimmed.
  refused(() => store.setHandedOver(ready.orderId, true, ready.itemIds, ' 1801213003485420111800 '), 'VALIDATION')
  store.setHandedOver(ready.orderId, true, ready.itemIds, '1801213003485420111800')
  // Undo keeping the number: "I delivered it" is refused, which is why the iPad sends a blank one.
  store.setHandedOver(ready.orderId, false, ready.itemIds)
  refused(() => store.setHandedOver(ready.orderId, true, ready.itemIds, undefined, false, true), 'POST_HAS_NUMBER')
  store.setHandedOver(ready.orderId, false, ready.itemIds, '')
  assert.equal(store.getOrderBundle(ready.orderId).order.trackingNumber, null)
  store.setHandedOver(ready.orderId, true, ready.itemIds, undefined, false, true)
  assert.equal(store.listShipments().delivered.find(row => row.orderId === ready.orderId).delivery, 'by_hand')
})

test('mock mirrors the backend: undoing only a Market ornament never wipes the number of a parcel still with Post', () => {
  const shipped = store.listShipments().sent.find(row => row.ornaments >= 2 && row.trackingNumber)
  assert.ok(shipped, 'the demo has a parcel of several ornaments with Post')
  const number = shipped.trackingNumber
  // Make it a mixed order: one ornament was picked up at the market (the bundle hands back the stored Post item).
  const marketItem = store.getOrderBundle(shipped.orderId).items.find(item => item.delivery.kind === 'post')
  marketItem.delivery = { ...marketItem.delivery, kind: 'market' }
  refused(() => store.setHandedOver(shipped.orderId, false, [marketItem.id], ''), 'POST_NUMBER_REQUIRED')
  assert.equal(sentRow(shipped.orderId).trackingNumber, number)
  store.setHandedOver(shipped.orderId, false, [marketItem.id])
  assert.equal(sentRow(shipped.orderId).trackingNumber, number)
})

test('mock reads an ornament without its own hand-over flag from the order, like listShipments', () => {
  const closed = store.listShipments().delivered.find(row => row.statusKey === 'closed')
  const { order, items } = store.getOrderBundle(closed.orderId)
  const post = items.filter(item => item.delivery.kind === 'post')
  order.handedOver = true
  for (const item of post) delete item.handedOver
  // Already with Post: nothing ships now, so "by hand" has no parcel to deliver.
  refused(() => store.setHandedOver(closed.orderId, true, post.map(item => item.id), undefined, false, true), 'VALIDATION')
  assert.equal(store.listShipments().delivered.find(row => row.orderId === closed.orderId).delivery, 'other')
})

test('the demo parcel that left without a number is closed as delivered, silently, and takes no number or by-hand', () => {
  const { delivered, sent, toShipRows } = store.listShipments()
  const closed = delivered.find(row => row.statusKey === 'closed')
  assert.ok(closed, 'the demo has a closed parcel')
  assert.deepEqual([closed.status, closed.delivery, closed.trackingNumber, closed.attention, closed.reason, closed.mail, closed.noMailReason],
    ['Delivered', 'other', null, false, null, null, null])
  assert.equal(sent.some(row => !row.trackingNumber), false)
  assert.equal(toShipRows.some(row => row.orderId === closed.orderId), false)
  refused(() => store.setShipmentNumber(closed.orderId, '1801213003485420999002'), 'POST_DELIVERED')
  refused(() => store.setShipmentByHand(closed.orderId), 'POST_DELIVERED')
})

test('demo Post days fall on the Post rules: Tuesday or Friday, nothing after 23 Dec', () => {
  const { toShipRows, sent, delivered } = seeded
  for (const row of toShipRows) {
    assert.ok(row.postDay && isCollectionOn(row.postDay), `${row.code} Post day ${row.postDay}`)
    assert.ok(row.postDay <= '2026-12-23' && (row.arrivalTo ?? '') <= '2026-12-23', `${row.code} arrives by 23 Dec`)
  }
  for (const row of [...sent, ...delivered].filter(row => row.trackingNumber)) {
    assert.ok(row.sentOn && isCollectionOn(row.sentOn), `${row.code} sent on ${row.sentOn}`)
    assert.ok((row.arrivalTo ?? '') <= '2026-12-23', `${row.code} arrives by 23 Dec`)
  }
})
