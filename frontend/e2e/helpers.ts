import { expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { join } from 'node:path'
import { randomFillSync } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'

export const photo = join(import.meta.dirname, 'fixtures/pet.png')

let screenshot: Buffer | undefined
/**
 * A PNG like an iPhone screenshot of a photo (incident of 2026-12-05, IMG_7979.PNG: 1290 x 2796, 16 bits per
 * channel, 12.5 MB). The picture is a soft gradient; the low byte of every sample is noise, as on a real one,
 * so the file cannot shrink below 10 MB.
 */
export function screenshotPng(): Buffer {
  if (screenshot) return screenshot
  const width = 1290, height = 2796, row = 1 + width * 6
  const raw = randomFillSync(Buffer.alloc(row * height))
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0 // filter: none
    for (let x = 0; x < width; x++) {
      const at = y * row + 1 + x * 6
      raw[at] = 60 + Math.round(150 * x / width); raw[at + 2] = 40 + Math.round(180 * y / height); raw[at + 4] = 120
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length)
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, tail])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4)
  header[8] = 16 // bits per channel
  header[9] = 2 // colour type: RGB
  screenshot = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))])
  return screenshot
}
export const next = (page: Page) => page.locator('form').getByRole('button', { name: /^(Weiter|Continue)$/ })
export const mobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024

export async function open(page: Page, locale = 'de') {
  await page.clock.setFixedTime(new Date('2026-11-05T12:00:00Z'))
  await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
  await page.goto('/buy')
  await expect(page.locator('fieldset[id^="color-"]')).toBeVisible()
}
export async function choose(page: Page, color = /^(Rot|Red)$/, finish = /^(Glänzend|Shiny)$/, size: RegExp | null = /^(Groß|Big) 10 cm/) {
  for (const name of [size, color, finish]) {
    if (!name) continue
    const radio = page.getByRole('radio', { name })
    // A newly added or selected ornament's editor slides in. Clicking during that entrance makes
    // Playwright retry with forced block:'start' scrolling, which parks the chip under the
    // multi-ornament strip that appears one frame later and takes the pointerup. Wait it out.
    await radio.evaluate(node => Promise.all(document.getAnimations().filter(animation => {
      const effect = animation.effect
      return animation.playState === 'running' && effect instanceof KeyframeEffect && effect.target?.contains(node)
        && Number.isFinite(effect.getComputedTiming().endTime)
    }).map(animation => animation.finished.catch(() => {}))))
    await radio.locator('..').click()
    await expect(radio).toBeChecked()
  }
}
export async function chooseFirstDate(page: Page) {
  await expect(page.locator('#buy-date')).toBeVisible()
}
export async function pet(page: Page, name = 'Luna') {
  // There is no pet-name field: a name is only asked for when it is painted on the back.
  void name
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.locator('img[alt^="Foto 1"], img[alt^="Photo 1"]')).toBeVisible()
}
export async function delivery(page: Page) {
  await next(page).click()
  await expect(page.locator('#buy-date')).toBeVisible()
  await chooseFirstDate(page)
  await page.locator('#buy-name').fill('Alex Example')
  await page.locator('#buy-email').fill('alex@example.com')
  await page.locator('#buy-phone').fill('123456789')
  await page.locator('#buy-line1').fill('Hauptstraße 1')
  await page.locator('#buy-postal').fill('1010')
  await page.locator('#buy-city').fill('Wien')
}
export async function review(page: Page) { await delivery(page); await next(page).click(); await expect(page.locator('#buy-terms')).toBeVisible() }
export async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()
  expect(results.violations).toEqual([])
}

export async function expectDocumentScroll(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const shell = document.querySelector<HTMLElement>('[data-public-shell]')!
    const scroller = document.scrollingElement!
    const style = getComputedStyle(shell)
    return scroller === document.documentElement && style.overflowY === 'visible'
      && shell.scrollTop === 0 && scroller.scrollWidth <= scroller.clientWidth
      && shell.scrollWidth <= shell.clientWidth
  })).toBe(true)
}

/** The action row is in normal flow at the card's end on every viewport, and focus stays visible. */
export async function expectActionClearance(page: Page) {
  await expectDocumentScroll(page)
  await expect.poll(() => page.locator('[data-public-actions]').evaluate(bar => {
    const card = bar.closest('[data-public-page]')!.getBoundingClientRect()
    const actions = bar.getBoundingClientRect()
    const viewport = window.visualViewport
    const top = viewport?.offsetTop ?? 0
    const bottom = top + (viewport?.height ?? innerHeight)
    const active = document.activeElement
    const rect = active?.getBoundingClientRect()
    const visibleFocus = !active || active === document.body || !rect || (rect.top >= top && rect.bottom <= bottom)
    const atCardEnd = actions.left >= card.left - 0.5 && actions.right <= card.right + 0.5 && actions.bottom <= card.bottom + 0.5
    return getComputedStyle(bar).position === 'static' && atCardEnd && visibleFocus
  })).toBe(true)
}
