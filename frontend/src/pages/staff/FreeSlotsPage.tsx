import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import type { LeftToPaintRow, PaymentState } from '../../domain/types'
import {
  canMoveToAnotherDay, fewerSlotsPlan, keepsHandoff, moreSlotsHours, moveTargets,
  type FewerSlotsPlan, type FreeSlotsDay, type FreeSlotsView,
} from '../../lib/freeSlots'
import { buildFreeSlots, hourOnListDay, readFreeSlotsData, type FreeSlotsData } from './freeSlotsData'
import { ornamentText, scheduleText } from '../../lib/leftToPaint'
import { formatStaffShortDate } from '../../lib/postShipping'
import { useStaffClock } from '../../lib/staffClock'
import { colorLabel } from '../../lib/stats'
import { formatHour } from '../../lib/time'
import { useStaffRefresh } from '../../lib/useStaffRefresh'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import { Field } from '../../components/ui/Field'
import { StaffBackLink } from '../../components/staff/StaffBackLink'
import { StaffDialog } from '../../components/staff/StaffDialog'
import { StaffText } from '../../components/staff/StaffText'
import styles from './FreeSlotsPage.module.css'

/** Matches --size-staff-hover-card. */
const HOVER_CARD_WIDTH = 280

const STATUS: Record<string, string> = { not_started: 'To paint', in_progress: 'Painting' }
const LATE_STATUS: Record<string, string> = { not_started: 'Not painted', in_progress: 'Not finished' }
const PAYMENT: Record<PaymentState, string> = { paid: 'Paid', deposit: 'Deposit paid', unpaid: 'Not paid' }

function paymentText(state: PaymentState | undefined): string {
  return state ? PAYMENT[state] : ''
}

function statusText(row: LeftToPaintRow): string {
  return (row.late ? LATE_STATUS : STATUS)[row.productionStatus] ?? STATUS.not_started
}

/** What the ornament's handoff is called in a sentence. */
function handoffWord(row: LeftToPaintRow): string {
  return row.deliveryKind === 'post' ? 'Post day' : row.deliveryKind === 'vienna' ? 'delivery' : 'pickup'
}

function dayTitle(day: FreeSlotsDay): string {
  return formatStaffShortDate(day.date)
}

function daySubtitle(day: FreeSlotsDay): string {
  if (day.closed) return day.today ? 'Today · no painting' : 'No painting'
  // Today's hours partly lie in the past: what is left shows in its tiles, not as a number of slots.
  if (day.today) return 'Today'
  return `${day.capacity} ${day.capacity === 1 ? 'slot' : 'slots'}`
}

function Photo({ row, large = false }: { row: LeftToPaintRow; large?: boolean }) {
  const [failed, setFailed] = useState(false)
  return <span className={large ? styles.photoLarge : styles.photo} aria-hidden="true">
    {row.photoUrl && !failed
      ? <img src={row.photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
      : row.color
        ? <span className={styles.swatch} style={{ background: `var(--ornament-${row.color})` }} />
        : null}
  </span>
}

function PaidMark({ state }: { state?: PaymentState }) {
  if (!state) return null
  return <span className={styles.paid} data-paid={state === 'paid' ? 'true' : undefined} role="img" aria-label={PAYMENT[state]}>€</span>
}

/** The lines of an ornament's card, shared by the hover card and the tapped card. */
function RowFacts({ row }: { row: LeftToPaintRow }) {
  return <>
    <span><StaffText>{ornamentText(row)}</StaffText></span>
    <span><StaffText>{scheduleText(row, true)}</StaffText></span>
    <span>{[paymentText(row.paymentState), statusText(row)].filter(Boolean).join(' · ')}</span>
    {row.waitingForCustomer && <span className={styles.waitingText}>Waiting for customer form</span>}
  </>
}

type HoverCard = { row: LeftToPaintRow; left: number; top: number }

type FewerConfirm = { day: FreeSlotsDay; plan: FewerSlotsPlan; moves: { row: LeftToPaintRow; date: string; startHour: number; endHour: number }[] }

/**
 * Free painting slots from today to the last day before Christmas, from the Agenda's own numbers: each day holds
 * one session per hour of its painting hours. A tile is an ornament (tap: its card, open or move it); a free slot
 * starts a sale for that day; − and + take an hour off or add one to that day's painting hours.
 */
export function FreeSlotsPage() {
  const version = useStaffRefresh()
  const clock = useStaffClock()
  const navigate = useNavigate()
  const [data, setData] = useState<FreeSlotsData | null>(null)
  const [agendaDates, setAgendaDates] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  // A problem shows next to the day it is about (a page-wide one, without a day, above the days).
  const [notice, setNotice] = useState<{ date?: string; text: string } | null>(null)
  const [fewerError, setFewerError] = useState('')
  const [busyDate, setBusyDate] = useState<string | null>(null)
  // The card follows the ornament by id, so a refresh shows its live state (moved, started, handed over).
  const [cardId, setCardId] = useState<string | null>(null)
  const [hover, setHover] = useState<HoverCard | null>(null)
  const [fewer, setFewer] = useState<FewerConfirm | null>(null)
  const pageRef = useRef<HTMLElement>(null)
  const canHover = useMemo(() => typeof window !== 'undefined' && window.matchMedia?.('(hover: hover)').matches, [])

  // Only the latest read lands, so a slow older one never replaces fresher days.
  const loads = useRef(0)
  const load = useCallback(async () => {
    const seq = ++loads.current
    const [next, days] = await Promise.all([readFreeSlotsData(), api.agenda.listDays()])
    if (seq !== loads.current) return
    setData(next)
    setAgendaDates(new Set(days.map(day => day.marketDay.date)))
    setError('')
  }, [])

  useEffect(() => {
    load().catch(err => setError(err instanceof Error && err.message ? err.message : 'Could not load the free slots.'))
  }, [load, version, retry])

  const view = data ? buildFreeSlots(data, agendaDates, clock) : null
  const today = data?.list.today ?? clock.date
  const nowHour = hourOnListDay(clock, today)
  const cardRow = cardId ? data?.list.rows.find(row => row.itemId === cardId) ?? null : null
  // Painted, handed over or cancelled elsewhere: the card closes for good, it never reopens on a later refresh.
  if (cardId && data && !cardRow) setCardId(null)
  // One change at a time across the whole list: − may move a session to another day.
  const locked = busyDate !== null
  const reload = () => setRetry(value => value + 1)
  /**
   * After a change, the day stays busy until the fresh days are on screen: a second tap must never act on the
   * numbers from before the first one.
   */
  async function refresh() {
    try {
      await load()
    } catch {
      // The days on screen are from before the change: never leave them to act on. Read again from scratch.
      setData(null)
      reload()
    }
  }

  async function startSale(day: FreeSlotsDay) {
    if (locked) return
    setNotice(null)
    setBusyDate(day.date)
    try {
      const capacity = await api.agenda.checkCapacity({ date: day.date, durationHours: 1 })
      if (!capacity.ok || !capacity.slot) { setNotice({ date: day.date, text: capacity.message || `No free hour on ${dayTitle(day)}.` }); return }
      const q = new URLSearchParams({ kind: 'custom', date: capacity.slot.date, start: String(capacity.slot.startHour), end: String(capacity.slot.endHour) })
      navigate(`/staff/sales/new?${q.toString()}`)
    } catch (err) {
      setNotice({ date: day.date, text: err instanceof Error && err.message ? err.message : 'Could not check the day.' })
    } finally {
      setBusyDate(null)
    }
  }

  async function addSlot(day: FreeSlotsDay) {
    const hours = moreSlotsHours(day, nowHour)
    if (!hours || locked) return
    setNotice(null)
    setBusyDate(day.date)
    try {
      await api.paintingDays.update(day.date, true, { openHour: hours.openHour, closeHour: hours.closeHour })
      await refresh()
    } catch (err) {
      setNotice({ date: day.date, text: err instanceof Error && err.message ? err.message : 'Could not add a slot.' })
    } finally {
      setBusyDate(null)
    }
  }

  async function saveFewer(day: FreeSlotsDay, plan: FewerSlotsPlan) {
    await (plan.close
      ? api.paintingDays.update(day.date, false)
      : api.paintingDays.update(day.date, true, { openHour: plan.openHour, closeHour: plan.closeHour }))
  }

  /** Finds where each session that no longer fits would go: the next day with a free hour before its handoff. */
  async function planMoves(day: FreeSlotsDay, plan: FewerSlotsPlan): Promise<FewerConfirm['moves'] | string> {
    if (!view) return 'Try again.'
    const moves: FewerConfirm['moves'] = []
    const taken = new Map<string, number>()
    for (const row of plan.moves) {
      const duration = (row.endHour ?? 0) - (row.startHour ?? 0)
      const later = moveTargets(row, view.days).filter(target => target.date > day.date && target.free > (taken.get(target.date) ?? 0))
      let found = false
      for (const target of later) {
        const sameDayPickup = row.deliveryKind === 'market' && row.handoffDate === target.date && row.pickupHour != null
        const extraBusy = moves.filter(move => move.date === target.date).map(move => ({ startHour: move.startHour, endHour: move.endHour }))
        const result = await api.agenda.checkCapacity({ date: target.date, durationHours: duration, extraBusy,
          ...(sameDayPickup ? { beforeHour: row.pickupHour! } : {}) })
        if (result.ok && result.slot) {
          moves.push({ row, date: result.slot.date, startHour: result.slot.startHour, endHour: result.slot.endHour })
          taken.set(target.date, (taken.get(target.date) ?? 0) + 1)
          found = true
          break
        }
      }
      if (!found) {
        return row.handoffDate
          ? `${row.orderCode} has no later day with a free slot before its ${handoffWord(row)} (${formatStaffShortDate(row.handoffDate)}). Move it or add a slot first.`
          : `${row.orderCode} has no later day with a free slot. Add a slot first.`
      }
    }
    return moves
  }

  async function removeSlot(day: FreeSlotsDay) {
    const plan = fewerSlotsPlan(day, today)
    if (!plan || locked) return
    setNotice(null)
    if (plan.blocked) {
      setNotice({ date: day.date, text: day.held > 0
        ? `${dayTitle(day)} is full with a web checkout that is not paid yet. Try again later.`
        : `${dayTitle(day)} is full and the session that would move is being painted.` })
      return
    }
    setBusyDate(day.date)
    try {
      if (plan.moves.length) {
        const moves = await planMoves(day, plan)
        if (typeof moves === 'string') { setNotice({ date: day.date, text: moves }); return }
        // Moving another customer's session: show where it goes and wait for a yes.
        setFewerError('')
        setFewer({ day, plan, moves })
        return
      }
      await saveFewer(day, plan)
      await refresh()
    } catch (err) {
      setNotice({ date: day.date, text: err instanceof Error && err.message ? err.message : 'Could not remove a slot.' })
    } finally {
      setBusyDate(null)
    }
  }

  async function confirmFewer() {
    if (!fewer || locked) return
    const { day, plan } = fewer
    // The days may have refreshed while the dialog was open: act only on the plan it still shows.
    const current = view?.days.find(row => row.date === day.date)
    const now = current ? fewerSlotsPlan(current, today) : null
    const live = new Map((data?.list.rows ?? []).map(row => [row.itemId, row]))
    // Each session still where and as long as it was (a name added makes it longer), and each target still has room.
    const sessionsSame = fewer.moves.every(({ row }) => {
      const now = live.get(row.itemId)
      return now && now.paintDate === row.paintDate && now.startHour === row.startHour && now.endHour === row.endHour
        && now.handoffDate === row.handoffDate && now.pickupHour === row.pickupHour
    })
    const going = new Map<string, number>()
    for (const move of fewer.moves) going.set(move.date, (going.get(move.date) ?? 0) + 1)
    const roomLeft = [...going].every(([date, count]) => (view?.days.find(row => row.date === date)?.free ?? 0) >= count)
    const same = now && !now.blocked && now.close === plan.close && now.openHour === plan.openHour && now.closeHour === plan.closeHour
      && now.moves.map(row => row.itemId).join() === plan.moves.map(row => row.itemId).join() && sessionsSame && roomLeft
    if (!same) {
      setFewer(null)
      setNotice({ date: day.date, text: 'The day changed while this was open. Tap − again.' })
      return
    }
    setBusyDate(day.date)
    setFewerError('')
    let moved = 0
    try {
      for (const move of fewer.moves) { await api.agenda.moveBlock(move.row.itemId, move.date, move.startHour, move.endHour); moved += 1 }
      await saveFewer(day, plan)
      await refresh()
      setFewer(null)
    } catch (err) {
      const reason = err instanceof Error && err.message ? err.message : 'Could not remove a slot.'
      if (moved) {
        // Part of it is done: a retry must not move the same session again, so the dialog closes and the day says so.
        setFewer(null)
        await refresh()
        setNotice({ date: day.date, text: `${moved === 1 ? 'The session moved' : `${moved} sessions moved`}, but the slot was not removed: ${reason} Tap − again.` })
      } else {
        // Nothing changed: the dialog stays with the reason, and trying again is safe.
        setFewerError(reason)
      }
    } finally {
      setBusyDate(null)
    }
  }

  function showHover(row: LeftToPaintRow, target: HTMLElement) {
    const page = pageRef.current
    if (!canHover || !page) return
    const box = page.getBoundingClientRect()
    const tile = target.getBoundingClientRect()
    setHover({ row, left: Math.max(0, Math.min(tile.left - box.left, box.width - HOVER_CARD_WIDTH)), top: tile.bottom - box.top + 6 })
  }

  function tile(row: LeftToPaintRow) {
    return <button key={row.itemId} type="button" className={styles.tile}
      data-waiting={row.waitingForCustomer ? 'true' : undefined} data-late={row.late ? 'true' : undefined}
      aria-label={`${row.orderCode}, ${[row.color ? colorLabel(row.color) : '', paymentText(row.paymentState), statusText(row)].filter(Boolean).join(', ')}`}
      disabled={locked}
      onClick={() => { setHover(null); setCardId(row.itemId) }}
      onMouseEnter={event => showHover(row, event.currentTarget)} onMouseLeave={() => setHover(null)}>
      <Photo key={row.photoUrl ?? 'none'} row={row} />
      <span className={styles.tileText}>
        <strong>{row.orderCode}</strong>
        <span>{[row.size === 'big' ? 'Big' : row.size === 'medium' ? 'Medium' : '', row.color ? colorLabel(row.color) : ''].filter(Boolean).join(' · ') || 'Ornament'}</span>
      </span>
      <PaidMark state={row.paymentState} />
    </button>
  }

  return <section className={styles.page} ref={pageRef}>
    <div className={styles.intro}>
      <StaffBackLink to="/staff/agenda" label="Agenda" />
      <h1>Free slots</h1>
      {!data && !error && <p role="status">Loading…</p>}
      {/* A refresh that fails in the background keeps the days on screen. */}
      {!data && error && <div role="alert" className={styles.problem}><p>{error}</p><Button tone="staff" onClick={reload}>Try again</Button></div>}
    </div>

    {view && <>
      <div className={styles.cards}>
        <p className={styles.card}>
          <span>{view.days.length ? `Free until ${formatStaffShortDate(view.days[view.days.length - 1].date)}` : 'Free'}</span>
          <strong data-kind="free">{view.free}</strong>
        </p>
        <p className={styles.card}>
          <span>Waiting for photos</span>
          <strong data-kind="waiting">{view.waiting}</strong>
        </p>
      </div>

      {notice && !notice.date && <p role="alert" className={styles.notice}><StaffText>{notice.text}</StaffText></p>}

      {view.unplaced.length > 0 && <section className={styles.unplaced} aria-labelledby="free-unplaced">
        <h2 id="free-unplaced">{`Late or without a painting time · ${view.unplaced.length}`}</h2>
        <div className={styles.tiles}>{view.unplaced.map(tile)}</div>
      </section>}

      {view.outside.length > 0 && <section className={styles.unplaced} aria-labelledby="free-outside">
        <h2 id="free-outside">{`Other days · ${view.outside.length}`}</h2>
        <div className={styles.tiles}>{view.outside.map(tile)}</div>
      </section>}

      {view.days.length === 0
        ? <p className={styles.hint}>No painting days left.</p>
        : <ul className={styles.days}>
          {view.days.map(day => {
            const busy = busyDate === day.date
            const fewerPlan = fewerSlotsPlan(day, today)
            const more = moreSlotsHours(day, nowHour)
            const empty = !day.sessions.length && !day.held && !day.free
            return <Fragment key={day.date}>
              <li className={styles.day} data-today={day.today ? 'true' : undefined} aria-busy={busy}>
                <div className={styles.dayLabel}>
                  <strong>{dayTitle(day)}</strong>
                  <span>{daySubtitle(day)}</span>
                </div>
                <div className={styles.tiles}>
                  {day.sessions.map(tile)}
                  {Array.from({ length: day.held }, (_, index) =>
                    <span key={`held-${index}`} className={styles.held}>Web checkout</span>)}
                  {Array.from({ length: day.free }, (_, index) =>
                    <button key={`free-${index}`} type="button" className={styles.free} disabled={locked}
                      aria-label={`Free slot on ${dayTitle(day)}: start a sale`} onClick={() => void startSale(day)}>Free</button>)}
                  {empty && <span className={styles.none}>{day.closed ? 'No painting' : day.today ? 'No time left today' : 'No slots'}</span>}
                </div>
                {notice?.date === day.date && <p role="alert" className={`${styles.notice} ${styles.dayNotice}`}><StaffText>{notice.text}</StaffText></p>}
                <div className={styles.controls}>
                  <Button tone="staff" variant="secondary" className={styles.step} disabled={locked || !fewerPlan}
                    aria-label={`One slot less on ${dayTitle(day)}`} onClick={() => void removeSlot(day)}>−</Button>
                  <Button tone="staff" variant="secondary" className={styles.step} disabled={locked || !more}
                    aria-label={`One slot more on ${dayTitle(day)}`} onClick={() => void addSlot(day)}>+</Button>
                </div>
              </li>
              {view.lastPostDay === day.date && <li className={styles.divider}>
                {`Last Post before Christmas${view.lastPostCollection ? ` · ${formatStaffShortDate(view.lastPostCollection)}` : ''}`}
              </li>}
            </Fragment>
          })}
        </ul>}
    </>}

    {hover && <div className={styles.hover} style={{ left: hover.left, top: hover.top }} aria-hidden="true">
      <strong><StaffText>{`${hover.row.orderCode} · ${hover.row.customerName || 'Customer pending'}`}</StaffText></strong>
      <RowFacts row={hover.row} />
    </div>}

    {cardRow && view && <OrnamentCard key={cardRow.itemId} row={cardRow} view={view} today={today}
      onClose={() => setCardId(null)} onMoved={async () => { await refresh(); setCardId(null) }} />}

    {fewer && <StaffDialog title={`One slot less on ${dayTitle(fewer.day)}?`} busy={busyDate === fewer.day.date} onClose={() => setFewer(null)}>
      <div className={styles.dialogBody}>
        <p>{`${fewer.day.capacity - 1 === 0 ? `No painting is left on ${dayTitle(fewer.day)}` : `${dayTitle(fewer.day)} is full`}, so ${fewer.moves.length === 1 ? 'this session moves' : 'these sessions move'} first:`}</p>
        <ul className={styles.moveList}>
          {fewer.moves.map(move => <li key={move.row.itemId}>
            <strong>{move.row.orderCode}</strong>
            {` ${formatHour(move.row.startHour ?? 0)}–${formatHour(move.row.endHour ?? 0)} → ${formatStaffShortDate(move.date)} ${formatHour(move.startHour)}–${formatHour(move.endHour)}`}
          </li>)}
        </ul>
        <p className={styles.hint}>No e-mail is sent; Track shows the new day.</p>
        {fewerError && <p role="alert" className={styles.notice}><StaffText>{fewerError}</StaffText></p>}
        <div className={styles.actions}>
          <Button tone="staff" size="lg" disabled={busyDate === fewer.day.date} onClick={() => void confirmFewer()}>
            {busyDate === fewer.day.date ? 'Saving…' : fewer.moves.length === 1 ? 'Move and remove slot' : 'Move all and remove slot'}
          </Button>
        </div>
      </div>
    </StaffDialog>}
  </section>
}

/** The tapped ornament: what it is, its order, and a move to another day with a free slot. */
function OrnamentCard({ row, view, today, onClose, onMoved }: { row: LeftToPaintRow; view: FreeSlotsView; today: string; onClose: () => void; onMoved: () => Promise<void> }) {
  const movable = canMoveToAnotherDay(row, today)
  const targets = movable ? moveTargets(row, view.days) : []
  const laterFree = Boolean(row.handoffDate) && view.days.some(day => day.free > 0 && !keepsHandoff(row, day.date))
  // Each choice counts, so choosing the same day again asks the server again (after a failed check, say).
  const [pick, setPick] = useState({ date: '', n: 0 })
  // A refresh can fill the chosen day: then nothing is chosen, and the day never comes back by itself.
  if (pick.date && !targets.some(day => day.date === pick.date)) setPick({ date: '', n: pick.n + 1 })
  const chosen = targets.some(day => day.date === pick.date) ? pick.date : ''
  const target = targets.find(day => day.date === chosen)
  const { startHour, endHour, deliveryKind, handoffDate, pickupHour } = row
  // What the answer depends on: the choice, this session and the chosen day as last read. Any change asks again.
  const key = target ? JSON.stringify([chosen, pick.n, startHour, endHour, deliveryKind, handoffDate, pickupHour,
    target.openHour, target.closeHour, target.held, target.sessions.map(s => [s.itemId, s.startHour, s.endHour])]) : ''
  // The server's answer for one key: where the session would go, or why it cannot.
  const [answer, setAnswer] = useState<{ key: string; slot: { date: string; startHour: number; endHour: number } | null; problem: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [moveProblem, setMoveProblem] = useState<{ key: string; text: string } | null>(null)
  const current = answer && answer.key === key ? answer : null
  const checking = Boolean(key) && !current
  const preview = current?.slot ?? null
  const problem = (moveProblem?.key === key ? moveProblem.text : '') || current?.problem || ''

  useEffect(() => {
    if (!key) return
    let active = true
    const sameDayPickup = deliveryKind === 'market' && handoffDate === chosen && pickupHour != null
    api.agenda.checkCapacity({ date: chosen, durationHours: (endHour ?? 0) - (startHour ?? 0), ...(sameDayPickup ? { beforeHour: pickupHour! } : {}) }).then(result => {
      if (active) setAnswer({ key, slot: result.ok && result.slot ? result.slot : null, problem: result.ok && result.slot ? '' : result.message || 'No free hour on that day.' })
    }).catch(err => {
      if (active) setAnswer({ key, slot: null, problem: err instanceof Error && err.message ? err.message : 'Could not check the day.' })
    })
    return () => { active = false }
  }, [key, chosen, startHour, endHour, deliveryKind, handoffDate, pickupHour])

  async function move() {
    const slot = preview
    if (!slot) return
    setSaving(true)
    setMoveProblem(null)
    try {
      await api.agenda.moveBlock(row.itemId, slot.date, slot.startHour, slot.endHour)
      await onMoved()
    } catch (err) {
      setMoveProblem({ key, text: err instanceof Error && err.message ? err.message : 'Could not move the session.' })
      setSaving(false)
    }
  }

  return <StaffDialog title={`${row.orderCode} · ${row.customerName || 'Customer pending'}`} busy={saving} onClose={onClose}>
    <div className={styles.dialogBody}>
      <div className={styles.cardHead}>
        <Photo key={row.photoUrl ?? 'none'} row={row} large />
        <p className={styles.facts}><RowFacts row={row} /></p>
      </div>
      <ButtonLink to={`/staff/orders/${row.orderId}`} state={{ from: '/staff/free-slots', itemId: row.itemId }} tone="staff" variant="secondary" size="lg">Open order</ButtonLink>
      {movable && <div className={styles.moveBox}>
        {targets.length
          ? <Field label="Move to" htmlFor="free-move-day">
            <select id="free-move-day" value={chosen} disabled={saving} onChange={event => setPick({ date: event.target.value, n: pick.n + 1 })}>
              <option value="">Choose a day</option>
              {targets.map(day => <option key={day.date} value={day.date}>{`${formatStaffShortDate(day.date)} · ${day.free} free`}</option>)}
            </select>
          </Field>
          : <p className={styles.hint}>{!row.handoffDate
            ? 'No other day has a free slot.'
            : row.handoffDate < today
              ? `Its ${handoffWord(row)} (${formatStaffShortDate(row.handoffDate)}) has passed: change it in the order first.`
              : `No day before its ${handoffWord(row)} (${formatStaffShortDate(row.handoffDate)}) has a free slot.`}</p>}
        {/* One live region that stays mounted: VoiceOver often misses a status that appears with its text. */}
        <p role="status" className={styles.status} data-checking={checking ? 'true' : undefined}>{checking
          ? 'Checking the day…'
          : preview ? `Moves to ${formatStaffShortDate(preview.date)}, ${formatHour(preview.startHour)}–${formatHour(preview.endHour)}. No e-mail is sent; Track shows the new day.` : ''}</p>
        {problem && <p role="alert" className={styles.notice}><StaffText>{problem}</StaffText></p>}
        {laterFree && row.handoffDate && row.handoffDate >= today && <p className={styles.hint}>{`For a later day, change the ${handoffWord(row)} in the order first.`}</p>}
        {targets.length > 0 && <div className={styles.actions}>
          <Button tone="staff" size="lg" disabled={!preview || saving || checking} onClick={() => void move()}>{saving ? 'Saving…' : 'Move session'}</Button>
        </div>}
      </div>}
    </div>
  </StaffDialog>
}
