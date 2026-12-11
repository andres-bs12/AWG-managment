import type { LeftToPaintRow } from '../domain/types.ts'
import { keepsHandoff, type FreeSlotsDay } from './freeSlots.ts'
import { formatStaffShortDate } from './postShipping.ts'
import { formatHour } from './time.ts'

/**
 * The slots of New sale: a painting day holds a number of ornaments, and each one shows as a tile that keeps its
 * place. The hours come from the server when a slot is taken; the staff only see them where a pickup depends on them.
 */

/** An ornament of the sale being made that has a slot on some day. */
export type BoardDraft = { id: string; paintDate?: string }

export type BoardTile<D extends BoardDraft = BoardDraft> =
  | { kind: 'booked'; row: LeftToPaintRow }
  | { kind: 'held' }
  | { kind: 'ours'; item: D; index: number }
  | { kind: 'free'; index: number }

export type Board<D extends BoardDraft = BoardDraft> = {
  tiles: BoardTile<D>[]
  /** Slots still free for this sale. */
  free: number
  /** Nothing free: the day says "Full". */
  full: boolean
}

/**
 * The tiles of one day, in a fixed order: the ornaments already booked (earliest first), unpaid web checkouts, then
 * the day's free slots. An ornament of this sale sits in the free slot that was tapped (`placed`, by its id) and
 * stays there; one whose slot came from elsewhere (Suggested, a restored draft) takes the first slot left.
 */
export function boardTiles<D extends BoardDraft>(
  day: FreeSlotsDay,
  drafts: readonly D[],
  placed: ReadonlyMap<string, number>,
): Board<D> {
  const ours = drafts.filter(item => item.paintDate === day.date)
  // A refresh can show the day fuller than when the slot was tapped: this sale's ornaments still show.
  const size = Math.max(day.free, ours.length)
  const slots: (D | null)[] = Array.from({ length: size }, () => null)
  const waiting: D[] = []
  for (const item of ours) {
    const index = placed.get(item.id)
    if (index != null && index >= 0 && index < size && !slots[index]) slots[index] = item
    else waiting.push(item)
  }
  for (const item of waiting) slots[slots.indexOf(null)] = item
  const tiles: BoardTile<D>[] = [
    ...day.sessions.map(row => ({ kind: 'booked' as const, row })),
    ...Array.from({ length: day.held }, () => ({ kind: 'held' as const })),
    ...slots.map((item, index) => item ? { kind: 'ours' as const, item, index } : { kind: 'free' as const, index }),
  ]
  const free = size - ours.length
  return { tiles, free, full: free === 0 }
}

/** "Sat 19": the weekday and day of a date, without the month. */
function weekdayAndDay(date: string): string {
  return formatStaffShortDate(date).split(' ').slice(0, 2).join(' ')
}

/** How the ornament leaves, the line of its tile: "Pickup today 17:00", "Pickup Sat 19 · 16:00", "Post Tue 22". */
export function handoffLine(row: Pick<LeftToPaintRow, 'deliveryKind' | 'handoffDate' | 'pickupHour'>, today: string): string {
  if (row.deliveryKind === 'post') return row.handoffDate ? `Post ${weekdayAndDay(row.handoffDate)}` : 'Post'
  if (row.deliveryKind === 'vienna') return row.handoffDate ? `Vienna ${weekdayAndDay(row.handoffDate)}` : 'Vienna'
  if (!row.handoffDate) return 'Pickup not set'
  const hour = row.pickupHour != null ? formatHour(row.pickupHour) : ''
  if (row.handoffDate === today) return ['Pickup today', hour].filter(Boolean).join(' ')
  return [`Pickup ${weekdayAndDay(row.handoffDate)}`, hour].filter(Boolean).join(' · ')
}

export type Span = { date: string; startHour: number; endHour: number }

/** Picked up at a market on the very day it would be painted: the only move that can break a promised hour. */
export function sameDayPickup(row: Pick<LeftToPaintRow, 'deliveryKind' | 'handoffDate' | 'pickupHour'>, date: string): boolean {
  return row.deliveryKind === 'market' && row.handoffDate === date && row.pickupHour != null
}

export type MoveCheck =
  /** The move breaks nothing, or the staff has to look first (`careful`: it is picked up that same day). */
  | { kind: 'confirm'; careful: boolean; title: string; text: string; slot: Span }
  /** Painted that day it would be ready after the agreed pickup hour: it only moves with a later hour. */
  | { kind: 'late'; title: string; text: string; slot: Span; pickupHour: number }
  | { kind: 'not_possible'; title: string; text: string }

export type MoveAnswers = {
  /** Where the session would go and still keep its handoff (for a pickup that same day: ready by its hour). */
  fit: Span | null
  /** For a pickup that same day only: where it would go when the hour is left out. */
  late?: Span | null
  /** The server's reason when it found no place. */
  problem?: string
}

/**
 * What moving a booked ornament to `date` means, from the server's answers:
 * - another day than its handoff, before it: a plain confirmation, nothing changes for the customer;
 * - the day it is picked up: a question, and when it would be ready after the agreed hour it only moves together
 *   with a later pickup hour (never one after the stall closes);
 * - after its handoff: not possible, the handoff has to change first.
 * The words stay short: the screen already shows the day and the ornament.
 */
export function moveCheck(
  row: Pick<LeftToPaintRow, 'deliveryKind' | 'handoffDate' | 'pickupHour'>,
  date: string,
  today: string,
  answers: MoveAnswers,
  stall?: { closeHour: number } | null,
): MoveCheck {
  const day = formatStaffShortDate(date)
  const handoff = handoffLine(row, today)
  if (!keepsHandoff(row as LeftToPaintRow, date)) {
    return { kind: 'not_possible', title: 'Not possible', text: `${handoff}. Paint it ${row.deliveryKind === 'post' ? 'by then' : 'before'}.` }
  }
  const sameDay = sameDayPickup(row, date)
  // Asked on the day it is picked up, the question names the hour: "Pickup today 17:00" or "Pickup 15:00 that day".
  const pickup = sameDay ? (date === today ? handoff : `Pickup ${formatHour(row.pickupHour!)} that day`) : ''
  const painted = (slot: Span) => `Painted ${formatHour(slot.startHour)}–${formatHour(slot.endHour)}`
  if (answers.fit) {
    if (sameDay) {
      return { kind: 'confirm', careful: true, slot: answers.fit, title: `${pickup}. Move it?`, text: `${painted(answers.fit)}: ready in time.` }
    }
    return { kind: 'confirm', careful: false, slot: answers.fit, title: `Move to ${day}?`, text: `${handoff} stays.` }
  }
  if (sameDay && answers.late) {
    const title = `${pickup}. Not ready in time.`
    const hour = Math.ceil(answers.late.endHour - 1e-6)
    if (stall && hour < stall.closeHour) {
      return { kind: 'late', slot: answers.late, pickupHour: hour, title, text: `${painted(answers.late)}. Tell the customer first.` }
    }
    return { kind: 'not_possible', title, text: `${painted(answers.late)}, after closing.` }
  }
  return { kind: 'not_possible', title: 'Not possible', text: answers.problem || `No free slot on ${day}.` }
}

/** What moving a session came to: done, refused with nothing changed, or left half done. */
export type MoveOutcome =
  | { kind: 'moved' }
  | { kind: 'refused'; reason: string }
  | { kind: 'half_done'; pickupHour: number; reason: string }

export type MoveSteps = {
  /** Sets the pickup hour of the ornament. */
  setPickupHour: (hour: number) => Promise<unknown>
  /** Moves the paint session. */
  move: (slot: Span) => Promise<unknown>
  reason: (error: unknown) => string
}

/**
 * Moves a session, with a later pickup hour first when it would not be ready by the agreed one (the server
 * only takes a session that ends before the pickup). When the move then fails, the agreed hour goes back:
 * the order is never left promising a later hour for a session that did not move, unless that also fails.
 */
export async function applyMove(check: Exclude<MoveCheck, { kind: 'not_possible' }>, agreedHour: number | null, steps: MoveSteps): Promise<MoveOutcome> {
  let hourChanged = false
  try {
    if (check.kind === 'late') {
      await steps.setPickupHour(check.pickupHour)
      hourChanged = true
    }
    await steps.move(check.slot)
    return { kind: 'moved' }
  } catch (error) {
    const reason = steps.reason(error)
    if (!hourChanged || check.kind !== 'late') return { kind: 'refused', reason }
    if (agreedHour == null) return { kind: 'half_done', pickupHour: check.pickupHour, reason }
    try {
      await steps.setPickupHour(agreedHour)
      return { kind: 'refused', reason }
    } catch {
      return { kind: 'half_done', pickupHour: check.pickupHour, reason }
    }
  }
}

/**
 * The days on screen: the first `count`, plus any later day this sale already paints on (or a booked ornament is
 * being moved from), so nothing chosen is ever hidden. `more` is how many the next tap brings.
 */
export function shownDays<T extends { date: string }>(
  days: readonly T[],
  count: number,
  keep: ReadonlySet<string>,
  step = 3,
): { days: T[]; more: number } {
  const shown = days.filter((day, index) => index < count || keep.has(day.date))
  return { days: shown, more: Math.min(step, days.length - shown.length) }
}
