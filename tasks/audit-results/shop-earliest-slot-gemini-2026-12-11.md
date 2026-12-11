# Gemini 4 Neon review: web shop takes the earliest painting slot (2026-12-11)

Read-only review through `agy --model gemini-4-neon-high --mode plan -p` with the diff of commit `a29b069` pasted in the prompt ("TEXT ONLY"). Verdict: **SAFE TO SHIP**, five findings. What was done about each is in the PR description and in `docs/agent-routing.md`.

---

### 1. Correctness review of the diff

- **Equivalence between `pickupDays` and `checkout` (`ShopService.java`) — FINE.**
  The claim that one forward `plan(...)` answers every pickup day holds mathematically for any non-empty list of custom ornaments:
  - `AgendaService.findFreeSlot` takes `(s, date, duration, null, null, taken.get(date), null, null)` and does not depend on `delivery`.
  - By induction on ornament index, for any `delivery > max(slot.date)`, `plan(s, delivery, durations)` tests the exact same days and places every ornament in the exact same slot. For any `delivery <= max(slot.date)`, the first ornament whose slot had `date >= delivery` sees the exact same `taken` map on `[notBefore, delivery)` and fails, returning `null`.
  - `checkout` also calls `s.assertPaintingLocation(slot.date, pickupDay)`, which cannot disagree because `slot.date < deliveryDate` (never same-day).
  - `pickupDays` computes `painted` with `.max(Comparator.naturalOrder())` rather than taking the last element of `slots`, which is essential and correct (see ornament ordering below).

- **Ornament ordering vs. slot ordering (`ShopService.java`) — FINE, with one caveat to verify downstream.**
  - `durations(items)` sorts descending (`1.25` before `1.0`), matching `checkout`'s `customs` sort (`withName() ? 0 : 1`). Index `i` in `slots` stays paired with `customs.get(i)`.
  - Because `plan()` restarts from `notBefore` for each ornament, a `1.0h` ornament can legitimately backfill an earlier day that only had a 60-minute gap (where a `1.25h` ornament failed). That means `slots` is **not guaranteed to be in chronological order**. `pickupDays` handles this properly via `.max(...)`, and `planShipping` only requires every slot to be `< collectionDate`. Just make sure nothing below `Customer customer = new Customer();` in `checkout` assumes `slots.getFirst()`/`slots.getLast()` are chronologically earliest/latest.
  - Note: First-Fit Decreasing across mixed `1.25h`/`1.0h` days is heuristic (e.g., a 2.0h Wed + 1.25h Thu can fail `[1.25, 1.0, 1.0]` even though `[1.0, 1.0]` on Wed + `1.25` on Thu fits), but that was already true with backward search and does not break `pickupDays`/`checkout` agreement.

- **Off-by-one upper bound in `pickupDays` (`ShopService.java:233`) — minor defect.**
  `plan(s, last.plusDays(1), durations)` searches up to `date == last` inclusive. Because painting must be strictly before pickup (`d <= last`), any ornament placed on `last` can never enable a pickup day `<= last` — the loop immediately discards every `d <= last` via `if (!d.isAfter(painted)) continue;`. It produces the right result, so it is benign, but it does unnecessary work on `last` (including on `today == seasonEnd().minusDays(1)` where it finds a slot on `seasonEnd()` and throws it away) and makes the bound look off-by-one. It should be `plan(s, last, durations)` (and short-circuit `if (first.isAfter(last)) return out;` before planning).

- **Empty `items` list & null handling (`ShopService.java:183, 200, 235, 300`) — real edge-case defect if controller DTOs don't reject them.**
  - `requireCustomOnly` throws `NullPointerException` (500) if `items` is `null` or contains a `null` element.
  - If `items` is empty (`[]`), `durations(items)` is `[]` and `plan(...)` returns `[]` (non-null):
    - In `pickupDays`, the new `.orElse(today)` sets `painted = today`, so `pickupDays([])` returns every open stall day in `[first, last]` even when all painting days are closed or full.
    - In `planShipping` (with `leadDays = 1`, `paintFrom = null`), `readyOn = today`, so `shippingQuote([])` returns `collectionDate = tomorrow` (if Post collects tomorrow) even when all painting days are closed.
  - If the controller DTOs already enforce `@NotEmpty` and `@NotNull` elements, `.orElse(today)` is still misleading dead code; if they do not, `ShopService` should reject empty/null `items` with `400`.

- **Date bounds in `plan` and `planShipping` (`ShopService.java`) — FINE.**
  `notBefore = max(today + 1, paintFrom)` and `date.isBefore(delivery)` enforce strictly before handoff, never before tomorrow, and never before `paintFrom`. `maxPaintings` and painting hours are enforced inside `AgendaService.findFreeSlot` (with `extraBusy.size()` counting earlier ornaments of the same order).

---

### 2. Behaviour regressions for customers or staff (not covered by tests)

- **Abandoned `PENDING` checkouts now directly starve tomorrow's slots and push Post deadlines back.**
  Previously, an abandoned checkout for a pickup 3 weeks out only held a slot 3 weeks out. Now, any `PENDING` checkout — even for a Dec 20 pickup — immediately grabs tomorrow's earliest painting slots until it expires.
  - Real orders placed before that expiry get pushed onto later days (and potentially onto a later Post collection window, or `SHIPPING_UNAVAILABLE` right before the Dec 18 cutoff).
  - When the `PENDING` checkout expires, it leaves a hole in tomorrow's schedule while already-confirmed orders remain on later days (no compaction).
  - Even with the `2` pending per email/IP cap and `maxOpenCheckouts`, a few concurrent abandoned checkouts can transiently stall near-term availability.

- **Near-term walk-in capacity and `make-room` pressure.**
  The removed comment noted that backward search kept early slots free for stall customers. Front-loading tomorrow with distant-pickup web orders is the owner's explicit decision, so it is expected, **but** staff will hit `make-room` on tomorrow's agenda far more often.
  - `ShopPickupTests` was adjusted from `12:00 -> 13:00` (Fri Dec 4) to `10:00 -> 11:00` (Wed Nov 25), which only exercises moving +1h on a day that still has a free painting slot. It does **not** verify what `make-room` does when tomorrow is completely full (after-hours vs. spilling to the next day), nor that spilling to a later day respects `handoffDate`, Post `collectionDate`, `paintingOpen`, and `paintingMarketId` (e.g., never pushing onto the pickup day of a different stall).

- **Longer paint-to-handoff gap across two stalls (`paintingMarketId`) — operational note, no code regression.**
  Web orders are always painted on `date < handoffDate`, so `assertPaintingLocation` (same-day cross-stall check) will not fail. Operationally, pieces painted 2–3 weeks early will sit in storage longer before transport to the pickup stall.

- **`seasonEnd()` and `maxDaysAhead=60` — FINE in `pickupDays` and `planShipping`.**
  `pickupDays` clamps `last` to `min(today + maxDaysAhead, seasonEnd())`, matching `checkout`. `planShipping` stops at `min(last, lastCollectionBeforeLastArrival)`.

- **Frontend mock for pickup days (potential regression outside the diff).**
  The diff updates `frontend/src/lib/postShipping.ts` for Post, and the docs mention only `planPostShipping`. If the frontend mock mode also implements a local `pickup-days` / pickup-checkout planner, it was not updated and will still search backwards 7 days.

---

### 3. Performance and abuse risk on public endpoints

- **`planShipping` still re-scans from `notBefore` on every Post collection window — real performance/lock issue (`ShopService.java:200-215`).**
  - `pickupDays` was rightly converted to a single `plan()` call, actually making `pickupDays` ~7x faster than before.
  - `planShipping` was **not** updated: it loops over every candidate Post collection window `W` up to `maxDaysAhead = 60` (~17 windows for Tue/Fri, more if overrides open extra days) and calls `plan()` from scratch each time. With the 7-day cap removed, every failed candidate re-scans the entire failing prefix `[notBefore .. prevWindow)`.
  - Inside `plan()`, each of `K` ornaments restarts from `notBefore`, giving `O(W * K * D)` calls to `findFreeSlot` (each copying and sorting `busyOn(date)`). If `items` has no tight `@Size(max=...)` cap on `/api/shop/shipping-quote` (a cheap unauthenticated JSON POST), a single request with a large `items` array when capacity is tight can trigger tens of thousands of `findFreeSlot` calls, amplifying CPU per rate-limited request.
  - Worse, `checkout` calls `planShipping` **while holding `calendarService.lockSchedule()`**, so slow Post plans stall all concurrent checkouts and staff agenda writes.
  - **Clean fixes (exact same semantics):**
    1. Apply the same single-plan approach to `planShipping`: find the last valid collection date `<= last` (or pass `last.plusDays(1)`), run `plan(...)` once, take `painted = max(slot.date)`, then call `shipping.windowAfter(max(readyOn, painted))` once (checking `<= last`). That removes the `W` multiplier completely.
    2. In `plan()`, keep a `LocalDate cursor` across consecutive ornaments with the same duration (only resetting `cursor = notBefore` when `duration < prevDuration`, i.e., `1.25 -> 1.0`). Because `taken` only grows, a day that failed for `1.25` cannot succeed for the next `1.25`. This drops `plan()` from `O(K * D)` to `O(K + 2D)`.

- **`pickupDays` (`ShopService.java:220-245`) — IMPROVED, low risk if `items` is bounded.**
  Down from `O(60 * K * 7)` to `O(K * 60)` (and `O(K + 120)` with the cursor optimization above). Verify that `PickupDaysRequest`/`ShippingQuoteRequest` cap `items.size()`.

- **Slot-starvation abuse on `/api/shop/checkout`.**
  As noted in section 2, opening `PENDING` checkouts for distant dates now blocks tomorrow's painting slots instead of slots weeks away. Existing IP/email/global pending caps limit scale, but the blast radius of each abandoned checkout is now much higher.

---

### 4. Missing tests

- `ShopEarliestSlotTests`: Post order with `awg.post.paint-from` set later than tomorrow paints on `paint-from` (not tomorrow) and ships on the first collection strictly after it.
- `ShopEarliestSlotTests`: `awg.shop.lead-days > 1` starts painting tomorrow while keeping pickup and Post collection at or after `today + leadDays`.
- `ShopEarliestSlotTests`: Mixed order `[named, unnamed]` where Wed only has a 1.0h gap places named on Thu and backfills unnamed on Wed, and `pickupDays` starts after Thu (not Wed) with `checkout` agreeing.
- `ShopEarliestSlotTests`: Expiring or cancelling a `PENDING` checkout releases its earlier slot for the next order, while a `REVIEW` checkout keeps holding its hours.
- `ShopEarliestSlotTests`: Two stalls open on one pickup day (with and without `primaryPickupMarketId`), and painting on a two-stall day with `paintingMarketId` set, agree between `pickupDays` and `checkout`.
- `ShopEarliestSlotTests`: Concurrent checkout taking the last slot before a Post collection window causes `checkout` to return `409 SHIPPING_WINDOW_CHANGED`.
- `ShopEarliestSlotTests`: Cancelled or holiday Post collection day is skipped on the backend when earliest painting finishes just before it.
- `ShopEarliestSlotTests`: Season-end boundary (`today == seasonEnd().minusDays(1)` and `today == seasonEnd()`, and last ornament only fitting on `seasonEnd()`) offers no pickup days and refuses checkout.
- `ShopEarliestSlotTests`: `maxDaysAhead` boundary excludes pickup days and Post collections beyond `today + maxDaysAhead`.
- `ShopEarliestSlotTests`: Empty `items` list (`[]`) is rejected with `400` on `/api/shop/pickup-days` and `/api/shop/shipping-quote` (does not return available dates when painting is closed).
- `ShopPickupTests`: `make-room` on a full tomorrow (`Wed`) moves the web order without violating its `handoffDate` / Post `collectionDate` or painting-market rules.
- `frontend/tests/post-shipping.test.mjs`: `planPostShipping` with `leadDays > 1` and with `config.paintFrom` set matches `ShopService.planShipping`.

---

### 5. Does the mock mirror match the backend?

**No — `frontend/src/lib/postShipping.ts` (`planPostShipping`) diverges from `ShopService.planShipping` + `ShopService.plan` in two places:**

1. **`leadDays > 1` bug (main divergence):**
   - `ShopService.plan` sets `notBefore = max(today + 1, paintFrom)` (painting always starts tomorrow; `leadDays` only delays the handoff/collection via `readyOn = today + leadDays - 1`).
   - `postShipping.ts` sets `leadFloor = addUtcDays(input.today, leadDays)` and `notBefore = max(paintFrom, leadFloor)`.
   - With `leadDays = 1` (current default), both equal `today + 1`, so the bug is hidden. With `leadDays = 2` (e.g., `today = Mon`, collection `Wed`): Java paints `Tue` and ships `Wed`; TS starts `notBefore = Wed`, fails `date < Wed` on `Wed`, paints `Wed`, and pushes shipping to `Fri`.
2. **`paintFrom` not applied to `readyFloor`:**
   - Java clamps `readyOn` up to `paintFrom` before calling `shipping.windowAfter(readyOn)`.
   - TS computes `readyFloor = addUtcDays(input.today, leadDays - 1)` without clamping to `config.paintFrom`. For non-empty items this only wastes loop iterations; for empty `items` it returns a collection date on or before `paintFrom`.
3. For `leadDays = 1`, `paintFrom = undefined`, and non-empty custom items, the mock loop matches the backend.

---

### Findings (most severe first)

1. **`frontend/src/lib/postShipping.ts` (`planPostShipping`) — Mock diverges from backend when `leadDays > 1` (and on `paintFrom` with empty items).**
   `notBefore` uses `today + leadDays` instead of `today + 1`, shifting painting later and making `collectionDate == today + leadDays` impossible to fill; `readyFloor` is also not clamped to `config.paintFrom`. Fix by setting `leadFloor = addUtcDays(input.today, 1)` and clamping `readyFloor` to `config.paintFrom`.

2. **`awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/ShopService.java` (`planShipping`, `plan`) — Quadratic/repeated rescanning up to 60 days, including under `ScheduleLock`.**
   Removing the 7-day cap without switching `planShipping` to a single `plan()` call (like `pickupDays`) makes `planShipping` re-scan `[notBefore .. candidate)` from scratch on every failed Post window (`O(W * K * D)`), running unauthenticated on `shipping-quote` and under `calendarService.lockSchedule()` on `checkout`. Refactor `planShipping` to plan once and keep a per-duration date cursor inside `plan()`.

3. **`awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/ShopService.java` (`pickupDays`, `planShipping`, `requireCustomOnly`) — Unsafe empty/null `items` handling if controller DTO validation is absent.**
   `pickupDays([])` falls back to `.orElse(today)` and returns every open stall day even when all painting days are closed; `shippingQuote([])` can return tomorrow's collection; null list or null element throws NPE. Guard explicitly (or verify `@NotEmpty` + `@NotNull` + `@Size(max=...)` on the request DTOs).

4. **`awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/ShopService.java` (`pickupDays:233`) — Benign off-by-one upper bound `last.plusDays(1)`.**
   Allows `plan()` to inspect `date == last` as a painting day even though no pickup day `<= last` can use it (filtered out immediately by `!d.isAfter(painted)`). Change to `plan(s, last, durations)` and return early when `first.isAfter(last)`.

5. **`awg-tracking/src/test/java/com/artwithgab/awg_tracking/ShopEarliestSlotTests.java` & `ShopPickupTests.java` — Key edge cases untested.**
   No coverage for `paintFrom`, `leadDays > 1`, non-chronological `1.0h` backfilling behind `1.25h`, `PENDING` expiry / `REVIEW` retention, two-stall days, `SHIPPING_WINDOW_CHANGED`, season-end boundaries, or `make-room` spilling across days.

---

### Verdict: **SAFE TO SHIP** (for production backend as configured: `leadDays = 1`, assuming controller DTOs already enforce `@NotEmpty` and a reasonable `@Size(max)` on `items`)

The core Java change in `ShopService.plan` and `ShopService.pickupDays` is mathematically sound and preserves every invariant for real customer orders — the single-plan equivalence holds, painting hours and `maxPaintings` are respected, `max(slot.date)` handles out-of-order backfilling, and `checkout` agrees with both `pickup-days` and `shipping-quote`.

Before or right after shipping:
- Confirm the controller DTOs for `pickup-days`, `shipping-quote`, and `checkout` enforce `@NotEmpty` and a small `@Size(max)` on `items` (if not, treat Finding #2 and #3 as blockers and fix before shipping).
- Fix Finding #1 in `postShipping.ts` (and check whether a separate mock pickup-days planner exists) and apply the single-plan refactor to `planShipping` (Finding #2) so `checkout` does not hold `ScheduleLock` across repeated scans.


---

# Second pass (diff of the fixes only, same day)

- `planShipping` equivalence: Yes, exact match to the old loop. Because `plan` greedily picks each item's earliest slot in `[notBefore, delivery)` without depending on `delivery`:
  - If `plan(snapshot, last, ...)` returns `null`, every window with `collectionDate <= last` would also return `null`.
  - If it returns non-empty `slots`, the first `window` in `(readyOn, last]` with `collectionDate > max(slot.date)` is the exact first window where every item's earliest slot falls before `collectionDate` (and any earlier window would fail on the first item whose slot is `>= collectionDate`).
  - Only difference is trivial: when no collection window exists in `(readyOn, last]`, `plan` still runs once before returning `Optional.empty()`.

- Off-by-one / edge-case check (`last`, `readyOn`, `paintFrom`, `painted == null`):
  - `last`: No off-by-one. `plan(..., last, ...)` enforces `date < last`, so `painted <= last - 1`, which allows `window.collectionDate() == last` in `planShipping` and `d == last` in `pickupDays`. Changing `pickupDays` from `last.plusDays(1)` to `last` fixes the dead-day search cleanly.
  - `readyOn` / `paintFrom`: Consistent between server (`ShopService.planShipping` / `plan`) and frontend (`notBefore = max(tomorrow, paintFrom)`, `readyFloor = today + leadDays - 1`).
  - `painted == null`: Only happens when `durations` is empty (no custom items); `painted == null` picks the first window in `(readyOn, last]`, matching the old loop where `plan` returned `[]` on the first iteration.

- New tests:
  - Both new tests in `ShopEarliestSlotTests.java` look good (`aCheckoutLeftUnpaidGivesItsEarlySlotBack` and `aShorterOrnamentFillsAnEarlierGapAndThePickupWaitsForTheLastSession`; the second also nicely tests both `(true, false)` and `(false, true)` item orderings).
  - One minor issue in the new `leadDays: 2` assertion in `frontend/tests/post-shipping.test.mjs` (see finding below).

SAFE TO SHIP

1. Minor (test strength, `frontend/tests/post-shipping.test.mjs`): The `leadDays: 2` case tests that painting is not delayed (`slots` stays `2026-12-01`), but does not actually test that `leadDays` delays the collection. Because `readyFloor = today + leadDays - 1` and a custom ornament is painted on `today + 1` at the earliest, `leadDays: 2` gives `readyFloor == 2026-12-01 == painted`, so `collectionDate` would already be `2026-12-04` with `leadDays: 1` (or if `readyFloor` ignored `leadDays`). To cover both halves of the comment, use `leadDays >= 3` across a collection boundary (e.g., `today: '2026-11-29', leadDays: 3` -> painted `2026-11-30`, collection pushed from `2026-12-01` to `2026-12-04`; or `today: '2026-11-30', leadDays: 5` -> painted `2026-12-01`, collection pushed from `2026-12-04` to `2026-12-09`).


The lead-days test now uses three lead days across a collection boundary, as asked.
