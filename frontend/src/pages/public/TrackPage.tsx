import { apiError } from '../../lib/apiError'
import { ProgressSteps } from '../../components/ui/ProgressSteps'
import { OrderReceipt } from '../../components/public/OrderReceipt'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import { CONTACT_EMAIL, InstagramIcon, INSTAGRAM_URL, MailIcon } from '../../components/public/InstagramLink'
import { GiftBoxReady } from '../../components/public/GiftBoxReady'
import { PaintingOrnament } from '../../components/public/PaintingOrnament'
import { SleighWipe } from '../../components/public/SleighWipe'
import { TrackDialog } from '../../components/public/TrackDialog'
import { InsetNote } from '../../components/public/PublicForm'
import { forgetFormLink, readFormToken, settleFormLink } from '../../api/formTokens'
import { formLinkEnd } from '../../lib/formLinkEnd'
import { MarketMapLink } from '../../components/public/MarketMapLink'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import { useLocale } from '../../i18n/LocaleContext'
import { formatDateLabel, formatHour } from '../../lib/time'
import { deliveryDatePhrase } from '../../lib/deliveryWindow'
import { formatArrivalRange, TRACKING_BASE_URL } from '../../lib/postShipping'
import { formatPreorderMonth } from '../../lib/preorder'
import { formNeeded, missingDetails } from '../../lib/sendLink'
import type { PayView, TrackView } from '../../domain/types'
import styles from './TrackPage.module.css'

/** Wipe only runs after a code resolves — keep it readable even when the API is instant. */
const MIN_WIPE_MS = 1500
const WIPE_OUT_MS = 380
/** Bounded polling after Stripe returns ?payment=done: up to 8 checks, 1.5s apart (~12s). */
const PAYMENT_POLL_MAX = 8
const PAYMENT_POLL_MS = 1500

type Phase = 'idle' | 'checking' | 'loading' | 'leaving' | 'done'
type PaymentReturnPhase = 'none' | 'polling' | 'late' | 'processing' | 'confirmed' | 'cancelled'

/** Two overlapping sheets, in the line style of the other public icons (24px grid, 1.9 stroke, round corners). */
function CopyIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="8.5" y="8.5" width="12" height="12" rx="2.6" />
      <path d="M15.5 8.5V6.1a2.6 2.6 0 0 0-2.6-2.6H6.1a2.6 2.6 0 0 0-2.6 2.6v6.8a2.6 2.6 0 0 0 2.6 2.6h2.4" />
    </svg>
  )
}

export function TrackPage() {
  const { t, locale } = useLocale()
  const { code: codeParam } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const paymentParam = searchParams.get('payment')
  // Arriving from the QR form: confirm the save once, here where the order state is shown.
  const formSaved = !!(useLocation().state as { formSaved?: boolean } | null)?.formSaved
  const timers = useRef<number[]>([])
  const savedNotice = useRef<HTMLParagraphElement>(null)

  const savedFocused = useRef(false)
  const staffDevice = searchParams.get('staff') === '1'
  // One anonymous page view per visit; the stall iPad (?staff=1) is not a visitor.
  useEffect(() => { if (!staffDevice) void api.metrics.track({ event: 'track_view' }).catch(() => {}) }, [staffDevice])
  const dialogOpener = useRef<HTMLButtonElement | null>(null)

  const [fetchPhase, setPhase] = useState<Phase>(codeParam ? 'checking' : 'idle')
  const [payPhase, setPayPhase] = useState<PaymentReturnPhase>(() => (
    paymentParam === 'done' ? 'polling' : paymentParam === 'cancelled' ? 'cancelled' : 'none'
  ))
  const [payPollKey, setPayPollKey] = useState(0)
  const [reloadKey, setReloadKey] = useState(0)
  const [loaded, setLoaded] = useState<TrackView | null>(null)
  const [fetchError, setError] = useState('')
  const [dialogOpen, setDialogOpen] = useState(!codeParam)
  const [copyMessage, setCopyMessage] = useState('')
  /** The form of this order, for the phone that holds its link: still to be sent, or sent and still open to changes. */
  const [formLink, setFormLink] = useState<{ code: string; token: string; sent: boolean; needsForm: boolean } | null>(null)
  /** Payment view from this phone's token: open online payment CTA and deposit breakdown on Track. */
  const [payInfo, setPayInfo] = useState<{ code: string; token: string; view: PayView } | null>(null)

  // Stripe cancel: take the customer right back to the saved link on this phone with everything they typed intact.
  useEffect(() => {
    if (!codeParam || paymentParam !== 'cancelled') return
    const key = `awg-pay-return:${codeParam.toUpperCase()}`
    let target: string | null = null
    try {
      const stored = sessionStorage.getItem(key)
      if (stored && (stored.startsWith('/form/') || stored.startsWith('/pay/'))) target = stored
    } catch { /* ignore */ }
    if (!target && !staffDevice) {
      const token = readFormToken(codeParam)
      if (token) target = `/form/${encodeURIComponent(token)}`
    }
    if (target) {
      void navigate(target, { replace: true, state: { paymentCancelled: true } })
    } else {
      setPayPhase('cancelled')
    }
  }, [codeParam, paymentParam, staffDevice, navigate])

  // Stripe done: bounded polling until the server confirms the payment (returning from Stripe is never proof of payment).
  useEffect(() => {
    if (!codeParam || paymentParam !== 'done') return
    let cancelled = false
    let pollTimer = 0
    let attempt = 0
    setPayPhase('polling')
    setDialogOpen(false)
    setError('')

    const check = async () => {
      try {
        const data = await api.tracking.getByCode(codeParam)
        if (cancelled) return
        setLoaded(data)
        const token = !staffDevice ? readFormToken(data.code) : null
        const payView = token ? await api.pay.view(token).catch(() => null) : null
        if (cancelled) return
        if (token && payView) setPayInfo({ code: data.code, token, view: payView })
        // Only the server's word counts: paid, or a deposit with this link's request closed. A deposit recorded before
        // (paying the rest) proves nothing on its own, so without the link's view the page keeps checking.
        const confirmed = data.paymentState === 'paid'
          || (data.paymentState === 'deposit' && (payView?.state === 'none' || payView?.state === 'settled'))
        if (confirmed) {
          setPayPhase('confirmed')
          setPhase('done')
          return
        }
        // A bank payment (e.g. SEPA) can take days: say so instead of "check again in a few minutes".
        if (payView?.state === 'processing') {
          setPayPhase('processing')
          setPhase('done')
          return
        }
      } catch {
        // Keep polling within the bound on transient errors.
      }
      attempt += 1
      if (attempt < PAYMENT_POLL_MAX) {
        pollTimer = window.setTimeout(() => { void check() }, PAYMENT_POLL_MS)
      } else if (!cancelled) {
        setPayPhase('late')
        setPhase('done')
      }
    }
    void check()
    return () => {
      cancelled = true
      window.clearTimeout(pollTimer)
    }
  }, [codeParam, paymentParam, payPollKey, staffDevice])

  useEffect(() => {
    if (!codeParam || paymentParam === 'done') return

    let cancelled = false
    setPhase('checking')
    setDialogOpen(false)
    setLoaded(null)
    setError('')

    api.tracking
      .getByCode(codeParam)
      .then((data) => {
        if (cancelled) return
        setLoaded(data)
        setError('')
        if (formSaved || paymentParam === 'cancelled') { setPhase('done'); return }
        setPhase('loading')
        timers.current.push(
          window.setTimeout(() => {
            if (cancelled) return
            setPhase('leaving')
            timers.current.push(
              window.setTimeout(() => {
                if (!cancelled) setPhase('done')
              }, WIPE_OUT_MS),
            )
          }, MIN_WIPE_MS),
        )
      })
      .catch((err) => {
        if (cancelled) return
        setLoaded(null)
        // Name the code that was looked up, so a typo is easy to spot.
        const notFound = !(err && typeof err === 'object' && 'code' in err) || (err as { code?: string }).code === 'ORDER_NOT_FOUND'
        setError(notFound ? t('trackMissBody', { code: codeParam.toUpperCase() }) : apiError(err, locale, t('trackNotFound')).text)
        setPhase('done')
        setDialogOpen(false)
      })

    return () => {
      cancelled = true
      timers.current.forEach(window.clearTimeout)
      timers.current = []
    }
  }, [codeParam, paymentParam, reloadKey, t, locale, formSaved])

  const loadedCode = loaded?.code
  const orderCancelled = loaded?.status === 'cancelled'
  useEffect(() => {
    const token = loadedCode && !staffDevice ? readFormToken(loadedCode) : null
    if (!loadedCode || !token) return
    // A cancelled order's form is closed for good: nothing to ask, and this phone stops being led to it.
    if (orderCancelled) { forgetFormLink(token); return }
    let cancelled = false
    // The form itself says whether it still takes changes; a link that no longer works shows nothing.
    // What it answers also corrects what this phone believes: sent from another device, closed, or gone.
    api.forms.getForm(token)
      .then(form => {
        const missing = missingDetails({
          customer: form.customer,
          items: form.items ?? [form.item],
          needsAddress: form.needsAddress,
          address: form.address,
        })
        const needsForm = !form.alreadySubmitted && formNeeded(missing)
        if (form.alreadySubmitted || !form.editable) settleFormLink(token)
        // Also clears what an earlier look at this order left on screen: the form may have closed since.
        if (!cancelled) setFormLink(form.editable ? { code: loadedCode, token, sent: form.alreadySubmitted, needsForm } : null)
      })
      .catch(error => {
        const end = formLinkEnd(error)
        if (end === 'locked') settleFormLink(token)
        // Only the form's own word that it is over. "Not valid" forgets nothing here: Track did not open the link,
        // and the same link is what shows this customer their own delivery details on this page.
        else if (end === 'cancelled' || end === 'expired') forgetFormLink(token)
        if (!cancelled && end) setFormLink(null)
      })
    api.pay.view(token)
      .then(next => {
        if (!cancelled) setPayInfo({ code: loadedCode, token, view: next })
      })
      .catch(() => {
        if (!cancelled) setPayInfo(current => current?.code === loadedCode ? null : current)
      })
    return () => { cancelled = true }
  }, [loadedCode, orderCancelled, staffDevice])

  /** Without a code in the URL there is nothing to show, whatever a previous lookup left behind. */
  const phase: Phase = codeParam ? fetchPhase : 'idle'
  const view = codeParam ? loaded : null
  const form = view && formLink?.code === view.code && view.status !== 'cancelled' ? formLink : null
  const activePay = view && payInfo?.code === view.code && view.status !== 'cancelled' ? payInfo : null
  const error = codeParam ? fetchError : ''
  // The confirmation lives inside the card, so it is focused once the card is on screen.
  useEffect(() => {
    if ((!formSaved && payPhase !== 'confirmed') || phase !== 'done' || savedFocused.current) return
    savedFocused.current = true
    savedNotice.current?.focus()
  }, [formSaved, payPhase, phase])

  const status = view?.status ?? 'preparing'
  const isPost = view?.when.kind === 'post' || view?.delivery?.kind === 'post'
  const done = status === 'shipped' || status === 'delivered'
  const payOpen = Boolean(activePay && activePay.view.state === 'due' && activePay.view.available && activePay.view.amountDue > 0 && status !== 'cancelled')
  const money = (value: number) => new Intl.NumberFormat(locale === 'de' ? 'de-AT' : 'en-IE', { style: 'currency', currency: 'EUR' }).format(value)
  const statusLabel =
    status === 'cancelled' ? t('orderCancelled') : payOpen ? t('payment_unpaid') : status === 'shipped' ? t('shipped') : status === 'delivered' ? t('delivered') : status === 'ready' ? t('ready') : t('preparing')
  const stepIndex = done ? 2 : status === 'ready' ? 1 : 0
  const steps = [t('stepPainting'), t('ready'), isPost ? t('stepShipping') : t('stepHandover')]
  /** Sleigh only after a hit — misses use the page recovery state without this animation. */
  const showWipe = phase === 'loading' || phase === 'leaving'

  /** Two short lines: the slot or arrival range, then how long the stall is still around. */
  const whenLines: string[] = []
  let marketWhen: ReactNode = null
  // The server builds the link; only ever follow the Post's own tracking page.
  const trackingUrl = view?.trackingUrl?.startsWith(TRACKING_BASE_URL) ? view.trackingUrl : null
  // Where the parcel is, as post.at last told the server; the link below shows the live state.
  const parcelText = view?.parcelState === 'delivered'
    ? ({ hand: 'parcelDeliveredHand', mailbox: 'parcelDeliveredMailbox', parcel_box: 'parcelDeliveredBox', post_office: 'parcelCollected', other: 'parcelDelivered', by_hand: 'parcelDeliveredHand' } as const)[view.parcelDelivery ?? 'other']
    : view?.parcelState ? ({ onTheWay: 'parcelOnTheWay', outForDelivery: 'parcelOutForDelivery', pickup: 'parcelPickup' } as const)[view.parcelState] : null
  if (view) {
    const when = view.when
    if (isPost) {
      whenLines.push(t('methodPost'))
      const arrivalFrom = when.arrivalFrom ?? view.delivery?.arrivalFrom ?? view.items[0]?.arrivalFrom
      const arrivalTo = when.arrivalTo ?? view.delivery?.arrivalTo ?? view.items[0]?.arrivalTo
      if (when.preorder && when.date) {
        whenLines.push(t('preorderShipsPhrase', { month: formatPreorderMonth(when.date, locale) }))
      } else if (arrivalFrom && arrivalTo) {
        whenLines.push(t('estimatedArrivalPhrase', { range: formatArrivalRange(arrivalFrom, arrivalTo, locale) }))
      }
    } else if (when.kind === 'vienna') {
      // What on the first line, when on the second.
      whenLines.push(t('whenVienna'))
      if (when.date) whenLines.push(deliveryDatePhrase(when.date, locale))
    } else if (when.kind === 'market') {
      const head = [
        when.date ? formatDateLabel(when.date, locale === 'de' ? 'de-AT' : 'en-GB') : null,
        when.fromHour != null ? t('whenFrom', { time: formatHour(when.fromHour) }) : null,
      ]
        .filter(Boolean)
        .join(' · ')
      if (head) whenLines.push(head)
      if (when.marketName && when.untilHour != null) {
        // The market in the sentence is the Google Maps link.
        const [before, after] = t('whenAtUntil', { market: '\u0001', time: formatHour(when.untilHour) }).split('\u0001')
        marketWhen = <>{before}<MarketMapLink name={when.marketName} inline />{after}</>
      }
    }
    if (whenLines.length === 0 && !marketWhen) whenLines.push(t('whenTbd'))
  }

  // Track has no fee field: for Post orders the difference between the list total and ornaments is the shipping line.
  // Item costs are list prices; a stall discount is its own line so the receipt adds up to the total.
  const discount = view?.discount && view.discount > 0.005 ? view.discount : undefined
  const itemsSum = view ? view.items.reduce((sum, item) => sum + (item.cost ?? 0), 0) : 0
  const listTotal = view?.total != null ? view.total + (discount ?? 0) : undefined
  const shippingFee = view && isPost && listTotal != null && view.items.every(item => item.cost != null) && listTotal - itemsSum > 0.005
    ? Math.round((listTotal - itemsSum) * 100) / 100 : undefined

  // The form was saved or payment confirmed: show the confirmation banner once at the top of the card.
  const savedBanner = payPhase === 'confirmed'
    ? <p ref={savedNotice} tabIndex={-1} className={styles.savedBanner} role="status">{t('payPaidBanner')}</p>
    : payPhase === 'cancelled'
      ? <p className={styles.savedBanner} role="status">{t('payCancelledBanner')}</p>
      : formSaved
        ? <p ref={savedNotice} tabIndex={-1} className={styles.savedBanner} role="status">{t('formSavedBanner')}</p>
        : null

  if (codeParam && (payPhase === 'polling' || payPhase === 'late' || payPhase === 'processing')) {
    const processing = payPhase === 'processing'
    const late = payPhase === 'late' || processing
    const lateCode = loaded?.code ?? codeParam.toUpperCase()
    return (
      <div className={styles.page}>
        <section className={styles.card} role="status" aria-live="polite">
          <div className={styles.art}>
            <PaintingOrnament label={t('artPainting')} />
          </div>
          <div className={styles.details}>
            <h1 className={styles.title}>{processing ? t('payProcessing') : late ? t('payLateTitle') : t('payChecking')}</h1>
            {processing ? null : <p className={styles.sub}>{late ? t('payLateBody') : t('payCheckingBody')}</p>}
            {late ? (
              <>
                <p className={styles.lateCode}>
                  <span>{t('trackCode')}</span>
                  <strong className={styles.code}>{lateCode}</strong>
                </p>
                {processing ? null : (
                  <Button size="lg" fullWidth className={styles.openBtn} onClick={() => setPayPollKey(n => n + 1)}>
                    {t('payRecheck')}
                  </Button>
                )}
                <section className={styles.contact} aria-labelledby="track-late-contact">
                  <h2 id="track-late-contact" className={styles.contactTitle}>{t('trackContact')}</h2>
                  <div className={styles.contactActions}>
                    <a className={`${styles.contactBtn} ${styles.instagram}`} href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
                      <InstagramIcon className={styles.contactIcon} />
                      <span>Instagram</span>
                    </a>
                    <a className={`${styles.contactBtn} ${styles.mail}`} href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(lateCode)}`}>
                      <MailIcon className={styles.contactIcon} />
                      <span>{CONTACT_EMAIL}</span>
                    </a>
                  </div>
                </section>
              </>
            ) : (
              <div className={styles.payLoader} aria-hidden="true"><i /><i /><i /></div>
            )}
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className={styles.page}>
      {showWipe ? <SleighWipe label={t('sleigh')} leaving={phase === 'leaving'} /> : null}

      {view && phase === 'done' ? (
        <section className={styles.card} aria-live="polite">
          {savedBanner}
          <div className={styles.art}>
            {status === 'cancelled' ? null : status === 'preparing' ? (
              <PaintingOrnament label={t('artPainting')} />
            ) : (
              <GiftBoxReady label={t('artReady')} />
            )}
          </div>

          <div className={styles.details}>
            <span
              className={`${styles.chip} ${
                status === 'cancelled' ? '' : payOpen || status === 'preparing' ? styles.chipWork : done ? styles.chipDone : styles.chipReady
              }`}
            >
              {statusLabel}
            </span>
            <h1 className={styles.title}>{view.customerName && view.customerName !== 'Walk-in' ? t('trackGreeting', { name: view.customerName }) : (locale === 'de' ? 'Deine Bestellung' : 'Your order')}</h1>

            {status === 'cancelled' ? <p>{t('orderCancelledBody')}</p> : payOpen ? null : <ProgressSteps labels={steps} current={stepIndex} label={t('shopProgress')} />}

            {payOpen && activePay ? (
              <div className={styles.formMissing}>
                {form?.needsForm ? <InsetNote><p>{t('trackFormMissing')}</p></InsetNote> : null}
                <ButtonLink
                  to={form?.needsForm ? `/form/${encodeURIComponent(activePay.token)}` : `/pay/${encodeURIComponent(activePay.token)}`}
                  size="lg"
                  fullWidth
                >
                  {t(activePay.view.mode === 'deposit' ? 'payContinueDeposit' : 'payContinueFull', { amount: money(activePay.view.amountDue) })}
                </ButtonLink>
              </div>
            ) : form?.needsForm ? <div className={styles.formMissing}>
              <InsetNote><p>{t('trackFormMissing')}</p></InsetNote>
              <ButtonLink to={`/form/${encodeURIComponent(form.token)}`} fullWidth>{t('trackFormOpen')}</ButtonLink>
            </div> : null}

            <dl className={styles.facts}>
              <div>
                <dt>{t('trackCode')}</dt>
                <dd className={styles.codeRow}><span className={styles.code}>{view.code}</span>
                  <button type="button" className={styles.copyBtn} aria-label={t('copyCode')} title={t('copyCode')} onClick={() => { void navigator.clipboard.writeText(view.code).then(() => setCopyMessage('copiedCode')).catch(() => setCopyMessage('copyFailed')) }}>
                    <CopyIcon className={styles.copyIcon} />
                  </button>
                  <span role="status" className={styles.copyStatus}>{copyMessage && t(copyMessage)}</span></dd>
              </div>
              {status !== 'cancelled' && <div>
                <dt>{t('pickupWhen')}</dt>
                <dd>
                  {whenLines[0]}
                  {marketWhen ? <span className={styles.whenExtra}>{marketWhen}</span> : null}
                  {whenLines[1] ? <span className={styles.whenExtra}>{whenLines[1].split(/(\d+\.?–\d+\.?)/).map((part, i) => i % 2 === 1 ? <span key={i} className={styles.noBreak}>{part}</span> : part)}</span> : null}
                  {parcelText ? <span className={styles.whenExtra}>{t(parcelText)}</span> : null}
                  {trackingUrl ? (
                    <a className={styles.trackingLink} href={trackingUrl} target="_blank" rel="noopener noreferrer">
                      {t('trackParcel')}
                    </a>
                  ) : null}
                </dd>
              </div>}
            </dl>

            <OrderReceipt
              items={view.items}
              total={view.total}
              paymentState={view.paymentState}
              shipping={shippingFee}
              discount={discount}
              amountPaid={activePay?.view.amountPaid}
              isPost={isPost}
            />

            <section className={styles.contact} aria-labelledby="track-contact">
              <h2 id="track-contact" className={styles.contactTitle}>{t('trackContact')}</h2>
              <div className={styles.contactActions}>
                <a className={`${styles.contactBtn} ${styles.instagram}`} href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer">
                  <InstagramIcon className={styles.contactIcon} />
                  <span>Instagram</span>
                </a>
                <a className={`${styles.contactBtn} ${styles.mail}`} href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(view.code)}`}>
                  <MailIcon className={styles.contactIcon} />
                  <span>{CONTACT_EMAIL}</span>
                </a>
              </div>
            </section>

            <div className={styles.actions}>
              <ButtonLink to="/" variant="secondary">
                {t('backHome')}
              </ButtonLink>
              {/* The quiet actions wrap as one group: with the form link they take the row under the button. */}
              <div className={styles.quietActions}>
                {form?.sent ? <Link className={styles.another} to={`/form/${encodeURIComponent(form.token)}`}>{t('trackFormChange')}</Link> : null}
                <button type="button" className={styles.another} onClick={event => { dialogOpener.current = event.currentTarget; setDialogOpen(true) }}>
                  {t('trackAnother')}
                </button>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {!view && (!!codeParam || !dialogOpen) && phase !== 'checking' && phase !== 'loading' && phase !== 'leaving' ? (
        <section className={`${styles.card} ${error ? styles.emptyCard : ''}`}>
          {savedBanner}
          {!error && <div className={styles.artSmall} aria-hidden="true">
            <PaintingOrnament label={t('artPainting')} />
          </div>}
          <div className={styles.details}>
            <h1 className={styles.title}>{error ? t('trackMissTitle') : t('trackTitle')}</h1>
            <p className={styles.sub}>{error || t('trackLead')}</p>
            <Button size="lg" fullWidth className={styles.openBtn} onClick={event => { dialogOpener.current = event.currentTarget; setDialogOpen(true) }}>
              {t(error ? 'trackAnother' : 'trackOpen')}
            </Button>
            <div className={styles.actions}>
              <ButtonLink to="/" variant="secondary">
                {t('backHome')}
              </ButtonLink>
            </div>
          </div>
        </section>
      ) : null}

      {dialogOpen ? (
        <TrackDialog
          openerRef={dialogOpener}
          onClose={() => setDialogOpen(false)}
          initialCode={codeParam ?? ''}
          onSubmit={(next) => {
            setDialogOpen(false)
            setError('')
            if (next === codeParam) {
              setReloadKey((key) => key + 1)
            } else {
              navigate(`/track/${encodeURIComponent(next)}`)
            }
          }}
        />
      ) : null}
    </div>
  )
}
