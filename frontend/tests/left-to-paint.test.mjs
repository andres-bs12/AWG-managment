import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const { groupLeftToPaint, dayWorkload, defaultPickupMarket, workloadLabel } = await server.ssrLoadModule('/src/lib/leftToPaint.ts')

const TODAY = '2026-12-05'
const row = (orderCode, paintDate, startHour = 10, late = false) => ({
  itemId: `i-${orderCode}`, orderId: `o-${orderCode}`, orderCode, customerName: '', petName: '', backName: '',
  productionStatus: 'not_started', waitingForCustomer: false, photoUrl: null,
  paintDate, startHour: paintDate ? startHour : null, endHour: paintDate ? startHour + 1 : null, late,
  deliveryKind: 'market', handoffDate: null, pickupHour: null, marketName: null,
})

test('the list starts with what has no painting time, then late, today and each later day', () => {
  const groups = groupLeftToPaint([
    row('AWGD', '2026-12-07', 11),
    row('AWGB', '2026-12-03', 12, true),
    row('AWGA', null),
    row('AWGC', TODAY, 15),
    row('AWGE', '2026-12-07', 10),
    row('AWGF', '2026-12-01', 16, true),
    row('AWGG', TODAY, 9, true),
  ], TODAY)
  assert.deepEqual(groups.map(group => [group.kind, group.date ?? null, group.rows.map(entry => entry.orderCode)]), [
    ['unscheduled', null, ['AWGA']],
    // Late: the oldest day first; a session of today whose time is over closes the group.
    ['late', null, ['AWGF', 'AWGB', 'AWGG']],
    ['today', TODAY, ['AWGC']],
    ['day', '2026-12-07', ['AWGE', 'AWGD']],
  ])
})

test('a group without rows is left out, and an empty list gives no groups', () => {
  assert.deepEqual(groupLeftToPaint([], TODAY), [])
  assert.deepEqual(groupLeftToPaint([row('AWGA', '2026-12-08')], TODAY).map(group => group.kind), ['day'])
})

const slot = (overrides = {}, block = {}) => ({
  block: { id: 'b', marketDayId: 'd', orderItemId: 'i', startHour: 10, endHour: 11, status: 'not_started', ...block },
  order: { id: 'o', code: 'AWGTEST', handedOver: false },
  item: { id: 'i', orderId: 'o', delivery: { kind: 'market' } },
  held: false,
  ...overrides,
})
const delivery = (overrides = {}) => ({
  orderId: 'o1', orderCode: 'AWG1', itemId: 'i1', title: '', productionStatus: 'not_started', handedOver: false,
  deliveryKind: 'market', pickupHour: 15, methodLabel: '', timeLabel: null, phone: '', addressLabel: null, kind: 'custom', ...overrides,
})
const stall = (id) => ({ id, name: id, kind: 'market' })
const day = (slots, deliveries, markets = [stall('m1')]) => ({
  marketDay: { id: 'd', date: TODAY }, market: markets[0] ?? { id: 'home', name: 'Casa', kind: 'home' }, markets, slots, deliveries,
})

test('to paint counts the sessions the board shows: not painted, not handed over, not cancelled, not a web hold', () => {
  const workload = dayWorkload(day([
    slot(),
    slot({}, { status: 'in_progress' }),
    slot({}, { status: 'finished' }),
    slot({ held: true, item: null, order: null }),
    slot({ order: { id: 'o', code: 'AWGX', status: 'CANCELLED' } }),
    slot({ item: { id: 'i', orderId: 'o', handedOver: true, delivery: { kind: 'market' } } }),
  ], []))
  assert.equal(workload.toPaint, 2)
  assert.equal(workload.handovers, 0)
})

test('the box counts the cards the day lists, done or not: pickups, Post parcels by order and Vienna deliveries', () => {
  const workload = dayWorkload(day([], [
    delivery({ itemId: 'a' }),
    // Already picked up: its card stays in the list, so it stays in the number.
    delivery({ itemId: 'b', handedOver: true }),
    // Three ornaments of two orders by Post are two parcels.
    delivery({ itemId: 'c', orderId: 'p1', deliveryKind: 'post' }),
    delivery({ itemId: 'd', orderId: 'p1', deliveryKind: 'post' }),
    delivery({ itemId: 'e', orderId: 'p2', deliveryKind: 'post' }),
    delivery({ itemId: 'g', deliveryKind: 'vienna' }),
    // A ready-made ornament sold and taken at the stall is a sale, not a pickup.
    delivery({ itemId: 'h', kind: 'finished', handedOver: true, source: 'stall' }),
  ]))
  assert.deepEqual(workload, { toPaint: 0, handovers: 5 })
})

test('on a day with two markets only the pickups of the chosen stall count; Post is nobody’s stall', () => {
  const both = [stall('m1'), stall('m2')]
  const rows = [
    delivery({ itemId: 'a', marketId: 'm1' }),
    delivery({ itemId: 'b', marketId: 'm2' }),
    delivery({ itemId: 'c', marketId: 'm2' }),
    delivery({ itemId: 'd', orderId: 'p1', deliveryKind: 'post' }),
  ]
  assert.equal(dayWorkload(day([], rows, both), 'm1').handovers, 2)
  assert.equal(dayWorkload(day([], rows, both), 'm2').handovers, 3)
  // One market open: every pickup of the day is its own.
  assert.equal(dayWorkload(day([], rows), 'm1').handovers, 4)
  assert.equal(defaultPickupMarket(day([], [], both), 'm2'), 'm2')
  assert.equal(defaultPickupMarket(day([], [], both), 'elsewhere'), 'm1')
  assert.equal(defaultPickupMarket(day([], [], []), 'm1'), undefined)
})

test('the chip says its numbers in words, and nothing for a free day', () => {
  assert.equal(workloadLabel(2, 1), '2 to paint, 1 pickup or delivery')
  assert.equal(workloadLabel(0, 3), '3 pickups or deliveries')
  assert.equal(workloadLabel(0, 0), '')
})
