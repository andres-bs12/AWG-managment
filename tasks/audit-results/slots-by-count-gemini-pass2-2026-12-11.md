### Review of Findings 1–9

1. **FIXED** — `MarketService.paintingConflict` now rejects any paint session sitting outside a narrowed opening (`opensLater && s < open - Hours.EPS`) or closing (`closesEarlier && e > close + Hours.EPS`), including sessions that already spilled past `was[1]`, while still allowing unchanged or extended hours. Covered by `SlotsByCountApiTests`.

2. **FIXED** — `pointermove`, `pointerup`, `pointercancel`, and `blur` listeners are attached to `window`, so drifting off a tile before `HOLD_MS` cancels the pending hold and mid-drag DOM/movability changes no longer trap the drag. Active booked drags abort if the ornament disappears from `rows`, `endDrag`/`askMove` clear `movingId` when `locked` or `inFlight.current` is set, and the `touchmove` `useEffect` now uses `[hasList]`.

3. **FIXED** — Covered by the existing `AgendaService.moveBlock` closed-day and daily-limit checks and the new `aSessionDoesNotMoveAfterTheHoursOfAFullOrClosedDay` test in `SlotsByCountApiTests`.

4. **PARTLY** — `handoffMarketDayId` is now sent in `askMove`, `applyMove` rolls back `changeItemHandoff` when `moveBlock` fails, `undoMove` tracks `sessionBack` separately, and `inFlight` blocks double-tap races.
   - **What is missing:** The stale-`ask` check in `NewSaleFreeSlots.tsx` (lines 178–180) omits `handoffMarketDayId` (and `deliveryKind`). Also, when `askRow` changes to a non-movable status (`in_progress`) during tap-move (`ask.fromDrag === false`), `movingId` is left set (neither line 175 nor line 181 checks `canMoveToAnotherDay`).
   - **Concrete failing scenario:** Saturday has two markets: Market A (where Gaby paints) and Market B. Item X paints Friday with pickup at Market A Sat 16:00. Staff 1 moves Item X to Saturday, opening the confirmation dialog (`"Move, pickup 17:00"`). Before Staff 1 confirms, Staff 2 switches Item X's pickup to Market B Sat 16:00 (`handoffMarketDayId` changes; `handoffDate` and `pickupHour` stay the same). `days` refreshes; all 6 checked fields still match, so `ask` stays open. Staff 1 taps `"Move, pickup 17:00"`: `confirmMove` calls `changeItemHandoff` with the stale `ask.row.handoffMarketDayId` (Market A), silently reverting the customer's pickup back from Market B to Market A, and `moveBlock` then succeeds without error.
   - **Fix:** Include `askRow.handoffMarketDayId !== ask.row.handoffMarketDayId || askRow.deliveryKind !== ask.row.deliveryKind || !canMoveToAnotherDay(askRow, today)` in the stale-`ask` guard, and clear `movingId` whenever `moving && !canMoveToAnotherDay(moving, today)`.

5. **FIXED** — `beginDrag` no longer clears `moved` or `pickError`, and `dragHandlers` blocks starting any drag while `movingId` is active. Covered by `sale-slots.spec.ts`.

6. **PARTLY** — `added` is now a per-date stack of `HoursBefore` snapshots, so sequential slow clicks remove one slot at a time and `board.free > 0` protects drafts once `days` has refreshed.
   - **What is missing:** `removeAdded` (and `addSlot`) fires `onRefresh?.()` without waiting for the refreshed `days` prop before unlocking `inFlight.current` and `busyKey`, and `locked` (`busyKey !== null || saving`) does not include `loading`. In addition, `canRemove` assumes popping the top snapshot removes exactly one slot (`board.free > 0`), which is false if the day's hours were expanded further elsewhere (e.g. Agenda) between `addSlot` and `removeAdded`.
   - **Concrete failing scenario:** Monday is closed. Staff clicks `+ Add slot` twice (2 slots, stack `[{ closed: true }, { openHour: 10, closeHour: 11, closed: false }]`) and places `Custom 1` on slot 1 (`board.free === 1`). On a normal network, staff taps `Remove slot` twice. The first tap restores `10:00–11:00`, pops the top snapshot, calls `onRefresh?.()`, and immediately clears `busyKey` and `inFlight.current` while `days` still has `day.free === 2` (`board.free === 1 > 0`). The second tap executes before the refresh returns, pops `{ closed: true }`, and sends `api.paintingDays.update(MON, false)`, closing Monday completely while `Custom 1` is still placed on it.
   - **Fix:** Make `onRefresh` awaitable (or keep `busyKey`/`locked` active while `loading` is true / until `days` reflects the updated hours), and validate that the popped snapshot's resulting capacity still covers `booked + held + oursOnDay.length`.

7. **FIXED** — `frontend/src/api/mock/store.ts` now subtracts `movingHere` from `hours.booked` when computing `slotLeft`, matching `OrderService`.

8. **PARTLY** — `hourAsk` is now cleared when switching between Suggested and Free slots and when picking a new day in the date picker.
   - **What is missing:** `pickSlotHere` in `NewSalePage.tsx` still sets `setHourAsk(true)` even when `hours.length === 0` (so the dialog does not open), and `hourAsk` is not reset when switching to another ornament (`cur`) or changing delivery mode.
   - **Concrete failing scenario:** In a 2-ornament market-pickup sale, staff is on Ornament 1 in Free slots mode and taps a free slot on a day where Ornament 1's `pickupDay` has no valid pickup hours (`hours.length === 0`). Nothing renders, but `hourAsk` remains `true` in `DeliveryCard`. Staff then switches to Ornament 2 (whose `pickupDay` has valid pickup hours), and the pickup-hour dialog unexpectedly pops open for Ornament 2.
   - **Fix:** Only set `hourAsk(true)` when valid pickup hours exist for that slot/pickup day, and reset `hourAsk(false)` when `cur.id` or delivery mode changes.

9. **FIXED** — `role="status"` now wraps only the text inside always-mounted regions (`.srOnly` when hidden), with `Cancel move` and `Undo` outside the live regions.

---

### New Defects Introduced by the Fixes

1. **Rapid `+ Add slot` pushes duplicate stale snapshots onto the `added` stack without adding a second slot**
   - **File & function:** `frontend/src/components/staff/NewSaleFreeSlots.tsx`, `addSlot`
   - **Defect:** Replacing the single-entry `added` map with a stack (`[...(prev.get(day.date) ?? []), ...]`) without waiting for `onRefresh` to update `days` (and without gating on `loading`) means a second `+ Add slot` tap before the refresh lands computes `moreSlotsHours(day, nowHour)` from the pre-update `day`, sends the exact same hours to `api.paintingDays.update`, and pushes a duplicate snapshot onto the stack.
   - **Concrete failing scenario:** Monday is closed (`closed: true`). Staff wants 2 slots on Monday and taps `+ Add slot` twice on mobile before the first `onRefresh()` finishes (~200 ms). Tap 1 opens Monday to `10:00–11:00` (1 slot) and pushes `{ closed: true }`; `finally` immediately unlocks the button while `day.closed` is still `true`. Tap 2 reads stale `day.closed === true`, calls `api.paintingDays.update(MON, true, { openHour: 10, closeHour: 11 })` again (still only 1 slot, not 2), and pushes a second `{ closed: true }` onto `added.get(MON)`. After refresh, Monday has only 1 slot while `added` holds two `{ closed: true }` entries; clicking `Remove slot` closes Monday and leaves an orphaned `{ closed: true }` entry in `added` that will unexpectedly close Monday if another slot is later added.
   - **Fix:** Have `onRefresh` return a `Promise<void>` and `await onRefresh?.()` before clearing `inFlight.current` and `busyKey` (or disable `addSlot`/`removeAdded` while `loading` is true and until the refreshed `days` arrives).

NOT SAFE TO SHIP
