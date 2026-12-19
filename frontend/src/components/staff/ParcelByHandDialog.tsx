import { useState } from 'react'
import { api } from '../../api/client'
import type { ShipmentRow } from '../../domain/types'
import { apiError } from '../../lib/apiError'
import { Button } from '../ui/Button'
import { StaffDialog } from './StaffDialog'
import { StaffText } from './StaffText'

type Props = {
  row: ShipmentRow
  onClose: () => void
  /** The parcel did go by Post after all: its number instead. */
  onAddNumber: () => void
  onSaved: () => void
}

/**
 * A parcel that left without a number (owner, 2026-12-19: no number means he brings it himself): it moves to
 * Delivered and the customer gets only the thank-you e-mail.
 */
export function ParcelByHandDialog({ row, onClose, onAddNumber, onSaved }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api.shipments.setByHand(row.orderId)
      onSaved()
    } catch (err) {
      setError(apiError(err, 'en', 'Could not save. Please try again.').text)
    } finally {
      setBusy(false)
    }
  }

  return <StaffDialog title={`By hand · ${row.customerName || row.code}`} busy={busy} onClose={onClose}>
    <p><StaffText>{`${row.code} moves to Delivered. The customer gets the thank-you e-mail.`}</StaffText></p>
    <Button tone="staff" size="lg" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Delivered by hand'}</Button>
    <Button tone="staff" variant="secondary" disabled={busy} onClick={onAddNumber}>It went by Post: add number</Button>
    {error && <p role="alert">{error}</p>}
  </StaffDialog>
}
