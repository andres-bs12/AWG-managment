import { useRef, useState } from 'react'
import { api } from '../../../api/client'
import type { PaymentMethod, ToShipRow } from '../../../domain/types'
import { apiError } from '../../../lib/apiError'
import { formatEur } from '../../../lib/money'
import { cleanNumber, DUPLICATE_NUMBER as DUPLICATE, postCardErrors } from '../../../lib/shipments'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { StaffText } from '../StaffText'
import { ParcelPhoto } from './ParcelBits'
import styles from './Parcels.module.css'

type Draft = { number: string; method: PaymentMethod | null }

type Props = {
  rows: ToShipRow[]
  onBack: () => void
  /** "Not today": the row leaves the panel and the parcel stays in To ship. */
  onRemove: (orderId: string) => void
  /** After a save: the orders handed to Post. The panel keeps only the ones that failed. */
  onSaved: (savedIds: string[]) => void
}

/**
 * At the Post with the chosen parcels: one row each (photo, name, address, pets), a required tracking number, and
 * how the money still due was paid. "Handed to Post" waits for every number; one save hands each order to Post in
 * turn, a failure stays on its row and the next save retries only those.
 */
export function AtPostPanel({ rows, onBack, onRemove, onSaved }: Props) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const draft = (orderId: string): Draft => drafts[orderId] ?? { number: '', method: null }
  function edit(orderId: string, change: Partial<Draft>) {
    setDrafts(current => ({ ...current, [orderId]: { ...draft(orderId), ...current[orderId], ...change } }))
    setErrors(current => {
      const next = { ...current }
      delete next[orderId]
      // A changed number may end a duplicate: the other card's "Same number as" goes too (Save checks again).
      if (change.number !== undefined) for (const [id, text] of Object.entries(next)) if (text.startsWith(DUPLICATE)) delete next[id]
      return next
    })
  }

  async function save() {
    if (lock.current || !rows.length) return
    const found = postCardErrors(rows.map(row => ({ orderId: row.orderId, code: row.code, number: draft(row.orderId).number, due: row.due, method: draft(row.orderId).method })))
    if (Object.keys(found).length) {
      setErrors(found)
      const first = rows.find(row => found[row.orderId])
      if (first) document.getElementById(`post-number-${first.orderId}`)?.focus()
      return
    }
    lock.current = true
    setBusy(true)
    const saved: string[] = []
    const failed: Record<string, string> = {}
    // One order after another: the server takes them in turn anyway, and each customer gets one e-mail.
    for (const row of rows) {
      const { number, method } = draft(row.orderId)
      try {
        await api.orders.setHandedOver(row.orderId, true, row.itemIds, cleanNumber(number), (row.due ?? 0) > 0 && method ? method : undefined)
        saved.push(row.orderId)
      } catch (err) {
        failed[row.orderId] = apiError(err, 'en', 'Could not save. Please try again.').text
      }
    }
    setErrors(failed)
    lock.current = false
    setBusy(false)
    onSaved(saved)
  }

  const numbers = rows.filter(row => cleanNumber(draft(row.orderId).number)).length
  const all = numbers === rows.length

  return <section className={styles.post} data-paid={rows.some(row => (row.due ?? 0) > 0) || undefined} aria-labelledby="at-post-title">
    <div className={styles.postHead}>
      <h2 id="at-post-title">{`At the Post · ${rows.length}`}</h2>
      <Button tone="staff" variant="secondary" disabled={busy} onClick={onBack}>Back to list</Button>
    </div>
    <ul className={styles.postRows}>
      {rows.map(row => {
        const { number, method } = draft(row.orderId)
        const error = errors[row.orderId]
        const pets = row.petNames.length ? row.petNames.join(', ') : `${row.ornaments} ${row.ornaments === 1 ? 'ornament' : 'ornaments'}`
        const count = row.petNames.length && row.ornaments > 1 ? ` · ${row.ornaments} ornaments` : ''
        const numberError = error && !error.startsWith('Choose how') ? error : undefined
        const due = (row.due ?? 0) > 0
        return <li key={row.orderId} className={styles.postRow} data-error={Boolean(error) || undefined} data-due={due || undefined} aria-label={row.customerName || row.code}>
          <ParcelPhoto url={row.photoUrl} pets={pets} more={Math.max(0, row.ornaments - 1)} large />
          <div className={styles.postWho}>
            <strong>{row.customerName || row.code}</strong>
            {/* One line: "Hauptplatz 5/2, 8010 Graz". */}
            <span>{(row.address ?? '').split(' · ').join(', ')}</span>
            <span className={styles.sub}><StaffText>{`${row.code} · ${pets}${count}`}</StaffText></span>
          </div>
          <div className={styles.postNumber}>
            <Field label="Tracking number" htmlFor={`post-number-${row.orderId}`} error={numberError}>
              <input id={`post-number-${row.orderId}`} value={number} required autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                enterKeyHint="next" inputMode="text" placeholder="Scan or type" disabled={busy} onChange={event => edit(row.orderId, { number: event.target.value })} />
            </Field>
          </div>
          <div className={styles.postPaid}>
            {due ? <SegmentedControl legend={`${formatEur(row.due ?? 0, 'en')} due · paid by`} name={`paid-by-${row.orderId}`} value={method}
              onChange={value => edit(row.orderId, { method: value })} options={[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }]} /> : null}
            {due && error && !numberError ? <p className={styles.cardError} role="alert">{error}</p> : null}
          </div>
          <button type="button" className={styles.remove} disabled={busy} aria-label={`Not today, ${row.customerName || row.code}`} onClick={() => onRemove(row.orderId)}>Not today</button>
        </li>
      })}
    </ul>
    <div className={styles.postFoot}>
      <span role="status">{`${numbers} of ${rows.length} ${rows.length === 1 ? 'number' : 'numbers'} in`}</span>
      <Button tone="staff" size="lg" disabled={busy || !rows.length || !all} onClick={() => void save()}>{busy ? 'Saving…' : `Handed to Post · ${rows.length}`}</Button>
    </div>
  </section>
}
