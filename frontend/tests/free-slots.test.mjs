import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const { freeSlotsView, freeSlotsLastDay, moveTargets, keepsHandoff, canMoveToAnotherDay, moreSlotsHours, fewerSlotsPlan } =
  await server.ssrLoadModule('/src/lib/freeSlots.ts')

const TODAY = '2026-12-09'
const row = (orderCode, paintDate, startHour, extra = {}) => ({
  itemId: `i-${orderCode}`, orderId: `o-${orderCode}`, orderCode, customerName: '', petName: '', backName: '',
  productionStatus: 'not_started', waitingForCustomer: false, photoUrl: null,
  paintDate, startHour: paintDate ? startHour : null, endHour: paintDate ? startHour + 1 : null, late: false,
  deliveryKind: 'market', handoffDate: null, pickupHour: null, marketName: null, paymentState: 'paid',
  ...extra,
})
const day = (date, booked, extra = {}) => ({ date, open: true, maxPaintings: 3, booked, openHour: 10, closeHour: 13, ...extra })
const dates = (...list) => new Set(list)
const cutoff = { lastPaintDate: '2026-12-10', collectionDate: '2026-12-11', lastArrival: '2026-12-23' }

test('a day holds one session per painting hour; each one not finished takes a slot', () => {
  const view = freeSlotsView({
    today: TODAY, nowHour: 9, agendaDates: dates(TODAY, '2026-12-10', '2026-12-11'),
    days: [day(TODAY, 1), day('2026-12-10', 3), day('2026-12-11', 0)],
    rows: [row('AWGA', TODAY, 10), row('AWGB', '2026-12-10', 10), row('AWGC', '2026-12-10', 11), row('AWGD', '2026-12-10', 12)],
    postCutoff: cutoff,
  })
  assert.deepEqual(view.days.map(d => [d.date, d.sessions.length, d.free]), [[TODAY, 1, 2], ['2026-12-10', 3, 0], ['2026-12-11', 0, 3]])
  // The number is what the list shows: the free slots summed.
  assert.equal(view.free, 5)
})

test('today only counts what still fits before the painting hours end', () => {
  const view = (nowHour, rows) => freeSlotsView({ today: TODAY, nowHour, agendaDates: dates(TODAY), days: [day(TODAY, rows.length)], rows }).days[0].free
  assert.equal(view(9, []), 3)
  assert.equal(view(11, []), 2)
  // One not started yet takes one of the two hours left.
  assert.equal(view(11, [row('AWGA', TODAY, 12)]), 1)
  assert.equal(view(12.5, []), 0)
  assert.equal(view(20, []), 0)
  // Only what is left of a session being painted counts: 12:00–13:00 at 12:30 leaves 13:00–14:00 free.
  const painting = row('AWGP', TODAY, 12, { productionStatus: 'in_progress' })
  assert.equal(freeSlotsView({ today: TODAY, nowHour: 12.5, agendaDates: dates(TODAY), days: [day(TODAY, 1, { maxPaintings: 4, closeHour: 14 })], rows: [painting] }).days[0].free, 1)
})

test('a closed day has no slot, and a web checkout not paid yet holds one without an ornament', () => {
  const view = freeSlotsView({
    today: TODAY, nowHour: 9, agendaDates: dates('2026-12-10', '2026-12-11'),
    days: [day('2026-12-10', 0, { open: false }), day('2026-12-11', 2)],
    rows: [row('AWGA', '2026-12-11', 10)],
  })
  assert.deepEqual(view.days.map(d => [d.capacity, d.held, d.free, d.closed]), [[0, 0, 0, true], [3, 1, 1, false]])
})

test('only Agenda days from today to the last arrival are listed; the rest of the work is shown apart', () => {
  const view = freeSlotsView({
    today: TODAY, nowHour: 9, agendaDates: dates(TODAY, '2026-12-23', '2026-12-24'),
    days: [day('2026-12-08', 0), day(TODAY, 0), day('2026-12-10', 0), day('2026-12-23', 0), day('2026-12-24', 0)],
    rows: [row('AWGL', '2026-12-08', 10, { late: true }), row('AWGN', null, null, { waitingForCustomer: true }), row('AWGW', TODAY, 10, { waitingForCustomer: true }),
      row('AWGX', '2026-12-10', 10), row('AWGJ', '2026-12-24', 10, { waitingForCustomer: true })],
    postCutoff: cutoff,
  })
  // 10 Dec has no market day, 24 Dec is after the last arrival.
  assert.deepEqual(view.days.map(d => d.date), [TODAY, '2026-12-23'])
  assert.deepEqual(view.unplaced.map(r => r.orderCode), ['AWGN', 'AWGL'])
  // A session on a later day that is not listed is neither late nor without a time: it is shown apart.
  assert.deepEqual(view.outside.map(r => r.orderCode), ['AWGX', 'AWGJ'])
  // Waiting counts every listed tile that waits for the customer, wherever it is.
  assert.equal(view.waiting, 3)
  assert.equal(freeSlotsLastDay(TODAY, cutoff), '2026-12-23')
  assert.equal(freeSlotsLastDay(TODAY, null), '2026-12-23')
  assert.equal(freeSlotsLastDay('2026-12-28', cutoff), '2027-01-11')
})

test('the one divider goes after the last day that still makes the last Post, only between two listed days', () => {
  const days = [day(TODAY, 0), day('2026-12-10', 0), day('2026-12-11', 0)]
  const base = { today: TODAY, nowHour: 9, agendaDates: dates(TODAY, '2026-12-10', '2026-12-11'), days, rows: [] }
  const view = freeSlotsView({ ...base, postCutoff: cutoff })
  assert.equal(view.lastPostDay, '2026-12-10')
  assert.equal(view.lastPostCollection, '2026-12-11')
  assert.equal(freeSlotsView({ ...base, postCutoff: { ...cutoff, lastPaintDate: '2026-12-11' } }).lastPostDay, null)
  // The cutoff day has no market day: the divider follows the last listed day before it.
  assert.equal(freeSlotsView({ ...base, postCutoff: cutoff, agendaDates: dates(TODAY, '2026-12-11') }).lastPostDay, TODAY)
  assert.equal(freeSlotsView({ ...base, postCutoff: { lastPaintDate: null, collectionDate: null, lastArrival: '2026-12-23' } }).lastPostDay, null)
})

test('a session moves only to a day with a free slot that keeps its handoff', () => {
  const view = freeSlotsView({
    today: TODAY, nowHour: 9, agendaDates: dates(TODAY, '2026-12-10', '2026-12-11', '2026-12-12'),
    days: [day(TODAY, 1), day('2026-12-10', 0), day('2026-12-11', 3), day('2026-12-12', 0)], rows: [],
  })
  const pickup = row('AWGP', TODAY, 10, { handoffDate: '2026-12-12' })
  assert.deepEqual(moveTargets(pickup, view.days).map(d => d.date), ['2026-12-10', '2026-12-12'])
  // An old Vienna delivery is painted on an earlier day; a pickup or a parcel may be painted on its own day.
  assert.equal(keepsHandoff(row('AWGV', TODAY, 10, { deliveryKind: 'vienna', handoffDate: '2026-12-12' }), '2026-12-12'), false)
  assert.equal(keepsHandoff(row('AWGS', TODAY, 10, { deliveryKind: 'post', handoffDate: '2026-12-12' }), '2026-12-12'), true)
  assert.equal(keepsHandoff(row('AWGS', TODAY, 10, { deliveryKind: 'post', handoffDate: '2026-12-12' }), '2026-12-13'), false)
  // Being painted today keeps its day; left unfinished on an earlier day it moves like one not started.
  assert.equal(canMoveToAnotherDay(row('AWGI', TODAY, 10, { productionStatus: 'in_progress' }), TODAY), false)
  assert.equal(canMoveToAnotherDay(row('AWGO', '2026-12-08', 10, { productionStatus: 'in_progress' }), TODAY), true)
  assert.equal(canMoveToAnotherDay(row('AWGN', null, null), TODAY), false)
})

test('one slot more: an hour later, else an hour earlier; a closed day opens with one', () => {
  const base = { date: TODAY, today: false, closed: false, capacity: 3, sessions: [], held: 0, free: 3 }
  assert.deepEqual(moreSlotsHours({ ...base, openHour: 10, closeHour: 13 }), { open: true, openHour: 10, closeHour: 14 })
  assert.deepEqual(moreSlotsHours({ ...base, openHour: 21, closeHour: 23.5 }), { open: true, openHour: 20, closeHour: 23.5 })
  assert.equal(moreSlotsHours({ ...base, openHour: 0, closeHour: 23.5 }), null)
  assert.deepEqual(moreSlotsHours({ ...base, closed: true, capacity: 0, openHour: 10, closeHour: 13 }), { open: true, openHour: 10, closeHour: 11 })
  // Today the new hour comes after now, or it would add nothing.
  assert.deepEqual(moreSlotsHours({ ...base, today: true, closed: true, capacity: 0, openHour: 10, closeHour: 17 }, 15.1), { open: true, openHour: 15.25, closeHour: 16.25 })
  assert.deepEqual(moreSlotsHours({ ...base, today: true, openHour: 10, closeHour: 13 }, 15), { open: true, openHour: 10, closeHour: 16 })
  assert.deepEqual(moreSlotsHours({ ...base, today: true, openHour: 10, closeHour: 17 }, 15), { open: true, openHour: 10, closeHour: 18 })
  assert.equal(moreSlotsHours({ ...base, today: true, openHour: 10, closeHour: 23.5 }, 15), null)
})

test('one slot less: an hour off the end, off the start when a session needs the last hour, and a full day moves its last session first', () => {
  const at = (sessions, extra = {}) => ({ date: '2026-12-10', today: false, closed: false, capacity: 3, openHour: 10, closeHour: 13, sessions, held: 0, free: 3 - sessions.length, ...extra })
  assert.deepEqual(fewerSlotsPlan(at([row('AWGA', '2026-12-10', 10)]), TODAY), { close: false, openHour: 10, closeHour: 12, moves: [], blocked: false })
  assert.deepEqual(fewerSlotsPlan(at([row('AWGA', '2026-12-10', 12)]), TODAY), { close: false, openHour: 11, closeHour: 13, moves: [], blocked: false })
  const full = [row('AWGA', '2026-12-10', 10), row('AWGB', '2026-12-10', 11), row('AWGC', '2026-12-10', 12)]
  const plan = fewerSlotsPlan(at(full), TODAY)
  assert.deepEqual(plan.moves.map(r => r.orderCode), ['AWGC'])
  assert.deepEqual([plan.openHour, plan.closeHour, plan.blocked], [10, 12, false])
  // A session being painted is not moved: the latest one that can move goes instead.
  const painting = [row('AWGA', '2026-12-10', 10), row('AWGB', '2026-12-10', 11), row('AWGC', '2026-12-10', 12, { productionStatus: 'in_progress' })]
  assert.deepEqual(fewerSlotsPlan(at(painting), '2026-12-10').moves.map(r => r.orderCode), ['AWGB'])
  // Only a session being painted, or a web checkout, would have to move: nothing changes.
  assert.equal(fewerSlotsPlan(at([row('AWGC', '2026-12-10', 10, { productionStatus: 'in_progress' })], { capacity: 1, closeHour: 11 }), '2026-12-10').blocked, true)
  assert.equal(fewerSlotsPlan(at([], { capacity: 1, closeHour: 11, held: 1, free: 0 }), TODAY).blocked, true)
  // Today the hour always comes off the end (its start is past), and nothing is offered when it would change nothing.
  const todayAt = (sessions, extra = {}) => at(sessions, { date: TODAY, today: true, openHour: 10, closeHour: 17, capacity: 7, ...extra })
  assert.deepEqual(fewerSlotsPlan(todayAt([row('AWGA', TODAY, 16)], { free: 1 }), TODAY), { close: false, openHour: 10, closeHour: 16, moves: [], blocked: false })
  assert.equal(fewerSlotsPlan(todayAt([], { free: 0 }), TODAY), null)
  // The last slot: painting is switched off.
  assert.equal(fewerSlotsPlan(at([], { capacity: 1, closeHour: 11, free: 1 }), TODAY).close, true)
  assert.equal(fewerSlotsPlan(at([], { capacity: 0, closed: true, free: 0 }), TODAY), null)
})
