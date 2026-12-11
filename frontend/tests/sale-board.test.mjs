import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const { applyMove, boardTiles, handoffLine, moveCheck, sameDayPickup, shownDays } = await server.ssrLoadModule('/src/lib/saleBoard.ts')

const TODAY = '2026-12-18' // a Friday
const SAT = '2026-12-19'
const SUN = '2026-12-20'
const TUE = '2026-12-22'
const row = (orderCode, extra = {}) => ({ itemId: `i-${orderCode}`, orderCode, deliveryKind: 'market', handoffDate: null, pickupHour: null, ...extra })
const day = (date, sessions, free, extra = {}) => ({ date, today: date === TODAY, closed: false, capacity: sessions.length + free, openHour: 10, closeHour: 13, sessions, held: 0, free, ...extra })
const kinds = board => board.tiles.map(tile => tile.kind === 'booked' ? tile.row.orderCode : tile.kind === 'ours' ? `ours:${tile.item.id}` : tile.kind)

test('a day shows its booked ornaments, web checkouts and then one tile per free slot', () => {
  const board = boardTiles(day(SAT, [row('AWGA'), row('AWGB')], 2, { held: 1 }), [], new Map())
  assert.deepEqual(kinds(board), ['AWGA', 'AWGB', 'held', 'free', 'free'])
  assert.deepEqual([board.free, board.full], [2, false])
})

test('the tapped slot keeps its place: the ornament sits where it was tapped', () => {
  const drafts = [{ id: 'c1', paintDate: SAT }]
  const board = boardTiles(day(SAT, [row('AWGA')], 3), drafts, new Map([['c1', 2]]))
  assert.deepEqual(kinds(board), ['AWGA', 'free', 'free', 'ours:c1'])
  assert.deepEqual([board.free, board.full], [2, false])
})

test('an ornament whose slot was not tapped here takes the first slot left', () => {
  const drafts = [{ id: 'c1', paintDate: SAT }, { id: 'c2', paintDate: SAT }]
  const board = boardTiles(day(SAT, [], 3), drafts, new Map([['c2', 0]]))
  assert.deepEqual(kinds(board), ['ours:c2', 'ours:c1', 'free'])
})

test('a day is full when this sale takes its last slot, and only then', () => {
  const full = boardTiles(day(SAT, [row('AWGA'), row('AWGB')], 1), [{ id: 'c1', paintDate: SAT }], new Map([['c1', 0]]))
  assert.deepEqual([kinds(full), full.free, full.full], [['AWGA', 'AWGB', 'ours:c1'], 0, true])
  assert.equal(boardTiles(day(SAT, [row('AWGA'), row('AWGB'), row('AWGC')], 0), [], new Map()).full, true)
})

test('ornaments of the sale on other days do not show on this one', () => {
  assert.deepEqual(kinds(boardTiles(day(SAT, [], 1), [{ id: 'c1', paintDate: SUN }, { id: 'c2' }], new Map([['c1', 0]]))), ['free'])
})

test('a refresh that fills the day never hides the ornament of this sale', () => {
  const board = boardTiles(day(SAT, [row('AWGA'), row('AWGB'), row('AWGC')], 0), [{ id: 'c1', paintDate: SAT }], new Map([['c1', 1]]))
  assert.deepEqual([kinds(board), board.full], [['AWGA', 'AWGB', 'AWGC', 'ours:c1'], true])
})

test('two ornaments never share a place, and a place that no longer exists is not kept', () => {
  const drafts = [{ id: 'c1', paintDate: SAT }, { id: 'c2', paintDate: SAT }]
  assert.deepEqual(kinds(boardTiles(day(SAT, [], 2), drafts, new Map([['c1', 1], ['c2', 1]]))), ['ours:c2', 'ours:c1'])
  assert.deepEqual(kinds(boardTiles(day(SAT, [], 2), drafts, new Map([['c1', 5]]))), ['ours:c1', 'ours:c2'])
})

test('the tile says how the ornament leaves', () => {
  assert.equal(handoffLine(row('A', { handoffDate: TODAY, pickupHour: 17 }), TODAY), 'Pickup today 17:00')
  assert.equal(handoffLine(row('A', { handoffDate: SAT, pickupHour: 16.5 }), TODAY), 'Pickup Sat 19 · 16:30')
  assert.equal(handoffLine(row('A', { deliveryKind: 'post', handoffDate: TUE }), TODAY), 'Post Tue 22')
  assert.equal(handoffLine(row('A', { deliveryKind: 'post' }), TODAY), 'Post')
  assert.equal(handoffLine(row('A', { deliveryKind: 'vienna', handoffDate: SAT }), TODAY), 'Vienna Sat 19')
  assert.equal(handoffLine(row('A'), TODAY), 'Pickup not set')
})

const slot = (date, startHour) => ({ date, startHour, endHour: startHour + 1 })

test('moving a Post ornament to a day before its Post day is a plain confirmation', () => {
  const check = moveCheck(row('A', { deliveryKind: 'post', handoffDate: TUE }), SAT, TODAY, { fit: slot(SAT, 14) })
  assert.deepEqual([check.kind, check.careful, check.title], ['confirm', false, 'Move to Sat 19 Dec?'])
  assert.equal(check.text, 'Post Tue 22 stays.')
})

test('moving a pickup to an earlier day than the pickup is a plain confirmation', () => {
  const check = moveCheck(row('A', { handoffDate: SUN, pickupHour: 15 }), SAT, TODAY, { fit: slot(SAT, 14) })
  assert.deepEqual([check.kind, check.careful], ['confirm', false])
  assert.equal(check.text, 'Pickup Sun 20 · 15:00 stays.')
})

test('an ornament picked up today asks before it moves within today', () => {
  const check = moveCheck(row('A', { handoffDate: TODAY, pickupHour: 17 }), TODAY, TODAY, { fit: slot(TODAY, 16) })
  assert.deepEqual([check.kind, check.careful, check.title], ['confirm', true, 'Pickup today 17:00. Move it?'])
  assert.equal(check.text, 'Painted 16:00–17:00: ready in time.')
})

test('picked up on a later day and painted that day: the question names that day', () => {
  const check = moveCheck(row('A', { handoffDate: SUN, pickupHour: 15 }), SUN, TODAY, { fit: slot(SUN, 13) })
  assert.equal(check.title, 'Pickup 15:00 that day. Move it?')
})

test('ready after the agreed hour: it only moves with a later pickup hour, the next whole hour', () => {
  const check = moveCheck(row('A', { handoffDate: TODAY, pickupHour: 17 }), TODAY, TODAY, { fit: null, late: { date: TODAY, startHour: 17.25, endHour: 18.5 } }, { closeHour: 20 })
  assert.deepEqual([check.kind, check.pickupHour, check.title], ['late', 19, 'Pickup today 17:00. Not ready in time.'])
  assert.equal(check.text, 'Painted 17:15–18:30. Tell the customer first.')
  // Ending exactly on the hour, that hour is the pickup.
  assert.equal(moveCheck(row('A', { handoffDate: TODAY, pickupHour: 17 }), TODAY, TODAY, { fit: null, late: slot(TODAY, 17) }, { closeHour: 20 }).pickupHour, 18)
})

test('ready when the stall is closed: no hour is offered', () => {
  const late = { fit: null, late: slot(TODAY, 19) }
  const pickup = row('A', { handoffDate: TODAY, pickupHour: 17 })
  for (const stall of [{ closeHour: 20 }, null, undefined]) {
    const check = moveCheck(pickup, TODAY, TODAY, late, stall)
    assert.equal(check.kind, 'not_possible')
    assert.equal(check.text, 'Painted 19:00–20:00, after closing.')
  }
})

test('after its pickup or Post day it cannot move, and the reason says what to change', () => {
  const pickup = moveCheck(row('A', { handoffDate: TODAY, pickupHour: 17 }), SAT, TODAY, { fit: slot(SAT, 11) })
  assert.deepEqual([pickup.kind, pickup.title], ['not_possible', 'Not possible'])
  assert.equal(pickup.text, 'Pickup today 17:00. Paint it before.')
  const post = moveCheck(row('A', { deliveryKind: 'post', handoffDate: SAT }), SUN, TODAY, { fit: slot(SUN, 11) })
  assert.equal(post.text, 'Post Sat 19. Paint it by then.')
  // The Post day itself is still in time, like the server's move.
  assert.equal(moveCheck(row('A', { deliveryKind: 'post', handoffDate: SAT }), SAT, TODAY, { fit: slot(SAT, 11) }).kind, 'confirm')
  // An old Vienna delivery is painted before its day.
  assert.equal(moveCheck(row('A', { deliveryKind: 'vienna', handoffDate: SAT }), SAT, TODAY, { fit: slot(SAT, 11) }).kind, 'not_possible')
})

test('no place on the day: the server reason is shown as it came', () => {
  const full = moveCheck(row('A', { deliveryKind: 'post', handoffDate: TUE }), SAT, TODAY, { fit: null, problem: 'Daily painting limit reached.' })
  assert.deepEqual([full.kind, full.text], ['not_possible', 'Daily painting limit reached.'])
  assert.equal(moveCheck(row('A', { deliveryKind: 'post', handoffDate: TUE }), SAT, TODAY, { fit: null }).text, 'No free slot on Sat 19 Dec.')
  // A pickup that same day with no place at all, with or without the hour.
  assert.equal(moveCheck(row('A', { handoffDate: SAT, pickupHour: 12 }), SAT, TODAY, { fit: null, late: null, problem: 'Painting is closed on this day.' }).text, 'Painting is closed on this day.')
})

test('only a market pickup with an hour on that very day is a same-day pickup', () => {
  assert.equal(sameDayPickup(row('A', { handoffDate: SAT, pickupHour: 12 }), SAT), true)
  assert.equal(sameDayPickup(row('A', { handoffDate: SAT, pickupHour: 12 }), SUN), false)
  assert.equal(sameDayPickup(row('A', { handoffDate: SAT }), SAT), false)
  assert.equal(sameDayPickup(row('A', { deliveryKind: 'post', handoffDate: SAT }), SAT), false)
})

test('three days first, three more per tap, and a day in use is never hidden', () => {
  const days = ['18', '19', '20', '21', '22', '23', '24'].map(d => ({ date: `2026-12-${d}` }))
  const first = shownDays(days, 3, new Set())
  assert.deepEqual([first.days.map(d => d.date.slice(8)), first.more], [['18', '19', '20'], 3])
  const used = shownDays(days, 3, new Set(['2026-12-23']))
  assert.deepEqual([used.days.map(d => d.date.slice(8)), used.more], [['18', '19', '20', '23'], 3])
  assert.equal(shownDays(days, 6, new Set()).more, 1)
  assert.equal(shownDays(days, 9, new Set()).more, 0)
  assert.deepEqual(shownDays(days.slice(0, 2), 3, new Set()), { days: days.slice(0, 2), more: 0 })
})

const SLOT = { date: SAT, startHour: 17.25, endHour: 18.5 }
const LATE = { kind: 'late', title: '', text: '', slot: SLOT, pickupHour: 19 }
const steps = (fail = {}) => {
  const calls = []
  return {
    calls,
    setPickupHour: async hour => { calls.push(`hour ${hour}`); if (fail.hour?.(hour)) throw new Error('hour refused') },
    move: async slot => { calls.push(`move ${slot.date}`); if (fail.move) throw new Error('day is full') },
    reason: error => error.message,
  }
}

test('a plain move is one step; a late one sets the later pickup hour first', async () => {
  const plain = steps()
  assert.deepEqual(await applyMove({ kind: 'plain', title: '', text: '', slot: SLOT }, 17, plain), { kind: 'moved' })
  assert.deepEqual(plain.calls, [`move ${SAT}`])
  const late = steps()
  assert.deepEqual(await applyMove(LATE, 17, late), { kind: 'moved' })
  assert.deepEqual(late.calls, ['hour 19', `move ${SAT}`])
})

test('when the later hour is refused nothing has changed', async () => {
  const s = steps({ hour: () => true })
  assert.deepEqual(await applyMove(LATE, 17, s), { kind: 'refused', reason: 'hour refused' })
  assert.deepEqual(s.calls, ['hour 19'])
})

test('when the move fails after the hour changed, the agreed hour goes back', async () => {
  const s = steps({ move: true })
  assert.deepEqual(await applyMove(LATE, 17, s), { kind: 'refused', reason: 'day is full' })
  assert.deepEqual(s.calls, ['hour 19', `move ${SAT}`, 'hour 17'])
})

test('only when the agreed hour cannot go back is the move reported half done', async () => {
  const s = steps({ move: true, hour: hour => hour === 17 })
  assert.deepEqual(await applyMove(LATE, 17, s), { kind: 'half_done', pickupHour: 19, reason: 'day is full' })
})
