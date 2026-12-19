import { useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from '../../api/client'
import type { PaymentMethod } from '../../domain/types'
import { apiError } from '../../lib/apiError'
import { formatEur } from '../../lib/money'
import { paymentSummary } from '../../lib/paymentSummary'
import { TRACKING_NUMBER_REGEX } from '../../lib/postShipping'
import { Button } from '../ui/Button'
import { ButtonLink } from '../ui/ButtonLink'
import { Field } from '../ui/Field'
import { SegmentedControl } from '../ui/SegmentedControl'
import { StaffDialog } from './StaffDialog'
import { StaffText } from './StaffText'
import { customerLabel, handoverBlocker, ornamentLabel } from '../../lib/deliveryFacts'
import styles from './CompleteOrderDialog.module.css'

type Bundle = Awaited<ReturnType<typeof api.orders.getOrderBundle>>
type Pending = { bundle: Bundle; target: boolean; itemId?: string }
/**
 * `onRefresh` re-reads the screen when the server refused the handover because something changed meanwhile (a card
 * payment just arrived): nothing was handed over, so `onChanged` (which reports a handover) must not run.
 */
export function useHandover(onChanged: (change: { orderId: string; code: string; target: boolean; itemIds: string[] }) => Promise<unknown> | void, onError: (message: string) => void, onRefresh?: () => Promise<unknown> | void) {
  const location = useLocation()
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [method, setMethod] = useState<PaymentMethod | null>(null)
  const [tracking, setTracking] = useState('')
  // Owner, 2026-12-19: he brings some parcels himself. No number, no Post e-mail: only the thank-you.
  const [byHand, setByHand] = useState(false)
  const [error, setError] = useState('')
  const [addressMissing, setAddressMissing] = useState(false)
  const trigger = useRef<HTMLElement | null>(null)
  function dismiss() {
    setPending(null)
    setAddressMissing(false)
    const target = trigger.current
    requestAnimationFrame(() => { if (target?.isConnected) target.focus() })
  }
  const postItems = pending?.bundle.items.filter(item => item.delivery.kind === 'post') ?? []
  const allPostFinished = postItems.length > 0 && postItems.every(item => item.productionStatus === 'finished')
  const unhandedPostIds = postItems.filter(item => !(item.handedOver ?? pending?.bundle.order.handedOver)).map(item => item.id)
  const hasSelectedPost = Boolean(pending?.target && postItems.some(item => selected.includes(item.id)))
  // Receipts print the number in groups of four: spaces never count.
  const cleanTracking = tracking.replace(/\s+/g, '')
  const handDelivery = hasSelectedPost && byHand
  const trackingInvalid = Boolean(hasSelectedPost && !byHand && cleanTracking && !TRACKING_NUMBER_REGEX.test(cleanTracking))
  // Owner, 2026-12-19: a parcel goes to Post only with its number; without one it is delivered by hand.
  const numberMissing = Boolean(pending?.target && hasSelectedPost && !byHand && !cleanTracking)

  async function perform(ids: string[], collect = false) {
    if (lock.current || !pending || !ids.length) return
    if (pending.target && hasSelectedPost) {
      if (!allPostFinished || unhandedPostIds.some(id => !ids.includes(id))) {
        setError('Finish every ornament in the Post parcel before handing it to Post.')
        return
      }
      if (balance > 0 && !collect) {
        setError('Collect the remaining balance before handing the parcel to Post.')
        return
      }
    }
    if (trackingInvalid) {
      setError('Enter 8–40 letters or digits for the tracking number.')
      return
    }
    if (numberMissing) return
    lock.current = true; setBusy(true); setError(''); setAddressMissing(false)
    try {
      // Taking the whole parcel back home also drops its number: it leaves again with a number typed then, or by hand
      // (a stale number would refuse "I delivered it" and keep the old link on Track).
      const handedPostIds = postItems.filter(item => item.handedOver ?? pending.bundle.order.handedOver).map(item => item.id)
      const parcelBack = !pending.target && Boolean(pending.bundle.order.trackingNumber) && handedPostIds.length > 0
        && handedPostIds.every(id => ids.includes(id))
      const sendTracking = parcelBack ? '' : hasSelectedPost && !handDelivery && cleanTracking ? cleanTracking : undefined
      // One call: payment and handover land together, so the customer gets a single e-mail.
      await api.orders.setHandedOver(pending.bundle.order.id, pending.target, ids, sendTracking, collect && method ? method : undefined, handDelivery || undefined)
      setPending(null)
      await onChanged({ orderId: pending.bundle.order.id, code: pending.bundle.order.code, target: pending.target, itemIds: ids })
    } catch (err) {
      const code = (err as { code?: string } | null)?.code
      const text = apiError(err, 'en', 'Could not update handover.').text
      if (code === 'ONLINE_PAYMENT_ARRIVED') {
        setPending(null)
        try { await onRefresh?.() } catch { /* the message below still tells staff to reload */ }
        onError(text)
      } else if (code === 'POST_ADDRESS_MISSING') {
        setAddressMissing(true)
        setError(text)
      } else if (code === 'POST_BALANCE_DUE') {
        try {
          const fresh = await api.orders.getOrderBundle(pending.bundle.order.id)
          setPending(current => current ? { ...current, bundle: fresh } : current)
          if (!method && fresh.order.paymentMethod) setMethod(fresh.order.paymentMethod)
        } catch { /* keep current dialog state with the error */ }
        setError(text)
      } else {
        setError(text)
      }
    }
    finally { lock.current = false; setBusy(false) }
  }
  async function request(id: string, target: boolean, itemId?: string, initialIds?: string[], initialTracking?: string, initialByHand = false) {
    if (lock.current) return
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    lock.current = true; setBusy(true); onError('')
    try {
      const bundle = await api.orders.getOrderBundle(id)
      if (target && (bundle.order.checkoutStatus === 'pending' || bundle.order.checkoutStatus === 'review' || bundle.order.paymentReview || bundle.order.onlinePaymentReview)) throw new Error('Check the online payment in Stripe before handover.')
      const bundlePostItems = bundle.items.filter(item => item.delivery.kind === 'post')
      const bundlePostReady = bundlePostItems.length > 0 && bundlePostItems.every(item => item.productionStatus === 'finished')
      if (target && itemId && bundlePostItems.some(item => item.id === itemId) && !bundlePostReady) {
        throw new Error('Finish every ornament in the Post parcel before handing it to Post.')
      }
      const eligible = bundle.items.filter(item =>
        (item.handedOver ?? bundle.order.handedOver) !== target &&
        (!target || (item.productionStatus === 'finished' && (item.delivery.kind !== 'post' || bundlePostReady))),
      )
      if (itemId && !eligible.some(item => item.id === itemId)) throw new Error('This ornament cannot be updated.')
      if (!eligible.length) {
        if (target && bundlePostItems.some(item => !(item.handedOver ?? bundle.order.handedOver)) && !bundlePostReady) {
          throw new Error('Finish every ornament in the Post parcel before handing it to Post.')
        }
        throw new Error('There are no eligible ornaments to update.')
      }
      let initial = itemId ? [itemId] : eligible.filter(item => !initialIds || initialIds.includes(item.id)).map(item => item.id)
      // A Post parcel ships all-or-nothing, and comes back home all-or-nothing too (so its number is dropped with it):
      // selecting any Post item includes every other Post item in the same state.
      if (bundlePostItems.some(item => initial.includes(item.id))) {
        const allEligiblePost = eligible.filter(item => item.delivery.kind === 'post').map(item => item.id)
        initial = [...new Set([...initial, ...allEligiblePost])]
      }
      if (!initial.length) throw new Error('There are no eligible ornaments in these filters.')
      setSelected(initial)
      setPending({ bundle, target, itemId })
      setMethod(bundle.order.paymentMethod ?? null)
      setTracking(initialTracking ?? bundle.order.trackingNumber ?? '')
      setByHand(initialByHand)
      setError('')
      setAddressMissing(false)
    } catch (err) { onError(err instanceof Error ? err.message : 'Could not check order.') }
    finally { lock.current = false; setBusy(false) }
  }
  const eligible = pending?.bundle.items.filter(item =>
    (item.handedOver ?? pending.bundle.order.handedOver) !== pending.target &&
    (!pending.target || (item.productionStatus === 'finished' && (item.delivery.kind !== 'post' || allPostFinished))),
  ) ?? []
  const balance = pending && pending.target ? paymentSummary(pending.bundle.order).remaining : 0
  // While the customer's payment link is open the server only hands over together with collecting the rest
  // (ONLINE_PAYMENT_PENDING otherwise): "collect later" would be refused.
  const onlineOpen = Boolean(pending?.target && pending.bundle.order.onlinePayment)
  const items = pending?.bundle.items ?? []
  const isAllPostParcel = Boolean(pending?.target && postItems.length > 0 && postItems.length === items.length)
  const label = (item: Bundle['items'][number]) => ornamentLabel({ kind: item.kind, backName: item.backName || item.petName })
  const why = (item: Bundle['items'][number]) => (item.handedOver ?? pending?.bundle.order.handedOver)
    ? (pending?.target ? 'Already handed over' : '')
    : pending?.target
      ? (handoverBlocker({ kind: item.kind, productionStatus: item.productionStatus, handedOver: false,
          waitingForCustomer: item.kind === 'custom' && (!item.photos.length || (item.withName && !item.backName)) })
        ?? (item.delivery.kind === 'post' && !allPostFinished ? 'Waiting for the rest of the parcel' : ''))
      : 'Not handed over'
  const count = selected.length
  const noun = `${count} ${count === 1 ? 'ornament' : 'ornaments'}`
  function toggleItem(item: Bundle['items'][number], checked: boolean) {
    if (pending && item.delivery.kind === 'post') {
      const eligiblePostIds = eligible.filter(row => row.delivery.kind === 'post').map(row => row.id)
      setSelected(current => checked
        ? [...new Set([...current, ...eligiblePostIds])]
        : current.filter(id => !eligiblePostIds.includes(id)))
      return
    }
    setSelected(current => checked ? [...current, item.id] : current.filter(id => id !== item.id))
  }
  // One clear question, a checklist only when the order has several ornaments, and at most two actions.
  const postTitle = handDelivery ? 'Delivered by hand' : 'Handed to Post'
  const dialog = pending ? <StaffDialog title={pending.target ? (hasSelectedPost ? postTitle : 'Hand over') : 'Undo handover'} busy={busy} onClose={dismiss}>
    <p className={styles.lead}><StaffText>{`${pending.bundle.order.code} · ${customerLabel(pending.bundle.customer?.name)}`}</StaffText></p>
    {items.length > 1 && isAllPostParcel ? (
      <p>{`Mark all ${items.length} ornaments (${items.map(label).join(', ')}) as ${handDelivery ? 'delivered by hand' : 'handed to Austrian Post'}?`}</p>
    ) : items.length > 1 ? <fieldset className={styles.pick}><legend>{pending.target ? (hasSelectedPost ? 'Which ornaments are in this parcel?' : 'Which ornaments does the customer take now?') : 'Which handovers should be undone?'}</legend>
      {items.map(item => {
        const available = eligible.some(row => row.id === item.id)
        return <label key={item.id} className={styles.pickRow} data-disabled={!available || undefined}>
          <input type="checkbox" checked={selected.includes(item.id)} disabled={busy || !available} onChange={event => toggleItem(item, event.target.checked)} />
          <span><strong>{label(item)}</strong>{!available && why(item) ? <>{' '}<small>{why(item)}</small></> : null}</span>
        </label>
      })}
    </fieldset> : <p>{pending.target ? (hasSelectedPost ? `Mark ${label(items[0] ?? eligible[0])} as ${handDelivery ? 'delivered by hand' : 'handed to Austrian Post'}?` : `Hand ${label(items[0] ?? eligible[0])} to the customer?`) : `Mark ${label(items[0] ?? eligible[0])} as not handed over?`}</p>}
    {hasSelectedPost && <SegmentedControl legend="How" name="handover-way" value={byHand ? 'hand' : 'post'}
      onChange={value => { setByHand(value === 'hand'); setError(''); setAddressMissing(false) }}
      options={[{ value: 'post', label: 'Austrian Post' }, { value: 'hand', label: 'By hand' }]} />}
    {hasSelectedPost && !byHand && (
      <Field label="Post tracking number" htmlFor="handover-tracking" error={trackingInvalid ? 'Enter 8–40 letters or digits.' : undefined}>
        <input id="handover-tracking" value={tracking} required autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} disabled={busy}
          onChange={event => { setTracking(event.target.value); setError('') }} />
      </Field>
    )}
    {balance > 0 && <div className={styles.due}>
      <p><strong>{`Still to pay: ${formatEur(balance, 'en')}`}</strong></p>
      {hasSelectedPost && <p>{handDelivery ? 'Collect the remaining balance.' : 'Collect the remaining balance before handing the parcel to Post.'}</p>}
      <SegmentedControl legend="Paid with" name="handover-method" value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }]} />
    </div>}
    {error && <p role="alert">{error}</p>}
    <div className={styles.actions}>
      {addressMissing ? (
        <ButtonLink
          to={`/staff/orders/${pending.bundle.order.id}/details`}
          state={{ from: `${location.pathname}${location.search}` }}
          tone="staff"
          variant="secondary"
        >
          Add address
        </ButtonLink>
      ) : null}
      {balance > 0 && !hasSelectedPost && !onlineOpen && <Button tone="staff" variant="secondary" disabled={busy || !count || trackingInvalid} onClick={() => void perform(selected)}>Hand over, collect later</Button>}
      {balance > 0
        ? <Button tone="staff" disabled={busy || !method || !count || trackingInvalid || numberMissing} onClick={() => void perform(selected, true)}>{`Collect ${formatEur(balance, 'en')} & ${hasSelectedPost ? (handDelivery ? 'deliver by hand' : 'hand to Post') : 'hand over'}`}</Button>
        : <Button tone="staff" disabled={busy || !count || trackingInvalid || numberMissing} onClick={() => void perform(selected)}>{pending.target ? (hasSelectedPost ? postTitle : (items.length > 1 ? `Hand over ${noun}` : 'Hand over')) : (items.length > 1 ? `Undo ${noun}` : 'Undo handover')}</Button>}
    </div>
  </StaffDialog> : null
  return { request, busy, dialog }
}
