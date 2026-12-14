import { DEFAULT_BACK_NAME_MAX, paintedNameValid } from '../../lib/paintedName'
import { keepFormFocusVisible } from '../../lib/publicFormFocus'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../../api/client'
import type { CustomerFormView, OrderItem, PayView } from '../../domain/types'
import { useLocale } from '../../i18n/LocaleContext'
import { apiError } from '../../lib/apiError'
import { isSafeCheckoutUrl } from '../../lib/sendLink'
import { petNameFromBack } from '../../lib/petName'
import { phoneValid } from '../../lib/phone'
import { formatDateLabel, formatHour } from '../../lib/time'
import { deliveryDatePhrase } from '../../lib/deliveryWindow'
import { AUSTRIAN_POSTAL_REGEX, formatArrivalRange } from '../../lib/postShipping'
import { formatPreorderMonth } from '../../lib/preorder'
import { readPhotos } from '../../lib/photoPrepare'
import { fitSend, photoErrorKey } from '../../lib/photoValidation'
import { formDraftKey, restoreFormDraft, serializeFormDraft, type FormDraft, type FormItemDraft } from '../../lib/formDraft'
import { forgetFormLink, noteFormOpened, settleFormLink } from '../../api/formTokens'
import { formLinkEnd, formLinkGone, type FormLinkEnd } from '../../lib/formLinkEnd'
import { PublicPage, PageHeader, PublicState, ErrorSummary, FormActions } from '../../components/public/PublicForm'
import shell from '../../components/public/PublicForm.module.css'
import { ContactFields, type ContactValues } from '../../components/public/ContactFields'
import { OrnamentLoader } from '../../components/public/OrnamentLoader'
import { OptionalNote } from '../../components/public/OptionalNote'
import { MAX_PHOTOS } from '../../components/public/PhotoTiles'
import { Button } from '../../components/ui/Button'
import { ButtonLink } from '../../components/ui/ButtonLink'
import { FormItems } from './form/FormItems'
import styles from './FormPage.module.css'

type Terminal = FormLinkEnd
const terminalFor = formLinkEnd
const terminalTitle = { expired: 'formExpiredTitle', cancelled: 'formCancelledTitle', invalid: 'formInvalidTitle', locked: 'formLockedTitle' } as const
const empty: FormDraft = { customerName: '', phone: '', email: '', address: { line1: '', line2: '', postalCode: '', city: '' }, items: [] }
function targets(view: CustomerFormView): OrderItem[] {
  const custom = (view.items ?? [view.item]).filter(item => item.kind === 'custom')
  return custom.length ? custom : [view.item]
}
function fromView(view: CustomerFormView): FormDraft {
  return { customerName: view.customer.name === 'Walk-in' ? '' : view.customer.name, phone: view.customer.phone, email: view.customer.email,
    address: view.address ?? empty.address,
    items: targets(view).map(item => ({ orderItemId: item.id, petName: item.petName, backName: item.backName, note: item.note, photos: item.photos, photosNeedReload: false })),
  }
}

/** Answers of `POST /api/pay/{token}` that mean the payment itself changed, not that the request failed. */
const PAY_STATE_CODES = new Set(['ONLINE_PAYMENT_DONE', 'ONLINE_PAYMENT_NOT_REQUESTED', 'ONLINE_PAYMENT_CHANGED', 'ONLINE_PAYMENT_REVIEW', 'ONLINE_PAYMENT_PROCESSING'])

function keepParts(line: string): string {
  return line.split(' · ').map(part => part.replace(/ /g, '\u00a0')).join(' · ')
}

export function FormPage() {
  const { token = '' } = useParams()
  return <CustomerForm key={token} token={token} />
}

function CustomerForm({ token }: { token: string }) {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const paymentCancelled = Boolean((location.state as { paymentCancelled?: boolean } | null)?.paymentCancelled)
  const staffHandoff = searchParams.get('staff') === '1'
  // One anonymous page view per form link; the stall iPad (?staff=1) is not a visitor.
  useEffect(() => { if (!staffHandoff) void api.metrics.track({ event: 'form_view' }).catch(() => {}) }, [staffHandoff])
  const { t, locale } = useLocale()
  const [view, setView] = useState<CustomerFormView | null>(null)
  const [payView, setPayView] = useState<PayView | null>(null)
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [issue, setIssue] = useState<unknown>(null)
  const [terminal, setTerminal] = useState<Terminal>(null)
  const [draft, setDraft] = useState<FormDraft>(empty)
  // Store translation keys for local validation and translate server problems at render time.
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [serverField, setServerField] = useState<{ id: string; issue: unknown } | null>(null)
  const [photoErrors, setPhotoErrors] = useState<Record<string, string>>({})
  const [reading, setReading] = useState(0)
  const [sending, setSending] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const navigate = useNavigate()
  const sendingRef = useRef(false)
  // The letter limit is a staff setting; the server re-checks it, so the default is only a fallback.
  const [backNameMax, setBackNameMax] = useState(DEFAULT_BACK_NAME_MAX)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const loadLimit = useCallback(() => api.shop.getConfig()
    .then(config => { if (alive.current && config.backNameMax) setBackNameMax(config.backNameMax); return true })
    .catch(() => false), [])
  // On a weak connection the first read can fail: without the saved limit the hint and the green state would promise
  // more letters than the server accepts, so it is read again.
  // Two more tries at most, spread out with a random delay: many phones at a busy stall must not hit a struggling
  // server in step (security review, 2026-12-01).
  useEffect(() => {
    let cancelled = false, timer = 0, tries = 0
    const read = () => { void loadLimit().then(ok => { if (!ok && !cancelled && ++tries < 3) timer = window.setTimeout(read, 2000 * tries + Math.random() * 2000) }) }
    read()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [loadLimit])
  const uploads = useRef(new Set<string>())
  // One screen: nothing takes the focus on load. A failed check or send asks for the field or the message.
  const focusRequest = useRef<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([
      api.forms.getForm(token),
      api.pay.view(token).catch(() => null),
    ]).then(([data, pay]) => {
      if (!active) return
      // The customer's phone keeps the way back to this form from the first time it opens it; the stall iPad keeps nothing.
      // A form that takes no more changes needs no way back: a phone that never held its link does not start now.
      if (data.editable || staffHandoff) noteFormOpened(data.orderCode, token, data.alreadySubmitted, !staffHandoff)
      else settleFormLink(token)
      const source = fromView(data)
      let restored = source
      try { const raw = sessionStorage.getItem(formDraftKey(token)); if (raw) restored = restoreFormDraft(raw, source) } catch { setStorageError(true) }
      setDraft(restored); setView(data); setPayView(pay); setTerminal(data.editable ? null : 'locked')
    }).catch(error => {
      if (!active) return
      const end = terminalFor(error)
      // A link that is cancelled, expired or not valid is not offered to this phone again; one that closed is no longer waiting.
      if (end === 'locked') settleFormLink(token)
      else if (formLinkGone(error)) forgetFormLink(token)
      setIssue(error); setTerminal(end)
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token, retry, staffHandoff])

  useEffect(() => {
    if (loading || !view || terminal) return
    try { sessionStorage.setItem(formDraftKey(token), serializeFormDraft(draft)) } catch { const timer = window.setTimeout(() => setStorageError(true), 0); return () => window.clearTimeout(timer) }
  }, [draft, token, view, loading, terminal])

  useEffect(() => {
    if (loading) return
    if (terminal || !view) { const title = document.querySelector<HTMLElement>('main h1'); if (title) { title.tabIndex = -1; title.focus() }; return }
    const id = focusRequest.current
    if (id) {
      const field = document.getElementById(id) ?? document.getElementById(id.replace('photos-', 'photos-block-'))
      const details = field?.closest('details')
      if (details) details.open = true
      // The field may already hold the focus (the send button keeps it there): focusing again would not scroll.
      field?.focus({ preventScroll: true }); field?.scrollIntoView({ block: 'center', behavior: 'instant' }); focusRequest.current = null
    }
  }, [loading, terminal, errors, serverField, view, issue])

  useEffect(() => {
    const title = loading || !terminal ? t('formTitle') : t(terminalTitle[terminal])
    document.title = `${title} · ${t('brand')}`
  }, [loading, terminal, view, t])

  const formItems = view ? targets(view) : []
  const displayedErrors = { ...Object.fromEntries(Object.entries(errors).map(([id, key]) => [id, t(key, { max: backNameMax })])), ...(serverField ? { [serverField.id]: apiError(serverField.issue, locale, t('shopFixErrors')).text } : {}) }
  const allItems = view ? view.items ?? [view.item] : []
  const summaryErrors = Object.fromEntries(Object.entries(displayedErrors).map(([id, message]) => {
    const index = allItems.findIndex(item => ['pet', 'back', 'photos', 'note'].some(prefix => id === `${prefix}-${item.id}`))
    return [id, allItems.length > 1 && index >= 0 ? `${t('ornamentN', { n: index + 1 })}: ${message}` : message]
  }))
  const handoffs = [...new Set((view?.handoffs ?? []).map(handoff => handoff.kind === 'post'
    ? [t('methodPost'), handoff.preorder && handoff.date ? t('preorderShipsPhrase', { month: formatPreorderMonth(handoff.date, locale) }) : handoff.arrivalFrom && handoff.arrivalTo ? t('estimatedArrivalPhrase', { range: formatArrivalRange(handoff.arrivalFrom, handoff.arrivalTo, locale) }) : ''].filter(Boolean).join(' · ')
    : handoff.kind === 'vienna'
      ? [t('whenVienna'), handoff.date ? deliveryDatePhrase(handoff.date, locale) : ''].filter(Boolean).join(' · ')
      : handoff.kind === 'unknown' ? t('whenTbd')
        : [handoff.marketName, handoff.date ? formatDateLabel(handoff.date, locale === 'de' ? 'de-AT' : 'en-GB') : '', handoff.fromHour != null ? t('whenFrom', { time: formatHour(handoff.fromHour) }) : ''].filter(Boolean).join(' · ')))]

  function clear(ids: string[]) {
    setErrors(current => Object.fromEntries(Object.entries(current).filter(([id]) => !ids.includes(id))))
    setServerField(current => current && ids.includes(current.id) ? null : current)
    setIssue(null)
  }
  function patchItem(id: string, partial: Partial<FormItemDraft>) {
    // A paid name on the back is the pet's name (same rule as /buy): it is asked once.
    const named = !!view && targets(view).find(source => source.id === id)?.withName
    setDraft(current => ({ ...current, items: current.items.map(item => { if (item.orderItemId !== id) return item; const next = { ...item, ...partial }; return named ? { ...next, petName: petNameFromBack(next.backName) } : next }) }))
    clear(Object.keys(partial).map(key => `${({ petName: 'pet', backName: 'back' } as Record<string, string>)[key] ?? key}-${id}`))
  }
  function patchContact(partial: Partial<ContactValues>) {
    const ids: Record<string, string> = { customerName: 'name', postalCode: 'postal' }
    clear(Object.keys(partial).map(key => `form-${ids[key] ?? key}`))
    setDraft(current => ({ ...current, customerName: partial.customerName ?? current.customerName, email: partial.email ?? current.email, phone: partial.phone ?? current.phone,
      address: { ...current.address, ...Object.fromEntries(Object.entries(partial).filter(([key]) => ['line1', 'line2', 'postalCode', 'city'].includes(key))) } }))
  }
  function validate(): Record<string, string> {
    const found: Record<string, string> = {}
    for (const item of draft.items) {
      const source = formItems.find(row => row.id === item.orderItemId)
      // Same order as on screen (photo, then name): the first problem found is the one that takes the focus.
      if (!item.photos.length) found[`photos-${item.orderItemId}`] = 'shopNeedPhotoShop'
      if (source?.withName && !paintedNameValid(item.backName, backNameMax, source.backName)) found[`back-${item.orderItemId}`] = item.backName ? 'formPaintedNameTooLong' : 'formNeedBackName'
    }
    if (!draft.customerName.trim()) found['form-name'] = 'formNeedName'
    if (!draft.email.trim()) found['form-email'] = 'formNeedEmail'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) found['form-email'] = 'invalidEmail'
    if (!draft.phone.trim()) found['form-phone'] = 'formNeedPhone'
    else if (!phoneValid(draft.phone)) found['form-phone'] = 'phoneInvalid'
    if (view?.needsAddress) {
      if (!draft.address.line1.trim()) found['form-line1'] = 'formNeedStreet'
      if (!AUSTRIAN_POSTAL_REGEX.test(draft.address.postalCode.trim())) found['form-postal'] = 'shopPostalInvalid'
      if (!draft.address.city.trim()) found['form-city'] = 'formNeedCity'
    }
    return found
  }
  function validateField(id: string) {
    const key = validate()[id]
    setErrors(current => { const next = { ...current }; if (key) next[id] = key; else delete next[id]; return next })
  }
  function showErrors(found: Record<string, string>): boolean {
    if (!Object.keys(found).length) return false
    focusRequest.current = Object.keys(found)[0]; setErrors(found); setServerField(null); return true
  }
  async function addFiles(id: string, files: File[]) {
    if (uploads.current.has(id)) return
    const current = draft.items.find(item => item.orderItemId === id)
    if (!current) return
    uploads.current.add(id); setReading(count => count + 1)
    const room = MAX_PHOTOS - current.photos.length
    try {
      const results = await readPhotos(files.slice(0, room), api.uploads.toPhoto)
      const read = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      // Photos sent as they are (the browser could not redraw them) can pass what one send carries: refuse them here, at their ornament.
      const { kept: photos, refused } = fitSend(draft.items.flatMap(item => item.photos), read)
      setDraft(previous => ({ ...previous, items: previous.items.map(item => item.orderItemId === id ? { ...item, photos: [...item.photos, ...photos].slice(0, MAX_PHOTOS), photosNeedReload: photos.length ? false : item.photosNeedReload } : item) }))
      if (photos.length) clear([`photos-${id}`])
      setPhotoErrors(previous => ({ ...previous, [id]: refused ? 'photoTooLarge' : photoErrorKey(results) || (files.length > room ? 'shopPhotoLimit' : '') }))
    } finally { uploads.current.delete(id); setReading(count => count - 1) }
  }
  const payDue = Boolean(payView && payView.state === 'due' && payView.available && payView.amountDue > 0)
  const money = (value: number) => new Intl.NumberFormat(locale === 'de' ? 'de-AT' : 'en-IE', { style: 'currency', currency: 'EUR' }).format(value)
  const isPostOrder = Boolean(view?.needsAddress || (view?.handoffs ?? []).some(handoff => handoff.kind === 'post'))
  const summaryHandoffLabel = isPostOrder ? t('payShipLabel') : t('payPickupLabel')
  const summaryDiscount = view?.discount && view.discount > 0.005 ? view.discount : undefined
  const summaryItemsSum = allItems.reduce((sum, item) => sum + (item.cost ?? 0), 0)
  const summaryListTotal = payView != null ? payView.total + (summaryDiscount ?? 0) : undefined
  const summaryShipping = isPostOrder && summaryListTotal != null && allItems.length > 0
    && allItems.every(item => item.cost != null) && summaryListTotal - summaryItemsSum > 0.005
    ? Math.round((summaryListTotal - summaryItemsSum) * 100) / 100
    : undefined

  async function submit() {
    if (sendingRef.current || uploads.current.size || showErrors(validate())) return
    sendingRef.current = true; setSending(true); setIssue(null); setServerField(null)
    let saved = false
    try {
      const result = await api.forms.submitForm(token, { address: view?.needsAddress ? draft.address : undefined, customerName: draft.customerName, phone: draft.phone, email: draft.email, locale,
        items: draft.items.map(({ orderItemId, petName, backName, note, photos }) => ({ orderItemId, petName: formItems.find(source => source.id === orderItemId)?.withName && backName.trim() ? petNameFromBack(backName) : petName, backName, note, photos })),
      }, { rememberToken: !staffHandoff })
      saved = true
      // The server keeps everything on this form now, photos included, so the draft kept for a reload goes at once,
      // whatever page comes next. Left behind on the way to the payment page, it listed no saved photo (they were
      // still local when it was written) and hid them when the customer came back from Stripe without paying.
      try { sessionStorage.removeItem(formDraftKey(token)) } catch { setStorageError(true) }
      if (payDue) {
        try { sessionStorage.setItem(`awg-pay-return:${result.orderCode.toUpperCase()}`, `/form/${encodeURIComponent(token)}`) } catch { /* ignore */ }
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
        return
      }
      // The Track page already shows the order state: go there and confirm the save once.
      // The stall iPad keeps ?staff=1 on Track too, so its redirect is not counted as a customer visit.
      void navigate(`/track/${encodeURIComponent(result.orderCode)}${staffHandoff ? '?staff=1' : ''}`, { replace: true, state: { formSaved: true } })
    } catch (error) {
      // Saved, but the payment changed meanwhile (paid, stopped, amount changed, under review, on its way): the pay
      // page shows that state honestly instead of a button that would save and fail again.
      const code = (error as { code?: string } | null)?.code
      if (saved && code && PAY_STATE_CODES.has(code)) {
        try { sessionStorage.removeItem(formDraftKey(token)) } catch { setStorageError(true) }
        void navigate(`/pay/${encodeURIComponent(token)}${staffHandoff ? '?staff=1' : ''}`, { replace: true })
        return
      }
      const terminal = terminalFor(error)
      if (terminal) {
        // The same as on opening: a closed form is no longer waiting, a dead link is not offered again.
        if (terminal === 'locked') settleFormLink(token)
        else if (formLinkGone(error)) forgetFormLink(token)
        setTerminal(terminal); setIssue(error); return
      }
      const field = apiError(error, locale, t('formSaveError')).field ?? ''
      const match = field.match(/^items\[(\d+)\]\.(\w+)/)
      const item = match ? draft.items[Number(match[1])] : ['photos', 'petName', 'backName'].includes(field) ? draft.items[0] : undefined
      const name = match?.[2] ?? field
      const itemIds: Record<string, string> = { petName: 'back', backName: 'back', note: 'note', photos: 'photos' }
      const contactIds: Record<string, string> = { customerName: 'form-name', phone: 'form-phone', email: 'form-email', address: 'form-line1', 'address.line1': 'form-line1', 'address.line2': 'form-line2', 'address.postalCode': 'form-postal', 'address.city': 'form-city' }
      const id = item && itemIds[name] ? `${itemIds[name]}-${item.orderItemId}` : contactIds[field]
      // A refused name usually means the letter limit on screen is not the saved one: read it again.
      if (name === 'backName' || name === 'petName') void loadLimit()
      if (id) { focusRequest.current = id; setErrors({}); setServerField({ id, issue: error }) }
      // A failed send must be seen: the message takes the focus, which also scrolls it into view on a phone.
      else { focusRequest.current = 'form-issue'; setIssue(error) }
    } finally { sendingRef.current = false; setSending(false) }
  }

  if (loading) return <PublicPage><OrnamentLoader /></PublicPage>
  if (terminal || !view) return <PublicState title={t(terminal ? terminalTitle[terminal] : 'formLoadTitle')} error={terminal !== 'locked'}>
    <p>{terminal ? t(`formState_${terminal}`) : apiError(issue, locale, t('formLoadError')).text}</p>
    {!terminal && <Button onClick={() => { setLoading(true); setIssue(null); setTerminal(null); focusRequest.current = 'form-heading'; setRetry(value => value + 1) }}>{t('shopRetry')}</Button>}
    {view && terminal === 'locked' ? <ButtonLink to={`/track/${encodeURIComponent(view.orderCode)}`}>{t('goTrack')}</ButtonLink> : <ButtonLink to="/">{t('backHome')}</ButtonLink>}
  </PublicState>

  // A contact field turns green as soon as what is in it is acceptable (the same rules `validate` applies on send).
  const problems = validate()
  const filled: Record<string, string> = { 'form-name': draft.customerName, 'form-email': draft.email, 'form-phone': draft.phone,
    ...(view.needsAddress ? { 'form-line1': draft.address.line1, 'form-postal': draft.address.postalCode, 'form-city': draft.address.city ?? '' } : {}) }
  const validFields = Object.keys(filled).filter(id => filled[id].trim() && !problems[id] && !displayedErrors[id])
  const contactDone = validFields.length === Object.keys(filled).length
  // One screen and one button that sends (owner, 2026-12-01): customers took "Weiter" for the end and left the
  // review step without sending. What was set at the stall is shown closed; what is missing is a short checklist.
  return <form data-public-page className={`${shell.page} ${styles.form}`} noValidate onFocus={keepFormFocusVisible}
    // One screen: Enter (or "Go" on a phone keyboard) inside a field moves on to the next one. Only the button sends,
    // so nobody sends before reaching the note at the end.
    onKeyDown={event => {
      const target = event.target as HTMLElement
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || !(target instanceof HTMLInputElement) || target.type === 'file') return
      event.preventDefault()
      const fields = [...event.currentTarget.querySelectorAll<HTMLElement>('input:not([type="file"]), textarea, button[type="submit"]')]
      fields[fields.indexOf(target) + 1]?.focus()
    }}
    onSubmit={event => { event.preventDefault(); if (uploads.current.size) return; void submit() }}>
    <PageHeader id="form-heading" title={t('formTitle')}><p>{t(view.alreadySubmitted && draft.items.every(item => item.photos.length > 0 && !item.photosNeedReload) ? 'formLeadSaved' : allItems.length > 1 ? 'formLeadMany' : 'formLead')}</p></PageHeader>
    {paymentCancelled && <p className={styles.muted} role="status">{t('payCancelledBanner')}</p>}
    {storageError && <p className={styles.muted} role="status">{t('shopStorageError')}</p>}
    {issue != null && <p id="form-issue" tabIndex={-1} className={styles.error} role="alert">{apiError(issue, locale, t('formSaveError')).text}</p>}
    <section className={styles.step} aria-labelledby="form-heading">
      {/* Keeps the outline h1 → h2 → h3 (ornament headings, the order strip and the error summary are h3). */}
      <h2 className="visually-hidden">{t(allItems.length > 1 ? 'formOrnamentsMany' : 'formOrnamentsOne')}</h2>
      <ErrorSummary errors={summaryErrors} onFocus={id => { const control = document.getElementById(id) ?? document.getElementById(id.replace('photos-', 'photos-block-')); const details = control?.closest('details'); if (details) details.open = true; control?.focus() }} />
      <div className={styles.details}>
        <div className={styles.ornaments}><FormItems backNameMax={backNameMax} items={view.items ?? [view.item]} draft={draft.items} errors={displayedErrors} photoErrors={Object.fromEntries(Object.entries(photoErrors).map(([id, key]) => [id, key ? t(key) : '']))} patch={patchItem} addFiles={addFiles} validate={validateField} /></div>
        <div className={`${styles.contact} ${styles.task}`} data-done={contactDone}><ContactFields prefix="form" values={{ ...draft, ...draft.address, line2: draft.address.line2 ?? '' }} onChange={patchContact} error={id => displayedErrors[id]} onBlur={validateField} withAddress={view.needsAddress} announceErrors={false} validFields={validFields} deliveryPhone={view.needsAddress} examples /></div>
        {/* The optional note comes last (owner, 2026-12-01), open and with an example of what to write. */}
        <div className={styles.notes}>{draft.items.map(item => <OptionalNote key={item.orderItemId} open id={`note-${item.orderItemId}`} placeholder={t('formNotePlaceholder')}
          label={draft.items.length > 1 ? `${t('optionalNote')} · ${t('ornamentN', { n: allItems.findIndex(row => row.id === item.orderItemId) + 1 })}` : undefined}
          value={item.note} onChange={note => patchItem(item.orderItemId, { note })} error={displayedErrors[`note-${item.orderItemId}`]} announceError={false} />)}</div>
        {(handoffs.length > 0 || (payDue && payView)) && (
          <dl className={styles.orderSummary}>
            {handoffs.map(line => (
              <div key={line} className={styles.summaryStack}>
                <dt>{summaryHandoffLabel}</dt>
                <dd>{keepParts(line)}</dd>
              </div>
            ))}
            {payDue && payView ? (
              <>
                {summaryShipping ? (
                  <div className={styles.summaryMoney}>
                    <dt>{t('methodPost')}</dt>
                    <dd>{money(summaryShipping)}</dd>
                  </div>
                ) : null}
                {summaryDiscount ? (
                  <div className={styles.summaryMoney}>
                    <dt>{t('receiptDiscount')}</dt>
                    <dd>−{money(summaryDiscount)}</dd>
                  </div>
                ) : null}
                <div className={styles.summaryMoney}>
                  <dt>{t('formSummaryTotal')}</dt>
                  <dd>{money(payView.total)}</dd>
                </div>
                {/* Paying the rest after a deposit: the rows add up to what the button charges. */}
                {payView.amountPaid > 0.005 ? (
                  <div className={styles.summaryMoney}>
                    <dt>{t('receiptPaid')}</dt>
                    <dd>{money(payView.amountPaid)}</dd>
                  </div>
                ) : null}
                {payView.mode === 'deposit' && payView.balanceAfter > 0 ? (
                  <div className={styles.summaryMoney}>
                    <dt>{t(isPostOrder ? 'payBalanceShipping' : 'payBalancePickup')}</dt>
                    <dd>{money(payView.balanceAfter)}</dd>
                  </div>
                ) : null}
              </>
            ) : null}
          </dl>
        )}
      </div>
    </section>
    <FormActions>
      {/* Keep blur validation from moving the button before a mouse click submits. */}
      <Button type="submit" size="lg" disabled={sending || reading > 0} aria-busy={sending || reading > 0} onMouseDown={event => event.preventDefault()}>
        {reading
          ? t('photoReading')
          : sending
            ? t(payDue ? 'payStarting' : 'formSending')
            : payDue && payView
              ? t(payView.mode === 'deposit' ? 'payContinueDeposit' : 'payContinueFull', { amount: money(payView.amountDue) })
              : t('send')}
      </Button>
    </FormActions>
  </form>
}
