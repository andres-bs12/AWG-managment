# Brief: build the Send link screens from the approved prototype (2026-12-11)

You are working in this git worktree (`.claude/worktrees/send-link-ui`, branch `feat/send-link-ui-2026-12-10`). Work
only here. Never push, merge, deploy or touch other worktrees. Commit on this branch when a part works (small commits,
English messages ending with `Co-Authored-By: Gemini <noreply@google.com>`).

## Source of truth

- **Prototype approved by the owner:** `tasks/send-link-prototype-2026-12-10/index.html`. Open it in a browser and click
  through every screen of the top selector and every "Cases" combination. Layout, order of blocks and **every staff and
  customer text** come from it. When the prototype and an old screen disagree, the prototype wins.
- **Corner cases (each needs a test):** `tasks/send-link-ui-corner-cases-2026-12-10.md`.
- **API contract (already implemented in backend, mock and `src/api/`):** `docs/frontend-api-swap.md`, section Send
  link. Do not change the backend. Change the mock only to fix a mismatch with the backend, and say so.
- **Rules you must follow:** `AGENTS.md`, `docs/reglas-aprendidas.md` (copy §1 no filler, §7 staff copy, spacing,
  colour, mobile, security), `docs/design-system.md` for public pages. Code, comments and identifiers in English.

## What to build

### New sale (`src/pages/staff/NewSalePage.tsx` and its components)
1. Step 2: remove the Post address card; the address never blocks creating the order. The button that creates the order
   reads "Continue"; the order code shows from step 3.
2. Step 2, "Painting plan": the chosen-time line (with the inline "Change" text button in Suggested) and the pill
   "Suggested | Free slots" (same segmented style as Market day | Post). Suggested is today's automatic safe time.
   Free slots reuses the look and data of `FreeSlotsPage` / `freeSlotsData.ts` (left-to-paint + painting days):
   only safe days, booked tiles not tappable, "Web checkout" greyed, "Free" chooses that day at the first free hour where
   the session fits (check with the existing capacity API before committing to it). Chips "Custom 1 · Custom 2" when
   several personalised ornaments share the plan; each keeps its own mode and time. No −/+ controls here.
3. Step 3 "Customer & pay": a "Customer details" card first (one-line summary, one button "Add details and photos" /
   "Edit details and photos"), then "How does the customer pay?" with "Here" and "Send link".
   - Here: the QR block "Customer fills the rest" with "Missing: …" only when something other than the e-mail is
     missing (a ticked No e-mail / No phone counts as given); then the existing payment fields.
   - Send link: Full / Deposit (50 % default, editable, Austrian decimals, inline error; allowed with Post too, balance
     label "Balance before shipping" for Post, "Balance at pickup" otherwise); the link kind chosen automatically
     ("Form, then payment" + "Missing: …", or "Payment only"); "Send on WhatsApp" and "Copy link". Sending calls
     `requestOnlinePayment` first. WhatsApp: `https://wa.me/<digits>?text=…` (or `https://wa.me/?text=…` without a
     phone) with a short German text and the link; no other personal data in the URL. Link: `/form/<token>` when the form
     is needed, else `/pay/<token>`.
   - Remove "Fill on this device instead" and any second "fill" action.

### Staff details form (new route, e.g. `/staff/orders/:id/details`)
"Customer details · CODE" as in the prototype: photos per ornament, name on the back, name, e-mail with a small
"No e-mail" checkbox, phone with "No phone", Post address when something goes by Post, note for Gaby. Everything
optional; autosave with a short debounce through `api.orders.saveCustomerDetails` (payload `noEmail` / `noPhone`:
true when ticked, false when unticked, absent otherwise); a "Saved" status line; "Done" goes back (to New sale step 3 or
the order). Reuse the customer form's photo components where possible. 409 FORM_LOCKED → read-only with the message.
No explanatory sentence under the title.

### Order detail (`OrderDetailPage.tsx`, `OrderItemCard.tsx`)
One "Customer details" card (summary, contact, "Edit details and photos"; with details missing and no online payment
waiting, the form link actions WhatsApp / Copy link / Show QR). Replace the old "Customer details needed" panel. The
"Online payment" card while `order.onlinePayment` exists (Waiting / overdue, amount, balance, link kind, sent, Send on
WhatsApp, Copy link, Change amount, Stop online payment; `processing` → "Bank payment on its way", nothing blocked).
"Request online payment" opens a dialog when no request is open. Painting held text, review notice + "Mark reviewed",
409 ONLINE_PAYMENT_ARRIVED re-reads the order.

### Needs attention (`OrderLookupPage.tsx`) and Agenda
Rows for overdue online payments, payments to check in Stripe, and "No photos · paints Fri 11 Dec"
(`photosMissingPaintDate`). Agenda: "Awaiting payment" on the session title line.

### Customer pages
- Summary rows at the end of the form and on `/pay`: the pickup/shipping row stacks its value under the label,
  left-aligned, and breaks only between the " · " parts; amount rows keep label left, amount right.
- `/form/:token` keeps one input model (owner, 2026-12-11): the live QR form with whatever staff entered prefilled in
  the same fields (photos in the tiles, back name, name, e-mail, phone, address). No summary blocks with "Change …"
  links. The ornament's chosen size/colour/finish stays a plain information card. At the end, the order summary (When,
  and with a deposit the rest "bei der Abholung" / "vor dem Versand"), then the button.
- `/form/:token` with a payment open: the one big button "Weiter zur Zahlung · 25,00 €" / "Weiter zur Anzahlung ·
  25,00 €" (EN "Continue to payment" / "Continue to deposit"); it saves, then starts the payment. **No Stripe wording on
  the button or under it.** Deposit line with "Rest bei der Abholung" / "Rest vor dem Versand".
- New `/pay/:token` page (pay-only) and its states, as in the prototype and corner cases 22–27. Follow `checkoutUrl`
  only for `https://checkout.stripe.com/…` or the same origin.
- Stripe returns to `/track/CODE?payment=done|cancelled`: "Zahlung wird geprüft…" until the server says paid (bounded
  polling); on cancel, back to the link saved on this phone, with what was typed.
- German and English strings in `LocaleContext`.

### Prices and fees always come from the server (owner, 2026-12-11)
Ornament prices, the name surcharge and the Post fee change in Stock. Never write an amount in UI code or copy (the
prototype's €45 / €35 / +€5 are sample data). New sale and the shop read the current prices from the prices API, as
`NewSalePage` already does. Order screens, the form and `/pay` show the order's own amounts from the server
(`order.total`, `onlinePayment.amountDue`, `PayView`). An existing order keeps the price agreed when it was sold. Labels
such as "Post (+€5)" or "Name on the back · +€5.00" are formatted from the setting. Add a Node test that fails if a new
Send link component contains a hard-coded euro amount.

### Neutral wording (owner, 2026-12-11: "we don't only sell pets")
Customers also order people, houses and other subjects. In its own commit, replace every pet-only text in
`src/i18n/LocaleContext.tsx`, `frontend/index.html` (title, description, og:title) and the waitlist e-mail in
`awg-tracking/.../service/mail/CustomerMailTemplates.java` (the only backend file you may touch, text only). Take the
form, pay and staff strings from the prototype. For the rest use these:
- `metaHomeTitle` / `<title>` / `og:title`: DE "ArtWithGab – Handbemalte Weihnachtskugeln nach deinem Foto · Wien",
  EN "ArtWithGab – Hand-painted Christmas ornaments from your photo · Vienna"; description in the same spirit.
- `shopLead`: DE "Ich male dein Foto von Hand auf eine Kugel. Du holst sie am Markt ab oder bekommst sie per Post.",
  EN "I hand-paint your photo onto an ornament. Pick it up at the market or receive it by post."
- `guideTypeSample`: DE "Dein Foto, von Hand in Wien gemalt.", EN "Your photo, hand-painted in Vienna."
- `yourPet`, `guideScreen_pet`, `formNeedPet` (remove it if nothing uses it), `formPhotos` and anything else saying
  pet / Tier / Haustier: neutral ("dein Motiv", "Fotos für die Kugel"). There is no separate "what to paint" field; do
  not add one.
List every changed string (old → new) in your report. Keep identifiers like `petName` as they are.

## Tests and checks (disk is almost full: about 5 GB free)
- Node tests for the pure rules (missing details, link kind, deposit parsing, WhatsApp URL, safe days, first free hour).
- Playwright on the mock: new specs for the six customer types (elderly with Post filled by staff + Here + no QR; QR at
  the stall; paid but took the QR home; WhatsApp partial → form link; WhatsApp complete → payment only; complete except
  e-mail → payment only), the Free slots pill, the pay page states, and the form with a payment open. Update the
  existing specs your changes break (new-sale-corner-cases, journey, pickup, qr-received, form…).
- Run only targeted specs: `PW_WORKERS=2 npx playwright test <spec> --trace=off --reporter=line`. Never the full suite,
  never traces or videos. Delete `test-results/` and `playwright-report/` when done.
- Before you report: `npm run lint`, `node --test tests/*.test.mjs`, `VITE_DATA_SOURCE=http npm run build` from
  `frontend/`, all green. Check every changed staff screen at 1180×820, 820×1180, 390×844 and 360×640 and the customer
  pages at 320, 390 and 1280: no sideways scroll, nothing clipped, docked bars on screen.

## Report (short)
What you built (by screen), the commits, test results with numbers, anything you could not do or changed from the
prototype and why.
