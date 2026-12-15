import type { ShopConfig } from '../domain/types'

/**
 * Pre-orders of the web shop: the season is sold out and web orders are painted and sent by Post from a later day
 * on. `season` is the sold-out season's year, `shipsFrom` the first day a parcel leaves. Customers are told its
 * month only (owner, 2026-12-14): the shop collects orders, it promises no date.
 */
export type Preorder = { season: string; shipsFrom: string | null }

const KEY = 'awg-preorder'
const DATE = /^\d{4}-\d{2}-\d{2}$/

export function preorderOf(config: Pick<ShopConfig, 'enabled' | 'seasonEnd' | 'preorderFrom' | 'preorderShipsFrom'>): Preorder | null {
  if (!config.enabled || !config.preorderFrom) return null
  const shipsFrom = config.preorderShipsFrom && DATE.test(config.preorderShipsFrom) ? config.preorderShipsFrom : null
  return { season: config.seasonEnd.slice(0, 4), shipsFrom }
}

/**
 * The year the pre-orders are for: the year they ship, or the one after the sold-out season. Null when they still
 * ship in the sold-out season's own year: "sold out 2026, pre-order for 2026" would contradict itself.
 */
export function preorderYear(preorder: Preorder): string | null {
  const year = preorder.shipsFrom ? preorder.shipsFrom.slice(0, 4) : String(Number(preorder.season) + 1)
  return year > preorder.season ? year : null
}

/** "March 2027" / "März 2027": the month a pre-order ships, never a day. */
export function formatPreorderMonth(date: string, locale: 'de' | 'en'): string {
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-AT' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`))
}

/** What this browser saw last, so the home page shows the right words before the server answers. */
export function cachedPreorder(): Preorder | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (!value || typeof value !== 'object') return null
    const { season, shipsFrom } = value as Record<string, unknown>
    if (typeof season !== 'string' || !/^\d{4}$/.test(season)) return null
    return { season, shipsFrom: typeof shipsFrom === 'string' && DATE.test(shipsFrom) ? shipsFrom : null }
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

const SEEN = 'awg-sold-out-seen'

/** The sold-out greeting shows once per browser and season; a phone without storage sees it on each visit. */
export function soldOutSeen(season: string): boolean {
  try { return localStorage.getItem(SEEN) === season } catch { return false }
}

export function markSoldOutSeen(season: string): void {
  try { localStorage.setItem(SEEN, season) } catch { /* storage unavailable */ }
}
