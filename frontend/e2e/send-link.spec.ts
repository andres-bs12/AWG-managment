import { expect, test, type Page } from '@playwright/test'
import { photo } from './helpers'

const DEMO_NOW = new Date('2026-11-28T10:00:00Z')

async function loginMockStaff(page: Page) {
  await page.clock.setFixedTime(DEMO_NOW)
  await page.addInitScript(() => {
    localStorage.setItem('awg-staff-token', 'mock.staff-gaby.send-link')
    localStorage.setItem('awg-active-market-id', 'mkt-rathaus')
  })
}

async function expectNoOverflow(page: Page) {
  const { scrollWidth, clientWidth, clippedAction } = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    const vh = window.innerHeight
    let clipped = ''
    for (const el of document.querySelectorAll<HTMLElement>('main button, main a')) {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.right > vw + 2 || rect.left < -2) {
        clipped = `${el.textContent?.trim() || el.tagName} (${Math.round(rect.left)}..${Math.round(rect.right)} > ${vw})`
        break
      }
      const pos = getComputedStyle(el.closest('[class*="actions"], [class*="dock"]') ?? el).position
      if ((pos === 'fixed' || pos === 'sticky') && rect.bottom > vh + 2) {
        clipped = `docked ${el.textContent?.trim()} bottom ${Math.round(rect.bottom)} > ${vh}`
        break
      }
    }
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth: vw, clippedAction: clipped }
  })
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1)
  expect(clippedAction).toBe('')
}

async function createCustomSaleToStep3(
  page: Page,
  opts: { post?: boolean; withName?: boolean; count?: number; discount?: string } = {},
) {
  await page.goto('/staff/sales/new?fresh=1')
  const count = opts.count ?? 1
  for (let i = 0; i < count; i++) {
    await page.getByRole('button', { name: i === 0 ? /\+ Add custom ornament/i : /\+ Add custom/i }).click()
    const card = page.locator('article').nth(i)
    await card.locator('label', { hasText: /Big 10 cm · €/ }).click()
    if (opts.withName && i === 0) {
      await card.getByRole('checkbox', { name: /Name on the back/ }).check()
    }
  }
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { level: 2, name: /Pickup and paint|Post shipping and paint/ })).toBeVisible()

  if (opts.post) {
    await page.locator('label', { hasText: /^Post \(/ }).click()
    // Step 2 never asks for the Post address.
    await expect(page.getByRole('heading', { name: 'Shipping address' })).toHaveCount(0)
    await expect(page.locator('#post-line1')).toHaveCount(0)
  } else {
    // Pick the first enabled pickup hour.
    const hourBtn = page.locator('button:not([disabled])').filter({ hasText: /^\d{2}:00$/ }).first()
    await hourBtn.click()
  }

  if (opts.discount) {
    await page.getByRole('button', { name: 'Give a discount' }).click()
    await page.locator('#sale-charged-total').fill(opts.discount)
  }

  const continueBtn = page.getByRole('button', { name: 'Continue', exact: true })
  await expect(continueBtn).toBeEnabled()
  await continueBtn.click()
  await expect(page.getByRole('heading', { name: 'Customer details', exact: true })).toBeVisible()
  await expect(page.getByText('How does the customer pay?')).toBeVisible()
  // "Fill on this device instead" is gone.
  await expect(page.getByText(/Fill on this device instead/i)).toHaveCount(0)
}

test('Customer type 1: elderly with Post filled by staff (No e-mail + No phone) + Here → no QR', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: true })

  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Customer details · AWG/ })).toBeVisible()

  await page.locator('input[type="file"]').first().setInputFiles(photo)
  await expect(page.getByText('1 of 6 photos')).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Oma Grete')
  await page.getByRole('checkbox', { name: 'No e-mail' }).check()
  await expect(page.getByLabel('E-mail', { exact: true })).toBeDisabled()
  await page.getByRole('checkbox', { name: 'No phone' }).check()
  await expect(page.getByLabel('Phone', { exact: true })).toBeDisabled()
  await page.getByLabel('Street and number').fill('Hauptstraße 12')
  await page.getByLabel('Postcode').fill('1010')
  await page.getByLabel('City').fill('Wien')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()

  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('heading', { name: 'Customer details', exact: true })).toBeVisible()
  await expect(page.getByText(/Oma Grete.*no phone.*no e-mail.*1 photo.*address/i)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit details and photos' })).toBeVisible()

  // Select Here: everything is given (No e-mail & No phone count as given), so NO QR card!
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('heading', { name: 'Customer fills the rest' })).toHaveCount(0)
  await page.locator('label', { hasText: /^Cash$/ }).click()
  await page.getByRole('button', { name: /^Mark paid · / }).click()
  await expect(page.getByRole('button', { name: 'New sale' }).last()).toBeVisible()
})

test('Customer types 2 & 3: QR at stall and paid but took the QR home', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { withName: true })

  // Type 2: Here with nothing entered → QR card shown with Missing list.
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('heading', { name: 'Customer fills the rest' })).toBeVisible()
  await expect(page.getByText(/Missing: name, e-mail, phone, photos, name on the back\./)).toBeVisible()

  // Type 3: Paid at the stall while details are still missing → QR stays visible on done, and Order detail offers form link.
  await page.locator('label', { hasText: /^Cash$/ }).click()
  await page.getByRole('button', { name: /^Mark paid · / }).click()
  await expect(page.getByRole('heading', { name: 'Customer fills the rest' })).toBeVisible()
  await page.getByRole('link', { name: 'Open order' }).click()

  await expect(page.getByRole('heading', { name: 'Customer details', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Customer fills the rest' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send on WhatsApp' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()
  await page.getByRole('button', { name: 'Show QR' }).click()
  await expect(page.getByRole('button', { name: 'Hide QR' })).toBeVisible()
})

test('Customer type 4: WhatsApp partial → Form, then payment + Post deposit (Austrian decimals) + Order detail & Agenda', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: true, withName: true })

  // Staff fills partial details (name + phone + photo, still missing back name and address).
  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await page.locator('input[type="file"]').first().setInputFiles(photo)
  await page.getByLabel('Name', { exact: true }).fill('Anna Huber')
  await page.getByLabel('Phone', { exact: true }).fill('+43 660 1234567')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  await page.locator('label', { hasText: 'Send linkOnline' }).click()
  await expect(page.getByText('Form, then payment')).toBeVisible()
  await expect(page.getByText(/Missing: e-mail, name on the back, address\./)).toBeVisible()

  // Deposit allowed with Post too; balance label says "Balance before shipping"; Austrian comma decimals accepted.
  await expect(page.getByText(/Balance before shipping/)).toBeVisible()
  const depInput = page.locator('#sale-online-deposit')
  await depInput.fill('0')
  await expect(page.getByText('Enter an amount greater than zero and less than the total.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeDisabled()
  await depInput.fill('22,50')
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeEnabled()

  // Copy link calls requestOnlinePayment first and shows waiting card.
  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByText(/Waiting for payment · €22\.50/)).toBeVisible()

  // Open order → Online payment card, painting held, Change amount, Stop online payment, Request online payment.
  await page.getByRole('link', { name: 'Open order' }).click()
  await expect(page.getByRole('heading', { name: 'Online payment', exact: true })).toBeVisible()
  await expect(page.getByText('Painting starts once the online payment is confirmed')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Painting' })).toBeDisabled()

  // Check Agenda shows "Awaiting payment" on the session title line.
  const schedLink = page.locator('a[href*="/staff/agenda"]').first()
  await schedLink.click()
  await expect(page.getByText('Awaiting payment').first()).toBeVisible()

  // Back to Order detail: Change amount, then Stop online payment, then Request online payment dialog.
  await page.goBack()
  await page.getByRole('button', { name: 'Change amount' }).click()
  await page.locator('#dlg-online-deposit').fill('25,00')
  await page.getByRole('button', { name: 'Save amount' }).click()
  await expect(page.getByText('€25.00').first()).toBeVisible()

  await page.getByRole('button', { name: 'Stop online payment' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Stop online payment' }).click()
  await expect(page.getByText('Online payment stopped.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Request online payment' })).toBeVisible()
})

test('Customer types 5 & 6: WhatsApp complete & complete except e-mail → Payment only', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: false })

  // Type 6: complete except e-mail → Payment only + Stripe asks for the e-mail.
  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await page.locator('input[type="file"]').first().setInputFiles(photo)
  await page.getByLabel('Name', { exact: true }).fill('Clara Weber')
  await page.getByLabel('Phone', { exact: true }).fill('+43 660 7654321')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  await page.locator('label', { hasText: 'Send linkOnline' }).click()
  await expect(page.getByText('Payment only')).toBeVisible()
  await expect(page.getByText('Stripe asks for the e-mail.')).toBeVisible()

  // Type 5: add e-mail too → Payment only without Stripe hint.
  await page.getByRole('button', { name: 'Edit details and photos' }).click()
  await page.getByLabel('E-mail', { exact: true }).fill('clara@example.at')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  await expect(page.getByText('Payment only')).toBeVisible()
  await expect(page.getByText('Stripe asks for the e-mail.')).toHaveCount(0)
})

test('New sale step 2: Free slots pill, multi-ornament chips, safe days, no -/+ controls', async ({ page }) => {
  await loginMockStaff(page)
  await page.goto('/staff/sales/new?fresh=1')
  await page.getByRole('button', { name: /\+ Add custom ornament/i }).click()
  await page.locator('article').nth(0).locator('label', { hasText: /Big 10 cm · €/ }).click()
  await page.getByRole('button', { name: /\+ Add custom/i }).click()
  await page.locator('article').nth(1).locator('label', { hasText: /Big 10 cm · €/ }).click()
  await page.getByRole('button', { name: 'Continue' }).click()

  // Switch to Free slots before choosing pickup hour: pickup day's Free button is disabled.
  await expect(page.getByRole('article').getByText('Custom 1')).toBeVisible()
  await expect(page.getByRole('article').getByText('Custom 2')).toBeVisible()
  await page.locator('label', { hasText: 'Free slots' }).click()
  await expect(page.getByRole('list', { name: 'Free slots' })).toBeVisible()
  // No −/+ slot adjustment buttons inside New sale Free slots.
  await expect(page.getByRole('button', { name: /Add a slot|Remove a slot/i })).toHaveCount(0)

  // Switch to Market day and pick Sun, 29 Nov so there are free slots for 2 custom ornaments.
  await page.locator('label', { hasText: /^Market day/ }).click()
  await page.locator('label', { hasText: /Rathausplatz · Sun, 29 Nov/ }).click()

  // Pick a pickup hour, then tap a Free slot for Custom 1.
  const hourBtn = page.locator('button:not([disabled])').filter({ hasText: /^\d{2}:00$/ }).first()
  await expect(hourBtn).toBeVisible()
  await hourBtn.click()
  const freeBtn = page.getByRole('list', { name: 'Free slots' }).getByRole('button', { name: /Free slot on/ }).first()
  await expect(freeBtn).toBeEnabled()
  await freeBtn.click()
  await expect(page.getByRole('list', { name: 'Free slots' }).getByText('Custom 1')).toBeVisible()

  // Switch back to Suggested restores automatic mode.
  await page.locator('label', { hasText: 'Suggested' }).click()
  await expect(page.getByRole('list', { name: 'Free slots' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Change', exact: true })).toBeVisible()
})

test('Customer /form/:token with payment open: prefilled fields, deposit summary, no Stripe wording, pays cleanly', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: false, withName: true })

  // Prefill name + phone + photo, request online deposit, grab token.
  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await page.locator('input[type="file"]').first().setInputFiles(photo)
  await page.getByLabel('Name', { exact: true }).fill('Anna Huber')
  await page.getByLabel('Phone', { exact: true }).fill('+43 660 1234567')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  const token = await page.evaluate(() => {
    const draft = JSON.parse(sessionStorage.getItem('awg-sale-draft') || '{}')
    return draft.order?.formToken as string
  })
  expect(token).toBeTruthy()

  await page.locator('label', { hasText: 'Send linkOnline' }).click()
  await page.locator('#sale-online-deposit').fill('25,00')
  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByText(/Waiting for payment · €/)).toBeVisible()
  // Switch to customer session (clear staff token, German locale).
  await page.evaluate(() => {
    localStorage.removeItem('awg-staff-token')
    localStorage.setItem('awg-locale', 'de')
  })

  await page.goto(`/form/${token}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Deine Bestellung' })).toBeVisible()
  // Prefilled directly in the live form inputs (no summary block with "Ändern").
  await expect(page.locator('#form-name')).toHaveValue('Anna Huber')
  await expect(page.locator('#form-phone')).toHaveValue('+43 660 1234567')
  await expect(page.getByText('1 von 6 Fotos')).toBeVisible()
  await expect(page.getByText('Rest bei der Abholung')).toBeVisible()
  // Button reads "Weiter zur Anzahlung · € 25,00" and NO Stripe wording anywhere on the page!
  const payBtn = page.getByRole('button', { name: /Weiter zur Anzahlung · (€\s*25,00|25,00\s*€)/ })
  await expect(payBtn).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/Stripe/i)

  // Submitting with missing back name & e-mail focuses first error and does NOT start payment.
  await payBtn.click()
  await expect(page.locator('input[id^="back-"]')).toBeFocused()
  await expect(page).toHaveURL(new RegExp(`/form/${token}`))

  // Fill remaining fields and submit → saves and lands on Track ?payment=done → confirmed banner!
  await page.locator('input[id^="back-"]').fill('LUNA')
  await page.locator('#form-email').fill('anna@example.at')
  await payBtn.click()
  await expect(page).toHaveURL(/\/track\/AWG.*\?payment=done/)
  await expect(page.getByText('Danke, deine Zahlung ist angekommen!')).toBeVisible()
})

test('Customer /pay/:token states (due, settled, changed, review, processing) and cancel return', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: false, discount: '40' })
  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await page.locator('input[type="file"]').first().setInputFiles(photo)
  await page.getByLabel('Name', { exact: true }).fill('Eva Kurz')
  await page.getByLabel('Phone', { exact: true }).fill('+43 660 9998887')
  await page.getByLabel('E-mail', { exact: true }).fill('eva@example.at')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  const { id, code, token } = await page.evaluate(() => {
    const draft = JSON.parse(sessionStorage.getItem('awg-sale-draft') || '{}')
    return { id: draft.order?.id as string, code: draft.order?.code as string, token: draft.order?.formToken as string }
  })
  expect(token).toBeTruthy()

  await page.locator('label', { hasText: 'Send linkOnline' }).click()
  await page.locator('#sale-online-deposit').fill('20,00')
  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByText(/Waiting for payment · €/)).toBeVisible()

  await page.evaluate(() => {
    localStorage.removeItem('awg-staff-token')
    localStorage.setItem('awg-locale', 'de')
  })

  // 1. State: due (with Rabatt, Anzahlung jetzt, Rest bei der Abholung, Fotos oder Angaben ändern, no Stripe wording).
  await page.goto(`/pay/${token}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Deine Bestellung' })).toBeVisible()
  await expect(page.getByText('Rabatt')).toBeVisible()
  await expect(page.getByText('Anzahlung jetzt')).toBeVisible()
  await expect(page.getByText('Rest bei der Abholung')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Fotos oder Angaben ändern' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur Anzahlung · (€\s*20,00|20,00\s*€)/ })).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/Stripe/i)

  // Cancel return from Stripe goes back to saved link on this phone.
  await page.evaluate(c => { sessionStorage.setItem(`awg-pay-return:${c.toUpperCase()}`, `/pay/${encodeURIComponent(location.pathname.split('/').pop()!)}`) }, code)
  await page.goto(`/track/${code}?payment=cancelled`)
  await expect(page).toHaveURL(new RegExp(`/pay/${token}`))
  await expect(page.getByText('Die Zahlung wurde abgebrochen und nichts abgebucht.')).toBeVisible()

  // 2. State: processing → "Deine Zahlung wird bearbeitet." without pay button.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord?.onlinePayment) ord.onlinePayment.processing = true
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Deine Zahlung wird bearbeitet.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur/ })).toHaveCount(0)

  // 3. State: review → "Wir prüfen deine Zahlung." without pay button.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) { ord.onlinePaymentReview = true; if (ord.onlinePayment) ord.onlinePayment.processing = false }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Wir prüfen deine Zahlung.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur/ })).toHaveCount(0)

  // 4. State: changed → "Der Betrag hat sich geändert. Bitte schreib uns." without pay button.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) {
      ord.onlinePaymentReview = false
      ord.total = 15 // now below the €20 deposit → depositValid false, state = changed
      if (ord.onlinePayment) { ord.onlinePayment.deposit = 20; ord.onlinePayment.amountDue = 0; ord.onlinePayment.depositValid = false }
    }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Der Betrag hat sich geändert. Bitte schreib uns.')).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur/ })).toHaveCount(0)

  // 5. State: settled → "Hier ist online nichts mehr zu zahlen." + Track button.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) { ord.paymentState = 'paid'; ord.amountPaid = ord.total; ord.onlinePayment = null }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Hier ist online nichts mehr zu zahlen.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Bestellung verfolgen' })).toBeVisible()
})

test('Needs attention lists overdue online payment, online review, and missing photos before paint day', async ({ page }) => {
  await loginMockStaff(page)
  await page.goto('/staff/attention')
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible()

  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const base = raw.orders?.[0]
    if (!base) return
    const nowMs = Date.parse('2026-11-28T10:00:00Z')
    const overdue = {
      ...base,
      id: 'ord-overdue-test',
      code: 'AWGOVRD',
      source: 'stall',
      paymentState: 'unpaid',
      amountPaid: 0,
      handedOver: false,
      status: 'ACTIVE',
      onlinePayment: { mode: 'full', amountDue: 50, deposit: null, requestedAt: new Date(nowMs - 50 * 3600000).toISOString(), overdue: true, depositValid: true },
    }
    const review = {
      ...base,
      id: 'ord-review-test',
      code: 'AWGREV1',
      source: 'stall',
      paymentState: 'unpaid',
      amountPaid: 0,
      handedOver: false,
      status: 'ACTIVE',
      onlinePayment: null,
      onlinePaymentReview: true,
    }
    const missingPhotos = {
      ...base,
      id: 'ord-photos-test',
      code: 'AWGPHOT',
      source: 'stall',
      paymentState: 'paid',
      amountPaid: 50,
      handedOver: false,
      status: 'ACTIVE',
      onlinePayment: null,
      onlinePaymentReview: false,
      needsReview: false,
    }
    raw.orders.push(overdue, review, missingPhotos)
    const sunDay = raw.marketDays?.find((d: { date: string }) => d.date === '2026-11-29')
    if (sunDay && raw.items?.[0]) {
      raw.items.push({
        ...raw.items[0],
        id: 'orn-photos-test',
        orderId: 'ord-photos-test',
        kind: 'custom',
        productionStatus: 'not_started',
        handedOver: false,
        photos: [],
      })
      raw.blocks.push({
        id: 'blk-photos-test',
        orderItemId: 'orn-photos-test',
        marketDayId: sunDay.id,
        startHour: 11,
        endHour: 12,
      })
    }
    localStorage.setItem(key, JSON.stringify(raw))
  })

  await page.goto('/staff/attention')
  await expect(page.getByRole('link', { name: /AWGOVRD/ })).toContainText(/No online payment · 2 days/)
  await expect(page.getByRole('link', { name: /AWGREV1/ })).toContainText(/Online payment — check Stripe/)
  await expect(page.getByRole('link', { name: /AWGPHOT/ })).toContainText(/No photos · paints Sun 29 Nov/)
})

test('Responsive check: staff screens (1180x820, 820x1180, 390x844, 360x640) and customer pages (320, 390, 1280) have no horizontal overflow', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: true })

  // Capture order id, code and token for checking every changed screen.
  const { id, code, token } = await page.evaluate(() => {
    const draft = JSON.parse(sessionStorage.getItem('awg-sale-draft') || '{}')
    return { id: draft.order?.id as string, code: draft.order?.code as string, token: draft.order?.formToken as string }
  })

  // Check New sale step 3 (Send link) across all 4 staff viewports before finishing.
  await page.locator('label', { hasText: 'Send linkOnline' }).click()
  for (const viewport of [
    { width: 1180, height: 820 },
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(viewport)
    await expectNoOverflow(page)
  }

  await page.setViewportSize({ width: 1180, height: 820 })
  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByText(/Waiting for payment · €/)).toBeVisible()

  for (const viewport of [
    { width: 1180, height: 820 },
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(viewport)
    for (const route of [`/staff/orders/${id}`, `/staff/orders/${id}/details`, '/staff/attention', '/staff/agenda']) {
      await page.goto(route)
      await expect(page.locator('main')).toBeVisible()
      await expectNoOverflow(page)
    }
  }

  // Check New sale step 2 with Free slots across all 4 staff viewports.
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto('/staff/sales/new?fresh=1')
  await page.getByRole('button', { name: /\+ Add custom ornament/i }).click()
  await page.locator('article').nth(0).locator('label', { hasText: /Big 10 cm · €/ }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.locator('label', { hasText: 'Free slots' }).click()
  await expect(page.getByRole('list', { name: 'Free slots' })).toBeVisible()
  for (const viewport of [
    { width: 1180, height: 820 },
    { width: 820, height: 1180 },
    { width: 390, height: 844 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(viewport)
    await expectNoOverflow(page)
  }

  // Customer pages at 320, 390, 1280.
  await page.evaluate(() => {
    localStorage.removeItem('awg-staff-token')
    localStorage.setItem('awg-locale', 'de')
  })
  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport)
    for (const route of [`/form/${token}`, `/pay/${token}`, `/track/${code}`]) {
      await page.goto(route)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expectNoOverflow(page)
    }
  }
})
