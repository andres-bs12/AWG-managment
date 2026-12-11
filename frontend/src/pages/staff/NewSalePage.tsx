import { StaffText } from '../../components/staff/StaffText'
import { useEffect, useState, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import { StaffActions } from '../../components/staff/StaffActions'
import { StaffDialog } from '../../components/staff/StaffDialog'
import { MakeRoomDialog, type MakeRoomDialogMove } from '../../components/staff/MakeRoomDialog'
import { CustomerDetailsCard } from '../../components/staff/CustomerDetailsCard'
import { NewSaleFreeSlots } from '../../components/staff/NewSaleFreeSlots'
import { InsetNote } from '../../components/public/PublicForm'
import { HelpTip } from '../../components/ui/HelpTip'
import { useStaffClock } from '../../lib/staffClock'
import { useStaffMarket } from '../../lib/staffMarket'
import { useStaffRefresh } from '../../lib/useStaffRefresh'
import { DEMO_NOW_HOUR } from 'demo-source'
import { QrCode } from '../../components/staff/QrCode'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import { ChoiceList } from '../../components/ui/ChoiceList'
import { Field } from '../../components/ui/Field'
import { STAFF_NOTE_MAX } from '../../lib/staffNote'
import { ProgressSteps } from '../../components/ui/ProgressSteps'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { marketOrnamentLabel, marketOrnamentParts, type MarketOrnament } from '../../domain/marketStock'
import type { AgendaDay, CapacityResult, Customer, HourSpan, Market, MarketDay, OnlinePaymentMode, Order, OrderItem, OrnamentColor, OrnamentSize, PaymentMethod, PaymentState, InventoryItem, PaintingDay, ShippingQuote } from '../../domain/types'
import { isMarketPickupWeekday, paintDatesToTry } from '../../lib/calendar'
import {
  earliestPickupHourAfterPaint,
  isMarketDayValidForItems,
  isPickupInPast,
  latestLockedPaintDate,
  paintDatesForPickup,
  paintFitsHandoff,
  paintingAwayToday,
  paintingMarketOn,
  reconcileDraftWithClockAndAgenda,
  syncSharedDelivery,
  validMarketPickupHours,
} from '../../lib/newSaleRules'
import { formatStaffFeeTag, formatStaffPostWindow } from '../../lib/postShipping'
import { addUtcDays, datesInRange, formatDateLabel, formatHour, hoursOverlap, minutesToHours } from '../../lib/time'
import { customBasePrice, formatEur, itemCost, type Pricing } from '../../lib/money'
import { ORNAMENT_SIZES, sizeLabel } from '../../lib/ornamentSize'
import {
  balanceLabel,
  buildWhatsAppUrl,
  customerLinkKind,
  customerLinkUrl,
  defaultDeposit,
  formNeeded,
  isValidDeposit,
  missingDetails,
  missingDetailsText,
  parseDepositInput,
} from '../../lib/sendLink'
import { buildFreeSlots, hourOnListDay, readFreeSlotsData, type FreeSlotsData } from './freeSlotsData'
import { OrderSummaryPanel } from './OrderSummaryPanel'
import { MarketOrnamentPicker, MarketPiecePhoto } from './MarketOrnamentPicker'
import {
  draftTotal,
  buildDraftFromParams,
  clearStoredDraft,
  duplicateMarketPiece,
  itemLabel,
  makeCustom,
  makeFinished,
  marketPieceShortSpec,
  saleErrorMessage,
  saleKeyFor,
  SLOT_TAKEN_COPY,
  slotLabel,
  toCreateItems,
  writeStoredDraft,
  type DeliveryMode,
  type DraftItem,
  type DurationPreset,
  type SaleDraft,
  type SalePhase,
} from './saleDraft'
import styles from './NewSalePage.module.css'
import { uid } from '../../lib/uid'
import { upcomingWindows } from '../../lib/dateWindows'
import { finishForColor, firstAvailableCustom, remainingColor, remainingSize, remainingStock, stockLabel } from '../../lib/saleStock'
import { apiError } from '../../lib/apiError'

const MIN_PAINT_MINUTES = 15
const MAX_PAINT_MINUTES = 8 * 60
const PAINT_STEP_MINUTES = 15

const DURATION_OPTIONS: { value: DurationPreset; label: string; minutes: number }[] = [
  { value: '45', label: '45 min', minutes: 45 },
  { value: '60', label: '1 h', minutes: 60 },
  { value: '75', label: '1 h 15', minutes: 75 },
  { value: 'custom', label: 'Custom', minutes: 0 },
]

function clampPaintMinutes(value: number): number {
  if (!Number.isFinite(value)) return MIN_PAINT_MINUTES
  return Math.min(MAX_PAINT_MINUTES, Math.max(MIN_PAINT_MINUTES, Math.round(value)))
}

/** Why no market pickup day can be offered, so staff are never left at a silent dead end. */
function noMarketDaysMessage(hasAnyMarketDays: boolean, paintDateLocked: boolean): string {
  if (!hasAnyMarketDays) return 'No market days are set up yet. Add the market and its days in Markets, or choose Post.'
  if (paintDateLocked) return 'No market pickup days left after the chosen paint date. Choose Post instead or change the paint time.'
  return 'No future market pickup days available. Add more days in Markets, or choose Post.'
}

function fillDayRefs(
  item: DraftItem,
  days: MarketDay[],
  markets: Market[],
  activeMarket?: Market | null,
  currentDate?: string,
): DraftItem {
  if (item.delivery.mode === 'now' || item.delivery.mode === 'post') return item
  const date = item.delivery.pickupDate || item.paintDate
  // Pickups happen at a stall: never on a home (painting) day.
  const pickupDays = days
    .filter((d) => isMarketPickupWeekday(d.date) && markets.find((m) => m.id === d.marketId)?.kind === 'market')
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
  if (item.delivery.manualDay && item.delivery.marketDayId) {
    const chosen = pickupDays.find((d) => d.id === item.delivery.marketDayId)
    if (chosen) {
      return {
        ...item,
        delivery: {
          ...item.delivery,
          marketDayId: chosen.id,
          marketId: chosen.marketId,
          pickupDate: chosen.date,
        },
      }
    }
  }
  const preferredMarketId = activeMarket?.id ?? item.delivery.marketId
  const preferredDays = preferredMarketId ? pickupDays.filter((d) => d.marketId === preferredMarketId) : []
  const matchDate = (pool: MarketDay[]) =>
    date ? pool.find((d) => d.date === date) ?? pool.find((d) => d.date >= date) : undefined
  const pickDefault = (pool: MarketDay[]) =>
    (currentDate ? pool.find((d) => d.date === currentDate) ?? pool.find((d) => d.date >= currentDate) : undefined) ??
    pool.find((d) => d.isToday) ??
    pool[0]
  const md =
    (item.delivery.marketDayId ? pickupDays.find((d) => d.id === item.delivery.marketDayId) : undefined) ??
    (date
      ? matchDate(preferredDays) ?? matchDate(pickupDays) ?? pickDefault(preferredDays) ?? pickDefault(pickupDays)
      : pickDefault(preferredDays) ?? pickDefault(pickupDays))
  if (!md) return item
  return {
    ...item,
    delivery: {
      ...item.delivery,
      marketDayId: md.id,
      marketId: md.marketId,
      pickupDate: md.date,
    },
  }
}

function nextMarketPickup(days: MarketDay[], firstPaintDate: string, agenda: AgendaDay[], currentDate: string, nowHour: number, preferredMarketId?: string, minDate = currentDate) {
  return days
    .filter(day => day.date >= minDate && isMarketDayValidForItems(day, [], currentDate, nowHour, firstPaintDate, agenda))
    .sort((a, b) => a.date.localeCompare(b.date) || Number(b.marketId === preferredMarketId) - Number(a.marketId === preferredMarketId))[0]
}

function marketPickup(day: MarketDay | undefined): DraftItem['delivery'] {
  return { mode: 'market', pickupDate: day?.date, marketDayId: day?.id, marketId: day?.marketId, pickupHour: null, manualDay: false }
}

/** Painted and picked up today at a stall where Gaby is not painting today; a later day is carried over. */
function paintingAtOtherMarket(item: DraftItem, agenda: AgendaDay[], currentDate: string, delivery = item.delivery) {
  if (item.kind !== 'custom' || delivery.mode !== 'market' || !item.paintDate || item.paintDate !== delivery.pickupDate || !delivery.marketId) return undefined
  return paintingAwayToday(agenda, item.paintDate, delivery.marketId, currentDate)
}

function paintedElsewhereLabel(
  paintDate: string | undefined,
  agendaDays: AgendaDay[],
  marketDays: MarketDay[],
  activeMarket: Market | null,
  pickupMarketId?: string,
): string | null {
  if (!paintDate) return null
  if (marketDays.filter(d => d.date === paintDate).length <= 1) return null
  const market = paintingMarketOn(agendaDays, paintDate)
  if (!market || market.id === (activeMarket?.id ?? pickupMarketId)) return null
  return `Painted at ${market.name}`
}

export function NewSalePage() {
  const navigate = useNavigate()
  const clock = useStaffClock()
  const { activeMarket, activeMarketDay, stalls } = useStaffMarket()
  const version = useStaffRefresh()
  const [prices, setPrices] = useState<Pricing | null>(null)
  const [finishedWithCustom, setFinishedWithCustom] = useState(true)
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [marketStock, setMarketStock] = useState<{ key: string; rows: MarketOrnament[] | null; error: string } | null>(null)
  const [stockRetry, setStockRetry] = useState(0)
  const [paintingDays, setPaintingDays] = useState<PaintingDay[]>([])
  const [configError, setConfigError] = useState('')
  const [configRetry, setConfigRetry] = useState(0)
  const [params] = useSearchParams()
  const [draft, setDraft] = useState<SaleDraft>(() => buildDraftFromParams(params))
  const [seasonEnd, setSeasonEnd] = useState('2026-12-24')
  const [markets, setMarkets] = useState<Market[]>([])
  const [days, setDays] = useState<MarketDay[]>([])
  const [agendaDays, setAgendaDays] = useState<AgendaDay[]>([])
  const [suggestions, setSuggestions] = useState<Record<string, CapacityResult>>({})
  const [postQuote, setPostQuote] = useState<ShippingQuote | null>(null)
  const [postQuoteLoading, setPostQuoteLoading] = useState(false)
  const [freeSlotsData, setFreeSlotsData] = useState<FreeSlotsData | null>(null)
  const [freeSlotsLoading, setFreeSlotsLoading] = useState(false)
  const [freeSlotsError, setFreeSlotsError] = useState('')
  const [freeSlotsRetry, setFreeSlotsRetry] = useState(0)
  const [makeRoomBusy, setMakeRoomBusy] = useState(false)
  const [makeRoomError, setMakeRoomError] = useState('')
  const [makeRoomResult, setMakeRoomResult] = useState<{ moved: MakeRoomDialogMove[]; slot?: HourSpan } | null>(null)
  const makeRoomLock = useRef(false)
  const makeRoomKey = useRef<{ sig: string; key: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const submitLock = useRef(false)
  const saleKey = useRef(draft.idempotencyKey ?? uid())
  // The create request the key was last sent with: an edited sale must not replay the first order.
  const saleSignature = useRef<string | null>(draft.idempotencySignature ?? null)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [error, setError] = useState('')
  const [staleNotice, setStaleNotice] = useState('')
  const [copied, setCopied] = useState(false)
  const [payMethod, setPayMethod] = useState<PaymentMethod | null>(null)
  const [payState, setPayState] = useState<PaymentState>('paid')
  const [depositAmount, setDepositAmount] = useState('')
  const [onlineMode, setOnlineMode] = useState<OnlinePaymentMode>('deposit')
  const [onlineDeposit, setOnlineDeposit] = useState('')
  const [onlineError, setOnlineError] = useState('')
  const [sentInfo, setSentInfo] = useState<{ via: string; mode: OnlinePaymentMode; amount: number; time: string } | null>(null)
  const [liveBundle, setLiveBundle] = useState<{ order: Order; customer: Customer; items: OrderItem[] } | null>(null)
  const [bundlePollError, setBundlePollError] = useState('')
  const [paidNote, setPaidNote] = useState('')
  // What this screen recorded, so the done screen can show the balance after a deposit.
  const [paidAmount, setPaidAmount] = useState<number | null>(null)
  const [mixedHandedNote, setMixedHandedNote] = useState('')
  const [finishedHandoff, setFinishedHandoff] = useState(false)
  const [sizeErrors, setSizeErrors] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [leaveOpen, setLeaveOpen] = useState(false)
  // null = closed. The order is re-read first: a paid order must not be deleted, and a sent form means a cancellation e-mail.
  // `target` is where staff lands after the cancellation: the date (delivery step) or the whole sale (items step).
  const [changeDate, setChangeDate] = useState<{ state: 'checking' | 'ready' | 'unknown' | 'paid'; formSent: boolean; target: 'delivery' | 'items' } | null>(null)
  const [planRetry, setPlanRetry] = useState(0)
  const initialClockDate = useRef(clock.date)
  const stockKey = `${version}:${stockRetry}`
  const stock = marketStock?.key === stockKey ? marketStock : null

  useEffect(() => {
    let active = true
    void api.marketStock.list()
      .then(rows => { if (active) setMarketStock({ key: stockKey, rows, error: '' }) })
      .catch(() => { if (active) setMarketStock({ key: stockKey, rows: null, error: 'Could not load ready ornaments.' }) })
    return () => { active = false }
  }, [stockKey])

  // One-shot commands are consumed before reload or a remembered back link can replay them.
  const paramKey = params.toString()
  const consumedParams = useRef<string | null>(null)
  useEffect(() => {
    if (consumedParams.current === paramKey) return
    const next = buildDraftFromParams(params)
    const command = params.has('fresh') || params.has('start') || params.has('placeItem')
    // A command that met an order already created changed nothing: staff decides what happens to that order.
    const keptOrder = command ? next.order : undefined
    saleKey.current = next.idempotencyKey ?? uid()
    saleSignature.current = next.idempotencySignature ?? null
    next.idempotencyKey = saleKey.current
    setDraft(next)
    if (keptOrder) {
      const cleaned = new URLSearchParams(params)
      for (const name of ['fresh', 'date', 'start', 'end', 'kind', 'placeItem']) cleaned.delete(name)
      consumedParams.current = cleaned.toString()
      navigate(`/staff/sales/new${cleaned.size ? `?${cleaned}` : ''}`, { replace: true })
      // Paid, handed over or cancelled from its own page meanwhile: nothing is left to decide, start the new sale.
      void api.orders.getOrderBundle(keptOrder.id).then(({ order: saved }) => {
        if (!mounted.current) return
        if (saved.status === 'CANCELLED' || saved.handedOver || saved.paymentState !== 'unpaid' || (saved.amountPaid ?? 0) > 0) startOver()
        else setLeaveOpen(true)
      }).catch(() => { if (mounted.current) setLeaveOpen(true) })
    } else if (command) {
      setPayMethod(null); setPayState('paid'); setDepositAmount(''); setOnlineMode('deposit'); setOnlineDeposit(''); setOnlineError(''); setSentInfo(null); setLiveBundle(null); setPaidNote(''); setPaidAmount(null); setMixedHandedNote(''); setCopied(false); setError(''); setStaleNotice(''); setSuggestions({}); setMakeRoomError(''); setMakeRoomResult(null); makeRoomKey.current = null; setFinishedHandoff(false); setDiscardOpen(false); setLeaveOpen(false); setChangeDate(null)
      const cleaned = new URLSearchParams(params)
      for (const command of ['fresh', 'date', 'start', 'end', 'kind', 'placeItem']) cleaned.delete(command)
      consumedParams.current = cleaned.toString()
      writeStoredDraft(next)
      navigate(`/staff/sales/new${cleaned.size ? `?${cleaned}` : ''}`, { replace: true })
    } else consumedParams.current = paramKey
    // Sale params are serialised; object identity must not reset a live draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramKey])

  useEffect(() => {
    let active = true
    void Promise.all([
      api.markets.listMarkets(),
      api.markets.listMarketDays(),
      api.agenda.listDays(),
      api.shop.getConfig(),
      api.inventory.list(),
      api.prices.get().catch(() => null),
    ]).then(async ([m, d, agenda, config, stock, serverPrices]) => {
      if (!active) return
      if (![config.customPrice, config.customMediumPrice, config.finishedPrice, config.nameExtra].every(Number.isFinite)) throw new Error('Server prices are unavailable. Retry before creating a sale.')
      setPrices({
        customPrice: config.customPrice,
        customMediumPrice: config.customMediumPrice,
        finishedPrice: config.finishedPrice,
        nameExtra: config.nameExtra,
        shippingFee: serverPrices?.shippingFee ?? config.deliveryFee ?? 5,
      })
      setFinishedWithCustom(serverPrices?.finishedWithCustom ?? true)
      setConfigError(''); setInventory(stock.filter(row => row.kind === 'custom')); setSeasonEnd(config.seasonEnd)
      setMarkets(m); setDays(d); setAgendaDays(agenda)
      if (d.length) {
        const refDate = DEMO_NOW_HOUR == null || clock.date !== initialClockDate.current ? clock.date : (d.find(day => day.isToday)?.date ?? clock.date)
        setDraft(current => ({ ...current, items: current.items.map(item => fillDayRefs(item, d, m, activeMarket, refDate)) }))
        // The endpoint caps ranges at 62 days: load only upcoming days, in API-sized ranges, so an
        // old market day or a long season can no longer block the whole sale screen.
        const ranges = upcomingWindows(d.map(day => day.date), refDate)
        const rules = (await Promise.all(ranges.map(([from, to]) => api.paintingDays.list(from, to)))).flat()
        if (active) setPaintingDays(rules)
      }
    }).catch(err => { if (active) setConfigError(err instanceof Error && err.message ? err.message : 'Check the connection.') })
    return () => { active = false }
  }, [version, configRetry, clock.date])

  const clockRolled = clock.date !== initialClockDate.current
  const useClockToday = DEMO_NOW_HOUR == null || clockRolled
  const isDayToday = (d: MarketDay) => (useClockToday ? d.date === clock.date : d.isToday)
  const marketTodayDays = days.filter(d => isDayToday(d) && markets.find(m => m.id === d.marketId)?.kind === 'market')
  const activeMatch = activeMarketDay && (!useClockToday || activeMarketDay.date === clock.date)
    ? (days.find(d => d.id === activeMarketDay.id) ?? activeMarketDay)
    : undefined
  const today = activeMatch
    ?? (activeMarket ? marketTodayDays.find(d => d.marketId === activeMarket.id) : undefined)
    ?? marketTodayDays[0]
    ?? days.find(d => isDayToday(d))
  const currentDate = useClockToday ? clock.date : (today?.date ?? clock.date)
  const nowHour = clock.hour
  const paintingMarketToday = paintingMarketOn(agendaDays, currentDate)
  const gabyAway = today && paintingMarketToday && paintingMarketToday.id !== today.marketId ? paintingMarketToday : undefined
  const firstPaintDate = gabyAway ? addUtcDays(currentDate, 1) : currentDate

  // Reconcile draft against current Vienna time, calendar rules, active stall, and agenda changes.
  useEffect(() => {
    if (!days.length || !markets.length || draft.order || draft.phase === 'done' || !draft.items.length) return
    const aligned = draft.items.map(item => {
      if (item.delivery.mode !== 'market' || item.delivery.manualDay || item.slotLocked) return item
      if (!activeMarket || !item.delivery.pickupDate) return item
      const activeDayOnDate = days.find(d => d.date === item.delivery.pickupDate && d.marketId === activeMarket.id && isMarketPickupWeekday(d.date))
      if (!activeDayOnDate || activeDayOnDate.id === item.delivery.marketDayId) return item
      if (!isMarketDayValidForItems(activeDayOnDate, item.kind === 'custom' ? [item] : [], currentDate, nowHour, firstPaintDate, agendaDays)) return item
      return { ...item, delivery: { ...item.delivery, marketDayId: activeDayOnDate.id, marketId: activeDayOnDate.marketId } }
    })
    const base = aligned.some((row, idx) => row !== draft.items[idx]) ? { ...draft, items: aligned } : draft
    const { draft: nextDraft, changed, notice } = reconcileDraftWithClockAndAgenda(base, {
      currentDate, nowHour, firstPaintDate, days, markets, agendaDays, activeMarket, seasonEnd,
    })
    if (notice) setStaleNotice(notice)
    if (changed || base !== draft) setDraft(nextDraft)
    // Reconcile when external state (clock, calendar, active stall, item count/phase) changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, markets, agendaDays, seasonEnd, activeMarket, currentDate, nowHour, firstPaintDate, draft.order, draft.phase, draft.items.length])

  // Stock arrives after a calendar or restored draft was built: move an unsellable colour/finish to the
  // first combination still in stock, in item order, so the draft never starts on a sold-out base.
  useEffect(() => {
    if (!prices) return
    setDraft(current => {
      if (current.order || current.phase !== 'items') return current
      let changed = false
      const items: DraftItem[] = []
      for (const item of current.items) {
        if (item.kind === 'custom' && remainingStock(inventory, items, 'custom', item.color, item.finish, undefined, item.size) === 0) {
          const combo = firstAvailableCustom(inventory, items, undefined, item.size)
          if (combo) { changed = true; items.push({ ...item, ...combo }); continue }
        }
        items.push(item)
      }
      return changed ? { ...current, items } : current
    })
  }, [inventory, prices])

  useEffect(() => {
    if (draft.phase === 'done' || (!draft.items.length && !draft.placingItemId)) {
      clearStoredDraft()
      return
    }
    writeStoredDraft({ ...draft, idempotencyKey: saleKey.current, idempotencySignature: saleSignature.current ?? undefined })
  }, [draft])
  const marketDays = days.filter(
    (d) => markets.find((m) => m.id === d.marketId)?.kind === 'market' && isMarketPickupWeekday(d.date),
  )
  const onlyFinished = draft.items.length > 0 && draft.items.every((item) => item.kind === 'finished')
  const hasCustom = draft.items.some((item) => item.kind === 'custom')
  const mixed = hasCustom && draft.items.some((item) => item.kind === 'finished')
  const hasPost = draft.items.some((item) => item.delivery.mode === 'post')
  const hasCustomPost = draft.items.some((item) => item.kind === 'custom' && item.delivery.mode === 'post')
  const canFinishedUsePost = Boolean(finishedWithCustom && hasCustomPost && postQuote?.available !== false)
  const postPaintDates = draft.items
    .filter(item => item.kind === 'custom' && item.delivery.mode === 'post' && item.paintDate)
    .map(item => item.paintDate!)
    .sort()
  const postReadyOn = postPaintDates.at(-1) ?? latestLockedPaintDate(draft.items) ?? currentDate
  const readyPieces = (stock?.rows ?? []).filter(piece => piece.status === 'painted')
  const readyIds = new Set(readyPieces.map(piece => piece.id))
  const availablePieces = readyPieces.filter(piece => !draft.items.some(item => item.marketOrnamentId === piece.id))
  const unavailable = draft.items.filter(item => item.kind === 'finished' && (
    !item.marketOrnamentId || (stock?.rows && !readyIds.has(item.marketOrnamentId))
  ))
  const phase = draft.phase
  const order = draft.order
  const listTotal = prices ? draftTotal(draft.items, prices) : null
  // A discount only counts while it is below the list price (items can change after Back).
  const discountStale = listTotal != null && draft.chargedTotal != null && draft.chargedForList != null && draft.chargedForList !== listTotal
  const discounted = listTotal != null && draft.chargedTotal != null && Number.isFinite(draft.chargedTotal) && draft.chargedTotal < listTotal && !discountStale
  const missingSize = draft.items.some(item => item.kind === 'custom' && !item.size)
  const saleTotal = discounted ? draft.chargedTotal! : listTotal
  const formUrl = order ? customerLinkUrl(window.location.origin, order.formToken, 'form') : ''

  // Load Free slots data while on step 2 so the Free slots pill shows live capacity and bookings.
  useEffect(() => {
    if (phase !== 'delivery' || !hasCustom) return
    let cancelled = false
    setFreeSlotsLoading(true)
    setFreeSlotsError('')
    readFreeSlotsData()
      .then(data => { if (!cancelled) setFreeSlotsData(data) })
      .catch(err => { if (!cancelled) setFreeSlotsError(err instanceof Error && err.message ? err.message : 'Could not load free slots.') })
      .finally(() => { if (!cancelled) setFreeSlotsLoading(false) })
    return () => { cancelled = true }
  }, [phase, hasCustom, version, planRetry, freeSlotsRetry])

  const orderId = order?.id

  // Re-read the created order on step 3 without overlapping reads and with backoff on errors.
  useEffect(() => {
    if (!orderId || !['customer', 'done'].includes(phase)) return
    let active = true
    let reading = false
    let done = false
    let failures = 0
    let timer: number | undefined
    async function read() {
      if (!active || reading || done || document.visibilityState === 'hidden') return
      window.clearTimeout(timer)
      reading = true
      try {
        const bundle = await api.orders.getOrderBundle(orderId!)
        if (!active) return
        failures = 0
        setBundlePollError('')
        setLiveBundle({ order: bundle.order, customer: bundle.customer, items: bundle.items })
        const custom = bundle.items.filter(item => item.kind === 'custom')
        done = custom.length > 0 && custom.every(item => item.formComplete) && !bundle.order.onlinePayment
      } catch {
        failures += 1
        if (active) setBundlePollError('Could not check the customer form. Retrying automatically.')
      } finally {
        reading = false
        if (active && !done) timer = window.setTimeout(() => void read(), Math.min(30_000, 5000 * 2 ** failures))
      }
    }
    const onFocus = () => { if (document.visibilityState === 'visible') void read() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    void read()
    return () => {
      active = false
      window.clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [orderId, phase])

  // Keep deposit defaults synced to the created order total when entering step 3.
  const lastOrderId = useRef<string | null>(null)
  useEffect(() => {
    if (!order || lastOrderId.current === order.id) return
    lastOrderId.current = order.id
    const half = defaultDeposit(order.total)
    setDepositAmount(half)
    setOnlineDeposit(half)
  }, [order])

  // Finished pieces may ship by Post only alongside a custom Post piece (prices.finishedWithCustom).
  useEffect(() => {
    if (draft.order || draft.phase === 'done') return
    if (finishedWithCustom && hasCustomPost) return
    if (!draft.items.some(item => item.kind === 'finished' && item.delivery.mode === 'post')) return
    setDraft(current => ({
      ...current,
      items: current.items.map(item =>
        item.kind === 'finished' && item.delivery.mode === 'post'
          ? { ...item, delivery: { mode: 'now', pickupDate: today?.date, marketDayId: today?.id, marketId: today?.marketId, pickupHour: null, manualDay: false } }
          : item,
      ),
    }))
  }, [draft.items, draft.order, draft.phase, finishedWithCustom, hasCustomPost, today])

  // Server shipping window for Post (readyOn = last paint day of the Post ornaments, or baseline today).
  // Deliberately omit `version`: `POST /api/shipping/window` triggers `awg-staff-data-changed` in httpApi.
  useEffect(() => {
    if (phase !== 'delivery' || !hasCustom || !postReadyOn) return
    let cancelled = false
    setPostQuoteLoading(true)
    api.shipping.window(postReadyOn)
      .then(quote => { if (!cancelled) setPostQuote(quote) })
      .catch(() => { if (!cancelled) setPostQuote(null) })
      .finally(() => { if (!cancelled) setPostQuoteLoading(false) })
    return () => { cancelled = true }
  }, [phase, hasCustom, postReadyOn, configRetry])

  const itemsRef = useRef(draft.items)
  useEffect(() => { itemsRef.current = draft.items }, [draft.items])
  const suggestKey = draft.items
    .map((item) =>
      [
        item.id,
        item.kind,
        item.durationMinutes,
        item.slotLocked,
        item.paintDate ?? '',
        item.paintStart ?? '',
        item.delivery.marketDayId ?? '',
        item.delivery.pickupDate ?? '',
        item.delivery.pickupHour ?? '',
        item.delivery.mode,
      ].join(':'),
    )
    .join('|')

  useEffect(() => {
    if (phase !== 'delivery' || !hasCustom) return
    let cancelled = false
    async function loadSuggestions() {
      const next: Record<string, CapacityResult> = {}
      const planned = new Map<string, { date: string; startHour: number; endHour: number }>()
      for (const item of itemsRef.current) {
        if (item.kind === 'custom' && item.paintDate && item.paintStart != null && item.paintEnd != null) {
          planned.set(item.id, { date: item.paintDate, startHour: item.paintStart, endHour: item.paintEnd })
        }
      }
      const busyOn = (date: string, itemId: string) =>
        [...planned.entries()]
          .filter(([id, slot]) => id !== itemId && slot.date === date)
          .map(([, slot]) => ({ startHour: slot.startHour, endHour: slot.endHour }))
      const handoffKey = (item: DraftItem) => `${item.delivery.pickupDate ?? currentDate}|${String(item.delivery.pickupHour ?? 99).padStart(5, '0')}`
      const toPlan = itemsRef.current
        .filter((item) => item.kind === 'custom' && !item.slotLocked && item.paintStart == null)
        .sort((a, b) => handoffKey(a).localeCompare(handoffKey(b)))
      const openPostDates = (() => {
        const known = paintingDays
          .filter(day => day.date >= currentDate && day.date <= seasonEnd && day.open && day.booked < day.maxPaintings)
          .map(day => day.date)
        const fallback = datesInRange(currentDate, seasonEnd).slice(0, 21)
        return [...new Set([...known, ...fallback])].sort()
      })()
      for (const item of toPlan) {
        if (item.delivery.mode === 'post') {
          let result: CapacityResult = {
            ok: false,
            slot: null,
            remainingHours: 0,
            message: 'No free paint slot available for Post shipping.',
          }
          for (const date of openPostDates) {
            const candidate = await api.agenda.checkCapacity({
              date,
              durationHours: minutesToHours(item.durationMinutes),
              extraBusy: busyOn(date, item.id),
            })
            if (cancelled) return
            if (candidate.ok && candidate.slot) {
              result = candidate
              break
            }
          }
          next[item.id] = result
          if (result.ok && result.slot) planned.set(item.id, result.slot)
          continue
        }
        const handoff = item.delivery.pickupDate || currentDate
        if (!handoff) continue
        if (item.delivery.mode === 'market' && item.delivery.pickupHour == null) continue
        const handoffMarketDayId = item.delivery.mode === 'market' ? item.delivery.marketDayId : undefined
        const dates = handoffMarketDayId
          ? paintDatesForPickup(handoff, item.delivery.marketId, firstPaintDate, agendaDays, currentDate)
          : paintDatesToTry(handoff, firstPaintDate).filter(date => date < handoff)
        let result: CapacityResult = {
          ok: false,
          slot: null,
          remainingHours: 0,
          message: 'No free paint slot before this handoff.',
        }
        const candidates = await Promise.all(dates.map(date => api.agenda.checkCapacity({
          date,
          durationHours: minutesToHours(item.durationMinutes),
          beforeHour: date === handoff && item.delivery.mode === 'market' && item.delivery.pickupHour != null ? item.delivery.pickupHour : undefined,
          extraBusy: busyOn(date, item.id),
          handoffMarketDayId,
        })))
        if (cancelled) return
        result = candidates.find(candidate => candidate.ok && candidate.slot) ?? candidates.at(-1) ?? result
        if (!result.ok) {
          result = {
            ok: false,
            slot: null,
            remainingHours: result.remainingHours,
            message: 'No free paint slot before this handoff.',
          }
        }
        next[item.id] = result
        if (result.ok && result.slot) planned.set(item.id, result.slot)
      }
      if (cancelled) return
      const placed = toPlan.filter((item) => next[item.id]?.ok && next[item.id]?.slot)
      if (placed.length) {
        setDraft((current) => ({
          ...current,
          items: current.items.map((row) => {
            const slot = row.paintStart == null ? next[row.id]?.slot : null
            return slot ? { ...row, paintDate: slot.date, paintStart: slot.startHour, paintEnd: slot.endHour } : row
          }),
        }))
      }
      setSuggestions((prev) => ({ ...prev, ...next }))
    }
    void loadSuggestions().catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'Could not check painting times.') })
    return () => {
      cancelled = true
    }
  }, [phase, suggestKey, currentDate, firstPaintDate, hasCustom, planRetry, agendaDays, paintingDays, seasonEnd])

  useEffect(() => {
    if (phase !== 'delivery' || !hasCustom) return
    const locked = itemsRef.current.filter(
      (item) =>
        item.kind === 'custom' &&
        item.slotLocked &&
        item.paintDate &&
        item.paintStart != null &&
        item.paintEnd != null,
    )
    if (!locked.length) return
    let cancelled = false
    void api.agenda.listDays().then((agenda) => {
      if (cancelled) return
      const taken = locked.some((item) => {
        const day = agenda.find((row) => row.marketDay.date === item.paintDate)
        if (!day) return false
        return day.slots.some((slot) => slot.block.id !== item.plannedMove?.blockId && hoursOverlap(item.paintStart!, item.paintEnd!, slot.block.startHour, slot.block.endHour))
      })
      if (taken) setError(SLOT_TAKEN_COPY)
    }).catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : 'Could not check the agenda.') })
    return () => {
      cancelled = true
    }
  }, [phase, suggestKey, hasCustom])

  // A new step starts at its top: on phones the old scroll position hid the new heading.
  const pageHeading = useRef<HTMLHeadingElement>(null)
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const shownPhase = useRef(draft.phase)
  useEffect(() => {
    if (shownPhase.current === draft.phase) return
    shownPhase.current = draft.phase
    const heading = draft.phase === 'items' ? pageHeading.current : stepHeading.current
    if (!heading) return
    heading.focus({ preventScroll: true })
    // The page top keeps the step indicator in view right above the new heading.
    const top = pageHeading.current?.closest('section') ?? heading
    top.scrollIntoView({ block: 'start' })
  }, [draft.phase])

  function setPhase(next: SalePhase) {
    setError('')
    setDraft((current) => ({ ...current, phase: next }))
  }

  function patchItem(id: string, patch: Partial<DraftItem> | ((item: DraftItem) => DraftItem)) {
    setDraft((current) => {
      const items = current.items.map((item) => {
        if (item.id !== id) return item
        return typeof patch === 'function' ? patch(item) : { ...item, ...patch }
      })
      return { ...current, items }
    })
  }

  function patchDelivery(id: string, delivery: DraftItem['delivery']) {
    setSuggestions({})
    setStaleNotice('')
    setMakeRoomError('')
    setDraft((current) => {
      const different = current.differentPickups || mixed
      return {
        ...current,
        differentPickups: different,
        items: current.items.map((item) => {
          const isTarget = item.id === id
          if (!isTarget && different) {
            if (item.kind !== 'custom') return item
            if (!item.slotLocked || item.plannedMove) {
              return { ...item, paintDate: undefined, paintStart: undefined, paintEnd: undefined, slotLocked: false, plannedMove: undefined }
            }
            return item
          }
          const next = { ...item.delivery, ...delivery }
          const handoffChanged = next.pickupDate !== item.delivery.pickupDate || next.pickupHour !== item.delivery.pickupHour || next.mode !== item.delivery.mode || next.marketDayId !== item.delivery.marketDayId
          const keepChosenSlot = item.slotLocked && !item.plannedMove && (
            next.mode === 'post' ||
            !next.pickupDate ||
            (paintFitsHandoff(item, next) && !paintingAtOtherMarket(item, agendaDays, currentDate, next))
          )
          return {
            ...item,
            delivery: next,
            ...(handoffChanged && !keepChosenSlot
              ? { paintDate: undefined, paintStart: undefined, paintEnd: undefined, slotLocked: false, plannedMove: undefined }
              : {}),
          }
        }),
      }
    })
  }

  function setPaintMode(item: DraftItem, mode: 'auto' | 'free') {
    setError('')
    if (mode === 'auto') {
      patchItem(item.id, {
        paintMode: 'auto',
        plannedMove: undefined,
        slotLocked: false,
        fromCalendar: false,
        paintDate: undefined,
        paintStart: undefined,
        paintEnd: undefined,
      })
    } else {
      patchItem(item.id, { paintMode: 'free' })
    }
  }

  function pickFreeSlot(itemId: string, slot: { date: string; startHour: number; endHour: number }) {
    setError('')
    patchItem(itemId, {
      paintMode: 'free',
      slotLocked: true,
      fromCalendar: false,
      plannedMove: undefined,
      paintDate: slot.date,
      paintStart: slot.startHour,
      paintEnd: slot.endHour,
    })
  }

  function addItem(kind: 'custom' | 'finished' = 'custom') {
    if (!draft.items.length && !draft.order) saleKey.current = uid()
    setDraft((current) => {
      // A new custom ornament starts on the first combination still in stock (counting this draft).
      const combo = kind === 'finished' ? null : firstAvailableCustom(inventory, current.items)
      const todayIsMarketDay = Boolean(today && marketDays.some(day => day.id === today.id))
      const todayFull = kind === 'custom' && todayIsMarketDay && Boolean(todayPaintingFull(paintingDays, today))
      const todayNoHours = Boolean(todayIsMarketDay && today && validMarketPickupHours(today, [], currentDate, nowHour).length === 0)
      const next = kind === 'finished'
        ? makeFinished()
        : makeCustom({
            ...(combo ?? {}),
            delivery: todayFull
              ? { mode: 'market', marketId: today?.marketId }
              : { mode: 'market', pickupDate: today?.date, marketDayId: today?.id, marketId: today?.marketId },
          })
      const resolved = kind === 'custom' && (gabyAway || todayNoHours)
        ? { ...next, delivery: marketPickup(nextMarketPickup(marketDays, firstPaintDate, agendaDays, currentDate, nowHour, today?.marketId, todayNoHours ? addUtcDays(currentDate, 1) : currentDate)) }
        : kind === 'custom' && todayFull ? next : fillDayRefs(next, days, markets, activeMarket, currentDate)
      const items = [...current.items.map((item) => item.plannedMove ? { ...item, plannedMove: undefined, slotLocked: false, paintDate: undefined, paintStart: undefined, paintEnd: undefined } : item), resolved]
      const mixedNow = items.some((i) => i.kind === 'custom') && items.some((i) => i.kind === 'finished')
      return { ...current, items, differentPickups: current.differentPickups || mixedNow }
    })
  }

  function addFinishedItem() {
    setError('')
    setStockRetry(value => value + 1)
    addItem('finished')
  }

  function selectPiece(itemId: string, pieceId: string) {
    if (!availablePieces.some(piece => piece.id === pieceId)) return
    setDraft((current) => {
      if (current.items.some((item) => item.id !== itemId && item.marketOrnamentId === pieceId)) return current
      return { ...current, items: current.items.map((item) => (item.id === itemId ? { ...item, marketOrnamentId: pieceId } : item)) }
    })
    setError('')
  }

  function changePiece(itemId: string) {
    setError('')
    setStockRetry(value => value + 1)
    patchItem(itemId, { marketOrnamentId: undefined })
  }

  function removeItem(id: string) {
    setDraft((current) => {
      const items = current.items.filter((item) => item.id !== id)
      return { ...current, items, differentPickups: items.length > 1 ? current.differentPickups : false }
    })
  }

  function setDuration(item: DraftItem, preset: DurationPreset, customMinutes?: number) {
    const minutes = preset === 'custom'
      ? clampPaintMinutes(customMinutes ?? item.durationMinutes)
      : (DURATION_OPTIONS.find((option) => option.value === preset)?.minutes ?? 60)
    patchItem(item.id, {
      plannedMove: undefined,
      slotLocked: false,
      durationPreset: preset,
      durationMinutes: minutes,
      paintDate: undefined,
      paintStart: undefined,
      paintEnd: undefined,
    })
  }

  function toggleName(item: DraftItem) {
    if (item.kind === 'finished') return
    const withName = !item.withName
    if (withName && item.durationPreset === '60') {
      setDuration(item, '75')
      patchItem(item.id, { withName })
    } else patchItem(item.id, { withName })
  }

  function setColor(item: DraftItem, color: OrnamentColor) {
    const finish = finishForColor(inventory, draft.items, color, item.finish, item.id, item.size) as DraftItem['finish'] | null
    patchItem(item.id, { color, finish: finish ?? item.finish })
  }

  /** Bases are counted per size: when the chosen colour and finish have none in the new size, move to one that has. */
  function setSize(item: DraftItem, size: OrnamentSize) {
    if (item.kind !== 'custom' || remainingStock(inventory, draft.items, 'custom', item.color, item.finish, item.id, size) > 0) {
      patchItem(item.id, { size })
      return
    }
    const finish = item.color ? finishForColor(inventory, draft.items, item.color, item.finish, item.id, size) as DraftItem['finish'] | null : null
    const combo = finish ? { color: item.color, finish } : firstAvailableCustom(inventory, draft.items, item.id, size)
    patchItem(item.id, combo ? { size, ...combo } : { size })
  }

  function placeOnBoard(item: DraftItem) {
    writeStoredDraft({ ...draft, idempotencyKey: saleKey.current, idempotencySignature: saleSignature.current ?? undefined, placingItemId: item.id, phase: 'delivery' })
    const handoff = item.delivery.pickupDate
    const date = item.paintDate || (handoff && item.delivery.mode === 'market'
      ? paintDatesForPickup(handoff, item.delivery.marketId, firstPaintDate, agendaDays, currentDate)[0]
      : firstPaintDate)
    const query = new URLSearchParams({ place: item.id })
    if (date) query.set('date', date)
    navigate(`/staff/agenda?${query.toString()}`)
  }

  function changeSlot(item: DraftItem) {
    setError('')
    patchItem(item.id, {
      plannedMove: undefined,
      slotLocked: false,
      fromCalendar: false,
      paintDate: undefined,
      paintStart: undefined,
      paintEnd: undefined,
    })
  }

  async function makeRoomToday(cardItems: DraftItem[]) {
    if (makeRoomLock.current || !today || gabyAway) return
    const shared = !(draft.differentPickups || mixed)
    const todayCandidates = shared
      ? draft.items.filter(row => row.kind === 'custom')
      : draft.items.filter(row =>
          row.kind === 'custom' &&
          (cardItems.some(c => c.id === row.id) ||
            (row.delivery.mode === 'market' && (row.delivery.marketDayId === today.id || row.delivery.pickupDate === currentDate))),
        )
    const lacking = todayCandidates.filter(
      row => row.paintStart == null || row.paintEnd == null || !row.paintDate || (!row.slotLocked && row.paintDate === currentDate),
    )
    const targets = lacking.length ? lacking : cardItems.filter(row => row.kind === 'custom')
    if (!targets.length) return
    const durationFor = (row: DraftItem) => row.durationMinutes || (row.withName ? 75 : 60)
    const minutes = targets.reduce((sum, row) => sum + durationFor(row), 0)
    const sig = `${currentDate}:${minutes}:${today.id}`
    if (makeRoomKey.current?.sig !== sig) makeRoomKey.current = { sig, key: uid() }
    const key = makeRoomKey.current.key
    const slotIndex = new Map(agendaDays.flatMap(d => d.slots).filter(s => s.item).map(s => [s.item!.id, s]))

    makeRoomLock.current = true
    setMakeRoomBusy(true)
    setMakeRoomError('')
    setError('')
    try {
      const result = await api.agenda.makeRoom({ date: currentDate, minutes, marketDayId: today.id }, key)
      makeRoomKey.current = null
      const movedRows: MakeRoomDialogMove[] = result.moved.map(move => {
        const match = slotIndex.get(move.itemId)
        return {
          ...move,
          photoUrl: match?.photoUrl ?? null,
          color: match?.item?.color ?? null,
        }
      })
      const freed = result.slot
      const targetIds = new Set(targets.map(row => row.id))
      const assigned = new Map<string, HourSpan>()
      if (freed) {
        const lockedOnDay = draft.items
          .filter(row => row.kind === 'custom' && !targetIds.has(row.id) && row.paintDate === freed.date && row.paintStart != null && row.paintEnd != null)
          .map(row => ({ startHour: row.paintStart!, endHour: row.paintEnd! }))
        let cursor = freed.startHour
        for (const row of targets) {
          const durHours = durationFor(row) / 60
          const start = cursor
          const end = Math.round((start + durHours) * 10000) / 10000
          if (end <= freed.endHour + 0.001 && !lockedOnDay.some(b => hoursOverlap(start, end, b.startHour, b.endHour))) {
            assigned.set(row.id, { date: freed.date, startHour: start, endHour: end })
            cursor = end
          }
        }
      }
      const assignedItems = todayCandidates.map(row => {
        const slot = assigned.get(row.id)
        return slot ? { ...row, paintDate: slot.date, paintStart: slot.startHour, paintEnd: slot.endHour, slotLocked: true } : row
      })
      const everyTargetGotSlot = Boolean(freed && assigned.size === targets.length)
      const validTodayHours = freed ? validMarketPickupHours(today, assignedItems, currentDate, nowHour) : []
      if (freed && assigned.size > 0) {
        const latestEnd = Math.max(...assignedItems.map(row => row.paintEnd ?? freed.endHour))
        const minHour = earliestPickupHourAfterPaint(latestEnd)
        const refItem = targets[0]
        const chosenHour = refItem.delivery.pickupDate === today.date && refItem.delivery.pickupHour != null && validTodayHours.includes(refItem.delivery.pickupHour)
          ? refItem.delivery.pickupHour
          : (validTodayHours.find(h => h >= minHour) ?? validTodayHours[0] ?? null)
        const todayDelivery: DraftItem['delivery'] = {
          mode: 'market',
          pickupDate: today.date,
          marketDayId: today.id,
          marketId: today.marketId,
          pickupHour: chosenHour,
          manualDay: false,
        }
        setDraft(current => {
          const isShared = !(current.differentPickups || mixed)
          return {
            ...current,
            items: current.items.map(row => {
              const slot = assigned.get(row.id)
              if (slot) {
                return {
                  ...row,
                  delivery: todayDelivery,
                  paintDate: slot.date,
                  paintStart: slot.startHour,
                  paintEnd: slot.endHour,
                  slotLocked: true,
                  fromCalendar: false,
                  plannedMove: undefined,
                }
              }
              return isShared ? { ...row, delivery: todayDelivery } : row
            }),
          }
        })
      }
      setMakeRoomResult({ moved: movedRows, slot: everyTargetGotSlot && validTodayHours.length > 0 ? freed : undefined })
      setConfigRetry(n => n + 1)
    } catch (err) {
      const problem = err && typeof err === 'object' ? (err as { code?: string; reason?: string; message?: string; status?: number }) : {}
      if (problem.status === 409) makeRoomKey.current = null
      if (problem.code === 'NO_MOVABLE_SESSION') {
        if (problem.reason === 'SAME_DAY_ONLY') {
          setMakeRoomError("All of today's sessions are for pickups today, so none can be moved.")
        } else if (problem.reason === 'NO_TARGET_SLOT') {
          setMakeRoomError('No other painting day has room while keeping each order’s promised date.')
        } else if (problem.reason === 'NOT_PAINTING_DAY') {
          setMakeRoomError('Painting is closed today.')
        } else {
          setMakeRoomError(problem.message || 'Could not make room today.')
        }
      } else {
        setMakeRoomError(problem.message || 'Could not make room today. Try again.')
      }
    } finally {
      makeRoomLock.current = false
      setMakeRoomBusy(false)
    }
  }

  function startOver() {
    clearStoredDraft()
    saleKey.current = uid()
    saleSignature.current = null
    setPayMethod(null)
    setPayState('paid')
    setOnlineMode('deposit')
    setOnlineDeposit('')
    setOnlineError('')
    setSentInfo(null)
    setLiveBundle(null)
    lastOrderId.current = null
    setPaidNote('')
    setPaidAmount(null)
    setMixedHandedNote('')
    setFinishedHandoff(false)
    setDiscardOpen(false)
    setLeaveOpen(false)
    setChangeDate(null)
    setSuggestions({})
    setPostQuote(null)
    setMakeRoomError('')
    setMakeRoomResult(null)
    makeRoomKey.current = null
    setDepositAmount('')
    setCopied(false)
    setError('')
    setStaleNotice('')
    setDraft({ items: [], differentPickups: false, phase: 'items' })
    navigate('/staff/sales/new', { replace: true })
  }

  async function createOrder(): Promise<NonNullable<SaleDraft['order']>> {
    if (draft.order) return draft.order
    if (!prices) throw new Error('Load server prices before creating a sale.')
    if (draft.items.some(item => item.kind === 'finished' && !item.marketOrnamentId)) {
      setPhase('items')
      throw new Error('Choose a numbered piece for each finished ornament.')
    }
    const duplicatePiece = duplicateMarketPiece(draft.items)
    if (duplicatePiece) {
      setPhase('items')
      throw new Error(`${marketOrnamentLabel(duplicatePiece)} is already in this sale. Remove the duplicate or choose another piece.`)
    }
    // Only an open market stall can be the place of sale; a home painting day ("Casa") never is.
    const soldOnMarketDayId = activeMarketDay?.id ?? (stalls.length <= 1 ? marketTodayDays[0]?.id : undefined)
    const input = {
      soldOnMarketDayId,
      items: toCreateItems(draft.items, days, today),
      ...(discounted ? { chargedTotal: draft.chargedTotal } : {}),
    }
    const attempt = saleKeyFor({ key: saleKey.current, signature: saleSignature.current }, input, uid)
    saleKey.current = attempt.key
    saleSignature.current = attempt.signature
    writeStoredDraft({ ...draft, idempotencyKey: attempt.key, idempotencySignature: attempt.signature })
    const created = await api.orders.createSale(input, attempt.key)
    const ref = { id: created.id, code: created.code, formToken: created.formToken, total: created.total }
    setDraft((current) => ({ ...current, order: ref }))
    return ref
  }

  function showCreateError(err: unknown, fallback: string) {
    const code = (err as { code?: string } | null)?.code
    if (code === 'MARKET_STOCK_SOLD' || code === 'MARKET_STOCK_NOT_READY') {
      setFinishedHandoff(false)
      setPhase('items')
      setStockRetry(value => value + 1)
      setError(apiError(err, 'en', fallback).text)
      return
    }
    setError(saleErrorMessage(err, fallback))
  }

  async function finishFinishedSale(state: PaymentState, handOver = true) {
    if (!payMethod && state !== 'unpaid') {
      setError('Choose cash or card.')
      return
    }
    if (submitLock.current) return
    submitLock.current = true
    setBusy(true)
    setError('')
    try {
      const created = await createOrder()
      if (state !== 'unpaid') {
        const amount = state === 'deposit' ? depositValue(depositAmount, created.total) : created.total
        if (state === 'deposit' && (!Number.isFinite(amount) || amount <= 0 || amount >= created.total)) throw new Error('Enter a deposit greater than zero and less than the total.')
        if (!payMethod) throw new Error('Choose cash or card.')
        await api.payments.setPaymentState(created.id, state, payMethod, amount)
        setPaidNote(`${formatEur(amount, 'en')} received · ${payMethod === 'cash' ? 'cash' : 'card'}`)
        setPaidAmount(amount)
      } else {
        setPaidNote('Not paid yet')
        setPaidAmount(0)
      }
      if (handOver && draft.items.every(item => item.kind === 'finished' && item.delivery.mode === 'now')) await api.orders.setHandedOver(created.id, true)
      setFinishedHandoff(false)
      setDraft((current) => ({ ...current, order: created, phase: 'done' }))
    } catch (err) {
      showCreateError(err, 'Could not record sale')
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  async function continueFromDelivery() {
    if (onlyFinished) {
      if (payState !== 'paid' && draft.items.every(item => item.delivery.mode === 'now')) { setFinishedHandoff(true); return }
      await finishFinishedSale(payState)
      return
    }
    const wrongMarket = draft.items.map(item => paintingAtOtherMarket(item, agendaDays, currentDate)).find(Boolean)
    if (wrongMarket) {
      setError(`Gaby is painting at ${wrongMarket.name} today. Pick another day.`)
      return
    }
    const missing = draft.items.filter(
      (item) => item.kind === 'custom' && (item.paintStart == null || item.paintEnd == null || !item.paintDate),
    )
    if (missing.length) {
      setError('Assign a paint slot — use the suggestion or place on the board.')
      return
    }
    const invalidHandoff = draft.items.find(item =>
      isPickupInPast(item.delivery, currentDate, nowHour) ||
      (item.kind === 'custom' && (
        (item.delivery.mode === 'market' && (item.delivery.pickupHour == null || !item.delivery.marketDayId)) ||
        !paintFitsHandoff(item, item.delivery)
      )),
    )
    if (invalidHandoff) {
      setError('Choose a valid pickup or delivery date and hour after painting finishes.')
      return
    }
    if (hasPost && postQuote?.available === false) {
      setError('Arrives after 23 Dec — choose market pickup')
      return
    }
    if (submitLock.current) return
    submitLock.current = true
    setBusy(true)
    setError('')
    try {
      const created = await createOrder()
      const half = defaultDeposit(created.total)
      setDepositAmount(half)
      setOnlineDeposit(half)
      setOnlineMode('deposit')
      setOnlineError('')
      setSentInfo(null)
      setDraft((current) => ({ ...current, order: created, phase: 'customer', payChoice: null }))
    } catch (err) {
      showCreateError(err, 'Could not create sale')
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  const appliedMove = draft.items.find((item) => item.plannedMove)?.plannedMove
  const balanceDue = order && paidAmount != null ? Math.max(0, Math.round((order.total - paidAmount) * 100) / 100) : null
  const payChoice = draft.payChoice ?? null

  const bundleOrder = liveBundle?.order ?? null
  const bundleCustomer: Customer = liveBundle?.customer ?? { id: '', name: '', phone: '', email: '' }
  const bundleItems: OrderItem[] = liveBundle?.items ?? draft.items.map(item => ({
    id: item.id,
    orderId: order?.id ?? '',
    kind: item.kind,
    marketOrnamentId: item.marketOrnamentId ?? null,
    petName: '',
    withName: item.withName,
    color: item.color,
    finish: item.finish,
    size: item.size ?? null,
    backName: '',
    note: '',
    cost: 0,
    productionStatus: 'not_started',
    photos: [],
    formComplete: false,
    delivery: { kind: item.delivery.mode === 'post' ? 'post' : 'market' },
  }))
  const bundleNeedsAddress = bundleItems.some(item => item.delivery.kind === 'post')
  const bundleAddress = bundleItems.find(item => item.delivery.kind === 'post' && item.delivery.address)?.delivery.address ?? null
  const currentMissing = missingDetails({ customer: bundleCustomer, items: bundleItems, needsAddress: bundleNeedsAddress, address: bundleAddress })
  const currentNeedsForm = formNeeded(currentMissing)
  const linkKind = customerLinkKind(currentMissing)
  const customerUrl = order ? customerLinkUrl(window.location.origin, order.formToken, linkKind) : ''

  const onlineDue = order ? (onlineMode === 'deposit' ? parseDepositInput(onlineDeposit) : order.total) : null
  const onlineDueValid = order ? (onlineMode === 'full' || isValidDeposit(onlineDeposit, order.total)) : false

  async function sendOnlinePayment(channel: 'whatsapp' | 'copy') {
    if (!order || !onlineDueValid || submitLock.current) return
    submitLock.current = true
    setBusy(true)
    setError('')
    setOnlineError('')
    try {
      const requested = await api.payments.requestOnlinePayment(
        order.id,
        onlineMode,
        onlineMode === 'deposit' ? (onlineDue ?? undefined) : undefined,
      )
      const nowTime = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })
      const amount = requested.onlinePayment?.amountDue ?? onlineDue ?? order.total
      const mode = requested.onlinePayment?.mode ?? onlineMode
      setLiveBundle(current => current ? { ...current, order: requested } : current)
      setSentInfo({ via: channel === 'whatsapp' ? 'Sent on WhatsApp' : 'Link copied', mode, amount, time: nowTime })
      if (channel === 'whatsapp') {
        const waUrl = buildWhatsAppUrl({
          phone: bundleCustomer.phone,
          linkUrl: customerUrl,
          purpose: currentNeedsForm ? 'form_and_pay' : 'pay',
        })
        window.open(waUrl, '_blank', 'noopener,noreferrer')
      } else {
        await navigator.clipboard.writeText(customerUrl).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 2000)
        }).catch(() => { /* Clipboard may be unavailable; the link is still active on the order. */ })
      }
      setDraft(current => ({ ...current, phase: 'done', payChoice: 'link' }))
    } catch (err) {
      const problem = err as { code?: string; status?: number; message?: string } | null
      if (problem?.code === 'ONLINE_PAYMENT_UNAVAILABLE' || problem?.status === 503) {
        setOnlineError(apiError(err, 'en', 'Online payment is not available right now.').text)
      } else {
        setOnlineError(apiError(err, 'en', 'Could not request online payment.').text)
      }
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  function copyCustomerLink() {
    if (!customerUrl) return
    void navigator.clipboard.writeText(customerUrl).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    }).catch(() => setError('Could not copy the link. Please select and copy it.'))
  }

  function openChangeDate(target: 'delivery' | 'items' = 'delivery') {
    if (!order) return
    setError('')
    setChangeDate({ state: 'checking', formSent: false, target })
    api.orders.getOrderBundle(order.id)
      .then((bundle) => {
        const paid = bundle.order.paymentState !== 'unpaid' || (bundle.order.amountPaid ?? 0) > 0
        setChangeDate((current) => current && { ...current, state: paid ? 'paid' : 'ready', formSent: Boolean(bundle.customer?.email?.trim()) })
      })
      .catch(() => setChangeDate((current) => current && { ...current, state: 'unknown', formSent: false }))
  }

  /**
   * The order was created for one date or one set of ornaments; cancel it (paint time and stock come back,
   * its QR form stops working) and plan again from the date or from the items.
   */
  async function cancelAndChangeDate() {
    if (!order || submitLock.current) return
    const target = changeDate?.target ?? 'delivery'
    submitLock.current = true
    setBusy(true)
    setError('')
    try {
      try {
        await api.orders.cancelOrder(order.id)
      } catch (err) {
        // The cancellation may have committed even if the response was lost.
        const stillThere = await api.orders.getOrderByCode(order.code).catch(() => undefined)
        if (stillThere !== null && stillThere?.status !== 'CANCELLED') throw err
      }
      saleKey.current = uid()
      saleSignature.current = null
      setSuggestions({})
      setCopied(false)
      setChangeDate(null)
      if (target === 'items') {
        // The cancelled order gave its base and its numbered piece back: reload both before staff edits the sale.
        setStockRetry(value => value + 1)
        setConfigRetry(value => value + 1)
      }
      setDraft((current) => ({
        ...current,
        order: undefined,
        phase: target,
        items: current.items.map((row) => row.kind === 'custom'
          ? { ...row, paintDate: undefined, paintStart: undefined, paintEnd: undefined, slotLocked: false, fromCalendar: false, plannedMove: undefined }
          : row),
      }))
    } catch (err) {
      setError(saleErrorMessage(err, 'Could not cancel the order'))
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  async function recordPayment(state: PaymentState) {
    if (!order) return
    if (state !== 'unpaid' && !payMethod) {
      setError('Choose cash or card.')
      return
    }
    const amount = state === 'deposit' ? depositValue(depositAmount, order.total) : order.total
    if (state === 'deposit' && (!Number.isFinite(amount) || amount <= 0 || amount >= order.total)) { setError('Enter a deposit greater than zero and less than the total.'); return }
    if (submitLock.current) return
    submitLock.current = true
    setBusy(true)
    setError('')
    try {
      if (state !== 'unpaid') await api.payments.setPaymentState(order.id, state, payMethod, amount)
      const nowPieces = draft.items.filter(item => item.kind === 'finished' && item.delivery.mode === 'now' && item.marketOrnamentId)
      if (state === 'paid' && hasCustom && nowPieces.length) {
        const bundle = await api.orders.getOrderBundle(order.id)
        const nowPieceIds = new Set(nowPieces.map(item => item.marketOrnamentId!))
        const handOverIds = bundle.items
          .filter(row => row.kind === 'finished' && row.marketOrnamentId && nowPieceIds.has(row.marketOrnamentId) && !row.handedOver)
          .map(row => row.id)
        if (handOverIds.length) {
          await api.orders.setHandedOver(order.id, true, handOverIds)
          setMixedHandedNote('Ready-made ornaments handed over now · custom ornaments wait.')
        }
      }
      setPaidNote(state === 'unpaid' ? 'Not paid yet' : `${formatEur(amount, 'en')} received · ${payMethod === 'cash' ? 'cash' : 'card'}`)
      setPaidAmount(state === 'unpaid' ? 0 : amount)
      setPhase('done')
    } catch (err) {
      setError(saleErrorMessage(err, 'Could not record payment'))
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  const allPost = hasCustom && draft.items.every((item) => item.kind !== 'custom' || item.delivery.mode === 'post')
  const title: Record<SalePhase, string> = {
    items: 'What are we selling?',
    delivery: onlyFinished ? 'Hand over and pay' : allPost ? 'Post shipping and paint' : 'Pickup and paint',
    customer: 'Customer & pay',
    done: 'Sale recorded',
  }

  const stepLabels = onlyFinished
    ? ['Items', 'Hand over & pay']
    : ['Items', allPost ? 'Post' : 'Pickup', 'Customer & pay']
  const currentStep = phase === 'done' ? stepLabels.length : phase === 'items' ? 0 : phase === 'delivery' ? 1 : 2

  const agendaDateSet = new Set(agendaDays.map(day => day.marketDay.date))
  const freeSlotsView = freeSlotsData ? buildFreeSlots(freeSlotsData, agendaDateSet, clock) : null
  const freeSlotsToday = freeSlotsData?.list.today ?? currentDate
  const freeSlotsNowHour = hourOnListDay(clock, freeSlotsToday)

  const sharedItem = draft.items[0]
  const deliveryItems = draft.differentPickups || mixed ? draft.items : sharedItem ? [sharedItem] : []

  return (
    <section className={styles.page}>
      <div className={styles.head}>
        <div className={styles.headingRow}>
          {phase !== 'done' && (order || draft.items.length > 0) ? (
            <Button tone="staff" variant="secondary" disabled={busy} onClick={() => { if (order) setLeaveOpen(true); else setDiscardOpen(true) }}>
              <span aria-hidden="true">‹</span> Back
            </Button>
          ) : null}
          <h1 ref={pageHeading} tabIndex={-1} className={styles.focusHeading}>New sale</h1>
        </div>
        {draft.items.length > 0 && <ProgressSteps labels={stepLabels} current={currentStep} label="Sale progress" tone="staff" />}
      </div>

      {makeRoomResult ? (
        <MakeRoomDialog
          moved={makeRoomResult.moved}
          yourSlot={makeRoomResult.slot}
          todayDate={currentDate}
          note="Moved sessions stay on their new times even if you leave this sale."
          onClose={() => setMakeRoomResult(null)}
        />
      ) : null}
      {discardOpen && <StaffDialog title="Discard this sale?" onClose={() => setDiscardOpen(false)}>
        <p>The ornaments you added are removed.</p>
        <Button tone="staff" variant="danger" onClick={() => {
          setDiscardOpen(false)
          startOver()
          requestAnimationFrame(() => pageHeading.current?.focus())
        }}>Discard</Button>
      </StaffDialog>}
      {leaveOpen && order && <StaffDialog title="Leave this sale?" onClose={() => setLeaveOpen(false)}>
        <p>{order.code} stays saved and unpaid, with its paint time reserved and its QR code active. To change the ornaments or the date, choose Change this sale.</p>
        <Button tone="staff" onClick={() => { setLeaveOpen(false); openChangeDate('items') }}>Change this sale</Button>
        <Button tone="staff" variant="secondary" onClick={() => { setLeaveOpen(false); startOver() }}>Keep order &amp; start new sale</Button>
        <Button tone="staff" variant="ghost" onClick={() => { clearStoredDraft(); navigate(`/staff/orders/${order.id}`, { state: { from: '/staff/sales/new' } }) }}>Open order</Button>
      </StaffDialog>}
      {changeDate && order && <StaffDialog title={changeDate.target === 'items' ? 'Change this sale?' : 'Change the date?'} busy={busy} onClose={() => setChangeDate(null)}>
        {changeDate.state === 'paid' ? (
          <p><strong>{order.code} already has a payment recorded.</strong> It cannot be cancelled here: open the order to sort out the payment first.</p>
        ) : changeDate.target === 'items' ? (
          <p>Order {order.code} will be cancelled: its paint time and stock are released and its QR code stops working. You then change the sale, and a new order with a new QR code is created.</p>
        ) : (
          <p>Order {order.code} will be cancelled: its paint time and stock are released. You then choose a new date, and a new order with a new QR code is created.</p>
        )}
        {changeDate.state === 'checking' ? <p>Checking the order…</p> : null}
        {changeDate.state === 'unknown' ? <p><strong>Could not check the order.</strong> If the customer already sent the form, they get a cancellation e-mail and must fill the new one.</p> : null}
        {changeDate.state === 'ready' && changeDate.formSent ? <p><strong>The customer already sent the form.</strong> They get a cancellation e-mail and must scan the new code and fill it again.</p> : null}
        {appliedMove && changeDate.state !== 'paid' ? <p>The change already made to {appliedMove.orderCode} stays: its painting remains on {formatDateLabel(appliedMove.to.date)} · {formatHour(appliedMove.to.startHour)}–{formatHour(appliedMove.to.endHour)}.</p> : null}
        {changeDate.state === 'paid'
          ? <Button tone="staff" onClick={() => { clearStoredDraft(); navigate(`/staff/orders/${order.id}`, { state: { from: '/staff/sales/new' } }) }}>Open order</Button>
          : <Button tone="staff" disabled={busy || changeDate.state === 'checking'} onClick={() => void cancelAndChangeDate()}>{busy ? 'Cancelling…' : changeDate.target === 'items' ? 'Cancel order & change the sale' : 'Cancel order & choose new date'}</Button>}
        {error && <p role="alert">{error}</p>}
      </StaffDialog>}
      {finishedHandoff && <StaffDialog title="Balance due" busy={busy} onClose={() => setFinishedHandoff(false)}>
        <p>Collect the remaining balance before handing over the whole order. {prices ? formatEur((order?.total ?? saleTotal ?? 0) - (payState === 'deposit' ? depositValue(depositAmount, order?.total ?? saleTotal ?? 0) : 0), 'en') : ''} is still due.</p>
        <SegmentedControl legend="Collection method" name="finished-handover-method" value={payMethod} onChange={setPayMethod} options={[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }]} />
        <Button tone="staff" disabled={busy || !payMethod} onClick={() => void finishFinishedSale('paid')}>Mark paid &amp; hand over</Button>
        <Button tone="staff" variant="secondary" disabled={busy} onClick={() => void finishFinishedSale(payState, false)}>Save without handover</Button>
        <Button tone="staff" variant="ghost" disabled={busy} onClick={() => void finishFinishedSale(payState)}>Hand over with balance due</Button>
        {error && <p role="alert">{error}</p>}
      </StaffDialog>}
      <div className={styles.workspace} data-empty={!draft.items.length || undefined}>
        <div className={styles.main}>
          {phase === 'delivery' || (onlyFinished && phase === 'done') ? <h2 ref={stepHeading} tabIndex={-1} className={styles.focusHeading}>{title[phase]}</h2> : null}
          {staleNotice ? <p className={styles.hint} role="status">{staleNotice}</p> : null}
          {configError ? <div role="alert"><p>Could not load prices, stock and calendar, so sales are paused. {configError}</p><Button tone="staff" variant="secondary" onClick={() => setConfigRetry(n => n + 1)}>Try again</Button></div> : null}
          {bundlePollError && (phase === 'customer' || phase === 'done') ? <p className={styles.err} role="alert">{bundlePollError}</p> : null}
          {error ? (
            <p className={styles.err} role="alert">
              {error}
              {phase === 'delivery' && !onlyFinished && <Button tone="staff" variant="secondary" onClick={() => { setError(''); setPlanRetry(n => n + 1); setConfigRetry(n => n + 1) }}>Retry checks</Button>}
            </p>
          ) : null}

          {phase === 'items' ? (
            <ItemsStep
              items={draft.items}
              prices={prices}
              inventory={inventory}
              marketPieces={stock?.rows ?? undefined}
              availablePieces={availablePieces}
              stockLoading={!stock}
              stockError={stock?.error ?? ''}
              stockReady={Boolean(prices)}
              unavailable={unavailable}
              onRetryStock={() => setStockRetry(value => value + 1)}
              onAddCustom={() => addItem()}
              onAddFinished={addFinishedItem}
              onSelectPiece={selectPiece}
              onChangePiece={changePiece}
              onRemove={removeItem}
              onToggleName={toggleName}
              onColor={setColor}
              onFinish={(item, finish) => patchItem(item.id, { finish })}
              onSize={setSize}
              showSizeErrors={sizeErrors}
              onDuration={setDuration}
              onStaffNote={(item, staffNote) => patchItem(item.id, { staffNote })}
              onContinue={() => {
                if (!draft.items.length) return
                if (!prices || configError) { setError('Prices and stock are still loading. Wait a moment or tap Try again.'); return }
                if (unavailable.length) {
                  const id = unavailable[0].marketOrnamentId
                  setError(id ? `${marketOrnamentLabel(id)} is unavailable. Change the piece or remove it.` : 'Choose a numbered piece for each finished ornament.')
                  return
                }
                const duplicatePiece = duplicateMarketPiece(draft.items)
                if (duplicatePiece) {
                  setError(`${marketOrnamentLabel(duplicatePiece)} is already in this sale. Remove the duplicate or choose another piece.`)
                  return
                }
                if (draft.items.some(item => item.kind === 'finished') && !stock?.rows) {
                  setError(stock?.error ? 'Could not check ready ornaments. Tap Try again in the piece list.' : 'Checking ready ornaments. Try again in a moment.')
                  return
                }
                if (draft.items.some(item => item.kind === 'custom' && !item.size)) {
                  setSizeErrors(true)
                  setError('Choose Big 10 cm or Medium 8 cm for each custom ornament.')
                  return
                }
                const shortage = draft.items.find(item => item.kind === 'custom' &&
                  draft.items.filter(other => other.kind === 'custom' && other.color === item.color && other.finish === item.finish && other.size === item.size).length >
                    remainingStock(inventory, [], 'custom', item.color, item.finish, undefined, item.size))
                if (shortage) { setError(`Out of stock: ${shortage.finish} ${shortage.color} ${sizeLabel(shortage.size ?? 'big')} ornaments. Reduce the quantity or choose another combination.`); return }
                setPhase('delivery')
              }}
            />
          ) : null}

          {phase === 'delivery' ? (
            <>
              {draft.items.length > 1 ? (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={draft.differentPickups || mixed}
                    onChange={(e) => {
                      const nextDifferent = e.target.checked || mixed
                      setSuggestions({})
                      setDraft((current) => {
                        if (nextDifferent || !current.items.length) return { ...current, differentPickups: nextDifferent }
                        return {
                          ...current,
                          differentPickups: false,
                          items: syncSharedDelivery(current.items, {
                            currentDate, nowHour, firstPaintDate, days, markets, agendaDays, activeMarket, seasonEnd,
                          }),
                        }
                      })
                    }}
                  />
                  Different pickup times
                </label>
              ) : null}

              {deliveryItems.map((item) => {
                const shared = !(draft.differentPickups || mixed)
                const paintItems = shared ? draft.items.filter((row) => row.kind === 'custom') : item.kind === 'custom' ? [item] : []
                return (
                  <DeliveryCard
                    key={item.id}
                    item={item}
                    title={shared && draft.items.length > 1 ? 'Whole order' : itemLabel(item, draft.items.findIndex((row) => row.id === item.id))}
                    shared={shared && draft.items.length > 1}
                    marketPieces={stock?.rows ?? undefined}
                    allItems={draft.items}
                    paintItems={paintItems}
                    markets={markets}
                    marketDays={marketDays}
                    activeMarket={activeMarket}
                    agendaDays={agendaDays}
                    paintingDays={paintingDays}
                    nowHour={nowHour}
                    currentDate={currentDate}
                    firstPaintDate={firstPaintDate}
                    today={today}
                    gabyAway={gabyAway}
                    shippingFee={prices?.shippingFee ?? 5}
                    postQuote={postQuote}
                    postQuoteLoading={postQuoteLoading}
                    hasCustom={hasCustom}
                    finishedWithCustom={finishedWithCustom}
                    canFinishedUsePost={canFinishedUsePost}
                    suggestions={suggestions}
                    freeSlotsDays={freeSlotsView?.days ?? []}
                    freeSlotsToday={freeSlotsToday}
                    freeSlotsNowHour={freeSlotsNowHour}
                    freeSlotsLoading={freeSlotsLoading}
                    freeSlotsError={freeSlotsError}
                    lastPostPaintDate={freeSlotsData?.list.postCutoff?.lastPaintDate ?? null}
                    makeRoomBusy={makeRoomBusy}
                    makeRoomError={makeRoomError}
                    slotTaken={Boolean(error && /hour is taken|overlap/i.test(error))}
                    onModeChange={() => { setError(''); setMakeRoomError('') }}
                    onDelivery={(delivery) => patchDelivery(item.id, delivery)}
                    onPlace={placeOnBoard}
                    onChangeSlot={changeSlot}
                    onPaintMode={setPaintMode}
                    onPickFreeSlot={pickFreeSlot}
                    onRefreshFreeSlots={() => setFreeSlotsRetry(n => n + 1)}
                    onMakeRoomToday={(targets) => void makeRoomToday(targets)}
                  />
                )
              })}

              {!order && listTotal != null ? (
                <SalePriceCard
                  listTotal={listTotal}
                  value={draft.chargedTotal}
                  stale={discountStale}
                  onChange={(chargedTotal) => setDraft(current => ({ ...current, chargedTotal, chargedForList: chargedTotal == null ? undefined : listTotal }))}
                />
              ) : null}

              {onlyFinished ? (
                <div className={`${styles.card} ${styles.payCard}`}>
                  <InsetNote><p>No customer form is needed for ready-made ornaments.</p></InsetNote>
                  <SalePaymentFields state={payState} onState={setPayState} method={payMethod} onMethod={setPayMethod} deposit={depositAmount} onDeposit={setDepositAmount} total={order?.total ?? saleTotal ?? 0} />

                </div>
              ) : null}

              {onlyFinished && payState !== 'unpaid' && !payMethod ? <p>Choose cash or card before saving.</p> : null}
              {missingSize && !order ? <p role="alert">Choose Big or Medium for each personalised ornament: go Back to items.</p> : null}
              <StaffActions className={styles.actions} total={order?.total ?? saleTotal} totalLabel={discounted ? 'Total · discounted' : 'Total'}>
                <Button
                  tone="staff"
                  size="lg"
                  disabled={busy || !prices || Boolean(configError) || !draft.items.length || (hasPost && postQuote?.available === false) || draft.items.some(item => item.kind === 'custom' && (item.paintStart == null || (item.delivery.mode === 'market' && (!item.delivery.marketDayId || item.delivery.pickupHour == null)) || !paintFitsHandoff(item, item.delivery) || Boolean(paintingAtOtherMarket(item, agendaDays, currentDate)))) || draft.items.some(item => isPickupInPast(item.delivery, currentDate, nowHour)) || (onlyFinished && payState !== 'unpaid' && !payMethod) || (onlyFinished && payState === 'deposit' && !validDeposit(depositAmount, saleTotal ?? 0)) || (draft.chargedTotal != null && !discounted && !order) || missingSize}
                  onClick={() => void continueFromDelivery()}
                >
                  {busy ? 'Saving…' : onlyFinished ? 'Done' : 'Continue'}
                </Button>
                <Button tone="staff" variant="ghost" disabled={Boolean(order)} onClick={() => setPhase('items')}>
                  Back to items
                </Button>
              </StaffActions>
            </>
          ) : null}

          {order && ['customer', 'done'].includes(phase) ? (
            <div className={styles.afterOrder}>
              {hasCustom ? (
                <CustomerDetailsCard
                  orderId={order.id}
                  formToken={order.formToken}
                  customer={bundleCustomer}
                  items={bundleItems}
                  needsAddress={bundleNeedsAddress}
                  address={bundleAddress}
                  fromPath="/staff/sales/new"
                  editable={!(bundleOrder?.handedOver || bundleOrder?.status === 'CANCELLED')}
                  headingId="sale-customer-details"
                />
              ) : null}

              {hasCustom && phase === 'customer' ? (
                <fieldset className={styles.choiceSet}>
                  <legend>How does the customer pay?</legend>
                  <div className={styles.payChoices} data-chosen={payChoice ? 'true' : undefined}>
                    <label className={styles.payChoice}>
                      <input
                        type="radio"
                        name="sale-pay-how"
                        value="here"
                        checked={payChoice === 'here'}
                        onChange={() => { setError(''); setOnlineError(''); setDraft(current => ({ ...current, payChoice: 'here' })) }}
                      />
                      <span className={styles.choiceIcon} data-kind="here" aria-hidden="true"><CashChoiceIcon /></span>
                      <span><strong>Here</strong><small>Cash or card</small></span>
                    </label>
                    <label className={styles.payChoice}>
                      <input
                        type="radio"
                        name="sale-pay-how"
                        value="link"
                        checked={payChoice === 'link'}
                        onChange={() => { setError(''); setOnlineError(''); setDraft(current => ({ ...current, payChoice: 'link' })) }}
                      />
                      <span className={styles.choiceIcon} data-kind="link" aria-hidden="true"><SendChoiceIcon /></span>
                      <span><strong>Send link</strong><small>Online</small></span>
                    </label>
                  </div>
                </fieldset>
              ) : null}

              {hasCustom && payChoice === 'here' && currentNeedsForm ? (
                <section className={`${styles.card} ${styles.qrCard}`} aria-labelledby="sale-qr-heading">
                  <div className={styles.qrBox}>
                    <QrCode value={formUrl} />
                  </div>
                  <div className={styles.qrInfo}>
                    <h2 id="sale-qr-heading">Customer fills the rest</h2>
                    <p className={styles.muted}>Missing: {missingDetailsText(currentMissing, bundleItems)}.</p>
                  </div>
                </section>
              ) : null}

              {hasCustom && phase === 'customer' && payChoice === 'here' ? (
                <>
                  <div className={`${styles.card} ${styles.panel}`}>
                    <SalePaymentFields
                      state={payState}
                      onState={next => {
                        setPayState(next)
                        if (next === 'deposit' && !isValidDeposit(depositAmount, order.total)) setDepositAmount(defaultDeposit(order.total))
                      }}
                      method={payMethod}
                      onMethod={setPayMethod}
                      deposit={depositAmount}
                      onDeposit={setDepositAmount}
                      total={order.total}
                    />
                  </div>
                  <StaffActions className={styles.actions} total={order.total}>
                    <Button
                      tone="staff"
                      size="lg"
                      disabled={busy || (payState !== 'unpaid' && !payMethod) || (payState === 'deposit' && !validDeposit(depositAmount, order.total))}
                      onClick={() => void recordPayment(payState)}
                    >
                      {busy
                        ? 'Saving…'
                        : payState === 'unpaid'
                          ? 'Leave unpaid'
                          : payState === 'deposit'
                            ? `Mark deposit · ${validDeposit(depositAmount, order.total) ? formatEur(depositValue(depositAmount, order.total), 'en') : '—'}`
                            : `Mark paid · ${formatEur(order.total, 'en')}`}
                    </Button>
                  </StaffActions>
                </>
              ) : null}

              {hasCustom && phase === 'customer' && payChoice === 'link' ? (
                <>
                  <div className={`${styles.card} ${styles.panel}`}>
                    <div className={styles.part}>
                      <SegmentedControl
                        legend="Online payment"
                        name="sale-online-mode"
                        value={onlineMode}
                        onChange={next => {
                          setOnlineMode(next)
                          setOnlineError('')
                          if (next === 'deposit' && !isValidDeposit(onlineDeposit, order.total)) setOnlineDeposit(defaultDeposit(order.total))
                        }}
                        options={[
                          { value: 'full', label: `Full · ${formatEur(order.total, 'en')}` },
                          { value: 'deposit', label: 'Deposit' },
                        ]}
                      />
                      {onlineMode === 'deposit' ? (
                        <Field
                          label="Deposit (€)"
                          htmlFor="sale-online-deposit"
                          hint={`${balanceLabel(bundleNeedsAddress)} · ${onlineDueValid && onlineDue != null ? formatEur(Math.round((order.total - onlineDue) * 100) / 100, 'en') : '—'}`}
                          error={onlineDueValid ? undefined : 'Enter an amount greater than zero and less than the total.'}
                        >
                          <input
                            id="sale-online-deposit"
                            inputMode="decimal"
                            autoComplete="off"
                            value={onlineDeposit}
                            onChange={event => { setOnlineDeposit(event.target.value); setOnlineError('') }}
                          />
                        </Field>
                      ) : null}
                    </div>
                    <div className={styles.part}>
                      <h3>Link</h3>
                      <div className={styles.linkInfo}>
                        <p className={styles.statusLine}>{currentNeedsForm ? 'Form, then payment' : 'Payment only'}</p>
                        {currentNeedsForm ? (
                          <p className={styles.muted}>Missing: {missingDetailsText(currentMissing, bundleItems)}.</p>
                        ) : currentMissing.includes('email') ? (
                          <p className={styles.muted}>Stripe asks for the e-mail.</p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  {onlineError ? <p className={styles.err} role="alert">{onlineError}</p> : null}
                  <StaffActions
                    className={styles.actions}
                    total={onlineDueValid && onlineDue != null ? onlineDue : null}
                    totalLabel={onlineMode === 'deposit' ? 'Deposit online' : 'Pays online'}
                  >
                    <Button
                      tone="staff"
                      size="lg"
                      disabled={busy || !onlineDueValid}
                      onClick={() => void sendOnlinePayment('whatsapp')}
                    >
                      {busy ? 'Requesting…' : 'Send on WhatsApp'}
                    </Button>
                    <Button
                      tone="staff"
                      variant="secondary"
                      disabled={busy || !onlineDueValid}
                      onClick={() => void sendOnlinePayment('copy')}
                    >
                      {copied ? 'Link copied' : 'Copy link'}
                    </Button>
                  </StaffActions>
                </>
              ) : null}

              {hasCustom && phase === 'customer' ? (
                <Button tone="staff" variant="ghost" disabled={busy} onClick={() => openChangeDate()}>
                  Change date
                </Button>
              ) : null}

              {phase === 'done' && (onlyFinished || payChoice !== 'link') ? (
                <>
                  <div className={styles.doneCard} role="status">
                    <span aria-hidden="true"><CheckBadgeIcon /></span>
                    <div>
                      <strong>{order.code} · {formatEur(order.total, 'en')}</strong>
                      {paidNote ? <p>{paidNote}</p> : null}
                      {mixedHandedNote ? <p>{mixedHandedNote}</p> : null}
                      {paidAmount != null && paidAmount > 0 && balanceDue != null && balanceDue > 0 ? (
                        <p className={styles.balance}>Balance due · {formatEur(balanceDue, 'en')}</p>
                      ) : null}
                    </div>
                  </div>
                  <StaffActions
                    className={styles.actions}
                    total={balanceDue != null && paidAmount != null && balanceDue > 0 ? balanceDue : order.total}
                    totalLabel={paidAmount == null || paidAmount === 0 ? 'Total' : balanceDue === 0 ? 'Total · paid' : 'Balance due'}
                  >
                    <Button tone="staff" size="lg" onClick={startOver}>New sale</Button>
                    <ButtonLink to={`/staff/orders/${order.id}`} state={{ from: '/staff/sales/new' }} tone="staff" variant="secondary">
                      Open order
                    </ButtonLink>
                  </StaffActions>
                </>
              ) : null}

              {phase === 'done' && hasCustom && payChoice === 'link' ? (() => {
                const livePaid = bundleOrder?.paymentState === 'paid'
                const liveDeposit = bundleOrder?.paymentState === 'deposit' && !bundleOrder.onlinePayment
                const liveWaiting = !livePaid && !liveDeposit && Boolean(bundleOrder?.onlinePayment ?? sentInfo)
                const amount = bundleOrder?.onlinePayment?.amountDue ?? sentInfo?.amount ?? order.total
                const mode = bundleOrder?.onlinePayment?.mode ?? sentInfo?.mode ?? onlineMode
                const paidNow = bundleOrder?.amountPaid ?? 0
                const heading = livePaid
                  ? `Paid online · ${formatEur(paidNow || order.total, 'en')}`
                  : liveDeposit
                    ? `Deposit paid online · ${formatEur(paidNow, 'en')}`
                    : liveWaiting
                      ? `Waiting for payment · ${formatEur(amount, 'en')}`
                      : 'Online payment stopped'
                const rest = Math.max(0, Math.round((order.total - amount) * 100) / 100)
                return (
                  <>
                    <div className={styles.doneCard} role="status">
                      <span aria-hidden="true" data-waiting={liveWaiting ? 'true' : undefined}>
                        {livePaid || liveDeposit ? <CheckBadgeIcon /> : <ClockBadgeIcon />}
                      </span>
                      <div>
                        <strong>{heading}</strong>
                        {sentInfo ? (
                          <p><StaffText>{`${order.code} · ${mode === 'deposit' ? 'Deposit' : 'Full'} · ${sentInfo.via} at ${sentInfo.time}`}</StaffText></p>
                        ) : null}
                        {liveWaiting && mode === 'deposit' && rest > 0 ? (
                          <p className={styles.balance}>{balanceLabel(bundleNeedsAddress)} · {formatEur(rest, 'en')}</p>
                        ) : null}
                      </div>
                    </div>
                    <StaffActions
                      className={styles.actions}
                      total={liveWaiting ? amount : order.total}
                      totalLabel={liveWaiting ? 'Waiting for payment' : 'Total'}
                    >
                      <Button tone="staff" size="lg" onClick={startOver}>New sale</Button>
                      <ButtonLink to={`/staff/orders/${order.id}`} state={{ from: '/staff/sales/new' }} tone="staff" variant="secondary">
                        Open order
                      </ButtonLink>
                      {liveWaiting ? (
                        <Button tone="staff" variant="ghost" onClick={copyCustomerLink}>
                          {copied ? 'Link copied' : 'Copy link'}
                        </Button>
                      ) : null}
                    </StaffActions>
                  </>
                )
              })() : null}
            </div>
          ) : null}
        </div>
        {draft.items.length > 0 && <OrderSummaryPanel prices={prices} items={draft.items} markets={markets} days={days} marketPieces={stock?.rows ?? undefined} postQuote={postQuote} orderCode={order?.code} showHandoff={phase !== 'items'} chargedTotal={discounted ? draft.chargedTotal : undefined} />}
      </div>
    </section>
  )
}

/** Today's automatic painting limit is used up (or painting is closed): a same-day pickup cannot be planned. */
function todayPaintingFull(paintingDays: PaintingDay[], today?: MarketDay, neededCount = 1): PaintingDay | null {
  const rule = today ? paintingDays.find(row => row.date === today.date) : undefined
  return rule && (!rule.open || rule.booked + neededCount > rule.maxPaintings) ? rule : null
}

function CustomMinutesField({
  item,
  onDuration,
}: {
  item: DraftItem
  onDuration: (item: DraftItem, preset: DurationPreset, customMinutes?: number) => void
}) {
  const [text, setText] = useState(String(item.durationMinutes))
  const [lastItem, setLastItem] = useState({ id: item.id, minutes: item.durationMinutes })
  if (lastItem.id !== item.id || lastItem.minutes !== item.durationMinutes) {
    setLastItem({ id: item.id, minutes: item.durationMinutes })
    setText(String(item.durationMinutes))
  }

  function commit(raw: string) {
    const minutes = clampPaintMinutes(Number.parseInt(raw, 10))
    setText(String(minutes))
    onDuration(item, 'custom', minutes)
  }

  return (
    <Field label="Minutes" htmlFor={`minutes-${item.id}`} hint="How long will this ornament take?">
      <div className={styles.minsRow}>
        <Button tone="staff" variant="secondary" aria-label="15 minutes less" disabled={item.durationMinutes <= MIN_PAINT_MINUTES} onClick={() => commit(String(item.durationMinutes - PAINT_STEP_MINUTES))}>−</Button>
        <input
          id={`minutes-${item.id}`}
          type="number"
          min={MIN_PAINT_MINUTES}
          max={MAX_PAINT_MINUTES}
          inputMode="numeric"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={(event) => commit(event.target.value)}
        />
        <Button tone="staff" variant="secondary" aria-label="15 minutes more" disabled={item.durationMinutes >= MAX_PAINT_MINUTES} onClick={() => commit(String(item.durationMinutes + PAINT_STEP_MINUTES))}>+</Button>
      </div>
    </Field>
  )
}

/** Optional staff-only note for one ornament; sent with the sale, never shown to the customer. */
function StaffNoteField({ item, className, onChange }: { item: DraftItem; className?: string; onChange: (item: DraftItem, note: string) => void }) {
  return (
    <Field label="Staff note (optional)" htmlFor={`staff-note-${item.id}`} hint="Only staff see this note." className={className}>
      <textarea id={`staff-note-${item.id}`} value={item.staffNote ?? ''} maxLength={STAFF_NOTE_MAX} rows={2} onChange={event => onChange(item, event.target.value)} />
    </Field>
  )
}

function SaleKindIcon({ kind }: { kind: DraftItem['kind'] }) {
  return (
    <svg className={styles.saleKindIcon} data-kind={kind} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M10 9V6h6v3m-3-3V3" />
      <circle cx="13" cy="18" r="9" />
      {kind === 'custom' ? (
        <path fill="var(--sale-icon-surface)" d="m19 17 8-9a1.4 1.4 0 0 1 2 2l-7 10m-3-3 3 3c0 4-4 7-9 7 2-2 1-5 3-8a4 4 0 0 1 3-2Z" />
      ) : (
        <g>
          <path fill="var(--sale-icon-surface)" d="M19 14h6l5 5-6 6-5-5Z" />
          <circle cx="22" cy="17" r="1" fill="currentColor" stroke="none" />
        </g>
      )}
    </svg>
  )
}

function ItemsStep({
  items,
  prices,
  inventory,
  marketPieces,
  availablePieces,
  stockLoading,
  stockError,
  stockReady,
  unavailable,
  onRetryStock,
  onAddCustom,
  onAddFinished,
  onSelectPiece,
  onChangePiece,
  onRemove,
  onToggleName,
  onColor,
  onFinish,
  onSize,
  showSizeErrors,
  onDuration,
  onStaffNote,
  onContinue,
}: {
  prices: Pricing | null
  inventory: InventoryItem[]
  marketPieces?: MarketOrnament[]
  availablePieces: MarketOrnament[]
  stockLoading: boolean
  stockError: string
  stockReady: boolean
  items: DraftItem[]
  unavailable: DraftItem[]
  onRetryStock: () => void
  onAddCustom: () => void
  onAddFinished: () => void
  onSelectPiece: (itemId: string, pieceId: string) => void
  onChangePiece: (itemId: string) => void
  onRemove: (id: string) => void
  onToggleName: (item: DraftItem) => void
  onColor: (item: DraftItem, color: OrnamentColor) => void
  onFinish: (item: DraftItem, finish: import('../../domain/types').CustomFinish) => void
  onSize: (item: DraftItem, size: OrnamentSize) => void
  /** After a Continue with a missing size, each custom card without one says so. */
  showSizeErrors: boolean
  onDuration: (item: DraftItem, preset: DurationPreset, customMinutes?: number) => void
  onStaffNote: (item: DraftItem, note: string) => void
  onContinue: () => void
}) {
  const customSoldOut = stockReady && !firstAvailableCustom(inventory, items)
  return (
    <>
      {items.length === 0 ? (
        <div className={styles.startChoices}>
          <Button tone="staff" variant="choice" size="lg" onClick={onAddCustom}>
            <SaleKindIcon kind="custom" />
            <span><strong>+ Add custom ornament</strong><small>{customSoldOut ? 'Sold out · update Stock first' : "Painted from the customer's photos"}</small></span>
          </Button>
          <Button tone="staff" variant="choice" size="lg" onClick={onAddFinished}>
            <SaleKindIcon kind="finished" />
            <span><strong>+ Add finished product</strong><small>Choose a numbered ornament</small></span>
          </Button>
        </div>
      ) : (
        <>
          {items.map((item, index) => {
            const priceText = !prices ? 'Price unavailable' : item.kind === 'custom' && !item.size ? 'Choose size' : formatEur(itemCost(item.kind, item.withName, prices, item.size), 'en')
            if (item.kind === 'finished' && item.marketOrnamentId) {
              const pieceId = item.marketOrnamentId
              const piece = marketPieces?.find(row => row.id === pieceId)
              const parts = marketOrnamentParts(pieceId)
              const shortSpec = marketPieceShortSpec(pieceId)
              return (
                <article key={item.id} className={styles.card}>
                  <div className={styles.finishedRow}>
                    <MarketPiecePhoto
                      id={pieceId}
                      piece={piece}
                      probeUploaded={!marketPieces}
                      className={styles.salePhoto}
                      alt={`Ornament ${pieceId}`}
                    />
                    <div className={styles.finishedBody}>
                      <div className={styles.cardHead}>
                        <h3 className={styles.pieceHeading} aria-label={`${marketOrnamentLabel(pieceId)} · ${priceText}`}>
                          <span className={styles.pieceCode}>{pieceId}</span>
                          <span className={styles.piecePrice}>{priceText}</span>
                        </h3>
                        <Button tone="staff" variant="ghost" onClick={() => onRemove(item.id)}>
                          Remove
                        </Button>
                      </div>
                      {shortSpec ? (
                        <p className={styles.pieceSpec}>
                          {parts ? <span className={styles.swatchDot} style={{ background: parts.color.swatch }} aria-hidden="true" /> : null}
                          <StaffText>{shortSpec}</StaffText>
                        </p>
                      ) : null}
                      {unavailable.includes(item) && <p className={styles.soldOut}>Piece no longer available.</p>}
                      <div className={styles.pieceActions}>
                        <Button tone="staff" variant="secondary" onClick={() => onChangePiece(item.id)}>
                          Change piece
                        </Button>
                      </div>
                    </div>
                  </div>
                  <StaffNoteField item={item} className={styles.staffNoteField} onChange={onStaffNote} />
                </article>
              )
            }
            return (
              <article key={item.id} className={styles.card}>
                <div className={styles.cardHead}>
                  <h3>
                    <StaffText>{`${itemLabel(item, index)} · ${priceText}`}</StaffText>
                  </h3>
                  <Button tone="staff" variant="ghost" onClick={() => onRemove(item.id)}>
                    Remove
                  </Button>
                </div>
                {item.slotLocked && slotLabel(item) ? (
                  <p className={styles.lead}>Paint {slotLabel(item)} (from the board)</p>
                ) : null}
                {item.kind === 'custom' ? (() => {
                  // Hints show what is left for this ornament after the other ornaments in the draft.
                  const comboLeft = stockReady ? remainingStock(inventory, items, 'custom', item.color, item.finish, item.id, item.size) : 1
                  const soldOut = comboLeft === 0 && !firstAvailableCustom(inventory, items, item.id, item.size)
                  return <>
                    {/* Size first: it sets the price. No default, so every personalised sale is a deliberate choice. */}
                    <SegmentedControl
                      legend="Size"
                      name={`size-${item.id}`}
                      value={item.size ?? null}
                      onChange={(size) => onSize(item, size)}
                      options={ORNAMENT_SIZES.map(size => {
                        // Bases are counted per size: a size with no base left in any colour cannot be sold.
                        const left = stockReady ? remainingSize(inventory, items, size, item.id) : 1
                        const price = prices ? formatEur(customBasePrice(size, prices), 'en') : undefined
                        return { value: size, label: sizeLabel(size), hint: left === 0 ? [price, 'Sold out'].filter(Boolean).join(' · ') : price, disabled: left === 0 }
                      })}
                    />
                    {showSizeErrors && !item.size ? <p className={styles.soldOut} role="alert">Choose a size.</p> : null}
                    <label className={styles.check}>
                      <input type="checkbox" aria-describedby={`name-hint-${item.id}`} checked={item.withName} onChange={() => onToggleName(item)} />
                      {`Name on the back · +${prices ? formatEur(prices.nameExtra, 'en') : 'price unavailable'}`}
                    </label>
                    <p className={styles.hint} id={`name-hint-${item.id}`}>The customer types the name in the form.</p>
                    {soldOut ? <p className={styles.soldOut} role="status">{item.size ? `Sold out: no ${sizeLabel(item.size)} bases left. Choose the other size, update Stock or remove this ornament.` : 'Sold out: no unpainted bases left. Update Stock or remove this ornament.'}</p> : null}
                    <SegmentedControl
                      legend="Colour"
                      name={`colour-${item.id}`}
                      value={soldOut ? null : item.color}
                      onChange={(color) => onColor(item, color)}
                      options={(['red', 'green', 'beige'] as const).map(color => { const left = remainingColor(inventory, items, color, item.id, item.size); return { value: color, color, label: color[0].toUpperCase() + color.slice(1), hint: stockReady ? stockLabel(left) : undefined, disabled: stockReady && left === 0 } })}
                    />
                    <SegmentedControl legend="Finish" help={<HelpTip label="Explain finishes">Shiny reflects light. Matte has no glossy reflection. Stock refers to unpainted bases.</HelpTip>} name={`finish-${item.id}`} value={soldOut ? null : item.finish ?? 'shiny'} onChange={finish => onFinish(item, finish)} options={(['shiny', 'matte'] as const).map(finish => { const left = remainingStock(inventory, items, 'custom', item.color, finish, item.id, item.size); return { value: finish, label: finish === 'shiny' ? 'Shiny' : 'Matte', hint: stockReady ? stockLabel(left) : undefined, disabled: stockReady && left === 0 } })} />
                    <SegmentedControl
                      legend="Paint time"
                      name={`duration-${item.id}`}
                      value={item.durationPreset}
                      onChange={(preset) => onDuration(item, preset)}
                      options={DURATION_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                    />
                    {item.durationPreset === 'custom' ? <CustomMinutesField item={item} onDuration={onDuration} /> : null}
                    <StaffNoteField item={item} onChange={onStaffNote} />
                  </>
                })() : (
                  <MarketOrnamentPicker
                    pieces={availablePieces}
                    loading={stockLoading}
                    error={stockError}
                    onRetry={onRetryStock}
                    onPick={(pieceId) => onSelectPiece(item.id, pieceId)}
                  />
                )}
              </article>
            )
          })}
          <div className={styles.addRow}>
            <Button tone="staff" variant="secondary" size="lg" onClick={onAddCustom}>
              <SaleKindIcon kind="custom" />
              + Add custom
            </Button>
            <Button tone="staff" variant="secondary" size="lg" onClick={onAddFinished}>
              <SaleKindIcon kind="finished" />
              + Add finished
            </Button>
          </div>
          <StaffActions className={styles.actions} total={!prices ? null : items.some(item => item.kind === 'custom' && !item.size) ? 'choose-size' : draftTotal(items, prices)}>
            <Button tone="staff" size="lg" onClick={onContinue}>
              Continue
            </Button>
          </StaffActions>
        </>
      )}
    </>
  )
}

function DeliveryCard({
  item,
  title,
  shared = false,
  marketPieces,
  allItems,
  paintItems,
  markets,
  marketDays,
  activeMarket,
  agendaDays,
  paintingDays,
  nowHour,
  currentDate,
  firstPaintDate,
  today,
  gabyAway,
  shippingFee,
  postQuote,
  postQuoteLoading,
  hasCustom,
  finishedWithCustom,
  canFinishedUsePost,
  suggestions,
  freeSlotsDays,
  freeSlotsToday,
  freeSlotsNowHour,
  freeSlotsLoading,
  freeSlotsError,
  lastPostPaintDate,
  makeRoomBusy,
  makeRoomError,
  slotTaken,
  onDelivery,
  onModeChange,
  onPlace,
  onChangeSlot,
  onPaintMode,
  onPickFreeSlot,
  onRefreshFreeSlots,
  onMakeRoomToday,
}: {
  item: DraftItem
  title: string
  shared?: boolean
  marketPieces?: MarketOrnament[]
  allItems: DraftItem[]
  paintItems: DraftItem[]
  markets: Market[]
  marketDays: MarketDay[]
  activeMarket: Market | null
  agendaDays: AgendaDay[]
  paintingDays: PaintingDay[]
  nowHour: number
  currentDate: string
  firstPaintDate: string
  today?: MarketDay
  gabyAway?: Market
  shippingFee: number
  postQuote: ShippingQuote | null
  postQuoteLoading: boolean
  hasCustom: boolean
  finishedWithCustom: boolean
  canFinishedUsePost: boolean
  suggestions: Record<string, CapacityResult>
  freeSlotsDays: readonly import('../../lib/freeSlots').FreeSlotsDay[]
  freeSlotsToday: string
  freeSlotsNowHour: number
  freeSlotsLoading: boolean
  freeSlotsError: string
  lastPostPaintDate: string | null
  makeRoomBusy: boolean
  makeRoomError: string
  slotTaken?: boolean
  onModeChange: () => void
  onDelivery: (delivery: DraftItem['delivery']) => void
  onPlace: (item: DraftItem) => void
  onChangeSlot: (item: DraftItem) => void
  onPaintMode: (item: DraftItem, mode: 'auto' | 'free') => void
  onPickFreeSlot: (itemId: string, slot: { date: string; startHour: number; endHour: number }) => void
  onRefreshFreeSlots: () => void
  onMakeRoomToday: (items: DraftItem[]) => void
}) {
  const showPaint = paintItems.length > 0
  const [activePaintId, setActivePaintId] = useState<string>(() => paintItems[0]?.id ?? item.id)
  const currentPaintItem = paintItems.find(row => row.id === activePaintId) ?? paintItems[0] ?? item
  const suggestion = suggestions[currentPaintItem.id]
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const todayIsMarket = Boolean(today && marketDays.some(day => day.id === today.id))
  const unlockedPaintCount = paintItems.filter(row => !row.slotLocked).length
  const todayFull = showPaint && todayIsMarket ? todayPaintingFull(paintingDays, today, Math.max(1, unlockedPaintCount)) : null
  const away = showPaint ? gabyAway : undefined
  const lockedDate = latestLockedPaintDate(paintItems)
  const anyLockedNotToday = paintItems.some(row => row.slotLocked && row.paintDate && row.paintDate !== currentDate)
  const allPaintLocked = showPaint && paintItems.every(row => row.slotLocked)
  const todayValidHours = today ? validMarketPickupHours(today, paintItems, currentDate, nowHour) : []
  const todayCanPickup = Boolean(todayIsMarket && !away && !anyLockedNotToday && todayValidHours.length > 0)
  const todayBlockedFull = Boolean(todayFull && !allPaintLocked)
  const needsOtherDay = Boolean((todayBlockedFull || away) && item.delivery.mode === 'market' && !item.delivery.pickupDate)
  const unavailablePickup = showPaint && item.delivery.mode === 'market' && item.delivery.pickupDate
    && !paintDatesForPickup(item.delivery.pickupDate, item.delivery.marketId, firstPaintDate, agendaDays, currentDate).length
  useEffect(() => {
    if (unavailablePickup) onDelivery(marketPickup(nextMarketPickup(marketDays, firstPaintDate, agendaDays, currentDate, nowHour, today?.marketId)))
  }, [unavailablePickup, firstPaintDate, currentDate, nowHour, today?.marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  // When today cannot take another painting, go straight to the market-day choice instead of a dead end.
  useEffect(() => { if (needsOtherDay) setDatePickerOpen(true) }, [needsOtherDay])
  // Capacity can arrive after the draft picked today: release that unplannable choice once (a board placement stays).
  const staleToday = Boolean(!away && todayBlockedFull && item.delivery.mode === 'market' && item.delivery.pickupDate === today?.date && !item.slotLocked)
  useEffect(() => {
    if (staleToday) onDelivery({ ...item.delivery, pickupDate: undefined, marketDayId: undefined, pickupHour: null, manualDay: false })
  }, [staleToday]) // eslint-disable-line react-hooks/exhaustive-deps
  // If Make room today succeeded and selected Today, close the other-day picker.
  useEffect(() => {
    if (today && item.delivery.mode === 'market' && item.delivery.pickupDate === today.date && allPaintLocked) {
      setDatePickerOpen(false)
    }
  }, [today, item.delivery.mode, item.delivery.pickupDate, allPaintLocked])
  const isThisToday = Boolean(
    today && (item.delivery.marketDayId ? item.delivery.marketDayId === today.id : item.delivery.pickupDate === today.date),
  )
  const pickupWhen: 'today' | 'another_day' | 'post' | 'now' =
    item.kind === 'finished' && item.delivery.mode === 'now'
      ? 'now'
      : item.delivery.mode === 'post'
        ? 'post'
        : !todayCanPickup
          ? 'another_day'
          : (item.delivery.marketDayId || item.delivery.pickupDate) && !isThisToday
            ? 'another_day'
            : !todayBlockedFull || isThisToday
              ? 'today'
              : 'another_day'

  const pickupDay =
    (item.delivery.marketDayId ? marketDays.find((d) => d.id === item.delivery.marketDayId) : undefined) ??
    (today && item.delivery.pickupDate === today.date && todayCanPickup ? today : undefined) ??
    (item.delivery.pickupDate ? marketDays.find((d) => d.date === item.delivery.pickupDate) : undefined) ??
    (pickupWhen === 'today' ? today : undefined)

  const hours = pickupDay
    ? validMarketPickupHours(pickupDay, paintItems, currentDate, nowHour)
    : []
  // Ornaments the planner will place for this pickup; board-chosen ones count as busy time.
  const previewItems = paintItems.filter((row) => !row.slotLocked)
  const previewBusy = allItems.flatMap((row) => row.kind === 'custom' && !previewItems.includes(row) && row.paintDate && row.paintStart != null && row.paintEnd != null
    ? [{ date: row.paintDate, startHour: row.paintStart, endHour: row.paintEnd }]
    : [])
  // Agenda refreshes (another device booking or freeing time) re-run the preview.
  const agendaKey = agendaDays.map((day) => `${day.marketDay.date}:${day.slots.map((slot) => `${slot.block.id}@${slot.block.startHour}`).join(',')}`).join(';')
  // Only today needs Gaby at the pickup stall; a later day is painted where she is and carried over.
  const canPaintOnPickup = !paintingAwayToday(agendaDays, pickupDay?.date, pickupDay?.marketId, currentDate)
  const hourPreview = usePickupHourPreview(item.delivery.mode === 'market' && pickupDay && previewItems.length ? pickupDay : null,
    hours, previewItems, previewBusy, firstPaintDate, agendaKey, canPaintOnPickup)
  const [hintHour, setHintHour] = useState<number | null>(null)

  const chosenMarketId = item.delivery.mode === 'market'
    ? item.delivery.marketId ?? today?.marketId
    : today?.marketId
  const marketNameById = new Map(markets.map(m => [m.id, m.name]))
  const datesWithMultipleMarkets = new Set<string>()
  const seenMarketDates = new Set<string>()
  for (const d of marketDays) {
    if (seenMarketDates.has(d.date)) datesWithMultipleMarkets.add(d.date)
    else seenMarketDates.add(d.date)
  }
  const activeMarketId = activeMarket?.id ?? today?.marketId
  const includeOtherToday = !showPaint || (!todayCanPickup && paintItems.some(row => row.slotLocked && row.paintDate === currentDate))
  const dayChoices = marketDays
    .filter(d => d.date > currentDate || (includeOtherToday && d.date === currentDate && d.id !== today?.id))
    .filter(d => isMarketDayValidForItems(d, paintItems, currentDate, nowHour, firstPaintDate, agendaDays))
    .slice()
    .sort((a, b) =>
      a.date.localeCompare(b.date) ||
      (a.marketId === activeMarketId ? -1 : b.marketId === activeMarketId ? 1 : (marketNameById.get(a.marketId) ?? '').localeCompare(marketNameById.get(b.marketId) ?? '')),
    )
  const mixedMarkets = new Set(dayChoices.map((d) => d.marketId)).size > 1

  function capacityLabel(date: string): string {
    const agenda = agendaDays.find((row) => row.marketDay.date === date)
    if (!agenda) return 'Checking availability…'
    const rule = paintingDays.find(row => row.date === date)
    if (!rule) return `${agenda.slots.length} painting sessions scheduled`
    return rule.open ? `${rule.booked}/${rule.maxPaintings} paintings booked` : 'Painting closed'
  }

  function setMode(mode: DeliveryMode | 'today' | 'another_day') {
    onModeChange()
    if (mode === 'now') {
      setDatePickerOpen(false)
      onDelivery({
        mode: 'now',
        pickupDate: today?.date,
        marketDayId: today?.id,
        marketId: today?.marketId,
        pickupHour: null,
        manualDay: false,
      })
      return
    }
    if (mode === 'post') {
      setDatePickerOpen(false)
      if (item.delivery.mode !== 'post') {
        onDelivery({
          ...item.delivery,
          mode: 'post',
          pickupDate: undefined,
          marketDayId: undefined,
          marketId: undefined,
          pickupHour: null,
          manualDay: false,
        })
      }
      return
    }
    if (mode === 'today' && todayCanPickup && !todayBlockedFull) {
      setDatePickerOpen(false)
      onDelivery({
        mode: 'market',
        pickupDate: today?.date,
        marketDayId: today?.id,
        marketId: today?.marketId ?? chosenMarketId,
        pickupHour: null,
        manualDay: false,
      })
      return
    }
    setDatePickerOpen(true)
    if (item.delivery.mode !== 'market') onDelivery({ ...item.delivery, mode: 'market', pickupDate: undefined, marketDayId: undefined, marketId: today?.marketId, pickupHour: null, manualDay: false })
  }

  const slot = slotLabel(item)
  const showMarketOnSelected = Boolean(
    pickupDay && ((today?.marketId && pickupDay.marketId !== today.marketId) || datesWithMultipleMarkets.has(pickupDay.date)),
  )
  const pickupMarketName = pickupDay ? marketNameById.get(pickupDay.marketId) : undefined
  const postUnavailable = postQuote?.available === false
  const postWindowText = postQuote ? formatStaffPostWindow(postQuote) : null
  const postChoiceLabel = `Post (${formatStaffFeeTag(shippingFee)})`
  const pickupOptions = [
    ...(todayCanPickup ? [{ value: 'today' as const, label: todayBlockedFull ? 'Today · full' : 'Today', disabled: todayBlockedFull }] : []),
    { value: 'another_day' as const, label: 'Market day' },
    { value: 'post' as const, label: postChoiceLabel, disabled: postUnavailable },
  ]
  const finishedOptions = [
    { value: 'now' as const, label: 'Deliver now' },
    { value: 'market' as const, label: 'Market day' },
    ...(finishedWithCustom && hasCustom ? [{ value: 'post' as const, label: 'Post', disabled: !canFinishedUsePost }] : []),
  ]
  const showSelectedMarketDay = Boolean(
    item.delivery.mode === 'market' &&
    pickupDay &&
    (pickupWhen === 'another_day' || item.kind === 'finished'),
  )
  const canMakeRoomToday = Boolean(showPaint && todayIsMarket && !away && todayCanPickup && (!todayFull || todayFull.open) && item.delivery.mode !== 'post')
  const noTodayHoursFit = Boolean(pickupWhen === 'today' && hourPreview && previewItems.length > 0 && hours.every(hour => hourPreview[hour]?.ok === false))
  const noTodaySlotFound = Boolean(pickupWhen === 'today' && !slot && suggestion && !suggestion.ok)
  const anyMultiTodaySlotMissing = Boolean(pickupWhen === 'today' && paintItems.length > 1 && paintItems.some(row => !slotLabel(row) && suggestions[row.id] && !suggestions[row.id].ok))

  const cardFinishedItems = shared
    ? allItems.filter((row): row is DraftItem & { marketOrnamentId: string } => row.kind === 'finished' && Boolean(row.marketOrnamentId))
    : item.kind === 'finished' && item.marketOrnamentId
      ? [item as DraftItem & { marketOrnamentId: string }]
      : []

  return (
    <article className={styles.card}>
      {cardFinishedItems.length === 1 ? (() => {
        const pieceId = cardFinishedItems[0].marketOrnamentId
        const piece = marketPieces?.find(row => row.id === pieceId)
        const parts = marketOrnamentParts(pieceId)
        const shortSpec = marketPieceShortSpec(pieceId)
        return (
          <div className={styles.deliveryPiece}>
            <MarketPiecePhoto
              id={pieceId}
              piece={piece}
              probeUploaded={!marketPieces}
              className={styles.deliveryPhoto}
              alt={`Ornament ${pieceId}`}
            />
            <div className={styles.deliveryPieceMeta}>
              <h3 aria-label={title}>{pieceId}</h3>
              {shortSpec ? (
                <p className={styles.pieceSpec}>
                  {parts ? <span className={styles.swatchDot} style={{ background: parts.color.swatch }} aria-hidden="true" /> : null}
                  <StaffText>{shortSpec}</StaffText>
                </p>
              ) : null}
            </div>
          </div>
        )
      })() : (
        <>
          <h3><StaffText>{title}</StaffText></h3>
          {cardFinishedItems.length > 1 ? (
            <ul className={styles.deliveryPieces} aria-label="Selected ornaments">
              {cardFinishedItems.map(entry => {
                const piece = marketPieces?.find(row => row.id === entry.marketOrnamentId)
                const parts = marketOrnamentParts(entry.marketOrnamentId)
                const shortSpec = marketPieceShortSpec(entry.marketOrnamentId)
                return (
                  <li key={entry.id} className={styles.deliveryChip}>
                    <MarketPiecePhoto
                      id={entry.marketOrnamentId}
                      piece={piece}
                      probeUploaded={!marketPieces}
                      className={styles.deliveryPhoto}
                      alt={`Ornament ${entry.marketOrnamentId}`}
                    />
                    <div className={styles.deliveryPieceMeta}>
                      <strong>{entry.marketOrnamentId}</strong>
                      {shortSpec ? (
                        <span className={styles.pieceSpec}>
                          {parts ? <span className={styles.swatchDot} style={{ background: parts.color.swatch }} aria-hidden="true" /> : null}
                          <StaffText>{shortSpec}</StaffText>
                        </span>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : null}
        </>
      )}

      {item.kind === 'finished' ? (
        <SegmentedControl
          legend="Handover"
          name={`hand-${item.id}`}
          value={datePickerOpen ? 'market' : item.delivery.mode}
          onChange={(mode) => {
            if (mode === 'now') setMode('now')
            else if (mode === 'post') setMode('post')
            else setMode(todayIsMarket ? 'today' : 'another_day')
          }}
          options={finishedOptions}
        />
      ) : (
        <SegmentedControl
          legend="Pickup or delivery"
          name={`when-${item.id}`}
          value={datePickerOpen ? 'another_day' : pickupWhen === 'now' ? 'today' : pickupWhen}
          onChange={(value) => setMode(value)}
          options={pickupOptions}
        />
      )}

      {postUnavailable && item.kind === 'custom' ? (
        <p className={styles.postUnavailable} role="status">Arrives after 23 Dec — choose market pickup</p>
      ) : null}

      {item.delivery.mode === 'post' && !postUnavailable ? (
        item.kind === 'finished' ? (
          <p className={styles.hint}>Ships in the same Post parcel.</p>
        ) : (
          <p className={styles.postWindow} role="status">
            {postWindowText ? <StaffText>{postWindowText}</StaffText> : postQuoteLoading ? 'Checking Post dates…' : 'Post shipping'}
          </p>
        )
      ) : null}

      {away && !anyLockedNotToday && item.delivery.mode !== 'post' ? (
        <p className={styles.hint} role="status">Gaby is painting at {away.name} today.</p>
      ) : null}

      {!away && todayBlockedFull && todayCanPickup && item.delivery.mode !== 'post' ? (
        <div className={styles.makeRoomBlock}>
          <p className={styles.hint} role="status">
            {todayFull!.open ? `Today is full (${todayFull!.booked}/${todayFull!.maxPaintings} paintings booked).` : 'Painting is closed today.'} Automatic planning cannot add one: choose another market day, or place it on the board by hand.
          </p>
          {canMakeRoomToday ? (
            <Button tone="staff" size="lg" disabled={makeRoomBusy} onClick={() => onMakeRoomToday(paintItems)}>
              {makeRoomBusy ? 'Making room…' : 'Make room today'}
            </Button>
          ) : null}
          {makeRoomError ? <p className={styles.err} role="alert">{makeRoomError}</p> : null}
        </div>
      ) : null}

      {showSelectedMarketDay && pickupDay ? (
        <button
          type="button"
          className={styles.selectedDate}
          aria-expanded={datePickerOpen}
          aria-controls={`market-day-calendar-${item.id}`}
          onClick={() => setDatePickerOpen((open) => !open)}
        >
          <CalendarIcon />
          <span>
            <strong>{showMarketOnSelected && pickupMarketName ? `${pickupMarketName} · ${formatDateLabel(pickupDay.date)}` : formatDateLabel(pickupDay.date)}</strong>
            <small>{capacityLabel(pickupDay.date)}</small>
          </span>
          <ChevronIcon open={datePickerOpen} />
        </button>
      ) : null}

      {item.delivery.mode === 'market' && !pickupDay && !datePickerOpen ? (
        dayChoices.length ? (
          <Button tone="staff" variant="secondary" onClick={() => setDatePickerOpen(true)}>
            Choose market day
          </Button>
        ) : (
          <p className={styles.emptyDates} role="alert">
            {noMarketDaysMessage(marketDays.length > 0, Boolean(lockedDate))}
          </p>
        )
      ) : null}

      {datePickerOpen ? (
        <div
          className={styles.datePicker}
          id={`market-day-calendar-${item.id}`}
          onClick={event => {
            const input = (event.target as Element).closest('label')?.querySelector<HTMLInputElement>('input[type="radio"]')
            if (input?.checked) setDatePickerOpen(false)
          }}
        >
          <div className={styles.datePickerHead}>
            <div>
              <strong>Choose market day</strong>
              <small>Painting bookings and daily limits are shown for each day.</small>
            </div>
            <button type="button" className={styles.closePicker} onClick={() => setDatePickerOpen(false)} aria-label="Close market day picker">
              <CloseIcon />
            </button>
          </div>
          {dayChoices.length ? (
            <ChoiceList
              legend="Market day"
              name={`day-${item.id}`}
              value={pickupDay?.id ?? item.delivery.marketDayId ?? null}
              onChange={(marketDayId) => {
                const md = marketDays.find((d) => d.id === marketDayId)
                if (!md) return
                onDelivery({
                  ...item.delivery,
                  mode: 'market',
                  pickupDate: md.date,
                  marketDayId: md.id,
                  marketId: md.marketId,
                  pickupHour: null,
                  manualDay: true,
                })
                setDatePickerOpen(false)
              }}
              compact
              choices={dayChoices.map((d) => {
                const marketName = marketNameById.get(d.marketId)
                const showMarketTitle = Boolean((today?.marketId && d.marketId !== today.marketId) || datesWithMultipleMarkets.has(d.date))
                return {
                  value: d.id,
                  title: showMarketTitle && marketName ? `${marketName} · ${formatDateLabel(d.date)}` : formatDateLabel(d.date),
                  body: [!showMarketTitle && mixedMarkets ? marketName : null, capacityLabel(d.date)].filter(Boolean).join(' · '),
                }
              })}
            />
          ) : (
            <p className={styles.emptyDates}>
              {noMarketDaysMessage(marketDays.length > 0, Boolean(lockedDate))}
            </p>
          )}
        </div>
      ) : null}

      {item.kind === 'finished' && item.delivery.mode === 'now' ? (
        <p className={styles.lead}>Deliver now at the stall.</p>
      ) : null}

      {!datePickerOpen && item.delivery.mode === 'market' && pickupDay && hours.length ? (
        <div className={styles.pickupTime}>
          <p className={styles.legend}>Pickup hour</p>
          <div className={styles.hours} onMouseLeave={() => setHintHour(null)}>
            {hours.map((hour) => {
              const tooEarly = paintItems.some((row) => row.slotLocked && row.paintDate === pickupDay.date && row.paintEnd != null && hour < row.paintEnd - 0.001)
              const plan = hourPreview?.[hour]
              const checking = previewItems.length > 0 && !hourPreview
              const noTime = plan?.ok === false
              const selected = item.delivery.pickupHour === hour
              // Disabled buttons get no mouse events, so the wrapper carries the hover hint.
              return (
                <span key={hour} className={styles.hourWrap} title={tooEarly ? 'Painting will not be finished yet' : noTime ? `No painting time before ${formatHour(hour)}` : plan?.ok ? `Paint ${paintSlotsLabel(plan.slots, pickupDay.date)}` : undefined} onMouseEnter={() => setHintHour(hour)}>
                  <Button
                    tone="staff"
                    variant="secondary"
                    // A chosen hour stays selectable so staff can see why it no longer works.
                    disabled={tooEarly || (!selected && (checking || noTime))}
                    aria-describedby={`pickup-hint-${item.id}`}
                    selected={selected}
                    onFocus={() => setHintHour(hour)}
                    onBlur={() => setHintHour(null)}
                    onClick={() => onDelivery({ ...item.delivery, pickupHour: hour })}
                  >
                    {formatHour(hour)}
                  </Button>
                </span>
              )
            })}
          </div>
          <p className={styles.hourHint} id={`pickup-hint-${item.id}`} aria-live="polite">
            {pickupHint(hintHour ?? item.delivery.pickupHour ?? null, hourPreview, previewItems.length, pickupDay.date)}
          </p>
          {noTodayHoursFit ? (
            <div className={styles.makeRoomBlock}>
              <p className={styles.planPrompt}>
                No painting time before any pickup hour on this day. Choose another day or{' '}
                <button type="button" className={styles.textBtn} onClick={() => onPlace(previewItems[0])}>place it on the agenda</button>.
              </p>
              {canMakeRoomToday && !todayBlockedFull ? (
                <Button tone="staff" size="lg" disabled={makeRoomBusy} onClick={() => onMakeRoomToday(paintItems)}>
                  {makeRoomBusy ? 'Making room…' : 'Make room today'}
                </Button>
              ) : null}
              {!todayBlockedFull && makeRoomError ? <p className={styles.err} role="alert">{makeRoomError}</p> : null}
            </div>
          ) : hourPreview && previewItems.length > 0 && hours.every(hour => hourPreview[hour]?.ok === false) ? (
            <p className={styles.planPrompt}>
              No painting time before any pickup hour on this day. Choose another day or{' '}
              <button type="button" className={styles.textBtn} onClick={() => onPlace(previewItems[0])}>place it on the agenda</button>.
            </p>
          ) : null}
        </div>
      ) : null}

      {showPaint && !datePickerOpen ? (() => {
        const cur = currentPaintItem
        const curMode = cur.paintMode === 'free' ? 'free' : 'auto'
        const curSlot = slotLabel(cur)
        const curPaintedAt = paintedElsewhereLabel(cur.paintDate, agendaDays, marketDays, activeMarket, pickupDay?.marketId)
        const curFailed = !curSlot && suggestions[cur.id] && !suggestions[cur.id].ok
        const waitingForHour = cur.delivery.mode === 'market' && cur.delivery.pickupHour == null
        const customItems = allItems.filter(row => row.kind === 'custom')
        const draftPlanItems = customItems.map((row, idx) => ({
          id: row.id,
          index: idx,
          color: row.color,
          durationMinutes: row.durationMinutes,
          paintDate: row.paintDate,
          paintStart: row.paintStart,
          paintEnd: row.paintEnd,
          deliveryMode: (row.delivery.mode === 'post' ? 'post' : 'market') as 'market' | 'post',
          pickupDate: row.delivery.pickupDate,
          pickupHour: row.delivery.pickupHour ?? null,
          marketDayId: row.delivery.marketDayId,
        }))
        const currentDraftPlanItem = draftPlanItems.find(row => row.id === cur.id) ?? draftPlanItems[0]
        const chosenLine = curSlot
          ? curSlot
          : waitingForHour
            ? 'Choose the pickup hour'
            : curFailed
              ? 'No free time before handoff'
              : 'Checking paint times…'

        return (
          <div className={styles.slotBox}>
            <h4 className={styles.planTitle}>Painting plan</h4>
            {paintItems.length > 1 ? (
              <fieldset className={styles.planChips}>
                <legend className="visually-hidden">Ornament to place</legend>
                <div className={styles.planChipRow}>
                  {paintItems.map((row) => {
                    const customIdx = customItems.findIndex(entry => entry.id === row.id)
                    const chipSlot = row.paintDate && row.paintStart != null
                      ? `${formatDateLabel(row.paintDate).slice(0, 3)} ${formatHour(row.paintStart)}`
                      : ''
                    return (
                      <label key={row.id} className={styles.planChip}>
                        <input
                          type="radio"
                          name={`plan-ornament-${item.id}`}
                          value={row.id}
                          checked={row.id === cur.id}
                          onChange={() => setActivePaintId(row.id)}
                        />
                        <span>
                          <strong>Custom {customIdx + 1}</strong>
                          {chipSlot ? ` · ${chipSlot}` : ''}
                        </span>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            ) : null}

            {slotTaken ? (
              <p>
                That hour is taken
                {' · '}
                <button type="button" className={styles.textBtn} onClick={() => onChangeSlot(cur)}>change</button>
                {' / '}
                <button type="button" className={styles.textBtn} onClick={() => onPlace(cur)}>place on board</button>
              </p>
            ) : (
              <div className={styles.planSelected} role="status">
                <strong><StaffText>{chosenLine}</StaffText></strong>
                {curSlot && curPaintedAt ? <small>{curPaintedAt}</small> : null}
                {curMode === 'auto' && curSlot ? (
                  <button type="button" className={styles.textBtn} onClick={() => (cur.slotLocked ? onChangeSlot(cur) : onPlace(cur))}>
                    Change
                  </button>
                ) : null}
              </div>
            )}

            <div className={styles.planModeSeg}>
              <SegmentedControl
                legend="How the time is chosen"
                hideLegend
                name={`plan-mode-${cur.id}`}
                value={curMode}
                onChange={next => onPaintMode(cur, next)}
                options={[
                  { value: 'auto', label: 'Suggested' },
                  { value: 'free', label: 'Free slots' },
                ]}
              />
            </div>

            {curMode === 'free' && currentDraftPlanItem ? (
              <NewSaleFreeSlots
                days={freeSlotsDays}
                today={freeSlotsToday}
                nowHour={freeSlotsNowHour}
                currentItem={currentDraftPlanItem}
                allDraftItems={draftPlanItems}
                postCollectionDate={postQuote?.collectionDate ?? null}
                lastPostPaintDate={lastPostPaintDate}
                sameDayBlocked={Boolean(gabyAway)}
                loading={freeSlotsLoading}
                error={freeSlotsError}
                onPickSlot={onPickFreeSlot}
                onRefresh={onRefreshFreeSlots}
              />
            ) : (
              (noTodaySlotFound || anyMultiTodaySlotMissing) && canMakeRoomToday && !todayBlockedFull && !noTodayHoursFit ? (
                <div className={styles.makeRoomBlock}>
                  <Button tone="staff" size="lg" disabled={makeRoomBusy} onClick={() => onMakeRoomToday(paintItems)}>
                    {makeRoomBusy ? 'Making room…' : 'Make room today'}
                  </Button>
                  {makeRoomError ? <p className={styles.err} role="alert">{makeRoomError}</p> : null}
                </div>
              ) : null
            )}
          </div>
        )
      })() : null}

    </article>
  )
}

type PaintSlot = { date: string; startHour: number; endHour: number }
type HourPreview = Record<number, { ok: boolean; slots: PaintSlot[] }>

/** For each pickup hour, the paint times the automatic planner would choose (same order and rules). */
async function previewPickupHours(pickup: MarketDay, hours: number[], items: DraftItem[], busy: PaintSlot[], currentDate: string, canPaintOnPickup: boolean): Promise<HourPreview> {
  const { date, id: handoffMarketDayId } = pickup
  const cache = new Map<string, Promise<CapacityResult>>()
  const check = (input: Parameters<typeof api.agenda.checkCapacity>[0]) => {
    const key = JSON.stringify(input)
    let result = cache.get(key)
    if (!result) { result = api.agenda.checkCapacity(input); cache.set(key, result) }
    return result
  }
  const dates = paintDatesToTry(date, currentDate).filter(day => day < date || canPaintOnPickup)
  const out: HourPreview = {}
  await Promise.all(hours.map(async (hour) => {
    const planned = [...busy]
    const slots: PaintSlot[] = []
    for (const item of items) {
      const candidates = await Promise.all(dates.map((day) => check({
        date: day,
        durationHours: minutesToHours(item.durationMinutes),
        beforeHour: day === date ? hour : undefined,
        handoffMarketDayId,
        extraBusy: planned.filter((slot) => slot.date === day).map(({ startHour, endHour }) => ({ startHour, endHour })),
      })))
      const hit = candidates.find((candidate) => candidate.ok && candidate.slot)?.slot
      if (!hit) { out[hour] = { ok: false, slots }; return }
      slots.push(hit)
      planned.push(hit)
    }
    out[hour] = { ok: true, slots }
  }))
  return out
}

function usePickupHourPreview(pickup: MarketDay | null, hours: number[], items: DraftItem[], busy: PaintSlot[], currentDate: string, refreshKey: string, canPaintOnPickup: boolean): HourPreview | null {
  const key = pickup
    ? [refreshKey, pickup.id, pickup.date, canPaintOnPickup, currentDate, hours.join(','), items.map((row) => `${row.id}:${row.durationMinutes}`).join(','), busy.map((slot) => `${slot.date}@${slot.startHour}-${slot.endHour}`).join(',')].join('|')
    : ''
  const [state, setState] = useState<{ key: string; value: HourPreview } | null>(null)
  useEffect(() => {
    if (!pickup) return
    let cancelled = false
    // On a failed check nothing is disabled; the normal planner still reports the problem.
    previewPickupHours(pickup, hours, items, busy, currentDate, canPaintOnPickup)
      .then((value) => { if (!cancelled) setState({ key, value }) })
      .catch(() => { if (!cancelled) setState({ key, value: {} }) })
    return () => { cancelled = true }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return state && state.key === key ? state.value : null
}

function paintSlotsLabel(slots: PaintSlot[], pickupDate: string) {
  return slots.map((slot) => `${slot.date === pickupDate ? '' : `${formatDateLabel(slot.date)} `}${formatHour(slot.startHour)}–${formatHour(slot.endHour)}`).join(', ')
}

function pickupHint(hour: number | null, preview: HourPreview | null, count: number, pickupDate: string) {
  if (!count) return ''
  if (!preview) return 'Checking paint times…'
  const plan = hour == null ? undefined : preview[hour]
  if (hour == null || !plan) return 'Grey hours leave no time to paint before pickup.'
  if (!plan.ok) return `Pickup ${formatHour(hour)} · no painting time left before it.`
  return `Pickup ${formatHour(hour)} · paint ${paintSlotsLabel(plan.slots, pickupDate)}`
}

/** Gaby can agree a lower price at the stall (e.g. 3 × 35 € for 90 €). The list price stays visible. */
function SalePriceCard({ listTotal, value, stale, onChange }: { listTotal: number; value: number | undefined; stale: boolean; onChange: (value: number | undefined) => void }) {
  const [open, setOpen] = useState(value != null)
  const [text, setText] = useState(value != null ? String(value).replace('.', ',') : '')
  const parsed = text.trim() ? Number(text.trim().replace(',', '.')) : NaN
  const valid = Number.isFinite(parsed) && parsed >= 0 && parsed < listTotal && !stale
  const error = !text.trim() ? undefined : !Number.isFinite(parsed) || parsed < 0 ? 'Enter a price in euros.' : parsed >= listTotal ? `Enter less than the list price (${formatEur(listTotal, 'en')}).` : stale ? `The order changed: the list price is now ${formatEur(listTotal, 'en')}. Enter the sale price again.` : undefined
  function update(next: string) {
    setText(next)
    const amount = next.trim() ? Number(next.trim().replace(',', '.')) : NaN
    // Keep invalid input in the draft too, so "Create order" stays disabled until it is fixed.
    // NaN (not the list price) so a later price change can never turn a typo into a discount.
    onChange(next.trim() ? (Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : Number.NaN) : undefined)
  }
  if (!open) {
    return <div className={`${styles.card} ${styles.priceCard}`}>
      <p>List price <strong>{formatEur(listTotal, 'en')}</strong></p>
      <Button tone="staff" variant="secondary" onClick={() => setOpen(true)}>Give a discount</Button>
    </div>
  }
  return <div className={`${styles.card} ${styles.priceCard}`} data-open>
    <Field label="Sale price for the whole order (€)" htmlFor="sale-charged-total" hint={valid ? `List price ${formatEur(listTotal, 'en')} · discount ${formatEur(Math.round((listTotal - parsed) * 100) / 100, 'en')}` : `List price ${formatEur(listTotal, 'en')}`} error={error}>
      <input id="sale-charged-total" inputMode="decimal" autoFocus placeholder={String(listTotal).replace('.', ',')} value={text} onChange={event => update(event.target.value)} />
    </Field>
    <Button tone="staff" variant="ghost" onClick={() => { setOpen(false); setText(''); onChange(undefined) }}>No discount</Button>
  </div>
}

function depositValue(text: string, total: number) {
  const parsed = parseDepositInput(text)
  return parsed ?? (text.trim() ? Number.NaN : Math.round(total * 50) / 100)
}
function validDeposit(text: string, total: number) {
  if (!text.trim()) return total > 0
  return isValidDeposit(text, total)
}
function SalePaymentFields({ state, onState, method, onMethod, deposit, onDeposit, total }: {
  state: PaymentState; onState: (state: PaymentState) => void; method: PaymentMethod | null; onMethod: (method: PaymentMethod) => void; deposit: string; onDeposit: (value: string) => void; total: number
}) {
  const ok = validDeposit(deposit, total)
  const rest = ok ? Math.round((total - depositValue(deposit, total)) * 100) / 100 : null
  return (
    <>
      <div className={styles.part}>
        <SegmentedControl
          legend="Payment"
          name="sale-payment-state"
          value={state}
          onChange={onState}
          options={[
            { value: 'paid', label: `Paid · ${formatEur(total, 'en')}` },
            { value: 'deposit', label: 'Deposit' },
            { value: 'unpaid', label: 'Unpaid' },
          ]}
        />
        {state === 'deposit' ? (
          <Field
            label="Deposit received (€)"
            htmlFor="sale-deposit"
            hint={`Balance due · ${rest != null ? formatEur(rest, 'en') : '—'}`}
            error={ok ? undefined : 'Enter an amount greater than zero and less than the total.'}
          >
            <input id="sale-deposit" inputMode="decimal" autoComplete="off" value={deposit} onChange={event => onDeposit(event.target.value)} />
          </Field>
        ) : null}
      </div>
      {state !== 'unpaid' ? (
        <div className={styles.part}>
          <SegmentedControl
            legend="Method"
            name="sale-payment-method"
            value={method}
            onChange={onMethod}
            options={[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }]}
          />
          {!method ? <p className={styles.muted}>Choose cash or card.</p> : null}
        </div>
      ) : null}
    </>
  )
}

function CashChoiceIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false"><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 9.5v.01M18 14.5v.01" /></svg>
}

function SendChoiceIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false"><path d="M21 3 10.5 13.5" /><path d="M21 3l-6.5 18-4-7.5-7.5-4z" /></svg>
}

function CheckBadgeIcon() {
  return <svg viewBox="0 0 24 24" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function ClockBadgeIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
}

/** Inline icons: drawn, not text glyphs, so they align and scale with the control. */
function CalendarIcon() {
  return <span className={styles.calendarIcon} aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><rect x="4" y="5.5" width="16" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg></span>
}

function ChevronIcon({ open }: { open: boolean }) {
  return <span className={styles.dateChevron} data-open={open || undefined} aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
}

function CloseIcon() {
  return <svg className={styles.closeIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" /></svg>
}
