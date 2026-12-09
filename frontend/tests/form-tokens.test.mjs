import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { rememberFormToken, readFormToken, forgetFormToken, clearFormTokens, pruneFormTokens, noteFormOpened, knownOrders, forgetFormLink, settleFormLink } from '../src/api/formTokens.ts'
import { formToResume, markFormResumed } from '../src/lib/formReturn.ts'
import { formLinkEnd, formLinkGone } from '../src/lib/formLinkEnd.ts'

const now = Date.parse('2026-11-05T12:00:00Z')
const lifetime = 45 * 24 * 60 * 60 * 1000
const key = 'awg-form-token:AWGABC123'

beforeEach(() => {
  const entries = new Map()
  globalThis.localStorage = {
    get length() { return entries.size }, key: index => [...entries.keys()][index] ?? null,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)), removeItem: key => entries.delete(key),
  }
  const session = new Map()
  globalThis.sessionStorage = { getItem: key => session.get(key) ?? null, setItem: (key, value) => session.set(key, String(value)), removeItem: key => session.delete(key) }
})

test('submitted customer token has a timestamp, matches only its code, and does not refresh on read', () => {
  rememberFormToken(' awgabc123 ', 'customer-token', true, now)
  assert.deepEqual(JSON.parse(localStorage.getItem(key)), { token: 'customer-token', savedAt: now, sent: true, seenAt: now })
  assert.equal(readFormToken('awgabc123', now + lifetime - 1), 'customer-token')
  assert.equal(readFormToken('AWGOTHER1', now), null)
  assert.equal(JSON.parse(localStorage.getItem(key)).savedAt, now)
  assert.equal(readFormToken('AWGABC123', now + lifetime), null)
  assert.equal(localStorage.getItem(key), null)
})

test('staff handoff and active staff sessions cannot leave a persisted customer token', () => {
  rememberFormToken('AWGABC123', 'previous-token', true, now)
  rememberFormToken('AWGABC123', 'handoff-token', false, now)
  assert.equal(localStorage.getItem(key), null)
  localStorage.setItem('awg-staff-token', 'staff-session')
  rememberFormToken('AWGABC123', 'customer-token', true, now)
  assert.equal(localStorage.getItem(key), null)
})

test('startup pruning drops legacy, malformed, expired and future entries without guessing their age', () => {
  const invalid = ['', 'legacy-raw-token', '{', '{}', 'null', JSON.stringify({ token: '', savedAt: now }), JSON.stringify({ token: 1, savedAt: now }), JSON.stringify({ token: 'old', savedAt: now - lifetime }), JSON.stringify({ token: 'future', savedAt: now + 1 })]
  invalid.forEach((raw, index) => localStorage.setItem(`awg-form-token:bad${index}`, raw))
  rememberFormToken('AWGABC123', 'valid', true, now)
  localStorage.setItem('awg-locale', 'de')
  pruneFormTokens(now)
  assert.equal(localStorage.length, 2)
  assert.equal(readFormToken('AWGABC123', now), 'valid')
  assert.equal(localStorage.getItem('awg-locale'), 'de')
})

test('logout clears every form token while cancellation removes only its own code', () => {
  rememberFormToken('AWGABC123', 'first', true, now)
  rememberFormToken('AWGSECOND', 'second', true, now)
  localStorage.setItem('awg-form-token:LEGACY', 'legacy-token')
  localStorage.setItem('awg-form-token:lower-case-legacy', 'legacy-token')
  localStorage.setItem('awg-locale', 'en')
  forgetFormToken(' awgabc123 ')
  assert.equal(localStorage.getItem(key), null)
  assert.equal(readFormToken('AWGSECOND', now), 'second')
  clearFormTokens()
  assert.equal(localStorage.length, 1)
  assert.equal(localStorage.getItem('awg-locale'), 'en')
})

test('blocked browser storage never prevents form submission, tracking or logout', () => {
  globalThis.localStorage = new Proxy({}, { get() { throw new Error('Storage blocked') } })
  assert.doesNotThrow(() => rememberFormToken('AWGABC123', 'token', true, now))
  assert.equal(readFormToken('AWGABC123', now), null)
  assert.doesNotThrow(() => pruneFormTokens(now))
  assert.doesNotThrow(clearFormTokens)
  assert.doesNotThrow(() => forgetFormToken('AWGABC123'))
})

// Owner, 2026-12-06: a customer left the form at the stall before sending it and could not get back to it
// without the QR code. The phone keeps the link from the moment it opens the form.
test('a form that was opened and not sent is kept as unsent, and sending it marks it sent', () => {
  noteFormOpened('AWGABC123', 'customer-token', false, true, now)
  assert.deepEqual(JSON.parse(localStorage.getItem(key)), { token: 'customer-token', savedAt: now, sent: false, seenAt: now })
  assert.equal(readFormToken('AWGABC123', now), 'customer-token')
  assert.deepEqual(knownOrders(now), [{ code: 'AWGABC123', token: 'customer-token', sent: false }])
  rememberFormToken('AWGABC123', 'customer-token', true, now + 1000)
  assert.deepEqual(knownOrders(now + 1000), [{ code: 'AWGABC123', token: 'customer-token', sent: true }])
})

test('opening the form again never extends the 45 days and never turns a sent form into an unsent one', () => {
  noteFormOpened('AWGABC123', 'customer-token', false, true, now)
  noteFormOpened('AWGABC123', 'customer-token', false, true, now + lifetime - 1000)
  assert.equal(JSON.parse(localStorage.getItem(key)).savedAt, now)
  assert.equal(readFormToken('AWGABC123', now + lifetime), null)
  rememberFormToken('AWGABC123', 'customer-token', true, now)
  // The server answer can lag behind what this phone already knows it sent.
  noteFormOpened('AWGABC123', 'customer-token', false, true, now + 5000)
  assert.equal(knownOrders(now + 5000)[0].sent, true)
  // The server says it is sent (filled in on another device): the phone takes that.
  noteFormOpened('AWGSECOND', 'second', true, true, now)
  assert.equal(knownOrders(now).find(order => order.code === 'AWGSECOND').sent, true)
})

test('the stall iPad and a signed-in browser keep nothing when a form is opened on them', () => {
  noteFormOpened('AWGABC123', 'handoff-token', false, false, now)
  assert.equal(localStorage.getItem(key), null)
  localStorage.setItem('awg-staff-token', 'staff-session')
  noteFormOpened('AWGABC123', 'customer-token', false, true, now)
  assert.equal(localStorage.getItem(key), null)
  // A link a customer phone kept is not offered once staff signs in on it.
  localStorage.removeItem('awg-staff-token')
  noteFormOpened('AWGABC123', 'customer-token', false, true, now)
  localStorage.setItem('awg-staff-token', 'staff-session')
  assert.deepEqual(knownOrders(now), [])
  assert.equal(formToResume(), null)
})

test('the phone lists its orders newest first and forgets a link that stopped working', () => {
  noteFormOpened('AWGOLDER1', 'older', false, true, now - 60_000)
  noteFormOpened('AWGNEWER1', 'newer', false, true, now)
  rememberFormToken('AWGSENT11', 'sent', true, now - 30_000)
  localStorage.setItem('awg-form-token:AWGBROKEN', '{')
  assert.deepEqual(knownOrders(now).map(order => order.code), ['AWGNEWER1', 'AWGSENT11', 'AWGOLDER1'])
  assert.equal(localStorage.getItem('awg-form-token:AWGBROKEN'), null)
  forgetFormLink('newer')
  assert.deepEqual(knownOrders(now).map(order => order.code), ['AWGSENT11', 'AWGOLDER1'])
  forgetFormLink('not-kept')
  assert.equal(knownOrders(now).length, 2)
})

// Each test below uses its own order code: what a page remembers about a tab lives as long as the page.
const tabStorage = () => { const session = new Map(); return { getItem: key => session.get(key) ?? null, setItem: (key, value) => session.set(key, String(value)), removeItem: key => session.delete(key) } }
const blocked = () => new Proxy({}, { get() { throw new Error('Storage blocked') } })

test('coming back to the site leads to the unsent form once per tab, and never to a sent one', () => {
  const at = Date.now() - 60_000
  assert.equal(formToResume(), null)
  rememberFormToken('AWGSENT11', 'sent', true, at)
  assert.equal(formToResume(), null)
  noteFormOpened('AWGTAB001', 'customer-token', false, true, at + 1000)
  assert.deepEqual(formToResume(), { code: 'AWGTAB001', token: 'customer-token', sent: false })
  markFormResumed('AWGTAB001')
  // The same tab goes home again (the logo, Back): the home page stays the home page.
  assert.equal(formToResume(), null)
  // Sent: nothing to come back to, in any tab.
  rememberFormToken('AWGTAB001', 'customer-token', true, at + 2000)
  globalThis.sessionStorage = tabStorage()
  assert.equal(formToResume(), null)
})

test('a reload in the same tab stays on the home page; a new tab on the same phone is taken to the form again', async () => {
  noteFormOpened('AWGTAB002', 'customer-token', false, true, Date.now() - 1000)
  markFormResumed('awgtab002 ')
  assert.equal(formToResume(), null)
  // A page load starts the module again: only what the tab's storage kept is left.
  const reloaded = await import('../src/lib/formReturn.ts?load=reload')
  assert.equal(reloaded.formToResume(), null)
  globalThis.sessionStorage = tabStorage()
  const newTab = await import('../src/lib/formReturn.ts?load=new-tab')
  assert.equal(newTab.formToResume().code, 'AWGTAB002')
})

test('a form opened by its QR code counts as visited: the home page is reachable from it', () => {
  noteFormOpened('AWGQR0001', 'customer-token', false, true, Date.now() - 1000)
  // FormPage notes the tab as soon as the form loads.
  markFormResumed('AWGQR0001')
  assert.equal(formToResume(), null)
})

test('an older link left unsent never takes over once a newer order was sent (sale cancelled and made again)', () => {
  const at = Date.now() - 60 * 60_000
  noteFormOpened('AWGFIRST1', 'first', false, true, at)
  noteFormOpened('AWGSECND1', 'second', false, true, at + 15 * 60_000)
  assert.equal(formToResume().code, 'AWGSECND1')
  rememberFormToken('AWGSECND1', 'second', true, at + 20 * 60_000)
  assert.equal(formToResume(), null)
  assert.deepEqual(knownOrders().map(order => order.code), ['AWGSECND1', 'AWGFIRST1'])
})

test('the order the phone opened last is the one it is taken back to, and opening never extends the 45 days', () => {
  const at = Date.now() - 10 * 24 * 60 * 60_000
  noteFormOpened('AWGPEND01', 'pending', false, true, at)
  rememberFormToken('AWGDONE01', 'done', true, at + 60_000)
  assert.equal(formToResume(), null)
  // The customer opens the pending form again days later: it is the latest again, with its first date.
  noteFormOpened('AWGPEND01', 'pending', false, true, at + 5 * 24 * 60 * 60_000)
  assert.equal(formToResume().code, 'AWGPEND01')
  const kept = JSON.parse(localStorage.getItem('awg-form-token:AWGPEND01'))
  assert.equal(kept.savedAt, at)
  assert.equal(kept.seenAt, at + 5 * 24 * 60 * 60_000)
  assert.equal(readFormToken('AWGPEND01', at + lifetime), null)
})

test('a form sent from another device, or closed, is no longer waiting on this phone', () => {
  const at = Date.now() - 60_000
  noteFormOpened('AWGELSE01', 'elsewhere', false, true, at)
  assert.equal(formToResume().code, 'AWGELSE01')
  settleFormLink('elsewhere')
  assert.equal(formToResume(), null)
  // The link itself stays for Track, with its date.
  assert.deepEqual(knownOrders(), [{ code: 'AWGELSE01', token: 'elsewhere', sent: true }])
  assert.equal(JSON.parse(localStorage.getItem('awg-form-token:AWGELSE01')).savedAt, at)
  // A link this phone never held is not created.
  settleFormLink('unknown')
  assert.equal(knownOrders().length, 1)
})

test('a signed-in stall browser reads no customer link, also one left there before signing in', () => {
  noteFormOpened('AWGSTAFF1', 'left-behind', false, true, Date.now() - 1000)
  localStorage.setItem('awg-staff-token', 'staff-session')
  assert.equal(readFormToken('AWGSTAFF1'), null)
  assert.deepEqual(knownOrders(), [])
  assert.equal(formToResume(), null)
  settleFormLink('left-behind')
  assert.equal(JSON.parse(localStorage.getItem('awg-form-token:AWGSTAFF1')).sent, false)
})

test('tab storage that reads but cannot write still sends the customer to the form only once', () => {
  noteFormOpened('AWGWRITE1', 'customer-token', false, true, Date.now() - 1000)
  globalThis.sessionStorage = { getItem: () => null, setItem() { throw new Error('Quota') }, removeItem() {} }
  assert.equal(formToResume().code, 'AWGWRITE1')
  assert.doesNotThrow(() => markFormResumed('AWGWRITE1'))
  assert.equal(formToResume(), null)
})

test('without tab storage the customer is still taken to the form, once per page load, and nothing throws', () => {
  noteFormOpened('AWGBLOCK1', 'customer-token', false, true, Date.now() - 1000)
  globalThis.sessionStorage = blocked()
  assert.equal(formToResume().code, 'AWGBLOCK1')
  assert.doesNotThrow(() => markFormResumed('AWGBLOCK1'))
  assert.equal(formToResume(), null)
  globalThis.localStorage = blocked()
  assert.deepEqual(knownOrders(), [])
  assert.equal(formToResume(), null)
  assert.doesNotThrow(() => forgetFormLink('customer-token'))
  assert.doesNotThrow(() => settleFormLink('customer-token'))
})

test('a form link ends for good only for the reasons the server names; anything else can be retried', () => {
  assert.equal(formLinkEnd({ code: 'FORM_CANCELLED', status: 404 }), 'cancelled')
  assert.equal(formLinkEnd({ code: 'FORM_EXPIRED', status: 410 }), 'expired')
  assert.equal(formLinkEnd({ code: 'FORM_LOCKED', status: 409 }), 'locked')
  assert.equal(formLinkEnd({ status: 404 }), 'invalid')
  assert.equal(formLinkEnd({ status: 503 }), null)
  assert.equal(formLinkEnd(new TypeError('Failed to fetch')), null)
  assert.equal(formLinkEnd(null), null)
})

test('the phone forgets a link only on the app\'s own word, never on a bare 404 from something in between', () => {
  assert.equal(formLinkGone({ code: 'FORM_CANCELLED', status: 404 }), true)
  assert.equal(formLinkGone({ code: 'FORM_EXPIRED', status: 404 }), true)
  assert.equal(formLinkGone({ code: 'NOT_FOUND', status: 404, message: 'This form link is not valid.' }), true)
  assert.equal(formLinkGone(new Error('This form link is not valid.')), true)
  // A proxy answering 404 while the server restarts: the page says "not valid", the link is kept.
  assert.equal(formLinkEnd({ status: 404 }), 'invalid')
  assert.equal(formLinkGone({ status: 404 }), false)
  assert.equal(formLinkGone({ code: 'FORM_LOCKED', status: 409 }), false)
  assert.equal(formLinkGone({ status: 503 }), false)
  assert.equal(formLinkGone(null), false)
})
