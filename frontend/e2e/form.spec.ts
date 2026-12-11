import { readFile } from 'node:fs/promises'
import type { CustomerFormView, OrderItem } from '../src/domain/types'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { axe, photo, screenshotPng } from './helpers'

// Real seed token: seed.ts ord-wait / orn-wait (big red shiny, name bought, no photo, pickup Sat 28 Nov 18:00).
// Every browser context starts isolated.
const token = 'frm-wait'
// One screen and one button: it sends straight away.
const send = (page: Page) => page.locator('form button[type="submit"]')
const sendName = { de: 'An die Werkstatt senden', en: 'Send to the workshop' } as const
const saved = { de: 'Danke! Deine Angaben sind gespeichert.', en: 'Thank you! Your details are saved.' } as const
const reloadNote = 'Bitte füge die Fotos noch einmal hinzu.'

async function openForm(page: Page, locale: 'de' | 'en' = 'de', formToken = token) {
  await page.clock.setFixedTime(new Date('2026-11-05T12:00:00Z'))
  await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
  await page.goto(`/form/${formToken}`)
  await loaded(page)
}
/** The form is on screen: its title (the form heading) and the send button. */
async function loaded(page: Page) {
  await expect(page.locator('#form-heading')).toBeVisible()
  await expect(send(page)).toBeVisible()
}
async function fillForm(page: Page) {
  await page.locator('input[type="file"]').setInputFiles(photo)
  await expect(page.getByRole('img', { name: /(?:Foto|Photo) 1 (?:von|of)/ })).toBeVisible()
  await page.locator('input[id^="back-"]').fill('Luna')
  await expect(page.getByRole('img', { name: /(?:Foto|Photo) 1 (?:von|of) Luna/ })).toBeVisible()
  await page.locator('#form-name').fill('Test Customer')
  await page.locator('#form-email').fill('test@example.com')
  await page.locator('#form-phone').fill('+43 660 1234567')
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => {
    const scroller = document.querySelector('main')?.parentElement
    return document.documentElement.scrollWidth <= innerWidth && (!scroller || scroller.scrollWidth <= scroller.clientWidth)
  })).toBe(true)
}
async function expectFocus(page: Page) {
  const control = page.locator(':focus')
  await expect(control).toBeVisible()
  await expect(control).toBeInViewport({ ratio: 1 })
  await expect.poll(() => control.evaluate(node => {
    const css = getComputedStyle(node)
    const rect = node.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return { ring: css.boxShadow !== 'none' || (css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0), uncovered: !!hit && (node === hit || node.contains(hit) || !!node.closest('label')?.contains(hit) || (hit instanceof HTMLInputElement && hit.type === 'file' && hit.parentElement === node.parentElement)) }
  })).toEqual({ ring: true, uncovered: true })
}
async function tabTo(page: Page, target: Locator) {
  for (let count = 0; count < 45; count++) {
    if (await target.evaluate(node => node === document.activeElement)) { await expectFocus(page); return }
    await page.keyboard.press('Tab'); await expectFocus(page)
  }
  throw new Error('Could not reach the form control by keyboard')
}
async function savedOnTrack(page: Page, locale: 'de' | 'en' = 'de', code = 'AWG0000') {
  await expect(page).toHaveURL(new RegExp(`/track/${code}(\\?staff=1)?$`))
  await expect(page.getByRole('status').filter({ hasText: saved[locale] })).toBeVisible()
}
/** Swap the mock form source for one that edits the view, then open another token without reloading the module. */
async function openPatched(page: Page, formToken: string, patch: string) {
  await page.evaluate(async ({ formToken, patch }) => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    // Keep the real source once, so a second patch replaces the first instead of stacking on it.
    const store = window as unknown as { realGetForm?: typeof api.forms.getForm }
    store.realGetForm ??= api.forms.getForm
    const original = store.realGetForm!
    // Leave the form first so the next one mounts fresh, even for the same link.
    history.pushState({}, '', '/impressum')
    dispatchEvent(new PopStateEvent('popstate'))
    while (document.getElementById('form-heading')) await new Promise(resolve => setTimeout(resolve, 20))
    const edit = new Function('view', patch) as (view: CustomerFormView) => CustomerFormView
    api.forms.getForm = async (value: string) => edit(structuredClone(await original(value)))
    history.pushState({}, '', `/form/${formToken}`)
    dispatchEvent(new PopStateEvent('popstate'))
  }, { formToken, patch })
  await expect(page).toHaveURL(new RegExp(`/form/${formToken}$`))
  await loaded(page)
}
const checklist = (page: Page) => page.locator('form li[data-done]')
const photoTask = (page: Page) => checklist(page).filter({ has: page.locator('[id^="photos-block-"]') })
const nameTask = (page: Page) => checklist(page).filter({ has: page.locator('input[id^="back-"]') })
const contactTask = (page: Page) => page.locator('form [data-done]').filter({ has: page.locator('#form-name') })
/** The closed line: the small ornament with its label ("Schon gewählt") and the facts below it. */
const chosenLine = (page: Page, label = /^(Schon gewählt|Already chosen)$/) => page.locator('[data-form-chosen]').filter({ has: page.getByText(label) })
const agreedBlock = (page: Page) => page.getByText('Schon vereinbart', { exact: true }).locator('..')

for (const locale of ['de', 'en'] as const) {
  test(`mock QR happy path on one screen, exact saved details and axe (${locale})`, async ({ page }) => {
    await openForm(page, locale)
    // The phone keeps its link from the first opening, marked as not sent (owner, 2026-12-06).
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('awg-form-token:AWG0000')))!)).toEqual({ token, savedAt: Date.parse('2026-11-05T12:00:00Z'), sent: false, seenAt: Date.parse('2026-11-05T12:00:00Z') })
    // Nothing takes the focus on load: the customer starts reading at the top.
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    // The short visible title is the form's heading and names the browser tab.
    await expect(page.getByRole('heading', { level: 1 })).toHaveAttribute('id', 'form-heading')
    await expect(page.locator('#form-heading')).toHaveText(locale === 'de' ? 'Deine Bestellung' : 'Your order')
    await expect(page).toHaveTitle(locale === 'de' ? 'Deine Bestellung · ArtWithGab' : 'Your order · ArtWithGab')
    await expect(page.locator('main header h1 + *')).toHaveText(locale === 'de'
      ? 'Danke für deine Bestellung! Damit ich dein Tier malen kann, brauche ich nur noch ein paar Angaben von dir.'
      : 'Thank you for your order! To paint your pet, I just need a few details from you.')
    // Each empty field shows an example; the label stays the label.
    await expect(page.locator('input[id^="back-"]')).toHaveAttribute('placeholder', locale === 'de' ? 'z. B. LUNA' : 'e.g. LUNA')
    await expect(page.locator('#form-name')).toHaveAttribute('placeholder', locale === 'de' ? 'z. B. Anna Huber' : 'e.g. Anna Huber')
    await expect(page.locator('#form-email')).toHaveAttribute('placeholder', locale === 'de' ? 'name@beispiel.at' : 'name@example.com')
    await expect(page.locator('#form-phone')).toHaveAttribute('placeholder', '+43 660 1234567')
    await axe(page); await noOverflow(page)
    const before = await page.evaluate(async formToken => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      return api.forms.getForm(formToken)
    }, token)
    await fillForm(page)
    // The optional note is the last field: open, labelled in words and with an example of what to write.
    const note = page.getByLabel(locale === 'de' ? 'Notiz für Gaby (optional)' : 'Note for Gaby (optional)', { exact: true })
    await expect(note).toBeVisible()
    await expect(page.locator('form details')).toHaveCount(0)
    await expect(note).toHaveAttribute('placeholder', locale === 'de' ? 'z. B. Bitte mit dem roten Halsband malen.' : 'e.g. Please show her red collar.')
    expect(await note.evaluate(node => {
      const fields = [...document.querySelectorAll('form input:not([type="file"]), form textarea')]
      return fields.indexOf(node) === fields.length - 1
    })).toBe(true)
    await note.fill('Please keep the white patch.')
    await expect(page.locator('[data-preview="static"]')).toHaveCount(1)
    await expect(page.locator('[data-preview] image')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Stripe|bezahlen|pay/i })).toHaveCount(0)
    await expect(send(page)).toHaveText(sendName[locale])
    await axe(page); await noOverflow(page)
    // The single button sends straight away and Track confirms the save once.
    await send(page).click()
    await savedOnTrack(page, locale)
    // Let the Track card finish its entrance before checking contrast.
    await page.locator('section[aria-live]').evaluate(card => Promise.all(card.getAnimations().map(animation => animation.finished)))
    await axe(page); await noOverflow(page)
    const after = await page.evaluate(async formToken => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      return { view: await api.forms.getForm(formToken), draft: sessionStorage.getItem(`awg-form-draft:${formToken}`), saved: JSON.parse(localStorage.getItem('awg-form-token:AWG0000') ?? 'null') }
    }, token)
    expect(after.draft).toBeNull()
    expect(after.saved).toEqual({ token, savedAt: Date.parse('2026-11-05T12:00:00Z'), sent: true, seenAt: Date.parse('2026-11-05T12:00:00Z') })
    expect(after.view.customer).toMatchObject({ name: 'Test Customer', email: 'test@example.com', phone: '+43 660 1234567' })
    expect(after.view.item).toMatchObject({ id: before.item.id, petName: 'Luna', backName: 'LUNA', withName: before.item.withName, note: 'Please keep the white patch.', formComplete: true })
    expect(after.view.item.photos).toHaveLength(1)
    expect([after.view.item.color, after.view.item.finish, after.view.total, after.view.paymentState, after.view.handoffs]).toEqual([before.item.color, before.item.finish, before.total, before.paymentState, before.handoffs])
  })

  test(`validation summary lists the photo first, links to associated errors and preserves input (${locale})`, async ({ page }) => {
    await openForm(page, locale)
    for (const id of ['form-name', 'form-email', 'form-phone']) await page.locator(`#${id}`).fill('')
    await send(page).click()
    // Photos come before the name on screen, so the photo problem is reported and focused first.
    await expect(page.locator('button[id^="photos-"]')).toBeFocused()
    await expect(page).toHaveURL(new RegExp(`/form/${token}$`))
    const summary = page.getByRole('alert')
    await expect(summary).toContainText(locale === 'de' ? 'Bitte prüfe die markierten Felder.' : 'Please check the highlighted fields.')
    await expect(summary.getByRole('link')).toHaveCount(5)
    await expect(summary.getByRole('link').first()).toHaveText(locale === 'de' ? 'Füge mindestens ein Foto hinzu.' : 'Add at least one photo.')
    await expect(summary.getByRole('link').nth(1)).toHaveText(locale === 'de' ? 'Gib den Namen für die Rückseite ein.' : 'Enter the name for the back.')
    await expect(page.locator('[id^="photos-"][id$="-error"]')).toBeVisible()
    await expect(page.locator('[id^="back-"][id$="-error"]')).toBeVisible()
    await axe(page); await noOverflow(page)
    await summary.getByRole('link').filter({ hasText: /e-?mail/i }).click()
    await expect(page.locator('#form-email')).toBeFocused()
    await expect(page.locator('#form-email')).toHaveAttribute('aria-describedby', /form-email-error/)
    await page.locator('#form-email').fill('incorrect'); await page.locator('#form-email').blur()
    await expect(page.locator('#form-email-error')).toBeVisible()
    await expect(page.locator('#form-email')).toHaveValue('incorrect')
    await fillForm(page); await send(page).click()
    await savedOnTrack(page, locale)
  })

  test(`the add-photo button is inside the first screen of a 375x812 phone (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openForm(page, locale)
    const add = page.locator('button[id^="photos-"]')
    await expect(add).toHaveAttribute('data-labelled', 'true')
    const geometry = await add.evaluate(node => ({ scroll: window.scrollY, top: node.getBoundingClientRect().top, height: innerHeight }))
    expect(geometry.scroll).toBe(0)
    expect(geometry.top).toBeGreaterThanOrEqual(0)
    expect(geometry.top).toBeLessThan(geometry.height)
    // A divider separates the settled box from the fields below it.
    expect(await page.locator('[data-form-ornament] ul').evaluate(node => getComputedStyle(node).borderTopWidth)).toBe('1px')
    // No box and no checklist indent around the ornament: its controls and the contact fields get the width.
    for (const control of [page.locator('input[id^="back-"]'), page.locator('#form-name'), page.locator('#form-email'), page.locator('#form-phone')]) {
      expect((await control.boundingBox())!.width).toBeGreaterThanOrEqual(305)
    }
    await noOverflow(page)
  })
}

test('the closed "already chosen" line: label and facts on one line, nothing to choose', async ({ page }) => {
  await openForm(page)
  const line = chosenLine(page)
  await expect(line).toHaveCount(1)
  await expect(line).toBeVisible()
  await expect(line.locator('[data-preview="static"]')).toHaveCount(1)
  // Size first because this order has one, then colour, finish and the bought name, on one line.
  await expect(line.getByText(/^Groß 10 cm · Rot · Glänzend · Mit Namen$/)).toHaveCount(1)
  await expect(line.locator('input, select, textarea, button, [role="radio"], [role="radiogroup"]')).toHaveCount(0)
  await expect(page.locator('input[value="red"], input[value="shiny"], input[type="radio"]')).toHaveCount(0)
  // It is the only box on the page: the line has a border, the ornament section around it does not.
  expect(await line.evaluate(node => parseFloat(getComputedStyle(node).borderTopWidth))).toBeGreaterThan(0)
  expect(await page.locator('[data-form-ornament]').evaluate(node => ['Top', 'Right', 'Bottom', 'Left'].map(side => parseFloat(getComputedStyle(node).getPropertyValue(`border-${side.toLowerCase()}-width`))))).toEqual([0, 0, 0, 0])
  // One ornament: one section straight on the page, with no heading of its own.
  await expect(page.locator('[data-form-ornament]')).toHaveCount(1)
  // The only h2 is the hidden one that keeps the outline h1 → h2 → h3.
  await expect(page.locator('form h2')).toHaveCount(1)
  await expect(page.locator('form h2')).toHaveClass(/visually-hidden/)
  // An order without a size says only what it has.
  await openPatched(page, 'frm-abs103', 'view.item = { ...view.item, size: undefined }; if (view.items) view.items = view.items.map(item => ({ ...item, size: undefined })); return view')
  await expect(chosenLine(page).getByText(/^Rot · Glänzend · Mit Namen$/)).toHaveCount(1)
  await expect(chosenLine(page)).not.toContainText(/10 cm|8 cm/)
  await axe(page); await noOverflow(page)
})

test('"Already agreed" shows the pickup or Post line, never a price, discount, total or payment state', async ({ page }) => {
  await openForm(page)
  const agreed = agreedBlock(page)
  await expect(agreed).toBeVisible()
  await expect(agreed).toContainText('Rathausplatz')
  await expect(agreed).toContainText(/Sa\.?,? 28\. Nov/)
  await expect(agreed).toContainText('18:00')
  // It sits after the contact block, near the end of the form.
  expect(await agreed.evaluate(node => !!(document.getElementById('form-phone')!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true)
  await expect(page.locator('form')).not.toContainText('€')
  await expect(page.locator('form')).not.toContainText(/Gesamtbetrag|Rabatt|Zahlung|Bezahlt|Anzahlung/)
  // A Post order with a stall discount shows the Post line with its estimated arrival, and still no money.
  await openPatched(page, 'frm-abs103', "view.handoffs = [{ kind: 'post', arrivalFrom: '2026-12-09', arrivalTo: '2026-12-10' }]; view.discount = 10; return view")
  await expect(agreedBlock(page)).toContainText('Versand per Post')
  await expect(agreedBlock(page)).toContainText('Zustellung voraussichtlich')
  await expect(agreedBlock(page)).toContainText(/9\./)
  await expect(page.locator('form')).not.toContainText(/€|Rabatt|Gesamtbetrag|Zahlung/)
  await axe(page); await noOverflow(page)
})

test('the checklist marks turn done as the photo, the name and the contact are filled in, and back when emptied', async ({ page }) => {
  await openForm(page)
  // Photos first, then the bought name; contact is its own block.
  await expect(checklist(page)).toHaveCount(2)
  await expect(checklist(page).first().locator('[id^="photos-block-"]')).toHaveCount(1)
  await expect(photoTask(page)).toHaveAttribute('data-done', 'false')
  await expect(nameTask(page)).toHaveAttribute('data-done', 'false')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'false')
  // No indent and no marks beside the labels: a field that is filled in correctly turns green itself.
  const plain = (task: Locator) => task.evaluate(node => ({ indent: getComputedStyle(node).paddingInlineStart, before: getComputedStyle(node, '::before').content, after: getComputedStyle(node, '::after').content }))
  for (const task of [photoTask(page), nameTask(page), contactTask(page)]) expect(await plain(task)).toEqual({ indent: '0px', before: 'none', after: 'none' })
  const green = (field: Locator) => field.evaluate(node => [getComputedStyle(node).borderTopColor, getComputedStyle(node).backgroundColor])
  const SUCCESS = ['rgb(20, 85, 58)', 'rgb(233, 244, 238)']
  await page.locator('input[type="file"]').setInputFiles(photo)
  await expect(photoTask(page)).toHaveAttribute('data-done', 'true')
  expect(await plain(photoTask(page))).toEqual({ indent: '0px', before: 'none', after: 'none' })
  // The default letter limit is 10: a ten-letter name is complete.
  const back = page.locator('input[id^="back-"]')
  await expect(back).toHaveAttribute('maxlength', '10')
  await expect(page.locator('form')).toContainText('Max. 10 Buchstaben')
  await expect(back).not.toHaveAttribute('data-valid', /.*/)
  await back.fill('Maximilian')
  await expect(nameTask(page)).toHaveAttribute('data-done', 'true')
  await expect(back).toHaveAttribute('data-valid', 'true')
  await expect.poll(() => green(back)).toEqual(SUCCESS)
  await back.fill('')
  await expect(nameTask(page)).toHaveAttribute('data-done', 'false')
  await expect(back).not.toHaveAttribute('data-valid', /.*/)
  await back.fill('Luna')
  await expect(nameTask(page)).toHaveAttribute('data-done', 'true')
  // The seeded walk-in has email and phone (already green) but no name yet.
  await expect(page.locator('#form-email')).toHaveAttribute('data-valid', 'true')
  await expect(page.locator('#form-name')).not.toHaveAttribute('data-valid', /.*/)
  await page.locator('#form-name').fill('Test Customer')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'true')
  await expect.poll(() => green(page.locator('#form-name'))).toEqual(SUCCESS)
  // Owner, 2026-12-11: no tick inside a valid field (customers tapped it); the colour alone says it, and turning
  // valid does not change the field's size.
  expect(await page.locator('#form-name').evaluate(node => getComputedStyle(node.closest('[data-field-control]')!, '::after').content)).toBe('none')
  expect(await back.evaluate(node => getComputedStyle(node.closest('[data-field-control]')!, '::after').content)).toBe('none')
  const sized = async (field: Locator) => { const box = (await field.boundingBox())!; return [Math.round(box.width), Math.round(box.height)] }
  const validSize = await sized(page.locator('#form-name'))
  await page.locator('#form-name').fill('')
  await expect(page.locator('#form-name')).not.toHaveAttribute('data-valid', /.*/)
  expect(await sized(page.locator('#form-name'))).toEqual(validSize)
  await page.locator('#form-name').fill('Test Customer')
  await page.locator('#form-email').fill('')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'false')
  await page.locator('#form-email').fill('not-an-email')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'false')
  await expect(page.locator('#form-email')).not.toHaveAttribute('data-valid', /.*/)
  await page.locator('#form-email').fill('test@example.com')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'true')
  await expect(page.locator('#form-email')).toHaveAttribute('data-valid', 'true')
  await page.getByRole('button', { name: /^Foto .+ entfernen$/ }).click()
  await expect(photoTask(page)).toHaveAttribute('data-done', 'false')
  await axe(page)
})

test('the add-photo tile is a square like a photo, says so in words, and keeps both after the first photo', async ({ page }) => {
  await openForm(page)
  const add = page.locator('button[id^="photos-"]')
  await expect(add).toHaveAccessibleName('Foto hinzufügen, 0 von 6')
  await expect(add).toHaveAttribute('data-labelled', 'true')
  await expect(add).toContainText('Foto hinzufügen')
  // Bigger than the shop's 76 px tile: older customers tap it on a phone.
  const empty = (await add.boundingBox())!
  expect(Math.round(empty.width)).toBe(104)
  expect(Math.round(empty.height)).toBe(104)
  await page.locator('input[type="file"]').setInputFiles(photo)
  const picture = page.getByRole('img', { name: /^Foto 1 von/ })
  await expect(picture).toBeVisible()
  await expect(add).toHaveAccessibleName('Foto hinzufügen, 1 von 6')
  await expect(add).toContainText('Foto hinzufügen')
  // The photo and the add tile beside it are the same square.
  const [shot, tile] = [(await picture.boundingBox())!, (await add.boundingBox())!]
  expect([Math.round(shot.width), Math.round(shot.height)]).toEqual([104, 104])
  expect([Math.round(tile.width), Math.round(tile.height)]).toEqual([104, 104])
  await axe(page); await noOverflow(page)
  // At 200% text the tile grows with its label instead of letting the words spill out of a fixed square.
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  const grown = await add.evaluate(node => ({ width: node.getBoundingClientRect().width, fits: node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight }))
  expect(Math.round(grown.width)).toBe(208)
  expect(grown.fits).toBe(true)
})

test('the whole form reads one step larger than the shop: 18px text and controls, 16px hints', async ({ page }) => {
  await openForm(page)
  const size = (selector: string) => page.locator(selector).first().evaluate(node => getComputedStyle(node).fontSize)
  expect(await size('main header h1 + * p')).toBe('18px')
  expect(await size('label[for="form-name"]')).toBe('18px')
  expect(await size('#form-name')).toBe('18px')
  expect(await size('form textarea')).toBe('18px')
  expect(await size('form button[type="submit"]')).toBe('18px')
  expect(await size('[id$="-hint"]')).toBe('16px')
  await noOverflow(page)
  // The shop keeps its own scale.
  await page.goto('/buy')
  await expect(page.locator('#buy-heading')).toBeVisible()
  expect(await page.locator('main header h1 + * p').first().evaluate(node => getComputedStyle(node).fontSize)).toBe('16px')
})

for (const locale of ['de', 'en'] as const) test(`the lead thanks for the order and asks for the details, and says it has everything once the form was sent (${locale})`, async ({ page }) => {
  await openForm(page, locale)
  const lead = page.locator('main header h1 + *')
  await expect(lead).toHaveText(locale === 'de'
    ? 'Danke für deine Bestellung! Damit ich dein Tier malen kann, brauche ich nur noch ein paar Angaben von dir.'
    : 'Thank you for your order! To paint your pet, I just need a few details from you.')
  await fillForm(page)
  await send(page).click()
  await savedOnTrack(page, locale)
  // Opening the same link again: the details are saved and can still be changed before painting starts.
  await page.goto(`/form/${token}`)
  await loaded(page)
  await expect(lead).toHaveText(locale === 'de'
    ? 'Danke, ich habe alles! Du kannst es noch ändern, bis ich mit dem Malen beginne.'
    : 'Thank you, I have everything! You can still change it until I start painting.')
  await expect(page.locator('input[id^="back-"]')).toHaveValue('LUNA')
  await expect(photoTask(page)).toHaveAttribute('data-done', 'true')
  await expect(page.locator('main')).not.toContainText(locale === 'de' ? 'brauche ich nur noch' : 'I just need')
  // Taking the photo away means something is missing again: the lead stops saying "I have everything".
  await page.getByRole('button', { name: locale === 'de' ? /^Foto .+ entfernen$/ : /^Remove photo/ }).click()
  await expect(lead).toContainText(locale === 'de' ? 'brauche ich nur noch' : 'I just need')
})

test('title and lead are the same short, friendly text for one or several ornaments, with or without a name', async ({ page }) => {
  await openForm(page)
  const lead = page.locator('main header h1 + *')
  const cases: [string, string][] = [
    ['view.item = { ...view.item, withName: false }; view.items = [view.item]; view.alreadySubmitted = false; return view', 'Danke für deine Bestellung! Damit ich dein Tier malen kann, brauche ich nur noch ein paar Angaben von dir.'],
    ["view.items = [view.item, { ...view.item, id: 'orn-second', withName: false }]; view.alreadySubmitted = false; return view", 'Danke für deine Bestellung! Damit ich dein Tier malen kann, brauche ich nur noch ein paar Angaben von dir.'],
    ['view.alreadySubmitted = true; return view', 'Danke, ich habe alles! Du kannst es noch ändern, bis ich mit dem Malen beginne.'],
  ]
  for (const [patch, text] of cases) {
    await openPatched(page, 'frm-abs103', patch)
    await expect(page.locator('#form-heading')).toHaveText('Deine Bestellung')
    await expect(lead).toHaveText(text)
  }
})

test('one screen, one button: no stepper, no Weiter or Zurück, and a valid form sends', async ({ page }) => {
  await openForm(page)
  await expect(page.locator('form button[type="submit"], form input[type="submit"]')).toHaveCount(1)
  await expect(send(page)).toHaveText('An die Werkstatt senden')
  await expect(page.getByRole('navigation', { name: /Schritt|Step/ })).toHaveCount(0)
  await expect(page.locator('form nav, form ol')).toHaveCount(0)
  await expect(page.locator('form').getByRole('button', { name: /^(Weiter|Continue|Zurück|Back|Ändern|Change)$/ })).toHaveCount(0)
  await expect(page.getByText(/^(Prüfen & absenden|Review & send)$/)).toHaveCount(0)
  await expect(page.getByText(/Schritt \d von \d/)).toHaveCount(0)
  await fillForm(page)
  await send(page).click()
  await savedOnTrack(page)
})

test('reload restores text, omits local bytes, and requests photos again', async ({ page }) => {
  await openForm(page); await fillForm(page)
  await page.reload()
  await loaded(page)
  await expect(page.locator('input[id^="back-"]')).toHaveValue('Luna')
  await expect(page.locator('#form-email')).toHaveValue('test@example.com')
  await expect(page.locator('#form-name')).toHaveValue('Test Customer')
  await expect(page.getByRole('status').filter({ hasText: reloadNote })).toBeVisible()
  await expect(photoTask(page)).toHaveAttribute('data-done', 'false')
  await expect(nameTask(page)).toHaveAttribute('data-done', 'true')
  expect(await page.evaluate(formToken => sessionStorage.getItem(`awg-form-draft:${formToken}`)?.includes('data:image'), token)).toBe(false)
  await send(page).click(); await expect(page.locator('button[id^="photos-"]')).toBeFocused()
  await axe(page); await noOverflow(page)
  await page.locator('input[type=file]').setInputFiles(photo)
  await expect(page.getByRole('status').filter({ hasText: reloadNote })).toHaveCount(0)
  await expect(photoTask(page)).toHaveAttribute('data-done', 'true')
})

for (const transport of ['http', 'mock'] as const) {
  // Owner, 2026-12-06: the customer's phone keeps its link from the first opening (marked as not sent), so it can
  // come back without the QR code. The stall iPad and a phone without the link still get nothing.
  test(`the customer's phone keeps its form link from the first opening, marks it sent after a successful submission, and it expires (${transport})`, async ({ page }) => {
    await openForm(page, 'en', 'frm-abs103')
    const view: CustomerFormView = await page.evaluate(async () => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      return api.forms.getForm('frm-abs103')
    })
    const headers: (string | undefined)[] = []
    let failed = true
    if (transport === 'http') {
      await page.route('**/api/forms/*', route => route.request().method() === 'GET'
        ? route.fulfill({ json: view })
        : failed ? route.fulfill({ status: 400, json: { code: 'VALIDATION', message: 'Check the form.' } })
          : route.fulfill({ json: { orderCode: view.orderCode } }))
      await page.route(new RegExp(`/api/track/${view.orderCode}$`), route => {
        const supplied = route.request().headers()['x-form-token']
        headers.push(supplied)
        return route.fulfill({ json: { code: view.orderCode, customerName: supplied === view.token ? 'Test' : '', items: [], delivery: { kind: 'vienna', address: supplied === view.token ? view.address : null } } })
      })
      await page.evaluate(async () => {
        const clientPath = '/src/api/client.ts', httpPath = '/src/api/http/services.ts'
        const { api } = await import(clientPath); const { httpApi } = await import(httpPath)
        api.forms.getForm = httpApi.forms.getForm; api.forms.submitForm = httpApi.forms.submitForm
        api.tracking.getByCode = httpApi.tracking.getByCode
      })
    }
    const inspect = () => page.evaluate(async ({ formToken, code }) => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      const form = await api.forms.getForm(formToken)
      return { stored: localStorage.getItem(`awg-form-token:${code}`), track: await api.tracking.getByCode(code), form }
    }, { formToken: view.token, code: view.orderCode })
    const opened = await inspect()
    // This seeded order already has its details, so the server reports the form as sent.
    expect(view.alreadySubmitted).toBe(true)
    expect(JSON.parse(opened.stored!)).toEqual({ token: view.token, savedAt: Date.parse('2026-11-05T12:00:00Z'), sent: true, seenAt: Date.parse('2026-11-05T12:00:00Z') })
    // A phone without the link gets no name and no address from Track.
    await page.evaluate(code => localStorage.removeItem(`awg-form-token:${code}`), view.orderCode)
    const initial = await inspect()
    expect(initial.stored).toBeNull()
    expect(initial.track.customerName).toBe('')
    expect(initial.track.delivery.address ?? null).toBeNull()
    const payload = { customerName: 'Test Customer', email: 'test@example.com', phone: '+43 660 1234567', address: view.address!, items: (view.items ?? [view.item]).map(item => ({ orderItemId: item.id, petName: 'Luna', backName: 'Luna', note: '', photos: item.photos })) }
    const submit = (rememberToken: boolean, invalid = false) => page.evaluate(async ({ token, payload, rememberToken }) => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      try { await api.forms.submitForm(token, payload, { rememberToken }); return true } catch { return false }
    }, { token: invalid && transport === 'mock' ? 'invalid-token' : view.token, payload, rememberToken })
    expect(await submit(true, true)).toBe(false)
    expect((await inspect()).stored).toBeNull()
    failed = false
    expect(await submit(false)).toBe(true)
    expect((await inspect()).stored).toBeNull()
    expect(await submit(true)).toBe(true)
    const stored = await inspect()
    expect(JSON.parse(stored.stored!)).toEqual({ token: view.token, savedAt: Date.parse('2026-11-05T12:00:00Z'), sent: true, seenAt: Date.parse('2026-11-05T12:00:00Z') })
    // Track greets the customer by first name.
    expect(stored.track.customerName).toBe('Test')
    expect(stored.track.delivery.address).toEqual(view.address)
    await page.clock.setFixedTime(new Date('2026-12-20T12:00:00Z'))
    const expired = await inspect()
    expect(expired.track.delivery.address ?? null).toBeNull()
    expect(expired.track.customerName).toBe('')
    expect(await page.evaluate(code => localStorage.getItem(`awg-form-token:${code}`), view.orderCode)).toBeNull()
    if (transport === 'http') { expect(headers).toContain(view.token); expect(headers.at(-1)).toBeUndefined() }
  })
}

test('staff-marked form stays non-persistent through reload and submission on the shared iPad', async ({ page }) => {
  await openForm(page, 'en', 'frm-abs103?staff=1')
  await page.reload()
  await loaded(page)
  expect(await page.evaluate(() => localStorage.getItem('awg-form-token:AWG0103'))).toBeNull()
  await axe(page)
  // This seeded order already has its details: one press sends it.
  await send(page).click()
  await expect(page).toHaveURL(/\/track\/AWG0103\?staff=1$/)
  await expect(page.getByRole('status').filter({ hasText: saved.en })).toBeVisible()
  expect(await page.evaluate(() => ({ stored: localStorage.getItem('awg-form-token:AWG0103'), draft: sessionStorage.getItem('awg-form-draft:frm-abs103') }))).toEqual({ stored: null, draft: null })
  await page.locator('section[aria-live]').evaluate(card => Promise.all(card.getAnimations().map(animation => animation.finished)))
  await expect(page.getByRole('button', { name: 'Change delivery address', exact: true })).toHaveCount(0)
  await axe(page)
})

test('expired mock link follows the real 30-day policy, invalid and locked states remain distinct', async ({ page }) => {
  await openForm(page)
  await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    await api.orders.setItemStatus('ord-wait', 'orn-wait', 'finished')
    await api.orders.setHandedOver('ord-wait', true)
  })
  await page.clock.setFixedTime(new Date('2026-12-06T12:00:00Z'))
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Dieser Link ist abgelaufen' })).toBeVisible()
  // A terminal state focuses its title, unlike the form itself.
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(page.locator('form')).toHaveCount(0)
  await axe(page); await noOverflow(page)
  await page.goto('/form/not-a-valid-token')
  await expect(page.getByRole('heading', { level: 1, name: 'Dieser Link ist nicht gültig' })).toBeVisible()
  await axe(page); await noOverflow(page)
  // Another seeded order has already started painting and has not been handed over.
  await page.goto('/form/frm-abs100')
  await expect(page.getByRole('heading', { level: 1, name: 'Angaben können nicht mehr geändert werden' })).toBeVisible()
  await expect(page.locator('a[href="/track/AWG0100"]')).toBeVisible()
  await axe(page); await noOverflow(page)
})

test('Austrian address uses the common grid, validates postcode and editable city, and preserves stored photos', async ({ page }) => {
  await openForm(page, 'de', 'frm-abs103')
  await expect(page.locator('#form-line1')).toHaveAttribute('autocomplete', 'address-line1')
  // The address fields show examples too.
  await expect(page.locator('#form-line1')).toHaveAttribute('placeholder', 'z. B. Hauptstraße 12')
  await expect(page.locator('#form-line2')).toHaveAttribute('placeholder', 'z. B. Stiege 2, Tür 5')
  await expect(page.locator('#form-postal')).toHaveAttribute('placeholder', '1070')
  // The stored postcode is valid: green, but without the tick and its padding (four digits would not fit beside it).
  await expect(page.locator('#form-postal')).toHaveAttribute('data-valid', 'true')
  expect(await page.locator('#form-postal').evaluate(node => [getComputedStyle(node.closest('[data-field-control]')!, '::after').content, getComputedStyle(node).paddingRight, getComputedStyle(node).borderTopColor])).toEqual(['none', '12px', 'rgb(20, 85, 58)'])
  await expect(page.locator('#form-city')).toHaveValue('Vienna')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'true')
  await page.locator('#form-postal').fill('0123'); await page.locator('#form-city').fill('')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'false')
  await send(page).click()
  await expect(page.locator('#form-postal')).toBeFocused()
  await expect(page).toHaveURL(/\/form\/frm-abs103$/)
  await expect(page.getByRole('alert').getByRole('link', { name: /Postleitzahl/ })).toBeVisible()
  await expect(page.getByRole('alert').getByRole('link', { name: /Ort/ })).toBeVisible()
  await expect(page.locator('#form-postal')).toHaveAttribute('aria-describedby', /form-postal-error/)
  await page.locator('#form-postal').fill('5020')
  await page.locator('#form-city').fill('Salzburg')
  const firstPhoto = await page.locator('img').first().getAttribute('src')
  await page.reload()
  await loaded(page)
  await expect(page.locator('img').first()).toHaveAttribute('src', firstPhoto!)
  await expect(page.locator('#form-postal')).toHaveValue('5020')
  await expect(page.locator('#form-city')).toHaveValue('Salzburg')
  await expect(contactTask(page)).toHaveAttribute('data-done', 'true')
  await axe(page); await noOverflow(page)
  await send(page).click()
  await savedOnTrack(page, 'de', 'AWG0103')
  const stored = await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    return api.forms.getForm('frm-abs103')
  })
  expect(stored.address).toMatchObject({ postalCode: '5020', city: 'Salzburg' })
  expect(stored.item.photos[0].dataUrl).toBe(firstPhoto)
})

test('completes the QR form by keyboard with visible, unobscured focus', async ({ page }) => {
  test.slow()
  await openForm(page)
  // Photo first, then the name, as on screen.
  const add = page.getByRole('button', { name: 'Foto hinzufügen, 0 von 6', exact: true })
  await tabTo(page, add)
  const chooser = page.waitForEvent('filechooser'); await page.keyboard.press('Enter'); await (await chooser).setFiles(photo)
  await expect(page.getByRole('img', { name: /^Foto 1 von/ })).toBeVisible()
  await tabTo(page, page.locator('input[id^="back-"]')); await page.keyboard.type('Luna')
  await expect(page.getByRole('img', { name: 'Foto 1 von Luna' })).toBeVisible()
  for (const [id, value] of [['form-name', 'Test Customer'], ['form-email', 'test@example.com'], ['form-phone', '+43 660 1234567']]) {
    const input = page.locator(`#${id}`); await tabTo(page, input); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(value)
  }
  await axe(page); await noOverflow(page)
  await tabTo(page, send(page)); await page.keyboard.press('Enter')
  await savedOnTrack(page)
  // After a QR save Track shows the order without the sleigh wipe; let the card's fade-in finish
  // so axe measures the final colours rather than a half-transparent card.
  await page.locator('main section').first().evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  await axe(page)
})

test('upload failures retain successful files and the six-photo limit', async ({ page }) => {
  await openForm(page)
  await page.locator('input[id^="back-"]').fill('Luna')
  const upload = page.locator('input[type=file]')
  await upload.setInputFiles([{ name: 'pet.png', mimeType: 'image/png', buffer: await readFile(photo) }, { name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not an image') }])
  await expect(page.locator('img[alt="Foto 1 von Luna"]')).toBeVisible()
  await expect(page.locator('[id$="-file-error"]')).toBeVisible()
  await expect(page.locator('button[id^="photos-"]')).toHaveAttribute('aria-describedby', /file-error/)
  const retainedPhoto = await page.locator('img[alt="Foto 1 von Luna"]').getAttribute('src')
  await expect(page.locator('button[id^="photos-"]')).toBeFocused()
  await expect(photoTask(page)).toHaveAttribute('data-done', 'true')
  await upload.setInputFiles(Array.from({ length: 6 }, () => photo))
  await expect(page.locator('img[alt*="von Luna"]')).toHaveCount(6)
  await expect(page.locator('img[alt="Foto 1 von Luna"]')).toHaveAttribute('src', retainedPhoto!)
  await expect(page.locator('button[id^="photos-"]')).toHaveCount(0)
  await expect(page.locator('[id^="photos-"][id$="-count"]')).toBeFocused()
  await axe(page); await noOverflow(page)
  // Removing at the limit remounts the picker; adding again must focus the counter.
  await page.getByRole('button', { name: /^Foto .+ entfernen$/ }).last().click()
  await expect(page.locator('img[alt*="von Luna"]')).toHaveCount(5)
  await expect(page.locator('button[id^="photos-"]')).toBeFocused()
  // With photos already there the add tile is still the labelled square.
  await expect(page.locator('button[id^="photos-"]')).toHaveAttribute('data-labelled', 'true')
  await upload.setInputFiles(photo)
  await expect(page.locator('img[alt*="von Luna"]')).toHaveCount(6)
  await expect(page.locator('button[id^="photos-"]')).toHaveCount(0)
  await expect(page.locator('[id^="photos-"][id$="-count"]')).toBeFocused()
  await axe(page); await noOverflow(page)
})

test('two ornaments keep fixed variants, independent details and the bought name option', async ({ page }) => {
  await openForm(page)
  const prepared = await page.evaluate(async () => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    const reference = (await api.forms.getForm('frm-abs103')).item.photos
    const choices = [{ kind: 'custom' as const, withName: true }, { kind: 'custom' as const, withName: false }]
    const quote = await api.shop.shippingQuote(choices)
    // Bases are counted per size and medium starts at 0: stock the medium green matte first.
    const medium = (await api.inventory.list()).find((row: { id: string }) => row.id === 'custom-green-matte-medium')!
    await api.inventory.update(medium.id, 2, medium.quantity)
    const result = await api.shop.checkout({ customerName: 'Test Customer', email: 'test@example.com', phone: '+43 660 1234567', deliveryKind: 'post', address: { line1: 'Street 1', postalCode: '1010', city: 'Wien' }, expectedArrivalTo: quote.arrivalTo, acceptTerms: true,
      items: [{ ...choices[0], size: 'big', color: 'red', finish: 'shiny', petName: 'Luna', backName: 'Luna', photos: reference }, { ...choices[1], size: 'medium', color: 'green', finish: 'matte', petName: 'Otto', photos: reference }],
    })
    return { token: result.formToken, view: await api.forms.getForm(result.formToken) }
  })
  await page.goto(`/form/${prepared.token}`)
  await loaded(page)
  await expect(page.locator('#form-heading')).toHaveText('Deine Bestellung')
  // A web order arrives with its photos and contact: the lead says the details are saved.
  await expect(page.locator('main header h1 + *')).toHaveText('Danke, ich habe alles! Du kannst es noch ändern, bis ich mit dem Malen beginne.')
  // Nothing about the look is editable: each card shows its closed line.
  await expect(page.locator('[data-preview="live"]')).toHaveCount(0)
  await expect(chosenLine(page)).toHaveCount(2)
  await expect(chosenLine(page).nth(0).getByText(/^Groß 10 cm · Rot · Glänzend · Mit Namen$/)).toHaveCount(1)
  await expect(chosenLine(page).nth(1).getByText(/^Mittel 8 cm · Grün · Matt$/)).toHaveCount(1)
  await expect(page.locator('input[id^="back-"]')).toHaveCount(1)
  await expect(page.locator('input[type="checkbox"]')).toHaveCount(0)
  await expect(page.locator('input[value="red"], input[value="green"], input[value="shiny"], input[value="matte"]')).toHaveCount(0)
  // Photo and name for the first, photo only for the second.
  await expect(checklist(page)).toHaveCount(3)
  // Each ornament is a section with its heading; the second is set apart by a top divider, not a box.
  const sections = page.locator('[data-form-ornament]')
  await expect(sections).toHaveCount(2)
  for (const index of [0, 1]) await expect(sections.nth(index).locator('h3[id^="form-editor-"]')).toHaveCount(1)
  expect(await sections.evaluateAll(nodes => nodes.map(node => parseFloat(getComputedStyle(node).borderTopWidth) > 0))).toEqual([false, true])
  const overview = page.getByRole('list', { name: 'In deiner Bestellung' })
  await expect(overview.locator(':scope > li[data-ornament]')).toHaveCount(2)
  await expect(overview.locator('[aria-current], [data-selected="true"]')).toHaveCount(0)
  await expect(overview.locator(':scope > li').nth(1)).toContainText('Ohne Namen')
  // The overview strip shows no price per ornament, and nothing else in the form shows money.
  await expect(overview).not.toContainText('€')
  await expect(page.locator('form')).not.toContainText(/€|Gesamtbetrag|Rabatt|Zahlung/)
  await overview.getByRole('button', { name: 'Kugel 2 – Otto bearbeiten', exact: true }).click()
  await expect(page.locator('[id^="form-editor-"]').nth(1)).toBeFocused()
  await expect(page.locator('[id^="form-editor-"]').nth(1)).toHaveText('Kugel 2 von 2 – Otto')
  const first = prepared.view.items![0], second = prepared.view.items![1]
  await page.locator(`#back-${first.id}`).fill('milo')
  await expect(page.locator(`#back-${first.id}`)).toHaveValue('milo')
  await expect(page.locator('[id^="form-editor-"]').nth(0)).toHaveText('Kugel 1 von 2 – Milo')
  await axe(page); await noOverflow(page)
  // A missing photo on the second ornament is reported for that ornament and takes the focus.
  const secondPhotos = checklist(page).filter({ has: page.locator(`[id="photos-block-${second.id}"]`) })
  await secondPhotos.getByRole('button', { name: /^Foto .+ entfernen$/ }).click()
  await expect(secondPhotos).toHaveAttribute('data-done', 'false')
  await send(page).click()
  await expect(page.locator(`[id="photos-${second.id}"]`)).toBeFocused()
  await expect(page.getByRole('alert').getByRole('link')).toHaveText([/^Füge mindestens ein Foto hinzu\. · Kugel 2$/])
  await secondPhotos.locator('input[type="file"]').setInputFiles(photo)
  await expect(secondPhotos).toHaveAttribute('data-done', 'true')
  await send(page).click()
  await savedOnTrack(page, 'de', prepared.view.orderCode)
  const stored = await page.evaluate(async formToken => {
    const path = '/src/api/client.ts'; const { api } = await import(path)
    return api.forms.getForm(formToken)
  }, prepared.token)
  expect(stored.items?.map((item: OrderItem) => [item.petName, item.backName, item.color, item.finish, item.withName])).toEqual([['Milo', 'MILO', 'red', 'shiny', true], ['Otto', '', 'green', 'matte', false]])
  expect(stored.total).toBe(prepared.view.total)
})

test('a ready-made piece in the order shows its closed line and no fields', async ({ page }) => {
  await openForm(page)
  await openPatched(page, 'frm-abs103', "view.items = [view.item, { ...view.item, id: 'orn-ready', kind: 'finished', withName: false, backName: '', petName: '', photos: [] }]; return view")
  const ready = chosenLine(page, /^Fertige Kugel$/)
  await expect(ready).toHaveCount(1)
  await expect(ready.locator('[data-preview="static"]')).toHaveCount(1)
  await expect(ready.locator('input, select, textarea, button')).toHaveCount(0)
  await expect(chosenLine(page, /^Schon gewählt$/)).toHaveCount(1)
  // Only the personalised ornament asks for photos.
  await expect(page.locator('[id^="photos-block-"]')).toHaveCount(1)
  await axe(page); await noOverflow(page)
})

test('server field rejection returns to the exact control; expiry during submit shows the expired state', async ({ page }) => {
  await openForm(page); await fillForm(page)
  await page.route('**/api/forms/*', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION', field: 'items[0].note', message: 'Please check the note.' }) }))
  await page.evaluate(async () => {
    const clientPath = '/src/api/client.ts', httpPath = '/src/api/http/services.ts'
    const { api } = await import(clientPath); const { httpApi } = await import(httpPath)
    api.forms.submitForm = httpApi.forms.submitForm
  })
  await send(page).click()
  await expect(page.locator('textarea')).toBeFocused()
  await expect(page.locator('textarea')).toHaveAttribute('aria-describedby', /note-.*-error/)
  await expect(page.locator('textarea')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/form/${token}$`))
  await axe(page)
  await page.locator('textarea').fill('Keep the white patch.')
  await page.unroute('**/api/forms/*')
  await page.route('**/api/forms/*', route => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'FORM_EXPIRED', message: 'Form expired.' }) }))
  await send(page).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Dieser Link ist abgelaufen' })).toBeVisible()
  await expect(page.locator('form')).toHaveCount(0)
  await axe(page); await noOverflow(page)
})

test('a send that fails says so in view: the message takes the focus and the answers stay', async ({ page }) => {
  await openForm(page); await fillForm(page)
  await page.route('**/api/forms/*', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Unexpected error' }) }))
  await page.evaluate(async () => {
    const clientPath = '/src/api/client.ts', httpPath = '/src/api/http/services.ts'
    const { api } = await import(clientPath); const { httpApi } = await import(httpPath)
    api.forms.submitForm = httpApi.forms.submitForm
  })
  await send(page).click()
  const problem = page.locator('#form-issue')
  await expect(problem).toHaveText('Deine Angaben konnten nicht gespeichert werden. Bitte versuche es erneut.')
  await expect(problem).toBeFocused()
  await expect(problem).toBeInViewport({ ratio: 1 })
  // Still on the form with everything the customer entered, ready to send again.
  await expect(page).toHaveURL(new RegExp(`/form/${token}$`))
  await expect(page.locator('input[id^="back-"]')).toHaveValue('Luna')
  await expect(page.locator('#form-email')).toHaveValue('test@example.com')
  await expect(page.getByRole('img', { name: 'Foto 1 von Luna' })).toBeAttached()
  await expect(send(page)).toBeEnabled()
  await axe(page); await noOverflow(page)
})

test('a camera-sized photo is sent as a small plain JPEG', async ({ page }) => {
  await openForm(page)
  const sent = await page.evaluate(async () => {
    const httpPath = '/src/api/http/services.ts'
    const { httpApi } = await import(httpPath)
    const canvas = document.createElement('canvas')
    canvas.width = 4000; canvas.height = 3000
    const context = canvas.getContext('2d')!
    context.fillStyle = '#a33'; context.fillRect(0, 0, 4000, 3000)
    context.fillStyle = '#3a3'; context.fillRect(500, 500, 3000, 2000)
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(file => resolve(file!), 'image/png'))
    const photo = await httpApi.uploads.toPhoto(new File([blob], 'IMG_0042.png', { type: 'image/png' }))
    const image = new Image()
    await new Promise(resolve => { image.onload = resolve; image.src = photo.dataUrl })
    return { name: photo.name, type: photo.dataUrl.slice(0, 23), width: image.naturalWidth, height: image.naturalHeight }
  })
  expect(sent).toEqual({ name: 'IMG_0042.jpg', type: 'data:image/jpeg;base64,', width: 2400, height: 1800 })
})

// Incident of 2026-12-05: a customer screenshotted her photo on an iPhone and the form answered "too large".
// The 10 MB check ran on the original, before the form shrank it; a screenshot of a photo weighs 12 MB and more.
test('a phone screenshot of a photo is taken as it comes and sent as a small JPEG', async ({ page }) => {
  // Building and redrawing a 20 MB picture takes seconds; several at once on a cold server pass the usual 30 s.
  test.slow()
  const screenshot = screenshotPng()
  expect(screenshot.length).toBeGreaterThan(10 * 1024 * 1024)
  await openForm(page)
  await page.locator('input[id^="back-"]').fill('Luna')
  await page.locator('input[type="file"]').setInputFiles({ name: 'IMG_7979.PNG', mimeType: 'image/png', buffer: screenshot })
  const tile = page.getByRole('img', { name: 'Foto 1 von Luna' })
  await expect(tile).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[id$="-file-error"]')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  const kept = await tile.evaluate((img: HTMLImageElement) => ({ type: img.src.slice(0, 23), bytes: Math.round((img.src.length - 23) * 3 / 4), width: img.naturalWidth, height: img.naturalHeight }))
  expect(kept.type).toBe('data:image/jpeg;base64,')
  expect(kept.bytes).toBeLessThanOrEqual(1_000_000)
  expect([kept.width, kept.height]).toEqual([1107, 2400])
  await expect(page.getByRole('button', { name: 'Foto IMG_7979.jpg entfernen' })).toBeVisible()
  await page.locator('#form-name').fill('Test Customer')
  await page.locator('#form-email').fill('test@example.com')
  await page.locator('#form-phone').fill('+43 660 1234567')
  await send(page).click()
  await savedOnTrack(page)
})

test('a photo full of detail is stepped down until it weighs at most 1 MB', async ({ page }) => {
  // Building and redrawing a 20 MB picture takes seconds; several at once on a cold server pass the usual 30 s.
  test.slow()
  await openForm(page)
  const sent = await page.evaluate(async () => {
    const preparePath = '/src/lib/photoPrepare.ts'
    const { photoFromFile } = await import(preparePath)
    // Noise is the heaviest picture a JPEG can hold: at full size and quality it weighs several MB.
    const canvas = document.createElement('canvas')
    canvas.width = 3000; canvas.height = 2400
    const context = canvas.getContext('2d')!
    const pixels = context.createImageData(3000, 2400)
    for (let at = 0; at < pixels.data.length; at += 65536) crypto.getRandomValues(pixels.data.subarray(at, at + 65536))
    for (let at = 3; at < pixels.data.length; at += 4) pixels.data[at] = 255
    context.putImageData(pixels, 0, 0)
    const original = await new Promise<Blob>(resolve => canvas.toBlob(file => resolve(file!), 'image/png'))
    const photo = await photoFromFile(new File([original], 'detail.png', { type: 'image/png' }))
    const image = new Image()
    await new Promise(resolve => { image.onload = resolve; image.src = photo.dataUrl })
    return { original: original.size, type: photo.dataUrl.slice(0, 23), bytes: Math.round((photo.dataUrl.length - 23) * 3 / 4), edge: Math.max(image.naturalWidth, image.naturalHeight) }
  })
  expect(sent.original).toBeGreaterThan(10 * 1024 * 1024)
  expect(sent.type).toBe('data:image/jpeg;base64,')
  expect(sent.bytes).toBeLessThanOrEqual(1_000_000)
  expect(sent.edge).toBeLessThanOrEqual(2400)
  expect(sent.edge).toBeGreaterThanOrEqual(800)
})

test('a send refused as too large says what to do, in German, where the customer is', async ({ page }) => {
  await openForm(page); await fillForm(page)
  // The proxy answers an oversized body with its own page, not with the API's JSON.
  await page.route('**/api/forms/*', route => route.fulfill({ status: 413, contentType: 'text/html', body: '<html><body><h1>413 Request Entity Too Large</h1></body></html>' }))
  await page.evaluate(async () => {
    const clientPath = '/src/api/client.ts', httpPath = '/src/api/http/services.ts'
    const { api } = await import(clientPath); const { httpApi } = await import(httpPath)
    api.forms.submitForm = httpApi.forms.submitForm
  })
  await send(page).click()
  const problem = page.locator('#form-issue')
  await expect(problem).toHaveText('Die Fotos sind zusammen zu groß. Bitte entferne eines und sende noch einmal.')
  await expect(problem).toBeFocused()
  await expect(problem).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('img', { name: 'Foto 1 von Luna' })).toBeAttached()
  await expect(send(page)).toBeEnabled()
})

test('photo remove control is a small corner glyph with a full-size touch target', async ({ page }) => {
  await openForm(page)
  await page.locator('input[type="file"]').setInputFiles(photo)
  const tile = page.getByRole('img', { name: /Foto 1/ })
  await expect(tile).toBeVisible()
  const geometry = await tile.evaluate(img => {
    const button = img.parentElement!.querySelector('button')!
    const glyph = button.querySelector('span')!
    const t = img.getBoundingClientRect(), b = button.getBoundingClientRect(), g = glyph.getBoundingClientRect()
    const overlap = Math.max(0, Math.min(t.right, g.right) - Math.max(t.left, g.left)) * Math.max(0, Math.min(t.bottom, g.bottom) - Math.max(t.top, g.top))
    return { glyph: g.width, hit: [b.width, b.height], covered: overlap / (t.width * t.height), outsideRight: g.right - t.right }
  })
  expect(geometry.glyph).toBe(24)
  expect(geometry.hit[0]).toBeGreaterThanOrEqual(44); expect(geometry.hit[1]).toBeGreaterThanOrEqual(44)
  expect(geometry.covered).toBeLessThanOrEqual(0.2)
  expect(geometry.outsideRight).toBeGreaterThan(0)
  await axe(page)
})

test('works at 200% text size without horizontal scroll or overlapping controls', async ({ page }) => {
  await openForm(page)
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await noOverflow(page)
  // No long word (the title's "Bestellung", a fact in the chosen box) may widen the form: nothing inside it reaches
  // past its edge, also on the narrowest phone.
  const spill = () => page.evaluate(() => {
    const form = document.querySelector('main form')!
    const edge = form.getBoundingClientRect().right
    return { form: form.scrollWidth - form.clientWidth, past: [...form.querySelectorAll('h1, p, label, input:not([type=file]), textarea, button, [data-form-chosen]')].filter(node => (node as HTMLElement).checkVisibility() && node.getBoundingClientRect().right > edge + 1).length }
  })
  expect(await spill()).toEqual({ form: 0, past: 0 })
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: viewport.height })
  // Only the form is checked at 320 px: with CI's fonts the page shell (header and footer) scrolls sideways at
  // 200% text on that width, which this form does not own.
  expect(await spill()).toEqual({ form: 0, past: 0 })
  await page.setViewportSize(viewport)
  await fillForm(page)
  await noOverflow(page)
  const overlaps = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('main input:not([type=file]), main button, main textarea')].filter(node => node.checkVisibility()).map(node => node.getBoundingClientRect())
    let count = 0
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j]
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) count++
    }
    return count
  })
  expect(overlaps).toBe(0)
  await send(page).click()
  await savedOnTrack(page)
  // The page never scrolls sideways. (Track's own 200% layout is not this form's concern: its shell clips
  // decorative scenery, and at 360 px a receipt price was seen 7 px past the shell; reported separately.)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})


test('a name the server refuses makes the form read the saved letter limit again', async ({ page }) => {
  await openForm(page); await fillForm(page)
  await expect(page.locator('form')).toContainText('Max. 10 Buchstaben')
  await page.route('**/api/forms/*', route => route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION', field: 'items[0].backName', message: 'Use 1–6 letters.' }) }))
  // Staff saved 6 letters in Stock, but this phone never managed to read it (weak signal at the stall).
  await page.evaluate(async () => {
    const clientPath = '/src/api/client.ts', httpPath = '/src/api/http/services.ts'
    const { api } = await import(clientPath); const { httpApi } = await import(httpPath)
    api.forms.submitForm = httpApi.forms.submitForm
    const config = await api.shop.getConfig()
    api.shop.getConfig = async () => ({ ...config, backNameMax: 6 })
  })
  const back = page.locator('input[id^="back-"]')
  await back.fill('Maximilian')
  await send(page).click()
  await expect(back).toBeFocused()
  await expect(page.locator('form')).toContainText('Max. 6 Buchstaben')
  await expect(page).toHaveURL(new RegExp(`/form/${token}$`))
})

test('Enter inside a field moves to the next one; only the button sends', async ({ page }) => {
  await openForm(page); await fillForm(page)
  await page.locator('#form-phone').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('textarea')).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`/form/${token}$`))
  // In the note Enter is a line break.
  await page.keyboard.type('First line'); await page.keyboard.press('Enter'); await page.keyboard.type('second')
  await expect(page.locator('textarea')).toHaveValue('First line\nsecond')
  await send(page).click()
  await savedOnTrack(page, 'de')
})

test('sending with the first missing field already focused still brings it into view', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openForm(page)
  const add = page.locator('button[id^="photos-"]')
  await add.focus()
  // The send button keeps the focus where it was (its mousedown is cancelled), far above the bottom of the form.
  await send(page).scrollIntoViewIfNeeded()
  await expect(add).not.toBeInViewport()
  await send(page).click()
  await expect(add).toBeFocused()
  await expect(add).toBeInViewport()
})
