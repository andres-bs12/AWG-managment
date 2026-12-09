import type { LeftToPaintRow, PaintingDay, PostCutoff } from '../domain/types.ts'
import { addUtcDays } from './time.ts'

const EPS = 1e-9
/** The latest painting end the server accepts (00:00–23:45 in 15-minute steps). */
const LAST_HOUR = 23.75

/** One painting day on the Free slots screen. */
export type FreeSlotsDay = {
  date: string
  today: boolean
  /** Painting is switched off for the day. */
  closed: boolean
  /** Sessions the day's painting hours hold: one per hour, like the Agenda (0 when closed). */
  capacity: number
  openHour: number
  closeHour: number
  /** Ornaments with a session on this day, earliest first. */
  sessions: LeftToPaintRow[]
  /** Web checkouts not paid yet still hold a session, without an ornament to show. */
  held: number
  /** Slots still free. Today only what fits in the hours left. */
  free: number
}

export type FreeSlotsView = {
  days: FreeSlotsDay[]
  /** Late from an earlier day, or without a painting time: on none of the days. */
  unplaced: LeftToPaintRow[]
  /** Planned on a later day that is not listed (after the last day, or not on the Agenda). */
  outside: LeftToPaintRow[]
  /** The free slots listed, summed. */
  free: number
  /** Ornaments listed that still wait for the customer's photos or name. */
  waiting: number
  /** The divider goes after this listed day: the last one whose painting still makes the last Post before Christmas. */
  lastPostDay: string | null
  /** That Post collection. */
  lastPostCollection: string | null
}

export type FreeSlotsInput = {
  today: string
  /** Vienna wall-clock hour now, e.g. 14.5. */
  nowHour: number
  days: readonly PaintingDay[]
  /** Dates the Agenda has: a session can only be planned on one of them. */
  agendaDates: ReadonlySet<string>
  rows: readonly LeftToPaintRow[]
  postCutoff?: PostCutoff | null
}

/** The last day shown: the last arrival before Christmas, else two weeks from today. */
export function freeSlotsLastDay(today: string, postCutoff?: PostCutoff | null): string {
  return postCutoff?.lastArrival && postCutoff.lastArrival >= today ? postCutoff.lastArrival : addUtcDays(today, 14)
}

/** The next quarter hour from `hour` (the server takes painting hours in 15-minute steps). */
function quarterUp(hour: number): number {
  return Math.ceil(hour * 4 - EPS) / 4
}

function bySession(a: LeftToPaintRow, b: LeftToPaintRow): number {
  return (a.startHour ?? 0) - (b.startHour ?? 0) || a.orderCode.localeCompare(b.orderCode)
}

/**
 * Painting capacity from today to the last day, from the same numbers as the Agenda: a day holds one session
 * per hour of its painting hours, and every session not finished takes one. A slot is free when nothing takes it.
 * Today only counts what still fits between now and the end of the painting hours.
 */
export function freeSlotsView(input: FreeSlotsInput): FreeSlotsView {
  const { today, nowHour, rows, postCutoff } = input
  const lastDay = freeSlotsLastDay(today, postCutoff)
  const days: FreeSlotsDay[] = []
  for (const paintingDay of [...input.days].sort((a, b) => a.date.localeCompare(b.date))) {
    if (paintingDay.date < today || paintingDay.date > lastDay || !input.agendaDates.has(paintingDay.date)) continue
    const isToday = paintingDay.date === today
    const capacity = paintingDay.open ? paintingDay.maxPaintings : 0
    const sessions = rows.filter(row => row.paintDate === paintingDay.date).sort(bySession)
    const held = Math.max(0, paintingDay.booked - sessions.length)
    const taken = Math.max(paintingDay.booked, sessions.length)
    let free = Math.max(0, capacity - taken)
    if (isToday) {
      // What still has to be painted today, in hours: the rest of a session being painted, all of one not started
      // (even if its time is over), about an hour for a web hold. A free slot is a whole hour left after that.
      const work = sessions.reduce((sum, row) => {
        const start = row.startHour ?? 0
        const end = row.endHour ?? start + 1
        return sum + (row.productionStatus === 'in_progress' && start < nowHour ? Math.max(0, end - nowHour) : end - start)
      }, 0) + held
      const fits = Math.floor(paintingDay.closeHour - Math.max(paintingDay.openHour, nowHour) - work + EPS)
      free = Math.max(0, Math.min(free, fits))
    }
    days.push({
      date: paintingDay.date, today: isToday, closed: !paintingDay.open, capacity,
      openHour: paintingDay.openHour, closeHour: paintingDay.closeHour, sessions, held, free,
    })
  }
  const shown = new Set(days.map(day => day.date))
  const byDate = (a: LeftToPaintRow, b: LeftToPaintRow) => (a.paintDate ?? '').localeCompare(b.paintDate ?? '') || bySession(a, b)
  const unplaced = rows.filter(row => !row.paintDate || (row.paintDate < today && !shown.has(row.paintDate))).sort(byDate)
  const outside = rows.filter(row => row.paintDate && row.paintDate >= today && !shown.has(row.paintDate)).sort(byDate)
  const listed = [...unplaced, ...outside, ...days.flatMap(day => day.sessions)]
  const cutoff = postCutoff?.lastPaintDate ?? null
  // The divider follows the last listed day that still makes the Post, even when the cutoff day itself is not
  // listed. Only between two listed days does it say something: before the first or after the last it splits nothing.
  const before = cutoff == null ? [] : days.filter(day => day.date <= cutoff)
  const dividerShown = before.length > 0 && before.length < days.length
  return {
    days,
    unplaced,
    outside,
    free: days.reduce((sum, day) => sum + day.free, 0),
    waiting: listed.filter(row => row.waitingForCustomer).length,
    lastPostDay: dividerShown ? before[before.length - 1].date : null,
    lastPostCollection: dividerShown ? postCutoff?.collectionDate ?? null : null,
  }
}

/** A session that may go to another day: not started (or left unfinished on an earlier day). */
export function canMoveToAnotherDay(row: LeftToPaintRow, today: string): boolean {
  if (!row.paintDate || row.startHour == null || row.endHour == null) return false
  return row.productionStatus === 'not_started' || row.paintDate < today
}

/**
 * Whether painting on `date` still keeps the handoff, like the server's move: a pickup or a Post parcel may be
 * painted on its own day (before the pickup hour), an old Vienna delivery only on an earlier day.
 */
export function keepsHandoff(row: LeftToPaintRow, date: string): boolean {
  if (!row.handoffDate) return true
  return row.deliveryKind === 'vienna' ? date < row.handoffDate : date <= row.handoffDate
}

/**
 * Days a session can go to without breaking its promise: from today to its pickup or Post day, with a slot
 * free. A later day needs the pickup or Post day changed first, in the order.
 */
export function moveTargets(row: LeftToPaintRow, days: readonly FreeSlotsDay[]): FreeSlotsDay[] {
  return days.filter(day => day.free > 0 && day.date !== row.paintDate && keepsHandoff(row, day.date))
}

/**
 * Painting hours with one more slot: one hour later, else one hour earlier. Today the new hour always comes after
 * now, or it would add nothing. Null when the day is full to the clock.
 */
export function moreSlotsHours(day: FreeSlotsDay, nowHour = 0): { open: true; openHour: number; closeHour: number } | null {
  const notBefore = day.today ? quarterUp(nowHour) : 0
  if (day.closed) {
    // Back from closed with a single slot.
    const openHour = Math.max(Math.min(day.openHour, LAST_HOUR - 1), notBefore)
    return openHour + 1 <= LAST_HOUR + EPS ? { open: true, openHour, closeHour: openHour + 1 } : null
  }
  const end = Math.max(day.closeHour, notBefore)
  if (end + 1 <= LAST_HOUR + EPS) return { open: true, openHour: day.openHour, closeHour: end + 1 }
  if (!day.today && day.openHour - 1 >= -EPS) return { open: true, openHour: day.openHour - 1, closeHour: day.closeHour }
  return null
}

export type FewerSlotsPlan = {
  /** The day loses its last slot: painting is switched off. */
  close: boolean
  openHour: number
  closeHour: number
  /** Sessions that no longer fit and go to a later day first, latest first. */
  moves: LeftToPaintRow[]
  /** Sessions that would have to move but cannot (being painted): nothing changes then. */
  blocked: boolean
}

/**
 * One slot less on a day: one hour off its painting hours, at the end when no session needs that hour, else at
 * the start. Today always at the end (the start is already past). A session that no longer fits (the day already
 * full) goes to a later day first. Null when the day has no slot to take away, or when it would change nothing
 * (today with no free time left and nothing to move).
 */
export function fewerSlotsPlan(day: FreeSlotsDay, today: string): FewerSlotsPlan | null {
  if (day.capacity <= 0) return null
  const next = day.capacity - 1
  const taken = day.sessions.length + day.held
  const overflow = Math.max(0, taken - next)
  if (day.today && day.free === 0 && overflow === 0) return null
  // The latest sessions move; a session being painted cannot.
  const movable = [...day.sessions].reverse().filter(row => canMoveToAnotherDay(row, today))
  const moves = movable.slice(0, overflow)
  const blocked = moves.length < overflow
  const staying = day.sessions.filter(row => !moves.includes(row))
  if (next === 0) return { close: true, openHour: day.openHour, closeHour: day.closeHour, moves, blocked }
  const endFree = staying.every(row => (row.endHour ?? 0) <= day.closeHour - 1 + EPS)
  const startFree = staying.every(row => (row.startHour ?? 0) >= day.openHour + 1 - EPS)
  // Hours are where Gaby would ideally paint: a session left outside them still shows on the Agenda.
  const shiftStart = !day.today && !endFree && startFree
  return {
    close: false,
    openHour: shiftStart ? day.openHour + 1 : day.openHour,
    closeHour: shiftStart ? day.closeHour : day.closeHour - 1,
    moves,
    blocked,
  }
}
