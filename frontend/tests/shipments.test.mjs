import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const { shipmentTone, statusMoment, checkedLabel } = await server.ssrLoadModule('/src/lib/shipments.ts')

const row = (over = {}) => ({
  orderId: 'o1', code: 'AWG1', customerName: 'Ana', ornaments: 1, city: '4020 Linz', sentOn: '2026-12-17',
  trackingNumber: '1801213003485420122010', trackingUrl: 'https://www.post.at/s/sendungsdetails?snr=1801213003485420122010',
  statusKey: null, status: null, statusPlace: null, statusAt: null, checkedAt: null, deliveredAt: null, attention: false, ...over,
})

test('tone: delivered wins, then attention, then a known state', () => {
  assert.equal(shipmentTone(row()), 'unknown')
  assert.equal(shipmentTone(row({ statusKey: 'inDistribution' })), 'moving')
  assert.equal(shipmentTone(row({ statusKey: 'readyForPickUp', attention: true })), 'attention')
  assert.equal(shipmentTone(row({ trackingNumber: null, attention: true })), 'attention')
  assert.equal(shipmentTone(row({ statusKey: 'delivered', deliveredAt: '2026-12-16T15:17:00Z' })), 'delivered')
})

test('moment shows Vienna time and the place, delivery time first', () => {
  assert.equal(statusMoment(row({ statusAt: '2026-12-18T07:53:00Z', statusPlace: 'PLZ 1210' })), '18 Dec, 08:53 · PLZ 1210')
  assert.equal(statusMoment(row({ statusAt: '2026-12-15T07:00:00Z', deliveredAt: '2026-12-16T15:17:00Z' })), '16 Dec, 16:17')
  assert.equal(statusMoment(row()), null)
})

test('checked label is a clock time today and a date otherwise', () => {
  assert.equal(checkedLabel(null, '2026-12-18'), null)
  assert.equal(checkedLabel('2026-12-18T12:00:00Z', '2026-12-18'), 'Checked 13:00')
  assert.equal(checkedLabel('2026-12-17T17:00:00Z', '2026-12-18'), 'Checked 17 Dec, 18:00')
})
