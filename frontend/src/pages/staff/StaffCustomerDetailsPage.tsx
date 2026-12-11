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
import { AUSTRIAN_POSTAL_REGEX } from '../../lib/postShipping'
import { addressEntry, hasValidAddress, itemDetailsLocked, realCustomerName } from '../../lib/sendLink'
import { colorLabel } from '../../lib/stats'
import { sizeLabel } from '../../lib/ornamentSize'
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

/** Photos, back name and note belong to personalised ornaments only; a ready-made piece has nothing to fill in. */
function customTargets(items: OrderItem[]): OrderItem[] {
  return items.filter(item => item.kind === 'custom')
}

function lockedIdsOf(items: OrderItem[]): Set<string> {
  return new Set(items.filter(itemDetailsLocked).map(item => item.id))
}

function draftItemFrom(item: OrderItem): ItemDraft {
  return { orderItemId: item.id, backName: item.backName, petName: item.petName, note: item.note, photos: item.photos }
}

/** What the server holds now: blank never overwrites it, so clearing one of these is refused with a message. */
type Stored = { name: string; email: string; phone: string; address: Address | null }

function storedFrom(customer: Customer, address: Address | null | undefined): Stored {
  return {
    name: realCustomerName(customer.name),
    email: customer.noEmail ? '' : customer.email.trim(),
    phone: customer.noPhone ? '' : customer.phone.trim(),
    address: address && hasValidAddress(address) ? address : null,
  }
}

function existingAddressOf(items: OrderItem[]): Address | null | undefined {
  return items.find(item => (item.delivery.kind === 'post' || item.delivery.kind === 'vienna') && item.delivery.address)?.delivery.address
}

function buildDraft(customer: Customer, items: OrderItem[]): DetailsDraft {
  const existingAddress = existingAddressOf(items)
  return {
    name: realCustomerName(customer.name),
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
    items: customTargets(items).map(draftItemFrom),
  }
}

function validateOptional(
  draft: DetailsDraft,
  sourceItems: OrderItem[],
  needsAddress: boolean,
  backNameMax: number,
  lockedIds: ReadonlySet<string>,
  stored: Stored,
  final: boolean,
): Record<string, string> {
  const errs: Record<string, string> = {}
  for (const item of draft.items) {
    if (lockedIds.has(item.orderItemId)) continue
    const source = sourceItems.find(row => row.id === item.orderItemId)
    if (source?.withName && item.backName.trim() && !paintedNameValid(item.backName, backNameMax, source.backName)) {
      errs[`back-${item.orderItemId}`] = `Use up to ${backNameMax} letters.`
    }
  }
  // The server never clears a saved value with a blank one: say so instead of showing "Saved".
  if (stored.name && !draft.name.trim()) errs.name = 'Type the new name.'
  if (!draft.noEmail && draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) {
    errs.email = 'Enter a valid e-mail.'
  } else if (stored.email && !draft.noEmail && !draft.email.trim()) {
    errs.email = 'Type the new e-mail, or tick No e-mail.'
  }
  if (!draft.noPhone && draft.phone.trim() && !phoneValid(draft.phone)) {
    errs.phone = 'Enter a phone number with at least 6 digits.'
  } else if (stored.phone && !draft.noPhone && !draft.phone.trim()) {
    errs.phone = 'Type the new phone number, or tick No phone.'
  }
  if (needsAddress) {
    const postal = draft.address.postalCode.trim()
    if (postal && !AUSTRIAN_POSTAL_REGEX.test(postal)) errs.postalCode = 'Enter a four-digit Austrian postcode.'
    // A half-typed address is not sent. Changing a saved one, or leaving the page, must not drop it in silence.
    if (addressEntry(draft.address) === 'partial' && (stored.address || final)) {
      if (!draft.address.line1.trim()) errs.line1 = 'Enter the street and number.'
      if (!postal) errs.postalCode = 'Enter a four-digit Austrian postcode.'
      if (!draft.address.city.trim()) errs.city = 'Enter the city.'
    } else if (stored.address && addressEntry(draft.address) === 'empty') {
      errs.line1 = 'A saved address can be changed, not removed.'
    }
  }
  return errs
}

function buildPayload(
  draft: DetailsDraft,
  sourceItems: OrderItem[],
  needsAddress: boolean,
  lockedIds: ReadonlySet<string>,
): StaffCustomerDetailsPayload {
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
    // An ornament whose painting started is left out: the server keeps it as it is (absent rows stay).
    items: draft.items.filter(item => !lockedIds.has(item.orderItemId)).map(item => {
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
  const [forcedFullLock, setForcedFullLock] = useState('')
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
  const storedRef = useRef<Stored>({ name: '', email: '', phone: '', address: null })
  /** The draft has changes the server has not confirmed yet (also after a failed save). */
  const dirty = useRef(false)
  const mounted = useRef(true)

  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError('')
    setForcedFullLock('')
    void Promise.all([
      api.orders.getOrderBundle(id),
      api.prices.get().catch(() => null),
    ]).then(([bundle, prices]) => {
      if (!active) return
      const next = buildDraft(bundle.customer, bundle.items)
      itemsRef.current = bundle.items
      draftRef.current = next
      storedRef.current = storedFrom(bundle.customer, existingAddressOf(bundle.items))
      dirty.current = false
      setOrder(bundle.order)
      setSourceItems(bundle.items)
      setDraft(next)
      if (prices?.backNameMax) setBackNameMax(prices.backNameMax)
    }).catch(err => {
      if (active) setLoadError(apiError(err, 'en', 'Could not load customer details.').text)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [id])

  const needsAddress = sourceItems.some(item => item.delivery.kind === 'post' || item.delivery.kind === 'vienna')
  const fullyLocked = Boolean(forcedFullLock) || Boolean(order && (order.handedOver || order.status === 'CANCELLED'))
  const lockedIds = lockedIdsOf(sourceItems)
  const lockedMessage = forcedFullLock
    || (order?.status === 'CANCELLED'
      ? 'This order is cancelled. Changes are no longer possible.'
      : order?.handedOver
        ? 'This order was handed over. Changes are no longer possible.'
        : '')

  /**
   * Takes what the server says about the ornaments. One that became fixed meanwhile (painting started on another
   * iPad) goes back to the server's photos and texts: the server ignored any change to it. True when that happened.
   */
  const takeServerItems = useCallback((serverItems: OrderItem[] | undefined, replace: boolean): boolean => {
    if (!serverItems?.length) return false
    const before = lockedIdsOf(itemsRef.current)
    const byId = new Map(serverItems.map(item => [item.id, item]))
    const merged = replace
      ? serverItems
      : itemsRef.current.map(item => {
          const fresh = byId.get(item.id)
          return fresh ? { ...item, productionStatus: fresh.productionStatus, handedOver: fresh.handedOver } : item
        })
    const newlyLocked = merged.filter(item => itemDetailsLocked(item) && !before.has(item.id))
    itemsRef.current = merged
    setSourceItems(merged)
    if (newlyLocked.length && draftRef.current) {
      const next: DetailsDraft = {
        ...draftRef.current,
        items: draftRef.current.items.map(row => {
          const fresh = newlyLocked.some(item => item.id === row.orderItemId) ? byId.get(row.orderItemId) : undefined
          return fresh ? draftItemFrom(fresh) : row
        }),
      }
      draftRef.current = next
      setDraft(next)
    }
    return newlyLocked.length > 0
  }, [])

  const attempt = useCallback(async function attemptSave(snapshot: DetailsDraft, retried: boolean): Promise<boolean> {
    if (!id || fullyLocked) return true
    const items = itemsRef.current
    const locked = lockedIdsOf(items)
    const addressNeeded = items.some(item => item.delivery.kind === 'post' || item.delivery.kind === 'vienna')
    const errs = validateOptional(snapshot, items, addressNeeded, backNameMax, locked, storedRef.current, false)
    if (mounted.current) setFieldErrors(errs)
    if (Object.keys(errs).length > 0) {
      if (mounted.current) { setSaveState('idle'); setSaveError('') }
      return false
    }

    const seq = ++saveSeq.current
    if (mounted.current) { setSaveState('saving'); setSaveError('') }
    try {
      const view = await api.orders.saveCustomerDetails(id, buildPayload(snapshot, items, addressNeeded, locked))
      storedRef.current = storedFrom(view.customer, view.address)
      if (!mounted.current) return true
      takeServerItems(view.items, false)
      if (seq === saveSeq.current && draftRef.current === snapshot) {
        dirty.current = false
        // A half-typed new address was not sent: no "Saved" until it is complete (or cleared).
        setSaveState(addressNeeded && addressEntry(snapshot.address) === 'partial' ? 'idle' : 'saved')
      }
      return true
    } catch (err) {
      if (!mounted.current) return false
      const code = (err as { code?: string } | null)?.code
      const status = (err as { status?: number } | null)?.status
      if (code === 'FORM_LOCKED' || status === 409) {
        setSaveState('idle')
        let latest: Awaited<ReturnType<typeof api.orders.getOrderBundle>>
        try {
          latest = await api.orders.getOrderBundle(id)
        } catch {
          if (mounted.current) setForcedFullLock(apiError(err, 'en', 'Changes are no longer possible.').text)
          return false
        }
        if (!mounted.current) return false
        setOrder(latest.order)
        const newlyLocked = takeServerItems(latest.items, true)
        if (latest.order.handedOver || latest.order.status === 'CANCELLED') return false
        // A new photo for an ornament whose painting just started refused the whole save: save the rest again.
        if (code === 'FORM_LOCKED' && newlyLocked && !retried && draftRef.current) return attemptSave(draftRef.current, true)
        setForcedFullLock(apiError(err, 'en', 'Changes are no longer possible.').text)
        return false
      }
      if (seq === saveSeq.current) {
        setSaveState('error')
        setSaveError(apiError(err, 'en', 'Could not save customer details.').text)
      }
      return false
    }
  }, [id, fullyLocked, backNameMax, takeServerItems])

  /** One save at a time: a later one waits, so an older answer never lands after a newer one. */
  const persistNow = useCallback(async (snapshot: DetailsDraft): Promise<boolean> => {
    const previous = inFlight.current
    const run = (async () => {
      if (previous) await previous
      return attempt(snapshot, false)
    })()
    inFlight.current = run
    const ok = await run
    if (inFlight.current === run) inFlight.current = null
    return ok
  }, [attempt])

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

  // Leaving by the menu or the browser's back while a save waits still sends it.
  const persistRef = useRef(persistNow)
  useEffect(() => { persistRef.current = persistNow }, [persistNow])
  useEffect(() => () => {
    if (saveTimer.current == null) return
    window.clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (draftRef.current && dirty.current) void persistRef.current(draftRef.current)
  }, [])

  function updateDraft(updater: (current: DetailsDraft) => DetailsDraft, immediate = false) {
    const current = draftRef.current
    if (fullyLocked || !current) return
    const next = updater(current)
    draftRef.current = next
    dirty.current = true
    setSaveState('idle')
    setSaveError('')
    setDraft(next)
    scheduleSave(next, immediate)
  }

  async function addFiles(itemId: string, files: File[]) {
    if (fullyLocked || lockedIdsOf(itemsRef.current).has(itemId) || uploads.current.has(itemId) || !draftRef.current) return
    const currentItem = draftRef.current.items.find(row => row.orderItemId === itemId)
    if (!currentItem) return
    uploads.current.add(itemId)
    setReading(count => count + 1)
    const room = MAX_PHOTOS - currentItem.photos.length
    try {
      const results = await readPhotos(files.slice(0, room), api.uploads.toPhoto)
      if (!draftRef.current || lockedIdsOf(itemsRef.current).has(itemId)) return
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

  /** Done and ‹ Back behave the same: wait for the save, send what is not saved yet, and stay on any error. */
  async function handleDone(event?: React.FormEvent) {
    event?.preventDefault()
    if (reading > 0) return
    if (saveTimer.current != null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    if (inFlight.current) await inFlight.current
    if (!fullyLocked && draftRef.current) {
      const errs = validateOptional(draftRef.current, itemsRef.current, needsAddress, backNameMax, lockedIdsOf(itemsRef.current), storedRef.current, true)
      setFieldErrors(errs)
      if (Object.keys(errs).length > 0) {
        setSaveState('idle')
        return
      }
      if (dirty.current) {
        const ok = await persistNow(draftRef.current)
        if (!ok || dirty.current) return
      }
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

  return (
    <section className={styles.page}>
      <div className={styles.headRow}>
        <Button tone="staff" variant="secondary" disabled={reading > 0} onClick={() => void handleDone()}>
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
          {customItems.length > 0 ? <div className={styles.items}>
            {customItems.map((item, index) => {
              const itemDraft = draft.items.find(row => row.orderItemId === item.id)
              if (!itemDraft) return null
              const facts = [
                item.size ? sizeLabel(item.size) : null,
                item.color ? colorLabel(item.color) : null,
                item.finish === 'matte' ? 'Matte' : item.finish === 'shiny' ? 'Shiny' : null,
                item.withName ? 'Name on the back' : null,
              ].filter(Boolean).join('\u00a0· ')
              const backErr = fieldErrors[`back-${item.id}`]
              const itemLocked = fullyLocked || lockedIds.has(item.id)
              return (
                <section key={item.id} className={styles.item}>
                  {customItems.length > 1 ? <h2>Ornament {index + 1}{'\u00a0'}of{'\u00a0'}{customItems.length}</h2> : null}
                  {facts ? <p className={styles.facts}><StaffText>{facts}</StaffText></p> : null}
                  {!fullyLocked && lockedIds.has(item.id) ? (
                    <div className={styles.locked} role="status">
                      <p>{item.handedOver ? 'Handed over: photos and the name on the back are fixed.' : 'Painting has started: photos and the name on the back are fixed.'}</p>
                    </div>
                  ) : null}

                  <PhotoTiles
                    uid={`staff-${item.id}`}
                    petName={itemDraft.backName}
                    photos={itemDraft.photos}
                    fileError={photoErrors[item.id]}
                    labelledAdd
                    hideHint
                    disabled={itemLocked}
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
                        disabled={itemLocked}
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
          </div> : null}

          <div className={styles.section}>
            <h2>Contact</h2>
            <div className={styles.field} data-invalid={fieldErrors.name ? 'true' : undefined}>
              <label htmlFor="staff-name">Name</label>
              <input
                id="staff-name"
                autoComplete="off"
                placeholder="e.g. Anna Huber"
                disabled={fullyLocked}
                value={draft.name}
                aria-invalid={fieldErrors.name ? 'true' : undefined}
                aria-describedby={fieldErrors.name ? 'staff-name-e' : undefined}
                onChange={event => updateDraft(current => ({ ...current, name: event.target.value }))}
              />
              {fieldErrors.name ? <p className={styles.err} id="staff-name-e">{fieldErrors.name}</p> : null}
            </div>

            <div className={styles.field} data-invalid={fieldErrors.email ? 'true' : undefined}>
              <label htmlFor="staff-email">E-mail</label>
              <input
                id="staff-email"
                type="email"
                autoComplete="off"
                placeholder={draft.noEmail ? '' : 'name@example.com'}
                disabled={fullyLocked || draft.noEmail}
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
                  disabled={fullyLocked}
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
                disabled={fullyLocked || draft.noPhone}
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
                  disabled={fullyLocked}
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
                <div className={styles.field} data-invalid={fieldErrors.line1 ? 'true' : undefined}>
                  <label htmlFor="staff-line1">Street and number</label>
                  <input
                    id="staff-line1"
                    autoComplete="address-line1"
                    placeholder="e.g. Hauptstraße 12"
                    disabled={fullyLocked}
                    value={draft.address.line1}
                    aria-invalid={fieldErrors.line1 ? 'true' : undefined}
                    aria-describedby={fieldErrors.line1 ? 'staff-line1-e' : undefined}
                    onChange={event => updateDraft(current => ({ ...current, address: { ...current.address, line1: event.target.value } }))}
                  />
                  {fieldErrors.line1 ? <p className={styles.err} id="staff-line1-e">{fieldErrors.line1}</p> : null}
                </div>
                <div className={styles.field}>
                  <label htmlFor="staff-line2">Apartment, floor</label>
                  <input
                    id="staff-line2"
                    autoComplete="address-line2"
                    placeholder="e.g. Stiege 2, Tür 5"
                    disabled={fullyLocked}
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
                      disabled={fullyLocked}
                      value={draft.address.postalCode}
                      aria-invalid={fieldErrors.postalCode ? 'true' : undefined}
                      aria-describedby={fieldErrors.postalCode ? 'staff-postal-e' : undefined}
                      onChange={event => updateDraft(current => ({ ...current, address: { ...current.address, postalCode: event.target.value.replace(/\D/g, '').slice(0, 4) } }))}
                    />
                    {fieldErrors.postalCode ? <p className={styles.err} id="staff-postal-e">{fieldErrors.postalCode}</p> : null}
                  </div>
                  <div className={styles.field} data-invalid={fieldErrors.city ? 'true' : undefined}>
                    <label htmlFor="staff-city">City</label>
                    <input
                      id="staff-city"
                      autoComplete="address-level2"
                      placeholder="Wien"
                      disabled={fullyLocked}
                      value={draft.address.city}
                      aria-invalid={fieldErrors.city ? 'true' : undefined}
                      aria-describedby={fieldErrors.city ? 'staff-city-e' : undefined}
                      onChange={event => updateDraft(current => ({ ...current, address: { ...current.address, city: event.target.value } }))}
                    />
                    {fieldErrors.city ? <p className={styles.err} id="staff-city-e">{fieldErrors.city}</p> : null}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {customItems.length > 0 ? <div className={styles.section}>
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
                    disabled={fullyLocked || lockedIds.has(item.id)}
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
          </div> : null}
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
