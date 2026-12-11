import { useState } from 'react'
import { api } from '../../api/client'
import type { LeftToPaintRow, PaymentState } from '../../domain/types'
import type { FreeSlotsDay } from '../../lib/freeSlots'
import { firstFreeHourForDay, safeFreeSlotDays } from '../../lib/sendLink'
import { formatStaffShortDate } from '../../lib/postShipping'
import { colorLabel } from '../../lib/stats'
import { formatHour, minutesToHours } from '../../lib/time'
import { StaffText } from './StaffText'
import styles from './NewSaleFreeSlots.module.css'

const PAYMENT: Record<PaymentState, string> = { paid: 'Paid', deposit: 'Deposit paid', unpaid: 'Not paid' }

export type DraftPlanItem = {
  id: string
  index: number
  color: string
  durationMinutes: number
  paintDate?: string
  paintStart?: number
  paintEnd?: number
  deliveryMode: 'market' | 'post'
  pickupDate?: string
  pickupHour?: number | null
  marketDayId?: string
}

type Props = {
  days: readonly FreeSlotsDay[]
  today: string
  nowHour: number
  currentItem: DraftPlanItem
  allDraftItems: readonly DraftPlanItem[]
  postCollectionDate?: string | null
  lastPostPaintDate?: string | null
  sameDayBlocked?: boolean
  loading?: boolean
  error?: string
  onPickSlot: (itemId: string, slot: { date: string; startHour: number; endHour: number }) => void
  onRefresh?: () => void
}

function TilePhoto({ row }: { row: LeftToPaintRow }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className={styles.photo} aria-hidden="true">
      {row.photoUrl && !failed
        ? <img src={row.photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
        : row.color
          ? <span className={styles.swatch} style={{ background: `var(--ornament-${row.color})` }} />
          : null}
    </span>
  )
}

export function NewSaleFreeSlots({
  days,
  today,
  nowHour,
  currentItem,
  allDraftItems,
  postCollectionDate,
  lastPostPaintDate,
  sameDayBlocked = false,
  loading = false,
  error = '',
  onPickSlot,
  onRefresh,
}: Props) {
  const [busyDate, setBusyDate] = useState<string | null>(null)
  const [pickError, setPickError] = useState('')

  const keepDates = new Set(
    allDraftItems
      .map(item => item.paintDate)
      .filter((date): date is string => Boolean(date)),
  )

  const visibleDays = safeFreeSlotDays(days, {
    today,
    deliveryKind: currentItem.deliveryMode,
    pickupDate: currentItem.pickupDate,
    postCollectionDate,
    lastPostPaintDate,
    sameDayBlocked,
    keepDates,
  })

  async function pickDay(day: FreeSlotsDay) {
    if (busyDate) return
    const isPickupDay = currentItem.deliveryMode === 'market' && day.date === currentItem.pickupDate
    if (isPickupDay && currentItem.pickupHour == null) return
    setPickError('')
    setBusyDate(day.date)
    try {
      const otherDraftBusy = allDraftItems
        .filter(item => item.id !== currentItem.id && item.paintDate === day.date && item.paintStart != null && item.paintEnd != null)
        .map(item => ({ startHour: item.paintStart!, endHour: item.paintEnd! }))
      const result = await api.agenda.checkCapacity({
        date: day.date,
        durationHours: minutesToHours(currentItem.durationMinutes),
        beforeHour: isPickupDay && currentItem.pickupHour != null ? currentItem.pickupHour : undefined,
        extraBusy: otherDraftBusy,
        handoffMarketDayId: currentItem.deliveryMode === 'market' ? currentItem.marketDayId : undefined,
      })
      if (!result.ok || !result.slot) {
        setPickError(result.message || `No free hour fits on ${formatStaffShortDate(day.date)}.`)
        onRefresh?.()
        return
      }
      onPickSlot(currentItem.id, result.slot)
    } catch (err) {
      setPickError(err instanceof Error && err.message ? err.message : 'Could not check painting capacity.')
    } finally {
      setBusyDate(null)
    }
  }

  if (loading && visibleDays.length === 0) {
    return <p className={styles.hint} role="status">Loading free slots…</p>
  }
  if (error && visibleDays.length === 0) {
    return <p className={styles.err} role="alert">{error}</p>
  }
  if (visibleDays.length === 0) {
    return <p className={styles.hint}>No safe painting days available.</p>
  }

  const durationHours = minutesToHours(currentItem.durationMinutes)

  return (
    <div className={styles.wrap}>
      {pickError ? <p className={styles.err} role="alert">{pickError}</p> : null}
      <ul className={styles.days} aria-label="Free slots">
        {visibleDays.map(day => {
          const isPickupDay = currentItem.deliveryMode === 'market' && day.date === currentItem.pickupDate
          const waitingForHour = isPickupDay && currentItem.pickupHour == null
          const limit = isPickupDay && currentItem.pickupHour != null ? currentItem.pickupHour : null

          const oursOnDay = allDraftItems
            .filter(item => item.paintDate === day.date && item.paintStart != null && item.paintEnd != null)
            .sort((a, b) => (a.paintStart ?? 0) - (b.paintStart ?? 0))

          const otherOursBusy = oursOnDay
            .filter(item => item.id !== currentItem.id)
            .map(item => ({ startHour: item.paintStart!, endHour: item.paintEnd! }))

          const existingBusy = day.sessions
            .filter(row => row.startHour != null && row.endHour != null)
            .map(row => ({ startHour: row.startHour!, endHour: row.endHour! }))

          const fits = firstFreeHourForDay(
            day,
            durationHours,
            [...existingBusy, ...otherOursBusy],
            { nowHour: day.today ? nowHour : undefined, beforeHour: limit },
          )

          const freeCount = Math.max(0, day.free - oursOnDay.length)
          const tapAllowed = !waitingForHour && fits !== null && busyDate === null

          const merged = [
            ...day.sessions.map(row => ({ kind: 'booked' as const, start: row.startHour ?? 0, row })),
            ...oursOnDay.map(item => ({ kind: 'ours' as const, start: item.paintStart ?? 0, item })),
          ].sort((a, b) => a.start - b.start)

          const subtitle = day.today
            ? 'Today'
            : `${day.capacity} ${day.capacity === 1 ? 'slot' : 'slots'}`

          return (
            <li key={day.date} className={styles.day} data-today={day.today ? 'true' : undefined}>
              <div className={styles.label}>
                <strong>{formatStaffShortDate(day.date)}</strong>
                <span>{subtitle}</span>
              </div>
              <div className={styles.tiles}>
                {merged.map(entry => {
                  if (entry.kind === 'booked') {
                    const row = entry.row
                    const spec = [row.size === 'medium' ? 'Medium' : row.size === 'big' ? 'Big' : null, row.color ? colorLabel(row.color) : null]
                      .filter(Boolean)
                      .join(' · ')
                    return (
                      <span key={row.itemId} className={styles.tile}>
                        <TilePhoto row={row} />
                        <span className={styles.tileText}>
                          <strong>{row.orderCode}</strong>
                          <span><StaffText>{spec || row.customerName || 'Booked'}</StaffText></span>
                        </span>
                        {row.paymentState ? (
                          <span className={styles.paid} data-paid={row.paymentState === 'paid' ? 'true' : undefined} aria-hidden="true">€</span>
                        ) : null}
                        {row.paymentState ? <span className="visually-hidden">, {PAYMENT[row.paymentState]}</span> : null}
                      </span>
                    )
                  }
                  const item = entry.item
                  const selected = item.id === currentItem.id
                  return (
                    <span key={item.id} className={styles.tile} data-ours="true" data-selected={selected ? 'true' : undefined}>
                      <span className={styles.photo} aria-hidden="true">
                        <span className={styles.swatch} style={{ background: `var(--ornament-${item.color})` }} />
                      </span>
                      <span className={styles.tileText}>
                        <strong>Custom {item.index + 1}</strong>
                        <span>{formatHour(item.paintStart!)}–{formatHour(item.paintEnd!)}</span>
                      </span>
                    </span>
                  )
                })}
                {Array.from({ length: day.held }, (_, idx) => (
                  <span key={`held-${idx}`} className={styles.held}>Web checkout</span>
                ))}
                {Array.from({ length: freeCount }, (_, idx) => (
                  <button
                    key={`free-${idx}`}
                    type="button"
                    className={styles.free}
                    disabled={!tapAllowed}
                    aria-label={`Free slot on ${formatStaffShortDate(day.date)}`}
                    onClick={() => void pickDay(day)}
                  >
                    {busyDate === day.date && idx === 0 ? 'Checking…' : 'Free'}
                  </button>
                ))}
                {merged.length === 0 && day.held === 0 && freeCount === 0 ? (
                  <span className={styles.none}>No slots</span>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
