import { useState } from 'react'
import { api } from '../../api/client'
import { apiError } from '../../lib/apiError'
import { TRACKING_NUMBER_REGEX } from '../../lib/postShipping'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { StaffDialog } from './StaffDialog'

type Props = {
  row: { orderId: string; code: string; customerName: string }
  /** The number the parcel left with. */
  number: string
  onClose: () => void
  onSaved: () => void
}

/**
 * Corrects the tracking number of a parcel with Post (a typo at the counter). post.at follows the new number, and the
 * customer gets it once post.at knows it.
 */
export function ParcelNumberDialog({ row, number: current, onClose, onSaved }: Props) {
  const [number, setNumber] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const clean = number.replace(/\s+/g, '')
  const invalid = clean !== '' && !TRACKING_NUMBER_REGEX.test(clean)
  const same = clean.toUpperCase() === current.replace(/\s+/g, '').toUpperCase()

  async function save() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api.shipments.setTrackingNumber(row.orderId, clean)
      onSaved()
    } catch (err) {
      setError(apiError(err, 'en', 'Could not save. Please try again.').text)
    } finally {
      setBusy(false)
    }
  }

  return <StaffDialog title={`Edit number · ${row.customerName || row.code}`} busy={busy} preventEscape={!same} onClose={onClose}>
    <Field label="Tracking number" htmlFor="parcel-number" error={invalid ? 'Enter 8–40 letters or digits.' : undefined}>
      <input id="parcel-number" value={number} autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} disabled={busy}
        onChange={event => { setError(''); setNumber(event.target.value) }} />
    </Field>
    <Button tone="staff" size="lg" disabled={busy || clean === '' || invalid || same} onClick={() => void save()}>{busy ? 'Saving…' : 'Save number'}</Button>
    {error ? <p role="alert">{error}</p> : null}
  </StaffDialog>
}
