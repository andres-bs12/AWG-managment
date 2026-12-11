import { StaffText } from '../../components/staff/StaffText'
import { sizeLabel, sizeShort } from '../../lib/ornamentSize'
import { DayRow, LostSaves } from './PaintingDaysPage'
import { agendaCapacitySummary, maxPaintingsFromHours } from './PaintingDaysHelpers'
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import { useStaffRefresh } from '../../lib/useStaffRefresh'
import { useStaffClock } from '../../lib/staffClock'
import { useStaffMarket, STAFF_MARKET_KEY } from '../../lib/staffMarket'
import { agendaBounds, layoutAgendaSlots } from '../../lib/agendaLayout'
import { StaffDialog } from '../../components/staff/StaffDialog'
import { MakeRoomDialog, type MakeRoomDialogMove } from '../../components/staff/MakeRoomDialog'
import { ChangeHandoffDialog } from '../../components/staff/ChangeHandoffDialog'
import { nextFreeStart, overdueByDate, quarterUp, sessionOverdue } from '../../lib/agendaOverdue'
import { Field } from '../../components/ui/Field'
import { dayChipLabel } from '../../components/staff/DeliveryRow'
import { DayStrip } from '../../components/staff/DayStrip'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import type { AgendaDay, AgendaDelivery, AgendaSlot, Market, MarketDay, OrderItem, PaintingDay, ProductionStatus } from '../../domain/types'
import { handoffLabel } from '../../lib/handoff'
import { formatStaffShortDate } from '../../lib/postShipping'
import { bookedPaintRange, hasPaintOverlap, paintElapsedUntil } from '../../lib/slots'
import { formatDateLabel, formatHour, formatMinutes, parseHour, hourToY, weekdayShort, yToHour } from '../../lib/time'
import { isHandedOverAtSale } from '../../lib/staffDeliveries'
import { dayWorkload, defaultPickupMarket } from '../../lib/leftToPaint'
import { buildFreeSlots, readPaintingDaysFor, type FreeSlotsData } from './freeSlotsData'
import styles from './AgendaPage.module.css'

const HOLD_MS = 350
const HOLD_SLOP_PX = 8

type DragState =
  | { kind: 'new'; pointerId: number; startHour: number }
  | { kind: 'move'; pointerId: number; blockId: string; originalStart: number; duration: number; grabOffset: number }

type PendingDrag = { drag: DragState; x: number; y: number; timer?: number }
type DragPreview = { start: number; end: number; problem: string | null }

type MoveProposal = {
  slot: AgendaSlot
  /** Day the session moves to; the day on screen unless staff pick another one. */
  date: string
  startHour: number
  endHour: number
}

const STATUS_LABELS = {
  not_started: 'To paint',
  in_progress: 'Painting',
  finished: 'Ready',
  delivered: 'Delivered',
  shipped: 'Shipped',
}

const LATE_LABELS: Partial<Record<ProductionStatus, string>> = {
  not_started: 'Not painted',
  in_progress: 'Not finished',
}

function StatusTag({ status, late = false, awaitingPayment = false }: { status: ProductionStatus | 'delivered' | 'shipped'; late?: boolean; awaitingPayment?: boolean }) {
  if (awaitingPayment) {
    return <span className={styles.statusTag} data-status="awaiting">Awaiting payment</span>
  }
  const lateLabel = late ? LATE_LABELS[status as ProductionStatus] : undefined
  return <span className={styles.statusTag} data-status={status} data-late={lateLabel ? 'true' : undefined}>{lateLabel ?? STATUS_LABELS[status]}</span>
}

/**
 * Moving a session asks about its delivery. `blocked`: the new time is after the pickup or Post day,
 * so that has to change first; otherwise the delivery stays and staff may change it too.
 */
function handoffQuestion(item: OrderItem, handoff: string, blocked: boolean) {
  const day = formatStaffShortDate(handoff)
  if (item.delivery.kind === 'post') return blocked ? `Post day is ${day}, before this day. Change the Post day?` : `Post day stays ${day}. Change it too?`
  if (item.delivery.kind === 'vienna') return `Vienna delivery is ${day}. Paint it before that day.`
  const hour = item.delivery.pickupHour != null ? ` · ${formatHour(item.delivery.pickupHour)}` : ''
  return blocked ? `Pickup is ${day}${hour}, before this session ends. Change the pickup?` : `Pickup stays ${day}${hour}. Change it too?`
}

function dayMarkets(day: AgendaDay) {
  return day.markets ?? (day.market.kind === 'market' ? [day.market] : [])
}

function capturePointer(element: Element | null, pointerId: number) {
  try {
    element?.setPointerCapture(pointerId)
  } catch {
    /* pointer already released */
  }
}

function canMove(slot: AgendaSlot) {
  return Boolean(slot.item && !slot.held && slot.block.status === 'not_started' && !(slot.item.handedOver ?? slot.order?.handedOver))
}

/** A session that is being painted keeps its day and start; only its end time can still change. */
function canResize(slot: AgendaSlot) {
  return Boolean(slot.item && !slot.held && slot.block.status === 'in_progress' && !(slot.item.handedOver ?? slot.order?.handedOver))
}



function makeRoomBlockError(err: unknown): string {
  const problem = err && typeof err === 'object' ? (err as { code?: string; message?: string }) : {}
  if (problem.code === 'SESSION_NOT_MOVABLE') {
    return problem.message || 'This session cannot be moved: it is handed over the day it is painted.'
  }
  if (problem.code === 'NO_SLOT_KEEPS_PROMISE') {
    return problem.message || 'No free slot before the handoff day. Move the session by hand.'
  }
  return err instanceof Error && err.message ? err.message : 'Could not move this session.'
}

function shortWindowHour(hour: number): string {
  const whole = Math.floor(hour)
  const mins = Math.round((hour - whole) * 60)
  return mins === 0 ? String(whole) : formatHour(hour)
}

/** Concise delivery/pickup line for a calendar block, e.g. "Pickup Sat 15:30", "Post Tue 1 Dec" or "Vienna Wed 18–20". */
function compactHandoff(item: OrderItem, days: MarketDay[]): string {
  const marketDay = days.find(row => row.id === item.delivery.marketDayId)
  const handoffDate = marketDay?.date ?? item.delivery.deliveryDate ?? null
  if (item.delivery.kind === 'post') {
    return handoffDate ? `Post ${formatStaffShortDate(handoffDate)}` : 'Post · date pending'
  }
  const dayPart = handoffDate ? weekdayShort(handoffDate) : ''
  if (item.delivery.kind === 'vienna') {
    return dayPart ? `Vienna ${dayPart} 18–20` : 'Vienna · date pending'
  }
  const timePart = item.delivery.pickupHour != null
    ? formatHour(item.delivery.pickupHour)
    : marketDay
      ? `${shortWindowHour(marketDay.openHour)}–${shortWindowHour(marketDay.closeHour)}`
      : ''
  return ['Pickup', dayPart, timePart].filter(Boolean).join(' ')
}

function SlotThumbnail({ slot, slotHeight }: { slot: AgendaSlot; slotHeight: number }) {
  const [failed, setFailed] = useState(false)
  const color = slot.item?.color
  const size = Math.max(32, Math.min(76, Math.round(slotHeight - 12)))
  if (slot.photoUrl && !failed) return (
    <img className={styles.thumbnail} src={slot.photoUrl} alt="Pet photo"
      style={{ width: size, height: size }} width={size} height={size} loading="lazy" draggable={false} onError={() => setFailed(true)} />
  )
  if (color) return (
    <span className={styles.swatch} style={{ background: `var(--ornament-${color})` }} role="img" aria-label={`${color} ornament`} />
  )
  return slot.photoUrl ? <span className={styles.swatch} aria-hidden="true" /> : null
}

function PaintingMarketField({ day, markets, automaticMarket, onSaved }: {
  day: PaintingDay
  markets: Market[]
  automaticMarket?: string
  onSaved: (day: PaintingDay) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(marketId: string | null) {
    setBusy(true)
    setError('')
    try {
      onSaved(await api.paintingDays.update(day.date, undefined, { paintingMarketId: marketId }))
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save the painting location.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Field label="Gaby paints at" htmlFor="agenda-paint-market" error={error}>
      <select id="agenda-paint-market" value={day.paintingMarketId ?? ''} disabled={busy}
        onChange={event => void save(event.target.value || null)}>
        <option value="">{automaticMarket ? `Automatic · ${automaticMarket}` : 'Automatic'}</option>
        {markets.map(market => <option key={market.id} value={market.id}>{market.name}</option>)}
      </select>
    </Field>
  )
}

function rememberedMarketId(): string | null {
  try {
    return localStorage.getItem(STAFF_MARKET_KEY)
  } catch {
    return null
  }
}

function AgendaDeliveryCard({ row, markets, from }: { row: AgendaDelivery; markets: Market[]; from: string }) {
  const navigate = useNavigate()
  const [photoFailed, setPhotoFailed] = useState(false)
  const marketName = row.marketName
    || (row.marketId ? markets.find(m => m.id === row.marketId)?.name : null)
    || (row.methodLabel && row.methodLabel !== 'Market pickup' ? row.methodLabel : null)
    || (markets.length === 1 ? markets[0].name : null)
  const typeLabel = row.deliveryKind === 'vienna'
    ? 'Vienna'
    : marketName ? `Pickup at ${marketName}` : 'Market pickup'
  const timeLabel = row.timeLabel
    ?? (row.pickupHour != null ? formatHour(row.pickupHour) : row.deliveryKind === 'vienna' ? '18:00–20:00' : null)
  const status = row.handedOver ? 'delivered' : row.productionStatus
  const handoff = [typeLabel, timeLabel].filter(Boolean).join(' · ')
  const hasThumb = Boolean((row.photoUrl && !photoFailed) || row.color)

  return (
    <button
      type="button"
      className={styles.deliveryCard}
      data-thumbnail={hasThumb}
      onClick={() => navigate(`/staff/orders/${row.orderId}`, { state: { from } })}
    >
      {row.photoUrl && !photoFailed ? (
        <img className={styles.deliveryPhoto} src={row.photoUrl} alt="" width={48} height={48} onError={() => setPhotoFailed(true)} />
      ) : row.color ? (
        <span className={styles.deliveryThumb} style={{ background: `var(--ornament-${row.color})` }} role="img" aria-label={`${row.color} ornament`} />
      ) : null}
      <span className={styles.cardText}>
        <strong>{row.orderCode}</strong>
        <StatusTag status={status} />
        {row.customerName && <span className={styles.customerName}>{row.customerName}</span>}
        <span className={styles.handoff}><StaffText>{handoff}</StaffText></span>
      </span>
    </button>
  )
}

export function AgendaPage() {
  const { activeMarket } = useStaffMarket()
  const [pickupFilter, setPickupFilter] = useState<{ key: string; marketId: string }>()
  const [expandedAwayKey, setExpandedAwayKey] = useState<string | null>(null)
  const version = useStaffRefresh()
  const { hour: nowHour, date: clockDate } = useStaffClock()
  // The board is laid out in px, so the hour height follows the text size (5rem at 16px is the 80px token); at 200% text an hour doubles.
  const [{ HOUR_H, REM }] = useState(() => {
    const css = getComputedStyle(document.documentElement)
    const rem = Number.parseFloat(css.fontSize) || 16
    return { HOUR_H: Math.max(Number.parseFloat(css.getPropertyValue('--size-agenda-hour')), 5 * rem), REM: rem }
  })
  const [paintingEditor, setPaintingEditor] = useState(false)
  const [paintingRule, setPaintingRule] = useState<PaintingDay | null>(null)
  const [paintingError, setPaintingError] = useState('')
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const placeItem = params.get('place')
  const dateParam = params.get('date')
  const blockParam = params.get('block')
  const [days, setDays] = useState<AgendaDay[]>([])
  // Everything still to paint, on any day: the number on the "Left to paint" button. Null until read.
  const [leftToPaint, setLeftToPaint] = useState<number | null>(null)
  // Each day's capacity with the same list: the number on the "Free slots" button. Null until read.
  const [freeSlotsData, setFreeSlotsData] = useState<FreeSlotsData | null>(null)
  const [date, setDate] = useState('')
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null)
  const [draggingBlockId, setDraggingBlockId] = useState<string | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const suppressClick = useRef(false)
  const [preview, setPreviewState] = useState<DragPreview | null>(null)
  const previewRef = useRef<DragPreview | null>(null)
  const setPreview = (next: DragPreview | null) => {
    previewRef.current = next
    setPreviewState(next)
  }
  const [moveProposal, setMoveProposal] = useState<MoveProposal | null>(null)
  const [newProposal, setNewProposal] = useState<{ start: number; end: number } | null>(null)
  const pending = useRef<PendingDrag | null>(null)
  const [moveError, setMoveError] = useState('')
  const [moving, setMoving] = useState(false)
  // The pickup or Post day of the session being moved is changed without leaving the move.
  const [handoffEdit, setHandoffEdit] = useState(false)
  // After that change the days are read again: until they arrive the move shows the old delivery, so it waits.
  const [handoffRefreshing, setHandoffRefreshing] = useState(false)
  const [makeRoomResult, setMakeRoomResult] = useState<MakeRoomDialogMove[] | null>(null)
  const [makeRoomPlan, setMakeRoomPlan] = useState<{ slot: AgendaSlot; moved: MakeRoomDialogMove[]; error: string } | null>(null)
  // A second tap before the next render must not send a second move.
  const makeRoomLock = useRef(false)
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  const currentDay = days.find(row => row.marketDay.isToday)?.marketDay.date ?? clockDate

  useEffect(() => {
    let active = true
    api.agenda.listDays().then((list) => {
      if (!active) return
      setDays(list)
      const today = list.find((d) => d.marketDay.isToday) ?? list[0]
      setDate(current => [dateParam, current, today?.marketDay.date].find(candidate => list.some(day => day.marketDay.date === candidate)) || '')
      setLoadError('')
      setHandoffRefreshing(false)
    }).catch((err: Error) => { if (active) { setLoadError(err.message); setHandoffRefreshing(false) } })
    return () => { active = false }
  }, [version, dateParam, retry])

  useEffect(() => {
    let active = true
    // The button works without its number: a failed read never gets in the way of the Agenda.
    // Two reads: the painting days failing (an older server) never takes the number off "Left to paint".
    api.agenda.leftToPaint().then(list => {
      if (!active) return
      setLeftToPaint(list.rows.length)
      readPaintingDaysFor(list).then(next => { if (active) setFreeSlotsData(next) }).catch(() => { if (active) setFreeSlotsData(null) })
    }).catch(() => {
      if (active) { setLeftToPaint(null); setFreeSlotsData(null) }
    })
    return () => { active = false }
    // Read together with the days (also on a change of day), so the button and the day numbers never disagree.
  }, [version, dateParam, retry])

  useEffect(() => {
    if (blockParam) setSelectedBlockId(blockParam)
  }, [blockParam])

  function setAgendaDate(next: string) {
    clearPending()
    drag.current = null
    suppressClick.current = false
    setDraggingBlockId(null)
    setPreview(null)
    setDate(next)
    setPaintingEditor(false)
    setSelectedBlockId(null)
    setMoveProposal(null)
    setHandoffEdit(false)
    setHandoffRefreshing(false)
    setNewProposal(null)
    setMoveError('')
    const query = new URLSearchParams(params)
    query.set('date', next)
    query.delete('block')
    setParams(query, { replace: true })
  }

  useEffect(() => {
    if (!date) return
    let active = true
    api.paintingDays.list(date, date).then(rows => {
      if (!active) return
      const row = rows.find(entry => entry.date === date) ?? null
      setPaintingRule(row ? { ...row, maxPaintings: maxPaintingsFromHours(row.openHour, row.closeHour) } : null)
      setPaintingError('')
    }).catch(() => { if (active) { setPaintingRule(null); setPaintingError('Could not load painting capacity.') } })
    return () => { active = false }
  }, [date, version, retry])

  const day = days.find((d) => d.marketDay.date === date) ?? days[0]
  const rule = paintingRule?.date === date ? paintingRule : null
  const markets = day ? dayMarkets(day) : []
  const activeMarketId = activeMarket?.id ?? rememberedMarketId()
  const stallToday = markets.find(market => market.id === activeMarketId)
  const explicitPaintId = (rule && rule.paintingMarketId !== undefined ? rule.paintingMarketId : day?.paintingMarketId) ?? null
  const explicitPaintName = (rule && rule.paintingMarketName !== undefined ? rule.paintingMarketName : day?.paintingMarketName) ?? null
  const paintsAtMarket = day
    ? (explicitPaintId
        ? (markets.find(market => market.id === explicitPaintId) ?? (explicitPaintName ? { id: explicitPaintId, name: explicitPaintName } : null))
        : (day.market.kind === 'market' ? day.market : null))
    : null
  // A past day is nobody's stall day any more: its unpainted sessions stay visible and movable from either stall.
  const gabyAway = Boolean(markets.length > 1 && stallToday && paintsAtMarket && paintsAtMarket.id !== stallToday.id
    && day && day.marketDay.date >= currentDay)
  const awayKey = `${day?.marketDay.date ?? ''}:${stallToday?.id ?? ''}:${paintsAtMarket?.id ?? ''}`
  const awayExpanded = gabyAway && expandedAwayKey === awayKey
  const effectiveMax = rule ? maxPaintingsFromHours(rule.openHour, rule.closeHour) : null
  const paintOpen = rule?.openHour ?? day?.marketDay.openHour ?? 0
  const paintClose = rule?.closeHour ?? day?.marketDay.closeHour ?? 0
  const slots = day?.slots ?? []
  // Paint sessions lists only what is still to paint: a painted or handed-over ornament lives on in the pickups beside it.
  const boardSlots = slots.filter(slot => slot.held
    || (slot.block.status !== 'finished' && !(slot.item?.handedOver ?? slot.order?.handedOver)))
  const slotLayout = layoutAgendaSlots(boardSlots)
  const { start: boardStart, end: boardEnd } = agendaBounds(boardSlots, paintOpen, paintClose)
  const hours = useMemo(() => {
    const out: number[] = []
    for (let h = boardStart; h < boardEnd; h += 1) out.push(h)
    return out
  }, [boardStart, boardEnd])

  const elapsedUntil = paintElapsedUntil(date, currentDay, nowHour)
  const paintRanges = slots.flatMap(slot => bookedPaintRange(slot.block, slot.held ? Infinity : elapsedUntil) ?? [])
  const marketDays = useMemo(() => days.flatMap(row =>
    [row.marketDay, ...(row.marketDays ?? []).filter(day => day.id !== row.marketDay.id)]), [days])
  const allMarkets = useMemo(() => {
    const byId = new Map<string, Market>()
    for (const row of days) for (const market of [row.market, ...dayMarkets(row)]) byId.set(market.id, market)
    return [...byId.values()]
  }, [days])
  const lateByDate = useMemo(() => overdueByDate(days, currentDay, nowHour), [days, currentDay, nowHour])
  // A session started on a past day and never finished is re-planned like one that was never started.
  const movesFreely = (slot: AgendaSlot) => canMove(slot) || (canResize(slot) && date < currentDay)

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const blockScroll = (event: TouchEvent) => {
      // A quick swipe still scrolls. Only a recognised hold owns vertical movement.
      if (drag.current && event.cancelable) event.preventDefault()
    }
    grid.addEventListener('touchmove', blockScroll, { passive: false })
    return () => grid.removeEventListener('touchmove', blockScroll)
  }, [loadError, day?.marketDay.id, gabyAway, awayExpanded])

  useEffect(() => () => {
    window.clearTimeout(pending.current?.timer)
  }, [])

  function pointHour(clientY: number) {
    const top = gridRef.current?.getBoundingClientRect().top ?? 0
    return yToHour(clientY - top, HOUR_H, boardStart)
  }

  function timeProblem(start: number, end: number, movingSlot?: AgendaSlot, keepsStart = false) {
    if (!day) return 'No market day.'
    if (rule && !rule.open) return 'Painting is closed on this day.'
    if (rule && effectiveMax !== null && rule.booked + (movingSlot ? 0 : 1) > effectiveMax) return 'Daily painting limit reached.'
    if ((!keepsStart && start < paintOpen) || end > paintClose || !(end > start)) return 'Choose a time within painting hours.'
    // Only the end changes: the session already has that start, even when it is in the past.
    if (!keepsStart && ((currentDay && date < currentDay) || (day.marketDay.isToday && start < nowHour))) return 'That time has already passed.'
    if (hasPaintOverlap(paintRanges, start, end, movingSlot?.block.id)) return 'That time overlaps another session.'
    const item = movingSlot?.item
    if (!item) return null
    const { delivery } = item
    const handoffDate = marketDays.find(row => row.id === delivery.marketDayId)?.date ?? delivery.deliveryDate
    // Placed by hand, a Post ornament may be painted on the day its parcel leaves and a pickup session may end at the pickup hour.
    if (!handoffDate || date > handoffDate ||
      (delivery.kind === 'vienna' && date === handoffDate) ||
      (date === handoffDate && delivery.pickupHour != null && end > delivery.pickupHour + 0.001)) {
      return `This session must stay before ${handoffLabel(item, marketDays)}.`
    }
    return null
  }

  function clearPending() {
    window.clearTimeout(pending.current?.timer)
    pending.current = null
  }

  function updatePreview(active: DragState, hour: number, initial = false) {
    if (active.kind === 'new') {
      const target = Math.min(paintClose, Math.max(paintOpen, hour))
      const start = Math.min(active.startHour, target)
      const end = Math.min(paintClose, initial || target === active.startHour
        ? start + 1 : Math.max(start + 0.5, active.startHour, target))
      setPreview({ start, end, problem: timeProblem(start, end) })
      return
    }
    const slot = boardSlots.find(row => row.block.id === active.blockId)
    if (!slot) return
    const start = initial ? active.originalStart : Math.round((hour - active.grabOffset) * 4) / 4
    const end = start + active.duration
    setPreview({ start, end, problem: timeProblem(start, end, slot) })
  }

  function beginDrag(active: DragState, grid: HTMLDivElement, hour: number, initial = false) {
    clearPending()
    drag.current = active
    if (active.kind === 'move') {
      suppressClick.current = true
      setDraggingBlockId(active.blockId)
    }
    setNewProposal(null)
    setMoveError('')
    updatePreview(active, hour, initial)
    capturePointer(grid, active.pointerId)
  }

  // Always invoke the latest render's beginDrag from the hold timer so clock ticks or refreshes never leave stale state.
  const beginDragRef = useRef(beginDrag)
  useEffect(() => {
    beginDragRef.current = beginDrag
  })

  function proposeDefault() {
    if (gabyAway) return
    const earliest = day.marketDay.isToday ? Math.max(nowHour, paintOpen) : paintOpen
    for (let start = Math.ceil(earliest * 4) / 4; start + 1 <= paintClose; start += 0.25) {
      if (timeProblem(start, start + 1)) continue
      setMoveError('')
      setNewProposal({ start, end: start + 1 })
      return
    }
    setMoveError(timeProblem(earliest, earliest + 1) ?? 'No free hour on this day.')
  }

  function openMoveDialog(slot: AgendaSlot) {
    if (gabyAway || placeItem || !(canMove(slot) || canResize(slot))) return
    setMoveError('')
    setHandoffEdit(false)
    setHandoffRefreshing(false)
    const duration = slot.block.endHour - slot.block.startHour
    // A session left on a past day gets a new time from today on, on the quarter-hour grid.
    let target = date
    let startHour = slot.block.startHour
    if (date < currentDay && movesFreely(slot)) {
      const ahead = days.map(row => row.marketDay.date).filter(option => option >= currentDay).sort()
      target = ahead[0] ?? date
      startHour = target === currentDay ? nextFreeStart(slot.block.startHour, nowHour) : target !== date ? quarterUp(slot.block.startHour) : startHour
      // Late at night nothing is left of today: the session keeps its hour on the next day.
      if (target === currentDay && startHour + duration > 24) {
        startHour = quarterUp(slot.block.startHour)
        target = ahead[1] ?? target
      }
    }
    setMoveProposal({ slot, date: target, startHour, endHour: startHour + duration })
  }

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (gabyAway || !e.isPrimary || e.button !== 0 || drag.current || pending.current) return
    suppressClick.current = false
    if ((e.target as Element).closest('[data-slot-move]')) return
    const grid = e.currentTarget
    const slotElement = (e.target as Element).closest<HTMLElement>('[data-slot-id]')
    const slot = slotElement && boardSlots.find(row => row.block.id === slotElement.dataset.slotId)
    const hour = pointHour(e.clientY)
    let next: DragState
    if (slotElement) {
      if (placeItem || !slot || !canMove(slot)) return
      next = {
        kind: 'move', pointerId: e.pointerId, blockId: slot.block.id,
        originalStart: slot.block.startHour, duration: slot.block.endHour - slot.block.startHour,
        grabOffset: hour - slot.block.startHour,
      }
    } else {
      if (hour < paintOpen || hour >= paintClose) return
      next = { kind: 'new', pointerId: e.pointerId, startHour: hour }
    }

    if (e.pointerType === 'mouse' && next.kind === 'new') {
      e.preventDefault()
      beginDrag(next, grid, hour, true)
      return
    }
    const timer = e.pointerType === 'mouse'
      ? undefined
      : window.setTimeout(() => beginDragRef.current(next, grid, hour, true), HOLD_MS)
    pending.current = { drag: next, x: e.clientX, y: e.clientY, timer }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const hold = pending.current
    if (hold?.drag.pointerId === e.pointerId && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_SLOP_PX) {
      if (hold.timer !== undefined) clearPending()
      else beginDrag(hold.drag, e.currentTarget, pointHour(e.clientY))
      return
    }
    if (drag.current?.pointerId === e.pointerId) updatePreview(drag.current, pointHour(e.clientY))
  }

  function finishDrag(active: DragState, { start, end, problem }: DragPreview) {
    if (active.kind === 'move' && start === active.originalStart) return
    if (problem) {
      setMoveError(problem)
      return
    }
    if (active.kind === 'new') {
      setNewProposal({ start, end })
    } else {
      const slot = boardSlots.find(row => row.block.id === active.blockId)
      if (slot) setMoveProposal({ slot, date, startHour: start, endHour: end })
    }
  }

  function startSaleFromProposal() {
    if (!newProposal || !day) return
    const { start, end } = newProposal
    const problem = timeProblem(start, end)
    if (problem || !Number.isInteger(start * 4) || !Number.isInteger(end * 4)) { setMoveError(problem ?? 'Choose times in 15-minute steps.'); return }
    const q = new URLSearchParams({
      kind: 'custom',
      date: day.marketDay.date,
      start: String(newProposal.start),
      end: String(newProposal.end),
    })
    if (placeItem) q.set('placeItem', placeItem)
    navigate(`/staff/sales/new?${q.toString()}`)
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const hold = pending.current
    if (hold?.drag.pointerId === e.pointerId) {
      clearPending()
      if (placeItem && hold.drag.kind === 'new') {
        const start = hold.drag.startHour
        const end = Math.min(start + 1, paintClose)
        finishDrag(hold.drag, { start, end, problem: timeProblem(start, end) })
      }
    }
    const active = drag.current
    if (active?.pointerId !== e.pointerId) return
    const finalPreview = previewRef.current
    drag.current = null
    setDraggingBlockId(null)
    setPreview(null)
    const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect()
    if (finalPreview && e.clientX >= left && e.clientX <= right && e.clientY >= top && e.clientY <= bottom) {
      finishDrag(active, finalPreview)
    }
  }

  function onPointerCancel(e: ReactPointerEvent<HTMLDivElement>) {
    if (pending.current?.drag.pointerId === e.pointerId) clearPending()
    if (drag.current?.pointerId !== e.pointerId) return
    drag.current = null
    setDraggingBlockId(null)
    setPreview(null)
  }

  function openOrder(slot: AgendaSlot) {
    if (placeItem) return
    if (!slot.order) return
    setSelectedBlockId(slot.block.id)
    const backQuery = new URLSearchParams(params)
    backQuery.set('date', day.marketDay.date)
    backQuery.set('block', slot.block.id)
    navigate(`/staff/orders/${slot.order.id}`, { state: { from: `/staff/agenda?${backQuery}`, itemId: slot.item?.id } })
  }

  function makeRoomRows(slot: AgendaSlot, moved: MakeRoomDialogMove[]): MakeRoomDialogMove[] {
    const slotIndex = new Map(days.flatMap(d => d.slots).filter(s => s.item).map(s => [s.item!.id, s]))
    return moved.map(move => {
      const match = slotIndex.get(move.itemId) ?? (slot.item?.id === move.itemId ? slot : undefined)
      return { ...move, photoUrl: match?.photoUrl ?? null, color: match?.item?.color ?? null }
    })
  }

  // Make room never moves anything on the first tap: it shows where the session would go and waits for a confirmation.
  async function runMakeRoomForBlock(slot: AgendaSlot) {
    if (makeRoomLock.current || moving || !slot.item) return
    makeRoomLock.current = true
    setMoving(true)
    setMoveError('')
    try {
      const plan = await api.agenda.makeRoomForBlock(slot.item.id, true)
      setMoveProposal(null)
      setMakeRoomPlan({ slot, moved: makeRoomRows(slot, plan.moved), error: '' })
    } catch (err) {
      setMoveError(makeRoomBlockError(err))
    } finally {
      makeRoomLock.current = false
      setMoving(false)
    }
  }

  async function confirmMakeRoom() {
    const plan = makeRoomPlan
    if (makeRoomLock.current || moving || !plan?.slot.item) return
    makeRoomLock.current = true
    setMoving(true)
    try {
      const result = await api.agenda.makeRoomForBlock(plan.slot.item.id)
      const same = result.moved.length === plan.moved.length && result.moved.every((move, index) =>
        move.to.date === plan.moved[index].to.date && move.to.startHour === plan.moved[index].to.startHour)
      setMakeRoomPlan(null)
      // Another device changed the schedule in between: say where the session really went.
      if (!same) setMakeRoomResult(makeRoomRows(plan.slot, result.moved))
      setRetry(value => value + 1)
    } catch (err) {
      setMakeRoomPlan({ ...plan, error: makeRoomBlockError(err) })
    } finally {
      makeRoomLock.current = false
      setMoving(false)
    }
  }

  async function confirmMove() {
    if (!moveProposal) return
    const block = moveProposal.slot.block
    const otherDay = moveProposal.date !== day.marketDay.date
    const keepsStart = !otherDay && Math.abs(moveProposal.startHour - block.startHour) < 0.001
    if (keepsStart && Math.abs(moveProposal.endHour - block.endHour) < 0.001) {
      setMoveError('Choose a different time.')
      return
    }
    if (!Number.isFinite(moveProposal.startHour) || !Number.isFinite(moveProposal.endHour) || moveProposal.endHour - moveProposal.startHour < 0.25 - 0.001) {
      setMoveError('A session lasts at least 15 minutes.')
      return
    }
    // Another day's hours and sessions are not on screen: the server checks them and its answer shows here.
    // Its pickup or Post day may have just changed from this dialog: check against the item as it is now.
    const liveItem = days.flatMap(row => row.slots ?? []).find(slot => slot.block.id === block.id)?.item ?? moveProposal.slot.item
    const problem = otherDay ? null : timeProblem(moveProposal.startHour, moveProposal.endHour, { ...moveProposal.slot, item: liveItem }, keepsStart)
    if (problem || (!keepsStart && !Number.isInteger(moveProposal.startHour * 4))) {
      setMoveError(problem ?? 'Choose a start time in 15-minute steps.')
      return
    }
    setMoving(true)
    setMoveError('')
    try {
      // The end travels only when the length changed, so a plain move stays the request it always was.
      const resized = Math.abs((moveProposal.endHour - moveProposal.startHour) - (block.endHour - block.startHour)) > 0.001
      await api.agenda.moveBlock(block.id, moveProposal.date, moveProposal.startHour, resized ? moveProposal.endHour : undefined)
      const movedId = moveProposal.slot.block.id
      if (otherDay) setAgendaDate(moveProposal.date)
      setSelectedBlockId(movedId)
      setMoveProposal(null)
      setHandoffEdit(false)
      setRetry(value => value + 1)
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : 'Could not move the session')
    } finally {
      setMoving(false)
    }
  }

  if (loadError) return <section><h1>Agenda</h1><ButtonLink to="/staff/painting-days" tone="staff" variant="secondary">Painting days</ButtonLink><p role="alert">{loadError}</p><Button tone="staff" onClick={() => setRetry(value => value + 1)}>Try again</Button></section>
  if (!day) return <p role="status">{date ? 'No days scheduled.' : 'Loading agenda…'}</p>

  const height = (boardEnd - boardStart) * HOUR_H
  // The item as it is now: its pickup or Post day may have just been changed from the move dialog.
  const moveItem = moveProposal
    ? days.flatMap(row => row.slots ?? []).find(slot => slot.block.id === moveProposal.slot.block.id)?.item ?? moveProposal.slot.item
    : undefined
  const moveResizeOnly = Boolean(moveProposal && !movesFreely(moveProposal.slot))
  const moveHandoff = moveItem ? marketDays.find(row => row.id === moveItem.delivery.marketDayId)?.date ?? moveItem.delivery.deliveryDate : undefined
  // A session may move to any day from today on. A day after its pickup or Post day needs that day changed first.
  const moveDays = moveProposal ? days.map(row => row.marketDay.date)
    .filter(option => option === moveProposal.date || option >= currentDay) : []
  const moveAfterHandoff = Boolean(moveProposal && !moveResizeOnly && moveItem && moveHandoff && (
    moveItem.delivery.kind === 'vienna' ? moveProposal.date >= moveHandoff
      : moveProposal.date > moveHandoff
        || (moveProposal.date === moveHandoff && moveItem.delivery.pickupHour != null && moveProposal.endHour > moveItem.delivery.pickupHour + 0.001)))
  // Another day always asks about the delivery; a time after it cannot be saved until the delivery changes.
  const moveAsksHandoff = Boolean(moveProposal && !moveResizeOnly && moveItem && moveHandoff
    && (moveAfterHandoff || (moveProposal.date !== day.marketDay.date && moveItem.delivery.kind !== 'vienna')))
  const moveParcelOthers = moveProposal && moveItem
    ? days.flatMap(row => row.slots ?? []).filter(slot => slot.item && slot.item.orderId === moveItem.orderId && slot.item.id !== moveItem.id
      && slot.item.delivery.kind === 'post' && !(slot.item.handedOver ?? slot.order?.handedOver)).length
    : 0
  const lateDays = [...lateByDate]
  const lateTotal = lateDays.reduce((sum, [, count]) => sum + count, 0)
  const shownPreview = preview ?? (newProposal ? { ...newProposal, problem: null } : null)
  const proposalMinutes = newProposal ? Math.round((newProposal.end - newProposal.start) * 60) : 0
  const deliveries = (day.deliveries ?? []).filter(row => !isHandedOverAtSale(row))
  const pickupKey = `${day.marketDay.date}:${activeMarketId ?? ''}`
  const pickupMarket = pickupFilter?.key === pickupKey && markets.some(market => market.id === pickupFilter.marketId)
    ? pickupFilter.marketId : stallToday?.id ?? markets[0]?.id
  const marketDeliveries = deliveries.filter(row => row.deliveryKind === 'market'
    && (markets.length <= 1 || !row.marketId || row.marketId === pickupMarket))
  const postDeliveries = deliveries.filter((row) => row.deliveryKind === 'post')
  const postParcelCount = new Set(postDeliveries.map(row => row.orderId)).size
  const postStatus: ProductionStatus | 'shipped' = postDeliveries.length > 0 && postDeliveries.every(row => row.handedOver)
    ? 'shipped'
    : postDeliveries.every(row => row.productionStatus === 'finished')
      ? 'finished'
      : postDeliveries.some(row => row.productionStatus !== 'not_started')
        ? 'in_progress'
        : 'not_started'
  const viennaDeliveries = deliveries.filter((row) => row.deliveryKind === 'vienna')
  const allDeliveries = [...marketDeliveries, ...viennaDeliveries]
  const hasAnyDeliveries = allDeliveries.length > 0 || postParcelCount > 0
  const capacitySummary = rule ? agendaCapacitySummary(rule) : null
  const automaticMarket = !day.paintingMarketId && day.market.kind === 'market' ? day.market.name : undefined
  // The stall whose pickups a day lists when it is opened: the one chosen under "Pickup market" for that day
  // (the choice is kept while looking at other days), else this device's stall.
  const pickupMarketOf = (row: AgendaDay) => {
    const chosen = pickupFilter?.key === `${row.marketDay.date}:${activeMarketId ?? ''}` ? pickupFilter.marketId : undefined
    return chosen && dayMarkets(row).some(market => market.id === chosen) ? chosen : defaultPickupMarket(row, activeMarketId)
  }
  const dayOptions = days.map(row => ({
    value: row.marketDay.date,
    label: dayChipLabel(row),
    markets: dayMarkets(row).map(market => market.name).join(' · ') || undefined,
    late: lateByDate.get(row.marketDay.date),
    ...dayWorkload(row, row.marketDay.date === day.marketDay.date ? pickupMarket : pickupMarketOf(row)),
  }))

  // The same count the Free slots screen shows (its first number and its green slots).
  const freeSlots = freeSlotsData
    ? buildFreeSlots(freeSlotsData, new Set(days.map(row => row.marketDay.date)), { date: clockDate, hour: nowHour }).free
    : null

  return (
    <section style={{ '--hour-h': `${HOUR_H}px` } as CSSProperties}>
      <div className={styles.head}>
        <h1>Agenda</h1>
        <div className={styles.headActions}>
          <div className={styles.headLinks}>
            <ButtonLink to="/staff/left-to-paint" tone="staff" variant="secondary" data-left-to-paint="true">
              {leftToPaint === null ? 'Left to paint' : `Left to paint · ${leftToPaint}`}
            </ButtonLink>
            <ButtonLink to="/staff/free-slots" tone="staff" variant="secondary" data-free-slots="true">
              {freeSlots === null ? 'Free slots' : `Free slots · ${freeSlots}`}
            </ButtonLink>
          </div>
          <Button tone="staff" variant="secondary" className={styles.settings} aria-label={`Painting hours for ${formatDateLabel(day.marketDay.date)}`} onClick={() => setPaintingEditor(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9 3-1 3-3 1-2 5 2 5 3 1 1 3h6l1-3 3-1 2-5-2-5-3-1-1-3Z"/><circle cx="12" cy="12" r="3"/></svg>
          </Button>
        </div>
      </div>

      <DayStrip
        days={dayOptions}
        today={currentDay}
        value={date}
        onChange={setAgendaDate}
      />

      {lateTotal > 0 && <div className={styles.lateNotice} data-late-notice="true">
        <p role="status"><strong>{lateTotal} {lateTotal === 1 ? 'session' : 'sessions'} not painted on time.</strong> Move each one to a new time.</p>
        <div className={styles.lateDays}>
          {lateDays.map(([lateDate, count]) => (
            <button key={lateDate} type="button" className={styles.lateDay} aria-pressed={lateDate === day.marketDay.date}
              onClick={() => { if (lateDate !== day.marketDay.date) setAgendaDate(lateDate) }}>
              {`${formatStaffShortDate(lateDate)} · ${count}`}
            </button>
          ))}
        </div>
      </div>}
      {paintingError && <div role="alert"><p>{paintingError}</p><Button tone="staff" variant="secondary" onClick={() => setRetry(value => value + 1)}>Retry</Button></div>}
      <LostSaves onSaved={() => setRetry(value => value + 1)} />
      {rule && effectiveMax !== null && rule.booked > (rule.open ? effectiveMax : 0) && <p className={styles.capacityWarning} role="status">Over painting limit. Review painting hours.</p>}
      {paintingEditor && <StaffDialog title={`Painting hours · ${formatDateLabel(day.marketDay.date)}`} onClose={() => { setPaintingEditor(false); setRetry(value => value + 1) }}>
        {rule ? <div className={styles.paintSettings}>
          <DayRow key={`day-${rule.date}-${rule.paintingMarketId ?? ''}`} day={rule} showDate={false} formatCapacity={agendaCapacitySummary} onSaved={saved => { setPaintingRule(saved); setRetry(value => value + 1) }} />
          {markets.length > 0 && <PaintingMarketField key={`market-${rule.date}`} day={rule} markets={markets} automaticMarket={automaticMarket}
            onSaved={saved => { setPaintingRule(saved); setRetry(value => value + 1) }} />}
        </div> : paintingError ? <div role="alert"><p>{paintingError}</p><Button tone="staff" onClick={() => setRetry(value => value + 1)}>Retry</Button></div> : <p role="status">Loading painting hours…</p>}
      </StaffDialog>}

      {(!gabyAway || hasAnyDeliveries) && (
        <div className={styles.toolbar}>
          {!gabyAway && (
            <p className={styles.createHint}>
              {placeItem ? 'Hold and drag to choose a time.' : <StaffText>Hold a session to move · Hold free time for a new sale.</StaffText>}
            </p>
          )}
          {hasAnyDeliveries && <a href="#agenda-pickups" className={styles.jump}>
            {marketDeliveries.length
              ? `${marketDeliveries.length} ${marketDeliveries.length === 1 ? 'pickup' : 'pickups'}`
              : postParcelCount
                ? `${postParcelCount} Post ${postParcelCount === 1 ? 'parcel' : 'parcels'}`
                : `${viennaDeliveries.length} ${viennaDeliveries.length === 1 ? 'delivery' : 'deliveries'}`} ↓
          </a>}
        </div>
      )}

      {moveError && !moveProposal ? <p className={styles.moveError} role="alert">{moveError}</p> : null}
      {makeRoomPlan ? (
        <MakeRoomDialog
          moved={makeRoomPlan.moved}
          todayDate={currentDay}
          busy={moving}
          error={makeRoomPlan.error}
          onConfirm={() => void confirmMakeRoom()}
          onClose={() => setMakeRoomPlan(null)}
        />
      ) : makeRoomResult ? (
        <MakeRoomDialog
          moved={makeRoomResult}
          todayDate={currentDay}
          onClose={() => setMakeRoomResult(null)}
        />
      ) : null}

      {moveProposal && handoffEdit && moveItem ? (
        <ChangeHandoffDialog
          item={moveItem}
          days={marketDays}
          markets={allMarkets}
          today={currentDay}
          nowHour={nowHour}
          notBefore={moveProposal.date}
          notBeforeHour={moveProposal.endHour}
          parcelOthers={moveParcelOthers}
          onClose={() => setHandoffEdit(false)}
          onSaved={() => { setHandoffEdit(false); setHandoffRefreshing(true); setMoveError(''); setRetry(value => value + 1) }}
        />
      ) : moveProposal ? (
        <StaffDialog title="Confirm schedule change" busy={moving} onClose={() => { setMoveProposal(null); setMoveError('') }}>
          <div>
            <strong>Move {moveProposal.slot.order?.code || 'session'}?</strong>
            <p>
              {formatHour(moveProposal.slot.block.startHour)}–{formatHour(moveProposal.slot.block.endHour)}
              <span aria-hidden="true"> → </span>
              <strong>{formatHour(moveProposal.startHour)}–{formatHour(moveProposal.endHour)}</strong>
            </p>
            {moveItem && <small><StaffText>{handoffLabel(moveItem, marketDays)}</StaffText></small>}
          </div>
          {moveResizeOnly ? <p className={styles.sideMeta}>Painting has started: only the end time can change.</p> : null}
          {!moveResizeOnly && (moveDays.length > 1 || moveProposal.date !== day.marketDay.date) && <Field label="Day" htmlFor="move-day">
            <select id="move-day" value={moveProposal.date} onChange={event => { setMoveError(''); setMoveProposal({ ...moveProposal, date: event.target.value }) }}>
              {moveDays.map(option => <option key={option} value={option}>{formatDateLabel(option)}</option>)}
            </select>
          </Field>}
          {moveResizeOnly ? null : <Field label="New start time" htmlFor="move-start">
            <input
              id="move-start"
              type="time"
              step="900"
              value={formatHour(moveProposal.startHour)}
              onChange={event => {
                const nextStart = parseHour(event.target.value)
                // Moving the start keeps the length chosen so far.
                const duration = moveProposal.endHour - moveProposal.startHour
                setMoveError('')
                setMoveProposal({ ...moveProposal, startHour: nextStart, endHour: nextStart + duration })
              }}
            />
          </Field>}
          <Field label="End time" htmlFor="move-end">
            <input
              id="move-end"
              type="time"
              step="900"
              value={formatHour(moveProposal.endHour)}
              onChange={event => { setMoveError(''); setMoveProposal({ ...moveProposal, endHour: parseHour(event.target.value) }) }}
            />
          </Field>
          {handoffRefreshing ? <p className={styles.sideMeta} role="status">Updating the delivery…</p>
          : moveAsksHandoff && moveItem && moveHandoff ? (
            <div className={styles.moveHandoff} data-blocked={moveAfterHandoff ? 'true' : undefined}>
              <p role="status"><StaffText>{handoffQuestion(moveItem, moveHandoff, moveAfterHandoff)}</StaffText></p>
              {moveItem.delivery.kind !== 'vienna' && (
                <Button tone="staff" variant="secondary" size="lg" disabled={moving} onClick={() => { setMoveError(''); setHandoffEdit(true) }}>
                  {moveItem.delivery.kind === 'post' ? 'Change Post day' : 'Change pickup'}
                </Button>
              )}
            </div>
          ) : null}
          {moveError ? <p role="alert">{moveError}</p> : null}
          <div className={styles.moveActions}>
            <Button tone="staff" size="lg" onClick={confirmMove} disabled={moving || moveAfterHandoff || handoffRefreshing}>
              {moving ? 'Saving…' : 'Save move'}
            </Button>
            {moveProposal.slot.item && !moveResizeOnly && (
              <Button tone="staff" variant="secondary" size="lg" onClick={() => void runMakeRoomForBlock(moveProposal.slot)} disabled={moving}>
                Make room
              </Button>
            )}
          </div>
        </StaffDialog>
      ) : null}

      {[...slotLayout.values()].some(layout => layout.lanes > 1) && <p className={styles.moveError} role="status">Overlapping sessions are shown side by side. Review the schedule.</p>}
      <div className={styles.workspace}>
        <section className={styles.calendarSection} aria-labelledby="agenda-paint-heading">
          <div className={styles.sectionHead}>
            <h2 id="agenda-paint-heading">Paint sessions</h2>
            {!gabyAway && capacitySummary && <p className={styles.capacityMeta}><StaffText>{capacitySummary}</StaffText></p>}
          </div>
          {gabyAway && paintsAtMarket ? (
            <div className={styles.awayCard} data-gaby-away="true">
              <div className={styles.awayBody}>
                <p className={styles.awayTitle}>{`Gaby is painting at ${paintsAtMarket.name} this day.`}</p>
                {capacitySummary && <p className={styles.awayCount}><StaffText>{capacitySummary}</StaffText></p>}
              </div>
              <button
                type="button"
                className={styles.textBtn}
                aria-expanded={awayExpanded}
                onClick={() => setExpandedAwayKey(awayExpanded ? null : awayKey)}
              >
                {awayExpanded ? 'Hide sessions' : 'Show sessions'}
              </button>
            </div>
          ) : null}
          {(!gabyAway || awayExpanded) ? (
            <>
              <div className={styles.board}>
                <div className={styles.hours}>
                  {hours.map((h) => (
                    <div key={h} className={styles.hour}>
                      {formatHour(h)}
                    </div>
                  ))}
                </div>
                <div
                  ref={gridRef}
                  data-calendar="true"
                  data-readonly={gabyAway ? 'true' : undefined}
                  className={styles.grid}
                  style={{ height }}
                  data-dragging={preview ? 'true' : 'false'}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerCancel}
                  onLostPointerCapture={event => { if (event.target === event.currentTarget) onPointerCancel(event) }}
                  onPointerLeave={event => { if (event.pointerType === 'mouse' && pending.current?.drag.pointerId === event.pointerId) clearPending() }}
                  onContextMenu={event => event.preventDefault()}
                >
                  {!gabyAway && (
                    <button type="button" className={styles.calendarTarget} aria-label="Choose a painting time"
                      onClick={proposeDefault} />
                  )}
                  {hours.map((h) => (
                    <div key={h} className={styles.gridline} />
                  ))}
                  {day.marketDay.isToday && nowHour >= paintOpen && nowHour <= paintClose ? (
                    <div
                      className={styles.now}
                      role="img"
                      data-now={formatHour(nowHour)}
                      aria-label={`Current time ${formatHour(nowHour)} in Vienna`}
                      style={{ top: hourToY(nowHour, HOUR_H, boardStart) }}
                    />
                  ) : null}
                  {shownPreview ? (
                    <div
                      className={shownPreview.problem ? styles.previewBad : styles.preview}
                      style={{
                        top: hourToY(shownPreview.start, HOUR_H, boardStart),
                        height: Math.max(8, (shownPreview.end - shownPreview.start) * HOUR_H),
                      }}
                    >
                      {!shownPreview.problem ? <span>{formatHour(shownPreview.start)}–{formatHour(shownPreview.end)}</span> : null}
                    </div>
                  ) : null}
                  {boardSlots.map((slot) => {
                    const baseTitle = slot.held ? 'Held by web checkout' : slot.order?.code || (slot.item?.kind === 'custom' ? 'Custom ornament' : 'Paint session')
                    // Gaby picks the base from the board, so each custom session names its size.
                    const title = !slot.held && slot.item?.kind === 'custom' && slot.item.size ? `${baseTitle} · ${sizeShort(slot.item.size)}` : baseTitle
                    const range = `${formatHour(slot.block.startHour)}–${formatHour(slot.block.endHour)}`
                    const handoffShort = !slot.held && slot.item ? compactHandoff(slot.item, marketDays) : null
                    const status = slot.block.status
                    const customer = slot.held ? null : slot.customer?.name
                    const height = (slot.block.endHour - slot.block.startHour) * HOUR_H
                    const density = height >= 4.75 * REM ? 'full' : height >= 3.5 * REM ? 'compact' : 'short'
                    const slotHeight = density === 'short' ? height : height - 4
                    const late = sessionOverdue(slot, day.marketDay.date, currentDay, nowHour)
                    const movable = !gabyAway && !placeItem && canMove(slot)
                    // One visible button per session opens the dialog with day, start, end and Make room.
                    const changeable = movable || (!gabyAway && !placeItem && canResize(slot))
                    const { lane = 0, lanes = 1 } = slotLayout.get(slot.block.id) ?? {}
                    const slotLeft = `${100 * lane / lanes}%`
                    const slotRight = `${100 * (lanes - lane - 1) / lanes}%`
                    const slotTop = hourToY(slot.block.startHour, HOUR_H, boardStart)
                    const holdUntil = slot.held && slot.holdUntil
                      ? `Held until ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' }).format(new Date(slot.holdUntil))}`
                      : null
                    return (
                      <Fragment key={slot.block.id}>
                        <button
                          type="button"
                          className={styles.slot}
                          data-slot="true"
                          data-held={slot.held || undefined}
                          data-late={late ? 'true' : undefined}
                          disabled={slot.held}
                          data-slot-id={slot.block.id}
                          data-movable={movable}
                          data-make-room={changeable ? 'true' : undefined}
                          data-moving={draggingBlockId === slot.block.id ? 'true' : undefined}
                          data-density={density}
                          data-selected={selectedBlockId === slot.block.id ? 'true' : 'false'}
                          aria-pressed={selectedBlockId === slot.block.id}
                          aria-label={[baseTitle, !slot.held && slot.item?.kind === 'custom' && slot.item.size ? sizeLabel(slot.item.size) : null, customer, handoffShort, `paint ${range}`, slot.held ? holdUntil : late ? LATE_LABELS[status] ?? STATUS_LABELS[status] : STATUS_LABELS[status]].filter(Boolean).join(', ')}
                          style={{
                            left: slotLeft,
                            width: `calc(${100 / lanes}% - var(--space-2))`,
                            top: slotTop,
                            height: slotHeight,
                          }}
                          onClick={event => {
                            const wasDragged = suppressClick.current && event.detail > 0
                            suppressClick.current = false
                            if (!wasDragged) openOrder(slot)
                          }}
                        >
                          {!slot.held && density !== 'short' && <SlotThumbnail key={slot.photoUrl} slot={slot} slotHeight={slotHeight} />}
                          <span className={styles.cardText}>
                            <strong>{title}</strong>
                            {slot.held ? (
                              density !== 'short' && holdUntil && <span className={styles.handoff}>{holdUntil}</span>
                            ) : (
                              <>
                                <StatusTag status={status} late={late} awaitingPayment={Boolean(slot.order?.onlinePayment && status === 'not_started')} />
                                {density === 'full' && customer && <span className={styles.customerName}>{customer}</span>}
                                {density !== 'short' && handoffShort && <span className={styles.handoff}>{handoffShort}</span>}
                              </>
                            )}
                          </span>
                        </button>
                        {changeable && (
                          <button
                            type="button"
                            className={styles.slotMakeRoom}
                            data-slot-move="true"
                            disabled={moving}
                            aria-label={`Move ${baseTitle}`}
                            style={{ right: `calc(${slotRight} + var(--space-3))`, top: slotTop + Math.max(0, Math.round((slotHeight - 44) / 2)) }}
                            onClick={() => openMoveDialog(slot)}
                          >
                            Move
                          </button>
                        )}
                      </Fragment>
                    )
                  })}
                </div>
              </div>
            </>
          ) : null}
          {newProposal ? (
            <StaffDialog title="New paint session" onClose={() => setNewProposal(null)}>
              <div>
                <strong>{placeItem ? 'Paint this ornament' : 'New custom ornament'}</strong>
                <p>
                  {formatDateLabel(day.marketDay.date)} · {formatHour(newProposal.start)}–{formatHour(newProposal.end)}
                  <span className={styles.newDuration}> · {formatMinutes(proposalMinutes)}</span>
                </p>
              </div>
              <Field label="Paint start" htmlFor="proposal-start"><input id="proposal-start" type="time" step="900" value={formatHour(newProposal.start)} onChange={event => setNewProposal({ ...newProposal, start: parseHour(event.target.value) })} /></Field>
              <Field label="Paint end" htmlFor="proposal-end"><input id="proposal-end" type="time" step="900" value={formatHour(newProposal.end)} onChange={event => setNewProposal({ ...newProposal, end: parseHour(event.target.value) })} /></Field>
              {moveError && <p role="alert">{moveError}</p>}
              <div className={styles.moveActions}>
                <Button tone="staff" size="lg" onClick={startSaleFromProposal}>
                  {placeItem ? 'Use this time' : 'Start sale'}
                </Button>
              </div>
            </StaffDialog>
          ) : null}
        </section>

        <aside className={styles.side} id="agenda-pickups">
          <div className={styles.sideHead}>
            <h2>Pickups and deliveries</h2>
          </div>
          {markets.length > 1 && <Field label="Pickup market" htmlFor="agenda-pickup-market">
            <select id="agenda-pickup-market" value={pickupMarket} onChange={event => setPickupFilter({ key: pickupKey, marketId: event.target.value })}>
              {markets.map(market => <option key={market.id} value={market.id}>{market.name}</option>)}
            </select>
          </Field>}
          {!hasAnyDeliveries ? (
            <p className={styles.sideMeta}>No deliveries for this day.</p>
          ) : (
            <div className={styles.deliveryList}>
              {postParcelCount > 0 ? (
                <button
                  type="button"
                  className={styles.deliveryCard}
                  data-thumbnail="false"
                  onClick={() => navigate(`/staff/deliveries?${new URLSearchParams({ day: day.marketDay.date, kind: 'post' })}`)}
                >
                  <span className={styles.cardText}>
                    <strong><StaffText>{`Post · ${formatStaffShortDate(day.marketDay.date)}`}</StaffText></strong>
                    <StatusTag status={postStatus} />
                    <span className={styles.handoff}>{`${postParcelCount} ${postParcelCount === 1 ? 'parcel' : 'parcels'}`}</span>
                  </span>
                </button>
              ) : null}
              {allDeliveries.map((row) => (
                <AgendaDeliveryCard
                  key={`${row.orderId}-${row.itemId}`}
                  row={row}
                  markets={markets}
                  from={`/staff/agenda?${new URLSearchParams({ date: day.marketDay.date })}`}
                />
              ))}
            </div>
          )}
        </aside>
      </div>
    </section>
  )
}
