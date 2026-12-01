import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const { sessionOverdue, overdueByDate, nextFreeStart, quarterUp } = await server.ssrLoadModule('/src/lib/agendaOverdue.ts')

const TODAY = '2026-12-01'
const slot = (overrides = {}, block = {}) => ({
  block: { id: 'b', marketDayId: 'd', orderItemId: 'i', startHour: 10, endHour: 11, status: 'not_started', ...block },
  order: { id: 'o', code: 'AWGTEST', handedOver: false },
  item: { id: 'i', orderId: 'o', delivery: { kind: 'post' } },
  held: false,
  ...overrides,
})
const day = (date, slots) => ({ marketDay: { id: `d-${date}`, date }, slots })

test('a session of a past day that is not painted is late, whatever its hour', () => {
  assert.equal(sessionOverdue(slot(), '2026-11-30', TODAY, 8), true)
  assert.equal(sessionOverdue(slot({}, { status: 'in_progress' }), '2026-11-29', TODAY, 8), true)
})

test('today only a session that was never started and whose time is over is late', () => {
  assert.equal(sessionOverdue(slot(), TODAY, TODAY, 10.5), false, 'still running')
  assert.equal(sessionOverdue(slot(), TODAY, TODAY, 11), true, 'its end has passed')
  assert.equal(sessionOverdue(slot({}, { status: 'in_progress' }), TODAY, TODAY, 12), false, 'being painted')
})

test('a future session is never late', () => {
  assert.equal(sessionOverdue(slot(), '2026-12-02', TODAY, 23), false)
})

test('painted, handed over, cancelled and web-checkout holds are never late', () => {
  assert.equal(sessionOverdue(slot({}, { status: 'finished' }), '2026-11-30', TODAY, 8), false)
  assert.equal(sessionOverdue(slot({ order: { id: 'o', handedOver: true } }), '2026-11-30', TODAY, 8), false)
  assert.equal(sessionOverdue(slot({ item: { id: 'i', handedOver: true, delivery: { kind: 'post' } } }), '2026-11-30', TODAY, 8), false)
  assert.equal(sessionOverdue(slot({ order: { id: 'o', status: 'CANCELLED' } }), '2026-11-30', TODAY, 8), false)
  assert.equal(sessionOverdue(slot({ held: true, item: null, order: null }), '2026-11-30', TODAY, 8), false)
})

test('late sessions are counted per day, oldest first, and clean days are left out', () => {
  const counts = overdueByDate([
    day('2026-12-02', [slot()]),
    day(TODAY, [slot(), slot({}, { startHour: 12, endHour: 13 })]),
    day('2026-11-30', [slot(), slot(), slot({}, { status: 'finished' })]),
    day('2026-11-29', [slot({}, { status: 'finished' })]),
    day('2026-11-28', [slot()]),
  ], TODAY, 11.5)
  assert.deepEqual([...counts], [['2026-11-28', 1], ['2026-11-30', 2], [TODAY, 1]])
})

test('a session moved to today starts at its own hour, or at the next quarter hour once that has passed', () => {
  assert.equal(nextFreeStart(15, 10), 15)
  assert.equal(nextFreeStart(10, 10.5), 10.5)
  assert.equal(nextFreeStart(10, 10 + 8 / 60), 10.25)
  assert.equal(nextFreeStart(10, 10.25), 10.25)
})

test('a session cut to the minute lands on the quarter-hour grid the Agenda saves', () => {
  assert.equal(quarterUp(11 + 7 / 60), 11.25)
  assert.equal(quarterUp(11.25), 11.25)
  assert.equal(nextFreeStart(11 + 7 / 60, 10), 11.25)
})
