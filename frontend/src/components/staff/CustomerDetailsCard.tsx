import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Address, Customer, OrderItem } from '../../domain/types'
import {
  buildWhatsAppUrl,
  customerLinkUrl,
  formNeeded,
  hasAnyCustomerDetails,
  missingDetails,
  missingDetailsText,
  presentDetailsSummary,
} from '../../lib/sendLink'
import { telHref } from '../../lib/phone'
import { Button } from '../ui/Button'
import { QrCode } from './QrCode'
import { StaffText } from './StaffText'
import styles from './CustomerDetailsCard.module.css'

type Props = {
  orderId: string
  formToken: string
  customer: Customer
  items: OrderItem[]
  needsAddress: boolean
  address?: Address | null
  fromPath: string
  /** Show the form link actions (WhatsApp / Copy link / Show QR) when details are missing and no online payment is open. */
  showFormLink?: boolean
  /** Show the QR block inline inside this card (New sale step 3 when "Here" is chosen and details are missing). */
  showQrInline?: boolean
  /** Show direct contact links (phone / e-mail) when present (Order detail). */
  showContact?: boolean
  /** Hide the edit button when the order is handed over or cancelled. */
  editable?: boolean
  headingId?: string
}

export function CustomerDetailsCard({
  orderId,
  formToken,
  customer,
  items,
  needsAddress,
  address,
  fromPath,
  showFormLink = false,
  showQrInline = false,
  showContact = false,
  editable = true,
  headingId = 'customer-details-heading',
}: Props) {
  const navigate = useNavigate()
  const [copied, setCopied] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [copyError, setCopyError] = useState('')

  const detailsInput = { customer, items, needsAddress, address }
  const missing = missingDetails(detailsInput)
  const needsForm = formNeeded(missing)
  const summary = presentDetailsSummary(detailsInput)
  const hasAny = hasAnyCustomerDetails(detailsInput)
  const formUrl = customerLinkUrl(window.location.origin, formToken, 'form')
  const phoneHref = telHref(customer.phone)
  const hasContactLinks = showContact && Boolean(customer.phone.trim() || customer.email.trim())

  function openDetails() {
    navigate(`/staff/orders/${orderId}/details`, { state: { from: fromPath } })
  }

  function openWhatsApp() {
    const url = buildWhatsAppUrl({
      phone: customer.phone,
      linkUrl: formUrl,
      purpose: 'form',
      hasPhotos: !missing.includes('photos'),
    })
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  function copyLink() {
    setCopyError('')
    void navigator.clipboard.writeText(formUrl)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => setCopyError('Could not copy the link.'))
  }

  return (
    <section className={styles.card} aria-labelledby={headingId}>
      <div className={styles.headRow}>
        <div className={styles.headText}>
          <h2 id={headingId}>Customer details</h2>
          {summary ? <p className={styles.summary}><StaffText>{summary}</StaffText></p> : null}
        </div>
        {editable ? (
          <Button tone="staff" variant="secondary" onClick={openDetails}>
            {hasAny ? 'Edit details and photos' : 'Add details and photos'}
          </Button>
        ) : null}
      </div>

      {hasContactLinks ? (
        <dl className={styles.contacts}>
          {customer.phone.trim() ? (
            <div>
              <dt>Phone</dt>
              <dd>{phoneHref ? <a href={phoneHref}>{customer.phone}</a> : customer.phone}</dd>
            </div>
          ) : null}
          {customer.email.trim() ? (
            <div>
              <dt>E-mail</dt>
              <dd><a href={`mailto:${customer.email}`}>{customer.email}</a></dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {showQrInline && needsForm ? (
        <div className={`${styles.part} ${styles.qrInline}`}>
          <div className={styles.qr}>
            <QrCode value={formUrl} />
          </div>
          <div className={styles.qrInfo}>
            <h3>Customer fills the rest</h3>
            <p className={styles.muted}>Missing: {missingDetailsText(missing, items)}.</p>
          </div>
        </div>
      ) : null}

      {showFormLink && needsForm ? (
        <div className={styles.part}>
          <h3>Customer fills the rest</h3>
          <p className={styles.muted}>Missing: {missingDetailsText(missing, items)}.</p>
          <div className={styles.actions}>
            <Button tone="staff" variant="secondary" onClick={openWhatsApp}>Send on WhatsApp</Button>
            <Button tone="staff" variant="secondary" onClick={copyLink}>{copied ? 'Link copied' : 'Copy link'}</Button>
            <Button
              tone="staff"
              variant="secondary"
              aria-expanded={qrOpen}
              aria-controls={`${headingId}-qr`}
              onClick={() => setQrOpen(open => !open)}
            >
              {qrOpen ? 'Hide QR' : 'Show QR'}
            </Button>
          </div>
          {copyError ? <p className={styles.err} role="alert">{copyError}</p> : null}
          {qrOpen ? (
            <div className={styles.qr} id={`${headingId}-qr`}>
              <QrCode value={formUrl} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
