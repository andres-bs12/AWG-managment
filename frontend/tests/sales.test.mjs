import test from 'node:test'
import assert from 'node:assert/strict'
import { filterSales, saleDue, salePaymentLabel, viennaDate } from '../src/lib/sales.ts'

const sale = (id, changes = {}) => ({ id, code: `AWG${id}`, customerName: 'Alex Example', phone: '+43 (660) 12-34/567', createdAt: '2026-11-24T10:00:00Z', paymentState: 'unpaid', checkoutStatus: null, total: 49.99, items: 1, nextHandoffDate: null, handedOver: false, ...changes })

test('sales filters apply before paging and produce newest-first stable pages', () => {
  const rows = Array.from({ length: 45 }, (_, i) => sale(String(i).padStart(2, '0'), { source: i % 2 ? 'web' : 'stall' }))
  const first = filterSales(rows, { source: 'stall' })
  const second = filterSales(rows, { source: 'stall', page: 1 })
  assert.equal(first.totalElements, 23)
  assert.equal(first.totalPages, 2)
  assert.equal(first.orders.length, 20)
  assert.equal(second.orders.length, 3)
  assert.equal(first.orders[0].id, '44')
  assert.ok(second.orders.every(row => !first.orders.some(firstRow => firstRow.id === row.id)))
})

test('payment filters keep checkout pending and review separate from unpaid', () => {
  const rows = [sale('unpaid'), sale('deposit', { paymentState: 'deposit' }), sale('paid', { paymentState: 'paid' }), sale('pending', { checkoutStatus: 'pending' }), sale('review', { checkoutStatus: 'review' })]
  for (const state of ['unpaid', 'deposit', 'paid', 'pending', 'review']) assert.deepEqual(filterSales(rows, { state }).orders.map(row => row.id), [state])
  assert.equal(salePaymentLabel(rows[3]), 'Checkout pending')
  assert.equal(salePaymentLabel(rows[4]), 'Payment review')
})

test('sales query matches code, case-insensitive names and normalized phone digits', () => {
  const rows = [sale('ABC123')]
  for (const query of ['awgabc', 'aLeX eX', '6601234', '(660) 12']) assert.equal(filterSales(rows, { query }).totalElements, 1)
  for (const query of ['66', 'A', '%_', 'Unknown']) assert.equal(filterSales(rows, { query }).totalElements, 0)
})

test('Vienna dates are inclusive through local midnight and DST, with legacy stall source', () => {
  assert.equal(viennaDate('2026-11-23T23:00:00Z'), '2026-11-24')
  assert.equal(viennaDate('2026-06-23T22:00:00Z'), '2026-06-24')
  const rows = [sale('before', { createdAt: '2026-11-23T22:59:59Z' }), sale('first', { createdAt: '2026-11-23T23:00:00Z' }), sale('last', { createdAt: '2026-11-24T22:59:59Z' }), sale('after', { createdAt: '2026-11-24T23:00:00Z' })]
  assert.deepEqual(filterSales(rows, { from: '2026-11-24', to: '2026-11-24', source: 'stall' }).orders.map(row => row.id), ['last', 'first'])
})

test('market filter and card/cash totals cover every page, without cancelled or unconfirmed web sales', () => {
  const rows = [
    sale('a', { soldAtMarketId: 'baden', paymentMethod: 'card', amountPaid: 35 }),
    sale('b', { soldAtMarketId: 'baden', paymentMethod: 'cash', amountPaid: 45.5 }),
    sale('c', { soldAtMarketId: 'baden', paymentMethod: 'cash', amountPaid: 50, status: 'CANCELLED' }),
    sale('d', { soldAtMarketId: 'francis', paymentMethod: 'cash', amountPaid: 50 }),
    sale('e', { source: 'web', paymentMethod: 'card', amountPaid: 0.5, checkoutStatus: 'pending' }),
    sale('f', { source: 'web', paymentMethod: 'card', amountPaid: 0.1 }),
    sale('g', { soldAtMarketId: 'baden', paymentMethod: null, amountPaid: 0.2 }),
  ]
  const baden = filterSales(rows, { market: 'baden', size: 1 })
  assert.equal(baden.orders.length, 1)
  // The cancelled sale is neither listed nor counted.
  assert.equal(baden.totalElements, 3)
  assert.deepEqual(baden.received, { card: 35, cash: 45.5, other: 0.2, due: 49.99 * 3 - 80.7, total: 149.97, count: 3 })
  assert.equal('soldAtMarketId' in baden.orders[0], false)
  assert.equal(filterSales(rows, {}).received.cash, 95.5)
  assert.equal(filterSales(rows, {}).received.card, 35.1)
})

// Owner, 2026-12-11: a cancelled order is not due and does not appear under Unpaid.
test('a cancelled order is listed only under Cancelled, never under a payment state', () => {
  const rows = [
    sale('active'),
    sale('gone-unpaid', { status: 'CANCELLED' }),
    sale('gone-deposit', { status: 'CANCELLED', paymentState: 'deposit', amountPaid: 20, paymentMethod: 'cash' }),
    sale('gone-paid', { status: 'CANCELLED', paymentState: 'paid', amountPaid: 49.99, paymentMethod: 'card' }),
    sale('gone-pending', { status: 'CANCELLED', source: 'web', checkoutStatus: 'pending' }),
    sale('gone-review', { status: 'CANCELLED', source: 'web', checkoutStatus: 'review' }),
  ]
  assert.deepEqual(filterSales(rows, {}).orders.map(row => row.id), ['active'])
  assert.deepEqual(filterSales(rows, { state: 'unpaid' }).orders.map(row => row.id), ['active'])
  assert.deepEqual(filterSales(rows, { state: 'due' }).orders.map(row => row.id), ['active'])
  for (const state of ['deposit', 'paid', 'pending', 'review']) assert.equal(filterSales(rows, { state }).totalElements, 0, state)
  const cancelled = filterSales(rows, { state: 'cancelled' })
  assert.equal(cancelled.totalElements, 5)
  assert.deepEqual(cancelled.received, { card: 0, cash: 0, other: 0, due: 0, total: 0, count: 0 })
  assert.equal(filterSales(rows, { state: 'cancelled', source: 'web' }).totalElements, 2)
  assert.deepEqual(filterSales(rows, {}).received, { card: 0, cash: 0, other: 0, due: 49.99, total: 49.99, count: 1 })
})

test('a cancelled row never reads as money due', () => {
  const eur = amount => `€${amount.toFixed(2)}`
  assert.equal(salePaymentLabel({ status: 'CANCELLED', paymentState: 'unpaid', checkoutStatus: null, total: 50, amountPaid: 0 }, eur), 'Cancelled')
  assert.equal(salePaymentLabel({ status: 'CANCELLED', paymentState: 'deposit', checkoutStatus: null, total: 50, amountPaid: 20 }, eur), 'Cancelled · €20.00 paid')
  assert.equal(salePaymentLabel({ status: 'CANCELLED', paymentState: 'unpaid', checkoutStatus: 'pending', total: 50, amountPaid: 0 }, eur), 'Cancelled')
  assert.equal(salePaymentLabel({ status: 'CANCELLED', paymentState: 'paid', checkoutStatus: null }), 'Cancelled')
  assert.equal(salePaymentLabel({ status: 'ACTIVE', paymentState: 'deposit', checkoutStatus: null, total: 50, amountPaid: 20 }, eur), 'Deposit · €30.00 due')
  assert.equal(saleDue({ status: 'CANCELLED', paymentState: 'deposit', checkoutStatus: null, total: 50, amountPaid: 20 }), 0)
  assert.equal(saleDue({ status: 'ACTIVE', paymentState: 'unpaid', checkoutStatus: 'pending', total: 50, amountPaid: 0 }), 0)
  assert.equal(saleDue({ status: 'ACTIVE', paymentState: 'deposit', checkoutStatus: null, total: 50, amountPaid: 20 }), 30)
  assert.equal(saleDue({ status: 'ACTIVE', paymentState: 'unpaid', checkoutStatus: 'confirmed', total: 49.99 }), 49.99)
  // A row that reads "Paid" is never marked as due, whatever amount an old record kept.
  assert.equal(saleDue({ paymentState: 'paid', checkoutStatus: null, total: 50, amountPaid: 50 }), 0)
  assert.equal(saleDue({ paymentState: 'paid', checkoutStatus: null, total: 50, amountPaid: 0 }), 0)
  assert.equal(saleDue({ paymentState: 'deposit', checkoutStatus: null, total: 50, amountPaid: 60 }), 0)
})

test('Due lists unpaid sales and deposits; total and count leave unconfirmed checkouts out', () => {
  const rows = [
    sale('unpaid'), sale('deposit', { paymentState: 'deposit', amountPaid: 20, paymentMethod: 'cash' }),
    sale('paid', { paymentState: 'paid', amountPaid: 49.99, paymentMethod: 'card' }),
    sale('pending', { source: 'web', checkoutStatus: 'pending' }), sale('review', { source: 'web', checkoutStatus: 'review' }),
  ]
  assert.deepEqual(filterSales(rows, { state: 'due' }).orders.map(row => row.id).sort(), ['deposit', 'unpaid'])
  assert.deepEqual(filterSales(rows, { state: 'due' }).received, { card: 0, cash: 20, other: 0, due: 79.98, total: 99.98, count: 2 })
  const all = filterSales(rows, {})
  assert.equal(all.totalElements, 5)
  assert.deepEqual(all.received, { card: 49.99, cash: 20, other: 0, due: 79.98, total: 149.97, count: 3 })
  // What came in plus what is due is the total.
  assert.equal(Math.round((all.received.card + all.received.cash + all.received.other + all.received.due) * 100), Math.round(all.received.total * 100))
})

test('pre-orders are listed apart, by what is still to send', () => {
  const rows = [sale('stall'), sale('web', { source: 'web' }), sale('pre', { source: 'web', preorder: true }), sale('present', { source: 'web', preorder: true, handedOver: true })]
  assert.deepEqual(filterSales(rows, { preorder: true }).orders.map(row => row.id).sort(), ['pre', 'present'])
  assert.deepEqual(filterSales(rows, { preorder: false }).orders.map(row => row.id).sort(), ['stall', 'web'])
  assert.deepEqual(filterSales(rows, { preorder: true, handover: 'open' }).orders.map(row => row.id), ['pre'])
  assert.deepEqual(filterSales(rows, { preorder: true, handover: 'sent' }).orders.map(row => row.id), ['present'])
  assert.equal(filterSales(rows, {}).totalElements, 4)
  assert.equal(filterSales(rows, { preorder: true }).received.count, 2)
})
