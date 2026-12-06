// End-to-end check on the local copy of production started by up.sh (same images as production, real
// PostgreSQL, nginx in front). It creates a stall and custom orders through the staff API, sends the customer
// form on WebKit as an iPhone with phone screenshots of 18 MB, and compares "Left to paint" with its list.
// Usage: node scripts/prodcopy/check.mjs      (after scripts/prodcopy/up.sh <tag>)
import { randomFillSync } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

const { webkit, chromium, devices } = await import(new URL('../../frontend/node_modules/playwright/index.mjs', import.meta.url).href)

const dir = process.env.AWG_PRODCOPY_DIR ?? join(homedir(), '.awg-prodcopy')
const shots = join(dir, 'shots')
mkdirSync(shots, { recursive: true })
const base = 'http://localhost:8091'
const env = Object.fromEntries(readFileSync(join(dir, 'backend.env'), 'utf8').trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))

const results = []
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`) }
let token = ''
const api = async (path, init = {}) => {
  const response = await fetch(base + path, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...init.headers } })
  const text = await response.text()
  let body; try { body = JSON.parse(text) } catch { body = text }
  return { status: response.status, body }
}
const day = offset => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' })

/** A PNG like an iPhone screenshot of a photo: 1290 x 2796, 16 bits per channel, noise in the low bytes (18 MB). */
function screenshotPng() {
  const width = 1290, height = 2796, row = 1 + width * 6
  const raw = randomFillSync(Buffer.alloc(row * height))
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0
    for (let x = 0; x < width; x++) {
      const at = y * row + 1 + x * 6
      raw[at] = 60 + Math.round(150 * x / width); raw[at + 2] = 40 + Math.round(180 * y / height); raw[at + 4] = 120
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length)
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, tail])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 16; header[9] = 2
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
}

// ---- Data: a stall open today and on the next market days, and custom orders that wait for their form.
const login = await api('/api/staff/login', { method: 'POST', body: JSON.stringify({ email: 'gaby@artwithgab.com', password: env.STAFF_GABY_PASSWORD }) })
if (login.status !== 200) { console.log('FAIL staff login on the local copy', login.status); process.exit(1) }
token = login.body.token
// A stall day must be a Friday, Saturday or Sunday; today may be none of them.
const stallDays = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter(n => [5, 6, 0].includes(new Date(`${day(n)}T12:00:00Z`).getUTCDay()))
let market = await api('/api/markets', { method: 'POST', body: JSON.stringify({ name: 'Check stall', startDate: day(stallDays[0]), finishDate: day(stallDays.at(-1)), totalCost: 100, stall: 4, days: stallDays.map(n => ({ date: day(n), openHour: 10, closeHour: 20 })) }) })
if (market.status !== 200) { console.log('FAIL market', JSON.stringify(market.body).slice(0, 300)); process.exit(1) }
const stall = market.body.days
const homeDays = (await api('/api/market-days')).body
const soldOn = (stall.find(d => d.date === day(0)) ?? homeDays.find(d => d.date === day(0)))?.id
// Pickup on the last stall day; painting on the two days before it, wherever Gaby is.
const pickup = stall.at(-1)
const pickupOffset = stallDays.at(-1)
async function order(paintOffset, start, withName, extra = {}) {
  const item = { kind: 'custom', size: 'big', withName, color: 'red', finish: 'shiny', paintDate: day(paintOffset), paintStart: start, paintEnd: start + (withName ? 1.25 : 1), deliveryKind: 'market', marketDayId: pickup.id, pickupHour: 14, ...extra }
  const sale = await api('/api/orders', { method: 'POST', body: JSON.stringify({ items: [item], ...(soldOn ? { soldOnMarketDayId: soldOn } : {}) }) })
  if (sale.status !== 201) { console.log('FAIL sale', JSON.stringify(sale.body).slice(0, 300)); process.exit(1) }
  return sale.body
}
const orders = [await order(pickupOffset - 2, 10, true), await order(pickupOffset - 2, 11.5, false), await order(pickupOffset - 1, 10, false, { color: 'green', finish: 'matte' })]
console.log(`orders ${orders.map(o => o.code).join(', ')} · pickup ${pickup.date}`)

const png = screenshotPng()
const files = mkdtempSync(join(tmpdir(), 'awg-prodcopy-'))
const longName = `${'screenshot-of-my-dog-'.repeat(11)}.PNG`
const names = [longName, ...Array.from({ length: 5 }, (_, n) => `IMG_79${71 + n}.PNG`)]
for (const name of names) writeFileSync(join(files, name), png)
console.log(`screenshot: ${(png.length / 1e6).toFixed(1)} MB PNG, 1290 x 2796, 16 bit; one file name of ${longName.length} characters`)

async function storedPhotos(order) {
  const view = await api(`/api/forms/${order.formToken}`)
  const out = []
  for (const photo of view.body.items.flatMap(item => item.photos ?? [])) {
    const response = await fetch(photo.dataUrl.startsWith('http') ? photo.dataUrl : base + photo.dataUrl, { headers: { Authorization: `Bearer ${token}`, 'X-Form-Token': order.formToken } })
    out.push({ status: response.status, type: response.headers.get('content-type'), bytes: (await response.arrayBuffer()).byteLength })
  }
  return out
}

async function sendForm(order, count, label) {
  const browser = await webkit.launch()
  const context = await browser.newContext({ ...devices['iPhone 15'], locale: 'de-AT' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  try {
    await page.goto(`${base}/form/${order.formToken}`, { waitUntil: 'networkidle' })
    await page.locator('form button[type="submit"]').waitFor({ timeout: 20000 })
    const back = page.locator('input[id^="back-"]')
    if (await back.count()) await back.first().fill('Luna')
    const started = Date.now()
    await page.locator('input[type="file"]').first().setInputFiles(names.slice(0, count).map(name => join(files, name)))
    await page.locator(`img[alt^="Foto ${count}"]`).first().waitFor({ timeout: 120000 })
    const took = Date.now() - started
    const alerts = (await page.getByRole('alert').allInnerTexts()).join(' ').trim()
    await page.locator('#form-name').fill('Test Customer')
    await page.locator('#form-email').fill('test@example.com')
    await page.locator('#form-phone').fill('+43 660 1234567')
    await page.locator('form button[type="submit"]').click()
    await page.waitForURL(new RegExp(`/track/${order.code}`), { timeout: 60000 })
    await page.getByRole('status').filter({ hasText: 'gespeichert' }).waitFor({ timeout: 20000 })
    await page.screenshot({ path: join(shots, `form-${label}.png`) })
    check(`${label}: ${count} screenshot(s) of ${(png.length / 1e6).toFixed(0)} MB added and sent`, !alerts && !errors.length, `redraw ${took} ms, alerts="${alerts}"`)
  } catch (error) {
    await page.screenshot({ path: join(shots, `form-${label}-fail.png`) }).catch(() => {})
    check(`${label}: form`, false, String(error).slice(0, 300))
  }
  await browser.close()
  const stored = await storedPhotos(order)
  check(`${label}: the server keeps ${count} JPEG(s) of at most 1 MB`, stored.length === count && stored.every(p => p.status === 200 && p.type === 'image/jpeg' && p.bytes <= 1_000_000), stored.map(p => `${p.status} ${p.type} ${(p.bytes / 1e3).toFixed(0)} KB`).join(', '))
}

// 1. The incident of 2026-12-05 on WebKit as an iPhone; 2. six heavy screenshots at once, one with a very long name.
await sendForm(orders[0], 1, 'iphone-1-photo')
await sendForm(orders[1], 6, 'iphone-6-photos')

// 3. A browser that cannot redraw sends the original as it is: 18 MB straight through nginx.
{
  const view = await api(`/api/forms/${orders[2].formToken}`)
  const item = view.body.items[0]
  const payload = { customerName: 'Test Customer', phone: '+43 660 1234567', email: 'test@example.com', locale: 'de', items: [{ ...item, orderItemId: item.orderItemId ?? item.id, photos: [{ id: 'pho-raw', name: 'IMG_7979.PNG' }] }] }
  const form = new FormData()
  form.append('payload', new Blob([JSON.stringify(payload)], { type: 'application/json' }))
  form.append('photo-pho-raw', new Blob([png], { type: 'image/png' }), 'IMG_7979.PNG')
  const response = await fetch(`${base}/api/forms/${orders[2].formToken}`, { method: 'POST', body: form })
  const stored = await storedPhotos(orders[2])
  check('raw original: an 18 MB PNG sent as it is is accepted and kept', response.status === 200 && stored.length === 1 && stored[0].status === 200, `HTTP ${response.status} · ${stored.map(p => `${p.type} ${(p.bytes / 1e6).toFixed(1)} MB`).join(', ')}`)
}

// 4. Staff: Left to paint and the day counters against PostgreSQL.
const list = await api('/api/agenda/left-to-paint')
check('GET /api/agenda/left-to-paint on PostgreSQL', list.status === 200 && Array.isArray(list.body.rows), `today ${list.body.today}, ${list.body.rows?.length} rows`)
check('every order is on the list, none waits for its form', orders.every(o => list.body.rows.some(r => r.orderCode === o.code)) && list.body.rows.every(r => !r.waitingForCustomer))

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true })
// The session of the API login above: no password is typed into the page.
await context.addInitScript(value => localStorage.setItem('awg-staff-token', value), token)
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(String(error)))
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
try {
  await page.goto(`${base}/staff/agenda`, { waitUntil: 'networkidle' })
  await page.locator('div[data-staff-page]').waitFor({ timeout: 20000 })
  const link = page.getByRole('link', { name: /Left to paint/ }).first()
  const linkText = (await link.innerText()).replace(/\s+/g, ' ')
  const chips = await page.locator('[data-count]').evaluateAll(nodes => nodes.map(node => `${node.getAttribute('data-count')}=${node.textContent.trim()}`))
  await page.screenshot({ path: join(shots, 'agenda.png') })
  await link.click()
  await page.waitForURL(/left-to-paint/)
  const rows = page.locator('a[href^="/staff/orders/"]')
  await rows.first().waitFor({ timeout: 15000 })
  // The site's CSP forbids eval, so waitForFunction is not available here.
  for (let tries = 0; tries < 60; tries++) {
    if (await rows.locator('img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))) break
    await page.waitForTimeout(500)
  }
  const thumbs = await rows.evaluateAll(links => links.map(link => { const row = link.getBoundingClientRect(); const image = link.querySelector('img')?.getBoundingClientRect(); return image ? `${Math.round(image.width)}x${Math.round(image.height)}${image.top >= row.top && image.bottom <= row.bottom ? ' inside' : ' OUTSIDE'}` : 'none' }))
  await page.screenshot({ path: join(shots, 'left-to-paint.png'), fullPage: true })
  check('the Agenda button equals the list', linkText.includes(`· ${list.body.rows.length}`) && await rows.count() === list.body.rows.length, `button "${linkText}", rows ${await rows.count()}, chips ${chips.join(' ')}`)
  check('thumbnails of tall phone photos are 64 px squares inside their rows', thumbs.every(thumb => thumb === '64x64 inside'), thumbs.join(', '))
  check('no console or page errors on the staff pages', errors.length === 0, errors.slice(0, 3).join(' | ').slice(0, 300))
} catch (error) {
  await page.screenshot({ path: join(shots, 'staff-fail.png') }).catch(() => {})
  check('staff pages', false, String(error).slice(0, 300))
}
await browser.close()
rmSync(files, { recursive: true, force: true })
console.log(`${results.every(Boolean) ? 'ALL OK' : 'SOME FAILED'} · captures in ${shots}`)
process.exit(results.every(Boolean) ? 0 : 1)
