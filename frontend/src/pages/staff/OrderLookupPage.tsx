import { StaffText } from '../../components/staff/StaffText'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import type { OrderSummary } from '../../domain/types'
import { useStaffRefresh } from '../../lib/useStaffRefresh'
import { formatEur } from '../../lib/money'
import { formatStaffShortDate } from '../../lib/postShipping'
import { onlinePaymentOverdue } from '../../lib/sendLink'
import { formatDateLabel } from '../../lib/time'
import { Field } from '../../components/ui/Field'
import { Button } from '../../components/ui/Button'
import { StaffBackLink } from '../../components/staff/StaffBackLink'
import styles from './OrderLookupPage.module.css'


const PAYMENT_LABEL: Record<string, string> = { unpaid: 'Unpaid', deposit: 'Deposit paid', paid: 'Paid' }

function attentionReasons(row: OrderSummary): string[] {
  const reasons: string[] = []
  if (row.onlinePaymentReview || row.checkoutStatus === 'review') reasons.push('Check payment in Stripe')
  // Needs attention also lists open requests for other reasons (photos, address): only an old one is "2 days".
  if (row.awaitingOnlinePayment && onlinePaymentOverdue(row.onlinePaymentRequestedAt)) reasons.push('No online payment · 2 days')
  if (row.photosMissingPaintDate) reasons.push(`No photos · paints ${formatStaffShortDate(row.photosMissingPaintDate)}`)
  if (row.postAddressMissing) reasons.push('No Post address')
  if (row.needsReview) reasons.push('New web order — mark reviewed')
  if (row.checkoutStatus === 'pending') reasons.push('Waiting for online payment')
  return reasons
}

export function OrderLookupPage({ attention = false }: { attention?: boolean }) {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const [rows, setRows] = useState<OrderSummary[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const version = useStaffRefresh()
  const navigate = useNavigate()
  useEffect(() => {
    if (attention || busy || error) return
    const code = query.trim().toUpperCase()
    if (!/^AWG[A-Z0-9]{4,}$/.test(code)) return
    const exact = rows.filter(row => row.code.toUpperCase() === code)
    if (exact.length === 1) navigate(`/staff/orders/${exact[0].id}`, { replace: true, state: { from: `/staff/search?${params}` } })
  }, [attention, busy, error, navigate, params, query, rows])
  useEffect(() => {
    let active = true
    if (!attention && query.trim().length < 2) { setRows([]); setBusy(false); setError(''); return }
    setBusy(true); setError(''); setRows([])
    const timer = window.setTimeout(() => {
      void (attention ? api.orders.attention() : api.orders.search(query)).then(next => {
        if (active) setRows(next)
      }).catch(err => { if (active) setError(err instanceof Error ? err.message : 'Could not load orders.') }).finally(() => { if (active) setBusy(false) })
    }, attention ? 0 : 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [attention, query, version, retry])
  return <section className={styles.page}>
    <StaffBackLink to="/staff/agenda" label="Agenda" />
    <h1>{attention ? 'Needs attention' : 'Search orders'}</h1>
    {attention ? <div className={styles.explain}><p>Orders that need a quick check.</p><ul><li><strong>New web order:</strong> paid online. Check the photos and the pickup or Post details, then tap <strong>Mark reviewed</strong>.</li><li><strong>No online payment · 2 days:</strong> payment link sent more than 48 hours ago and still unpaid.</li><li><strong>Check payment in Stripe:</strong> check the payment in Stripe, then resolve it on the order.</li><li><strong>No photos:</strong> painting comes up in two days and reference photos are still missing.</li><li><strong>No Post address:</strong> a Post parcel is still missing its shipping address.</li></ul></div> : <Field label="Code, customer name or phone" htmlFor="order-query" hint={rows.length ? undefined : 'Enter at least two characters; phone search needs three digits.'}><input id="order-query" type="search" autoComplete="off" value={query} onChange={event => setParams({ q: event.target.value }, { replace: true })} /></Field>}
    {busy && <p role="status">Searching orders…</p>}
    {error && <div role="alert"><p>{error}</p><Button tone="staff" onClick={() => setRetry(n => n + 1)}>Retry</Button></div>}
    {!busy && !error && !rows.length && (attention || query.trim().length >= 2) && <p role="status">{attention ? 'No orders need attention.' : 'No matching orders.'}</p>}
    <ul className={styles.list} aria-busy={busy}>{!busy && !error && rows.map(row => {
      const reasons = attention ? attentionReasons(row) : []
      // A cancelled order owes nothing and has no handoff (owner, 2026-12-11).
      const cancelled = row.status === 'CANCELLED'
      const statusText = cancelled
        ? 'Cancelled'
        : reasons.length > 0
        ? reasons.join(' · ')
        : row.needsReview
          ? 'New web order — mark reviewed'
          : row.onlinePaymentReview || row.checkoutStatus === 'review'
            ? 'Check payment in Stripe'
            : row.awaitingOnlinePayment || row.checkoutStatus === 'pending'
              ? 'Waiting for online payment'
              : row.handedOver
                ? 'Handed over'
                : PAYMENT_LABEL[row.paymentState] ?? row.paymentState
      const openDetailsDirectly = attention
        && Boolean(row.postAddressMissing)
        && !row.onlinePaymentReview
        && !row.needsReview
        && row.checkoutStatus !== 'review'
        && row.checkoutStatus !== 'pending'
        && !row.awaitingOnlinePayment
      return <li key={row.id}><Link className={styles.result} to={openDetailsDirectly ? `/staff/orders/${row.id}/details` : `/staff/orders/${row.id}`} state={{ from: attention ? '/staff/attention' : `/staff/search?${params}` }}>
        <strong><StaffText>{`${row.code} · ${row.customerName || 'Customer pending'}`}</StaffText></strong>
        <span><StaffText>{`${row.phone || 'Phone pending'} · ${row.items} ${row.items === 1 ? 'ornament' : 'ornaments'} · ${formatEur(row.total, 'en')}`}</StaffText></span>
        <span><StaffText>{cancelled ? statusText : `${statusText} · ${row.nextHandoffDate ? `Handoff ${formatDateLabel(row.nextHandoffDate)}` : 'Handoff not scheduled'}`}</StaffText></span>
      </Link></li>
    })}</ul>
  </section>
}
