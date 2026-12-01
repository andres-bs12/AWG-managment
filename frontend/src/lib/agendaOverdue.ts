import type { AgendaDay, AgendaSlot } from '../domain/types'

/**
 * A session is late when its time is over and its ornament is still not painted: any unfinished session
 * of a past day, and today one that was never started. Agenda marks it red, puts a dot on its day and
 * lists it above the board, so it gets a new time.
 */
export function sessionOverdue(slot: AgendaSlot, date: string, today: string, nowHour: number): boolean {
  if (slot.held || !slot.item) return false
  if (slot.block.status === 'finished') return false
  if (slot.order?.status === 'CANCELLED') return false
  if (slot.item.handedOver ?? slot.order?.handedOver) return false
  if (date < today) return true
  // Today a session that is being painted is not forgotten, even when it runs over its time.
  return date === today && slot.block.status === 'not_started' && slot.block.endHour <= nowHour
}

/** Late sessions per day, oldest day first. Days without one are left out. */
export function overdueByDate(days: readonly AgendaDay[], today: string, nowHour: number): Map<string, number> {
  const out = new Map<string, number>()
  for (const day of [...days].sort((a, b) => a.marketDay.date.localeCompare(b.marketDay.date))) {
    const date = day.marketDay.date
    if (date > today) break
    const count = (day.slots ?? []).filter(slot => sessionOverdue(slot, date, today, nowHour)).length
    if (count) out.set(date, (out.get(date) ?? 0) + count)
  }
  return out
}

/** A start on the quarter-hour grid the Agenda saves: an old session may have been cut to the minute. */
export function quarterUp(hour: number): number {
  return Math.ceil(hour * 4 - 0.001) / 4
}

/** Start of a session moved to today: its own start, or the next quarter hour when that has passed. */
export function nextFreeStart(startHour: number, nowHour: number): number {
  return Math.max(quarterUp(startHour), quarterUp(nowHour))
}
