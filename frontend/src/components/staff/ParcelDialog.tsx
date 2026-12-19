import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api/client'
import type { ShipmentRow } from '../../domain/types'
import { dialable, PARCEL_NOTE_MAX } from '../../lib/shipments'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { StaffDialog } from './StaffDialog'
import styles from './ShipmentList.module.css'

type Props = {
  row: ShipmentRow
  /** Where the order page goes back to. */
  from: string
  onClose: () => void
  onSaved: () => void
}

/**
 * One Post parcel, one tap deeper than its row: what the row does not show (phone, post.at, the order) and the staff
 * note for anything special ("the neighbour took it"). A blank note clears it.
 */
export function ParcelDialog({ row, from, onClose, onSaved }: Props) {
  const saved = row.note ?? ''
  const [note, setNote] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = note.trim() !== saved.trim()

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api.shipments.setNote(row.orderId, note.trim())
      onSaved()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <StaffDialog title={row.customerName || row.code} busy={busy} preventEscape={dirty} onClose={onClose}>
    <div className={styles.dialogLinks}>
      {dialable(row.phone) && <a className={styles.quietLink} href={`tel:${dialable(row.phone)}`}>{`Call ${row.phone}`}</a>}
      {row.trackingUrl && <a className={styles.quietLink} href={row.trackingUrl} target="_blank" rel="noreferrer">{`${row.trackingNumber} · post.at ↗`}</a>}
    </div>
    <Field label="Note" htmlFor="parcel-note-text">
      <textarea id="parcel-note-text" value={note} maxLength={PARCEL_NOTE_MAX} rows={4} disabled={busy}
        onChange={event => { setError(''); setNote(event.target.value) }} />
    </Field>
    <Button tone="staff" size="lg" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Saving…' : 'Save note'}</Button>
    {error && <p role="alert">{error}</p>}
    <Link className={styles.quietLink} to={`/staff/orders/${row.orderId}`} state={{ from }}>{`Order ${row.code}`}</Link>
  </StaffDialog>
}
