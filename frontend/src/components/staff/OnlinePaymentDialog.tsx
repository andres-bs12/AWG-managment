import { useState } from 'react'
import type { Address, Customer, OnlinePaymentMode, Order, OrderItem } from '../../domain/types'
import { api } from '../../api/client'
import { apiError } from '../../lib/apiError'
import { formatEur } from '../../lib/money'
import { paymentSummary } from '../../lib/paymentSummary'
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
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { SegmentedControl } from '../ui/SegmentedControl'
import { StaffDialog } from './StaffDialog'

type Props = {
  kind: 'request' | 'amount'
  order: Order
  customer: Customer
  items: OrderItem[]
  needsAddress: boolean
  address?: Address | null
  onClose: () => void
  onDone: (message: string) => Promise<void>
  onArrived: (message: string) => Promise<void>
}

export function OnlinePaymentDialog({
  kind,
  order,
  customer,
  items,
  needsAddress,
  address,
  onClose,
  onDone,
  onArrived,
}: Props) {
  const { remaining } = paymentSummary(order)
  const canDeposit = order.paymentState === 'unpaid'
  const initialMode: OnlinePaymentMode = canDeposit
    ? (order.onlinePayment?.mode ?? 'deposit')
    : 'full'
  const initialDeposit = order.onlinePayment?.deposit != null && order.onlinePayment.depositValid
    ? order.onlinePayment.deposit.toFixed(2)
    : defaultDeposit(order.total)

  const [mode, setMode] = useState<OnlinePaymentMode>(initialMode)
  const [deposit, setDeposit] = useState(initialDeposit)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const hasPost = items.some(item => item.delivery.kind === 'post')
  const missing = missingDetails({ customer, items, needsAddress, address })
  const needsForm = formNeeded(missing)
  const linkKind = customerLinkKind(missing)
  const linkUrl = customerLinkUrl(window.location.origin, order.formToken, linkKind)

  const parsedDeposit = parseDepositInput(deposit)
  const depositValid = mode === 'full' || isValidDeposit(deposit, order.total)
  const restAfterDeposit = parsedDeposit != null && depositValid
    ? Math.max(0, Math.round((order.total - parsedDeposit) * 100) / 100)
    : null

  async function submit(via?: 'whatsapp' | 'copy') {
    if (busy || !depositValid) return
    setBusy(true)
    setError('')
    try {
      await api.payments.requestOnlinePayment(
        order.id,
        mode,
        mode === 'deposit' ? (parsedDeposit ?? undefined) : undefined,
      )
      if (via === 'whatsapp') {
        const waUrl = buildWhatsAppUrl({
          phone: customer.phone,
          linkUrl,
          purpose: needsForm ? 'form_and_pay' : 'pay',
          mode,
          hasPhotos: !missing.includes('photos'),
        })
        window.open(waUrl, '_blank', 'noopener,noreferrer')
        await onDone('Online payment requested.')
      } else if (via === 'copy') {
        const copied = await navigator.clipboard.writeText(linkUrl).then(() => true, () => false)
        await onDone(copied ? 'Online payment requested and link copied.' : 'Online payment requested. Could not copy the link: use Copy link below.')
      } else {
        await onDone('Amount changed.')
      }
    } catch (err) {
      const code = (err as { code?: string } | null)?.code
      const text = apiError(err, 'en', 'Could not update online payment.').text
      if (code === 'ONLINE_PAYMENT_ARRIVED') {
        await onArrived(text)
      } else {
        setError(text)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <StaffDialog
      title={kind === 'request' ? 'Request online payment' : 'Change amount'}
      busy={busy}
      onClose={onClose}
    >
      {canDeposit ? (
        <SegmentedControl
          legend={kind === 'amount' ? 'Amount' : 'Online payment'}
          name="dlg-online-mode"
          value={mode}
          onChange={next => {
            setMode(next)
            setError('')
            if (next === 'deposit' && !isValidDeposit(deposit, order.total)) setDeposit(defaultDeposit(order.total))
          }}
          options={[
            { value: 'full', label: `Full · ${formatEur(remaining, 'en')}` },
            { value: 'deposit', label: 'Deposit' },
          ]}
        />
      ) : (
        <p>Full balance: <strong>{formatEur(remaining, 'en')}</strong></p>
      )}

      {mode === 'deposit' && canDeposit ? (
        <Field
          label="Deposit (€)"
          htmlFor="dlg-online-deposit"
          hint={`${balanceLabel(hasPost)} · ${restAfterDeposit != null ? formatEur(restAfterDeposit, 'en') : '—'}`}
          error={depositValid ? undefined : 'Enter an amount greater than zero and less than the total.'}
        >
          <input
            id="dlg-online-deposit"
            inputMode="decimal"
            autoComplete="off"
            disabled={busy}
            value={deposit}
            onChange={event => { setDeposit(event.target.value); setError('') }}
          />
        </Field>
      ) : null}

      {kind === 'request' ? (
        <>
          <div>
            <p><strong>{needsForm ? 'Form, then payment' : 'Payment only'}</strong></p>
            {needsForm ? <p>Missing: {missingDetailsText(missing, items)}.</p> : null}
            {/* Same rule as New sale: whenever the order has no e-mail, also with No e-mail ticked. */}
            {!customer.email.trim() ? <p>Stripe asks for the e-mail.</p> : null}
          </div>
          {error ? <p role="alert">{error}</p> : null}
          <Button tone="staff" size="lg" disabled={busy || !depositValid} onClick={() => void submit('whatsapp')}>
            {busy ? 'Requesting…' : 'Send on WhatsApp'}
          </Button>
          <Button tone="staff" variant="secondary" disabled={busy || !depositValid} onClick={() => void submit('copy')}>
            Copy link
          </Button>
        </>
      ) : (
        <>
          <p>The link stays the same.</p>
          {error ? <p role="alert">{error}</p> : null}
          <Button tone="staff" size="lg" disabled={busy || !depositValid} onClick={() => void submit()}>
            {busy ? 'Saving…' : 'Save amount'}
          </Button>
        </>
      )}
    </StaffDialog>
  )
}
