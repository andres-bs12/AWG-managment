import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { axe } from './helpers'
import { httpFixture, signedIn, today } from './staff-fixture'

// Demo data: Saturday 28 Nov 2026, 15:10 in Vienna, at the Rathausplatz stall.
// Left to paint there: AWG0000 (no painting time), AWG0100, AWG0106 and AWG0107 today, AWG0103 on Monday.
async function staff(page: Page, to: string) {
  await page.clock.setFixedTime(new Date('2026-11-28T14:10:00Z'))
  await page.addInitScript(() => localStorage.setItem('awg-active-market-id', 'mkt-rathaus'))
  await page.goto(to)
  await page.getByLabel('Email', { exact: true }).fill('gaby@artwithgab.com')
  await page.getByLabel('Password', { exact: true }).fill('gaby')
  await page.getByRole('button', { name: /Enter|Sign in/ }).click()
  await expect(page.locator('div[data-staff-page]')).toBeVisible()
}

// PW_SHOTS=1 writes review captures; a normal run leaves the repository untouched.
const shotsDir = path.resolve(process.cwd(), '../tasks/audit-results/left-to-paint-shots')
async function shot(page: Page, name: string) {
  if (!process.env.PW_SHOTS) return
  fs.mkdirSync(shotsDir, { recursive: true })
  await page.screenshot({ path: path.join(shotsDir, `${name}.png`) })
}

const chip = (page: Page, day: string) => page.getByRole('group', { name: 'Agenda day' }).getByRole('button', { name: new RegExp(`^${day}`) })

test('the Agenda leads to everything left to paint, in the order to deal with it', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await staff(page, '/staff/agenda')
  const entry = page.locator('#staff-main').getByRole('link', { name: 'Left to paint · 5', exact: true })
  await expect(entry).toBeVisible()
  expect((await entry.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await shot(page, 'agenda-ipad-portrait')
  await entry.click()

  await expect(page).toHaveURL(/\/staff\/left-to-paint$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Left to paint', exact: true })).toBeVisible()
  await expect(page.locator('#staff-main').getByRole('status')).toHaveText('5 ornaments')
  // What has no painting time comes first, then today, then each later day. Nothing is late in the demo.
  await expect(page.locator('#staff-main').getByRole('heading', { level: 2 })).toHaveText(['No painting time · 1', 'Today · 3', 'Mon 30 Nov · 1'])
  const waiting = page.getByRole('region', { name: 'No painting time · 1' }).getByRole('link')
  await expect(waiting).toContainText('AWG0000')
  await expect(waiting).toContainText('Waiting for customer form')
  const todayRows = page.getByRole('region', { name: 'Today · 3' }).getByRole('link')
  await expect(todayRows).toHaveCount(3)
  // Each row says what it is, when it is painted and when it has to leave.
  await expect(todayRows.nth(1)).toContainText('AWG0106 · Felix Graf')
  await expect(todayRows.nth(1)).toContainText('Big 10 cm · Red · Shiny')
  await expect(todayRows.nth(1)).toContainText('14:30–15:30 · Pickup Sat 28 Nov 16:15')
  await expect(todayRows.nth(1)).toContainText('To paint')
  await expect(todayRows.nth(0)).toContainText('Painting')
  for (const row of await page.locator('#staff-main').getByRole('link', { name: /^AWG/ }).all()) {
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await axe(page)
  await shot(page, 'list-ipad-portrait')

  // A row opens its order, and the order leads back to the list.
  await todayRows.nth(1).click()
  await expect(page).toHaveURL(/\/staff\/orders\/ord-106$/)
  await page.getByRole('link', { name: /Left to paint/ }).click()
  await expect(page).toHaveURL(/\/staff\/left-to-paint$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Left to paint', exact: true })).toBeVisible()
})

test('an ornament marked ready leaves the list, the button and its day', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 })
  await staff(page, '/staff/orders/ord-106')
  await page.getByRole('group', { name: 'Production status' }).getByRole('button', { name: 'Ready', exact: true }).click()
  // The last ornament of an order asks before the customer sees it as ready.
  await page.getByRole('dialog', { name: 'Complete order?' }).getByRole('button', { name: 'Confirm & mark ready', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Production status' }).getByRole('button', { name: 'Ready', exact: true })).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('link', { name: 'AWG · Agenda' }).click()
  await expect(page.locator('#staff-main').getByRole('link', { name: 'Left to paint · 4', exact: true })).toBeVisible()
  await expect(chip(page, 'Sat 28 Nov')).toHaveAccessibleName(/, 2 to paint, 7 pickups or deliveries$/)
  await page.locator('#staff-main').getByRole('link', { name: 'Left to paint · 4', exact: true }).click()
  await expect(page.locator('#staff-main').getByRole('status')).toHaveText('4 ornaments')
  await expect(page.getByRole('region', { name: 'Today · 2' }).getByRole('link')).toHaveCount(2)
  await expect(page.locator('#staff-main').getByText('AWG0106')).toHaveCount(0)
})

test('each day carries two numbers: a brush with what is painted that day, a box with its pickups and deliveries', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await staff(page, '/staff/agenda')
  const saturday = chip(page, 'Sat 28 Nov')
  await expect(saturday).toHaveAccessibleName(/, 3 to paint, 7 pickups or deliveries$/)
  await expect(saturday.locator('[data-count="paint"]')).toHaveText('3')
  await expect(saturday.locator('[data-count="handover"]')).toHaveText('7')
  // The numbers are the ones the day's own screen lists: three sessions on the board, seven cards below.
  await expect(page.locator('[data-slot-id]')).toHaveCount(3)
  await expect(page.getByRole('link', { name: '7 pickups ↓' })).toBeVisible()
  // Only what applies: a day without pickups or deliveries shows no box, a free day shows neither.
  const monday = chip(page, 'Mon 30 Nov')
  await expect(monday).toHaveAccessibleName(/^Mon 30 Nov, 1 to paint$/)
  await expect(monday.locator('[data-count="handover"]')).toHaveCount(0)
  const wednesday = chip(page, 'Wed 2 Dec')
  // Three Vienna deliveries, one already delivered: the day lists three cards ("3 deliveries ↓").
  await expect(wednesday).toHaveAccessibleName(/^Wed 2 Dec, 3 pickups or deliveries$/)
  await expect(wednesday.locator('[data-count="paint"]')).toHaveCount(0)
  await expect(chip(page, 'Tue 1 Dec').locator('[data-count]')).toHaveCount(0)

  for (const [width, height, name] of [[360, 740, 'phone-360'], [390, 844, 'phone-390'], [820, 1180, 'ipad-portrait'], [1180, 820, 'ipad-landscape'], [1280, 900, 'desktop']] as const) {
    await page.setViewportSize({ width, height })
    await expect(saturday).toBeVisible()
    const geometry = await page.getByRole('group', { name: 'Agenda day' }).evaluate(track => {
      const chips = [...track.querySelectorAll<HTMLElement>('button')]
      const rect = (node: Element) => node.getBoundingClientRect()
      const selected = chips.find(node => node.dataset.selected === 'true')!
      const inner = (node: HTMLElement) => {
        const box = rect(node), style = getComputedStyle(node)
        return { left: box.left + parseFloat(style.borderLeftWidth), right: box.right - parseFloat(style.borderRightWidth), bottom: box.bottom }
      }
      const frame = inner(selected)
      const paint = rect(selected.querySelector('[data-count="paint"]')!)
      const handover = rect(selected.querySelector('[data-count="handover"]')!)
      const boxOnly = chips.find(node => !node.querySelector('[data-count="paint"]') && node.querySelector('[data-count="handover"]'))
      return {
        heights: [...new Set(chips.map(node => Math.round(rect(node).height)))],
        icons: [...track.querySelectorAll('[data-count] svg')].map(icon => [rect(icon).width, rect(icon).height]),
        inside: paint.left >= frame.left && handover.right <= frame.right && paint.bottom <= frame.bottom && handover.bottom <= frame.bottom,
        sides: paint.right <= handover.left && Math.abs(paint.top - handover.top) < 1,
        // Alone, the box still sits in the right half of its chip.
        boxRight: boxOnly ? rect(boxOnly.querySelector('[data-count="handover"]')!).left > (rect(boxOnly).left + rect(boxOnly).right) / 2 : true,
        pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      }
    })
    expect(geometry.heights, `${name}: every day is the same height`).toHaveLength(1)
    expect(geometry.icons.every(([w, h]) => w === 16 && h === 16), `${name}: 16 px icons`).toBe(true)
    expect(geometry.inside, `${name}: the numbers stay inside their day`).toBe(true)
    expect(geometry.sides, `${name}: brush on the left, box on the right, one line`).toBe(true)
    expect(geometry.boxRight, `${name}: a box alone keeps the right side`).toBe(true)
    expect(geometry.pageOverflow, `${name}: no sideways scroll`).toBe(false)
    await shot(page, `agenda-${name}`)
  }
})

test('the box follows the stall chosen under Pickup market, also while another day is open', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 })
  await staff(page, '/staff/agenda')
  const saturday = chip(page, 'Sat 28 Nov')
  await expect(saturday.locator('[data-count="handover"]')).toHaveText('7')
  // Nobody picks up at the other stall that day: its list is empty, so the day shows no box.
  await page.getByLabel('Pickup market').selectOption({ label: 'Christkindlmarkt Spittelberg' })
  await expect(saturday.locator('[data-count="handover"]')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /pickups? ↓/ })).toHaveCount(0)
  // Looking at another day keeps the choice: the number never changes just by tapping the day again.
  await chip(page, 'Sun 29 Nov').click()
  await expect(chip(page, 'Sun 29 Nov')).toHaveAttribute('aria-pressed', 'true')
  await expect(saturday.locator('[data-count="handover"]')).toHaveCount(0)
  await saturday.click()
  await expect(page.getByLabel('Pickup market')).toHaveValue('mkt-spittelberg')
  await expect(saturday.locator('[data-count="handover"]')).toHaveCount(0)
  await expect(saturday.locator('[data-count="paint"]')).toHaveText('3')
})

test('the list fits a phone and is reachable from More', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await staff(page, '/staff/agenda')
  await page.getByRole('navigation', { name: 'Staff tabs' }).getByRole('button', { name: /^More/ }).click()
  await page.getByRole('navigation', { name: 'More staff tools' }).getByRole('link', { name: 'Left to paint', exact: true }).click()
  await expect(page).toHaveURL(/\/staff\/left-to-paint$/)
  await expect(page.getByRole('navigation', { name: 'Staff tabs' }).getByRole('button', { name: /^More/ })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('region', { name: 'Today · 3' }).getByRole('link')).toHaveCount(3)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const layout = await page.locator('#staff-main').evaluate(main => {
    const rows = [...main.querySelectorAll<HTMLElement>('a[href^="/staff/orders/"]')]
    // A separator never starts a line.
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
    const orphans: string[] = []
    let previous: DOMRect | null = null
    while (walker.nextNode()) {
      const node = walker.currentNode
      for (let index = 0; index < (node.textContent?.length ?? 0); index++) {
        const char = node.textContent![index]
        if (/\s/u.test(char)) continue
        const range = document.createRange()
        range.setStart(node, index); range.setEnd(node, index + 1)
        const box = range.getBoundingClientRect()
        if (!box.width || !box.height) continue
        if (char === '·' && (!previous || Math.abs(box.top - previous.top) > 2)) orphans.push(node.textContent!)
        previous = box
      }
    }
    return {
      orphans,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      clipped: rows.filter(row => row.scrollWidth > row.clientWidth).length,
      tagsInside: rows.every(row => row.querySelector('[data-status]')!.getBoundingClientRect().right <= row.getBoundingClientRect().right),
      // The status shares the title's line; the lines below it reach the row's right edge area, not a narrow column.
      fullWidthLines: rows.every(row => {
        const tag = row.querySelector('[data-status]')!.getBoundingClientRect()
        const title = row.querySelector('strong')!.getBoundingClientRect()
        const below = [...row.querySelectorAll<HTMLElement>('strong ~ *, :scope > span:last-child > span:not(:first-child)')].filter(node => !node.hasAttribute('data-status'))
        return Math.abs(tag.top - title.top) < 6 && below.every(node => Math.abs(node.getBoundingClientRect().right - tag.right) < 1)
      }),
    }
  })
  expect(layout).toEqual({ orphans: [], overflow: false, clipped: 0, tagsInside: true, fullWidthLines: true })
  await axe(page)
  await shot(page, 'list-phone-360')
})

test('late sessions lead the list in red, oldest first', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await httpFixture(page)
  const row = (code: string, extra: Record<string, unknown>) => ({
    itemId: `item-${code}`, orderId: `order-${code}`, orderCode: code, customerName: 'Test Customer', petName: '', color: 'green', finish: 'matte', size: 'medium',
    backName: '', productionStatus: 'not_started', waitingForCustomer: false, photoUrl: null, paintDate: today, startHour: 16, endHour: 17, late: false,
    deliveryKind: 'post', handoffDate: '2026-11-10', pickupHour: null, marketName: null, ...extra,
  })
  await page.route('**/api/agenda/left-to-paint', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ today, rows: [
    row('AWGNOW', {}),
    row('AWGOLD', { paintDate: '2026-11-03', startHour: 10, endHour: 11, late: true }),
    row('AWGHALF', { paintDate: '2026-11-05', startHour: 13, endHour: 14, late: true, productionStatus: 'in_progress' }),
  ] }) }))
  await signedIn(page, '/staff/left-to-paint')
  await expect(page.locator('#staff-main').getByRole('heading', { level: 2 })).toHaveText(['Late · 2', 'Today · 1'])
  const late = page.getByRole('region', { name: 'Late · 2' }).getByRole('link')
  // A late row names its day; the words match the red sessions of the Agenda.
  await expect(late.nth(0)).toContainText('AWGOLD')
  await expect(late.nth(0)).toContainText('Tue 3 Nov 10:00–11:00 · Post Tue 10 Nov')
  await expect(late.nth(0)).toContainText('Not painted')
  await expect(late.nth(1)).toContainText('Not finished')
  await expect(late.nth(0)).toHaveAttribute('data-late', 'true')
  await expect(page.getByRole('region', { name: 'Today · 1' }).getByRole('link')).not.toHaveAttribute('data-late', 'true')
  await axe(page)
  await shot(page, 'list-late-phone-390')
})

// Found on a copy of production with a real phone screenshot (1107 x 2400): the picture kept its own height,
// 139 px in a 64 px box, and covered the row below. The demo photos are square, so no test saw it.
test('a tall or wide reference photo stays a square inside its row', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await httpFixture(page)
  const picture = (width: number, height: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#a33"/></svg>`)}`
  const row = (code: string, photoUrl: string | null) => ({
    itemId: `item-${code}`, orderId: `order-${code}`, orderCode: code, customerName: 'Test Customer', petName: '', color: 'green', finish: 'matte', size: 'medium',
    backName: '', productionStatus: 'not_started', waitingForCustomer: false, photoUrl, paintDate: today, startHour: 16, endHour: 17, late: false,
    deliveryKind: 'post', handoffDate: '2026-11-10', pickupHour: null, marketName: null,
  })
  await page.route('**/api/agenda/left-to-paint', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ today, rows: [
    // Rows of one session are listed by code.
    row('AWG1TALL', picture(1107, 2400)), row('AWG2WIDE', picture(2400, 600)), row('AWG3NONE', null),
  ] }) }))
  await signedIn(page, '/staff/left-to-paint')
  const rows = page.locator('#staff-main').getByRole('link').filter({ hasText: /AWG[123](TALL|WIDE|NONE)/ })
  await expect(rows).toHaveCount(3)
  await expect.poll(() => rows.locator('img').evaluateAll(images => images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
  const boxes = await rows.evaluateAll(links => links.map(link => {
    const row = link.getBoundingClientRect()
    const image = link.querySelector('img')?.getBoundingClientRect()
    return { top: Math.round(row.top), bottom: Math.round(row.bottom), image: image ? { width: Math.round(image.width), height: Math.round(image.height), inside: image.top >= row.top && image.bottom <= row.bottom } : null }
  }))
  expect(boxes.map(box => box.image)).toEqual([{ width: 64, height: 64, inside: true }, { width: 64, height: 64, inside: true }, null])
  // No row reaches into the next one.
  expect(boxes[0].bottom).toBeLessThanOrEqual(boxes[1].top)
  expect(boxes[1].bottom).toBeLessThanOrEqual(boxes[2].top)
  await shot(page, 'list-photos-phone-390')
})

test('when the list cannot be read the Agenda keeps working and the page offers to try again', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await httpFixture(page)
  let fail = true
  await page.route('**/api/agenda/left-to-paint', route => fail
    ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Server error' }) })
    : route.fulfill({ contentType: 'application/json', body: JSON.stringify({ today, rows: [] }) }))
  await signedIn(page, `/staff/agenda?date=${today}`)
  // The button stays, without a number; the Agenda shows no error for it.
  const entry = page.locator('#staff-main').getByRole('link', { name: 'Left to paint', exact: true })
  await expect(entry).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Paint sessions' })).toBeVisible()
  await expect(page.locator('#staff-main').getByRole('alert')).toHaveCount(0)
  await entry.click()
  await expect(page.locator('#staff-main').getByRole('alert')).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.locator('#staff-main').getByRole('status')).toHaveText('Nothing left to paint.')
  await expect(page.locator('#staff-main').getByRole('heading', { level: 2 })).toHaveCount(0)
})
