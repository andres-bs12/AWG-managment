import { expect, test, type Page } from '@playwright/test'
import { photo } from './helpers'

const DEMO_NOW = new Date('2026-11-28T10:00:00Z')

async function loginMockStaff(page: Page) {
  await page.clock.setFixedTime(DEMO_NOW)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('test-as-customer')) {
      localStorage.setItem('awg-staff-token', 'mock.staff-gaby.send-link')
      localStorage.setItem('awg-active-market-id', 'mkt-rathaus')
    }
  })
}

async function switchToCustomer(page: Page) {
  await page.evaluate(() => {
    sessionStorage.setItem('test-as-customer', '1')
    localStorage.removeItem('awg-staff-token')
    localStorage.setItem('awg-locale', 'de')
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
      // A row that scrolls sideways on purpose (the Agenda's day strip centres the chosen day) keeps chips off screen.
      let scrolls = false
      for (let node = el.parentElement; node && node.tagName !== 'MAIN'; node = node.parentElement) {
        const overflowX = getComputedStyle(node).overflowX
        if ((overflowX === 'auto' || overflowX === 'scroll') && node.scrollWidth > node.clientWidth + 1) { scrolls = true; break }
      }
      if (scrolls) continue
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
  // Step 2 is "Schedule", with no extra heading above the card, and cards ordered Pickup or Post -> Painting -> Pickup/Post.
  await expect(page.getByText('Schedule', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: /Pickup and paint|Post shipping and paint/ })).toHaveCount(0)
  await expect(page.locator('legend', { hasText: 'Pickup or Post' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Painting', exact: true })).toBeVisible()

  if (opts.post) {
    await page.locator('label', { hasText: /^Post · \+€/ }).click()
    await expect(page.getByRole('heading', { name: 'Post shipping', exact: true })).toBeVisible()
    // Step 2 never asks for the Post address.
    await expect(page.getByRole('heading', { name: 'Shipping address' })).toHaveCount(0)
    await expect(page.locator('#post-line1')).toHaveCount(0)
  } else {
    // Painting drives pickup: first possible day and hour are preselected automatically, with no disabled grey hours.
    await expect(page.getByRole('heading', { name: 'Pickup', exact: true })).toBeVisible()
    await expect(page.getByText(/^Ready .+ · from \d{2}:\d{2}$/)).toBeVisible()
    await expect(page.locator('button[disabled]').filter({ hasText: /^\d{2}:00$/ })).toHaveCount(0)
  }

  if (opts.discount) {
    await page.getByRole('button', { name: 'Give a discount' }).click()
    await page.locator('#sale-charged-total').fill(opts.discount)
  }

  const continueBtn = page.getByRole('button', { name: 'Continue', exact: true })
  await expect(continueBtn).toBeEnabled()
  await continueBtn.click()
  await expect(page.getByText('How does the customer pay?')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Customer details', exact: true })).toBeVisible()
  // Payment choice sits above Customer details, and empty details never say "Nothing yet".
  const payY = await page.getByText('How does the customer pay?').boundingBox().then(b => b?.y ?? 0)
  const detailsY = await page.getByRole('heading', { name: 'Customer details', exact: true }).boundingBox().then(b => b?.y ?? 0)
  expect(payY).toBeLessThan(detailsY)
  await expect(page.getByText('Nothing yet')).toHaveCount(0)
  await expect(page.getByText(/Fill on this device instead/i)).toHaveCount(0)
}

test('Customer type 1: elderly Post + Staff Customer details polish (validation, Back flush, compact line) + Here → no QR', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: true })

  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Customer details · AWG/ })).toBeVisible()
  // Compact ornament line, Contact heading, no "Already chosen" or bottom Pickup/Shipping summary.
  await expect(page.getByText('Already chosen')).toHaveCount(0)
  await expect(page.getByText(/Big 10 cm\s*·\s*Red\s*·\s*Shiny/)).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Contact' })).toBeVisible()
  await expect(page.locator('dt', { hasText: /^(Pickup|Shipping)$/ })).toHaveCount(0)

  await page.locator('input[type="file"]').first().setInputFiles(photo)
  await expect(page.getByText('1 of 6 photos')).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Oma Grete')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()

  // Invalid e-mail clears "Saved" and blocks top ‹ Back just like Done.
  await page.getByLabel('E-mail', { exact: true }).fill('not-an-email')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toHaveCount(0)
  await page.getByRole('button', { name: /Back/ }).click()
  await expect(page.getByText('Enter a valid e-mail.')).toBeVisible()
  await expect(page).toHaveURL(/\/details/)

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

  // Select Here: everything is given (No e-mail & No phone count as given), so NO QR inside Customer details!
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code' })).toHaveCount(0)
  await page.locator('label', { hasText: /^Cash$/ }).click()
  await page.getByRole('button', { name: /^Mark paid · / }).click()
  await expect(page.getByText(/received · Cash/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'New sale' }).last()).toBeVisible()
})

test('Customer types 2 & 3: inline QR in Customer details, Leave unpaid neutral state, Leave dialog on Back', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { withName: true })

  // Back on step 3 after order exists opens "Leave this sale?" dialog.
  await page.getByRole('button', { name: /Back/ }).click()
  await expect(page.getByRole('dialog', { name: 'Leave this sale?' })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  // Type 2: Here with missing details → QR sits inside the single Customer details card (no second card).
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code' })).toBeVisible()
  await expect(page.getByText(/Missing: name, e-mail, phone, photos, name on the back\./)).toBeVisible()

  // Leave unpaid shows neutral done state ("Saved as unpaid · AWG…").
  await page.locator('label', { hasText: /^Unpaid$/ }).click()
  await page.getByRole('button', { name: 'Leave unpaid' }).click()
  await expect(page.getByText(/Saved as unpaid · AWG/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Enlarge customer QR code' })).toBeVisible()

  // Open order → Customer details card offers form link + QR toggle.
  await page.getByRole('link', { name: 'Open order' }).click()
  await expect(page.getByRole('heading', { name: 'Customer details', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send on WhatsApp' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()
  await page.getByRole('button', { name: 'Show QR' }).click()
  await expect(page.getByRole('button', { name: 'Hide QR' })).toBeVisible()
})

test('Customer type 4: WhatsApp partial → Post deposit, Order detail rules, Agenda 360px, partial lock & Post handover refusal', async ({ page }) => {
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

  // Copy link calls requestOnlinePayment first and shows Waiting card with Copy link inside it; docked bar has 2 actions.
  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByText(/Waiting for payment · €22\.50/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Copy link|Link copied/ })).toBeVisible()

  // Open order → check Balance before shipping, payment panel locked cleanly, production buttons hidden while held.
  await page.getByRole('link', { name: 'Open order' }).click()
  await expect(page.getByText('Balance before shipping').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Online payment', exact: true })).toBeVisible()
  await expect(page.getByText('Collect when handing it to Post, or stop the online payment first.')).toBeVisible()
  await expect(page.getByText('Record payment after checking the money arrived.')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Correct payment' })).toHaveCount(0)
  await expect(page.getByText('Painting starts once the online payment is confirmed.')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Production status' })).toHaveCount(0)

  // Check Agenda at 360px: "Awaiting payment" wraps below the title line without overflowing.
  const schedLink = page.locator('a[href*="/staff/agenda"]').first()
  await schedLink.click()
  await page.setViewportSize({ width: 360, height: 640 })
  const awaitingTag = page.getByText('Awaiting payment').first()
  await expect(awaitingTag).toBeVisible()
  await expectNoOverflow(page)

  // Back to Order detail at desktop width: Change amount dialog legend says "Amount", then Stop online payment.
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goBack()
  await page.getByRole('button', { name: 'Change amount' }).click()
  await expect(page.getByRole('dialog').locator('legend', { hasText: /^Amount$/ })).toBeVisible()
  await page.locator('#dlg-online-deposit').fill('25,00')
  await page.getByRole('button', { name: 'Save amount' }).click()
  await expect(page.getByText('€25.00').first()).toBeVisible()

  await page.getByRole('button', { name: 'Stop online payment' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Stop online payment' }).click()
  await expect(page.getByText('Online payment stopped.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Request online payment' })).toBeVisible()

  // Record a deposit, then verify staff can record the remaining balance in Cash/Card.
  await page.locator('label', { hasText: /^Deposit$/ }).click()
  await page.locator('label', { hasText: /^Cash$/ }).click()
  await page.getByRole('button', { name: /^Mark deposit · / }).click()
  await expect(page.getByText('Deposit recorded.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Mark paid · / })).toBeVisible()

  // Fill Name on the back (still leaving Post address missing), then start painting to verify partial lock!
  await page.getByRole('button', { name: 'Edit details and photos' }).click()
  await page.getByLabel('Name on the back').fill('LUNA')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  // Start painting → Customer details partial lock: photos/backName/note disabled, Contact & Post address editable!
  await page.getByRole('button', { name: 'Painting', exact: true }).click()
  await page.getByRole('button', { name: 'Edit details and photos' }).click()
  await expect(page.getByText('Painting has started: photos and the name on the back are fixed.')).toBeVisible()
  await expect(page.getByLabel('Name on the back')).toBeDisabled()
  await expect(page.getByLabel('Note for Gaby')).toBeDisabled()
  await expect(page.getByLabel('Street and number')).toBeEnabled()
  await page.getByLabel('Name', { exact: true }).fill('Anna M. Huber')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  // Mark Ready (accepting confirm + CompleteOrderDialog) and pay balance, then test Post handover refusal for missing address → shows "Add address" button!
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Ready', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Mark.*ready/i }).click()
  await expect(page.getByText('1/1 completed')).toBeVisible()
  await page.getByRole('button', { name: /^Mark paid · / }).click()
  await expect(page.getByText('Marked as paid.')).toBeVisible()
  await page.getByRole('button', { name: 'Handed to Post' }).click()
  // A parcel goes to Post only with its number (owner, 2026-12-19); the missing address is still what stops it.
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Handed to Post' })).toBeDisabled()
  await page.getByRole('dialog').getByLabel('Post tracking number', { exact: true }).fill('AT1234567890')
  await page.getByRole('dialog').getByRole('button', { name: 'Handed to Post' }).click()
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Add address' })).toBeVisible()
})

test('Customer types 5 & 6: Stripe asks for e-mail even with No e-mail ticked, and 503 online payment unavailable', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: false })

  // Complete except e-mail (even with No e-mail ticked) → Payment only + Stripe asks for the e-mail.
  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await page.locator('input[type="file"]').first().setInputFiles(photo)
  await page.getByLabel('Name', { exact: true }).fill('Clara Weber')
  await page.getByLabel('Phone', { exact: true }).fill('+43 660 7654321')
  await page.getByRole('checkbox', { name: 'No e-mail' }).check()
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  await page.locator('label', { hasText: 'Send linkOnline' }).click()
  await expect(page.getByText('Payment only')).toBeVisible()
  await expect(page.getByText('Stripe asks for the e-mail.')).toBeVisible()

  // Type 5: add e-mail too → Payment only without Stripe hint.
  await page.getByRole('button', { name: 'Edit details and photos' }).click()
  await page.getByRole('checkbox', { name: 'No e-mail' }).uncheck()
  await page.getByLabel('E-mail', { exact: true }).fill('clara@example.at')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  await expect(page.getByText('Payment only')).toBeVisible()
  await expect(page.getByText('Stripe asks for the e-mail.')).toHaveCount(0)
})

test('New sale step 2: Back keeps draft, Free slots go by count, Painting drives pickup', async ({ page }) => {
  await loginMockStaff(page)
  await page.goto('/staff/sales/new?fresh=1')
  await page.getByRole('button', { name: /\+ Add custom ornament/i }).click()
  await page.locator('article').nth(0).locator('label', { hasText: /Big 10 cm · €/ }).click()
  await page.getByRole('button', { name: /\+ Add custom/i }).click()
  await page.locator('article').nth(1).locator('label', { hasText: /Big 10 cm · €/ }).click()
  await page.getByRole('button', { name: 'Continue' }).click()

  // Back on step 2 returns to step 1 without discarding the 2 ornaments.
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(page.locator('article')).toHaveCount(2)
  await page.getByRole('button', { name: 'Continue' }).click()

  // No "Change" link on the Painting card.
  await expect(page.getByRole('button', { name: 'Change', exact: true })).toHaveCount(0)
  await expect(page.getByText('Custom 1').first()).toBeVisible()
  await expect(page.getByText('Custom 2').first()).toBeVisible()

  await page.locator('label', { hasText: 'Free slots' }).click()
  const freeList = page.getByRole('list', { name: 'Free slots' })
  await expect(freeList).toBeVisible()

  // Slots go by count: a free slot is just "Free" and the server gives the hour (details in sale-slots.spec.ts).
  const freeBtns = freeList.getByRole('button', { name: /Free slot on/ })
  const count = await freeBtns.count()
  expect(count).toBeGreaterThan(1)
  await expect(freeBtns.first()).toHaveText('Free')
  await freeBtns.nth(Math.min(2, count - 1)).click()
  // Both ornaments have a slot, so the pickup hour is asked at once.
  await expect(page.getByRole('dialog').getByRole('heading', { name: /^Pickup / })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(freeList.locator('[data-ours="true"]').filter({ hasText: 'Custom 1' })).toHaveCount(1)
  await expect(page.getByText(/^Ready .+ · from \d{2}:\d{2}$/)).toBeVisible()

  // Switching back to Suggested restores automatic mode.
  await page.locator('label', { hasText: 'Suggested' }).click()
  await expect(page.getByRole('list', { name: 'Free slots' })).toHaveCount(0)
})

test('Customer /form/:token with 2 ornaments & payment open: plural lead, numbered errors, price rows, pays cleanly', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { post: false, withName: true, count: 2 })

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
  await switchToCustomer(page)

  await page.goto(`/form/${token}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Deine Bestellung' })).toBeVisible()
  // Plural lead text for 2 ornaments.
  await expect(page.getByText(/Damit ich deine Motive malen kann/)).toBeVisible()
  // Price rows before the pay button: Gesamt + Rest bei der Abholung.
  await expect(page.locator('dt', { hasText: /^Gesamt$/ })).toBeVisible()
  await expect(page.locator('dt', { hasText: /^Rest bei der Abholung$/ })).toBeVisible()
  const payBtn = page.getByRole('button', { name: /Weiter zur Anzahlung · (€\s*25,00|25,00\s*€)/ })
  await expect(payBtn).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/Stripe/i)

  // Submitting with missing fields names the ornament first ("Kugel 1: Füge mindestens ein Foto hinzu.").
  await payBtn.click()
  await expect(page.getByRole('alert')).toContainText('Kugel 1: Füge mindestens ein Foto hinzu.')

  // Fill both ornaments + contact and submit → lands on Track ?payment=done → confirmed banner + deposit breakdown!
  const fileInputs = page.locator('input[type="file"]')
  await fileInputs.nth(0).setInputFiles(photo)
  await fileInputs.nth(1).setInputFiles(photo)
  await page.locator('input[id^="back-"]').fill('LUNA')
  await page.locator('#form-name').fill('Anna Huber')
  await page.locator('#form-email').fill('anna@example.at')
  await page.locator('#form-phone').fill('+43 660 1234567')
  await payBtn.click()
  await expect(page).toHaveURL(/\/track\/AWG.*\?payment=done/)
  // The saved form leaves no draft behind on the way to the payment page: a customer who comes back from Stripe
  // without paying reads the saved form, photos included (a stale draft showed "0 von 6 Fotos").
  expect(await page.evaluate(key => sessionStorage.getItem(key), `awg-form-draft:${token}`)).toBeNull()
  await expect(page.getByText('Danke, deine Zahlung ist angekommen!')).toBeVisible()
  await expect(page.locator('dt', { hasText: /^Bezahlt$/ })).toBeVisible()
  await expect(page.locator('dt', { hasText: /^Rest bei der Abholung$/ })).toBeVisible()
})

test('Customer /pay/:token states, receipt finish, and Track open payment CTA', async ({ page }) => {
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

  await switchToCustomer(page)

  // 1. State: due (finish shown in receipt, Rabatt, Anzahlung jetzt, Rest bei der Abholung, Fotos oder Angaben ändern, no Stripe).
  await page.goto(`/pay/${token}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Deine Bestellung' })).toBeVisible()
  await expect(page.getByText(/Rot · Glänzend · Groß 10 cm/)).toBeVisible()
  await expect(page.getByText('Rabatt')).toBeVisible()
  await expect(page.getByText('Anzahlung jetzt')).toBeVisible()
  await expect(page.getByText('Rest bei der Abholung')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Fotos oder Angaben ändern' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur Anzahlung · (€\s*20,00|20,00\s*€)/ })).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/Stripe/i)

  // Track while online payment is open: chip says "Zahlung ausstehend" (not "In der Werkstatt") + primary button to /pay/:token.
  await page.goto(`/track/${code}`)
  await expect(page.getByText('Zahlung ausstehend').first()).toBeVisible()
  await expect(page.getByText('In der Werkstatt')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Weiter zur Anzahlung · (€\s*20,00|20,00\s*€)/ })).toHaveAttribute('href', `/pay/${token}`)

  // Cancel return from Stripe goes back to saved link on this phone.
  await page.evaluate(c => { sessionStorage.setItem(`awg-pay-return:${c.toUpperCase()}`, `/pay/${encodeURIComponent(c)}`) }, code)
  await page.evaluate(([c, tok]) => { sessionStorage.setItem(`awg-pay-return:${c.toUpperCase()}`, `/pay/${encodeURIComponent(tok)}`) }, [code, token])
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

  // 3. State: review → "Bitte schreib uns kurz." + Instagram & e-mail contact block, no pay button.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) { ord.onlinePaymentReview = true; if (ord.onlinePayment) ord.onlinePayment.processing = false }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Bitte schreib uns kurz.')).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Instagram' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'artwithgab@gmail.com' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur/ })).toHaveCount(0)

  // 4. State: changed → "Bitte schreib uns kurz." + contact block, no pay button.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) {
      ord.onlinePaymentReview = false
      ord.total = 15
      if (ord.onlinePayment) { ord.onlinePayment.deposit = 20; ord.onlinePayment.amountDue = 0; ord.onlinePayment.depositValid = false }
    }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Bitte schreib uns kurz.')).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Instagram' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur/ })).toHaveCount(0)

  // 5. State: none (link stopped, details already submitted) → redirects to Track.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) { ord.onlinePayment = null; ord.paymentState = 'unpaid'; ord.amountPaid = 0 }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page).toHaveURL(new RegExp(`/track/${code}`))

  // 5b. The rest after a deposit (Post asks it in "full" before shipping): the lines add up to what the button charges.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) {
      ord.total = 40
      ord.paymentState = 'deposit'
      ord.amountPaid = 20
      ord.paymentMethod = 'card'
      ord.onlinePayment = { mode: 'full', amountDue: 20, deposit: null, requestedAt: new Date().toISOString(), overdue: false, depositValid: true }
    }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Bezahlt', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Weiter zur Zahlung · (€\s*20,00|20,00\s*€)/ })).toBeVisible()

  // Back from Stripe on a phone without this link: a deposit recorded earlier proves nothing, never "angekommen".
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('awg-form-token:')) localStorage.removeItem(k) })
  await page.goto(`/track/${code}?payment=done`)
  await expect(page.getByRole('heading', { name: 'Zahlung wird geprüft…' })).toBeVisible()
  await page.waitForTimeout(2000)
  await expect(page.getByText('Danke, deine Zahlung ist angekommen!')).toHaveCount(0)

  // 6. State: settled → "Diese Bestellung ist bereits bezahlt." + Track button.
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) { ord.paymentState = 'paid'; ord.amountPaid = ord.total; ord.onlinePayment = null }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Diese Bestellung ist bereits bezahlt.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Bestellung verfolgen' })).toBeVisible()

  // 7. State: cancelled → "Diese Bestellung wurde storniert." (no stall QR wording).
  await page.evaluate(orderId => {
    const key = Object.keys(localStorage).find(k => k.startsWith('awg-mock-store'))!
    const raw = JSON.parse(localStorage.getItem(key) || '{}')
    const ord = raw.orders?.find((o: { id: string }) => o.id === orderId)
    if (ord) { ord.status = 'CANCELLED' }
    localStorage.setItem(key, JSON.stringify(raw))
  }, id)
  await page.goto(`/pay/${token}`)
  await expect(page.getByText('Diese Bestellung wurde storniert.')).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/Stand|QR/i)
})

test('Review fixes: details from the done step return to the order, per-ornament lock, no "collect later" with a link open', async ({ page }) => {
  await loginMockStaff(page)
  await createCustomSaleToStep3(page, { count: 2 })

  // Customer details opened from the done step (which is not kept) returns to the order, never to an empty New sale.
  await page.locator('label', { hasText: 'HereCash or card' }).click()
  await page.locator('label', { hasText: /^Unpaid$/ }).click()
  await page.getByRole('button', { name: 'Leave unpaid' }).click()
  await expect(page.getByText(/Saved as unpaid · AWG/)).toBeVisible()
  await page.getByRole('button', { name: 'Add details and photos' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /Customer details · AWG/ })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page).toHaveURL(/\/staff\/orders\/[^/]+$/)
  await expect(page.getByRole('heading', { name: 'Customer details', exact: true })).toBeVisible()

  // Painting starts on ornament 1 only: ornament 2 keeps taking photos and notes (the server locks per ornament).
  await page.getByRole('button', { name: 'Painting', exact: true }).first().click()
  await expect(page.getByText(/Painting/).first()).toBeVisible()
  await page.getByRole('button', { name: /details and photos/ }).click()
  const first = page.locator('form section', { has: page.getByRole('heading', { name: /Ornament 1\s+of\s+2/ }) })
  const second = page.locator('form section', { has: page.getByRole('heading', { name: /Ornament 2\s+of\s+2/ }) })
  await expect(first.getByText('Painting has started: photos and the name on the back are fixed.')).toBeVisible()
  await expect(second.getByText('Painting has started: photos and the name on the back are fixed.')).toHaveCount(0)
  await expect(page.getByLabel('Note for Gaby · Ornament 1')).toBeDisabled()
  await expect(page.getByLabel('Note for Gaby · Ornament 2')).toBeEnabled()
  await second.locator('input[type="file"]').setInputFiles(photo)
  await expect(second.getByText('1 of 6 photos')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()

  // A saved e-mail cannot be blanked (the server keeps it): say so instead of "Saved".
  await page.getByLabel('E-mail', { exact: true }).fill('lena@example.at')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByLabel('E-mail', { exact: true }).fill('')
  await expect(page.getByText('Type the new e-mail, or tick No e-mail.')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toHaveCount(0)
  await page.getByLabel('E-mail', { exact: true }).fill('lena@example.at')
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  // Both ornaments ready, then a payment link: the handover can only collect, never "collect later".
  await expect(page.getByRole('heading', { name: 'Customer details', exact: true })).toBeVisible()
  for (let i = 0; i < 2; i++) {
    page.once('dialog', dialog => void dialog.accept())
    await page.getByRole('button', { name: 'Ready', exact: true }).nth(i).click()
    const confirm = page.getByRole('dialog').getByRole('button', { name: /Mark.*ready/i })
    if (await confirm.isVisible().catch(() => false)) await confirm.click()
  }
  await expect(page.getByText('2/2 completed')).toBeVisible()
  await page.getByRole('button', { name: 'Request online payment' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByRole('heading', { name: 'Online payment', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Mark picked up' }).click()
  const handover = page.getByRole('dialog', { name: 'Hand over' })
  await expect(handover.getByRole('button', { name: /^Collect .* & hand over$/ })).toBeVisible()
  await expect(handover.getByRole('button', { name: 'Hand over, collect later' })).toHaveCount(0)
})

test('Needs attention lists overdue online payment, Check payment in Stripe, No photos, and No Post address (opens Customer details)', async ({ page }) => {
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
    const missingAddress = {
      ...base,
      id: 'ord-addr-test',
      code: 'AWGADDR',
      source: 'stall',
      paymentState: 'paid',
      amountPaid: 55,
      handedOver: false,
      status: 'ACTIVE',
      onlinePayment: null,
      onlinePaymentReview: false,
      needsReview: false,
    }
    raw.orders.push(overdue, review, missingPhotos, missingAddress)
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
      raw.items.push({
        ...raw.items[0],
        id: 'orn-addr-test',
        orderId: 'ord-addr-test',
        kind: 'custom',
        productionStatus: 'not_started',
        handedOver: false,
        photos: [{ id: 'p-addr', name: 'ref.jpg', dataUrl: 'data:image/jpeg;base64,AA' }],
        delivery: { kind: 'post', deliveryDate: '2026-12-01' },
      })
      raw.blocks.push({
        id: 'blk-addr-test',
        orderItemId: 'orn-addr-test',
        marketDayId: sunDay.id,
        startHour: 12,
        endHour: 13,
      })
    }
    localStorage.setItem(key, JSON.stringify(raw))
  })

  await page.goto('/staff/attention')
  await expect(page.getByRole('link', { name: /AWGOVRD/ })).toContainText(/No online payment · 2 days/)
  await expect(page.getByRole('link', { name: /AWGREV1/ })).toContainText(/Check payment in Stripe/)
  await expect(page.getByRole('link', { name: /AWGPHOT/ })).toContainText(/No photos · paints Sun 29 Nov/)
  const addrRow = page.getByRole('link', { name: /AWGADDR/ })
  await expect(addrRow).toContainText(/No Post address/)
  await addrRow.click()
  await expect(page).toHaveURL(/\/staff\/orders\/ord-addr-test\/details/)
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
  await switchToCustomer(page)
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
