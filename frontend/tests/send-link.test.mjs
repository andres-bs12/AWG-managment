import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  addressEntry,
  balanceLabel,
  buildWhatsAppUrl,
  customerLinkKind,
  customerLinkPath,
  customerLinkUrl,
  defaultDeposit,
  firstFreeHourForDay,
  formNeeded,
  freeHoursForDay,
  hasAnyCustomerDetails,
  isSafeCheckoutUrl,
  isValidDeposit,
  itemDetailsLocked,
  missingDetails,
  missingDetailsText,
  onlinePaymentOverdue,
  parseDepositInput,
  presentDetailsSummary,
  safeFreeSlotDays,
} from '../src/lib/sendLink.ts'

const photo = { id: 'p1', name: 'ref.jpg', dataUrl: 'data:image/jpeg;base64,AA' }
const validAddress = { line1: 'Hauptstraße 12', line2: '', postalCode: '1010', city: 'Wien' }

const baseItem = (over = {}) => ({
  kind: 'custom',
  withName: false,
  backName: '',
  photos: [],
  note: '',
  ...over,
})

test('missingDetails and formNeeded treat ticked No e-mail / No phone as given', () => {
  const empty = missingDetails({
    customer: { name: '', email: '', phone: '' },
    items: [baseItem({ withName: true })],
    needsAddress: true,
    address: null,
  })
  assert.deepEqual(empty, ['name', 'email', 'phone', 'photos', 'back', 'address'])
  assert.equal(formNeeded(empty), true)
  assert.equal(customerLinkKind(empty), 'form')

  const onlyEmailMissing = missingDetails({
    customer: { name: 'Anna Huber', email: '', phone: '+43 660 1234567' },
    items: [baseItem({ withName: true, backName: 'LUNA', photos: [photo] })],
    needsAddress: true,
    address: validAddress,
  })
  assert.deepEqual(onlyEmailMissing, ['email'])
  assert.equal(formNeeded(onlyEmailMissing), false)
  assert.equal(customerLinkKind(onlyEmailMissing), 'pay')

  const elderlyNoEmailNoPhone = missingDetails({
    customer: { name: 'Anna Huber', email: '', phone: '', noEmail: true, noPhone: true },
    items: [baseItem({ photos: [photo] })],
    needsAddress: true,
    address: validAddress,
  })
  assert.deepEqual(elderlyNoEmailNoPhone, [])
  assert.equal(formNeeded(elderlyNoEmailNoPhone), false)

  // Stall placeholder "Walk-in" counts as blank name, not a entered customer name.
  const walkIn = {
    customer: { name: 'Walk-in', email: '', phone: '' },
    items: [baseItem()],
    needsAddress: false,
    address: null,
  }
  assert.deepEqual(missingDetails(walkIn), ['name', 'email', 'phone', 'photos'])
  assert.equal(hasAnyCustomerDetails(walkIn), false)
  assert.equal(presentDetailsSummary(walkIn), '')
})

test('missingDetailsText names specific ornaments when only some lack photos', () => {
  const items = [baseItem({ photos: [photo] }), baseItem({ photos: [] })]
  assert.equal(missingDetailsText(['photos', 'address'], items), 'photos for ornament 2, address')
  assert.equal(missingDetailsText(['photos'], [baseItem(), baseItem()]), 'photos')
})

test('presentDetailsSummary and hasAnyCustomerDetails reflect no e-mail / no phone and partial data', () => {
  const emptyInput = {
    customer: { name: '', email: '', phone: '' },
    items: [baseItem()],
    needsAddress: false,
    address: null,
  }
  assert.equal(presentDetailsSummary(emptyInput), '')
  assert.equal(hasAnyCustomerDetails(emptyInput), false)

  const partial = {
    customer: { name: 'Anna Huber', email: '', phone: '', noEmail: true, noPhone: true },
    items: [baseItem({ withName: true, backName: 'luna', photos: [photo] }), baseItem()],
    needsAddress: true,
    address: validAddress,
  }
  assert.equal(
    presentDetailsSummary(partial),
    'Anna Huber\u00a0· no phone\u00a0· no e-mail\u00a0· photos for 1 of 2 ornaments\u00a0· LUNA\u00a0· address',
  )
  assert.equal(hasAnyCustomerDetails(partial), true)
})

test('deposit parsing accepts Austrian comma decimals and enforces 0 < deposit < total', () => {
  assert.equal(parseDepositInput('25,50'), 25.5)
  assert.equal(parseDepositInput(' 12.5 '), 12.5)
  assert.equal(parseDepositInput('abc'), null)
  assert.equal(parseDepositInput('12,345'), null)
  assert.equal(isValidDeposit('0', 50), false)
  assert.equal(isValidDeposit('-5', 50), false)
  assert.equal(isValidDeposit('50', 50), false)
  assert.equal(isValidDeposit('55', 50), false)
  assert.equal(isValidDeposit('25,00', 50), true)
  assert.equal(defaultDeposit(45), '22.50')
  assert.equal(balanceLabel(true), 'Balance before shipping')
  assert.equal(balanceLabel(false), 'Balance at pickup')
})

test('WhatsApp URL formats digits cleanly and uses warm DE/EN copy without names', () => {
  const link = customerLinkUrl('https://artwithgab.com/', 'tok-123', 'form')
  assert.equal(link, 'https://artwithgab.com/form/tok-123')
  assert.equal(customerLinkPath('tok-123', 'pay'), '/pay/tok-123')

  const formAndPayFull = buildWhatsAppUrl({ phone: '+43 660 123-4567', linkUrl: link, purpose: 'form_and_pay', mode: 'full' })
  assert.ok(formAndPayFull.startsWith('https://wa.me/436601234567?text='))
  const decodedFull = decodeURIComponent(formAndPayFull.split('?text=')[1])
  assert.equal(decodedFull, `Hallo! Danke für deine Bestellung! Über diesen Link kannst du deine Angaben schicken und bezahlen: ${link}`)

  const formAndPayDeposit = buildWhatsAppUrl({ phone: '+43 660 123-4567', linkUrl: link, purpose: 'form_and_pay', mode: 'deposit' })
  assert.equal(
    decodeURIComponent(formAndPayDeposit.split('?text=')[1]),
    `Hallo! Danke für deine Bestellung! Über diesen Link kannst du deine Angaben schicken und die Anzahlung machen: ${link}`,
  )

  const payFull = buildWhatsAppUrl({ phone: '', linkUrl: 'https://artwithgab.com/pay/tok-123', purpose: 'pay', mode: 'full' })
  assert.ok(payFull.startsWith('https://wa.me/?text='))
  assert.equal(
    decodeURIComponent(payFull.split('?text=')[1]),
    'Hallo! Danke für deine Bestellung! Über diesen Link kannst du bezahlen: https://artwithgab.com/pay/tok-123',
  )

  const payDeposit = buildWhatsAppUrl({ phone: '', linkUrl: 'https://artwithgab.com/pay/tok-123', purpose: 'pay', mode: 'deposit' })
  assert.equal(
    decodeURIComponent(payDeposit.split('?text=')[1]),
    'Hallo! Danke für deine Bestellung! Über diesen Link kannst du die Anzahlung machen: https://artwithgab.com/pay/tok-123',
  )

  const formMissingPhotos = buildWhatsAppUrl({ phone: '0043 660 111222', linkUrl: link, purpose: 'form', hasPhotos: false })
  assert.ok(formMissingPhotos.startsWith('https://wa.me/43660111222?text='))
  assert.equal(
    decodeURIComponent(formMissingPhotos.split('?text=')[1]),
    `Hallo! Danke für deine Bestellung! Über diesen Link kannst du noch deine Fotos und Angaben schicken: ${link}`,
  )

  const formHasPhotosEn = buildWhatsAppUrl({ phone: '', linkUrl: link, purpose: 'form', hasPhotos: true, locale: 'en' })
  assert.equal(
    decodeURIComponent(formHasPhotosEn.split('?text=')[1]),
    `Hi! Thank you for your order! Use this link to send the missing details: ${link}`,
  )
})

test('isSafeCheckoutUrl allows only checkout.stripe.com over HTTPS or same origin', () => {
  assert.equal(isSafeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_123', 'https://artwithgab.com'), true)
  assert.equal(isSafeCheckoutUrl('/track/AWG1234?payment=done', 'https://artwithgab.com'), true)
  assert.equal(isSafeCheckoutUrl('https://artwithgab.com/track/AWG1234', 'https://artwithgab.com'), true)
  assert.equal(isSafeCheckoutUrl('http://checkout.stripe.com/c/pay/cs_test_123', 'https://artwithgab.com'), false)
  assert.equal(isSafeCheckoutUrl('https://checkout.stripe.com.evil.example/pay', 'https://artwithgab.com'), false)
  assert.equal(isSafeCheckoutUrl('javascript:alert(1)', 'https://artwithgab.com'), false)
  assert.equal(isSafeCheckoutUrl('//evil.example/pay', 'https://artwithgab.com'), false)
})

test('safeFreeSlotDays keeps open days within market season or Post paint cutoff without pickup cap', () => {
  const day = (date, closed = false) => ({
    date,
    today: date === '2026-12-10',
    closed,
    capacity: closed ? 0 : 3,
    openHour: 10,
    closeHour: 13,
    sessions: [],
    held: 0,
    free: closed ? 0 : 3,
  })
  const all = [day('2026-12-09'), day('2026-12-10'), day('2026-12-11'), day('2026-12-12', true), day('2026-12-13'), day('2026-12-15')]

  // Market pickup no longer caps free slot days by the current pickup day (painting drives pickup).
  assert.deepEqual(
    safeFreeSlotDays(all, { today: '2026-12-10', deliveryKind: 'market', lastMarketDate: '2026-12-15' }).map(d => d.date),
    ['2026-12-10', '2026-12-11', '2026-12-13', '2026-12-15'],
  )
  assert.deepEqual(
    safeFreeSlotDays(all, { today: '2026-12-10', deliveryKind: 'market', lastMarketDate: '2026-12-13' }).map(d => d.date),
    ['2026-12-10', '2026-12-11', '2026-12-13'],
  )
  assert.deepEqual(
    safeFreeSlotDays(all, { today: '2026-12-10', deliveryKind: 'post', lastPostPaintDate: '2026-12-13' }).map(d => d.date),
    ['2026-12-10', '2026-12-11', '2026-12-13'],
  )
  assert.deepEqual(
    safeFreeSlotDays(all, { today: '2026-12-10', deliveryKind: 'post', lastPostPaintDate: '2026-12-11' }).map(d => d.date),
    ['2026-12-10', '2026-12-11'],
  )
})

test('freeHoursForDay and firstFreeHourForDay return each free tile start hour and earliest gap', () => {
  const busy = [{ startHour: 10, endHour: 11 }, { startHour: 12, endHour: 13 }]
  assert.deepEqual(freeHoursForDay({ today: false, openHour: 10, closeHour: 15 }, 1, busy), [11, 13, 14])
  assert.deepEqual(freeHoursForDay({ today: false, openHour: 10, closeHour: 15 }, 1.25, busy), [13])
  assert.equal(firstFreeHourForDay({ today: false, openHour: 10, closeHour: 14 }, 1, busy), 11)
  assert.equal(firstFreeHourForDay({ today: false, openHour: 10, closeHour: 14 }, 1.25, busy), null)
  assert.equal(firstFreeHourForDay({ today: false, openHour: 10, closeHour: 15 }, 1.25, busy), 13)
  assert.equal(firstFreeHourForDay({ today: false, openHour: 10, closeHour: 15 }, 1.25, busy, { beforeHour: 14 }), null)
  assert.equal(firstFreeHourForDay({ today: true, openHour: 10, closeHour: 15 }, 1, busy, { nowHour: 11.1 }), 13)
})

test('Send link components never hard-code euro amounts', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url))
  const files = [
    'lib/sendLink.ts',
    'components/staff/CustomerDetailsCard.tsx',
    'components/staff/OnlinePaymentCard.tsx',
    'components/staff/OnlinePaymentDialog.tsx',
    'components/staff/NewSaleFreeSlots.tsx',
    'pages/staff/StaffCustomerDetailsPage.tsx',
    'pages/public/PayPage.tsx',
  ]
  const euroPattern = /(?:€\s*\d|\d[\d.,]*\s*€)/g
  const violations = []
  for (const rel of files) {
    const full = `${root}${rel}`
    if (!existsSync(full)) continue
    const source = readFileSync(full, 'utf8')
    // Strip comments before checking code & copy literals.
    const clean = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const matches = clean.match(euroPattern)
    if (matches) violations.push(`${rel}: ${matches.join(', ')}`)
  }
  assert.deepEqual(violations, [])
})

test('onlinePaymentOverdue: only a request 48 hours old or more is "No online payment · 2 days"', () => {
  const now = Date.parse('2026-12-11T12:00:00Z')
  assert.equal(onlinePaymentOverdue(null, now), false)
  assert.equal(onlinePaymentOverdue(undefined, now), false)
  assert.equal(onlinePaymentOverdue('2026-12-11T11:00:00Z', now), false)
  assert.equal(onlinePaymentOverdue('2026-12-09T12:00:01Z', now), false)
  assert.equal(onlinePaymentOverdue('2026-12-09T12:00:00Z', now), true)
  // Server timestamps without a zone are UTC.
  assert.equal(onlinePaymentOverdue('2026-12-09T11:00:00', now), true)
  assert.equal(onlinePaymentOverdue('2026-12-10T11:00:00', now), false)
  assert.equal(onlinePaymentOverdue('not a date', now), false)
})

test('itemDetailsLocked locks per ornament like the server: started or handed over, never a ready-made one waiting', () => {
  assert.equal(itemDetailsLocked({ kind: 'custom', productionStatus: 'not_started', handedOver: false }), false)
  assert.equal(itemDetailsLocked({ kind: 'custom', productionStatus: 'in_progress', handedOver: false }), true)
  assert.equal(itemDetailsLocked({ kind: 'custom', productionStatus: 'finished', handedOver: false }), true)
  assert.equal(itemDetailsLocked({ kind: 'finished', productionStatus: 'finished', handedOver: false }), false)
  assert.equal(itemDetailsLocked({ kind: 'finished', productionStatus: 'finished', handedOver: true }), true)
  assert.equal(itemDetailsLocked({ kind: 'custom', productionStatus: 'not_started', handedOver: undefined }), false)
})

test('addressEntry tells a half-typed address (not sent) from an empty or complete one', () => {
  assert.equal(addressEntry(null), 'empty')
  assert.equal(addressEntry({ line1: ' ', line2: '', postalCode: '', city: '' }), 'empty')
  assert.equal(addressEntry({ line1: 'Hauptstraße 12', line2: '', postalCode: '', city: '' }), 'partial')
  assert.equal(addressEntry({ line1: 'Hauptstraße 12', line2: '', postalCode: '101', city: 'Wien' }), 'partial')
  assert.equal(addressEntry({ line1: '', line2: 'Tür 5', postalCode: '', city: '' }), 'partial')
  assert.equal(addressEntry(validAddress), 'complete')
})
