import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
})
after(() => server.close())

const {
  derivePickupFromReady,
  earliestPickupHourAfterPaint,
  isMarketDayValidForItems,
  isPickupInPast,
  isSlotInPast,
  latestLockedPaintDate,
  lockedPaintMinHourOnDate,
  paintDatesForPickup,
  paintFitsHandoff,
  paintingAwayToday,
  possiblePickupDaysForReady,
  possiblePickupHoursForReady,
  readyMomentForItems,
  reconcileDraftWithClockAndAgenda,
  syncSharedDelivery,
  validMarketPickupHours,
} = await server.ssrLoadModule('/src/lib/newSaleRules.ts')
const { applySlot, buildDraftFromParams, makeCustom, makeCustomFromSlot, makeFinished, SALE_DRAFT_KEY, saleKeyFor, toCreateItems } = await server.ssrLoadModule('/src/pages/staff/saleDraft.ts')
const { viennaClock } = await server.ssrLoadModule('/src/lib/viennaClock.ts')

const rathaus = { id: 'mkt-rathaus', name: 'Rathausplatz', kind: 'market', totalCost: 2400, startDate: '2026-11-25', finishDate: '2026-12-06', stall: 12 }
const spittelberg = { id: 'mkt-spittelberg', name: 'Spittelberg', kind: 'market', totalCost: 900, startDate: '2026-11-25', finishDate: '2026-11-29', stall: 4 }
const casa = { id: 'mkt-casa', name: 'Casa', kind: 'home', totalCost: 0, startDate: null, finishDate: null, stall: null }
const markets = [rathaus, spittelberg, casa]

const satRathaus = { id: 'md-sat-r', marketId: 'mkt-rathaus', date: '2026-11-28', openHour: 12, closeHour: 19, isToday: true }
const satSpit = { id: 'md-sat-s', marketId: 'mkt-spittelberg', date: '2026-11-28', openHour: 13, closeHour: 20, isToday: true }
const sunRathaus = { id: 'md-sun-r', marketId: 'mkt-rathaus', date: '2026-11-29', openHour: 12, closeHour: 19, isToday: false }
const sunSpit = { id: 'md-sun-s', marketId: 'mkt-spittelberg', date: '2026-11-29', openHour: 13, closeHour: 20, isToday: false }
const monCasa = { id: 'md-mon', marketId: 'mkt-casa', date: '2026-11-30', openHour: 10, closeHour: 13, isToday: false }
const wedCasa = { id: 'md-wed', marketId: 'mkt-casa', date: '2026-12-02', openHour: 10, closeHour: 12, isToday: false }
const friRathaus = { id: 'md-fri-r', marketId: 'mkt-rathaus', date: '2026-12-04', openHour: 12, closeHour: 19, isToday: false }
const days = [satRathaus, satSpit, sunRathaus, sunSpit, monCasa, wedCasa, friRathaus]

const agendaDays = days.map(day => ({
  marketDay: day,
  market: markets.find(m => m.id === (day.date === '2026-11-28' || day.date === '2026-11-29' ? 'mkt-rathaus' : day.marketId)),
  slots: [],
  deliveries: [],
}))

const ctx = {
  currentDate: '2026-11-28',
  nowHour: 13.5,
  firstPaintDate: '2026-11-28',
  days,
  markets,
  agendaDays,
  activeMarket: rathaus,
  seasonEnd: '2026-12-24',
}

test('Rule 1: calendar hold Sunday 15:00 allows pickup at paint end, skips earlier days, and picks painting market', () => {
  // No handling gap: pickup may be at the hour painting ends; pickup hours stay whole hours.
  assert.equal(earliestPickupHourAfterPaint(17), 17)
  assert.equal(earliestPickupHourAfterPaint(16.75), 17)
  assert.equal(earliestPickupHourAfterPaint(16), 16)
  assert.equal(earliestPickupHourAfterPaint(15.75), 16)

  const item = makeCustomFromSlot('2026-11-29', 15, 16)
  assert.equal(item.delivery.pickupDate, '2026-11-29')
  assert.equal(item.delivery.pickupHour, 16)

  assert.equal(isMarketDayValidForItems(satRathaus, [item], '2026-11-28', 13.5, '2026-11-28', agendaDays), false)
  // Sunday is a later day: painted at Rathausplatz and carried to Spittelberg before it opens.
  assert.equal(isMarketDayValidForItems(sunSpit, [item], '2026-11-28', 13.5, '2026-11-28', agendaDays), true)
  assert.equal(isMarketDayValidForItems(sunRathaus, [item], '2026-11-28', 13.5, '2026-11-28', agendaDays), true)
  assert.deepEqual(validMarketPickupHours(sunRathaus, [item], '2026-11-28', 13.5), [16, 17, 18])

  // Even if active stall is Spittelberg, reconciling a Sunday 15:00 slot chooses Rathausplatz (where Gaby paints).
  const res = reconcileDraftWithClockAndAgenda(
    { items: [item], differentPickups: false, phase: 'delivery' },
    { ...ctx, activeMarket: spittelberg },
  )
  assert.equal(res.draft.items[0].delivery.marketId, 'mkt-rathaus')
  assert.equal(res.draft.items[0].delivery.marketDayId, 'md-sun-r')
  assert.equal(res.draft.items[0].delivery.pickupHour, 16)

  // A late Sunday slot (18:00-19:00) ends when Rathausplatz closes; Spittelberg is still open at 19:00, so pickup moves there.
  const late = makeCustomFromSlot('2026-11-29', 18, 19)
  assert.equal(isMarketDayValidForItems(sunRathaus, [late], '2026-11-28', 13.5, '2026-11-28', agendaDays), false)
  assert.equal(isMarketDayValidForItems(sunSpit, [late], '2026-11-28', 13.5, '2026-11-28', agendaDays), true)
  const lateRes = reconcileDraftWithClockAndAgenda({ items: [late], differentPickups: false, phase: 'delivery' }, ctx)
  assert.equal(lateRes.draft.items[0].delivery.marketDayId, 'md-sun-s')
  assert.equal(lateRes.draft.items[0].delivery.pickupHour, 19)

  // 19:00-20:00 ends when both stalls have closed, so pickup advances to Fri 4 Dec.
  const later = makeCustomFromSlot('2026-11-29', 19, 20)
  const laterRes = reconcileDraftWithClockAndAgenda({ items: [later], differentPickups: false, phase: 'delivery' }, ctx)
  assert.equal(laterRes.draft.items[0].delivery.pickupDate, '2026-12-04')
  assert.equal(laterRes.draft.items[0].delivery.pickupHour, null)
})

test('Gaby paints at another stall: only a same-day paint and pickup today is refused there', () => {
  // Today (Saturday) Gaby paints at Rathausplatz.
  assert.equal(paintingAwayToday(agendaDays, '2026-11-28', 'mkt-spittelberg', '2026-11-28')?.id, 'mkt-rathaus')
  assert.equal(paintingAwayToday(agendaDays, '2026-11-28', 'mkt-rathaus', '2026-11-28'), undefined)
  assert.equal(paintingAwayToday(agendaDays, '2026-11-29', 'mkt-spittelberg', '2026-11-28'), undefined)

  // A pickup today at Spittelberg cannot be painted today; tomorrow's pickup there can be painted tomorrow.
  assert.deepEqual(paintDatesForPickup('2026-11-28', 'mkt-spittelberg', '2026-11-28', agendaDays, '2026-11-28'), [])
  assert.deepEqual(paintDatesForPickup('2026-11-28', 'mkt-rathaus', '2026-11-28', agendaDays, '2026-11-28'), ['2026-11-28'])
  assert.deepEqual(paintDatesForPickup('2026-11-29', 'mkt-spittelberg', '2026-11-29', agendaDays, '2026-11-28'), ['2026-11-29'])

  const todaySlot = makeCustomFromSlot('2026-11-28', 14, 15)
  assert.equal(isMarketDayValidForItems(satSpit, [todaySlot], '2026-11-28', 13.5, '2026-11-28', agendaDays), false)
  assert.equal(isMarketDayValidForItems(satRathaus, [todaySlot], '2026-11-28', 13.5, '2026-11-28', agendaDays), true)
  // An unplaced ornament: Spittelberg today has no paint date, Spittelberg tomorrow has.
  const unplaced = makeCustom({ delivery: { mode: 'market' } })
  assert.equal(isMarketDayValidForItems(satSpit, [unplaced], '2026-11-28', 13.5, '2026-11-29', agendaDays), false)
  assert.equal(isMarketDayValidForItems(sunSpit, [unplaced], '2026-11-28', 13.5, '2026-11-29', agendaDays), true)

  // Moving a Sunday board slot to a Sunday pickup at Spittelberg keeps the slot; doing so today drops it.
  const sunday = makeCustomFromSlot('2026-11-29', 14, 15)
  const toSpit = reconcileDraftWithClockAndAgenda(
    { items: [{ ...sunday, delivery: { mode: 'market', pickupDate: '2026-11-29', marketDayId: 'md-sun-s', marketId: 'mkt-spittelberg', pickupHour: 17, manualDay: true } }], differentPickups: false, phase: 'delivery' },
    { ...ctx, activeMarket: spittelberg },
  )
  assert.equal(toSpit.draft.items[0].delivery.marketDayId, 'md-sun-s')
  assert.equal(toSpit.draft.items[0].paintDate, '2026-11-29')
  assert.equal(toSpit.draft.items[0].slotLocked, true)
  const todayAtSpit = reconcileDraftWithClockAndAgenda(
    { items: [{ ...todaySlot, delivery: { mode: 'market', pickupDate: '2026-11-28', marketDayId: 'md-sat-s', marketId: 'mkt-spittelberg', pickupHour: 17, manualDay: true } }], differentPickups: false, phase: 'delivery' },
    { ...ctx, activeMarket: spittelberg },
  )
  assert.notEqual(todayAtSpit.draft.items[0].delivery.marketDayId, 'md-sat-s')
})

test('Rule 2 & 9: past paint slots and past pickups are dropped with a notice and never survive reload', () => {
  const yesterday = makeCustomFromSlot('2026-11-27', 13, 14)
  assert.equal(isSlotInPast(yesterday, '2026-11-28', 10), true)

  const passedToday = makeCustomFromSlot('2026-11-28', 13, 14)
  assert.equal(isSlotInPast(passedToday, '2026-11-28', 13.5), true)
  assert.equal(isPickupInPast(passedToday.delivery, '2026-11-28', 16), true)

  const res = reconcileDraftWithClockAndAgenda(
    { items: [passedToday], differentPickups: false, phase: 'delivery' },
    { ...ctx, nowHour: 13.5 },
  )
  assert.equal(res.changed, true)
  assert.ok(res.notice)
  assert.equal(res.draft.items[0].slotLocked, false)
  assert.equal(res.draft.items[0].paintStart, undefined)
  assert.equal(res.draft.items[0].delivery.pickupDate, '2026-11-28')
})

test('Rule 3 & 5: same-day paint may end exactly at pickup and legacy Vienna drafts migrate to Post', () => {
  const item = makeCustom({ paintDate: '2026-11-29', paintStart: 13, paintEnd: 14, slotLocked: true })
  assert.equal(paintFitsHandoff(item, { mode: 'market', pickupDate: '2026-11-29', pickupHour: 14 }), true)
  assert.equal(paintFitsHandoff(item, { mode: 'market', pickupDate: '2026-11-29', pickupHour: 13 }), false)

  const lateItem = makeCustom({ paintDate: '2026-11-29', paintStart: 13.25, paintEnd: 14.25, slotLocked: true })
  assert.equal(paintFitsHandoff(lateItem, { mode: 'market', pickupDate: '2026-11-29', pickupHour: 14 }), false)
  assert.equal(paintFitsHandoff(lateItem, { mode: 'market', pickupDate: '2026-11-29', pickupHour: 15 }), true)
  assert.equal(paintFitsHandoff(item, { mode: 'post' }), true)

  const postApplied = applySlot(makeCustom({ delivery: { mode: 'post' } }), '2026-12-02', 10, 11)
  assert.equal(postApplied.delivery.mode, 'post')
  assert.equal(postApplied.delivery.pickupDate, undefined)

  // Legacy Vienna draft in sessionStorage migrates to Post, keeps address, drops Vienna date, and never submits vienna.
  const store = new Map()
  globalThis.sessionStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, val) => store.set(key, val),
    removeItem: key => store.delete(key),
  }
  const legacyAddress = { line1: 'Mariahilfer Str. 10', postalCode: '1070', city: 'Wien' }
  store.set(SALE_DRAFT_KEY, JSON.stringify({
    differentPickups: false,
    phase: 'delivery',
    items: [{
      ...makeCustom({ paintDate: '2026-11-30', paintStart: 10, paintEnd: 11, slotLocked: true }),
      delivery: { mode: 'vienna', pickupDate: '2026-12-02', marketDayId: 'md-wed', address: legacyAddress },
    }],
  }))
  const restored = buildDraftFromParams(new URLSearchParams())
  assert.equal(restored.items[0].delivery.mode, 'post')
  assert.equal(restored.items[0].delivery.pickupDate, undefined)
  assert.equal(restored.items[0].delivery.marketDayId, undefined)
  assert.deepEqual(restored.postAddress, legacyAddress)

  const payload = toCreateItems(restored.items, days, satRathaus, restored.postAddress)
  assert.equal(payload[0].deliveryKind, 'post')
  assert.deepEqual(payload[0].address, legacyAddress)
})

test('Rule 4: multi-item shared pickup uses latest locked paint end and syncing merges cleanly', () => {
  const first = makeCustomFromSlot('2026-11-28', 13, 14)
  const second = makeCustomFromSlot('2026-11-29', 15, 16)
  assert.equal(latestLockedPaintDate([first, second]), '2026-11-29')
  assert.equal(lockedPaintMinHourOnDate([first, second], '2026-11-29'), 16)
  assert.deepEqual(validMarketPickupHours(sunRathaus, [first, second], '2026-11-28', 13.5), [16, 17, 18])
  const quarterPast = makeCustomFromSlot('2026-11-29', 15.75, 16.75)
  assert.deepEqual(validMarketPickupHours(sunRathaus, [quarterPast], '2026-11-28', 13.5), [17, 18])

  const synced = syncSharedDelivery([first, second], ctx)
  assert.equal(synced[0].delivery.pickupDate, '2026-11-29')
  assert.equal(synced[0].delivery.pickupHour, 16)
  assert.equal(synced[1].delivery.pickupDate, '2026-11-29')
  assert.equal(synced[1].delivery.pickupHour, 16)
})

test('Rule 6 & 7 & 10: finished defaults to now and Europe/Vienna midnight rolls over date', () => {
  const fin = makeFinished('RM01')
  assert.equal(fin.delivery.mode, 'now')

  const beforeMidnight = viennaClock(new Date('2026-11-28T22:50:00Z'))
  const afterMidnight = viennaClock(new Date('2026-11-28T23:05:00Z'))
  assert.equal(beforeMidnight.date, '2026-11-28')
  assert.equal(afterMidnight.date, '2026-11-29')

  const satSale = makeCustom({ delivery: { mode: 'market', pickupDate: '2026-11-28', marketDayId: 'md-sat-r', marketId: 'mkt-rathaus', pickupHour: 18 } })
  const rolled = reconcileDraftWithClockAndAgenda(
    { items: [satSale], differentPickups: false, phase: 'delivery' },
    { ...ctx, currentDate: afterMidnight.date, nowHour: afterMidnight.hour, firstPaintDate: afterMidnight.date },
  )
  assert.equal(rolled.draft.items[0].delivery.pickupDate, '2026-11-29')
  assert.equal(rolled.draft.items[0].delivery.pickupHour, null)
})

test('a sale whose order already exists is never dropped or re-planned by a URL command', () => {
  const store = new Map()
  globalThis.sessionStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, val) => store.set(key, val),
    removeItem: key => store.delete(key),
  }
  const item = makeCustom({ size: 'big', paintDate: '2026-11-28', paintStart: 13, paintEnd: 14, slotLocked: true })
  const order = { id: 'ord-1', code: 'AWGFIRST1', formToken: 'frm-first', total: 50 }
  const saved = { items: [item], differentPickups: false, phase: 'customer', order, idempotencyKey: 'key-1', idempotencySignature: 'sig-1' }
  const commands = ['fresh=1', 'date=2026-11-29&start=15&end=16', `date=2026-11-29&start=15&end=16&placeItem=${item.id}`]
  for (const command of commands) {
    store.set(SALE_DRAFT_KEY, JSON.stringify(saved))
    const draft = buildDraftFromParams(new URLSearchParams(command))
    // Nav "New sale" and a calendar slot both leave the created order, its QR and its paint slot as they are.
    assert.deepEqual(draft.order, order, command)
    assert.equal(draft.phase, 'customer', command)
    assert.deepEqual([draft.items.length, draft.items[0].paintDate, draft.items[0].paintStart, draft.items[0].paintEnd], [1, '2026-11-28', 13, 14], command)
    assert.equal(draft.idempotencyKey, 'key-1', command)
    assert.ok(store.has(SALE_DRAFT_KEY), command)
  }

  // Without an order the commands keep working: fresh empties the draft, a slot starts a new one, placeItem moves the ornament.
  const unsaved = { ...saved, order: undefined, phase: 'delivery' }
  store.set(SALE_DRAFT_KEY, JSON.stringify(unsaved))
  const placed = buildDraftFromParams(new URLSearchParams(commands[2]))
  assert.deepEqual([placed.items[0].paintDate, placed.items[0].paintStart, placed.items[0].paintEnd], ['2026-11-29', 15, 16])
  store.set(SALE_DRAFT_KEY, JSON.stringify(unsaved))
  assert.deepEqual(buildDraftFromParams(new URLSearchParams('fresh=1')), { items: [], differentPickups: false, phase: 'items' })
  assert.equal(store.has(SALE_DRAFT_KEY), false)
})

test('the idempotency key belongs to one exact create request', () => {
  let made = 0
  const newKey = () => `new-${++made}`
  const input = { soldOnMarketDayId: 'md-28', items: [{ kind: 'custom', size: 'big', color: 'red' }] }
  // First attempt: the key the draft already carries is used and remembered with its request.
  const first = saleKeyFor({ key: 'key-1', signature: null }, input, newKey)
  assert.deepEqual([first.key, made], ['key-1', 0])
  // Lost response, same sale: the retry replays safely with the same key.
  assert.equal(saleKeyFor(first, structuredClone(input), newKey).key, 'key-1')
  // Edited since (a second ornament, a discount, another stall): a replay would return the first order, so the key changes.
  for (const edited of [
    { ...input, items: [...input.items, { kind: 'custom', size: 'medium', color: 'red' }] },
    { ...input, chargedTotal: 40 },
    { ...input, soldOnMarketDayId: 'md-spittelberg-28' },
  ]) {
    const next = saleKeyFor(first, edited, newKey)
    assert.notEqual(next.key, 'key-1')
    assert.notEqual(next.signature, first.signature)
  }
  assert.equal(made, 3)
})

test('the staff note is part of the create request, so editing it gives a new idempotency key', () => {
  const custom = { ...makeCustom({ size: 'big' }), delivery: { mode: 'market', marketDayId: 'md-sun-r', pickupDate: '2026-11-29', pickupHour: 16 } }
  const finished = makeFinished('RM01')
  const withNote = toCreateItems([{ ...custom, staffNote: '  Darker ear  ' }, { ...finished, staffNote: 'Gift wrap' }], days, satRathaus)
  assert.deepEqual(withNote.map(item => item.staffNote), ['Darker ear', 'Gift wrap'])
  // A blank note is not sent, like a request from an older client.
  const blank = toCreateItems([{ ...custom, staffNote: '   ' }], days, satRathaus)
  assert.equal('staffNote' in JSON.parse(JSON.stringify(blank[0])), false)

  let made = 0
  const newKey = () => `new-${++made}`
  const first = saleKeyFor({ key: 'key-1', signature: null }, { items: toCreateItems([custom], days, satRathaus) }, newKey)
  const edited = saleKeyFor(first, { items: toCreateItems([{ ...custom, staffNote: 'Darker ear' }], days, satRathaus) }, newKey)
  assert.notEqual(edited.key, 'key-1')
})

test('Painting drives pickup: readyMomentForItems and derivePickupFromReady preselect first valid pickup and move invalid ones', () => {
  const first = makeCustomFromSlot('2026-11-28', 14, 15)
  const second = makeCustomFromSlot('2026-11-29', 15, 16)
  // Latest paint end across two ornaments is Sun 29 Nov 16:00.
  const ready = readyMomentForItems([first, second])
  assert.deepEqual(ready, { date: '2026-11-29', hour: 16 })

  // Only days from ready onward (Sat 28 Nov is excluded).
  const possibleDays = possiblePickupDaysForReady(days, ready, agendaDays, '2026-11-28', 13.5, 'mkt-rathaus')
  assert.deepEqual(possibleDays.map(d => d.id), ['md-sun-r', 'md-sun-s', 'md-fri-r'])
  assert.deepEqual(possiblePickupHoursForReady(sunRathaus, ready, '2026-11-28', 13.5), [16, 17, 18])

  // Empty pickup preselects the first possible day & hour silently (movedNotice = null).
  const initial = derivePickupFromReady({ mode: 'market' }, days, ready, agendaDays, '2026-11-28', 13.5, 'mkt-rathaus')
  assert.equal(initial.movedNotice, null)
  assert.equal(initial.delivery.marketDayId, 'md-sun-r')
  assert.equal(initial.delivery.pickupHour, 16)

  // Moving painting later than an already-picked Saturday pickup moves pickup to Sunday with a notice.
  const moved = derivePickupFromReady(
    { mode: 'market', marketId: 'mkt-rathaus', marketDayId: 'md-sat-r', pickupDate: '2026-11-28', pickupHour: 16 },
    days,
    ready,
    agendaDays,
    '2026-11-28',
    13.5,
    'mkt-rathaus',
  )
  assert.equal(moved.movedNotice, 'Pickup moved to Sun 29 Nov · 16:00')
  assert.equal(moved.delivery.marketDayId, 'md-sun-r')
  assert.equal(moved.delivery.pickupHour, 16)

  // Keeping a still-valid pickup leaves it untouched (movedNotice = null).
  const kept = derivePickupFromReady(
    { mode: 'market', marketId: 'mkt-rathaus', marketDayId: 'md-sun-r', pickupDate: '2026-11-29', pickupHour: 18 },
    days,
    ready,
    agendaDays,
    '2026-11-28',
    13.5,
    'mkt-rathaus',
  )
  assert.equal(kept.movedNotice, null)
  assert.equal(kept.delivery.pickupHour, 18)
})
