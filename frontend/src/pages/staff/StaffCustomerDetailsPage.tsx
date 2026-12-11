import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { api } from '../../api/client'
import type { Address, Customer, Order, OrderItem, Photo, StaffCustomerDetailsPayload } from '../../domain/types'
import { apiError } from '../../lib/apiError'
import { DEFAULT_BACK_NAME_MAX, paintedNameValid } from '../../lib/paintedName'
import { petNameFromBack } from '../../lib/petName'
import { phoneValid } from '../../lib/phone'
import { readPhotos } from '../../lib/photoPrepare'
import { fitSend, photoErrorKey } from '../../lib/photoValidation'
import { AUSTRIAN_POSTAL_REGEX, formatStaffArrivalRange, formatStaffShortDate } from '../../lib/postShipping'
import { colorLabel } from '../../lib/stats'
import { sizeLabel } from '../../lib/ornamentSize'
import { formatDateLabel, formatHour } from '../../lib/time'
import { OrnamentPreview } from '../../components/public/OrnamentPreview'
import { MAX_PHOTOS, PhotoTiles } from '../../components/public/PhotoTiles'
import { Button } from '../../components/ui/Button'
import { StaffText } from '../../components/staff/StaffText'
import styles from './StaffCustomerDetailsPage.module.css'

type ItemDraft = {
  orderItemId: string
  backName: string
  petName: string
  note: string
  photos: Photo[]
}

type DetailsDraft = {
  name: string
  email: string
  phone: string
  noEmail: boolean
  noPhone: boolean
  noEmailTouched: boolean
  noPhoneTouched: boolean
  address: Address
  items: ItemDraft[]
}

const PHOTO_ERRORS_EN: Record<string, string> = {
  photoTooLarge: 'This photo is too large. Please choose another one.',
  photoInvalid: 'A photo could not be read. Please choose another one.',
  photoRetry: 'The photo was not added. Please add it again.',
  photoRetryMany: 'Some photos were not added. Please add them again.',
  shopPhotoLimit: 'Only the available photo slots were added (maximum 6).',
}

function customTargets(items: OrderItem[]): OrderItem[] {
  const custom = items.filter(item => item.kind === 'custom')
  return custom.length ? custom : items
}

function buildDraft(customer: Customer, items: OrderItem[]): DetailsDraft {
  const existingAddress = items.find(item => (item.delivery.kind === 'post' || item.delivery.kind === 'vienna') && item.delivery.address)?.delivery.address
  return {
    name: customer.name === 'Walk-in' ? '' : customer.name,
    email: customer.noEmail ? '' : customer.email,
    phone: customer.noPhone ? '' : customer.phone,
    noEmail: Boolean(customer.noEmail),
    noPhone: Boolean(customer.noPhone),
    noEmailTouched: false,
    noPhoneTouched: false,
    address: {
      line1: existingAddress?.line1 ?? '',
      line2: existingAddress?.line2 ?? '',
      postalCode: existingAddress?.postalCode ?? '',
      city: existingAddress?.city ?? '',
    },
    items: customTargets(items).map(item => ({
      orderItemId: item.id,
      backName: item.backName,
      petName: item.petName,
      note: item.note,
      photos: item.photos,
    })),
  }
}

function validateOptional(draft: DetailsDraft, sourceItems: OrderItem[], needsAddress: boolean, backNameMax: number): Record<string, string> {
  const errs: Record<string, string> = {}
  for (const item of draft.items) {
    const source = sourceItems.find(row => row.id === item.orderItemId)
    if (source?.withName && item.backName.trim() && !paintedNameValid(item.backName, backNameMax, source.backName)) {
      errs[`back-${item.orderItemId}`] = `Use up to ${backNameMax} letters.`
    }
  }
  if (!draft.noEmail && draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) {
    errs.email = 'Enter a valid e-mail.'
  }
  if (!draft.noPhone && draft.phone.trim() && !phoneValid(draft.phone)) {
    errs.phone = 'Enter a phone number with at least 6 digits.'
  }
  if (needsAddress && draft.address.postalCode.trim() && !AUSTRIAN_POSTAL_REGEX.test(draft.address.postalCode.trim())) {
    errs.postalCode = 'Enter a four-digit Austrian postcode.'
  }
  return errs
}

function buildPayload(draft: DetailsDraft, sourceItems: OrderItem[], needsAddress: boolean): StaffCustomerDetailsPayload {
  const email = draft.email.trim()
  const phone = draft.phone.trim()
  const hasAddress = needsAddress && Boolean(draft.address.line1.trim() && AUSTRIAN_POSTAL_REGEX.test(draft.address.postalCode.trim()) && draft.address.city.trim())
  const payload: StaffCustomerDetailsPayload = {
    customerName: draft.name.trim() || undefined,
    email: email || undefined,
    phone: phone || undefined,
    ...(draft.noEmail ? { noEmail: true } : draft.noEmailTouched && !email ? { noEmail: false } : {}),
    ...(draft.noPhone ? { noPhone: true } : draft.noPhoneTouched && !phone ? { noPhone: false } : {}),
    ...(hasAddress ? {
      address: {
        line1: draft.address.line1.trim(),
        ...(draft.address.line2?.trim() ? { line2: draft.address.line2.trim() } : {}),
        postalCode: draft.address.postalCode.trim(),
        city: draft.address.city.trim(),
      },
    } : {}),
    items: draft.items.map(item => {
      const source = sourceItems.find(row => row.id === item.orderItemId)
      const back = source?.withName ? item.backName.trim() : ''
      return {
        orderItemId: item.orderItemId,
        petName: back ? petNameFromBack(back) : item.petName.trim(),
        backName: source?.withName ? back : undefined,
        note: item.note.trim(),
        photos: item.photos,
      }
    }),
  }
  return payload
}

function keepParts(line: string): string {
  return line.split(' · ').map(part => part.replace(/ /g, '\u00a0')).join(' · ')
}

export function StaffCustomerDetailsPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? `/staff/orders/${id}`

  const [order, setOrder] = useState<Order | null>(null)
  const [sourceItems, setSourceItems] = useState<OrderItem[]>([])
  const [draft, setDraft] = useState<DetailsDraft | null>(null)
  const [backNameMax, setBackNameMax] = useState(DEFAULT_BACK_NAME_MAX)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [lockedMessage, setLockedMessage] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [photoErrors, setPhotoErrors] = useState<Record<string, string>>({})
  const [reading, setReading] = useState(0)

  const uploads = useRef(new Set<string>())
  const saveTimer = useRef<number | null>(null)
  const saveSeq = useRef(0)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const draftRef = useRef<DetailsDraft | null>(null)
  const itemsRef = useRef<OrderItem[]>([])
  const mounted = useRef(true)

  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { draftRef.current = draft }, [draft])
  useEffect(() => { itemsRef.current = sourceItems }, [sourceItems])

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError('')
    void Promise.all([
      api.orders.getOrderBundle(id),
      api.prices.get().catch(() => null),
    ]).then(([bundle, prices]) => {
      if (!active) return
      setOrder(bundle.order)
      setSourceItems(bundle.items)
      setDraft(buildDraft(bundle.customer, bundle.items))
      if (prices?.backNameMax) setBackNameMax(prices.backNameMax)
      const isLocked = bundle.order.handedOver
        || bundle.order.status === 'CANCELLED'
        || bundle.items.some(item => item.kind === 'custom' && item.productionStatus !== 'not_started')
      if (isLocked) {
        setLockedMessage('Painting has started or the order was handed over. Changes are no longer possible.')
      }
    }).catch(err => {
      if (active) setLoadError(apiError(err, 'en', 'Could not load customer details.').text)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [id])

  const needsAddress = sourceItems.some(item => item.delivery.kind === 'post' || item.delivery.kind === 'vienna')
  const locked = Boolean(lockedMessage)

  const persistNow = useCallback(async (snapshot: DetailsDraft): Promise<boolean> => {
    if (!id || lockedMessage) return true
    const items = itemsRef.current
    const addressNeeded = items.some(item => item.delivery.kind === 'post' || item.delivery.kind === 'vienna')
    const errs = validateOptional(snapshot, items, addressNeeded, backNameMax)
    setFieldErrors(errs)
    if (Object.keys(errs).length > 0) return false

    const seq = ++saveSeq.current
    setSaveState('saving')
    setSaveError('')
    const run = api.orders.saveCustomerDetails(id, buildPayload(snapshot, items, addressNeeded))
      .then(() => {
        if (mounted.current && seq === saveSeq.current) {
          setSaveState('saved')
          setSaveError('')
        }
        return true
      })
      .catch(err => {
        if (!mounted.current) return false
        const code = (err as { code?: string; status?: number } | null)?.code
        const status = (err as { status?: number } | null)?.status
        if (code === 'FORM_LOCKED' || status === 409) {
          setLockedMessage(apiError(err, 'en', 'Painting has started or the order was handed over. Changes are no longer possible.').text)
          setSaveState('idle')
          return false
        }
        if (seq === saveSeq.current) {
          setSaveState('error')
          setSaveError(apiError(err, 'en', 'Could not save customer details.').text)
        }
        return false
      })
    inFlight.current = run
    const ok = await run
    if (inFlight.current === run) inFlight.current = null
    return ok
  }, [id, lockedMessage, backNameMax])

  const scheduleSave = useCallback((next: DetailsDraft, immediate = false) => {
    if (saveTimer.current != null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    if (immediate) {
      void persistNow(next)
      return
    }
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null
      if (draftRef.current) void persistNow(draftRef.current)
    }, 450)
  }, [persistNow])

  useEffect(() => () => {
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
  }, [])

  function updateDraft(updater: (current: DetailsDraft) => DetailsDraft, immediate = false) {
    if (locked) return
    setDraft(current => {
      if (!current) return current
      const next = updater(current)
      draftRef.current = next
      scheduleSave(next, immediate)
      return next
    })
  }

  async function addFiles(itemId: string, files: File[]) {
    if (locked || uploads.current.has(itemId) || !draftRef.current) return
    const currentItem = draftRef.current.items.find(row => row.orderItemId === itemId)
    if (!currentItem) return
    uploads.current.add(itemId)
    setReading(count => count + 1)
    const room = MAX_PHOTOS - currentItem.photos.length
    try {
      const results = await readPhotos(files.slice(0, room), api.uploads.toPhoto)
      const read = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      const allExisting = draftRef.current.items.flatMap(row => row.photos)
      const { kept: photos, refused } = fitSend(allExisting, read)
      if (photos.length > 0) {
        updateDraft(current => ({
          ...current,
          items: current.items.map(row => row.orderItemId === itemId
            ? { ...row, photos: [...row.photos, ...photos].slice(0, MAX_PHOTOS) }
            : row),
        }), true)
      }
      const errKey = refused ? 'photoTooLarge' : photoErrorKey(results) || (files.length > room ? 'shopPhotoLimit' : '')
      setPhotoErrors(current => ({ ...current, [itemId]: errKey ? (PHOTO_ERRORS_EN[errKey] ?? 'Could not add photo.') : '' }))
    } finally {
      uploads.current.delete(itemId)
      setReading(count => count - 1)
    }
  }

  async function handleDone(event?: React.FormEvent) {
    event?.preventDefault()
    if (reading > 0) return
    if (saveTimer.current != null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
      if (draftRef.current && !locked) {
        const ok = await persistNow(draftRef.current)
        if (!ok) return
      }
    } else if (inFlight.current) {
      await inFlight.current
    } else if (draftRef.current && !locked) {
      const errs = validateOptional(draftRef.current, sourceItems, needsAddress, backNameMax)
      setFieldErrors(errs)
      if (Object.keys(errs).length > 0) return
    }
    navigate(from)
  }

  if (loading) {
    return <section className={styles.page}><p role="status">Loading…</p></section>
  }

  if (loadError || !order || !draft) {
    return (
      <section className={styles.page}>
        <div className={styles.headRow}>
          <Button tone="staff" variant="secondary" onClick={() => navigate(from)}>
            <span aria-hidden="true">‹</span> Back
          </Button>
          <h1>Customer details</h1>
        </div>
        <p className={styles.err} role="alert">{loadError || 'Order not found.'}</p>
      </section>
    )
  }

  const customItems = customTargets(sourceItems)
  const postItem = sourceItems.find(item => item.delivery.kind === 'post')
  const marketItem = sourceItems.find(item => item.delivery.kind === 'market')
  const handoffLabel = postItem ? 'Shipping' : 'Pickup'
  const handoffText = postItem
    ? [
        'Post',
        postItem.delivery.deliveryDate ? formatStaffShortDate(postItem.delivery.deliveryDate) : null,
        postItem.delivery.arrivalFrom && postItem.delivery.arrivalTo
          ? `arrives ${formatStaffArrivalRange(postItem.delivery.arrivalFrom, postItem.delivery.arrivalTo)}`
          : null,
      ].filter(Boolean).join(' · ')
    : marketItem
      ? [
          marketItem.delivery.marketName ?? null,
          marketItem.delivery.deliveryDate ? formatDateLabel(marketItem.delivery.deliveryDate) : null,
          marketItem.delivery.pickupHour != null ? `from ${formatHour(marketItem.delivery.pickupHour)}` : null,
        ].filter(Boolean).join(' · ')
      : ''

  return (
    <section className={styles.page}>
      <div className={styles.headRow}>
        <Button tone="staff" variant="secondary" onClick={() => navigate(from)}>
          <span aria-hidden="true">‹</span> Back
        </Button>
        <h1><StaffText>{`Customer details · ${order.code}`}</StaffText></h1>
      </div>

      {lockedMessage ? (
        <div className={styles.locked} role="status">
          <p>{lockedMessage}</p>
        </div>
      ) : null}

      <form className={styles.card} noValidate onSubmit={event => void handleDone(event)}>
        <div className={styles.details}>
          <div className={styles.items}>
            {customItems.map((item, index) => {
              const itemDraft = draft.items.find(row => row.orderItemId === item.id)
              if (!itemDraft) return null
              const facts = [
                item.size ? sizeLabel(item.size) : null,
                item.color ? colorLabel(item.color) : null,
                item.finish === 'matte' ? 'Matte' : item.finish === 'shiny' ? 'Shiny' : null,
                item.withName ? 'With name' : null,
              ].filter(Boolean).join('\u00a0· ')
              const backErr = fieldErrors[`back-${item.id}`]
              return (
                <section key={item.id} className={styles.item}>
                  {customItems.length > 1 ? <h2>Ornament {index + 1}{'\u00a0'}of{'\u00a0'}{customItems.length}</h2> : null}
                  <div className={styles.chosen}>
                    <div className={styles.chosenArt}>
                      <OrnamentPreview item={{ color: item.color ?? 'red', finish: item.finish ?? 'shiny', withName: item.withName, backName: itemDraft.backName }} static />
                    </div>
                    <div className={styles.chosenText}>
                      <p className={styles.muted}>Already chosen</p>
                      <p className={styles.facts}><StaffText>{facts}</StaffText></p>
                    </div>
                  </div>

                  <PhotoTiles
                    uid={`staff-${item.id}`}
                    petName={itemDraft.backName}
                    photos={itemDraft.photos}
                    fileError={photoErrors[item.id]}
                    labelledAdd
                    hideHint
                    disabled={locked}
                    label="Photos"
                    addLabel="Add photo"
                    countText={`${itemDraft.photos.length} of ${MAX_PHOTOS} photos`}
                    readingText="Reading photos…"
                    removeLabel={(_, photoIdx) => `Remove photo ${photoIdx + 1}`}
                    onAdd={files => addFiles(item.id, files)}
                    onRemove={photoId => updateDraft(current => ({
                      ...current,
                      items: current.items.map(row => row.orderItemId === item.id
                        ? { ...row, photos: row.photos.filter(photo => photo.id !== photoId) }
                        : row),
                    }), true)}
                  />

                  {item.withName ? (
                    <div className={styles.field} data-invalid={backErr ? 'true' : undefined}>
                      <label htmlFor={`staff-back-${item.id}`}>Name on the back</label>
                      <p className={styles.hint} id={`staff-back-${item.id}-h`}>Up to {backNameMax} letters.</p>
                      <input
                        id={`staff-back-${item.id}`}
                        className={styles.upper}
                        autoComplete="off"
                        placeholder="e.g. LUNA"
                        maxLength={Math.max(12, backNameMax)}
                        disabled={locked}
                        value={itemDraft.backName}
                        aria-invalid={backErr ? 'true' : undefined}
                        aria-describedby={`staff-back-${item.id}-h${backErr ? ` staff-back-${item.id}-e` : ''}`}
                        onChange={event => {
                          const value = event.target.value
                          updateDraft(current => ({
                            ...current,
                            items: current.items.map(row => row.orderItemId === item.id
                              ? { ...row, backName: value, petName: petNameFromBack(value) }
                              : row),
                          }))
                        }}
                      />
                      {backErr ? <p className={styles.err} id={`staff-back-${item.id}-e`}>{backErr}</p> : null}
                    </div>
                  ) : null}
                </section>
              )
            })}
          </div>

          <div className={styles.section}>
            <div className={styles.field}>
              <label htmlFor="staff-name">Name</label>
              <input
                id="staff-name"
                autoComplete="off"
                placeholder="e.g. Anna Huber"
                disabled={locked}
                value={draft.name}
                onChange={event => updateDraft(current => ({ ...current, name: event.target.value }))}
              />
            </div>

            <div className={styles.field} data-invalid={fieldErrors.email ? 'true' : undefined}>
              <label htmlFor="staff-email">E-mail</label>
              <input
                id="staff-email"
                type="email"
                autoComplete="off"
                placeholder={draft.noEmail ? '' : 'name@example.com'}
                disabled={locked || draft.noEmail}
                value={draft.email}
                aria-invalid={fieldErrors.email ? 'true' : undefined}
                aria-describedby={fieldErrors.email ? 'staff-email-e' : undefined}
                onChange={event => {
                  const value = event.target.value
                  updateDraft(current => ({
                    ...current,
                    email: value,
                    noEmail: value.trim() ? false : current.noEmail,
                  }))
                }}
              />
              <label className={styles.check}>
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={draft.noEmail}
                  onChange={event => {
                    const checked = event.target.checked
                    setFieldErrors(current => { const next = { ...current }; delete next.email; return next })
                    updateDraft(current => ({
                      ...current,
                      noEmail: checked,
                      noEmailTouched: true,
                      email: checked ? '' : current.email,
                    }), true)
                  }}
                />
                No e-mail
              </label>
              {fieldErrors.email ? <p className={styles.err} id="staff-email-e">{fieldErrors.email}</p> : null}
            </div>

            <div className={styles.field} data-invalid={fieldErrors.phone ? 'true' : undefined}>
              <label htmlFor="staff-phone">Phone</label>
              <input
                id="staff-phone"
                type="tel"
                autoComplete="off"
                placeholder={draft.noPhone ? '' : '+43 660 1234567'}
                disabled={locked || draft.noPhone}
                value={draft.phone}
                aria-invalid={fieldErrors.phone ? 'true' : undefined}
                aria-describedby={fieldErrors.phone ? 'staff-phone-e' : undefined}
                onChange={event => {
                  const value = event.target.value
                  updateDraft(current => ({
                    ...current,
                    phone: value,
                    noPhone: value.trim() ? false : current.noPhone,
                  }))
                }}
              />
              <label className={styles.check}>
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={draft.noPhone}
                  onChange={event => {
                    const checked = event.target.checked
                    setFieldErrors(current => { const next = { ...current }; delete next.phone; return next })
                    updateDraft(current => ({
                      ...current,
                      noPhone: checked,
                      noPhoneTouched: true,
                      phone: checked ? '' : current.phone,
                    }), true)
                  }}
                />
                No phone
              </label>
              {fieldErrors.phone ? <p className={styles.err} id="staff-phone-e">{fieldErrors.phone}</p> : null}
            </div>

            {needsAddress ? (
              <div className={styles.addr}>
                <h2>Post address</h2>
                <div className={styles.field}>
                  <label htmlFor="staff-line1">Street and number</label>
                  <input
                    id="staff-line1"
                    autoComplete="address-line1"
                    placeholder="e.g. Hauptstraße 12"
                    disabled={locked}
                    value={draft.address.line1}
                    onChange={event => updateDraft(current => ({ ...current, address: { ...current.address, line1: event.target.value } }))}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="staff-line2">Apartment, floor</label>
                  <input
                    id="staff-line2"
                    autoComplete="address-line2"
                    placeholder="e.g. Stiege 2, Tür 5"
                    disabled={locked}
                    value={draft.address.line2 ?? ''}
                    onChange={event => updateDraft(current => ({ ...current, address: { ...current.address, line2: event.target.value } }))}
                  />
                </div>
                <div className={styles.row2}>
                  <div className={styles.field} data-invalid={fieldErrors.postalCode ? 'true' : undefined}>
                    <label htmlFor="staff-postal">Postcode</label>
                    <input
                      id="staff-postal"
                      inputMode="numeric"
                      maxLength={4}
                      autoComplete="postal-code"
                      placeholder="1070"
                      disabled={locked}
                      value={draft.address.postalCode}
                      aria-invalid={fieldErrors.postalCode ? 'true' : undefined}
                      aria-describedby={fieldErrors.postalCode ? 'staff-postal-e' : undefined}
                      onChange={event => updateDraft(current => ({ ...current, address: { ...current.address, postalCode: event.target.value.replace(/\D/g, '').slice(0, 4) } }))}
                    />
                    {fieldErrors.postalCode ? <p className={styles.err} id="staff-postal-e">{fieldErrors.postalCode}</p> : null}
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="staff-city">City</label>
                    <input
                      id="staff-city"
                      autoComplete="address-level2"
                      placeholder="Wien"
                      disabled={locked}
                      value={draft.address.city}
                      onChange={event => updateDraft(current => ({ ...current, address: { ...current.address, city: event.target.value } }))}
                    />
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          <div className={styles.section}>
            {customItems.map((item, index) => {
              const itemDraft = draft.items.find(row => row.orderItemId === item.id)
              if (!itemDraft) return null
              return (
                <div key={item.id} className={styles.field}>
                  <label htmlFor={`staff-note-${item.id}`}>
                    {customItems.length > 1 ? `Note for Gaby · Ornament ${index + 1}` : 'Note for Gaby'}
                  </label>
                  <textarea
                    id={`staff-note-${item.id}`}
                    rows={3}
                    placeholder="e.g. Please keep the colours from the photo."
                    disabled={locked}
                    value={itemDraft.note}
                    onChange={event => {
                      const value = event.target.value
                      updateDraft(current => ({
                        ...current,
                        items: current.items.map(row => row.orderItemId === item.id ? { ...row, note: value } : row),
                      }))
                    }}
                  />
                </div>
              )
            })}
          </div>

          {handoffText ? (
            <dl className={styles.summary}>
              <div className={styles.summaryStack}>
                <dt>{handoffLabel}</dt>
                <dd>{keepParts(handoffText)}</dd>
              </div>
            </dl>
          ) : null}
        </div>

        <div className={styles.actions}>
          <p className={styles.saveStatus} role="status" aria-live="polite">
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : ''}
          </p>
          {saveState === 'error' && saveError ? <p className={styles.err} role="alert">{saveError}</p> : null}
          <Button type="submit" tone="staff" size="lg" disabled={reading > 0}>
            {reading > 0 ? 'Reading photos…' : 'Done'}
          </Button>
        </div>
      </form>
    </section>
  )
}
