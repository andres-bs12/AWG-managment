import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

// An API on another origin: parcel thumbnails come back as /api/photos/... and must get that origin, like every
// other staff photo.
const server = await createServer({
  configFile: false,
  define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('https://api.example.test/') },
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const values = new Map([['awg-staff-token', 'test-token']])
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key),
} })
globalThis.window ??= { dispatchEvent: () => true }

let reply = null
globalThis.fetch = async () => new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } })

const { httpApi } = await server.ssrLoadModule('/src/api/http/services.ts')
const photo = '/api/photos/11111111-2222-3333-4444-555555555555'
const origin = 'https://api.example.test'

test('Deliveries parcel thumbnails get the API origin', async () => {
  reply = {
    today: '2026-12-19', lateToShip: 0, checkedAt: null, postDown: false,
    toShipRows: [{ orderId: 'a', photoUrl: photo }, { orderId: 'b', photoUrl: null }],
    sent: [{ orderId: 'c', photoUrl: photo }],
    delivered: [{ orderId: 'd', photoUrl: photo }],
  }
  const list = await httpApi.shipments.list()
  assert.deepEqual(list.toShipRows.map(row => row.photoUrl), [origin + photo, null])
  assert.equal(list.sent[0].photoUrl, origin + photo)
  assert.equal(list.delivered[0].photoUrl, origin + photo)
})

test('the order page parcel thumbnail gets the API origin', async () => {
  reply = { items: [], parcel: { stage: 'inProgress', toShip: { orderId: 'a', photoUrl: photo }, shipped: { orderId: 'a', photoUrl: photo } } }
  const bundle = await httpApi.orders.getOrderBundle('a')
  assert.equal(bundle.parcel.toShip.photoUrl, origin + photo)
  assert.equal(bundle.parcel.shipped.photoUrl, origin + photo)
  reply = { items: [], parcel: null }
  assert.equal((await httpApi.orders.getOrderBundle('a')).parcel, null)
})
