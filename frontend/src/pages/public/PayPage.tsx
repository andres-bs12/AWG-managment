import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import { forgetFormLink, noteFormOpened, settleFormLink } from '../../api/formTokens'
import type { CustomerFormView, PayView } from '../../domain/types'
import { useLocale } from '../../i18n/LocaleContext'
import { apiError } from '../../lib/apiError'
import { deliveryDatePhrase } from '../../lib/deliveryWindow'
import { formLinkEnd, formLinkGone, type FormLinkEnd } from '../../lib/formLinkEnd'
import { formatArrivalRange } from '../../lib/postShipping'
import { formatPreorderMonth } from '../../lib/preorder'
import { formNeeded, isSafeCheckoutUrl, missingDetails } from '../../lib/sendLink'
import { formatDateLabel, formatHour } from '../../lib/time'
import { CONTACT_EMAIL, InstagramIcon, INSTAGRAM_URL, MailIcon } from '../../components/public/InstagramLink'
import { OrderReceipt } from '../../components/public/OrderReceipt'
import { OrnamentLoader } from '../../components/public/OrnamentLoader'
import { FormActions, PageHeader, PublicPage, PublicState } from '../../components/public/PublicForm'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import styles from './PayPage.module.css'

const terminalTitle: Record<Exclude<FormLinkEnd, null>, string> = {
  expired: 'formExpiredTitle',
  cancelled: 'formCancelledTitle',
  invalid: 'formInvalidTitle',
  locked: 'formLockedTitle',
}

function keepParts(line: string): string {
  return line.split(' · ').map(part => part.replace(/ /g, '\u00a0')).join(' · ')
}

export function PayPage() {
  const { token = '' } = useParams()
  return <CustomerPay key={token} token={token} />
}

function CustomerPay({ token }: { token: string }) {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { t, locale } = useLocale()
  const staffHandoff = searchParams.get('staff') === '1'
  const paymentCancelled = Boolean((location.state as { paymentCancelled?: boolean } | null)?.paymentCancelled)

  const [pay, setPay] = useState<PayView | null>(null)
  const [form, setForm] = useState<CustomerFormView | null>(null)
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [issue, setIssue] = useState<unknown>(null)
  const [terminal, setTerminal] = useState<FormLinkEnd>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState('')
  const startingRef = useRef(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setIssue(null)
    setTerminal(null)
    Promise.all([
      api.pay.view(token),
      api.forms.getForm(token).catch(() => null),
    ]).then(([payData, formData]) => {
      if (!active) return
      // Remember this link on the customer's phone like the form, unless on a staff device (?staff=1) or staff session.
      noteFormOpened(payData.code, token, formData?.alreadySubmitted ?? true, !staffHandoff)
      if (payData.state === 'settled' && (!formData || formData.alreadySubmitted || !formData.editable)) {
        settleFormLink(token)
      }
      if (payData.state === 'none') {
        const stillNeedsForm = Boolean(
          formData?.editable && !formData.alreadySubmitted && formNeeded(missingDetails({
            customer: formData.customer,
            items: formData.items ?? [formData.item],
            needsAddress: formData.needsAddress,
            address: formData.address,
          })),
        )
        if (stillNeedsForm) {
          void navigate(`/form/${encodeURIComponent(token)}${staffHandoff ? '?staff=1' : ''}`, { replace: true })
        } else {
          void navigate(`/track/${encodeURIComponent(payData.code)}${staffHandoff ? '?staff=1' : ''}`, { replace: true })
        }
        return
      }
      setPay(payData)
      setForm(formData)
    }).catch(error => {
      if (!active) return
      const end = formLinkEnd(error)
      if (end === 'locked') settleFormLink(token)
      else if (formLinkGone(error)) forgetFormLink(token)
      setIssue(error)
      setTerminal(end)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [token, retry, staffHandoff, navigate])

  useEffect(() => {
    const title = loading || !terminal ? t('formTitle') : t(terminalTitle[terminal])
    document.title = `${title} · ${t('brand')}`
  }, [loading, terminal, t])

  const money = (value: number) => new Intl.NumberFormat(locale === 'de' ? 'de-AT' : 'en-IE', { style: 'currency', currency: 'EUR' }).format(value)

  async function startCheckout() {
    if (!pay || startingRef.current) return
    startingRef.current = true
    setStarting(true)
    setStartError('')
    try {
      try { sessionStorage.setItem(`awg-pay-return:${pay.code.toUpperCase()}`, `/pay/${encodeURIComponent(token)}`) } catch { /* ignore */ }
      const { checkoutUrl } = await api.pay.start(token, locale)
      if (!isSafeCheckoutUrl(checkoutUrl, window.location.origin)) {
        throw new Error('Unsafe checkout URL')
      }
      const parsed = new URL(checkoutUrl, window.location.origin)
      if (parsed.origin === window.location.origin) {
        void navigate(`${parsed.pathname}${parsed.search}${parsed.hash}`, { replace: true })
      } else {
        window.location.assign(parsed.href)
      }
    } catch (error) {
      const code = (error as { code?: string } | null)?.code
      setStartError(apiError(error, locale, t('payStartError')).text)
      if (code && ['ONLINE_PAYMENT_DONE', 'ONLINE_PAYMENT_NOT_REQUESTED', 'ONLINE_PAYMENT_CHANGED', 'ONLINE_PAYMENT_REVIEW', 'ONLINE_PAYMENT_PROCESSING'].includes(code)) {
        setRetry(n => n + 1)
      }
    } finally {
      startingRef.current = false
      setStarting(false)
    }
  }

  if (loading) return <PublicPage variant="status"><OrnamentLoader /></PublicPage>

  if (terminal || !pay) {
    return (
      <PublicState title={t(terminal ? terminalTitle[terminal] : 'payLoadTitle')} error={terminal !== 'locked'}>
        <p>{terminal === 'cancelled' ? t('payCancelledOrder') : terminal ? t(`formState_${terminal}`) : apiError(issue, locale, t('payLoadError')).text}</p>
        {!terminal && <Button onClick={() => setRetry(n => n + 1)}>{t('shopRetry')}</Button>}
        <ButtonLink to="/">{t('backHome')}</ButtonLink>
      </PublicState>
    )
  }

  if (pay.state === 'none') {
    return <PublicPage variant="status"><OrnamentLoader /></PublicPage>
  }

  if (pay.state === 'settled') {
    return (
      <PublicPage variant="status">
        <div className={styles.page}>
          <PageHeader title={t('formTitle')} />
          <p className={styles.body}>{t('paySettled')}</p>
          <FormActions>
            <ButtonLink to={`/track/${encodeURIComponent(pay.code)}`} size="lg">{t('goTrack')}</ButtonLink>
          </FormActions>
        </div>
      </PublicPage>
    )
  }

  if (pay.state === 'processing') {
    return (
      <PublicPage variant="status">
        <div className={styles.page}>
          <PageHeader title={t('formTitle')} />
          <p className={styles.body} role="status">{t('payProcessing')}</p>
        </div>
      </PublicPage>
    )
  }

  if (pay.state === 'changed' || pay.state === 'review') {
    return (
      <PublicPage variant="status">
        <div className={styles.page}>
          <PageHeader title={t('formTitle')} />
          <p className={styles.body} role="status">{t('payWriteUs')}</p>
          <div className={styles.contactActions}>
            <a className={`${styles.contactBtn} ${styles.instagram}`} href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
              <InstagramIcon className={styles.contactIcon} />
              <span>Instagram</span>
            </a>
            <a className={`${styles.contactBtn} ${styles.mail}`} href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(pay.code)}`}>
              <MailIcon className={styles.contactIcon} />
              <span>{CONTACT_EMAIL}</span>
            </a>
          </div>
        </div>
      </PublicPage>
    )
  }

  if (!pay.available) {
    return (
      <PublicPage variant="status">
        <div className={styles.page}>
          <PageHeader title={t('formTitle')} />
          <p className={styles.body} role="status">{t('payUnavailable')}</p>
        </div>
      </PublicPage>
    )
  }

  const allItems = form ? (form.items ?? [form.item]) : []
  const isPost = Boolean(form?.needsAddress || (form?.handoffs ?? []).some(handoff => handoff.kind === 'post'))
  const discount = form?.discount && form.discount > 0.005 ? form.discount : undefined
  const itemsSum = allItems.reduce((sum, item) => sum + (item.cost ?? 0), 0)
  const listTotal = pay.total + (discount ?? 0)
  const shippingFee = isPost && allItems.length > 0 && allItems.every(item => item.cost != null) && listTotal - itemsSum > 0.005
    ? Math.round((listTotal - itemsSum) * 100) / 100
    : undefined

  const handoffs = [...new Set((form?.handoffs ?? []).map(handoff => handoff.kind === 'post'
    ? [t('methodPost'), handoff.preorder && handoff.date ? t('preorderShipsPhrase', { month: formatPreorderMonth(handoff.date, locale) }) : handoff.arrivalFrom && handoff.arrivalTo ? t('estimatedArrivalPhrase', { range: formatArrivalRange(handoff.arrivalFrom, handoff.arrivalTo, locale) }) : ''].filter(Boolean).join(' · ')
    : handoff.kind === 'vienna'
      ? [t('whenVienna'), handoff.date ? deliveryDatePhrase(handoff.date, locale) : ''].filter(Boolean).join(' · ')
      : handoff.kind === 'unknown' ? t('whenTbd')
        : [handoff.marketName, handoff.date ? formatDateLabel(handoff.date, locale === 'de' ? 'de-AT' : 'en-GB') : '', handoff.fromHour != null ? t('whenFrom', { time: formatHour(handoff.fromHour) }) : ''].filter(Boolean).join(' · ')))]

  const address = form?.address
  const addressLine = isPost && address?.line1?.trim()
    ? `${address.line1}${address.line2 ? `, ${address.line2}` : ''}, ${address.postalCode} ${address.city}`
    : ''

  return (
    <PublicPage variant="status">
      <div className={styles.page}>
        <PageHeader title={t('formTitle')}>
          <p>{t('payLead')}</p>
        </PageHeader>

        {paymentCancelled && <p className={styles.muted} role="status">{t('payCancelledBanner')}</p>}
        {startError && <p className={styles.error} role="alert">{startError}</p>}

        {handoffs.length > 0 ? (
          <dl className={styles.orderSummary}>
            {handoffs.map(line => (
              <div key={line} className={styles.summaryStack}>
                <dt>{t(isPost ? 'payShipLabel' : 'payPickupLabel')}</dt>
                <dd>
                  {keepParts(line)}
                  {addressLine ? <span className={styles.extra}>{addressLine}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {allItems.length > 0 ? (
          <OrderReceipt
            items={allItems}
            total={pay.total}
            shipping={shippingFee}
            discount={discount}
            // Paying the rest after a deposit: the lines must add up to what the button charges.
            paymentState={pay.amountPaid > 0.005 ? 'deposit' : undefined}
            amountPaid={pay.amountPaid > 0.005 ? pay.amountPaid : undefined}
            isPost={isPost}
          />
        ) : null}

        {pay.mode === 'deposit' ? (
          <dl className={styles.payBreakdown}>
            <div className={styles.payNow}>
              <dt>{t('payDepositNow')}</dt>
              <dd>{money(pay.amountDue)}</dd>
            </div>
            <div>
              <dt>{t(isPost ? 'payBalanceShipping' : 'payBalancePickup')}</dt>
              <dd>{money(pay.balanceAfter)}</dd>
            </div>
          </dl>
        ) : null}

        {form?.editable ? (
          <Link className={styles.quietLink} to={`/form/${encodeURIComponent(token)}${staffHandoff ? '?staff=1' : ''}`}>
            {t('trackFormChange')}
          </Link>
        ) : null}

        <FormActions>
          <Button
            size="lg"
            disabled={starting}
            aria-busy={starting}
            onClick={() => void startCheckout()}
          >
            {starting
              ? t('payStarting')
              : t(pay.mode === 'deposit' ? 'payContinueDeposit' : 'payContinueFull', { amount: money(pay.amountDue) })}
          </Button>
        </FormActions>
      </div>
    </PublicPage>
  )
}
