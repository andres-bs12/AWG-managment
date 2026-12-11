import { useState } from 'react'
import type { Address, Customer, Order, OrderItem } from '../../domain/types'
import { api } from '../../api/client'
import { apiError } from '../../lib/apiError'
import { formatEur } from '../../lib/money'
import { paymentSummary } from '../../lib/paymentSummary'
import { formatDateLabel } from '../../lib/time'
import { viennaDate } from '../../lib/sales'
import {
  balanceLabel,
  buildWhatsAppUrl,
  customerLinkKind,
  customerLinkUrl,
  formNeeded,
  missingDetails,
  missingDetailsText,
} from '../../lib/sendLink'
import { Button } from '../ui/Button'
import { StaffDialog } from './StaffDialog'
import { StaffText } from './StaffText'
import { OnlinePaymentDialog } from './OnlinePaymentDialog'
import styles from './OnlinePaymentCard.module.css'

type Props = {
  order: Order
  customer: Customer
  items: OrderItem[]
  needsAddress: boolean
  address?: Address | null
  busy: boolean
  onChanged: (message: string) => Promise<void>
  onReload: (message?: string) => Promise<void>
}

function formatSentTime(iso: string): string {
  const date = new Date(iso.endsWith('Z') || /[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`)
  if (Number.isNaN(date.getTime())) return ''
  const day = formatDateLabel(viennaDate(date))
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna' }).format(date)
  return `${day} · ${time}`
}

export function OnlinePaymentCard({
  order,
  customer,
  items,
  needsAddress,
  address,
  busy,
  onChanged,
  onReload,
}: Props) {
  const online = order.onlinePayment
  const [copied, setCopied] = useState(false)
  const [amountOpen, setAmountOpen] = useState(false)
  const [stopOpen, setStopOpen] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState('')

  if (!online) return null

  const missing = missingDetails({ customer, items, needsAddress, address })
  const needsForm = formNeeded(missing)
  const linkKind = customerLinkKind(missing)
  const linkUrl = customerLinkUrl(window.location.origin, order.formToken, linkKind)
  const { paid } = paymentSummary(order)
  const balanceAfter = Math.max(0, Math.round((order.total - paid - online.amountDue) * 100) / 100)
  const hasPost = items.some(item => item.delivery.kind === 'post')
  const sentLabel = online.requestedAt ? formatSentTime(online.requestedAt) : ''

  const statusText = online.processing
    ? 'Processing'
    : !online.depositValid
      ? 'Amount changed'
      : online.overdue
        ? 'Waiting · 2 days'
        : 'Waiting'

  function openWhatsApp() {
    const url = buildWhatsAppUrl({
      phone: customer.phone,
      linkUrl,
      purpose: needsForm ? 'form_and_pay' : 'pay',
      mode: online?.mode,
      hasPhotos: !missing.includes('photos'),
    })
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  function copyLink() {
    setError('')
    void navigator.clipboard.writeText(linkUrl)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => setError('Could not copy the link.'))
  }

  async function confirmStop() {
    if (stopping) return
    setStopping(true)
    setError('')
    try {
      await api.payments.stopOnlinePayment(order.id)
      setStopOpen(false)
      await onChanged('Online payment stopped.')
    } catch (err) {
      const code = (err as { code?: string } | null)?.code
      const text = apiError(err, 'en', 'Could not stop online payment.').text
      setStopOpen(false)
      if (code === 'ONLINE_PAYMENT_ARRIVED') {
        await onReload(text)
      } else {
        setError(text)
      }
    } finally {
      setStopping(false)
    }
  }

  return (
    <section className={styles.card} aria-labelledby="online-payment-heading">
      <div className={styles.heading}>
        <h2 id="online-payment-heading">Online payment</h2>
        <span data-warn={online.overdue || !online.depositValid ? 'true' : undefined}>{statusText}</span>
      </div>

      {online.processing ? (
        <p className={styles.processing} role="status">Bank payment on its way.</p>
      ) : null}

      <div className={styles.body}>
        <div className={styles.details}>
          <dl className={styles.totals}>
            <div>
              <dt>{online.mode === 'deposit' ? 'Deposit' : 'Full payment'}</dt>
              <dd>{online.depositValid ? formatEur(online.amountDue, 'en') : 'Update amount'}</dd>
            </div>
            {online.mode === 'deposit' && online.depositValid ? (
              <div>
                <dt>{balanceLabel(hasPost)}</dt>
                <dd>{formatEur(balanceAfter, 'en')}</dd>
              </div>
            ) : null}
            <div>
              <dt>Link</dt>
              <dd>{needsForm ? 'Form, then payment' : 'Payment only'}</dd>
            </div>
            {sentLabel ? (
              <div>
                <dt>Sent</dt>
                <dd><StaffText>{sentLabel}</StaffText></dd>
              </div>
            ) : null}
          </dl>
          {needsForm ? (
            <p className={styles.muted}>Missing: {missingDetailsText(missing, items)}.</p>
          ) : null}
        </div>

        <div className={styles.actions}>
          <Button tone="staff" variant="secondary" disabled={busy || !online.depositValid} onClick={openWhatsApp}>
            Send on WhatsApp
          </Button>
          <Button tone="staff" variant="secondary" disabled={busy || !online.depositValid} onClick={copyLink}>
            {copied ? 'Link copied' : 'Copy link'}
          </Button>
          <Button tone="staff" variant="secondary" disabled={busy} onClick={() => setAmountOpen(true)}>
            Change amount
          </Button>
          <Button tone="staff" variant="ghost" disabled={busy} onClick={() => setStopOpen(true)}>
            Stop online payment
          </Button>
        </div>
      </div>

      {error ? <p className={styles.err} role="alert">{error}</p> : null}

      {amountOpen ? (
        <OnlinePaymentDialog
          kind="amount"
          order={order}
          customer={customer}
          items={items}
          needsAddress={needsAddress}
          address={address}
          onClose={() => setAmountOpen(false)}
          onDone={async message => { setAmountOpen(false); await onChanged(message) }}
          onArrived={async message => { setAmountOpen(false); await onReload(message) }}
        />
      ) : null}

      {stopOpen ? (
        <StaffDialog title="Stop online payment?" busy={stopping} onClose={() => setStopOpen(false)}>
          <p>{`The link stops taking payment and painting is no longer blocked. ${order.paymentState === 'unpaid' ? 'The order stays unpaid.' : 'What was already paid stays recorded.'}`}</p>
          <Button tone="staff" size="lg" disabled={stopping} onClick={() => void confirmStop()}>
            {stopping ? 'Stopping…' : 'Stop online payment'}
          </Button>
        </StaffDialog>
      ) : null}
    </section>
  )
}
