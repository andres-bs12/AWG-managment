import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const { readAttribution } = await server.ssrLoadModule('/src/lib/attribution.ts')
const { webSourceRows, sourceLabel, attributionLabel } = await server.ssrLoadModule('/src/lib/stats.ts')

test('UTM tags of the arrival link are kept with the first page', () => {
  const a = readAttribution('https://artwithgab.com/buy?utm_source=instagram&utm_medium=paid_social&utm_campaign=preorder-2027&fbclid=xyz', '')
  assert.deepEqual(a, { source: 'instagram', medium: 'paid_social', campaign: 'preorder-2027', landingPath: '/buy' })
})

test('a referring site is kept as its host only', () => {
  assert.deepEqual(readAttribution('https://artwithgab.com/', 'https://www.google.com/search?q=hund+kugel'), { referrerHost: 'google.com', landingPath: '/' })
})

test('our own pages and Stripe are not a source, and a direct visit sends nothing', () => {
  assert.equal(readAttribution('https://artwithgab.com/buy', 'https://artwithgab.com/'), null)
  assert.equal(readAttribution('https://artwithgab.com/buy/thanks', 'https://checkout.stripe.com/c/pay/cs_live'), null)
  assert.equal(readAttribution('https://artwithgab.com/', ''), null)
  assert.equal(readAttribution('not a url', 'https://google.com'), null)
})

test('long or empty tags are trimmed', () => {
  const a = readAttribution(`https://artwithgab.com/?utm_source=${'x'.repeat(150)}&utm_medium=%20%20`, '')
  assert.equal(a.source.length, 100)
  assert.equal(a.medium, undefined)
})

test('statistics group paid web orders by source and campaign, most orders first', () => {
  const web = (attribution, total) => ({ source: 'web', attribution, total })
  const rows = webSourceRows([
    web({ source: 'instagram', campaign: 'preorder-2027' }, 60),
    web({ source: 'instagram', campaign: 'preorder-2027' }, 55),
    web({ referrerHost: 'google.com' }, 50),
    web(null, 45),
    { source: 'stall', total: 30 },
  ])
  assert.deepEqual(rows, [
    { source: 'instagram', campaign: 'preorder-2027', orders: 2, revenue: 115 },
    { source: 'google.com', campaign: null, orders: 1, revenue: 50 },
    { source: 'direct', campaign: null, orders: 1, revenue: 45 },
  ])
  assert.equal(sourceLabel('direct', null), 'Direct')
  assert.equal(sourceLabel('instagram', 'preorder-2027'), 'instagram · preorder-2027')
  assert.equal(attributionLabel({ source: 'instagram', medium: 'paid_social', campaign: 'reel' }), 'instagram · paid_social · reel')
  assert.equal(attributionLabel({ referrerHost: 'google.com', landingPath: '/' }), 'google.com')
})

test('an order link never sends its secret token as the first page', async () => {
  const { landingPath } = await server.ssrLoadModule('/src/lib/attribution.ts')
  assert.equal(readAttribution('https://artwithgab.com/form/AbC123token?staff=1', 'https://mail.google.com/').landingPath, '/form')
  assert.equal(landingPath('/pay/xyz'), '/pay')
  assert.equal(landingPath('/Track/AWG5CFZGE'), '/track')
  assert.equal(landingPath('/buy'), '/buy')
})

test('a referring host longer than a real host name is dropped', () => {
  const host = `${'a'.repeat(63)}.`.repeat(4) + 'com'
  assert.equal(readAttribution('https://artwithgab.com/buy', `https://${host}/`), null)
})
