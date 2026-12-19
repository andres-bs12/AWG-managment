import type { ShipmentRow, Shipments, ToShipRow } from '../domain/types'
import { formatEur } from './money'
import { formatStaffArrivalRange, formatStaffShortDate, TRACKING_NUMBER_REGEX } from './postShipping'

/**
 * Deliveries (owner, 2026-12-19): only Post parcels and the ones the owner brings himself, in three tabs.
 * To ship: still to reach the customer. In progress: with Austrian Post and a tracking number. Delivered: how it ended.
 * Every row of every tab is built here as one view, so the page only lays it out.
 */

/** Longest parcel note, in characters (same limit as the backend). */
export const PARCEL_NOTE_MAX = 300

export type Tone = 'red' | 'yellow' | 'green' | 'grey'
export type ParcelTab = 'ship' | 'progress' | 'done'
export type ShipChip = 'ready' | 'paint'
export type ProgressChip = 'all' | 'help' | 'way'
export type DoneChip = 'all' | 'home' | 'office' | 'you'

export type ParcelAction =
  | { kind: 'call'; phone: string; tel: string }
  | { kind: 'postAt'; url: string }
  | { kind: 'addAddress' }
  | { kind: 'formLink' }

export type ParcelView = {
  orderId: string
  code: string
  name: string
  /** The pets' names, comma separated, or the ornament count when none is known. */
  pets: string
  photoUrl: string | null
  /** Ornaments beyond the first, for the "+N" on the photo. */
  more: number
  tone: Tone
  status: string
  detail: string | null
  date: string
  /** Replaces the column name where cells stack ("" for none): a parcel that left has no Post day. */
  dateLabel?: string
  /** The date is a Post day that passed. */
  dateLate: boolean
  dateSub: string | null
  track: { label: string; url: string } | null
  arrives: string
  pay: { text: string; due: boolean }
  action: ParcelAction | null
  /** The e-mail line (In progress) or the thank-you (Delivered); `warn` is red. */
  last: { text: string; warn: boolean } | null
  note: string | null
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

/** "today 10:40" or "Thu 18 Dec 14:31": when a parcel was delivered. */
function deliveredMoment(instant: string, today: string): string {
  const day = viennaDay(instant)
  const clock = CLOCK.format(new Date(instant))
  return day === today ? `today ${clock}` : `${formatStaffShortDate(day)} ${clock}`
}

/** The clock today, otherwise the day: "13:40" or "Wed 17 Dec". */
function clockOrDay(instant: string, today: string): string {
  return viennaDay(instant) === today ? CLOCK.format(new Date(instant)) : formatStaffShortDate(viennaDay(instant))
}

function wholeDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** A number a phone can dial ("+43 676 123" → "+43676123"), or null when there are no digits to call. */
export function dialable(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/[^+\d]/g, '')
  return /\d/.test(digits) ? digits : null
}

/** "post.at checked 13:00" (today) or "… Wed 17 Dec, 18:00"; with post.at down, "post.at not answering · checked 09:00". */
export function checkedLabel(checkedAt: string | null, today: string, postDown = false): string | null {
  if (!checkedAt) return postDown ? 'post.at not answering' : null
  const when = shipmentMoment(checkedAt, today)
  return postDown ? `post.at not answering · checked ${when}` : `post.at checked ${when}`
}

/** A tracking number without spaces (people copy it from the receipt in groups of four). */
export function cleanNumber(value: string): string {
  return value.replace(/\s+/g, '')
}

/** The end of a tracking number, enough to match a receipt: "…0111800". */
export function trackingTail(number: string): string {
  return number.length > 8 ? `…${number.slice(-7)}` : number
}

function pets(petNames: string[] | undefined, ornaments: number): string {
  const names = (petNames ?? []).filter(Boolean)
  if (names.length) return names.join(', ')
  return `${ornaments} ${ornaments === 1 ? 'ornament' : 'ornaments'}`
}

function arrival(from: string | null | undefined, to: string | null | undefined): string | null {
  if (!from || !to) return null
  return formatStaffArrivalRange(from, to)
}

function payment(due: number | null | undefined): { text: string; due: boolean } {
  return due && due > 0 ? { text: `Due ${formatEur(due, 'en')}`, due: true } : { text: 'Paid', due: false }
}

/** The purchase day ("bought Fri 12 Dec"); the order's own creation time, nothing else. */
function bought(createdAt: string | null | undefined): string | null {
  if (!createdAt) return null
  const instant = /[zZ]$|[+-]\d\d:\d\d$/.test(createdAt) ? createdAt : `${createdAt}Z`
  return `bought ${formatStaffShortDate(viennaDay(instant))}`
}

// ---------- To ship ----------

/** Selectable for "At the Post" or "I delivered them": painted, with an address, no online payment open. */
export function canSelect(row: ToShipRow): boolean {
  return row.ready && !row.addressMissing && !row.paymentPending
}

export function toShipChip(row: ToShipRow): ShipChip {
  return row.ready ? 'ready' : 'paint'
}

export function toShipView(row: ToShipRow, today: string): ParcelView {
  let tone: Tone
  let status: string
  let action: ParcelAction | null = null
  if (!row.ready) {
    if (row.waitingForPhotos) { tone = 'red'; status = 'Waiting for photos'; action = { kind: 'formLink' } }
    else if (row.waitingForName) { tone = 'red'; status = 'Waiting for back name'; action = { kind: 'formLink' } }
    else { tone = 'grey'; status = row.preorder ? 'Pre-order' : 'To paint' }
  } else if (row.addressMissing) {
    tone = 'red'; status = 'No address'; action = { kind: 'addAddress' }
  } else if (row.paymentPending) {
    tone = 'yellow'; status = 'Awaiting payment'
  } else if (row.late) {
    tone = 'red'; status = 'Late'
  } else {
    tone = 'green'; status = 'Ready'
  }
  const day = row.postDay
  return {
    orderId: row.orderId,
    code: row.code,
    name: row.customerName || row.code,
    pets: pets(row.petNames, row.ornaments),
    photoUrl: row.photoUrl,
    more: Math.max(0, row.ornaments - 1),
    tone,
    status,
    detail: row.addressMissing ? null : row.city,
    date: day ? formatStaffShortDate(day) : '—',
    dateLate: day !== null && day < today,
    // To ship is one line per parcel (owner, 2026-12-19): no purchase day and no arrival there.
    dateSub: null,
    track: null,
    arrives: arrival(row.arrivalFrom, row.arrivalTo) ?? '—',
    pay: payment(row.due),
    action,
    last: null,
    note: null,
  }
}

export type ToShipGroup = { key: string; label: string; late: boolean; rows: ToShipRow[] }

/**
 * Ready to send, grouped as the owner works: late, then Post today, then each later Post day. Inside a group the rows
 * keep the server's order.
 */
export function toShipGroups(rows: ToShipRow[], today: string): ToShipGroup[] {
  const groups: ToShipGroup[] = []
  for (const row of rows) {
    const key = row.late || (row.postDay !== null && row.postDay < today) ? 'late'
      : row.postDay === today ? 'today' : row.postDay ?? 'none'
    let group = groups.find(entry => entry.key === key)
    if (!group) {
      const label = key === 'late' ? 'Late' : key === 'today' ? `Post today · ${formatStaffShortDate(today)}`
        : key === 'none' ? 'No Post day' : `Post ${formatStaffShortDate(key)}`
      group = { key, label, late: key === 'late', rows: [] }
      groups.push(group)
    }
    group.rows.push(row)
  }
  const rank = (key: string) => key === 'late' ? 0 : key === 'today' ? 1 : key === 'none' ? 3 : 2
  return groups.sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key))
}

// ---------- In progress ----------

/**
 * With Austrian Post: a parcel only leaves with its tracking number (owner, 2026-12-19). One without a number stays
 * only when the server flags a problem (coming back, which V30 leaves open), so it never vanishes from every tab.
 */
export function inProgressRows(shipments: Pick<Shipments, 'sent'>): ShipmentRow[] {
  return shipments.sent.filter(row => row.trackingNumber || row.reason)
}

/** A problem is what the server flags: returned, unknown state, pickup not e-mailed, uncollected, stalled. */
export function isProblem(row: Pick<ShipmentRow, 'reason'>): boolean {
  return Boolean(row.reason)
}

/** The Vienna day the parcel last moved: post.at's last event, else the day it left. */
function lastMoveDay(row: ShipmentRow): string | null {
  return row.statusAt ? viennaDay(row.statusAt) : row.sentOn
}

function joined(...parts: (string | null | undefined | false)[]): string | null {
  return parts.filter(Boolean).join(' · ') || null
}

function inProgressStatus(row: ShipmentRow, today: string): { status: string; tone: Tone; detail: string | null } {
  const place = row.statusPlace
  const day = lastMoveDay(row)
  const waiting = () => {
    if (!day) return joined(place)
    const days = wholeDays(day, today)
    return joined(`since ${formatStaffShortDate(day)}`, place, days > 0 && `${days} ${days === 1 ? 'day' : 'days'}`)
  }
  switch (row.reason) {
    case 'returned': return { status: 'Returned', tone: 'red', detail: joined(row.statusDetail, place) }
    case 'unknown': return { status: 'Unknown state', tone: 'red', detail: joined(row.status, place) }
    case 'stalled': return { status: 'Stuck', tone: 'red', detail: joined(day && `no scan since ${formatStaffShortDate(day)}`, place) }
    case 'uncollected':
    case 'pickup': return { status: 'At post office', tone: 'red', detail: waiting() }
    default: break
  }
  const moment = row.statusAt ? shipmentMoment(row.statusAt, today) : null
  switch (row.statusKey) {
    case 'readyForPickUp': return { status: 'At post office', tone: 'yellow', detail: waiting() }
    case 'inDelivery': return { status: 'Out for delivery', tone: 'yellow', detail: joined(moment && `since ${moment}`, place) }
    case 'notReachable': return { status: 'Not reached', tone: 'yellow', detail: joined(moment, place) }
    case 'inDistribution': return { status: 'On the way', tone: 'yellow', detail: joined(moment && `since ${moment}`, place) }
    case 'deliveryHandOver': return { status: 'Handed to Post', tone: 'yellow', detail: joined(moment, place) }
    case 'aviso': return { status: 'Announced', tone: 'grey', detail: null }
    case null: return { status: 'Not scanned yet', tone: 'grey', detail: null }
    default: return { status: 'Unknown state', tone: 'red', detail: joined(row.status, place) }
  }
}

/** Call the customer (waits at the post office, returned) or look at post.at (stuck, unknown state). */
function inProgressAction(row: ShipmentRow): ParcelAction | null {
  if (!row.reason) return null
  const tel = dialable(row.phone)
  if ((row.reason === 'pickup' || row.reason === 'uncollected' || row.reason === 'returned') && tel && row.phone) {
    return { kind: 'call', phone: row.phone, tel }
  }
  return row.trackingUrl ? { kind: 'postAt', url: row.trackingUrl } : null
}

const NO_EMAIL = { text: 'No e-mail: none on file', warn: true }

/** What the customer got while the parcel travels. Nothing while the number is simply not e-mailed yet. */
function travelMail(row: ShipmentRow, today: string): ParcelView['last'] {
  if (row.pickupMailedAt) return { text: `Pickup e-mail sent ${clockOrDay(row.pickupMailedAt, today)}`, warn: false }
  // Before "Number e-mailed": an address removed after shipping is why a parcel at the post office is a problem.
  if (row.noMailReason === 'noEmail') return NO_EMAIL
  if (row.reason === 'pickup') return { text: 'No e-mail: pickup not sent yet', warn: true }
  if (row.numberTold) return { text: 'Number e-mailed', warn: false }
  return null
}

function arrivesInProgress(row: ShipmentRow, today: string): string {
  const range = arrival(row.arrivalFrom, row.arrivalTo)
  if (!range) return '—'
  if (row.arrivalFrom === today && row.arrivalTo === today) return 'today'
  if (row.arrivalTo && row.arrivalTo < today) return `was ${range}`
  return range
}

function sentColumns(row: ShipmentRow) {
  return {
    date: row.sentOn ? formatStaffShortDate(row.sentOn) : '—',
    dateLate: false,
    dateSub: bought(row.createdAt),
    track: row.trackingNumber && row.trackingUrl ? { label: trackingTail(row.trackingNumber), url: row.trackingUrl } : null,
  }
}

export function inProgressView(row: ShipmentRow, today: string): ParcelView {
  const { status, tone, detail } = inProgressStatus(row, today)
  return {
    orderId: row.orderId,
    code: row.code,
    name: row.customerName || row.code,
    pets: pets(row.petNames, row.ornaments),
    photoUrl: row.photoUrl ?? null,
    more: Math.max(0, row.ornaments - 1),
    tone, status, detail,
    ...sentColumns(row),
    arrives: arrivesInProgress(row, today),
    pay: payment(row.due),
    action: inProgressAction(row),
    last: travelMail(row, today),
    note: row.note,
  }
}

// ---------- Delivered ----------

const DELIVERED: Record<NonNullable<ShipmentRow['delivery']>, string> = {
  hand: 'At the door', mailbox: 'In letterbox', parcel_box: 'In parcel box', post_office: 'Picked up at post office',
  by_hand: 'Handed over by you', other: 'Delivered',
}

/**
 * The chip a delivered parcel counts under. "other" (Post does not say how, or an older parcel closed without a
 * number) only shows under All.
 */
export function deliveredHow(row: Pick<ShipmentRow, 'delivery'>): Exclude<DoneChip, 'all'> | null {
  switch (row.delivery) {
    case 'hand': case 'mailbox': case 'parcel_box': return 'home'
    case 'post_office': return 'office'
    case 'by_hand': return 'you'
    default: return null
  }
}

/** How a delivered parcel ended, from `delivery` (never the server's status text). */
export function deliveredLabel(row: Pick<ShipmentRow, 'delivery'>): string {
  return DELIVERED[row.delivery ?? 'other']
}

function thankYou(row: ShipmentRow, today: string): ParcelView['last'] {
  if (row.mail === 'delivery' && row.mailAt) return { text: `Thank-you sent ${clockOrDay(row.mailAt, today)}`, warn: false }
  switch (row.noMailReason) {
    case 'noEmail': return NO_EMAIL
    case 'later': return { text: 'Thank-you goes later', warn: false }
    case 'undated': return { text: 'No thank-you: no delivery time', warn: false }
    case 'tooOld': return { text: 'No thank-you: learnt too late', warn: false }
    default: return null
  }
}

export function deliveredView(row: ShipmentRow, today: string): ParcelView {
  const byHand = row.delivery === 'by_hand'
  const sent = sentColumns(row)
  return {
    orderId: row.orderId,
    code: row.code,
    name: row.customerName || row.code,
    pets: pets(row.petNames, row.ornaments),
    photoUrl: row.photoUrl ?? null,
    more: Math.max(0, row.ornaments - 1),
    tone: 'green',
    status: deliveredLabel(row),
    detail: byHand ? null : row.statusPlace,
    ...sent,
    track: byHand ? null : sent.track,
    // Closed without a number (V30): when it arrived is not known, so no time is shown for it.
    arrives: row.deliveredAt && row.statusKey !== 'closed' ? deliveredMoment(row.deliveredAt, today) : '—',
    pay: payment(row.due),
    action: null,
    last: thankYou(row, today),
    note: row.note,
  }
}

// ---------- Search ----------

const squash = (value: string | null | undefined) => (value ?? '').toLowerCase().replace(/\s+/g, '')

/** Order code, tracking number or customer name; spaces never matter ("1801 2130" finds "18012130…"). */
export function matchesQuery(query: string, row: { code: string; customerName: string; trackingNumber?: string | null }): boolean {
  const q = squash(query)
  if (!q) return true
  return [row.code, row.customerName, row.trackingNumber].some(value => squash(value).includes(q))
}

export type ParcelLists = { ship: ToShipRow[]; progress: ShipmentRow[]; done: ShipmentRow[] }

/** The three tabs' rows, narrowed by the search box. */
export function parcelLists(shipments: Shipments, query: string): ParcelLists {
  return {
    ship: shipments.toShipRows.filter(row => matchesQuery(query, row)),
    progress: inProgressRows(shipments).filter(row => matchesQuery(query, row)),
    done: shipments.delivered.filter(row => matchesQuery(query, row)),
  }
}

// ---------- At the Post ----------

export type PostCard = { orderId: string; code: string; number: string; due: number | null; method: 'cash' | 'card' | null }

/** How the duplicate-number error starts, so editing either card can clear both. */
export const DUPLICATE_NUMBER = 'Same number as'

/**
 * What stops one save of "At the Post", per order: a missing or malformed number, the same number on two parcels of
 * this trip (a typo), or money due without how it was paid.
 */
export function postCardErrors(cards: PostCard[]): Record<string, string> {
  const errors: Record<string, string> = {}
  const seen = new Map<string, PostCard>()
  for (const card of cards) {
    const number = cleanNumber(card.number).toUpperCase()
    if (!number) errors[card.orderId] = 'Enter the tracking number.'
    else if (!TRACKING_NUMBER_REGEX.test(number)) errors[card.orderId] = 'Enter 8–40 letters or digits.'
    else {
      const first = seen.get(number)
      if (first) {
        errors[card.orderId] = `${DUPLICATE_NUMBER} ${first.code}.`
        errors[first.orderId] ??= `${DUPLICATE_NUMBER} ${card.code}.`
      } else seen.set(number, card)
    }
  }
  // After every number is checked, so a duplicate on an earlier card is never hidden behind its payment question.
  for (const card of cards) if (!errors[card.orderId] && card.due && card.due > 0 && !card.method) errors[card.orderId] = 'Choose how it was paid.'
  return errors
}

/** Money due on any parcel of the selection: "I delivered them" asks how it was paid. */
export function dueRows<T extends { due: number | null }>(rows: T[]): T[] {
  return rows.filter(row => Boolean(row.due && row.due > 0))
}
