4. FIXED — The stale-ask guard in NewSaleFreeSlots.tsx now checks deliveryKind, handoffMarketDayId (null-normalized), and canMoveToAnotherDay(askRow, today), and movingId is cleared whenever !moving || !canMoveToAnotherDay(moving, today) (covering tap-move as well as drag).

6. FIXED — removeAdded now sets awaitingList before calling onRefresh(), keeping locked true through the parent's loading false -> true -> false cycle (tracked via sawLoading) so a second tap cannot act on stale days. HoursBefore now stores capacity (0 when closed) and canRemove enforces before.capacity >= board.tiles.length - board.free, preventing removal when the restored hours would no longer cover booked + held + draft tiles.

8. FIXED — Switching ornaments in DeliveryCard now explicitly clears hourAsk in onChange, and the hourAskShown cleanup effect clears an unshown hourAsk (such as when hours.length === 0) after 400 ms so it cannot linger and open unexpectedly later.

Rapid "+ Add slot" pushing stale snapshots (second-pass new defect). FIXED — Synchronous double-taps are blocked by inFlight.current (now covered in sale-slots.spec.ts), and any tap after paintingDays.update resolves stays blocked by awaitingList in locked until the parent's refresh finishes and delivers the updated days.

New defects introduced by these fixes: None.

SAFE TO SHIP
