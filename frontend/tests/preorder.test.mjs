import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPreorderDate, preorderOf, preorderYear } from '../src/lib/preorder.ts'

const season = { enabled: true, seasonEnd: '2026-12-24' }

test('the normal season has no pre-order', () => {
  assert.equal(preorderOf({ ...season }), null)
  assert.equal(preorderOf({ ...season, preorderFrom: null, preorderDeliveryFrom: null }), null)
})

test('a closed shop does not announce pre-orders', () => {
  assert.equal(preorderOf({ ...season, enabled: false, preorderFrom: '2027-01-18', preorderDeliveryFrom: '2027-01-21' }), null)
})

test('pre-order names the sold-out season and the first delivery day', () => {
  const preorder = preorderOf({ ...season, preorderFrom: '2027-01-18', preorderDeliveryFrom: '2027-01-21' })
  assert.deepEqual(preorder, { season: '2026', deliveryFrom: '2027-01-21' })
  assert.equal(preorderYear(preorder), '2027')
})

test('without a delivery day the pre-order is for the year after the season', () => {
  const preorder = preorderOf({ ...season, preorderFrom: '2027-01-18', preorderDeliveryFrom: null })
  assert.deepEqual(preorder, { season: '2026', deliveryFrom: null })
  assert.equal(preorderYear(preorder), '2027')
})

test('parcels that still arrive in the sold-out year get no year on the button', () => {
  assert.equal(preorderYear({ season: '2026', deliveryFrom: '2026-12-31' }), null)
})

test('the delivery day is written with its year', () => {
  assert.equal(formatPreorderDate('2027-01-21', 'en'), '21 Jan 2027')
  assert.match(formatPreorderDate('2027-01-21', 'de'), /^21\. J[aä]n\.? 2027$/)
})
