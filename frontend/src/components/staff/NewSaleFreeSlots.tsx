import { useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import type { LeftToPaintRow, PaymentState } from '../../domain/types'
import type { FreeSlotsDay } from '../../lib/freeSlots'
import { freeHoursForDay, safeFreeSlotDays } from '../../lib/sendLink'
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
}

type Props = {
  days: readonly FreeSlotsDay[]
  today: string
  nowHour: number
  currentItem: DraftPlanItem
  allDraftItems: readonly DraftPlanItem[]
  lastMarketDate?: string | null
  lastPostPaintDate?: string | null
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
  lastMarketDate,
  lastPostPaintDate,
  loading = false,
  error = '',
  onPickSlot,
  onRefresh,
}: Props) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [pickError, setPickError] = useState('')
  const [pickNotice, setPickNotice] = useState('')
  // An answer is only for the ornament and list it was asked from: switching to Suggested (this list unmounts) or to
  // another ornament meanwhile must not place a slot afterwards.
  const live = useRef({ mounted: true, itemId: currentItem.id })
  useEffect(() => {
    const state = live.current
    state.mounted = true
    return () => { state.mounted = false }
  }, [])
  useEffect(() => { live.current.itemId = currentItem.id }, [currentItem.id])

  const keepDates = new Set(
    allDraftItems
      .map(item => item.paintDate)
      .filter((date): date is string => Boolean(date)),
  )

  const visibleDays = safeFreeSlotDays(days, {
    today,
    deliveryKind: currentItem.deliveryMode,
    lastMarketDate,
    lastPostPaintDate,
    keepDates,
  })

  async function pickSlot(day: FreeSlotsDay, slotStart: number) {
    if (busyKey) return
    const key = `${day.date}:${slotStart}`
    const askedFor = currentItem.id
    setPickError('')
    setPickNotice('')
    setBusyKey(key)
    try {
      const otherDraftBusy = allDraftItems
        .filter(item => item.id !== currentItem.id && item.paintDate === day.date && item.paintStart != null && item.paintEnd != null)
        .map(item => ({ startHour: item.paintStart!, endHour: item.paintEnd! }))
      const result = await api.agenda.checkCapacity({
        date: day.date,
        durationHours: minutesToHours(currentItem.durationMinutes),
        afterHour: slotStart,
        extraBusy: otherDraftBusy,
      })
      if (!live.current.mounted || live.current.itemId !== askedFor) return
      if (!result.ok || !result.slot) {
        setPickError(result.message || `No free hour fits on ${formatStaffShortDate(day.date)}.`)
        onRefresh?.()
        return
      }
      // An unpaid web checkout holds an hour this list cannot see: say where the session really went.
      if (result.slot.date !== day.date || Math.abs(result.slot.startHour - slotStart) > 0.001) {
        setPickNotice(`${formatHour(slotStart)} is taken. Placed at ${formatStaffShortDate(result.slot.date)} · ${formatHour(result.slot.startHour)}.`)
        onRefresh?.()
      }
      onPickSlot(askedFor, result.slot)
    } catch (err) {
      if (live.current.mounted) setPickError(err instanceof Error && err.message ? err.message : 'Could not check painting capacity.')
    } finally {
      if (live.current.mounted) setBusyKey(null)
    }
  }

  if (loading && visibleDays.length === 0) {
    return <p className={styles.hint} role="status">Loading free slots…</p>
  }
  if (error && visibleDays.length === 0) {
    return <p className={styles.err} role="alert">{error}</p>
  }
  if (visibleDays.length === 0) {
    return <p className={styles.hint}>No painting days available.</p>
  }

  const durationHours = minutesToHours(currentItem.durationMinutes)

  return (
    <div className={styles.wrap}>
      {pickError ? <p className={styles.err} role="alert">{pickError}</p> : null}
      {pickNotice ? <p className={styles.hint} role="status"><StaffText>{pickNotice}</StaffText></p> : null}
      <ul className={styles.days} aria-label="Free slots">
        {visibleDays.map(day => {
          const oursOnDay = allDraftItems
            .filter(item => item.paintDate === day.date && item.paintStart != null && item.paintEnd != null)
            .sort((a, b) => (a.paintStart ?? 0) - (b.paintStart ?? 0))

          const allOursBusy = oursOnDay
            .map(item => ({ startHour: item.paintStart!, endHour: item.paintEnd! }))

          const existingBusy = day.sessions
            .filter(row => row.startHour != null && row.endHour != null)
            .map(row => ({ startHour: row.startHour!, endHour: row.endHour! }))

          const freeCount = Math.max(0, day.free - oursOnDay.length)
          const freeStarts = freeHoursForDay(
            day,
            durationHours,
            [...existingBusy, ...allOursBusy],
            { nowHour: day.today ? nowHour : undefined, maxSlots: freeCount },
          )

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
                {freeStarts.map(startHour => {
                  const key = `${day.date}:${startHour}`
                  const label = formatHour(startHour)
                  return (
                    <button
                      key={`free-${startHour}`}
                      type="button"
                      className={styles.free}
                      disabled={busyKey !== null}
                      aria-label={`Free slot on ${formatStaffShortDate(day.date)} · ${label}`}
                      onClick={() => void pickSlot(day, startHour)}
                    >
                      {busyKey === key ? 'Checking…' : `Free · ${label}`}
                    </button>
                  )
                })}
                {merged.length === 0 && day.held === 0 && freeStarts.length === 0 ? (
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
