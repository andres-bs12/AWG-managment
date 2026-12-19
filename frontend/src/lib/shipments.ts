import type { ShipmentRow, Shipments } from '../domain/types'
import { formatStaffShortDate } from './postShipping'

export type ShipmentTone = 'attention' | 'delivered' | 'moving' | 'unknown'
export type ShipmentAction = 'call' | 'postAt' | 'byHand'

/** Longest parcel note, in characters (same limit as the backend). */
export const PARCEL_NOTE_MAX = 300

/**
 * One tag per parcel, from a closed set (never post.at's German label): what staff read and filter by.
 * Listed in the order the Sent tab shows them: the ones to act on first, then the closest to the door.
 */
export const SENT_TAGS = ['Returned', 'At post office', 'Unknown state', 'No movement', 'No number',
  'Out for delivery', 'Not reached', 'On the way', 'Handed to Post', 'Announced', 'Not scanned yet'] as const
export const DELIVERED_TAGS = ['In hand', 'Collected at Post', 'In letterbox', 'In parcel box', 'Delivered', 'By hand'] as const

const BY_REASON: Record<NonNullable<ShipmentRow['reason']>, string> = {
  returned: 'Returned', unknown: 'Unknown state', noNumber: 'No number', pickup: 'At post office', uncollected: 'At post office', stalled: 'No movement',
}
const BY_STATE: Record<string, string> = {
  inDelivery: 'Out for delivery', notReachable: 'Not reached', readyForPickUp: 'At post office', inDistribution: 'On the way',
  deliveryHandOver: 'Handed to Post', aviso: 'Announced',
}
const BY_DELIVERY: Record<NonNullable<ShipmentRow['delivery']>, string> = {
  hand: 'In hand', post_office: 'Collected at Post', mailbox: 'In letterbox', parcel_box: 'In parcel box', other: 'Delivered', by_hand: 'By hand',
}

type Tagged = Pick<ShipmentRow, 'deliveredAt' | 'delivery' | 'reason' | 'statusKey'>

export function shipmentTag(row: Tagged): string {
  if (row.deliveredAt) return BY_DELIVERY[row.delivery ?? 'other']
  if (row.reason) return BY_REASON[row.reason]
  if (!row.statusKey) return 'Not scanned yet'
  return BY_STATE[row.statusKey] ?? 'Unknown state'
}

/** Red when staff have to act, green once delivered, yellow while it travels, grey before post.at has scanned it. */
export function shipmentTone(row: Tagged): ShipmentTone {
  if (row.deliveredAt) return 'delivered'
  if (row.reason) return 'attention'
  return row.statusKey && row.statusKey !== 'aviso' ? 'moving' : 'unknown'
}

/**
 * The one next step of a parcel that needs staff: call the customer, look at post.at, or, without a number, mark it
 * delivered by hand (owner, 2026-12-19: no number means he brings it himself; "Add number" stays in its dialog).
 */
export function shipmentAction(row: Pick<ShipmentRow, 'reason' | 'deliveredAt'>): ShipmentAction | null {
  if (row.deliveredAt || !row.reason) return null
  if (row.reason === 'noNumber') return 'byHand'
  return row.reason === 'unknown' || row.reason === 'stalled' ? 'postAt' : 'call'
}

/** Each tag in the list with its count, in the screen's fixed tag order. */
export function shipmentTags(rows: ShipmentRow[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(shipmentTag(row), (counts.get(shipmentTag(row)) ?? 0) + 1)
  const order: readonly string[] = [...SENT_TAGS, ...DELIVERED_TAGS]
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => order.indexOf(a.tag) - order.indexOf(b.tag))
}

const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' })
const ISO_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' })

/** The Vienna day of an instant, as YYYY-MM-DD. */
export function viennaDay(instant: string): string {
  return ISO_DAY.format(new Date(instant))
}

/** One rule for every time on the screen: the clock today ("08:53"), otherwise day and clock ("Wed 17 Dec, 08:53"). */
export function shipmentMoment(instant: string, today: string): string {
  const day = viennaDay(instant)
  const clock = CLOCK.format(new Date(instant))
  return day === today ? clock : `${formatStaffShortDate(day)}, ${clock}`
}

/** A day on its own ("Tue 16 Dec"): since when it waits, when it was sent, when the customer was e-mailed on another day. */
function shortDay(instant: string): string {
  return formatStaffShortDate(viennaDay(instant))
}

/** "E-mailed 14:05" today, "E-mailed Tue 16 Dec" otherwise. */
function mailed(at: string, today: string): string {
  return `E-mailed ${viennaDay(at) === today ? CLOCK.format(new Date(at)) : shortDay(at)}`
}

export type ShipmentLines = {
  /** post.at's own sentence, only where the tag cannot say it. */
  detail: string | null
  /** Where the parcel is and since when, or when it was sent while post.at knows nothing. */
  fact: string | null
  /** What the customer was told; `plain` marks "Not e-mailed", which staff must see. */
  customer: { text: string; plain: boolean } | null
}

/** The lines under the name and the address of a Sent row. */
export function sentLines(row: ShipmentRow, today: string): ShipmentLines {
  const waits = row.reason === 'pickup' || row.reason === 'uncollected' || row.reason === 'stalled' || row.statusKey === 'readyForPickUp'
  let fact: string | null
  if (!row.statusAt) fact = [row.statusPlace, row.sentOn ? `Sent ${formatStaffShortDate(row.sentOn)}` : null].filter(Boolean).join(' · ') || null
  else fact = [row.statusPlace, waits ? `since ${shortDay(row.statusAt)}` : shipmentMoment(row.statusAt, today)].filter(Boolean).join(' · ')
  const customer = row.mail === 'pickup' && row.mailAt ? { text: mailed(row.mailAt, today), plain: false }
    : row.reason === 'pickup' || row.reason === 'uncollected' ? { text: 'Not e-mailed', plain: true } : null
  return { detail: row.reason === 'returned' || row.reason === 'unknown' ? row.statusDetail : null, fact, customer }
}

/** The lines of a Delivered row: the clock of the delivery (its day is the group) and the delivery e-mail once sent. */
export function deliveredLines(row: ShipmentRow): ShipmentLines {
  const day = row.deliveredAt ? viennaDay(row.deliveredAt) : ''
  const parts = [row.deliveredAt ? CLOCK.format(new Date(row.deliveredAt)) : null,
    row.mail === 'delivery' && row.mailAt ? mailed(row.mailAt, day) : null].filter(Boolean)
  return { detail: row.delivery === 'other' ? row.statusDetail : null, fact: parts.join(' · ') || null, customer: null }
}

export type ShipmentGroup = { key: string; title: string; danger: boolean; rows: ShipmentRow[] }

const waitingSince = (row: ShipmentRow) => row.statusAt ?? row.sentOn ?? ''
const tagRank = (row: ShipmentRow) => (SENT_TAGS as readonly string[]).indexOf(shipmentTag(row))

/**
 * Sent: "Action needed" (by tag, the longest-waiting first) above "On track" (the closest to the door first, then the
 * oldest sent day). Headers only when both groups have rows: with one, the tab count already says it.
 */
export function sentGroups(rows: ShipmentRow[]): ShipmentGroup[] {
  const act = rows.filter(row => row.reason).sort((a, b) => tagRank(a) - tagRank(b) || waitingSince(a).localeCompare(waitingSince(b)))
  const fine = rows.filter(row => !row.reason).sort((a, b) => tagRank(a) - tagRank(b) || (a.sentOn ?? '').localeCompare(b.sentOn ?? ''))
  if (!act.length || !fine.length) return [{ key: 'all', title: '', danger: false, rows: act.length ? act : fine }]
  return [
    { key: 'action', title: `Action needed · ${act.length}`, danger: true, rows: act },
    { key: 'track', title: `On track · ${fine.length}`, danger: false, rows: fine },
  ]
}

/** Delivered: one group per delivery day, newest first ("Today · 4", "Wed 17 Dec · 6"); inside a day, latest first. */
export function deliveredGroups(rows: ShipmentRow[], today: string): ShipmentGroup[] {
  const days = new Map<string, ShipmentRow[]>()
  for (const row of [...rows].sort((a, b) => (b.deliveredAt ?? '').localeCompare(a.deliveredAt ?? ''))) {
    const day = row.deliveredAt ? viennaDay(row.deliveredAt) : ''
    days.set(day, [...(days.get(day) ?? []), row])
  }
  return [...days].map(([day, list]) => ({
    key: day, title: `${day === today ? 'Today' : day ? formatStaffShortDate(day) : 'Delivered'} · ${list.length}`, danger: false, rows: list,
  }))
}

/** Whole days until at least `enough` parcels show; the rest waits behind "Show older". */
export function recentGroups(groups: ShipmentGroup[], enough = 12): { shown: ShipmentGroup[]; older: number } {
  const shown: ShipmentGroup[] = []
  let count = 0
  for (const group of groups) {
    if (count >= enough) break
    shown.push(group)
    count += group.rows.length
  }
  return { shown, older: groups.slice(shown.length).reduce((sum, group) => sum + group.rows.length, 0) }
}

/** A number a phone can dial ("+43 676 123" → "+43676123"), or null when there are no digits to call. */
export function dialable(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/[^+\d]/g, '')
  return /\d/.test(digits) ? digits : null
}

/** How many sent parcels need staff: the number on the red link of the other tabs. */
export function actionCount(shipments: Pick<Shipments, 'sent'> | null): number {
  return shipments ? shipments.sent.filter(row => row.reason).length : 0
}

/** "Checked 13:00" (today) or "Checked Wed 17 Dec, 18:00"; with post.at down, "post.at not answering · checked 09:00". */
export function checkedLabel(checkedAt: string | null, today: string, postDown = false): string | null {
  if (!checkedAt) return postDown ? 'post.at not answering' : null
  const when = shipmentMoment(checkedAt, today)
  return postDown ? `post.at not answering · checked ${when}` : `Checked ${when}`
}
