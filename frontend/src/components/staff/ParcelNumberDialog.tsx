import { useState } from 'react'
import { api } from '../../api/client'
import type { ShipmentRow } from '../../domain/types'
import { TRACKING_NUMBER_REGEX } from '../../lib/postShipping'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { StaffDialog } from './StaffDialog'

type Props = {
  row: ShipmentRow
  onClose: () => void
  onSaved: () => void
}

/** The tracking number of a parcel that left without one. The server sends it to the customer once post.at knows it. */
export function ParcelNumberDialog({ row, onClose, onSaved }: Props) {
  const [number, setNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const clean = number.replace(/\s+/g, '')
  const invalid = clean !== '' && !TRACKING_NUMBER_REGEX.test(clean)

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api.shipments.setTrackingNumber(row.orderId, clean)
      onSaved()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <StaffDialog title={`Add number · ${row.customerName || row.code}`} busy={busy} preventEscape={clean !== ''} onClose={onClose}>
    <Field label="Tracking number" htmlFor="parcel-number" error={invalid ? 'Enter 8–40 letters or digits.' : undefined}>
      <input id="parcel-number" value={number} autoComplete="off" disabled={busy}
        onChange={event => { setError(''); setNumber(event.target.value) }} />
    </Field>
    <Button tone="staff" size="lg" disabled={busy || clean === '' || invalid} onClick={() => void save()}>{busy ? 'Saving…' : 'Save number'}</Button>
    {error && <p role="alert">{error}</p>}
  </StaffDialog>
}
