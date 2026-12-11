Review of "painting slots by count" — real defects ordered by severity:

---

### 1. [HIGH] `MarketService.paintingConflict` allows narrowing or deleting market hours over booked sessions and below booked count
- **Location:** `awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/MarketService.java`, `paintingConflict` (lines 230–248)
- **Defect:** `pushedAfter = e > close + Hours.EPS && e <= was[1] + Hours.EPS` ignores any session that already ended past the old closing hour `was[1]`—including the primary "slots by count" case where a session started inside `[was[0], was[1])` and spilled past `was[1]`. It also never verifies that the shortened painting hours still yield enough `maxPaintings` for the ornaments already booked on `date`.
- **Failing scenarios:**
  1. Saturday paints `10:00–12:00` (`maxPaintings = 2`). Booked: Item 1 at `10:00–11:15`, Item 2 at `11:15–12:15` (placed by count). Staff edits Saturday's stall hours to `10:00–11:30` (`maxPaintings = 1`). For Item 2, `e = 12.25 > 11.5`, but `12.25 <= 12.0` is `false`, so `pushedAfter` is `false`. `paintingConflict` returns `null`, the edit succeeds, and Saturday now has 2 booked ornaments on a 1-slot day with Item 2 cut in half by the new closing hour.
  2. Saturday has Stall A (`10:00–18:00`) and Stall B (`10:00–12:00`), with a session booked at `18:00–19:00` (or `17:30–18:30`). Staff deletes Stall A (`remaining = [Stall B]`, so hours drop from `10:00–18:00` to `10:00–12:00`). Because `e > 18.0`, `e <= was[1]` is `false`; `paintingConflict` returns `null` and deletes Stall A, stranding the evening session 6 hours past closing.
- **Suggested fix:**
  - Trigger a conflict whenever closing moves earlier (`close < was[1] - Hours.EPS`) and any session ends after the new close (`e > close + Hours.EPS`), and whenever opening moves later (`open > was[0] + Hours.EPS`) and any session starts before the new open (`s < open - Hours.EPS`). (Keeping the same hours or extending them still allows existing after-hours sessions.)
  - Also refuse the edit if the hours shrink such that the booked ornament count on `date` exceeds the new `maxPaintings` for `[open, close]`.

---

### 2. [HIGH] Touch/pointer drag can permanently block scrolling, freeze the ghost, and disable all tile taps
- **Location:** `frontend/src/components/staff/NewSaleFreeSlots.tsx`, `capturePointer`, `beginDrag`, `endDrag`, `dragHandlers`, and the `touchmove` `useEffect` (lines 151–158, 341–409)
- **Defect:**
  1. `onPointerMove`, `onPointerUp`, and `onPointerCancel` are attached only to the tile element, with no `window` listeners and no `onLostPointerCapture` handler.
  2. `onPointerDown` arms the 350 ms `HOLD_MS` timer without capturing the pointer. If the pointer drifts <= 8 px (`HOLD_SLOP_PX`) past the edge of a 48×48 px phone tile and lifts before 350 ms, `onPointerUp` never runs on the tile; the timer still fires `beginDrag`, `capturePointer` silently swallows the error for the dead `pointerId`, and `dragging.current` remains non-null forever.
  3. The same permanent lockup occurs if a refresh unmounts the dragged tile or flips `movable` to `false` (removing `dragHandlers`) mid-drag, or if the browser revokes capture (`lostpointercapture`) without firing `pointerup`/`pointercancel`.
  4. If `endDrag` runs for a booked ornament while `locked` is `true`, `askMove` returns early without clearing `movingId`, leaving the board stuck in `movingId != null` with `movingByDrag = true` (no Cancel banner visible, free tiles stuck on "Move here", "+ Add slot" disabled).
  5. The `touchmove` `useEffect` (lines 151–158) has no dependency array, so it tears down and re-adds the non-passive `touchmove` listener on every render—including every `pointermove` frame while dragging.
- **Failing scenario:** On a phone (48×48 px tiles), press down near the border of `AWG0103`, slide 5 px across the tile edge (<= 8 px slop), and lift at 150 ms. At 350 ms `beginDrag` fires with a released pointer: `dragging.current` stays non-null, `blockScroll` calls `event.preventDefault()` on every `touchmove` (scrolling over Free slots is permanently dead), the `.ghost` image stays frozen on screen, the `requestAnimationFrame(edge)` loop spins forever, `dragClick.current` stays `true` (tapping any booked ornament does nothing), and no new drag can start.
- **Suggested fix:**
  - Attach `pointermove`, `pointerup`, `pointercancel`, and `blur` listeners on `window` whenever `pending.current` or `dragging.current` is active, and add `onLostPointerCapture` on the tile to cancel the drag (`endDrag(false)`).
  - Cancel any active drag if the dragged ornament disappears or becomes non-movable on refresh.
  - In `endDrag`, clear `movingId` if `locked` is true (instead of calling `askMove` which no-ops).
  - Give the `touchmove` `useEffect` an explicit dependency array (e.g. `[loading, safeDays.length === 0]`).

---

### 3. [HIGH] `AgendaService.moveBlock` allows ends up to `latestPaintEnd(date)` without a count/open guard at the hours check (and no server tests for full/closed days)
- **Location:** `awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/AgendaService.java`, `moveBlock` (line 609); `awg-tracking/src/test/java/com/artwithgab/awg_tracking/SlotsByCountApiTests.java`
- **Defect:** Unlike `AgendaService.capacity` (lines 338–339) and `OrderService` (line 285), `moveBlock` unconditionally widens `paintingCloseHour(date)` to `latestPaintEnd(date)` at line 609 without checking `s.paintingOpen(date) && s.paintingsOn(date, blockId.toString()) < s.maxPaintings(date)`. While `mock/store.ts` checks `!hours.open` and `booked > hours.maxPaintings` directly above this line, those pre-checks are not visible in `AgendaService.moveBlock` and are completely untested in `SlotsByCountApiTests`. If `AgendaService.moveBlock` omits either pre-check—or skips the count check on same-day moves on an already over-capacity day—`PATCH /api/agenda/blocks/{id}` accepts sessions up to 23:45 on full or closed future days.
- **Failing scenario:** Wednesday (`10:00–12:00`, `maxPaintings = 2`) has 2 booked ornaments (`10:00–11:00`, `11:00–12:00`), or Thursday is switched off (`open = false`). Calling `PATCH /api/agenda/blocks/{otherBlock}` with `{ date: WED, startHour: 12.0 }` (or `{ date: THU, startHour: 13.0 }`) bypasses the painting-hours ceiling up to `23:45` unless `moveBlock` already rejects closed/full days beforehand.
- **Suggested fix:** Explicitly gate `latestPaintEnd(date)` in `AgendaService.moveBlock` with `boolean slotLeft = s.paintingOpen(date) && s.paintingsOn(date, blockId.toString()) < s.maxPaintings(date)` (and ensure `!s.paintingOpen(date)` and `paintingsOn >= maxPaintings` always throw `BadRequestException`). Add tests to `SlotsByCountApiTests` asserting `PATCH /api/agenda/blocks/{id}` returns 400 for a full future day and a closed future day.

---

### 4. [HIGH] Two-step "change pickup hour then move" path has partial-failure corruption, missing market-location validation, stale dialog state, and double-tap race
- **Location:** `frontend/src/components/staff/NewSaleFreeSlots.tsx`, `askMove` (lines 250–276), `confirmMove` (lines 278–317), `undoMove` (lines 319–335), and lines 165–166
- **Defects & failing scenarios:**
  1. **Missing `handoffMarketDayId` in `askMove`:** `askMove` calls `api.agenda.checkCapacity({ date, durationHours, extraBusy, ... })` without passing `handoffMarketDayId: row.handoffMarketDayId`. In a two-market setup where `row` is picked up at Market B on `day.date` while Gaby paints at Market A on `day.date`, `checkCapacity` skips `PAINT_NOT_AT_THIS_MARKET` and returns `ok: true`. For a same-day late pickup, tapping "Move, pickup 17:00" executes `changeItemHandoff` (succeeds, mutating the customer's pickup hour to 17:00), then `moveBlock` fails with `PAINT_NOT_AT_THIS_MARKET`—leaving the order half-mutated.
  2. **Stale `ask` dialog after background refresh:** Lines 165–166 clear `cardId` and `movingId` when an item disappears from `days`, but never clear or revalidate `ask`. If staff opens the "Move, pickup 18:00" confirmation dialog while checking with the customer and `days` refreshes meanwhile (Gaby starts painting the ornament -> `in_progress`, or another staff member changes its pickup hour / moves it), tapping "Move, pickup 18:00" still runs `changeItemHandoff` with stale `ask.row` (mutating pickup hour on an in-progress ornament!), then fails on `moveBlock`—or if it succeeds, stores stale `undo` coordinates.
  3. **Partial failure on `confirmMove` and misleading error on `undoMove`:**
     - In `confirmMove`, if `changeItemHandoff` succeeds and `moveBlock` fails (e.g., another sale or web checkout took the slot 2 seconds earlier), the customer's pickup hour is left permanently pushed later without rolling it back.
     - In `undoMove`, if `moveBlock` succeeds (block is back on the original day) and `changeItemHandoff` fails, the `catch` block shows `"Could not put it back: ..."` and clears `moved`, falsely telling staff the painting block did not move back.
  4. **Double-tap race:** `confirmMove` and `undoMove` guard only on React state (`saving`/`locked`), not a synchronous ref. Two rapid taps before re-render fire duplicate `changeItemHandoff` + `moveBlock` call pairs.
- **Suggested fix:**
  - Pass `handoffMarketDayId: row.handoffMarketDayId ?? undefined` in `askMove`'s `checkCapacity` calls.
  - Revalidate `ask.row` against the latest `rows` on every refresh (in a `useEffect`, not during render): if the item disappeared, is no longer movable, or its `paintDate`/`startHour`/`endHour`/`pickupHour` changed, close `ask` and show a message to retry.
  - Best fix for atomicity: add a single server endpoint (holding `ScheduleLock`) that updates pickup hour and moves the block in one transaction. Until then, in `confirmMove` attempt a best-effort rollback of `changeItemHandoff` to `row.pickupHour` if `moveBlock` fails (only showing the split-state error if rollback also fails); in `undoMove` track `blockMoved` separately so a pickup-hour failure accurately reports that the painting session moved back while the pickup hour did not.
  - Guard all async mutation handlers (`confirmMove`, `undoMove`, `askMove`, `pickSlot`, `addSlot`, `removeAdded`) with a synchronous `inFlightRef`.

---

### 5. [MEDIUM] Starting a drag removes banners above the list, shifting layout vertically under the finger
- **Location:** `frontend/src/components/staff/NewSaleFreeSlots.tsx`, `beginDrag` (lines 345–349) and render (lines 428–446)
- **Defect:** `beginDrag` calls `setMoved(null)`, `setPickError('')`, and (for booked items) `setMovingByDrag(true)`. All three banners (`.moveHead`, `.err`, `.moved`) render directly above `<ul className={styles.days}>`. Unmounting any of them at drag start shifts every day row upward under the active pointer. Additionally, if tap-move mode (`movingId`) is active and the user drags an `ours` tile, `movingId` stays active while free tiles on `moving.paintDate` are visually `disabled` yet still have `data-drop` set.
- **Failing scenarios:**
  1. Staff moves `AWG0103` to `Sun 29 Nov`; `"Moved to Sun 29 Nov. Undo"` (~44 px tall) appears above the list. Staff immediately long-presses another ornament to drag it. At 350 ms, `beginDrag` clears `moved`, jumping the entire list up ~44 px under the finger.
  2. Staff enters tap-move mode (`.moveHead` banner, ~80–110 px tall, appears above the list), then drags any booked ornament. `setMovingByDrag(true)` unmounts `.moveHead`, jumping the list up ~80–110 px under the finger.
- **Suggested fix:** Defer clearing `moved` and `pickError` until `endDrag` (after release). Disable drag on all tiles (or keep `.moveHead` mounted) while tap-move mode is active, and disable dragging `ours` tiles while `movingId` is set.

---

### 6. [MEDIUM] "Remove slot" reverts all added slots at once and can strand a draft ornament on a shrunk/closed day
- **Location:** `frontend/src/components/staff/NewSaleFreeSlots.tsx`, `addSlot`, `removeAdded`, and `canRemove` (lines 212–246, 451)
- **Defect:** `added` stores only the day's hours from before the *first* `+ Add slot` click (`prev.has(day.date) ? prev : ...`), and `canRemove` only checks `added.has(day.date) && board.free > 0`.
- **Failing scenario:** Monday is closed (`closed: true`, 0 slots). Staff clicks `+ Add slot` twice (opening Monday for 2 slots), assigns `Custom 1` (unsaved draft) to slot 1 (`board.free === 1 > 0`), then clicks `Remove slot` (singular). `removeAdded` sends `api.paintingDays.update(MON, false)`, closing Monday completely while `Custom 1` is still placed on it; checkout subsequently fails. (Similarly, if a booked ornament took slot 1, `removeAdded` tries to close Monday and fails with 400 even though slot 2 is free.)
- **Suggested fix:** Keep a per-date stack of previous `{ openHour, closeHour, closed }` snapshots (push on each `addSlot`, pop one on each `removeAdded`), and only show/enable `Remove slot` when removing one slot leaves `capacity - 1 >= booked + held + oursOnDay.length`.

---

### 7. [MEDIUM] Mock `createSaleOrder` disagrees with server `OrderService` when relocating an existing ornament off a full day
- **Location:** `frontend/src/api/mock/store.ts`, `createSaleOrder` (line 1590) vs `awg-tracking/src/main/java/com/artwithgab/awg_tracking/service/OrderService.java` (line 285)
- **Defect:** `OrderService` excludes `movingId` when checking `slotLeft` (`s.paintingsOn(paintDay, movingId) + sameDayNew < s.maxPaintings(paintDay)`), whereas `mock/store.ts` checks `hours.booked + sameDayNew < hours.maxPaintings` without excluding `moving` when `moving` is currently on `md.date`.
- **Failing scenario:** Wednesday (`10:00–12:00`, `maxPaintings = 2`) has 2 ornaments (`A` at `10:00–11:15`, `B` at `11:15–12:00`). Staff submits a sale placing a new ornament on Wednesday `11:15–12:15` while moving `B` to Thursday (`moving = B`). The server computes `1 + 0 < 2` (`slotLeft = true`) and accepts the sale; the mock computes `2 + 0 < 2` (`slotLeft = false`), checks `12.25 > 12.0`, and rejects it.
- **Suggested fix:** In `mock/store.ts`, compute `const movingHere = moving && marketDayDate(moving.marketDayId) === md.date ? 1 : 0` and check `hours.booked - movingHere + sameDayNew < hours.maxPaintings`.

---

### 8. [LOW] `hourAsk` can stay stuck `true` and open the pickup-hour dialog unexpectedly later
- **Location:** `frontend/src/pages/staff/NewSalePage.tsx`, `pickSlotHere` (line 2343) and dialog render (line 2754)
- **Defect:** `pickSlotHere` sets `setHourAsk(true)` whenever `item.delivery.mode === 'market'`, even if `hours.length === 0` (so the dialog does not render). `hourAsk` is never reset on switching between Free slots and Suggested or on changing `pickupDay`.
- **Failing scenario:** Staff taps a free slot on a day where `pickupDay` has no valid pickup hours (`hours.length === 0`). Nothing opens, but `hourAsk` remains `true`. Later, when staff switches back to Suggested or selects another pickup day that has valid hours, the pickup-hour dialog pops open unexpectedly.
- **Suggested fix:** Reset `hourAsk` to `false` when switching paint mode or changing `pickupDay`, and avoid setting `hourAsk(true)` when no pickup hours can be shown.

---

### 9. [LOW] Interactive buttons placed inside `role="status"` live regions
- **Location:** `frontend/src/components/staff/NewSaleFreeSlots.tsx`, lines 429–445
- **Defect:** Both `.moveHead` (containing the `Cancel move` button) and `.moved` (containing the `Undo` button) have `role="status"` on the outer container. Live regions should not wrap interactive controls; screen readers announce the button labels as plain status text and do not expose them cleanly as actions.
- **Failing scenario:** With VoiceOver on the stall iPad, starting tap-move mode or completing a move announces `"Move this ornament, Vienna Wed 2, tap its new slot, Cancel move"` / `"Moved to Sun 29 Nov., Undo"` as flat status text.
- **Suggested fix:** Move `role="status"` onto the text wrapper only, keeping the `Cancel move` and `Undo` buttons as siblings outside the live region.

---

NOT SAFE TO SHIP
