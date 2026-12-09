import { test, expect, type Locator, type Page } from '@playwright/test'
import type { OrderItem } from '../src/domain/types'
import { httpFixture, signedIn } from './staff-fixture'

// Painting mode (owner, 2026-12-09): while Gaby paints, the paint screen's top and bottom bars step away and
// the photo takes the whole screen. A tap on the photo, pointing at the top or bottom edge (mouse) or keyboard
// focus brings them back; working the photo (drag, pinch, wheel, double tap) never does.
test.describe.configure({ mode: 'parallel' })

const photoSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#6d7d63"/><circle cx="600" cy="720" r="330" fill="#e39a4a"/><ellipse cx="600" cy="1250" rx="420" ry="380" fill="#d98b3a"/></svg>'
const touch = () => Boolean(test.info().project.use.hasTouch)

async function openPaint(page: Page, item: Partial<OrderItem> = {}) {
  const fixture = await httpFixture(page)
  const ornament = fixture.items.get(fixture.original.id)!
  Object.assign(ornament, {
    photos: [{ id: 'ref', name: 'ref.svg', dataUrl: '/api/photos/ref' }, { id: 'ref2', name: 'ref2.svg', dataUrl: '/api/photos/ref2' }],
    withName: true, backName: 'LUNA', size: 'big', finish: 'shiny',
    note: 'Please paint the white spot on the chest.', staffNote: 'Lighter background.',
  }, item)
  await page.route(/\/api\/photos\/ref2?$/, route => route.fulfill({ contentType: 'image/svg+xml', body: photoSvg }))
  await signedIn(page, `/staff/orders/${fixture.original.id}/paint/${fixture.original.itemIds[0]}`)
  if (ornament.photos.length) await expect(page.getByRole('img', { name: 'Luna reference photo' })).toBeVisible()
  return fixture
}
const paintPage = (page: Page) => page.locator('article[data-chrome]')
const topBar = (page: Page) => page.locator('[data-paint-bar="top"]')
const bottomBar = (page: Page) => page.locator('[data-paint-bar="bottom"]')
async function expectShown(page: Page) { await expect(paintPage(page)).toHaveAttribute('data-chrome', 'shown') }
async function expectHidden(page: Page, timeout = 7000) { await expect(paintPage(page)).toHaveAttribute('data-chrome', 'hidden', { timeout }) }
async function press(target: Locator) { if (touch()) await target.tap(); else await target.click() }
/** A spot on the photo that no bar covers, even on a small phone with the bars shown. */
function photoPoint(page: Page) {
  return page.evaluate(() => {
    const top = document.querySelector('[data-paint-bar="top"]')!.getBoundingClientRect().bottom
    const bottom = document.querySelector('[data-paint-bar="bottom"]')!.getBoundingClientRect().top
    return { x: innerWidth / 2, y: (Math.max(0, top) + Math.min(innerHeight, bottom)) / 2 }
  })
}
async function tapPhoto(page: Page) {
  const at = await photoPoint(page)
  if (touch()) await page.touchscreen.tap(at.x, at.y)
  else await page.mouse.click(at.x, at.y)
}
async function restMouseOnPhoto(page: Page) { if (!touch()) { const at = await photoPoint(page); await page.mouse.move(at.x, at.y) } }
const zoomPercent = (page: Page) => page.getByRole('button', { name: /^Zoom, \d+%$/ }).getAttribute('aria-label').then(label => Number(label!.match(/(\d+)%/)![1]))
async function noScrollOrOverflow(page: Page) {
  const state = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth > innerWidth,
    scrolled: [document.scrollingElement!, ...document.querySelectorAll('[data-staff-page], main, article')].some(node => node.scrollTop !== 0 || node.scrollLeft !== 0),
  }))
  expect(state).toEqual({ wide: false, scrolled: false })
}
async function dragPhoto(page: Page, dx: number, dy: number, from?: { x: number; y: number }) {
  const at = from ?? await photoPoint(page)
  if (!touch()) {
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + dx, at.y + dy, { steps: 6 })
    await page.mouse.up()
    return
  }
  // Playwright has no touch drag: send the touch pointer stream the stage listens to.
  await page.locator('[data-paint-stage]').evaluate((stage, { at, dx, dy }) => {
    const send = (type: string, x: number, y: number) => stage.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1, bubbles: true }))
    send('pointerdown', at.x, at.y)
    for (let step = 1; step <= 6; step += 1) send('pointermove', at.x + dx * step / 6, at.y + dy * step / 6)
    send('pointerup', at.x + dx, at.y + dy)
  }, { at, dx, dy })
}

test('the photo fills the screen; the bars float over it and leave after a pause, with a tip only the first time', async ({ page }) => {
  await openPaint(page)
  const [stage, article] = await Promise.all([page.locator('[data-paint-stage]').boundingBox(), paintPage(page).boundingBox()])
  expect(stage).toEqual(article)
  await page.waitForTimeout(2000)
  await expectShown(page)
  await expectHidden(page, 4500)
  await expect(page.locator('p[data-on="true"]', { hasText: /for the controls$/ })).toBeVisible()
  await page.waitForTimeout(500)
  const bars = await page.evaluate(() => ({
    top: document.querySelector('[data-paint-bar="top"]')!.getBoundingClientRect().bottom,
    bottom: document.querySelector('[data-paint-bar="bottom"]')!.getBoundingClientRect().top,
    taps: getComputedStyle(document.querySelector('[data-paint-bar="top"]')!).pointerEvents,
    height: innerHeight,
  }))
  expect(bars.top).toBeLessThanOrEqual(0)
  expect(bars.bottom).toBeGreaterThanOrEqual(bars.height)
  expect(bars.taps).toBe('none')
  await noScrollOrOverflow(page)
  await page.reload()
  await expect(page.getByRole('img', { name: 'Luna reference photo' })).toBeVisible()
  await expectHidden(page)
  await page.waitForTimeout(300)
  await expect(page.locator('p[data-on="true"]', { hasText: /for the controls$/ })).toHaveCount(0)
})

test('a tap on the photo brings the bars back and another tap hides them', async ({ page }) => {
  await openPaint(page)
  await expectHidden(page)
  await tapPhoto(page)
  await expectShown(page)
  await page.waitForTimeout(500)
  await tapPhoto(page)
  await expectHidden(page, 1500)
})

test('dragging, double-tapping or the wheel works the photo and hides the bars, never shows them', async ({ page }) => {
  await openPaint(page)
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await expect(page.locator('[data-paint-hud]')).toHaveAttribute('data-on', 'true')
  await expectShown(page)
  const before = await page.locator('[data-paint-stage] > div').evaluate(node => node.style.transform)
  await dragPhoto(page, 60, 40)
  await expectHidden(page, 500)
  expect(await page.locator('[data-paint-stage] > div').evaluate(node => node.style.transform)).not.toBe(before)

  const at = await photoPoint(page)
  const zoom = await zoomPercent(page)
  if (touch()) {
    // Two real taps can drift past the 280 ms double-tap window on a busy CI machine: send them in the page.
    await page.locator('[data-paint-stage]').evaluate(async (stage, at) => {
      const send = (type: string) => stage.dispatchEvent(new PointerEvent(type, { pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: at.x, clientY: at.y, buttons: type === 'pointerdown' ? 1 : 0, bubbles: true }))
      send('pointerdown'); send('pointerup')
      await new Promise(resolve => setTimeout(resolve, 60))
      send('pointerdown'); send('pointerup')
    }, at)
  } else await page.mouse.dblclick(at.x, at.y)
  await page.waitForTimeout(600)
  await expect(paintPage(page)).toHaveAttribute('data-chrome', 'hidden')
  expect(await zoomPercent(page)).not.toBe(zoom)

  if (!touch()) {
    await tapPhoto(page)
    await expectShown(page)
    await page.mouse.move(at.x, at.y)
    await page.mouse.wheel(0, -300)
    await expectHidden(page, 500)
    await expect(page.locator('[data-paint-hud]')).toHaveAttribute('data-on', 'true')
    await expect(page.locator('[data-paint-hud]')).toHaveAttribute('data-on', 'false', { timeout: 2500 })
  }
})

test('touching the bars keeps them; they leave three seconds after the last touch', async ({ page }) => {
  await openPaint(page)
  for (const name of ['B&W', 'Color', 'Ink']) {
    await page.waitForTimeout(2000)
    await press(page.getByRole('button', { name, exact: true }))
  }
  await restMouseOnPhoto(page)
  await page.waitForTimeout(2300)
  await expectShown(page)
  await expectHidden(page, 3000)
})

test('mouse: pointing at the top or bottom edge brings the bars back and they stay while pointed at', async ({ page }) => {
  test.skip(touch(), 'iPad and phones have no hover')
  await openPaint(page)
  await expectHidden(page)
  const view = page.viewportSize()!
  await page.mouse.move(view.width / 2, view.height / 2)
  await page.waitForTimeout(300)
  await expect(paintPage(page)).toHaveAttribute('data-chrome', 'hidden')
  await page.mouse.move(view.width / 2, 8)
  await expectShown(page)
  await page.mouse.move(view.width / 2 + 4, 30)
  await page.waitForTimeout(4500)
  await expectShown(page)
  await page.mouse.move(view.width / 2, view.height / 2)
  await expectHidden(page, 4500)
  await page.mouse.move(view.width / 3, view.height - 8)
  await expectShown(page)
  // Panning the photo toward an edge is not pointing at it.
  await page.mouse.move(view.width / 2, view.height / 2)
  await expectHidden(page, 4500)
  await dragPhoto(page, 0, -(view.height / 2) + 4, { x: view.width / 2, y: view.height / 2 })
  await page.waitForTimeout(400)
  await expect(paintPage(page)).toHaveAttribute('data-chrome', 'hidden')
})

test('keyboard: Tab brings the hidden bars back, they stay while focused, and nothing scrolls', async ({ page }) => {
  test.skip(touch(), 'keyboard on a desktop browser')
  await openPaint(page)
  await expectHidden(page)
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Back to order AWGREVIEW', exact: true })).toBeFocused()
  await expectShown(page)
  await page.waitForTimeout(4500)
  await expectShown(page)
  const zoom = page.getByRole('button', { name: /^Zoom, \d+%$/ })
  for (let guard = 0; guard < 30 && !(await zoom.evaluate(node => node === document.activeElement)); guard += 1) await page.keyboard.press('Tab')
  await expect(zoom).toBeFocused()
  await noScrollOrOverflow(page)
  await page.keyboard.press('Enter')
  const slider = page.getByRole('slider', { name: 'Zoom', exact: true })
  await expect(slider).toBeFocused()
  for (let step = 0; step < 6; step += 1) await page.keyboard.press('ArrowUp')
  expect(Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(150)
  await page.keyboard.press('Home')
  await expect(slider).toHaveAttribute('aria-valuenow', '100')
  await page.keyboard.press('Escape')
  await expect(slider).toBeHidden()
  await expect(zoom).toBeFocused()
  await noScrollOrOverflow(page)
})

test('the zoom slider pops up from its button, zooms, fits, and keeps the bars while it is open', async ({ page }) => {
  await openPaint(page)
  await press(page.getByRole('button', { name: /^Zoom, \d+%$/ }))
  const slider = page.getByRole('slider', { name: 'Zoom', exact: true })
  await expect(slider).toBeVisible()
  await page.waitForTimeout(400)
  const view = page.viewportSize()!
  const panel = (await page.getByRole('group', { name: 'Zoom controls' }).boundingBox())!
  expect(panel.x).toBeGreaterThanOrEqual(0)
  expect(panel.y).toBeGreaterThanOrEqual(0)
  expect(panel.x + panel.width).toBeLessThanOrEqual(view.width)
  await page.waitForTimeout(4200)
  await expectShown(page)
  const track = (await slider.boundingBox())!
  if (touch()) await page.touchscreen.tap(track.x + track.width / 2, track.y + 10)
  else {
    await page.mouse.move(track.x + track.width / 2, track.y + track.height - 10)
    await page.mouse.down()
    await page.mouse.move(track.x + track.width / 2, track.y + 10, { steps: 5 })
    await page.mouse.up()
  }
  expect(await zoomPercent(page)).toBeGreaterThan(800)
  await expect(page.locator('[data-paint-hud]')).toHaveAttribute('data-on', 'false')
  const high = await zoomPercent(page)
  await press(page.getByRole('button', { name: 'Zoom out', exact: true }))
  expect(await zoomPercent(page)).toBeLessThan(high)
  await press(page.getByRole('button', { name: 'Fit', exact: true }))
  expect(await zoomPercent(page)).toBe(100)
  // The first tap on the photo only closes the slider.
  await tapPhoto(page)
  await expect(slider).toBeHidden()
  await expectShown(page)
})

test('a dialog keeps the bars, and they leave again once it closes', async ({ page }) => {
  await openPaint(page)
  await press(page.getByRole('button', { name: 'Mark finished', exact: true }))
  const dialog = page.getByRole('dialog', { name: /Complete order/ })
  await expect(dialog).toBeVisible()
  await page.waitForTimeout(4500)
  await expectShown(page)
  await press(dialog.getByRole('button', { name: 'Close', exact: true }))
  await expect(dialog).toHaveCount(0)
  await restMouseOnPhoto(page)
  await expectHidden(page, 4500)
})

test('colour, finish, size and the back name read as chips; notes are tagged; nothing is clipped', async ({ page }) => {
  await openPaint(page)
  const facts = page.getByRole('list', { name: 'Ornament', exact: true })
  await expect(facts.getByRole('listitem')).toHaveText(['Red · Shiny', 'Big 10 cm', 'Back LUNA'])
  await expect(facts.locator('[data-color="red"][data-finish="shiny"][data-size="big"]')).toHaveCount(1)
  await expect(topBar(page).getByText('Customer note:', { exact: true })).toBeVisible()
  await expect(topBar(page).getByText('Staff note:', { exact: true })).toBeVisible()
  await expect(topBar(page)).not.toContainText('Alex Review')
  const slot = page.getByRole('link', { name: /^Agenda slot, Paint .*12:00–13:00$/ })
  await expect(slot).toBeVisible()
  if (page.viewportSize()!.width > 420) await expect(slot).toHaveText('12:00–13:00')
  const view = page.viewportSize()!
  const [top, bottom] = await Promise.all([topBar(page).boundingBox(), bottomBar(page).boundingBox()])
  expect(top!.height).toBeLessThan(view.height * 0.6)
  expect(top!.height + bottom!.height).toBeLessThan(view.height * 0.8)
  const clipped = await page.locator('[data-paint-bar] a, [data-paint-bar] button').evaluateAll(nodes => nodes
    .filter(node => !node.closest('[role=toolbar], [role=tablist], [role=group]') && node.checkVisibility())
    .filter(node => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > innerWidth + 0.5).length)
  expect(clipped).toBe(0)
  await noScrollOrOverflow(page)
})

test('a medium matte ornament draws a smaller, flat ball', async ({ page }) => {
  await openPaint(page, { size: 'medium', finish: 'matte', color: 'green', withName: false, backName: '' })
  const facts = page.getByRole('list', { name: 'Ornament', exact: true })
  await expect(facts.getByRole('listitem')).toHaveText(['Green · Matte', 'Medium 8 cm'])
  const ball = facts.locator('[data-color="green"][data-finish="matte"][data-size="medium"] > span')
  const big = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--size-paint-ball-big'))
  expect((await ball.boundingBox())!.width).toBeLessThan(parseFloat(big))
  expect(await ball.evaluate(node => getComputedStyle(node, '::after').content)).toBe('none')
})

test('without a photo the bars stay and the page keeps its plain layout', async ({ page }) => {
  await openPaint(page, { photos: [] })
  await expect(page.getByText('No photos yet. Ask the customer to finish the form.')).toBeVisible()
  await expect(paintPage(page)).not.toHaveAttribute('data-immersive', 'true')
  await page.waitForTimeout(5000)
  await expectShown(page)
  await press(page.getByRole('button', { name: 'Start painting', exact: true }))
  await expect(page.getByRole('button', { name: 'Start painting', exact: true })).toHaveCount(0)
})

test.describe('reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })
  test('the bars appear and leave without sliding', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'one project is enough')
    await openPaint(page)
    expect(await topBar(page).evaluate(node => getComputedStyle(node).transitionDuration)).toBe('0s')
    expect(await bottomBar(page).evaluate(node => getComputedStyle(node).transitionDuration)).toBe('0s')
    await expectHidden(page)
    expect(await topBar(page).evaluate(node => getComputedStyle(node).opacity)).toBe('0')
  })
})
