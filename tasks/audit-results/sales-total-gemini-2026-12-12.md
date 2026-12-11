# Gemini 4 Neon (agy) — review of Sales: cancelled orders, total, Due filter (2026-12-11/12)

## Pass 1

1. **SHOULD FIX** — `frontend/src/pages/staff/SalesPage.module.css`
   - **Scenario:** Each `.sale` row (`<Link className={styles.sale}>`) is its own CSS Grid container. Changing the fourth track from `minmax(0, 0.9fr)` to `minmax(max-content, 0.9fr)` breaks vertical column alignment across rows on tablet/narrow-desktop widths (e.g. iPad portrait at 768–820px, where `0.9fr` is ~130–150px): rows with `"Paid"` or `"Unpaid"` size column 4 to `0.9fr`, while rows with `"Deposit · €125.50 due"` or `"Cancelled · €120.00 paid"` freeze column 4 at its larger `max-content` width and shrink columns 1–3, shifting the `items`, `location`, and `amount` columns out of alignment from row to row.
   - **Fix:** Give column 4 a consistent fixed minimum length across all rows (e.g. `minmax(11.5rem, 0.9fr)` or `minmax(12rem, 0.9fr)`) so every row computes identical column widths while still keeping `"Deposit · €56.49 due"` on one line.

2. **SHOULD FIX** — `frontend/src/pages/staff/SalesPage.module.css`
   - **Scenario:** Under `@media (max-width: 767px)`, `.sale` uses `grid-template-columns: minmax(0, 1fr) minmax(0, max-content);` intending for the amount column to take its text width first. Per CSS Grid's Maximize Tracks algorithm, because Track 2's minimum is `0` (not intrinsic), both tracks enter with `baseSize = 0` and split free space 50/50 until one hits its growth limit. On a 360px phone (~284px available inside the row, so half is ~142px), any amount label wider than ~142px (such as `"Deposit · €125.50 due"` or `"Cancelled · €120.00 paid"`) is capped at 50% and wraps onto two lines even when the customer name in Track 1 is short with unused space beside it.
   - **Fix:** Use `grid-template-columns: minmax(0, 1fr) max-content;` (so Track 2's `baseSize` resolves to `max-content` first before Track 1 gets the remaining space), or `minmax(0, 1fr) auto` with `white-space: nowrap` on `.payment`/`.total`.

3. **SHOULD FIX** — `frontend/src/pages/staff/SalesPage.tsx`
   - **Scenario:** On the default view (no `state` filter) or `source=web`, unconfirmed web checkouts (`Checkout pending` / `Payment review`) remain listed with normal bold totals and are included in `totalElements`, but are excluded from `received.count` and `received.total`. If 4 confirmed sales (€50 each) and 1 `Checkout pending` web order (€50) match, the page renders 5 rows totaling €250 while the totals strip right above reads `Total · 4 sales` and `€200.00` with no explanation, making it look like €50 and 1 order were dropped.
   - **Fix:** When `result.totalElements > result.received.count`, show a brief clarifying note (e.g. `"Excludes 1 unconfirmed web checkout"` using `result.totalElements - result.received.count`) and/or visually mute unconfirmed web totals so staff immediately see why those rows are not in the count or sum.

4. **SHOULD FIX** — `awg-tracking/src/test/java/com/artwithgab/awg_tracking/SalesApiTests.java` (and `frontend/tests/sales.test.mjs`)
   - **Scenario:** Three rules are not actually proved by the new tests:
     1. **Legacy `status = NULL` rows:** No backend test inserts an order with `status = null`. If the JPA predicate were mistakenly written `cb.notEqual(root.get("status"), "CANCELLED")` without `cb.isNull(...)`, SQL `NULL <> 'CANCELLED'` would silently drop every legacy order in production tonight while all tests still pass.
     2. **Cancelled `REVIEW` orders:** Both `SalesApiTests.aCancelledOrderIsListedOnlyUnderCancelled` and `frontend/tests/sales.test.mjs` loop over `state = "review"` expecting `0` results, but neither creates a cancelled order with `checkoutStatus = REVIEW`, so that assertion passes vacuously even if `state=review` stops excluding cancelled orders.
     3. **MCP 7-arg `listSales`:** `calendarRangeUsesViennaInclusiveDays` removed its cancelled-order assertion, leaving no test in `SalesApiTests` exercising the 7-arg `listSales` (`withCancelled = true`) path to prove cancelled orders remain listed there while staying out of `received`.
   - **Fix:** Add a `status = null` order and a cancelled `CheckoutStatus.REVIEW` order to `aCancelledOrderIsListedOnlyUnderCancelled` (and a cancelled `review` row to `frontend/tests/sales.test.mjs`), and add a test calling the 7-arg `orderService.listSales(...)` verifying cancelled orders appear in `orders` but not in `received`.

5. **SHOULD FIX** — `frontend/e2e/sales.spec.ts`
   - **Scenario:** The new E2E test has several blind spots where broken rules would still pass:
     1. In `for (const state of ['due', 'unpaid', 'deposit', 'paid'])`, `results` already lacks `AWG0103` before the loop. Checking `Loading sales…` count `0` then `not.toContainText('AWG0103')` can race and pass against the previous state's DOM before the new fetch settles. Worse, `AWG0103` is a cancelled `deposit` order (never `unpaid`), so the `state=unpaid` iteration would pass even if cancelled unpaid orders still appeared under Unpaid.
     2. `await axe(page)` and `document.documentElement.scrollWidth <= innerWidth` are only executed under `state=cancelled`, where the new totals `<dl>` is unmounted and no `data-due` rows exist — so neither the new 2x2 totals strip nor `.payment[data-due]` color contrast is ever checked by `axe` or tested for overflow.
     3. Nothing asserts the 2x2 grid layout on phones or that the `Filters` button actually wraps below the period control on 360px phones (the `<dd>` `scrollWidth <= clientWidth` check would still pass if all four cells stayed in one row or `<dt>` overflowed).
   - **Fix:** Also cancel an `unpaid` order (checking its row reads `'Cancelled'` without `€0.00 paid` and is excluded from `state=unpaid`); in the state loop, assert a known expected row or count for each state so the test waits for the fresh response; run `axe(page)` and the horizontal-overflow check on the default and `state=due` views as well; add bounding-box assertions for the 2x2 totals grid and the wrapped `Filters` button at `360x640`.

6. **MINOR** — `frontend/src/pages/staff/SalesPage.module.css`
   - **Scenario:** Line 6 sets `.filterRow > div { margin-bottom: 0; }`, directly contradicting the added comment and rule on lines 8–9 (`/* The fields keep their bottom margin; the button lines up with their controls. */ .filterRow > button { margin-bottom: var(--space-4); }`). If `<Field>` renders a `<div>` whose bottom margin is zeroed by `.filterRow > div` (specificity `0,1,1` > `.field`'s `0,1,0`), the `Clear` button is lifted `--space-4` above the `<select>` controls on desktop/tablet and gains extra trailing margin on mobile. Additionally, keeping an explicit 4th `auto` column in `repeat(3, minmax(0, 1fr)) auto` when `Clear` is not rendered (`filterCount === 0`) still inserts the 3rd `column-gap`, narrowing the three selects and causing a slight horizontal shift when `Clear` appears/disappears.
   - **Fix:** Verify `<Field>`'s rendered element/margin; if `.filterRow > div { margin-bottom: 0; }` applies, remove `.filterRow > button { margin-bottom: var(--space-4); }` (and apply the 4th `auto` track only when `Clear` is rendered, e.g. via a `data-has-clear` attribute).

7. **MINOR** — `frontend/src/pages/staff/SalesPage.tsx` (and `SalesPage.module.css`)
   - **Scenario:** `<dl aria-label="Totals">` puts `aria-label` on an element with no ARIA role, which screen readers (VoiceOver/NVDA/JAWS) commonly ignore (as reflected by `sales.spec.ts` having to query it via `xpath=ancestor::dl[1]`). Clicking `Clear` also unmounts the focused `<Button>` immediately (`filterCount` drops to `0`), dropping keyboard focus to `document.body`. In `forced-colors` mode, the mobile 2x2 strip's `gap` + `background: var(--staff-line)` dividers disappear because backgrounds are stripped.
   - **Fix:** Wrap the `<dl>` in `<section aria-label="Totals">` (or add a visually hidden heading), move focus to a persistent control (such as the Payment select or Filters toggle) inside `clearFilters()`, and optionally add `border` fallback for `forced-colors: active`.

SAFE TO SHIP

## Pass 2 (after the fixes)

All 7 items from the first pass are resolved or soundly justified (including #2: per CSS Grid 12.5–12.7, track 1's infinite limit clamps to 0 before Maximize Tracks, so track 2 claims up to its `max-content` width first and track 1 takes the remainder without overflowing). No blockers or regressions found in the new changes (`saleDue`, `/staff/search`, Clear focus, column alignment, or tests). Two minor items remain:

1. **MINOR** — `awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/OrderService.java` (lines 932–937) and `frontend/src/lib/sales.ts` (lines 54–59)
   - **Scenario:** `saleDue()` now returns `0` for `paymentState === 'paid'` to guard against legacy records where `amountPaid < total` (tested with `total: 50, amountPaid: 0`). However, both `OrderService.listSales` and `filterSales` still add `max(0, total - amountPaid)` to `received.due` for `PAID` orders. If any such legacy record exists in production, filtering by `Payment = Paid` will display a non-zero `Due` in the totals strip above rows that all read `Paid`, and the All-view `Due` total will be higher than the `Payment = Due` filter's `Due` total.
   - **Fix:** Confirm no live `PAID` orders have `amount_paid < total` (or backfill `amount_paid` on those rows) so `card + cash + other + due == total` stays consistent with `saleDue()` and the `Due` filter.

2. **MINOR** — `awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/OrderService.java` (lines 932–944)
   - **Scenario:** When `state` is `cancelled`, `pending`, or `review`, `listSales` still executes a second unpaged `orderRepository.findAll(filters)` that loads every matching order across all pages into memory, only to skip every single row via `if (order.isCancelled() || order.isUnconfirmedWeb()) continue;` and return all zeros. As cancelled/abandoned checkouts accumulate over time, this query does wasted full-table/index work on every page load of those filters.
   - **Fix:** Guard the totals loop with `if (!Set.of("cancelled", "pending", "review").contains(state))` and return zero `Received` directly without running the second `findAll`.

SAFE TO SHIP

## What was done

Pass 1: findings 1, 3, 4, 5, 6 and the focus part of 7 fixed before the commit; 2 is not a defect (measured at 320 px; Gemini agreed in pass 2). Pass 2: finding 1 checked against production with a read-only count on 2026-12-12 (0 paid orders with less or more received than their total); finding 2 left as is (a few dozen orders).
