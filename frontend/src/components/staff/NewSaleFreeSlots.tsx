import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { api } from '../../api/client'
import type { LeftToPaintRow, MarketDay, PaymentState } from '../../domain/types'
import { canMoveToAnotherDay, keepsHandoff, moreSlotsHours, type FreeSlotsDay } from '../../lib/freeSlots'
import { ornamentText } from '../../lib/leftToPaint'
import { applyMove, boardTiles, handoffLine, moveCheck, sameDayPickup, shownDays, type MoveCheck, type Span } from '../../lib/saleBoard'
import { safeFreeSlotDays } from '../../lib/sendLink'
import { formatStaffShortDate } from '../../lib/postShipping'
import { formatHour, minutesToHours } from '../../lib/time'
import { Button } from '../ui/Button'
import { StaffDialog } from './StaffDialog'
import { StaffText } from './StaffText'
import styles from './NewSaleFreeSlots.module.css'

const PAYMENT: Record<PaymentState, string> = { paid: 'Paid', deposit: 'Deposit paid', unpaid: 'Not paid' }
const STATUS: Record<string, string> = { not_started: 'Not started', in_progress: 'Being painted', finished: 'Painted' }
/** Days on screen at first, and how many each "Show more" brings. */
const DAYS_STEP = 3
/** The pointer has to rest this long on an ornament before its details show: passing over opens nothing. */
const HOVER_DELAY_MS = 600
/** Dragging, as in the Agenda: the mouse drags at once; a finger holds first, so a swipe still scrolls. */
const HOLD_MS = 350
const HOLD_SLOP_PX = 8
/**
 * Near the top or bottom edge a drag scrolls the page, to reach a day that is not on screen. Only once the pointer
 * has travelled towards that edge: an ornament picked up near it must not run away on its own.
 */
const EDGE_PX = 56
const EDGE_STEP_PX = 10
const EDGE_TRAVEL_PX = 24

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
  /** The market days, to know when a pickup's stall closes. */
  marketDays?: readonly Pick<MarketDay, 'id' | 'closeHour'>[]
  loading?: boolean
  error?: string
  onPickSlot: (itemId: string, slot: { date: string; startHour: number; endHour: number }) => void
  onRefresh?: () => void
}

type Ask = { check: MoveCheck; row: LeftToPaintRow; date: string; fromDrag: boolean }
/** What is being dragged: a booked ornament, or one of this sale. */
type Subject = { kind: 'booked'; row: LeftToPaintRow } | { kind: 'ours'; item: DraftPlanItem }
type Pending = { pointerId: number; x: number; y: number; subject: Subject; element: HTMLElement; timer?: number }
type Undo = { row: LeftToPaintRow; from: Span; pickupHour: number | null }
/** The hours a day had before a slot was added to it here. */
type HoursBefore = { openHour: number; closeHour: number; closed: boolean; capacity: number }

/** What scrolls the list: the staff page scrolls inside itself, not the window. */
function scrollParent(element: HTMLElement | null): HTMLElement {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return document.documentElement
}

function capturePointer(element: Element, pointerId: number) {
  try { element.setPointerCapture(pointerId) } catch { /* pointer already released */ }
}

function Photo({ row, large = false }: { row: Pick<LeftToPaintRow, 'photoUrl' | 'color'>; large?: boolean }) {
  const [failed, setFailed] = useState(false)
  return (
    <span className={large ? styles.photoLarge : styles.photo} aria-hidden="true">
      {row.photoUrl && !failed
        ? <img src={row.photoUrl} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
        : <span className={styles.noPhoto} />}
      {row.color ? <span className={styles.colour} style={{ background: `var(--ornament-${row.color})` }} /> : null}
    </span>
  )
}

function message(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

/**
 * The slots of New sale, by count: every painting day shows its ornaments by photo and one "Free" tile per slot
 * left. A tap on a free slot gives it to the ornament being placed, and the tile stays where it was tapped. A tap
 * on a booked ornament shows what it is and how it leaves, and from there it can move to another free slot.
 */
export function NewSaleFreeSlots({
  days,
  today,
  nowHour,
  currentItem,
  allDraftItems,
  lastMarketDate,
  lastPostPaintDate,
  marketDays,
  loading = false,
  error = '',
  onPickSlot,
  onRefresh,
}: Props) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [pickError, setPickError] = useState('')
  // Where each ornament of this sale was tapped: its tile keeps that place.
  const [placed, setPlaced] = useState<ReadonlyMap<string, { date: string; index: number }>>(new Map())
  const [shown, setShown] = useState(DAYS_STEP)
  const [cardId, setCardId] = useState<string | null>(null)
  const [hover, setHover] = useState<{ row: LeftToPaintRow; left: number; top: number } | null>(null)
  const [movingId, setMovingId] = useState<string | null>(null)
  // A dragged ornament shows no "Move this ornament" bar: nothing may shift under the pointer.
  const [movingByDrag, setMovingByDrag] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [saving, setSaving] = useState(false)
  const [askError, setAskError] = useState('')
  const [moved, setMoved] = useState<{ text: string; undo: Undo | null } | null>(null)
  // Slots added here can be taken back one by one while they are free: the hours the day had before each one.
  const [added, setAdded] = useState<ReadonlyMap<string, readonly HoursBefore[]>>(new Map())
  const [drag, setDrag] = useState<{ subject: Subject; x: number; y: number; over: string | null } | null>(null)
  // A slot was added or taken back: nothing else starts until the list shows it, or the next tap would act on old numbers.
  const [awaitingList, setAwaitingList] = useState(false)
  const sawLoading = useRef(false)
  const pending = useRef<Pending | null>(null)
  const dragging = useRef<{ pointerId: number; subject: Subject; x: number; y: number; frame: number } | null>(null)
  // The click that ends a drag must not open the ornament's card.
  const dragClick = useRef(false)
  // One request at a time, also for two taps that land before the screen has locked.
  const inFlight = useRef(false)
  // The pointer is followed on the window: a finger that leaves the tile, or a tile that is redrawn, still ends its drag.
  const pointer = useRef({ moved: (_event: PointerEvent) => {}, ended: (_event: PointerEvent, _drop: boolean) => {}, abort: () => {} })
  const wrapRef = useRef<HTMLDivElement>(null)
  const hoverTimer = useRef<number | undefined>(undefined)
  const canHover = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(hover: hover)').matches, [])
  // An answer is only for the ornament and list it was asked from: switching to Suggested (this list unmounts) or to
  // another ornament meanwhile must not place a slot afterwards.
  const live = useRef({ mounted: true, itemId: currentItem.id })
  useEffect(() => {
    const state = live.current
    state.mounted = true
    const moved = (event: PointerEvent) => pointer.current.moved(event)
    const up = (event: PointerEvent) => pointer.current.ended(event, true)
    const cancel = (event: PointerEvent) => pointer.current.ended(event, false)
    const abort = () => pointer.current.abort()
    window.addEventListener('pointermove', moved)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', abort)
    return () => {
      state.mounted = false
      window.removeEventListener('pointermove', moved)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', abort)
      window.clearTimeout(hoverTimer.current)
      window.clearTimeout(pending.current?.timer)
      if (dragging.current) window.cancelAnimationFrame(dragging.current.frame)
    }
  }, [])
  useEffect(() => { live.current.itemId = currentItem.id }, [currentItem.id])

  const rows = days.flatMap(day => day.sessions)
  const cardRow = cardId ? rows.find(row => row.itemId === cardId) ?? null : null
  const moving = movingId ? rows.find(row => row.itemId === movingId) ?? null : null
  // Painted, handed over or cancelled meanwhile: nothing is left open about an ornament that is gone from the list.
  if (cardId && !loading && days.length && !cardRow) setCardId(null)
  // ...and nothing waits for a slot once it can no longer move (its painting started meanwhile).
  if (movingId && !loading && days.length && (!moving || !canMoveToAnotherDay(moving, today))) setMovingId(null)
  // A question is about the ornament as it was when asked: moved, re-timed or started meanwhile, it is asked again.
  const askRow = ask ? rows.find(row => row.itemId === ask.row.itemId) ?? null : null
  if (ask && !saving && !loading && days.length && (!askRow || askRow.paintDate !== ask.row.paintDate
    || askRow.startHour !== ask.row.startHour || askRow.endHour !== ask.row.endHour || askRow.pickupHour !== ask.row.pickupHour
    || askRow.handoffDate !== ask.row.handoffDate || askRow.productionStatus !== ask.row.productionStatus
    || askRow.deliveryKind !== ask.row.deliveryKind || (askRow.handoffMarketDayId ?? null) !== (ask.row.handoffMarketDayId ?? null)
    || !canMoveToAnotherDay(askRow, today))) {
    if (ask.fromDrag) setMovingId(null)
    setAsk(null)
    setPickError('This ornament changed. Try again.')
  }

  const keepDates = new Set(allDraftItems.map(item => item.paintDate).filter((date): date is string => Boolean(date)))
  if (moving?.paintDate) keepDates.add(moving.paintDate)
  const safeDays = safeFreeSlotDays(days, { today, deliveryKind: currentItem.deliveryMode, lastMarketDate, lastPostPaintDate, keepDates })
  const { days: visibleDays, more } = shownDays(safeDays, shown, keepDates, DAYS_STEP)
  const locked = busyKey !== null || saving || awaitingList
  useEffect(() => {
    if (!awaitingList) { sawLoading.current = false; return }
    if (loading) { sawLoading.current = true; return }
    if (sawLoading.current) { setAwaitingList(false); return }
    // The list never reloaded (the refresh failed to start): do not stay locked.
    const timer = window.setTimeout(() => setAwaitingList(false), 4000)
    return () => window.clearTimeout(timer)
  }, [awaitingList, loading])
  const hasList = safeDays.length > 0
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    // A quick swipe still scrolls. Only a recognised hold owns the movement.
    const blockScroll = (event: TouchEvent) => { if (dragging.current && event.cancelable) event.preventDefault() }
    wrap.addEventListener('touchmove', blockScroll, { passive: false })
    return () => wrap.removeEventListener('touchmove', blockScroll)
  }, [hasList])

  function draftBusy(date: string, exceptId?: string) {
    return allDraftItems
      .filter(item => item.id !== exceptId && item.paintDate === date && item.paintStart != null && item.paintEnd != null)
      .map(item => ({ startHour: item.paintStart!, endHour: item.paintEnd! }))
  }

  /** Gives the slot to the ornament being placed, or to the one of this sale that was dragged there. */
  async function pickSlot(day: FreeSlotsDay, index: number, dragged?: DraftPlanItem) {
    if (locked || inFlight.current) return
    inFlight.current = true
    const key = `${day.date}:${index}`
    const item = dragged ?? currentItem
    const askedFor = item.id
    setPickError('')
    setMoved(null)
    setBusyKey(key)
    try {
      // The server gives the hour: the next time free on that day, which by count exists while a slot is free.
      const result = await api.agenda.checkCapacity({
        date: day.date,
        durationHours: minutesToHours(item.durationMinutes),
        extraBusy: draftBusy(day.date, askedFor),
      })
      if (!live.current.mounted || (!dragged && live.current.itemId !== askedFor)) return
      if (!result.ok || !result.slot) {
        setPickError(result.message || `No free slot on ${formatStaffShortDate(day.date)}.`)
        onRefresh?.()
        return
      }
      setPlaced(prev => new Map(prev).set(askedFor, { date: day.date, index }))
      onPickSlot(askedFor, result.slot)
    } catch (err) {
      if (live.current.mounted) setPickError(message(err, 'Could not check painting capacity.'))
    } finally {
      inFlight.current = false
      if (live.current.mounted) setBusyKey(null)
    }
  }

  async function addSlot(day: FreeSlotsDay) {
    const hours = moreSlotsHours(day, nowHour)
    if (!hours || locked || inFlight.current) return
    inFlight.current = true
    setPickError('')
    setBusyKey(`add:${day.date}`)
    try {
      await api.paintingDays.update(day.date, true, { openHour: hours.openHour, closeHour: hours.closeHour })
      if (!live.current.mounted) return
      setAdded(prev => new Map(prev).set(day.date, [...(prev.get(day.date) ?? []),
        { openHour: day.openHour, closeHour: day.closeHour, closed: day.closed, capacity: day.closed ? 0 : day.capacity }]))
      if (onRefresh) { setAwaitingList(true); onRefresh() }
    } catch (err) {
      if (live.current.mounted) setPickError(message(err, 'Could not add a slot.'))
    } finally {
      inFlight.current = false
      if (live.current.mounted) setBusyKey(null)
    }
  }

  async function removeAdded(day: FreeSlotsDay) {
    // The last slot added goes first: one tap takes back one slot.
    const before = added.get(day.date)?.at(-1)
    if (!before || locked || inFlight.current) return
    inFlight.current = true
    setPickError('')
    setBusyKey(`add:${day.date}`)
    try {
      await (before.closed
        ? api.paintingDays.update(day.date, false)
        : api.paintingDays.update(day.date, true, { openHour: before.openHour, closeHour: before.closeHour }))
      if (!live.current.mounted) return
      setAdded(prev => {
        const next = new Map(prev)
        const rest = (next.get(day.date) ?? []).slice(0, -1)
        if (rest.length) next.set(day.date, rest)
        else next.delete(day.date)
        return next
      })
      if (onRefresh) { setAwaitingList(true); onRefresh() }
    } catch (err) {
      if (live.current.mounted) setPickError(message(err, 'Could not remove the slot.'))
    } finally {
      inFlight.current = false
      if (live.current.mounted) setBusyKey(null)
    }
  }

  /** Asks the server where the ornament being moved would go on that day, and says what the move means. */
  async function askMove(row: LeftToPaintRow, day: FreeSlotsDay, fromDrag = false) {
    if (locked || inFlight.current) { if (fromDrag) setMovingId(null); return }
    setAskError('')
    setMoved(null)
    if (!keepsHandoff(row, day.date)) {
      setAsk({ row, date: day.date, fromDrag, check: moveCheck(row, day.date, today, { fit: null }) })
      return
    }
    inFlight.current = true
    setBusyKey(`move:${day.date}`)
    try {
      const sameDay = sameDayPickup(row, day.date)
      // With the pickup's stall the answer also says when Gaby does not paint there that day, as the move would.
      const request = {
        date: day.date,
        durationHours: (row.endHour ?? 0) - (row.startHour ?? 0),
        extraBusy: draftBusy(day.date),
        ...(row.handoffMarketDayId ? { handoffMarketDayId: row.handoffMarketDayId } : {}),
      }
      const fit = await api.agenda.checkCapacity({ ...request, ...(sameDay ? { beforeHour: row.pickupHour! } : {}) })
      // Picked up that same day and not ready by its hour: where would it go without the hour?
      const late = !fit.ok && sameDay ? await api.agenda.checkCapacity(request) : null
      if (!live.current.mounted) return
      const stall = row.handoffMarketDayId ? marketDays?.find(md => md.id === row.handoffMarketDayId) ?? null : null
      setAsk({ row, date: day.date, fromDrag, check: moveCheck(row, day.date, today, {
        fit: fit.ok && fit.slot ? fit.slot : null,
        late: late?.ok && late.slot ? late.slot : null,
        problem: (late && !late.ok ? late.message : fit.message) || undefined,
      }, stall) })
    } catch (err) {
      if (live.current.mounted) { setPickError(message(err, 'Could not check the day.')); if (fromDrag) setMovingId(null) }
    } finally {
      inFlight.current = false
      if (live.current.mounted) setBusyKey(null)
    }
  }

  async function confirmMove() {
    if (!ask || ask.check.kind === 'not_possible' || saving || inFlight.current) return
    inFlight.current = true
    const { row, check } = ask
    const from: Span | null = row.paintDate && row.startHour != null && row.endHour != null
      ? { date: row.paintDate, startHour: row.startHour, endHour: row.endHour } : null
    setSaving(true)
    setAskError('')
    try {
      const outcome = await applyMove(check, row.pickupHour ?? null, {
        setPickupHour: hour => api.orders.changeItemHandoff(row.orderId, row.itemId, { marketDayId: row.handoffMarketDayId!, pickupHour: hour }),
        move: slot => api.agenda.moveBlock(row.itemId, slot.date, slot.startHour, slot.endHour),
        reason: err => message(err, 'Could not move the session.'),
      })
      if (!live.current.mounted) return
      if (outcome.kind === 'refused') {
        setAskError(outcome.reason)
        // The slot may be gone or the ornament changed: the list is read again, and a changed ornament closes this.
        onRefresh?.()
        return
      }
      setAsk(null)
      setMovingId(null)
      if (outcome.kind === 'half_done') {
        // Half done must be said: the order now holds the later hour.
        setPickError(`Pickup is now ${formatHour(outcome.pickupHour)}, but the session did not move: ${outcome.reason}`)
      } else {
        setMoved({
          text: `Moved to ${formatStaffShortDate(check.slot.date)}${check.kind === 'late' ? ` · pickup ${formatHour(check.pickupHour)}` : ''}.`,
          undo: from ? { row, from, pickupHour: check.kind === 'late' ? row.pickupHour : null } : null,
        })
      }
      onRefresh?.()
    } finally {
      inFlight.current = false
      if (live.current.mounted) setSaving(false)
    }
  }

  async function undoMove() {
    const undo = moved?.undo
    if (!undo || locked || inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setPickError('')
    const back = `Back on ${formatStaffShortDate(undo.from.date)}`
    let sessionBack = false
    try {
      await api.agenda.moveBlock(undo.row.itemId, undo.from.date, undo.from.startHour, undo.from.endHour)
      sessionBack = true
      if (undo.pickupHour != null && undo.row.handoffMarketDayId) {
        await api.orders.changeItemHandoff(undo.row.orderId, undo.row.itemId, { marketDayId: undo.row.handoffMarketDayId, pickupHour: undo.pickupHour })
      }
      if (!live.current.mounted) return
      setMoved({ text: `${back}.`, undo: null })
    } catch (err) {
      if (live.current.mounted) {
        setMoved(null)
        // Which half happened must be said: the session, the pickup hour, or neither.
        setPickError(sessionBack
          ? `${back}, but the pickup hour did not go back: ${message(err, 'set it in the order.')}`
          : `Could not put it back: ${message(err, 'try again.')}`)
      }
    } finally {
      inFlight.current = false
      if (live.current.mounted) setSaving(false)
      onRefresh?.()
    }
  }

  /** A dropped ornament that is not moved after all is no longer "moving"; one chosen by a tap can try another slot. */
  function closeAsk() {
    if (ask?.fromDrag) setMovingId(null)
    setAsk(null)
  }

  function dropKeyAt(x: number, y: number): string | null {
    return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]')?.dataset.drop ?? null
  }

  function beginDrag(from: Pending) {
    window.clearTimeout(from.timer)
    pending.current = null
    capturePointer(from.element, from.pointerId)
    hideHover()
    dragClick.current = true
    setCardId(null)
    // Nothing above the list changes while the finger is down: a banner that went away would shift every slot.
    if (from.subject.kind === 'booked') { setMovingId(from.subject.row.itemId); setMovingByDrag(true) }
    const state = { pointerId: from.pointerId, subject: from.subject, x: from.x, y: from.y, frame: 0 }
    const scroller = scrollParent(wrapRef.current)
    const edge = () => {
      if (dragging.current !== state) return
      const box = scroller === document.documentElement ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect()
      const step = state.y < box.top + EDGE_PX && state.y < from.y - EDGE_TRAVEL_PX ? -EDGE_STEP_PX
        : state.y > box.bottom - EDGE_PX && state.y > from.y + EDGE_TRAVEL_PX ? EDGE_STEP_PX : 0
      if (step) {
        const before = scroller.scrollTop
        scroller.scrollTop = before + step
        if (scroller.scrollTop !== before) setDrag(current => current && { ...current, over: dropKeyAt(state.x, state.y) })
      }
      state.frame = window.requestAnimationFrame(edge)
    }
    dragging.current = state
    state.frame = window.requestAnimationFrame(edge)
    setDrag({ subject: from.subject, x: from.x, y: from.y, over: null })
  }

  function endDrag(drop: boolean) {
    const state = dragging.current
    if (!state) return
    window.cancelAnimationFrame(state.frame)
    dragging.current = null
    setDrag(null)
    window.setTimeout(() => { dragClick.current = false }, 0)
    const [date, index] = (drop ? dropKeyAt(state.x, state.y) ?? '' : '').split(':')
    const day = date ? days.find(row => row.date === date) : undefined
    if (state.subject.kind === 'booked') {
      if (day && !locked) void askMove(state.subject.row, day, true)
      else setMovingId(null)
    } else if (day) {
      void pickSlot(day, Number(index), state.subject.item)
    }
  }

  function clearHold() {
    window.clearTimeout(pending.current?.timer)
    pending.current = null
  }

  function pointerMoved(event: PointerEvent) {
    const state = dragging.current
    if (state?.pointerId === event.pointerId) {
      state.x = event.clientX
      state.y = event.clientY
      setDrag({ subject: state.subject, x: state.x, y: state.y, over: dropKeyAt(state.x, state.y) })
      return
    }
    const hold = pending.current
    if (hold?.pointerId !== event.pointerId || Math.hypot(event.clientX - hold.x, event.clientY - hold.y) <= HOLD_SLOP_PX) return
    // The mouse drags at once; a finger that moves before the hold is scrolling.
    if (event.pointerType === 'mouse') beginDrag({ ...hold, x: event.clientX, y: event.clientY })
    else clearHold()
  }

  function pointerEnded(event: PointerEvent, drop: boolean) {
    if (dragging.current?.pointerId === event.pointerId) endDrag(drop)
    else if (pending.current?.pointerId === event.pointerId) clearHold()
  }

  /**
   * What starts a drag on a tile. The rest of the gesture is followed on the window. Not while an ornament chosen
   * by a tap waits for its slot: its bar would have to go away, and the list would jump under the finger.
   */
  function dragHandlers(subject: Subject) {
    return {
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
        if (locked || movingId || event.button !== 0 || dragging.current) return
        clearHold()
        const next: Pending = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, subject, element: event.currentTarget }
        if (event.pointerType !== 'mouse') next.timer = window.setTimeout(() => { if (pending.current === next) beginDrag(next) }, HOLD_MS)
        pending.current = next
      },
      // A long press is a drag here, not the browser's menu.
      onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
    }
  }

  function showHover(row: LeftToPaintRow, target: HTMLElement) {
    const wrap = wrapRef.current
    if (!canHover || !wrap || dragging.current) return
    window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => {
      if (!target.isConnected) return
      const box = wrap.getBoundingClientRect()
      const tile = target.getBoundingClientRect()
      setHover({ row, left: Math.max(0, Math.min(tile.left - box.left, box.width - 280)), top: tile.bottom - box.top + 6 })
    }, HOVER_DELAY_MS)
  }
  function hideHover() {
    window.clearTimeout(hoverTimer.current)
    setHover(null)
  }

  useEffect(() => {
    pointer.current = { moved: pointerMoved, ended: pointerEnded, abort: () => { clearHold(); endDrag(false) } }
    // The ornament under the finger was painted, handed over or cancelled meanwhile: the drag ends with it.
    const state = dragging.current
    if (state && state.subject.kind === 'booked' && !loading && days.length) {
      const id = state.subject.row.itemId
      if (!rows.some(row => row.itemId === id)) endDrag(false)
    }
  })

  if (loading && safeDays.length === 0) {
    return <p className={styles.hint} role="status">Loading free slots…</p>
  }
  if (error && safeDays.length === 0) {
    return <p className={styles.err} role="alert">{error}</p>
  }
  if (safeDays.length === 0) {
    return <p className={styles.hint}>No painting days available.</p>
  }

  const facts = (row: LeftToPaintRow) => [
    ornamentText(row),
    `${row.orderCode} · ${row.customerName || 'Customer pending'}`,
    [row.paymentState ? PAYMENT[row.paymentState] : '', STATUS[row.productionStatus] ?? ''].filter(Boolean).join(' · '),
  ]

  return (
    <div className={styles.wrap} ref={wrapRef} data-dragging={drag ? 'true' : undefined}>
      {/* Both lines are spoken when they change, so their text sits in a region that is always there; the buttons stay outside it. */}
      <div className={moving && !movingByDrag ? styles.moveHead : styles.srOnly}>
        {moving && !movingByDrag ? <Photo key={moving.photoUrl ?? 'none'} row={moving} large /> : null}
        <p role="status">
          {moving && !movingByDrag ? (
            <>
              <strong>Move this ornament</strong>
              <span><StaffText>{`${handoffLine(moving, today)} · tap its new slot`}</StaffText></span>
            </>
          ) : null}
        </p>
        {moving && !movingByDrag ? (
          <Button tone="staff" variant="secondary" disabled={locked} onClick={() => { setMovingId(null); setAsk(null) }}>Cancel move</Button>
        ) : null}
      </div>
      {pickError ? <p className={styles.err} role="alert"><StaffText>{pickError}</StaffText></p> : null}
      <p className={moved ? styles.moved : styles.srOnly}>
        <span role="status">{moved ? <StaffText>{moved.text}</StaffText> : null}</span>
        {moved?.undo ? <button type="button" className={styles.textBtn} disabled={locked} onClick={() => void undoMove()}>Undo</button> : null}
      </p>
      <ul className={styles.days} aria-label="Free slots">
        {visibleDays.map(day => {
          const placedHere = new Map([...placed].filter(([, place]) => place.date === day.date).map(([id, place]) => [id, place.index]))
          const board = boardTiles(day, allDraftItems, placedHere)
          const label = formatStaffShortDate(day.date)
          // While an ornament moves these stay in place, switched off: nothing may jump under the finger.
          const canAdd = moreSlotsHours(day, nowHour) !== null
          // Taken back only while the hours from before still hold everything placed on the day.
          const before = added.get(day.date)?.at(-1)
          const canRemove = Boolean(before) && board.free > 0 && before!.capacity >= board.tiles.length - board.free
          return (
            <li key={day.date} className={styles.day} data-today={day.today ? 'true' : undefined} data-full={board.full ? 'true' : undefined}>
              <div className={styles.label}>
                <strong>{label}</strong>
                {day.today ? <span>Today</span> : null}
                {board.full ? <span className={styles.full}>Full</span> : null}
              </div>
              <div className={styles.tiles}>
                {board.tiles.map((tile, position) => {
                  if (tile.kind === 'booked') {
                    const row = tile.row
                    const isMoving = row.itemId === movingId
                    const line = handoffLine(row, today)
                    const movable = canMoveToAnotherDay(row, today)
                    return (
                      <button
                        key={row.itemId}
                        type="button"
                        className={styles.tile}
                        data-moving={isMoving ? 'true' : undefined}
                        data-waiting={row.waitingForCustomer ? 'true' : undefined}
                        disabled={locked}
                        data-draggable={movable ? 'true' : undefined}
                        aria-label={`${line}, ${row.orderCode}${row.photoUrl ? '' : ', no photo yet'}${isMoving ? ', moving: tap to cancel' : ''}`}
                        {...(movable ? dragHandlers({ kind: 'booked', row }) : {})}
                        onClick={() => {
                          hideHover()
                          if (dragClick.current) return
                          if (isMoving) { setMovingId(null); setAsk(null) } else setCardId(row.itemId)
                        }}
                        onMouseEnter={event => showHover(row, event.currentTarget)}
                        onMouseLeave={hideHover}
                      >
                        <Photo key={row.photoUrl ?? 'none'} row={row} />
                        <span className={styles.tileText}>
                          <strong><StaffText>{isMoving ? 'Moving…' : line}</StaffText></strong>
                          <span>{row.orderCode}</span>
                        </span>
                      </button>
                    )
                  }
                  if (tile.kind === 'held') {
                    return <span key={`held-${position}`} className={styles.held}><span className={styles.wide}>Web checkout</span><span className={styles.narrow}>Web</span></span>
                  }
                  if (tile.kind === 'ours') {
                    const item = tile.item
                    return (
                      <span key={item.id} className={styles.tile} data-ours="true" data-selected={item.id === currentItem.id ? 'true' : undefined}
                        data-draggable="true" role="img" aria-label={`Custom ${item.index + 1}, this sale`} {...dragHandlers({ kind: 'ours', item })}>
                        <Photo row={{ photoUrl: null, color: item.color as LeftToPaintRow['color'] }} />
                        <span className={styles.tileText}>
                          <strong>Custom {item.index + 1}</strong>
                          <span>This sale</span>
                        </span>
                        <span className={styles.number} aria-hidden="true">{item.index + 1}</span>
                      </span>
                    )
                  }
                  const key = `${day.date}:${tile.index}`
                  // By count a day is one place: another slot of the day it is already painted on changes nothing.
                  const target = moving && moving.paintDate !== day.date ? moving : null
                  const checking = busyKey === key || (target && busyKey === `move:${day.date}`)
                  // Where a dragged ornament may land: a booked one on another day, one of this sale anywhere.
                  const drop = drag && (drag.subject.kind === 'ours' || target) ? key : undefined
                  return (
                    <button
                      key={`free-${tile.index}`}
                      type="button"
                      className={styles.free}
                      disabled={locked || Boolean(moving && !target)}
                      data-drop={drop}
                      data-over={drop && drag?.over === key ? 'true' : undefined}
                      aria-label={target ? `Move here: ${label}` : `Free slot on ${label}`}
                      onClick={() => void (target ? askMove(target, day) : pickSlot(day, tile.index))}
                    >
                      {checking ? '…' : target ? <><span className={styles.wide}>Move here</span><span className={styles.narrow}>Here</span></> : 'Free'}
                    </button>
                  )
                })}
                {board.tiles.length === 0 ? (
                  <span className={styles.none}>{day.closed ? 'No painting' : day.today ? 'No time left today' : 'No slots'}</span>
                ) : null}
                {canAdd ? (
                  <button type="button" className={styles.add} disabled={locked || Boolean(moving)} aria-label={`Add a slot on ${label}`} onClick={() => void addSlot(day)}>
                    + Add<span className={styles.wide}>&nbsp;slot</span>
                  </button>
                ) : null}
                {canRemove ? (
                  <button type="button" className={styles.textBtn} disabled={locked || Boolean(moving)} aria-label={`Remove the added slot on ${label}`} onClick={() => void removeAdded(day)}>
                    Remove slot
                  </button>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
      {more > 0 ? (
        <div>
          <Button tone="staff" variant="secondary" onClick={() => setShown(count => count + DAYS_STEP)}>
            {`Show ${more} more ${more === 1 ? 'day' : 'days'}`}
          </Button>
        </div>
      ) : null}

      {drag ? (
        <div className={styles.ghost} style={{ transform: `translate3d(${drag.x}px, ${drag.y}px, 0)` }} aria-hidden="true">
          <Photo row={drag.subject.kind === 'booked' ? drag.subject.row : { photoUrl: null, color: drag.subject.item.color as LeftToPaintRow['color'] }} large />
        </div>
      ) : null}

      {hover && !cardRow && !ask && !drag ? (
        <div className={styles.hover} style={{ left: hover.left, top: hover.top }} aria-hidden="true">
          <strong><StaffText>{handoffLine(hover.row, today)}</StaffText></strong>
          {facts(hover.row).map(line => <span key={line}><StaffText>{line}</StaffText></span>)}
          {hover.row.waitingForCustomer ? <span>Waiting for customer form</span> : null}
        </div>
      ) : null}

      {cardRow && !ask ? (
        <StaffDialog title={handoffLine(cardRow, today)} onClose={() => setCardId(null)}>
          <div className={styles.dialogBody}>
            <div className={styles.cardHead}>
              <Photo key={cardRow.photoUrl ?? 'none'} row={cardRow} large />
              <p className={styles.facts}>
                {facts(cardRow).map(line => <span key={line}><StaffText>{line}</StaffText></span>)}
                {!cardRow.photoUrl ? <span>No photo yet</span> : null}
                {cardRow.waitingForCustomer ? <span className={styles.waitingText}>Waiting for customer form</span> : null}
              </p>
            </div>
            <div className={styles.actions}>
              <Button tone="staff" variant="secondary" size="lg" onClick={() => setCardId(null)}>Close</Button>
              {canMoveToAnotherDay(cardRow, today) ? (
                <Button tone="staff" size="lg" onClick={() => { setMovingId(cardRow.itemId); setMovingByDrag(false); setCardId(null); setMoved(null); setPickError('') }}>
                  Move to another slot
                </Button>
              ) : null}
            </div>
          </div>
        </StaffDialog>
      ) : null}

      {ask ? (
        <StaffDialog title={ask.check.title} busy={saving} onClose={closeAsk}>
          <div className={styles.dialogBody} data-tone={ask.check.kind === 'confirm' ? (ask.check.careful ? 'careful' : undefined) : 'bad'}>
            <div className={styles.cardHead}>
              <Photo key={ask.row.photoUrl ?? 'none'} row={ask.row} large />
              <p className={styles.askText}><StaffText>{ask.check.text}</StaffText></p>
            </div>
            {askError ? <p className={styles.err} role="alert"><StaffText>{askError}</StaffText></p> : null}
            <div className={styles.actions}>
              {ask.check.kind === 'not_possible'
                ? <Button tone="staff" size="lg" onClick={closeAsk}>OK</Button>
                : <>
                  <Button tone="staff" variant="secondary" size="lg" disabled={saving} onClick={closeAsk}>Cancel</Button>
                  <Button tone="staff" size="lg" disabled={saving} onClick={() => void confirmMove()}>
                    {saving ? 'Saving…' : ask.check.kind === 'late' ? `Move, pickup ${formatHour(ask.check.pickupHour)}` : 'Move'}
                  </Button>
                </>}
            </div>
          </div>
        </StaffDialog>
      ) : null}
    </div>
  )
}
