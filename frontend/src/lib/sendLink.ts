import type { Address, Customer, OrderItem } from '../domain/types.ts'
import type { FreeSlotsDay } from './freeSlots.ts'

const EPS = 1e-6

export type MissingDetailKey = 'name' | 'email' | 'phone' | 'photos' | 'back' | 'address'

export type CustomerDetailsLike = {
  customer: Pick<Customer, 'name' | 'email' | 'phone' | 'noEmail' | 'noPhone'>
  items: Pick<OrderItem, 'kind' | 'withName' | 'backName' | 'photos' | 'note'>[]
  needsAddress: boolean
  address?: Address | null
}

const AUSTRIAN_POSTAL_RE = /^\d{4}$/
const DECIMAL_MONEY_RE = /^\d+([.,]\d{1,2})?$/
const WALK_IN_NAME = 'Walk-in'

/** Stall orders start with the placeholder name "Walk-in"; treat it as blank until a real name is entered. */
export function realCustomerName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim()
  return trimmed && trimmed !== WALK_IN_NAME ? trimmed : ''
}

/**
 * Staff Customer details, per ornament like the server: once an ornament's painting has started (or it was handed
 * over) its photos, back name and note are fixed (a new photo is refused, other changes ignored).
 */
export function itemDetailsLocked(item: Pick<OrderItem, 'kind' | 'productionStatus' | 'handedOver'>): boolean {
  return Boolean(item.handedOver) || (item.kind === 'custom' && item.productionStatus !== 'not_started')
}

/** Address fields as typed: nothing, a full Austrian address the server takes, or something in between it ignores. */
export function addressEntry(address?: Address | null): 'empty' | 'complete' | 'partial' {
  if (!address) return 'empty'
  const any = [address.line1, address.line2 ?? '', address.postalCode, address.city].some(part => part.trim())
  if (!any) return 'empty'
  return hasValidAddress(address) ? 'complete' : 'partial'
}

export function hasValidAddress(address?: Address | null): boolean {
  if (!address) return false
  return Boolean(address.line1.trim() && AUSTRIAN_POSTAL_RE.test(address.postalCode.trim()) && address.city.trim())
}

/**
 * Which customer details are still missing. A ticked "No e-mail" / "No phone" counts as given.
 * Only personalised (`custom`) ornaments require reference photos and a back name (when paid).
 */
export function missingDetails(input: CustomerDetailsLike): MissingDetailKey[] {
  const { customer, items, needsAddress, address } = input
  const customItems = items.filter(item => item.kind === 'custom')
  const out: MissingDetailKey[] = []
  if (!realCustomerName(customer.name)) out.push('name')
  if (!customer.email.trim() && !customer.noEmail) out.push('email')
  if (!customer.phone.trim() && !customer.noPhone) out.push('phone')
  if (customItems.some(item => item.photos.length === 0)) out.push('photos')
  if (customItems.some(item => item.withName && !item.backName.trim())) out.push('back')
  if (needsAddress && !hasValidAddress(address)) out.push('address')
  return out
}

/** True when something other than e-mail is still missing (so the customer gets the form link, not pay-only). */
export function formNeeded(missing: readonly MissingDetailKey[]): boolean {
  return missing.some(key => key !== 'email')
}

export function customerLinkKind(missing: readonly MissingDetailKey[]): 'form' | 'pay' {
  return formNeeded(missing) ? 'form' : 'pay'
}

export function customerLinkPath(token: string, kind: 'form' | 'pay'): string {
  return `/${kind}/${encodeURIComponent(token)}`
}

export function customerLinkUrl(origin: string, token: string, kind: 'form' | 'pay'): string {
  return `${origin.replace(/\/+$/, '')}${customerLinkPath(token, kind)}`
}

export function missingDetailsText(
  missing: readonly MissingDetailKey[],
  items: Pick<OrderItem, 'kind' | 'photos'>[],
): string {
  const customItems = items.filter(item => item.kind === 'custom')
  const words: Record<Exclude<MissingDetailKey, 'photos'>, string> = {
    name: 'name',
    email: 'e-mail',
    phone: 'phone',
    back: 'name on the back',
    address: 'address',
  }
  return missing.map(key => {
    if (key !== 'photos') return words[key]
    const lacking = customItems
      .map((item, index) => (item.photos.length === 0 ? index + 1 : -1))
      .filter(index => index > 0)
    if (customItems.length > 1 && lacking.length > 0 && lacking.length < customItems.length) {
      return `photos for ornament ${lacking.join(' and ')}`
    }
    return 'photos'
  }).join(', ')
}

/** One-line summary of what staff/customer have entered so far (matches the approved prototype). */
export function presentDetailsSummary(input: CustomerDetailsLike): string {
  const { customer, items, needsAddress, address } = input
  const customItems = items.filter(item => item.kind === 'custom')
  const parts: string[] = []
  const name = realCustomerName(customer.name)
  if (name) parts.push(name)
  if (customer.phone.trim()) parts.push('phone')
  else if (customer.noPhone) parts.push('no phone')
  if (customer.email.trim()) parts.push('e-mail')
  else if (customer.noEmail) parts.push('no e-mail')
  const photoTotal = customItems.reduce((sum, item) => sum + item.photos.length, 0)
  const withPhotos = customItems.filter(item => item.photos.length > 0).length
  if (photoTotal > 0) {
    parts.push(
      customItems.length > 1 && withPhotos < customItems.length
        ? `photos for ${withPhotos} of ${customItems.length} ornaments`
        : `${photoTotal} ${photoTotal === 1 ? 'photo' : 'photos'}`,
    )
  }
  for (const item of customItems) {
    if (item.withName && item.backName.trim()) parts.push(item.backName.trim().toUpperCase())
  }
  if (needsAddress && hasValidAddress(address)) parts.push('address')
  if (parts.length === 0) return ''
  const line = parts.join('\u00a0· ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

export function hasAnyCustomerDetails(input: CustomerDetailsLike): boolean {
  const { customer, items, address } = input
  if (realCustomerName(customer.name) || customer.phone.trim() || customer.email.trim()) return true
  if (customer.noEmail || customer.noPhone) return true
  if (address && (address.line1.trim() || address.line2?.trim() || address.postalCode.trim() || address.city.trim())) return true
  return items.some(item => item.kind === 'custom' && (item.photos.length > 0 || item.backName.trim() !== '' || item.note.trim() !== ''))
}

/** Parse a euro amount with dot or Austrian comma decimals; null if malformed. */
export function parseDepositInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (!DECIMAL_MONEY_RE.test(trimmed)) return null
  const value = Number(trimmed.replace(',', '.'))
  if (!Number.isFinite(value)) return null
  return Math.round(value * 100) / 100
}

/** Deposit must be strictly greater than 0 and strictly less than the order total. */
export function isValidDeposit(raw: string, total: number): boolean {
  const value = parseDepositInput(raw)
  return value !== null && value > 0 && value < total
}

export function defaultDeposit(total: number): string {
  return (Math.round(total * 50) / 100).toFixed(2)
}

/** Same window as the server's Needs attention rule: a request older than 48 hours and still unpaid. */
export const ONLINE_PAYMENT_ATTENTION_MS = 48 * 3600 * 1000

/** True when an open online-payment request was sent 48 hours ago or more (timestamps without a zone are UTC). */
export function onlinePaymentOverdue(requestedAt: string | null | undefined, now = Date.now()): boolean {
  if (!requestedAt) return false
  const iso = requestedAt.endsWith('Z') || /[+-]\d\d:\d\d$/.test(requestedAt) ? requestedAt : `${requestedAt}Z`
  const sent = Date.parse(iso)
  return Number.isFinite(sent) && now - sent >= ONLINE_PAYMENT_ATTENTION_MS
}

export function balanceLabel(hasPost: boolean): string {
  return hasPost ? 'Balance before shipping' : 'Balance at pickup'
}

export type WhatsAppPurpose = 'form' | 'form_and_pay' | 'pay'

/**
 * Build a WhatsApp share URL with short German (default) or English text and the customer link.
 * Never puts any personal data (name, address, e-mail) in the URL: greeting is always "Hallo!" / "Hi!".
 */
export function buildWhatsAppUrl(input: {
  phone?: string | null
  linkUrl: string
  purpose: WhatsAppPurpose
  mode?: 'full' | 'deposit'
  hasPhotos?: boolean
  locale?: 'de' | 'en'
}): string {
  const lang = input.locale === 'en' ? 'en' : 'de'
  const isDeposit = input.mode === 'deposit'
  let text: string
  if (lang === 'en') {
    const greeting = 'Hi! Thank you for your order!'
    if (input.purpose === 'form') {
      text = input.hasPhotos
        ? `${greeting} Use this link to send the missing details: ${input.linkUrl}`
        : `${greeting} Use this link to send your photos and details: ${input.linkUrl}`
    } else if (input.purpose === 'form_and_pay') {
      text = isDeposit
        ? `${greeting} Use this link to send your details and pay the deposit: ${input.linkUrl}`
        : `${greeting} Use this link to send your details and pay: ${input.linkUrl}`
    } else {
      text = isDeposit
        ? `${greeting} Use this link to pay the deposit: ${input.linkUrl}`
        : `${greeting} Use this link to pay: ${input.linkUrl}`
    }
  } else {
    const greeting = 'Hallo! Danke für deine Bestellung!'
    if (input.purpose === 'form') {
      text = input.hasPhotos
        ? `${greeting} Über diesen Link kannst du noch die fehlenden Angaben schicken: ${input.linkUrl}`
        : `${greeting} Über diesen Link kannst du noch deine Fotos und Angaben schicken: ${input.linkUrl}`
    } else if (input.purpose === 'form_and_pay') {
      text = isDeposit
        ? `${greeting} Über diesen Link kannst du deine Angaben schicken und die Anzahlung machen: ${input.linkUrl}`
        : `${greeting} Über diesen Link kannst du deine Angaben schicken und bezahlen: ${input.linkUrl}`
    } else {
      text = isDeposit
        ? `${greeting} Über diesen Link kannst du die Anzahlung machen: ${input.linkUrl}`
        : `${greeting} Über diesen Link kannst du bezahlen: ${input.linkUrl}`
    }
  }
  const digits = (input.phone ?? '').replace(/\D/g, '').replace(/^00/, '')
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/'
  return `${base}?text=${encodeURIComponent(text)}`
}

/** Follow `checkoutUrl` only for `https://checkout.stripe.com/…` or the same origin. */
export function isSafeCheckoutUrl(url: string, currentOrigin: string): boolean {
  try {
    const base = new URL(currentOrigin)
    const parsed = new URL(url, base)
    if (parsed.protocol === 'https:' && parsed.hostname === 'checkout.stripe.com') return true
    if (parsed.origin === base.origin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) return true
    return false
  } catch {
    return false
  }
}

function quarterUp(hour: number): number {
  return Math.ceil(hour * 4 - EPS) / 4
}

/**
 * Filter Free slots days for New sale:
 * Painting is chosen first, so market pickup days are NOT limited by a pickup day (only by `today` and `lastMarketDate` if any).
 * Post shipping shows open days up to `lastPostPaintDate` (when known).
 * Closed days are skipped unless `keepDates` includes them.
 */
export function safeFreeSlotDays(
  days: readonly FreeSlotsDay[],
  opts: {
    today: string
    deliveryKind: 'market' | 'post'
    lastMarketDate?: string | null
    lastPostPaintDate?: string | null
    keepDates?: ReadonlySet<string>
  },
): FreeSlotsDay[] {
  return days.filter(day => {
    if (day.date < opts.today) return false
    if (opts.deliveryKind === 'market') {
      if (opts.lastMarketDate && day.date > opts.lastMarketDate && !opts.keepDates?.has(day.date)) return false
    } else {
      if (opts.lastPostPaintDate && day.date > opts.lastPostPaintDate && !opts.keepDates?.has(day.date)) return false
    }
    if (day.closed && !opts.keepDates?.has(day.date)) return false
    return true
  })
}

export type BusyInterval = { startHour: number; endHour: number }

/**
 * Non-overlapping free start hours on a painting day where `durationHours` fits inside `[openHour, closeHour]`
 * without overlapping `busyIntervals`, respecting `nowHour` (when `day.today`) and an optional `beforeHour`.
 * Each returned hour corresponds to one free slot tile so tapping a tile assigns that slot's own start time.
 */
export function freeHoursForDay(
  day: { today: boolean; openHour: number; closeHour: number },
  durationHours: number,
  busyIntervals: readonly BusyInterval[],
  opts?: { nowHour?: number; beforeHour?: number | null; maxSlots?: number },
): number[] {
  if (durationHours <= 0) return []
  const maxSlots = opts?.maxSlots ?? Infinity
  if (maxSlots <= 0) return []
  const minStart = day.today && opts?.nowHour != null ? Math.max(day.openHour, quarterUp(opts.nowHour)) : day.openHour
  const limit = Math.min(day.closeHour, opts?.beforeHour ?? Infinity)
  if (minStart + durationHours > limit + EPS) return []

  const sorted = [...busyIntervals]
    .filter(interval => interval.endHour > interval.startHour + EPS)
    .sort((a, b) => a.startHour - b.startHour)

  const out: number[] = []
  let cursor = minStart

  const fillGap = (gapEnd: number) => {
    const capped = Math.min(gapEnd, limit)
    while (out.length < maxSlots && cursor + durationHours <= capped + EPS) {
      out.push(Math.round(cursor * 100) / 100)
      cursor = Math.round((cursor + durationHours) * 100) / 100
    }
  }

  for (const interval of sorted) {
    if (interval.endHour <= cursor + EPS) continue
    if (interval.startHour > cursor + EPS) fillGap(interval.startHour)
    cursor = Math.max(cursor, interval.endHour)
    if (out.length >= maxSlots || cursor + durationHours > limit + EPS) break
  }
  if (out.length < maxSlots) fillGap(limit)
  return out
}

/**
 * Earliest start hour on a painting day where `durationHours` fits inside `[openHour, closeHour]`
 * without overlapping `busyIntervals`, respecting `nowHour` (when `day.today`) and an optional `beforeHour`
 * (pickup hour on the pickup day). Returns null when nothing fits.
 */
export function firstFreeHourForDay(
  day: { today: boolean; openHour: number; closeHour: number },
  durationHours: number,
  busyIntervals: readonly BusyInterval[],
  opts?: { nowHour?: number; beforeHour?: number | null },
): number | null {
  return freeHoursForDay(day, durationHours, busyIntervals, { ...opts, maxSlots: 1 })[0] ?? null
}
