# Send link UI: polish pass (brief for the build agent, 2026-12-11 night)

You already built the Send link screens from `tasks/send-link-ui-brief-2026-12-11.md`. This pass applies the owner's
latest decisions and an independent UX review that Claude checked and agreed. Work only in this folder, on the current
branch. Never push, merge or deploy. Code in English. Read `docs/reglas-aprendidas.md` §1, §2, §3, §5, §7 and §8
(newest entries) first: they are binding.

Source of truth for layout and copy: `tasks/send-link-prototype-2026-12-10/index.html` (updated tonight: step 2
paints first, step 3 asks how the customer pays first, the payment panel has no money actions while a link is open).
Where this brief and the prototype disagree, this brief wins.

**Verify before changing.** Many items say "verify": open the real screen (mock data, `npm run dev`) and change it
only if the problem is really there. In your report, list each item as done, already fine, or skipped with the reason.

## Server changes already made (frontend must follow)
- `PATCH /payment-state` paid/deposit while an online request is open → 409 `ONLINE_PAYMENT_OPEN`.
- Handing a parcel to Post without an address → 409 `POST_ADDRESS_MISSING`; with money still owed and no
  `collectMethod` → 409 `POST_BALANCE_DUE`. Both are in `lib/apiError.ts` and the mock.
- `OrderSummary.postAddressMissing` (Needs attention lists Post orders without an address from two days before
  painting). The public form view never carries `noEmail`/`noPhone`; the staff details response does.
- Mock: collecting at handover goes through `collectAtHandover` (ends the online request); keep it that way.
- Staff Customer details after painting has started: contact and address are saved, item changes ignored, a new
  photo refused (`FORM_LOCKED`); everything refused after handover (server and mock).

## New sale, step 2 (rename the step "Schedule" in the stepper)
1. Order of the card: "Pickup or Post" → "Painting" → "Pickup" (or "Post shipping"). Painting is the main decision;
   pickup follows from the slot, exactly as in the prototype:
   - Suggested is the earliest safe slot and needs no pickup first;
   - Free slots are not limited by a pickup day;
   - Pickup shows "Ready <day> · from <time>", then only days and hours from that moment, with the first possible one
     preselected so a plain sale needs no tap;
   - a later slot that makes the pickup impossible moves it to the first possible hour, with one line "Pickup moved
     to Sat 12 Dec · 16:00";
   - Post shows "Post collection <day> · Arrives <range>", computed from the slot with the existing shipping data.
   Never leave an impossible pickup selected. With several personalised ornaments, ready = the latest slot end.
2. No "Change" link next to the painting time: the "Suggested | Free slots" pill is the one way to change it.
3. One heading style for the three sections of the card (same size and weight); sub-labels inside Pickup ("Pickup
   day", "Pickup hour") one level below. No extra heading above the card (the stepper names the step).
4. Pickup hours before the ornament is ready are not shown, and there is no "Grey hours…" sentence.
5. Keep the existing pickup-day selector (a season has many days and two markets); only filter it to possible days.
6. "Pickup or delivery" becomes "Pickup or Post"; options "Market pickup" and "Post · +€5.00" (fee from settings,
   never written in code).
7. The Post info line is neutral (staff surface and border), never the green selection style; "No Post collection
   before Christmas" is an error style.
8. Verify: tapping a free slot assigns that slot's own start time (not always the first slot of the day).
9. Verify: Back on step 2 returns to step 1 without discarding the sale.

## New sale, step 3
10. Order: "How does the customer pay?" (Here | Send link) → the active payment card → the one "Customer details"
    card, with the QR block inside it when Here and something is missing. After sending: the "Waiting for payment"
    card comes first; after Here is done: the done card comes first.
11. Both choice tiles have neutral icons until one is selected; the selected one uses the selection style.
12. No "Nothing yet" line in an empty Customer details card: the button says "Add details and photos".
13. Balance labels follow the delivery everywhere: "Balance at pickup" / "Balance before shipping" (Here, Send link,
    done cards, order detail). Verify there is no hard-coded "Balance at pickup" or "Balance due" left.
14. After sending, the docked bar has two buttons: "New sale" and "Open order"; "Copy link" sits in the waiting card.
15. The staff note "Stripe asks for the e-mail." shows whenever the order has no e-mail, also with No e-mail ticked.
16. WhatsApp text (German by default, English when the customer language is English). Keep your privacy choice: no
    name in the text, it always starts "Hallo!" / "Hi!" (the examples below show where the greeting goes):
    - form only: "Hallo Anna, danke für deine Bestellung! Über diesen Link kannst du noch deine Fotos und Angaben
      schicken: <url>" ("… noch die fehlenden Angaben schicken" when photos are already there);
    - form then payment: "… Über diesen Link kannst du deine Angaben schicken und bezahlen: <url>" (deposit: "… und
      die Anzahlung machen");
    - pay only: "… Über diesen Link kannst du bezahlen: <url>" (deposit: "… die Anzahlung machen").
    English: "Hi Anna, thank you for your order! Use this link to send your photos and details: <url>" and the same
    pattern ("… send your details and pay", "… pay the deposit", "… pay").
17. Verify: leaving step 3 after the order exists opens the existing "order already created" dialog.
18. "Leave unpaid" at the stall ends in a neutral done state: "Saved as unpaid · AWG…", never a green tick with
    the total as if it were received. Payment method words are capitalised ("Cash", "Card").
19. When Stripe is unavailable (503 `ONLINE_PAYMENT_UNAVAILABLE`), the Send link card says in one line "Online payment
    is unavailable right now. Take the payment here." and Here stays available.

## Staff Customer details (`/staff/orders/:id/details`)
20. Staff look: white staff card, staff font and buttons, staff inputs. A valid field has no green fill (green is
    selection in the staff UI).
21. "Saved" appears only after a valid value was saved; an invalid value shows its error and is not saved; Back and
    Done behave the same (both wait for or flush the save; neither leaves an invalid value behind silently).
22. Each ornament is one compact line ("Big 10 cm · Red · Shiny · Name on the back") instead of the cat/dog preview.
23. A "Contact" heading above name, phone and e-mail; no read-only Pickup/Shipping rows at the end.
24. After painting has started, the server still saves the contact and the Post address but ignores item changes and
    refuses new photos (`FORM_LOCKED`); after handover it refuses everything. So: once painting has started, the
    photos, name on the back and note are read-only with one line "Painting has started: photos and the name on the
    back are fixed."; contact and address stay editable. After handover the whole page is read-only.

## Order detail
25. The "Online payment" card exists only while a request is open (waiting or processing). With a balance open and
    no request, "Request online payment" sits in the Payment card.
26. While a link is open the Payment panel shows the amounts and one line: "Collect at pickup, or stop the online
    payment first." No record or correct actions.
27. Verify: after a deposit with no link open, the rest can be recorded (cash or card).
28. Remove "Record payment after checking the money arrived." (the "Record payment" legend says it).
29. While painting waits for the payment, the production buttons (To paint / Painting / Ready) are hidden; show
    "Painting starts once the online payment is confirmed." and the schedule as a real link to Agenda.
30. Verify the processing ("Bank payment on its way."), review (warning + "Mark reviewed") and cancelled states.
31. Change amount dialog: the legend is "Amount".
32. "Handed to Post" refused with `POST_ADDRESS_MISSING` → show the message with a button "Add address" to Customer
    details; with `POST_BALANCE_DUE` → the existing collect step.

## Needs attention and Agenda
33. Needs attention: a row "No Post address" for `postAddressMissing`, opening Customer details. Verify the rows for
    "Check payment in Stripe" (review) and "No photos · paints <day>".
34. Agenda: "1 session" / "2 sessions". At 360 px the "Awaiting payment" tag never squeezes the order code: it wraps
    below the title line.

## Customer pages
35. QR form leading to payment: before the pay button, the price rows "Versand per Post" (if any), "Rabatt" (if any),
    "Gesamt", and with a deposit "Rest bei der Abholung" / "Rest vor dem Versand". The button carries what is paid now.
36. Plural lead with 2+ ornaments ("Damit ich deine Motive malen kann …"); errors name the ornament with 2+
    ("Kugel 1: Füge mindestens ein Foto hinzu.").
37. Verify: the back-name letter limit comes from settings everywhere (no hard-coded 5).
38. Post wording: reuse the exact Post range strings already used on `/buy` and Track; never invent new ones.
39. Replace literal `18px` spacing with tokens.
40. `/pay/:token` uses the QR form's larger reading scale, and has one clear message per state, no pay button where
    nothing is payable:
    - settled: "Diese Bestellung ist bereits bezahlt." + "Bestellung verfolgen";
    - processing: "Deine Zahlung wird bearbeitet.";
    - review or changed: "Bitte schreib uns kurz." with the contact block;
    - cancelled: "Diese Bestellung wurde storniert.";
    - none: open the form if details are missing, otherwise Track.
    English equivalents.
41. Receipt lines on `/pay` and Track: a personalised ornament "Rot · Glänzend · Groß 10 cm"; a ready-made piece never
    shows its internal stock code. Hide "Fotos oder Angaben ändern" when the form can no longer be edited.
42. Track while the online payment is still open: status "Zahlung ausstehend" (not "In der Werkstatt") and a primary
    button to the link ("Weiter zur Zahlung · …"). After a deposit: rows "Bezahlt" and "Rest bei der Abholung" /
    "Rest vor dem Versand". The late-confirmation state shows the order code and the contact block.

## Rejected (do not do)
- Pickup days as chips (many days, two markets).
- "Stop online payment" in red (it does not cancel anything).
- A "Schon gewählt" / "Already chosen" label (the owner called "Already agreed" weird).
- Collapsing the staff note or hiding the order summary below 1024 px (outside Send link, owner-approved as is).

## Tests and report
- Update `e2e/send-link.spec.ts` and the unit tests for every rule above that is testable (step 2 order and pickup
  derivation, step 3 order, payment panel with a link open, Post handover refusals, attention row, pay page states).
- Run `npm run lint`, `node --test tests/*.test.mjs`, `VITE_DATA_SOURCE=http npm run build`, and only the affected
  Playwright specs with `PW_PORT=5198 PW_WORKERS=2 npx playwright test <specs> --trace=off`. Delete `test-results`
  and `playwright-report` afterwards (the disk is almost full).
- Commit in small commits with clear messages. Report in under 40 lines: what changed, what was already fine, what
  you skipped and why, test results.
