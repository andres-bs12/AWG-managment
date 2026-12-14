import type { ShopConfig } from '../domain/types'

/**
 * Pre-order mode of the web shop (staff setting on the Stock screen): the season is sold out and web orders are
 * painted from a later day on and sent by Post. `season` is the sold-out season's year, `deliveryFrom` the first
 * day a parcel can arrive.
 */
export type Preorder = { season: string; deliveryFrom: string | null }

const KEY = 'awg-preorder'
const DATE = /^\d{4}-\d{2}-\d{2}$/

export function preorderOf(config: Pick<ShopConfig, 'enabled' | 'seasonEnd' | 'preorderFrom' | 'preorderDeliveryFrom'>): Preorder | null {
  if (!config.enabled || !config.preorderFrom) return null
  const deliveryFrom = config.preorderDeliveryFrom && DATE.test(config.preorderDeliveryFrom) ? config.preorderDeliveryFrom : null
  return { season: config.seasonEnd.slice(0, 4), deliveryFrom }
}

/**
 * The year the pre-orders are for: the delivery year, or the one after the sold-out season. Null when the first
 * parcels still arrive in the sold-out season's own year: "sold out 2026, pre-order for 2026" would contradict itself.
 */
export function preorderYear(preorder: Preorder): string | null {
  const year = preorder.deliveryFrom ? preorder.deliveryFrom.slice(0, 4) : String(Number(preorder.season) + 1)
  return year > preorder.season ? year : null
}

/** "26 Jan 2027" / "26. Jän. 2027". */
export function formatPreorderDate(date: string, locale: 'de' | 'en'): string {
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-AT' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`))
}

/** The mode this browser saw last, so the home page shows the right words before the server answers. */
export function cachedPreorder(): Preorder | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!value || typeof value !== 'object') return null
    const { season, deliveryFrom } = value as Record<string, unknown>
    if (typeof season !== 'string' || !/^\d{4}$/.test(season)) return null
    return { season, deliveryFrom: typeof deliveryFrom === 'string' && DATE.test(deliveryFrom) ? deliveryFrom : null }
  } catch {
    return null
  }
}

export function rememberPreorder(preorder: Preorder | null): void {
  try {
    if (preorder) localStorage.setItem(KEY, JSON.stringify(preorder))
    else localStorage.removeItem(KEY)
  } catch { /* storage unavailable: the next visit asks the server again */ }
}
