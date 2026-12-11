import { test, expect } from '@playwright/test'
import { axe } from './helpers'

// AWG0103: Vienna delivery, in the workshop (seed.ts).
const copy = {
  de: { contact: 'Fragen? Schreib uns.', change: 'Lieferadresse ändern' },
  en: { contact: 'Questions? Message us.', change: 'Change delivery address' },
} as const

// The demo markets end on 6 Dec 2026: with the real date, a web order finds no pickup day from that day on
// (CI went red at midnight on 6 Dec). Every test here runs inside the demo season, like the shop tests (helpers.open).
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-05T12:00:00Z'))
})

for (const locale of ['de', 'en'] as const) {
  test(`Track offers Instagram and e-mail contact and no address change (${locale})`, async ({ page }) => {
    await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
    await page.goto('/track/AWG0103')
    const card = page.locator('section[aria-live]')
    await expect(card.getByRole('heading', { level: 1 })).toBeVisible()
    await card.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))

    // One title, then two buttons: Instagram in its own colours and the e-mail address. No sentence inside a button.
    const contact = card.getByRole('region', { name: copy[locale].contact, exact: true })
    await expect(contact.getByRole('heading', { level: 2, name: copy[locale].contact, exact: true })).toBeVisible()
    await expect(contact.getByRole('link')).toHaveCount(2)
    const link = contact.getByRole('link', { name: 'Instagram', exact: true })
    await expect(link).toHaveAttribute('href', 'https://www.instagram.com/art_withgab_')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(await link.evaluate(node => getComputedStyle(node).backgroundImage)).toContain('linear-gradient')
    const mail = contact.getByRole('link', { name: 'artwithgab@gmail.com', exact: true })
    await expect(mail).toHaveAttribute('href', 'mailto:artwithgab@gmail.com?subject=AWG0103')
    // Same width and height, 12px apart, each label on one line inside its button; 16px under the title.
    const [title, first, second] = [await contact.getByRole('heading').boundingBox(), await link.boundingBox(), await mail.boundingBox()]
    expect(first!.height).toBeGreaterThanOrEqual(48)
    expect(second!.height).toBe(first!.height)
    expect(second!.width).toBe(first!.width)
    expect(second!.x).toBe(first!.x)
    expect(Math.round(second!.y - (first!.y + first!.height))).toBe(12)
    expect(Math.round(first!.y - (title!.y + title!.height))).toBe(16)
    for (const button of [link, mail]) expect(await button.evaluate(node => {
      const own = node.getBoundingClientRect(), parent = node.parentElement!.getBoundingClientRect(), label = node.querySelector('span')!
      return own.left >= parent.left && own.right <= parent.right && node.scrollWidth <= node.clientWidth
        && label.getClientRects().length === 1
    })).toBe(true)
    // The contact block follows the receipt and comes before the page actions, 24px above them.
    expect(await contact.evaluate(node => {
      const content = node.parentElement!
      const receipt = content.querySelector('section')
      const back = content.querySelector('a[href="/"]')
      return !!receipt && receipt !== node && !!back
        && !!(receipt.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
        && !!(node.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING)
    })).toBe(true)

    await expect(page.getByRole('button', { name: copy[locale].change, exact: true })).toHaveCount(0)
    await expect(page.locator('#line1, #postal, #city')).toHaveCount(0)
    await axe(page)
  })

  test(`Post order on Track shows arrival range, Versendet/Shipped chip when handed over, and tracking link only with trackingUrl (${locale})`, async ({ page }) => {
    await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
    await page.goto('/track')
    const order = await page.evaluate(async () => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      const quote = await api.shop.shippingQuote([{ kind: 'custom', withName: false }])
      const created = await api.shop.checkout({
        customerName: 'Clara Post', email: 'clara@example.at', phone: '+43 660 1234567',
        deliveryKind: 'post',
        address: { line1: 'Getreidegasse 9', postalCode: '5020', city: 'Salzburg' },
        expectedArrivalTo: quote.arrivalTo,
        acceptTerms: true,
        items: [{ kind: 'custom', size: 'big', color: 'red', finish: 'shiny', withName: false, petName: '', photos: [{ id: 'p1', name: 'pet.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }] }],
      })
      const found = await api.orders.getOrderByCode(created.orderCode)
      const bundle = await api.orders.getOrderBundle(found!.id)
      return { id: found!.id, itemId: bundle.items[0].id, code: created.orderCode, arrivalFrom: quote.arrivalFrom!, arrivalTo: quote.arrivalTo! }
    })

    await page.goto(`/track/${order.code}`)
    const card = page.locator('section[aria-live]')
    await expect(card.getByRole('heading', { level: 1 })).toBeVisible()
    await card.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    await expect(card).toContainText(locale === 'de' ? 'Versand per Post' : 'Shipping by post')
    // The arrival range moves with today's date, so it comes from the quote the order was placed with.
    const [from, to] = [order.arrivalFrom, order.arrivalTo].map(iso => Number(iso.slice(8, 10)))
    await expect(card).toContainText(locale === 'de' ? `Zustellung voraussichtlich ${from}.–${to}.` : `Estimated delivery ${from}–${to}`)
    await expect(card.getByRole('link', { name: locale === 'de' ? 'Sendung verfolgen' : 'Track parcel' })).toHaveCount(0)
    await axe(page)

    // Hand over to Post with a parcel tracking number -> chip becomes Versendet / Shipped and tracking link appears.
    await page.evaluate(async ({ id, itemId }) => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      await api.orders.setItemStatus(id, itemId, 'finished')
      await api.orders.setHandedOver(id, true, [itemId], '10123456789012345678')
    }, order)
    await page.reload()
    await expect(card.getByRole('heading', { level: 1 })).toBeVisible()
    await card.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    await expect(card.locator('[class*="chipDone"]')).toHaveText(locale === 'de' ? 'Versendet' : 'Shipped')
    // No repeated text on one screen: Versendet/Shipped appears once (chip only), progress step uses Versand/Shipping.
    await expect(card.getByText(locale === 'de' ? 'Versendet' : 'Shipped', { exact: true })).toHaveCount(1)
    await expect(card.getByRole('navigation').getByText(locale === 'de' ? 'Versand' : 'Shipping', { exact: true })).toBeVisible()
    const parcelLink = card.getByRole('link', { name: locale === 'de' ? 'Sendung verfolgen' : 'Track parcel', exact: true })
    await expect(parcelLink).toHaveAttribute('href', 'https://www.post.at/s/sendungsdetails?snr=10123456789012345678')
    await axe(page)
  })

  test(`the order code has a quiet copy icon beside it, and copying moves neither (${locale})`, async ({ page, context, baseURL }) => {
    // Owner, 2026-12-11: a bordered "Code kopieren" button read as a main action. The name stays on the icon.
    const [name, copied] = { de: ['Code kopieren', 'Code kopiert'], en: ['Copy code', 'Code copied'] }[locale]
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(baseURL!).origin })
    await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
    await page.goto('/track/AWG0103')
    const card = page.locator('section[aria-live]')
    await expect(card.getByRole('heading', { level: 1 })).toBeVisible()
    await card.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    const code = card.getByText('AWG0103', { exact: true })
    const copy = card.getByRole('button', { name, exact: true })
    await expect(copy).toHaveAttribute('title', name)
    await expect(copy.locator('svg')).toHaveAttribute('aria-hidden', 'true')
    // A 44px touch box without border or fill, on the code's line, 8px after it (room for the focus ring).
    expect(await copy.evaluate(node => { const style = getComputedStyle(node); return [style.borderTopWidth, style.backgroundColor] })).toEqual(['0px', 'rgba(0, 0, 0, 0)'])
    const [codeBox, copyBox] = [(await code.boundingBox())!, (await copy.boundingBox())!]
    expect([copyBox.width, copyBox.height].map(Math.round)).toEqual([44, 44])
    expect(Math.abs(codeBox.y + codeBox.height / 2 - (copyBox.y + copyBox.height / 2))).toBeLessThanOrEqual(1)
    expect(Math.round(copyBox.x - (codeBox.x + codeBox.width))).toBe(8)
    await copy.click()
    await expect(card.getByRole('status').filter({ hasText: copied })).toBeVisible()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('AWG0103')
    expect([(await code.boundingBox())!, (await copy.boundingBox())!]).toEqual([codeBox, copyBox])
    await axe(page)
  })

  test(`market pickup on Track links the market to Google Maps (${locale})`, async ({ page }) => {
    await page.addInitScript(lang => localStorage.setItem('awg-locale', lang), locale)
    await page.goto('/track')
    const code = await page.evaluate(async () => {
      const path = '/src/api/client.ts'; const { api } = await import(path)
      const items = [{ kind: 'custom' as const, withName: false }]
      const [day] = await api.shop.listPickupDays(items)
      const created = await api.shop.checkout({
        customerName: 'Mia Markt', email: 'mia@example.at', phone: '+43 660 1234567', deliveryKind: 'market',
        marketDayId: day.marketDayId, deliveryDate: day.date, pickupTime: day.openTime, acceptTerms: true,
        items: [{ kind: 'custom', size: 'big', color: 'red', finish: 'shiny', withName: false, petName: '', photos: [{ id: 'p1', name: 'pet.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }] }],
      })
      return created.orderCode
    })
    await page.goto(`/track/${code}`)
    const card = page.locator('section[aria-live]')
    await expect(card.getByRole('heading', { level: 1 })).toBeVisible()
    await card.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
    const link = card.getByRole('link', { name: locale === 'de' ? /^Rathausplatz.* auf Google Maps öffnen$/ : /^Open Rathausplatz.* in Google Maps$/ })
    await expect(link).toHaveAttribute('href', `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Rathausplatz, Wien')}`)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    // Inside a sentence the link keeps the line height, but its hit area is still 44px tall.
    // The link may wrap on narrow screens: probe the first line box, 20px above and below its centre.
    await link.scrollIntoViewIfNeeded()
    const hits = await link.evaluate(node => {
      const rect = node.getClientRects()[0]
      const at = (dy: number) => document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2 + dy)?.closest('a') === node
      return [at(0), at(-20), at(20)]
    })
    expect(hits).toEqual([true, true, true])
    await axe(page)
  })
}
