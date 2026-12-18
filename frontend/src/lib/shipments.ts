import type { ShipmentRow } from '../domain/types'

export type ShipmentTone = 'attention' | 'delivered' | 'moving' | 'unknown'

/** Red when someone has to act, green once delivered, neutral while it travels or before post.at knows it. */
export function shipmentTone(row: ShipmentRow): ShipmentTone {
  if (row.deliveredAt) return 'delivered'
  if (row.attention) return 'attention'
  return row.statusKey ? 'moving' : 'unknown'
}

const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' })

/** When and where post.at last saw the parcel: "18 Dec, 08:53 · PLZ 1210". */
export function statusMoment(row: Pick<ShipmentRow, 'deliveredAt' | 'statusAt' | 'statusPlace'>): string | null {
  const at = row.deliveredAt ?? row.statusAt
  const parts = [at ? TIME.format(new Date(at)) : null, row.statusPlace].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** "Checked 13:00" (today) or "Checked 17 Dec, 18:00". */
export function checkedLabel(checkedAt: string | null, today: string): string | null {
  if (!checkedAt) return null
  const date = new Date(checkedAt)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(date)
  return `Checked ${day === today ? CLOCK.format(date) : TIME.format(date)}`
}
