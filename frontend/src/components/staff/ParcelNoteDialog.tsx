import { useState } from 'react'
import { api } from '../../api/client'
import { PARCEL_NOTE_MAX } from '../../lib/shipments'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { StaffDialog } from './StaffDialog'

type Props = {
  orderId: string
  note: string | null
  onClose: () => void
  onSaved: () => void
}

/** The staff note on a sent parcel, for anything special ("the neighbour took it"). A blank note clears it. */
export function ParcelNoteDialog({ orderId, note, onClose, onSaved }: Props) {
  const saved = note ?? ''
  const [text, setText] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = text.trim() !== saved.trim()

  async function save() {
    setBusy(true)
    setError('')
    try {
      await api.shipments.setNote(orderId, text.trim())
      onSaved()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not save. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <StaffDialog title="Parcel note" busy={busy} preventEscape={dirty} onClose={onClose}>
    <Field label="Note" htmlFor="parcel-note-text">
      <textarea id="parcel-note-text" value={text} maxLength={PARCEL_NOTE_MAX} rows={4} disabled={busy}
        onChange={event => { setError(''); setText(event.target.value) }} />
    </Field>
    <Button tone="staff" size="lg" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Saving…' : 'Save note'}</Button>
    {error && <p role="alert">{error}</p>}
  </StaffDialog>
}
