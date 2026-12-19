import { sizeShort } from '../../lib/ornamentSize'
import { StaffText } from './StaffText'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import type { DatedDelivery } from '../../lib/staffDeliveries'
import { formatDateLabel } from '../../lib/time'
import { formatEur } from '../../lib/money'
import { deliveryStatusLabel } from './DeliveryRow'
import { customerLabel, handoverBlocker, ornamentLabel, paymentLine, productionLabel, viennaDistrict } from '../../lib/deliveryFacts'
import styles from './DeliveryOrderCard.module.css'

type Props = {
  row: DatedDelivery
  from: string
  routeMode: boolean
  busy: boolean
  activeIds: Set<string>
  onToggle: (item: DatedDelivery, target: boolean) => void
}

/**
 * A market pickup (or legacy Vienna delivery) cart owns its handover controls; partial handovers never split it into
 * separate cards. Post parcels are not shown here: they live in Deliveries.
 */
export function DeliveryOrderCard({ row, from, routeMode, busy, activeIds, onToggle }: Props) {
  const items = row.members ?? [row]
  const itemDue = (item: DatedDelivery) => {
    if (item.deliveryKind === 'vienna') {
      return ['Vienna delivery', viennaDistrict(item.postalCode), formatDateLabel(item.date)].filter(Boolean).join(' · ')
    }
    return `${item.marketName ?? 'Market pickup'} · ${formatDateLabel(item.date)}${item.timeLabel || item.marketHours ? ` · ${item.timeLabel || item.marketHours}` : ''}`
  }
  const dueDates = [...new Set(items.map(itemDue))]
  const viennaDelivery = items.find(item => item.deliveryKind === 'vienna')
  const address = viennaDelivery?.addressLabel ?? null
  const payment = paymentLine(row, amount => formatEur(amount, 'en'))

  return <article className={styles.card} aria-label={`Order ${row.orderCode}`}>
    <header className={styles.head}>
      <Link className={styles.order} to={`/staff/orders/${row.orderId}`} state={{ from }}>
        <strong>{customerLabel(row.customerName)}</strong>
        <span><StaffText>{`${row.orderCode}${row.source === 'web' ? ' · Web' : ''}`}</StaffText></span>
      </Link>
      {dueDates.length === 1 && <p className={styles.due}><StaffText>{dueDates[0]}</StaffText></p>}
    </header>
    {viennaDelivery ? (
      <div className={styles.contact}>
        <span>{address || 'Address not given yet'}</span>
        {routeMode && <div>{viennaDelivery.phone && <a href={`tel:${viennaDelivery.phone}`}>{viennaDelivery.phone}</a>}{address && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">Map ↗</a>}</div>}
      </div>
    ) : null}
    {payment && <p className={payment.due ? styles.balance : styles.paid}><StaffText>{payment.text}</StaffText></p>}
    <ul className={styles.items}>
      {items.map(item => <li key={item.itemId} className={styles.item}>
        {item.photoUrl ? <img className={styles.photo} src={item.photoUrl} alt="" /> : item.color ? <span className={styles.swatch} style={{ background: `var(--ornament-${item.color})` }} role="img" aria-label={`${item.color} ornament`} /> : null}
        <div className={styles.identity}>
          <strong>{ornamentLabel(item)}</strong>
          <span className={styles.facts}>
            <span><StaffText>{`Production: ${[item.kind === 'custom' && item.color ? [item.size ? sizeShort(item.size) : '', item.color, item.finish ?? ''].filter(Boolean).join(' ') : null, productionLabel(item)].filter(Boolean).join(' · ')}`}</StaffText></span>
            <span data-blocked={Boolean(handoverBlocker(item)) || undefined}><StaffText>{`Handover: ${handoverBlocker(item) ? `not yet · ${handoverBlocker(item)}` : deliveryStatusLabel(item)}`}</StaffText></span>
          </span>
          {dueDates.length > 1 && <span className={styles.due}><StaffText>{itemDue(item)}</StaffText></span>}
          {!activeIds.has(item.itemId) && <span>Outside current filters</span>}
        </div>
        <Button tone="staff" variant="secondary" className={styles.handover} disabled={busy || !activeIds.has(item.itemId) || (!item.handedOver && item.productionStatus !== 'finished')} onClick={() => onToggle(item, !item.handedOver)} aria-label={`${item.handedOver ? 'Undo handover' : 'Hand over'} ${ornamentLabel(item)}`}>
          {item.handedOver ? 'Undo handover' : 'Hand over'}
        </Button>
      </li>)}
    </ul>
    {items.length > 1 ? (
      <Button tone="staff" variant="secondary" disabled={busy || (!row.handedOver && !items.some(item => activeIds.has(item.itemId) && !item.handedOver && item.productionStatus === 'finished'))} onClick={() => onToggle(row, !row.handedOver)}>{row.handedOver ? 'Undo order handover' : 'Hand over ready items'}</Button>
    ) : null}
  </article>
}
