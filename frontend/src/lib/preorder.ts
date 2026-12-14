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
