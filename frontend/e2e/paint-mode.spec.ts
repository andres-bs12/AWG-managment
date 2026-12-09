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
  if (ornament.photos.length) await expect(page.getByRole('img', { name: 'Luna reference photo' })).toBeVisible({ timeout: 15_000 })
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
/** Starts recording whether the bars show at any moment from now on, however briefly. */
async function watchForShown(page: Page) {
  await paintPage(page).evaluate(node => {
    const win = window as unknown as { __barsShown: boolean }
    win.__barsShown = false
    new MutationObserver(() => { if (node.getAttribute('data-chrome') === 'shown') win.__barsShown = true }).observe(node, { attributes: true, attributeFilter: ['data-chrome'] })
  })
  return () => page.evaluate(() => (window as unknown as { __barsShown: boolean }).__barsShown)
}
/** Two presses on the photo sent in the page, so the delays are exact even on a busy machine. */
function doubleTapInPage(page: Page, at: { x: number; y: number }, gapMs: number, holdMs: number) {
  return page.locator('[data-paint-stage]').evaluate(async (stage, { at, gapMs, holdMs }) => {
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
    const send = (type: string) => stage.dispatchEvent(new PointerEvent(type, { pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: at.x, clientY: at.y, buttons: type === 'pointerdown' ? 1 : 0, bubbles: true }))
    send('pointerdown'); send('pointerup')
    await wait(gapMs)
    send('pointerdown')
    await wait(holdMs)
    send('pointerup')
  }, { at, gapMs, holdMs })
}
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
  await expectHidden(page, 6000)
  const tip = page.locator('p[data-on]', { hasText: /for the controls$/ })
  await expect(tip).toHaveAttribute('data-on', 'true')
  const tipText = await tip.textContent()
  await expect.poll(() => page.evaluate(() => ({
    top: document.querySelector('[data-paint-bar="top"]')!.getBoundingClientRect().bottom <= 0,
    bottom: document.querySelector('[data-paint-bar="bottom"]')!.getBoundingClientRect().top >= innerHeight,
    taps: getComputedStyle(document.querySelector('[data-paint-bar="top"]')!).pointerEvents,
  }))).toEqual({ top: true, bottom: true, taps: 'none' })
  await noScrollOrOverflow(page)
  // Bringing the bars back puts the tip away at once, and its words do not change while it fades.
  await tapPhoto(page)
  await expectShown(page)
  await expect(tip).toHaveAttribute('data-on', 'false')
  await expect(tip).toHaveText(tipText!)
  await page.reload()
  await expect(page.getByRole('img', { name: 'Luna reference photo' })).toBeVisible()
  await expectHidden(page)
  await page.waitForTimeout(300)
  await expect(tip).toHaveAttribute('data-on', 'false')
})

test('a tap on the photo brings the bars back and another tap hides them', async ({ page }) => {
  await openPaint(page)
  await expectHidden(page)
  await tapPhoto(page)
  await expectShown(page)
  await page.waitForTimeout(500)
  await tapPhoto(page)
  // Sooner than the 2.5 s left on the idle timer: the tap hid them.
  await expectHidden(page, 2000)
})

test('dragging, double-tapping or the wheel works the photo and hides the bars, never shows them', async ({ page }) => {
  await openPaint(page)
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await expect(page.locator('[data-paint-hud]')).toHaveAttribute('data-on', 'true')
  await expectShown(page)
  const before = await page.locator('[data-paint-stage] > div').evaluate(node => node.style.transform)
  await dragPhoto(page, 60, 40)
  await expectHidden(page, 1500)
  expect(await page.locator('[data-paint-stage] > div').evaluate(node => node.style.transform)).not.toBe(before)

  const at = await photoPoint(page)
  const zoom = await zoomPercent(page)
  const everShown = await watchForShown(page)
  if (touch()) await doubleTapInPage(page, at, 60, 0)
  else await page.mouse.dblclick(at.x, at.y)
  await page.waitForTimeout(600)
  await expect(paintPage(page)).toHaveAttribute('data-chrome', 'hidden')
  expect(await zoomPercent(page)).not.toBe(zoom)
  // A slow double tap: the second finger lands 200 ms after the first lifts and stays down 150 ms,
  // longer than the single tap's wait. The bars must not flash in between, and it still zooms.
  const zoomed = await zoomPercent(page)
  await doubleTapInPage(page, at, 200, 150)
  await page.waitForTimeout(600)
  expect(await zoomPercent(page)).not.toBe(zoomed)
  expect(await everShown()).toBe(false)

  if (!touch()) {
    await tapPhoto(page)
    await expectShown(page)
    await page.mouse.move(at.x, at.y)
    await page.mouse.wheel(0, -300)
    await expectHidden(page, 1500)
    await expect(page.locator('[data-paint-hud]')).toHaveAttribute('data-on', 'true')
    await expect(page.locator('[data-paint-hud]')).toHaveAttribute('data-on', 'false', { timeout: 2500 })
  }
})

test('touching the bars keeps them; they leave three seconds after the last touch', async ({ page }) => {
  await openPaint(page)
  // Three touches 2 s apart: past the 4 s first pause, so each touch restarted the timer.
  for (const name of ['B&W', 'Color', 'Ink']) {
    await page.waitForTimeout(2000)
    await press(page.getByRole('button', { name, exact: true }))
  }
  await restMouseOnPhoto(page)
  await page.waitForTimeout(1200)
  await expectShown(page)
  await expectHidden(page, 4500)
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

test('mouse: resting in the edge band above a short bar brings the bars back but does not hold them', async ({ page }) => {
  test.skip(touch(), 'iPad and phones have no hover')
  await openPaint(page)
  const view = page.viewportSize()!
  const barHeight = await bottomBar(page).evaluate(node => (node as HTMLElement).offsetHeight)
  test.skip(barHeight >= 63, 'the bar fills the whole edge band here')
  await page.mouse.move(view.width / 2, view.height / 2)
  await expectHidden(page)
  await page.mouse.move(view.width / 2, view.height - 63)
  await expectShown(page)
  await expectHidden(page, 4500)
})

test('the slider closes on a click on the photo even when its own close lands first, and the bars stay', async ({ page }) => {
  test.skip(touch(), 'hover opens the slider with a mouse only')
  await openPaint(page)
  await page.getByRole('button', { name: /^Zoom, \d+%$/ }).hover()
  const slider = page.getByRole('slider', { name: 'Zoom', exact: true })
  await expect(slider).toBeVisible()
  const at = await photoPoint(page)
  await page.mouse.move(at.x, at.y)
  await page.waitForTimeout(200)
  await page.mouse.click(at.x, at.y)
  await page.waitForTimeout(600)
  await expect(slider).toBeHidden()
  await expectShown(page)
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
  // A press inside the open control on something that takes no focus (as every button in Safari)
  // moves focus nowhere: it must not close the slider or swallow the press.
  await page.keyboard.press('Enter')
  await expect(slider).toBeFocused()
  const panel = (await page.getByRole('group', { name: 'Zoom controls' }).boundingBox())!
  await page.mouse.click(panel.x + panel.width / 2, panel.y + 3)
  await page.waitForTimeout(600)
  await expect(slider).toBeVisible()
  await page.getByRole('button', { name: 'Fit', exact: true }).click()
  await expect(slider).toBeVisible()
  await page.keyboard.press('Escape')
  // Tabbing out of the open slider closes it, so it cannot hold the bars.
  await page.keyboard.press('Enter')
  await expect(slider).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Fit', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(slider).toBeHidden()
})

test('keyboard: a focused button that goes away (Start painting) does not pin the bars', async ({ page }) => {
  test.skip(touch(), 'keyboard on a desktop browser')
  await openPaint(page)
  const start = page.getByRole('button', { name: 'Start painting', exact: true })
  for (let guard = 0; guard < 10 && !(await start.evaluate(node => node === document.activeElement)); guard += 1) await page.keyboard.press('Tab')
  await expect(start).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(start).toHaveCount(0)
  await restMouseOnPhoto(page)
  await expectHidden(page)
})

test('a screen reader reaching a hidden bar brings it back: focus without a keyboard, and a click without a press', async ({ page }) => {
  await openPaint(page)
  await expectHidden(page)
  await page.getByRole('button', { name: 'Mark finished', exact: true }).evaluate(node => (node as HTMLElement).focus())
  await expectShown(page)
  await page.waitForTimeout(4500)
  await expectShown(page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await restMouseOnPhoto(page)
  await expectHidden(page)
  // Activating the zoom button the way VoiceOver does (a click with no pointer press) shows the bars
  // and the slider together, never the slider alone over hidden bars.
  await page.getByRole('button', { name: /^Zoom, \d+%$/ }).evaluate(node => (node as HTMLElement).click())
  await expectShown(page)
  await expect(page.getByRole('slider', { name: 'Zoom', exact: true })).toBeVisible()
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
    // Released on the slider, which pops up outside its button's box: it must stay open.
    await page.waitForTimeout(600)
    await expect(slider).toBeVisible()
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
