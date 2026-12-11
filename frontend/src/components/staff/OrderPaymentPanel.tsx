import { useState } from 'react'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { SegmentedControl } from '../ui/SegmentedControl'
import { InsetNote } from '../public/PublicForm'
import { StaffDialog } from './StaffDialog'
import type { Order, PaymentMethod, PaymentState } from '../../domain/types'
import { formatEur } from '../../lib/money'
import { paymentSummary } from '../../lib/paymentSummary'
import styles from './OrderPaymentPanel.module.css'

type Props = {
  order: Order
  busy: boolean
  onSetState: (state: PaymentState, method: PaymentMethod | null, amountPaid?: number) => Promise<boolean>
  onRequestOnlinePayment?: () => void
  /** A Post parcel: money still owed is taken when it is handed to Post, not at a pickup. */
  hasPost?: boolean
}
export function OrderPaymentPanel({ order, busy, onSetState, onRequestOnlinePayment, hasPost = false }: Props) {
  const { paid, remaining } = paymentSummary(order)
  const [methodDraft, setMethod] = useState<PaymentMethod | null | undefined>(undefined)
  const method = methodDraft === undefined ? order.paymentMethod : methodDraft
  // Until staff type an amount, the field follows the order, so a refresh from another iPad never leaves a stale value.
  const [depositDraft, setDeposit] = useState<string | null>(null)
  const deposit = depositDraft ?? String(order.paymentState === 'deposit' ? paid : Math.round(order.total * 50) / 100)
  const [chosenState, setState] = useState<PaymentState>('paid')
  const [chosenCorrection, setCorrection] = useState<PaymentState | null>(null)
  // A deposit order can only be completed; the choice only applies while nothing was received.
  const state: PaymentState = order.paymentState === 'unpaid' ? chosenState : 'paid'
  // The correction starts on the recorded state, so it never suggests a change nobody picked.
  const correction: PaymentState = chosenCorrection ?? order.paymentState
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState<PaymentState | null>(null)
  const discount = order.discount ?? 0
  const listPrice = Math.round((order.total + discount) * 100) / 100
  // Corrections are rare: a plain button, and its form opens below. The price is changed from the order summary.
  const [open, setOpen] = useState(false)
  const pending = order.checkoutStatus === 'pending'
  const amount = Number(deposit.replace(',', '.'))
  const unchanged = correction === order.paymentState && method === order.paymentMethod && (correction !== 'deposit' || amount === paid)
  function update(next: PaymentState, correcting = false) {
    setError('')
    if (next === 'deposit' && (!deposit.trim() || !Number.isFinite(amount) || amount <= 0 || amount >= order.total)) { setError('Enter an amount greater than zero and less than the total.'); return }
    // Money without cash/card would land under "No method" in Sales.
    if (next !== 'unpaid' && !method) { setError('Choose cash or card.'); return }
    if (correcting) { setConfirming(next); return }
    void onSetState(next, method, next === 'deposit' ? amount : undefined).then(ok => { if (ok) { setDeposit(null); setMethod(undefined) } })
  }
  function confirmCorrection() {
    const next = confirming
    setConfirming(null)
    if (next) void onSetState(next, method, next === 'deposit' ? amount : undefined).then(ok => { if (ok) { setCorrection(null); setDeposit(null); setMethod(undefined); setOpen(false) } })
  }
  const methodField = <SegmentedControl legend="Method" name="payment-method" value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }]} />
  const depositField = (id: string) => <Field label="Deposit received (€)" htmlFor={id}><input id={id} inputMode="decimal" value={deposit} disabled={busy} onChange={event => { setDeposit(event.target.value); setError('') }} /></Field>
  return <section className={styles.panel} aria-labelledby="payment-heading">
    <div className={styles.heading}><h2 id="payment-heading">Payment</h2>{/* The state and how it was paid, together (owner, 2026-11-26): no separate «Paid by» line elsewhere. */}
      <span>{[remaining === 0 ? 'Paid' : order.paymentState === 'deposit' ? 'Deposit' : 'Unpaid', order.paymentState !== 'unpaid' && order.paymentMethod ? (order.paymentMethod === 'cash' ? 'Cash' : 'Card') : null].filter(Boolean).join(' · ')}</span></div>
    <dl className={styles.totals}>{discount > 0 && <><div><dt>List price</dt><dd>{formatEur(listPrice, 'en')}</dd></div><div><dt>Discount</dt><dd>−{formatEur(discount, 'en')}</dd></div></>}<div><dt>Total</dt><dd>{formatEur(order.total, 'en')}</dd></div><div><dt>Received</dt><dd>{formatEur(paid, 'en')}</dd></div>{remaining > 0 && <div className={styles.balance}><dt>Remaining</dt><dd>{formatEur(remaining, 'en')}</dd></div>}</dl>
    {pending ? <InsetNote><p>Waiting for online payment. Check Stripe; staff cannot record a payment while Checkout is pending.</p></InsetNote> : order.onlinePayment && !order.onlinePaymentReview ? <p className={styles.muted}>{hasPost ? 'Collect when handing it to Post, or stop the online payment first.' : 'Collect at pickup, or stop the online payment first.'}</p> : <>
      {remaining > 0 && <div className={styles.collect}>
        {/* A deposit order can only become paid: a one-option choice would look like a selected button. */}
        {order.paymentState === 'unpaid' ? <SegmentedControl legend="Record payment" name="record-state" value={state} onChange={setState} options={[{ value: 'paid', label: 'Paid' }, { value: 'deposit', label: 'Deposit' }]} /> : null}
        {methodField}{!method && <p>Choose cash or card to record a payment.</p>}{state === 'deposit' && depositField('payment-deposit')}
        <Button tone="staff" fullWidth disabled={busy || !method} onClick={() => update(state)}>{busy ? 'Saving…' : state === 'deposit' ? `Mark deposit · ${formatEur(Number.isFinite(amount) ? amount : 0, 'en')}` : `Mark paid · ${formatEur(remaining, 'en')}`}</Button>
      </div>}
      {onRequestOnlinePayment || paid > 0 || order.paymentState !== 'unpaid' ? <div className={styles.corrections}>
        {onRequestOnlinePayment ? <Button tone="staff" variant="secondary" disabled={busy} onClick={onRequestOnlinePayment}>Request online payment</Button> : null}
        {paid > 0 || order.paymentState !== 'unpaid' ? <Button tone="staff" variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>Correct payment</Button> : null}
      </div> : null}
      {open && <div className={styles.correctionForm}>
        <p>Use after checking the payment record. Corrections replace the recorded amount.</p>
        <SegmentedControl legend="Corrected payment state" name="correction-state" value={correction} onChange={setCorrection} options={[{ value: 'unpaid', label: 'Unpaid' }, { value: 'deposit', label: 'Deposit' }, { value: 'paid', label: 'Paid' }]} />
        {remaining === 0 && methodField}{correction === 'deposit' && depositField('correction-deposit')}
        <Button tone="staff" variant="secondary" disabled={busy || unchanged || (correction !== 'unpaid' && !method)} onClick={() => update(correction, true)}>Correct to {correction}{correction === 'deposit' && Number.isFinite(amount) ? ` · ${formatEur(amount, 'en')}` : ''}</Button>
      </div>}
    </>}
    {error && <p role="alert">{error}</p>}
    {confirming && <StaffDialog title="Correct payment?" busy={busy} onClose={() => setConfirming(null)}>
      <p>Change the recorded payment of {order.code} to <strong>{confirming}{confirming === 'deposit' ? ` · ${formatEur(amount, 'en')}` : ''}</strong>. This replaces the recorded amount.</p>
      <Button tone="staff" disabled={busy} onClick={confirmCorrection}>Correct to {confirming}</Button>
    </StaffDialog>}
  </section>
}
