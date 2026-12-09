import { StaffText } from '../../components/staff/StaffText'
import { sizeLabel } from '../../lib/ornamentSize'
import { colorLabel } from '../../lib/stats'
import { formatStaffShortDate } from '../../lib/postShipping'
import { formatHour } from '../../lib/time'
import { useStaffClock } from '../../lib/staffClock'
import { useImmersiveChrome } from '../../lib/useImmersiveChrome'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { api } from '../../api/client'
import { useStaffRefresh } from '../../lib/useStaffRefresh'
import { useItemStatus } from '../../components/staff/useItemStatus'
import { PaintStudio } from '../../components/staff/PaintStudio'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import type { MarketDay, OrderItem, ProductionStatus } from '../../domain/types'
import { agendaSlotPath, handoffLabel, paintSlotLabel } from '../../lib/handoff'
import styles from './PaintPage.module.css'

/** Colour, gloss and size read at a glance: the ball is drawn in its colour, with a highlight when shiny. */
function OrnamentFacts({ item }: { item: OrderItem }) {
  const finish = item.finish ?? 'shiny'
  const size = item.kind === 'custom' && item.size ? item.size : null
  return (
    <ul className={styles.chips} aria-label="Ornament">
      <li className={styles.chip}>
        {item.color ? (
          <>
            <span className={styles.ball} data-color={item.color} data-finish={finish} data-size={size ?? 'big'} aria-hidden="true"><span /></span>
            {`${colorLabel(item.color)} · ${finish === 'matte' ? 'Matte' : 'Shiny'}`}
          </>
        ) : 'Colour not set'}
      </li>
      {size ? (
        <li className={styles.chip}>
          <svg className={styles.sizeIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="12" r={size === 'big' ? 9 : 7} />
            <path d={size === 'big' ? 'M5 12h14' : 'M7 12h10'} />
          </svg>
          {sizeLabel(size)}
        </li>
      ) : null}
      {item.withName && item.backName ? (
        <li className={`${styles.chip} ${styles.nameChip}`}><span className={styles.chipKey}>Back</span>{' '}<strong>{item.backName}</strong></li>
      ) : null}
    </ul>
  )
}

export function PaintPage() {
  const version = useStaffRefresh()
  const { id = '', itemId = '' } = useParams()
  const location = useLocation()
  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof api.orders.getOrderBundle>> | null>(null)
  const order = bundle?.order ?? null
  const customer = bundle?.customer ?? null
  const item = bundle?.items.find(row => row.id === itemId) ?? null
  const block = bundle?.blocks.find(row => row.orderItemId === itemId) ?? null
  const [marketDays, setMarketDays] = useState<MarketDay[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [photoReady, setPhotoReady] = useState(false)
  const { date: clockDate } = useStaffClock()
  const actionLock = useRef(false)
  const loadedOrder = useRef('')

  const reload = useCallback(async () => {
    const bundle = await api.orders.getOrderBundle(id)
    const next = bundle.items.find((row) => row.id === itemId) ?? null
    setBundle(bundle)
    loadedOrder.current = id
    setError(next ? '' : 'Ornament not found')
  }, [id, itemId])

  useEffect(() => {
    // A background refresh that fails (weak signal at the stall) keeps the reference photo on screen.
    reload().catch((err: Error) => { if (loadedOrder.current !== id) setError(err.message) })
  }, [reload, version, id])

  useEffect(() => {
    // Market days only label the paint slot and handoff: without them the reference photo still shows.
    api.markets.listMarketDays().then(setMarketDays).catch(() => {})
  }, [])

  const orderTo = order ? `/staff/orders/${order.id}` : '/staff/agenda'

  const statusAction = useItemStatus(bundle, async (targetId: string, status: ProductionStatus) => {
    if (actionLock.current) return false
    actionLock.current = true
    setBusy(true); setActionError('')
    try { await api.orders.setItemStatus(id, targetId, status); await reload(); return true }
    catch (err) { setActionError(err instanceof Error ? err.message : 'Could not update ornament.'); return false }
    finally { actionLock.current = false; setBusy(false) }
  }, busy)

  // Painting mode: with the photo on screen both bars step away while Gaby paints (see useImmersiveChrome).
  const immersive = Boolean(item?.photos.length)
  const chrome = useImmersiveChrome({
    // While an error replaces the page there are no bars to manage; they get fresh listeners once it is back.
    active: !error && immersive && photoReady,
    hold: busy || Boolean(actionError) || Boolean(statusAction.dialog) || statusAction.unconfirmed,
  })
  const { rootRef, topRef, shown: chromeShown } = chrome

  if (error) {
    return (
      <div className={styles.message}>
        <p role="alert">{error}</p>
        <p>
          <Link to={orderTo} state={location.state}>
            ← Back
          </Link>
        </p>
      </div>
    )
  }

  if (!order || !customer || !item) {
    return (
      <div className={styles.message}>
        <p>Loading photo…</p>
      </div>
    )
  }

  const title = item.petName || 'Custom ornament'
  const handoff = handoffLabel(item, marketDays)
  const agendaTo = block ? agendaSlotPath(block, marketDays) : '/staff/agenda'
  const slotDay = block ? marketDays.find(day => day.id === block.marketDayId) : undefined
  const slotHours = block ? `${formatHour(block.startHour)}–${formatHour(block.endHour)}` : ''
  // The day only shows when the session is not today.
  const slotText = slotDay && !slotDay.isToday && slotDay.date !== clockDate ? `${formatStaffShortDate(slotDay.date)} · ${slotHours}` : slotHours

  return (
    <article ref={rootRef} className={styles.page} data-immersive={immersive ? 'true' : undefined} data-chrome={chromeShown ? 'shown' : 'hidden'}>
      <header ref={topRef} className={styles.top} data-paint-bar="top">
        <ButtonLink
          className={styles.back}
          to={orderTo}
          state={location.state}
          tone="staff"
          variant="secondary"
          aria-label={`Back to order ${order.code}`}
        >
          <svg className={styles.backIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
          <span className={styles.backLabel}>Back</span>
        </ButtonLink>
        <div className={styles.who}>
          <div className={styles.titleRow}>
            <h1 title={title}>{title}</h1>
            <p className={styles.line}><StaffText>{`${handoff} · ${order.code}`}</StaffText></p>
          </div>
          <OrnamentFacts item={item} />
          {statusAction.unconfirmed && <p role="status">Waiting for online payment review. Painting is unavailable.</p>}
          {actionError ? <p role="alert">{actionError}</p> : null}
        </div>
        <div className={styles.actions}>
          {block ? (
            <ButtonLink className={styles.slot} to={agendaTo} tone="staff" variant="ghost" aria-label={`Agenda slot, ${paintSlotLabel(block, marketDays)}`}>
              <svg className={styles.slotIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></svg>
              <span className={styles.slotLabel}>{slotText}</span>
            </ButtonLink>
          ) : null}
          {item.productionStatus === 'not_started' ? <Button tone="staff" variant="secondary" disabled={busy || statusAction.unconfirmed} onClick={() => void statusAction.setStatus(item.id, 'in_progress')}>Start painting</Button> : null}
          <Button
            disabled={busy || statusAction.unconfirmed}
            tone="staff"
            variant={item.productionStatus === 'finished' ? 'secondary' : 'primary'}
            onClick={() => void statusAction.setStatus(item.id, item.productionStatus === 'finished' ? 'in_progress' : 'finished')}
          >
            {item.productionStatus === 'finished' ? 'Not finished' : 'Mark finished'}
          </Button>
        </div>
        {item.note || item.staffNote ? (
          <div className={styles.notes}>
            {item.note ? <p className={styles.note}><span className={styles.tag}>Customer<span className="visually-hidden"> note:</span></span><span>{item.note}</span></p> : null}
            {item.staffNote ? <p className={styles.note}><span className={`${styles.tag} ${styles.staffTag}`}>Staff<span className="visually-hidden"> note:</span></span><span>{item.staffNote}</span></p> : null}
          </div>
        ) : null}
      </header>
      {statusAction.dialog}
      {item.photos.length ? (
        <PaintStudio photos={item.photos} alt={`${title} reference photo`} chrome={chrome} onPhotoReady={setPhotoReady} />
      ) : (
        <p className={styles.message}>No photos yet. Ask the customer to finish the form.</p>
      )}
    </article>
  )
}
