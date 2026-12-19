import { useRef, useState } from 'react'
import { api } from '../../../api/client'
import type { PaymentMethod, ToShipRow } from '../../../domain/types'
import { apiError } from '../../../lib/apiError'
import { formatEur } from '../../../lib/money'
import { Button } from '../../ui/Button'
import { SegmentedControl } from '../../ui/SegmentedControl'
import { StaffDialog } from '../StaffDialog'
import { StaffText } from '../StaffText'
import styles from './Parcels.module.css'

type Props = {
  rows: ToShipRow[]
  onClose: () => void
  /** The orders now delivered by hand; the dialog keeps the ones that failed. */
  onSaved: (savedIds: string[]) => void
}

/**
 * "I delivered them": the owner brought these parcels himself. They go straight to Delivered and each customer gets
 * only the thank-you e-mail. Money still due asks how it was paid.
 */
export function DeliveredByYouDialog({ rows, onClose, onSaved }: Props) {
  const [methods, setMethods] = useState<Record<string, PaymentMethod>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const due = rows.filter(row => (row.due ?? 0) > 0)
  const missing = due.some(row => !methods[row.orderId])
  const one = rows.length === 1

  async function save() {
    if (lock.current || missing) return
    lock.current = true
    setBusy(true)
    const saved: string[] = []
    const failed: Record<string, string> = {}
    for (const row of rows) {
      try {
        await api.orders.setHandedOver(row.orderId, true, row.itemIds, undefined, (row.due ?? 0) > 0 ? methods[row.orderId] : undefined, true)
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

  return <StaffDialog title={one ? 'I delivered it' : `I delivered them · ${rows.length}`} busy={busy} onClose={onClose}>
    <ul className={styles.cards}>
      {rows.map(row => <li key={row.orderId} className={styles.cardText}>
        <strong>{row.customerName || row.code}</strong>
        <span className={styles.sub}><StaffText>{`${row.code} · ${row.petNames.join(', ') || `${row.ornaments} ${row.ornaments === 1 ? 'ornament' : 'ornaments'}`}`}</StaffText></span>
        {(row.due ?? 0) > 0 ? <SegmentedControl legend={`${formatEur(row.due ?? 0, 'en')} due · paid by`} name={`hand-paid-${row.orderId}`} value={methods[row.orderId] ?? null}
          onChange={value => setMethods(current => ({ ...current, [row.orderId]: value }))} options={[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }]} /> : null}
        {errors[row.orderId] ? <p className={styles.cardError} role="alert">{errors[row.orderId]}</p> : null}
      </li>)}
    </ul>
    <p className={styles.sub}>{one ? 'The customer gets the thank-you e-mail.' : 'Each customer gets the thank-you e-mail.'}</p>
    <Button tone="staff" size="lg" disabled={busy || missing} onClick={() => void save()}>{busy ? 'Saving…' : one ? 'I delivered it' : `I delivered them · ${rows.length}`}</Button>
  </StaffDialog>
}
