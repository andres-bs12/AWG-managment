import { useState } from 'react'
import { api } from '../../api/client'
import type { OrderItem } from '../../domain/types'
import { STAFF_NOTE_MAX } from '../../lib/staffNote'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { StaffDialog } from './StaffDialog'

type Props = {
  item: OrderItem
  onClose: () => void
  onSaved: () => void
}

/** Staff write or edit one ornament's internal note. The customer never sees it; a blank note clears it. */
export function StaffNoteDialog({ item, onClose, onSaved }: Props) {
  const saved = item.staffNote ?? ''
  const [note, setNote] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = note.trim() !== saved.trim()

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api.orders.setItemStaffNote(item.orderId, item.id, note.trim())
      onSaved()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <StaffDialog title={saved ? 'Edit staff note' : 'Add staff note'} busy={busy} preventEscape={dirty} onClose={onClose}>
    <Field label="Staff note" htmlFor="staff-note-text" hint="Only staff see this note.">
      <textarea id="staff-note-text" value={note} maxLength={STAFF_NOTE_MAX} rows={5} disabled={busy}
        onChange={event => { setError(''); setNote(event.target.value) }} />
    </Field>
    <Button tone="staff" size="lg" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Saving…' : 'Save note'}</Button>
    {error && <p role="alert">{error}</p>}
  </StaffDialog>
}
