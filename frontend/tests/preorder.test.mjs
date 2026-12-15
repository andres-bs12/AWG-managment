import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPreorderMonth, preorderOf, preorderYear } from '../src/lib/preorder.ts'

const season = { enabled: true, seasonEnd: '2026-12-24' }

test('while the season is on sale there is no pre-order', () => {
  assert.equal(preorderOf({ ...season }), null)
  assert.equal(preorderOf({ ...season, preorderFrom: null, preorderShipsFrom: null }), null)
})

test('a closed shop does not announce pre-orders', () => {
  assert.equal(preorderOf({ ...season, enabled: false, preorderFrom: '2027-03-01', preorderShipsFrom: '2027-03-02' }), null)
})

test('pre-order names the sold-out season and the day the first parcel leaves', () => {
  assert.deepEqual(preorderOf({ ...season, preorderFrom: '2027-03-01', preorderShipsFrom: '2027-03-02' }), { season: '2026', shipsFrom: '2027-03-02' })
})

test('a ship day that is not a date is left out', () => {
  assert.deepEqual(preorderOf({ ...season, preorderFrom: '2027-03-01', preorderShipsFrom: 'soon' }), { season: '2026', shipsFrom: null })
})

test('customers read the month a pre-order ships, never a day', () => {
  assert.equal(formatPreorderMonth('2027-03-02', 'en'), 'March 2027')
  assert.equal(formatPreorderMonth('2027-03-02', 'de'), 'März 2027')
  assert.equal(formatPreorderMonth('2027-03-31', 'en'), 'March 2027')
})

test('the button names the year the pre-orders ship', () => {
  assert.equal(preorderYear({ season: '2026', shipsFrom: '2027-03-02' }), '2027')
  assert.equal(preorderYear({ season: '2026', shipsFrom: null }), '2027')
})

test('pre-orders that still ship in the sold-out year get no year', () => {
  assert.equal(preorderYear({ season: '2026', shipsFrom: '2026-12-29' }), null)
})
