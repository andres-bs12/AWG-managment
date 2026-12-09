import type { AgendaDay, LeftToPaintRow } from '../domain/types.ts'
import { isHandedOverAtSale } from './staffDeliveries.ts'
import { sizeLabel } from './ornamentSize.ts'
import { formatStaffShortDate } from './postShipping.ts'
import { colorLabel, finishLabel } from './stats.ts'
import { formatHour } from './time.ts'

export type LeftToPaintGroup = {
  key: string
  /** `unscheduled`: no painting time yet; `late`: its time is over; `today`; `day`: a later day. */
  kind: 'unscheduled' | 'late' | 'today' | 'day'
  date?: string
  rows: LeftToPaintRow[]
}

function bySession(a: LeftToPaintRow, b: LeftToPaintRow): number {
  return (a.paintDate ?? '').localeCompare(b.paintDate ?? '') || (a.startHour ?? 0) - (b.startHour ?? 0)
    || a.orderCode.localeCompare(b.orderCode)
}

/**
 * The list in the order it has to be dealt with: what has no painting time, what is late (oldest first),
 * today, then each later day. A group without rows is left out.
 */
export function groupLeftToPaint(rows: readonly LeftToPaintRow[], today: string): LeftToPaintGroup[] {
  const groups: LeftToPaintGroup[] = []
  const unscheduled = rows.filter(row => !row.paintDate).sort((a, b) => a.orderCode.localeCompare(b.orderCode))
  if (unscheduled.length) groups.push({ key: 'unscheduled', kind: 'unscheduled', rows: unscheduled })
  const late = rows.filter(row => row.paintDate && row.late).sort(bySession)
  if (late.length) groups.push({ key: 'late', kind: 'late', rows: late })
  const byDate = new Map<string, LeftToPaintRow[]>()
  for (const row of rows.filter(row => row.paintDate && !row.late).sort(bySession)) {
    byDate.set(row.paintDate!, [...(byDate.get(row.paintDate!) ?? []), row])
  }
  for (const [date, dayRows] of byDate) {
    groups.push({ key: date, kind: date === today ? 'today' : 'day', date, rows: dayRows })
  }
  return groups
}

/** The stall whose pickups a device shows on a day with two markets: its own, else the first one. */
export function defaultPickupMarket(day: AgendaDay, activeMarketId?: string | null): string | undefined {
  const markets = day.markets ?? (day.market.kind === 'market' ? [day.market] : [])
  return markets.find(market => market.id === activeMarketId)?.id ?? markets[0]?.id
}

/**
 * The two numbers on a day's chip in the Agenda. Each one equals what that day's screen lists, so a tap
 * on the day never shows a different count:
 * - `toPaint`: the sessions on the board (what is not painted yet; a web hold is not an ornament);
 * - `handovers`: the cards under "Pickups and deliveries", done or not: pickups, Post parcels (one per
 *   order) and Vienna deliveries. On a day with two markets only the pickups of `pickupMarketId` count.
 */
export function dayWorkload(day: AgendaDay, pickupMarketId?: string | null): { toPaint: number; handovers: number } {
  const toPaint = (day.slots ?? []).filter(slot => !slot.held && slot.item
    && slot.block.status !== 'finished'
    && slot.order?.status !== 'CANCELLED'
    && !(slot.item.handedOver ?? slot.order?.handedOver)).length
  const rows = (day.deliveries ?? []).filter(row => !isHandedOverAtSale(row))
  const twoMarkets = (day.markets?.length ?? 0) > 1
  const pickups = rows.filter(row => row.deliveryKind === 'market'
    && (!twoMarkets || !row.marketId || !pickupMarketId || row.marketId === pickupMarketId)).length
  const parcels = new Set(rows.filter(row => row.deliveryKind === 'post').map(row => row.orderId)).size
  const vienna = rows.filter(row => row.deliveryKind === 'vienna').length
  return { toPaint, handovers: pickups + parcels + vienna }
}

/** Words for the same numbers, for the chip's accessible name: "2 to paint, 3 pickups or deliveries". */
export function workloadLabel(toPaint: number, handovers: number): string {
  return [toPaint ? `${toPaint} to paint` : '', handovers ? `${handovers} ${handovers === 1 ? 'pickup or delivery' : 'pickups or deliveries'}` : ''].filter(Boolean).join(', ')
}

/** What the ornament is: "Big 10 cm · Red · Shiny · Name LUNA". */
export function ornamentText(row: LeftToPaintRow): string {
  const parts = [row.size ? sizeLabel(row.size) : '', row.color ? colorLabel(row.color) : '', row.finish ? finishLabel(row.finish) : '',
    row.backName ? `Name ${row.backName}` : '']
  return parts.filter(Boolean).join(' · ') || 'Ornament'
}

/** When it is painted and when it has to leave: "Thu 3 Dec 10:00–11:00 · Pickup Sun 6 Dec 15:30 · Kurpark Baden". */
export function scheduleText(row: LeftToPaintRow, withDate: boolean): string {
  const session = row.paintDate && row.startHour != null && row.endHour != null
    ? `${withDate ? `${formatStaffShortDate(row.paintDate)} ` : ''}${formatHour(row.startHour)}–${formatHour(row.endHour)}`
    : ''
  const day = row.handoffDate ? formatStaffShortDate(row.handoffDate) : ''
  const handoff = row.deliveryKind === 'post'
    ? (day ? `Post ${day}` : 'Post · date pending')
    : row.deliveryKind === 'vienna'
      ? (day ? `Vienna ${day}` : 'Vienna · date pending')
      : day
        ? ['Pickup', day, row.pickupHour != null ? formatHour(row.pickupHour) : ''].filter(Boolean).join(' ') + (row.marketName ? ` · ${row.marketName}` : '')
        : 'Pickup not scheduled'
  return [session, handoff].filter(Boolean).join(' · ')
}
